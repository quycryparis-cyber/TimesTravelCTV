/* TimesTravelCTV v4.0 | Khách sạn Yêu thích & Góc riêng của CTV (chuẩn tài liệu PDF 14/12/2026 + Ảnh 5)
 * - Nút Yêu thích / Đã yêu thích nhất quán trên danh sách và trang chi tiết
 * - Hoạt động với cả mã truy cập (localStorage) và đồng bộ Firestore khi đăng nhập tài khoản
 * - 5 mục Góc riêng CTV: Khách sạn yêu thích · Báo giá đã lưu · Yêu cầu của tôi · Ưu đãi & Thưởng · Sản phẩm phù hợp */

import { viDate, formatPrice } from '../PortalData.js';
import { computeMilestoneProgress } from './CtvTools.js';
import { SUPPORT_STATUS_LABELS } from './SupportIntake.js';
import {
  DEFAULT_LOYALTY_CONFIG,
  CTV_OFFER_HELP_TEXT_MUC_E,
  LOYALTY_RULES_LINK_LABEL,
  resolveEffectiveLoyaltyTiersClient,
  resolveCtvTier
} from '../FirestoreCatalog.js';
import { formatVndDot } from '../utils/CurrencyMarkupInput.js';
import {
  openSharedBookingRequestModal,
  normalizeBookingTextNfc,
  buildCtvRequestStandardText,
  isEmptyOrGreetingOnlyRequestText,
  buildClientBookingRequestId,
  CTV_DIRECT_REQUEST_PLACEHOLDER
} from './SharedBookingRequestModal.js';

export const FAVORITE_COPY = Object.freeze({
  empty: 'Thả tim khách sạn bạn hay xem, Times sẽ giúp bạn theo dõi cập nhật nhé.',
  saved: 'Đã lưu khách sạn bạn thích',
  followHint: 'Có thay đổi về giá, ưu đãi hoặc chính sách, Times báo bạn nhé.',
  pushPrompt: 'Bạn muốn nhận cập nhật ngay trên thiết bị này không?',
  pushAccept: 'Bật thông báo',
  pushLater: 'Để sau',
  pushTemplate: (hotelName) => `${hotelName} có cập nhật mới. Mở Times để xem nhé.`
});

export const CTV_TIER_BENEFITS_V6107 = Object.freeze([
  Object.freeze({
    key: 'SILVER',
    label: 'Bạc',
    fullLabel: 'Hạng Bạc',
    minPoints: 0,
    minPointsText: '0 điểm',
    webPointsPerNight: 5,
    webRateText: '5 điểm/đêm',
    birthdayVoucherVnd: 50000,
    birthdayVoucherText: '50.000đ',
    locked: false,
    comingSoon: false
  }),
  Object.freeze({
    key: 'GOLD',
    label: 'Vàng',
    fullLabel: 'Hạng Vàng',
    minPoints: 200,
    minPointsText: '200 điểm',
    webPointsPerNight: 6,
    webRateText: '6 điểm/đêm',
    birthdayVoucherVnd: 100000,
    birthdayVoucherText: '100.000đ',
    locked: false,
    comingSoon: false
  }),
  Object.freeze({
    key: 'DIAMOND',
    label: 'Kim cương',
    fullLabel: 'Hạng Kim cương',
    minPoints: 1000,
    minPointsText: '1.000 điểm',
    webPointsPerNight: 7,
    webRateText: '7 điểm/đêm',
    birthdayVoucherVnd: 200000,
    birthdayVoucherText: '200.000đ',
    locked: false,
    comingSoon: false
  }),
  Object.freeze({
    key: 'PLATINUM',
    label: 'Platinum',
    fullLabel: 'Hạng Platinum',
    minPoints: null,
    minPointsText: 'Sắp ra mắt',
    webPointsPerNight: null,
    webRateText: 'Sắp ra mắt',
    birthdayVoucherVnd: null,
    birthdayVoucherText: 'Sắp ra mắt',
    locked: true,
    comingSoon: true
  })
]);

export const OUTSIDE_WEB_LOYALTY_NOTE_VI = 'Đặt ngoài Web: 1 điểm/đêm phòng, áp dụng cho mọi hạng.';
export const LOYALTY_2027_EFFECTIVE_NOTE_VI = 'Áp dụng từ 01/01/2027, không thay đổi hồi tố điểm 2026.';
export const LOYALTY_CONVERSION_FOOTER_VI = '1 điểm = 1.000đ · Voucher sinh nhật 1 lần/năm';
export const CTV_ORDERS_SEARCH_PLACEHOLDER = 'Tìm mã đơn, mã GIA/HT/BS, dịch vụ';

export const CTV_HUB_NAV_ITEMS = Object.freeze([
  Object.freeze({ id: 'orders', label: 'Đơn hàng', icon: 'bag' }),
  Object.freeze({ id: 'quotes', label: 'Báo giá đã lưu', icon: 'doc' }),
  Object.freeze({ id: 'rewards', label: 'Điểm & Hạng', icon: 'star' }),
  Object.freeze({ id: 'favorites', label: 'KS yêu thích', icon: 'heart' }),
  Object.freeze({ id: 'matched', label: 'Sản phẩm phù hợp', icon: 'gift' })
]);

const OFFICIAL_ORDER_CODE_RE = /^TIMES[A-Z0-9-]+$/i;
const SHORT_REQUEST_CODE_RE = /^(GIA|HT|BS)\d{4,}$/i;
const LEGACY_TECHNICAL_ID_RE = /^(ORD_[A-Z0-9-]+|TT-[A-Z0-9-]+|REQ-[A-Z0-9-]+|YC\d+)$/i;

function foldViSearch(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function createCtvSvgIcon(d, kind, size = 18) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = d.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.85');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const n = d.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    svg.appendChild(n);
  };
  if (kind === 'bag') {
    add('path', { d: 'M6 7h12l-1 13H7L6 7z' });
    add('path', { d: 'M9 7V5a3 3 0 0 1 6 0v2' });
  } else if (kind === 'doc') {
    add('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' });
    add('polyline', { points: '14 2 14 8 20 8' });
    add('line', { x1: '8', y1: '13', x2: '16', y2: '13' });
    add('line', { x1: '8', y1: '17', x2: '13', y2: '17' });
  } else if (kind === 'star') {
    add('polygon', { points: '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2' });
  } else if (kind === 'diamond') {
    add('polygon', { points: '6 3 18 3 22 9 12 21 2 9 6 3' });
    add('line', { x1: '2', y1: '9', x2: '22', y2: '9' });
  } else if (kind === 'lock') {
    add('rect', { x: '5', y: '11', width: '14', height: '10', rx: '2' });
    add('path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' });
  } else if (kind === 'sparkle') {
    add('path', { d: 'M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4L12 2z' });
  } else if (kind === 'heart') {
    add('path', { d: 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z' });
  } else if (kind === 'gift') {
    add('polyline', { points: '20 12 20 22 4 22 4 12' });
    add('rect', { x: '2', y: '7', width: '20', height: '5' });
    add('line', { x1: '12', y1: '22', x2: '12', y2: '7' });
    add('path', { d: 'M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z' });
    add('path', { d: 'M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z' });
  } else if (kind === 'send') {
    add('line', { x1: '22', y1: '2', x2: '11', y2: '13' });
    add('polygon', { points: '22 2 15 22 11 13 2 9 22 2' });
  } else if (kind === 'search') {
    add('circle', { cx: '11', cy: '11', r: '7' });
    add('line', { x1: '21', y1: '21', x2: '16.65', y2: '16.65' });
  } else if (kind === 'ticket') {
    add('path', { d: 'M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V9z' });
    add('line', { x1: '13', y1: '7', x2: '13', y2: '17' });
  } else if (kind === 'clock') {
    add('circle', { cx: '12', cy: '12', r: '9' });
    add('polyline', { points: '12 7 12 12 15 14' });
  } else if (kind === 'chev-down') {
    add('polyline', { points: '6 9 12 15 18 9' });
  } else if (kind === 'chev-up') {
    add('polyline', { points: '18 15 12 9 6 15' });
  } else if (kind === 'chev-right') {
    add('polyline', { points: '9 6 15 12 9 18' });
  }
  return svg;
}

function formatPointsDotVi(raw) {
  const n = Math.max(0, Math.round(Number(raw) || 0));
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function createMemberCardWaveSvg(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = d.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 800 280');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'tt-loy-m10-wave-bg');
  svg.setAttribute('aria-hidden', 'true');
  const paths = [
    'M-40 245 C 140 165, 290 65, 490 95 C 635 116, 725 180, 845 135',
    'M-40 262 C 155 180, 305 82, 500 112 C 642 134, 730 198, 845 154',
    'M-40 278 C 170 195, 320 98, 512 128 C 648 150, 738 214, 845 172',
    'M-40 226 C 128 148, 275 48, 478 78 C 625 100, 718 164, 845 118',
    'M-40 208 C 118 132, 260 32, 466 62 C 618 84, 710 148, 845 100',
    'M-40 190 C 106 116, 248 18, 454 46 C 608 68, 702 132, 845 84'
  ];
  for (let i = 0; i < paths.length; i += 1) {
    const p = d.createElementNS(ns, 'path');
    p.setAttribute('d', paths[i]);
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', '#FFFFFF');
    p.setAttribute('stroke-opacity', i % 2 === 0 ? '0.09' : '0.055');
    p.setAttribute('stroke-width', '1.15');
    svg.appendChild(p);
  }
  return svg;
}

function createTierMedalSvg(d, tierKey = 'SILVER') {
  const ns = 'http://www.w3.org/2000/svg';
  const key = String(tierKey || 'SILVER').toUpperCase();
  const svg = d.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('width', '46');
  svg.setAttribute('height', '46');
  svg.setAttribute('class', `tt-loy-m10-medal is-${key.toLowerCase()}`);
  svg.setAttribute('data-ctv-tier-medal', key);
  svg.setAttribute('aria-hidden', 'true');

  const palettes = {
    SILVER: {
      outer: '#E2E8F0',
      inner: '#CBD5E1',
      ring: '#F8FAFC',
      emblemFill: '#64748B',
      emblemStroke: '#475569'
    },
    GOLD: {
      outer: '#FDE68A',
      inner: '#F59E0B',
      ring: '#FFFBEB',
      emblemFill: '#92400E',
      emblemStroke: '#78350F'
    },
    DIAMOND: {
      outer: '#BAE6FD',
      inner: '#38BDF8',
      ring: '#F0F9FF',
      emblemFill: '#0369A1',
      emblemStroke: '#075985'
    }
  };
  const pal = palettes[key] || palettes.SILVER;
  const add = (tag, attrs) => {
    const n = d.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    svg.appendChild(n);
  };

  add('circle', { cx: '24', cy: '24', r: '22', fill: pal.outer, stroke: pal.ring, 'stroke-width': '1.6' });
  add('circle', { cx: '24', cy: '24', r: '17.5', fill: pal.inner, stroke: pal.ring, 'stroke-width': '1.2', 'stroke-opacity': '0.85' });
  add('path', { d: 'M12 16 A15 15 0 0 1 32 10', fill: 'none', stroke: '#FFFFFF', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-opacity': '0.65' });

  if (key === 'DIAMOND') {
    add('polygon', {
      points: '18,16 30,16 34,22 24,34 14,22',
      fill: pal.emblemFill,
      stroke: pal.ring,
      'stroke-width': '1.3',
      'stroke-linejoin': 'round'
    });
    add('line', { x1: '14', y1: '22', x2: '34', y2: '22', stroke: pal.ring, 'stroke-width': '1.1' });
    add('polyline', { points: '18,16 21,22 24,34 27,22 30,16', fill: 'none', stroke: pal.ring, 'stroke-width': '1' });
  } else {
    add('polygon', {
      points: '24,12.5 27.3,19.4 35,20.5 29.4,25.9 30.8,33.5 24,29.9 17.2,33.5 18.6,25.9 13,20.5 20.7,19.4',
      fill: pal.emblemFill,
      stroke: pal.emblemStroke,
      'stroke-width': '0.9',
      'stroke-linejoin': 'round'
    });
  }
  return svg;
}

function createBirthdayCakeSvg(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = d.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('width', '44');
  svg.setAttribute('height', '44');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('class', 'tt-loy-m10-ticket-svg is-birthday');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const n = d.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    svg.appendChild(n);
  };
  // Base plate & cake tiers
  add('line', { x1: '9', y1: '39', x2: '39', y2: '39', stroke: '#9E4731', 'stroke-width': '1.8', 'stroke-linecap': 'round' });
  add('rect', { x: '11.5', y: '23', width: '25', height: '16', rx: '2.5', stroke: '#9E4731', 'stroke-width': '1.8' });
  add('path', { d: 'M11.5 29.5 Q15.6 33 19.8 29.5 Q24 26 28.2 29.5 Q32.4 33 36.5 29.5', stroke: '#9E4731', 'stroke-width': '1.6', 'stroke-linecap': 'round' });
  add('line', { x1: '11.5', y1: '35', x2: '36.5', y2: '35', stroke: '#9E4731', 'stroke-width': '1.3', 'stroke-opacity': '0.55' });
  // 3 candles
  for (const cx of [17.5, 24, 30.5]) {
    add('line', { x1: String(cx), y1: '16.5', x2: String(cx), y2: '23', stroke: '#9E4731', 'stroke-width': '1.8', 'stroke-linecap': 'round' });
    add('path', {
      d: `M${cx} 9.5 C${cx + 2.3} 12, ${cx + 2.1} 14.8, ${cx} 15.2 C${cx - 2.1} 14.8, ${cx - 2.3} 12, ${cx} 9.5 Z`,
      fill: '#E5A03B',
      stroke: '#C97B1E',
      'stroke-width': '0.7'
    });
  }
  // Tiny sparkles
  add('path', { d: 'M9 15.5 H12 M10.5 14 V17', stroke: '#9E4731', 'stroke-width': '1.4', 'stroke-linecap': 'round' });
  add('path', { d: 'M36 13.5 H39 M37.5 12 V15', stroke: '#9E4731', 'stroke-width': '1.4', 'stroke-linecap': 'round' });
  return svg;
}

function createGiftBoxSvg(d) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = d.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('width', '44');
  svg.setAttribute('height', '44');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('class', 'tt-loy-m10-ticket-svg is-welcome');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const n = d.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    svg.appendChild(n);
  };
  // Gift box body & lid
  add('rect', { x: '13', y: '23', width: '22', height: '16', rx: '2', stroke: '#1A6B52', 'stroke-width': '1.8' });
  add('rect', { x: '10.5', y: '17.5', width: '27', height: '5.5', rx: '1.5', stroke: '#1A6B52', 'stroke-width': '1.8' });
  add('line', { x1: '24', y1: '17.5', x2: '24', y2: '39', stroke: '#1A6B52', 'stroke-width': '1.8' });
  // Ribbon bow loops
  add('path', { d: 'M24 17.5 C24 13, 18.5 10.5, 16.5 13 C14.8 15.2, 18.5 17.5, 24 17.5 Z', stroke: '#1A6B52', 'stroke-width': '1.7', 'stroke-linejoin': 'round' });
  add('path', { d: 'M24 17.5 C24 13, 29.5 10.5, 31.5 13 C33.2 15.2, 29.5 17.5, 24 17.5 Z', stroke: '#1A6B52', 'stroke-width': '1.7', 'stroke-linejoin': 'round' });
  // Sparkle plus accents
  add('path', { d: 'M8 14.5 H11.5 M9.75 12.75 V16.25', stroke: '#1A6B52', 'stroke-width': '1.5', 'stroke-linecap': 'round' });
  add('path', { d: 'M36.5 11.5 H40 M38.25 9.75 V13.25', stroke: '#1A6B52', 'stroke-width': '1.5', 'stroke-linecap': 'round' });
  add('path', { d: 'M37.5 31.5 H40.5 M39 30 V33', stroke: '#1A6B52', 'stroke-width': '1.4', 'stroke-linecap': 'round' });
  return svg;
}

function isCancelledStatusText(raw) {
  const s = foldViSearch(raw);
  return s.includes('huy') || s.includes('cancel');
}

function isOfficialOrderStatusText(raw) {
  const s = foldViSearch(raw);
  return s.includes('da tao don')
    || s.includes('da xac nhan')
    || s.includes('hoan tat')
    || s.includes('confirmed')
    || s.includes('completed')
    || s.includes('paid');
}

function normalizeCtvStatusLabel(rawStatus, hasOfficialOrder) {
  const s = String(rawStatus || '').trim();
  const low = foldViSearch(s);
  if (!s) return hasOfficialOrder ? 'Đã tạo đơn' : 'Mới nhận';
  if (low.includes('huy') || low.includes('cancel')) return 'Đã hủy';
  if (low === 'draft_unsent') return 'Nháp';
  if (low === 'waiting_supplier') return 'Chờ NCC xác nhận';
  if (low === 'completed' || low === 'hoan tat') return 'Hoàn tất';
  if (low === 'confirmed' || low === 'da xac nhan') return 'Đã xác nhận';
  if (low === 'in_progress' || low === 'processing' || low === 'dang xu ly') return 'Đang xử lý';
  if (!hasOfficialOrder && (low === 'customer_confirmed' || low.includes('khach da chot'))) {
    return 'Khách đã chốt — chờ Sales xử lý';
  }
  if (low === 'new' || low === 'open' || low === 'pending' || low === 'moi nhan') {
    return hasOfficialOrder ? 'Đã tạo đơn' : 'Mới nhận';
  }
  if (SUPPORT_STATUS_LABELS[s]) return SUPPORT_STATUS_LABELS[s];
  return s;
}

function inferCtvRequestShortPrefix(rec = {}) {
  const obj = rec && typeof rec === 'object' ? rec : {};
  const explicit = String(obj.shortPrefix || '').trim().toUpperCase();
  if (explicit === 'GIA' || explicit === 'HT' || explicit === 'BS') {
    const sc = String(obj.shortCode || '').trim().toUpperCase();
    if (SHORT_REQUEST_CODE_RE.test(sc)) return explicit;
  }
  const tokens = [
    obj.typeId,
    obj.supportType,
    obj.topic,
    obj.requestType,
    obj.type,
    obj.category,
    obj.requestCategory,
    obj.requestKind
  ].map((v) => String(v || '').trim().toLowerCase().replace(/[\s-]+/g, '_')).filter(Boolean);

  for (const tok of tokens) {
    if (
      tok === 'add_price'
      || tok === 'add_hotel_price'
      || tok === 'add_hotel'
      || tok === 'missing_hotel'
      || tok === 'them_gia_ks'
      || tok === 'catalog_request'
      || tok === 'bo_sung_bang_gia'
      || tok === 'bs'
    ) {
      return 'BS';
    }
  }

  const textProbe = foldViSearch([
    obj.title,
    obj.subject,
    obj.typeLabel,
    obj.supportTypeLabel,
    obj.hotelName,
    obj.serviceName,
    obj.summary,
    obj.content,
    obj.notes
  ].filter(Boolean).join(' '));

  if (/\b(?:bo sung bang gia|them bang gia|bo sung gia|them gia ks|them khach san|chua co tren web)\b/.test(textProbe)) {
    return 'BS';
  }

  for (const tok of tokens) {
    if (
      tok === 'better_price'
      || tok === 'best_price'
      || tok === 'price_inquiry'
      || tok === 'booking'
      || tok === 'booking_request'
      || tok === 'booking_inquiry'
      || tok === 'quote_booking'
      || tok === 'room_inquiry'
      || tok === 'check_room'
      || tok === 'confirm_booking'
      || tok === 'hoi_gia'
      || tok === 'hoi_phong'
      || tok === 'gia'
    ) {
      return 'GIA';
    }
  }

  for (const tok of tokens) {
    if (
      tok === 'urgent_support'
      || tok === 'urgent'
      || tok === 'support'
      || tok === 'feedback'
      || tok === 'feedback_support'
      || tok === 'feedback_web'
      || tok === 'web_feedback'
      || tok === 'report_bug'
      || tok === 'web_bug'
      || tok === 'other_support'
      || tok === 'support_feedback'
      || tok === 'khieu_nai'
      || tok === 'complaint'
      || tok === 'ht'
    ) {
      return 'HT';
    }
  }

  if (/\b(?:gop y|ho tro|khieu nai|bao loi|loi web|web tien hon|album anh|phan anh|thac mac)\b/.test(textProbe)) {
    return 'HT';
  }
  if (/\b(?:hoi gia|kiem phong|hoi phong|dat phong|booking|ve cap treo|ve vui choi|bao gia|fansipan|sun world)\b/.test(textProbe)) {
    return 'GIA';
  }

  const idProbe = String(obj.requestCode || obj.legacyRequestId || obj.requestId || obj.id || '').trim().toUpperCase();
  if (/^TT-/i.test(idProbe) || obj.isSupportFeedback === true) return 'HT';
  if (explicit === 'GIA' || explicit === 'HT' || explicit === 'BS') return explicit;
  return 'GIA';
}

function dedupeSubtitleAgainstTitle(title, subtitle) {
  const t = String(title || '').trim();
  const s = String(subtitle || '').trim();
  if (!s) return '';
  if (!t) return s;
  const tFold = foldViSearch(t);
  const sFold = foldViSearch(s);
  if (!sFold || sFold === tFold || tFold.includes(sFold)) return '';
  if (sFold.startsWith(tFold)) {
    const rest = s.slice(t.length).replace(/^[\s·\-–—:,|]+/, '').trim();
    if (!rest || foldViSearch(rest) === tFold) return '';
    return rest;
  }
  return s;
}

function detectTicketOrNonRoomService(raw = {}, items = [], title = '') {
  const metaProbe = foldViSearch([
    raw.serviceType,
    raw.productType,
    raw.entryPoint,
    raw.requestType,
    raw.category,
    raw.kind
  ].filter(Boolean).join(' '));
  if (/\b(?:ticket|ve_vui_choi|tour|transfer|car|flight|boat|cruise|activity|amusement)\b/.test(metaProbe)) {
    return true;
  }
  const textProbe = foldViSearch([
    title,
    raw.hotelName,
    raw.serviceName,
    raw.productTitle,
    raw.subtitle,
    raw.summary
  ].filter(Boolean).join(' '));
  if (/(?:^|\s)ve(?:\s|$)|cap treo|sun world|fansipan|vinwonders|ba na|ve vui choi|cong vien|tham quan|show\b/.test(textProbe)) {
    return true;
  }
  if (Array.isArray(items) && items.length > 0) {
    const hasTicketItem = items.some((it) => {
      if (!it || typeof it !== 'object') return false;
      const st = foldViSearch(it.serviceType || it.type || '');
      if (st === 'ticket' || st === 'tour') return true;
      const lineProbe = foldViSearch([it.qtyLabel, it.quantityLabel, it.unit, it.name, it.label].filter(Boolean).join(' '));
      return /(?:^|\s)ve(?:\s|$)|cap treo|sun world|fansipan/.test(lineProbe);
    });
    if (hasTicketItem) return true;
  }
  return false;
}

function extractTicketQuantity(raw = {}, items = []) {
  for (const explicitVal of [raw.ticketsCount, raw.ticketCount, raw.totalTickets, raw.ticketQty]) {
    const n = Math.round(Number(explicitVal) || 0);
    if (n > 0) return n;
  }
  if (Array.isArray(items) && items.length > 0) {
    let sum = 0;
    for (const it of items) {
      if (!it || typeof it !== 'object') continue;
      const qNum = Math.round(Number(it.quantity ?? it.qty ?? 0) || 0);
      if (qNum > 0) {
        sum += qNum;
        continue;
      }
      const qStr = String(it.qtyLabel || it.quantityLabel || '').trim();
      const m = /(\d+)/.exec(qStr);
      if (m) sum += Math.max(0, parseInt(m[1], 10));
    }
    if (sum > 0) return sum;
  }
  for (const qtyVal of [raw.quantity, raw.qty]) {
    const n = Math.round(Number(qtyVal) || 0);
    if (n > 0) return n;
  }
  const paxTotal = Math.max(0, Math.round(Number(raw.adults || 0) || 0))
    + Math.max(0, Math.round(Number(raw.children || 0) || 0));
  if (paxTotal > 0) return paxTotal;

  const textScan = [raw.subtitle, raw.paxSummary, raw.summary, raw.notes, raw.content].filter(Boolean).join(' ');
  const mTotal = /(?:tổng|tong)\s*(\d+)\s*v[eé]/i.exec(textScan) || /(\d+)\s*v[eé]/i.exec(textScan);
  if (mTotal) return Math.max(0, parseInt(mTotal[1], 10));
  const mAd = /(\d+)\s*(?:người lớn|nguoi lon|nl\b)/i.exec(textScan);
  const mCh = /(\d+)\s*(?:trẻ em|tre em|te\b)/i.exec(textScan);
  const parsedPax = (mAd ? parseInt(mAd[1], 10) : 0) + (mCh ? parseInt(mCh[1], 10) : 0);
  if (parsedPax > 0) return parsedPax;
  return 0;
}

export function resolveCtvRecordCodes(rec = {}) {
  const candidates = [
    rec.linkedOrderCode,
    rec.linkedOpsOrderCode,
    rec.orderCode,
    rec.shortCode,
    rec.requestShortCode,
    rec.sourceRequestCode,
    rec.requestCode,
    rec.legacyRequestId,
    rec.requestId,
    rec.orderId,
    rec.id,
    rec.idempotencyKey
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  let officialOrderCode = '';
  let shortRequestCode = '';
  const hiddenTechnicalIds = [];

  for (const raw of candidates) {
    const up = raw.toUpperCase();
    if (!officialOrderCode && OFFICIAL_ORDER_CODE_RE.test(up)) {
      officialOrderCode = up;
      continue;
    }
    if (!shortRequestCode && SHORT_REQUEST_CODE_RE.test(up)) {
      shortRequestCode = up;
      continue;
    }
    if (LEGACY_TECHNICAL_ID_RE.test(up) || raw.length > 20 || /^ORD_/i.test(up) || /^TT-/i.test(up) || /^REQ-/i.test(up)) {
      if (!hiddenTechnicalIds.includes(raw)) hiddenTechnicalIds.push(raw);
    }
  }

  const shortPrefix = shortRequestCode
    ? shortRequestCode.slice(0, shortRequestCode.startsWith('GIA') ? 3 : 2)
    : inferCtvRequestShortPrefix(rec);

  // Fallback short code detection if non-standard code is short and not technical
  let fallbackCode = '';
  if (!officialOrderCode && !shortRequestCode) {
    for (const raw of [rec.shortCode, rec.requestCode, rec.orderCode]) {
      const s = String(raw || '').trim();
      if (!s) continue;
      if (LEGACY_TECHNICAL_ID_RE.test(s) || /^ORD_/i.test(s) || /^TT-/i.test(s)) {
        if (!hiddenTechnicalIds.includes(s)) hiddenTechnicalIds.push(s);
      } else if (!fallbackCode && s.length <= 20) {
        fallbackCode = s;
      }
    }
  }

  // T31-3 (v6.11.41): Khi bản ghi cũ chưa backfill shortCode, suy luận tạm ổn định GIA/HT/BS kèm mã gốc — tuyệt đối không rơi về chữ rời "Yêu cầu"
  let inferredRequestCode = '';
  if (!officialOrderCode && !shortRequestCode && !fallbackCode) {
    const firstTech = hiddenTechnicalIds[0] || String(rec.requestId || rec.orderId || rec.id || '').trim();
    const ttMatch = /^TT-([A-Z0-9-]+)$/i.exec(firstTech);
    const ordMatch = /^ORD_([A-Z0-9]{4,})/i.exec(firstTech);
    const reqMatch = /^REQ-([A-Z0-9-]+)$/i.exec(firstTech);
    if (ttMatch) {
      inferredRequestCode = `${shortPrefix}-${ttMatch[1].toUpperCase()}`;
    } else if (ordMatch) {
      inferredRequestCode = `${shortPrefix}-${ordMatch[1].slice(0, 6).toUpperCase()}`;
    } else if (reqMatch) {
      inferredRequestCode = `${shortPrefix}-${reqMatch[1].slice(0, 6).toUpperCase()}`;
    } else if (firstTech) {
      const cleanSuffix = firstTech.replace(/[^A-Z0-9]/gi, '').slice(-6).toUpperCase();
      inferredRequestCode = cleanSuffix ? `${shortPrefix}-${cleanSuffix}` : shortPrefix;
    } else {
      inferredRequestCode = shortPrefix;
    }
  }

  const primaryCode = officialOrderCode || shortRequestCode || fallbackCode || inferredRequestCode || shortPrefix;
  const referenceRequestCode = officialOrderCode && shortRequestCode ? shortRequestCode : '';
  return {
    officialOrderCode,
    shortRequestCode,
    shortPrefix,
    primaryCode,
    referenceRequestCode,
    hiddenTechnicalIds
  };
}

function recordBelongsToCurrentUser(rec, currentUser) {
  if (!currentUser || typeof currentUser !== 'object') return true;
  const myUid = String(currentUser.uid || '').trim();
  const myEmail = String(currentUser.email || '').trim().toLowerCase();
  if (!myUid && !myEmail) return true;
  const recUid = String(rec.ctvUid || rec.senderUid || '').trim();
  const recEmail = String(rec.ctvEmail || rec.senderEmail || '').trim().toLowerCase();
  if (!recUid && !recEmail) return true;
  if (myUid && recUid && myUid === recUid) return true;
  if (myEmail && recEmail && myEmail === recEmail) return true;
  return false;
}

export function mergeCtvUnifiedOrdersAndRequests({
  bookings = [],
  remoteRequests = [],
  localSupportRequests = [],
  currentUser = null
} = {}) {
  const unified = [];
  const keyToIdx = new Map();

  const extractKeys = (rec, codes) => {
    const keys = [];
    if (codes.officialOrderCode) keys.push(`ord:${codes.officialOrderCode}`);
    if (codes.shortRequestCode) keys.push(`req:${codes.shortRequestCode}`);
    for (const raw of [
      rec.sourceRequestId,
      rec.linkedRequestId,
      rec.requestId,
      rec.orderId,
      rec.idempotencyKey,
      rec.legacyRequestId,
      rec.id
    ]) {
      const s = String(raw || '').trim();
      if (s) keys.push(`id:${s.toLowerCase()}`);
    }
    return keys;
  };

  const toCanonical = (raw, sourceKind) => {
    const codes = resolveCtvRecordCodes(raw);
    const hasOfficialOrder = Boolean(codes.officialOrderCode) || (sourceKind === 'order' && isOfficialOrderStatusText(raw.status));
    const cancelled = isCancelledStatusText(raw.status);
    const category = cancelled ? 'cancelled' : (hasOfficialOrder ? 'created' : 'request');
    const amountRaw = Number(raw.totalReceivable ?? raw.totalVnd ?? raw.totalAmount ?? raw.estimatedTotal ?? raw.amount ?? 0);
    const amountVnd = Number.isFinite(amountRaw) && amountRaw > 0 ? Math.round(amountRaw) : 0;
    const title = String(raw.hotelName || raw.serviceName || raw.title || raw.typeLabel || (hasOfficialOrder ? 'Đơn hàng dịch vụ' : 'Yêu cầu hỗ trợ')).trim();
    const items = Array.isArray(raw.items) ? raw.items : (Array.isArray(raw.lineItems) ? raw.lineItems : []);
    const isTicketService = detectTicketOrNonRoomService(raw, items, title);
    const isSupportReq = codes.shortPrefix === 'HT'
      || codes.shortPrefix === 'BS'
      || /support|feedback/i.test(String(raw.requestType || raw.category || raw.requestKind || ''));

    const stayBits = [];
    if (isTicketService) {
      const ticketQty = extractTicketQuantity(raw, items);
      const visitIso = String(raw.visitDate || raw.useDate || raw.travelDate || raw.serviceDate || raw.checkIn || '').slice(0, 10);
      const outIso = String(raw.checkOut || '').slice(0, 10);
      if (raw.stayDates) {
        stayBits.push(String(raw.stayDates).trim());
      } else if (visitIso && outIso && outIso !== visitIso) {
        stayBits.push(`${viDate(visitIso)} – ${viDate(outIso)}`);
      } else if (visitIso) {
        stayBits.push(viDate(visitIso));
      }
      if (ticketQty > 0) stayBits.push(`${ticketQty} vé`);
    } else if (!isSupportReq) {
      if (raw.stayDates) {
        stayBits.push(String(raw.stayDates).trim());
      } else if (raw.checkIn && raw.checkOut) {
        stayBits.push(`${viDate(String(raw.checkIn).slice(0, 10))} – ${viDate(String(raw.checkOut).slice(0, 10))}`);
      }
      if (Number(raw.rooms || raw.roomsCount) > 0) stayBits.push(`${Math.round(Number(raw.rooms || raw.roomsCount))} phòng`);
      if (Number(raw.nights) > 0) stayBits.push(`${Math.round(Number(raw.nights))} đêm`);
      else if (Number(raw.quotedRoomNights) > 0 && !stayBits.length) stayBits.push(`${Math.round(Number(raw.quotedRoomNights))} đêm phòng`);
    }

    let rawSubtitle = String(raw.subtitle || '').trim();
    if (isTicketService && rawSubtitle && /\b\d+\s*phòng\b/i.test(rawSubtitle)) {
      const ticketQty = extractTicketQuantity(raw, items);
      rawSubtitle = rawSubtitle
        .replace(/\b\d+\s*phòng\b/gi, ticketQty > 0 ? `${ticketQty} vé` : '')
        .replace(/\s*·\s*·\s*/g, ' · ')
        .replace(/^[·\s]+|[·\s]+$/g, '')
        .trim();
    }
    const candidateSubtitle = rawSubtitle || stayBits.join(' · ') || (!isSupportReq ? String(raw.typeLabel || '').trim() : '');
    const subtitle = dedupeSubtitleAgainstTitle(title, candidateSubtitle);
    const salesName = String(raw.assignedSalesName || raw.ownerLabel || '').trim();
    const rawReplies = Array.isArray(raw.publicReplies) ? raw.publicReplies : [];
    const publicReplies = rawReplies
      .map((rep, idx) => {
        if (typeof rep === 'string') {
          const t = rep.trim();
          return t ? { id: `rep_${idx}`, body: t, text: t, authorName: 'Times Travel', authorRole: 'staff', createdAt: '' } : null;
        }
        if (!rep || typeof rep !== 'object') return null;
        const bodyTxt = String(rep.body || rep.text || rep.message || '').trim();
        if (!bodyTxt) return null;
        const rawRole = String(rep.authorRole || rep.senderType || rep.senderRole || rep.role || '').trim().toLowerCase();
        const isCustomerSide = isCustomerSidePublicReply(rep);
        const normalizedRole = isCustomerSide ? (rawRole || 'ctv') : 'staff';
        const normalizedSenderType = String(rep.senderType || normalizedRole).trim().toLowerCase() || normalizedRole;
        return {
          id: String(rep.id || rep.replyId || rep.clientRequestId || `rep_${idx}`),
          body: bodyTxt,
          text: bodyTxt,
          authorName: String(rep.authorName || rep.senderName || (isCustomerSide ? 'Bạn' : 'Sales Times Travel')).trim(),
          authorRole: normalizedRole,
          senderType: normalizedSenderType,
          createdAt: String(rep.createdAt || rep.sentAt || '').trim()
        };
      })
      .filter(Boolean);
    const customerConfirmedAt = String(raw.customerConfirmedAt || '').trim();
    const isCustomerConfirmed = !hasOfficialOrder && Boolean(
      customerConfirmedAt
      || raw.customerConfirmed === true
      || /khach da chot|customer_confirmed/i.test(foldViSearch(raw.status || raw.statusLabel || ''))
    );
    const rawSourceType = String(raw.sourceType || '').trim().toUpperCase();
    const sourceType = rawSourceType === 'RETAIL' ? 'RETAIL' : 'CTV';
    const rawRequestId = String(raw.requestId || raw.id || raw.orderId || '').trim();
    return {
      id: String(codes.officialOrderCode || codes.shortRequestCode || raw.orderId || raw.requestId || raw.id || raw.idempotencyKey || `ctv-rec-${unified.length + 1}`),
      rawRequestId,
      primaryCode: codes.primaryCode,
      shortPrefix: codes.shortPrefix,
      officialOrderCode: codes.officialOrderCode,
      shortRequestCode: codes.shortRequestCode,
      referenceRequestCode: codes.referenceRequestCode,
      hiddenTechnicalIds: [...codes.hiddenTechnicalIds],
      category,
      isCreatedOrder: hasOfficialOrder,
      isCancelled: cancelled,
      isCustomerConfirmed,
      customerConfirmedAt,
      confirmNote: String(raw.confirmNote || '').trim(),
      sourceType,
      isTicketService,
      statusRaw: String(raw.status || ''),
      statusLabel: isCustomerConfirmed
        ? 'Khách đã chốt — chờ Sales xử lý'
        : normalizeCtvStatusLabel(raw.status, hasOfficialOrder),
      title,
      hotelName: String(raw.hotelName || ''),
      subtitle,
      summary: String(raw.summary || raw.content || raw.notes || '').trim(),
      replyText: String(raw.replyText || raw.inquiryReplyText || '').trim(),
      publicReplies,
      assignedSalesName: salesName && !/hàng chờ/i.test(salesName) ? salesName : 'Chờ phân công',
      amountVnd,
      createdAt: String(raw.createdAt || raw.bookingDate || raw.bookedDate || raw.updatedAt || ''),
      bookingDate: String(raw.bookingDate || raw.bookedDate || raw.createdAt || ''),
      sourceChannel: String(raw.sourceChannel || ''),
      quotedRoomNights: Math.max(0, Number(raw.quotedRoomNights || raw.verifiedRoomNights || 0)),
      loyaltyCreditedPoints: Math.max(0, Number(raw.loyaltyCreditedPoints || 0)),
      loyaltyPointsPerRoomNightSnapshot: Number(raw.loyaltyPointsPerRoomNightSnapshot || 0) || 0,
      paymentReconciled: Boolean(raw.paymentReconciled),
      requestType: String(raw.requestType || raw.requestKind || ''),
      items
    };
  };

  const mergeInto = (existing, incoming) => {
    const mergedOfficial = existing.officialOrderCode || incoming.officialOrderCode;
    const mergedShort = existing.shortRequestCode || incoming.shortRequestCode;
    const hasOfficialOrder = Boolean(mergedOfficial) || existing.isCreatedOrder || incoming.isCreatedOrder;
    const cancelled = existing.isCancelled || incoming.isCancelled;
    const primaryCode = mergedOfficial || mergedShort || existing.primaryCode || incoming.primaryCode;
    const referenceRequestCode = mergedOfficial && mergedShort ? mergedShort : (existing.referenceRequestCode || incoming.referenceRequestCode);
    const hiddenSet = new Set([...(existing.hiddenTechnicalIds || []), ...(incoming.hiddenTechnicalIds || [])]);
    const mergedCustomerConfirmedAt = existing.customerConfirmedAt || incoming.customerConfirmedAt || '';
    const mergedIsCustomerConfirmed = !hasOfficialOrder && Boolean(existing.isCustomerConfirmed || incoming.isCustomerConfirmed || mergedCustomerConfirmedAt);
    const replyMap = new Map();
    for (const r of [...(existing.publicReplies || []), ...(incoming.publicReplies || [])]) {
      const k = r.id || `${r.createdAt}|${r.body}`;
      if (!replyMap.has(k)) replyMap.set(k, r);
    }
    const mergedReplies = Array.from(replyMap.values());
    const effectiveStatusRaw = mergedOfficial
      ? (incoming.officialOrderCode ? incoming.statusRaw : existing.statusRaw)
      : (existing.statusRaw || incoming.statusRaw);
    return {
      ...existing,
      id: mergedOfficial || mergedShort || existing.id,
      rawRequestId: existing.rawRequestId || incoming.rawRequestId || '',
      primaryCode,
      officialOrderCode: mergedOfficial,
      shortRequestCode: mergedShort,
      referenceRequestCode,
      hiddenTechnicalIds: [...hiddenSet],
      isCreatedOrder: hasOfficialOrder,
      isCancelled: cancelled,
      isCustomerConfirmed: mergedIsCustomerConfirmed,
      customerConfirmedAt: mergedCustomerConfirmedAt,
      confirmNote: existing.confirmNote || incoming.confirmNote || '',
      sourceType: existing.sourceType || incoming.sourceType || 'CTV',
      category: cancelled ? 'cancelled' : (hasOfficialOrder ? 'created' : 'request'),
      statusRaw: effectiveStatusRaw,
      statusLabel: mergedIsCustomerConfirmed
        ? 'Khách đã chốt — chờ Sales xử lý'
        : normalizeCtvStatusLabel(effectiveStatusRaw, hasOfficialOrder),
      title: (existing.title && existing.title !== 'Yêu cầu hỗ trợ' && existing.title !== 'Đơn hàng dịch vụ') ? existing.title : incoming.title,
      hotelName: existing.hotelName || incoming.hotelName,
      subtitle: existing.subtitle || incoming.subtitle,
      summary: existing.summary || incoming.summary,
      replyText: existing.replyText || incoming.replyText,
      publicReplies: mergedReplies,
      assignedSalesName: existing.assignedSalesName !== 'Chờ phân công' ? existing.assignedSalesName : incoming.assignedSalesName,
      amountVnd: Math.max(existing.amountVnd || 0, incoming.amountVnd || 0),
      createdAt: existing.createdAt || incoming.createdAt,
      bookingDate: existing.bookingDate || incoming.bookingDate,
      sourceChannel: existing.sourceChannel || incoming.sourceChannel,
      quotedRoomNights: Math.max(existing.quotedRoomNights || 0, incoming.quotedRoomNights || 0),
      loyaltyCreditedPoints: Math.max(existing.loyaltyCreditedPoints || 0, incoming.loyaltyCreditedPoints || 0),
      loyaltyPointsPerRoomNightSnapshot: existing.loyaltyPointsPerRoomNightSnapshot || incoming.loyaltyPointsPerRoomNightSnapshot,
      paymentReconciled: existing.paymentReconciled || incoming.paymentReconciled,
      requestType: existing.requestType || incoming.requestType,
      items: existing.items?.length ? existing.items : incoming.items
    };
  };

  const ingestList = (arr, sourceKind) => {
    for (const raw of (Array.isArray(arr) ? arr : [])) {
      if (!raw || typeof raw !== 'object') continue;
      if (!recordBelongsToCurrentUser(raw, currentUser)) continue;
      const codes = resolveCtvRecordCodes(raw);
      const keys = extractKeys(raw, codes);
      const canonical = toCanonical(raw, sourceKind);
      let foundIdx = -1;
      for (const k of keys) {
        if (keyToIdx.has(k)) {
          foundIdx = keyToIdx.get(k);
          break;
        }
      }
      if (foundIdx >= 0) {
        unified[foundIdx] = mergeInto(unified[foundIdx], canonical);
        for (const k of keys) keyToIdx.set(k, foundIdx);
      } else {
        const idx = unified.length;
        unified.push(canonical);
        for (const k of keys) keyToIdx.set(k, idx);
      }
    }
  };

  // Ingest official orders first so their status/amount take precedence when merged with GIA requests
  ingestList(bookings, 'order');
  ingestList(remoteRequests, 'request');
  ingestList(localSupportRequests, 'request');

  return unified.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export function filterCtvUnifiedOrders(items = [], { tab = 'all', query = '' } = {}) {
  const qFold = foldViSearch(query);
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (!item) return false;
    if (tab === 'request' && item.category !== 'request') return false;
    if (tab === 'created' && item.category !== 'created') return false;
    if (tab === 'cancelled' && item.category !== 'cancelled') return false;
    if (!qFold) return true;
    const itemLines = Array.isArray(item.items)
      ? item.items.map((it) => `${it?.name || it?.label || ''} ${it?.roomName || ''}`).join(' ')
      : '';
    const hay = foldViSearch([
      item.primaryCode,
      item.officialOrderCode,
      item.shortRequestCode,
      item.referenceRequestCode,
      ...(item.hiddenTechnicalIds || []),
      item.title,
      item.hotelName,
      item.subtitle,
      item.summary,
      item.assignedSalesName,
      itemLines
    ].filter(Boolean).join(' '));
    return hay.includes(qFold);
  });
}

export const DEFAULT_CTV_VOUCHER_PROGRAMS = Object.freeze({
  BIRTHDAY: Object.freeze({
    id: 'voucher_birthday_ctv',
    sourceType: 'BIRTHDAY',
    title: 'Voucher Sinh nhật CTV',
    valueByTierVnd: Object.freeze({
      SILVER: 50000,
      GOLD: 100000,
      DIAMOND: 200000
    }),
    minOrderVnd: 1000000,
    expiryDays: 30,
    productScope: 'HOTEL_VILLA_COMBO',
    scopeLabel: 'Khách sạn / Villa / Combo · Đơn từ 1.000.000đ · Chỉ áp trên Web',
    enabled: true
  }),
  WELCOME: Object.freeze({
    id: 'voucher_welcome_200k',
    sourceType: 'WELCOME',
    title: 'Voucher Chào mừng 200.000đ',
    valueVnd: 200000,
    expiryDays: 60,
    productScope: 'COMMIT_VOUCHER_ONLY',
    scopeLabel: 'Quỹ Commit/Voucher · Đơn Web đầu tiên',
    enabled: false
  }),
  POINT_REDEEM: Object.freeze({
    id: 'voucher_point_redeem',
    sourceType: 'POINT_REDEEM',
    title: 'Đổi điểm lấy Voucher',
    tiers: Object.freeze([
      Object.freeze({ points: 50, valueVnd: 50000 }),
      Object.freeze({ points: 100, valueVnd: 100000 }),
      Object.freeze({ points: 150, valueVnd: 150000 }),
      Object.freeze({ points: 200, valueVnd: 200000 })
    ]),
    expiryDays: 180,
    holdHours: 24,
    productScope: 'ALL_SYSTEM',
    scopeLabel: 'Toàn hệ thống',
    enabled: false
  })
});

export function resolveVoucherDisplayState(voucher = {}, nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const raw = String(voucher?.status || voucher?.state || '').trim().toUpperCase();
  const expMs = voucher?.expiresAt ? Date.parse(String(voucher.expiresAt)) : NaN;
  const isExpiredByTime = Number.isFinite(expMs) && expMs <= ms;

  if (raw === 'PENDING_REFUND_REVIEW') {
    return {
      statusKey: 'PENDING_REFUND_REVIEW',
      label: 'Chờ duyệt hoàn/thu hồi',
      countdownText: 'Đơn đã xác nhận phát sinh hủy — chờ quản lý xử lý hoàn hoặc thu hồi.',
      isUrgent: true
    };
  }
  if (raw === 'USED' || raw === 'REDEEMED' || raw === 'CONSUMED') {
    return { statusKey: 'USED', label: 'Đã dùng', countdownText: '', isUrgent: false };
  }
  if (raw === 'EXPIRED' || isExpiredByTime) {
    return { statusKey: 'EXPIRED', label: 'Hết hạn', countdownText: '', isUrgent: false };
  }
  if (raw === 'HELD' || raw === 'HOLDING' || raw === 'HOLD_24H' || raw === 'LOCKED_HOLD') {
    const holdExpRaw = voucher.holdExpiresAt
      ? Date.parse(String(voucher.holdExpiresAt))
      : (voucher.heldAt ? Date.parse(String(voucher.heldAt)) + 24 * 3600 * 1000 : NaN);
    let countdownText = 'Giữ mã tối đa 24 giờ';
    if (Number.isFinite(holdExpRaw)) {
      const remMs = holdExpRaw - ms;
      if (remMs <= 0) {
        countdownText = 'Hết thời hạn giữ 24h (tự nhả nếu chưa đặt cọc)';
      } else {
        const totalMin = Math.ceil(remMs / 60000);
        const hrs = Math.floor(totalMin / 60);
        const mins = totalMin % 60;
        countdownText = `Còn ${hrs}g ${String(mins).padStart(2, '0')}p giữ mã`;
      }
    }
    return { statusKey: 'HELD', label: 'Đang giữ 24h', countdownText, isUrgent: true };
  }
  const soon = Number.isFinite(expMs) && expMs > ms && (expMs - ms) < 7 * 86400000;
  return { statusKey: 'AVAILABLE', label: 'Khả dụng', countdownText: soon ? 'Sắp hết hạn' : '', isUrgent: soon };
}

function buildPrivileges2027Section(d, {
  currentTierKey = 'SILVER',
  asPrimaryTable = false,
  onOpenHelp = null
} = {}) {
  const mk = (tag, text, cls) => {
    const n = d.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (cls) n.className = cls;
    return n;
  };
  const sec = mk('section', undefined, 'tt-loy-priv-2027');
  sec.setAttribute('data-ctv-privileges-2027', '1');
  if (asPrimaryTable) {
    sec.setAttribute('data-ctv-tier-benefits-table', '1');
    sec.setAttribute('data-tier-active-schedule', 'POLICY_2027');
  }

  const head = mk('div', undefined, 'tt-loy-priv-head');
  const titleWrap = mk('div', undefined, 'tt-loy-priv-title-wrap');
  titleWrap.append(
    mk('h3', 'Đặc quyền thành viên', 'tt-loy-priv-title'),
    mk('p', 'Tích điểm càng nhiều, quyền lợi càng lớn', 'p4note tt-loy-priv-sub')
  );
  head.append(titleWrap);
  if (typeof onOpenHelp === 'function') {
    const qBtn = mk('button', '?', 'action soft tt-loyalty-help-btn');
    qBtn.type = 'button';
    qBtn.setAttribute('data-ctv-priv-help-btn', '1');
    qBtn.setAttribute('aria-label', 'Xem quy tắc chi tiết Điểm & Hạng');
    qBtn.onclick = onOpenHelp;
    head.append(qBtn);
  }
  sec.append(head);

  const effNote = mk('p', LOYALTY_2027_EFFECTIVE_NOTE_VI, 'tt-loy-2027-effective-note');
  effNote.setAttribute('data-ctv-loyalty-2027-note', '1');
  sec.append(effNote);

  const colHead = mk('div', undefined, 'tt-loy-priv-colhead');
  for (const hTxt of ['Hạng', 'Điểm tích lũy', 'Mức ưu đãi', 'Sinh nhật']) {
    colHead.append(mk('span', hTxt));
  }
  sec.append(colHead);

  const rowsWrap = mk('div', undefined, 'tt-loy-priv-rows tt-loyalty-tier-grid');
  for (const tCol of CTV_TIER_BENEFITS_V6107) {
    const isLocked = tCol.locked === true || tCol.comingSoon === true;
    const isCurrent = !isLocked && currentTierKey === tCol.key;
    if (isLocked) {
      const platBanner = mk('div', undefined, 'tt-loy-priv-platinum tt-loyalty-tier-col is-locked');
      platBanner.setAttribute('data-tier-col', tCol.key);
      platBanner.setAttribute('data-tier-locked', 'true');
      const left = mk('div', undefined, 'tt-loy-priv-plat-left');
      const lockBadge = mk('span', undefined, 'tt-loy-priv-lock-ico');
      lockBadge.append(createCtvSvgIcon(d, 'lock', 20));
      const copy = mk('div', undefined, 'tt-loy-priv-plat-copy');
      copy.append(
        mk('strong', 'Platinum', 'tt-loy-priv-plat-name'),
        (() => {
          const soon = mk('span', 'Sắp ra mắt', 'tt-loy-priv-plat-soon');
          soon.setAttribute('data-tier-coming-soon', '1');
          return soon;
        })()
      );
      left.append(lockBadge, copy);
      const rightIco = mk('span', undefined, 'tt-loy-priv-plat-spark');
      rightIco.append(createCtvSvgIcon(d, 'sparkle', 20));
      platBanner.append(left, rightIco);
      rowsWrap.append(platBanner);
      continue;
    }

    const row = mk('div', undefined, `tt-loy-priv-row tt-loyalty-tier-col is-tier-${tCol.key.toLowerCase()}${isCurrent ? ' is-current' : ''}`);
    row.setAttribute('data-tier-col', tCol.key);
    row.setAttribute('data-tier-locked', 'false');
    row.setAttribute('data-tier-min-points', String(tCol.minPoints ?? 0));

    const cTier = mk('div', undefined, 'tt-loy-priv-cell is-tier');
    const icoBox = mk('span', undefined, `tt-loy-tier-ico is-${tCol.key.toLowerCase()}`);
    icoBox.append(createCtvSvgIcon(d, tCol.key === 'DIAMOND' ? 'diamond' : 'star', 18));
    cTier.append(icoBox, mk('strong', tCol.label));
    if (isCurrent) cTier.append(mk('span', 'Hạng hiện tại', 'tt-status-chip tt-loy-cur-chip'));

    const cPts = mk('div', undefined, 'tt-loy-priv-cell is-pts');
    cPts.append(
      mk('strong', tCol.minPointsText.replace(/\s*điểm$/i, '')),
      d.createTextNode(' '),
      mk('small', 'điểm')
    );

    const cRate = mk('div', undefined, 'tt-loy-priv-cell is-rate');
    cRate.append(
      mk('strong', tCol.webRateText, 'tt-loy-rate-accent'),
      mk('small', 'Tích điểm Web')
    );

    const cBday = mk('div', undefined, 'tt-loy-priv-cell is-bday');
    cBday.append(
      mk('strong', tCol.birthdayVoucherText),
      mk('small', 'voucher')
    );

    row.append(cTier, cPts, cRate, cBday);
    rowsWrap.append(row);
  }
  sec.append(rowsWrap);

  const foot = mk('div', undefined, 'tt-loy-priv-foot');
  const convEl = mk('p', LOYALTY_CONVERSION_FOOTER_VI, 'p4note tt-loy-conv-note');
  convEl.setAttribute('data-ctv-conversion-note', '1');
  const outsideNote = mk('p', OUTSIDE_WEB_LOYALTY_NOTE_VI, 'tt-loyalty-outside-note');
  outsideNote.setAttribute('data-ctv-outside-web-note', '1');
  foot.append(convEl, outsideNote);
  sec.append(foot);

  return sec;
}

function buildTierBenefitsAndProgressBlock(d, {
  tierPoints = 0,
  tierSchedule = null,
  tierState = null,
  nowMs = Date.now(),
  recognizedMinTierKey = '',
  includeProgressBar = true,
  onOpenHelp = null
} = {}) {
  const mk = (tag, text, cls) => {
    const n = d.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (cls) n.className = cls;
    return n;
  };
  const sched = tierSchedule || resolveEffectiveLoyaltyTiersClient({}, nowMs);
  const st = tierState || resolveCtvTier(tierPoints, sched, { nowMs, recognizedMinTierKey });
  const activeTiers = Array.isArray(sched.activeTiers) && sched.activeTiers.length
    ? sched.activeTiers
    : CTV_TIER_BENEFITS_V6107;

  const wrap = mk('div', undefined, 'tt-loyalty-tier-benefits');
  wrap.setAttribute('data-ctv-tier-benefits-table', '1');
  wrap.setAttribute('data-tier-active-schedule', String(sched.activeSchedule || 'POLICY_2027'));

  // Always show the finalized IMG_13 2027 Privileges Table directly on page
  const priv2027 = buildPrivileges2027Section(d, {
    currentTierKey: st.key,
    asPrimaryTable: false,
    onOpenHelp
  });

  if (sched.isPostEffectiveDate) {
    wrap.append(priv2027);
  } else {
    // Before 01/01/2027: show 2027 table cleanly on page + keep pre-2027 schedule in a compact transition section
    // so live 2026 progress & legacy thresholds remain transparent and 100% consistent.
    if (sched.transitionBannerVi) {
      const transNote = mk('p', sched.transitionBannerVi, 'quote-alert tt-loyalty-transition-note');
      transNote.setAttribute('data-ctv-tier-transition-note', '1');
      wrap.append(transNote);
    }

    const legacyDetails = mk('details', undefined, 'tt-loy-legacy-2026-details');
    legacyDetails.setAttribute('data-ctv-legacy-2026-details', '1');
    legacyDetails.append(mk('summary', 'Xem mốc xét hạng hiện hành đến 31/12/2026 (Vàng 100 · Kim cương 500 điểm)'));
    const tierColsGrid = mk('div', undefined, 'tt-loyalty-tier-grid tt-loyalty-tier-grid-compact');
    for (const tCol of activeTiers) {
      const isLocked = tCol.locked === true || tCol.comingSoon === true || tCol.configured === false;
      const isCurrent = !isLocked && st.key === tCol.key;
      const card = mk('div', undefined, 'tt-loyalty-tier-col' + (isCurrent ? ' is-current' : '') + (isLocked ? ' is-locked' : ''));
      card.setAttribute('data-tier-col', tCol.key);
      card.setAttribute('data-tier-locked', isLocked ? 'true' : 'false');
      if (!isLocked) card.setAttribute('data-tier-min-points', String(tCol.minPoints ?? 0));
      const colHead = mk('div', undefined, 'tt-loyalty-tier-col-head');
      colHead.append(mk('strong', tCol.shortLabel || tCol.label));
      if (isLocked) {
        const lockTag = mk('span', 'Sắp ra mắt', 'tt-status-chip');
        lockTag.setAttribute('data-tier-coming-soon', '1');
        colHead.append(lockTag);
      } else if (isCurrent) {
        colHead.append(mk('span', 'Hạng hiện tại', 'tt-status-chip'));
      }
      card.append(colHead);
      if (isLocked) {
        card.append(mk('div', 'Quyền lợi đang được hoàn thiện.', 'p4note'));
      } else {
        card.append(
          mk('div', `Ngưỡng: ${tCol.minPointsText}`, 'p4note'),
          mk('div', `Đặt Web: ${tCol.webRateText}`),
          mk('div', `Voucher sinh nhật: ${tCol.birthdayVoucherText}`)
        );
      }
      tierColsGrid.append(card);
    }
    legacyDetails.append(tierColsGrid);
    wrap.append(legacyDetails, priv2027);
  }

  // Unified tier progress bar strictly sourced from the exact same activeTiers
  const nextTier = st.nextTier || null;
  const targetPts = nextTier ? Math.max(1, Number(nextTier.minPoints || 0)) : Math.max(1, Number(st.minPoints || 1));
  const pct = nextTier ? Math.max(0, Math.min(100, Math.round((tierPoints / targetPts) * 100))) : 100;
  const progressText = nextTier
    ? `Còn ${st.pointsToNextTier} điểm xếp hạng nữa để lên ${nextTier.fullLabel || nextTier.label} (ngưỡng ${nextTier.minPointsText}).`
    : 'Bạn đang ở hạng Kim cương cao nhất đang mở (Platinum: Sắp ra mắt).';

  if (includeProgressBar) {
    const progressBarWrap = mk('div', undefined, 'tt-loyalty-tier-progress-wrap');
    progressBarWrap.setAttribute('data-ctv-tier-progress-bar', '1');
    progressBarWrap.setAttribute('data-tier-progress-target', nextTier ? String(nextTier.minPoints) : 'MAX');
    progressBarWrap.setAttribute('data-tier-points-to-next', String(st.pointsToNextTier || 0));
    const track = mk('div', undefined, 'tt-progress-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(pct));
    const fill = mk('div', undefined, 'tt-progress-fill');
    fill.style.width = `${pct}%`;
    track.append(fill);
    progressBarWrap.append(track);
    const progressNote = mk('p', `Tiến độ lên hạng: ${progressText}`, 'p4note');
    progressNote.setAttribute('data-ctv-loyalty-progress', '1');
    progressBarWrap.append(progressNote);
    if (st.protectedByRecognizedFloor) {
      const floorNote = mk('p', `Hạng đã công nhận (${st.label}) được bảo lưu, không bị hạ hạng khi đổi mốc.`, 'p4note');
      floorNote.setAttribute('data-ctv-recognized-floor-note', '1');
      progressBarWrap.append(floorNote);
    }
    wrap.append(progressBarWrap);
  }

  return { wrap, progressText, pct, nextTier, targetPts };
}

function buildCtvOfferHelpPopover(d, {
  btnAttr = 'data-ctv-vault-help-btn',
  popAttr = 'data-ctv-vault-help-popover',
  includeExtendedRules = false,
  onOpenLoyaltyRules = null
} = {}) {
  const mk = (tag, text, cls) => {
    const n = d.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (cls) n.className = cls;
    return n;
  };
  const helpBtn = mk('button', '?', 'action soft tt-loyalty-help-btn');
  helpBtn.type = 'button';
  helpBtn.setAttribute(btnAttr, '1');
  helpBtn.setAttribute('aria-label', 'Hướng dẫn tích điểm và dùng ưu đãi trên Web');
  helpBtn.setAttribute('aria-expanded', 'false');
  helpBtn.style.cssText = 'width:26px;height:26px;min-width:26px;padding:0;border-radius:999px;font-weight:800;font-size:13px;line-height:1';

  const helpPop = mk('div', undefined, 'tt-loyalty-help-popover');
  helpPop.setAttribute(popAttr, '1');
  helpPop.setAttribute('role', 'region');
  helpPop.hidden = true;
  helpPop.style.cssText = 'margin:8px 0;padding:10px 12px;border:1px solid #D9CFC4;border-radius:10px;background:#FFFDF9;font-size:13px;line-height:1.5';

  const mainCopy = mk('p', CTV_OFFER_HELP_TEXT_MUC_E);
  mainCopy.setAttribute('data-offer-help-copy', '1');
  mainCopy.style.cssText = 'margin:0 0 6px';
  helpPop.append(mainCopy);

  const rulesDetail = mk('ul', undefined, 'tt-policy-list');
  rulesDetail.setAttribute('data-loyalty-rules-inline-detail', '1');
  rulesDetail.style.cssText = 'margin:6px 0 0;padding-left:18px;font-size:12.5px';
  rulesDetail.append(
    mk('li', 'Tích điểm đặt trên Web theo hạng: Bạc 5 điểm/đêm · Vàng 6 điểm/đêm · Kim cương 7 điểm/đêm (Platinum sắp ra mắt).'),
    mk('li', OUTSIDE_WEB_LOYALTY_NOTE_VI),
    mk('li', 'Voucher sinh nhật: tự động cấp theo ngày sinh, hạn dùng 30 ngày, áp dụng đơn Khách sạn/Villa/Combo >= 1.000.000đ.'),
    mk('li', 'Tối đa 1 voucher/đơn, không cộng dồn, không quy đổi tiền mặt hay trả lại tiền thừa.')
  );
  if (!includeExtendedRules) rulesDetail.hidden = true;

  const rulesLink = mk('button', LOYALTY_RULES_LINK_LABEL, 'tt-sbm-copy-btn tt-loyalty-rules-link');
  rulesLink.type = 'button';
  rulesLink.setAttribute('data-loyalty-rules-link', '1');
  rulesLink.style.cssText = 'border:0;background:transparent;padding:0;color:#9F1239;font:inherit;font-size:12px;font-weight:700;text-decoration:underline;cursor:pointer';
  rulesLink.onclick = () => {
    if (typeof onOpenLoyaltyRules === 'function') {
      onOpenLoyaltyRules();
      return;
    }
    rulesDetail.hidden = !rulesDetail.hidden;
  };

  helpPop.append(rulesLink, rulesDetail);

  helpBtn.onclick = () => {
    const nextOpen = helpPop.hidden;
    helpPop.hidden = !nextOpen;
    helpBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
  };

  return { helpBtn, helpPop };
}

export function renderCtvVoucherVaultPanel(container, {
  loyaltySummary = null,
  loyaltyConfig = null,
  activeTiers = null,
  tierSchedule = null,
  voucherPrograms = null,
  vouchers = [],
  nowMs = Date.now(),
  onRedeemVoucher = null,
  onClaimWelcome = null,
  onCopyCode = null,
  onOpenLoyaltyRules = null,
  showPointCounters = true,
  doc = null
} = {}) {
  if (!container) return null;
  const d = doc || container.ownerDocument || globalThis.document;
  const mkNode = (tag, text, cls) => {
    const n = d.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (cls) n.className = cls;
    return n;
  };
  const mkBtn = (label, onClick, cls = 'action soft') => {
    const b = mkNode('button', label, cls);
    b.type = 'button';
    b.onclick = onClick;
    return b;
  };

  const sum = loyaltySummary && typeof loyaltySummary === 'object' ? loyaltySummary : {};
  const cfg = loyaltyConfig || DEFAULT_LOYALTY_CONFIG;
  const pointValue = Number(cfg.pointValueVnd || 1000);
  const usablePoints = Math.max(0, Number(sum.usablePoints ?? 0));
  const tierPoints = Math.max(0, Number(sum.tierPoints ?? usablePoints));
  const pendingPoints = Math.max(0, Number(sum.pendingPoints ?? 0));
  const pointDebt = Math.max(0, Number(sum.pointDebt ?? 0));
  const effSchedule = resolveEffectiveLoyaltyTiersClient({
    ...cfg,
    activeTiers: activeTiers || tierSchedule?.activeTiers || sum.activeTiers,
    tierSchedule: tierSchedule || sum.tierSchedule
  }, nowMs);
  const recognizedFloor = String(sum.recognizedMinTierKey || sum.tierKey || '').trim().toUpperCase();
  const tierState = resolveCtvTier(tierPoints, effSchedule, { nowMs, recognizedMinTierKey: recognizedFloor });
  const tierLabel = String(sum.tierLabel || tierState.label || 'Hạng Bạc');
  const redeemLockedByDebt = pointDebt > 0;

  const vp = voucherPrograms && typeof voucherPrograms === 'object' ? voucherPrograms : {};
  const birthdayCfg = {
    ...DEFAULT_CTV_VOUCHER_PROGRAMS.BIRTHDAY,
    ...(vp.BIRTHDAY || vp.birthday || {})
  };
  const welcomeCfg = {
    ...DEFAULT_CTV_VOUCHER_PROGRAMS.WELCOME,
    ...(vp.WELCOME || vp.welcome || {})
  };
  const redeemCfg = {
    ...DEFAULT_CTV_VOUCHER_PROGRAMS.POINT_REDEEM,
    ...(vp.POINT_REDEEM || vp.pointRedeem || {})
  };
  const welcomeEnabled = welcomeCfg.enabled === true;
  const redeemEnabled = redeemCfg.enabled === true;
  const tiers = Array.isArray(redeemCfg.tiers) && redeemCfg.tiers.length
    ? redeemCfg.tiers
    : DEFAULT_CTV_VOUCHER_PROGRAMS.POINT_REDEEM.tiers;

  const vault = mkNode('section', undefined, 'p4block tt-ctv-voucher-vault');
  vault.setAttribute('data-ctv-voucher-vault', '1');
  vault.setAttribute('aria-label', 'Kho ưu đãi CTV');

  const head = mkNode('div', undefined, 'tt-vault-head');
  const headRow = mkNode('div', undefined, 'tt-vault-head-row');
  headRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:nowrap';
  const vaultHelp = buildCtvOfferHelpPopover(d, {
    btnAttr: 'data-ctv-vault-help-btn',
    popAttr: 'data-ctv-vault-help-popover',
    includeExtendedRules: false,
    onOpenLoyaltyRules
  });
  // T31-7 (v6.11.41): Đưa 2 đoạn giải thích dài lặp lại vào popover nút ? (không chiếm chiều cao phía trên danh sách voucher)
  const vaultSummaryCopy = mkNode(
    'p',
    `${tierLabel} · Chỉ áp dụng khi tự đặt trên Web: Voucher Sinh nhật (30 ngày, đơn >= 1.000.000đ), Voucher Chào mừng (60 ngày) & Đổi điểm lấy Voucher (180 ngày).`,
    'p4note'
  );
  vaultSummaryCopy.style.cssText = 'margin:6px 0 4px';
  const webOnlyRules = mkNode(
    'p',
    'Quy định áp dụng (Web-only): CTV đăng nhập tự chọn trực tiếp khi đặt trên Web · Tối đa 1 voucher/đơn · Không cộng dồn · Không quy đổi tiền mặt và không trả lại tiền thừa.',
    'p4note tt-vault-web-rules'
  );
  webOnlyRules.setAttribute('data-ctv-voucher-rules', '1');
  webOnlyRules.style.cssText = 'margin:0 0 6px';
  vaultHelp.helpPop.append(vaultSummaryCopy, webOnlyRules);

  const vaultTitleEl = mkNode('h3', 'Kho ưu đãi CTV', 'tt-vault-title');
  vaultTitleEl.style.cssText = 'margin:0;min-width:0;flex:1 1 auto';
  vaultHelp.helpBtn.style.flexShrink = '0';
  headRow.append(vaultTitleEl, vaultHelp.helpBtn);
  head.append(headRow, vaultHelp.helpPop);
  vault.append(head);

  if (showPointCounters) {
    const statGrid = mkNode('div', undefined, 'tt-loyalty-stats tt-vault-points-grid');
    statGrid.setAttribute('data-ctv-points-summary', '1');
    statGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin:10px 0';
    for (const [statKey, statLabel, statValue, subHint] of [
      ['tier-points', 'Điểm xếp hạng', String(tierPoints), `${tierLabel} · Không giảm khi đổi điểm`],
      ['usable', 'Điểm khả dụng', String(usablePoints), `${formatVndDot(usablePoints * pointValue)} · Đổi voucher 50.000/100.000/150.000/200.000đ`],
      ['pending', 'Điểm chờ', String(pendingPoints), 'Cộng sau check-out & thu đủ 100%']
    ]) {
      const box = mkNode('div', undefined, 'tt-loyalty-stat');
      box.setAttribute('data-ctv-loyalty-stat', statKey);
      box.style.cssText = 'border:1px solid #E8E2DA;border-radius:12px;padding:10px 12px;background:#fff';
      box.append(mkNode('div', statLabel, 'p4note'));
      const valEl = mkNode('strong', statValue);
      valEl.style.cssText = 'display:block;font-size:18px;margin-top:2px';
      box.append(valEl, mkNode('small', subHint, 'p4note'));
      statGrid.append(box);
    }
    vault.append(statGrid);

    const tierBlock = buildTierBenefitsAndProgressBlock(d, {
      tierPoints,
      tierSchedule: effSchedule,
      tierState,
      nowMs,
      recognizedMinTierKey: recognizedFloor
    });
    vault.append(tierBlock.wrap);
  }

  if (redeemLockedByDebt) {
    const debtNotice = mkNode(
      'div',
      `Công nợ điểm đang khấu trừ (pointDebt): ${pointDebt} điểm — tạm khóa đổi điểm lấy voucher cho đến khi bù đủ công nợ ở các đơn hoàn tất kế tiếp.`,
      'quote-alert tt-loyalty-debt-note'
    );
    debtNotice.setAttribute('data-ctv-point-debt', String(pointDebt));
    debtNotice.setAttribute('data-ctv-redeem-locked', '1');
    vault.append(debtNotice);
  }

  const sourcesWrap = mkNode('div', undefined, 'tt-vault-sources');

  const buildCompactProgramCard = ({
    sourceKey,
    enabled,
    title,
    valueSummary,
    expirySummary,
    statusLabel,
    statusActive = false,
    detailNodes = [],
    actionNodes = []
  }) => {
    const card = mkNode('article', undefined, 'catalog-card tt-vault-source-card tt-vault-prog-compact');
    card.setAttribute('data-voucher-source', sourceKey);
    card.setAttribute('data-program-enabled', enabled ? 'true' : 'false');

    const topRow = mkNode('div', undefined, 'tt-vault-prog-top');
    topRow.append(
      mkNode('strong', title, 'tt-vault-prog-name'),
      mkNode('span', statusLabel, `tt-status-chip tt-vault-prog-status${statusActive ? ' is-open' : ' is-off'}`)
    );

    const metaRow = mkNode('div', undefined, 'tt-vault-prog-meta-row');
    metaRow.append(
      mkNode('span', `${valueSummary} · ${expirySummary}`, 'tt-vault-prog-meta')
    );

    const detailBody = mkNode('div', undefined, 'tt-vault-prog-detail');
    detailBody.setAttribute('data-voucher-detail-body', sourceKey);
    detailBody.hidden = true;
    for (const dn of detailNodes) detailBody.append(dn);

    const detailToggle = mkBtn('Chi tiết', () => {
      const nextOpen = detailBody.hidden;
      detailBody.hidden = !nextOpen;
      detailToggle.textContent = nextOpen ? 'Thu gọn' : 'Chi tiết';
      detailToggle.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    }, 'tt-vault-detail-toggle');
    detailToggle.setAttribute('data-voucher-detail-toggle', sourceKey);
    detailToggle.setAttribute('aria-expanded', 'false');
    metaRow.append(detailToggle);

    card.append(topRow, metaRow);
    for (const an of actionNodes) card.append(an);
    card.append(detailBody);
    return card;
  };

  // Source 0: Voucher Sinh nhật CTV (hạn 30 ngày, đơn >= 1.000.000đ, chỉ áp trên Web)
  const bdayEnabled = birthdayCfg.enabled !== false;
  const bdayCard = buildCompactProgramCard({
    sourceKey: 'BIRTHDAY',
    enabled: bdayEnabled,
    title: birthdayCfg.title || 'Voucher Sinh nhật CTV',
    valueSummary: '50.000đ – 200.000đ',
    expirySummary: `Hạn ${Number(birthdayCfg.expiryDays || 30)} ngày`,
    statusLabel: bdayEnabled ? 'Đang mở' : 'Chưa mở',
    statusActive: bdayEnabled,
    detailNodes: [
      mkNode('p', 'Bạc: 50.000đ · Vàng: 100.000đ · Kim cương: 200.000đ (Platinum: Sắp ra mắt).', 'p4note'),
      mkNode('p', `Tự động cấp vào dịp sinh nhật · Hạn dùng ${Number(birthdayCfg.expiryDays || 30)} ngày từ ngày sinh · Đơn Khách sạn/Villa/Combo từ ${formatVndDot(birthdayCfg.minOrderVnd || 1000000)} · Chỉ CTV tự chọn trên Web (1 voucher/đơn, 1 lần/năm).`, 'p4note')
    ]
  });
  sourcesWrap.append(bdayCard);

  // Source 1: Voucher Chào mừng 200.000đ (60 ngày · Quỹ Commit/Voucher)
  const welcomeDetails = [
    mkNode('p', `Giá trị: ${formatVndDot(welcomeCfg.valueVnd || 200000)} · Hạn dùng ${Number(welcomeCfg.expiryDays || 60)} ngày · Phạm vi: Quỹ Commit/Voucher (đơn Web đầu tiên).`, 'p4note')
  ];
  const welcomeActions = [];
  if (!welcomeEnabled) {
    const offNote = mkNode(
      'p',
      'Chương trình Voucher Chào mừng 200.000đ hiện chưa mở áp dụng. Khi Times Travel kích hoạt đợt ưu đãi, quyền lợi sẽ tự hiển thị tại đây.',
      'p4note tt-vault-off-note'
    );
    offNote.setAttribute('data-program-off-notice', 'WELCOME');
    welcomeDetails.push(offNote);
  } else if (typeof onClaimWelcome === 'function') {
    const claimBtn = mkBtn('Nhận Voucher Chào mừng', () => onClaimWelcome(welcomeCfg), 'action p4primary');
    claimBtn.setAttribute('data-claim-welcome-btn', '1');
    welcomeActions.push(claimBtn);
  }
  const welcomeCard = buildCompactProgramCard({
    sourceKey: 'WELCOME',
    enabled: welcomeEnabled,
    title: welcomeCfg.title || 'Voucher Chào mừng 200.000đ',
    valueSummary: formatVndDot(welcomeCfg.valueVnd || 200000),
    expirySummary: `Hạn ${Number(welcomeCfg.expiryDays || 60)} ngày`,
    statusLabel: welcomeEnabled ? 'Đang mở áp dụng' : 'Chưa mở áp dụng',
    statusActive: welcomeEnabled,
    detailNodes: welcomeDetails,
    actionNodes: welcomeActions
  });
  sourcesWrap.append(welcomeCard);

  // Source 2: Đổi điểm lấy Voucher (50/100/150/200 điểm = 50k/100k/150k/200k · 180 ngày · Toàn hệ thống)
  const redeemDetails = [
    mkNode('p', `Hạn dùng ${Number(redeemCfg.expiryDays || 180)} ngày · Phạm vi: Toàn hệ thống · Giữ mã ${Number(redeemCfg.holdHours || 24)}h khi tạo đơn.`, 'p4note')
  ];
  if (!redeemEnabled) {
    const offNote = mkNode(
      'p',
      'Chương trình Đổi điểm lấy Voucher hiện chưa mở áp dụng. Điểm khả dụng của bạn vẫn được bảo lưu an toàn để dùng khi mở chương trình.',
      'p4note tt-vault-off-note'
    );
    offNote.setAttribute('data-program-off-notice', 'POINT_REDEEM');
    redeemDetails.push(offNote);
  }

  const legacyRedeemWrap = mkNode('div', undefined, 'tt-loy-m10-redeem-main');
  const tierGrid = mkNode('div', undefined, 'tt-redeem-tiers tt-loy-m10-redeem-grid');
  tierGrid.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:8px';
  const legacyFooter = mkNode('div', undefined, 'tt-loy-m10-redeem-footer');
  legacyFooter.setAttribute('data-ctv-redeem-footer', '1');

  const legacyState = {
    selectedPoints: null,
    confirmOpen: false
  };
  const firstLegacyEligible = redeemEnabled && !redeemLockedByDebt
    ? tiers.find((t) => usablePoints >= Math.max(1, Number(t.points) || 50))
    : null;
  if (firstLegacyEligible) {
    legacyState.selectedPoints = Math.max(1, Number(firstLegacyEligible.points) || 50);
  }

  const renderLegacyRedeemTiers = () => {
    tierGrid.replaceChildren();
    legacyFooter.replaceChildren();
    for (const tier of tiers) {
      const pts = Math.max(1, Number(tier.points) || 50);
      const vnd = Math.max(1000, Number(tier.valueVnd) || pts * pointValue);
      const isEligible = redeemEnabled && !redeemLockedByDebt && usablePoints >= pts;
      const isSelected = legacyState.selectedPoints !== null && Number(legacyState.selectedPoints) === pts;
      const tBtn = mkNode(
        'button',
        undefined,
        `tt-loy-m10-redeem-tile tt-redeem-tier-btn${isEligible ? ' is-eligible' : ' is-insufficient'}${isSelected ? ' is-selected' : ''}`
      );
      tBtn.type = 'button';
      tBtn.setAttribute('data-redeem-tier-points', String(pts));
      tBtn.setAttribute('data-redeem-tier-vnd', String(vnd));
      tBtn.setAttribute('data-redeem-eligible', isEligible ? 'true' : 'false');
      tBtn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      if (!redeemEnabled || redeemLockedByDebt) {
        tBtn.disabled = true;
      }
      if (redeemLockedByDebt) tBtn.setAttribute('data-redeem-locked', 'debt');
      tBtn.append(
        mkNode('strong', formatVndDot(vnd), 'tt-loy-m10-tile-vnd'),
        mkNode('span', `${formatPointsDotVi(pts)} điểm`, 'tt-loy-m10-tile-pts')
      );
      tBtn.onclick = () => {
        if (!redeemEnabled || redeemLockedByDebt) return;
        legacyState.selectedPoints = pts;
        legacyState.confirmOpen = false;
        renderLegacyRedeemTiers();
      };
      tierGrid.append(tBtn);
    }

    if (!redeemEnabled || redeemLockedByDebt) return;

    const selTier = tiers.find(
      (t) => legacyState.selectedPoints !== null && Number(t.points) === Number(legacyState.selectedPoints)
    ) || tiers[0];
    const selPts = Math.max(1, Number(selTier?.points) || 50);
    const selVnd = Math.max(1000, Number(selTier?.valueVnd) || selPts * pointValue);

    if (usablePoints < selPts) {
      const missingPts = selPts - usablePoints;
      const shortEl = mkNode('p', undefined, 'tt-loy-m10-shortfall');
      shortEl.setAttribute('data-ctv-redeem-shortfall', '1');
      shortEl.append(
        d.createTextNode('Bạn cần thêm '),
        mkNode('strong', `${formatPointsDotVi(missingPts)} điểm`, 'tt-loy-m10-shortfall-num'),
        d.createTextNode(` để đổi voucher ${formatVndDot(selVnd)}.`)
      );
      legacyFooter.append(shortEl);
      return;
    }

    if (!legacyState.confirmOpen) {
      const actBar = mkNode('div', undefined, 'tt-loy-m10-redeem-cta-bar');
      const eligHint = mkNode(
        'p',
        `Đủ điểm đổi · Trừ ${formatPointsDotVi(selPts)} điểm khả dụng (điểm xếp hạng vẫn giữ nguyên).`,
        'tt-loy-m10-elig-hint'
      );
      const triggerBtn = mkBtn(`Đổi voucher ${formatVndDot(selVnd)}`, () => {
        legacyState.confirmOpen = true;
        renderLegacyRedeemTiers();
      }, 'action tt-loy-m10-redeem-btn');
      triggerBtn.setAttribute('data-ctv-redeem-trigger-btn', '1');
      actBar.append(eligHint, triggerBtn);
      legacyFooter.append(actBar);
    } else {
      const confirmBox = mkNode('div', undefined, 'tt-loy-m10-confirm-box');
      confirmBox.setAttribute('data-ctv-redeem-confirm-box', '1');
      confirmBox.setAttribute('role', 'region');
      confirmBox.append(
        mkNode('strong', `Xác nhận đổi voucher ${formatVndDot(selVnd)}`, 'tt-loy-m10-confirm-title'),
        mkNode(
          'p',
          `Trừ ${formatPointsDotVi(selPts)} điểm khả dụng để nhận voucher ${formatVndDot(selVnd)} (hạn dùng ${Number(redeemCfg.expiryDays || 180)} ngày khi đặt trên Web). Điểm xếp hạng không bị giảm.`,
          'tt-loy-m10-confirm-desc'
        )
      );
      const confirmActs = mkNode('div', undefined, 'tt-loy-m10-confirm-acts');
      const confirmBtn = mkBtn('Xác nhận đổi', () => {
        if (usablePoints < selPts) return;
        legacyState.confirmOpen = false;
        onRedeemVoucher?.({ points: selPts, valueVnd: selVnd });
      }, 'action tt-loy-m10-redeem-btn');
      confirmBtn.setAttribute('data-ctv-redeem-confirm-btn', '1');
      const cancelBtn = mkBtn('Hủy', () => {
        legacyState.confirmOpen = false;
        renderLegacyRedeemTiers();
      }, 'action soft tt-loy-m10-cancel-btn');
      cancelBtn.setAttribute('data-ctv-redeem-cancel-btn', '1');
      confirmActs.append(confirmBtn, cancelBtn);
      confirmBox.append(confirmActs);
      legacyFooter.append(confirmBox);
    }
  };
  renderLegacyRedeemTiers();
  legacyRedeemWrap.append(tierGrid, legacyFooter);

  const redeemActions = [];
  if (redeemEnabled) {
    redeemActions.push(legacyRedeemWrap);
  } else {
    redeemDetails.push(legacyRedeemWrap);
  }
  const redeemCard = buildCompactProgramCard({
    sourceKey: 'POINT_REDEEM',
    enabled: redeemEnabled,
    title: redeemCfg.title || 'Đổi điểm lấy Voucher',
    valueSummary: '50.000đ – 200.000đ',
    expirySummary: `Hạn ${Number(redeemCfg.expiryDays || 180)} ngày`,
    statusLabel: redeemEnabled ? 'Đang mở áp dụng' : 'Chưa mở áp dụng',
    statusActive: redeemEnabled,
    detailNodes: redeemDetails,
    actionNodes: redeemActions
  });
  sourcesWrap.append(redeemCard);
  vault.append(sourcesWrap);

  // Active & Historical Vouchers List with 24h hold countdown status
  const listWrap = mkNode('div', undefined, 'tt-vault-voucher-list');
  listWrap.setAttribute('data-ctv-voucher-list', '1');
  const vList = Array.isArray(vouchers) ? vouchers : [];
  listWrap.append(mkNode('h4', `Voucher của tôi (${vList.length})`));

  if (!vList.length) {
    listWrap.append(mkNode('p', 'Chưa có voucher nào trong Kho ưu đãi của bạn.', 'p4note'));
  } else {
    for (const v of vList) {
      if (!v || typeof v !== 'object') continue;
      const st = resolveVoucherDisplayState(v, nowMs);
      const codeStr = String(v.voucherCode || v.code || '').trim();
      const rawSrc = String(v.sourceType || '').toUpperCase();
      const srcType = (rawSrc === 'BIRTHDAY' || /^BDAY\d{4}-/i.test(codeStr))
        ? 'BIRTHDAY'
        : (rawSrc === 'WELCOME' ? 'WELCOME' : 'POINT_REDEEM');
      const srcBadge = srcType === 'BIRTHDAY'
        ? 'Sinh nhật · 30 ngày · Đơn >= 1.000.000đ · Chỉ áp trên Web'
        : (srcType === 'WELCOME'
          ? 'Chào mừng · 60 ngày · Quỹ Commit/Voucher'
          : 'Đổi điểm · 180 ngày · Toàn hệ thống');
      const card = mkNode('article', undefined, 'catalog-card tt-voucher-item');
      card.setAttribute('data-voucher-id', String(v.id || v.voucherCode || v.code || ''));
      card.setAttribute('data-voucher-source', srcType);
      card.setAttribute('data-voucher-status', st.statusKey);

      const top = mkNode('div', undefined, 'tt-fav-top');
      top.append(
        mkNode('strong', v.title || v.name || (srcType === 'BIRTHDAY' ? 'Voucher Sinh nhật CTV' : (srcType === 'WELCOME' ? 'Voucher Chào mừng 200.000đ' : 'Voucher Times Travel'))),
        mkNode('span', st.label, st.isUrgent ? 'quote-alert tt-voucher-status-pill' : 'tt-status-chip tt-voucher-status-pill')
      );
      card.append(top);
      card.append(mkNode('p', srcBadge + (Number(v.valueVnd) > 0 ? ` · Trị giá ${formatVndDot(v.valueVnd)}` : ''), 'p4note'));

      if (st.countdownText) {
        const holdEl = mkNode('p', st.statusKey === 'HELD' ? `${st.label} · ${st.countdownText}` : st.countdownText, 'quote-alert tt-voucher-hold-countdown');
        holdEl.setAttribute('data-voucher-hold-countdown', '1');
        card.append(holdEl);
      }

      if (codeStr) {
        const cRow = mkNode('div', undefined, 'p4controls');
        cRow.append(mkNode('span', codeStr, 'tt-voucher-code'));
        const copyFeedback = mkNode('span', '', 'p4note');
        cRow.append(mkBtn('Sao chép mã', async () => {
          if (typeof onCopyCode === 'function') {
            onCopyCode(codeStr);
            copyFeedback.textContent = 'Đã sao chép mã ' + codeStr;
            return;
          }
          try {
            await globalThis.navigator?.clipboard?.writeText?.(codeStr);
            copyFeedback.textContent = 'Đã sao chép mã ' + codeStr;
          } catch (_) {
            copyFeedback.textContent = 'Mã ưu đãi: ' + codeStr;
          }
        }));
        card.append(cRow, copyFeedback);
      }

      if (v.expiresAt) {
        card.append(mkNode('p', 'Hạn dùng: ' + viDate(String(v.expiresAt).slice(0, 10)), 'p4note'));
      }
      if (v.conditions || v.terms) {
        card.append(mkNode('p', v.conditions || v.terms, 'p4text'));
      }
      listWrap.append(card);
    }
  }

  vault.append(listWrap);
  container.append(vault);
  return vault;
}

const STORAGE_PREFIX = 'tt_ctv_hub_v4:';

function safeJsonParse(raw, fallback) {
  try { return JSON.parse(raw); } catch (_) { return fallback; }
}

export function hotelContentFingerprint(hotel) {
  if (!hotel) return '';
  return [
    hotel.minPrice ?? '',
    hotel.pricingStatus || '',
    (hotel.programBadges || []).join(','),
    (hotel.specialTypes || []).join(','),
    hotel.status || '',
    hotel.updatedAt ? String(hotel.updatedAt).slice(0, 10) : ''
  ].join('|');
}

export function detectFavoriteUpdates(favoritesMap = {}, hotels = []) {
  const byId = new Map((hotels || []).map(h => [h.id, h]));
  const updatedIds = [];
  const newAlerts = [];
  for (const [hid, rec] of Object.entries(favoritesMap || {})) {
    const h = byId.get(hid);
    if (!h) continue;
    const fp = hotelContentFingerprint(h);
    if (rec.lastFingerprint && fp && rec.lastFingerprint !== fp) {
      updatedIds.push(hid);
      const alertKey = `${hid}:${fp}`;
      newAlerts.push({
        key: alertKey,
        hotelId: hid,
        hotelName: h.hotelName,
        summary: FAVORITE_COPY.pushTemplate(h.hotelName),
        updatedAt: h.updatedAt || new Date().toISOString(),
        read: false
      });
    }
  }
  return { updatedIds, newAlerts };
}

export function createCtvStore(storage = null) {
  const store = storage || (() => { try { return globalThis.localStorage; } catch (_) { return null; } })();
  let scopeKey = 'guest';

  const readState = () => {
    const raw = store?.getItem(STORAGE_PREFIX + scopeKey);
    const parsed = (raw ? safeJsonParse(raw, {}) : {}) || {};
    return {
      favorites: parsed.favorites && typeof parsed.favorites === 'object' ? parsed.favorites : {},
      savedQuotes: Array.isArray(parsed.savedQuotes) ? parsed.savedQuotes : [],
      supportRequests: Array.isArray(parsed.supportRequests) ? parsed.supportRequests : [],
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      watchedProvinces: Array.isArray(parsed.watchedProvinces) ? parsed.watchedProvinces : [],
      pushAsked: Boolean(parsed.pushAsked)
    };
  };

  let state = readState();

  const persist = () => {
    try { store?.setItem(STORAGE_PREFIX + scopeKey, JSON.stringify(state)); } catch (_) {}
  };

  return {
    setScope(uidOrGuest) {
      scopeKey = uidOrGuest ? 'u:' + String(uidOrGuest) : 'guest';
      state = readState();
      return state;
    },
    getState() { return state; },
    isFavorite(hotelId) { return Boolean(state.favorites[hotelId]); },
    favoriteIds() { return Object.keys(state.favorites); },
    hasUnreadUpdate(hotelId) { return Boolean(state.favorites[hotelId]?.hasUnread); },
    unreadCount() { return state.notifications.filter(n => !n.read).length; },
    toggleFavorite(hotel) {
      if (!hotel?.id) return { liked: false };
      if (state.favorites[hotel.id]) {
        delete state.favorites[hotel.id];
        // Stop pending/unread notifications for unfavorited hotel (PDF rule 2.4 #5)
        state.notifications = state.notifications.map(n => n.hotelId === hotel.id ? { ...n, read: true } : n);
        persist();
        return { liked: false, message: 'Đã bỏ theo dõi khách sạn.' };
      }
      state.favorites[hotel.id] = {
        hotelId: hotel.id,
        hotelName: hotel.hotelName || '',
        province: hotel.province || '',
        savedAt: new Date().toISOString(),
        lastFingerprint: hotelContentFingerprint(hotel),
        hasUnread: false
      };
      const shouldAskPush = !state.pushAsked;
      persist();
      return { liked: true, shouldAskPush, message: `${FAVORITE_COPY.saved} · ${FAVORITE_COPY.followHint}` };
    },
    markPushAsked() {
      state.pushAsked = true;
      persist();
    },
    reconcileHotels(hotels) {
      const { updatedIds, newAlerts } = detectFavoriteUpdates(state.favorites, hotels);
      const existingKeys = new Set(state.notifications.map(n => n.key));
      let changed = false;
      for (const hid of updatedIds) {
        if (state.favorites[hid]) {
          state.favorites[hid].hasUnread = true;
          changed = true;
        }
      }
      for (const a of newAlerts) {
        if (!existingKeys.has(a.key)) {
          state.notifications.unshift(a);
          existingKeys.add(a.key);
          changed = true;
        }
      }
      if (state.notifications.length > 50) state.notifications = state.notifications.slice(0, 50);
      if (changed) persist();
      return { updatedIds, newCount: newAlerts.length };
    },
    markHotelRead(hotel) {
      if (!hotel?.id || !state.favorites[hotel.id]) return;
      state.favorites[hotel.id].hasUnread = false;
      state.favorites[hotel.id].lastFingerprint = hotelContentFingerprint(hotel);
      state.notifications = state.notifications.map(n => n.hotelId === hotel.id ? { ...n, read: true } : n);
      persist();
    },
    addSavedQuote(quote) {
      if (!quote?.id) return;
      state.savedQuotes = [quote, ...state.savedQuotes.filter(q => q.id !== quote.id)].slice(0, 40);
      persist();
    },
    deleteSavedQuote(id) {
      state.savedQuotes = state.savedQuotes.filter(q => q.id !== id);
      persist();
    },
    addSupportRequest(req) {
      if (!req?.idempotencyKey) return;
      const idx = state.supportRequests.findIndex(r => r.idempotencyKey === req.idempotencyKey);
      if (idx >= 0) state.supportRequests[idx] = { ...state.supportRequests[idx], ...req };
      else state.supportRequests.unshift(req);
      state.supportRequests = state.supportRequests.slice(0, 60);
      persist();
    },
    toggleWatchedProvince(prov) {
      if (!prov) return;
      if (state.watchedProvinces.includes(prov)) {
        state.watchedProvinces = state.watchedProvinces.filter(p => p !== prov);
      } else {
        state.watchedProvinces = [...state.watchedProvinces, prov].slice(0, 8);
      }
      persist();
    },
    hydrateRemote(remoteProfile) {
      if (!remoteProfile || typeof remoteProfile !== 'object') return;
      if (remoteProfile.favorites && typeof remoteProfile.favorites === 'object') {
        state.favorites = { ...state.favorites, ...remoteProfile.favorites };
      }
      if (Array.isArray(remoteProfile.savedQuotes) && remoteProfile.savedQuotes.length) {
        const byId = new Map(state.savedQuotes.map(q => [q.id, q]));
        for (const q of remoteProfile.savedQuotes) if (q?.id) byId.set(q.id, q);
        state.savedQuotes = [...byId.values()].sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || ''))).slice(0, 40);
      }
      if (Array.isArray(remoteProfile.watchedProvinces) && remoteProfile.watchedProvinces.length) {
        state.watchedProvinces = [...new Set([...state.watchedProvinces, ...remoteProfile.watchedProvinces])].slice(0, 8);
      }
      persist();
    }
  };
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

export function renderCtvDirectRequestForm(host, {
  user = {},
  assignedSalesEmail = '',
  activeSalesList = [],
  onSubmitBooking = null,
  onAskSales = null,
  onCopy = null,
  doc = null
} = {}) {
  if (!host) return null;
  const d = doc || host.ownerDocument || globalThis.document;
  const mk = (tag, text, cls) => {
    const n = d.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = normalizeBookingTextNfc(text);
    if (cls) n.className = cls;
    return n;
  };
  const ADMIN_Q = '__ADMIN_QUEUE__';
  const normAssigned = String(assignedSalesEmail || user?.assignedSalesEmail || user?.ctvAccount?.assignedSalesEmail || '').trim().toLowerCase();
  const winSalesFallback = globalThis?.window?.__ttActiveSalesList
    || globalThis?.window?.__ttSiteContent?.directory?.staff
    || globalThis?.window?.__ttSiteContent?.publicSales
    || [];
  const rawSales = Array.isArray(activeSalesList) && activeSalesList.length
    ? activeSalesList
    : (Array.isArray(user?.activeSalesList) && user.activeSalesList.length
      ? user.activeSalesList
      : winSalesFallback);
  const salesOpts = [];
  const seen = new Set();
  for (const s of rawSales) {
    if (!s) continue;
    if (typeof s === 'object' && (s.active === false || s.departed === true)) continue;
    const email = String(typeof s === 'string' ? s : (s.email || s.salesEmail || '')).trim().toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    const name = normalizeBookingTextNfc(typeof s === 'string' ? email.split('@')[0] : (s.name || s.displayName || email.split('@')[0]));
    salesOpts.push({ email, name, isDefault: email === normAssigned });
  }
  if (normAssigned && normAssigned.includes('@') && !seen.has(normAssigned)) {
    salesOpts.unshift({ email: normAssigned, name: user?.assignedSalesName || normAssigned.split('@')[0], isDefault: true });
  }

  const form = mk('form', undefined, 'p4block tt-ctv-direct-req-form');
  form.setAttribute('data-ctv-direct-request-form', '1');
  form.appendChild(mk('h3', 'Gửi yêu cầu nhanh tới Sales'));

  const grid = mk('div', undefined, 'tt-ctv-direct-grid');

  // Input 1: Sales tiếp nhận
  const salesLbl = mk('label', 'Sales tiếp nhận', 'tt-ctv-direct-field');
  const salesSel = d.createElement('select');
  salesSel.setAttribute('data-ctv-req-field', 'sales');
  for (const s of salesOpts) {
    const o = d.createElement('option');
    o.value = s.email;
    o.textContent = s.isDefault ? `${s.name} (Sales phụ trách)` : `${s.name} (${s.email})`;
    salesSel.appendChild(o);
  }
  const qOpt = d.createElement('option');
  qOpt.value = ADMIN_Q;
  qOpt.textContent = 'Hàng chờ Quản trị';
  salesSel.appendChild(qOpt);
  salesSel.value = salesOpts.find((s) => s.isDefault)?.email || salesOpts[0]?.email || ADMIN_Q;
  salesLbl.appendChild(salesSel);

  // Input 2: Tên khách (tùy chọn)
  const guestLbl = mk('label', 'Tên khách (tùy chọn)', 'tt-ctv-direct-field');
  const guestIn = d.createElement('input');
  guestIn.type = 'text';
  guestIn.maxLength = 120;
  guestIn.placeholder = 'VD: Anh Tuấn / Gia đình chị Lan';
  guestIn.setAttribute('data-ctv-req-field', 'guest');
  guestLbl.appendChild(guestIn);

  grid.append(salesLbl, guestLbl);

  // Input 3: Nội dung gửi Sales
  const bodyLbl = mk('label', 'Nội dung gửi Sales', 'tt-ctv-direct-field tt-ctv-direct-field-wide');
  const bodyTa = d.createElement('textarea');
  bodyTa.rows = 5;
  bodyTa.maxLength = 4000;
  bodyTa.placeholder = CTV_DIRECT_REQUEST_PLACEHOLDER;
  bodyTa.setAttribute('data-ctv-req-field', 'body');
  bodyLbl.appendChild(bodyTa);

  const statusEl = mk('p', '', 'p4note tt-ctv-direct-status');
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('data-ctv-req-status', '1');

  const actRow = mk('div', undefined, 'p4controls');
  const submitBtn = mk('button', 'Gửi yêu cầu tới Sales', 'action p4primary');
  submitBtn.type = 'submit';
  submitBtn.setAttribute('data-ctv-req-submit', '1');
  const copyBtn = mk('button', 'Sao chép mẫu chuẩn', 'action soft');
  copyBtn.type = 'button';
  copyBtn.setAttribute('data-ctv-req-copy', '1');
  actRow.append(submitBtn, copyBtn);

  let currentReqId = '';
  let submitting = false;

  const getSalesMeta = () => {
    const val = salesSel.value;
    if (!val || val === ADMIN_Q) return { email: '', name: 'Hàng chờ Quản trị', isAdminQueue: true };
    const found = salesOpts.find((s) => s.email === val);
    return { email: val, name: found?.name || val, isAdminQueue: false };
  };

  const buildStandardForCurrent = (reqId) => {
    const sm = getSalesMeta();
    return buildCtvRequestStandardText({
      bodyText: bodyTa.value,
      requestId: reqId,
      ctvName: user?.displayName || user?.name || '',
      ctvCode: user?.ctvCode || '',
      ctvPhone: user?.phone || user?.ctvPhone || '',
      salesLabel: sm.name,
      guestName: guestIn.value.trim()
    });
  };

  copyBtn.onclick = async () => {
    if (isEmptyOrGreetingOnlyRequestText(bodyTa.value)) {
      statusEl.textContent = 'Vui lòng nhập nội dung yêu cầu trước khi sao chép.';
      return;
    }
    const formatted = buildStandardForCurrent(currentReqId);
    if (typeof onCopy === 'function') {
      onCopy(formatted);
    } else {
      try { await globalThis.navigator?.clipboard?.writeText?.(formatted); } catch (_) {}
    }
    // NEVER marks request as sent on Copy!
    statusEl.textContent = 'Đã sao chép mẫu chuẩn (chưa gửi hệ thống — bấm "Gửi yêu cầu tới Sales" để ghi nhận).';
  };

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (submitting) return;
    if (isEmptyOrGreetingOnlyRequestText(bodyTa.value)) {
      statusEl.textContent = 'Vui lòng nhập nội dung yêu cầu cụ thể trước khi gửi Sales.';
      return;
    }
    const sm = getSalesMeta();
    const rawBody = normalizeBookingTextNfc(bodyTa.value).trim();
    const reqId = currentReqId || buildClientBookingRequestId({
      entryPoint: 'ctv_corner',
      senderKey: user?.uid || user?.email || 'ctv',
      itemKey: rawBody.slice(0, 60)
    });
    currentReqId = reqId;
    const standardBodyText = buildStandardForCurrent(reqId);
    const payload = {
      intent: 'CONFIRM_BOOKING',
      requestKind: 'CONFIRM_BOOKING',
      entryPoint: 'ctv_corner',
      channel: 'web',
      clientRequestId: reqId,
      idempotencyKey: reqId,
      assignedSalesEmail: sm.email,
      assignedSalesName: sm.name,
      routeToAdminQueue: sm.isAdminQueue,
      guestName: normalizeBookingTextNfc(guestIn.value).trim(),
      ctvUid: String(user?.uid || '').trim(),
      ctvCode: String(user?.ctvCode || '').trim(),
      ctvEmail: String(user?.email || '').trim(),
      ctvName: normalizeBookingTextNfc(user?.displayName || user?.name || '').trim(),
      phone: String(user?.phone || user?.ctvPhone || '').trim(),
      bodyText: rawBody,
      summary: rawBody,
      notes: rawBody,
      standardBodyText
    };
    submitting = true;
    submitBtn.disabled = true;
    statusEl.textContent = 'Đang gửi yêu cầu tới Sales...';
    try {
      let res = null;
      if (typeof onSubmitBooking === 'function') {
        res = await onSubmitBooking(payload);
      } else {
        const token = typeof user?.getToken === 'function' ? String(await user.getToken() || '').trim() : '';
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        const httpRes = await fetch('/api/submit-ticket', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        });
        const json = await httpRes.json().catch(() => null);
        if (!httpRes.ok || !json || json.ok !== true) {
          throw new Error(json?.message || json?.error || `HTTP_${httpRes.status}`);
        }
        res = json;
      }
      if (!res || res.ok !== true) {
        throw new Error(res?.message || res?.error || 'SUBMIT_FAILED');
      }
      const finalId = res.requestId || reqId;
      statusEl.textContent = `Đã gửi yêu cầu thành công tới ${sm.name} · Mã yêu cầu: ${finalId}.`;
      bodyTa.value = '';
      guestIn.value = '';
      currentReqId = '';
    } catch (err) {
      statusEl.textContent = err?.message || 'Chưa gửi được yêu cầu. Vui lòng thử lại.';
    } finally {
      submitting = false;
      submitBtn.disabled = false;
    }
  };

  form.append(grid, bodyLbl, actRow, statusEl);
  host.appendChild(form);
  return form;
}

export function renderCtvCorner(host, {
  store,
  hotels = [],
  incentives = {},
  bookings = [],
  remoteRequests = [],
  loyaltyDetail = null,
  voucherPrograms = null,
  vouchers = null,
  nowMs = Date.now(),
  user = {},
  assignedSalesEmail = '',
  activeSalesList = [],
  initialTab = 'orders',
  onTabChange = null,
  onOpenHotel,
  onEditQuote,
  onCopy,
  onOpenSupport,
  onAskSales,
  onSubmitBooking,
  openBookingModal,
  onEnablePush,
  onSyncProfile,
  onRedeemVoucher,
  onClaimWelcome,
  onConfirmRequest = null,
  onReplyRequest = null,
  getAuthToken = null,
  transport = null,
  apiBaseUrl = '',
  publicTrack = null,
  onBackToPortal = null
}) {
  if (!host) return;
  const resolvedGetAuthToken = typeof getAuthToken === 'function'
    ? getAuthToken
    : (typeof user?.getToken === 'function' ? () => user.getToken() : null);
  const resolvedTrack = (publicTrack && publicTrack.requestCode && publicTrack.trackToken)
    ? publicTrack
    : (!user?.uid ? parsePublicTrackQuery() : null);
  if (resolvedTrack) {
    renderPublicTrackRequestView(host, {
      requestCode: resolvedTrack.requestCode,
      trackToken: resolvedTrack.trackToken,
      transport: typeof transport === 'function' ? transport : globalThis.fetch,
      apiBaseUrl,
      onConfirmRequest,
      onReplyRequest,
      onBackToPortal
    });
    return;
  }
  if (!store) return;
  let activeTab = initialTab === 'vouchers'
    ? 'rewards'
    : (initialTab === 'requests' ? 'orders' : (CTV_HUB_NAV_ITEMS.some((t) => t.id === initialTab) ? initialTab : 'orders'));
  let ordersFilter = initialTab === 'requests' ? 'request' : 'all';
  let ordersSearch = '';
  let inlineComposerOpen = initialTab === 'requests';
  const expandedOrderIds = new Set();
  const confirmingIds = new Set();
  const replyingIds = new Set();
  const replyDrafts = new Map();
  const actionFeedback = new Map();

  const initRewardsSummary = loyaltyDetail?.summary || loyaltyDetail?.rewards || loyaltyDetail || {};
  const rewardsUiState = {
    usablePoints: Math.max(0, Number(initRewardsSummary.usablePoints ?? 0)),
    vouchers: Array.isArray(vouchers)
      ? vouchers.slice()
      : (Array.isArray(loyaltyDetail?.vouchers) ? loyaltyDetail.vouchers.slice() : []),
    pointsGuideOpen: false,
    benefitsOpen: false,
    usageRulesOpen: false,
    bdayDetailOpen: false,
    welcomeDetailOpen: false,
    selectedRedeemPoints: null,
    userSelectedRedeem: false,
    confirmOpen: false,
    isRedeeming: false,
    redeemFeedback: null
  };

  const effectiveSalesEmail = String(assignedSalesEmail || user?.assignedSalesEmail || user?.ctvAccount?.assignedSalesEmail || '').trim();
  const winSalesFallbackCorner = globalThis?.window?.__ttActiveSalesList
    || globalThis?.window?.__ttSiteContent?.directory?.staff
    || globalThis?.window?.__ttSiteContent?.publicSales
    || [];
  const effectiveSalesList = Array.isArray(activeSalesList) && activeSalesList.length
    ? activeSalesList
    : (Array.isArray(user?.activeSalesList) && user.activeSalesList.length
      ? user.activeSalesList
      : winSalesFallbackCorner);
  const modalOpener = typeof openBookingModal === 'function'
    ? openBookingModal
    : openSharedBookingRequestModal;

  const triggerCtvCornerBooking = (ctx = {}) => {
    const isDirect = ctx.directCornerMode === true;
    const productTitle = isDirect ? '' : normalizeBookingTextNfc(ctx.productTitle || '');
    const stayDates = normalizeBookingTextNfc(ctx.stayDates || '');
    const paxSummary = normalizeBookingTextNfc(ctx.paxSummary || '');
    const quoteCode = String(ctx.quoteCode || '').trim();
    const totalVnd = Number.isFinite(Number(ctx.totalVnd)) && Number(ctx.totalVnd) > 0
      ? Math.round(Number(ctx.totalVnd))
      : null;
    const extraBody = normalizeBookingTextNfc(ctx.extraBody || '');
    const fallbackPayload = {
      entryPoint: 'ctv_corner',
      quoteCode,
      hotelName: productTitle,
      productTitle,
      stayDates,
      paxSummary,
      totalVnd,
      quoteText: extraBody
    };
    return modalOpener({
      entryPoint: 'ctv_corner',
      directCornerMode: isDirect,
      quoteCode,
      productTitle,
      stayDates,
      paxSummary,
      totalVnd,
      ctvUid: String(user?.uid || '').trim(),
      ctvCode: String(user?.ctvCode || '').trim(),
      ctvEmail: String(user?.email || '').trim(),
      ctvName: normalizeBookingTextNfc(user?.displayName || user?.name || '').trim(),
      ctvPhone: String(user?.phone || user?.ctvPhone || '').trim(),
      assignedSalesEmail: effectiveSalesEmail,
      activeSalesList: effectiveSalesList,
      extraBody,
      onSubmit: async (modalPayload) => {
        if (typeof onSubmitBooking === 'function') return onSubmitBooking(modalPayload);
        if (typeof onAskSales === 'function') return onAskSales({ ...fallbackPayload, ...(modalPayload || {}) });
        if (typeof onOpenSupport === 'function') return onOpenSupport({ typeId: 'check_room', quoteSummary: extraBody || productTitle });
        return modalPayload;
      },
      onFallback: (draft) => {
        if (typeof onSubmitBooking === 'function') return onSubmitBooking({ ...fallbackPayload, draft });
        if (typeof onAskSales === 'function') return onAskSales({ ...fallbackPayload, draft });
        if (typeof onOpenSupport === 'function') return onOpenSupport({ typeId: 'check_room', quoteSummary: draft?.bodyText || extraBody || productTitle });
        return draft;
      }
    });
  };

  const openSendRequestFlow = () => {
    if (typeof openBookingModal === 'function' || typeof onSubmitBooking === 'function' || typeof onAskSales === 'function') {
      return triggerCtvCornerBooking({ directCornerMode: true });
    }
    if (typeof onOpenSupport === 'function') {
      return onOpenSupport({ typeId: 'check_room' });
    }
    activeTab = 'orders';
    inlineComposerOpen = !inlineComposerOpen;
    draw();
  };

  const draw = () => {
    host.replaceChildren();
    const st = store.getState();
    const byId = new Map((hotels || []).map(h => [h.id, h]));
    const unifiedOrders = mergeCtvUnifiedOrdersAndRequests({
      bookings,
      remoteRequests,
      localSupportRequests: st.supportRequests,
      currentUser: user
    });

    const dupSubNav = host.previousElementSibling;
    if (dupSubNav && dupSubNav.classList && dupSubNav.classList.contains('tt-sub-nav')) {
      dupSubNav.classList.add('tt-hub-mobile-dup');
    }

    // M04 Top horizontal 5-item workspace bar + Desktop primary "Gửi yêu cầu" CTA (IMG_03 / IMG_04)
    const navRow = el('div', undefined, 'tt-ctv-workspace-nav-row');
    navRow.setAttribute('data-ctv-workspace-nav', '1');

    const bar = el('div', undefined, 'p4controls tt-ctv-tabs tt-hub-shortcuts-grid tt-ctv-nav5-bar');
    bar.setAttribute('data-ctv-hub-shortcuts', '1');
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', '5 mục Góc làm việc CTV');
    for (const tab of CTV_HUB_NAV_ITEMS) {
      const isActive = activeTab === tab.id;
      const tabBtn = btn('', () => {
        activeTab = tab.id;
        onTabChange?.(tab.id);
        draw();
      }, (isActive ? 'action p4primary is-active' : 'action soft') + ' tt-hub-shortcut-btn tt-ctv-nav5-btn');
      tabBtn.setAttribute('role', 'tab');
      tabBtn.setAttribute('data-ctv-hub-tab', tab.id);
      tabBtn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      tabBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      const icoWrap = el('span', undefined, 'tt-ctv-nav5-ico');
      icoWrap.append(createCtvSvgIcon(document, tab.icon, 18));
      tabBtn.append(icoWrap, el('span', tab.label, 'tt-hub-shortcut-lbl'));
      if (tab.id === 'orders' && unifiedOrders.length > 0) {
        tabBtn.append(el('span', String(unifiedOrders.length), 'tt-hub-shortcut-cnt tt-ctv-nav5-badge'));
      }
      bar.append(tabBtn);
    }

    const sendReqDesktopBtn = btn('', openSendRequestFlow, 'action tt-ctv-send-req-btn tt-ctv-send-req-desktop');
    sendReqDesktopBtn.setAttribute('data-ctv-send-request-btn', '1');
    sendReqDesktopBtn.setAttribute('data-ctv-hub-booking-cta', '1');
    sendReqDesktopBtn.setAttribute('data-tt-booking-entry', 'ctv_corner');
    sendReqDesktopBtn.append(createCtvSvgIcon(document, 'send', 15), el('span', 'Gửi yêu cầu'));

    navRow.append(bar, sendReqDesktopBtn);
    host.append(navRow);

    const panel = el('div', undefined, 'tt-ctv-panel');
    host.append(panel);

    if (activeTab === 'favorites') {
      const favList = Object.values(st.favorites);
      if (!favList.length) {
        panel.append(el('p', FAVORITE_COPY.empty, 'p4note'));
      } else {
        panel.append(el('p', FAVORITE_COPY.followHint, 'p4note'));
        if (!st.pushAsked && typeof onEnablePush === 'function') {
          const pushBox = el('div', undefined, 'tt-push-invite');
          pushBox.append(
            el('span', FAVORITE_COPY.pushPrompt),
            btn(FAVORITE_COPY.pushAccept, async () => { store.markPushAsked(); await onEnablePush(); draw(); }, 'action p4primary'),
            btn(FAVORITE_COPY.pushLater, () => { store.markPushAsked(); draw(); }, 'action soft')
          );
          panel.append(pushBox);
        }
        const grid = el('div', undefined, 'tt-fav-grid');
        for (const f of favList) {
          const h = byId.get(f.hotelId);
          const card = el('article', undefined, 'p4block tt-fav-card');
          const top = el('div', undefined, 'tt-fav-top');
          top.append(el('strong', h?.hotelName || f.hotelName || 'Khách sạn'));
          if (f.hasUnread) top.append(el('span', 'Có cập nhật mới', 'tt-update-pill'));
          card.append(top);
          card.append(el('p', [h?.province || f.province, Number.isSafeInteger(h?.minPrice) ? 'Từ ' + formatPrice(h.minPrice) + '/đêm' : null].filter(Boolean).join(' · '), 'p4note'));
          const acts = el('div', undefined, 'p4controls');
          acts.append(
            btn('Mở bảng giá', () => { if (h) store.markHotelRead(h); onOpenHotel?.(f.hotelId); }, 'action p4primary'),
            btn('Bỏ yêu thích', () => { store.toggleFavorite({ id: f.hotelId }); onSyncProfile?.(); draw(); }, 'action soft')
          );
          card.append(acts);
          grid.append(card);
        }
        panel.append(grid);
      }

      if (st.notifications.length) {
        panel.append(el('h3', `Hộp thông báo cập nhật (${st.notifications.length})`));
        for (const n of st.notifications.slice(0, 15)) {
          const row = el('div', undefined, 'tt-noti-row' + (n.read ? '' : ' unread'));
          row.append(
            el('span', n.summary),
            el('small', n.updatedAt ? viDate(String(n.updatedAt).slice(0, 10)) : ''),
            btn('Xem', () => { const h = byId.get(n.hotelId); if (h) store.markHotelRead(h); onOpenHotel?.(n.hotelId); }, 'action soft')
          );
          panel.append(row);
        }
      }
      return;
    }

    if (activeTab === 'quotes') {
      if (!st.savedQuotes.length) {
        panel.append(el('p', 'Chưa có báo giá nào được lưu. Mở một khách sạn và bấm "Tạo báo giá gửi khách" → "Lưu báo giá" để dùng lại nhanh.', 'p4note'));
        return;
      }
      for (const q of st.savedQuotes) {
        const card = el('article', undefined, 'p4block tt-saved-quote-card');
        card.append(
          el('h3', `${q.hotelName} · ${q.roomName || 'Hạng phòng'}`),
          el('p', `Ngày ở: ${viDate(q.fromDate)} – ${viDate(q.toDate)} · ${q.rooms} phòng · ${q.adults} NL${q.children ? ' · ' + q.children + ' TE' : ''}`),
          el('p', `Tổng giá báo khách: ${q.sellingTotal ? formatPrice(q.sellingTotal) : 'Liên hệ'}`, 'tt-quote-total-line')
        );
        const acts = el('div', undefined, 'p4controls');
        const bookSavedBtn = btn('Chốt đơn & gửi Sales', () => triggerCtvCornerBooking({
          quoteCode: q.quoteCode || '',
          productTitle: `${q.hotelName || 'Khách sạn'}${q.roomName ? ` · ${q.roomName}` : ''}`,
          stayDates: (q.fromDate && q.toDate) ? `${viDate(q.fromDate)} – ${viDate(q.toDate)}` : '',
          paxSummary: `${q.rooms || 1} phòng · ${q.adults || 2} NL${q.children ? ` · ${q.children} TE` : ''}`,
          totalVnd: Number(q.sellingTotal || 0) || null,
          extraBody: q.quoteText || ''
        }), 'action p4primary');
        bookSavedBtn.setAttribute('data-tt-booking-entry', 'ctv_corner');
        bookSavedBtn.setAttribute('data-ctv-saved-quote-book', String(q.id || ''));
        acts.append(
          bookSavedBtn,
          btn('Sao chép lại gửi Zalo', () => onCopy?.(q.quoteText), 'action soft'),
          btn('Sửa ngày / số phòng', () => onEditQuote?.(q), 'action soft'),
          btn('Xóa', () => { store.deleteSavedQuote(q.id); onSyncProfile?.(); draw(); }, 'action soft')
        );
        card.append(acts);
        panel.append(card);
      }
      return;
    }

    if (activeTab === 'orders') {
      const ordCfg = loyaltyDetail?.config || DEFAULT_LOYALTY_CONFIG;
      const ordPointValue = Number(ordCfg.pointValueVnd || 1000);
      const ordWebRate = Math.max(1, Number(ordCfg.webPointsPerRoomNight) || 5);
      const ordLegacyWebRate = Math.max(1, Number(ordCfg.legacyWebPointsPerRoomNight) || 2);
      const ordOutsideRate = Math.max(1, Number(ordCfg.outsideWebPointsPerRoomNight) || 1);
      const ordEffIso = /^\d{4}-\d{2}-\d{2}/.test(String(ordCfg.webPointsEffectiveFrom || ordCfg.effectiveFrom || ''))
        ? String(ordCfg.webPointsEffectiveFrom || ordCfg.effectiveFrom).slice(0, 10)
        : '2027-01-01';
      const ordEffVi = viDate(ordEffIso);
      const ordSamplePts = 2 * 3 * ordWebRate;

      // M04 Unified toolbar: 4 filter pills + Search box ("Tìm mã đơn, mã GIA/HT/BS, dịch vụ") + Mobile "+ Gửi yêu cầu"
      const toolbar = el('div', undefined, 'tt-ctv-orders-toolbar');
      toolbar.setAttribute('data-ctv-orders-toolbar', '1');

      const searchRow = el('div', undefined, 'tt-ctv-orders-search-row');
      const searchBox = el('div', undefined, 'tt-ctv-orders-search-wrap');
      searchBox.append(createCtvSvgIcon(document, 'search', 16));
      const searchInput = document.createElement('input');
      searchInput.type = 'search';
      searchInput.className = 'tt-ctv-orders-search-input';
      searchInput.placeholder = CTV_ORDERS_SEARCH_PLACEHOLDER;
      searchInput.value = ordersSearch;
      searchInput.setAttribute('aria-label', CTV_ORDERS_SEARCH_PLACEHOLDER);
      searchInput.setAttribute('data-ctv-orders-search', '1');
      searchBox.append(searchInput);

      const sendReqMobileBtn = btn('+ Gửi yêu cầu', openSendRequestFlow, 'action tt-ctv-send-req-btn tt-ctv-send-req-mobile');
      sendReqMobileBtn.setAttribute('data-ctv-send-request-mobile', '1');
      searchRow.append(searchBox, sendReqMobileBtn);

      const filterPills = el('div', undefined, 'tt-ctv-orders-filter-pills');
      filterPills.setAttribute('role', 'tablist');
      filterPills.setAttribute('aria-label', 'Lọc danh sách đơn hàng và yêu cầu');
      filterPills.setAttribute('data-ctv-orders-filters', '1');

      const filterDefs = [
        { id: 'all', label: 'Tất cả' },
        { id: 'request', label: 'Yêu cầu' },
        { id: 'created', label: 'Đã tạo đơn' },
        { id: 'cancelled', label: 'Đã hủy' }
      ];

      const listHost = el('div', undefined, 'tt-ctv-orders-list');
      listHost.setAttribute('data-ctv-orders-list', '1');

      const renderOrdersList = () => {
        listHost.replaceChildren();
        const filtered = filterCtvUnifiedOrders(unifiedOrders, { tab: ordersFilter, query: ordersSearch });
        if (!filtered.length) {
          const emptyMsg = unifiedOrders.length
            ? 'Không tìm thấy đơn hàng hoặc yêu cầu nào khớp bộ lọc hiện tại.'
            : `Bạn chưa có đơn hàng hoặc yêu cầu nào. Bấm "Gửi yêu cầu" để đặt dịch vụ hoặc tích điểm (${ordWebRate} điểm / đêm phòng từ ${ordEffVi}, mức cũ ${ordLegacyWebRate} điểm / đêm phòng trước ${ordEffVi} cho đơn đặt qua Web; ${ordOutsideRate} điểm / đêm phòng cho đơn đặt ngoài Web — chỉ tính phòng khách sạn/villa; 1 điểm = ${formatVndDot(ordPointValue)}, ví dụ 2 phòng × 3 đêm = ${ordSamplePts} điểm).`;
          listHost.append(el('p', emptyMsg, 'p4note tt-ctv-orders-empty'));
          return;
        }

        for (const rec of filtered) {
          const isOpen = expandedOrderIds.has(rec.id);
          const card = el('article', undefined, `tt-ctv-ord-card${isOpen ? ' is-expanded' : ''}`);
          card.setAttribute('data-ctv-order-row', '1');
          card.setAttribute('data-ctv-order-id', rec.id);
          card.setAttribute('data-ctv-order-category', rec.category);
          if (rec.officialOrderCode) card.setAttribute('data-order-code', rec.officialOrderCode);
          if (rec.shortRequestCode) card.setAttribute('data-request-code', rec.shortRequestCode);

          const summaryRow = el('div', undefined, 'tt-ctv-ord-summary');

          // Left identity block: icon + title + deduplicated subtitle + short/official code (never bare "Yêu cầu")
          const idBlock = el('div', undefined, 'tt-ctv-ord-identity');
          const isTicket = rec.isTicketService === true || /vé|cáp|tour/i.test(rec.title) || /ticket/i.test(rec.requestType);
          const icoTile = el('div', undefined, 'tt-ctv-ord-ico');
          icoTile.append(createCtvSvgIcon(document, isTicket ? 'ticket' : 'bag', 20));
          const titleMeta = el('div', undefined, 'tt-ctv-ord-title-meta');
          titleMeta.append(el('strong', rec.title, 'tt-ctv-ord-title'));
          const cleanSubtitle = dedupeSubtitleAgainstTitle(rec.title, rec.subtitle);
          if (cleanSubtitle) titleMeta.append(el('div', cleanSubtitle, 'tt-ctv-ord-sub'));
          const safePrimaryCode = (rec.primaryCode && rec.primaryCode !== 'Yêu cầu')
            ? rec.primaryCode
            : (rec.shortPrefix || '');
          if (safePrimaryCode || rec.referenceRequestCode) {
            const codeLine = el('div', undefined, 'tt-ctv-ord-code-line');
            if (safePrimaryCode) {
              const primaryCodeEl = el('span', safePrimaryCode, 'tt-ctv-ord-code');
              primaryCodeEl.setAttribute('data-ctv-primary-code', safePrimaryCode);
              codeLine.append(primaryCodeEl);
            }
            if (rec.referenceRequestCode) {
              const refCodeEl = el('span', `Từ ${rec.referenceRequestCode}`, 'tt-ctv-ord-ref-code');
              refCodeEl.setAttribute('data-ctv-ref-request-code', rec.referenceRequestCode);
              codeLine.append(refCodeEl);
            }
            titleMeta.append(codeLine);
          }
          idBlock.append(icoTile, titleMeta);

          // Date column
          const dateCol = el('div', undefined, 'tt-ctv-ord-meta-col tt-ctv-ord-date-col');
          dateCol.append(
            el('span', rec.isCreatedOrder ? 'Ngày đặt' : 'Ngày gửi', 'tt-ctv-ord-meta-lbl'),
            el('strong', rec.createdAt ? viDate(String(rec.createdAt).slice(0, 10)) : '—', 'tt-ctv-ord-meta-val')
          );

          // Sales column
          const salesCol = el('div', undefined, 'tt-ctv-ord-meta-col tt-ctv-ord-sales-col');
          salesCol.append(
            el('span', 'Sales phụ trách', 'tt-ctv-ord-meta-lbl'),
            el('strong', rec.assignedSalesName || 'Chờ phân công', 'tt-ctv-ord-meta-val')
          );

          // Amount column
          const amtCol = el('div', undefined, 'tt-ctv-ord-meta-col tt-ctv-ord-amt-col');
          amtCol.append(
            el('span', rec.isCreatedOrder ? 'Tổng đơn' : 'Tổng dự kiến', 'tt-ctv-ord-meta-lbl'),
            el('strong', rec.amountVnd > 0 ? formatVndDot(rec.amountVnd) : 'Liên hệ', 'tt-ctv-ord-amt-val')
          );

          // Status + Accordion toggle column
          const rightCol = el('div', undefined, 'tt-ctv-ord-right-col');
          const pillCls = rec.isCancelled
            ? 'tt-ctv-ord-pill is-cancelled'
            : (rec.isCreatedOrder ? 'tt-ctv-ord-pill is-created' : 'tt-ctv-ord-pill is-request');
          rightCol.append(el('span', rec.statusLabel, pillCls));

          const detailBody = el('div', undefined, 'tt-ctv-ord-detail');
          detailBody.setAttribute('data-ctv-order-detail', '1');
          detailBody.hidden = !isOpen;

          const toggleBtn = btn('', () => {
            if (expandedOrderIds.has(rec.id)) expandedOrderIds.delete(rec.id);
            else expandedOrderIds.add(rec.id);
            const nowOpen = expandedOrderIds.has(rec.id);
            card.classList.toggle('is-expanded', nowOpen);
            detailBody.hidden = !nowOpen;
            toggleBtn.setAttribute('aria-expanded', nowOpen ? 'true' : 'false');
            toggleBtn.replaceChildren(
              el('span', nowOpen ? 'Thu gọn' : 'Chi tiết', 'tt-ctv-ord-toggle-lbl'),
              createCtvSvgIcon(document, nowOpen ? 'chev-up' : 'chev-down', 16)
            );
          }, 'tt-ctv-ord-toggle-btn');
          toggleBtn.setAttribute('data-ctv-order-toggle', '1');
          toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
          toggleBtn.append(
            el('span', isOpen ? 'Thu gọn' : 'Chi tiết', 'tt-ctv-ord-toggle-lbl'),
            createCtvSvgIcon(document, isOpen ? 'chev-up' : 'chev-down', 16)
          );
          rightCol.append(toggleBtn);

          summaryRow.append(idBlock, dateCol, salesCol, amtCol, rightCol);
          card.append(summaryRow);

          // Inline accordion content (NO page navigation!)
          if (!rec.isCreatedOrder && !rec.isCancelled) {
            const infoBox = el('div', undefined, 'tt-ctv-ord-info-banner');
            infoBox.append(
              createCtvSvgIcon(document, 'clock', 16),
              el(
                'span',
                rec.isCustomerConfirmed
                  ? 'Bạn đã chốt yêu cầu này — Sales phụ trách đang kiểm tra và tạo đơn chính thức.'
                  : 'Times Travel đã nhận yêu cầu. Mã đơn sẽ hiện tại đây khi Sales tạo đơn.'
              )
            );
            detailBody.append(infoBox);
          }

          if (rec.isCustomerConfirmed && !rec.isCreatedOrder && !rec.isCancelled) {
            const confBadge = el('div', 'Khách đã chốt — chờ Sales xử lý', 'tt-ctv-ord-confirmed-badge');
            confBadge.setAttribute('data-ctv-confirmed-badge', '1');
            confBadge.style.cssText = 'display:inline-flex;align-items:center;padding:5px 11px;border-radius:999px;background:#DBEAFE;color:#1E40AF;font-size:12.5px;font-weight:700;margin:6px 0';
            detailBody.append(confBadge);
          }

          if (rec.referenceRequestCode && rec.officialOrderCode) {
            detailBody.append(el('p', `Đơn chính thức ${rec.officialOrderCode} được tạo từ yêu cầu ${rec.referenceRequestCode}.`, 'p4note tt-ctv-ord-link-note'));
          }

          // M34.01: 2-way replies thread (publicReplies[] + legacy replyText)
          const replyItems = Array.isArray(rec.publicReplies) ? rec.publicReplies.slice() : [];
          if (rec.replyText && !replyItems.some((r) => r.body === rec.replyText)) {
            replyItems.unshift({
              id: 'legacy_reply',
              body: rec.replyText,
              authorName: 'Times Travel',
              authorRole: 'staff',
              createdAt: ''
            });
          }
          if (replyItems.length > 0) {
            const threadBox = el('div', undefined, 'tt-ctv-public-replies');
            threadBox.setAttribute('data-ctv-public-replies', '1');
            threadBox.style.cssText = 'display:flex;flex-direction:column;gap:6px;margin:8px 0';
            for (const rep of replyItems) {
              const isCustomerSide = isCustomerSidePublicReply(rep);
              const itemEl = el('div', undefined, isCustomerSide ? 'tt-req-reply is-ctv' : 'tt-req-reply is-staff');
              itemEl.setAttribute('data-reply-role', isCustomerSide ? 'ctv' : 'staff');
              itemEl.style.cssText = isCustomerSide
                ? 'padding:8px 10px;border-radius:10px;background:#F8FAFC;border:1px solid #CBD5E1;font-size:13px;color:#0F172A'
                : 'padding:8px 10px;border-radius:10px;background:#EDF6F0;border:1px solid #C5DFCE;font-size:13px;color:#143326';
              const headLbl = `${isCustomerSide ? (rep.authorName || 'Bạn') : (rep.authorName || 'Times Travel')}${rep.createdAt ? ` · ${String(rep.createdAt).slice(0, 16).replace('T', ' ')}` : ''}`;
              itemEl.append(
                el('div', headLbl, 'tt-ctv-reply-meta'),
                el('div', rep.body, 'tt-ctv-reply-body')
              );
              threadBox.append(itemEl);
            }
            detailBody.append(threadBox);
          }

          // M34.01: "Chốt đơn" button & 2-way "Gửi phản hồi" composer on existing record (0 duplicate request)
          const reqTargetId = rec.rawRequestId || rec.id;
          const reqTargetCode = rec.shortRequestCode || rec.primaryCode;
          if (!rec.isCancelled) {
            const interactWrap = el('div', undefined, 'tt-ctv-ord-actions-m34');
            interactWrap.setAttribute('data-ctv-request-actions', reqTargetId);
            interactWrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;margin-top:8px;padding-top:8px;border-top:1px dashed #DCE6E1';

            if (!rec.isCreatedOrder && !rec.officialOrderCode && !rec.isCustomerConfirmed) {
              const isConfirming = confirmingIds.has(rec.id);
              const confirmBtn = btn(
                isConfirming ? 'Đang gửi chốt đơn...' : 'Chốt đơn',
                async () => {
                  if (confirmingIds.has(rec.id) || rec.isCustomerConfirmed) return;
                  confirmingIds.add(rec.id);
                  actionFeedback.delete(rec.id);
                  renderOrdersList();
                  const clientRequestId = `ctvcfm_${String(reqTargetId).replace(/[^A-Za-z0-9_-]/g, '')}_${Date.now()}`;
                  const payload = {
                    requestId: reqTargetId,
                    requestCode: reqTargetCode,
                    note: '',
                    clientRequestId
                  };
                  try {
                    const res = typeof onConfirmRequest === 'function'
                      ? await onConfirmRequest(payload)
                      : await callSubmitTicketCtvAction({
                        action: 'ctv_confirm_request',
                        payload,
                        transport,
                        getAuthToken: resolvedGetAuthToken,
                        apiBaseUrl
                      });
                    if (res && res.ok === false) {
                      throw new Error(res.message || res.error || 'Chưa chốt được yêu cầu.');
                    }
                    rec.isCustomerConfirmed = true;
                    rec.customerConfirmedAt = String(res?.customerConfirmedAt || new Date().toISOString());
                    rec.statusLabel = 'Khách đã chốt — chờ Sales xử lý';
                    actionFeedback.set(rec.id, { tone: 'ok', text: 'Đã ghi nhận chốt đơn trên hồ sơ cũ — Sales phụ trách sẽ xử lý ngay.' });
                  } catch (err) {
                    actionFeedback.set(rec.id, { tone: 'error', text: err?.message || 'Chưa chốt được yêu cầu. Vui lòng thử lại.' });
                  } finally {
                    confirmingIds.delete(rec.id);
                    renderOrdersList();
                  }
                },
                'action p4primary tt-ctv-confirm-btn'
              );
              confirmBtn.disabled = isConfirming;
              confirmBtn.setAttribute('data-ctv-action', 'confirm-request');
              confirmBtn.setAttribute('data-request-id', reqTargetId);
              interactWrap.append(confirmBtn);
            }

            const replyBox = el('div', undefined, 'tt-ctv-reply-composer');
            replyBox.setAttribute('data-ctv-reply-box', '1');
            replyBox.style.cssText = 'display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap';

            const replyTa = document.createElement('textarea');
            replyTa.className = 'tt-ctv-reply-input';
            replyTa.rows = 2;
            replyTa.maxLength = 2000;
            replyTa.placeholder = 'Nhập phản hồi cho Sales ngay trên hồ sơ này...';
            replyTa.value = replyDrafts.get(rec.id) || '';
            replyTa.setAttribute('data-ctv-reply-input', '1');
            replyTa.setAttribute('data-request-id', reqTargetId);
            replyTa.style.cssText = 'flex:1 1 220px;min-height:42px;padding:8px 10px;border:1px solid #CBD5E1;border-radius:10px;font:inherit;font-size:13px;resize:vertical';
            replyTa.oninput = () => { replyDrafts.set(rec.id, replyTa.value); };

            const isReplying = replyingIds.has(rec.id);
            const sendReplyBtn = btn(
              isReplying ? 'Đang gửi...' : 'Gửi phản hồi',
              async () => {
                if (replyingIds.has(rec.id)) return;
                const msg = String(replyTa.value || '').trim();
                if (!msg) {
                  actionFeedback.set(rec.id, { tone: 'error', text: 'Vui lòng nhập nội dung phản hồi trước khi gửi.' });
                  renderOrdersList();
                  return;
                }
                replyingIds.add(rec.id);
                actionFeedback.delete(rec.id);
                renderOrdersList();
                const clientRequestId = `ctvrep_${String(reqTargetId).replace(/[^A-Za-z0-9_-]/g, '')}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
                const payload = {
                  requestId: reqTargetId,
                  requestCode: reqTargetCode,
                  message: msg,
                  clientRequestId
                };
                try {
                  const res = typeof onReplyRequest === 'function'
                    ? await onReplyRequest(payload)
                    : await callSubmitTicketCtvAction({
                      action: 'ctv_reply_request',
                      payload,
                      transport,
                      getAuthToken: resolvedGetAuthToken,
                      apiBaseUrl
                    });
                  if (res && res.ok === false) {
                    throw new Error(res.message || res.error || 'Chưa gửi được phản hồi.');
                  }
                  const nowIso = String(res?.createdAt || new Date().toISOString());
                  rec.publicReplies = [
                    ...(Array.isArray(rec.publicReplies) ? rec.publicReplies : []),
                    {
                      id: clientRequestId,
                      body: msg,
                      text: msg,
                      authorName: normalizeBookingTextNfc(user?.displayName || user?.name || 'CTV').trim() || 'CTV',
                      authorRole: 'ctv',
                      senderType: 'ctv',
                      createdAt: nowIso
                    }
                  ];
                  replyDrafts.set(rec.id, '');
                  actionFeedback.set(rec.id, { tone: 'ok', text: 'Đã gửi phản hồi tới Sales phụ trách.' });
                } catch (err) {
                  actionFeedback.set(rec.id, { tone: 'error', text: err?.message || 'Chưa gửi được phản hồi. Vui lòng thử lại.' });
                } finally {
                  replyingIds.delete(rec.id);
                  renderOrdersList();
                }
              },
              'action soft tt-ctv-send-reply-btn'
            );
            sendReplyBtn.disabled = isReplying;
            sendReplyBtn.setAttribute('data-ctv-action', 'send-reply');
            sendReplyBtn.setAttribute('data-request-id', reqTargetId);

            replyBox.append(replyTa, sendReplyBtn);
            interactWrap.append(replyBox);

            const fb = actionFeedback.get(rec.id);
            if (fb && fb.text) {
              const fbEl = el('p', fb.text, 'p4note tt-ctv-action-feedback');
              fbEl.setAttribute('data-ctv-action-feedback', fb.tone || 'ok');
              fbEl.style.color = fb.tone === 'error' ? '#B91C1C' : '#0F5132';
              interactWrap.append(fbEl);
            }

            detailBody.append(interactWrap);
          }

          // Compute loyalty points hint (keeping outside_web & 2027/2026 non-retroactive parity)
          let ptsHint = '';
          if (rec.loyaltyCreditedPoints > 0) {
            ptsHint = `Đã tích +${Math.round(rec.loyaltyCreditedPoints)} điểm`;
          } else if (rec.quotedRoomNights > 0) {
            const chRaw = String(rec.sourceChannel || '').trim().toLowerCase();
            const isOutside = chRaw === 'outside_web' || chRaw === 'zalo' || chRaw === 'offline' || chRaw === 'manual';
            const bkIso = String(rec.bookingDate || rec.createdAt || '').slice(0, 10);
            const estRate = rec.loyaltyPointsPerRoomNightSnapshot > 0
              ? Math.round(rec.loyaltyPointsPerRoomNightSnapshot)
              : (isOutside
                ? ordOutsideRate
                : (/^\d{4}-\d{2}-\d{2}$/.test(bkIso) && bkIso < ordEffIso ? ordLegacyWebRate : ordWebRate));
            ptsHint = `Dự kiến +${rec.quotedRoomNights * estRate} điểm (${estRate} điểm/đêm)`;
          }

          if (rec.items && rec.items.length) {
            detailBody.append(el('div', 'Chi tiết dịch vụ', 'tt-ctv-ord-detail-heading'));
            const itemsList = el('div', undefined, 'tt-ctv-ord-items-list');
            for (const it of rec.items) {
              const iRow = el('div', undefined, 'tt-ctv-ord-item-line');
              const iName = String(it?.name || it?.label || it?.roomName || 'Dịch vụ').trim();
              const iQty = String(it?.qtyLabel || it?.quantityLabel || (it?.quantity ? `${it.quantity}` : '')).trim();
              const iAmt = Number(it?.amount ?? it?.total ?? it?.price ?? 0);
              iRow.append(
                el('span', iName, 'tt-ctv-ord-item-name'),
                el('span', iQty, 'tt-ctv-ord-item-qty'),
                el('strong', Number.isFinite(iAmt) && iAmt > 0 ? formatVndDot(iAmt) : '—', 'tt-ctv-ord-item-price')
              );
              itemsList.append(iRow);
            }
            detailBody.append(itemsList);
          }

          if (rec.summary) {
            detailBody.append(el('p', rec.summary, 'tt-ctv-ord-summary-text'));
          }

          const extraMeta = [
            rec.quotedRoomNights ? `${rec.quotedRoomNights} đêm phòng` : '',
            ptsHint,
            rec.paymentReconciled ? 'Đã đối soát thu đủ' : ''
          ].filter(Boolean).join(' · ');
          if (extraMeta) {
            detailBody.append(el('p', extraMeta, 'p4note tt-ctv-ord-extra-meta'));
          }

          card.append(detailBody);
          listHost.append(card);
        }
      };

      const filterBtns = [];
      for (const fd of filterDefs) {
        const isAct = ordersFilter === fd.id;
        const fBtn = btn(fd.label, () => {
          ordersFilter = fd.id;
          for (const b of filterBtns) {
            const on = b.getAttribute('data-ctv-orders-filter') === ordersFilter;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
          }
          renderOrdersList();
        }, `tt-ctv-ord-filter-pill${isAct ? ' is-active' : ''}`);
        fBtn.setAttribute('role', 'tab');
        fBtn.setAttribute('data-ctv-orders-filter', fd.id);
        fBtn.setAttribute('aria-selected', isAct ? 'true' : 'false');
        filterBtns.push(fBtn);
        filterPills.append(fBtn);
      }

      searchInput.oninput = () => {
        ordersSearch = searchInput.value;
        renderOrdersList();
      };

      toolbar.append(filterPills, searchRow);
      panel.append(toolbar);

      if (inlineComposerOpen) {
        renderCtvDirectRequestForm(panel, {
          user,
          assignedSalesEmail: effectiveSalesEmail,
          activeSalesList: effectiveSalesList,
          onSubmitBooking,
          onAskSales,
          onCopy
        });
      }

      if (typeof onOpenSupport === 'function') {
        const supportHintRow = el('div', undefined, 'tt-ctv-support-hint-row');
        const supBtn = btn('Góp ý & hỗ trợ / Bổ sung bảng giá', () => onOpenSupport({ typeId: 'add_price' }), 'tt-ctv-inline-support-link');
        supBtn.setAttribute('data-ctv-hub-support-cta', '1');
        supportHintRow.append(supBtn);
        panel.append(supportHintRow);
      }

      panel.append(listHost);
      renderOrdersList();
      return;
    }

    if (activeTab === 'rewards') {
      const summary = loyaltyDetail?.summary || loyaltyDetail?.rewards || loyaltyDetail || {};
      const cfg = loyaltyDetail?.config || DEFAULT_LOYALTY_CONFIG;
      const pointValue = Number(cfg.pointValueVnd || 1000);
      const webPointsRate = Math.max(1, Number(cfg.webPointsPerRoomNight || summary.webPointsPerRoomNight) || 5);
      const legacyWebPointsRate = Math.max(1, Number(cfg.legacyWebPointsPerRoomNight || summary.legacyWebPointsPerRoomNight) || 2);
      const outsideWebPointsRate = Math.max(1, Number(cfg.outsideWebPointsPerRoomNight || summary.outsideWebPointsPerRoomNight) || 1);
      const effRaw = String(cfg.webPointsEffectiveFrom || summary.webPointsEffectiveFrom || cfg.effectiveFrom || '').trim();
      const webEffIso = /^\d{4}-\d{2}-\d{2}/.test(effRaw) ? effRaw.slice(0, 10) : '2027-01-01';
      const webEffVi = viDate(webEffIso);
      const sampleWebPts = 2 * 3 * webPointsRate;
      const usablePoints = Math.max(0, Number(rewardsUiState.usablePoints ?? 0));
      const tierPoints = Math.max(0, Number(summary.tierPoints ?? initRewardsSummary.usablePoints ?? usablePoints));
      const pointDebt = Math.max(0, Number(summary.pointDebt ?? 0));
      const pendingPoints = Math.max(0, Number(summary.pendingPoints ?? 0));
      const tierSchedule = resolveEffectiveLoyaltyTiersClient({
        ...cfg,
        activeTiers: loyaltyDetail?.activeTiers || loyaltyDetail?.tierSchedule?.activeTiers || summary?.activeTiers,
        tierSchedule: loyaltyDetail?.tierSchedule || summary?.tierSchedule
      }, nowMs);
      const recognizedFloor = String(summary.recognizedMinTierKey || summary.tierKey || '').trim().toUpperCase();
      const tierState = resolveCtvTier(tierPoints, tierSchedule, { nowMs, recognizedMinTierKey: recognizedFloor });
      const tierInfo = summary.tierLabel
        ? { key: tierState.key, label: String(summary.tierLabel) }
        : { key: tierState.key, label: tierState.label };
      const shortTierName = tierInfo.label.replace(/^Hạng\s+/i, '').trim() || 'Bạc';
      const goldTier = tierSchedule.activeTiers.find((t) => t.key === 'GOLD');
      const diamondTier = tierSchedule.activeTiers.find((t) => t.key === 'DIAMOND');

      const explicitVp = (voucherPrograms && typeof voucherPrograms === 'object')
        ? voucherPrograms
        : ((loyaltyDetail?.voucherPrograms && typeof loyaltyDetail.voucherPrograms === 'object')
          ? loyaltyDetail.voucherPrograms
          : ((incentives?.voucherPrograms && typeof incentives.voucherPrograms === 'object') ? incentives.voucherPrograms : null));
      const birthdayCfg = {
        ...DEFAULT_CTV_VOUCHER_PROGRAMS.BIRTHDAY,
        ...(explicitVp?.BIRTHDAY || explicitVp?.birthday || {})
      };
      const welcomeCfg = {
        ...DEFAULT_CTV_VOUCHER_PROGRAMS.WELCOME,
        ...(explicitVp?.WELCOME || explicitVp?.welcome || {})
      };
      const redeemExplicitNode = explicitVp?.POINT_REDEEM || explicitVp?.pointRedeem || null;
      const redeemCfg = {
        ...DEFAULT_CTV_VOUCHER_PROGRAMS.POINT_REDEEM,
        ...(redeemExplicitNode || {})
      };
      const welcomeEnabled = welcomeCfg.enabled === true;
      const redeemExplicitlyDisabled = redeemExplicitNode !== null && redeemExplicitNode.enabled === false;
      const redeemLockedByDebt = pointDebt > 0;
      const redeemTiers = Array.isArray(redeemCfg.tiers) && redeemCfg.tiers.length
        ? redeemCfg.tiers
        : DEFAULT_CTV_VOUCHER_PROGRAMS.POINT_REDEEM.tiers;
      const redeemExpiryDays = Number(redeemCfg.expiryDays || 180);
      const bdayExpiryDays = Number(birthdayCfg.expiryDays || 30);
      const welcomeExpiryDays = Number(welcomeCfg.expiryDays || 60);

      // Thẻ 32 M10 (IMG_28 Mobile / IMG_29 Desktop / IMG_27 Đặc quyền thành viên)
      const rewardsShell = el('div', undefined, 'tt-loy-page-shell tt-loy-m10-shell');
      rewardsShell.setAttribute('data-ctv-loyalty-wallet', '1');
      rewardsShell.setAttribute('data-ctv-loyalty-m10', '1');

      // 1. Compact Header: "Điểm & Hạng" (left) | "Cách tính điểm >" (right, toggles inline panel)
      const topHeader = el('div', undefined, 'tt-loy-m10-header');
      topHeader.append(el('h2', 'Điểm & Hạng', 'tt-loy-m10-title'));
      const pointsGuideBtn = el('button', undefined, 'tt-loy-m10-link-btn');
      pointsGuideBtn.type = 'button';
      pointsGuideBtn.setAttribute('data-ctv-loyalty-help-btn', '1');
      pointsGuideBtn.setAttribute('data-ctv-points-guide-toggle', '1');
      pointsGuideBtn.setAttribute('aria-expanded', rewardsUiState.pointsGuideOpen ? 'true' : 'false');
      pointsGuideBtn.append(el('span', 'Cách tính điểm'), createCtvSvgIcon(document, 'chev-right', 15));
      topHeader.append(pointsGuideBtn);
      rewardsShell.append(topHeader);

      // Collapsible inline panel: Cách tính điểm (hidden by default)
      const pointsGuidePanel = el('div', undefined, 'tt-loy-m10-inline-panel tt-loyalty-help-popover');
      pointsGuidePanel.setAttribute('data-ctv-loyalty-help-popover', '1');
      pointsGuidePanel.setAttribute('data-ctv-points-guide-panel', '1');
      pointsGuidePanel.setAttribute('data-ctv-loyalty-points-guide', '1');
      pointsGuidePanel.setAttribute('role', 'region');
      pointsGuidePanel.hidden = !rewardsUiState.pointsGuideOpen;

      const pgHead = el('div', undefined, 'tt-loy-m10-inline-head');
      pgHead.append(el('strong', 'Cách tính điểm & Quy tắc áp dụng'));
      const pgCloseBtn = btn('Thu gọn', () => {
        rewardsUiState.pointsGuideOpen = false;
        pointsGuidePanel.hidden = true;
        pointsGuideBtn.setAttribute('aria-expanded', 'false');
        pointsGuideBtn.classList.remove('is-open');
      }, 'tt-loy-m10-close-link');
      pgHead.append(pgCloseBtn);

      const guideSummaryRows = el('div', undefined, 'tt-loy-m10-guide-pills');
      for (const [rateTxt, descTxt] of [
        ['5–7 điểm / đêm', 'Đặt qua Web (từ 01/01/2027)'],
        ['1 điểm / đêm', 'Đặt ngoài Web (mọi hạng)'],
        [`1 điểm = ${formatVndDot(pointValue)}`, 'Giá trị quy đổi']
      ]) {
        const pill = el('div', undefined, 'tt-loy-m10-guide-pill');
        pill.append(el('strong', rateTxt), el('span', descTxt));
        guideSummaryRows.append(pill);
      }

      const pgList = el('ul', undefined, 'tt-policy-list tt-loy-m10-policy-list');
      pgList.append(
        el('li', `Đơn đặt qua Web từ ${webEffVi}: ${webPointsRate} điểm / đêm phòng (Bạc ${webPointsRate} điểm/đêm · Vàng 6 điểm/đêm · Kim cương 7 điểm/đêm; chỉ tính phòng khách sạn/villa; ví dụ hạng Bạc 2 phòng × 3 đêm = ${sampleWebPts} điểm = ${formatVndDot(sampleWebPts * pointValue)}).`),
        el('li', `Đơn đặt qua Web trước ${webEffVi}: áp mức cũ ${legacyWebPointsRate} điểm / đêm phòng (bất biến, không hồi tố).`),
        el('li', `Đơn đặt ngoài Web: ${outsideWebPointsRate} điểm / đêm phòng (áp dụng cho mọi hạng; chỉ tính phòng khách sạn/villa).`),
        el('li', 'Điểm chờ được cộng sau khi khách trả phòng và Times thu đủ tiền, tự động chuyển sang điểm khả dụng sau khi hoàn tất đối soát.'),
        el('li', `Quy đổi điểm: 1 điểm = ${formatVndDot(pointValue)} (đổi voucher 50.000/100.000/150.000/200.000đ từ Điểm khả dụng; Điểm xếp hạng không giảm khi đổi điểm · Bạc 0 điểm · Vàng ${goldTier?.minPointsText || '200 điểm'} · Kim cương ${diamondTier?.minPointsText || '1.000 điểm'}).`),
        el('li', `Voucher sinh nhật: tự động cấp theo ngày sinh, hạn dùng ${bdayExpiryDays} ngày, áp dụng đơn Khách sạn/Villa/Combo >= ${formatVndDot(birthdayCfg.minOrderVnd || 1000000)}, chỉ áp dụng khi tự đặt trên Web.`)
      );
      const pgOfferCopy = el('p', CTV_OFFER_HELP_TEXT_MUC_E, 'p4note tt-loy-m10-inline-foot');
      pgOfferCopy.setAttribute('data-offer-help-copy', '1');
      pointsGuidePanel.append(pgHead, guideSummaryRows, pgList, pgOfferCopy);
      rewardsShell.append(pointsGuidePanel);

      const togglePointsGuide = () => {
        rewardsUiState.pointsGuideOpen = !rewardsUiState.pointsGuideOpen;
        pointsGuidePanel.hidden = !rewardsUiState.pointsGuideOpen;
        pointsGuideBtn.setAttribute('aria-expanded', rewardsUiState.pointsGuideOpen ? 'true' : 'false');
        pointsGuideBtn.classList.toggle('is-open', rewardsUiState.pointsGuideOpen);
      };
      pointsGuideBtn.onclick = togglePointsGuide;
      pointsGuideBtn.classList.toggle('is-open', rewardsUiState.pointsGuideOpen);

      // 2. Unified Membership Card (1 single dark-green gradient card with SVG waves — Mobile 2-col top + bottom tier; Desktop 3-col horizontal)
      const memberCard = el('section', undefined, 'tt-loy-m10-member-card');
      memberCard.setAttribute('data-ctv-member-card', '1');
      memberCard.setAttribute('aria-label', 'Thẻ thành viên và số dư điểm');
      memberCard.append(createMemberCardWaveSvg(document));

      const memberGrid = el('div', undefined, 'tt-loy-m10-member-grid');

      // Zone 1: Điểm khả dụng
      const colUsable = el('div', undefined, 'tt-loy-m10-col tt-loy-m10-col-usable');
      colUsable.setAttribute('data-ctv-loyalty-stat', 'usable');
      const usableValRow = el('div', undefined, 'tt-loy-m10-big-row');
      usableValRow.append(
        el('strong', formatPointsDotVi(usablePoints), 'tt-loy-m10-big-num'),
        el('span', 'điểm', 'tt-loy-m10-unit')
      );
      colUsable.append(
        el('span', 'Điểm khả dụng', 'tt-loy-m10-col-lbl'),
        usableValRow,
        el('div', `Tương đương ${formatVndDot(usablePoints * pointValue)}`, 'tt-loy-m10-gold-val'),
        el('div', `1 điểm = ${formatVndDot(pointValue)}`, 'tt-loy-m10-rate-sub')
      );

      // Zone 2: Điểm chờ
      const colPending = el('div', undefined, 'tt-loy-m10-col tt-loy-m10-col-pending');
      colPending.setAttribute('data-ctv-loyalty-stat', 'pending');
      colPending.append(
        el('span', 'Điểm chờ', 'tt-loy-m10-col-lbl'),
        el('strong', `${formatPointsDotVi(pendingPoints)} điểm`, 'tt-loy-m10-mid-num'),
        el('p', 'Cộng sau khi khách trả phòng và Times thu đủ tiền.', 'tt-loy-m10-pending-desc')
      );

      // Zone 3: Huy chương + Hạng hiện tại + Xem quyền lợi > + Thanh tiến độ Điểm xếp hạng
      const colTier = el('div', undefined, 'tt-loy-m10-col tt-loy-m10-col-tier');
      colTier.setAttribute('data-ctv-loyalty-stat', 'tier-points');

      const tierTop = el('div', undefined, 'tt-loy-m10-tier-top');
      const tierBadgeWrap = el('div', undefined, 'tt-loy-m10-tier-id');
      const tierNameStack = el('div', undefined, 'tt-loy-m10-tier-stack');
      tierNameStack.append(
        el('span', 'Hạng hiện tại', 'tt-loy-m10-col-lbl'),
        el('strong', shortTierName, 'tt-loy-m10-tier-name')
      );
      tierBadgeWrap.append(createTierMedalSvg(document, tierState.key), tierNameStack);

      const benefitsBtn = el('button', undefined, 'tt-loy-m10-gold-link');
      benefitsBtn.type = 'button';
      benefitsBtn.setAttribute('data-ctv-benefits-toggle', '1');
      benefitsBtn.setAttribute('aria-expanded', rewardsUiState.benefitsOpen ? 'true' : 'false');
      benefitsBtn.classList.toggle('is-open', rewardsUiState.benefitsOpen);
      benefitsBtn.append(el('span', 'Xem quyền lợi'), createCtvSvgIcon(document, 'chev-right', 15));
      tierTop.append(tierBadgeWrap, benefitsBtn);

      const nextT = tierState.nextTier || null;
      const shortNextTierName = nextT
        ? String(nextT.shortLabel || nextT.label || '').replace(/^Hạng\s+/i, '').trim()
        : '';
      const targetPts = nextT ? Math.max(1, Number(nextT.minPoints || 0)) : Math.max(1, Number(tierState.minPoints || 1));
      const progPct = nextT ? Math.max(0, Math.min(100, Math.round((tierPoints / targetPts) * 100))) : 100;

      const progBox = el('div', undefined, 'tt-loy-m10-prog-box');
      progBox.setAttribute('data-ctv-tier-progress-bar', '1');
      progBox.setAttribute('data-tier-progress-target', nextT ? String(nextT.minPoints) : 'MAX');
      progBox.setAttribute('data-tier-points-to-next', String(tierState.pointsToNextTier || 0));

      const progTrack = el('div', undefined, 'tt-loy-m10-prog-track');
      progTrack.setAttribute('role', 'progressbar');
      progTrack.setAttribute('aria-valuemin', '0');
      progTrack.setAttribute('aria-valuemax', '100');
      progTrack.setAttribute('aria-valuenow', String(progPct));
      const progFill = el('div', undefined, 'tt-loy-m10-prog-fill');
      progFill.style.width = `${progPct}%`;
      const progThumb = el('span', undefined, 'tt-loy-m10-prog-thumb');
      progThumb.style.left = `${progPct}%`;
      progTrack.append(progFill, progThumb);

      const progEnds = el('div', undefined, 'tt-loy-m10-prog-ends');
      progEnds.append(
        el('span', `${formatPointsDotVi(tierPoints)} điểm xếp hạng`, 'tt-loy-m10-prog-left'),
        el('span', nextT ? `${shortNextTierName} · ${nextT.minPointsText}` : 'Kim cương · Hạng cao nhất đang mở', 'tt-loy-m10-prog-right')
      );

      const progNeed = el('p', undefined, 'tt-loy-m10-prog-need');
      progNeed.setAttribute('data-ctv-loyalty-progress', '1');
      if (nextT) {
        progNeed.append(
          document.createTextNode('Còn '),
          el('strong', `${formatPointsDotVi(tierState.pointsToNextTier)} điểm`, 'tt-loy-m10-gold-emph'),
          document.createTextNode(` để lên hạng ${shortNextTierName}.`)
        );
      } else {
        progNeed.textContent = 'Bạn đang ở hạng Kim cương cao nhất đang mở (Platinum: Sắp ra mắt).';
      }

      const progKeep = el('p', 'Đổi voucher vẫn giữ nguyên điểm xếp hạng.', 'tt-loy-m10-prog-keep');
      const srRankingSummary = el('span', 'Điểm xếp hạng: không giảm khi đổi điểm.', 'tt-sr-only');
      progBox.append(progTrack, progEnds, progNeed, progKeep, srRankingSummary);

      if (tierState.protectedByRecognizedFloor) {
        const floorNote = el('p', `Hạng đã công nhận (${tierState.label}) được bảo lưu, không bị hạ hạng khi đổi mốc.`, 'tt-loy-m10-prog-floor');
        floorNote.setAttribute('data-ctv-recognized-floor-note', '1');
        progBox.append(floorNote);
      }

      colTier.append(tierTop, progBox);
      memberGrid.append(colUsable, colPending, colTier);
      memberCard.append(memberGrid);
      rewardsShell.append(memberCard);

      // Collapsible inline panel: Xem quyền lợi > (IMG_27 Đặc quyền thành viên)
      const benefitsPanel = el('div', undefined, 'tt-loy-m10-benefits-panel');
      benefitsPanel.setAttribute('data-ctv-benefits-panel', '1');
      benefitsPanel.setAttribute('role', 'region');
      benefitsPanel.hidden = !rewardsUiState.benefitsOpen;
      const unifiedTierBlock = buildTierBenefitsAndProgressBlock(document, {
        tierPoints,
        tierSchedule,
        tierState,
        nowMs,
        recognizedMinTierKey: recognizedFloor,
        includeProgressBar: false,
        onOpenHelp: togglePointsGuide
      });
      benefitsPanel.append(unifiedTierBlock.wrap);
      rewardsShell.append(benefitsPanel);

      benefitsBtn.onclick = () => {
        rewardsUiState.benefitsOpen = !rewardsUiState.benefitsOpen;
        benefitsPanel.hidden = !rewardsUiState.benefitsOpen;
        benefitsBtn.setAttribute('aria-expanded', rewardsUiState.benefitsOpen ? 'true' : 'false');
        benefitsBtn.classList.toggle('is-open', rewardsUiState.benefitsOpen);
      };

      // 3. Kho ưu đãi (Header + Quy định sử dụng > inline + 2 Ticket-Stub Cards)
      const vaultSection = el('section', undefined, 'tt-loy-m10-vault');
      vaultSection.setAttribute('data-ctv-voucher-vault', '1');
      vaultSection.setAttribute('aria-label', 'Kho ưu đãi');

      const vaultHead = el('div', undefined, 'tt-loy-m10-sec-head');
      const vaultTitleCol = el('div', undefined, 'tt-loy-m10-sec-title-col');
      vaultTitleCol.append(
        el('h3', 'Kho ưu đãi', 'tt-loy-m10-sec-title'),
        el('p', 'Chỉ khi bạn tự đặt trên web · Tối đa 1 voucher/đơn', 'tt-loy-m10-sec-sub')
      );
      const usageRulesBtn = el('button', undefined, 'tt-loy-m10-terracotta-link');
      usageRulesBtn.type = 'button';
      usageRulesBtn.setAttribute('data-ctv-usage-rules-toggle', '1');
      usageRulesBtn.setAttribute('aria-expanded', rewardsUiState.usageRulesOpen ? 'true' : 'false');
      usageRulesBtn.classList.toggle('is-open', rewardsUiState.usageRulesOpen);
      usageRulesBtn.append(el('span', 'Quy định sử dụng'), createCtvSvgIcon(document, 'chev-right', 15));
      vaultHead.append(vaultTitleCol, usageRulesBtn);
      vaultSection.append(vaultHead);

      // Collapsible inline panel: Quy định sử dụng >
      const usageRulesPanel = el('div', undefined, 'tt-loy-m10-inline-panel tt-loy-m10-usage-panel');
      usageRulesPanel.setAttribute('data-ctv-usage-rules-panel', '1');
      usageRulesPanel.setAttribute('role', 'region');
      usageRulesPanel.hidden = !rewardsUiState.usageRulesOpen;
      const urHead = el('div', undefined, 'tt-loy-m10-inline-head');
      urHead.append(el('strong', 'Quy định sử dụng ưu đãi trên Web'));
      urHead.append(btn('Thu gọn', () => {
        rewardsUiState.usageRulesOpen = false;
        usageRulesPanel.hidden = true;
        usageRulesBtn.setAttribute('aria-expanded', 'false');
        usageRulesBtn.classList.remove('is-open');
      }, 'tt-loy-m10-close-link'));
      const webOnlyRules = el(
        'p',
        'Quy định áp dụng (Web-only): CTV đăng nhập tự chọn trực tiếp khi đặt trên Web · Tối đa 1 voucher/đơn · Không cộng dồn · Không quy đổi tiền mặt và không trả lại tiền thừa.',
        'p4note tt-vault-web-rules'
      );
      webOnlyRules.setAttribute('data-ctv-voucher-rules', '1');
      const urList = el('ul', undefined, 'tt-policy-list tt-loy-m10-policy-list');
      urList.append(
        el('li', `Voucher sinh nhật: áp dụng đơn Khách sạn/Villa/Combo từ ${formatVndDot(birthdayCfg.minOrderVnd || 1000000)}, hạn ${bdayExpiryDays} ngày từ ngày sinh, 1 lần/năm.`),
        el('li', `Voucher chào mừng: giá trị ${formatVndDot(welcomeCfg.valueVnd || 200000)}, đơn đầu tiên trên Web thuộc Quỹ Commit/Voucher, hạn ${welcomeExpiryDays} ngày (khi chương trình mở).`),
        el('li', `Voucher đổi điểm: mệnh giá 50.000đ – 200.000đ, hạn ${redeemExpiryDays} ngày, áp dụng toàn hệ thống, giữ mã tối đa ${Number(redeemCfg.holdHours || 24)} giờ khi tạo đơn.`)
      );
      usageRulesPanel.append(urHead, webOnlyRules, urList);
      vaultSection.append(usageRulesPanel);

      usageRulesBtn.onclick = () => {
        rewardsUiState.usageRulesOpen = !rewardsUiState.usageRulesOpen;
        usageRulesPanel.hidden = !rewardsUiState.usageRulesOpen;
        usageRulesBtn.setAttribute('aria-expanded', rewardsUiState.usageRulesOpen ? 'true' : 'false');
        usageRulesBtn.classList.toggle('is-open', rewardsUiState.usageRulesOpen);
      };

      // 2 Ticket-Stub Voucher Cards (Mobile vertical stack; Desktop 2-col parallel)
      const ticketGrid = el('div', undefined, 'tt-loy-m10-ticket-grid');

      const ownedBirthdayVoucher = rewardsUiState.vouchers.find((v) => {
        if (!v || typeof v !== 'object') return false;
        const src = String(v.sourceType || '').toUpperCase();
        const code = String(v.voucherCode || v.code || '');
        return src === 'BIRTHDAY' || /^BDAY\d{4}-/i.test(code);
      }) || null;
      const ownedBdayState = ownedBirthdayVoucher ? resolveVoucherDisplayState(ownedBirthdayVoucher, nowMs) : null;
      const bdayByTierMap = birthdayCfg.valueByTierVnd || DEFAULT_CTV_VOUCHER_PROGRAMS.BIRTHDAY.valueByTierVnd;
      const bdayTierVnd = Number(ownedBirthdayVoucher?.valueVnd) > 0
        ? Number(ownedBirthdayVoucher.valueVnd)
        : Number(bdayByTierMap[tierState.key] || 50000);
      const bdayBadgeText = ownedBdayState ? ownedBdayState.label : 'Theo ngày sinh';

      const buildTicketStubCard = ({
        sourceKey,
        stubVariant,
        enabled,
        svgNode,
        title,
        badgeText,
        badgeVariant,
        amountText,
        metaText,
        isOpen,
        onToggle,
        detailNodes = []
      }) => {
        const cardWrap = el('article', undefined, `tt-loy-m10-ticket-wrap is-${stubVariant}`);
        cardWrap.setAttribute('data-voucher-source', sourceKey);
        cardWrap.setAttribute('data-program-enabled', enabled ? 'true' : 'false');

        const ticket = el('div', undefined, 'tt-loy-m10-ticket');
        const stub = el('div', undefined, `tt-loy-m10-ticket-stub is-${stubVariant}`);
        stub.append(svgNode);

        const body = el('div', undefined, 'tt-loy-m10-ticket-body');
        const rowTop = el('div', undefined, 'tt-loy-m10-ticket-top');
        const badgeEl = el('span', badgeText, `tt-loy-m10-ticket-badge is-${badgeVariant}`);
        badgeEl.setAttribute('data-voucher-status-badge', sourceKey);
        rowTop.append(el('strong', title, 'tt-loy-m10-ticket-title'), badgeEl);

        const amtEl = el('div', amountText, 'tt-loy-m10-ticket-amt');
        amtEl.setAttribute('data-voucher-amount', sourceKey);

        const rowBot = el('div', undefined, 'tt-loy-m10-ticket-bot');
        rowBot.append(el('span', metaText, 'tt-loy-m10-ticket-meta'));

        const detBtn = el('button', undefined, 'tt-loy-m10-terracotta-link tt-loy-m10-ticket-detail-btn');
        detBtn.type = 'button';
        detBtn.setAttribute('data-voucher-detail-toggle', sourceKey);
        detBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        detBtn.classList.toggle('is-open', isOpen);
        detBtn.append(el('span', isOpen ? 'Thu gọn' : 'Chi tiết'), createCtvSvgIcon(document, 'chev-right', 14));
        rowBot.append(detBtn);

        body.append(rowTop, amtEl, rowBot);
        ticket.append(stub, body);

        const detPanel = el('div', undefined, 'tt-loy-m10-ticket-detail');
        detPanel.setAttribute('data-voucher-detail-body', sourceKey);
        detPanel.hidden = !isOpen;
        for (const dn of detailNodes) detPanel.append(dn);

        detBtn.onclick = () => {
          const nextOpen = detPanel.hidden;
          detPanel.hidden = !nextOpen;
          detBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
          detBtn.classList.toggle('is-open', nextOpen);
          const lblSpan = detBtn.querySelector('span');
          if (lblSpan) lblSpan.textContent = nextOpen ? 'Thu gọn' : 'Chi tiết';
          onToggle(nextOpen);
        };

        cardWrap.append(ticket, detPanel);
        return cardWrap;
      };

      const bdayDetailNodes = [
        el('p', 'Mức ưu đãi theo hạng: Bạc 50.000đ · Vàng 100.000đ · Kim cương 200.000đ (Platinum: Sắp ra mắt).', 'p4note'),
        el('p', `Tự động cấp vào dịp sinh nhật (1 lần/năm) · Hạn dùng ${bdayExpiryDays} ngày từ ngày sinh · Áp dụng đơn Khách sạn / Villa / Combo từ ${formatVndDot(birthdayCfg.minOrderVnd || 1000000)} · Chỉ CTV tự chọn khi đặt trên Web.`, 'p4note')
      ];
      const bdayTicket = buildTicketStubCard({
        sourceKey: 'BIRTHDAY',
        stubVariant: 'birthday',
        enabled: birthdayCfg.enabled !== false,
        svgNode: createBirthdayCakeSvg(document),
        title: 'Voucher sinh nhật',
        badgeText: bdayBadgeText,
        badgeVariant: ownedBdayState?.statusKey === 'AVAILABLE' ? 'open' : 'birthday',
        amountText: formatVndDot(bdayTierVnd),
        metaText: `Hạng ${shortTierName} · Hạn ${bdayExpiryDays} ngày`,
        isOpen: rewardsUiState.bdayDetailOpen,
        onToggle: (open) => { rewardsUiState.bdayDetailOpen = open; },
        detailNodes: bdayDetailNodes
      });

      const welcomeDetailNodes = [
        el('p', `Giá trị: ${formatVndDot(welcomeCfg.valueVnd || 200000)} · Hạn dùng ${welcomeExpiryDays} ngày · Áp dụng cho đơn đặt đầu tiên trên Web thuộc Quỹ Commit / Voucher.`, 'p4note')
      ];
      if (!welcomeEnabled) {
        const offNotice = el(
          'p',
          'Chương trình Voucher chào mừng 200.000đ hiện chưa mở áp dụng. Bạn có thể xem trước điều kiện tại đây; khi Times Travel mở đợt ưu đãi, quyền lợi sẽ tự động kích hoạt.',
          'p4note tt-vault-off-note'
        );
        offNotice.setAttribute('data-program-off-notice', 'WELCOME');
        welcomeDetailNodes.push(offNotice);
      } else if (typeof onClaimWelcome === 'function') {
        const claimBtn = btn('Nhận voucher chào mừng', () => onClaimWelcome(welcomeCfg), 'action p4primary tt-loy-m10-claim-btn');
        claimBtn.setAttribute('data-claim-welcome-btn', '1');
        welcomeDetailNodes.push(claimBtn);
      }
      const welcomeTicket = buildTicketStubCard({
        sourceKey: 'WELCOME',
        stubVariant: 'welcome',
        enabled: welcomeEnabled,
        svgNode: createGiftBoxSvg(document),
        title: 'Voucher chào mừng',
        badgeText: welcomeEnabled ? 'Đang mở' : 'Chưa mở',
        badgeVariant: welcomeEnabled ? 'open' : 'closed',
        amountText: formatVndDot(welcomeCfg.valueVnd || 200000),
        metaText: `Đơn đầu tiên · Hạn ${welcomeExpiryDays} ngày`,
        isOpen: rewardsUiState.welcomeDetailOpen,
        onToggle: (open) => { rewardsUiState.welcomeDetailOpen = open; },
        detailNodes: welcomeDetailNodes
      });

      ticketGrid.append(bdayTicket, welcomeTicket);
      vaultSection.append(ticketGrid);
      rewardsShell.append(vaultSection);

      // 4. Khối Đổi điểm lấy voucher ([10.1] — Always 4 tiles 50k/100k/150k/200k + shortfall vs eligible CTA + inline confirm)
      const redeemCard = el('section', undefined, 'tt-loy-m10-redeem-card');
      redeemCard.setAttribute('data-voucher-source', 'POINT_REDEEM');
      redeemCard.setAttribute('data-ctv-redeem-box', '1');
      redeemCard.setAttribute('data-program-enabled', redeemExplicitlyDisabled ? 'false' : 'true');
      redeemCard.setAttribute('aria-label', 'Đổi điểm lấy voucher');

      if (redeemLockedByDebt) {
        const debtNotice = el(
          'div',
          `Công nợ điểm đang khấu trừ (pointDebt): ${pointDebt} điểm — tạm khóa đổi điểm lấy voucher cho đến khi bù đủ công nợ ở các đơn hoàn tất kế tiếp.`,
          'quote-alert tt-loyalty-debt-note'
        );
        debtNotice.setAttribute('data-ctv-point-debt', String(pointDebt));
        debtNotice.setAttribute('data-ctv-redeem-locked', '1');
        redeemCard.append(debtNotice);
      }

      const redeemLayout = el('div', undefined, 'tt-loy-m10-redeem-layout');
      const redeemIntro = el('div', undefined, 'tt-loy-m10-redeem-intro');
      redeemIntro.append(
        el('h3', 'Đổi điểm lấy voucher', 'tt-loy-m10-redeem-title'),
        el('p', `1 điểm = ${formatVndDot(pointValue)} · Voucher có hạn ${redeemExpiryDays} ngày`, 'tt-loy-m10-redeem-sub')
      );

      const redeemMain = el('div', undefined, 'tt-loy-m10-redeem-main');
      const redeemGrid = el('div', undefined, 'tt-loy-m10-redeem-grid');
      const redeemFooter = el('div', undefined, 'tt-loy-m10-redeem-footer');
      redeemFooter.setAttribute('data-ctv-redeem-footer', '1');

      const curUsableInit = Math.max(0, Number(rewardsUiState.usablePoints ?? 0));
      const hasAnyEligibleInit = !redeemLockedByDebt && !redeemExplicitlyDisabled
        && redeemTiers.some((t) => curUsableInit >= Math.max(1, Number(t.points) || 50));
      const validSelectedTier = redeemTiers.find(
        (t) => rewardsUiState.selectedRedeemPoints !== null
          && Number(t.points) === Number(rewardsUiState.selectedRedeemPoints)
      ) || null;
      if (hasAnyEligibleInit) {
        if (!validSelectedTier) {
          const firstEligible = redeemTiers.find((t) => curUsableInit >= Math.max(1, Number(t.points) || 50));
          rewardsUiState.selectedRedeemPoints = Number(firstEligible?.points || 50);
        }
      } else if (!rewardsUiState.userSelectedRedeem) {
        rewardsUiState.selectedRedeemPoints = null;
      }

      const executePointRedeem = async (tierObj) => {
        const cost = Math.max(1, Number(tierObj.points) || 50);
        const valueVnd = Math.max(1000, Number(tierObj.valueVnd) || cost * pointValue);
        if (rewardsUiState.isRedeeming) return;
        if (redeemLockedByDebt || redeemExplicitlyDisabled) return;
        if (rewardsUiState.usablePoints < cost) return;

        rewardsUiState.isRedeeming = true;
        rewardsUiState.redeemFeedback = null;
        renderRedeemSection();

        const idempotencyKey = `rdm_${Date.now()}_${cost}`;
        try {
          let apiRes = null;
          if (typeof onRedeemVoucher === 'function') {
            apiRes = await onRedeemVoucher({ points: cost, valueVnd, idempotencyKey });
          } else {
            const token = typeof user?.getToken === 'function' ? String(await user.getToken() || '').trim() : '';
            const headers = { 'Content-Type': 'application/json' };
            if (token) headers.Authorization = `Bearer ${token}`;
            const httpRes = await fetch('/api/loyalty-ledger', {
              method: 'POST',
              headers,
              body: JSON.stringify({
                action: 'redeem_points_for_voucher',
                channel: 'web',
                points: cost,
                valueVnd,
                idempotencyKey
              })
            });
            apiRes = await httpRes.json().catch(() => null);
            if (!httpRes.ok || (apiRes && apiRes.ok === false)) {
              const errCode = String(apiRes?.error || `HTTP_${httpRes.status}`);
              throw new Error(errCode);
            }
          }
          if (apiRes && apiRes.ok === false) {
            throw new Error(String(apiRes.message || apiRes.error || 'REDEEM_VOUCHER_FAILED'));
          }

          rewardsUiState.usablePoints = Math.max(0, rewardsUiState.usablePoints - cost);
          const firstRemainingEligible = redeemTiers.find(
            (t) => rewardsUiState.usablePoints >= Math.max(1, Number(t.points) || 50)
          );
          if (!firstRemainingEligible) {
            rewardsUiState.selectedRedeemPoints = null;
            rewardsUiState.userSelectedRedeem = false;
          } else if (rewardsUiState.selectedRedeemPoints !== null && rewardsUiState.usablePoints < Number(rewardsUiState.selectedRedeemPoints)) {
            rewardsUiState.selectedRedeemPoints = Math.max(1, Number(firstRemainingEligible.points) || 50);
          }
          const issuedCode = String(apiRes?.voucherCode || apiRes?.voucher?.voucherCode || '').trim();
          if (apiRes?.voucher && typeof apiRes.voucher === 'object') {
            rewardsUiState.vouchers.unshift({
              id: apiRes.voucher.id || issuedCode || idempotencyKey,
              sourceType: 'POINT_REDEEM',
              title: `Voucher đổi điểm ${formatVndDot(valueVnd)}`,
              valueVnd,
              status: 'AVAILABLE',
              ...apiRes.voucher
            });
          } else if (issuedCode) {
            rewardsUiState.vouchers.unshift({
              id: issuedCode,
              voucherCode: issuedCode,
              sourceType: 'POINT_REDEEM',
              title: `Voucher đổi điểm ${formatVndDot(valueVnd)}`,
              valueVnd,
              status: 'AVAILABLE',
              expiresAt: new Date(nowMs + redeemExpiryDays * 86400000).toISOString()
            });
          }
          rewardsUiState.confirmOpen = false;
          rewardsUiState.isRedeeming = false;
          rewardsUiState.redeemFeedback = {
            type: 'success',
            text: `Đã đổi thành công voucher ${formatVndDot(valueVnd)}${issuedCode ? ` (${issuedCode})` : ''}. Điểm khả dụng còn lại: ${formatPointsDotVi(rewardsUiState.usablePoints)} điểm.`
          };
          draw();
        } catch (err) {
          const rawErr = String(err?.message || '');
          let friendly = 'Chưa đổi được voucher. Vui lòng thử lại sau.';
          if (/VOUCHER_CAMPAIGN_DISABLED/i.test(rawErr)) {
            friendly = 'Chương trình đổi điểm lấy voucher đang tạm đóng từ hệ thống.';
          } else if (/INSUFFICIENT_POINTS/i.test(rawErr)) {
            friendly = 'Điểm khả dụng hiện tại chưa đủ để đổi mệnh giá này.';
          } else if (/Q7_NEGATIVE_BALANCE/i.test(rawErr)) {
            friendly = 'Tài khoản đang có công nợ điểm cần khấu trừ nên tạm khóa đổi voucher.';
          } else if (rawErr && !/^HTTP_\d+$/i.test(rawErr) && !/^[A-Z0-9_]+$/.test(rawErr)) {
            friendly = rawErr;
          }
          rewardsUiState.isRedeeming = false;
          rewardsUiState.redeemFeedback = { type: 'error', text: friendly };
          renderRedeemSection();
        }
      };

      const renderRedeemSection = () => {
        redeemGrid.replaceChildren();
        redeemFooter.replaceChildren();
        const curUsable = Math.max(0, Number(rewardsUiState.usablePoints ?? 0));

        for (const tier of redeemTiers) {
          const pts = Math.max(1, Number(tier.points) || 50);
          const vnd = Math.max(1000, Number(tier.valueVnd) || pts * pointValue);
          const isEligible = !redeemLockedByDebt && !redeemExplicitlyDisabled && curUsable >= pts;
          const isSelected = rewardsUiState.selectedRedeemPoints !== null
            && Number(rewardsUiState.selectedRedeemPoints) === pts;
          const tileBtn = el(
            'button',
            undefined,
            `tt-loy-m10-redeem-tile${isEligible ? ' is-eligible' : ' is-insufficient'}${isSelected ? ' is-selected' : ''}`
          );
          tileBtn.type = 'button';
          tileBtn.setAttribute('data-redeem-tier-points', String(pts));
          tileBtn.setAttribute('data-redeem-tier-vnd', String(vnd));
          tileBtn.setAttribute('data-redeem-eligible', isEligible ? 'true' : 'false');
          tileBtn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
          if (redeemLockedByDebt) {
            tileBtn.disabled = true;
            tileBtn.setAttribute('data-redeem-locked', 'debt');
          } else if (redeemExplicitlyDisabled) {
            tileBtn.disabled = true;
          }

          tileBtn.append(
            el('strong', formatVndDot(vnd), 'tt-loy-m10-tile-vnd'),
            el('span', `${formatPointsDotVi(pts)} điểm`, 'tt-loy-m10-tile-pts')
          );

          tileBtn.onclick = () => {
            if (redeemLockedByDebt || redeemExplicitlyDisabled || rewardsUiState.isRedeeming) return;
            rewardsUiState.selectedRedeemPoints = pts;
            rewardsUiState.userSelectedRedeem = true;
            rewardsUiState.confirmOpen = false;
            rewardsUiState.redeemFeedback = null;
            renderRedeemSection();
          };
          redeemGrid.append(tileBtn);
        }

        if (rewardsUiState.redeemFeedback) {
          const fbEl = el(
            'p',
            rewardsUiState.redeemFeedback.text,
            `tt-loy-m10-redeem-feedback is-${rewardsUiState.redeemFeedback.type}`
          );
          fbEl.setAttribute('role', 'status');
          fbEl.setAttribute('data-ctv-redeem-feedback', rewardsUiState.redeemFeedback.type);
          redeemFooter.append(fbEl);
        }

        if (redeemLockedByDebt) return;

        if (redeemExplicitlyDisabled) {
          const offEl = el(
            'p',
            'Chương trình Đổi điểm lấy voucher hiện chưa mở áp dụng. Điểm khả dụng của bạn vẫn được bảo lưu an toàn.',
            'p4note tt-vault-off-note'
          );
          offEl.setAttribute('data-program-off-notice', 'POINT_REDEEM');
          redeemFooter.append(offEl);
          return;
        }

        const selTier = redeemTiers.find(
          (t) => rewardsUiState.selectedRedeemPoints !== null
            && Number(t.points) === Number(rewardsUiState.selectedRedeemPoints)
        ) || redeemTiers[0];
        const selPts = Math.max(1, Number(selTier?.points) || 50);
        const selVnd = Math.max(1000, Number(selTier?.valueVnd) || selPts * pointValue);

        if (curUsable < selPts) {
          const missingPts = selPts - curUsable;
          const shortEl = el('p', undefined, 'tt-loy-m10-shortfall');
          shortEl.setAttribute('data-ctv-redeem-shortfall', '1');
          shortEl.append(
            document.createTextNode('Bạn cần thêm '),
            el('strong', `${formatPointsDotVi(missingPts)} điểm`, 'tt-loy-m10-shortfall-num'),
            document.createTextNode(` để đổi voucher ${formatVndDot(selVnd)}.`)
          );
          redeemFooter.append(shortEl);
          return;
        }

        // Eligible tier: either show "Đổi voucher <mệnh giá>" button OR short inline confirm box
        if (!rewardsUiState.confirmOpen) {
          const actBar = el('div', undefined, 'tt-loy-m10-redeem-cta-bar');
          const eligHint = el(
            'p',
            `Đủ điểm đổi · Trừ ${formatPointsDotVi(selPts)} điểm khả dụng (điểm xếp hạng vẫn giữ nguyên).`,
            'tt-loy-m10-elig-hint'
          );
          const redeemTriggerBtn = btn(`Đổi voucher ${formatVndDot(selVnd)}`, () => {
            if (rewardsUiState.isRedeeming) return;
            rewardsUiState.confirmOpen = true;
            rewardsUiState.redeemFeedback = null;
            renderRedeemSection();
          }, 'action tt-loy-m10-redeem-btn');
          redeemTriggerBtn.setAttribute('data-ctv-redeem-trigger-btn', '1');
          actBar.append(eligHint, redeemTriggerBtn);
          redeemFooter.append(actBar);
        } else {
          const confirmBox = el('div', undefined, 'tt-loy-m10-confirm-box');
          confirmBox.setAttribute('data-ctv-redeem-confirm-box', '1');
          confirmBox.setAttribute('role', 'region');
          confirmBox.append(
            el('strong', `Xác nhận đổi voucher ${formatVndDot(selVnd)}`, 'tt-loy-m10-confirm-title'),
            el(
              'p',
              `Trừ ${formatPointsDotVi(selPts)} điểm khả dụng để nhận voucher ${formatVndDot(selVnd)} (hạn dùng ${redeemExpiryDays} ngày khi đặt trên Web). Điểm xếp hạng không bị giảm.`,
              'tt-loy-m10-confirm-desc'
            )
          );
          const confirmActs = el('div', undefined, 'tt-loy-m10-confirm-acts');
          const confirmBtn = btn(
            rewardsUiState.isRedeeming ? 'Đang đổi voucher...' : 'Xác nhận đổi',
            () => executePointRedeem({ points: selPts, valueVnd: selVnd }),
            'action tt-loy-m10-redeem-btn'
          );
          confirmBtn.setAttribute('data-ctv-redeem-confirm-btn', '1');
          confirmBtn.disabled = rewardsUiState.isRedeeming;

          const cancelBtn = btn('Hủy', () => {
            if (rewardsUiState.isRedeeming) return;
            rewardsUiState.confirmOpen = false;
            renderRedeemSection();
          }, 'action soft tt-loy-m10-cancel-btn');
          cancelBtn.setAttribute('data-ctv-redeem-cancel-btn', '1');
          cancelBtn.disabled = rewardsUiState.isRedeeming;

          confirmActs.append(confirmBtn, cancelBtn);
          confirmBox.append(confirmActs);
          redeemFooter.append(confirmBox);
        }
      };

      renderRedeemSection();
      redeemMain.append(redeemGrid, redeemFooter);
      redeemLayout.append(redeemIntro, redeemMain);
      redeemCard.append(redeemLayout);
      rewardsShell.append(redeemCard);

      // 5. Owned / Issued Vouchers (shown cleanly whenever the CTV actually holds vouchers)
      if (rewardsUiState.vouchers.length > 0) {
        const ownedListWrap = el('section', undefined, 'p4block tt-vault-voucher-list tt-loy-m10-owned-list');
        ownedListWrap.setAttribute('data-ctv-voucher-list', '1');
        ownedListWrap.append(el('h3', `Voucher của tôi (${rewardsUiState.vouchers.length})`));
        for (const v of rewardsUiState.vouchers) {
          if (!v || typeof v !== 'object') continue;
          const vSt = resolveVoucherDisplayState(v, nowMs);
          const codeStr = String(v.voucherCode || v.code || '').trim();
          const rawSrc = String(v.sourceType || '').toUpperCase();
          const srcType = (rawSrc === 'BIRTHDAY' || /^BDAY\d{4}-/i.test(codeStr))
            ? 'BIRTHDAY'
            : (rawSrc === 'WELCOME' ? 'WELCOME' : 'POINT_REDEEM');
          const srcBadge = srcType === 'BIRTHDAY'
            ? `Sinh nhật · ${bdayExpiryDays} ngày · Đơn >= 1.000.000đ · Chỉ áp trên Web`
            : (srcType === 'WELCOME'
              ? `Chào mừng · ${welcomeExpiryDays} ngày · Quỹ Commit/Voucher`
              : `Đổi điểm · ${redeemExpiryDays} ngày · Toàn hệ thống`);
          const vCard = el('article', undefined, 'catalog-card tt-voucher-item');
          vCard.setAttribute('data-voucher-id', String(v.id || v.voucherCode || v.code || ''));
          vCard.setAttribute('data-voucher-source', srcType);
          vCard.setAttribute('data-voucher-status', vSt.statusKey);

          const vTop = el('div', undefined, 'tt-fav-top');
          vTop.append(
            el('strong', v.title || v.name || (srcType === 'BIRTHDAY' ? 'Voucher sinh nhật' : (srcType === 'WELCOME' ? 'Voucher chào mừng' : 'Voucher Times Travel'))),
            el('span', vSt.label, vSt.isUrgent ? 'quote-alert tt-voucher-status-pill' : 'tt-status-chip tt-voucher-status-pill')
          );
          vCard.append(vTop);
          vCard.append(el('p', srcBadge + (Number(v.valueVnd) > 0 ? ` · Trị giá ${formatVndDot(v.valueVnd)}` : ''), 'p4note'));

          if (vSt.countdownText) {
            const holdEl = el('p', vSt.statusKey === 'HELD' ? `${vSt.label} · ${vSt.countdownText}` : vSt.countdownText, 'quote-alert tt-voucher-hold-countdown');
            holdEl.setAttribute('data-voucher-hold-countdown', '1');
            vCard.append(holdEl);
          }

          if (codeStr) {
            const cRow = el('div', undefined, 'p4controls');
            cRow.append(el('span', codeStr, 'tt-voucher-code'));
            const copyFb = el('span', '', 'p4note');
            cRow.append(btn('Sao chép mã', async () => {
              if (typeof onCopy === 'function') {
                onCopy(codeStr);
                copyFb.textContent = 'Đã sao chép mã ' + codeStr;
                return;
              }
              try {
                await globalThis.navigator?.clipboard?.writeText?.(codeStr);
                copyFb.textContent = 'Đã sao chép mã ' + codeStr;
              } catch (_) {
                copyFb.textContent = 'Mã ưu đãi: ' + codeStr;
              }
            }));
            vCard.append(cRow, copyFb);
          }

          if (v.expiresAt) {
            vCard.append(el('p', 'Hạn dùng: ' + viDate(String(v.expiresAt).slice(0, 10)), 'p4note'));
          }
          if (v.conditions || v.terms) {
            vCard.append(el('p', v.conditions || v.terms, 'p4text'));
          }
          ownedListWrap.append(vCard);
        }
        rewardsShell.append(ownedListWrap);
      }

      panel.append(rewardsShell);

      // 6. Lịch sử điểm & Sổ cái điểm thưởng (preserved 100%)
      const tier3Card = el('section', undefined, 'p4block tt-loy-tier3-card');
      const pendingHist = Array.isArray(loyaltyDetail?.pendingItems) ? loyaltyDetail.pendingItems : [];
      const orderHist = Array.isArray(loyaltyDetail?.orderHistory) ? loyaltyDetail.orderHistory : [];
      const histRows = [
        ...pendingHist.map((p) => ({
          orderCode: p.orderCode,
          channel: p.sourceChannel,
          dateText: p.checkOut ? viDate(p.checkOut) : '—',
          statusText: 'Điểm chờ (cộng sau check-out và đối soát đủ 100%)',
          points: Number(p.pendingPoints || 0)
        })),
        ...orderHist.map((r) => ({
          orderCode: r.orderCode,
          channel: r.sourceChannel,
          dateText: r.createdAt ? viDate(String(r.createdAt).slice(0, 10)) : '—',
          statusText: /REVERSAL/i.test(String(r.type || '')) ? 'Đã hoàn / điều chỉnh giảm' : (/ADJUST/i.test(String(r.type || '')) ? 'Điều chỉnh' : 'Đã cộng điểm khả dụng'),
          points: Number(r.pointsDelta || 0)
        }))
      ];
      tier3Card.append(el('h3', `Lịch sử điểm (${histRows.length})`));
      if (!histRows.length) {
        tier3Card.append(el('p', 'Chưa có lịch sử điểm. Điểm sẽ hiển thị tại đây sau khi đơn được đối soát thu đủ.', 'p4note'));
      } else {
        const hWrap = el('div', undefined, 'p4scroll');
        const hTbl = el('table', undefined, 'p4table tt-loyalty-order-tbl');
        const hHead = el('thead');
        const hHr = el('tr');
        for (const hTxt of ['Đơn hàng', 'Nguồn', 'Ngày', 'Trạng thái', 'Điểm']) hHr.append(el('th', hTxt));
        hHead.append(hHr);
        hTbl.append(hHead);
        const hBody = el('tbody');
        for (const r of histRows.slice(0, 30)) {
          const tr = el('tr');
          tr.append(
            el('td', r.orderCode || '—'),
            el('td', r.channel === 'zalo' ? 'Zalo' : (r.channel === 'web' ? 'Web' : (r.channel === 'outside_web' ? 'Ngoài Web' : '—'))),
            el('td', r.dateText),
            el('td', r.statusText),
            el('td', (r.points >= 0 ? '+' : '') + String(r.points))
          );
          hBody.append(tr);
        }
        hTbl.append(hBody);
        hWrap.append(hTbl);
        tier3Card.append(hWrap);
      }

      const ledgerEntries = Array.isArray(loyaltyDetail?.recentLedger)
        ? loyaltyDetail.recentLedger
        : (Array.isArray(summary.recentLedger) ? summary.recentLedger : []);
      if (ledgerEntries.length) {
        tier3Card.append(el('h4', `Sổ cái điểm thưởng (${ledgerEntries.length})`));
        const lWrap = el('div', undefined, 'p4scroll');
        const tbl = el('table', undefined, 'p4table tt-loyalty-ledger-tbl');
        const th = el('thead'), hr = el('tr');
        for (const hTxt of ['Ngày', 'Đơn hàng / Diễn giải', 'Điểm khả dụng', 'Điểm xét hạng']) hr.append(el('th', hTxt));
        th.append(hr);
        tbl.append(th);
        const tb = el('tbody');
        for (const entry of ledgerEntries.slice(0, 20)) {
          const tr = el('tr');
          const dt = entry.createdAt ? viDate(String(entry.createdAt).slice(0, 10)) : '—';
          const isRev = String(entry.type || '').toUpperCase() === 'REVERSAL';
          const fallbackDelta = isRev
            ? -Math.abs(Number(entry.reversedPoints || entry.points || 0))
            : Number(entry.earnedPoints ?? entry.points ?? 0);
          const deltaU = Number(entry.usableDelta ?? fallbackDelta);
          const deltaT = Number(entry.tierDelta ?? fallbackDelta);
          tr.append(
            el('td', dt),
            el('td', entry.note || entry.orderCode || entry.orderId || entry.type || 'Cập nhật điểm'),
            el('td', (deltaU >= 0 ? '+' : '') + String(deltaU)),
            el('td', (deltaT >= 0 ? '+' : '') + String(deltaT))
          );
          tb.append(tr);
        }
        tbl.append(tb);
        lWrap.append(tbl);
        tier3Card.append(lWrap);
      }
      panel.append(tier3Card);

      const prog = computeMilestoneProgress(incentives, bookings, user?.uid || '');
      const mCard = el('article', undefined, 'p4block tt-milestone-card');
      mCard.append(
        el('h3', prog.title),
        el('p', prog.statusText, 'tt-milestone-headline'),
        el('div', undefined, 'tt-progress-track')
      );
      const barFill = el('div', undefined, 'tt-progress-fill');
      barFill.style.width = prog.pct + '%';
      mCard.querySelector('.tt-progress-track').append(barFill);
      mCard.append(el('p', `Đêm phòng đã xác nhận hoàn tất: ${prog.confirmedNights} đêm · Tạm tính (chưa check-out): ${prog.pendingNights} đêm. Quyền lợi được cộng dồn theo tài khoản CTV (tách booking không làm tăng thưởng).`, 'p4note'));
      const tierList = el('ul', undefined, 'tt-policy-list');
      for (const t of prog.tiers) {
        tierList.append(el('li', `Mốc ${t.nights} đêm phòng: ${t.reward}${prog.confirmedNights >= t.nights ? ' (Đã đạt)' : ''}`));
      }
      mCard.append(tierList);
      panel.append(mCard);

      const bonuses = (incentives?.pushBonuses || []).filter(b => b && b.active !== false);
      panel.append(el('h3', `Sản phẩm đang có thưởng thêm (${bonuses.length})`));
      if (!bonuses.length) {
        panel.append(el('p', 'Hiện chưa có đợt thưởng đẩy bán riêng. Khi Times mở đợt mới, nhãn "Có thưởng thêm" sẽ hiện ngay cạnh khách sạn.', 'p4note'));
      } else {
        for (const b of bonuses) {
          const c = el('article', undefined, 'p4block tt-inc-card');
          c.append(el('strong', b.title || b.hotelName || 'Chương trình thưởng thêm'));
          if (b.reward) c.append(el('p', 'Quyền lợi: ' + b.reward, 'tt-inc-reward'));
          if (b.stayDates) c.append(el('p', 'Ngày ở áp dụng: ' + b.stayDates, 'p4note'));
          if (b.hotelId) c.append(btn('Xem bảng giá KS', () => onOpenHotel?.(b.hotelId), 'action soft'));
          panel.append(c);
        }
      }
      return;
    }

    if (activeTab === 'matched') {
      const provSet = [...new Set((hotels || []).map(h => h.province).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
      panel.append(el('p', 'Chọn các điểm đến bạn hay bán (VD: Đà Nẵng, Hội An, Phú Quốc). Khi quay lại, Times sẽ ưu tiên hiện sản phẩm phù hợp trên trang chủ:', 'p4note'));
      const chips = el('div', undefined, 'tt-prov-watch-chips');
      for (const p of provSet) {
        const active = st.watchedProvinces.includes(p);
        chips.append(btn(p, () => { store.toggleWatchedProvince(p); onSyncProfile?.(); draw(); }, active ? 'action p4primary' : 'action soft'));
      }
      panel.append(chips);
      const matched = st.watchedProvinces.length
        ? (hotels || []).filter(h => st.watchedProvinces.includes(h.province)).slice(0, 12)
        : (hotels || []).slice(0, 8);
      const grid = el('div', undefined, 'tt-fav-grid');
      for (const h of matched) {
        const c = el('article', undefined, 'p4block tt-fav-card');
        c.append(
          el('strong', h.hotelName),
          el('p', [h.province, Number.isSafeInteger(h.minPrice) ? 'Từ ' + formatPrice(h.minPrice) + '/đêm' : 'Liên hệ Sales'].filter(Boolean).join(' · '), 'p4note'),
          btn('Mở bảng giá', () => onOpenHotel?.(h.id), 'action soft')
        );
        grid.append(c);
      }
      panel.append(grid);
    }
  };

  draw();
}

const CUSTOMER_SIDE_PUBLIC_REPLY_ROLES = new Set(['guest', 'ctv', 'customer', 'retail', 'client']);

function isCustomerSidePublicReply(rep) {
  if (!rep || typeof rep !== 'object') return false;
  const role = String(rep.authorRole || rep.senderType || rep.senderRole || rep.role || '').trim().toLowerCase();
  if (CUSTOMER_SIDE_PUBLIC_REPLY_ROLES.has(role)) return true;
  return String(rep.direction || '').trim().toLowerCase() === 'inbound';
}

export function parsePublicTrackQuery(locOverride = null) {
  try {
    const rawSearch = typeof locOverride === 'string'
      ? locOverride
      : String((locOverride || globalThis.location)?.search || '');
    if (!rawSearch) return null;
    const sp = new URLSearchParams(rawSearch);
    const requestCode = String(sp.get('track') || '').trim();
    const trackToken = String(sp.get('t') || '').trim();
    if (/^[A-Za-z0-9_-]{3,64}$/.test(requestCode) && /^[A-Za-z0-9_=-]{8,256}$/.test(trackToken)) {
      return { requestCode, trackToken };
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function callSubmitTicketCtvAction({
  action,
  payload = {},
  transport = null,
  getAuthToken = null,
  apiBaseUrl = ''
} = {}) {
  const fetcher = typeof transport === 'function' ? transport : globalThis.fetch;
  if (typeof fetcher !== 'function') {
    throw new Error('Không tìm thấy kết nối mạng để gửi yêu cầu.');
  }
  const headers = { 'Content-Type': 'application/json' };
  if (typeof getAuthToken === 'function') {
    const tok = await getAuthToken().catch(() => '');
    if (tok) headers.Authorization = `Bearer ${tok}`;
  }
  const url = `${String(apiBaseUrl || '').replace(/\/$/, '')}/api/submit-ticket`;
  const res = await fetcher(url, {
    method: 'POST',
    headers,
    credentials: 'omit',
    cache: 'no-store',
    body: JSON.stringify({
      action,
      ...payload,
      ...(payload.message ? { replyText: payload.message, text: payload.message } : {}),
      ...(payload.clientRequestId ? { idempotencyKey: payload.clientRequestId } : {})
    })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw Object.assign(new Error(data?.message || data?.error || `HTTP_${res.status}`), {
      status: res.status,
      code: data?.error || `HTTP_${res.status}`,
      payload: data
    });
  }
  return data;
}

/**
 * M34.01: Secure public tracking view for RETAIL customers (?track=<requestCode>&t=<rawToken>)
 * Allows viewing status, 2-way replies, clicking "Chốt đơn" and sending replies on the exact existing record without login.
 */
export async function renderPublicTrackRequestView(host, {
  requestCode = '',
  trackToken = '',
  transport = null,
  apiBaseUrl = '',
  fetchTrackRequest = null,
  onConfirmRequest = null,
  onReplyRequest = null,
  onBackToPortal = null,
  doc: providedDoc = null
} = {}) {
  if (!host) return null;
  const d = providedDoc || host.ownerDocument || globalThis.document;
  const mk = (tag, text, cls) => {
    const n = d.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  };

  const cleanCode = String(requestCode || '').trim();
  const cleanToken = String(trackToken || '').trim();

  const shell = mk('section', undefined, 'tt-public-track-view p4block');
  shell.setAttribute('data-public-track-view', '1');
  shell.setAttribute('data-track-code', cleanCode);
  shell.style.cssText = 'max-width:680px;margin:16px auto;padding:18px;border:1px solid #DCE6E1;border-radius:16px;background:#FFFFFF;display:flex;flex-direction:column;gap:12px';

  host.replaceChildren(shell);

  if (!cleanCode || !cleanToken) {
    shell.append(mk('h2', 'Link theo dõi hồ sơ không hợp lệ'), mk('p', 'Đường link theo dõi thiếu mã hồ sơ hoặc mã xác thực bảo mật.', 'p4note'));
    return { shell, reload: async () => null };
  }

  let record = null;
  let confirming = false;
  let replying = false;
  let replyDraft = '';
  let feedback = null;

  const drawRecord = () => {
    shell.replaceChildren();
    const headRow = mk('div', undefined, 'tt-public-track-head');
    headRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap';
    headRow.append(
      mk('h2', `Theo dõi hồ sơ ${record.shortCode || record.requestCode || cleanCode}`),
      mk('span', record.sourceLabel || 'Khách lẻ', 'tt-ctv-ord-pill is-request')
    );
    shell.append(headRow);

    const linkedOrderCode = String(record.linkedOrderCode || record.orderCode || '').trim().toUpperCase();
    const isCancelled = isCancelledStatusText(record.status || record.statusLabel || '');
    const isCustomerConfirmed = !linkedOrderCode && Boolean(
      record.customerConfirmedAt
      || record.customerConfirmed === true
      || /khach da chot|customer_confirmed/i.test(foldViSearch(record.status || record.statusLabel || ''))
    );
    const statusText = linkedOrderCode
      ? `Đã tạo đơn ${linkedOrderCode}`
      : (isCustomerConfirmed ? 'Khách đã chốt — chờ Sales xử lý' : normalizeCtvStatusLabel(record.status || record.statusLabel, false));

    const metaBox = mk('div', undefined, 'tt-public-track-meta');
    metaBox.style.cssText = 'padding:12px 14px;border-radius:12px;background:#F8FAF9;border:1px solid #E5ECE8;display:flex;flex-direction:column;gap:6px';
    metaBox.append(
      mk('strong', String(record.hotelName || record.serviceTitle || record.title || 'Yêu cầu dịch vụ Times Travel')),
      mk('div', `Trạng thái: ${statusText}`, 'p4note')
    );
    if (record.stayDates || record.checkIn) {
      metaBox.append(mk('div', `Thời gian: ${record.stayDates || [record.checkIn, record.checkOut].filter(Boolean).join(' - ')}`, 'p4note'));
    }
    if (record.assignedSalesName) {
      metaBox.append(mk('div', `Sales phụ trách: ${record.assignedSalesName}`, 'p4note'));
    }
    if (record.summary) {
      metaBox.append(mk('p', String(record.summary), 'p4note'));
    }
    shell.append(metaBox);

    if (isCustomerConfirmed) {
      const confBadge = mk('div', 'Khách đã chốt — chờ Sales xử lý', 'tt-ctv-ord-confirmed-badge');
      confBadge.setAttribute('data-ctv-confirmed-badge', '1');
      confBadge.style.cssText = 'display:inline-flex;align-items:center;padding:6px 12px;border-radius:999px;background:#DBEAFE;color:#1E40AF;font-size:13px;font-weight:700;width:fit-content';
      shell.append(confBadge);
    }

    const replies = Array.isArray(record.publicReplies) ? record.publicReplies : [];
    const thread = mk('div', undefined, 'tt-public-track-replies');
    thread.setAttribute('data-public-track-replies', '1');
    thread.style.cssText = 'display:flex;flex-direction:column;gap:8px';
    thread.append(mk('strong', `Trao đổi với Times Travel (${replies.length})`));
    if (!replies.length) {
      thread.append(mk('p', 'Chưa có phản hồi mới. Bạn có thể gửi câu hỏi hoặc bấm Chốt đơn ngay bên dưới.', 'p4note'));
    } else {
      for (const rep of replies) {
        const bodyTxt = typeof rep === 'string' ? rep : String(rep?.body || rep?.text || rep?.message || '').trim();
        if (!bodyTxt) continue;
        const isCust = isCustomerSidePublicReply(rep);
        const bbl = mk('div', undefined, isCust ? 'tt-req-reply is-ctv' : 'tt-req-reply is-staff');
        bbl.setAttribute('data-reply-role', isCust ? 'customer' : 'staff');
        bbl.style.cssText = isCust
          ? 'padding:8px 12px;border-radius:10px;background:#F8FAFC;border:1px solid #CBD5E1;font-size:13px'
          : 'padding:8px 12px;border-radius:10px;background:#EDF6F0;border:1px solid #C5DFCE;font-size:13px';
        bbl.append(
          mk('div', `${isCust ? (rep?.authorName || 'Khách hàng') : (rep?.authorName || 'Sales Times Travel')}${rep?.createdAt ? ` · ${String(rep.createdAt).slice(0, 16).replace('T', ' ')}` : ''}`, 'p4note'),
          mk('div', bodyTxt)
        );
        thread.append(bbl);
      }
    }
    shell.append(thread);

    if (!isCancelled) {
      const actBar = mk('div', undefined, 'tt-public-track-actions');
      actBar.style.cssText = 'display:flex;flex-direction:column;gap:10px;padding-top:8px;border-top:1px dashed #DCE6E1';

      if (!linkedOrderCode && !isCustomerConfirmed) {
        const confirmBtn = mk('button', confirming ? 'Đang gửi chốt đơn...' : 'Chốt đơn', 'action p4primary');
        confirmBtn.type = 'button';
        confirmBtn.disabled = confirming;
        confirmBtn.setAttribute('data-ctv-action', 'confirm-request');
        confirmBtn.setAttribute('data-request-id', String(record.requestId || cleanCode));
        confirmBtn.onclick = async () => {
          if (confirming || isCustomerConfirmed) return;
          confirming = true;
          feedback = null;
          drawRecord();
          const clientRequestId = `retcfm_${cleanCode}_${Date.now()}`;
          const payload = {
            requestId: String(record.requestId || ''),
            requestCode: String(record.shortCode || record.requestCode || cleanCode),
            trackToken: cleanToken,
            note: '',
            clientRequestId
          };
          try {
            const res = typeof onConfirmRequest === 'function'
              ? await onConfirmRequest(payload)
              : await callSubmitTicketCtvAction({ action: 'ctv_confirm_request', payload, transport, apiBaseUrl });
            if (res && res.ok === false) throw new Error(res.message || res.error || 'Chưa chốt được đơn.');
            record = {
              ...record,
              customerConfirmedAt: String(res?.customerConfirmedAt || new Date().toISOString()),
              status: 'Khách đã chốt — chờ Sales xử lý',
              statusLabel: 'Khách đã chốt — chờ Sales xử lý'
            };
            feedback = { tone: 'ok', text: 'Đã ghi nhận chốt đơn trên hồ sơ cũ — Sales Times Travel sẽ xử lý ngay.' };
          } catch (err) {
            feedback = { tone: 'error', text: err?.message || 'Chưa chốt được đơn. Vui lòng thử lại.' };
          } finally {
            confirming = false;
            drawRecord();
          }
        };
        actBar.append(confirmBtn);
      }

      const replyRow = mk('div', undefined, 'tt-ctv-reply-composer');
      replyRow.setAttribute('data-ctv-reply-box', '1');
      replyRow.style.cssText = 'display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap';
      const ta = d.createElement('textarea');
      ta.rows = 2;
      ta.maxLength = 2000;
      ta.placeholder = 'Nhập phản hồi gửi trực tiếp cho Sales phụ trách...';
      ta.value = replyDraft;
      ta.setAttribute('data-ctv-reply-input', '1');
      ta.style.cssText = 'flex:1 1 220px;min-height:44px;padding:8px 10px;border:1px solid #CBD5E1;border-radius:10px;font:inherit;font-size:13px';
      ta.oninput = () => { replyDraft = ta.value; };

      const sendBtn = mk('button', replying ? 'Đang gửi...' : 'Gửi phản hồi', 'action soft');
      sendBtn.type = 'button';
      sendBtn.disabled = replying;
      sendBtn.setAttribute('data-ctv-action', 'send-reply');
      sendBtn.onclick = async () => {
        if (replying) return;
        const msg = String(ta.value || '').trim();
        if (!msg) {
          feedback = { tone: 'error', text: 'Vui lòng nhập nội dung phản hồi trước khi gửi.' };
          drawRecord();
          return;
        }
        replying = true;
        feedback = null;
        drawRecord();
        const clientRequestId = `retrep_${cleanCode}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const payload = {
          requestId: String(record.requestId || ''),
          requestCode: String(record.shortCode || record.requestCode || cleanCode),
          trackToken: cleanToken,
          message: msg,
          clientRequestId
        };
        try {
          const res = typeof onReplyRequest === 'function'
            ? await onReplyRequest(payload)
            : await callSubmitTicketCtvAction({ action: 'ctv_reply_request', payload, transport, apiBaseUrl });
          if (res && res.ok === false) throw new Error(res.message || res.error || 'Chưa gửi được phản hồi.');
          record = {
            ...record,
            publicReplies: [
              ...(Array.isArray(record.publicReplies) ? record.publicReplies : []),
              {
                id: clientRequestId,
                body: msg,
                text: msg,
                authorName: 'Khách hàng',
                authorRole: 'guest',
                senderType: 'customer',
                createdAt: String(res?.createdAt || new Date().toISOString())
              }
            ]
          };
          replyDraft = '';
          feedback = { tone: 'ok', text: 'Đã gửi phản hồi tới Sales phụ trách.' };
        } catch (err) {
          feedback = { tone: 'error', text: err?.message || 'Chưa gửi được phản hồi. Vui lòng thử lại.' };
        } finally {
          replying = false;
          drawRecord();
        }
      };
      replyRow.append(ta, sendBtn);
      actBar.append(replyRow);

      if (feedback && feedback.text) {
        const fbEl = mk('p', feedback.text, 'p4note');
        fbEl.setAttribute('data-ctv-action-feedback', feedback.tone || 'ok');
        fbEl.style.color = feedback.tone === 'error' ? '#B91C1C' : '#0F5132';
        actBar.append(fbEl);
      }
      shell.append(actBar);
    }

    if (typeof onBackToPortal === 'function') {
      const backBtn = mk('button', 'Về trang bảng giá Times Travel', 'action soft');
      backBtn.type = 'button';
      backBtn.onclick = onBackToPortal;
      shell.append(backBtn);
    }
  };

  const load = async () => {
    shell.replaceChildren(mk('p', 'Đang tải thông tin hồ sơ bảo mật...', 'p4note'));
    try {
      const res = typeof fetchTrackRequest === 'function'
        ? await fetchTrackRequest({ requestCode: cleanCode, trackToken: cleanToken })
        : await callSubmitTicketCtvAction({
          action: 'get_public_track_request',
          payload: { requestCode: cleanCode, trackToken: cleanToken },
          transport,
          apiBaseUrl
        });
      if (!res || res.ok === false) {
        throw new Error(res?.message || res?.error || 'Không thể xác thực đường link theo dõi.');
      }
      record = res.request || res.record || res.data || res;
      drawRecord();
      return record;
    } catch (err) {
      shell.replaceChildren(
        mk('h2', 'Không thể mở hồ sơ theo dõi'),
        mk('p', err?.message || 'Đường link theo dõi không hợp lệ hoặc đã hết hạn.', 'p4note')
      );
      shell.setAttribute('data-public-track-error', '1');
      return null;
    }
  };

  await load();
  return { shell, reload: load };
}
