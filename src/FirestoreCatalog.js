/* TimesTravelCTV v6.7 | Ultra-fast Firestore REST client + 5-Role / 11-Permission RBAC + CTV Approval + Orders + Landtours + 2-Way Sheet Sync + Zero-Wipe Design Patch. */

import {
  COMPANY_HOTLINE,
  COMPANY_ZALO_GROUPS,
  COMPANY_ZALO_OA,
  getCompanyZaloGroups,
  getCompanyZaloOa
} from './utils/CompanyContactsConfig.js';

export const CANONICAL_PORTAL_ORIGIN = 'https://ctv.timestravel.vn';
export const CANONICAL_COMPANY_WEBSITE = 'https://timestravel.vn';

/* T23-M18 (v6.9.3): Canonical Landtour deduplication by ID — keeps the cleanest curated record
 * (e.g. 'ĐN – BÀ NÀ HILLS' with structured 5 price groups) over corrupted/scraped duplicates sharing `lt-53e9fce8a4ed`,
 * while preserving any missing cover/itinerary images or links so 0 assets are lost. */
const LANDTOUR_PLACEHOLDER_PERIOD_RE = /^cập nhật từ google sheet$/i;
const LANDTOUR_GARBLED_TITLE_RE = /khách\s+việt\s+nam[\s\S]*khách\s+quốc\s+tế|trẻ\s+em\s+việt\s+nam[\s\S]*trẻ\s+em\s+quốc\s+tế/i;

function scoreLandtourCandidate(item) {
  if (!item || typeof item !== 'object') return -1e9;
  let score = 0;
  const title = String(item.title || item.name || '').trim();
  const validPeriod = String(item.validPeriod || item.validity || '').trim();
  if (title && !LANDTOUR_GARBLED_TITLE_RE.test(title) && title.length <= 95) score += 40;
  else if (LANDTOUR_GARBLED_TITLE_RE.test(title)) score -= 80;
  if (validPeriod && !LANDTOUR_PLACEHOLDER_PERIOD_RE.test(validPeriod)) score += 25;
  else if (LANDTOUR_PLACEHOLDER_PERIOD_RE.test(validPeriod)) score -= 20;
  if (item.curated === true || String(item.source || '').toLowerCase() === 'web_admin') score += 20;
  const rows = Array.isArray(item.prices) ? item.prices : (Array.isArray(item.priceGroups) ? item.priceGroups : []);
  if (rows.length >= 2) score += 15;
  if (String(item.coverImage || item.imageUrl || '').trim()) score += 10;
  if (Array.isArray(item.itineraryImages) && item.itineraryImages.length > 0) score += 10;
  const ts = Date.parse(String(item.validPeriodUpdatedAt || item.updatedAt || '')) || 0;
  if (ts > 0) score += Math.min(12, Math.floor(ts / 1e11) % 12);
  return score;
}

export function dedupeLandtoursById(list = []) {
  if (!Array.isArray(list)) return [];
  const byId = new Map();
  const orderedKeys = [];
  let anonIdx = 0;
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const rawId = String(raw.id || raw.tourId || '').trim();
    const key = rawId ? rawId.toLowerCase() : `__anon_${anonIdx++}`;
    if (!byId.has(key)) {
      byId.set(key, { ...raw });
      orderedKeys.push(key);
      continue;
    }
    const cur = byId.get(key);
    const curScore = scoreLandtourCandidate(cur);
    const nextScore = scoreLandtourCandidate(raw);
    const curTs = Date.parse(String(cur.validPeriodUpdatedAt || cur.updatedAt || '')) || 0;
    const nextTs = Date.parse(String(raw.validPeriodUpdatedAt || raw.updatedAt || '')) || 0;
    const pickNext = nextScore > curScore || (nextScore === curScore && nextTs >= curTs);
    const winner = pickNext ? { ...raw } : { ...cur };
    const loser = pickNext ? cur : raw;
    if (!winner.coverImage && loser.coverImage) winner.coverImage = loser.coverImage;
    if (!winner.imageUrl && loser.imageUrl) winner.imageUrl = loser.imageUrl;
    if ((!Array.isArray(winner.itineraryImages) || !winner.itineraryImages.length) && Array.isArray(loser.itineraryImages) && loser.itineraryImages.length) {
      winner.itineraryImages = [...loser.itineraryImages];
    }
    if (!winner.itineraryUrl && loser.itineraryUrl) winner.itineraryUrl = loser.itineraryUrl;
    if (!winner.driveUrl && loser.driveUrl) winner.driveUrl = loser.driveUrl;
    byId.set(key, winner);
  }
  return orderedKeys.map((k) => byId.get(k));
}

export const DEFAULT_COMPANY_DIRECTORY = Object.freeze({
  companyName: 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM',
  slogan: 'Times Travel – Giá tốt nhất, hỗ trợ nhanh, cập nhật sản phẩm liên tục',
  hotline: COMPANY_HOTLINE.display,
  website: CANONICAL_COMPANY_WEBSITE,
  flightWeb: 'http://combovere.net/',
  facebook: 'https://www.facebook.com/timestravel.com.vn',
  zaloGroup: COMPANY_ZALO_GROUPS[0].url,
  zaloGroups: COMPANY_ZALO_GROUPS,
  zaloOa: COMPANY_ZALO_OA,
  offices: [
    { city: 'Hà Nội', address: '415 Nguyễn Khang, Cầu Giấy, Hà Nội' },
    { city: 'Phú Thọ', address: 'LA18 Khu đô thị Thương Mại Việt Trì, Phú Thọ' },
    { city: 'Đà Nẵng', address: '485 Trần Hưng Đạo, Phường An Hải, Đà Nẵng' }
  ],
  quickDesk: [
    { label: 'Phản ánh chất lượng dịch vụ', contact: 'Ms. Linh', phone: '0969.024.222' },
    { label: 'Đặt vé máy bay', contact: 'Ms. Hoa (Sales & Ticketing)', phone: '0356.529.628' },
    { label: 'Đặt vé cáp treo Fansipan, Bà Nà Hills', contact: 'Mr. Phùng Đức Toàn', phone: '0348.191.188' }
  ],
  staff: [
    { stt: 1, name: 'Mai Khánh Linh', role: 'Founder & DOS', branch: 'VP Phú Thọ', branchCode: 'VPPT', phone: '0969.024.222', zaloPhone: '0969024222', email: 'founder@timestravel.vn', facebook: 'https://www.facebook.com/linhparis.timestravel' },
    { stt: 2, name: 'Phạm Quang Huy', role: 'CEO', branch: 'VP Phú Thọ', branchCode: 'VPPT', phone: '0342.333.999', zaloPhone: '0342333999', email: 'ceo@timestravel.vn', facebook: 'https://www.facebook.com/jame.huy.7' },
    { stt: 3, name: 'Kiều Phương Thảo', role: 'Sales Manager', branch: 'VP Phú Thọ', branchCode: 'VPPT', phone: '0365.671.555', zaloPhone: '0365671555', email: 'smpt@timestravel.vn', facebook: 'https://www.facebook.com/kieu.thao.16' },
    { stt: 4, name: 'Phùng Đức Toàn', role: 'Sales Executive', branch: 'VP Phú Thọ', branchCode: 'VPPT', phone: '0348.191.188', zaloPhone: '0348191188', email: 'sales06@timestravel.vn', facebook: 'https://www.facebook.com/ttom29' },
    { stt: 5, name: 'Nguyễn Thị Lan Anh', role: 'Accountant', branch: 'VP Phú Thọ', branchCode: 'VPPT', phone: '0964.909.379', zaloPhone: '0964909379', email: 'dieuhanh.timestravel@gmail.com', facebook: '' },
    { stt: 6, name: 'Đỗ Thị Bích Thơm', role: 'Accountant', branch: 'VP Phú Thọ', branchCode: 'VPPT', phone: '0373.120.836', zaloPhone: '0373120836', email: 'timestravelvietnam@gmail.com', facebook: '' },
    { stt: 7, staffId: 'NV007', name: 'Nguyễn Thị Phương Linh', role: 'AGM / Kế toán thanh toán', branch: 'VP Phú Thọ', branchCode: 'VPPT', phone: '0342.973.982', zaloPhone: '0342973982', email: 'ados@timestravel.vn', facebook: '' },
    { stt: 8, staffId: 'NV008', name: 'Nguyễn Thị Hồng Hoa', role: 'Sales Executive & Ticketing', branch: 'VP Phú Thọ', branchCode: 'VPPT', phone: '0356.529.628', zaloPhone: '0356529628', email: 'sales08@timestravel.vn', facebook: 'https://www.facebook.com/profile.php?id=100042038764589' },
    { stt: 9, staffId: 'NV009', name: 'Nguyễn Thị Ngọc Bích', role: 'OP', branch: 'VP Phú Thọ', branchCode: 'VPPT', phone: '0389.172.439', zaloPhone: '0389172439', email: 'op@timestravel.vn', facebook: '' },
    { stt: 10, staffId: 'NV010', name: 'Đỗ Khánh Huyền', role: 'Sales Executive', branch: 'VP Phú Thọ', branchCode: 'VPPT', phone: '0917.826.148', zaloPhone: '0917826148', email: 'sales17@timestravel.vn', facebook: 'https://www.facebook.com/khanhueyn/?locale=vi_VN' },
    { stt: 11, staffId: 'NV011', name: 'Lê Ngọc Trúc Quỳnh', role: 'Tour Operator', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', phone: '0905.523.135', zaloPhone: '0905523135', email: 'touroperators@timestravel.vn', facebook: 'https://www.facebook.com/quynh.le.94849' },
    { stt: 12, staffId: 'NV012', name: 'Nguyễn Minh Thắng', role: 'Sales Executive', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', phone: '0705.234.229', zaloPhone: '0705234229', email: 'sales10@timestravel.vn', facebook: 'https://www.facebook.com/profile.php?id=100044780026307' },
    { stt: 13, staffId: 'NV013', name: 'Nguyễn Thị Kiều Giang', role: 'Sales Manager', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', phone: '0333.203.123', zaloPhone: '0333203123', email: 'smdn@timestravel.vn', facebook: 'https://www.facebook.com/giang.kieu.97' },
    { stt: 14, staffId: 'NV014', name: 'Nguyễn Thị Lệ Trinh', role: 'Sales Executive', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', phone: '0912.162.048', zaloPhone: '0912162048', email: 'sales12@timestravel.vn', facebook: 'https://www.facebook.com/letrinh.nguyen.1000' },
    { stt: 15, staffId: 'NV015', name: 'Huỳnh Thị Hà Nhân', role: 'Sales · Đà Nẵng', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', phone: '0707.366.570', zaloPhone: '0707366570', email: '', facebook: '' },
    { stt: 16, staffId: 'NV016', name: 'Võ Tấn Hà Tiên', role: 'Sales Executive', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', phone: '0935.005.423', zaloPhone: '0935005423', email: 'sales20@timestravel.vn', facebook: '' },
    { stt: 17, staffId: 'NV017', name: 'Vũ Thị Minh Anh', role: 'Sales Executive', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', phone: '0386.511.156', zaloPhone: '0386511156', email: 'sales23@timestravel.vn', facebook: '' },
    { stt: 18, staffId: 'NV018', name: 'Ngô Thị Minh', role: 'Sales Executive', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', phone: '0348.236.141', zaloPhone: '0348236141', email: 'sales09@timestravel.vn', facebook: '' },
    { stt: 19, staffId: 'NV019', name: 'Bùi Thị Thúy Chinh', role: 'Director of Sales', branch: 'VP Hà Nội', branchCode: 'VPHN', phone: '0975.992.111', zaloPhone: '0975992111', email: 'ceohn@timestravel.vn', facebook: 'https://www.facebook.com/chinh.thuy.9' },
    { stt: 21, staffId: 'NV021', name: 'Hoa Hồng Trang', role: 'Sales Manager', branch: 'VP Hà Nội', branchCode: 'VPHN', phone: '0979.492.695', zaloPhone: '0979492695', email: 'smhn@timestravel.vn', facebook: '' },
    { stt: 22, staffId: 'NV022', name: 'Nguyễn Ngọc Linh', role: 'Sales Executive', branch: 'VP Hà Nội', branchCode: 'VPHN', phone: '0985.315.946', zaloPhone: '0985315946', email: 'sales1timestravelhn@gmail.com', facebook: '' },
    { stt: 23, staffId: 'NV023', name: 'Đỗ Hải Anh', role: 'Sales · Hà Nội', branch: 'VP Hà Nội', branchCode: 'VPHN', phone: '0947.438.418', zaloPhone: '0947438418', email: '', facebook: '' },
    { stt: 24, staffId: 'NV024', name: 'Nguyễn Thị Thu Hiền', role: 'Sales · Hà Nội', branch: 'VP Hà Nội', branchCode: 'VPHN', phone: '0339.322.453', zaloPhone: '0339322453', email: '', facebook: '' }
  ]
});

export const DEFAULT_THEME = Object.freeze({
  bannerBg: '#133C31',
  bannerText: '#F8F7F3',
  copperAccent: '#C47B5B',
  ctaBg: '#A65E42',
  pageBg: '#F9F8F5',
  brandWordmark: 'times travel.',
  brandSlogan: 'DU LỊCH NÂNG TẦM TRẢI NGHIỆM',
  showLogoImage: false,
  customLogoUrl: ''
});

export const DEFAULT_TICKETS = Object.freeze([
  {
    id: 'tk-fansipan',
    title: 'Vé Cáp treo Fansipan Legend (Sa Pa)',
    destination: 'Sa Pa',
    contactName: 'Mr. Phùng Đức Toàn',
    contactPhone: '0348.191.188',
    shortDesc: 'Vé cáp treo khứ hồi Fansipan, tàu hỏa leo núi Mường Hoa và combo buffet trưa Vân Sam.',
    prices: [{ label: 'Cáp treo khứ hồi người lớn', retailPrice: 850000, agencyPrice: 800000, unit: 'vé' }],
    active: true
  },
  {
    id: 'tk-banahills',
    title: 'Vé Cáp treo Sun World Bà Nà Hills (Đà Nẵng)',
    destination: 'Đà Nẵng',
    contactName: 'Mr. Phùng Đức Toàn',
    contactPhone: '0348.191.188',
    shortDesc: 'Vé cáp treo Cầu Vàng, Fantasy Park và combo buffet trưa tại Bà Nà Hills xuất QR nhanh.',
    prices: [{ label: 'Vé cáp treo người lớn (ngoại tỉnh)', retailPrice: 950000, agencyPrice: 900000, unit: 'vé' }],
    active: true
  }
]);

export const DEFAULT_INCENTIVES = Object.freeze({
  pushBonuses: [],
  milestone: {
    title: 'Chương trình thưởng mốc đêm phòng Times Travel',
    period: 'Áp dụng cộng dồn theo tài khoản CTV',
    tiers: [
      { nights: 10, reward: 'Mức 1 — Khoản thưởng bán hàng hoặc mã hỗ trợ cho đơn tiếp theo' },
      { nights: 20, reward: 'Mức 2 — Khoản thưởng cao hơn & ưu tiên suất trải nghiệm sản phẩm' }
    ]
  }
});

export const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
export const DEFAULT_PUBLIC_SIGNUP_CODE = '';

export const QUOTE_STATUS = Object.freeze({
  INVALID_DATE_RANGE: 'INVALID_DATE_RANGE',
  BLACKOUT_DATES: 'BLACKOUT_DATES',
  NO_RATE_FOR_DATES: 'NO_RATE_FOR_DATES',
  CAPACITY_EXCEEDED: 'CAPACITY_EXCEEDED',
  MANDATORY_SURCHARGE_UNCONFIRMED: 'MANDATORY_SURCHARGE_UNCONFIRMED',
  CHILD_SURCHARGE_UNCONFIRMED: 'CHILD_SURCHARGE_UNCONFIRMED',
  FULL_PACKAGE_READY: 'FULL_PACKAGE_READY'
});

export const AUTH_APPROVAL_STATUS = Object.freeze({
  APPROVED: 'APPROVED',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  REJECTED: 'REJECTED'
});

const DANANG_CANONICAL_ADDRESS = '485 Trần Hưng Đạo, Phường An Hải, Đà Nẵng';

export function normalizeCompanyWebsiteUrl(raw) {
  const str = String(raw ?? '');
  if (!str) return str;
  return str.replace(/https?:\/\/www\.timestravel\.vn(?=[/?#"'<\s]|$)/gi, CANONICAL_COMPANY_WEBSITE);
}

function sanitizeLegacyCompanyUrlsDeep(value, depth = 0) {
  if (depth > 14 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return /www\.timestravel\.vn/i.test(value) ? normalizeCompanyWebsiteUrl(value) : value;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const mapped = value.map((item) => {
      const next = sanitizeLegacyCompanyUrlsDeep(item, depth + 1);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? mapped : value;
  }
  if (typeof value === 'object') {
    let changed = false;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const next = sanitizeLegacyCompanyUrlsDeep(v, depth + 1);
      if (next !== v) changed = true;
      out[k] = next;
    }
    return changed ? out : value;
  }
  return value;
}

export function sanitizeDesignOnRead(design) {
  if (!design || typeof design !== 'object' || Array.isArray(design)) return design;
  return sanitizeLegacyCompanyUrlsDeep(design, 0);
}

export function sanitizeCompanyDirectory(dir) {
  if (!dir || typeof dir !== 'object') return DEFAULT_COMPANY_DIRECTORY;
  const rawOffices = Array.isArray(dir.offices) && dir.offices.length
    ? dir.offices
    : DEFAULT_COMPANY_DIRECTORY.offices;
  const offices = rawOffices.map((off) => {
    if (!off || typeof off !== 'object') return off;
    const city = String(off.city || '').trim();
    const addr = String(off.address || '').trim();
    const isDaNang = /đà\s*nẵng|da\s*nang/i.test(city) || /trần\s*hưng\s*đạo|tran\s*hung\s*dao/i.test(addr);
    if (!isDaNang) return { ...off };
    if (/^465\s+trần\s*hưng\s*đạo/i.test(addr) || /^465\s+tran\s*hung\s*dao/i.test(addr)) {
      return { ...off, address: DANANG_CANONICAL_ADDRESS };
    }
    return { ...off };
  });
  const website = normalizeCompanyWebsiteUrl(dir.website || DEFAULT_COMPANY_DIRECTORY.website) || CANONICAL_COMPANY_WEBSITE;
  const zaloGroups = getCompanyZaloGroups(dir);
  const zaloOa = getCompanyZaloOa(dir);
  const zaloGroup = zaloGroups[0]?.url || COMPANY_ZALO_GROUPS[0].url;
  return { ...dir, website, offices, zaloGroup, zaloGroups, zaloOa };
}

export function isCtvAccountApproved(accountDoc, roleInfo = {}) {
  if (roleInfo?.isSuperAdmin || roleInfo?.isAdmin || roleInfo?.isStaff) return true;
  if (roleInfo?.staffRole && ['super_admin', 'admin', 'product_staff', 'sales'].includes(String(roleInfo.staffRole))) {
    return true;
  }
  // Legacy Grace Rule: existing CTV accounts created prior to v6.6 without a portal_ctv_accounts doc or approvalStatus remain approved
  if (!accountDoc || typeof accountDoc !== 'object') return true;
  const rawStatus = String(accountDoc.approvalStatus || '').trim().toUpperCase();
  if (!rawStatus) return true;
  return rawStatus === AUTH_APPROVAL_STATUS.APPROVED;
}

export function canUnlockCtvVault(authState = {}) {
  if (!authState || typeof authState !== 'object') return false;
  if (authState.isSuperAdmin || authState.isAdmin || authState.isStaff) return true;
  if (authState.pendingVerify === true) return false;
  const status = String(authState.approvalStatus || authState.accountDoc?.approvalStatus || '').trim().toUpperCase();
  if (status === AUTH_APPROVAL_STATUS.PENDING_APPROVAL || status === AUTH_APPROVAL_STATUS.REJECTED) {
    return false;
  }
  if (authState.ctvAccess === false || authState.ctvApproved === false) return false;
  if (authState.accountDoc) return isCtvAccountApproved(authState.accountDoc, authState);
  return Boolean(authState.uid || authState.hasValidAccessCode);
}

export function classifyStaffGroup(member) {
  const role = String(member?.role || '').toLowerCase();
  const isBackOffice = /\b(?:accountant|ke\s*toan|kế\s*toán|back\s*office|admin|hành\s*chính|hanh\s*chinh|nhân\s*sự|nhan\s*su|agm|op|tour\s*operator|điều\s*hành|dieu\s*hanh)\b/i.test(role);
  if (isBackOffice) return { rank: 3, key: 'backoffice', label: 'Điều hành, Kế toán & Back Office' };
  const isSales = /\b(?:sales|kinh\s*doanh|ticketing|booking)\b/i.test(role);
  if (isSales) {
    // Mục 8 (Thẻ 7): Đưa Bùi Thị Thúy Chinh (Director of Sales) xuống cuối mục Đội ngũ Sales mặc định
    const isChinhOrDos = /director\s*of\s*sales/i.test(role) || /bùi\s*thị\s*th[úu]y\s*chinh/i.test(String(member?.name || ''));
    const subRank = isChinhOrDos ? 99 : (/sales\s*manager/i.test(role) ? 1 : 2);
    return { rank: 1, subRank, key: 'sales', label: 'Đội ngũ Sales (Hỏi phòng & Báo giá)' };
  }
  const isLeadership = /\b(?:founder|ceo|dos|giám\s*đốc|giam\s*doc)\b/i.test(role);
  if (isLeadership) return { rank: 2, subRank: 1, key: 'leadership', label: 'Ban Giám đốc' };
  return { rank: 3, subRank: 2, key: 'backoffice', label: 'Điều hành, Kế toán & Back Office' };
}

export function sortStaffDirectory(staff = []) {
  return [...(Array.isArray(staff) ? staff : [])].sort((a, b) => {
    const ga = classifyStaffGroup(a);
    const gb = classifyStaffGroup(b);
    if (ga.rank !== gb.rank) return ga.rank - gb.rank;
    const hasOrdA = Number.isFinite(Number(a?.sortOrder)) && a?.sortOrder !== '' && a?.sortOrder !== null && a?.sortOrder !== undefined;
    const hasOrdB = Number.isFinite(Number(b?.sortOrder)) && b?.sortOrder !== '' && b?.sortOrder !== null && b?.sortOrder !== undefined;
    if (hasOrdA && hasOrdB && Number(a.sortOrder) !== Number(b.sortOrder)) {
      return Number(a.sortOrder) - Number(b.sortOrder);
    }
    if ((ga.subRank || 9) !== (gb.subRank || 9)) return (ga.subRank || 9) - (gb.subRank || 9);
    return (Number(a?.stt) || 999) - (Number(b?.stt) || 999);
  });
}

/* ===== v6.8.0: 7-Group Portal Staff Directory (Mục 12 — PA 4B) & Loyalty Pure Helpers ===== */
export const PORTAL_STAFF_GROUPS_V68 = Object.freeze([
  Object.freeze({ key: 'founder', rank: 1, label: 'Founder' }),
  Object.freeze({ key: 'sales', rank: 2, label: 'Đội ngũ Sales & Sản phẩm' }),
  Object.freeze({ key: 'ops', rank: 3, label: 'Điều hành' }),
  Object.freeze({ key: 'hanoi_manager', rank: 4, label: 'Quản lý VP Hà Nội' }),
  Object.freeze({ key: 'accounting', rank: 5, label: 'Kế toán' }),
  Object.freeze({ key: 'back_office', rank: 6, label: 'Back Office' }),
  Object.freeze({ key: 'ceo', rank: 7, label: 'CEO' })
]);

function normStaffNameKey(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const EXPLICIT_PORTAL_STAFF_CODE7_BY_EMAIL = Object.freeze({
  'book.timestravel@gmail.com': 'BOOKTIM',
  'founder@timestravel.vn': 'BOOKTIM',
  'ceo@timestravel.vn': 'PHAMHUY',
  'smpt@timestravel.vn': 'PTHAOPT',
  'ados@timestravel.vn': 'PLINHAD',
  'op@timestravel.vn': 'NGOCBIC',
  'smdn@timestravel.vn': 'GIANGDN',
  'ceohn@timestravel.vn': 'CHINHHN',
  'smhn@timestravel.vn': 'TRANGHN'
});

const PORTAL_FOUNDER_EMAILS_SET = new Set(['book.timestravel@gmail.com', 'founder@timestravel.vn']);

export function derivePortalStaffCode(email) {
  const raw = String(email || '').trim().toLowerCase();
  const atIdx = raw.indexOf('@');
  if (atIdx <= 0) return '';
  if (EXPLICIT_PORTAL_STAFF_CODE7_BY_EMAIL[raw]) {
    return EXPLICIT_PORTAL_STAFF_CODE7_BY_EMAIL[raw];
  }
  const local = raw.slice(0, atIdx).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (local.length < 7) return '';
  return local.slice(0, 7);
}

export function derivePortalLegacyStaffCode8(email) {
  const raw = String(email || '').trim();
  const atIdx = raw.indexOf('@');
  if (atIdx <= 0) return '';
  const local = raw.slice(0, atIdx).replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8);
  return local.length >= 2 ? local : '';
}

export function derivePortalLegacyStaffCode7(email) {
  return derivePortalStaffCode(email);
}

const PORTAL_STAFF_BLUEPRINT_V68 = [
  // 1. Founder
  { match: /mai\s+khanh\s+linh/, groupKey: 'founder', groupRank: 1, subGroup: 'founder', subRank: 1, order: 1, staffCodeOverride: 'BOOKTIM', staffCodeAliases: ['BOOKTIM', 'BOOKTIME', 'FOUNDER'] },
  // 2. Sales — QL Sales
  { match: /kieu\s+phuong\s+thao/, groupKey: 'sales', groupRank: 2, subGroup: 'ql_sales', subRank: 1, order: 1 },
  { match: /nguyen\s+thi\s+kieu\s+giang/, groupKey: 'sales', groupRank: 2, subGroup: 'ql_sales', subRank: 1, order: 2 },
  { match: /hoa\s+hong\s+trang/, groupKey: 'sales', groupRank: 2, subGroup: 'ql_sales', subRank: 1, order: 3 },
  // 2. Sales — NV Sales
  { match: /phung\s+duc\s+toan/, groupKey: 'sales', groupRank: 2, subGroup: 'nv_sales', subRank: 2, order: 1 },
  { match: /do\s+khanh\s+huyen/, groupKey: 'sales', groupRank: 2, subGroup: 'nv_sales', subRank: 2, order: 2 },
  { match: /nguyen\s+minh\s+thang/, groupKey: 'sales', groupRank: 2, subGroup: 'nv_sales', subRank: 2, order: 3 },
  { match: /vo\s+tan\s+ha\s+tien/, groupKey: 'sales', groupRank: 2, subGroup: 'nv_sales', subRank: 2, order: 4 },
  { match: /vu\s+thi\s+minh\s+anh/, groupKey: 'sales', groupRank: 2, subGroup: 'nv_sales', subRank: 2, order: 5 },
  { match: /ngo\s+thi\s+minh/, groupKey: 'sales', groupRank: 2, subGroup: 'nv_sales', subRank: 2, order: 6 },
  { match: /huynh\s+thi\s+ha\s+nhan/, groupKey: 'sales', groupRank: 2, subGroup: 'nv_sales', subRank: 2, order: 7 },
  // 2. Sales — Phòng Sản phẩm
  { match: /nguyen\s+thi\s+le\s+trinh/, groupKey: 'sales', groupRank: 2, subGroup: 'product_team', subRank: 3, order: 1 },
  { match: /nguyen\s+ngoc\s+linh/, groupKey: 'sales', groupRank: 2, subGroup: 'product_team', subRank: 3, order: 2 },
  { match: /nguyen\s+thi\s+hong\s+hoa|ngoc\s+hoa/, groupKey: 'sales', groupRank: 2, subGroup: 'product_team', subRank: 3, order: 3, canonicalName: 'Nguyễn Thị Hồng Hoa (Ngọc Hoa)' },
  // 3. Điều hành
  { match: /nguyen\s+thi\s+ngoc\s+bich/, groupKey: 'ops', groupRank: 3, subGroup: 'ops', subRank: 1, order: 1 },
  { match: /le\s+ngoc\s+truc\s+quynh/, groupKey: 'ops', groupRank: 3, subGroup: 'ops', subRank: 1, order: 2 },
  // 4. Quản lý VP Hà Nội (ngay trước Kế toán)
  { match: /bui\s+thi\s+thuy\s+chinh/, groupKey: 'hanoi_manager', groupRank: 4, subGroup: 'hanoi_manager', subRank: 1, order: 1 },
  // 5. Kế toán
  { match: /nguyen\s+thi\s+lan\s+anh/, groupKey: 'accounting', groupRank: 5, subGroup: 'accounting', subRank: 1, order: 1 },
  { match: /do\s+thi\s+bich\s+thom/, groupKey: 'accounting', groupRank: 5, subGroup: 'accounting', subRank: 1, order: 2 },
  // 6. Back Office (AGM)
  { match: /nguyen\s+thi\s+phuong\s+linh/, groupKey: 'back_office', groupRank: 6, subGroup: 'back_office', subRank: 1, order: 1 },
  // 7. CEO (đứng cuối)
  { match: /pham\s+quang\s+huy/, groupKey: 'ceo', groupRank: 7, subGroup: 'ceo', subRank: 1, order: 1 }
];

const DEPARTED_STAFF_MATCHERS_V68 = [
  { match: /dang\s+thi\s+xuan/, emailMatch: /ddomicehn@timestravel\.vn/i, revokedStaffCode: 'DDOMICEH', revokedStaffCodes: ['DDOMICEH', 'DDOMICE'] }
];

const PORTAL_REVOKED_STAFF_CODES = new Set(['DDOMICE', 'DDOMICEH']);

const REQUIRED_SALES_ADDITIONS_V68 = [
  { name: 'Ngô Thị Minh', role: 'Sales Executive', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', phone: '', zaloPhone: '', email: 'sales09@timestravel.vn', facebook: '', staffCode: '' },
  { name: 'Huỳnh Thị Hà Nhân', role: 'Sales Executive', branch: 'VP Đà Nẵng', branchCode: 'VPĐN', phone: '', zaloPhone: '', email: 'sales30.timestravel@gmail.com', facebook: '', staffCode: '' }
];

function classifyStaffPortal7(member) {
  const nName = normStaffNameKey(member?.name);
  for (const bp of PORTAL_STAFF_BLUEPRINT_V68) {
    if (bp.match.test(nName)) return bp;
  }
  const role = String(member?.role || '').toLowerCase();
  if (/\bfounder\b/.test(role)) return { groupKey: 'founder', groupRank: 1, subGroup: 'founder', subRank: 1, order: 99 };
  if (/\bceo\b/.test(role)) return { groupKey: 'ceo', groupRank: 7, subGroup: 'ceo', subRank: 1, order: 99 };
  if (/\b(?:accountant|ke\s*toan|kế\s*toán)\b/i.test(role)) return { groupKey: 'accounting', groupRank: 5, subGroup: 'accounting', subRank: 1, order: 99 };
  if (/\b(?:op|tour\s*operator|điều\s*hành|dieu\s*hanh)\b/i.test(role)) return { groupKey: 'ops', groupRank: 3, subGroup: 'ops', subRank: 1, order: 99 };
  if (/\b(?:agm|back\s*office|hành\s*chính|nhân\s*sự)\b/i.test(role)) return { groupKey: 'back_office', groupRank: 6, subGroup: 'back_office', subRank: 1, order: 99 };
  if (/\bsales\s*manager\b/i.test(role)) return { groupKey: 'sales', groupRank: 2, subGroup: 'ql_sales', subRank: 1, order: 99 };
  if (/\b(?:sản\s*phẩm|san\s*pham|product)\b/i.test(role)) return { groupKey: 'sales', groupRank: 2, subGroup: 'product_team', subRank: 3, order: 99 };
  if (/\b(?:sales|kinh\s*doanh|ticketing|booking)\b/i.test(role)) return { groupKey: 'sales', groupRank: 2, subGroup: 'nv_sales', subRank: 2, order: 99 };
  return { groupKey: 'back_office', groupRank: 6, subGroup: 'back_office', subRank: 2, order: 99 };
}

export function sortStaffPortal7(list = []) {
  return [...(Array.isArray(list) ? list : [])].sort((a, b) => {
    const ga = Number.isFinite(Number(a?.portalGroupRank)) ? Number(a.portalGroupRank) : classifyStaffPortal7(a).groupRank;
    const gb = Number.isFinite(Number(b?.portalGroupRank)) ? Number(b.portalGroupRank) : classifyStaffPortal7(b).groupRank;
    if (ga !== gb) return ga - gb;
    const sa = Number.isFinite(Number(a?.portalSubRank)) ? Number(a.portalSubRank) : classifyStaffPortal7(a).subRank;
    const sb = Number.isFinite(Number(b?.portalSubRank)) ? Number(b.portalSubRank) : classifyStaffPortal7(b).subRank;
    if (sa !== sb) return sa - sb;
    const oa = Number.isFinite(Number(a?.portalOrder)) ? Number(a.portalOrder) : classifyStaffPortal7(a).order;
    const ob = Number.isFinite(Number(b?.portalOrder)) ? Number(b.portalOrder) : classifyStaffPortal7(b).order;
    if (oa !== ob) return oa - ob;
    return String(a?.name || '').localeCompare(String(b?.name || ''), 'vi');
  });
}

export function getPortalStaffDirectoryV68(rawList = null, { includeDeparted = false } = {}) {
  const source = (Array.isArray(rawList) && rawList.length)
    ? rawList
    : DEFAULT_COMPANY_DIRECTORY.staff;

  const byKey = new Map();
  const upsertMember = (raw) => {
    if (!raw || typeof raw !== 'object') return;
    const nName = normStaffNameKey(raw.name);
    if (!nName) return;

    const depRule = DEPARTED_STAFF_MATCHERS_V68.find(
      (d) => d.match.test(nName) || (d.emailMatch && d.emailMatch.test(String(raw.email || '')))
    );
    const isDeparted = raw.departed === true || raw.active === false || Boolean(depRule);

    // Merge Hồng Hoa / Ngọc Hoa into a single canonical profile
    const isHongHoa = /nguyen\s+thi\s+hong\s+hoa|ngoc\s+hoa/.test(nName);
    const dedupeKey = isHongHoa ? 'canon:nguyen_thi_hong_hoa' : `staff:${nName}`;
    const bp = classifyStaffPortal7(raw);
    const groupMeta = PORTAL_STAFF_GROUPS_V68.find((g) => g.key === bp.groupKey) || PORTAL_STAFF_GROUPS_V68[5];

    const emailClean = String(raw.email || '').trim().toLowerCase();
    const explicitOverride = String(bp.staffCodeOverride || raw.staffCodeOverride || raw.staffCode || '').trim().toUpperCase();
    const rawAliases = [
      ...(Array.isArray(bp.staffCodeAliases) ? bp.staffCodeAliases : []),
      ...(Array.isArray(raw.staffCodeAliases) ? raw.staffCodeAliases : []),
      ...(Array.isArray(raw.legacyStaffCodes) ? raw.legacyStaffCodes : [])
    ];

    const existing = byKey.get(dedupeKey);
    if (existing) {
      if (!existing.phone && raw.phone) existing.phone = String(raw.phone).trim();
      if (!existing.zaloPhone && raw.zaloPhone) existing.zaloPhone = String(raw.zaloPhone).trim();
      if (!existing.email && emailClean) {
        existing.email = emailClean;
      }
      if (raw.emailVerified === false) existing.emailVerified = false;
      else if (raw.emailVerified === true && existing.emailVerified === undefined) existing.emailVerified = true;
      if (!existing._explicitOverride && explicitOverride) existing._explicitOverride = explicitOverride;
      if (rawAliases.length) existing._rawAliases.push(...rawAliases);
      if (!existing.facebook && raw.facebook) existing.facebook = String(raw.facebook).trim();
      if (isDeparted) {
        existing.departed = true;
        existing.active = false;
        existing.staffCode = '';
        if (depRule?.revokedStaffCode) {
          existing.revokedStaffCode = depRule.revokedStaffCode;
          existing.revokedStaffCodes = [...(depRule.revokedStaffCodes || [depRule.revokedStaffCode])];
          existing.staffCodeDisabled = true;
        }
      }
      return;
    }

    const entry = {
      ...raw,
      name: bp.canonicalName || String(raw.name || '').trim(),
      phone: String(raw.phone || '').trim(),
      zaloPhone: String(raw.zaloPhone || '').trim(),
      email: emailClean,
      facebook: String(raw.facebook || '').trim(),
      departed: isDeparted,
      active: !isDeparted,
      staffCode: '',
      staffCodeConflict: false,
      conflictCode: '',
      legacyStaffCodes: [],
      staffCodeAliases: [],
      ...(depRule?.revokedStaffCode
        ? {
            revokedStaffCode: depRule.revokedStaffCode,
            revokedStaffCodes: [...(depRule.revokedStaffCodes || [depRule.revokedStaffCode])],
            staffCodeDisabled: true
          }
        : {}),
      portalGroupKey: bp.groupKey,
      portalGroupLabel: groupMeta.label,
      portalGroupRank: bp.groupRank,
      portalSubGroup: bp.subGroup,
      portalSubRank: bp.subRank,
      portalOrder: bp.order,
      _explicitOverride: explicitOverride,
      _rawAliases: rawAliases
    };
    byKey.set(dedupeKey, entry);
  };

  for (const item of source) upsertMember(item);
  for (const add of REQUIRED_SALES_ADDITIONS_V68) upsertMember(add);

  // Resolve exact 7-char primary codes (0 auto-pad), hidden 8-char & short aliases, emailVerified guard & conflict detection (never auto-append 1, 2)
  const allEntries = Array.from(byKey.values());
  const revokedSet = new Set(PORTAL_REVOKED_STAFF_CODES);
  for (const e of allEntries) {
    if (e.departed) {
      if (e.revokedStaffCode) revokedSet.add(String(e.revokedStaffCode).trim().toUpperCase());
      if (Array.isArray(e.revokedStaffCodes)) {
        for (const rc of e.revokedStaffCodes) {
          const norm = String(rc || '').trim().toUpperCase();
          if (norm) revokedSet.add(norm);
        }
      }
    }
  }

  const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const primary7Re = /^[A-Z0-9]{7}$/;
  const codeFmtRe = /^[A-Z0-9_-]{2,32}$/;
  const ownerKeyOf = (e) => (PORTAL_FOUNDER_EMAILS_SET.has(e.email) ? '__founder_pair__' : e.email);
  const primaryOwners = new Map();
  const candidates = new Map();

  for (const e of allEntries) {
    const eligible = !e.departed && e.active !== false && emailRe.test(e.email) && e.emailVerified !== false;
    const atIdx = emailRe.test(e.email) ? e.email.indexOf('@') : -1;
    const localPrefix = atIdx > 0 ? e.email.slice(0, atIdx).replace(/[^a-zA-Z0-9]/g, '').toUpperCase() : '';
    if (!eligible) {
      e.needsExplicitCode7 = false;
      continue;
    }
    const derived7 = derivePortalStaffCode(e.email);
    const legacy8 = derivePortalLegacyStaffCode8(e.email);
    const validOverride7 = e._explicitOverride && primary7Re.test(e._explicitOverride) ? e._explicitOverride : '';
    const primary = validOverride7 || derived7;
    e.needsExplicitCode7 = Boolean(!primary && localPrefix.length >= 2 && localPrefix.length < 7);
    if (!primary || revokedSet.has(primary)) continue;

    const ownerKey = ownerKeyOf(e);
    if (!primaryOwners.has(primary)) primaryOwners.set(primary, new Set());
    primaryOwners.get(primary).add(ownerKey);

    const aliasList = [];
    const seen = new Set();
    const rawPool = [...(e._rawAliases || [])];
    if (legacy8 && legacy8 !== primary) rawPool.push(legacy8);
    if (localPrefix.length >= 2 && localPrefix.length < 7 && localPrefix !== primary) {
      rawPool.push(localPrefix);
    }
    if (PORTAL_FOUNDER_EMAILS_SET.has(e.email)) {
      rawPool.push('BOOKTIME', 'FOUNDER');
    }
    for (const rawA of rawPool) {
      const norm = String(rawA || '').trim().toUpperCase();
      if (!norm || !codeFmtRe.test(norm) || revokedSet.has(norm) || norm === primary || seen.has(norm)) continue;
      seen.add(norm);
      aliasList.push(norm);
    }
    candidates.set(e, { primary, aliasList, ownerKey });
  }

  const aliasOwners = new Map();
  for (const [, info] of candidates.entries()) {
    if ((primaryOwners.get(info.primary)?.size || 0) > 1) continue;
    for (const a of info.aliasList) {
      if (!aliasOwners.has(a)) aliasOwners.set(a, new Set());
      aliasOwners.get(a).add(info.ownerKey);
    }
  }

  for (const e of allEntries) {
    const info = candidates.get(e);
    delete e._explicitOverride;
    delete e._rawAliases;
    if (!info) {
      e.staffCode = '';
      e.staffCodeConflict = false;
      e.conflictCode = '';
      e.legacyStaffCodes = [];
      e.staffCodeAliases = [];
      continue;
    }
    const owners = primaryOwners.get(info.primary);
    if (owners && owners.size > 1) {
      e.staffCode = '';
      e.staffCodeConflict = true;
      e.conflictCode = info.primary;
      e.legacyStaffCodes = [];
      e.staffCodeAliases = [];
      continue;
    }
    const safeLegacy = [];
    for (const a of info.aliasList) {
      if (revokedSet.has(a)) continue;
      const pOwners = primaryOwners.get(a);
      if (pOwners && (pOwners.size > 1 || (pOwners.size === 1 && !pOwners.has(info.ownerKey)))) continue;
      const aOwners = aliasOwners.get(a);
      if (aOwners && aOwners.size > 1) continue;
      safeLegacy.push(a);
    }
    e.staffCode = info.primary;
    e.staffCodeConflict = false;
    e.conflictCode = '';
    e.legacyStaffCodes = safeLegacy;
    e.staffCodeAliases = [info.primary, ...safeLegacy];
  }

  const list = allEntries.filter((m) => includeDeparted || !m.departed);
  return sortStaffPortal7(list);
}

export const LOYALTY_TIERS_2027_EFFECTIVE_FROM = '2027-01-01';

export const LOYALTY_TIER_ORDER_RANK = Object.freeze({
  SILVER: 1,
  GOLD: 2,
  DIAMOND: 3,
  PLATINUM: 4
});

export const CTV_OFFER_HELP_TEXT_MUC_E =
  'Tích điểm: đơn đủ điều kiện checkout, thanh toán đủ; Web 5–7 điểm/đêm theo hạng, ngoài Web 1 điểm/đêm. Đổi điểm: 1 điểm = 1.000đ. Dùng ưu đãi: đăng nhập đúng tài khoản, tự chọn voucher hoặc đổi điểm khi chốt dịch vụ và gửi đơn trên Web. Xem điểm/voucher trong Kho ưu đãi.';

export const SALES_OFFER_HELP_TEXT_MUC_E =
  'Đơn từ Web: CTV tự chọn ưu đãi, Sales nhận và kiểm tra hợp lệ. Đơn Zalo: muốn dùng ưu đãi, CTV đăng nhập Web và tự gửi đơn. Sales không chọn, đổi điểm hoặc sửa voucher thay CTV.';

export const LOYALTY_RULES_LINK_LABEL = 'Xem quy chế điểm & hạng';

export const LEGACY_LOYALTY_TIERS_2026 = Object.freeze([
  Object.freeze({ key: 'SILVER', label: 'Hạng Bạc', shortLabel: 'Bạc', minPoints: 0, webRatePerNight: 5, birthdayVoucherVnd: 50000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'GOLD', label: 'Hạng Vàng', shortLabel: 'Vàng', minPoints: 100, webRatePerNight: 6, birthdayVoucherVnd: 100000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'DIAMOND', label: 'Hạng Kim cương', shortLabel: 'Kim cương', minPoints: 500, webRatePerNight: 7, birthdayVoucherVnd: 200000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'PLATINUM', label: 'Hạng Platinum', shortLabel: 'Platinum', minPoints: null, webRatePerNight: null, birthdayVoucherVnd: null, configured: false, locked: true, comingSoon: true })
]);

export const POLICY_2027_LOYALTY_TIERS = Object.freeze([
  Object.freeze({ key: 'SILVER', label: 'Hạng Bạc', shortLabel: 'Bạc', minPoints: 0, webRatePerNight: 5, birthdayVoucherVnd: 50000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'GOLD', label: 'Hạng Vàng', shortLabel: 'Vàng', minPoints: 200, webRatePerNight: 6, birthdayVoucherVnd: 100000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'DIAMOND', label: 'Hạng Kim cương', shortLabel: 'Kim cương', minPoints: 1000, webRatePerNight: 7, birthdayVoucherVnd: 200000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'PLATINUM', label: 'Hạng Platinum', shortLabel: 'Platinum', minPoints: null, webRatePerNight: null, birthdayVoucherVnd: null, configured: false, locked: true, comingSoon: true })
]);

export const DEFAULT_LOYALTY_CONFIG = Object.freeze({
  pointsPerRoomNight: 1,
  pointValueVnd: 1000,
  tiersEffectiveFrom: LOYALTY_TIERS_2027_EFFECTIVE_FROM,
  tiers: Object.freeze([
    Object.freeze({ key: 'SILVER', label: 'Hạng Bạc', minPoints: 0 }),
    Object.freeze({ key: 'GOLD', label: 'Hạng Vàng', minPoints: 100 }),
    Object.freeze({ key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 500 })
  ]),
  salesMilestones: Object.freeze({
    ctv_activated: Object.freeze({ amountVnd: 0, configured: false }),
    first_completed_order: Object.freeze({ amountVnd: 0, configured: false }),
    subsequent_completed_order: Object.freeze({ amountVnd: 0, configured: false })
  })
});

export function getVnTodayIsoClient(nowMs = Date.now()) {
  const ms = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const d = new Date(ms + 7 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatPointsDotClient(n) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function normalizeClientTierItem(raw, fallback) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const fb = fallback && typeof fallback === 'object' ? fallback : POLICY_2027_LOYALTY_TIERS[0];
  const key = String(src.key || fb.key || 'SILVER').trim().toUpperCase();
  const isPlat = key === 'PLATINUM';
  const locked = isPlat ? (src.locked !== false) : (src.locked === true);
  const comingSoon = isPlat ? (src.comingSoon !== false) : (src.comingSoon === true);
  const configured = isPlat ? (src.configured === true && !locked) : (src.configured !== false);
  const minPoints = isPlat && !configured
    ? null
    : Math.max(0, Number(src.minPoints ?? fb.minPoints ?? 0) || 0);
  const webRatePerNight = isPlat && !configured
    ? null
    : Math.max(1, Number(src.webRatePerNight ?? src.webPointsPerNight ?? fb.webRatePerNight ?? 5) || 5);
  const birthdayVoucherVnd = isPlat && !configured
    ? null
    : Math.max(0, Number(src.birthdayVoucherVnd ?? fb.birthdayVoucherVnd ?? 50000) || 50000);
  const shortLabel = String(
    src.shortLabel
    || fb.shortLabel
    || String(src.label || fb.label || key).replace(/^Hạng\s+/i, '')
  ).trim();
  const fullLabel = String(src.label || src.fullLabel || fb.label || `Hạng ${shortLabel}`).trim();
  return {
    key,
    label: fullLabel,
    fullLabel,
    shortLabel,
    minPoints,
    minPointsText: isPlat && !configured ? 'Sắp ra mắt' : `${formatPointsDotClient(minPoints)} điểm`,
    webRatePerNight,
    webPointsPerNight: webRatePerNight,
    webRateText: isPlat && !configured ? 'Sắp ra mắt' : `${webRatePerNight} điểm/đêm`,
    birthdayVoucherVnd,
    birthdayVoucherText: isPlat && !configured ? 'Sắp ra mắt' : `${formatPointsDotClient(birthdayVoucherVnd)}đ`,
    configured,
    locked,
    comingSoon
  };
}

function ensureFourTierColumns(rawTiers, fallbackTiers) {
  const srcList = Array.isArray(rawTiers) && rawTiers.length ? rawTiers : fallbackTiers;
  const byKey = new Map();
  for (const item of srcList) {
    if (!item || typeof item !== 'object') continue;
    const k = String(item.key || '').trim().toUpperCase();
    if (k) byKey.set(k, item);
  }
  const out = [];
  for (const fb of fallbackTiers) {
    out.push(normalizeClientTierItem(byKey.get(fb.key) || fb, fb));
  }
  return out;
}

function buildTransitionBannerClient(effectiveFrom, legacyTiers, nextTiers) {
  const effDisplay = `${effectiveFrom.slice(8, 10)}/${effectiveFrom.slice(5, 7)}/${effectiveFrom.slice(0, 4)}`;
  const legGold = legacyTiers.find((t) => t.key === 'GOLD')?.minPoints ?? 100;
  const legDiamond = legacyTiers.find((t) => t.key === 'DIAMOND')?.minPoints ?? 500;
  const newGold = nextTiers.find((t) => t.key === 'GOLD')?.minPoints ?? 200;
  const newDiamond = nextTiers.find((t) => t.key === 'DIAMOND')?.minPoints ?? 1000;
  if (effectiveFrom === LOYALTY_TIERS_2027_EFFECTIVE_FROM) {
    return `Ngưỡng hiện hành đến 31/12/2026: Vàng ${formatPointsDotClient(legGold)} điểm · Kim cương ${formatPointsDotClient(legDiamond)} điểm. Từ ${effDisplay} áp dụng ngưỡng mới: Vàng ${formatPointsDotClient(newGold)} điểm · Kim cương ${formatPointsDotClient(newDiamond)} điểm (không hạ hạng đã công nhận).`;
  }
  return `Ngưỡng hiện hành trước ${effDisplay}: Vàng ${formatPointsDotClient(legGold)} điểm · Kim cương ${formatPointsDotClient(legDiamond)} điểm. Từ ${effDisplay} áp dụng ngưỡng mới: Vàng ${formatPointsDotClient(newGold)} điểm · Kim cương ${formatPointsDotClient(newDiamond)} điểm (không hạ hạng đã công nhận).`;
}

export function resolveEffectiveLoyaltyTiersClient(configOrSchedule = {}, nowMs = Date.now()) {
  const src = configOrSchedule && typeof configOrSchedule === 'object' ? configOrSchedule : {};
  const srvSched = src.tierSchedule && typeof src.tierSchedule === 'object' ? src.tierSchedule : null;
  const cfg = src.config && typeof src.config === 'object' ? { ...src.config, ...src } : src;

  const rawEff = String(
    srvSched?.effectiveFrom
    || cfg.tiersEffectiveFrom
    || cfg.webPointsEffectiveFrom
    || cfg.effectiveFrom
    || ''
  ).trim().slice(0, 10);
  const effectiveFrom = /^\d{4}-\d{2}-\d{2}$/.test(rawEff) ? rawEff : LOYALTY_TIERS_2027_EFFECTIVE_FROM;
  const todayVnIso = String(srvSched?.todayVnIso || '').trim().slice(0, 10) || getVnTodayIsoClient(nowMs);
  const isPostEffectiveDate = typeof srvSched?.isPostEffectiveDate === 'boolean'
    ? srvSched.isPostEffectiveDate
    : todayVnIso >= effectiveFrom;

  const hasExplicitV2Tiers = Number(cfg.tierPolicyVersion) >= 2
    && Array.isArray(cfg.tiers)
    && cfg.tiers.length > 0;

  const policy2027Tiers = ensureFourTierColumns(
    hasExplicitV2Tiers ? cfg.tiers : POLICY_2027_LOYALTY_TIERS,
    POLICY_2027_LOYALTY_TIERS
  );
  const legacy2026Tiers = ensureFourTierColumns(
    Array.isArray(cfg.legacyTiers) && cfg.legacyTiers.length ? cfg.legacyTiers : LEGACY_LOYALTY_TIERS_2026,
    LEGACY_LOYALTY_TIERS_2026
  );

  const serverActiveRaw = Array.isArray(srvSched?.activeTiers) && srvSched.activeTiers.length
    ? srvSched.activeTiers
    : (Array.isArray(src.activeTiers) && src.activeTiers.length ? src.activeTiers : null);

  if (serverActiveRaw) {
    const fbPool = isPostEffectiveDate ? policy2027Tiers : legacy2026Tiers;
    const normalizedActive = ensureFourTierColumns(serverActiveRaw, fbPool);
    const upcomingTiers = Array.isArray(srvSched?.upcomingSchedule?.tiers) && srvSched.upcomingSchedule.tiers.length
      ? ensureFourTierColumns(srvSched.upcomingSchedule.tiers, policy2027Tiers)
      : policy2027Tiers;
    const banner = isPostEffectiveDate
      ? ''
      : (String(srvSched?.transitionBannerVi || src.transitionBannerVi || '').trim()
        || buildTransitionBannerClient(effectiveFrom, normalizedActive, upcomingTiers));
    return {
      effectiveFrom,
      todayVnIso,
      isPostEffectiveDate,
      activeSchedule: String(srvSched?.activeSchedule || (isPostEffectiveDate ? 'POLICY_2027' : 'LEGACY_2026')),
      activeTiers: normalizedActive,
      upcomingSchedule: isPostEffectiveDate ? null : { effectiveFrom, tiers: upcomingTiers },
      transitionBannerVi: banner
    };
  }

  if (isPostEffectiveDate) {
    return {
      effectiveFrom,
      todayVnIso,
      isPostEffectiveDate: true,
      activeSchedule: 'POLICY_2027',
      activeTiers: policy2027Tiers,
      upcomingSchedule: null,
      transitionBannerVi: ''
    };
  }

  return {
    effectiveFrom,
    todayVnIso,
    isPostEffectiveDate: false,
    activeSchedule: 'LEGACY_2026',
    activeTiers: legacy2026Tiers,
    upcomingSchedule: {
      effectiveFrom,
      tiers: policy2027Tiers
    },
    transitionBannerVi: buildTransitionBannerClient(effectiveFrom, legacy2026Tiers, policy2027Tiers)
  };
}

function parseDateIsoLoose(raw) {
  const s = String(raw || '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) {
    const dt = new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    if (dt.getUTCFullYear() === Number(iso[1]) && dt.getUTCMonth() === Number(iso[2]) - 1 && dt.getUTCDate() === Number(iso[3])) {
      return dt;
    }
    return null;
  }
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (dmy) {
    const dt = new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])));
    if (dt.getUTCFullYear() === Number(dmy[3]) && dt.getUTCMonth() === Number(dmy[2]) - 1 && dt.getUTCDate() === Number(dmy[1])) {
      return dt;
    }
  }
  return null;
}

export function computeRoomNights(checkIn, checkOut, roomsCount = 1) {
  const a = parseDateIsoLoose(checkIn);
  const b = parseDateIsoLoose(checkOut);
  if (!a || !b) return 0;
  const nights = Math.round((b.getTime() - a.getTime()) / 86400000);
  if (nights <= 0) return 0;
  const rooms = Math.max(1, Math.floor(Number(roomsCount) || 1));
  return nights * rooms;
}

export function resolveCtvTier(tierPoints, config = DEFAULT_LOYALTY_CONFIG, opts = {}) {
  const pts = Math.max(0, Number(tierPoints) || 0);
  const nowMs = opts && Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const schedule = resolveEffectiveLoyaltyTiersClient(config || DEFAULT_LOYALTY_CONFIG, nowMs);
  const activeTiers = schedule.activeTiers;
  const configuredAsc = activeTiers
    .filter((t) => t && (
      t.key === 'SILVER'
      || (t.configured !== false && t.locked !== true && t.comingSoon !== true && t.minPoints !== null && t.minPoints !== undefined)
    ))
    .slice()
    .sort((a, b) => Number(a.minPoints || 0) - Number(b.minPoints || 0));

  let active = configuredAsc[0] || activeTiers[0] || POLICY_2027_LOYALTY_TIERS[0];
  for (const t of configuredAsc) {
    if (pts >= Number(t.minPoints || 0)) active = t;
  }

  let protectedByRecognizedFloor = false;
  const floorKey = String(opts?.recognizedMinTierKey || '').trim().toUpperCase();
  if (floorKey && LOYALTY_TIER_ORDER_RANK[floorKey]) {
    const floorTier = configuredAsc.find((t) => t.key === floorKey);
    if (floorTier && (LOYALTY_TIER_ORDER_RANK[floorKey] || 0) > (LOYALTY_TIER_ORDER_RANK[active.key] || 0)) {
      active = floorTier;
      protectedByRecognizedFloor = true;
    }
  }

  const nextTier = configuredAsc.find((t) => Number(t.minPoints || 0) > Number(active.minPoints || 0)) || null;
  const pointsToNextTier = nextTier ? Math.max(0, Number(nextTier.minPoints || 0) - pts) : 0;

  return {
    key: String(active.key || 'SILVER'),
    label: String(active.label || 'Hạng Bạc'),
    minPoints: Number(active.minPoints || 0),
    protectedByRecognizedFloor,
    recognizedMinTierKey: floorKey || String(active.key || 'SILVER'),
    nextTier,
    pointsToNextTier,
    activeTiers,
    activeSchedule: schedule.activeSchedule,
    effectiveFrom: schedule.effectiveFrom,
    isPostEffectiveDate: schedule.isPostEffectiveDate,
    transitionBannerVi: schedule.transitionBannerVi
  };
}

export const STAFF_ROLES = Object.freeze([
  { key: 'admin', label: 'Quản trị viên cấp dưới' },
  { key: 'product_staff', label: 'Nhân viên Phòng Sản phẩm' },
  { key: 'sales', label: 'Nhân viên Kinh doanh (Sales)' }
]);

export const STAFF_ROLE_LABELS = Object.freeze({
  super_admin: 'Quản trị viên tối cao',
  admin: 'Quản trị viên',
  product_staff: 'Phòng Sản phẩm',
  sales: 'Sales Kinh doanh',
  ctv: 'Cộng tác viên'
});

export const ADMIN_PERMISSIONS = Object.freeze([
  { key: 'design_media', label: 'Thiết kế giao diện & Ảnh/Video' },
  { key: 'deals_stopsales', label: 'Khuyến mãi nổi bật & Stop Sales' },
  { key: 'inventory_flights', label: 'Quỹ phòng sẵn & Landtour / Tour' },
  { key: 'write_content', label: 'Viết & sửa bài Landtour / Tour trọn gói' },
  { key: 'edit_hotel_sync', label: 'Sửa giá/thông tin KS trực tiếp & ánh xạ Sheet' },
  { key: 'approve_ctv', label: 'Duyệt tài khoản CTV mới & phân Sales phụ trách' },
  { key: 'ai_email_connect', label: 'Kết nối AI & Quét Gmail tự động' },
  { key: 'manage_requests', label: 'Nhận đơn, điều phối yêu cầu & CSKH' },
  { key: 'manage_sales_duty', label: 'Lịch trực & Người thay thế Sales' },
  { key: 'manage_ctv_vouchers', label: 'Quản lý CTV, Cấp Voucher & Xem báo cáo' },
  { key: 'manage_voucher_catalog', label: 'Chỉnh danh mục khách sạn Voucher/Commit hiển thị cho CTV' }
]);

export function defaultAdminPermissions() {
  return Object.fromEntries(ADMIN_PERMISSIONS.map(p => [p.key, true]));
}

export function defaultPermsForRole(role) {
  const r = String(role || 'admin');
  if (r === 'super_admin') return defaultAdminPermissions();
  if (r === 'admin') {
    return { ...defaultAdminPermissions(), manage_voucher_catalog: false };
  }
  const base = Object.fromEntries(ADMIN_PERMISSIONS.map(p => [p.key, false]));
  if (r === 'product_staff') {
    for (const k of ['design_media', 'deals_stopsales', 'inventory_flights', 'write_content', 'edit_hotel_sync', 'ai_email_connect', 'manage_ctv_vouchers']) base[k] = true;
  } else if (r === 'sales') {
    base.manage_requests = true;
  }
  return base;
}

const VOUCHER_PUBLIC_ID_RE = /^[a-z0-9_-]{1,80}$/i;

export function canManageVoucherCatalog(authState) {
  if (!authState || typeof authState !== 'object') return false;
  const role = String(authState.staffRole || authState.role || '').trim().toLowerCase();
  if (authState.isSuperAdmin === true || role === 'super_admin' || role === 'founder') return true;
  const perms = authState.permissions || authState.adminPermissions || {};
  if (perms.manage_voucher_catalog === true) return true;
  return false;
}

export function normalizeVoucherCatalogConfig(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const cleanList = (arr) => {
    const out = [];
    const seen = new Set();
    for (const item of (Array.isArray(arr) ? arr : [])) {
      const id = String(item || '').trim();
      if (!id || !VOUCHER_PUBLIC_ID_RE.test(id)) continue;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= 200) break;
    }
    return out;
  };
  const includedIds = cleanList(src.includedIds);
  const incSet = new Set(includedIds);
  const excludedIds = cleanList(src.excludedIds).filter((id) => !incSet.has(id));
  return {
    includedIds,
    excludedIds,
    updatedAt: String(src.updatedAt || '').trim(),
    updatedBy: String(src.updatedBy || '').trim().toLowerCase()
  };
}

const CTV_11_TO_78COL_CLIENT_MAP = Object.freeze({
  design_media: Object.freeze({ effKey: 'canEditVisualMedia', col: 'AT', groupCol: 'J' }),
  deals_stopsales: Object.freeze({ effKey: 'canManagePromoStopSales', col: 'AU', groupCol: 'K' }),
  inventory_flights: Object.freeze({ effKey: 'canManageRoomFundLandtour', col: 'AV', groupCol: 'L' }),
  write_content: Object.freeze({ effKey: 'canWriteEditTour', col: 'AW', groupCol: 'J' }),
  edit_hotel_sync: Object.freeze({ effKey: 'canEditPriceMapping', col: 'AX', groupCol: 'K' }),
  approve_ctv: Object.freeze({ effKey: 'canApproveCtvAssignSales', col: 'AY', groupCol: 'M' }),
  ai_email_connect: Object.freeze({ effKey: 'canUseBusinessAiGmail', col: 'AZ', groupCol: 'R' }),
  manage_requests: Object.freeze({ effKey: 'canReceiveCtvRequestsCskh', col: 'BA', groupCol: 'M' }),
  manage_sales_duty: Object.freeze({ effKey: 'canViewDutySchedule', col: 'BB', groupCol: 'M' }),
  manage_ctv_vouchers: Object.freeze({ effKey: 'canViewCtvVoucherReport', col: 'BC', groupCol: 'M' }),
  manage_voucher_catalog: Object.freeze({ effKey: 'canManageCommitCatalog', col: 'BD', groupCol: 'L' })
});

export function normalizeAdminPermissions(raw) {
  const out = {};
  const nested = (raw && typeof raw === 'object' && raw.permissions && typeof raw.permissions === 'object')
    ? raw.permissions
    : null;
  const rbacSrc = String(raw?.rbacSource || '').trim().toLowerCase();
  const isSynced78 = Boolean(
    rbacSrc.startsWith('phan_quyen_')
    || (nested && ('canEditVisualMedia' in nested || 'col_AT' in nested))
  );
  for (const p of ADMIN_PERMISSIONS) {
    const spec = CTV_11_TO_78COL_CLIENT_MAP[p.key];
    if (isSynced78 && nested) {
      if (spec && nested[`grp_${spec.groupCol}`] === false) {
        out[p.key] = false;
      } else if (spec && spec.effKey in nested) {
        out[p.key] = Boolean(nested[spec.effKey]);
      } else if (spec && (`col_${spec.col}`) in nested) {
        out[p.key] = Boolean(nested[`col_${spec.col}`]);
      } else if (p.key in nested) {
        out[p.key] = Boolean(nested[p.key]);
      } else {
        out[p.key] = false;
      }
      continue;
    }
    if (raw && typeof raw === 'object' && p.key in raw) out[p.key] = Boolean(raw[p.key]);
    else if (nested && p.key in nested) out[p.key] = Boolean(nested[p.key]);
    else if (raw && typeof raw === 'object' && ('perm_' + p.key) in raw) out[p.key] = Boolean(raw['perm_' + p.key]);
    else out[p.key] = false;
  }
  return out;
}

export async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value || ''));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function readFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('nullValue' in v) return null;
  if (v.arrayValue && Array.isArray(v.arrayValue.values)) return v.arrayValue.values.map(readFsValue);
  if (v.mapValue && v.mapValue.fields) {
    const o = {};
    for (const [mk, mv] of Object.entries(v.mapValue.fields)) o[mk] = readFsValue(mv);
    return o;
  }
  return null;
}

function parseDocFields(doc) {
  const out = {};
  const f = doc?.fields || {};
  for (const [k, v] of Object.entries(f)) out[k] = readFsValue(v);
  return out;
}

function encodeFsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number' && Number.isInteger(v)) return { integerValue: String(v) };
  if (typeof v === 'number') return { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encodeFsValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = encodeFsValue(val);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(v) };
}

export function encodeFsFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = encodeFsValue(v);
  }
  return fields;
}

export function measureFirestorePatchBodyBytes(obj) {
  const bodyStr = JSON.stringify({ fields: encodeFsFields(obj) });
  if (typeof TextEncoder === 'function') {
    return new TextEncoder().encode(bodyStr).length;
  }
  return bodyStr.length;
}

export function measureDesignFirestoreBodyBytes(design, updatedAt = '') {
  const ts = String(updatedAt || design?.updatedAt || new Date().toISOString());
  return measureFirestorePatchBodyBytes({
    updatedAt: ts,
    json: JSON.stringify(design || {})
  });
}

async function readFirestoreErrorBody(res) {
  let rawText = '';
  let parsed = null;
  if (typeof res?.text === 'function') {
    try {
      rawText = await res.text();
      if (rawText) {
        try { parsed = JSON.parse(rawText); } catch (_) {}
      }
    } catch (_) {}
  } else if (typeof res?.json === 'function') {
    try {
      parsed = await res.json();
    } catch (_) {}
  }
  const errObj = (parsed && typeof parsed === 'object' && parsed.error && typeof parsed.error === 'object')
    ? parsed.error
    : (Array.isArray(parsed) && parsed[0]?.error ? parsed[0].error : null);
  const firestoreStatus = String(errObj?.status || parsed?.status || '').trim();
  const detail = String(errObj?.message || parsed?.message || rawText || '').trim().slice(0, 400);
  return { firestoreStatus, detail };
}

function normalizeHotelMediaMap(rawMap) {
  if (!rawMap || typeof rawMap !== 'object') return {};
  const out = {};
  for (const [id, entry] of Object.entries(rawMap)) {
    if (!entry || typeof entry !== 'object') continue;
    out[id] = entry.mediaRev !== undefined && entry.mediaRev !== null
      ? { ...entry, mediaRev: String(entry.mediaRev) }
      : { ...entry };
  }
  return out;
}

export class FirestoreCatalog {
  constructor({ projectId = 'timestravelctv', fetcher = (...a) => globalThis.fetch(...a), signalMs = 12000, authTokenProvider = null, edgeBase = null, roleplay = false } = {}) {
    this.projectId = projectId;
    this.fetcher = fetcher;
    this.signalMs = signalMs;
    this.authTokenProvider = typeof authTokenProvider === 'function' ? authTokenProvider : null;
    this.base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
    const host = String(globalThis.location?.hostname || '');
    const autoEdge = /(?:^|\.)timestravel\.vn$|pages\.dev$/i.test(host) ? '/api/catalog-edge' : '';
    this.edgeBase = edgeBase !== null ? String(edgeBase || '') : autoEdge;
    this.roleplay = roleplay === true;
    this._edgeUnavailable = false;
    this._unifiedStampCache = null;
  }

  async _fetchEdgeJson(params, idToken = null) {
    if (!this.edgeBase || this._edgeUnavailable) return null;
    const tok = await this._resolveAuthToken(idToken);
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    const headers = tok ? { Authorization: 'Bearer ' + tok } : {};
    try {
      const res = await this.fetcher(`${this.edgeBase}?${qs.toString()}`, {
        method: 'GET',
        headers,
        credentials: this.roleplay ? 'omit' : 'include',
        cache: 'no-store',
        signal: AbortSignal.timeout(this.signalMs)
      });
      if (res.status === 404 || res.status === 503) {
        if (res.status === 404) this._edgeUnavailable = true;
        return null;
      }
      if (!res.ok) {
        if (res.status === 401) {
          const errData = await res.json().catch(() => null);
          if (errData?.error === 'QUICK_CODE_REVOKED') {
            try {
              if (globalThis.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
                globalThis.window.dispatchEvent(new globalThis.window.CustomEvent('times-quick-code-revoked', {
                  detail: {
                    error: 'QUICK_CODE_REVOKED',
                    message: errData?.message || 'Mã truy cập chung đã được thay đổi, vui lòng nhập mã mới.'
                  }
                }));
              }
            } catch (_) {}
          }
        } else if (res.status === 403) {
          const errData = await res.json().catch(() => null);
          if (errData?.error === 'ACCOUNT_LOGIN_LOCKED') {
            try {
              if (globalThis.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
                globalThis.window.dispatchEvent(new globalThis.window.CustomEvent('times-account-locked', {
                  detail: { error: 'ACCOUNT_LOGIN_LOCKED', message: errData?.message || errData?.reason || 'Tài khoản đã bị khóa đăng nhập.' }
                }));
              }
            } catch (_) {}
          }
        }
        return null;
      }
      const data = await res.json().catch(() => null);
      return data && data.ok === true ? data : null;
    } catch (_) {
      return null;
    }
  }

  async _postEdgeJson(endpoint, body = {}, idToken = null, { requireAuth = true } = {}) {
    const tok = await this._resolveAuthToken(idToken);
    if (requireAuth && !tok) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    const headers = { 'Content-Type': 'application/json' };
    if (tok) headers.Authorization = 'Bearer ' + tok;
    const res = await this.fetcher(endpoint, {
      method: 'POST',
      headers,
      credentials: this.roleplay ? 'omit' : 'include',
      cache: 'no-store',
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(this.signalMs)
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.ok === false) {
      if (res.status === 401 && data?.error === 'QUICK_CODE_REVOKED') {
        try {
          if (globalThis.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
            globalThis.window.dispatchEvent(new globalThis.window.CustomEvent('times-quick-code-revoked', {
              detail: {
                error: 'QUICK_CODE_REVOKED',
                message: data?.message || 'Mã truy cập chung đã được thay đổi, vui lòng nhập mã mới.'
              }
            }));
          }
        } catch (_) {}
      }
      if (res.status === 403 && data?.error === 'ACCOUNT_LOGIN_LOCKED') {
        try {
          if (globalThis.window && typeof globalThis.window.dispatchEvent === 'function' && typeof globalThis.window.CustomEvent === 'function') {
            globalThis.window.dispatchEvent(new globalThis.window.CustomEvent('times-account-locked', {
              detail: { error: 'ACCOUNT_LOGIN_LOCKED', message: data?.message || data?.reason || 'Tài khoản đã bị khóa đăng nhập.' }
            }));
          }
        } catch (_) {}
      }
      throw Object.assign(Error(data?.error || `EDGE_ERROR_${res.status}`), {
        status: res.status,
        code: data?.error || '',
        data
      });
    }
    return data || { ok: true };
  }

  async fetchUnifiedStamp(idToken = null, { force = false, fresh = true } = {}) {
    if (!this.edgeBase || this._edgeUnavailable) return null;
    const now = Date.now();
    if (!force && this._unifiedStampCache && now - this._unifiedStampCache.at < 3_000) {
      return this._unifiedStampCache.data;
    }
    const params = (force || fresh) ? { type: 'stamp', fresh: '1' } : { type: 'stamp' };
    const data = await this._fetchEdgeJson(params, idToken);
    if (data) this._unifiedStampCache = { at: now, data };
    return data;
  }

  async fetchHotelFullEdge(hotelId, { h = '', mh = '', idToken = null, fresh = false } = {}) {
    if (!hotelId || !this.edgeBase || this._edgeUnavailable) return null;
    const params = { type: 'hotel_full', id: hotelId, h, mh };
    if (fresh || !h) params.fresh = '1';
    return this._fetchEdgeJson(params, idToken);
  }

  setAuthTokenProvider(fn) {
    this.authTokenProvider = typeof fn === 'function' ? fn : null;
  }

  async _resolveAuthToken(explicitToken = null) {
    if (explicitToken) return explicitToken;
    if (typeof this.authTokenProvider === 'function') {
      try {
        const t = await this.authTokenProvider();
        if (t) return t;
      } catch (_) {}
    }
    return null;
  }

  async _getDoc(docPath, idToken = null) {
    const tok = await this._resolveAuthToken(idToken);
    const headers = tok ? { Authorization: 'Bearer ' + tok } : {};
    const res = await this.fetcher(`${this.base}/${docPath}`, {
      method: 'GET',
      headers,
      mode: 'cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.signalMs)
    });
    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) throw Object.assign(Error('AUTH_REQUIRED'), { status: res.status });
    if (!res.ok) throw Object.assign(Error('FIRESTORE_ERROR'), { status: res.status });
    return parseDocFields(await res.json());
  }

  async _patchDoc(docPath, obj, idToken = null, opts = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (idToken) headers.Authorization = 'Bearer ' + idToken;
    const fields = encodeFsFields(obj);
    let url = `${this.base}/${docPath}`;
    const maskPaths = Array.isArray(opts?.updateMask)
      ? opts.updateMask.map((p) => String(p || '').trim()).filter(Boolean)
      : (opts?.merge === true ? Object.keys(fields) : []);
    if (maskPaths.length) {
      const qs = maskPaths.map((fp) => `updateMask.fieldPaths=${encodeURIComponent(fp)}`).join('&');
      url += (url.includes('?') ? '&' : '?') + qs;
    }
    let res;
    try {
      res = await this.fetcher(url, {
        method: 'PATCH',
        headers,
        mode: 'cors',
        cache: 'no-store',
        body: JSON.stringify({ fields }),
        signal: AbortSignal.timeout(this.signalMs)
      });
    } catch (err) {
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        const timeoutSec = Math.max(1, Math.round((Number(this.signalMs) || 12000) / 1000));
        const detail = String(err?.message || `Request aborted after ${timeoutSec}s`).trim();
        throw Object.assign(
          Error(`FIRESTORE_WRITE_TIMEOUT (AbortError ${timeoutSec}s): Quá thời gian chờ phản hồi từ Firestore.`),
          {
            code: 'FIRESTORE_WRITE_TIMEOUT',
            status: 408,
            httpStatus: 408,
            firestoreStatus: 'DEADLINE_EXCEEDED',
            detail,
            isTimeout: true,
            cause: err
          }
        );
      }
      throw err;
    }
    if (!res.ok) {
      const httpStatus = Number(res.status || 0);
      const { firestoreStatus, detail } = await readFirestoreErrorBody(res);
      if (httpStatus === 401 || httpStatus === 403) {
        const fsCode = firestoreStatus || (httpStatus === 403 ? 'PERMISSION_DENIED' : 'UNAUTHENTICATED');
        const msg = detail
          ? `FORBIDDEN (HTTP ${httpStatus} ${fsCode}): ${detail}`
          : `FORBIDDEN (HTTP ${httpStatus} ${fsCode})`;
        throw Object.assign(Error(msg), {
          code: 'FORBIDDEN',
          status: httpStatus,
          httpStatus,
          firestoreStatus: fsCode,
          detail
        });
      }
      const tagParts = [`HTTP ${httpStatus}`];
      if (firestoreStatus) tagParts.push(firestoreStatus);
      const head = `FIRESTORE_WRITE_ERROR (${tagParts.join(' ')})`;
      const msg = detail ? `${head}: ${detail}` : head;
      throw Object.assign(Error(msg), {
        code: 'FIRESTORE_WRITE_ERROR',
        status: httpStatus,
        httpStatus,
        firestoreStatus,
        detail
      });
    }
    return parseDocFields(await res.json());
  }

  async _deleteDoc(docPath, idToken) {
    if (!idToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    const res = await this.fetcher(`${this.base}/${docPath}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ' + idToken },
      mode: 'cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.signalMs)
    });
    if (!res.ok && res.status !== 404) throw Object.assign(Error('FIRESTORE_DELETE_ERROR'), { status: res.status });
    return true;
  }

  async getVaultKeyForUser(idToken) {
    const doc = await this._getDoc('portal_auth_meta/vault', idToken);
    if (!doc || !/^[a-f0-9]{64}$/i.test(String(doc.vaultKey || ''))) return null;
    return { vaultKey: doc.vaultKey, revision: doc.revision || null, updatedAt: doc.updatedAt || null };
  }

  async getAdminRecord(email, idToken) {
    const norm = String(email || '').trim().toLowerCase();
    if (!norm || !idToken) return null;
    if (norm === SUPER_ADMIN_EMAIL || norm === 'founder@timestravel.vn') {
      return { email: norm, name: 'Quản trị viên tối cao', staffRole: 'super_admin', isSuperAdmin: true, active: true, permissions: defaultAdminPermissions() };
    }
    const doc = await this._getDoc(`portal_admins/${encodeURIComponent(norm)}`, idToken);
    if (!doc || doc.active !== true || doc.loginLocked === true) return null;
    const rawRole = String(doc.staffRole || doc.role || '').trim().toLowerCase();
    const staffRole = rawRole || 'admin';
    return {
      email: norm,
      name: String(doc.name || norm),
      staffId: String(doc.staffId || ''),
      title: String(doc.title || ''),
      rbacSource: String(doc.rbacSource || ''),
      staffRole,
      isSuperAdmin: staffRole === 'super_admin' || staffRole === 'founder',
      active: true,
      addedBy: doc.addedBy || SUPER_ADMIN_EMAIL,
      addedAt: doc.addedAt || null,
      updatedAt: doc.updatedAt || null,
      permissions: normalizeAdminPermissions(doc)
    };
  }

  async listAdmins(idToken) {
    if (!idToken) return [];
    const res = await this.fetcher(`${this.base}/portal_admins?pageSize=120`, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + idToken },
      mode: 'cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.signalMs)
    });
    if (res.status === 404) return [];
    if (res.status === 401 || res.status === 403) throw Object.assign(Error('FORBIDDEN'), { status: res.status });
    if (!res.ok) throw Object.assign(Error('FIRESTORE_ERROR'), { status: res.status });
    const data = await res.json();
    return (data.documents || []).map(d => {
      const f = parseDocFields(d);
      const email = String(f.email || String(d.name || '').split('/').pop() || '').trim().toLowerCase();
      const rawRole = String(f.staffRole || f.role || '').trim().toLowerCase();
      const staffRole = rawRole || 'admin';
      return {
        email,
        name: String(f.name || email),
        staffId: String(f.staffId || ''),
        title: String(f.title || ''),
        rbacSource: String(f.rbacSource || ''),
        sheetOrder: Number(f.sheetOrder || 0) || 999999,
        staffRole,
        active: f.active !== false && f.loginLocked !== true,
        addedBy: f.addedBy || SUPER_ADMIN_EMAIL,
        addedAt: f.addedAt || null,
        updatedAt: f.updatedAt || null,
        permissions: normalizeAdminPermissions(f)
      };
    }).filter(x => x.email && x.email !== SUPER_ADMIN_EMAIL && x.active !== false).sort((a, b) => {
      if (a.sheetOrder !== b.sheetOrder) return a.sheetOrder - b.sheetOrder;
      return a.email.localeCompare(b.email);
    });
  }

  async saveAdminRecord({ email, name = '', staffId = '', staffRole = 'admin', active = true, permissions = defaultAdminPermissions() }, idToken) {
    const norm = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(norm)) throw Error('INVALID_EMAIL');
    if (norm === SUPER_ADMIN_EMAIL) throw Error('SUPER_ADMIN_IMMUTABLE');
    const cleanPerms = normalizeAdminPermissions(permissions);
    // v6.11.47: Route through Edge /api/ops-staff (save_portal_admin_11_perms) for 1:1 78-col + 2-way Google Sheet PHÂN QUYỀN sync!
    if (this.edgeBase && !this._edgeUnavailable && idToken) {
      try {
        const edgeRes = await this._postEdgeJson('/api/ops-staff', {
          action: 'save_portal_admin_11_perms',
          email: norm,
          name: String(name || '').trim(),
          staffId: String(staffId || '').trim(),
          staffRole: String(staffRole || '').trim(),
          active: active !== false,
          permissions: cleanPerms
        }, idToken, { requireAuth: true });
        if (edgeRes?.ok) {
          return {
            email: norm,
            name: String(edgeRes.name || name || norm.split('@')[0]),
            staffId: String(edgeRes.staffId || staffId || ''),
            staffRole: String(edgeRes.staffRole || staffRole || 'admin'),
            active: edgeRes.active !== false,
            updatedAt: String(edgeRes.updatedAt || new Date().toISOString()),
            permissions: normalizeAdminPermissions(edgeRes.permissions || cleanPerms),
            sheetWriteback: edgeRes.sheetWriteback || null
          };
        }
      } catch (err) {
        if (err?.status && err.status !== 404 && err.status !== 503) throw err;
      }
    }
    const now = new Date().toISOString();
    const cleanRole = ['admin', 'product_staff', 'sales'].includes(staffRole) ? staffRole : 'admin';
    const payload = {
      email: norm,
      name: String(name || '').trim() || norm.split('@')[0],
      staffRole: cleanRole,
      active: active !== false,
      addedBy: SUPER_ADMIN_EMAIL,
      updatedAt: now
    };
    for (const p of ADMIN_PERMISSIONS) payload['perm_' + p.key] = Boolean(cleanPerms[p.key]);
    await this._patchDoc(`portal_admins/${encodeURIComponent(norm)}`, payload, idToken, { merge: true });
    return { email: norm, name: payload.name, staffRole: cleanRole, active: payload.active, updatedAt: now, permissions: cleanPerms };
  }

  async deleteAdminRecord(email, idToken) {
    const norm = String(email || '').trim().toLowerCase();
    if (!norm) throw Error('INVALID_EMAIL');
    if (norm === SUPER_ADMIN_EMAIL) throw Error('SUPER_ADMIN_IMMUTABLE');
    return this._deleteDoc(`portal_admins/${encodeURIComponent(norm)}`, idToken);
  }

  /* ===== CTV Type 2 Accounts (Self-register -> PENDING_APPROVAL -> Assigned to Sales) ===== */
  async createCtvAccount(uid, {
    email,
    fullName,
    phone,
    area = '',
    inviteCode = '',
    otpVerified = false,
    otpChannel = '',
    otpFallbackManual = false
  }, idToken) {
    if (!uid || !idToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    const now = new Date().toISOString();
    const cleanCode = String(inviteCode || '').trim().toUpperCase();
    const payload = {
      uid: String(uid),
      email: String(email || '').trim().toLowerCase(),
      fullName: String(fullName || '').trim(),
      phone: String(phone || '').trim(),
      area: String(area || '').trim(),
      inviteCode: cleanCode,
      otpVerified: Boolean(otpVerified),
      otpChannel: String(otpChannel || '').trim(),
      otpFallbackManual: Boolean(otpFallbackManual),
      approvalStatus: 'PENDING_APPROVAL',
      assignedSalesEmail: '',
      assignedSalesName: '',
      createdAt: now,
      updatedAt: now
    };
    await this._patchDoc(`portal_ctv_accounts/${encodeURIComponent(uid)}`, payload, idToken);
    return payload;
  }

  async getCtvAccount(uid, idToken) {
    if (!uid || !idToken) return null;
    try {
      return await this._getDoc(`portal_ctv_accounts/${encodeURIComponent(uid)}`, idToken);
    } catch (_) {
      return null;
    }
  }

  async listCtvAccounts(idToken) {
    if (!idToken) return [];
    // v6.10.8 (T25-M01 Wave 0): Route via Edge API first so portal_ctv_accounts allow list can stay SuperAdmin-only.
    try {
      const origin = String(globalThis?.location?.origin || '');
      const canUseEdge = Boolean(origin && !origin.includes('github.io') && /^https?:\/\//i.test(origin));
      if (canUseEdge) {
        const edgeRes = await this.fetcher('/api/loyalty-ledger', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'admin_overview' }),
          credentials: 'omit',
          cache: 'no-store',
          signal: AbortSignal.timeout(this.signalMs)
        });
        if (edgeRes?.ok) {
          const edgeJson = await edgeRes.json().catch(() => null);
          const edgeList = Array.isArray(edgeJson?.accounts)
            ? edgeJson.accounts
            : (Array.isArray(edgeJson?.ctvAccounts) ? edgeJson.ctvAccounts : null);
          if (Array.isArray(edgeList)) {
            return edgeList.map((f) => ({
              uid: String(f.uid || f.ctvUid || ''),
              email: String(f.email || ''),
              fullName: String(f.fullName || f.name || ''),
              phone: String(f.phone || ''),
              area: String(f.area || ''),
              inviteCode: String(f.inviteCode || ''),
              otpVerified: Boolean(f.otpVerified),
              otpChannel: String(f.otpChannel || ''),
              otpFallbackManual: Boolean(f.otpFallbackManual),
              approvalStatus: String(f.approvalStatus || 'PENDING_APPROVAL'),
              assignedSalesEmail: String(f.assignedSalesEmail || ''),
              assignedSalesName: String(f.assignedSalesName || ''),
              approvedBy: String(f.approvedBy || ''),
              approvedAt: String(f.approvedAt || ''),
              createdAt: String(f.createdAt || ''),
              updatedAt: String(f.updatedAt || '')
            })).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
          }
        }
      }
    } catch (_) {
      // Fallback below for SuperAdmin / non-edge environments
    }
    const res = await this.fetcher(`${this.base}/portal_ctv_accounts?pageSize=150`, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + idToken },
      mode: 'cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.signalMs)
    });
    if (res.status === 404) return [];
    if (res.status === 401 || res.status === 403) throw Object.assign(Error('FORBIDDEN'), { status: res.status });
    if (!res.ok) throw Object.assign(Error('FIRESTORE_ERROR'), { status: res.status });
    const data = await res.json();
    return (data.documents || []).map(d => {
      const f = parseDocFields(d);
      return {
        uid: String(f.uid || String(d.name || '').split('/').pop() || ''),
        email: String(f.email || ''),
        fullName: String(f.fullName || ''),
        phone: String(f.phone || ''),
        area: String(f.area || ''),
        inviteCode: String(f.inviteCode || ''),
        otpVerified: Boolean(f.otpVerified),
        otpChannel: String(f.otpChannel || ''),
        otpFallbackManual: Boolean(f.otpFallbackManual),
        approvalStatus: String(f.approvalStatus || 'PENDING_APPROVAL'),
        assignedSalesEmail: String(f.assignedSalesEmail || ''),
        assignedSalesName: String(f.assignedSalesName || ''),
        approvedBy: String(f.approvedBy || ''),
        approvedAt: String(f.approvedAt || ''),
        createdAt: String(f.createdAt || ''),
        updatedAt: String(f.updatedAt || '')
      };
    }).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  async validateCtvInviteCode(rawCode, idToken = null) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return { valid: false, reason: 'EMPTY_CODE' };
    if (!/^[A-Z0-9_-]{4,32}$/.test(code)) {
      return { valid: false, reason: 'INVALID_FORMAT' };
    }
    try {
      const doc = await this._getDoc(`portal_ctv_invites/${encodeURIComponent(code)}`, idToken);
      if (!doc) return { valid: false, reason: 'NOT_FOUND' };
      if (doc.active === false || String(doc.status || 'ACTIVE').toUpperCase() === 'REVOKED') {
        return { valid: false, reason: 'REVOKED' };
      }
      if (doc.expiresAt && Number.isFinite(Date.parse(String(doc.expiresAt))) && Date.now() > Date.parse(String(doc.expiresAt))) {
        return { valid: false, reason: 'EXPIRED' };
      }
      const maxUses = Number(doc.maxUses || 0);
      const usedCount = Number(doc.usedCount || 0);
      if (maxUses > 0 && usedCount >= maxUses) {
        return { valid: false, reason: 'MAX_USES_REACHED' };
      }
      return {
        valid: true,
        code,
        kind: 'PERSONAL_INVITE',
        assignedSalesEmail: String(doc.assignedSalesEmail || ''),
        assignedSalesName: String(doc.assignedSalesName || ''),
        note: String(doc.note || '')
      };
    } catch (_) {
      return { valid: false, reason: 'LOOKUP_UNAVAILABLE' };
    }
  }

  async saveCtvInviteCode({ code, note = '', assignedSalesEmail = '', assignedSalesName = '', maxUses = 0, expiresAt = '', active = true }, idToken) {
    if (!idToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    const clean = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{4,32}$/.test(clean)) throw Error('INVALID_INVITE_CODE');
    const now = new Date().toISOString();
    const payload = {
      code: clean,
      note: String(note || '').trim(),
      assignedSalesEmail: String(assignedSalesEmail || '').trim().toLowerCase(),
      assignedSalesName: String(assignedSalesName || '').trim(),
      maxUses: Math.max(0, Number(maxUses || 0)),
      expiresAt: String(expiresAt || '').trim(),
      active: active !== false,
      status: active !== false ? 'ACTIVE' : 'REVOKED',
      updatedAt: now
    };
    await this._patchDoc(`portal_ctv_invites/${encodeURIComponent(clean)}`, payload, idToken);
    return payload;
  }

  async listCtvInviteCodes(idToken) {
    if (!idToken) return [];
    try {
      const res = await this.fetcher(`${this.base}/portal_ctv_invites?pageSize=100`, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + idToken },
        mode: 'cors',
        cache: 'no-store',
        signal: AbortSignal.timeout(this.signalMs)
      });
      if (!res.ok) return [];
      const data = await res.json();
      return (data.documents || []).map(parseDocFields).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    } catch (_) {
      return [];
    }
  }

  async registerCtvAccountEdge(payload, idToken) {
    return this._postEdgeJson('/api/ctv-register', payload, idToken, { requireAuth: true });
  }

  async updateCtvAccount(uid, patch, idToken) {
    if (!uid || !idToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    if (this.edgeBase && !this._edgeUnavailable) {
      try {
        const edgeRes = await this._postEdgeJson('/api/loyalty-ledger', {
          action: 'update_ctv_account',
          uid: String(uid),
          patch: patch && typeof patch === 'object' ? patch : {}
        }, idToken, { requireAuth: true });
        if (edgeRes?.account) return edgeRes.account;
        return { uid: String(uid), ...(patch || {}), updatedAt: new Date().toISOString() };
      } catch (err) {
        if (err?.status && err.status !== 404 && err.status !== 503) throw err;
      }
    }
    const cur = await this.getCtvAccount(uid, idToken) || { uid };
    const next = { ...cur, ...patch, uid: String(uid), updatedAt: new Date().toISOString() };
    await this._patchDoc(`portal_ctv_accounts/${encodeURIComponent(uid)}`, next, idToken, { merge: true });
    return next;
  }

  async getCtvBrandingProfile(uid = '', idToken = null) {
    const lsKey = 'tt_custom_pdf_branding_v1';
    const readLocal = () => {
      try {
        const raw = globalThis.localStorage?.getItem(lsKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
      } catch (_) {
        return null;
      }
    };
    const isCodeUser = !uid || String(uid).startsWith('ctv_code_');
    if (isCodeUser || !idToken) return readLocal();
    try {
      const profile = await this.fetchCtvProfile(uid, idToken);
      if (profile && profile.pdfBranding && typeof profile.pdfBranding === 'object') {
        return profile.pdfBranding;
      }
      const doc = await this._getDoc(`portal_ctv_profiles/${encodeURIComponent(uid)}`, idToken);
      if (doc && doc.pdfBranding && typeof doc.pdfBranding === 'object') return doc.pdfBranding;
    } catch (_) {}
    return readLocal();
  }

  async saveCtvBrandingProfile(uid = '', branding = {}, idToken = null) {
    const lsKey = 'tt_custom_pdf_branding_v1';
    const clean = {
      mode: branding?.mode === 'custom' ? 'custom' : 'times',
      brandName: String(branding?.brandName || '').trim().slice(0, 120),
      logoDataUrl: String(branding?.logoDataUrl || '').trim(),
      contactFooter: String(branding?.contactFooter || '').trim().slice(0, 240),
      updatedAt: new Date().toISOString()
    };
    try {
      globalThis.localStorage?.setItem(lsKey, JSON.stringify(clean));
    } catch (_) {}
    const isCodeUser = !uid || String(uid).startsWith('ctv_code_');
    if (isCodeUser || !idToken) return clean;
    try {
      const prev = await this.fetchCtvProfile(uid, idToken) || {};
      const merged = { ...prev, pdfBranding: clean };
      await this._patchDoc(
        `portal_ctv_profiles/${encodeURIComponent(uid)}`,
        { updatedAt: clean.updatedAt, json: JSON.stringify(merged) },
        idToken,
        { merge: true }
      );
    } catch (_) {}
    return clean;
  }

  /* ===== v6.8.0 Loyalty, Notifications, Roleplay & SuperAdmin Sheet Export Edge Adapters ===== */
  async fetchLoyaltyHeaderSummary(idToken = null, opts = {}) {
    return this._postEdgeJson('/api/loyalty-ledger', { action: 'header_summary', ...(opts || {}) }, idToken, { requireAuth: true });
  }

  async fetchLoyaltyCtvDetail(idToken = null) {
    return this._postEdgeJson('/api/loyalty-ledger', { action: 'ctv_detail' }, idToken, { requireAuth: true });
  }

  async fetchLoyaltyAdminOverview(idToken = null, opts = {}) {
    return this._postEdgeJson('/api/loyalty-ledger', { action: 'admin_overview', ...(opts || {}) }, idToken, { requireAuth: true });
  }

  async reconcileAndCreditOrderEdge(payload, idToken = null) {
    return this._postEdgeJson('/api/loyalty-ledger', { action: 'reconcile_and_credit', ...(payload || {}) }, idToken, { requireAuth: true });
  }

  async reverseOrderLoyaltyEdge(payload, idToken = null) {
    return this._postEdgeJson('/api/loyalty-ledger', { action: 'reverse_order', ...(payload || {}) }, idToken, { requireAuth: true });
  }

  async saveLoyaltyConfigEdge(config, idToken = null) {
    return this._postEdgeJson('/api/loyalty-ledger', { action: 'save_config', config }, idToken, { requireAuth: true });
  }

  async approveSalesRewardEdge(payload, idToken = null) {
    return this._postEdgeJson('/api/loyalty-ledger', { action: 'approve_sales_reward', ...(payload || {}) }, idToken, { requireAuth: true });
  }

  async markNotificationsReadEdge(payload = {}, idToken = null) {
    return this._postEdgeJson('/api/loyalty-ledger', { action: 'mark_notifications_read', ...(payload || {}) }, idToken, { requireAuth: true });
  }

  async provisionRoleplayCtvAdminEdge(payload = {}, idToken = null) {
    return this._postEdgeJson('/api/loyalty-ledger', { action: 'roleplay_ctv_admin', ...(payload || {}) }, idToken, { requireAuth: true });
  }

  async exportCtvDirectoryEdge(payload = {}, idToken = null) {
    return this._postEdgeJson('/api/ctv-export', { ...(payload || {}) }, idToken, { requireAuth: true });
  }

  /* ===== Portal Orders with Sales / Unassigned Queue Routing (Mục 7 Thẻ 7) ===== */
  async createPortalOrder(order, idToken = null) {
    const clientRequestId = String(order.clientRequestId || '').trim();
    const id = clientRequestId || order.orderId || ('ord_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
    const now = new Date().toISOString();
    const rawEmail = String(order.assignedSalesEmail || '').trim().toLowerCase();
    const assignmentStatus = order.assignmentStatus || (rawEmail ? 'ASSIGNED' : 'UNASSIGNED');
    const assignedSalesEmail = assignmentStatus === 'UNASSIGNED' ? '' : rawEmail;
    const assignedSalesName = assignmentStatus === 'UNASSIGNED'
      ? 'Chờ phân công'
      : String(order.assignedSalesName || (assignedSalesEmail === SUPER_ADMIN_EMAIL ? 'Quản trị viên tối cao' : assignedSalesEmail));
    const salesOverrideMode = String(order.salesOverrideMode || (assignmentStatus === 'UNASSIGNED' ? 'UNASSIGNED' : 'ASSIGNED'));
    const doc = {
      orderId: id,
      clientRequestId: clientRequestId || id,
      orderCode: order.orderCode || ('TT-' + String(Date.now()).slice(-6)),
      ctvType: order.ctvType || (order.ctvUid ? 'REGISTERED' : 'ACCESS_CODE'),
      ctvUid: String(order.ctvUid || ''),
      ctvEmail: String(order.ctvEmail || ''),
      ctvName: String(order.ctvName || ''),
      ctvPhone: String(order.ctvPhone || ''),
      assignedSalesEmail,
      assignedSalesName,
      assignmentStatus,
      salesOverrideMode,
      hotelId: String(order.hotelId || ''),
      hotelName: String(order.hotelName || ''),
      summary: String(order.summary || '').slice(0, 2000),
      status: 'Mới nhận',
      createdAt: now,
      updatedAt: now
    };
    await this._patchDoc(`portal_orders/${encodeURIComponent(id)}`, doc, idToken);
    return doc;
  }

  async listMyPilotRequests(idToken = null, filter = {}) {
    const res = await this._postEdgeJson(
      '/api/submit-ticket',
      { action: 'list_my_pilot_requests', ...(filter && typeof filter === 'object' ? filter : {}) },
      idToken,
      { requireAuth: true }
    );
    return Array.isArray(res?.requests) ? res.requests : [];
  }

  async listPortalOrders(idToken) {
    if (!idToken) return [];
    const res = await this.fetcher(`${this.base}/portal_orders?pageSize=120`, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + idToken },
      mode: 'cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.signalMs)
    });
    if (res.status === 404) return [];
    if (res.status === 401 || res.status === 403) throw Object.assign(Error('FORBIDDEN'), { status: res.status });
    if (!res.ok) throw Object.assign(Error('FIRESTORE_ERROR'), { status: res.status });
    const data = await res.json();
    return (data.documents || []).map(parseDocFields).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  async updatePortalOrder(orderId, patch, idToken) {
    if (!orderId || !idToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    const cur = await this._getDoc(`portal_orders/${encodeURIComponent(orderId)}`, idToken) || { orderId };
    const next = { ...cur, ...patch, orderId: String(orderId), updatedAt: new Date().toISOString() };
    await this._patchDoc(`portal_orders/${encodeURIComponent(orderId)}`, next, idToken, { merge: true });
    return next;
  }

  /* ===== Vault Catalog, Stamp, Shadow Media & Ops Health ===== */
  async fetchMetaStamp(vaultKey, { force = false } = {}) {
    try {
      const uni = await this.fetchUnifiedStamp(null, { force, fresh: true });
      if (uni?.metaStamp) return uni.metaStamp;
      const doc = await this._getDoc(`portal_vault/${vaultKey}/meta/stamp`);
      if (!doc) return null;
      return {
        schemaVersion: Number(doc.schemaVersion || 0),
        indexHash: String(doc.indexHash || ''),
        metaUpdatedAt: Number(doc.metaUpdatedAt || 0),
        hotelCount: Number(doc.hotelCount || 0),
        directoryUpdatedAt: Number(doc.directoryUpdatedAt || 0),
        ticketsUpdatedAt: Number(doc.ticketsUpdatedAt || 0),
        landtoursUpdatedAt: Number(doc.landtoursUpdatedAt || 0),
        updatedAt: doc.updatedAt || null
      };
    } catch (_) {
      return null;
    }
  }

  async fetchIndex(vaultKey, { rev = '', fresh = false } = {}) {
    const edgeIdx = await this._fetchEdgeJson(fresh ? { type: 'index', rev, fresh: '1' } : { type: 'index', rev });
    if (edgeIdx && Array.isArray(edgeIdx.items)) {
      return {
        revision: String(edgeIdx.revision || edgeIdx.updatedAt || 'fs-1'),
        indexHash: String(edgeIdx.indexHash || edgeIdx.revision || edgeIdx.updatedAt || ''),
        schemaVersion: Number(edgeIdx.schemaVersion || 0),
        updatedAt: edgeIdx.updatedAt || null,
        items: edgeIdx.items
      };
    }
    const doc = await this._getDoc(`portal_vault/${vaultKey}/meta/index`);
    if (!doc || typeof doc.itemsJson !== 'string') return null;
    const items = JSON.parse(doc.itemsJson);
    if (!Array.isArray(items)) return null;
    return {
      revision: String(doc.revision || doc.updatedAt || 'fs-1'),
      indexHash: String(doc.indexHash || doc.revision || doc.updatedAt || ''),
      schemaVersion: Number(doc.schemaVersion || 0),
      updatedAt: doc.updatedAt || null,
      items
    };
  }

  async fetchHotel(vaultKey, hotelId, { h = '' } = {}) {
    const edgeH = await this._fetchEdgeJson({ type: 'hotel', id: hotelId, h });
    if (edgeH && edgeH.product) {
      return { revision: String(edgeH.revision || 'fs-1'), product: edgeH.product };
    }
    const doc = await this._getDoc(`portal_vault/${vaultKey}/hotels/${encodeURIComponent(hotelId)}`);
    if (!doc || typeof doc.productJson !== 'string') return null;
    const product = JSON.parse(doc.productJson);
    return { revision: String(doc.revision || doc.updatedAt || 'fs-1'), product };
  }

  async fetchMedia(hotelId, { mh = '' } = {}) {
    if (!hotelId) return null;
    try {
      const edgeM = await this._fetchEdgeJson({ type: 'media', id: hotelId, mh });
      if (edgeM && edgeM.media) return edgeM.media;
      const doc = await this._getDoc(`portal_media/${encodeURIComponent(hotelId)}`);
      if (!doc) return null;
      return {
        hotelId: String(doc.hotelId || hotelId),
        gid: String(doc.gid || ''),
        tabName: String(doc.tabName || ''),
        mediaHash: String(doc.mediaHash || ''),
        mediaStatus: String(doc.mediaStatus || 'NO_LINK'),
        sourceType: String(doc.sourceType || 'NONE'),
        sourceUrl: String(doc.sourceUrl || ''),
        lastScanAt: Number(doc.lastScanAt || 0),
        lastScanHttp: Number(doc.lastScanHttp || 0),
        drivePhotos: Array.isArray(doc.drivePhotos) ? doc.drivePhotos : [],
        customUploads: Array.isArray(doc.customUploads) ? doc.customUploads : [],
        hiddenIds: Array.isArray(doc.hiddenIds) ? doc.hiddenIds : [],
        pinnedOrder: Array.isArray(doc.pinnedOrder) ? doc.pinnedOrder : [],
        coverId: String(doc.coverId || ''),
        orderedUrls: Array.isArray(doc.orderedUrls) ? doc.orderedUrls : [],
        coverFit: String(doc.coverFit || ''),
        coverPosition: String(doc.coverPosition || ''),
        cardThumbUrl: String(doc.cardThumbUrl || ''),
        cardThumbUpdatedAt: String(doc.cardThumbUpdatedAt || ''),
        manualPhotoLock: doc.manualPhotoLock === true,
        photoMeta: (doc.photoMeta && typeof doc.photoMeta === 'object') ? doc.photoMeta : {},
        photoOrderUpdatedAt: String(doc.photoOrderUpdatedAt || ''),
        mediaRev: doc.mediaRev !== undefined && doc.mediaRev !== null ? String(doc.mediaRev) : ''
      };
    } catch (_) {
      return null;
    }
  }

  async fetchOpsHealthAll(idToken) {
    if (!idToken) return [];
    const domains = ['hotels', 'media', 'landtours', 'tickets_directory', 'allotment'];
    const nowSec = Math.floor(Date.now() / 1000);
    const list = await Promise.all(domains.map(async (domain) => {
      try {
        const doc = await this._getDoc(`portal_ops/health_${domain}`, idToken);
        if (!doc) return { domain, status: 'UNKNOWN', consecutiveFailures: 0, lastError: '' };
        const rawStatus = String(doc.status || 'IDLE');
        const leaseExp = Number(doc.leaseExpiresAt || 0);
        const effectiveStatus = (rawStatus === 'RUNNING' && leaseExp > 0 && nowSec > leaseExp) ? 'STALE_INTERRUPTED' : rawStatus;
        return {
          domain,
          status: effectiveStatus,
          runId: String(doc.runId || ''),
          startedAt: Number(doc.startedAt || 0),
          heartbeatAt: Number(doc.heartbeatAt || 0),
          leaseExpiresAt: leaseExp,
          lastSuccessAt: Number(doc.lastSuccessAt || 0),
          durationMs: Number(doc.durationMs || 0),
          processedCount: Number(doc.processedCount || 0),
          changedCount: Number(doc.changedCount || 0),
          consecutiveFailures: Number(doc.consecutiveFailures || 0),
          lastError: String(doc.lastError || '')
        };
      } catch (_) {
        return { domain, status: 'UNKNOWN', consecutiveFailures: 0, lastError: '' };
      }
    }));
    return list;
  }

  async saveHotelDirect(vaultKey, product, idToken) {
    if (!vaultKey || !product?.id || !idToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    const now = new Date().toISOString();
    const rev = 'web-' + Date.now();
    const stamped = { ...product, updatedAt: now };
    await this._patchDoc(`portal_vault/${vaultKey}/hotels/${encodeURIComponent(product.id)}`, {
      revision: rev,
      updatedAt: now,
      productJson: JSON.stringify(stamped)
    }, idToken);
    try {
      const idx = await this.fetchIndex(vaultKey);
      if (idx && Array.isArray(idx.items)) {
        let minP = 0;
        for (const p of (stamped.programs || [])) {
          for (const rt of (p.rates || [])) {
            const v = Number(rt.baseAmount || 0);
            if (v > 0 && (!minP || v < minP)) minP = v;
          }
        }
        const nextItems = idx.items.map(it => it.id === stamped.id ? { ...it, minPrice: minP || it.minPrice || 0, updatedAt: now } : it);
        await this._patchDoc(`portal_vault/${vaultKey}/meta/index`, {
          revision: rev,
          updatedAt: now,
          count: nextItems.length,
          itemsJson: JSON.stringify(nextItems)
        }, idToken);
      }
    } catch (_) {}
    return { revision: rev, product: stamped };
  }

  /* ===== Public Content: Design, Deals, Inventory, Landtours (v6.2: Edge Cache + 1-read stamp) ===== */
  async fetchPublicStamp() {
    try {
      const uni = await this.fetchUnifiedStamp();
      if (uni?.publicStamp) return uni.publicStamp;
      const doc = await this._getDoc('portal_public/stamp');
      if (!doc) return null;
      return {
        publicHash: String(doc.publicHash || doc.updatedAt || ''),
        updatedAt: String(doc.updatedAt || '')
      };
    } catch (_) {
      return null;
    }
  }

  async bumpPublicStamp(idToken, scope = 'all') {
    if (!idToken) return;
    try {
      this._unifiedStampCache = null;
      const now = new Date().toISOString();
      const publicHash = `${scope}-${Date.now()}`;
      await this._patchDoc('portal_public/stamp', { publicHash, updatedAt: now, scope }, idToken);
      // v6.8.50: Also purge Cloudflare Edge Cache + KV epoch immediately so reloads NEVER serve stale pre-edit bundles!
      if (this.edgeBase) {
        await this._postEdgeJson('/api/catalog-writeback', { action: 'purge_public_cache', scope }, idToken, { requireAuth: true }).catch(() => {});
      }
    } catch (_) {}
  }

  async syncCatalogWriteback(action, payload, idToken) {
    if (!action || !idToken) return { ok: false, skipped: true };
    try {
      return await this._postEdgeJson('/api/catalog-writeback', { action, ...(payload && typeof payload === 'object' ? payload : {}) }, idToken, { requireAuth: true });
    } catch (err) {
      return { ok: false, error: err?.message || 'CATALOG_WRITEBACK_FAILED', status: err?.status || 0 };
    }
  }

  async fetchPublicContent({ idbCache = null, idToken = null, force = false } = {}) {
    const tok = await this._resolveAuthToken(idToken);
    let stamp = null;
    let uniStamp = null;
    if (idbCache && !force) {
      try {
        const [cached, uni] = await Promise.all([
          idbCache.get('public', 'bundle'),
          this.fetchUnifiedStamp(tok, { force })
        ]);
        uniStamp = uni;
        const remoteStamp = uni?.publicStamp || await this.fetchPublicStamp();
        stamp = remoteStamp;
        if (cached && cached.payload && remoteStamp?.publicHash && cached.hash === remoteStamp.publicHash && (!tok || cached.authed === true)) {
          cached.payload.directory = sanitizeCompanyDirectory(cached.payload.directory || DEFAULT_COMPANY_DIRECTORY);
          if (cached.payload.design && typeof cached.payload.design === 'object') {
            cached.payload.design = sanitizeDesignOnRead(cached.payload.design);
            cached.payload.design.voucherCatalog = normalizeVoucherCatalogConfig(cached.payload.design.voucherCatalog);
            cached.payload.design.hotelMedia = normalizeHotelMediaMap(cached.payload.design.hotelMedia);
          }
          if (uni?.allotmentSync || uni?.allotmentVisibility) {
            cached.payload._edgeAllotment = { sync: uni.allotmentSync || null, visibility: uni.allotmentVisibility || null };
          }
          return cached.payload;
        }
      } catch (_) {}
    }

    const edgeParams = force
      ? { type: 'public_bundle', fresh: '1' }
      : { type: 'public_bundle', rev: stamp?.publicHash || '' };
    const edgeBundle = await this._fetchEdgeJson(edgeParams, tok);
    if (edgeBundle) {
      const baseDesign = sanitizeDesignOnRead(edgeBundle.design || { heroEnabled: true, heroEffect: 'slide', heroAutoplayMs: 5000, heroSlides: [], hotelMedia: {}, aiMailConfig: { enabled: false, provider: 'manual' } });
      baseDesign.theme = { ...DEFAULT_THEME, ...(baseDesign.theme || {}) };
      baseDesign.homeBanners = Array.isArray(baseDesign.homeBanners) ? baseDesign.homeBanners : [];
      baseDesign.hotelMedia = normalizeHotelMediaMap(baseDesign.hotelMedia);
      baseDesign.voucherCatalog = normalizeVoucherCatalogConfig(baseDesign.voucherCatalog);
      baseDesign.zones = (baseDesign.zones && typeof baseDesign.zones === 'object') ? baseDesign.zones : {};
      baseDesign.dynamicZones = (baseDesign.dynamicZones && typeof baseDesign.dynamicZones === 'object') ? baseDesign.dynamicZones : {};
      baseDesign.layerOverrides = (baseDesign.layerOverrides && typeof baseDesign.layerOverrides === 'object')
        ? { groups: baseDesign.layerOverrides.groups || {}, items: baseDesign.layerOverrides.items || {} }
        : { groups: {}, items: {} };
      baseDesign.history = Array.isArray(baseDesign.history) ? baseDesign.history : [];
      baseDesign.historyIndex = Array.isArray(baseDesign.historyIndex) ? baseDesign.historyIndex : [];
      baseDesign.designRev = Number(baseDesign.designRev || 1);
      const dedupedEdgeLandtours = dedupeLandtoursById(Array.isArray(edgeBundle.landtours) ? edgeBundle.landtours : []);
      const bundle = {
        design: baseDesign,
        deals: Array.isArray(edgeBundle.deals) ? edgeBundle.deals : [],
        inventory: Array.isArray(edgeBundle.inventory) ? edgeBundle.inventory : [],
        landtours: dedupedEdgeLandtours,
        tickets: Array.isArray(edgeBundle.tickets) && edgeBundle.tickets.length ? edgeBundle.tickets : [...DEFAULT_TICKETS],
        incentives: edgeBundle.incentives && typeof edgeBundle.incentives === 'object' ? { ...DEFAULT_INCENTIVES, ...edgeBundle.incentives } : { ...DEFAULT_INCENTIVES },
        flights: dedupedEdgeLandtours,
        directory: sanitizeCompanyDirectory((edgeBundle.directory && Array.isArray(edgeBundle.directory.staff) && edgeBundle.directory.staff.length) ? edgeBundle.directory : DEFAULT_COMPANY_DIRECTORY),
        _edgeAllotment: { sync: edgeBundle.allotmentSync || uniStamp?.allotmentSync || null, visibility: edgeBundle.allotmentVisibility || uniStamp?.allotmentVisibility || null }
      };
      if (idbCache && stamp?.publicHash) {
        idbCache.put('public', { key: 'bundle', hash: stamp.publicHash, authed: Boolean(tok || edgeBundle.authed), payload: bundle }).catch(() => {});
      }
      return bundle;
    }

    const parseJsonDoc = async (docPath, fallback, tokArg = null) => {
      try {
        const doc = await this._getDoc(docPath, tokArg);
        if (doc && typeof doc.json === 'string') return JSON.parse(doc.json);
      } catch (_) {}
      return fallback;
    };
    const [design, deals, inventory, landtours, tickets, incentives, directory] = await Promise.all([
      parseJsonDoc('portal_public/design', null, tok),
      parseJsonDoc('portal_public/deals_index', [], tok),
      parseJsonDoc('portal_public/inventory_index', [], tok),
      parseJsonDoc('portal_public/landtours_index', [], tok),
      parseJsonDoc('portal_public/tickets_index', null, tok),
      parseJsonDoc('portal_public/incentives_index', null, tok),
      (async () => {
        if (tok) {
          const priv = await parseJsonDoc('portal_private/directory', null, tok);
          if (priv && Array.isArray(priv.staff) && priv.staff.length) return priv;
        }
        return parseJsonDoc('portal_public/directory', null, tok);
      })()
    ]);
    const baseDesign = sanitizeDesignOnRead(design || { heroEnabled: true, heroEffect: 'slide', heroAutoplayMs: 5000, heroSlides: [], hotelMedia: {}, aiMailConfig: { enabled: false, provider: 'manual' } });
    baseDesign.theme = { ...DEFAULT_THEME, ...(baseDesign.theme || {}) };
    baseDesign.homeBanners = Array.isArray(baseDesign.homeBanners) ? baseDesign.homeBanners : [];
    baseDesign.hotelMedia = normalizeHotelMediaMap(baseDesign.hotelMedia);
    baseDesign.voucherCatalog = normalizeVoucherCatalogConfig(baseDesign.voucherCatalog);
    baseDesign.zones = (baseDesign.zones && typeof baseDesign.zones === 'object') ? baseDesign.zones : {};
    baseDesign.dynamicZones = (baseDesign.dynamicZones && typeof baseDesign.dynamicZones === 'object') ? baseDesign.dynamicZones : {};
    baseDesign.layerOverrides = (baseDesign.layerOverrides && typeof baseDesign.layerOverrides === 'object')
      ? { groups: baseDesign.layerOverrides.groups || {}, items: baseDesign.layerOverrides.items || {} }
      : { groups: {}, items: {} };
    baseDesign.history = Array.isArray(baseDesign.history) ? baseDesign.history : [];
    baseDesign.historyIndex = Array.isArray(baseDesign.historyIndex) ? baseDesign.historyIndex : [];
    baseDesign.designRev = Number(baseDesign.designRev || 1);
    const dedupedLandtours = dedupeLandtoursById(Array.isArray(landtours) ? landtours : []);
    const bundle = {
      design: baseDesign,
      deals: Array.isArray(deals) ? deals : [],
      inventory: Array.isArray(inventory) ? inventory : [],
      landtours: dedupedLandtours,
      tickets: Array.isArray(tickets) && tickets.length ? tickets : [...DEFAULT_TICKETS],
      incentives: incentives && typeof incentives === 'object' ? { ...DEFAULT_INCENTIVES, ...incentives } : { ...DEFAULT_INCENTIVES },
      flights: dedupedLandtours,
      directory: sanitizeCompanyDirectory((directory && Array.isArray(directory.staff) && directory.staff.length) ? directory : DEFAULT_COMPANY_DIRECTORY)
    };
    if (idbCache && stamp?.publicHash) {
      idbCache.put('public', { key: 'bundle', hash: stamp.publicHash, authed: Boolean(tok), payload: bundle }).catch(() => {});
    }
    return bundle;
  }

  async saveTickets(tickets, idToken) {
    const now = new Date().toISOString();
    await this._patchDoc('portal_public/tickets_index', { updatedAt: now, json: JSON.stringify(tickets) }, idToken);
    await this.bumpPublicStamp(idToken, 'tickets');
    return tickets;
  }

  async fetchTicketMirror(mirrorDocId) {
    if (!mirrorDocId || typeof mirrorDocId !== 'string') return null;
    if (!this._ticketMirrorCache) this._ticketMirrorCache = new Map();
    if (this._ticketMirrorCache.has(mirrorDocId)) return this._ticketMirrorCache.get(mirrorDocId);
    try {
      const doc = await this._getDoc(`portal_public/${encodeURIComponent(mirrorDocId)}`);
      if (!doc || typeof doc.json !== 'string') return null;
      const parsed = JSON.parse(doc.json);
      this._ticketMirrorCache.set(mirrorDocId, parsed);
      return parsed;
    } catch (_) {
      return null;
    }
  }

  async saveIncentives(incentives, idToken) {
    const now = new Date().toISOString();
    await this._patchDoc('portal_public/incentives_index', { updatedAt: now, json: JSON.stringify(incentives) }, idToken);
    await this.bumpPublicStamp(idToken, 'incentives');
    return incentives;
  }

  async fetchPilotAllotment(hotelId, idToken) {
    if (!hotelId || !idToken) return null;
    try {
      const doc = await this._getDoc(`portal_allotment_pilot/${encodeURIComponent(hotelId)}`, idToken);
      if (doc && typeof doc.json === 'string') return JSON.parse(doc.json);
    } catch (_) {}
    return null;
  }

  async fetchSyncProgress() {
    try {
      const doc = await this._getDoc('portal_public/sync_progress');
      if (!doc) return { active: false, percent: 100, doneWeight: 0, totalWeight: 0, doneCount: 0, totalCount: 0, pendingCount: 0, startedAtMs: 0, secPerWeight: 0, estimatedFinishAt: '', lastError: '', updatedAt: '' };
      return {
        active: doc.active === true,
        percent: Math.min(100, Math.max(0, Math.round(Number(doc.percent ?? 100)))),
        doneWeight: Number(doc.doneWeight || 0),
        totalWeight: Number(doc.totalWeight || 0),
        doneCount: Number(doc.doneCount || 0),
        totalCount: Number(doc.totalCount || 0),
        pendingCount: Number(doc.pendingCount || 0),
        startedAtMs: Number(doc.startedAtMs || 0),
        secPerWeight: Number(doc.secPerWeight || 0),
        estimatedFinishAt: String(doc.estimatedFinishAt || ''),
        lastError: String(doc.lastError || ''),
        updatedAt: String(doc.updatedAt || '')
      };
    } catch (_) {
      return { active: false, percent: 100, doneWeight: 0, totalWeight: 0, doneCount: 0, totalCount: 0, pendingCount: 0, startedAtMs: 0, secPerWeight: 0, estimatedFinishAt: '', lastError: '', updatedAt: '' };
    }
  }

  async manageHotelPhotosRemote(appsScriptUrl, payload) {
    if (!appsScriptUrl || !payload?.idToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    const res = await this.fetcher(appsScriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      body: JSON.stringify({ ...payload, action: 'webManageHotelPhotos' }),
      signal: AbortSignal.timeout(45000)
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch (_) {}
    if (!res.ok || parsed?.ok === false) {
      throw Object.assign(Error(parsed?.error || 'PHOTO_MANAGE_FAILED'), { status: parsed?.status || res.status });
    }
    return parsed || { ok: true };
  }

  async fetchAllotmentSyncStatus() {
    try {
      const doc = await this._getDoc('portal_public/allotment_sync_status');
      if (!doc) return { ok: null, lastSuccessAt: '', lastAttemptAt: '', fundCount: 0, lastError: '' };
      return {
        ok: doc.ok === true ? true : (doc.ok === false ? false : null),
        lastSuccessAt: String(doc.lastSuccessAt || ''),
        lastAttemptAt: String(doc.lastAttemptAt || ''),
        fundCount: Number(doc.fundCount || 0),
        lastError: String(doc.lastError || '')
      };
    } catch (_) {
      return { ok: false, lastSuccessAt: '', lastAttemptAt: '', fundCount: 0, lastError: 'NETWORK_ERROR' };
    }
  }

  async fetchAllotmentVisibilityMap(idToken = null) {
    try {
      const tok = await this._resolveAuthToken(idToken);
      const headers = tok ? { Authorization: 'Bearer ' + tok } : {};
      const res = await this.fetcher(`${this.base}/portal_allotment_visibility?pageSize=300`, {
        method: 'GET', headers, mode: 'cors', cache: 'no-store', signal: AbortSignal.timeout(this.signalMs)
      });
      if (!res.ok) return {};
      const data = await res.json();
      const map = {};
      for (const d of (data.documents || [])) {
        const parsed = parseDocFields(d);
        const docId = String(d.name || '').split('/').pop() || '';
        const fid = String(parsed.fundId || docId || '').trim();
        const hid = String(parsed.hotelId || '').trim();
        const compositeKey = String(parsed.compositeKey || (hid && fid ? `${hid}__${fid}` : docId || fid)).trim();
        const meta = {
          docId: docId || compositeKey,
          compositeKey,
          hotelId: hid,
          fundId: fid,
          hotelName: String(parsed.hotelName || '').trim(),
          fundName: String(parsed.fundName || '').trim(),
          ctvVisible: parsed.ctvVisible === true,
          occasionLabel: String(parsed.occasionLabel || '').trim(),
          ctvNote: String(parsed.ctvNote || '').trim(),
          updatedBy: String(parsed.updatedBy || ''),
          updatedAt: String(parsed.updatedAt || '')
        };
        if (docId) map[docId] = meta;
        if (compositeKey && !map[compositeKey]) map[compositeKey] = meta;
      }
      return map;
    } catch (_) { return {}; }
  }

  async fetchStaffAllotmentFunds(idToken) {
    const tok = await this._resolveAuthToken(idToken);
    if (!tok) return [];
    const res = await this.fetcher(`${this.base}/portal_allotment_staff?pageSize=300`, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + tok },
      mode: 'cors', cache: 'no-store', signal: AbortSignal.timeout(this.signalMs)
    });
    if (res.status === 404) return [];
    if (!res.ok) throw Object.assign(Error('ALLOTMENT_STAFF_DENIED'), { status: res.status });
    const data = await res.json();
    const out = [];
    const noteOverlays = new Map();
    for (const d of (data.documents || [])) {
      const parsed = parseDocFields(d);
      const docId = String(d.name || '').split('/').pop() || '';
      if (!parsed.json) {
        if (typeof parsed.internalNote === 'string') {
          const nKey = String(parsed.compositeKey || docId || '').trim();
          if (nKey) noteOverlays.set(nKey, parsed.internalNote.trim());
        }
        continue;
      }
      try {
        const obj = JSON.parse(parsed.json);
        const fid = String(obj.fundId || parsed.fundId || docId || '').trim();
        const hid = String(obj.hotelId || parsed.hotelId || '').trim();
        const compositeKey = String(obj.compositeKey || parsed.compositeKey || (hid && fid ? `${hid}__${fid}` : fid)).trim();
        out.push({
          ...obj,
          fundId: fid,
          hotelId: hid,
          compositeKey,
          internalNote: String(parsed.internalNote ?? obj.internalNote ?? '').trim()
        });
      } catch (_) {}
    }
    const merged = out.map((f) => {
      const overlay = noteOverlays.get(f.compositeKey) ?? noteOverlays.get(f.fundId);
      return overlay !== undefined ? { ...f, internalNote: overlay } : f;
    });
    return merged.sort((a, b) => String(a.fundName || a.hotelName || '').localeCompare(String(b.fundName || b.hotelName || ''), 'vi'));
  }

  async fetchCtvVisibleAllotmentFunds(idToken = null) {
    const tok = await this._resolveAuthToken(idToken);
    const vis = await this.fetchAllotmentVisibilityMap(tok);
    const allowedEntries = Object.entries(vis).filter(([, v]) => v && v.ctvVisible === true);
    if (!allowedEntries.length) return [];
    const seenComposite = new Set();
    const fetched = await Promise.all(allowedEntries.map(async ([docKey, v]) => {
      try {
        const doc = await this._getDoc(`portal_allotment_ctv/${encodeURIComponent(docKey)}`, tok)
          || (v.fundId && v.fundId !== docKey ? await this._getDoc(`portal_allotment_ctv/${encodeURIComponent(v.fundId)}`, tok) : null);
        if (!doc || typeof doc.json !== 'string') return null;
        const obj = JSON.parse(doc.json);
        const hid = String(obj.hotelId || v.hotelId || '').trim();
        const fid = String(obj.fundId || v.fundId || docKey).trim();
        const cKey = String(v.compositeKey || (hid && fid ? `${hid}__${fid}` : fid)).trim();
        return {
          ...obj,
          hotelId: hid,
          fundId: fid,
          compositeKey: cKey,
          ctvVisible: true,
          occasionLabel: String(v.occasionLabel || obj.occasionLabel || obj.occasion || '').trim(),
          ctvNote: String(v.ctvNote || obj.ctvNote || '').trim()
        };
      } catch (_) { return null; }
    }));
    const unique = [];
    for (const item of fetched) {
      if (!item) continue;
      if (seenComposite.has(item.compositeKey)) continue;
      seenComposite.add(item.compositeKey);
      unique.push(item);
    }
    return unique.sort((a, b) => String(a.fundName || a.hotelName || '').localeCompare(String(b.fundName || b.hotelName || ''), 'vi'));
  }

  async setAllotmentCtvVisibility(fundDoc, ctvVisible, ctvSafeDoc, idToken, actorEmail = '') {
    if (!fundDoc?.fundId || !idToken) throw Error('MISSING_AUTH_OR_FUND');
    const fid = encodeURIComponent(fundDoc.fundId);
    const now = new Date().toISOString();
    await this._patchDoc(`portal_allotment_visibility/${fid}`, {
      fundId: String(fundDoc.fundId),
      fundName: String(fundDoc.fundName || fundDoc.hotelName || fundDoc.fundId),
      ctvVisible: Boolean(ctvVisible),
      updatedBy: String(actorEmail || ''),
      updatedAt: now
    }, idToken);
    if (ctvVisible && ctvSafeDoc) {
      await this._patchDoc(`portal_allotment_ctv/${fid}`, {
        fundId: String(fundDoc.fundId),
        fundName: String(ctvSafeDoc.fundName || ctvSafeDoc.hotelName || fundDoc.fundId),
        hotelId: String(ctvSafeDoc.hotelId || ''),
        ctvVisible: true,
        updatedAt: now,
        json: JSON.stringify(ctvSafeDoc)
      }, idToken);
    } else {
      await this._deleteDoc(`portal_allotment_ctv/${fid}`, idToken);
    }
    return { fundId: fundDoc.fundId, ctvVisible: Boolean(ctvVisible), updatedAt: now };
  }

  async fetchAllotmentFundsV2(idToken = null, { fresh = false } = {}) {
    try {
      const edge = await this._fetchEdgeJson({ type: 'allotment_v2', fresh: fresh ? '1' : '' });
      if (edge && edge.ok && Array.isArray(edge.funds)) {
        return {
          roleScope: String(edge.roleScope || 'ctv'),
          syncStatus: edge.syncStatus || null,
          funds: edge.funds
        };
      }
    } catch (_) {}
    const funds = await this.fetchCtvVisibleAllotmentFunds(idToken);
    return { roleScope: 'ctv', syncStatus: null, funds };
  }

  async saveAllotmentNotes(fundId, { internalNote, ctvNote } = {}, idToken = null, actorEmail = '') {
    const cleanFid = String(fundId || '').trim();
    const tok = await this._resolveAuthToken(idToken);
    if (!cleanFid || !tok) throw Error('MISSING_AUTH_OR_FUND');
    const fid = encodeURIComponent(cleanFid);
    const now = new Date().toISOString();
    const cleanCtvNote = typeof ctvNote === 'string' ? ctvNote.trim().slice(0, 500) : undefined;
    const cleanInternalNote = typeof internalNote === 'string' ? internalNote.trim().slice(0, 1000) : undefined;

    if (cleanCtvNote !== undefined) {
      await this._patchDoc(`portal_allotment_visibility/${fid}`, {
        fundId: cleanFid,
        ctvNote: cleanCtvNote,
        updatedBy: String(actorEmail || ''),
        updatedAt: now
      }, tok);
    }
    if (cleanInternalNote !== undefined) {
      // Strictly staff-only collection: NEVER write internalNote to portal_allotment_ctv or visibility
      await this._patchDoc(`portal_allotment_staff/${fid}`, {
        fundId: cleanFid,
        internalNote: cleanInternalNote,
        updatedBy: String(actorEmail || ''),
        updatedAt: now
      }, tok);
    }
    return { fundId: cleanFid, ctvNote: cleanCtvNote, internalNote: cleanInternalNote, updatedAt: now };
  }

  async saveLandtourItineraryImage(tourKey, { url = '', rev = '', updatedBy = '' } = {}, idToken = null) {
    const cleanKey = String(tourKey || '').trim().slice(0, 96);
    const cleanUrl = String(url || '').trim();
    if (!cleanKey) throw Error('MISSING_TOUR_KEY');
    if (cleanUrl && /^data:/i.test(cleanUrl)) throw Error('BASE64_FORBIDDEN_IN_FIRESTORE');
    const tok = await this._resolveAuthToken(idToken);
    if (!tok) throw Error('MISSING_AUTH');
    const currentDoc = await this._getDoc('portal_public/design', tok);
    if (!currentDoc || typeof currentDoc.json !== 'string') throw Error('DESIGN_DOC_READ_FAILED');
    const design = JSON.parse(currentDoc.json);
    const map = (design.landtourItineraryImages && typeof design.landtourItineraryImages === 'object' && !Array.isArray(design.landtourItineraryImages))
      ? { ...design.landtourItineraryImages }
      : {};
    const nextRev = String(rev || Date.now());
    if (cleanUrl) {
      map[cleanKey] = {
        url: cleanUrl,
        rev: nextRev,
        updatedBy: String(updatedBy || ''),
        updatedAt: new Date().toISOString()
      };
    } else {
      delete map[cleanKey];
    }
    design.landtourItineraryImages = map;
    await this._patchDoc('portal_public/design', {
      json: JSON.stringify(design),
      updatedAt: new Date().toISOString()
    }, tok);
    return { tourKey: cleanKey, entry: map[cleanKey] || null };
  }

  async fetchCtvProfile(uid, idToken) {
    if (!uid || !idToken) return null;
    try {
      const doc = await this._getDoc(`portal_ctv_profiles/${encodeURIComponent(uid)}`, idToken);
      if (doc && typeof doc.json === 'string') return JSON.parse(doc.json);
    } catch (_) {}
    return null;
  }

  async saveCtvProfile(uid, profile, idToken) {
    if (!uid || !idToken) return null;
    const now = new Date().toISOString();
    await this._patchDoc(`portal_ctv_profiles/${encodeURIComponent(uid)}`, { updatedAt: now, json: JSON.stringify(profile) }, idToken);
    return profile;
  }

  async createSupportRequest(payload, idToken = null) {
    const key = String(payload?.idempotencyKey || ('sup_' + Date.now()));
    const now = new Date().toISOString();
    const doc = {
      id: key,
      idempotencyKey: key,
      requestCode: payload.requestCode || ('TT-' + key.slice(-6).toUpperCase()),
      typeId: String(payload.typeId || 'other_support'),
      typeLabel: String(payload.typeLabel || ''),
      hotelId: String(payload.hotelId || ''),
      hotelName: String(payload.hotelName || ''),
      stayDates: String(payload.stayDates || ''),
      paxInfo: String(payload.paxInfo || ''),
      budgetAmount: payload.budgetAmount ?? 0,
      budgetUnit: String(payload.budgetUnit || ''),
      content: String(payload.content || '').slice(0, 2000),
      senderUid: String(payload.senderUid || ''),
      senderEmail: String(payload.senderEmail || ''),
      contactInfo: String(payload.contactInfo || ''),
      ownerTeam: String(payload.ownerTeam || 'cskh'),
      ownerEmail: String(payload.ownerEmail || ''),
      salesOwnerEmail: String(payload.salesOwnerEmail || ''),
      ownerLabel: String(payload.ownerLabel || ''),
      status: String(payload.status || 'RECEIVED'),
      replyText: String(payload.replyText || ''),
      createdAt: payload.createdAt || now,
      updatedAt: now
    };
    await this._patchDoc(`portal_support_requests/${encodeURIComponent(key)}`, doc, idToken);
    return doc;
  }

  async listSupportRequests(idToken) {
    if (!idToken) return [];
    try {
      const res = await this.fetcher(`${this.base}/portal_support_requests?pageSize=80`, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + idToken },
        mode: 'cors',
        cache: 'no-store',
        signal: AbortSignal.timeout(this.signalMs)
      });
      if (!res.ok) return [];
      const data = await res.json();
      return (data.documents || []).map(parseDocFields).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    } catch (_) { return []; }
  }

  async saveDirectory(directory, idToken) {
    const clean = sanitizeCompanyDirectory(directory);
    const now = new Date().toISOString();
    await this._patchDoc('portal_public/directory', { updatedAt: now, json: JSON.stringify(clean) }, idToken);
    await this.bumpPublicStamp(idToken, 'directory');
    return clean;
  }

  async _readCurrentDesignSafe(idToken) {
    // Zero-Wipe guard: only return default skeleton on genuine 404 (doc === null).
    // Network/5xx/auth/corrupt JSON errors MUST abort immediately so existing live design is never wiped!
    const doc = await this._getDoc('portal_public/design', idToken);
    if (doc === null) {
      return { heroEnabled: true, heroEffect: 'slide', heroAutoplayMs: 5000, heroSlides: [], homeBanners: [], hotelMedia: {}, aiMailConfig: { enabled: false, provider: 'manual' } };
    }
    if (typeof doc.json !== 'string' || !doc.json.trim()) {
      throw Object.assign(Error('CORRUPT_DESIGN_DOC'), { status: 500 });
    }
    let parsed = null;
    try {
      parsed = JSON.parse(doc.json);
    } catch (_) {
      throw Object.assign(Error('CORRUPT_DESIGN_JSON'), { status: 500 });
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw Object.assign(Error('CORRUPT_DESIGN_JSON'), { status: 500 });
    }
    return parsed;
  }

  async patchDesignSection(sectionKey, partialValue, idToken) {
    if (!sectionKey || !idToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    if (this.edgeBase && !this._edgeUnavailable) {
      try {
        const edgePayload = (sectionKey && typeof sectionKey === 'object')
          ? { action: 'patch_design_section', patch: sectionKey }
          : { action: 'patch_design_section', sectionKey: String(sectionKey), partialValue };
        const edgeRes = await this._postEdgeJson('/api/catalog-writeback', edgePayload, idToken, { requireAuth: true });
        if (edgeRes?.ok && edgeRes.design) {
          this._unifiedStampCache = null;
          return edgeRes.design;
        }
      } catch (err) {
        if (err?.status && err.status !== 404 && err.status !== 503) throw err;
      }
    }
    const base = await this._readCurrentDesignSafe(idToken);
    const next = { ...base };
    if (sectionKey && typeof sectionKey === 'object') {
      Object.assign(next, sectionKey);
    } else {
      next[String(sectionKey)] = partialValue;
    }
    next.designRev = Math.max(1, Number(base.designRev || 0)) + 1;
    next.updatedAt = new Date().toISOString();
    await this._patchDoc('portal_public/design', { updatedAt: next.updatedAt, json: JSON.stringify(next) }, idToken);
    await this.bumpPublicStamp(idToken, 'design');
    return next;
  }

  async saveHotelMediaOrder(hotelId, payload, idToken, { endpoint = '/api/hotel-media' } = {}) {
    const cleanId = String(hotelId || '').trim();
    if (!cleanId || !VOUCHER_PUBLIC_ID_RE.test(cleanId)) throw Object.assign(Error('INVALID_HOTEL_ID'), { status: 400 });
    const safePayload = (payload && typeof payload === 'object') ? payload : {};
    const data = await this._postEdgeJson(endpoint, { hotelId: cleanId, ...safePayload }, idToken, { requireAuth: true });
    if (!data || data.ok !== true) {
      throw Object.assign(Error(data?.error || 'HOTEL_MEDIA_SAVE_UNCONFIRMED'), {
        status: Number(data?.status || 502),
        code: String(data?.error || 'HOTEL_MEDIA_SAVE_UNCONFIRMED')
      });
    }
    this._unifiedStampCache = null;
    if (this.edgeBase && idToken) {
      const orderedArr = Array.isArray(safePayload.orderedUrls) ? safePayload.orderedUrls : null;
      const customArr = Array.isArray(safePayload.customUploads) ? safePayload.customUploads : null;
      const resolvedThumb = String(
        safePayload.thumbnail
        || (orderedArr && orderedArr[0])
        || data?.entry?.thumbnail
        || ''
      ).trim().slice(0, 500);
      const resolvedCardThumb = String(
        safePayload.cardThumbUrl !== undefined
          ? safePayload.cardThumbUrl
          : (data?.cardThumbUrl || data?.entry?.cardThumbUrl || '')
      ).trim().slice(0, 500);
      const photoCount = orderedArr
        ? orderedArr.length
        : Math.max(0, Number(safePayload.photoCount ?? safePayload.orderedCount ?? 0) || 0);
      const customUploadCount = customArr
        ? customArr.length
        : Math.max(0, Number(safePayload.customUploadCount ?? 0) || 0);
      const writebackSummary = {
        hotelId: cleanId,
        ...(safePayload.hotelName ? { hotelName: String(safePayload.hotelName).trim().slice(0, 200) } : {}),
        thumbnail: resolvedThumb,
        cardThumbUrl: resolvedCardThumb,
        mediaRev: String(data?.mediaRev || safePayload.mediaRev || '').trim().slice(0, 60),
        photoCount,
        ...(customUploadCount > 0 ? { customUploadCount } : {}),
        ...(safePayload.coverFit ? { coverFit: String(safePayload.coverFit).trim().slice(0, 20) } : {}),
        ...(safePayload.coverPosition ? { coverPosition: String(safePayload.coverPosition).trim().slice(0, 40) } : {}),
        manualPhotoLock: safePayload.manualPhotoLock === false
          ? false
          : (data?.manualPhotoLock !== undefined ? Boolean(data.manualPhotoLock) : true)
      };
      this.syncCatalogWriteback('sync_hotel_media_to_sheet', writebackSummary, idToken).catch(() => {});
    }
    return data;
  }

  async patchHotelMediaEntry(hotelId, entryPatch, idToken) {
    const cleanId = String(hotelId || '').trim();
    if (!cleanId || !VOUCHER_PUBLIC_ID_RE.test(cleanId)) throw Object.assign(Error('INVALID_HOTEL_ID'), { status: 400 });
    if (!idToken) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    if (this.edgeBase && !this._edgeUnavailable) {
      try {
        const edgeRes = await this.saveHotelMediaOrder(cleanId, entryPatch, idToken);
        return {
          design: edgeRes.design || null,
          entry: edgeRes.entry || { ...(entryPatch || {}), mediaRev: edgeRes.mediaRev || '' },
          mediaRev: String(edgeRes.mediaRev || ''),
          publicHash: String(edgeRes.publicHash || ''),
          viaEdge: true
        };
      } catch (err) {
        if (err?.status && err.status !== 404 && err.status !== 503) throw err;
      }
    }
    const base = await this._readCurrentDesignSafe(idToken);
    const prevMap = (base.hotelMedia && typeof base.hotelMedia === 'object') ? base.hotelMedia : {};
    const prevEntry = (prevMap[cleanId] && typeof prevMap[cleanId] === 'object') ? prevMap[cleanId] : {};
    const nextEntry = { ...prevEntry, ...(entryPatch && typeof entryPatch === 'object' ? entryPatch : {}) };
    const next = {
      ...base,
      hotelMedia: {
        ...prevMap,
        [cleanId]: nextEntry
      },
      designRev: Math.max(1, Number(base.designRev || 0)) + 1,
      updatedAt: new Date().toISOString()
    };
    await this._patchDoc('portal_public/design', { updatedAt: next.updatedAt, json: JSON.stringify(next) }, idToken);
    await this.bumpPublicStamp(idToken, 'design');
    return { design: next, entry: nextEntry };
  }

  async saveVoucherCatalog(voucherConfig, idToken, { endpoint = '/api/voucher-catalog' } = {}) {
    const tok = await this._resolveAuthToken(idToken);
    if (!tok) throw Object.assign(Error('AUTH_REQUIRED'), { status: 401 });
    const clean = normalizeVoucherCatalogConfig(voucherConfig);
    const res = await this.fetcher(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + tok
      },
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify({ includedIds: clean.includedIds, excludedIds: clean.excludedIds }),
      signal: AbortSignal.timeout(this.signalMs)
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      throw Object.assign(Error(data?.error || `VOUCHER_CATALOG_SAVE_FAILED_${res.status}`), {
        status: res.status,
        code: data?.error || ''
      });
    }
    this._unifiedStampCache = null;
    return {
      ok: true,
      voucherCatalog: normalizeVoucherCatalogConfig(data.voucherCatalog || clean),
      designRev: Number(data.designRev || 0),
      publicHash: String(data.publicHash || '')
    };
  }

  async saveDesign(design, idToken) {
    const stamped = {
      ...design,
      designRev: Math.max(1, Number(design?.designRev || 0)),
      updatedAt: new Date().toISOString()
    };
    if (this.edgeBase && !this._edgeUnavailable && idToken) {
      try {
        const edgeRes = await this._postEdgeJson('/api/catalog-writeback', {
          action: 'save_visual_design',
          design: stamped
        }, idToken, { requireAuth: true });
        if (edgeRes?.ok && edgeRes.design) {
          this._unifiedStampCache = null;
          return edgeRes.design;
        }
      } catch (err) {
        if (err?.status && err.status !== 404 && err.status !== 503) throw err;
      }
    }
    await this._patchDoc('portal_public/design', { updatedAt: stamped.updatedAt, json: JSON.stringify(stamped) }, idToken);
    await this.bumpPublicStamp(idToken, 'design');
    return stamped;
  }

  async fetchDesignHistory(idToken = null) {
    try {
      const doc = await this._getDoc('portal_public/design_history', idToken);
      if (doc && typeof doc.json === 'string') {
        const parsed = JSON.parse(doc.json);
        return { ok: true, entries: Array.isArray(parsed?.entries) ? parsed.entries : [] };
      }
    } catch (_) {}
    return { ok: true, entries: [] };
  }

  async saveDesignHistory(entries, idToken) {
    const safeEntries = (Array.isArray(entries) ? entries : []).slice(0, 15);
    const updatedAt = new Date().toISOString();
    try {
      await this._patchDoc('portal_public/design_history', {
        updatedAt,
        json: JSON.stringify({ entries: safeEntries, updatedAt })
      }, idToken);
      return { ok: true, fallbackInline: false, count: safeEntries.length };
    } catch (err) {
      if (err?.status === 403 || err?.status === 401) {
        return { ok: false, fallbackInline: true, status: err.status };
      }
      return { ok: false, fallbackInline: true, error: err?.message || 'DESIGN_HISTORY_WRITE_FAILED' };
    }
  }

  async saveDeals(deals, idToken) {
    const now = new Date().toISOString();
    await this._patchDoc('portal_public/deals_index', { updatedAt: now, json: JSON.stringify(deals) }, idToken);
    await this.bumpPublicStamp(idToken, 'deals');
    return deals;
  }

  async saveInventory(inventory, idToken) {
    const now = new Date().toISOString();
    await this._patchDoc('portal_public/inventory_index', { updatedAt: now, json: JSON.stringify(inventory) }, idToken);
    await this.bumpPublicStamp(idToken, 'inventory');
    return inventory;
  }

  async saveLandtours(landtours, idToken) {
    const clean = dedupeLandtoursById(landtours);
    await this._patchDoc('portal_public/landtours_index', { updatedAt: new Date().toISOString(), json: JSON.stringify(clean) }, idToken);
    await this.bumpPublicStamp(idToken, 'landtours');
    return clean;
  }

  async saveFlights(items, idToken) {
    return this.saveLandtours(items, idToken);
  }

  async syncBackToSheet(webhookUrl, payload) {
    if (!webhookUrl) return { ok: false, skipped: true, error: 'NO_WEBHOOK' };
    try {
      const res = await this.fetcher(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        mode: 'cors',
        cache: 'no-store',
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(25000)
      });
      const data = await res.json().catch(() => null);
      if (data && (data.status === 409 || data.error === 'CONFLICT')) {
        return { ok: false, conflict: true, status: 409, error: 'CONFLICT', currentSheetHash: data.currentSheetHash || '', serverUpdatedAt: data.serverUpdatedAt || '' };
      }
      return data || { ok: res.ok };
    } catch (err) {
      return { ok: false, error: err?.message || 'SYNC_BACK_FAILED' };
    }
  }

  async uploadWebMedia(webhookUrl, idToken, dataUrl, fileName = 'cover') {
    if (!webhookUrl || !idToken || !dataUrl) return { ok: false, skipped: true };
    return this.syncBackToSheet(webhookUrl, {
      action: 'uploadWebMedia',
      idToken,
      dataUrl,
      fileName
    });
  }

  async listMailInbox(idToken) {
    if (!idToken) return [];
    const res = await this.fetcher(`${this.base}/portal_mail_inbox?pageSize=60`, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + idToken },
      mode: 'cors',
      cache: 'no-store',
      signal: AbortSignal.timeout(this.signalMs)
    });
    if (res.status === 404) return [];
    if (!res.ok) throw Object.assign(Error('MAIL_INBOX_ERROR'), { status: res.status });
    const data = await res.json();
    return (data.documents || []).map(parseDocFields).sort((a, b) => String(b.receivedAt || '').localeCompare(String(a.receivedAt || '')));
  }

  async updateMailStatus(mailId, status, idToken) {
    return this._patchDoc(`portal_mail_inbox/${encodeURIComponent(mailId)}`, { status }, idToken);
  }

  async deleteMailItem(mailId, idToken) {
    return this._deleteDoc(`portal_mail_inbox/${encodeURIComponent(mailId)}`, idToken);
  }
}

export function normalizeMediaUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('data:image/')) return s;
  const gd = /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/.exec(s)
    || /drive\.google\.com\/(?:open|uc|thumbnail)\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/.exec(s);
  if (gd) return `https://lh3.googleusercontent.com/d/${gd[1]}=w1200`;
  return /^https?:\/\//i.test(s) ? s : '';
}

export function youtubeEmbedUrl(raw) {
  const s = String(raw || '').trim();
  const m = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/.exec(s);
  return m ? `https://www.youtube.com/embed/${m[1]}?autoplay=0&rel=0` : '';
}

/**
 * The 19 (#18 P1) + Quy chuẩn Mẫu 04 #4 (28/12/2026):
 * Precompute compact effectiveRateWindows for hotel index items so Catalog, Recommended Products,
 * and Detail share one date-aware, FIT-domestic-first price source (O(N), 0 extra subrequests).
 * Distinguishes standard FIT domestic/All-Markets rates from conditional rates (GIT / Early Bird / Inbound)
 * and skips stopped/discontinued programs.
 */
export function buildCompactEffectiveRateWindows(hotelDetail = {}, todayIsoArg = null) {
  const foldUpper = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D').toUpperCase().trim();
  const normIso = (v) => {
    const s = String(v || '').trim().slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  };
  const todayIso = normIso(todayIsoArg) || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const extractLeadDays = (text, rawLead = 0) => {
    const nRaw = Number(rawLead || 0);
    if (Number.isFinite(nRaw) && nRaw > 0) return Math.round(nRaw);
    const f = foldUpper(text).replace(/≥/g, '>=');
    const m = /(?:DAT\s*(?:SOM\s*)?TRUOC|EARLY\s*BIRD(?:\s*TRUOC)?|TRUOC)(?:\s*(?:IT\s*NHAT|TOI\s*THIEU|TU|>=))?\s*(\d{1,3})\s*(?:[-–—]\s*\d{1,3}\s*)?(?:NGAY|DAYS?)\b/.exec(f);
    if (m) return Number(m[1]);
    if (/\b(?:EARLY\s*BIRD|DAT\s*SOM|EB\d{1,3})\b/.test(f)) return 1;
    return 0;
  };
  const detectIsGit = (text, segRaw = '', minRoomsRaw = 0) => {
    if (foldUpper(segRaw) === 'GIT') return true;
    const mr = Number(minRoomsRaw || 0);
    if (Number.isFinite(mr) && mr >= 5) return true;
    const f = foldUpper(text);
    if (/\b(?:GIT|KHACH\s*DOAN|DOAN\s*KHACH|GROUP\s*RATE)\b/.test(f)) return true;
    const mRoom = /(?:TU\s*)?(\d{1,2})\s*(?:[-–—]|DEN|TO)\s*\d{1,2}\s*(?:PHONG|ROOMS?)\b/.exec(f);
    return Boolean(mRoom && Number(mRoom[1]) >= 5);
  };
  const detectMarketTag = (text, rawMarket = '') => {
    const stripped = foldUpper(`${rawMarket || ''} ${text || ''}`)
      .replace(/\b(?:NGOAI\s*TRU|TRU\s*THI\s*TRUONG|KHONG\s*AP\s*DUNG\s*CHO|EXCEPT|EXCLUDING)\b[\s\S]*$/i, '')
      .trim();
    if (/\b(?:ALL\s*MARKETS?|TAT\s*CA\s*(?:CAC\s*)?THI\s*TRUONG|THI\s*TRUONG\s*CHUNG|NOI\s*DIA\s*(?:&|VA)\s*(?:QUOC\s*TE|INBOUND)|CHAU\s*A|ASIA)\b/.test(stripped)) return 'all';
    if (/\b(?:NOI\s*DIA|VIET\s*NAM|VIETNAM|DOMESTIC)\b/.test(stripped)) return 'domestic';
    if (/\b(?:INBOUND|QUOC\s*TE|NUOC\s*NGOAI|FOREIGNER|NGOAI\s*QUOC|CIS|POLAND|RUS|RUSSIA|MONGOLIAN|KOREA|KOREAN|CHINA|CHINESE|TIENG\s*TRUNG|TRUNG\s*QUOC|TAIWAN|DAI\s*LOAN|HONG\s*KONG|MACAU|JAPAN|JAPANESE|NHAT\s*BAN|INDIA|INDIAN|AN\s*DO|HAN\s*QUOC|CAC\s*THI\s*TRUONG\s*KHAC|OTHER\s*MARKETS?)\b/.test(stripped)) {
      return 'inbound';
    }
    return rawMarket ? String(rawMarket).trim() : '';
  };

  const sourcePrograms = Array.isArray(hotelDetail?.ratePrograms) && hotelDetail.ratePrograms.length
    ? hotelDetail.ratePrograms
    : (Array.isArray(hotelDetail?.programs) ? hotelDetail.programs : []);
  const hotelBookFold = foldUpper(hotelDetail?.bookingPeriod || '');
  const hotelBookAmbiguous = /\b(?:TUY\s*CHUONG\s*TRINH|DANG\s*CAP\s*NHAT|KIEM\s*TRA\s*HIEU\s*LUC)\b/.test(hotelBookFold);
  const byKey = new Map();

  for (const prog of sourcePrograms) {
    if (!prog || typeof prog !== 'object') continue;
    const st = foldUpper(prog.status);
    const pTitle = String(prog.title ?? prog.label ?? '').trim();
    if (prog.expired === true || prog.stopSale === true || prog.stop_sale === true || st === 'STOP_SALE' || st === 'PAUSED_ERROR') continue;
    if (/\b(?:DUNG\s*BAN|NGUNG\s*BAN|KHONG\s*CON\s*BAN|STOP\s*SALE|STOP\s*SELL)\b/.test(foldUpper(pTitle))) continue;
    if (prog.kind === 'addon_service') continue;

    const allTables = Array.isArray(prog.prices)
      ? prog.prices
      : (Array.isArray(prog.rows) ? [{ rows: prog.rows }] : []);
    const progStayFrom = normIso(prog.stayFrom ?? prog.validFrom);
    const progStayTo = normIso(prog.stayTo ?? prog.validTo);
    const bookFrom = normIso(prog.bookFrom ?? prog.bookingFrom ?? prog.book_start);
    const bookTo = normIso(prog.bookTo ?? prog.bookingTo ?? prog.book_end);
    const progBookAmbiguous = Boolean(
      prog.bookingWindowUnverified === true
      || (!bookFrom && !bookTo && (/\b(?:TUY\s*CHUONG\s*TRINH|DANG\s*CAP\s*NHAT|KIEM\s*TRA\s*HIEU\s*LUC)\b/.test(foldUpper(prog.bookingPeriod || '')) || hotelBookAmbiguous))
    );

    // Program-level earliest stay-from so already-active multi-season programs stay verified OPEN
    let progEarliestFrom = progStayFrom || '';
    for (const tbl of allTables) {
      for (const row of (Array.isArray(tbl?.rows) ? tbl.rows : [])) {
        for (const r of (Array.isArray(row?.rates) ? row.rates : [])) {
          if (!r || r.stopSale === true || r.cellStatus === 'STOP_SELL' || r.isSupplement === true) continue;
          const amt = Number(r?.amount);
          if (!Number.isFinite(amt) || amt < 150000) continue;
          for (const sp of (Array.isArray(r.period?.periods) ? r.period.periods : [])) {
            const sf = normIso(sp?.from);
            if (sf && (!progEarliestFrom || sf < progEarliestFrom)) progEarliestFrom = sf;
          }
        }
      }
    }
    const unverifiedBooking = Boolean(progBookAmbiguous && (!progEarliestFrom || progEarliestFrom > todayIso));
    const kind = String(prog.kind || 'contract').trim() || 'contract';

    // Date-scoped min-nights from prog.conditions / notes (e.g. Regent PQ Min nights | 5 | 24/12/2026–06/01/2027)
    const condMinRules = [];
    for (const rawLine of [...(Array.isArray(prog.conditions) ? prog.conditions : []), ...(Array.isArray(prog.notes) ? prog.notes : [])]) {
      const lineStr = typeof rawLine === 'string' ? rawLine : String(rawLine?.text || '');
      if (!lineStr) continue;
      const fLine = foldUpper(lineStr);
      let mnFound = 0;
      const mExp = /(?:TOI\s*THIEU|MIN(?:IMUM)?\s*(?:STAY|NIGHTS?)?|O\s*TOI\s*THIEU)\s*(?:LA\s*)?0?([2-9]|1[0-4])\s*(?:DEM|NIGHTS?)\b/.exec(fLine);
      if (mExp) mnFound = Number(mExp[1]);
      else if (/\bMIN\s*NIGHTS?\b/.test(fLine)) {
        const numPart = lineStr.split(/\s*[·|]\s*/).map(s => s.trim()).find(s => /^0?([2-9]|1[0-4])$/.test(s));
        if (numPart) mnFound = Number(numPart);
      }
      if (mnFound >= 2) {
        const mRange = /(\d{1,2})[/.](\d{1,2})[/.](20\d{2})\s*[-–—]\s*(\d{1,2})[/.](\d{1,2})[/.](20\d{2})/.exec(lineStr);
        if (mRange) {
          const rf = `${mRange[3]}-${mRange[2].padStart(2, '0')}-${mRange[1].padStart(2, '0')}`;
          const rt = `${mRange[6]}-${mRange[5].padStart(2, '0')}-${mRange[4].padStart(2, '0')}`;
          condMinRules.push({ minNights: mnFound, from: rf, to: rt });
        }
      }
    }

    for (const tbl of allTables) {
      for (const row of (Array.isArray(tbl?.rows) ? tbl.rows : [])) {
        for (const r of (Array.isArray(row?.rates) ? row.rates : [])) {
          if (!r || r.stopSale === true || r.cellStatus === 'STOP_SELL' || r.isSupplement === true) continue;
          const amt = Math.round(Number(r?.amount));
          if (!Number.isFinite(amt) || amt < 150000 || amt > 500000000) continue;
          const ctxText = `${pTitle} ${r.colLabel || ''} ${row?.room || ''}`;
          const lead = extractLeadDays(ctxText, r.minLeadDays ?? r.condition?.minLeadDays ?? prog.minLeadDays ?? 0);
          const minRooms = Number(r.minRooms ?? r.condition?.minRooms ?? prog.minRooms ?? 0) || 0;
          const tblRule = tbl?.tableStayNightsRule;
          let baseMinNights = Number(r.stayNightsRule?.minNights ?? r.stayNightsRule?.nights ?? tblRule?.minNights ?? tblRule?.nights ?? r.minNights ?? 0) || 0;
          const isGit = detectIsGit(ctxText, r.segment ?? prog.segment ?? '', minRooms) || minRooms >= 2;
          const colMkt = detectMarketTag(`${r.colLabel || ''} ${row?.room || ''}`, r.market ?? '');
          const mTag = (colMkt === 'inbound' || colMkt === 'domestic')
            ? colMkt
            : detectMarketTag(ctxText, r.market ?? prog.market ?? prog.marketTag ?? '');
          const isInboundOnly = mTag === 'inbound';
          const isCond = isGit || lead > 0 || isInboundOnly;
          const periods = (Array.isArray(r.period?.periods) && r.period.periods.length)
            ? r.period.periods.map(sp => ({ f: normIso(sp?.from), t: normIso(sp?.to) })).filter(sp => sp.f || sp.t)
            : [{ f: progStayFrom, t: progStayTo }];
          const condParts = [];
          if (lead > 0) condParts.push(`Đặt trước ≥${lead} ngày`);
          if (minRooms >= 2) condParts.push(`Từ ${minRooms} phòng`);
          else if (isGit) condParts.push('Khách đoàn GIT');
          if (isInboundOnly) condParts.push('Thị trường Inbound');
          const condText = condParts.join(' · ');

          for (const sp of periods) {
            let effMn = baseMinNights;
            if (condMinRules.length && sp.f && sp.t && sp.t >= todayIso) {
              const effFrom = sp.f < todayIso ? todayIso : sp.f;
              for (const rule of condMinRules) {
                if (rule.from <= effFrom && rule.to >= sp.t && rule.minNights > effMn) effMn = rule.minNights;
              }
            }
            const mnBucket = effMn >= 2 ? Math.round(effMn) : 0;
            const key = `${sp.f}|${sp.t}|${bookFrom}|${bookTo}|${isCond ? 1 : 0}|${mnBucket}|${unverifiedBooking ? 1 : 0}`;
            const cur = byKey.get(key);
            if (!cur || amt < cur.p) {
              byKey.set(key, {
                f: sp.f,
                t: sp.t,
                ...(bookFrom ? { bf: bookFrom } : {}),
                b: bookTo,
                p: amt,
                k: kind,
                ...(mTag ? { m: mTag } : {}),
                ...(mnBucket >= 2 ? { mn: mnBucket } : {}),
                ...(minRooms >= 2 ? { mr: Math.round(minRooms) } : {}),
                ...(unverifiedBooking ? { bookingWindowUnverified: true } : {}),
                seg: isGit ? 'GIT' : 'FIT',
                lead,
                ...(condText ? { cond: condText } : {})
              });
            }
          }
        }
      }
    }
  }

  const all = [...byKey.values()];
  const rank = (w) => {
    const expired = (w.t && w.t < todayIso) || (w.b && w.b < todayIso) ? 1 : 0;
    const isCond = (w.seg === 'GIT' || Number(w.mr || 0) >= 2 || Number(w.lead || 0) > 0 || w.m === 'inbound') ? 1 : 0;
    const isUnv = (w.bookingWindowUnverified === true || (w.bf && w.bf > todayIso)) ? 1 : 0;
    const hasMn = Number(w.mn || 0) >= 2 ? 1 : 0;
    return [expired, isCond, isUnv, hasMn, w.p];
  };
  all.sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
    return 0;
  });
  return all.slice(0, 12);
}
