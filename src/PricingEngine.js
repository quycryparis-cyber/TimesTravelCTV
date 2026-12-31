/* No implicit conversion, room allocation, cross-program stitching, or approval. */
import { evaluateSurchargeLimitsModel04 } from './StayPricingEngine04.js';
export const QUOTE_CLOSING = 'Giá báo thời điểm hiện tại, check lại trước khi chuyển khoản ạ.';
const DAY = 86400000, limit = 1000000000;
const integer = (x, lo, hi) => Number.isSafeInteger(x) && x >= lo && x <= hi;
const clean = (v, max = 5000) => {
  const t = typeof v === 'string' ? v.trim() : '';
  return t && t.length <= max && !/(?:\bnett?\b|giá\s*(?:vốn|nhập)|nội bộ|hoa hồng|chứng từ|\/spreadsheets\/|https?:|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu.test(t) ? t : '';
};

const SURCHARGE_HARD_INTERNAL_RE = /(?:giá\s*(?:vốn|nhập|net\s*(?:nội\s*bộ|gốc|ncc|hợp\s*đồng))|nội\s*bộ|hoa\s*hồng|chứng\s*từ|tourkit|\/spreadsheets\/|https?:|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu;
const SURCHARGE_UNVERIFIED_NET_PHRASE_RE = /\b(?:giá\s*nett?|nett?\s*(?:price|rate|cost|ncc|hợp\s*đồng|gốc|chưa\s*(?:gồm|hoa\s*hồng))|chưa\s*(?:gồm\s*)?hoa\s*hồng)\b/iu;
const SURCHARGE_TAX_INCLUSIVE_NET_SUFFIX_RE = /(?:\d{1,3}(?:[.,]\d{3})+|\d{3,4}\s*k)\s*(?:vnđ|vnd|đ|d)?\s*nett?\s*\/\s*(?:người\s*lớn|người|khách|trẻ(?:\s*em)?|bé|phòng|villa|căn|suất|pax|adult|person|guest|child|room)\b/iu;

export function cleanSurchargeInternal(v, max = 600) {
  const raw = typeof v === 'string' ? v.trim() : (typeof v?.text === 'string' ? v.text.trim() : '');
  if (!raw || raw.length > max || SURCHARGE_HARD_INTERNAL_RE.test(raw)) {
    return { text: '', raw: '', hasNetToken: false, isTaxInclusiveNetFormat: false, hasCostNetPhrase: false, blocked: true };
  }
  const hasNetToken = /\bnett?\b/iu.test(raw);
  const hasCostNetPhrase = SURCHARGE_UNVERIFIED_NET_PHRASE_RE.test(raw);
  const isTaxInclusiveNetFormat = hasNetToken && !hasCostNetPhrase && SURCHARGE_TAX_INCLUSIVE_NET_SUFFIX_RE.test(raw);
  const text = hasNetToken
    ? raw
      .replace(/\s*\bnett?\b(?=\s*[/,;:.()\-–—]|\s|$)/giu, '')
      .replace(/\s+\//g, '/')
      .replace(/\s{2,}/g, ' ')
      .trim()
    : raw;
  return { text, raw, hasNetToken, isTaxInclusiveNetFormat, hasCostNetPhrase, blocked: false };
}

export function stripDateTokensFromSurchargeText(rawText) {
  let s = String(rawText || '');
  if (!s) return '';
  s = s.replace(/[\u2010-\u2015\u2212]/g, '-');
  // Date ranges with shared month/year e.g. 24-31.12.2026 or 24 - 25/12/2026
  s = s.replace(/\b(?:0?[1-9]|[12]\d|3[01])\s*-\s*(?:0?[1-9]|[12]\d|3[01])[/.](?:0?[1-9]|1[0-2])(?:[/.](?:20\d{2}|\d{2}))?\b/g, ' ');
  // ISO YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
  s = s.replace(/\b20\d{2}[/.-](?:0?[1-9]|1[0-2])[/.-](?:0?[1-9]|[12]\d|3[01])\b/g, ' ');
  // DD.MM.YYYY / DD/MM/YYYY / DD-MM-YYYY / DD.MM.YY / DD/MM/YY / DD-MM-YY
  s = s.replace(/\b(?:0?[1-9]|[12]\d|3[01])[/.-](?:0?[1-9]|1[0-2])[/.-](?:20\d{2}|\d{2})\b/g, ' ');
  // Short DD/MM or DD.MM inside parentheses or after Vietnamese date cues
  s = s.replace(/\(\s*(?:0?[1-9]|[12]\d|3[01])[/.](?:0?[1-9]|1[0-2])\s*\)/g, ' ');
  s = s.replace(/\b(?:ngày|ngay|đêm|dem|từ|tu|đến|den|tới|toi)\s+(?:0?[1-9]|[12]\d|3[01])[/.](?:0?[1-9]|1[0-2])\b/giu, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

function stamp(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s ? t : null;
}
const iso = t => new Date(t).toISOString().slice(0, 10);

export function getVietnamTodayIso(nowInput = null) {
  if (typeof nowInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(nowInput.trim())) {
    return nowInput.trim();
  }
  const ms = nowInput instanceof Date
    ? nowInput.getTime()
    : (typeof nowInput === 'number' && Number.isFinite(nowInput) ? nowInput : Date.now());
  return new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
}

function span(x) {
  const from = stamp(x?.from), to = stamp(x?.to);
  return x?.conflict !== true && from !== null && to !== null && from <= to ? [from, to] : null;
}

function covers(t, p) {
  if (!p || !Array.isArray(p.periods) || !p.periods.length || !Array.isArray(p.blackouts ?? []) || !Array.isArray(p.weekdayCodes ?? [])) return null;
  const pa = p.periods.map(span), ba = (p.blackouts ?? []).map(span), w = p.weekdayCodes ?? [];
  if (pa.some(x => !x) || ba.some(x => !x) || w.some(x => !integer(x, 0, 6))) return null;
  const hit = a => t >= a[0] && t <= a[1];
  return pa.some(hit) && !ba.some(hit) && (!w.length || w.includes(new Date(t).getUTCDay()));
}

function isBlackoutExcludedOnNight(t, p) {
  if (!p || !Array.isArray(p.blackouts) || !p.blackouts.length) return false;
  const ba = p.blackouts.map(span).filter(Boolean);
  if (!ba.length) return false;
  const hit = a => t >= a[0] && t <= a[1];
  if (!ba.some(hit)) return false;
  const pa = Array.isArray(p.periods) ? p.periods.map(span).filter(Boolean) : [];
  if (pa.length && !pa.some(hit)) return false;
  const w = Array.isArray(p.weekdayCodes) ? p.weekdayCodes.filter(x => integer(x, 0, 6)) : [];
  if (w.length && !w.includes(new Date(t).getUTCDay())) return false;
  return true;
}

const normFold = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D').toUpperCase().trim();

export function isPolicyHeadingProgram(p) {
  if (!p || typeof p !== 'object') return false;
  const rawTitle = String(p.title ?? p.label ?? '');
  const t = normFold(rawTitle);
  if (!t) return false;
  const firstLine = normFold(rawTitle.split(/\r?\n/)[0] || '').replace(/^(?:(?:[IVX]+|\d+)[.)]\s*|PHAN\s+\d+\s*[:–—-]\s*)/, '').trim();
  const checkHead = firstLine || t;
  if (/^(?:BANG\s+GIA\s+(?:PHU\s+THU|CHINH\s+SACH\s+TRE\s+EM|TRE\s+EM|GIUONG\s+PHU|EXTRA\s*BED|BUA\s+AN|AN\s+UONG|AM\s+THUC|BUFFET|TIEC\s+TOI|GALA|SPA|XE\s+DUA\s+DON|DICH\s+VU\s+(?:BO\s+SUNG|DAT\s+THEM|KHAC|AN\s+UONG|SPA))|BANG\s+GIA\s+LE[\s/&-]*TET\s*[-–—:]?\s*PHU\s+THU|PHU\s+THU\s+LE[\s/&-]*TET|BANG\s+PHU\s+THU|GIOI\s+HAN\s+PHU\s+THU|BANG\s+GIOI\s+HAN\s+PHU\s+THU)\b/.test(checkHead)) return true;
  const hasRealRateProgCue = /\b(?:BANG\s+GIA\s+(?:KHACH\s+SAN|PHONG|GOI|LE[\s/&-]*TET)|GIA\s+PHONG|PROMO(?:TION)?|COMMIT(?:MENT)?|VOUCHER\s+PHONG|COMBO\s+PHONG|TOP\s*ACCOUNT|TARIFF|WHOLESALES?\s+TACTICAL\s+OFFER)\b/.test(checkHead);
  if (hasRealRateProgCue) return false;
  if (/^(?:CHUONG\s+TRINH\s+DICH\s+VU\s+BAO\s+GOM|CHUONG\s+TRINH\s+(?:BAO\s+GOM|CHINH\s+SACH|UU\s+DAI\s+VA\s+CHINH\s+SACH)|DICH\s+VU\s+BAO\s+GOM(?:\s+VA\s+CHINH\s+SACH)?|GIA\s+BAO\s+GOM|DIEU\s+KIEN\s+AP\s+DUNG|CHINH\s+SACH\s+DOAN|THONG\s+TIN\s+LUU\s+TRU|UU\s+DAI|GHI\s+CHU|CHINH\s+SACH(?:\s+NHU\s+HD|\s+NHU\s+HOP\s+DONG|\s+BAO\s+GOM|\s+AP\s+DUNG|\s+CHUNG|\s+HUY|\s+TRE\s+EM|\s+PHU\s+THU|\s+HOAN\s+HUY))\b/.test(checkHead)) {
    return true;
  }
  return /\b(?:DICH\s+VU\s+BAO\s+GOM\s+VA\s+CHINH\s+SACH|CHINH\s+SACH\s+NHU\s+(?:HD|HOP\s+DONG))\b/.test(checkHead);
}

export const IGNORED_HIDDEN_HOTEL_GIDS = Object.freeze(new Set(['1806463916']));

export function isIgnoredHiddenHotelTab(hotelOrProgram) {
  if (!hotelOrProgram || typeof hotelOrProgram !== 'object') return false;
  if (hotelOrProgram.hidden === true || hotelOrProgram.isHidden === true || hotelOrProgram.sheetHidden === true) return true;
  const gid = String(hotelOrProgram.gid ?? hotelOrProgram.sourceGid ?? '').trim();
  if (gid && IGNORED_HIDDEN_HOTEL_GIDS.has(gid)) return true;
  const idStr = String(hotelOrProgram.id ?? '').trim();
  if (idStr) {
    for (const badGid of IGNORED_HIDDEN_HOTEL_GIDS) {
      if (idStr === badGid || idStr.endsWith(`-${badGid}`) || idStr.endsWith(`_${badGid}`)) return true;
    }
  }
  return false;
}

export function isNonRoomProgram(p) {
  if (!p || typeof p !== 'object') return false;
  if (p.kind === 'addon_service') return true;
  if (isIgnoredHiddenHotelTab(p)) return true;
  if (isPolicyHeadingProgram(p)) return true;
  const t = normFold(p.title ?? p.label);
  if (!t) return false;
  return /\b(?:DICH VU AN UONG|AN UONG DAT THEM|AN UONG|BANG GIA BUA AN|BUA AN DAT THEM|BUA AN|GALA DINNER|TIEC TOI|BUFFET|PHU THU|GIUONG PHU|EXTRA BED|EX+E*TRA BED|CHINH SACH TRE EM|BANG PHU THU|XE DUA DON|DICH VU SPA|VE VUI CHOI|DICH VU BO SUNG|DICH VU DAT THEM|FB CREDIT|F\s*&\s*B CREDIT|RESORT CREDIT|CREDIT|TIN DUNG AM THUC|SINH NHAT|TRANG MAT|KY NIEM)\b/.test(t)
    && !/\b(?:GIA PHONG|BANG GIA PHONG|HOP DONG|PROMOTION|COMMIT|VOUCHER PHONG|COMBO PHONG|FAMILY PACKAGE)\b/.test(t);
}

export function isSurchargeColumn(colLabel, rate) {
  if (rate && (rate.internal === true || rate.isSupplement === true || rate.cellStatus === 'TEXT_BENEFIT' || rate.cellStatus === 'FREE' || rate.cellStatus === 'EXPLICIT_ZERO')) return true;
  if (rate && rate.unit === 'VND/person/meal') return true;
  const t = normFold(colLabel ?? rate?.colLabel);
  if (!t) return false;
  // Strip parenthetical / inline market surcharge notes (e.g. "COMMIT 2026 ... (khách inbound phụ thu thêm 100,000vnd/phòng/đêm ...)")
  // so room-rate columns with an inbound/weekend surcharge footnote are NEVER misclassified as surcharge-only columns!
  const primary = t
    .replace(/\([^)]*(?:PHU\s*THU|SURCHARGE|INBOUND|YEU\s*CAU\s*TOI\s*THIEU|MIN(?:IMUM)?\s*STAY)[^)]*\)/g, ' ')
    .replace(/\bKHACH\s+(?:INBOUND|NUOC\s+NGOAI|QUOC\s+TE)\s+PHU\s+THU\b[^·|;\n]*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!primary) return false;
  const isStayNightsRateHeader = /\b(?:MIN(?:IMUM)?\s*STAY\s*\d+|(?:TU|TOI\s*THIEU|IT\s*NHAT|>=)\s*0?\d{1,2}\s*(?:DEM|NIGHTS?)|0?\d{1,2}\s*(?:DEM|NIGHTS?)\s*(?:LIEN\s*TIEP|TRO\s*LEN|CONSECUTIVE))\b/.test(primary);
  const isExplicitRoomRateHeader = /\b(?:COMMIT(?:MENT)?|PROMO(?:TION)?|HOP\s*DONG|CONTRACT|GIA\s*TU|BANG\s*GIA|GIA\s*NGAY\s*DAC\s*BIET|KHUYEN\s*MAI\s*O\s*TU|TRONG\s*TUAN|NGAY\s*THUONG|CUOI\s*TUAN|LE[\s/&-]*TET|CN\s*-\s*T[2-7])\b/.test(primary)
    && !/^(?:PHU\s*THU|SURCHARGE|GIUONG\s*PHU|EXTRA\s*BED|GALA|BUA\s*AN|MEAL|TRE\s*EM|CHILD)\b/.test(primary);
  if (!isStayNightsRateHeader && !isExplicitRoomRateHeader && /\b(?:CUT[\s-]*OFF|RELEASE DAY|HAN BAO|HAN CHOT|THOI HAN HUY|GIAI DOAN PHU THU|MUC UU DAI|SOFA BED|SO LUONG|SO KHACH|SO DEM|SUC CHUA|DIEN TICH|MIN STAY|TRE DUOI \d+|NGUOI LON\s*\(TU \d+ TUOI|MOI NGUOI)\b|\/\s*(?:NGUOI|PAX|KHACH|TRE|BE)\b/.test(primary)) return true;
  if (isExplicitRoomRateHeader) return false;
  return /\b(?:PHU THU|SURCHARGE|GIUONG PHU|EXTRA BED|EX+E*TRA BED|GALA|BUA AN|AN SANG DAT THEM|MEAL|TRE EM|CHILD|NGUOI THU 3|TIN DUNG|CREDIT|F&?B CREDIT|GIAM TRUC TIEP|PHI DICH VU|NET)\b/.test(primary)
    && !/(?:GOI PHONG|PACKAGE|N\d+D|BAO GOM PHU THU)/.test(primary);
}

export function isNonRoomRowName(room) {
  const t = normFold(room);
  if (!t) return true;
  if (/^(?:MO TA|GHI CHU|CHU THICH|DIEU KIEN|LUU Y|STT|HANG PHONG|LOAI PHONG)\b/.test(t)) return true;
  if (/\b(?:EX+E*TRABED|EX+E*TRA[\s-]*BED|GIUONG PHU|NEM PHU|SOFA BED|BUNKBED|BUNK BED|CUI|BABY COT|DEM NOEL|NOEL|GIANG SINH|GIAO THUA|TAT NIEN|TUY CHON|NAM MOI|NEW YEAR|DEM NGUOC|COUNTDOWN|GALA DINNER|TIEC TOI|TIEC BUFFET|HALF[\s-]*BOARD|FULL[\s-]*BOARD|PHU THU|SURCHARGE|NANG HANG|UPGRADE|EARLY CHECK|LATE CHECK|FB CREDIT|F\s*&\s*B CREDIT|RESORT CREDIT|TIN DUNG AM THUC|CREDIT)\b/.test(t)) return true;
  return /^(?:AN\s*\d*\s*BUOI|AN SANG|AN TRUA|AN TOI|BUA SANG|BUA TRUA|BUA TOI|BUFFET|TRE EM|NGUOI LON\s*\/?\s*TRE EM|NGUOI LON THEM|NGUOI LON THU 3|NGUOI THU 3|GALA|XE DUA DON|DON TIEN|SPA|MASSAGE|VE VUI CHOI|PHI DICH VU)\b/.test(t);
}

const SPLIT_WEEKDAY_SUFFIX_RE = /^(.*?)\s*(?:[·•|–—-]\s*|\(\s*)(Ngày\s*thường|Trong\s*tuần|Weekdays?|Thứ\s*(?:sáu|6|bảy|7|hai|ba|tư|năm|[2-7])(?:\s*[-–—,&/]\s*Thứ\s*(?:sáu|6|bảy|7|[2-7]))?|T[2-7](?:\s*[-–—,&/]\s*T[2-7])?|Cuối\s*tuần|Weekends?|Chủ\s*nhật|CN|Friday|Saturday|Sunday)\s*\)?\s*$/iu;

function parseWeekdayTokenCode(tok) {
  const s = normFold(tok).replace(/\s+/g, ' ').trim();
  if (/^(?:CHU\s*NHAT|CN|SUNDAY|SUN)$/.test(s)) return 0;
  if (/^(?:THU\s*(?:HAI|2)|T2|MONDAY|MON)$/.test(s)) return 1;
  if (/^(?:THU\s*(?:BA|3)|T3|TUESDAY|TUE)$/.test(s)) return 2;
  if (/^(?:THU\s*(?:TU|4)|T4|WEDNESDAY|WED)$/.test(s)) return 3;
  if (/^(?:THU\s*(?:NAM|5)|T5|THURSDAY|THU)$/.test(s)) return 4;
  if (/^(?:THU\s*(?:SAU|6)|T6|FRIDAY|FRI)$/.test(s)) return 5;
  if (/^(?:THU\s*(?:BAY|7)|T7|SATURDAY|SAT)$/.test(s)) return 6;
  return null;
}

function classifyDayDescriptorTag(rawTag) {
  const nRaw = normFold(String(rawTag ?? '').replace(/[\u2010-\u2015\u2212]/g, '-'));
  if (!nRaw) return null;
  // Strip month ranges like "T6 - T8/2027", "T9 - T12/2026", "THANG 9 - 12/2026" so T6/T7 months aren't confused with weekdays
  const n = nRaw
    .replace(/\b(?:THANG|T)\s*\d{1,2}\s*(?:-|DEN|TOI|TO)\s*(?:THANG|T)?\s*\d{1,2}\s*(?:NAM|[/.])\s*(?:20\d{2}|2\d|3\d)\b/g, ' ')
    .replace(/\bT\s*\d{1,2}\s*[/.]\s*(?:20\d{2}|2\d|3\d)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!n) return null;

  // 1. Explicit weekday range: e.g. "CN - T5", "Chủ nhật - Thứ 5", "T2 - T5", "T6 - T7", "T6 - CN", "Sun - Thu", "Fri - Sat"
  const DAY_TOK = '(?:CHU\\s*NHAT|CN|THU\\s*(?:HAI|BA|TU|NAM|SAU|BAY|[2-7])|T[2-7]|SUNDAY|SUN|MONDAY|MON|TUESDAY|TUE|WEDNESDAY|WED|THURSDAY|THU|FRIDAY|FRI|SATURDAY|SAT)';
  const rangeRx = new RegExp(`\\b(${DAY_TOK})\\s*(?:-|DEN|TOI|TO)\\s*(${DAY_TOK})\\b`);
  const mRange = rangeRx.exec(n);
  if (mRange) {
    const startCode = parseWeekdayTokenCode(mRange[1]);
    const endCode = parseWeekdayTokenCode(mRange[2]);
    if (startCode !== null && endCode !== null) {
      const codes = [];
      let cur = startCode;
      for (let step = 0; step < 7; step++) {
        codes.push(cur);
        if (cur === endCode) break;
        cur = (cur + 1) % 7;
      }
      // Handle trailing/leading joined day e.g. "T2-T5 & CN", "CN & T2-T5", "T2-T5, CN"
      if (!codes.includes(0) && /(?:(?:[,&+/]|VA)\s*(?:CN|CHU\s*NHAT|SUNDAY|SUN)\b|\b(?:CN|CHU\s*NHAT|SUNDAY|SUN)\s*(?:[,&+/]|VA))/.test(n)) {
        codes.push(0);
      }
      if (codes.length > 0 && codes.length < 7) {
        const isWknd = codes.every(c => c === 5 || c === 6) || (codes.includes(5) && codes.includes(6) && codes.length <= 3);
        const kind = isWknd ? 'weekend' : 'weekday';
        return { kind, codes: [...new Set(codes)].sort((a, b) => a - b), label: String(rawTag).trim() };
      }
    }
  }

  // 2. Explicit weekday pair/list: "T6, T7", "T6/T7", "T6 & T7", "Thứ 6 & Thứ 7"
  const pairRx = new RegExp(`\\b(${DAY_TOK})\\s*(?:[,/&+]|VA)\\s*(${DAY_TOK})\\b`);
  const mPair = pairRx.exec(n);
  if (mPair) {
    const c1 = parseWeekdayTokenCode(mPair[1]);
    const c2 = parseWeekdayTokenCode(mPair[2]);
    if (c1 !== null && c2 !== null && c1 !== c2) {
      const codes = [c1, c2].sort((a, b) => a - b);
      const isWknd = codes.every(c => c === 5 || c === 6 || c === 0) && (codes.includes(5) || codes.includes(6));
      return { kind: isWknd ? 'weekend' : 'weekday', codes, label: String(rawTag).trim() };
    }
  }

  const hasFri = /\b(?:THU\s*SAU|THU\s*6|T6|FRIDAY)\b/.test(n);
  const hasSat = /\b(?:THU\s*BAY|THU\s*7|T7|SATURDAY)\b/.test(n);
  const hasSun = /\b(?:CHU\s*NHAT|CN|SUNDAY)\b/.test(n);
  if (hasFri && hasSat) return { kind: 'weekend', codes: [5, 6], label: String(rawTag).trim() };
  if (hasFri) return { kind: 'friday', codes: [5], label: String(rawTag).trim() };
  if (hasSat) return { kind: 'saturday', codes: [6], label: String(rawTag).trim() };
  if (hasSun && !/\bNGAY\s*THUONG\b/.test(n)) return { kind: 'sunday', codes: [0], label: String(rawTag).trim() };
  if (/\b(?:CUOI\s*TUAN|WEEKENDS?)\b/.test(n)) return { kind: 'weekend', codes: [5, 6], label: String(rawTag).trim() };
  if (/\b(?:NGAY\s*THUONG|TRONG\s*TUAN|WEEKDAYS?)\b/.test(n)) return { kind: 'weekday', codes: [0, 1, 2, 3, 4], label: String(rawTag).trim() };
  return null;
}

export function mergeSplitWeekdayRoomRows(rows = []) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const analyzed = rows.map((row) => {
    if (!row || typeof row !== 'object') return { row, baseRoom: '', dayTag: null };
    const rawRoom = String(row.room ?? '').trim();
    const explicitDay = row.dayStay || row.stayDay || row._rowDayKind || '';
    const m = SPLIT_WEEKDAY_SUFFIX_RE.exec(rawRoom);
    if (m && m[1].trim()) {
      const dayTag = classifyDayDescriptorTag(m[2]);
      if (dayTag) return { row, baseRoom: m[1].trim(), dayTag };
    }
    if (explicitDay) {
      const dayTag = classifyDayDescriptorTag(explicitDay);
      if (dayTag) return { row, baseRoom: rawRoom, dayTag };
    }
    return { row, baseRoom: rawRoom, dayTag: null };
  });

  if (!analyzed.some(x => x.dayTag !== null)) {
    return rows;
  }

  // Group split weekday rows by normalized base room key
  const groupsByKey = new Map();
  for (const item of analyzed) {
    if (!item.dayTag || !item.baseRoom) continue;
    const key = normFold(item.baseRoom).replace(/\s+/g, ' ');
    if (!groupsByKey.has(key)) groupsByKey.set(key, []);
    groupsByKey.get(key).push(item);
  }

  const emittedKeys = new Set();
  const out = [];
  for (const item of analyzed) {
    if (!item.dayTag || !item.baseRoom) {
      out.push(item.row);
      continue;
    }
    const key = normFold(item.baseRoom).replace(/\s+/g, ' ');
    if (emittedKeys.has(key)) continue;
    emittedKeys.add(key);
    const members = groupsByKey.get(key) || [item];
    const hasFriday = members.some(x => x.dayTag?.kind === 'friday');
    const hasSaturday = members.some(x => x.dayTag?.kind === 'saturday');
    const hasWeekendBoth = members.some(x => x.dayTag?.kind === 'weekend');
    const weekdayCodesForNormal = (!hasFriday && !hasWeekendBoth && hasSaturday)
      ? [0, 1, 2, 3, 4, 5]
      : [0, 1, 2, 3, 4];

    const mergedRates = [];
    let bestOccupancy = '';
    for (const mem of members) {
      if (!bestOccupancy && mem.row?.occupancy) bestOccupancy = mem.row.occupancy;
      const dTag = mem.dayTag;
      const targetCodes = dTag.kind === 'weekday'
        ? weekdayCodesForNormal
        : (dTag.kind === 'weekend' && hasFriday ? [6] : dTag.codes);
      for (const r of (mem.row?.rates || [])) {
        if (!r || typeof r !== 'object') continue;
        const baseP = r.period && typeof r.period === 'object' ? r.period : { periods: [], blackouts: [], days: '', weekdayCodes: [] };
        const curLbl = String(r.colLabel || '').trim();
        const nextLbl = (dTag.label && !normFold(curLbl).includes(normFold(dTag.label)))
          ? (curLbl ? `${curLbl} · ${dTag.label}` : dTag.label)
          : curLbl;
        mergedRates.push({
          ...r,
          colLabel: nextLbl,
          period: {
            ...baseP,
            days: dTag.kind,
            weekdayCodes: [...targetCodes]
          }
        });
      }
    }
    out.push({
      ...members[0].row,
      room: members[0].baseRoom,
      ...(bestOccupancy ? { occupancy: bestOccupancy } : {}),
      rates: mergedRates
    });
  }
  return out;
}

export function normalizeRoomKey(name) {
  const sanitized = String(name ?? '')
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:[-–—•*+]+\s*|\d{1,2}\s*[.)]\s*)+/u, '')
    .replace(/^(?:HẠNG\s*PHÒNG|LOẠI\s*PHÒNG|PHÒNG)\s*[:–—-]?\s*/iu, '')
    .trim();
  const stripped = SPLIT_WEEKDAY_SUFFIX_RE.exec(sanitized);
  const baseName = stripped && stripped[1] ? stripped[1] : sanitized;
  return normFold(baseName)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b1\s*BR\b/g, 'ONE BEDROOM')
    .replace(/\b2\s*BR\b/g, 'TWO BEDROOM')
    .replace(/\b3\s*BR\b/g, 'THREE BEDROOM')
    .replace(/\bDLX\b/g, 'DELUXE')
    .replace(/\bSTD\b/g, 'STANDARD')
    .replace(/\bSUP\b/g, 'SUPERIOR')
    .replace(/\bBLC\b/g, 'BALCONY')
    .replace(/\bOV\b/g, 'OCEAN VIEW')
    .replace(/\bGV\b/g, 'GARDEN VIEW')
    .replace(/\bPV\b/g, 'POOL VIEW')
    .replace(/\bCV\b/g, 'CITY VIEW')
    .replace(/\bMV\b/g, 'MOUNTAIN VIEW')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

function normalizeLooseRoomKey(name) {
  return normalizeRoomKey(name)
    .replace(/\b(?:ROOM|VIEW)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchRoomRowsForTarget(rows = [], targetRoomName = '') {
  const validRows = (Array.isArray(rows) ? rows : []).filter(r => r && !isNonRoomRowName(r.room));
  const targetKey = normalizeRoomKey(targetRoomName);
  if (!targetKey) return validRows;

  // Tier 1: exact canonical key match (e.g. "Deluxe Ocean" vs "Deluxe Ocean with Balcony" stay strictly separate)
  const exact = validRows.filter(r => normalizeRoomKey(r.room) === targetKey);
  if (exact.length) return exact;

  // Tier 2: loose key stripping optional trailing "ROOM" / "VIEW" (e.g. "Balcony Classic Garden View" <-> "Balcony Classic Garden")
  const targetLoose = normalizeLooseRoomKey(targetRoomName);
  const looseHits = validRows.filter(r => normalizeLooseRoomKey(r.room) === targetLoose);
  if (looseHits.length === 1) return looseHits;

  // Tier 3: unique "BALCONY <target>" match ONLY when target itself does NOT mention BALCONY
  // and this table has NO non-balcony variant of <target> (fixes Sales searching "Classic Garden" when sheet says "Balcony Classic Garden",
  // while NEVER mapping "Deluxe Ocean" to "Deluxe Ocean with Balcony" when "Deluxe Ocean" exists or when multiple variants exist)
  if (!/\bBALCONY\b/.test(targetLoose) && targetLoose.split(' ').length >= 2) {
    const balconyStrippedHits = validRows.filter((r) => {
      const rl = normalizeLooseRoomKey(r.room);
      const strippedBalcony = rl.replace(/^BALCONY\s+/, '').replace(/\s+WITH\s+BALCONY$/, '').replace(/\s+BALCONY$/, '').trim();
      return strippedBalcony === targetLoose;
    });
    if (balconyStrippedHits.length === 1) return balconyStrippedHits;
  }

  // Tier 4: target is "BALCONY <X>" and table lists unique "<X>" (e.g. Contract lists "Classic Garden", Promo lists "Balcony Classic Garden")
  if (/\bBALCONY\b/.test(targetLoose)) {
    const targetWithoutBalcony = targetLoose.replace(/^BALCONY\s+/, '').replace(/\s+WITH\s+BALCONY$/, '').replace(/\s+BALCONY$/, '').trim();
    if (targetWithoutBalcony && targetWithoutBalcony.split(' ').length >= 2) {
      const baseHits = validRows.filter(r => normalizeLooseRoomKey(r.room) === targetWithoutBalcony);
      if (baseHits.length === 1) return baseHits;
    }
  }

  return [];
}

const validIsoStr = (d, mo, y) => {
  const u = new Date(Date.UTC(y, mo - 1, d));
  return y >= 2000 && y <= 2100 && u.getUTCFullYear() === y && u.getUTCMonth() === mo - 1 && u.getUTCDate() === d
    ? u.toISOString().slice(0, 10)
    : null;
};
const monthEndIsoStr = (mo, y) => {
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return validIsoStr(lastDay, mo, y);
};
const expandYearToken = (yRaw) => {
  const n = Number(yRaw);
  return n >= 20 && n <= 99 ? 2000 + n : n;
};

export function normalizeViDateText(raw) {
  let s = String(raw ?? '').replace(/[\u2010-\u2015\u2212]/g, '-');
  // Convert "ngày 01 tháng 09 năm 2026" / "01 tháng 9/2026" / "01 tháng 09" -> "01/09/2026" or "01/09"
  s = s.replace(
    /(?:\bngày\s+)?(\d{1,2})\s*tháng\s*(\d{1,2})(?:\s*(?:năm|[/.])\s*(20\d{2}|2\d|3\d))?(?!\d)/giu,
    (_, d, mo, y) => (y ? `${d}/${mo}/${expandYearToken(y)}` : `${d}/${mo}`)
  );
  s = s.replace(/\bngày\s+(\d{1,2}[/.]\d{1,2})/giu, '$1');
  return s;
}

function extractYearsFromText(raw) {
  const ys = [];
  const s = normalizeViDateText(raw);
  for (const m of s.matchAll(/\b(202[4-9]|203\d)\b/g)) ys.push(Number(m[1]));
  for (const m of s.matchAll(/(?<!\d)\d{1,2}[/.]\d{1,2}[/.](20\d{2}|2[4-9]|3\d)(?!\d)/g)) {
    ys.push(expandYearToken(m[1]));
  }
  return [...new Set(ys)];
}

function filterStayWindowsForProgramYear(stayWindows, programYear, clampToYear = false) {
  if (!Array.isArray(stayWindows) || !stayWindows.length) return [];
  if (!programYear) return stayWindows;
  const minIso = `${programYear}-01-01`;
  const maxIso = `${programYear}-12-31`;
  const out = [];
  for (const w of stayWindows) {
    if (!w?.from || !w?.to) continue;
    const yFrom = Number(String(w.from).slice(0, 4));
    const yTo = Number(String(w.to).slice(0, 4));
    if (yFrom <= programYear && yTo >= programYear) {
      if (clampToYear) {
        const clampedFrom = w.from < minIso ? minIso : w.from;
        const clampedTo = w.to > maxIso ? maxIso : w.to;
        if (clampedFrom <= clampedTo) out.push({ ...w, from: clampedFrom, to: clampedTo });
      } else {
        out.push(w);
      }
    }
  }
  return out;
}

function fitYearlessToWindows(d1, m1, d2, m2, windows) {
  if (!Array.isArray(windows) || !windows.length) return null;
  const years = new Set();
  for (const w of windows) {
    if (!w?.from || !w?.to) continue;
    const yA = Number(String(w.from).slice(0, 4)), yB = Number(String(w.to).slice(0, 4));
    if (yA >= 2000 && yB >= yA && yB <= 2100) for (let y = yA; y <= yB; y++) years.add(y);
  }
  const hits = [];
  for (const y of [...years].sort((a, b) => a - b)) {
    const yEnd = (m2 < m1 || (m2 === m1 && d2 < d1)) ? y + 1 : y;
    const from = validIsoStr(d1, m1, y), to = validIsoStr(d2, m2, yEnd);
    if (!from || !to) continue;
    if (windows.some(w => w?.from && w?.to && from >= w.from && to <= w.to)) hits.push({ from, to, conflict: false });
  }
  return hits.length === 1 ? hits[0] : null;
}

export function parseFlexibleDateSpans(text, opts = {}) {
  const fallbackYear = typeof opts === 'number' ? opts : (opts?.fallbackYear ?? null);
  const stayWindows = Array.isArray(opts?.stayWindows) ? opts.stayWindows : null;
  const raw = normalizeViDateText(text);
  if (!raw.trim()) return [];
  const inferred = [];
  const seq = opts?.seqState || { lastYear: null, lastMonth: 0 };
  const lines = raw.split(/\r?\n/);

  for (let li = 0; li < lines.length; li++) {
    const lbl = lines[li];
    const used = [];
    const lineY = extractYearsFromText(lbl);
    const remainingYears = lineY.length ? [] : extractYearsFromText(lines.slice(li + 1).join('\n'));
    const trailingDefY = remainingYears.length === 1 && (!seq.lastYear || seq.lastYear === remainingYears[0])
      ? remainingYears[0]
      : null;
    const defY = lineY.length === 1 ? lineY[0] : (fallbackYear ?? trailingDefY);
    const effStayWindows = filterStayWindowsForProgramYear(stayWindows, defY);

    // 1. Explicit full ranges: dd[/mm[/yy|yyyy]] - dd/mm/(yy|yyyy) (supports dd.mm.yy & left shorthand 05-09/02/2027)
    const fullRx = /(?<!\d)(\d{1,2})(?:[/.](\d{1,2})(?:[/.](20\d{2}|2\d|3\d))?)?\s*(?:-|đến|tới|to)\s*(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|2\d|3\d)(?!\d)/giu;
    let mm;
    while ((mm = fullRx.exec(lbl))) {
      const y = expandYearToken(mm[6]), mEnd = +mm[5], mStart = +(mm[2] || mEnd);
      const yStart = mm[3] ? expandYearToken(mm[3]) : (mm[2] && mStart > mEnd ? y - 1 : y);
      const end = validIsoStr(+mm[4], mEnd, y), start = validIsoStr(+mm[1], mStart, yStart);
      if (start && end && start <= end) {
        inferred.push({ from: start, to: end, conflict: false });
        seq.lastYear = y;
        seq.lastMonth = mEnd;
        used.push([mm.index, fullRx.lastIndex]);
      }
    }

    // 2. Year-less ranges: dd/mm - dd/mm AND left-shorthand dd - dd/mm (with stayWindow fit -> defY -> rollover)
    const shortRangeRx = /(?<![\d/.])(\d{1,2})(?:[/.](\d{1,2}))?(?![/.]\d)\s*(?:-|đến|tới|to)\s*(\d{1,2})[/.](\d{1,2})(?![/.]\d)/giu;
    while ((mm = shortRangeRx.exec(lbl))) {
      if (used.some(([l, u]) => mm.index >= l && mm.index < u)) continue;
      const d1 = +mm[1], m2 = +mm[4], m1 = mm[2] ? +mm[2] : m2, d2 = +mm[3];
      if (d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31 || m1 < 1 || m1 > 12 || m2 < 1 || m2 > 12 || (!mm[2] && d2 < d1)) continue;
      let hit = fitYearlessToWindows(d1, m1, d2, m2, effStayWindows);
      if (!hit) {
        let yStart = defY;
        if (!yStart && seq.lastYear) yStart = (m1 < seq.lastMonth) ? seq.lastYear + 1 : seq.lastYear;
        if (yStart) {
          const yEnd = (m2 < m1 || (m2 === m1 && d2 < d1)) ? yStart + 1 : yStart;
          const from = validIsoStr(d1, m1, yStart), to = validIsoStr(d2, m2, yEnd);
          if (from && to && from <= to) hit = { from, to, conflict: false };
        }
      }
      if (hit) {
        inferred.push(hit);
        seq.lastYear = Number(hit.to.slice(0, 4));
        seq.lastMonth = Number(hit.to.slice(5, 7));
        used.push([mm.index, shortRangeRx.lastIndex]);
      }
    }

    // 3. "Từ nay / Hiện tại - dd/mm/(yy|yyyy)"
    const nowRx = /(?:từ\s+nay|nay|hiện\s*tại|now)\s*(?:-|đến|tới|to)\s*(?:hết\s*)?(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|2\d|3\d)(?!\d)/giu;
    while ((mm = nowRx.exec(lbl))) {
      const y = expandYearToken(mm[3]), end = validIsoStr(+mm[1], +mm[2], y), start = validIsoStr(1, 1, Math.min(y, 2026));
      if (start && end && start <= end) {
        inferred.push({ from: start, to: end, conflict: false });
        seq.lastYear = y;
        seq.lastMonth = +mm[2];
        used.push([mm.index, nowRx.lastIndex]);
      }
    }

    // 3b. Open-ended "đến [hết] dd/mm/(yy|yyyy)" / "hiệu lực đến dd/mm/yyyy" (e.g. Jardin de Pu Luong -> 28/02/2027)
    const untilRx = /(?:hiệu\s*lực\s*(?:đến|tới)|áp\s*dụng\s*(?:đến|tới)|đến\s*(?:hết)?|tới\s*(?:hết)?|until|through)\s*(?:ngày\s*)?(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|2\d|3\d)(?!\d)/giu;
    while ((mm = untilRx.exec(lbl))) {
      if (used.some(([l, u]) => mm.index >= l && mm.index < u)) continue;
      const y = expandYearToken(mm[3]), end = validIsoStr(+mm[1], +mm[2], y), start = validIsoStr(1, 1, Math.min(y, 2026));
      if (start && end && start <= end) {
        inferred.push({ from: start, to: end, conflict: false });
        seq.lastYear = y;
        seq.lastMonth = +mm[2];
        used.push([mm.index, untilRx.lastIndex]);
      }
    }

    // 4. Vietnamese month ranges: "THÁNG 6 - 8/2027", "Tháng 9 - tháng 12 năm 2026", "T9 - T12/2026"
    const sNorm = normFold(lbl);
    const isWeekdayTokenNotMonth = (prefix, bodyText, hasExplicitYear, matchIdx, fullNorm) => {
      if (prefix !== 'T') return false;
      const before = fullNorm.slice(Math.max(0, matchIdx - 6), matchIdx);
      if (/(?:CN|CHU\s*NHAT)\s*[-/&,]\s*$/.test(before)) return true;
      const nums = [...String(bodyText || '').matchAll(/\d{1,2}/g)].map(x => Number(x[0]));
      if (!nums.length) return true;
      const allInWeekdayRange = nums.every(n => n >= 2 && n <= 7);
      const hasZeroPad = /\b0\d\b/.test(String(bodyText || ''));
      if (allInWeekdayRange && !hasZeroPad) {
        if (!hasExplicitYear) return true;
        if (nums.length === 2 && nums[0] >= 2 && nums[1] <= 7) return true;
      }
      return false;
    };
    const mRange = /\b(THANG|T)\s*(\d{1,2})\s*(?:-|DEN|TOI|TO)\s*(?:THANG|T)?\s*(\d{1,2})(?:\s*(?:NAM|[/.]|,|\()\s*(20\d{2}|2\d|3\d)\)?)?(?!\d)/g;
    while ((mm = mRange.exec(sNorm))) {
      if (isWeekdayTokenNotMonth(mm[1], `${mm[2]}-${mm[3]}`, Boolean(mm[4]), mm.index, sNorm)) continue;
      const m1 = +mm[2], m2 = +mm[3], y = mm[4] ? expandYearToken(mm[4]) : defY;
      if (y && m1 >= 1 && m1 <= 12 && m2 >= 1 && m2 <= 12 && m1 <= m2) {
        const from = validIsoStr(1, m1, y), to = monthEndIsoStr(m2, y);
        if (from && to) inferred.push({ from, to, conflict: false });
      }
    }

    // 5. Explicit day lists: 01,02/09/2026, 24,31/12/2026, or 29+30+31/8
    const dayListRx = /(?<![\d/.])((?:\d{1,2}\s*[,+]\s*)+\d{1,2})[/.](\d{1,2})(?:[/.](20\d{2}|2\d|3\d))?(?!\d)/g;
    while ((mm = dayListRx.exec(lbl))) {
      if (used.some(([l, u]) => mm.index >= l && mm.index < u)) continue;
      const mo = +mm[2];
      const yy = mm[3] ? expandYearToken(mm[3]) : (defY || seq.lastYear);
      if (!yy || mo < 1 || mo > 12) continue;
      for (const item of mm[1].split(/[,+]/)) {
        const dNum = Number(item.trim());
        const dt = validIsoStr(dNum, mo, yy);
        if (dt) inferred.push({ from: dt, to: dt, conflict: false });
      }
      seq.lastYear = yy;
      seq.lastMonth = mo;
      used.push([mm.index, dayListRx.lastIndex]);
    }

    // 5b. English abbreviated month day lists: "AUG: 29+30+31 SEP: 01 DEC: 31" (with Y-2026 / defY)
    // 5b. BUG-08: Comma-separated month lists e.g. "THÁNG 1-5, 12" or "THÁNG 3, 4, 5, 9, 10"
    const mListRx = /\b(THANG|T)\s*((?:\d{1,2}(?:\s*(?:-|DEN|TOI|TO)\s*\d{1,2})?(?:\s*[,&]\s*|\s+VA\s+))+\d{1,2}(?:\s*(?:-|DEN|TOI|TO)\s*\d{1,2})?)(?:\s*(?:NAM|[/.]|,|\()\s*(20\d{2}|2\d|3\d)\)?)?(?!\d)/g;
    while ((mm = mListRx.exec(sNorm))) {
      if (isWeekdayTokenNotMonth(mm[1], mm[2], Boolean(mm[3]), mm.index, sNorm)) continue;
      const yy = mm[3] ? expandYearToken(mm[3]) : (defY || seq.lastYear);
      if (!yy) continue;
      const parts = String(mm[2]).split(/\s*(?:[,&]|VA)\s*/).map(x => x.trim()).filter(Boolean);
      for (const part of parts) {
        const rm = /^(\d{1,2})(?:\s*(?:-|DEN|TOI|TO)\s*(\d{1,2}))?$/.exec(part);
        if (!rm) continue;
        const mo1 = +rm[1], mo2 = rm[2] ? +rm[2] : mo1;
        if (mo1 >= 1 && mo1 <= 12 && mo2 >= 1 && mo2 <= 12 && mo1 <= mo2) {
          const lastDay = new Date(Date.UTC(yy, mo2, 0)).getUTCDate();
          const st = validIsoStr(1, mo1, yy), en = validIsoStr(lastDay, mo2, yy);
          if (st && en) {
            inferred.push({ from: st, to: en, conflict: false });
            seq.lastYear = yy;
            seq.lastMonth = mo2;
          }
        }
      }
    }

    const engMonthMap = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12 };
    const engMonthRx = /\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)\s*[:.]?\s*((?:\d{1,2}(?:\s*[,+&]\s*\d{1,2})*))\b/g;
    while ((mm = engMonthRx.exec(sNorm))) {
      const mo = engMonthMap[mm[1]];
      const yy = defY || seq.lastYear;
      if (!mo || !yy) continue;
      for (const item of mm[2].split(/[,+&]/)) {
        const dNum = Number(item.trim());
        const dt = validIsoStr(dNum, mo, yy);
        if (dt) inferred.push({ from: dt, to: dt, conflict: false });
      }
      seq.lastYear = yy;
      seq.lastMonth = mo;
    }

    // 6. Single explicit dates dd/mm/yyyy or dd.mm.yy
    const singleFullRx = /(?<!\d)(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|2\d|3\d)(?!\d)/g;
    while ((mm = singleFullRx.exec(lbl))) {
      if (used.some(([l, u]) => mm.index >= l && mm.index < u)) continue;
      const yy = expandYearToken(mm[3]);
      const dt = validIsoStr(+mm[1], +mm[2], yy);
      if (dt) {
        inferred.push({ from: dt, to: dt, conflict: false });
        seq.lastYear = yy;
        seq.lastMonth = +mm[2];
        used.push([mm.index, singleFullRx.lastIndex]);
      }
    }

    // 7. Standalone year-less single dates ("24/12", "31/12", "01 tháng 09") via stayWindow / defY / rollover
    const singleShortRx = /(?<![\d/.])(\d{1,2})[/.](\d{1,2})(?![/.]\d)/g;
    while ((mm = singleShortRx.exec(lbl))) {
      if (used.some(([l, u]) => mm.index >= l && mm.index < u)) continue;
      const d1 = +mm[1], m1 = +mm[2];
      if (d1 < 1 || d1 > 31 || m1 < 1 || m1 > 12) continue;
      let hit = fitYearlessToWindows(d1, m1, d1, m1, effStayWindows);
      if (!hit) {
        let yStart = defY;
        if (!yStart && seq.lastYear) yStart = (m1 < seq.lastMonth) ? seq.lastYear + 1 : seq.lastYear;
        if (yStart) {
          const dt = validIsoStr(d1, m1, yStart);
          if (dt) hit = { from: dt, to: dt, conflict: false };
        }
      }
      if (hit) {
        inferred.push(hit);
        seq.lastYear = Number(hit.to.slice(0, 4));
        seq.lastMonth = Number(hit.to.slice(5, 7));
        used.push([mm.index, singleShortRx.lastIndex]);
      }
    }
  }

  const seen = new Set();
  return inferred.filter(sp => {
    const k = `${sp.from}..${sp.to}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const SEMANTIC_BLACKOUT_MARKER_RE = /(?:không\s+áp\s+dụng(?:\s+cho)?(?:\s+trong)?(?:\s+(?:giai\s+đoạn|các\s+đêm|các\s+ngày|đêm|dịp|kỳ|ngày|từ|lễ|tết))*|ngoại\s+trừ(?:\s+(?:giai\s+đoạn|các\s+đêm|các\s+ngày|dịp|ngày))?|loại\s+trừ(?:\s+(?:giai\s+đoạn|các\s+đêm|các\s+ngày|dịp|ngày))?|trừ\s+(?:giai\s+đoạn|các\s+đêm|các\s+ngày|dịp|ngày)|ngày\s+loại\s+trừ|giai\s+đoạn\s+loại\s+trừ|blackout(?:\s*dates?)?|stop[\s-]*sell|dừng\s+bán|ngưng\s+bán|except|excluding)\b/giu;

function splitSemanticBlackoutsAndPositiveText(rawText, { fallbackYear = null, stayWindows = null, strictProgramScope = false } = {}) {
  const blackouts = [];
  const positiveLines = [];
  const seenBo = new Set();

  for (const rawLine of String(rawText ?? '').split(/\r?\n/)) {
    const line = normalizeViDateText(rawLine);
    if (!line.trim()) continue;
    SEMANTIC_BLACKOUT_MARKER_RE.lastIndex = 0;
    const matches = [...line.matchAll(SEMANTIC_BLACKOUT_MARKER_RE)];
    if (!matches.length) {
      positiveLines.push(line);
      continue;
    }
    const keepParts = [];
    let cursor = 0;
    const lineY = extractYearsFromText(line);
    const effLineYear = lineY.length === 1 ? lineY[0] : fallbackYear;

    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const idx = m.index;
      const nextIdx = i + 1 < matches.length ? matches[i + 1].index : line.length;
      const leftPart = line.slice(cursor, idx);
      if (leftPart) keepParts.push(leftPart);

      let endIdx = nextIdx;
      const subRight = line.slice(idx, nextIdx);
      const openParenInLeft = leftPart.lastIndexOf('(') > leftPart.lastIndexOf(')');
      if (openParenInLeft) {
        const closePos = subRight.indexOf(')');
        if (closePos >= 0) endIdx = idx + closePos + 1;
      } else {
        const dotBreak = subRight.search(/\.\s+(?:Áp\s+dụng|Giá\s+|Thời\s+gian)/iu);
        if (dotBreak >= 0) endIdx = idx + dotBreak + 1;
      }

      const leftContextNorm = normFold(line.slice(0, idx));
      const isMinorPerkNeg = strictProgramScope
        && /\b(?:NANG\s*HANG|UPGRADE|EARLY\s*CHECK|LATE\s*CHECK|TRA\s*PHONG\s*MUON|NHAN\s*PHONG\s*SOM|SPA|MASSAGE|GIAT\s*UI|LAUNDRY|F\s*&\s*B|AM\s*THUC|GIAM\s*\d+\s*%|HOAN\s*HUY|DOI\s*NGAY)\b/.test(leftContextNorm)
        && !/\b(?:GIA\s*PHONG|BANG\s*GIA|CHUONG\s*TRINH|PROMOTION|PROMO|COMMIT|VOUCHER|LUU\s*TRU)\b/.test(leftContextNorm);

      if (!isMinorPerkNeg) {
        const leftWins = parseFlexibleDateSpans(leftPart, { fallbackYear: effLineYear, stayWindows });
        const predSpans = parseFlexibleDateSpans(line.slice(idx, endIdx), {
          fallbackYear: effLineYear,
          stayWindows: leftWins.length ? leftWins : stayWindows
        });
        for (const sp of predSpans) {
          const k = `${sp.from}..${sp.to}`;
          if (!seenBo.has(k)) {
            seenBo.add(k);
            blackouts.push({ from: sp.from, to: sp.to, conflict: false });
          }
        }
      }
      cursor = endIdx;
    }
    if (cursor < line.length) keepParts.push(line.slice(cursor));
    const joinedPos = keepParts.join(' ').trim();
    if (joinedPos) positiveLines.push(joinedPos);
  }
  return { blackouts, positiveText: positiveLines.join('\n') };
}

export function extractSemanticBlackouts(text, opts = {}, maybeStayWindows = null) {
  const cfg = (typeof opts === 'number' || opts === null)
    ? { fallbackYear: opts, stayWindows: maybeStayWindows, strictProgramScope: false }
    : (opts || {});
  return splitSemanticBlackoutsAndPositiveText(text, cfg).blackouts;
}

export function parseRateColumnCondition(colLabel) {
  const s = normFold(normalizeViDateText(String(colLabel || '').replace(/≥/g, '>=').replace(/≤/g, '<='))).replace(/\s+/g, ' ');
  if (!s) {
    return { minRooms: null, maxRooms: null, minLeadDays: null, maxLeadDays: null, mode: 'AND', hasCondition: false };
  }
  let minRooms = null, maxRooms = null, minLeadDays = null, maxLeadDays = null;

  const mRoomRange = /(?:TU\s*)?(\d{1,2})\s*(?:-|DEN|TO)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)\b/.exec(s);
  const mRoomUnder = /(?:DUOI|UNDER|<)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)\b/.exec(s);
  const mRoomMax = /(?:TOI\s*DA|<=)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)\b|\b(\d{1,2})\s*(?:PHONG|ROOMS?)\s*TRO\s*XUONG\b/.exec(s);
  const mRoomMin = /(?:TU|IT\s*NHAT|TOI\s*THIEU|AT\s*LEAST|>=)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)(?!\s*TRO\s*XUONG)\b|\b(\d{1,2})\s*(?:PHONG|ROOMS?)\s*TRO\s*LEN\b/.exec(s);
  if (mRoomRange) {
    minRooms = Number(mRoomRange[1]);
    maxRooms = Number(mRoomRange[2]);
  } else {
    if (mRoomUnder) maxRooms = Math.max(1, Number(mRoomUnder[1]) - 1);
    else if (mRoomMax) maxRooms = Number(mRoomMax[1] || mRoomMax[2]);
    if (mRoomMin) minRooms = Number(mRoomMin[1] || mRoomMin[2]);
  }

  const mLeadRange = /(?:DAT(?:\s*TU)?|TRONG\s*VONG|BOOK(?:ING)?)?\s*(\d{1,3})\s*(?:-|DEN|TO)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\s*(?:TRUOC|BEFORE)\b|(?:DAT\s*TRUOC|TRUOC)\s*(\d{1,3})\s*(?:-|DEN|TO)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\b/.exec(s);
  if (mLeadRange) {
    minLeadDays = Number(mLeadRange[1] ?? mLeadRange[3]);
    maxLeadDays = Number(mLeadRange[2] ?? mLeadRange[4]);
  } else {
    const hasBookingCue = /\b(?:DAT|TRUOC|SOM|EARLY|ADVANCE|CHECK[\s-]*IN|NGAY\s*DEN|ARRIVAL)\b/.test(s);
    const mLeadUnder = hasBookingCue ? /(?:DAT(?:\s*TRUOC)?\s*(?:DUOI|<)|TRUOC\s*(?:DUOI|<)|(?:DUOI|<))\s*(\d{1,3})\s*(?:NGAY|DAYS?)\b/.exec(s) : null;
    const mLeadMax = /(?:TRONG\s*VONG|TOI\s*DA|<=)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\s*(?:TRUOC|BEFORE)\b/.exec(s);
    const mLeadMin1 = /(?:DAT\s*(?:SOM\s*)?(?:DAT\s*)?TRUOC(?:\s*(?:IT\s*NHAT|TOI\s*THIEU|TU|>=))?|DAT\s*SOM(?:\s*(?:IT\s*NHAT|TOI\s*THIEU|TU|>=))?|EARLY\s*BIRD(?:\s*(?:TRUOC|IT\s*NHAT|TOI\s*THIEU|TU|>=))?|TRUOC\s*(?:IT\s*NHAT|TOI\s*THIEU|TU|>=))\s*(\d{1,3})\s*(?:NGAY|DAYS?)\b/.exec(s);
    const mLeadMin2 = /(?:IT\s*NHAT|TOI\s*THIEU|TU|AT\s*LEAST|>=)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\s*(?:TRUOC|BEFORE)\b/.exec(s);
    const mLeadMin3 = /\bTRUOC\s*(\d{1,3})\s*(?:NGAY|DAYS?)(?:\s*TRO\s*LEN)?\b/.exec(s);
    const mLeadEb = /\bEB\s*[-–—]?\s*(\d{1,3})(?:\s*(?:NGAY|DAYS?|N|D))?\b/.exec(s);
    if (mLeadUnder) {
      minLeadDays = 0;
      maxLeadDays = Math.max(0, Number(mLeadUnder[1]) - 1);
    } else if (mLeadMax) {
      minLeadDays = 0;
      maxLeadDays = Number(mLeadMax[1]);
    }
    if (mLeadMin1) minLeadDays = Number(mLeadMin1[1]);
    else if (mLeadMin2) minLeadDays = Number(mLeadMin2[1]);
    else if (mLeadMin3 && !mLeadUnder && !mLeadMax) minLeadDays = Number(mLeadMin3[1]);
    else if (mLeadEb && !mLeadUnder && !mLeadMax) minLeadDays = Number(mLeadEb[1]);
  }

  const hasRoom = minRooms !== null || maxRooms !== null;
  const hasLead = minLeadDays !== null || maxLeadDays !== null;
  const hasCondition = hasRoom || hasLead;
  const mode = /\b(?:HOAC|OR)\b/.test(s) ? 'OR' : 'AND';
  return { minRooms, maxRooms, minLeadDays, maxLeadDays, mode, hasCondition };
}

export function parseStayNightsRule(colLabel) {
  const { positiveText } = splitSemanticBlackoutsAndPositiveText(colLabel || '');
  const s = normFold(positiveText)
    .replace(/\b\d{1,2}\s*N\s*\d{1,2}\s*D\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;

  // 1. Explicit MINIMUM stay rules ("từ 3 đêm", "từ 3 đêm trở lên", "tối thiểu 3 đêm", "ít nhất 3 đêm", ">= 3 đêm", "3+ đêm", "3 đêm trở lên", "min 3 nights")
  const minPatterns = [
    /(?:TU|TOI\s*THIEU|IT\s*NHAT|MIN(?:IMUM)?(?:\s*STAY)?|AT\s*LEAST|FROM|>=)\s*0?(\d{1,2})\s*\+?\s*(?:DEM|NIGHTS?)(?:\s*(?:LIEN\s*TIEP|CONSECUTIVE))?(?:\s*TRO\s*LEN|\s*OR\s*MORE)?\b/,
    /\b0?(\d{1,2})\s*\+\s*(?:DEM|NIGHTS?)\b/,
    /\b0?(\d{1,2})\s*(?:DEM|NIGHTS?)(?:\s*(?:LIEN\s*TIEP|CONSECUTIVE))?\s*(?:TRO\s*LEN|OR\s*MORE|\+)/
  ];
  for (const rx of minPatterns) {
    const m = rx.exec(s);
    if (m) {
      const n = Number(m[1]);
      if (integer(n, 1, 31)) return { kind: 'min', minNights: n };
    }
  }

  // 2. Explicit EXACT stay rules ("1 đêm", "2 đêm liên tiếp", "3 đêm liên tiếp", "ở 2 đêm", "2 consecutive nights")
  const exactPatterns = [
    /(?:^|[\s(·•|–—:,-])(?:O|LUU\s*TRU|STAY|AP\s*DUNG(?:\s*CHO)?|GIA)?\s*0?(\d{1,2})\s*(?:DEM|NIGHTS?)\s*(?:LIEN\s*TIEP|CONSECUTIVE)\b/,
    /(?:^|[\s(·•|–—:,-])(?:O|LUU\s*TRU|STAY|AP\s*DUNG(?:\s*CHO)?)\s*0?(\d{1,2})\s*(?:DEM|NIGHTS?)\b(?!\s*(?:TRO\s*LEN|TRO\s*XUONG|OR\s*MORE|\+))/,
    /(?:^|[\s(·•|–—:,-])0?(\d{1,2})\s*(?:DEM|NIGHTS?)\b(?!\s*(?:TRO\s*LEN|TRO\s*XUONG|OR\s*MORE|\+))/
  ];
  for (const rx of exactPatterns) {
    const m = rx.exec(s);
    if (m) {
      const prefix = s.slice(0, m.index).trim();
      if (/\/$/.test(prefix)) continue;
      const n = Number(m[1]);
      if (integer(n, 1, 31)) return { kind: 'exact', nights: n };
    }
  }
  return null;
}

function normalizeStayNightsRuleObj(rate) {
  const raw = rate?.stayNightsRule;
  if (raw && typeof raw === 'object') {
    if (raw.kind === 'exact' && integer(Number(raw.nights), 1, 31)) {
      return { kind: 'exact', nights: Number(raw.nights) };
    }
    if (raw.kind === 'min' && integer(Number(raw.minNights), 1, 31)) {
      return { kind: 'min', minNights: Number(raw.minNights) };
    }
  }
  return parseStayNightsRule(rate?.colLabel || '');
}

function filterHitsByStayNights(hits, stayLen) {
  if (!Array.isArray(hits) || !hits.length) {
    return { hits: [], unspecifiedLongStay: false, maxSpecifiedNights: null, minStayNotMet: false, requiredMinNights: null };
  }
  const hasAnyRule = hits.some(x => x.stayNightsRule !== null);
  if (!hasAnyRule) {
    return { hits, unspecifiedLongStay: false, maxSpecifiedNights: null, minStayNotMet: false, requiredMinNights: null };
  }
  const exactMatches = hits.filter(x => x.stayNightsRule?.kind === 'exact' && x.stayNightsRule.nights === stayLen);
  if (exactMatches.length) {
    return { hits: exactMatches, unspecifiedLongStay: false, maxSpecifiedNights: null, minStayNotMet: false, requiredMinNights: null };
  }
  const minMatches = hits.filter(x => x.stayNightsRule?.kind === 'min' && stayLen >= x.stayNightsRule.minNights);
  if (minMatches.length) {
    const highestMin = minMatches.reduce((m, x) => Math.max(m, x.stayNightsRule.minNights), 0);
    return {
      hits: minMatches.filter(x => x.stayNightsRule.minNights === highestMin),
      unspecifiedLongStay: false,
      maxSpecifiedNights: null,
      minStayNotMet: false,
      requiredMinNights: null
    };
  }
  const allExact = hits.filter(x => x.stayNightsRule?.kind === 'exact');
  const allMin = hits.filter(x => x.stayNightsRule?.kind === 'min');
  const maxExact = allExact.reduce((m, x) => Math.max(m, x.stayNightsRule.nights), 0);
  if (allExact.length > 0 && allMin.length === 0 && maxExact >= 2 && stayLen > maxExact) {
    // Fail-Closed: source lists exact stay tiers (e.g. 1N / 2N / 3N) without "từ 3 đêm trở lên" -> DO NOT extrapolate!
    return { hits: [], unspecifiedLongStay: true, maxSpecifiedNights: maxExact, minStayNotMet: false, requiredMinNights: null };
  }
  const unrestricted = hits.filter(x => x.stayNightsRule === null);
  if (unrestricted.length) {
    return { hits: unrestricted, unspecifiedLongStay: false, maxSpecifiedNights: null, minStayNotMet: false, requiredMinNights: null };
  }
  // All covering rates require a longer stay than stayLen (e.g. Promo requires min 2 nights when querying 1 night)
  const requiredMins = [
    ...allMin.map(x => x.stayNightsRule.minNights),
    ...allExact.map(x => x.stayNightsRule.nights)
  ].filter(n => n > stayLen);
  if (requiredMins.length) {
    return {
      hits: [],
      unspecifiedLongStay: false,
      maxSpecifiedNights: null,
      minStayNotMet: true,
      requiredMinNights: Math.min(...requiredMins)
    };
  }
  return { hits: [], unspecifiedLongStay: false, maxSpecifiedNights: null, minStayNotMet: false, requiredMinNights: null };
}

function stripMarketExclusionTail(text) {
  return String(text ?? '')
    .replace(/(?:ngoại\s*trừ|ngoai\s*tru|trừ\s*(?:thị\s*trường|khách)?|tru\s*(?:thi\s*truong|khach)?|except(?:\s*for)?|excluding)\b[^.\n;]*/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectMarketFromText(text) {
  const s = normFold(stripMarketExclusionTail(text || ''));
  if (!s) return '';
  if (/\b(?:ALL\s*MARKETS?|TAT\s*CA\s*(?:CAC\s*)?THI\s*TRUONG|THI\s*TRUONG\s*CHUNG|TAT\s*CA\s*(?:CAC\s*)?QUOC\s*TICH|CHAU\s*A)\b/.test(s)) return '';
  const hasDom = /\b(?:NOI\s*DIA|VIET\s*NAM|QUOC\s*TICH\s*VIET\s*NAM|KHACH\s*VIET|DOMESTIC|LOCAL\s*MARKET)\b/.test(s);
  const hasInb = /\b(?:CAC\s*THI\s*TRUONG\s*KHAC|THI\s*TRUONG\s*KHAC|OTHER\s*MARKETS?|ALL\s*OTHER\s*MARKETS?|QUOC\s*TE|NUOC\s*NGOAI|INBOUND|FOREIGN(?:ER)?|INTERNATIONAL|EXPATS?|KOREAN?|CHINESE|CHINA\s*MAINLAND|TIENG\s*TRUNG|HONG\s*KONG|HONGKONG|MACAU|TAIWAN(?:ESE)?|JAPANESE|INDIAN?|HAN\s*QUOC|TRUNG\s*QUOC|DAI\s*LOAN|NHAT\s*BAN|AN\s*DO|CIS|POLAND|BA\s*LAN|RUSSIA|RUS|NGA|MONGOLIA(?:N)?|MONG\s*CO)\b/.test(s);
  if (hasDom && !hasInb) return 'domestic';
  if (hasInb && !hasDom) return 'inbound';
  return '';
}

export function extractRawMarketInfo(text) {
  const raw = stripMarketExclusionTail(String(text ?? '').replace(/\s+/g, ' ').trim());
  if (!raw) return { market: '', marketCode: '', rawMarketLabel: '', marketLabel: '' };
  const segments = raw
    .split(/\s*[·•|–—\n]\s*|\s+-\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const candidates = segments.length ? [...segments, raw] : [raw];
  const rules = [
    { code: 'cis_rus', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:\bCIS\b|\bPOLAND\b|\bBA\s*LAN\b|\bRUSSIA\b|\bRUS\b|\bNGA\b|\bMONGOLIA(?:N)?\b|\bMONG\s*CO\b)/iu },
    { code: 'korea', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:hàn\s*quốc|korean?(?:\s*market)?)/iu },
    { code: 'china', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:nói\s*tiếng\s*trung|tiếng\s*trung|trung\s*quốc|chinese(?:\s*market)?|china\s*mainland|hong\s*kong|hongkong|macau)/iu },
    { code: 'taiwan', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:đài\s*loan|taiwan(?:ese)?(?:\s*market)?)/iu },
    { code: 'japan', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:nhật\s*bản|japanese(?:\s*market)?)/iu },
    { code: 'india', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:ấn\s*độ|indian?(?:\s*market)?)/iu },
    { code: 'other_markets', coarse: 'inbound', rx: /(?:tất\s*cả\s*)?(?:các\s*)?thị\s*trường\s*khác|(?:all\s*)?other\s*markets?/iu },
    { code: 'domestic', coarse: 'domestic', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:quốc\s*tịch\s*)?(?:việt\s*nam|nội\s*địa|khách\s*việt)|domestic(?:\s*market)?|local\s*market/iu },
    { code: 'inbound', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:quốc\s*tế|nước\s*ngoài)|inbound(?:\s*market)?|international(?:\s*market)?|foreign(?:ers?)?|expats?/iu }
  ];
  for (const seg of candidates) {
    const folded = normFold(seg);
    if (/\b(?:ALL\s*MARKETS?|TAT\s*CA\s*(?:CAC\s*)?THI\s*TRUONG|THI\s*TRUONG\s*CHUNG|TAT\s*CA\s*(?:CAC\s*)?QUOC\s*TICH|CHAU\s*A)\b/.test(folded)) continue;
    const hasDom = /\b(?:NOI\s*DIA|VIET\s*NAM|QUOC\s*TICH\s*VIET\s*NAM|KHACH\s*VIET|DOMESTIC|LOCAL\s*MARKET)\b/.test(folded);
    const hasInb = /\b(?:CAC\s*THI\s*TRUONG\s*KHAC|THI\s*TRUONG\s*KHAC|OTHER\s*MARKETS?|ALL\s*OTHER\s*MARKETS?|QUOC\s*TE|NUOC\s*NGOAI|INBOUND|FOREIGN(?:ER)?|INTERNATIONAL|EXPATS?|KOREAN?|CHINESE|CHINA\s*MAINLAND|TIENG\s*TRUNG|HONG\s*KONG|HONGKONG|MACAU|TAIWAN(?:ESE)?|JAPANESE|INDIAN?|HAN\s*QUOC|TRUNG\s*QUOC|DAI\s*LOAN|NHAT\s*BAN|AN\s*DO|CIS|POLAND|BA\s*LAN|RUSSIA|RUS|NGA|MONGOLIA(?:N)?|MONG\s*CO)\b/.test(folded);
    if (hasDom && hasInb) continue;
    for (const rule of rules) {
      const m = rule.rx.exec(seg);
      if (m) {
        const rawMarketLabel = String(m[0] || '').replace(/^[:–—-\s]+|[:–—-\s]+$/g, '').trim();
        const marketLabel = rule.coarse === 'domestic'
          ? 'Nội địa'
          : (rule.code === 'other_markets' ? 'Các thị trường khác / Inbound' : (rawMarketLabel || 'Inbound'));
        return {
          market: rule.coarse,
          marketCode: rule.code,
          rawMarketLabel: rawMarketLabel || marketLabel,
          marketLabel
        };
      }
    }
  }
  return { market: '', marketCode: '', rawMarketLabel: '', marketLabel: '' };
}

export function formatProgramTitleWithMarket(programTitle = '', rawMarketLabel = '', fallbackMarketLabel = '') {
  const base = String(programTitle || '').trim();
  const marketText = String(rawMarketLabel || fallbackMarketLabel || '').trim();
  if (!marketText) return base;
  if (!base) return marketText;
  const baseFold = normFold(base);
  const mktFold = normFold(marketText);
  if (mktFold && baseFold.includes(mktFold)) return base;
  return `${base} · ${marketText}`;
}

export function resolveMarketTagLabel(rawMarketOrText) {
  const raw = String(rawMarketOrText || '').trim().toLowerCase();
  const folded = normFold(rawMarketOrText || '');
  if (raw === 'domestic') return 'Nội địa';
  if (raw === 'inbound') return 'Inbound';
  if (/\b(?:CAC\s*THI\s*TRUONG\s*KHAC|THI\s*TRUONG\s*KHAC|OTHER\s*MARKETS?|ALL\s*OTHER\s*MARKETS?)\b/.test(folded)) {
    return 'Các thị trường khác / Inbound';
  }
  const info = extractRawMarketInfo(rawMarketOrText);
  if (info.marketLabel) return info.marketLabel;
  const detected = detectMarketFromText(rawMarketOrText);
  if (detected === 'domestic') return 'Nội địa';
  if (detected === 'inbound') return 'Inbound';
  return '';
}

export function extractMarketSegmentKey({ program = null, row = null, rate = null, tableTitle = '' } = {}) {
  const fromRateCode = rate ? (String(rate.marketCode || '').trim().toLowerCase() || extractRawMarketInfo(rate.colLabel || '').marketCode) : '';
  if (fromRateCode) return fromRateCode;
  const fromRate = rate ? (String(rate.market || '').trim().toLowerCase() || detectMarketFromText(rate.colLabel || '')) : '';
  if (fromRate === 'domestic' || fromRate === 'inbound') return fromRate;
  return detectRowOrProgramMarket({ program, row, tableTitle });
}

export function buildBookingWindowConditionKey(cond) {
  if (!cond || !cond.hasCondition) return 'standard';
  const parts = [];
  if (cond.minRooms !== null || cond.maxRooms !== null) {
    parts.push(`r:${cond.minRooms ?? ''}..${cond.maxRooms ?? ''}`);
  }
  if (cond.minLeadDays !== null || cond.maxLeadDays !== null) {
    parts.push(`d:${cond.minLeadDays ?? ''}..${cond.maxLeadDays ?? ''}`);
  }
  if (cond.mode === 'OR') parts.push('or');
  return parts.join('|') || 'standard';
}

export function buildPricingOptionIdentityKey({ programId = '', programTitle = '', roomName = '', marketCode = '', marketSegment = '', bookingWindowCondition = '' } = {}) {
  const progKey = String(programId || normFold(programTitle || '')).trim();
  const roomKey = normalizeRoomKey(roomName || '');
  const mktKey = String(marketCode || marketSegment || 'all').trim().toLowerCase() || 'all';
  const condKey = typeof bookingWindowCondition === 'object' && bookingWindowCondition !== null
    ? buildBookingWindowConditionKey(bookingWindowCondition)
    : (String(bookingWindowCondition || 'standard').trim().toLowerCase() || 'standard');
  return `${progKey}::${roomKey}::${mktKey}::${condKey}`;
}

export function expandMixedMarketRoomRows(rows = [], { program = null, tableTitle = '' } = {}) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const progTitle = String(program?.title || program?.label || '').trim();
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const rawRates = Array.isArray(row.rates) ? row.rates : [];
    const buckets = new Map();
    const shared = [];
    for (const r of rawRates) {
      if (!r || typeof r !== 'object') continue;
      const fromText = extractRawMarketInfo(r.colLabel || '');
      const coarse = String(r.market || '').trim().toLowerCase() || fromText.market;
      const code = String(r.marketCode || '').trim().toLowerCase() || fromText.marketCode || coarse;
      const rawLbl = String(r.rawMarketLabel || '').trim() || fromText.rawMarketLabel || String(r.marketLabel || '').trim() || resolveMarketTagLabel(coarse);
      const compatLbl = coarse === 'domestic'
        ? 'Nội địa'
        : (code === 'other_markets' ? 'Các thị trường khác / Inbound' : (rawLbl || resolveMarketTagLabel(coarse)));
      if (code) {
        if (!buckets.has(code)) {
          buckets.set(code, {
            market: coarse || (code === 'domestic' ? 'domestic' : 'inbound'),
            marketCode: code,
            rawMarketLabel: rawLbl || compatLbl,
            marketLabel: compatLbl || rawLbl,
            rates: []
          });
        }
        const b = buckets.get(code);
        if (!b.rawMarketLabel && rawLbl) b.rawMarketLabel = rawLbl;
        b.rates.push({
          ...r,
          market: b.market,
          marketCode: b.marketCode,
          rawMarketLabel: b.rawMarketLabel,
          marketLabel: b.marketLabel
        });
      } else {
        shared.push(r);
      }
    }
    if (buckets.size > 1) {
      for (const b of buckets.values()) {
        out.push({
          ...row,
          market: b.market,
          marketCode: b.marketCode,
          rawMarketLabel: b.rawMarketLabel,
          marketLabel: b.marketLabel,
          programDisplayTitle: formatProgramTitleWithMarket(progTitle, b.rawMarketLabel, b.marketLabel),
          rates: [...b.rates, ...shared]
        });
      }
    } else if (buckets.size === 1) {
      const only = [...buckets.values()][0];
      out.push({
        ...row,
        market: only.market,
        marketCode: only.marketCode,
        rawMarketLabel: only.rawMarketLabel,
        marketLabel: row.marketLabel || only.marketLabel,
        programDisplayTitle: formatProgramTitleWithMarket(progTitle, only.rawMarketLabel, only.marketLabel),
        rates: [...only.rates, ...shared]
      });
    } else {
      const mkt = detectRowOrProgramMarket({ program, row, tableTitle });
      const info = extractRawMarketInfo(`${tableTitle} ${row.room || ''} ${progTitle}`);
      const rawMarketLabel = String(row.rawMarketLabel || info.rawMarketLabel || '').trim();
      const marketCode = String(row.marketCode || info.marketCode || mkt || '').trim().toLowerCase();
      let mktLabel = row.marketLabel || resolveMarketTagLabel(mkt || rawMarketLabel);
      if (mkt === 'inbound' && !row.marketLabel && /\b(?:CAC\s*THI\s*TRUONG\s*KHAC|THI\s*TRUONG\s*KHAC|OTHER\s*MARKETS?)\b/.test(normFold(`${tableTitle} ${row.room || ''} ${progTitle}`))) {
        mktLabel = 'Các thị trường khác / Inbound';
      }
      out.push(
        (mktLabel || rawMarketLabel)
          ? {
            ...row,
            market: mkt || row.market || '',
            marketCode,
            rawMarketLabel: rawMarketLabel || mktLabel,
            marketLabel: mktLabel || rawMarketLabel,
            programDisplayTitle: formatProgramTitleWithMarket(progTitle, rawMarketLabel, mktLabel)
          }
          : row
      );
    }
  }
  return out;
}

export function detectRowOrProgramMarket({ program = null, row = null, tableTitle = '' } = {}) {
  const direct = String(row?.market || '').trim().toLowerCase();
  if (direct === 'domestic' || direct === 'inbound') return direct;
  const fromRowRoom = detectMarketFromText(row?.room || '');
  if (fromRowRoom) return fromRowRoom;
  const fromTable = detectMarketFromText(tableTitle || '');
  if (fromTable) return fromTable;
  const rateMarkets = new Set();
  for (const r of (Array.isArray(row?.rates) ? row.rates : [])) {
    if (!r) continue;
    const rm = String(r.market || '').trim().toLowerCase() || detectMarketFromText(r.colLabel || '');
    if (rm === 'domestic' || rm === 'inbound') rateMarkets.add(rm);
  }
  if (rateMarkets.size === 1) return [...rateMarkets][0];
  const progDirect = String(program?.market || '').trim().toLowerCase();
  if (progDirect === 'domestic' || progDirect === 'inbound') return progDirect;
  const fromProg = detectMarketFromText(program?.title || program?.label || '');
  if (fromProg) return fromProg;
  return '';
}

export function annotateProgramMarketLabels(detail) {
  if (!detail || typeof detail !== 'object' || !Array.isArray(detail.programs)) return detail;
  const nextPrograms = detail.programs.map((p) => {
    if (!p || typeof p !== 'object') return p;
    const pTitle = String(p.title || p.label || '');
    const progInfo = extractRawMarketInfo(pTitle);
    const progMarket = String(p.market || '').trim().toLowerCase() || progInfo.market || detectMarketFromText(pTitle);
    const progMarketLabel = resolveMarketTagLabel(progMarket);
    const nextPrices = Array.isArray(p.prices)
      ? p.prices.map((tbl) => {
        if (!tbl || typeof tbl !== 'object') return tbl;
        const tblTitle = String(tbl.title || tbl.label || '');
        const expandedRows = Array.isArray(tbl.rows)
          ? expandMixedMarketRoomRows(tbl.rows, { program: p, tableTitle: tblTitle })
          : tbl.rows;
        const nextRows = Array.isArray(expandedRows)
          ? expandedRows.map((row) => {
            if (!row || typeof row !== 'object') return row;
            const mkt = detectRowOrProgramMarket({ program: p, row, tableTitle: tblTitle });
            const mktLabel = row.marketLabel || resolveMarketTagLabel(mkt);
            const rawMktLabel = row.rawMarketLabel || progInfo.rawMarketLabel || mktLabel;
            const mktCode = row.marketCode || progInfo.marketCode || mkt;
            if (!mktLabel && !row.marketLabel && !rawMktLabel) return row;
            return {
              ...row,
              market: mkt || row.market || '',
              marketCode: mktCode || '',
              rawMarketLabel: rawMktLabel || '',
              marketLabel: mktLabel || row.marketLabel || '',
              programDisplayTitle: row.programDisplayTitle || formatProgramTitleWithMarket(pTitle, rawMktLabel, mktLabel)
            };
          })
          : expandedRows;
        return { ...tbl, rows: nextRows };
      })
      : p.prices;
    return {
      ...p,
      ...(progMarket ? {
        market: progMarket,
        marketCode: p.marketCode || progInfo.marketCode || progMarket,
        rawMarketLabel: p.rawMarketLabel || progInfo.rawMarketLabel || progMarketLabel,
        marketLabel: progMarketLabel
      } : {}),
      prices: nextPrices
    };
  });
  return { ...detail, programs: nextPrograms };
}

const STOP_SALE_TEXT_CUE_RE = /\b(?:STOP[\s-]*SELL|STOP[\s-]*SALE|DUNG\s*BAN|NGUNG\s*BAN|HET\s*PHONG|FULL\s*PHONG|SOLD\s*OUT|CLOSE[\s-]*OUT)\b/;
const VILLA_MATCH_CUE_RE = /\b(?:VILLA|VILLAS|BIET\s*THU|POOL\s*VILLA|BEACHFRONT\s*VILLA|GARDEN\s*VILLA|OCEAN\s*VILLA)\b/;

function normalizeStopSaleMatcher(raw) {
  return normFold(raw)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function parseFreeTextStopSalesLines(lines = [], { hotelId = '', programId = '', defaultYear = null, stayWindows = null, defaultScope = 'hotel' } = {}) {
  const out = [];
  for (const item of (Array.isArray(lines) ? lines : [])) {
    const rawText = String(typeof item === 'string' ? item : (item?.text ?? item?.t ?? '')).trim();
    if (!rawText) continue;
    for (const rawLine of rawText.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const folded = normFold(trimmed);
      if (!STOP_SALE_TEXT_CUE_RE.test(folded)) continue;
      const spans = parseFlexibleDateSpans(trimmed, { fallbackYear: defaultYear, stayWindows })
        .filter((sp) => sp && !sp.conflict && sp.from && sp.to);
      if (!spans.length) continue;

      const roomPatterns = [];
      let roomTypeScope = 'all';
      if (VILLA_MATCH_CUE_RE.test(folded)) {
        const brMatch = /\b(\d)\s*(?:PN|PHONG\s*NGU|BR|BEDROOM|BEDROOMS)\b/.exec(folded);
        if (brMatch) {
          roomTypeScope = 'room_specific';
          const n = brMatch[1];
          roomPatterns.push(`${n}pn villa`, `villa ${n}pn`, `${n} bedroom villa`, `${n}br villa`, `${n} bedroom pool villa`, `${n}pn pool villa`);
        } else {
          roomTypeScope = 'villa';
          roomPatterns.push('villa', 'biet thu');
        }
      } else {
        const explicitRoom = /(?:STOP[\s-]*(?:SELL|SALE)|DUNG\s*BAN|NGUNG\s*BAN|HET\s*PHONG|FULL\s*PHONG)\s*(?:HANG\s*(?:PHONG\s*)?|PHONG\s*)?([A-Z0-9][A-Z0-9\s/-]{2,36}?)(?=\s+(?:TU|FROM|NGAY|GIAI\s*DOAN|\d{1,2}[/.]\d{1,2})|$)/.exec(folded);
        if (explicitRoom) {
          const cand = normalizeStopSaleMatcher(explicitRoom[1]);
          if (cand && !/^(?:TOAN\s*(?:BO|KHACH\s*SAN|KS|RESORT)|ALL|TAT\s*CA|PHONG|KHACH\s*SAN|CHUONG\s*TRINH)$/.test(cand)) {
            roomTypeScope = 'room_specific';
            roomPatterns.push(cand);
          }
        }
      }
      const uniquePatterns = [...new Set(roomPatterns.filter(Boolean))];
      const scope = uniquePatterns.length ? 'room' : (programId ? 'program' : defaultScope);
      for (const sp of spans) {
        out.push({
          hotelId: String(hotelId || ''),
          programId: String(programId || ''),
          scope,
          roomTypeScope,
          roomPatterns: uniquePatterns,
          fromDate: sp.from,
          toDate: sp.to,
          rawText: trimmed,
          reason: 'Dừng bán (Stop Sale) theo thông báo KS'
        });
      }
    }
  }
  return out;
}

export function extractStopSalesFromDetail(detail = null, program = null) {
  const out = [];
  const seen = new Set();
  const pushRule = (rule) => {
    if (!rule || typeof rule !== 'object' || !rule.fromDate || !rule.toDate) return;
    const patterns = Array.isArray(rule.roomPatterns)
      ? rule.roomPatterns.map(normalizeStopSaleMatcher).filter(Boolean)
      : (rule.roomMatcher ? [normalizeStopSaleMatcher(rule.roomMatcher)].filter(Boolean) : []);
    const scope = rule.scope || (patterns.length || rule.roomTypeScope === 'villa' ? 'room' : (rule.programId ? 'program' : 'hotel'));
    const roomTypeScope = rule.roomTypeScope || (patterns.some((p) => p.includes('villa') || p.includes('biet thu')) && patterns.every((p) => p === 'villa' || p === 'biet thu') ? 'villa' : (patterns.length ? 'room_specific' : 'all'));
    const normalized = {
      hotelId: String(rule.hotelId || detail?.id || detail?.gid || ''),
      programId: String(rule.programId || ''),
      scope,
      roomTypeScope,
      roomPatterns: [...new Set(patterns)],
      fromDate: String(rule.fromDate).slice(0, 10),
      toDate: String(rule.toDate).slice(0, 10),
      rawText: String(rule.rawText || rule.reason || 'Dừng bán (Stop Sale)').trim(),
      reason: String(rule.reason || 'Dừng bán (Stop Sale) theo thông báo KS').trim()
    };
    const key = `${normalized.programId}|${normalized.scope}|${normalized.roomTypeScope}|${normalized.roomPatterns.join(',')}|${normalized.fromDate}..${normalized.toDate}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(normalized);
  };

  for (const ss of (Array.isArray(detail?.stopSales) ? detail.stopSales : [])) pushRule(ss);
  for (const ss of (Array.isArray(program?.stopSales) ? program.stopSales : [])) {
    pushRule({ ...ss, programId: ss?.programId ?? program?.id ?? '' });
  }

  const stayWindows = extractExplicitWindows(String(detail?.stayPeriod || ''));
  const hotelId = String(detail?.id || detail?.gid || '');
  const hotelLines = [
    ...(Array.isArray(detail?.notes) ? detail.notes : []),
    ...(Array.isArray(detail?.inventory) ? detail.inventory : [])
  ];
  for (const ss of parseFreeTextStopSalesLines(hotelLines, { hotelId, programId: '', stayWindows, defaultScope: 'hotel' })) {
    pushRule(ss);
  }
  if (program && typeof program === 'object') {
    const pYears = extractYearsFromText(String(program.title || program.label || ''));
    const pDefYear = pYears.length === 1 ? pYears[0] : null;
    const pLines = [
      ...(Array.isArray(program.inventory) ? program.inventory : []),
      ...(Array.isArray(program.notes) ? program.notes : []),
      ...(Array.isArray(program.conditions) ? program.conditions : [])
    ];
    for (const ss of parseFreeTextStopSalesLines(pLines, { hotelId, programId: String(program.id || ''), defaultYear: pDefYear, stayWindows, defaultScope: 'program' })) {
      pushRule(ss);
    }
  }
  return out;
}

function stopSaleMatchesRoom(ss, roomName = '', programId = '') {
  if (!ss) return false;
  if (ss.programId && programId && String(ss.programId) !== String(programId)) return false;
  if (ss.scope === 'hotel' || ss.scope === 'program') return true;
  const normRoom = normalizeStopSaleMatcher(roomName);
  const isVilla = isVillaRoom(roomName);
  if (ss.roomTypeScope === 'villa') {
    return isVilla;
  }
  const patterns = Array.isArray(ss.roomPatterns) ? ss.roomPatterns : [];
  if (!patterns.length) return true;
  if (!normRoom) return false;
  return patterns.some((pat) => {
    const p = normalizeStopSaleMatcher(pat);
    if (!p) return false;
    if ((p === 'villa' || p === 'biet thu') && isVilla) return true;
    return normRoom === p || normRoom.includes(p) || p.includes(normRoom);
  });
}

export function evaluateStopSaleForStay({
  detail = null,
  program = null,
  roomRow = null,
  roomName = '',
  fromDate = '',
  toDate = '',
  nights = null,
  stopSales = null
} = {}) {
  const effRoomName = String(roomName || roomRow?.room || '').trim();
  const effProgramId = String(program?.id || '').trim();
  let stayNights = Array.isArray(nights) && nights.length ? nights : [];
  if (!stayNights.length && fromDate && toDate) {
    const t0 = stamp(fromDate);
    const t1 = stamp(toDate);
    if (t0 !== null && t1 !== null && t1 > t0) {
      const count = Math.round((t1 - t0) / DAY);
      if (integer(count, 1, 31)) {
        stayNights = Array.from({ length: count }, (_, i) => iso(t0 + i * DAY));
      }
    }
  }
  if (!stayNights.length) {
    return { blocked: false, stopSaleBlocked: false, stopSaleStatus: 'CLEAR', stopSaleNights: [], stopSaleReason: '', matchedRules: [] };
  }

  const rules = [
    ...(Array.isArray(stopSales) ? stopSales : []),
    ...extractStopSalesFromDetail(detail, program)
  ];

  // Also inspect cell-level STOP_SELL on roomRow.rates (skip conditional promo columns like ">=5 rooms Không áp dụng")
  for (const r of (Array.isArray(roomRow?.rates) ? roomRow.rates : [])) {
    if (!r || (r.stopSell !== true && r.cellStatus !== 'STOP_SELL')) continue;
    if (normalizeConditionObj(r).hasCondition) continue;
    if (/\bKHONG\s*AP\s*DUNG\b/.test(normFold(r.displayText ?? r.text ?? ''))) continue;
    const periods = Array.isArray(r.period?.periods) && r.period.periods.length
      ? r.period.periods
      : parseFlexibleDateSpans(r.colLabel || '', { stayWindows: extractExplicitWindows(String(detail?.stayPeriod || '')) });
    for (const sp of periods) {
      if (!sp || !sp.from || !sp.to) continue;
      rules.push({
        hotelId: String(detail?.id || detail?.gid || ''),
        programId: effProgramId,
        scope: 'room',
        roomTypeScope: isVillaRoom(effRoomName) ? 'villa' : 'room_specific',
        roomPatterns: [normalizeStopSaleMatcher(effRoomName)].filter(Boolean),
        fromDate: sp.from,
        toDate: sp.to,
        rawText: `${effRoomName}: ${r.displayText || 'Stop Sale'}`.trim(),
        reason: 'Dừng bán (Stop Sale) theo bảng giá KS'
      });
    }
  }

  const hitNightSet = new Set();
  const matchedRules = [];
  const reasons = [];

  for (const ss of rules) {
    if (!stopSaleMatchesRoom(ss, effRoomName, effProgramId)) continue;
    const tFrom = stamp(ss.fromDate);
    const tTo = stamp(ss.toDate);
    if (tFrom === null || tTo === null || tTo < tFrom) continue;
    const ruleHits = stayNights.filter((d) => {
      const td = stamp(d);
      return td !== null && td >= tFrom && td <= tTo;
    });
    if (ruleHits.length) {
      for (const h of ruleHits) hitNightSet.add(h);
      matchedRules.push(ss);
      const rTxt = String(ss.rawText || ss.reason || '').trim();
      if (rTxt && !reasons.includes(rTxt)) reasons.push(rTxt);
    }
  }

  const stopSaleNights = [...hitNightSet].sort();
  const blockedFlag = stopSaleNights.length > 0;
  return {
    blocked: blockedFlag,
    stopSaleBlocked: blockedFlag,
    stopSaleStatus: blockedFlag ? 'BLOCKED' : 'CLEAR',
    stopSaleNights,
    stopSaleReason: reasons.join('; '),
    matchedRules
  };
}

export function evaluateFitRoomLimit({ program = null, rooms = 1, segment = 'FIT' } = {}) {
  const safeRooms = Math.max(1, Math.floor(Number(rooms) || 1));
  const progSeg = String(program?.segment || segment || 'FIT').trim().toUpperCase();
  if (progSeg === 'GIT') {
    return { exceeded: false, status: 'OK', fitMaxRooms: null, gitMinRooms: null, message: '' };
  }
  const progTitle = String(program?.title || program?.label || '');
  if (/\b(?:GIT|DOAN\s*TU\s*\d|GROUP\s*RATE)\b/.test(normFold(progTitle)) && !/\bFIT\b/.test(normFold(progTitle))) {
    return { exceeded: false, status: 'OK', fitMaxRooms: null, gitMinRooms: null, message: '' };
  }

  let fitMaxRooms = null;
  if (Number.isInteger(Number(program?.maxFitRooms)) && Number(program.maxFitRooms) >= 1) {
    fitMaxRooms = Number(program.maxFitRooms);
  } else if (Number.isInteger(Number(program?.fitMaxRooms)) && Number(program.fitMaxRooms) >= 1) {
    fitMaxRooms = Number(program.fitMaxRooms);
  } else if (Number.isInteger(Number(program?.maxRooms)) && Number(program.maxRooms) >= 1 && Number(program.maxRooms) < 30) {
    fitMaxRooms = Number(program.maxRooms);
  } else {
    const policyTexts = [
      progTitle,
      ...(Array.isArray(program?.conditions) ? program.conditions : []).map((x) => (typeof x === 'string' ? x : x?.text || '')),
      ...(Array.isArray(program?.notes) ? program.notes : []).map((x) => (typeof x === 'string' ? x : x?.text || ''))
    ];
    for (const raw of policyTexts) {
      const f = normFold(raw);
      if (!f) continue;
      const mMax = /FIT[^.\n;]{0,36}?(?:TOI\s*DA|<=|DUOI|<)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)\b/.exec(f);
      if (mMax) {
        const n = Number(mMax[1]);
        const isStrictLess = /(?:DUOI|<)/.test(mMax[0]);
        if (n >= 2 && n <= 29) { fitMaxRooms = isStrictLess ? n - 1 : n; break; }
      }
      const mGit = /(?:TU|>=)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)[^.\n;]{0,40}?(?:GIT|DOAN|GROUP)\b/.exec(f);
      if (mGit) {
        const n = Number(mGit[1]);
        if (n >= 2 && n <= 30) { fitMaxRooms = n - 1; break; }
      }
    }
  }
  const effectiveMaxFit = fitMaxRooms !== null ? fitMaxRooms : 8;
  const gitMinRooms = effectiveMaxFit + 1;
  if (safeRooms >= gitMinRooms) {
    return {
      exceeded: true,
      status: 'FIT_LIMIT_EXCEEDED',
      fitMaxRooms: effectiveMaxFit,
      gitMinRooms,
      message: `Đơn từ ${gitMinRooms} phòng trở lên vượt giới hạn FIT của chương trình (tối đa ${effectiveMaxFit} phòng, từ ${gitMinRooms} phòng áp dụng chính sách đoàn GIT) — không thể chốt giá FIT tự động, vui lòng liên hệ Sales báo giá đoàn.`
    };
  }
  return {
    exceeded: false,
    status: 'OK',
    fitMaxRooms: effectiveMaxFit,
    gitMinRooms,
    message: ''
  };
}

export function isMismatchedBranchProgram(hotel, programTitle = '') {
  if (!hotel || typeof hotel !== 'object') return false;
  const hotelHay = normFold([hotel.hotelName, hotel.fullHotelName, hotel.tabName, hotel.id].filter(Boolean).join(' '));
  const progHay = normFold(programTitle || '');
  if (!hotelHay || !progHay) return false;
  // Strict property-branch separation (e.g., The Empyrean Nha Trang vs The Empyrean Cam Ranh)
  const branchPairs = [
    [/\bNHA\s*TRANG\b/, /\bCAM\s*RANH\b/],
    [/\bSA\s*PA\b|\bSAPA\b/, /\bHUE\b/],
    [/\bPHU\s*QUOC\b/, /\bNHA\s*TRANG\b/]
  ];
  for (const [rxA, rxB] of branchPairs) {
    if (rxA.test(hotelHay) && !rxB.test(hotelHay) && rxB.test(progHay) && !rxA.test(progHay)) return true;
    if (rxB.test(hotelHay) && !rxA.test(hotelHay) && rxA.test(progHay) && !rxB.test(progHay)) return true;
  }
  return false;
}

function isBlockingSpecialRateCell(rate) {
  if (!rate || typeof rate !== 'object') return false;
  if (integer(rate.amount, 250000, limit) && rate.stopSell !== true && rate.cellStatus !== 'STOP_SELL') return false;
  if (rate.stopSell === true || rate.cellStatus === 'STOP_SELL' || rate.cellStatus === 'CASE_BY_CASE') return true;
  const txt = normFold(rate.displayText ?? rate.text ?? '');
  if (/\b(?:CASE\s*BY\s*CASE|AP\s*GIA\s*HOP\s*DONG|THEO\s*GIA\s*HOP\s*DONG|GIA\s*HOP\s*DONG|STOP\s*SELL|DUNG\s*BAN|NGUNG\s*BAN|LIEN\s*HE\s*SALES?|CHECK\s*SALES?|THEO\s*THONG\s*BAO)\b/.test(txt)) {
    return true;
  }
  if (rate.cellStatus === 'NOT_APPLICABLE' && (txt || /\b(?:LE|TET|HOLIDAY|31\/12|24\/12|GIAO\s*THUA|NOEL)\b/.test(normFold(rate.colLabel || '')))) {
    return true;
  }
  return false;
}

function detectStrictProgramYear(programTitle, progOwnWins, progCondWins, allInputRates) {
  const progYears = extractYearsFromText(programTitle);
  if (progYears.length !== 1) return null;
  const y = progYears[0];
  const hasOtherYearInWins = (wins) => (wins || []).some((w) => {
    if (!w?.from || !w?.to) return false;
    const yA = Number(String(w.from).slice(0, 4));
    const yB = Number(String(w.to).slice(0, 4));
    return yA !== y || yB !== y;
  });
  if (hasOtherYearInWins(progOwnWins) || hasOtherYearInWins(progCondWins)) return null;
  for (const r of (allInputRates || [])) {
    if (!r) continue;
    const { positiveText } = splitSemanticBlackoutsAndPositiveText(r.colLabel || '');
    const lblYears = extractYearsFromText(positiveText);
    if (lblYears.some(ly => ly !== y)) return null;
    for (const sp of (r.period?.periods || [])) {
      const ab = span(sp);
      if (!ab) continue;
      const yA = Number(String(sp.from).slice(0, 4));
      const yB = Number(String(sp.to).slice(0, 4));
      const lenDays = Math.round((ab[1] - ab[0]) / DAY) + 1;
      // Allow legitimate short cross-year winter promo spans (<= 185 days, e.g. Nov 2026 - Feb 2027),
      // but reject multi-year hotel prelude leaks (>= 366 days)
      if ((yA === y && yB === y + 1 && lenDays <= 185) || (yA === y - 1 && yB === y && lenDays <= 185)) {
        return null;
      }
    }
  }
  return y;
}

function normalizeConditionObj(rate) {
  if (rate?.condition && typeof rate.condition === 'object') {
    const c = rate.condition;
    const hasRoom = c.minRooms != null || c.maxRooms != null;
    const hasLead = c.minLeadDays != null || c.maxLeadDays != null;
    if (hasRoom || hasLead) {
      return {
        minRooms: c.minRooms ?? null,
        maxRooms: c.maxRooms ?? null,
        minLeadDays: c.minLeadDays ?? null,
        maxLeadDays: c.maxLeadDays ?? null,
        mode: c.mode === 'OR' ? 'OR' : 'AND',
        hasCondition: true
      };
    }
  }
  return parseRateColumnCondition(rate?.colLabel || '');
}

export function matchesRateColumnCondition(cond, { rooms = 1, leadDays = 0 } = {}) {
  if (!cond || !cond.hasCondition) return true;
  const hasRoom = cond.minRooms !== null || cond.maxRooms !== null;
  const hasLead = cond.minLeadDays !== null || cond.maxLeadDays !== null;
  const roomOk = !hasRoom
    ? null
    : ((cond.minRooms === null || rooms >= cond.minRooms) && (cond.maxRooms === null || rooms <= cond.maxRooms));
  const leadOk = !hasLead
    ? null
    : (Number.isFinite(leadDays)
      && (cond.minLeadDays === null || leadDays >= cond.minLeadDays)
      && (cond.maxLeadDays === null || leadDays <= cond.maxLeadDays));
  if (hasRoom && hasLead) {
    return cond.mode === 'OR' ? Boolean(roomOk || leadOk) : Boolean(roomOk && leadOk);
  }
  if (hasRoom) return Boolean(roomOk);
  return Boolean(leadOk);
}

function isStandardBaselineCondition(cond) {
  if (!cond || !cond.hasCondition) return true;
  return (cond.minRooms === null || cond.minRooms <= 1) && (cond.minLeadDays === null || cond.minLeadDays <= 0);
}

function computeConditionSpecificity(cond) {
  if (!cond || !cond.hasCondition) return 0;
  let score = 0;
  if (cond.minLeadDays !== null || cond.maxLeadDays !== null) score += 2;
  if (cond.minRooms !== null && cond.minRooms > 1) score += 2;
  if (cond.maxRooms !== null) score += 1;
  return score;
}

function extractExplicitWindows(text) {
  const { positiveText } = splitSemanticBlackoutsAndPositiveText(text);
  return parseFlexibleDateSpans(positiveText).map(sp => ({ from: sp.from, to: sp.to }));
}

function extractProgramSemanticBlackouts(program, programTitle = '', stayPeriodText = '', blackoutText = '', fallbackProgYear = null, stayWindows = null) {
  const out = [];
  const seen = new Set();
  const addAll = (arr) => {
    for (const sp of (arr || [])) {
      if (!sp?.from || !sp?.to || sp.conflict) continue;
      const k = `${sp.from}..${sp.to}`;
      if (!seen.has(k)) { seen.add(k); out.push({ from: sp.from, to: sp.to, conflict: false }); }
    }
  };
  if (Array.isArray(program?.blackouts)) addAll(program.blackouts);
  addAll(extractSemanticBlackouts(programTitle, { fallbackYear: fallbackProgYear, stayWindows, strictProgramScope: false }));
  addAll(extractSemanticBlackouts(stayPeriodText, { fallbackYear: fallbackProgYear, stayWindows, strictProgramScope: false }));
  if (blackoutText) {
    const direct = extractSemanticBlackouts(blackoutText, { fallbackYear: fallbackProgYear, stayWindows, strictProgramScope: false });
    addAll(direct.length ? direct : parseFlexibleDateSpans(blackoutText, { fallbackYear: fallbackProgYear, stayWindows }));
  }
  if (program && typeof program === 'object') {
    if (program.label && program.label !== programTitle) {
      addAll(extractSemanticBlackouts(program.label, { fallbackYear: fallbackProgYear, stayWindows, strictProgramScope: false }));
    }
    for (const item of (program.conditions || [])) {
      const t = typeof item === 'string' ? item : item?.text;
      if (t) addAll(extractSemanticBlackouts(t, { fallbackYear: fallbackProgYear, stayWindows, strictProgramScope: true }));
    }
    for (const item of (program.notes || [])) {
      const t = typeof item === 'string' ? item : item?.text;
      if (t) addAll(extractSemanticBlackouts(t, { fallbackYear: fallbackProgYear, stayWindows, strictProgramScope: true }));
    }
  }
  return out;
}

const DEDICATED_HOLIDAY_COL_RE = /\b(?:CAC\s*NGAY\s*LE|NGAY\s*LE|LE[\s/&-]*TET|GIA\s*LE|HOLIDAYS?|FESTIVE|PEAK\s*HOLIDAY)\b/;
const EXCLUDE_HOLIDAY_COL_RE = /\b(?:TRU|NGOAI\s*TRU|LOAI\s*TRU|EXCEPT|EXCLUDING)\s+(?:CAC\s+)?(?:NGAY\s*)?(?:LE[\s/&-]*TET|LE|HOLIDAYS?)\b/;

function isDedicatedHolidayLabel(rawLabel) {
  const n = normFold(rawLabel || '');
  return Boolean(n) && DEDICATED_HOLIDAY_COL_RE.test(n) && !EXCLUDE_HOLIDAY_COL_RE.test(n);
}

function isHolidayExcludedLabel(rawLabel) {
  const n = normFold(rawLabel || '');
  return Boolean(n) && EXCLUDE_HOLIDAY_COL_RE.test(n);
}

function applySiblingHolidayBlackoutsToPrepared(preparedList) {
  if (!Array.isArray(preparedList) || preparedList.length < 2) return preparedList;
  const siblingHolidaySpans = [];
  const seenHol = new Set();
  for (const item of preparedList) {
    const lbl = item?.r?.colLabel ?? item?.colLabel ?? '';
    if (!isDedicatedHolidayLabel(lbl)) continue;
    const periods = Array.isArray(item?.period?.periods) ? item.period.periods : [];
    for (const sp of periods) {
      if (!sp?.from || !sp?.to || sp.conflict) continue;
      const k = `${sp.from}..${sp.to}`;
      if (!seenHol.has(k)) {
        seenHol.add(k);
        siblingHolidaySpans.push({ from: sp.from, to: sp.to, conflict: false });
      }
    }
  }
  if (!siblingHolidaySpans.length) return preparedList;
  return preparedList.map((item) => {
    const lbl = item?.r?.colLabel ?? item?.colLabel ?? '';
    if (!isHolidayExcludedLabel(lbl) || !item?.period) return item;
    const curBo = Array.isArray(item.period.blackouts) ? item.period.blackouts : [];
    const existBo = new Set(curBo.map((x) => `${x.from}..${x.to}`));
    const nextBo = [...curBo];
    let added = false;
    for (const hs of siblingHolidaySpans) {
      const k = `${hs.from}..${hs.to}`;
      if (!existBo.has(k)) {
        existBo.add(k);
        nextBo.push({ ...hs });
        added = true;
      }
    }
    return added ? { ...item, period: { ...item.period, blackouts: nextBo } } : item;
  });
}

function resolveRatePeriodWithFallback(rate, fallbackProgYear, stayWindows = null, extraBlackouts = [], opts = {}) {
  const base = rate?.period && typeof rate.period === 'object'
    ? rate.period
    : { periods: [], blackouts: [], days: '', weekdayCodes: [] };
  const rawLbl = normalizeViDateText(rate?.colLabel || '');
  const lblNorm = normFold(rawLbl);
  const isDedicatedHolidayCol = isDedicatedHolidayLabel(lblNorm);

  const clampYear = Boolean(opts?.clampToProgramYear && fallbackProgYear);
  const effStayWindows = filterStayWindowsForProgramYear(stayWindows, fallbackProgYear, clampYear);
  const { blackouts: colBlackouts, positiveText } = rawLbl
    ? splitSemanticBlackoutsAndPositiveText(rawLbl, { fallbackYear: fallbackProgYear, stayWindows: effStayWindows })
    : { blackouts: [], positiveText: '' };

  const mergedBlackouts = [];
  const seenBo = new Set();
  for (const bo of [...(Array.isArray(base.blackouts) ? base.blackouts : []), ...colBlackouts, ...(isDedicatedHolidayCol ? [] : (extraBlackouts || []))]) {
    if (!bo?.from || !bo?.to || bo.conflict) continue;
    const k = `${bo.from}..${bo.to}`;
    if (!seenBo.has(k)) {
      seenBo.add(k);
      mergedBlackouts.push({ from: bo.from, to: bo.to, conflict: false });
    }
  }

  let weekdayCodes = Array.isArray(base.weekdayCodes) ? [...base.weekdayCodes] : [];
  let days = base.days || '';
  if (rawLbl) {
    const dayTag = classifyDayDescriptorTag(rawLbl);
    const corruptedSingleSun = weekdayCodes.length === 1 && weekdayCodes[0] === 0 && dayTag && dayTag.codes.length > 1;
    if ((!weekdayCodes.length || corruptedSingleSun) && dayTag) {
      days = dayTag.kind;
      weekdayCodes = [...dayTag.codes];
    } else if (!weekdayCodes.length) {
      if (/\b(?:THU\s*SAU|THU\s*6)\b/.test(lblNorm) && !/\b(?:THU\s*BAY|THU\s*7)\b/.test(lblNorm)) {
        days = 'friday';
        weekdayCodes = [5];
      } else if (/\b(?:THU\s*BAY|THU\s*7)\b/.test(lblNorm) && !/\b(?:THU\s*SAU|THU\s*6)\b/.test(lblNorm)) {
        days = 'saturday';
        weekdayCodes = [6];
      }
    }
  }

  const basePeriods = Array.isArray(base.periods) ? base.periods : [];
  // Self-heal when base.periods is empty OR colLabel contains 2-digit year dates (dd.mm.yy) that legacy sync missed
  // OR base.periods erroneously included a blackout span OR 2026 prelude metadata clipped a 2027 rate/program
  const hasTwoDigitYearInLabel = /(?<!\d)\d{1,2}[/.]\d{1,2}[/.](?:2[4-9]|3\d)(?!\d)/.test(rawLbl);
  const basePollutedByBlackout = colBlackouts.length > 0 && basePeriods.some(bp => colBlackouts.some(bo => bp.from === bo.from && bp.to === bo.to));
  const colExplicitYears = extractYearsFromText(positiveText);
  const maxColYear = colExplicitYears.length ? Math.max(...colExplicitYears) : 0;
  const hasFutureYearMissingInBase = maxColYear >= 2027 && (!basePeriods.length || !basePeriods.some(bp => bp?.to && Number(String(bp.to).slice(0, 4)) >= maxColYear));
  const baseStuckInPriorYearForProg = Boolean(
    fallbackProgYear && fallbackProgYear >= 2027
    && basePeriods.length > 0
    && basePeriods.every(bp => bp?.to && bp.to < `${fallbackProgYear}-01-01`)
    && !colExplicitYears.some(y => y < fallbackProgYear)
  );
  const inferredFromLabel = positiveText
    ? parseFlexibleDateSpans(positiveText, { fallbackYear: fallbackProgYear, stayWindows: effStayWindows })
    : [];
  const baseClippedBeforeStayWin = Boolean(
    effStayWindows.length > 0
    && basePeriods.length > 0
    && !colExplicitYears.length
    && !inferredFromLabel.length
    && effStayWindows.some(w => {
      const wYear = Number(String(w?.to || '').slice(0, 4));
      return wYear >= 2027 && basePeriods.every(bp => bp?.to && Number(String(bp.to).slice(0, 4)) < wYear);
    })
  );
  // Dedicated holiday column with NO explicit dates in header MUST NEVER inherit a full-year (>= 180 day) span!
  const holidayHasCorruptBroadBase = Boolean(
    isDedicatedHolidayCol
    && !inferredFromLabel.length
    && basePeriods.length > 0
    && basePeriods.every((bp) => {
      const ab = span(bp);
      return ab && Math.round((ab[1] - ab[0]) / DAY) + 1 >= 180;
    })
  );

  let resolvedPeriods = basePeriods;
  if (holidayHasCorruptBroadBase) {
    resolvedPeriods = [];
  } else if (!basePeriods.length || hasTwoDigitYearInLabel || basePollutedByBlackout || hasFutureYearMissingInBase || baseStuckInPriorYearForProg || baseClippedBeforeStayWin) {
    if (inferredFromLabel.length) {
      resolvedPeriods = inferredFromLabel;
    } else if (isDedicatedHolidayCol) {
      resolvedPeriods = [];
    } else if (effStayWindows.length) {
      resolvedPeriods = effStayWindows.map(w => ({ from: w.from, to: w.to, conflict: false }));
    } else if (baseStuckInPriorYearForProg && fallbackProgYear) {
      resolvedPeriods = [{ from: `${fallbackProgYear}-01-01`, to: `${fallbackProgYear}-12-31`, conflict: false }];
    }
  }

  if (clampYear && resolvedPeriods.length) {
    const clamped = filterStayWindowsForProgramYear(resolvedPeriods, fallbackProgYear, true);
    if (clamped.length) resolvedPeriods = clamped;
    else if (!colExplicitYears.some(y => y !== fallbackProgYear)) resolvedPeriods = [];
  }

  return {
    ...base,
    days,
    weekdayCodes,
    periods: resolvedPeriods,
    blackouts: mergedBlackouts
  };
}

export function classifyProgramAllotmentNeed(programTitle = '', programKind = '') {
  const k = String(programKind || '').trim().toLowerCase();
  if (['commit', 'voucher', 'promotion', 'promo', 'ctkm', 'top_account'].includes(k)) return true;
  const t = normFold(programTitle);
  if (!t) return false;
  return /\b(?:CTKM|PROMOTION|PROMO|KHUYEN\s*MAI|COMMIT(?:\s*202\d)?|VOUCHER|TOP[\s-]*(?:ACCOUNT|ACC)|FLASH\s*SALE|UU\s*DAI\s*DAC\s*BIET)\b/.test(t);
}

export const ANGSANA_PROGRAM_TITLE_2027 = 'Hợp đồng 2027 — Angsana Hồ Tràm';
export const DHAWA_PROGRAM_TITLE_2027 = 'Hợp đồng 2027 — Dhawa Hồ Tràm';

function isAngsanaDhawaHotel(hotel) {
  if (!hotel || typeof hotel !== 'object') return false;
  if (String(hotel.gid || '').trim() === '876259639') return true;
  const hay = normFold([hotel.hotelName, hotel.fullHotelName, hotel.tabName, hotel.id].filter(Boolean).join(' '));
  return /\bANGSANA\b/.test(hay) && /\bDHAWA\b/.test(hay);
}

function parseMirrorCellMoney(cell) {
  if (!cell) return null;
  if (Number.isSafeInteger(cell.n) && cell.n >= 150000 && cell.n <= limit) return cell.n;
  const raw = String(cell.t ?? cell.text ?? '').trim();
  if (!raw) return null;
  // Reject date strings before parsing money
  if (/^\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?$/.test(raw)) return null;
  const cleanM = raw.replace(/\s*(?:vnđ|vnd|đ|d)\s*$/i, '').trim();
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleanM) || /^\d{6,9}$/.test(cleanM)) {
    const n = Number(cleanM.replace(/[.,]/g, ''));
    if (Number.isSafeInteger(n) && n >= 150000 && n <= limit) return n;
  }
  return null;
}

function inferProgramKindFromTitle(title) {
  const n = normFold(title);
  if (/\bVOUCHER\b/.test(n)) return 'voucher';
  if (/\bCOMMIT(?:MENT)?\b/.test(n)) return 'commit';
  if (/\bTOP[\s-]*(?:ACC|ACCOUNT)\b/.test(n)) return 'top_account';
  if (/\b(?:PROMO|PROMOTION|CTKM|UU DAI|KHUYEN MAI)\b/.test(n)) return 'promo';
  if (/\b(?:COMBO|PACKAGE|GOI PHONG)\b/.test(n)) return 'package';
  return 'contract';
}

function extractMirrorBlocks(hotel) {
  if (hotel?.sheetMirror?.mv === 2 && Array.isArray(hotel.sheetMirror.blocks)) {
    return hotel.sheetMirror.blocks;
  }
  if (Array.isArray(hotel?.sheetMirror)) return hotel.sheetMirror;
  return [];
}

function buildProgramPriceTableFromMirrorTable(tblBlk, progTitle, fallbackYear, stayWindows) {
  const rawRows = Array.isArray(tblBlk?.rows) ? tblBlk.rows : [];
  if (rawRows.length < 2) return null;

  // Build logical 2D grid resolving colspan & rowspan
  const grid = [];
  let maxCols = 0;
  for (let r = 0; r < rawRows.length; r++) {
    if (!grid[r]) grid[r] = [];
    let colCursor = 0;
    for (const cell of (rawRows[r] || [])) {
      while (grid[r][colCursor]) colCursor++;
      const cIdx = Number.isInteger(cell?.c) ? Math.max(colCursor, cell.c) : colCursor;
      const rs = Math.max(1, Number(cell?.rs || cell?.rowspan || 1) || 1);
      const cs = Math.max(1, Number(cell?.cs || cell?.colspan || 1) || 1);
      for (let dr = 0; dr < rs; dr++) {
        if (!grid[r + dr]) grid[r + dr] = [];
        for (let dc = 0; dc < cs; dc++) {
          grid[r + dr][cIdx + dc] = {
            cell,
            isOrigin: dr === 0 && dc === 0,
            isVertCont: dr > 0 && dc === 0
          };
        }
      }
      colCursor = cIdx + cs;
      if (colCursor > maxCols) maxCols = colCursor;
    }
  }
  if (maxCols < 2) return null;

  // Determine header rows (rows before first room-price row)
  let hr = Math.max(0, Number(tblBlk.hr ?? tblBlk.headerRows ?? 0) || 0);
  if (hr <= 0 || hr >= rawRows.length) {
    hr = 0;
    for (let r = 0; r < Math.min(4, grid.length); r++) {
      const hasPrice = (grid[r] || []).slice(1).some(slot => slot && parseMirrorCellMoney(slot.cell) !== null);
      if (hasPrice) break;
      hr = r + 1;
    }
  }
  if (hr <= 0 || hr >= grid.length) return null;

  // Build per-column headers
  const colHeaders = [];
  for (let c = 0; c < maxCols; c++) {
    const parts = [];
    for (let r = 0; r < hr; r++) {
      const txt = String(grid[r]?.[c]?.cell?.t ?? grid[r]?.[c]?.cell?.text ?? '').trim();
      if (txt && !parts.includes(txt)) parts.push(txt);
    }
    colHeaders.push(parts.join(' · '));
  }

  let occCol = -1;
  let dayCol = -1;
  const rateCols = [];
  for (let c = 1; c < maxCols; c++) {
    const hNorm = normFold(colHeaders[c]);
    if (!hNorm) continue;
    if (/^(?:SO KHACH|SO NGUOI|SUC CHUA|GUESTS?)\b/.test(hNorm)) {
      occCol = c;
      continue;
    }
    if (/^(?:NGAY O|LOAI NGAY|DAY)\b/.test(hNorm)) {
      dayCol = c;
      continue;
    }
    if (/^(?:LOAI GIUONG|GIUONG|HUONG|VIEW|DIEN TICH|M2|GHI CHU|MO TA|DIEU KIEN)\b/.test(hNorm)) continue;
    if (isSurchargeColumn(colHeaders[c], null)) continue;
    rateCols.push({ c, label: colHeaders[c] });
  }
  if (!rateCols.length) return null;

  const effStayWins = filterStayWindowsForProgramYear(stayWindows, fallbackYear);
  const rawOutRows = [];
  let lastRoomName = '';
  for (let r = hr; r < grid.length; r++) {
    const rowSlots = grid[r] || [];
    const firstCell = rowSlots[0]?.cell;
    if (firstCell?.isGroupRow === 1) continue;
    const roomTxt = String(firstCell?.t ?? firstCell?.text ?? '').trim();
    const effRoom = roomTxt || (rowSlots[0]?.isVertCont ? lastRoomName : '');
    if (roomTxt) lastRoomName = roomTxt;
    if (!effRoom || isNonRoomRowName(effRoom)) continue;

    const occTxt = occCol >= 0 ? String(rowSlots[occCol]?.cell?.t ?? rowSlots[occCol]?.cell?.text ?? '').trim() : '';
    const dayTxt = dayCol >= 0 ? String(rowSlots[dayCol]?.cell?.t ?? rowSlots[dayCol]?.cell?.text ?? '').trim() : '';
    const dayTag = dayTxt ? classifyDayDescriptorTag(dayTxt) : null;
    const villa = /\b(?:villa|biệt\s*thự|biet\s*thu|pool\s*villa)\b/iu.test(effRoom);
    const unit = villa ? 'VND/villa/night' : 'VND/room/night';

    const rates = [];
    for (const rc of rateCols) {
      const slot = rowSlots[rc.c];
      if (!slot || (!slot.isOrigin && !slot.isVertCont)) continue;
      const amt = parseMirrorCellMoney(slot.cell);
      const rawCellTxt = String(slot.cell?.t ?? slot.cell?.text ?? '').trim();
      const baseLbl = dayTag && dayTag.label && !normFold(rc.label).includes(normFold(dayTag.label))
        ? `${rc.label} · ${dayTag.label}`
        : rc.label;
      const stayNightsRule = parseStayNightsRule(baseLbl);
      const isDedicatedHolLbl = isDedicatedHolidayLabel(baseLbl);
      if (amt === null) {
        const cellN = normFold(rawCellTxt);
        if (cellN && /\b(?:CASE\s*BY\s*CASE|AP\s*GIA\s*HOP\s*DONG|THEO\s*GIA\s*HOP\s*DONG|GIA\s*HOP\s*DONG|STOP\s*SELL|DUNG\s*BAN|KHONG\s*AP\s*DUNG|LIEN\s*HE)\b/.test(cellN)) {
          const specialStatus = /\bCASE\s*BY\s*CASE\b/.test(cellN)
            ? 'CASE_BY_CASE'
            : (/\b(?:STOP\s*SELL|DUNG\s*BAN)\b/.test(cellN) ? 'STOP_SELL' : 'NOT_APPLICABLE');
          const seedSpecial = {
            amount: null,
            unit,
            cellStatus: specialStatus,
            displayText: rawCellTxt,
            colLabel: baseLbl,
            stayNightsRule,
            period: dayTag
              ? { periods: [], blackouts: [], days: dayTag.kind, weekdayCodes: [...dayTag.codes] }
              : { periods: [], blackouts: [], days: '', weekdayCodes: [] }
          };
          const resolvedSpecialP = resolveRatePeriodWithFallback(seedSpecial, fallbackYear, effStayWins, [], { clampToProgramYear: Boolean(fallbackYear) });
          rates.push({ ...seedSpecial, period: resolvedSpecialP });
        }
        continue;
      }
      const seedRate = {
        amount: amt,
        unit,
        cellStatus: 'PRICE',
        colLabel: baseLbl,
        stayNightsRule,
        period: dayTag
          ? { periods: [], blackouts: [], days: dayTag.kind, weekdayCodes: [...dayTag.codes] }
          : { periods: [], blackouts: [], days: '', weekdayCodes: [] }
      };
      const resolvedP = resolveRatePeriodWithFallback(seedRate, fallbackYear, effStayWins, [], { clampToProgramYear: Boolean(fallbackYear) });
      if (!resolvedP.periods.length && fallbackYear && !isDedicatedHolLbl) {
        resolvedP.periods = [{ from: `${fallbackYear}-01-01`, to: `${fallbackYear}-12-31`, conflict: false }];
      }
      rates.push({ ...seedRate, period: resolvedP });
    }
    if (!rates.length) continue;
    const ratesWithHolidayBlackouts = applySiblingHolidayBlackoutsToPrepared(rates);
    rawOutRows.push({
      room: dayTag ? `${effRoom} · ${dayTag.label}` : effRoom,
      occupancy: occTxt || (defaultBedroomCountFromRoomName(effRoom) ? `${defaultBedroomCountFromRoomName(effRoom) * 2} NL` : '2 NL'),
      rates: ratesWithHolidayBlackouts
    });
  }
  if (!rawOutRows.length) return null;
  const merged = mergeSplitWeekdayRoomRows(rawOutRows);
  return { rows: merged };
}

function programHasPricedRows(prog) {
  if (!prog || isNonRoomProgram(prog)) return false;
  for (const tbl of (prog.prices || [])) {
    for (const row of (tbl?.rows || [])) {
      if (isNonRoomRowName(row?.room)) continue;
      if ((row?.rates || []).some(r => r && !isSurchargeColumn(r.colLabel, r) && integer(r.amount, 150000, limit))) {
        return true;
      }
    }
  }
  return false;
}

function classifyAngsanaDhawaTag(text, tables = []) {
  const hay = normFold(text || '');
  const hasAng = /\bANGSANA\b/.test(hay);
  const hasDha = /\bDHAWA\b/.test(hay);
  if (hasAng && !hasDha) return 'angsana';
  if (hasDha && !hasAng) return 'dhawa';
  const roomHay = normFold(
    (tables || []).flatMap(t => (t?.rows || []).map(r => r?.room || '')).join(' ')
  );
  if (/\bDHAWA\b|\bSUPERIOR\b|\bDELUXE\b|\bCLASSIC\b|\bCHIC\b/.test(roomHay) && !/\b(?:SUITE|VILLA|RESIDENCE|ANGSANA)\b/.test(roomHay)) {
    return 'dhawa';
  }
  if (/\b(?:ANGSANA|VILLA|SUITE|RESIDENCE)\b/.test(roomHay) && !/\bDHAWA\b/.test(roomHay)) {
    return 'angsana';
  }
  return null;
}

function extractProgramsFromMirrorForRecovery(hotel, hotelStayWins) {
  const blocks = extractMirrorBlocks(hotel);
  if (!blocks.length) return [];
  const recovered = [];
  let currentHeading = '';
  let currentTag = null;
  let inPolicySection = false;
  const isAngDha = isAngsanaDhawaHotel(hotel);

  for (const blk of blocks) {
    if (!blk || typeof blk !== 'object') continue;
    if (blk.type === 'program_banner' || blk.type === 'section_header') {
      const txt = String(blk.text || '').trim();
      const firstLineNorm = normFold(txt.split(/\r?\n/)[0] || '').replace(/^(?:(?:[IVX]+|\d+)[.)]\s*|PHAN\s+\d+\s*[:–—-]\s*)/, '').trim();
      const isPolicy = isPolicyHeadingProgram({ title: txt })
        || /^(?:BANG\s+GIA\s+(?:PHU\s+THU|CHINH\s+SACH\s+TRE\s+EM|TRE\s+EM|GIUONG\s+PHU|EXTRA\s*BED|BUA\s+AN|AN\s+UONG|AM\s+THUC|BUFFET|TIEC\s+TOI|GALA|SPA|XE\s+DUA\s+DON|DICH\s+VU)|BANG\s+GIA\s+LE[\s/&-]*TET\s*[-–—:]?\s*PHU\s+THU|GIOI\s+HAN\s+PHU\s+THU|BANG\s+GIOI\s+HAN\s+PHU\s+THU|GIA\s+BAO\s+GOM|BAO\s+GOM|QUYEN\s+LOI|PHU\s+THU|BANG\s+PHU\s+THU|CHINH\s+SACH|DIEU\s+KIEN|DIEU\s+KHOAN|HOAN\s+HUY|THONG\s+TIN\s+LUU\s+TRU|LUU\s+Y|GHI\s+CHU|TIEC\s+TOI|GALA|BUA\s+AN|TRE\s+EM|GIUONG\s+PHU|EXTRA\s*BED)\b/.test(firstLineNorm);
      if (isPolicy) {
        inPolicySection = true;
      } else if (txt) {
        inPolicySection = false;
        currentHeading = txt;
        if (isAngDha) {
          const tag = classifyAngsanaDhawaTag(txt);
          if (tag) currentTag = tag;
        }
      }
      continue;
    }
    if (blk.type !== 'table') continue;
    if (inPolicySection || blk.isRoomRateTable === false) continue;
    const firstColHdrNorm = normFold(String(blk.rows?.[0]?.[0]?.t ?? blk.rows?.[0]?.[0]?.text ?? ''));
    if (/^(?:DOI\s*TUONG|LOAI\s*PHU\s*THU|PHAM\s*VI)\b/.test(firstColHdrNorm)) continue;
    const hdrRowCells = (blk.rows?.[0] || []).slice(1).map(c => String(c?.t ?? c?.text ?? '').trim()).filter(Boolean);
    const inlineProgCell = hdrRowCells.find(txt => {
      const n = normFold(txt);
      return /\b(?:COMMIT(?:MENT)?|PROMO(?:TION)?|HOP\s*DONG|CONTRACT|VOUCHER|TOP\s*ACCOUNT)\b/.test(n)
        && !/^(?:SO\s*KHACH|SO\s*NGUOI|SUC\s*CHUA|PHU\s*THU|GIUONG\s*PHU)\b/.test(n);
    }) || '';
    const effectiveHeading = inlineProgCell
      ? inlineProgCell.split(/\r?\n/)[0].trim().slice(0, 120)
      : currentHeading;
    if (isNonRoomProgram({ title: effectiveHeading })) continue;
    if (isMismatchedBranchProgram(hotel, effectiveHeading)) continue;
    const headingYears = extractYearsFromText(effectiveHeading);
    const tblTextSample = (blk.rows || []).slice(0, 4).flatMap(rw => (rw || []).map(c => c?.t || '')).join(' ');
    const tblYears = extractYearsFromText(tblTextSample);
    const allYears = [...new Set([...headingYears, ...tblYears])];
    const has2027Plus = allYears.some(y => y >= 2027);
    const effNorm = normFold(effectiveHeading + ' ' + tblTextSample);
    const isCommitOrPromoBlock = /\b(?:COMMIT(?:MENT)?|PROMO(?:TION)?|KHUYEN\s*MAI|UU\s*DAI)\b/.test(effNorm);
    if (!has2027Plus && !isAngDha && !isCommitOrPromoBlock) continue;
    const fallbackYear = headingYears.length === 1
      ? headingYears[0]
      : (tblYears.length === 1 ? tblYears[0] : (allYears.length ? Math.max(...allYears) : 2026));
    const titleWins = extractExplicitWindows(effectiveHeading);
    const stayWins = titleWins.length ? titleWins : filterStayWindowsForProgramYear(hotelStayWins, fallbackYear, headingYears.length === 1);
    const parsedTbl = buildProgramPriceTableFromMirrorTable(blk, effectiveHeading || `Hợp đồng ${fallbackYear}`, fallbackYear, stayWins);
    if (!parsedTbl || !parsedTbl.rows.length) continue;

    const blockTag = isAngDha ? (currentTag || classifyAngsanaDhawaTag(effectiveHeading, [parsedTbl])) : null;
    const title = isAngDha && blockTag === 'angsana'
      ? ANGSANA_PROGRAM_TITLE_2027
      : (isAngDha && blockTag === 'dhawa'
        ? DHAWA_PROGRAM_TITLE_2027
        : (effectiveHeading || `Hợp đồng ${fallbackYear}`));

    // Merge consecutive tables belonging to the exact same recovered title/tag
    const existing = recovered.find(p => (blockTag && p._v68SplitTag === blockTag) || (!blockTag && normFold(p.title) === normFold(title)));
    if (existing) {
      existing.prices.push(parsedTbl);
    } else {
      recovered.push({
        id: blockTag ? `v68-${blockTag}-ho-tram-2027` : `v68-recovered-${recovered.length + 1}-${fallbackYear}`,
        title,
        kind: isAngDha ? 'contract' : inferProgramKindFromTitle(title),
        prices: [parsedTbl],
        includes: [],
        offers: [],
        children: [],
        surcharges: [],
        conditions: [],
        notes: [],
        reviewLocks: [],
        quoteMode: 'reference_only',
        _v68Recovered: true,
        ...(blockTag ? { _v68SplitTag: blockTag } : {})
      });
    }
  }
  return recovered;
}

const ROOM_TIER_CUE_RE = /\b(?:SUITE|DELUXE|SUPERIOR|STANDARD|CLASSIC|STUDIO|VILLA|VILLAS|BUNGALOW|RESIDENCE|PENTHOUSE|CLUB|EXECUTIVE|PREMIER|FAMILY|GRAND|JUNIOR|ROYAL|SIGNATURE|OCEAN|GARDEN|BEACHFRONT|LAGOON|POOL|MOUNTAIN|RIVER|CITY|SEA|CORNER|CONNECTING|PANORAMIC|LOFT|DUPLEX|CABANA|COTTAGE|CHALET|PAVILION|APARTMENT|CAN\s*HO|BIET\s*THU|PHONG\s*NGU|\d+\s*(?:BR|PN|BEDROOM|BEDROOMS))\b/;
const SURCHARGE_NON_ROOM_LABEL_RE = /\b(?:PHU\s*THU|SURCHARGE|LE[\s/&-]*TET|NGAY\s*LE|TET\s*DUONG|TET\s*AM|TET\s*NGUYEN|GIO\s*TO|GIAI\s*PHONG|QUOC\s*KHANH|GIANG\s*SINH|NOEL|GIAO\s*THUA|NAM\s*MOI|CAO\s*DIEM|DINH\s*DIEM|CUOI\s*TUAN|WEEKEND|PHAO\s*HOA|DIFF|GALA|TIEC\s*TOI|BUA\s*AN|TRE\s*EM|GIUONG\s*PHU|EXTRA\s*BED|TAT\s*CA|ALL\s*ROOMS?|MOI\s*HANG|TOAN\s*BO)\b/;
const ROOM_TIER_PREFIX_MOD_RE = /\b(?:SENIOR|GRAND|PREMIER|JUNIOR|ROYAL|EXECUTIVE|SUPER|FAMILY|PRESIDENTIAL|SIGNATURE|CLUB|CORNER|LUXURY|IMPERIAL)\s*$/;

function escapeRegExpStr(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitRoomScopeAlternatives(scopeRaw) {
  return String(scopeRaw || '')
    .split(/\s*(?:&|\/|,|\+|\bvà\b|\bva\b|\bor\b|\bhoặc\b|\bhoac\b)\s*/iu)
    .map(part => part
      .replace(/^(?:hạng\s*phòng|loại\s*phòng|phòng|áp\s*dụng\s*(?:cho|riêng)?|đối\s*với|riêng\s*(?:cho|hạng)?|cho\s*hạng|khoản\s*phụ\s*thu|đối\s*tượng|phạm\s*vi)\s*[:–—-]?\s*/iu, '')
      .trim())
    .filter(Boolean);
}

function matchesSurchargeRoomScope(roomScope, targetRoomName) {
  if (!roomScope || !targetRoomName) return true;
  const scopeFold = normFold(roomScope);
  if (!scopeFold || /\b(?:TAT\s*CA|ALL\s*(?:ROOMS?|CATEGORIES?)?|MOI\s*HANG|TOAN\s*BO|CHUNG)\b/.test(scopeFold)) return true;
  const targetKey = normalizeRoomKey(targetRoomName);
  const targetLoose = normalizeLooseRoomKey(targetRoomName);
  if (!targetKey) return true;
  const targetBr = defaultBedroomCountFromRoomName(targetRoomName);
  const alts = splitRoomScopeAlternatives(roomScope);
  if (!alts.length) return true;

  for (const alt of alts) {
    const altKey = normalizeRoomKey(alt);
    if (!altKey || altKey.length < 2) continue;
    const altBr = defaultBedroomCountFromRoomName(alt);
    if (altBr !== null && targetBr !== null && altBr !== targetBr) continue;
    if (targetKey === altKey) return true;
    const altLoose = normalizeLooseRoomKey(alt);
    if (altLoose && targetLoose === altLoose) return true;

    const wholeRe = new RegExp(`(?:^|\\s)${escapeRegExpStr(altKey)}(?:\\s|$)`);
    const matchInTarget = wholeRe.exec(targetKey);
    if (matchInTarget) {
      const altWords = altKey.split(' ').filter(Boolean);
      if (altWords.length === 1 && !/^(?:VILLA|BUNGALOW|SUITE|STUDIO|PENTHOUSE|RESIDENCE)$/.test(altWords[0])) {
        const before = targetKey.slice(0, matchInTarget.index).trim();
        if (ROOM_TIER_PREFIX_MOD_RE.test(before)) continue;
      }
      return true;
    }
    const revRe = new RegExp(`(?:^|\\s)${escapeRegExpStr(targetKey)}(?:\\s|$)`);
    if (targetKey.split(' ').length >= 2 && revRe.test(altKey)) return true;
  }
  return false;
}

function looksLikeRoomTierScope(candidateText, knownRooms = []) {
  const raw = String(candidateText || '').trim();
  if (!raw || raw.length > 140) return false;
  const f = normFold(raw);
  if (!f || /\b(?:TAT\s*CA|ALL\s*(?:ROOMS?|CATEGORIES?)?|MOI\s*HANG|TOAN\s*BO)\b/.test(f)) return false;
  if (SURCHARGE_NON_ROOM_LABEL_RE.test(f)) return false;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(raw.replace(/\s*(?:vnđ|vnd|đ|d)\s*$/iu, '').trim())) return false;
  const alts = splitRoomScopeAlternatives(raw);
  if (!alts.length) return false;
  if (alts.some(a => ROOM_TIER_CUE_RE.test(normFold(a)))) return true;
  if (Array.isArray(knownRooms) && knownRooms.length) {
    return knownRooms.some(r => r && matchesSurchargeRoomScope(raw, r));
  }
  return false;
}

function extractRoomTierScopeFromText(candidateText, knownRooms = []) {
  return looksLikeRoomTierScope(candidateText, knownRooms) ? String(candidateText).trim() : null;
}

function parse5ColSurchargeRowLine(ln) {
  const raw = String(ln || '').trim();
  if (!raw || !raw.includes('·')) return null;
  // Labeled sheetMirror 5-col format: "<subj> — KHOẢN PHỤ THU: <item> · ĐƠN GIÁ (VND): <price> · ĐƠN VỊ: <unit> · CHÍNH SÁCH / NGÀY ÁP DỤNG: <note>"
  const dashIdx = raw.indexOf('—');
  if (dashIdx > 0 && /(?:KHOAN\s*PHU\s*THU|NOI\s*DUNG|DON\s*GIA|MUC\s*PHU\s*THU|DON\s*VI)\s*:/i.test(normFold(raw))) {
    const subj = raw.slice(0, dashIdx).trim();
    const rest = raw.slice(dashIdx + 1).trim();
    const segs = rest.split(/\s*·\s*/).map(s => s.trim()).filter(Boolean);
    let item = '', priceRaw = '', unitRaw = '';
    const noteParts = [];
    for (const seg of segs) {
      const mKv = /^([^:：]{2,42})[:：]\s*(.+)$/.exec(seg);
      if (!mKv) { noteParts.push(seg); continue; }
      const kN = normFold(mKv[1]);
      const val = mKv[2].trim();
      if (!item && /\b(?:KHOAN\s*PHU\s*THU|NOI\s*DUNG|MUC\s*AP\s*DUNG)\b/.test(kN)) item = val;
      else if (!priceRaw && /\b(?:DON\s*GIA|MUC\s*PHU\s*THU|GIA\s*\(VND\))\b/.test(kN)) priceRaw = val;
      else if (!unitRaw && /\bDON\s*VI\b/.test(kN)) unitRaw = val;
      else if (/\b(?:CHINH\s*SACH|NGAY\s*AP\s*DUNG|GHI\s*CHU)\b/.test(kN)) noteParts.push(val);
      else noteParts.push(seg);
    }
    if (priceRaw || unitRaw) {
      return { subj, item, priceRaw, unitRaw, noteRaw: noteParts.join(' · ') };
    }
  }
  const parts = raw.split(/\s*·\s*/).map(s => s.trim());
  if (parts.length < 4) return null;
  const [subj, item, priceRaw, unitRaw] = parts;
  const noteRaw = parts.slice(4).join(' · ');
  return { subj, item, priceRaw, unitRaw, noteRaw };
}

function extractRoomScopeFromSurchargeClause(clause, knownRooms = []) {
  const raw = String(clause || '').trim();
  if (!raw) return null;
  const parsed5 = parse5ColSurchargeRowLine(raw);
  if (parsed5) {
    const fromItem = extractRoomTierScopeFromText(parsed5.item, knownRooms);
    if (fromItem) return fromItem;
    const fromSubj = extractRoomTierScopeFromText(parsed5.subj, knownRooms);
    if (fromSubj) return fromSubj;
    return null;
  }
  const mField = /(?:KHOẢN\s*PHỤ\s*THU|KHOAN\s*PHU\s*THU|HẠNG\s*PHÒNG|HANG\s*PHONG|PHẠM\s*VI|PHAM\s*VI|ÁP\s*DUNG\s*CHO|AP\s*DUNG\s*CHO)\s*[:：]\s*([^·•;\n]+)/iu.exec(raw);
  if (mField) {
    const sc = extractRoomTierScopeFromText(mField[1], knownRooms);
    if (sc) return sc;
  }
  if (Array.isArray(knownRooms) && knownRooms.length) {
    const mHead = /^([^:：(·•\n]{3,70})[:：]/.exec(raw);
    if (mHead) {
      const sc = extractRoomTierScopeFromText(mHead[1], knownRooms);
      if (sc) return sc;
    }
    const mParen = /\(([^()]{3,70})\)/.exec(raw);
    if (mParen) {
      const sc = extractRoomTierScopeFromText(mParen[1], knownRooms);
      if (sc) return sc;
    }
  }
  return null;
}

function applyModel04ProgramHeals(programs, hotelStayWins = []) {
  if (!Array.isArray(programs) || !programs.length) return { programs, changed: false };
  let changed = false;
  const next = programs.map(p => (p && typeof p === 'object' ? { ...p } : p));

  // BUG-05: Infer market (domestic/inbound) & segment/minRooms/maxRooms (FIT/GIT) from program title when absent
  for (const p of next) {
    if (!p || isNonRoomProgram(p)) continue;
    const pTitle = String(p.title ?? p.label ?? '');
    if (!pTitle) continue;
    const pFold = normFold(pTitle);
    if (!p.market) {
      const mInfo = extractRawMarketInfo(pTitle);
      if (mInfo?.market && !/\b(?:ALL\s*MARKETS?|TAT\s*CA\s*THI\s*TRUONG)\b/.test(pFold)) {
        p.market = mInfo.market;
        changed = true;
      }
    }
    const cond = parseRateColumnCondition(pTitle);
    if (!p.segment) {
      if (/\b(?:GIT|KHACH\s*DOAN|DOAN\s*KHACH|GROUP\s*RATE)\b/.test(pFold) || (cond.minRooms !== null && cond.minRooms >= 5)) {
        p.segment = 'GIT';
        changed = true;
      } else if (/\bFIT\b/.test(pFold)) {
        p.segment = 'FIT';
        changed = true;
      }
    }
    if (p.minRooms == null && cond.minRooms !== null) { p.minRooms = cond.minRooms; changed = true; }
    if (p.maxRooms == null && cond.maxRooms !== null) { p.maxRooms = cond.maxRooms; changed = true; }
  }

  // BUG-03: Redistribute shared surcharge/child policy blocks ("BẢNG GIÁ PHỤ THU...", "PHỤ THU LỄ TẾT...") to matching room programs
  const sharedBlocks = next.filter(p => {
    if (!p) return false;
    const t = normFold(p.title ?? p.label ?? '');
    return (p.kind === 'addon_service' || isNonRoomProgram(p))
      && /\b(?:BANG\s+GIA\s+PHU\s+THU|PHU\s+THU\s+LE[\s/&-]*TET|CHINH\s+SACH\s+TRE\s+EM)\b/.test(t);
  });
  if (sharedBlocks.length) {
    for (const sb of sharedBlocks) {
      const sbTitle = normFold(sb.title ?? sb.label ?? '');
      const sbYears = extractYearsFromText(sb.title ?? sb.label ?? '');
      const sbIsTacticalOnly = /\b(?:TACTICAL|OFFER)\b/.test(sbTitle) && !/\b(?:HOP\s+DONG|CONTRACT|TAT\s+CA|CAC\s+CHUONG\s+TRINH)\b/.test(sbTitle);
      const sbIsContractOnly = /\b(?:HOP\s+DONG|CONTRACT)\b/.test(sbTitle) && !/\b(?:TACTICAL|OFFER|PROMO|TAT\s+CA|CAC\s+CHUONG\s+TRINH)\b/.test(sbTitle);
      const sbLines = [
        ...(Array.isArray(sb.surcharges) ? sb.surcharges : []),
        ...(Array.isArray(sb.children) ? sb.children : []),
        ...(Array.isArray(sb.notes) ? sb.notes : []),
        ...(Array.isArray(sb.conditions) ? sb.conditions : [])
      ].filter(Boolean);
      const sbChildBands = Array.isArray(sb.childPolicyBands) ? sb.childPolicyBands : [];
      if (!sbLines.length && !sbChildBands.length) continue;

      for (const target of next) {
        if (!target || target === sb || isNonRoomProgram(target)) continue;
        const tTitle = normFold(target.title ?? target.label ?? '');
        const tYears = extractYearsFromText(target.title ?? target.label ?? '');
        if (sbIsTacticalOnly && !/\b(?:TACTICAL|OFFER|PROMO)\b/.test(tTitle)) continue;
        if (sbIsContractOnly && !/\b(?:HOP\s+DONG|CONTRACT)\b/.test(tTitle)) continue;
        const yearMatch = sbYears.length === 0 || tYears.some(y => sbYears.includes(y));
        const kwMatch = (/\bSPRING\b/.test(sbTitle) && /\bSPRING\b/.test(tTitle))
          || (/\bCOMMIT\b/.test(sbTitle) && /\bCOMMIT\b/.test(tTitle))
          || (/\bPROMO/.test(sbTitle) && /\bPROMO/.test(tTitle));
        if (!yearMatch && !kwMatch) continue;
        if (sbLines.length) {
          const existingSur = Array.isArray(target.surcharges) ? target.surcharges : [];
          const existingSet = new Set(existingSur.map(x => typeof x === 'string' ? x : x?.text));
          const addLines = sbLines.filter(x => !existingSet.has(typeof x === 'string' ? x : x?.text));
          if (addLines.length) {
            target.surcharges = [...existingSur, ...addLines];
            changed = true;
          }
        }
        if (sbChildBands.length && (!Array.isArray(target.childPolicyBands) || !target.childPolicyBands.length)) {
          target.childPolicyBands = [...sbChildBands];
          changed = true;
        }
      }
    }
  }

  // BUG-06: Resolve footer date legends (e.g. TMS "Kỳ A: 01/01/2027 - 31/03/2027", "Kỳ B: ...", "Lễ/Tết kỳ A: ...") onto rates missing period
  for (const p of next) {
    if (!p || isNonRoomProgram(p) || !Array.isArray(p.prices) || !p.prices.length) continue;
    const pYears = extractYearsFromText(p.title ?? p.label ?? '');
    const defYear = pYears.length === 1 ? pYears[0] : null;
    const progRoomNames = (p.prices || []).flatMap(tbl => (tbl?.rows || []).map(r => r?.room).filter(Boolean));
    const noteLines = [
      ...(Array.isArray(p.notes) ? p.notes : []),
      ...(Array.isArray(p.conditions) ? p.conditions : []),
      ...(Array.isArray(p.surcharges) ? p.surcharges : [])
    ].map(x => String(typeof x === 'string' ? x : (x?.text || '')).trim()).filter(Boolean);
    const legends = [];
    for (const rawBlock of noteLines) {
      for (const rawLn of rawBlock.split(/\r?\n/)) {
        const cleanedLn = rawLn.replace(/^[•\-*+\s]+/, '').trim();
        if (!cleanedLn) continue;
        const subParts = cleanedLn.split(/(?<=\.)\s+(?=(?:Kỳ|Lễ|Giai\s*đoạn|Mùa)\b)/iu);
        let prevPrefix = '';
        for (const sub of subParts) {
          const mLeg = /^([^:：]{2,56})[:：]\s*(.+)$/.exec(sub.trim());
          if (!mLeg) continue;
          let keyNorm = normFold(mLeg[1]).replace(/\s+/g, ' ').trim();
          const spans = parseFlexibleDateSpans(mLeg[2], { fallbackYear: defYear, stayWindows: hotelStayWins }).filter(sp => sp && !sp.conflict);
          if (keyNorm && spans.length) {
            if (/^LE[\s/&-]*TET\b/.test(keyNorm)) prevPrefix = 'LE/TET ';
            else if (prevPrefix && /^KY\s+[A-Z0-9]\b/.test(keyNorm)) keyNorm = (prevPrefix + keyNorm).replace(/\s+/g, ' ').trim();
            legends.push({ keyNorm, spans });
          }
        }
      }
    }
    if (legends.length) {
      p.prices = p.prices.map((tbl) => ({
        ...tbl,
        rows: (tbl.rows || []).map((row) => ({
          ...row,
          rates: (row.rates || []).map((r) => {
            if (!r || (Array.isArray(r.period?.periods) && r.period.periods.length)) return r;
            const colN = normFold(r.colLabel || '').replace(/\s+/g, ' ').trim();
            if (!colN) return r;
            const hit = legends.find(leg => colN === leg.keyNorm)
              || legends
                .filter(leg => colN.includes(leg.keyNorm))
                .sort((a, b) => b.keyNorm.length - a.keyNorm.length)[0];
            if (!hit) return r;
            changed = true;
            return { ...r, period: { ...(r.period || {}), periods: hit.spans } };
          })
        }))
      }));
    }

    // QĐ04 5-column child & holiday surcharge extraction into structured childRules & mandatoryFees
    const childLines = [
      ...(Array.isArray(p.children) ? p.children : []),
      ...(Array.isArray(p.surcharges) ? p.surcharges : [])
    ].map(x => String(typeof x === 'string' ? x : (x?.text || '')).trim()).filter(Boolean);

    if (!Array.isArray(p.childRules) && !p.childFee?.bands && childLines.length) {
      const derivedBands = [];
      for (const ln of childLines) {
        const row5 = parse5ColSurchargeRowLine(ln);
        if (!row5) continue;
        const { subj, item, priceRaw, unitRaw, noteRaw } = row5;
        const subjN = normFold(subj);
        const itemN = normFold(item);
        const unitN = normFold(unitRaw);
        const noteN = normFold(noteRaw);
        const isChildUnit = /\b(?:TRE\s*\/\s*DEM|BE\s*\/\s*DEM|CHILD\s*\/\s*NIGHT)\b/.test(unitN);
        const isOlderOrBedUnit = isChildUnit || /\b(?:NGUOI\s*\/\s*DEM|KHACH\s*\/\s*DEM|GIUONG(?:\s*PHU)?\s*\/\s*DEM|BED\s*\/\s*NIGHT|PAX\s*\/\s*NIGHT|PERSON\s*\/\s*NIGHT)\b/.test(unitN);
        if (!isOlderOrBedUnit) continue;
        if (/\b(?:THU\s*HAI|THU\s*2|BE\s*THU\s*2|TRE\s*THU\s*2|GALA|TIEC\s*TOI)\b/.test(`${subjN} ${itemN}`)) continue;
        if (/\b(?:LIEN\s*HE|TBA|CHUA\s*CONG\s*BO)\b/.test(normFold(priceRaw))) continue;

        let minAge = null, maxAge = null;
        const mRange = /(?:TU\s*)?(\d{1,2})\s*(?:[-–—]|DEN|TO)\s*(?:(DUOI|<)\s*)?(\d{1,2})\s*TUOI/.exec(subjN);
        const mUnder = /(?:DUOI|NHO\s*HON|<)\s*(\d{1,2})\s*TUOI/.exec(subjN);
        const mFrom = /(?:TU|>=|FROM)\s*(\d{1,2})\s*TUOI/.exec(subjN);
        if (mRange) {
          const a = Number(mRange[1]), b = Number(mRange[3]);
          const hi = mRange[2] ? b - 1 : b;
          if (a >= 0 && hi >= a && hi <= 17) { minAge = a; maxAge = hi; }
        } else if (mUnder) {
          const u = Number(mUnder[1]);
          if (u >= 1 && u <= 18) { minAge = 0; maxAge = u - 1; }
        } else if (mFrom) {
          const lo = Number(mFrom[1]);
          if (lo >= 10 && lo <= 17) { minAge = lo; maxAge = 17; }
        }
        if (minAge === null || maxAge === null) continue;
        if (minAge < 12 && !isChildUnit) continue;
        if (minAge < 12 && /\b(?:GIUONG\s*PHU|EXTRA\s*BED)\b/.test(itemN)) continue;

        const priceN = normFold(priceRaw);
        const priceClean = priceRaw.replace(/[^\d]/g, '');
        let amt = null;
        if (/^(?:MIEN\s*PHI|FREE|FOC)$/.test(priceN)) amt = 0;
        else if (priceClean) amt = Number(priceClean);
        if (amt === null || !Number.isSafeInteger(amt) || amt < 0 || amt > limit) continue;
        const isExtraBed = minAge >= 12 && /\b(?:GIUONG\s*PHU|EXTRA\s*BED|GIUONG\s*\/\s*DEM)\b/.test(`${itemN} ${unitN}`);
        if (!derivedBands.some(b => b.minAge === minAge && b.maxAge === maxAge)) {
          derivedBands.push({
            minAge,
            maxAge,
            amount: amt,
            unit: 'VND/child/night',
            ...(isExtraBed ? { isExtraBed: true } : {}),
            note: noteN ? noteRaw : ''
          });
        }
      }
      if (derivedBands.length) {
        derivedBands.sort((a, b) => a.minAge - b.minAge || a.maxAge - b.maxAge);
        let overlap = false;
        for (let i = 1; i < derivedBands.length; i++) {
          if (derivedBands[i].minAge <= derivedBands[i - 1].maxAge) { overlap = true; break; }
        }
        if (!overlap) {
          p.childRules = derivedBands;
          changed = true;
        }
      }
    }

    const surLines = (Array.isArray(p.surcharges) ? p.surcharges : [])
      .map(x => String(typeof x === 'string' ? x : (x?.text || '')).trim()).filter(Boolean);
    if ((!Array.isArray(p.mandatoryFees) || !p.mandatoryFees.length) && surLines.length) {
      const derivedFees = [];
      const seenFeeKey = new Set();
      for (const ln of surLines) {
        const row5 = parse5ColSurchargeRowLine(ln);
        if (!row5) continue;
        const { subj, item, priceRaw, unitRaw, noteRaw } = row5;
        const allN = normFold(`${subj} ${item} ${unitRaw} ${noteRaw}`);
        const isTbaLine = /\b(?:CHUA\s*CONG\s*BO|THONG\s*BAO\s*SAU|CAP\s*NHAP?\s*SAU|CHUA\s*CO\s*LICH|LIEN\s*HE|TBA)\b/.test(allN);
        if (isTbaLine) continue;
        if (/\b(?:TRE\s*EM|TRE\s*DUOI|DUOI\s*\d+\s*TUOI|\d+\s*[-–—]\s*(?:(?:DUOI|<)\s*)?\d+\s*TUOI|TU\s*\d+\s*TUOI|GIUONG\s*PHU|EXTRA\s*BED|GALA|TIEC\s*TOI)\b/.test(allN)) continue;
        const unitN = normFold(unitRaw);
        let feeUnit = null;
        if (/\b(?:PHONG\s*NGU\s*\/\s*DEM|PN\s*\/\s*DEM|BEDROOM\s*\/\s*NIGHT|BR\s*\/\s*NIGHT)\b/.test(unitN)) feeUnit = 'VND/bedroom/night';
        else if (/\b(?:VILLA\s*\/\s*DEM|CAN\s*\/\s*DEM)\b/.test(unitN)) feeUnit = 'VND/villa/night';
        else if (/\b(?:PHONG\s*\/\s*DEM|ROOM\s*\/\s*NIGHT)\b/.test(unitN)) feeUnit = 'VND/room/night';
        if (!feeUnit) continue;

        const priceClean = priceRaw.replace(/[^\d]/g, '');
        if (!priceClean) continue;
        const amt = Number(priceClean);
        if (!integer(amt, 10000, limit)) continue;

        const dateSpans = parseFlexibleDateSpans(`${item} ${noteRaw}`, { fallbackYear: defYear, stayWindows: hotelStayWins })
          .filter(sp => sp && !sp.conflict && sp.from && sp.to);
        if (!dateSpans.length) continue;

        const dates = [];
        for (const sp of dateSpans) {
          const t0 = stamp(sp.from), t1 = stamp(sp.to);
          if (t0 === null || t1 === null || t1 < t0 || (t1 - t0) / DAY > 31) continue;
          for (let t = t0; t <= t1; t += DAY) dates.push(iso(t));
        }
        const uniqDates = [...new Set(dates)];
        if (!uniqDates.length) continue;

        const noteN = normFold(noteRaw);
        let feeMarket = null;
        if (/\b(?:CHI\s*AP\s*DUNG\s*(?:THI\s*TRUONG\s*)?NOI\s*DIA|RIENG\s*NOI\s*DIA|DOMESTIC\s*ONLY)\b/.test(noteN)) feeMarket = 'domestic';
        else if (/\b(?:CHI\s*AP\s*DUNG\s*(?:THI\s*TRUONG\s*)?(?:INBOUND|QUOC\s*TE)|RIENG\s*(?:INBOUND|QUOC\s*TE)|INBOUND\s*ONLY)\b/.test(noteN)) feeMarket = 'inbound';

        const roomScope = extractRoomTierScopeFromText(item, progRoomNames)
          || extractRoomTierScopeFromText(subj, progRoomNames);
        const fk = `${uniqDates.join(',')}|${amt}|${feeUnit}|${feeMarket || ''}|${roomScope || ''}`;
        if (seenFeeKey.has(fk)) continue;
        seenFeeKey.add(fk);
        derivedFees.push({
          label: `Phụ thu Lễ/Tết (${item || subj})`,
          dates: uniqDates,
          amount: amt,
          unit: feeUnit,
          ...(feeMarket ? { market: feeMarket } : {}),
          ...(roomScope ? { roomScope } : {})
        });
      }
      if (derivedFees.length) {
        p.mandatoryFees = derivedFees;
        changed = true;
      }
    }
  }

  return { programs: next, changed };
}

export function healHotelProgramsV68(hotel) {
  if (!hotel || typeof hotel !== 'object') return hotel;
  if (isIgnoredHiddenHotelTab(hotel)) {
    return { ...hotel, hidden: true, programs: [] };
  }
  const origProgs = Array.isArray(hotel.programs) ? hotel.programs : [];
  const hotelStayWins = extractExplicitWindows(String(hotel.stayPeriod || '') + '\n' + String(hotel.bookingPeriod || ''));
  const isAngDha = isAngsanaDhawaHotel(hotel);
  const hasMirror = extractMirrorBlocks(hotel).length > 0;
  const hasMismatchedBranch = origProgs.some(p => isMismatchedBranchProgram(hotel, p?.title || p?.label || ''));
  const hasPolicyOrHiddenProg = origProgs.some(p => isPolicyHeadingProgram(p) || isIgnoredHiddenHotelTab(p));

  const m04Heal = applyModel04ProgramHeals(origProgs, hotelStayWins);
  const baseProgs = m04Heal.changed ? m04Heal.programs : origProgs;

  // Quick bypass if neither Angsana/Dhawa, sheetMirror recovery, branch mismatch, nor policy/hidden cleanup is applicable
  if (!isAngDha && !hasMirror && !hasMismatchedBranch && !hasPolicyOrHiddenProg) {
    return m04Heal.changed ? { ...hotel, programs: baseProgs } : hotel;
  }

  const isPlaceholderProgram = (p) => !programHasPricedRows(p) && /HOI SALES|CONTACT/i.test(normFold(p?.title || p?.label || ''));

  let nextProgs = baseProgs
    .filter(p => !isMismatchedBranchProgram(hotel, p?.title || p?.label || '') && !isPolicyHeadingProgram(p) && !isIgnoredHiddenHotelTab(p))
    .map(p => ({ ...p }));
  let changed = m04Heal.changed || nextProgs.length !== origProgs.length;

  // 1. Angsana & Dhawa Hồ Tràm: guarantee 2 distinct canonical programs (strictly idempotent!)
  if (isAngDha) {
    const priced = nextProgs.filter(p => programHasPricedRows(p));
    const nonPlaceholderOther = nextProgs.filter(p => !programHasPricedRows(p) && !isPlaceholderProgram(p));

    const splitOut = [];
    const seenTags = new Set();

    const pushSplitProg = (tag, baseProg, tables) => {
      if (!tables.length) return;
      const canonTitle = tag === 'angsana' ? ANGSANA_PROGRAM_TITLE_2027 : DHAWA_PROGRAM_TITLE_2027;
      if (seenTags.has(tag)) {
        const target = splitOut.find(x => x._v68SplitTag === tag);
        if (target) {
          // Only append tables whose rooms are not already present (idempotency guard)
          const existRoomKeys = new Set(target.prices.flatMap(t => (t?.rows || []).map(r => normalizeRoomKey(r?.room))));
          for (const tbl of tables) {
            const freshRows = (tbl?.rows || []).filter(r => !existRoomKeys.has(normalizeRoomKey(r?.room)));
            if (freshRows.length) {
              target.prices.push({ ...tbl, rows: freshRows });
              for (const r of freshRows) existRoomKeys.add(normalizeRoomKey(r?.room));
            }
          }
        }
        return;
      }
      seenTags.add(tag);
      if (baseProg.title !== canonTitle || baseProg._v68SplitTag !== tag) changed = true;
      splitOut.push({
        ...baseProg,
        id: baseProg.id && !/^v68-/.test(String(baseProg.id)) ? `${baseProg.id}-${tag}` : `v68-${tag}-ho-tram-2027`,
        title: canonTitle,
        kind: baseProg.kind && baseProg.kind !== 'other' ? baseProg.kind : 'contract',
        prices: tables,
        _v68SplitTag: tag
      });
    };

    for (const p of priced) {
      const explicitTag = p._v68SplitTag || classifyAngsanaDhawaTag(p.title || p.label || '', p.prices || []);
      if (explicitTag === 'angsana' || explicitTag === 'dhawa') {
        // Check if this single program actually contains BOTH Angsana and Dhawa tables/rows
        const tblTags = (p.prices || []).map(t => classifyAngsanaDhawaTag('', [t]));
        const hasBothTbls = tblTags.includes('angsana') && tblTags.includes('dhawa');
        if (!hasBothTbls) {
          pushSplitProg(explicitTag, p, p.prices || []);
          continue;
        }
      }
      // Split combined program by table or row classification
      const angTbls = [];
      const dhaTbls = [];
      for (const tbl of (p.prices || [])) {
        const tTag = classifyAngsanaDhawaTag(tbl?.title || tbl?.label || '', [tbl]);
        if (tTag === 'angsana') {
          angTbls.push(tbl);
        } else if (tTag === 'dhawa') {
          dhaTbls.push(tbl);
        } else {
          const angRows = [];
          const dhaRows = [];
          for (const rw of (tbl?.rows || [])) {
            const rTag = classifyAngsanaDhawaTag(rw?.room || '', [{ rows: [rw] }]);
            if (rTag === 'dhawa') dhaRows.push(rw);
            else angRows.push(rw);
          }
          if (angRows.length) angTbls.push({ ...tbl, rows: angRows });
          if (dhaRows.length) dhaTbls.push({ ...tbl, rows: dhaRows });
        }
      }
      if (angTbls.length && dhaTbls.length) {
        changed = true;
        pushSplitProg('angsana', p, angTbls);
        pushSplitProg('dhawa', p, dhaTbls);
      } else if (angTbls.length) {
        pushSplitProg('angsana', p, angTbls);
      } else if (dhaTbls.length) {
        pushSplitProg('dhawa', p, dhaTbls);
      } else {
        splitOut.push(p);
      }
    }

    // If Angsana or Dhawa is still missing, recover from sheetMirror!
    if (hasMirror && (!seenTags.has('angsana') || !seenTags.has('dhawa'))) {
      const mirrorProgs = extractProgramsFromMirrorForRecovery(hotel, hotelStayWins);
      for (const mp of mirrorProgs) {
        const mTag = mp._v68SplitTag || classifyAngsanaDhawaTag(mp.title, mp.prices);
        if (mTag && !seenTags.has(mTag)) {
          changed = true;
          pushSplitProg(mTag, mp, mp.prices);
        }
      }
    }

    if (splitOut.length) {
      // Order consistently: Angsana first, then Dhawa, then any non-placeholder extra programs
      splitOut.sort((a, b) => {
        const r = x => x._v68SplitTag === 'angsana' ? 0 : (x._v68SplitTag === 'dhawa' ? 1 : 2);
        return r(a) - r(b);
      });
      nextProgs = [...splitOut, ...nonPlaceholderOther];
    }
  } else if (hasMirror) {
    // 2. General 2027 SheetMirror Recovery Hook (e.g. Brics Boutique Đà Lạt rows 49-52 Hợp đồng 2027)
    const mirrorProgs = extractProgramsFromMirrorForRecovery(hotel, hotelStayWins);
    for (const mp of mirrorProgs) {
      const mpTitleNorm = normFold(mp.title);
      const mpYears = extractYearsFromText(mp.title);
      const mpRoomSigs = new Set(
        mp.prices.flatMap(t => (t?.rows || []).flatMap(r =>
          (r?.rates || []).map(rt => `${normalizeRoomKey(r.room)}|${rt.amount}`)
        ))
      );
      const alreadyExists = nextProgs.some((ep) => {
        if (!programHasPricedRows(ep)) return false;
        const epTitleNorm = normFold(ep.title || ep.label || '');
        if (epTitleNorm === mpTitleNorm) return true;
        const epYears = extractYearsFromText(ep.title || ep.label || '');
        const sameYear = (mpYears.length > 0 && mpYears.some(y => epYears.includes(y)))
          || mpYears.length === 0
          || epYears.length === 0;
        if (!sameYear) return false;
        const epRoomSigs = new Set(
          (ep.prices || []).flatMap(t => (t?.rows || []).flatMap(r =>
            (r?.rates || []).map(rt => `${normalizeRoomKey(r.room)}|${rt.amount}`)
          ))
        );
        let overlap = 0;
        for (const sig of mpRoomSigs) {
          if (epRoomSigs.has(sig)) overlap++;
        }
        return overlap > 0 && (mpYears.length > 0 && epYears.length > 0 ? true : overlap * 2 >= mpRoomSigs.size);
      });
      if (!alreadyExists) {
        nextProgs = nextProgs.filter(p => !isPlaceholderProgram(p));
        nextProgs.push(mp);
        changed = true;
      }
    }
  }

  if (!changed) return hotel;
  const hasAnyPriced = nextProgs.some(programHasPricedRows);
  return {
    ...hotel,
    pricingStatus: hasAnyPriced ? 'READY' : hotel.pricingStatus,
    programs: nextProgs
  };
}

function extractProgramValidityWindows(program, fallbackYear) {
  const texts = [];
  if (program?.stayPeriod) texts.push(String(program.stayPeriod));
  if (program?.bookingPeriod) texts.push(String(program.bookingPeriod));
  const valRe = /(?:thời\s*gian\s*(?:lưu\s*trú|ở|áp\s*dụng|đặt)|hiệu\s*lực|áp\s*dụng\s*(?:từ|đến)|giai\s*đoạn\s*ở)/iu;
  for (const list of [program?.conditions, program?.notes]) {
    for (const item of (Array.isArray(list) ? list : [])) {
      const t = typeof item === 'string' ? item : item?.text;
      if (t && valRe.test(t)) texts.push(t);
    }
  }
  if (!texts.length) return [];
  const { positiveText } = splitSemanticBlackoutsAndPositiveText(texts.join('\n'), { fallbackYear, strictProgramScope: true });
  return parseFlexibleDateSpans(positiveText, { fallbackYear }).map(sp => ({ from: sp.from, to: sp.to }));
}

function fmtVndCompact(n) {
  return new Intl.NumberFormat('vi-VN').format(Math.round(Number(n) || 0)) + 'đ';
}

const UNCLEAR_BOOKING_WINDOW_RE = /\b(?:TUY\s*CHUONG\s*TRINH|THEO\s*(?:TUNG\s*)?CHUONG\s*TRINH|DANG\s*CAP\s*NHAT|CHO\s*XAC\s*NHAN(?:\s*HIEU\s*LUC)?|KIEM\s*TRA\s*HIEU\s*LUC|LIEN\s*HE\s*SALES|TBA)\b/;
const BOOKING_OPEN_NOW_RE = /\b(?:TU\s*NAY|NAY|HIEN\s*TAI|NOW|DEN\s*(?:HET\s*)?(?:NGAY\s*)?\d{1,2}[/.]\d{1,2}|UNTIL|THROUGH|KHI\s*CO\s*THONG\s*BAO\s*MOI)\b/;

function isoDayToIndex(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return null;
  return Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
}

function normalizeIsoIntervals(spans = [], minFromIso = '') {
  const minIdx = minFromIso ? isoDayToIndex(minFromIso) : null;
  const raw = [];
  for (const sp of (Array.isArray(spans) ? spans : [])) {
    if (!sp || sp.conflict) continue;
    const f = isoDayToIndex(sp.from ?? sp.fromDate);
    const t = isoDayToIndex(sp.to ?? sp.toDate);
    if (f === null || t === null || t < f) continue;
    const ef = minIdx !== null && f < minIdx ? minIdx : f;
    if (ef <= t) raw.push([ef, t]);
  }
  if (!raw.length) return [];
  raw.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const merged = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = merged[merged.length - 1];
    if (raw[i][0] <= prev[1] + 1) {
      if (raw[i][1] > prev[1]) prev[1] = raw[i][1];
    } else {
      merged.push(raw[i]);
    }
  }
  return merged;
}

function subtractDayIntervals(baseIntervals, subIntervals) {
  if (!baseIntervals.length || !subIntervals.length) return baseIntervals;
  let cur = baseIntervals.map(([a, b]) => [a, b]);
  for (const [sa, sb] of subIntervals) {
    const next = [];
    for (const [a, b] of cur) {
      if (sb < a || sa > b) {
        next.push([a, b]);
      } else {
        if (sa > a) next.push([a, sa - 1]);
        if (sb < b) next.push([sb + 1, b]);
      }
    }
    cur = next;
    if (!cur.length) break;
  }
  return cur;
}

function extractTableLevelStayNightsRuleForCard(preHeaderRows) {
  if (!Array.isArray(preHeaderRows) || !preHeaderRows.length) return null;
  let bestMin = 0;
  for (const rawRow of preHeaderRows) {
    for (const clause of String(rawRow || '').split(/\r?\n|(?<=[.!?;])\s+/)) {
      const trimmed = clause.trim();
      if (!trimmed) continue;
      const folded = normFold(trimmed);
      if (/\b(?:LE\s*\/?\s*TET|NGAY\s*LE|CUOI\s*TUAN|WEEKEND|PHAO\s*HOA|DIFF|GALA|CHI\s*AP\s*DUNG|VOI\s*GIAI\s*DOAN\s*LE|TRONG\s*(?:DIP|CAC\s*GIAI\s*DOAN)\s*(?:CUOI\s*TUAN|LE))\b/.test(folded)) {
        continue;
      }
      const rule = parseStayNightsRule(trimmed);
      if (rule?.kind === 'min' && rule.minNights >= 2 && rule.minNights > bestMin) {
        bestMin = rule.minNights;
      }
    }
  }
  return bestMin >= 2 ? { kind: 'min', minNights: bestMin } : null;
}

function extractRateOwnMinNights(rate, table = null) {
  let mn = 0;
  const direct = Number(rate?.minNights ?? rate?.min_nights ?? 0);
  if (Number.isFinite(direct) && direct >= 2) mn = Math.max(mn, Math.round(direct));
  const snr = normalizeStayNightsRuleObj(rate);
  if (snr?.kind === 'min' && snr.minNights >= 2) mn = Math.max(mn, snr.minNights);
  if (snr?.kind === 'exact' && snr.nights >= 2) mn = Math.max(mn, snr.nights);
  const tblRule = table?.tableStayNightsRule || extractTableLevelStayNightsRuleForCard(table?.preHeaderRows);
  if (tblRule?.kind === 'min' && tblRule.minNights >= 2) mn = Math.max(mn, tblRule.minNights);
  const lbl = normFold(rate?.colLabel || '');
  if (lbl) {
    const mPkgNd = /\b(\d{1,2})\s*N\s*(\d{1,2})\s*D\b/.exec(lbl);
    if (mPkgNd && Number(mPkgNd[2]) >= 2) mn = Math.max(mn, Number(mPkgNd[2]));
    const mPkgSlash = /(?:PHONG|VILLA|GOI)\s*\/\s*(\d{1,2})\s*(?:DEM|NIGHTS?)\b/.exec(lbl);
    if (mPkgSlash && Number(mPkgSlash[1]) >= 2) mn = Math.max(mn, Number(mPkgSlash[1]));
  }
  return mn >= 2 ? mn : 0;
}

function extractDateScopedMinNightsRules(program, fallbackYear = null, stayWins = null) {
  const rules = [];
  const condList = Array.isArray(program?.conditions) ? program.conditions : [];
  const noteList = Array.isArray(program?.notes) ? program.notes : [];
  const allLines = [...condList, ...noteList].map(item => (typeof item === 'string' ? item : item?.text)).filter(Boolean);
  for (const rawBlock of allLines) {
    for (const rawLine of String(rawBlock).split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const folded = normFold(trimmed);
      // Structured 5-col ĐIỀU KIỆN ÁP DỤNG row: "Min nights · Đỉnh điểm · 5 · 24/12/2026–06/01/2027 ..."
      // or "Lưu trú tối thiểu · Lễ/Tết · 2 · 31/12/2026 ..."
      const parts = trimmed.split(/\s*[·|]\s*/).map(x => x.trim()).filter(Boolean);
      let minNights = 0;
      let scopeText = '';
      let datePart = '';
      if (parts.length >= 4 && /\b(?:MIN\s*NIGHTS?|LUU\s*TRU\s*TOI\s*THIEU|TOI\s*THIEU|SO\s*DEM)\b/.test(normFold(parts[0]))) {
        const nVal = Number(parts[2]);
        if (integer(nVal, 2, 31)) {
          minNights = nVal;
          scopeText = parts[1] || '';
          datePart = parts[3] || '';
        }
      } else if (/\b(?:TOI\s*THIEU|IT\s*NHAT|MIN\s*NIGHTS?|MIN\s*\d)\b/.test(folded)
        && !/\b(?:UU\s*DAI|GIAM\s*\d+%|LONG\s*STAY|MIEN\s*PHI|TANG\s*\d|EARLY\s*BIRD|DOAN|PHONG|KHACH)\b/.test(folded)) {
        // Bullet line like "• 29/04–03/05/2027: tất cả hạng villa tối thiểu 2 đêm."
        const mAll = /(?:TOI\s*THIEU|IT\s*NHAT|MIN(?:\s*STAY)?)\s*0?(\d{1,2})\s*(?:DEM|NIGHTS?)\b/.exec(folded);
        if (mAll && integer(Number(mAll[1]), 2, 31)) {
          // If line gives different minimums for specific rooms vs "các hạng còn lại", take the minimum mentioned on the line
          const allMins = [...folded.matchAll(/(?:TOI\s*THIEU|IT\s*NHAT|MIN(?:\s*STAY)?)\s*0?(\d{1,2})\s*(?:DEM|NIGHTS?)\b|(\d{1,2})\s*(?:DEM|NIGHTS?)\s*CHO\s*CAC\s*HANG\s*CON\s*LAI\b/g)]
            .map(m => Number(m[1] || m[2]))
            .filter(n => integer(n, 2, 31));
          minNights = allMins.length ? Math.min(...allMins) : Number(mAll[1]);
          datePart = trimmed;
          scopeText = trimmed;
        }
      }
      if (minNights < 2 || !datePart) continue;
      const spans = parseFlexibleDateSpans(datePart, { fallbackYear, stayWindows: stayWins }).filter(sp => sp && !sp.conflict && sp.from && sp.to);
      if (!spans.length) continue;
      rules.push({ minNights, scopeNorm: normFold(scopeText), intervals: normalizeIsoIntervals(spans) });
    }
  }
  return rules;
}

function computeEffectiveIntervalMinNights(activeIntervals, ownMinNights, dateScopedRules) {
  if (!activeIntervals.length || !Array.isArray(dateScopedRules) || !dateScopedRules.length) {
    return ownMinNights;
  }
  const allRuleIntervals = normalizeIsoIntervals(
    dateScopedRules.flatMap(r => r.intervals.map(([a, b]) => ({ from: new Date(a * DAY).toISOString().slice(0, 10), to: new Date(b * DAY).toISOString().slice(0, 10) })))
  );
  const uncovered = subtractDayIntervals(activeIntervals, allRuleIntervals);
  if (uncovered.length > 0) {
    // At least one active day in this window has NO date-scoped min-night rule
    return ownMinNights;
  }
  // 100% of active days are covered by date-scoped min-night rules -> find strictest covering rule per overlapping group, min across groups
  let minRequiredAcrossActive = Infinity;
  for (const r of dateScopedRules) {
    const overlaps = activeIntervals.some(([a, b]) => r.intervals.some(([ra, rb]) => ra <= b && rb >= a));
    if (overlaps && r.minNights < minRequiredAcrossActive) {
      minRequiredAcrossActive = r.minNights;
    }
  }
  const dateScopedMin = Number.isFinite(minRequiredAcrossActive) ? minRequiredAcrossActive : 0;
  return Math.max(ownMinNights, dateScopedMin);
}

function collectRoomStopSaleIntervals(stopSales, programId, roomName) {
  if (!Array.isArray(stopSales) || !stopSales.length) return [];
  const roomNorm = normFold(roomName || '').replace(/[^A-Z0-9]+/g, ' ').trim().toLowerCase();
  const isVilla = /\b(?:villa|biet\s*thu)\b/.test(roomNorm);
  const spans = [];
  for (const ss of stopSales) {
    if (!ss || !ss.fromDate || !ss.toDate) continue;
    if (ss.programId && programId && String(ss.programId) !== String(programId)) continue;
    if (ss.scope === 'room') {
      if (ss.roomTypeScope === 'villa') {
        if (!isVilla) continue;
      } else if (Array.isArray(ss.roomPatterns) && ss.roomPatterns.length) {
        const matched = ss.roomPatterns.some(pat => pat && roomNorm.includes(String(pat).toLowerCase()));
        if (!matched) continue;
      }
    }
    spans.push({ from: ss.fromDate, to: ss.toDate });
  }
  return normalizeIsoIntervals(spans);
}

function extractBookingClauseText(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return '';
  const clauses = [];
  for (const line of s.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Direct "Đặt và ở: ..." or "Ngày đặt và ở: ..."
    const mBoth = /(?:ngày\s*)?đặt\s*(?:và|&)\s*(?:ở|lưu\s*trú)\s*[:：]?\s*([^|·•\n]+)/iu.exec(trimmed);
    if (mBoth) {
      clauses.push(mBoth[0]);
      continue;
    }
    // Booking-only clause before stay delimiter
    const mBook = /(?:thời\s*gian\s*đặt(?:\s*phòng)?|hạn\s*đặt(?:\s*phòng)?|booking\s*(?:period|window|date)|chỉ\s*áp\s*dụng\s*cho\s*đơn\s*đặt|(?<=^|[|·•;.\s])đặt(?:\s*phòng)?\s*(?:[:：]|từ|đến|\d{1,2}[/.–—-]))\s*([^|·•;\n]+)/iu.exec(trimmed);
    if (mBook) {
      const cleaned = mBook[0].split(/(?:thời\s*gian\s*(?:lưu\s*trú|ở)|lưu\s*trú\s*[:：]|\bở\s*[:：]|\bở\s+\d{1,2}[/.])/iu)[0].trim();
      if (cleaned) clauses.push(cleaned);
    }
  }
  return clauses.join('\n');
}

function pickHotelBookingClauseForProgram(hotelBookingPeriod, pFallbackYear) {
  const raw = String(hotelBookingPeriod || '').trim();
  if (!raw) return '';
  // Split multi-program B6 strings like "Bảng 2026: 20/07–31/12/2026\nFIT 2027: 01/01–31/12/2027, chờ xác nhận"
  // or "2026: 01/09–31/12/2026; Tactical 2027: 01/11–31/12/2026"
  const parts = raw
    .split(/\r?\n|;\s*(?=[A-Za-zÀ-ỹ0-9\s]{1,28}:)/)
    .map(x => x.trim())
    .filter(Boolean);
  if (parts.length > 1 && pFallbackYear) {
    const yearRx = new RegExp(`\\b${pFallbackYear}\\b`);
    const tagged = parts.filter(pt => /^[^:]{1,32}:/.test(pt));
    if (tagged.length >= 2) {
      const match = tagged.find(pt => yearRx.test(pt.split(':')[0]));
      if (match) return match.slice(match.indexOf(':') + 1).trim();
    }
  }
  return raw;
}

function evaluateBookingClauseText(clauseText, fallbackYear, todayIso) {
  const raw = String(clauseText || '').trim();
  if (!raw) return { hasDates: false, bookStart: '', bookEnd: '', openNowCue: false, unclearCue: false, status: 'UNKNOWN' };
  const folded = normFold(raw);
  const unclearCue = UNCLEAR_BOOKING_WINDOW_RE.test(folded);
  const openNowCue = BOOKING_OPEN_NOW_RE.test(folded);
  const spans = parseFlexibleDateSpans(raw, { fallbackYear }).filter(sp => sp && !sp.conflict && sp.to);
  if (!spans.length) {
    if (unclearCue) return { hasDates: false, bookStart: '', bookEnd: '', openNowCue, unclearCue: true, status: 'UNVERIFIED' };
    if (openNowCue) return { hasDates: true, bookStart: '', bookEnd: '', openNowCue: true, unclearCue: false, status: 'OPEN' };
    return { hasDates: false, bookStart: '', bookEnd: '', openNowCue: false, unclearCue: false, status: 'UNKNOWN' };
  }
  const bookEnd = spans.reduce((max, sp) => (sp.to > max ? sp.to : max), '');
  const rawMinStart = spans.reduce((min, sp) => (!min || (sp.from && sp.from < min) ? sp.from : min), '');
  const bookStart = openNowCue ? '' : rawMinStart;
  if (bookEnd && bookEnd < todayIso) {
    return { hasDates: true, bookStart, bookEnd, openNowCue, unclearCue, status: 'EXPIRED' };
  }
  if (unclearCue && /\b(?:CHO\s*XAC\s*NHAN(?:\s*HIEU\s*LUC)?|KIEM\s*TRA\s*HIEU\s*LUC)\b/.test(folded)) {
    return { hasDates: true, bookStart, bookEnd, openNowCue, unclearCue: true, status: 'UNVERIFIED' };
  }
  if (bookStart && bookStart > todayIso) {
    return { hasDates: true, bookStart, bookEnd, openNowCue, unclearCue, status: 'NOT_YET_OPEN' };
  }
  return { hasDates: true, bookStart, bookEnd, openNowCue, unclearCue, status: 'OPEN' };
}

function extractProgramBookingWindowInfo(program, hotel, pTitle, pFallbackYear, todayIso, earliestStayFrom = '') {
  if (program?.bookingWindowUnverified === true || program?.booking_window_unverified === true) {
    return { status: 'UNVERIFIED_BOOKING_WINDOW', bookStart: '', bookEnd: '', reason: 'Chưa rõ ngày mở đặt · Cần kiểm tra Sales' };
  }
  const directEnd = String(program?.bookTo ?? program?.bookingTo ?? program?.book_end ?? program?.bookEnd ?? '').trim().slice(0, 10);
  const directStart = String(program?.bookFrom ?? program?.bookingFrom ?? program?.bookStart ?? program?.book_start ?? '').trim().slice(0, 10);
  const hasDirectEnd = /^\d{4}-\d{2}-\d{2}$/.test(directEnd);
  const hasDirectStart = /^\d{4}-\d{2}-\d{2}$/.test(directStart);
  if (hasDirectEnd || hasDirectStart) {
    if (hasDirectEnd && directEnd < todayIso) return { status: 'EXPIRED', bookStart: hasDirectStart ? directStart : '', bookEnd: directEnd, reason: 'Hết hạn đặt' };
    if (hasDirectStart && directStart > todayIso) return { status: 'NOT_YET_OPEN', bookStart: directStart, bookEnd: hasDirectEnd ? directEnd : '', reason: `Mở đặt từ ${directStart.slice(8, 10)}/${directStart.slice(5, 7)}/${directStart.slice(0, 4)}` };
    return { status: 'OPEN', bookStart: hasDirectStart ? directStart : '', bookEnd: hasDirectEnd ? directEnd : '', reason: '' };
  }

  // 1. Check program-level booking clauses (bookingPeriod, title, conditions, notes, table preHeaderRows)
  const progSources = [];
  if (program?.bookingPeriod) progSources.push(String(program.bookingPeriod));
  const titleClause = extractBookingClauseText(pTitle);
  if (titleClause) progSources.push(titleClause);
  for (const list of [program?.conditions, program?.notes]) {
    for (const item of (Array.isArray(list) ? list : [])) {
      const t = typeof item === 'string' ? item : item?.text;
      const cl = extractBookingClauseText(t);
      if (cl) progSources.push(cl);
    }
  }
  for (const tbl of (Array.isArray(program?.prices) ? program.prices : [])) {
    for (const pre of (Array.isArray(tbl?.preHeaderRows) ? tbl.preHeaderRows : [])) {
      const cl = extractBookingClauseText(pre);
      if (cl) progSources.push(cl);
    }
  }
  if (progSources.length) {
    const evalProg = evaluateBookingClauseText(progSources.join('\n'), pFallbackYear, todayIso);
    if (evalProg.status === 'EXPIRED') return { status: 'EXPIRED', bookStart: evalProg.bookStart, bookEnd: evalProg.bookEnd, reason: 'Hết hạn đặt' };
    if (evalProg.status === 'NOT_YET_OPEN') {
      const d = evalProg.bookStart;
      return { status: 'NOT_YET_OPEN', bookStart: d, bookEnd: evalProg.bookEnd, reason: `Mở đặt từ ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` };
    }
    if (evalProg.status === 'OPEN') return { status: 'OPEN', bookStart: evalProg.bookStart, bookEnd: evalProg.bookEnd, reason: '' };
    if (evalProg.status === 'UNVERIFIED' && (!earliestStayFrom || earliestStayFrom > todayIso)) {
      return { status: 'UNVERIFIED_BOOKING_WINDOW', bookStart: '', bookEnd: '', reason: 'Chưa rõ ngày mở đặt · Cần kiểm tra Sales' };
    }
  }

  // 2. Fallback to hotel-level bookingPeriod (B6)
  const hotelBookRaw = pickHotelBookingClauseForProgram(hotel?.bookingPeriod || '', pFallbackYear);
  if (hotelBookRaw) {
    const evalHotel = evaluateBookingClauseText(hotelBookRaw, pFallbackYear, todayIso);
    if (evalHotel.status === 'EXPIRED') return { status: 'EXPIRED', bookStart: evalHotel.bookStart, bookEnd: evalHotel.bookEnd, reason: 'Hết hạn đặt' };
    if (evalHotel.status === 'NOT_YET_OPEN') {
      const d = evalHotel.bookStart;
      return { status: 'NOT_YET_OPEN', bookStart: d, bookEnd: evalHotel.bookEnd, reason: `Mở đặt từ ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` };
    }
    if (evalHotel.status === 'UNVERIFIED') {
      // If the program has already entered its active stay period (earliestStayFrom <= todayIso), it is already open (e.g. Wyndham 20/12/2026..31/10/2027, Regent HĐ 2026)
      if (earliestStayFrom && earliestStayFrom <= todayIso) {
        return { status: 'OPEN', bookStart: '', bookEnd: '', reason: '' };
      }
      return { status: 'UNVERIFIED_BOOKING_WINDOW', bookStart: '', bookEnd: '', reason: 'Chưa rõ ngày mở đặt · Cần kiểm tra Sales' };
    }
    if (evalHotel.status === 'OPEN') return { status: 'OPEN', bookStart: evalHotel.bookStart, bookEnd: evalHotel.bookEnd, reason: '' };
  }

  return { status: 'OPEN', bookStart: '', bookEnd: '', reason: '' };
}

function isProgramStoppedForSale(p, pTitle = '') {
  if (!p || typeof p !== 'object') return false;
  if (p.stopSale === true || p.stop_sale === true || p.discontinued === true) return true;
  const st = String(p.status || '').trim().toUpperCase();
  if (st === 'STOP_SALE' || st === 'STOP_SELL' || st === 'DISCONTINUED' || st === 'PAUSED_ERROR') return true;
  const f = normFold(pTitle || p.title || p.label || '');
  return /\b(?:DUNG\s*BAN|NGUNG\s*BAN|KHONG\s*CON\s*BAN|STOP\s*SALE|STOP\s*SELL)\b/.test(f);
}

function isDomesticOrAllMarketEligible({ program = null, row = null, rate = null, tableTitle = '', pTitle = '', preHeaderText = '' } = {}) {
  const combinedRaw = [pTitle, tableTitle, preHeaderText, row?.room, rate?.colLabel, program?.market, program?.marketLabel, row?.market, rate?.market].filter(Boolean).join(' ');
  const combinedStripped = stripMarketExclusionTail(combinedRaw);
  const f = normFold(combinedStripped);
  const colMarket = extractRawMarketInfo(String(rate?.colLabel || ''));
  if (colMarket?.market === 'inbound') return false;
  const progMarket = extractRawMarketInfo(`${pTitle} ${tableTitle} ${preHeaderText}`);
  if (progMarket?.market === 'inbound') return false;
  if (/\b(?:ALL\s*MARKETS?|TAT\s*CA\s*(?:CAC\s*)?THI\s*TRUONG|THI\s*TRUONG\s*CHUNG|MOI\s*THI\s*TRUONG|TAT\s*CA\s*(?:CAC\s*)?QUOC\s*TICH|NOI\s*DIA\s*(?:&|VA)\s*(?:QUOC\s*TE|INBOUND)|CHAU\s*A)\b/.test(f)) {
    return true;
  }
  const detected = detectRowOrProgramMarket({ program, row, tableTitle });
  if (detected === 'inbound') return false;
  return true;
}

function classifyRateCardEligibility({ program = null, row = null, rate = null, tableTitle = '', pTitle = '', preHeaderText = '' } = {}) {
  const colCond = parseRateColumnCondition(rate?.colLabel || '');
  const titleCond = parseRateColumnCondition(`${pTitle} ${tableTitle}`);
  const minRooms = rate?.minRooms ?? rate?.min_rooms ?? rate?.condition?.minRooms ?? colCond.minRooms ?? titleCond.minRooms ?? null;
  const minLeadDays = Math.max(
    Number(rate?.minLeadDays ?? rate?.min_lead_days ?? rate?.condition?.minLeadDays ?? 0) || 0,
    Number(colCond.minLeadDays ?? 0) || 0,
    Number(titleCond.minLeadDays ?? 0) || 0,
    Number(program?.minLeadDays ?? program?.min_lead_days ?? 0) || 0
  );
  const segRaw = normFold(rate?.segment ?? program?.segment ?? '');
  const isGit = Boolean(
    segRaw === 'GIT'
    || (minRooms !== null && minRooms >= 5)
    || /\b(?:GIT|KHACH\s*DOAN|DOAN\s*KHACH|GROUP\s*RATE)\b/.test(normFold(`${pTitle} ${tableTitle} ${rate?.colLabel || ''}`))
  );
  const hasMinRooms = Number.isFinite(Number(minRooms)) && Number(minRooms) >= 2;
  const colNormForEb = normFold(rate?.colLabel || '');
  const isExplicitNormalRateCol = /\b(?:GIA\s*THUONG|GIA\s*CO\s*BAN|STANDARD\s*RATE|BASE\s*RATE|NORMAL\s*RATE)\b/.test(colNormForEb)
    && !colCond.minLeadDays
    && !/\b(?:EARLY\s*BIRD|DAT\s*SOM|\bEB\s*\d)\b/.test(colNormForEb);
  const isEarlyBird = !isExplicitNormalRateCol && Boolean(
    minLeadDays > 0
    || rate?.earlyBird === true
    || rate?.early_bird === true
    || program?.earlyBird === true
    || /\b(?:EARLY\s*BIRD|DAT\s*SOM|EB\s*[-–—]?\s*\d{1,3})\b/.test(normFold(`${pTitle} ${tableTitle} ${rate?.colLabel || ''}`))
  );
  const isDomesticOk = isDomesticOrAllMarketEligible({ program, row, rate, tableTitle, pTitle, preHeaderText });
  const isInboundOnly = !isDomesticOk;
  const isConditional = isGit || hasMinRooms || isEarlyBird || isInboundOnly;
  let conditionLabel = '';
  if (isConditional) {
    const parts = [];
    if (isEarlyBird) {
      const mRange = /trước\s*(\d{1,3}\s*[-–—]\s*\d{1,3}\s*ngày)/iu.exec(String(rate?.colLabel || pTitle || ''));
      if (mRange) parts.push(`Đặt trước ${mRange[1]}`);
      else if (minLeadDays > 0) parts.push(`Đặt trước ≥${minLeadDays} ngày`);
      else parts.push('Đặt sớm (Early Bird)');
    }
    if (isGit) {
      parts.push(minRooms && minRooms >= 5 ? `Khách đoàn từ ${minRooms} phòng` : 'Khách đoàn GIT');
    } else if (hasMinRooms) {
      parts.push(`Từ ${minRooms} phòng`);
    }
    if (isInboundOnly) {
      parts.push('Thị trường Inbound');
    }
    conditionLabel = parts.join(' · ');
  }
  return { isConditional, isGit, hasMinRooms, isEarlyBird, isInboundOnly, minLeadDays, minRooms, conditionLabel };
}

function pickBestFromPoolWithMinNightsRuleA(pool) {
  if (!Array.isArray(pool) || !pool.length) return null;
  const noMinNights = pool.filter(w => !(Number(w.minNights || 0) >= 2));
  const targetPool = noMinNights.length ? noMinNights : pool;
  const best = targetPool.reduce((a, b) => {
    if (b.p !== a.p) return b.p < a.p ? b : a;
    return (Number(b.minNights || 0) < Number(a.minNights || 0)) ? b : a;
  });
  const effMinNights = noMinNights.length ? null : (Number(best.minNights || 0) >= 2 ? Math.round(Number(best.minNights)) : null);
  return {
    best,
    fromPriceMinNights: effMinNights,
    minNightsLabel: effMinNights ? `Tối thiểu ${effMinNights} đêm` : ''
  };
}

export function computeActiveMinRoomPrice(hotel, todayIsoArg) {
  if (!hotel || typeof hotel !== 'object') {
    return {
      price: null,
      amount: null,
      status: 'CONTACT',
      kind: null,
      fromPriceMinNights: null,
      minNights: null,
      minNightsLabel: '',
      needsBookingWindowVerification: false,
      bookingWindowUnverified: false,
      bookingVerificationWarning: ''
    };
  }
  const todayIso = todayIsoArg || getVietnamTodayIso();
  const healedHotel = (Array.isArray(hotel.programs) || hotel.sheetMirror) ? healHotelProgramsV68(hotel) : hotel;
  const progs = Array.isArray(healedHotel.programs) ? healedHotel.programs : [];
  if (progs.length) {
    const activeWin = [], conditionalWin = [], unverifiedBookingWin = [], expiredWin = [];
    const hotelStayWins = extractExplicitWindows(String(healedHotel.stayPeriod || '') + '\n' + String(healedHotel.bookingPeriod || ''));
    const hotelStopSales = Array.isArray(healedHotel.stopSales) ? healedHotel.stopSales : [];
    for (const p of progs) {
      if (!p || p.expired === true || isNonRoomProgram(p)) continue;
      const pTitle = String(p.title ?? p.label ?? '');
      if (isProgramStoppedForSale(p, pTitle)) continue;
      const pYears = extractYearsFromText(pTitle);
      const pFallbackYear = pYears.length === 1 ? pYears[0] : null;
      const pTitleWins = extractExplicitWindows(pTitle);
      const pCondWins = extractProgramValidityWindows(p, pFallbackYear);
      const filteredHotelWins = filterStayWindowsForProgramYear(hotelStayWins, pFallbackYear);
      const stayWins = pTitleWins.length ? pTitleWins : (pCondWins.length ? pCondWins : filteredHotelWins);
      const progBo = extractProgramSemanticBlackouts(p, pTitle, String(healedHotel.stayPeriod || ''), '', pFallbackYear, stayWins);
      const progStopSales = [...hotelStopSales, ...(Array.isArray(p.stopSales) ? p.stopSales : [])];
      const dateScopedMinRules = extractDateScopedMinNightsRules(p, pFallbackYear, stayWins);
      const healedTables = (p.prices || []).map(tbl => ({ ...tbl, rows: mergeSplitWeekdayRoomRows(tbl?.rows || []) }));

      // Determine earliest stay-from across all valid rate periods in this program so we know if it is already in its active stay season
      let progEarliestStayFrom = '';
      for (const tbl of healedTables) {
        for (const row of (tbl.rows || [])) {
          if (isNonRoomRowName(row?.room)) continue;
          for (const r of (row?.rates || [])) {
            if (!r || isSurchargeColumn(r.colLabel, r) || !integer(r.amount, 150000, limit)) continue;
            const hp = resolveRatePeriodWithFallback(r, pFallbackYear, stayWins, progBo);
            for (const sp of (Array.isArray(hp?.periods) ? hp.periods : [])) {
              if (sp?.from && (!progEarliestStayFrom || sp.from < progEarliestStayFrom)) {
                progEarliestStayFrom = sp.from;
              }
            }
          }
        }
      }
      if (!progEarliestStayFrom && stayWins.length) {
        for (const sw of stayWins) {
          if (sw?.from && (!progEarliestStayFrom || sw.from < progEarliestStayFrom)) {
            progEarliestStayFrom = sw.from;
          }
        }
      }

      const bookInfo = extractProgramBookingWindowInfo(p, healedHotel, pTitle, pFallbackYear, todayIso, progEarliestStayFrom);
      const bookingExpired = bookInfo.status === 'EXPIRED';
      const bookingUnverifiedOrFuture = bookInfo.status === 'UNVERIFIED_BOOKING_WINDOW' || bookInfo.status === 'NOT_YET_OPEN';

      let progMax = 0;
      for (const tbl of healedTables) {
        for (const row of (tbl.rows || [])) {
          if (isNonRoomRowName(row?.room)) continue;
          for (const r of (row?.rates || [])) {
            if (r && !isSurchargeColumn(r.colLabel, r) && integer(r.amount, 150000, limit) && r.amount > progMax) progMax = r.amount;
          }
        }
      }
      for (const tbl of healedTables) {
        const preHeaderText = Array.isArray(tbl.preHeaderRows) ? tbl.preHeaderRows.join(' ') : '';
        const tblRates = (tbl.rows || []).filter(row => !isNonRoomRowName(row?.room)).flatMap(row => (row?.rates || []).filter(r => r && !isSurchargeColumn(r.colLabel, r) && integer(r.amount, 150000, limit)));
        if (!tblRates.length) continue;
        const tblMax = tblRates.reduce((m, r) => Math.max(m, r.amount), 0);
        const allColsWkndHol = tblRates.every(r => r.period?.days === 'weekend' || /\b(?:CUOI TUAN|WEEKEND|NGAY LE|HOLIDAY|LE[\s/&-]*TET|PHU THU|SURCHARGE|T6|T7|THU 6|THU 7)\b/.test(normFold(r.colLabel)));
        if (progMax >= 1500000 && allColsWkndHol && tblMax <= progMax * 0.45) continue;
        for (const row of (tbl.rows || [])) {
          if (isNonRoomRowName(row?.room)) continue;
          const validRowRates = (row?.rates || []).filter(r => r && !isSurchargeColumn(r.colLabel, r) && integer(r.amount, 150000, limit));
          const maxRowAmt = validRowRates.reduce((m, r) => Math.max(m, r.amount), 0);
          const roomStopIntervals = collectRoomStopSaleIntervals(progStopSales, p.id || '', row?.room || '');
          const preparedRowRates = applySiblingHolidayBlackoutsToPrepared(
            validRowRates.map(r => ({ r, period: resolveRatePeriodWithFallback(r, pFallbackYear, stayWins, progBo) }))
          );
          for (const { r, period: healedPeriod } of preparedRowRates) {
            if (r.stopSale === true || r.cellStatus === 'STOP_SELL') continue;
            const colN = normFold(r.colLabel);
            const isWkndOrHol = r.period?.days === 'weekend' || /\b(?:CUOI TUAN|WEEKEND|NGAY LE|HOLIDAY|LE[\s/&-]*TET|PHU THU|SURCHARGE|T6|T7|THU 6|THU 7)\b/.test(colN);
            if (r.amount < 700000 && Math.max(maxRowAmt, progMax) >= 1100000 && (isWkndOrHol || r.amount < maxRowAmt * 0.55)) continue;
            const periods = Array.isArray(healedPeriod?.periods) ? healedPeriod.periods.filter(sp => sp && sp.to) : [];
            const needAllot = classifyProgramAllotmentNeed(pTitle, p.kind);
            const elig = classifyRateCardEligibility({ program: p, row, rate: r, tableTitle: tbl.title || '', pTitle, preHeaderText });
            if (bookingExpired) {
              expiredWin.push({ p: r.amount, k: p.kind || 'contract' });
              continue;
            }
            const ownMinNights = extractRateOwnMinNights(r, tbl);
            const buildEntry = (fromIso, toIso, effMinNights) => ({
              p: r.amount,
              f: fromIso || null,
              t: toIso || null,
              k: p.kind || 'contract',
              allot: needAllot,
              conditionLabel: elig.conditionLabel,
              minNights: effMinNights,
              bookingStatus: bookInfo.status,
              bookingReason: bookInfo.reason,
              meta: {
                programTitle: pTitle,
                room: String(row?.room || '').trim(),
                colLabel: String(r.colLabel || '').replace(/\s+/g, ' ').trim(),
                sourceCell: r.source || '',
                stayFrom: fromIso || '',
                stayTo: toIso || '',
                minNights: effMinNights,
                minRooms: elig.minRooms,
                minLeadDays: elig.minLeadDays,
                marketTag: elig.isInboundOnly ? 'Inbound' : 'FIT nội địa / All'
              }
            });

            if (!periods.length) {
              const entry = buildEntry(null, null, ownMinNights);
              if (elig.isConditional) conditionalWin.push(entry);
              else if (bookingUnverifiedOrFuture) unverifiedBookingWin.push(entry);
              else activeWin.push(entry);
            } else {
              const validSp = periods.filter(sp => sp.to >= todayIso);
              if (!validSp.length) {
                expiredWin.push({ p: r.amount, k: p.kind || 'contract' });
                continue;
              }
              const blackoutIntervals = normalizeIsoIntervals(healedPeriod?.blackouts || []);
              const blockedIntervals = normalizeIsoIntervals([
                ...blackoutIntervals.map(([a, b]) => ({ from: new Date(a * DAY).toISOString().slice(0, 10), to: new Date(b * DAY).toISOString().slice(0, 10) })),
                ...roomStopIntervals.map(([a, b]) => ({ from: new Date(a * DAY).toISOString().slice(0, 10), to: new Date(b * DAY).toISOString().slice(0, 10) }))
              ]);
              const activeIntervals = subtractDayIntervals(normalizeIsoIntervals(validSp, todayIso), blockedIntervals);
              if (!activeIntervals.length) {
                // 100% of remaining stay days are blacked out or stop-sold
                continue;
              }
              const effMinNights = computeEffectiveIntervalMinNights(activeIntervals, ownMinNights, dateScopedMinRules);
              const firstSp = validSp.reduce((bestSp, sp) => (!bestSp || (sp.from && sp.from < bestSp.from) ? sp : bestSp), null);
              const latestTo = validSp.reduce((mx, sp) => (sp.to > mx ? sp.to : mx), '');
              const entry = buildEntry(firstSp?.from || null, latestTo || null, effMinNights);
              if (elig.isConditional) conditionalWin.push(entry);
              else if (bookingUnverifiedOrFuture) unverifiedBookingWin.push(entry);
              else activeWin.push(entry);
            }
          }
        }
      }
    }

    const bestUnverifiedPick = pickBestFromPoolWithMinNightsRuleA(unverifiedBookingWin);
    const unverifiedMeta = bestUnverifiedPick ? {
      price: bestUnverifiedPick.best.p,
      programTitle: bestUnverifiedPick.best.meta?.programTitle || '',
      room: bestUnverifiedPick.best.meta?.room || '',
      sourceCell: bestUnverifiedPick.best.meta?.sourceCell || '',
      minNights: bestUnverifiedPick.fromPriceMinNights,
      stayFrom: bestUnverifiedPick.best.f || '',
      stayTo: bestUnverifiedPick.best.t || '',
      bookingStatus: bestUnverifiedPick.best.bookingStatus,
      reason: bestUnverifiedPick.best.bookingReason
    } : null;

    if (activeWin.length) {
      const picked = pickBestFromPoolWithMinNightsRuleA(activeWin);
      const { best, fromPriceMinNights, minNightsLabel } = picked;
      const hasCheaperOrOtherUnverified = Boolean(unverifiedMeta);
      const warnText = hasCheaperOrOtherUnverified
        ? `${unverifiedMeta.programTitle || 'Chương trình tương lai'} (${fmtVndCompact(unverifiedMeta.price)}) ${unverifiedMeta.reason || 'chưa rõ ngày mở đặt — cần SP xác minh'}`
        : '';
      return {
        price: best.p,
        amount: best.p,
        status: 'ACTIVE',
        isConditional: false,
        conditionLabel: '',
        kind: best.k,
        fromPriceMinNights,
        minNights: fromPriceMinNights,
        minNightsLabel,
        needsSalesAllotmentCheck: Boolean(best.allot),
        allotmentStatus: best.allot ? 'NEEDS_SALES_CHECK' : 'STANDARD',
        allotmentLabel: best.allot ? 'Cần Sales kiểm' : '',
        needsBookingWindowVerification: hasCheaperOrOtherUnverified,
        bookingWindowUnverified: false,
        bookingVerificationWarning: warnText,
        unverifiedFutureCandidate: unverifiedMeta,
        selectedMeta: best.meta
      };
    }
    if (unverifiedBookingWin.length) {
      const { best, fromPriceMinNights, minNightsLabel } = bestUnverifiedPick;
      const lblParts = [best.bookingReason || 'Chưa rõ ngày mở đặt · Cần kiểm tra Sales', minNightsLabel].filter(Boolean);
      const condLabel = lblParts.join(' · ');
      return {
        price: best.p,
        amount: best.p,
        status: 'CONDITIONAL',
        isConditional: true,
        conditionLabel: condLabel,
        displayPrice: `Từ ${fmtVndCompact(best.p)} (${condLabel})`,
        kind: best.k,
        fromPriceMinNights,
        minNights: fromPriceMinNights,
        minNightsLabel,
        needsSalesAllotmentCheck: Boolean(best.allot),
        allotmentStatus: best.allot ? 'NEEDS_SALES_CHECK' : 'STANDARD',
        allotmentLabel: best.allot ? 'Cần Sales kiểm' : '',
        needsBookingWindowVerification: true,
        bookingWindowUnverified: true,
        bookingVerificationWarning: condLabel,
        unverifiedFutureCandidate: unverifiedMeta,
        selectedMeta: best.meta
      };
    }
    if (conditionalWin.length) {
      const picked = pickBestFromPoolWithMinNightsRuleA(conditionalWin);
      const { best: bestCond, fromPriceMinNights, minNightsLabel } = picked;
      const baseCond = bestCond.conditionLabel || 'Áp dụng có điều kiện';
      const condLabel = minNightsLabel ? `${baseCond} · ${minNightsLabel}` : baseCond;
      return {
        price: bestCond.p,
        amount: bestCond.p,
        status: 'CONDITIONAL',
        isConditional: true,
        conditionLabel: condLabel,
        displayPrice: `Từ ${fmtVndCompact(bestCond.p)} (${condLabel})`,
        kind: bestCond.k,
        fromPriceMinNights,
        minNights: fromPriceMinNights,
        minNightsLabel,
        needsSalesAllotmentCheck: Boolean(bestCond.allot),
        allotmentStatus: bestCond.allot ? 'NEEDS_SALES_CHECK' : 'STANDARD',
        allotmentLabel: bestCond.allot ? 'Cần Sales kiểm' : '',
        needsBookingWindowVerification: false,
        bookingWindowUnverified: false,
        bookingVerificationWarning: '',
        selectedMeta: bestCond.meta
      };
    }
    if (expiredWin.length) {
      return {
        price: null,
        amount: null,
        status: 'EXPIRED',
        kind: null,
        fromPriceMinNights: null,
        minNights: null,
        minNightsLabel: '',
        needsBookingWindowVerification: false,
        bookingWindowUnverified: false,
        bookingVerificationWarning: ''
      };
    }
    return {
      price: null,
      amount: null,
      status: 'CONTACT',
      kind: null,
      fromPriceMinNights: null,
      minNights: null,
      minNightsLabel: '',
      needsBookingWindowVerification: false,
      bookingWindowUnverified: false,
      bookingVerificationWarning: ''
    };
  }
  const windows = Array.isArray(hotel.pw) ? hotel.pw : [];
  if (windows.length) {
    const active = windows.filter(w => {
      if (!w || w.stop === true || w.stopSale === true) return false;
      if (!integer(w.p, 150000, limit)) return false;
      const stayOk = !w.t || w.t >= todayIso;
      const bookEndOk = !w.b || w.b >= todayIso;
      const bookStartOk = !w.bf || w.bf <= todayIso;
      return stayOk && bookEndOk && bookStartOk;
    }).map(w => ({ ...w, minNights: Number(w.mn ?? w.minNights ?? w.min_nights ?? 0) || 0 }));
    if (active.length) {
      const picked = pickBestFromPoolWithMinNightsRuleA(active);
      const { best, fromPriceMinNights, minNightsLabel } = picked;
      const needAllot = classifyProgramAllotmentNeed('', best.k || '');
      return {
        price: best.p,
        amount: best.p,
        status: 'ACTIVE',
        kind: best.k || 'contract',
        fromPriceMinNights,
        minNights: fromPriceMinNights,
        minNightsLabel,
        needsSalesAllotmentCheck: needAllot,
        allotmentStatus: needAllot ? 'NEEDS_SALES_CHECK' : 'STANDARD',
        allotmentLabel: needAllot ? 'Cần Sales kiểm' : '',
        needsBookingWindowVerification: false,
        bookingWindowUnverified: false,
        bookingVerificationWarning: ''
      };
    }
    // Defensive check: if cached pw[] was truncated to 2026 while card stayPeriod explicitly runs into >= todayIso (e.g. 2027)
    if (hotel.expired !== true && hotel.stayPeriod) {
      const spWins = extractExplicitWindows(String(hotel.stayPeriod)).filter(w => w?.to && w.to >= todayIso);
      if (spWins.length) {
        const pricedWins = windows.filter(w => w && integer(w.p, 150000, limit));
        const bestPrice = integer(hotel.minPrice, 150000, limit)
          ? hotel.minPrice
          : (pricedWins.length ? pricedWins.reduce((m, w) => Math.min(m, w.p), Infinity) : null);
        if (integer(bestPrice, 150000, limit)) {
          const bestK = (pricedWins[0]?.k) || 'contract';
          const needAllot = classifyProgramAllotmentNeed('', bestK);
          return {
            price: bestPrice,
            amount: bestPrice,
            status: 'ACTIVE',
            kind: bestK,
            fromPriceMinNights: null,
            minNights: null,
            minNightsLabel: '',
            needsSalesAllotmentCheck: needAllot,
            allotmentStatus: needAllot ? 'NEEDS_SALES_CHECK' : 'STANDARD',
            allotmentLabel: needAllot ? 'Cần Sales kiểm' : '',
            needsBookingWindowVerification: false,
            bookingWindowUnverified: false,
            bookingVerificationWarning: ''
          };
        }
      }
    }
    return {
      price: null,
      amount: null,
      status: 'EXPIRED',
      kind: null,
      fromPriceMinNights: null,
      minNights: null,
      minNightsLabel: '',
      needsBookingWindowVerification: false,
      bookingWindowUnverified: false,
      bookingVerificationWarning: ''
    };
  }
  if (integer(hotel.minPrice, 150000, limit)) {
    return {
      price: hotel.minPrice,
      amount: hotel.minPrice,
      status: 'ACTIVE',
      kind: 'contract',
      fromPriceMinNights: null,
      minNights: null,
      minNightsLabel: '',
      needsBookingWindowVerification: false,
      bookingWindowUnverified: false,
      bookingVerificationWarning: ''
    };
  }
  return {
    price: null,
    amount: null,
    status: 'CONTACT',
    kind: null,
    fromPriceMinNights: null,
    minNights: null,
    minNightsLabel: '',
    needsBookingWindowVerification: false,
    bookingWindowUnverified: false,
    bookingVerificationWarning: ''
  };
}

export function computeSafeMinRoomPrice(hotel, todayIsoArg) {
  const res = computeActiveMinRoomPrice(hotel, todayIsoArg);
  return res.price;
}

/**
 * The 19 (#18 P1) + The 32 (#12 M12): Unified O(N) card price resolver shared across Catalog,
 * Recommended Products, and Detail.
 * Picks the lowest price across ALL valid open-for-booking windows (including future stay windows),
 * excluding expired / stop-sale / GIT / minRooms>=2 / Early Bird / Inbound-only / unverified booking-open windows,
 * and applying Min-Nights Rule A (prefer minNights<=1; label "Tối thiểu X đêm" only when 100% require >=2).
 */
export function resolveEffectiveFromPriceForCard(hotelSummary, todayIsoArg = null) {
  if (!hotelSummary || typeof hotelSummary !== 'object') {
    return {
      price: null,
      amount: null,
      status: 'CONTACT',
      kind: null,
      marketTag: '',
      source: 'none',
      fromPriceMinNights: null,
      minNights: null,
      minNightsLabel: '',
      needsSalesAllotmentCheck: false,
      allotmentStatus: 'STANDARD',
      allotmentLabel: '',
      needsBookingWindowVerification: false,
      bookingWindowUnverified: false,
      bookingVerificationWarning: ''
    };
  }
  const todayIso = getVietnamTodayIso(todayIsoArg);

  // 1. Full detail doc with programs[] -> authoritative engine calculation
  if (Array.isArray(hotelSummary.programs) && hotelSummary.programs.length) {
    const res = computeActiveMinRoomPrice(hotelSummary, todayIso);
    return {
      ...res,
      marketTag: res.marketTag || '',
      source: 'programs',
      fromPriceMinNights: res.fromPriceMinNights ?? null,
      minNights: res.minNights ?? res.fromPriceMinNights ?? null,
      minNightsLabel: res.minNightsLabel || '',
      needsSalesAllotmentCheck: Boolean(res.needsSalesAllotmentCheck),
      allotmentStatus: res.allotmentStatus || (res.needsSalesAllotmentCheck ? 'NEEDS_SALES_CHECK' : 'STANDARD'),
      allotmentLabel: res.allotmentLabel || (res.needsSalesAllotmentCheck ? 'Cần Sales kiểm' : ''),
      needsBookingWindowVerification: Boolean(res.needsBookingWindowVerification),
      bookingWindowUnverified: Boolean(res.bookingWindowUnverified),
      bookingVerificationWarning: res.bookingVerificationWarning || ''
    };
  }

  // 2. Compact precomputed effectiveRateWindows[] (Wave 0 buildCompactEffectiveRateWindows / catalog-edge index)
  const effWindows = Array.isArray(hotelSummary.effectiveRateWindows) ? hotelSummary.effectiveRateWindows : [];
  if (effWindows.length) {
    const normIso = (v) => {
      const s = String(v || '').trim().slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
    };
    const priced = [];
    const activeStandard = [];
    const activeUnverifiedBooking = [];
    const activeConditional = [];
    for (const w of effWindows) {
      if (!w || typeof w !== 'object') continue;
      if (w.stop === true || w.stopSale === true) continue;
      const p = Math.round(Number(w.p ?? w.minPrice ?? w.price ?? w.amount));
      if (!integer(p, 150000, limit)) continue;
      const f = normIso(w.f ?? w.from ?? w.stayFrom ?? w.validFrom);
      const t = normIso(w.t ?? w.to ?? w.stayTo ?? w.validTo);
      const bf = normIso(w.bf ?? w.bookFrom ?? w.bookStart ?? w.bookingFrom);
      const b = normIso(w.b ?? w.bookTo ?? w.bookingTo ?? w.bookEnd);
      const k = String(w.k ?? w.kind ?? 'contract').trim() || 'contract';
      const m = String(w.m ?? w.marketTag ?? w.market ?? '').trim();
      const seg = normFold(w.seg ?? w.segment ?? 'FIT') || 'FIT';
      const lead = Number(w.lead ?? w.minLeadDays ?? w.min_lead_days ?? 0) || 0;
      const minRooms = Number(w.mr ?? w.minRooms ?? w.min_rooms ?? 0) || 0;
      const minNights = Number(w.mn ?? w.minNights ?? w.min_nights ?? 0) || 0;
      const mStripped = stripMarketExclusionTail(m);
      const mFold = normFold(mStripped);
      const isAllMkt = !mFold || /\b(?:ALL|TAT\s*CA|THI\s*TRUONG\s*CHUNG|NOI\s*DIA|DOMESTIC|VIET\s*NAM|CHAU\s*A)\b/.test(mFold);
      const isInboundOnly = !isAllMkt && /\b(?:INBOUND|QUOC\s*TE|NUOC\s*NGOAI|KOREA|CHINA|TIENG\s*TRUNG|TAIWAN|HONG\s*KONG|MACAU|JAPAN|INDIA|OTHER|HAN|TRUNG|CIS|POLAND|BA\s*LAN|RUS|RUSSIA|NGA|MONGOLIA|MONG\s*CO)\b/.test(mFold);
      const isGit = seg === 'GIT' || w.isGit === true || minRooms >= 5;
      const hasMinRooms = minRooms >= 2;
      const isEarlyBird = lead > 0 || w.isEarlyBird === true;
      const isConditional = isGit || hasMinRooms || isEarlyBird || isInboundOnly;
      const isBookingNotYetOpen = Boolean(bf && bf > todayIso);
      const isBookingUnverified = Boolean(
        w.bookingWindowUnverified === true
        || w.unverifiedBooking === true
        || (w.bookingPeriod && UNCLEAR_BOOKING_WINDOW_RE.test(normFold(w.bookingPeriod)) && (!f || f > todayIso))
      );
      const bookingReason = isBookingNotYetOpen
        ? `Mở đặt từ ${bf.slice(8, 10)}/${bf.slice(5, 7)}/${bf.slice(0, 4)}`
        : (isBookingUnverified ? (String(w.bookingReason || '').trim() || 'Chưa rõ ngày mở đặt · Cần kiểm tra Sales') : '');
      const condLabel = String(w.cond ?? w.conditionLabel ?? '').trim() || (
        isConditional
          ? [
            isEarlyBird ? (lead > 0 ? `Đặt trước ≥${lead} ngày` : 'Đặt sớm (Early Bird)') : '',
            isGit ? (minRooms >= 5 ? `Khách đoàn từ ${minRooms} phòng` : 'Khách đoàn GIT') : (hasMinRooms ? `Từ ${minRooms} phòng` : ''),
            isInboundOnly ? 'Thị trường Inbound' : ''
          ].filter(Boolean).join(' · ')
          : ''
      );
      const rec = { p, f, t, bf, b, k, m, minNights: minNights >= 2 ? Math.round(minNights) : 0, isConditional, condLabel, bookingReason };
      priced.push(rec);
      const stayActive = !t || t >= todayIso;
      const bookEndActive = !b || b >= todayIso;
      if (stayActive && bookEndActive) {
        if (isConditional) activeConditional.push(rec);
        else if (isBookingNotYetOpen || isBookingUnverified) activeUnverifiedBooking.push(rec);
        else activeStandard.push(rec);
      }
    }
    const bestUnv = pickBestFromPoolWithMinNightsRuleA(activeUnverifiedBooking);
    if (activeStandard.length) {
      const picked = pickBestFromPoolWithMinNightsRuleA(activeStandard);
      const { best, fromPriceMinNights, minNightsLabel } = picked;
      const needAllot = classifyProgramAllotmentNeed('', best.k);
      const hasUnv = Boolean(bestUnv);
      return {
        price: best.p,
        amount: best.p,
        status: 'ACTIVE',
        isConditional: false,
        conditionLabel: '',
        kind: best.k,
        marketTag: resolveMarketTagLabel(best.m) || best.m,
        source: 'effectiveRateWindows',
        fromPriceMinNights,
        minNights: fromPriceMinNights,
        minNightsLabel,
        needsSalesAllotmentCheck: needAllot,
        allotmentStatus: needAllot ? 'NEEDS_SALES_CHECK' : 'STANDARD',
        allotmentLabel: needAllot ? 'Cần Sales kiểm' : '',
        needsBookingWindowVerification: hasUnv,
        bookingWindowUnverified: false,
        bookingVerificationWarning: hasUnv ? `${fmtVndCompact(bestUnv.best.p)}: ${bestUnv.best.bookingReason}` : ''
      };
    }
    if (activeUnverifiedBooking.length) {
      const { best, fromPriceMinNights, minNightsLabel } = bestUnv;
      const needAllot = classifyProgramAllotmentNeed('', best.k);
      const condLabel = [best.bookingReason || 'Chưa rõ ngày mở đặt · Cần kiểm tra Sales', minNightsLabel].filter(Boolean).join(' · ');
      return {
        price: best.p,
        amount: best.p,
        status: 'CONDITIONAL',
        isConditional: true,
        conditionLabel: condLabel,
        displayPrice: `Từ ${fmtVndCompact(best.p)} (${condLabel})`,
        kind: best.k,
        marketTag: resolveMarketTagLabel(best.m) || best.m,
        source: 'effectiveRateWindows',
        fromPriceMinNights,
        minNights: fromPriceMinNights,
        minNightsLabel,
        needsSalesAllotmentCheck: needAllot,
        allotmentStatus: needAllot ? 'NEEDS_SALES_CHECK' : 'STANDARD',
        allotmentLabel: needAllot ? 'Cần Sales kiểm' : '',
        needsBookingWindowVerification: true,
        bookingWindowUnverified: true,
        bookingVerificationWarning: condLabel
      };
    }
    if (activeConditional.length) {
      const picked = pickBestFromPoolWithMinNightsRuleA(activeConditional);
      const { best, fromPriceMinNights, minNightsLabel } = picked;
      const needAllot = classifyProgramAllotmentNeed('', best.k);
      const baseCond = best.condLabel || 'Áp dụng có điều kiện';
      const condLabel = minNightsLabel ? `${baseCond} · ${minNightsLabel}` : baseCond;
      return {
        price: best.p,
        amount: best.p,
        status: 'CONDITIONAL',
        isConditional: true,
        conditionLabel: condLabel,
        displayPrice: `Từ ${fmtVndCompact(best.p)} (${condLabel})`,
        kind: best.k,
        marketTag: resolveMarketTagLabel(best.m) || best.m,
        source: 'effectiveRateWindows',
        fromPriceMinNights,
        minNights: fromPriceMinNights,
        minNightsLabel,
        needsSalesAllotmentCheck: needAllot,
        allotmentStatus: needAllot ? 'NEEDS_SALES_CHECK' : 'STANDARD',
        allotmentLabel: needAllot ? 'Cần Sales kiểm' : '',
        needsBookingWindowVerification: false,
        bookingWindowUnverified: false,
        bookingVerificationWarning: ''
      };
    }
    if (priced.length) {
      return {
        price: null,
        amount: null,
        status: 'EXPIRED',
        kind: null,
        marketTag: '',
        source: 'effectiveRateWindows',
        fromPriceMinNights: null,
        minNights: null,
        minNightsLabel: '',
        needsSalesAllotmentCheck: false,
        allotmentStatus: 'STANDARD',
        allotmentLabel: '',
        needsBookingWindowVerification: false,
        bookingWindowUnverified: false,
        bookingVerificationWarning: ''
      };
    }
  }

  // 3. Legacy index fallback (pw[] / stayPeriod / minPrice)
  const fallback = computeActiveMinRoomPrice(hotelSummary, todayIso);
  return {
    ...fallback,
    marketTag: fallback.marketTag || '',
    source: Array.isArray(hotelSummary.pw) && hotelSummary.pw.length ? 'pw' : 'minPrice',
    fromPriceMinNights: fallback.fromPriceMinNights ?? null,
    minNights: fallback.minNights ?? fallback.fromPriceMinNights ?? null,
    minNightsLabel: fallback.minNightsLabel || '',
    needsSalesAllotmentCheck: Boolean(fallback.needsSalesAllotmentCheck),
    allotmentStatus: fallback.allotmentStatus || (fallback.needsSalesAllotmentCheck ? 'NEEDS_SALES_CHECK' : 'STANDARD'),
    allotmentLabel: fallback.allotmentLabel || (fallback.needsSalesAllotmentCheck ? 'Cần Sales kiểm' : ''),
    needsBookingWindowVerification: Boolean(fallback.needsBookingWindowVerification),
    bookingWindowUnverified: Boolean(fallback.bookingWindowUnverified),
    bookingVerificationWarning: fallback.bookingVerificationWarning || ''
  };
}

const nightlyUnit = u => u === 'VND/room/night' || u === 'VND/villa/night' || u === 'VND/person/night';
const packageUnit = u => u === 'VND/package' || u === 'VND/room/package' || u === 'VND/villa/package';
const isVillaRoom = s => /\b(?:villa|biệt\s*thự|biet\s*thu|căn\s*\d|pool\s*villa)\b/iu.test(String(s || ''));
const isCruiseOrCombo = (hotel, p, room) => p?.kind === 'package' || /\b(?:du\s*thuyền|cruise|combo|trọn\s*gói)\b/iu.test([hotel?.hotelName, p?.title, p?.label, room].filter(Boolean).join(' '));

function defaultBedroomCountFromRoomName(roomName) {
  const s = normFold(roomName);
  if (!s) return null;
  const numMatch = s.match(/\b([1-9])\s*(?:PN|BR|BEDROOM|BEDROOMS|PHONG\s*NGU)\b/);
  if (numMatch) return Number(numMatch[1]);
  const wordMap = [['ONE', 1], ['TWO', 2], ['THREE', 3], ['FOUR', 4], ['FIVE', 5], ['SIX', 6], ['MOT', 1], ['HAI', 2], ['BA', 3], ['BON', 4], ['NAM', 5]];
  for (const [w, n] of wordMap) {
    if (new RegExp(`\\b${w}[ -]*(?:BEDROOM|BEDROOMS|PN|BR|PHONG\\s*NGU)\\b`).test(s)) return n;
  }
  return null;
}

function parseRoomOccupancySpec(roomRow, rawOccupancyArg = null, roomName = '') {
  const rawSrc = rawOccupancyArg !== null && rawOccupancyArg !== undefined ? rawOccupancyArg : roomRow?.occupancy;
  const brCount = defaultBedroomCountFromRoomName(roomName || roomRow?.room || '');
  const isFamilyNamed = !brCount && /\bFAMILY\b/i.test(String(roomName || roomRow?.room || ''));
  const defAdults = brCount ? Math.min(30, brCount * 2) : (isFamilyNamed ? 4 : 2);
  const defChildren = brCount ? Math.min(12, brCount * 2) : 2;

  if (rawSrc && typeof rawSrc === 'object') {
    const maxAdults = integer(rawSrc.maxAdults, 1, 30) ? rawSrc.maxAdults : defAdults;
    const maxChildren = integer(rawSrc.maxChildren, 0, 20) ? rawSrc.maxChildren : defChildren;
    const maxGuests = integer(rawSrc.maxGuests, maxAdults, 40) ? rawSrc.maxGuests : (maxAdults + maxChildren);
    const extraFee = Number.isSafeInteger(rawSrc.extraBedFee) ? rawSrc.extraBedFee : (Number.isSafeInteger(roomRow?.extraBedFee) ? roomRow.extraBedFee : null);
    const allowExtraBed = Boolean((rawSrc.allowExtraBed === true || roomRow?.allowExtraBed === true) && integer(extraFee, 10000, limit));
    return {
      minAdults: integer(rawSrc.minAdults, 1, maxAdults) ? rawSrc.minAdults : 1,
      maxAdults,
      maxChildren,
      maxGuests,
      allowExtraBed,
      maxExtraAdults: allowExtraBed ? (integer(rawSrc.maxExtraAdults, 1, 4) ? rawSrc.maxExtraAdults : 1) : 0,
      extraBedFee: allowExtraBed ? extraFee : null,
      inferred: false
    };
  }

  const raw = typeof rawSrc === 'string' ? rawSrc.trim() : '';
  const mRange = /(\d{1,2})\s*[-–—]\s*(\d{1,2})\s*(?:nl|người\s*lớn|nguoi\s*lon|người|nguoi|khách|khach|adults?|pax|a\b)/iu.exec(raw);
  const mAdult = mRange ? null : (/(\d{1,2})\s*(?:nl|người\s*lớn|nguoi\s*lon|người|nguoi|khách|khach|adults?|pax|a\b)/iu.exec(raw) || /^(\d{1,2})\b/.exec(raw));
  const noChild = /không\s*(?:nhận\s*)?trẻ\s*em|0\s*(?:te|trẻ|child)/iu.test(raw);
  const mChild = noChild ? null : /(\d{1,2})\s*(?:te|trẻ(?:\s*em)?|tre(?:\s*em)?|bé|be|child(?:ren)?|kids?|c\b)/iu.exec(raw);

  const maxAdults = mRange
    ? Math.min(30, Math.max(1, Number(mRange[2])))
    : (mAdult ? Math.min(30, Math.max(1, Number(mAdult[1]))) : defAdults);
  const maxChildren = noChild ? 0 : (mChild ? Math.min(15, Number(mChild[1])) : defChildren);
  const mTotalCap = /tối\s*đa\s*(\d{1,2})\s*(?:khách|người|pax)(?!\s*lớn)/iu.exec(raw);
  const maxGuests = mTotalCap
    ? Math.max(maxAdults, Math.min(40, Number(mTotalCap[1])))
    : Math.min(40, maxAdults + maxChildren);

  let allowExtraBed = false;
  let extraBedFee = null;
  if (roomRow?.allowExtraBed === true && integer(roomRow?.extraBedFee, 10000, limit)) {
    allowExtraBed = true;
    extraBedFee = roomRow.extraBedFee;
  } else if (/(?:kê\s*thêm|thêm\s*0?1?\s*giường\s*phụ|cho\s*phép\s*(?:kê\s*)?giường\s*phụ|\+\s*1\s*extra\s*bed)/iu.test(raw)) {
    const mFee = /(\d{1,3}(?:[.,]\d{3})+)\s*(?:đ|d|vnđ|vnd)?/i.exec(raw);
    if (mFee) {
      const parsedFee = Number(mFee[1].replace(/[.,]/g, ''));
      if (integer(parsedFee, 10000, limit)) {
        allowExtraBed = true;
        extraBedFee = parsedFee;
      }
    }
  }

  return {
    minAdults: 1,
    maxAdults,
    maxChildren,
    maxGuests,
    allowExtraBed,
    maxExtraAdults: allowExtraBed ? 1 : 0,
    extraBedFee,
    inferred: !mRange && !mAdult
  };
}

export function evaluateSurchargeLimits(params = {}) {
  return evaluateSurchargeLimitsModel04(params);
}

export function evaluateOccupancyForStay({
  roomRow = null,
  occupancy = null,
  roomName = '',
  program = null,
  detail = null,
  rooms = 1,
  adults = 2,
  children = 0,
  extraBedsRequested = 0,
  surchargeLimits = null,
  market = 'DOM'
} = {}) {
  const safeRooms = integer(Number(rooms), 1, 50) ? Number(rooms) : 1;
  const safeAdults = integer(Number(adults), 1, 250) ? Number(adults) : 2;
  const safeChildren = Math.max(0, Number.isInteger(Number(children)) ? Number(children) : 0);

  let resolvedRow = roomRow;
  if (!resolvedRow && roomName) {
    const targetKey = normalizeRoomKey(roomName);
    const progs = program ? [program] : (Array.isArray(detail?.programs) ? detail.programs : []);
    for (const p of progs) {
      if (!p || isNonRoomProgram(p)) continue;
      for (const tbl of (p.prices || [])) {
        const healedRows = mergeSplitWeekdayRoomRows(tbl?.rows || []);
        const hit = healedRows.find(r => r && (String(r.room || '').trim() === roomName || normalizeRoomKey(r.room) === targetKey));
        if (hit) { resolvedRow = hit; break; }
      }
      if (resolvedRow) break;
    }
  }

  const spec = parseRoomOccupancySpec(resolvedRow, occupancy, roomName || resolvedRow?.room || '');

  // Quy chuẩn 1 (28/12/2026): Evaluate 5-column Surcharge Limits when present on room/program/detail
  const activeLimits = [
    ...(Array.isArray(surchargeLimits) ? surchargeLimits : []),
    ...(Array.isArray(resolvedRow?.surchargeLimits) ? resolvedRow.surchargeLimits : []),
    ...(Array.isArray(program?.surchargeLimits) ? program.surchargeLimits : []),
    ...(Array.isArray(detail?.surchargeLimits) ? detail.surchargeLimits : [])
  ];
  if (activeLimits.length && safeRooms === 1) {
    const limCheck = evaluateSurchargeLimitsModel04({
      limits: activeLimits,
      roomId: resolvedRow?.roomId || roomName || resolvedRow?.room || '',
      roomName: roomName || resolvedRow?.room || '',
      programId: program?.id || '',
      market,
      includedAdults: spec.maxAdults,
      includedChildren: 0,
      totalAdults: safeAdults,
      totalChildren: safeChildren,
      extraAdults: Math.max(0, safeAdults - spec.maxAdults),
      extraChildren: safeChildren,
      extraBedsRequested: Math.max(0, Number(extraBedsRequested) || 0)
    });
    if (!limCheck.ok) {
      return {
        ok: false,
        status: limCheck.status === 'CONTACT_SALES' ? 'CONTACT_SALES' : 'CAPACITY_EXCEEDED',
        code: limCheck.blockCode || 'OCCUPANCY_UNVERIFIED',
        maxAdultsPerRoom: spec.maxAdults,
        maxChildrenPerRoom: spec.maxChildren,
        maxGuestsPerRoom: spec.maxGuests,
        totalMaxAdults: safeRooms * spec.maxAdults,
        totalMaxChildren: safeRooms * spec.maxChildren,
        totalMaxGuests: safeRooms * spec.maxGuests,
        extraBedsNeeded: 0,
        extraBedFeePerNight: 0,
        recommendedMinRooms: safeRooms + 1,
        message: limCheck.blockReason
      };
    }
  }
  const totalMaxAdults = safeRooms * spec.maxAdults;
  const totalMaxChildren = safeRooms * spec.maxChildren;
  const totalMaxGuests = safeRooms * spec.maxGuests;

  if (safeAdults <= totalMaxAdults && safeChildren <= totalMaxChildren && (safeAdults + safeChildren) <= totalMaxGuests) {
    return {
      ok: true,
      status: 'OK',
      code: 'OK',
      maxAdultsPerRoom: spec.maxAdults,
      maxChildrenPerRoom: spec.maxChildren,
      maxGuestsPerRoom: spec.maxGuests,
      totalMaxAdults,
      totalMaxChildren,
      totalMaxGuests,
      extraBedsNeeded: 0,
      extraBedFeePerNight: 0,
      recommendedMinRooms: safeRooms,
      message: ''
    };
  }

  const extraAdults = Math.max(0, safeAdults - totalMaxAdults);
  if (
    extraAdults > 0
    && spec.allowExtraBed
    && spec.extraBedFee > 0
    && extraAdults <= safeRooms * spec.maxExtraAdults
    && safeChildren <= totalMaxChildren
    && (safeAdults + safeChildren) <= totalMaxGuests + safeRooms * spec.maxExtraAdults
  ) {
    return {
      ok: true,
      status: 'OK_WITH_EXTRA_BED',
      code: 'OK_WITH_EXTRA_BED',
      maxAdultsPerRoom: spec.maxAdults,
      maxChildrenPerRoom: spec.maxChildren,
      maxGuestsPerRoom: spec.maxGuests,
      totalMaxAdults,
      totalMaxChildren,
      totalMaxGuests,
      extraBedsNeeded: extraAdults,
      extraBedFeePerNight: spec.extraBedFee,
      recommendedMinRooms: safeRooms,
      message: ''
    };
  }

  const minRoomsForAdults = Math.ceil(safeAdults / Math.max(1, spec.maxAdults));
  const minRoomsForKids = spec.maxChildren > 0
    ? Math.ceil(safeChildren / spec.maxChildren)
    : (safeChildren > 0 ? safeRooms + 1 : 1);
  const minRoomsForTotal = Math.ceil((safeAdults + safeChildren) / Math.max(1, spec.maxGuests));
  const recommendedMinRooms = Math.max(safeRooms + 1, minRoomsForAdults, minRoomsForKids, minRoomsForTotal);
  const code = safeAdults > totalMaxAdults ? 'ADULT_CAPACITY_EXCEEDED' : 'CHILD_OR_TOTAL_CAPACITY_EXCEEDED';
  const capLabel = spec.maxChildren > 0
    ? `${spec.maxAdults} người lớn + ${spec.maxChildren} trẻ em/phòng`
    : `${spec.maxAdults} người lớn/phòng`;

  return {
    ok: false,
    status: 'CAPACITY_EXCEEDED',
    code,
    maxAdultsPerRoom: spec.maxAdults,
    maxChildrenPerRoom: spec.maxChildren,
    maxGuestsPerRoom: spec.maxGuests,
    totalMaxAdults,
    totalMaxChildren,
    totalMaxGuests,
    extraBedsNeeded: 0,
    extraBedFeePerNight: 0,
    recommendedMinRooms,
    message: `Số khách vượt sức chứa hạng phòng (tối đa ${capLabel}, hiện chọn ${safeRooms} phòng cho ${safeAdults} người lớn${safeChildren > 0 ? ` + ${safeChildren} trẻ em` : ''}) — vui lòng tăng lên tối thiểu ${recommendedMinRooms} phòng, chọn hạng phòng lớn hơn hoặc liên hệ Sales kiểm tra.`
  };
}

function inferOccupancy(row) {
  const spec = parseRoomOccupancySpec(row, null, row?.room || '');
  return {
    minAdults: spec.minAdults,
    maxAdults: spec.maxAdults,
    maxChildren: spec.maxChildren,
    maxGuests: spec.maxGuests,
    inferred: spec.inferred
  };
}

function guests(row, params, allowReference = false) {
  let o = typeof row.occupancy === 'object' && row.occupancy !== null ? row.occupancy : row;
  let inferredBase = false;
  if (allowReference && !integer(o.maxAdults, 1, 30)) { o = inferOccupancy(row); inferredBase = o.inferred === true; }
  const min = o.minAdults ?? 1, max = o.maxAdults, kid = o.maxChildren, end = o.maxGuests ?? max + kid;
  if (!integer(min, 1, 30) || !integer(max, min, 30) || !integer(kid, 0, 30) || !integer(end, max, 30)) return null;
  if (params.allocation !== undefined) {
    if (!Array.isArray(params.allocation) || params.allocation.length !== params.rooms) return null;
    const ages = params.allocation.flatMap(x => Array.isArray(x?.childAges) ? x.childAges : [NaN]);
    if (JSON.stringify([...ages].sort((a, b) => a - b)) !== JSON.stringify([...params.childAges].sort((a, b) => a - b)) ||
      params.allocation.reduce((s, x) => s + (integer(x?.adults, 1, 30) ? x.adults : NaN), 0) !== params.adults) return null;
    return params.allocation.every(x => integer(x.adults, min, max) && x.childAges.length <= kid && x.adults + x.childAges.length <= end);
  }
  if (params.adults < params.rooms * min || params.adults > params.rooms * max || params.childAges.length > params.rooms * kid ||
    params.adults + params.childAges.length > params.rooms * end) {
    if (allowReference && inferredBase && params.adults >= params.rooms) return 'EXTRA_CHECK';
    return false;
  }
  if (params.rooms === 1) return true;
  return params.childAges.length === 0 ? true : (allowReference ? 'EXTRA_CHECK' : null);
}

const msg = {
  INVALID_INPUT: 'Kiểm tra số phòng, số khách, tuổi trẻ em, thị trường và phần cộng lãi.',
  INVALID_DATES: 'Ngày trả phải sau ngày nhận. Tối đa 31 đêm mỗi lượt.',
  STALE: 'Bảng giá cũ hoặc chưa duyệt; vui lòng kiểm tra lại.',
  REFERENCE_ONLY: 'Bảng này chỉ để đối chiếu; chưa có điều kiện tính giá được xác nhận.',
  OCCUPANCY: 'Hạng phòng không phù hợp hoặc chưa xác nhận cách xếp khách.',
  ROOM_COUNT: 'Số phòng ngoài phạm vi chương trình.',
  MISSING_NIGHT: 'thiếu giá hoặc chưa đủ điều kiện cho đúng thị trường.',
  OVERLAPPING_RATES: 'trùng nhiều cột giá; cần Sales xác nhận.',
  MIN_STAY_NOT_MET: 'Yêu cầu tối thiểu 2 đêm; không áp dụng cho kỳ lưu trú ngắn hơn.',
  STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY: 'chưa có quy định giá cho kỳ lưu trú dài đêm (nguồn chỉ ghi mức số đêm liên tiếp ngắn hơn, không ghi "từ/tối thiểu N đêm"); cần Product xác minh.',
  PERIOD_INVALID: 'kỳ giá hoặc ngày loại trừ chưa được xác minh.',
  CHILD_BF_CONFLICT: 'Chính sách ăn sáng trẻ em mâu thuẫn; cần Sales xác nhận.',
  CONFLICT_END_YEAR: 'Mốc năm trong điều kiện đang mâu thuẫn; cần kiểm tra lại.',
  CHILD_PRICE_UNKNOWN: 'chưa xác định đúng một mức phụ thu cho từng tuổi trẻ.',
  SALES_AMOUNT_REQUIRED: 'Chưa có giá bán hoặc phụ thu được Sales xác nhận.',
  GALA_REQUIRED: 'chưa đủ giá phụ thu Gala bắt buộc.',
  PACKAGE_LENGTH: 'Gói cần đúng số đêm; không tự chia thành giá theo đêm.',
  PACKAGE_SCOPE: 'Gói có phụ thu hoặc điều kiện chưa đủ căn cứ tính tổng.',
  STOP_SELL: 'không được bán theo bảng giá này.',
  PRICE_INVALID: 'giá không có đơn vị hoặc chưa được xác minh.',
  NO_RATE: 'Chưa có chương trình phù hợp để tính giá.'
};

const fmt = (x) => new Intl.NumberFormat('vi-VN').format(x) + ' ₫';
const textLines = (arr) => Array.isArray(arr) ? arr.flatMap(x => {
  if (typeof x === 'object' && x !== null && (x.requirement || x.scope && x.scope !== 'COMMON')) return [];
  const t = clean(typeof x === 'string' ? x : x?.text); return t ? [t] : [];
}) : [];

function blocked(lock, nights, params, allowReference = false) {
  const code = typeof lock === 'string' ? lock : String(lock?.code ?? '');
  if (!code) return [];
  if (allowReference && ['UNIT_UNRESOLVED', 'NO_UNIT', 'UNTYPED_PROGRAM', 'OVERLAPPING_PERIODS', 'MISSING_PRICE'].includes(code)) return [];
  const parsed = /^OVERLAP_(\d{4})_(\d{2})_(\d{2})$/.exec(code);
  const day = typeof lock === 'object' ? (lock.date ?? (parsed ? parsed.slice(1).join('-') : null)) : (parsed ? parsed.slice(1).join('-') : null);
  if (code === 'CONTACT_MISSING') return [];
  if (code === 'CHILD_BF_CONFLICT' && !params.childAges.length) return [];
  if (day) return nights.includes(day) ? [{ code: parsed ? 'OVERLAPPING_RATES' : code, date: day }] : [];
  if (Array.isArray(lock?.dates) && lock.dates.length) {
    if (lock.dates.some(x => stamp(x) === null)) return [{ code: 'PERIOD_INVALID' }];
    return nights.filter(x => lock.dates.includes(x)).map(date => ({ code, date }));
  }
  if (lock?.from !== undefined || lock?.to !== undefined) {
    const b = span(lock); if (!b) return [{ code: 'PERIOD_INVALID' }];
    return nights.filter(n => stamp(n) >= b[0] && stamp(n) <= b[1]).map(date => ({ code, date }));
  }
  return [{ code }];
}

function coveringSpanLengthDays(t, p) {
  if (!p || !Array.isArray(p.periods) || !p.periods.length) return 99999;
  let best = 99999;
  for (const sp of p.periods) {
    const ab = span(sp);
    if (ab && t >= ab[0] && t <= ab[1]) {
      const days = Math.max(1, Math.round((ab[1] - ab[0]) / DAY) + 1);
      if (days < best) best = days;
    }
  }
  return best;
}

function pickMostSpecificMatchingRate(candidates, t) {
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0].r;
  const ranked = candidates.map(({ r, period, cond }) => {
    const wc = Array.isArray(period?.weekdayCodes) ? period.weekdayCodes : [];
    const hasWeekday = (wc.length > 0 && wc.length < 7) ? 1 : 0;
    const spanDays = coveringSpanLengthDays(t, period);
    const lblN = normFold(r?.colLabel || '');
    const isPeakHol = /\b(?:LE[\s/&-]*TET|NGAY\s*LE|DINH\s*DIEM|PEAK|FESTIVE|HOLIDAY|NOEL|GIAO\s*THUA|GIANG\s*SINH|CAO\s*DIEM)\b/.test(lblN) ? 1 : 0;
    const isHolidayExact = /\b(?:LE[\s/&-]*TET|NGAY\s*LE|DINH\s*DIEM|FESTIVE|HOLIDAY|NOEL|GIAO\s*THUA|GIANG\s*SINH)\b/.test(lblN) || (Boolean(isPeakHol) && spanDays <= 21);
    const tier = isHolidayExact ? 3 : (hasWeekday ? 2 : 1);
    const condSpec = computeConditionSpecificity(cond || normalizeConditionObj(r));
    return { r, tier, hasWeekday, spanDays, isPeakHol, condSpec, amount: Number(r?.amount || 0) };
  });
  ranked.sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier;
    if (b.hasWeekday !== a.hasWeekday) return b.hasWeekday - a.hasWeekday;
    if (a.spanDays !== b.spanDays) return a.spanDays - b.spanDays;
    if (b.isPeakHol !== a.isPeakHol) return b.isPeakHol - a.isPeakHol;
    if (b.condSpec !== a.condSpec) return b.condSpec - a.condSpec;
    return a.amount - b.amount;
  });
  return ranked[0].r;
}

export function summarizeSeasonLabel(colLabel) {
  const raw = String(colLabel || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const head = raw.split(/(?:\b\d{1,2}[/.]\d{1,2}(?:[/.](?:20\d{2}|\d{2}))?|\b(?:0[1-9]|[12]\d|3[01])\/)/)[0].replace(/[\s·•:–—-]+$/, '').trim();
  if (head && head.length >= 2 && head.length <= 48) return head;
  return raw.length <= 42 ? raw : raw.slice(0, 42).trim() + '…';
}

const RAW_AGE_TOKEN_RE = /^\s*(\d{1,2})\s*$/;

export function parseAndValidateChildAges(rawAgesInput, declaredChildrenCount = 0) {
  const declared = Math.max(0, Number.isInteger(Number(declaredChildrenCount)) ? Number(declaredChildrenCount) : 0);
  let rawTokens = [];
  if (Array.isArray(rawAgesInput)) {
    rawTokens = rawAgesInput.map(x => (x === null || x === undefined) ? '' : String(x));
  } else if (typeof rawAgesInput === 'string') {
    const trimmed = rawAgesInput.trim();
    rawTokens = trimmed ? rawAgesInput.split(/[,;\n]+/) : [];
  }

  if (declared === 0) {
    return { status: 'NONE', ages: [], declaredCount: 0, invalidTokens: [] };
  }

  const ages = [];
  const invalidTokens = [];
  for (const tok of rawTokens) {
    const s = String(tok);
    const m = RAW_AGE_TOKEN_RE.exec(s);
    if (!m) {
      invalidTokens.push(s);
      continue;
    }
    const n = Number(m[1]);
    if (!Number.isInteger(n) || n < 0 || n > 17) {
      invalidTokens.push(s);
      continue;
    }
    ages.push(n);
  }

  if (invalidTokens.length > 0 || ages.length !== declared) {
    return { status: 'INCOMPLETE', ages, declaredCount: declared, invalidTokens };
  }
  return { status: 'COMPLETE', ages, declaredCount: declared, invalidTokens: [] };
}

const CHILD_POLICY_AMBIGUOUS_RE = /\b(?:GIUONG\s*PHU|EXTRA\s*BED|NGU\s*CHUNG|KHONG\s*GIUONG|BE\s*THU\s*2|TRE\s*THU\s*2|TUY\s*CHON|HOAC|CUOI\s*TUAN|LE\s*TET|CAO\s*DIEM|THAP\s*DIEM|AN\s*SANG\s*RIENG|PHU\s*THU\s*THEM|TIEC\s*TOI|GALA)\b/i;

export function parseStrictChildPolicyBands(policyLines = []) {
  const lines = Array.isArray(policyLines) ? policyLines.map(x => String(typeof x === 'string' ? x : (x?.text || '')).trim()).filter(Boolean) : [];
  if (!lines.length) return null;

  for (const ln of lines) {
    const f = normFold(ln);
    if (/(?:TRE\s*EM|BE|TUOI|CHILD)/.test(f) && CHILD_POLICY_AMBIGUOUS_RE.test(f)) {
      return null;
    }
    if (/(?:TRE\s*EM|BE|TUOI|CHILD)/.test(f) && /\d{2,3}[.,]\d{3}\s*[-–—]\s*\d{2,3}[.,]\d{3}/.test(ln)) {
      return null;
    }
  }

  const bands = [];
  for (const ln of lines) {
    const f = normFold(ln);
    if (!/(?:TRE\s*EM|TRE|BE|TUOI|CHILD)/.test(f)) continue;

    let minAge = null, maxAge = null;
    const mUnder = /(?:DUOI|NHO\s*HON|<)\s*(\d{1,2})\s*TUOI/.exec(f);
    const mRange = /(?:TU\s*)?(\d{1,2})\s*(?:[-–—]|DEN|TO)\s*(?:DUOI\s*)?(\d{1,2})\s*TUOI/.exec(f);
    if (mUnder) {
      const u = Number(mUnder[1]);
      if (u >= 1 && u <= 18) { minAge = 0; maxAge = u - 1; }
    } else if (mRange) {
      const a = Number(mRange[1]), b = Number(mRange[2]);
      const isExclusiveUpper = /DEN\s*DUOI\s*\d/.test(f);
      const hi = isExclusiveUpper ? b - 1 : b;
      if (a >= 0 && hi >= a && hi <= 17) { minAge = a; maxAge = hi; }
    }
    if (minAge === null || maxAge === null) continue;

    const isFree = /\b(?:MIEN\s*PHI|FREE|0\s*(?:D|VND))\b/.test(f) && !/[1-9]\d{1,2}[.,]\d{3}/.test(ln);
    if (isFree) {
      bands.push({ minAge, maxAge, amount: 0, unit: 'VND/child/night', free: true });
      continue;
    }

    const amtMatches = [...ln.matchAll(/(\d{1,3}(?:[.,]\d{3})+)\s*(?:đ|d|vnđ|vnd)?/gi)];
    if (amtMatches.length !== 1) return null;
    const amt = Number(amtMatches[0][1].replace(/[.,]/g, ''));
    const hasPerNight = /(?:\/\s*(?:TRE|BE|NGUOI|KHACH|PAX)\s*\/\s*DEM|\/\s*DEM|\/\s*NIGHT)/i.test(f);
    if (!hasPerNight || !integer(amt, 10000, limit)) return null;
    bands.push({ minAge, maxAge, amount: amt, unit: 'VND/child/night', free: false });
  }

  if (!bands.length) return null;
  bands.sort((a, b) => a.minAge - b.minAge || a.maxAge - b.maxAge);
  for (let i = 1; i < bands.length; i++) {
    if (bands[i].minAge <= bands[i - 1].maxAge) return null;
  }
  return bands;
}

export function extractChildBreakfastSurchargeRules(policyLines = [], structuredBands = null) {
  const rules = [];
  if (Array.isArray(structuredBands)) {
    for (const b of structuredBands) {
      if (!b || typeof b !== 'object') continue;
      const bfAmt = Number(b.breakfastSurcharge ?? b.breakfastAmount ?? b.breakfastFee ?? b.mealSurcharge ?? 0);
      const reqBf = Boolean(b.requiresBreakfastConfirmation || b.breakfastOptional || (bfAmt > 0 && Number(b.amount || 0) === 0));
      if (integer(b.minAge, 0, 17) && integer(b.maxAge, b.minAge, 17) && (bfAmt > 0 || reqBf)) {
        const effAmt = integer(bfAmt, 10000, limit) ? bfAmt : (integer(Number(b.amount), 10000, limit) ? Number(b.amount) : 0);
        if (effAmt > 0) {
          rules.push({
            minAge: b.minAge,
            maxAge: b.maxAge,
            breakfastAmount: effAmt,
            roomSharingAmount: integer(Number(b.amount), 0, limit) && Number(b.amount) !== effAmt ? Number(b.amount) : 0,
            label: String(b.label || `Trẻ em ${b.minAge}–${b.maxAge} tuổi: phụ thu bữa sáng ${new Intl.NumberFormat('vi-VN').format(effAmt)}đ/trẻ/đêm`)
          });
        }
      }
    }
  }
  if (rules.length) return rules;
  const lines = Array.isArray(policyLines)
    ? policyLines.map((x) => String(typeof x === 'string' ? x : (x?.text || '')).trim()).filter(Boolean)
    : [];
  for (const ln of lines) {
    const f = normFold(ln);
    if (!/(?:TRE\s*EM|TRE|BE|TUOI|CHILD)/.test(f)) continue;
    if (!/\b(?:BUA\s*SANG|AN\s*SANG|BREAKFAST|BUFFET\s*SANG)\b/.test(f)) continue;
    let minAge = null;
    let maxAge = null;
    const mRange = /(?:TU\s*)?(\d{1,2})\s*(?:[-–—]|DEN|TO)\s*(?:DUOI\s*)?(\d{1,2})\s*(?:TUOI|T\b)/.exec(f);
    if (mRange) {
      const a = Number(mRange[1]);
      const b = Number(mRange[2]);
      const hi = /DEN\s*DUOI\s*\d/.test(f) ? b - 1 : b;
      if (a >= 0 && hi >= a && hi <= 17) { minAge = a; maxAge = hi; }
    }
    if (minAge === null || maxAge === null) continue;
    const mAmt = /(\d{1,3}(?:[.,]\d{3})+|\b\d{3,4}\s*k\b)/i.exec(ln);
    if (!mAmt) continue;
    const amt = parseVndAmountToken(mAmt[1]);
    if (amt === null || amt <= 0) continue;
    rules.push({
      minAge,
      maxAge,
      breakfastAmount: amt,
      roomSharingAmount: 0,
      label: ln
    });
  }
  return rules;
}

export function evaluateChildSurcharges({
  declaredChildren = 0,
  rawChildAges = [],
  nights = 1,
  structuredBands = null,
  defaultChildUnit = 'VND/child/night',
  policyLines = [],
  allowTextParser = true,
  childBreakfastChoice = 'unconfirmed'
} = {}) {
  const nightCount = integer(nights, 1, 31) ? nights : 1;
  const ageCheck = parseAndValidateChildAges(rawChildAges, declaredChildren);
  if (ageCheck.status === 'NONE') {
    return { status: 'NONE', ages: [], childSurchargeTotal: 0, perNightChildTotal: 0, allFree: false, breakdown: [], note: '', source: 'none', breakfastSurchargeInfo: null };
  }
  if (ageCheck.status !== 'COMPLETE') {
    return { status: 'UNCONFIRMED', ages: ageCheck.ages, childSurchargeTotal: null, perNightChildTotal: null, allFree: false, breakdown: [], note: 'Chưa gồm phụ thu trẻ em, nếu có', reason: 'INCOMPLETE_AGES', source: 'none', breakfastSurchargeInfo: null };
  }

  const bfChoice = ['include', 'exclude', 'unconfirmed'].includes(String(childBreakfastChoice || '').toLowerCase())
    ? String(childBreakfastChoice).toLowerCase()
    : 'unconfirmed';
  const bfRules = extractChildBreakfastSurchargeRules(policyLines, structuredBands);
  const bfMatches = [];
  for (const age of ageCheck.ages) {
    const hit = bfRules.find((r) => age >= r.minAge && age <= r.maxAge);
    if (hit) bfMatches.push({ age, rule: hit });
  }
  if (bfMatches.length > 0) {
    const firstRule = bfMatches[0].rule;
    const perNightBf = bfMatches.reduce((s, m) => s + m.rule.breakfastAmount, 0);
    const estimatedTotal = perNightBf * nightCount;
    const fmtV = (n) => new Intl.NumberFormat('vi-VN').format(n) + 'đ';
    const breakfastSurchargeInfo = {
      minAge: firstRule.minAge,
      maxAge: firstRule.maxAge,
      amountPerChildPerNight: firstRule.breakfastAmount,
      matchedCount: bfMatches.length,
      matchedAges: bfMatches.map((m) => m.age),
      estimatedTotal,
      choice: bfChoice,
      label: `Trẻ ${firstRule.minAge}–${firstRule.maxAge} tuổi: phụ thu bữa sáng ${fmtV(firstRule.breakfastAmount)}/trẻ/đêm`
    };
    if (bfChoice === 'unconfirmed') {
      return {
        status: 'UNCONFIRMED',
        ages: ageCheck.ages,
        childSurchargeTotal: null,
        perNightChildTotal: null,
        allFree: false,
        breakdown: [],
        note: `Chưa xác nhận bữa sáng trẻ em (${breakfastSurchargeInfo.label} — chọn Có/Không bữa sáng hoặc Chờ Sales xác nhận)`,
        reason: 'CHILD_BREAKFAST_CONFIRMATION_REQUIRED',
        source: 'breakfast_policy',
        breakfastSurchargeInfo
      };
    }
    const breakdown = [];
    let perNightTotal = 0;
    const hasStructured = Array.isArray(structuredBands) && structuredBands.length > 0;
    const fallbackBands = hasStructured ? structuredBands : (allowTextParser ? parseStrictChildPolicyBands(policyLines) : null);
    for (const age of ageCheck.ages) {
      const bfHit = bfRules.find((r) => age >= r.minAge && age <= r.maxAge);
      if (bfHit) {
        const amt = bfChoice === 'include' ? (bfHit.roomSharingAmount + bfHit.breakfastAmount) : bfHit.roomSharingAmount;
        perNightTotal += amt;
        breakdown.push({ age, perNight: amt, total: amt * nightCount, free: amt === 0, includesBreakfast: bfChoice === 'include' });
      } else if (Array.isArray(fallbackBands) && fallbackBands.length) {
        const mBand = fallbackBands.filter((b) => integer(b?.minAge, 0, 17) && integer(b?.maxAge, b.minAge, 17) && age >= b.minAge && age <= b.maxAge && integer(b?.amount, 0, limit));
        if (mBand.length === 1) {
          const amt = mBand[0].amount;
          perNightTotal += amt;
          breakdown.push({ age, perNight: amt, total: amt * nightCount, free: amt === 0 });
        } else {
          return {
            status: 'UNCONFIRMED',
            ages: ageCheck.ages,
            childSurchargeTotal: null,
            perNightChildTotal: null,
            allFree: false,
            breakdown: [],
            note: 'Chưa gồm phụ thu trẻ em, nếu có',
            reason: 'AGE_OUT_OF_BAND_OR_AMBIGUOUS',
            source: 'breakfast_policy',
            breakfastSurchargeInfo
          };
        }
      } else {
        breakdown.push({ age, perNight: 0, total: 0, free: true });
      }
    }
    const totalVal = perNightTotal * nightCount;
    const allFree = totalVal === 0;
    return {
      status: 'CONFIRMED',
      ages: ageCheck.ages,
      childSurchargeTotal: totalVal,
      perNightChildTotal: perNightTotal,
      allFree,
      breakdown,
      note: bfChoice === 'include'
        ? `Đã gồm phụ thu bữa sáng trẻ em (${fmtV(totalVal)})`
        : (allFree ? '0đ (Đã xác nhận không gồm bữa sáng trẻ em)' : ''),
      source: 'breakfast_policy',
      breakfastSurchargeInfo
    };
  }

  const hasStructured = Array.isArray(structuredBands) && structuredBands.length > 0;
  const bands = hasStructured ? structuredBands : (allowTextParser ? parseStrictChildPolicyBands(policyLines) : null);
  const source = hasStructured ? 'structured' : (bands ? 'strict_text' : 'none');
  if (!Array.isArray(bands) || !bands.length) {
    return { status: 'UNCONFIRMED', ages: ageCheck.ages, childSurchargeTotal: null, perNightChildTotal: null, allFree: false, breakdown: [], note: 'Chưa gồm phụ thu trẻ em, nếu có', reason: 'NO_POLICY_BANDS', source, breakfastSurchargeInfo: null };
  }

  const breakdown = [];
  let perNightChildTotal = 0;
  for (const age of ageCheck.ages) {
    const matched = bands.filter(b =>
      integer(b?.minAge, 0, 17) &&
      integer(b?.maxAge, b.minAge, 17) &&
      age >= b.minAge && age <= b.maxAge &&
      integer(b?.amount, 0, limit) &&
      (b.unit ?? defaultChildUnit) === 'VND/child/night'
    );
    if (matched.length !== 1) {
      return { status: 'UNCONFIRMED', ages: ageCheck.ages, childSurchargeTotal: null, perNightChildTotal: null, allFree: false, breakdown: [], note: 'Chưa gồm phụ thu trẻ em, nếu có', reason: 'AGE_OUT_OF_BAND_OR_AMBIGUOUS', source, breakfastSurchargeInfo: null };
    }
    const amt = matched[0].amount;
    perNightChildTotal += amt;
    breakdown.push({ age, perNight: amt, total: amt * nightCount, free: amt === 0 });
  }

  const childSurchargeTotal = perNightChildTotal * nightCount;
  const allFree = childSurchargeTotal === 0;
  return {
    status: 'CONFIRMED',
    ages: ageCheck.ages,
    childSurchargeTotal,
    perNightChildTotal,
    allFree,
    breakdown,
    note: allFree ? '0 đ (Miễn phí theo chính sách)' : '',
    source,
    breakfastSurchargeInfo: null
  };
}

function parseVndAmountToken(str) {
  const s = String(str || '').trim();
  const mK = /^(\d{2,4})\s*k$/i.exec(s);
  if (mK) return Number(mK[1]) * 1000;
  const digits = s.replace(/[.,\s]/g, '');
  if (!/^\d{5,9}$/.test(digits)) return null;
  const n = Number(digits);
  return integer(n, 10000, limit) ? n : null;
}

function extractScopedProgramSurchargeEntries(program, detail, programTitle = '') {
  const entries = [];
  const detailStatus = String(detail?.status || '').trim().toUpperCase();
  const isPublishedCtvContext = detailStatus !== 'DRAFT' && detailStatus !== 'PAUSED_ERROR';
  const progVerifyFlag = program?.surchargeNetVerifiedAsCtv ?? program?.verifiedCtvNetSurcharges;
  const detailVerifyFlag = detail?.verifiedCtvNetSurcharges ?? detail?.surchargeNetVerifiedAsCtv;
  const verifiedHotelList = Array.isArray(detail?.verifiedCtvSurchargeHotels) ? detail.verifiedCtvSurchargeHotels : [];
  const inVerifiedHotelList = Boolean(
    verifiedHotelList.length
    && (verifiedHotelList.includes(detail?.id) || verifiedHotelList.includes(detail?.gid))
  );

  const pushTxt = (raw, meta = {}) => {
    const t = typeof raw === 'string' ? raw : raw?.text;
    if (!t) return;
    const itemExplicitAllow = (typeof raw === 'object' && raw !== null)
      ? (raw.verifiedAsCtv === true || raw.verifiedCtv === true || raw.priceBasis === 'CTV')
      : false;
    const itemExplicitDeny = (typeof raw === 'object' && raw !== null)
      ? (raw.verifiedAsCtv === false || raw.verifiedCtv === false || raw.unverifiedNet === true)
      : false;
    const rawStr = String(t);
    const keepWholeStructuredRow = rawStr.includes('\n')
      && rawStr.includes('·')
      && /(?:KHOAN\s*PHU\s*THU|DON\s*GIA|DON\s*VI|CHINH\s*SACH|NGAY\s*AP\s*DUNG|PHONG\s*\/\s*DEM|VILLA\s*\/\s*DEM)/i.test(normFold(rawStr));
    const partsToPush = keepWholeStructuredRow ? [rawStr.replace(/\s*\r?\n\s*/g, ' ')] : rawStr.split(/\r?\n/);
    for (const part of partsToPush) {
      const cleaned = cleanSurchargeInternal(part, 600);
      if (cleaned.blocked || !cleaned.text) continue;
      const explicitAllow = itemExplicitAllow || meta.fromCtvPriceColumn === true || progVerifyFlag === true || detailVerifyFlag === true || inVerifiedHotelList;
      const explicitDeny = itemExplicitDeny || progVerifyFlag === false || detailVerifyFlag === false;
      entries.push({
        text: cleaned.text,
        raw: cleaned.raw,
        hasNetToken: cleaned.hasNetToken,
        isTaxInclusiveNetFormat: cleaned.isTaxInclusiveNetFormat,
        hasCostNetPhrase: cleaned.hasCostNetPhrase,
        explicitAllow,
        explicitDeny,
        fromCtvPriceColumn: meta.fromCtvPriceColumn === true,
        fromPublishedCtvBlock: meta.fromPublishedCtvBlock ?? isPublishedCtvContext
      });
    }
  };
  if (program && typeof program === 'object') {
    for (const s of (program.surcharges || [])) pushTxt(s, { fromPublishedCtvBlock: isPublishedCtvContext });
    for (const c of (program.conditions || [])) {
      const t = typeof c === 'string' ? c : c?.text;
      if (t && /(?:phụ\s*thu|surcharge|gala|tiệc\s*(?:tối|đêm|noel|giao\s*thừa)|bữa\s*(?:tối|ăn)\s*bắt\s*buộc)/iu.test(t)) {
        pushTxt(c, { fromPublishedCtvBlock: isPublishedCtvContext });
      }
    }
    for (const n of (program.notes || [])) {
      const t = typeof n === 'string' ? n : n?.text;
      if (t && /(?:phụ\s*thu|surcharge|gala|tiệc\s*(?:tối|đêm|noel|giao\s*thừa)|bữa\s*(?:tối|ăn)\s*bắt\s*buộc)/iu.test(t)) {
        pushTxt(n, { fromPublishedCtvBlock: isPublishedCtvContext });
      }
    }
  }
  if (entries.length) return entries;

  // Fallback to scoped sheetMirror slice ONLY for the matching program_banner
  const blocks = detail?.sheetMirror?.mv === 2
    ? (Array.isArray(detail.sheetMirror.blocks) ? detail.sheetMirror.blocks : [])
    : (Array.isArray(detail?.sheetMirror) ? detail.sheetMirror : []);
  if (!blocks.length) return entries;

  const rawTargetTitle = String(program?.title || program?.label || programTitle || '');
  const targetTitle = normFold(rawTargetTitle);
  const targetFirstLine = normFold(rawTargetTitle.split(/\r?\n/)[0] || '');
  const hasBanners = blocks.some(b => b?.type === 'program_banner');
  let inTargetProgram = !hasBanners && (Array.isArray(detail?.programs) ? detail.programs.length <= 1 : true);
  let inSurchargeSection = false;
  const ctvColHeaderRe = /\b(?:GIA\s*(?:BAN\s*)?CTV|GIA\s*DAI\s*LY|GIA\s*BAN|CTV)\b/;

  for (const blk of blocks) {
    if (!blk) continue;
    if (blk.type === 'program_banner') {
      const rawB = String(blk.text || '');
      const bNorm = normFold(rawB);
      const bFirst = normFold(rawB.split(/\r?\n/)[0] || '');
      inTargetProgram = Boolean(
        (targetTitle && (bNorm === targetTitle || bNorm.includes(targetTitle) || targetTitle.includes(bNorm)))
        || (targetFirstLine && bFirst && (bFirst === targetFirstLine || bFirst.includes(targetFirstLine) || targetFirstLine.includes(bFirst)))
      );
      inSurchargeSection = false;
      continue;
    }
    if (!inTargetProgram) continue;
    if (blk.type === 'section_header') {
      const h = normFold(blk.text || '');
      inSurchargeSection = /\b(?:PHU\s*THU|TIEC\s*TOI|GALA|BUA\s*AN|CHINH\s*SACH\s*PHU\s*THU)\b/.test(h)
        && !/\bGIOI\s*HAN\s*PHU\s*THU\b/.test(h);
    } else if (blk.type === 'text_block' && inSurchargeSection && Array.isArray(blk.lines)) {
      for (const ln of blk.lines) pushTxt(ln?.t || '', { fromPublishedCtvBlock: isPublishedCtvContext });
    } else if (blk.type === 'table' && inSurchargeSection && Array.isArray(blk.rows)) {
      const hr = Math.max(0, Number(blk.hr ?? blk.headerRows ?? 0));
      // Expand rs/cs vertical & horizontal spans into a 2D logical grid so continuation rows inherit merged Col A & Col E
      const mGrid = [];
      let mMaxCols = 0;
      for (let r = 0; r < blk.rows.length; r++) {
        if (!mGrid[r]) mGrid[r] = [];
        let colCursor = 0;
        for (const cell of (blk.rows[r] || [])) {
          while (mGrid[r][colCursor]) colCursor++;
          const cIdx = Number.isInteger(cell?.c) ? Math.max(colCursor, cell.c) : colCursor;
          const rs = Math.max(1, Number(cell?.rs ?? cell?.rowSpan ?? cell?.rowspan ?? 1) || 1);
          const cs = Math.max(1, Number(cell?.cs ?? cell?.colSpan ?? cell?.colspan ?? 1) || 1);
          for (let dr = 0; dr < rs; dr++) {
            if (!mGrid[r + dr]) mGrid[r + dr] = [];
            for (let dc = 0; dc < cs; dc++) {
              mGrid[r + dr][cIdx + dc] = {
                cell,
                isOrigin: dr === 0 && dc === 0,
                isVertCont: dr > 0 && dc === 0
              };
            }
          }
          colCursor = cIdx + cs;
          if (colCursor > mMaxCols) mMaxCols = colCursor;
        }
      }
      const hdr = [];
      if (hr > 0) {
        for (let c = 0; c < mMaxCols; c++) {
          const parts = [];
          for (let r = 0; r < hr; r++) {
            const ht = String(mGrid[r]?.[c]?.cell?.t ?? mGrid[r]?.[c]?.cell?.text ?? '').replace(/\s*\r?\n\s*/g, ' ').trim();
            if (ht && !parts.includes(ht)) parts.push(ht);
          }
          hdr.push(parts.join(' '));
        }
      }
      const hasCtvHeader = hdr.some(h => ctvColHeaderRe.test(normFold(h)));
      for (let r = hr; r < mGrid.length; r++) {
        const rw = [];
        for (let c = 0; c < mMaxCols; c++) {
          const slot = mGrid[r]?.[c];
          if (!slot || (!slot.isOrigin && !slot.isVertCont)) continue;
          const val = String(slot.cell?.t ?? slot.cell?.text ?? '').replace(/\s*\r?\n\s*/g, ' ').trim();
          if (!val) continue;
          rw.push(c > 0 && hdr[c] ? `${hdr[c]}: ${val}` : val);
        }
        if (rw.length >= 2) {
          pushTxt(`${rw[0]} — ${rw.slice(1).join(' · ')}`, {
            fromCtvPriceColumn: hasCtvHeader,
            fromPublishedCtvBlock: isPublishedCtvContext
          });
        }
      }
    }
  }
  return entries;
}

function splitSurchargeClauses(line, parseOpts) {
  const raw = String(line || '').trim();
  if (!raw) return [];
  const rawSemiParts = raw.split(/\s*;\s*/).filter(Boolean);
  const semiMoneyCount = rawSemiParts.filter(seg =>
    /(?:\d{1,3}(?:[.,]\d{3})+|\b\d{3,4}\s*k\b)/i.test(stripDateTokensFromSurchargeText(seg))
  ).length;
  const semiParts = semiMoneyCount >= 2 ? rawSemiParts : [raw];
  const out = [];
  for (const part of semiParts) {
    if (part.includes('·')) {
      const dotSegs = part.split(/\s*·\s*/).filter(Boolean);
      const everySegHasOwnDateAndPrice = dotSegs.length >= 2 && dotSegs.every(seg =>
        parseFlexibleDateSpans(seg, parseOpts).length > 0 && /\d{1,3}(?:[.,]\d{3})+/.test(stripDateTokensFromSurchargeText(seg))
      );
      if (everySegHasOwnDateAndPrice) {
        out.push(...dotSegs);
        continue;
      }
    }
    out.push(part);
  }
  return out;
}

function parseGalaChildSubBand(text) {
  const stripped = stripDateTokensFromSurchargeText(text);
  const f = normFold(stripped);
  if (!f) return null;
  const mentionsChild = /\b(?:TRE\s*EM|TRE\s*TU|TRE\s*DUOI|CHO\s*TRE|EM\s*BE|CHILD(?:REN)?|TE\b)\b/.test(f);
  if (!mentionsChild) return null;

  let minAge = null;
  let maxAge = null;
  const mRange = /(?:TU\s*)?(\d{1,2})\s*(?:[-–—]|DEN|TOI|TO)\s*(?:DUOI\s*)?(\d{1,2})\s*(?:TUOI|T\b|YEARS?|YRS?)/i.exec(f);
  const mUnder = /(?:DUOI|<|UNDER|BELOW)\s*(\d{1,2})\s*(?:TUOI|T\b|YEARS?|YRS?)/i.exec(f);
  const mUpTo = /(?:<=|DEN|TOI)\s*(\d{1,2})\s*(?:TUOI|T\b|YEARS?|YRS?)/i.exec(f);
  const mFromUp = /(?:TU|>=|FROM)\s*(\d{1,2})\s*(?:TUOI|T\b|YEARS?|YRS?)\s*(?:TRO\s*LEN|AND\s*ABOVE|\+)/i.exec(f);
  if (mRange) {
    minAge = Number(mRange[1]);
    maxAge = /DUOI/.test(mRange[0]) ? Math.max(minAge, Number(mRange[2]) - 1) : Number(mRange[2]);
  } else if (mUnder) {
    minAge = 0;
    maxAge = Math.max(0, Number(mUnder[1]) - 1);
  } else if (mUpTo) {
    minAge = 0;
    maxAge = Number(mUpTo[1]);
  } else if (mFromUp) {
    minAge = Number(mFromUp[1]);
    maxAge = 17;
  }
  if (!integer(minAge, 0, 17) || !integer(maxAge, minAge, 17)) return null;

  if (/\b(?:MIEN\s*PHI|FREE|FOC)\b/.test(f)) {
    return { minAge, maxAge, free: true, percent: 0, amount: 0 };
  }
  const mPct = /(?:TINH\s*PHI|PHI|GIAM|PHU\s*THU|CHARGE|DISCOUNT)?\s*(\d{1,3})\s*%/.exec(f);
  if (mPct) {
    const pct = Number(mPct[1]);
    if (pct >= 0 && pct <= 100) {
      // "Giảm 50%" and "Tính phí 50%" both equal 50%; for other values "Giảm X%" means (100 - X)% charged
      const isDiscountWord = /\b(?:GIAM|DISCOUNT|OFF)\b/.test(f) && !/\bTINH\s*PHI\b/.test(f);
      const effectivePct = isDiscountWord ? (100 - pct) : pct;
      return { minAge, maxAge, free: effectivePct === 0, percent: effectivePct, amount: null };
    }
  }
  if (/\b(?:TINH\s*(?:NHU|BANG|GIA)\s*NGUOI\s*LON|100\s*%|ADULT\s*RATE)\b/.test(f)) {
    return { minAge, maxAge, free: false, percent: 100, amount: null };
  }
  const mAmt = /(\d{1,3}(?:[.,]\d{3})+|\b\d{3,4}\s*k\b)/i.exec(stripped);
  if (mAmt) {
    const amt = parseVndAmountToken(mAmt[1]);
    if (amt !== null) {
      return { minAge, maxAge, free: amt === 0, percent: null, amount: amt };
    }
  }
  return null;
}

const GALA_MEAL_CUE_RE = /\b(?:GALA(?:\s*DINNER)?|TIEC\s*(?:TOI|DEM|NOEL|BUFFET|GALA|GIAO\s*THUA|GIANG\s*SINH|TAT\s*NIEN|NAM\s*MOI)|BUA\s*(?:TOI|AN(?:\s*BAT\s*BUOC)?)|BUFFET\s*(?:TOI|NOEL|GIANG\s*SINH|GIAO\s*THUA|GALA)|COMPULSORY\s*(?:DINNER|MEAL)|NEW\s*YEAR(?:'S)?\s*EVE\s*DINNER|CHRISTMAS\s*EVE\s*DINNER|DINNER|MEAL\s*SURCHARGE)\b/;
const ROOM_UNIT_SURCHARGE_RE = /(?:\/\s*(?:PHONG|VILLA|CAN|ROOM|BUNGALOW|SUITE)\b|\bPHU\s*THU\s*(?:PHONG|VILLA|CAN|NGAY\s*LE|LE\s*TET|CAO\s*DIEM|CUOI\s*TUAN)\b)/;

/**
 * The 20 (#4.2): Two-part classifier distinguishing Gala/festive meals from mandatory room/holiday surcharges.
 * Requires an explicit meal/gala/dinner cue AND must NOT be a room/villa-based surcharge.
 */
export function isGalaMealSurcharge(textOrFee = '', unitHint = '') {
  const isObj = textOrFee && typeof textOrFee === 'object';
  const rawText = isObj ? String(textOrFee.label ?? textOrFee.text ?? '') : String(textOrFee || '');
  const rawUnit = String(unitHint || (isObj ? (textOrFee.unit || '') : '') || '');
  if (!rawText.trim()) return false;
  if (/\/\s*(?:room|villa|phong|can)\b/i.test(rawUnit)) return false;
  const f = normFold(rawText);
  if (!GALA_MEAL_CUE_RE.test(f)) return false;
  if (ROOM_UNIT_SURCHARGE_RE.test(f)) return false;
  return true;
}

function isProgramDinnerIncludedInPackage(program, detail, roomName = '', programTitle = '') {
  const hayParts = [
    programTitle,
    program?.title,
    program?.label,
    program?.mealPlan,
    roomName,
    ...(Array.isArray(program?.includes) ? program.includes.map(x => (typeof x === 'string' ? x : x?.text || '')) : []),
    ...(Array.isArray(program?.conditions) ? program.conditions.map(x => (typeof x === 'string' ? x : x?.text || '')) : [])
  ].filter(Boolean).join(' · ');
  const f = normFold(hayParts);
  if (!f) return false;
  if (/\b(?:KHONG\s*BAO\s*GOM\s*BUA\s*TOI|CHUA\s*BAO\s*GOM\s*BUA\s*TOI|NOT\s*INCLUD(?:E|ING)\s*DINNER)\b/.test(f)) {
    return false;
  }
  return /\b(?:FULL[\s-]*BOARD|ALL[\s-]*INCLUSIVE|HALF[\s-]*BOARD|FB|AI|HB)\b/.test(f)
    || /\b(?:DA\s*BAO\s*GOM\s*(?:BUA\s*TOI|TIEC\s*TOI|GALA)|BAO\s*GOM\s*(?:BUA\s*TOI|0?3\s*BUA|BA\s*BUA|AN\s*TOI|AN\s*3\s*BUA|GALA\s*DINNER|TIEC\s*TOI))\b/.test(f);
}

function formatGalaDateDdMmYyyy(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(isoDate || '');
}

function formatVndGala(n) {
  return Number.isSafeInteger(n) ? `${new Intl.NumberFormat('vi-VN').format(n)}đ` : '';
}

function buildGalaNoteObject({
  label,
  dates = [],
  adultAmount = null,
  adultsCount = 2,
  childrenCount = 0,
  childPolicyLines = [],
  childBands = [],
  ageCheck = null,
  includedInPackage = false
}) {
  const cleanDates = [...new Set((Array.isArray(dates) ? dates : []).filter(Boolean))];
  const nightsCount = Math.max(1, cleanDates.length);
  const safeAdults = Math.max(1, Number(adultsCount) || 1);
  const validAdultAmt = Number.isSafeInteger(adultAmount) && adultAmount > 0 ? adultAmount : null;
  const adultTotalForStay = (!includedInPackage && validAdultAmt !== null)
    ? validAdultAmt * safeAdults * nightsCount
    : (includedInPackage ? 0 : null);

  let childPolicySummary = '';
  const policyParts = [];
  for (const rawLine of (Array.isArray(childPolicyLines) ? childPolicyLines : [])) {
    const t = clean(String(rawLine || '').replace(/^[-•*+\s]+/, ''), 160);
    if (t && !policyParts.includes(t)) policyParts.push(t);
  }
  if (policyParts.length) {
    childPolicySummary = policyParts.join('; ');
  } else if (Array.isArray(childBands) && childBands.length) {
    childPolicySummary = childBands.map((b) => {
      const rangeStr = `${b.minAge}-${b.maxAge} tuổi`;
      if (b.free || b.amount === 0) return `Trẻ ${rangeStr}: miễn phí`;
      return `Trẻ ${rangeStr}: ${formatVndGala(b.amount)}/trẻ`;
    }).join('; ');
  } else if (childrenCount > 0) {
    childPolicySummary = 'Gala trẻ em: cần kiểm tra thêm theo độ tuổi bé';
  }
  if (childrenCount > 0 && ageCheck && ageCheck.status !== 'COMPLETE' && !/độ tuổi/i.test(childPolicySummary)) {
    childPolicySummary = childPolicySummary
      ? `${childPolicySummary} (Gala trẻ em: cần kiểm tra thêm theo độ tuổi bé)`
      : 'Gala trẻ em: cần kiểm tra thêm theo độ tuổi bé';
  }

  const dateLabel = cleanDates.map(formatGalaDateDdMmYyyy).join(', ');
  let noteText = '';
  if (includedInPackage) {
    noteText = `${label}${dateLabel ? ` (${dateLabel})` : ''}: Gói phòng đã bao gồm bữa tối, không cộng thêm phụ thu Gala.`;
  } else if (validAdultAmt !== null) {
    const totalPart = adultTotalForStay !== null
      ? ` (${formatVndGala(adultTotalForStay)}/${safeAdults}NL${nightsCount > 1 ? ` × ${nightsCount} đêm` : ''})`
      : '';
    const childPart = childPolicySummary ? ` · ${childPolicySummary}` : '';
    noteText = `${label}${dateLabel && !label.includes(dateLabel) ? ` (${dateLabel})` : ''}: ${formatVndGala(validAdultAmt)}/NL${totalPart}${childPart} — Chưa cộng vào tổng tiền phòng.`;
  } else {
    const childPart = childPolicySummary ? ` · ${childPolicySummary}` : '';
    noteText = `${label}${dateLabel && !label.includes(dateLabel) ? ` (${dateLabel})` : ''}: Theo thông báo của khu nghỉ (vui lòng kiểm tra mức phí Gala với Sales)${childPart} — Chưa cộng vào tổng tiền phòng.`;
  }

  return {
    label,
    dates: cleanDates,
    adultAmount: validAdultAmt,
    adultsCount: safeAdults,
    adultTotalForStay,
    childPolicySummary,
    includedInPackage: Boolean(includedInPackage),
    noteText
  };
}

export function stitchGalaMultilineBlocks(entries = [], parseOpts = {}) {
  const out = [];
  let sectionMandatory = false;
  let activeBlock = null;

  const isGalaHeaderCue = (f) => GALA_MEAL_CUE_RE.test(f) && !ROOM_UNIT_SURCHARGE_RE.test(f);

  const flushBlock = () => {
    if (!activeBlock) return;
    out.push({
      ...activeBlock.headerEntry,
      stitchedGala: true,
      sectionMandatory: activeBlock.sectionMandatory,
      headerText: activeBlock.headerEntry.text,
      headerSpans: activeBlock.spans,
      adultEntry: activeBlock.adultEntry,
      childEntries: activeBlock.childEntries,
      hasNetToken: Boolean(
        activeBlock.headerEntry.hasNetToken
        || activeBlock.adultEntry?.hasNetToken
        || activeBlock.childEntries.some(c => c.hasNetToken)
      ),
      isTaxInclusiveNetFormat: Boolean(
        activeBlock.adultEntry
          ? activeBlock.adultEntry.isTaxInclusiveNetFormat
          : activeBlock.headerEntry.isTaxInclusiveNetFormat
      ),
      hasCostNetPhrase: Boolean(
        activeBlock.headerEntry.hasCostNetPhrase
        || activeBlock.adultEntry?.hasCostNetPhrase
      ),
      explicitAllow: Boolean(
        activeBlock.headerEntry.explicitAllow
        || activeBlock.adultEntry?.explicitAllow
      ),
      explicitDeny: Boolean(
        activeBlock.headerEntry.explicitDeny
        || activeBlock.adultEntry?.explicitDeny
      ),
      fromCtvPriceColumn: Boolean(
        activeBlock.headerEntry.fromCtvPriceColumn
        || activeBlock.adultEntry?.fromCtvPriceColumn
      ),
      fromPublishedCtvBlock: Boolean(
        activeBlock.headerEntry.fromPublishedCtvBlock
        || activeBlock.adultEntry?.fromPublishedCtvBlock
      )
    });
    activeBlock = null;
  };

  for (const rawEntry of (Array.isArray(entries) ? entries : [])) {
    const entry = typeof rawEntry === 'string'
      ? { ...cleanSurchargeInternal(rawEntry, 600), fromPublishedCtvBlock: true }
      : rawEntry;
    if (!entry || entry.blocked || !entry.text) continue;

    const f = normFold(entry.text);
    const spans = parseFlexibleDateSpans(entry.text, parseOpts);
    const strippedForMoney = stripDateTokensFromSurchargeText(entry.text);
    const hasMoney = /(\d{1,3}(?:[.,]\d{3})+|\b\d{3,4}\s*k\b)/i.test(strippedForMoney);

    // Track section-level mandatory banner e.g. "***BỮA ĂN BẮT BUỘC GIAI ĐOẠN LỄ TẾT:"
    if (!spans.length && !hasMoney && /\b(?:BUA\s*AN\s*BAT\s*BUOC|BUA\s*TOI\s*BAT\s*BUOC|TIEC\s*(?:TOI|GALA)\s*BAT\s*BUOC|GALA\s*DINNER\s*BAT\s*BUOC|COMPULSORY\s*MEAL|COMPULSORY\s*DINNER)\b/.test(f)) {
      flushBlock();
      sectionMandatory = true;
      continue;
    }

    // Detect start of a Gala event block (has Gala cue + date span)
    if (spans.length > 0 && isGalaHeaderCue(f)) {
      flushBlock();
      activeBlock = {
        headerEntry: entry,
        spans,
        sectionMandatory,
        adultEntry: hasMoney ? entry : null,
        childEntries: []
      };
      continue;
    }

    // If inside an open Gala block and this line has NO own dates, try attaching as adult price or child policy sub-line
    if (activeBlock && !spans.length) {
      const childBand = parseGalaChildSubBand(entry.text);
      if (childBand) {
        activeBlock.childEntries.push({ ...entry, parsedChildBand: childBand });
        continue;
      }
      const isBulletOrSubLine = /^[-•*+]\s*/.test(entry.text)
        || /\b(?:NGUOI\s*LON|NL\b|ADULT|KHACH|PAX|VND|VNĐ|TINH\s*PHI|MIEN\s*PHI|LIEN\s*HE|THONG\s*BAO)\b/.test(f);
      if (isBulletOrSubLine && !activeBlock.adultEntry && (hasMoney || /\b(?:LIEN\s*HE|THONG\s*BAO|CHUA\s*CO|XAC\s*NHAN)\b/.test(f))) {
        activeBlock.adultEntry = entry;
        continue;
      }
      if (isBulletOrSubLine && /\b(?:TRE\s*EM|TRE\s*TU|TRE\s*DUOI|CHO\s*TRE|EM\s*BE|CHILD)\b/.test(f)) {
        activeBlock.childEntries.push(entry);
        continue;
      }
      // Unrelated non-bullet section breaks the active Gala block
      if (!isBulletOrSubLine) {
        flushBlock();
      }
    }

    out.push({ ...entry, sectionMandatory });
  }
  flushBlock();
  return out;
}

function extractAmountsAndUnitFromSurchargeClause(clause) {
  const dateStripped = stripDateTokensFromSurchargeText(clause);
  const f = normFold(dateStripped);
  // Check explicit Adult price pattern first (for Gala tables with both Adult & Child prices on 1 row)
  const mAdultAfter = /(?:NGUOI\s*LON|(?:\bNL\b)|ADULTS?)(?:\s*\([^)]*\))?\s*[:\-=]?\s*(?:VND|VNĐ)?\s*(\d{1,3}(?:[.,]\d{3})+)\s*(?:VNĐ|VND|Đ|D)?/iu.exec(f);
  const mAdultBefore = /(?:VND|VNĐ)?\s*(\d{1,3}(?:[.,]\d{3})+)\s*(?:VNĐ|VND|Đ|D)?\s*(?:NET\s*)?\/\s*(?:NGUOI\s*LON|NL|ADULT)\b/iu.exec(f);

  let adultAmount = null;
  if (mAdultBefore) adultAmount = parseVndAmountToken(mAdultBefore[1]);
  else if (mAdultAfter) adultAmount = parseVndAmountToken(mAdultAfter[1]);

  if (adultAmount !== null) {
    let childAmount = null;
    let childBand = null;
    const mChildPart = /(?:TRE\s*EM|(?:\bTE\b)|CHILD(?:REN)?)\s*(?:\(?(\d{1,2})\s*[-–—]\s*(?:DUOI\s*)?(\d{1,2})\s*(?:TUOI|T)?\)?)?[^0-9]{0,20}(\d{1,3}(?:[.,]\d{3})+)/iu.exec(f);
    if (mChildPart) {
      childAmount = parseVndAmountToken(mChildPart[3]);
      if (mChildPart[1] && mChildPart[2]) {
        const hi = /DUOI/.test(mChildPart[0]) ? Number(mChildPart[2]) - 1 : Number(mChildPart[2]);
        childBand = { minAge: Number(mChildPart[1]), maxAge: hi };
      }
    }
    return { amount: adultAmount, unit: 'VND/adult/night', childAmount, childBand, ambiguous: false };
  }

  // Reject price ranges like "300.000 - 500.000" (using date-stripped clause so date ranges never false-trigger)
  if (/\d{1,3}[.,]\d{3}\s*[-–—]\s*\d{1,3}[.,]\d{3}/.test(dateStripped)) {
    return { amount: null, unit: null, ambiguous: true };
  }

  const allMoney = [...dateStripped.matchAll(/(\d{1,3}(?:[.,]\d{3})+|\b\d{3,4}\s*k\b)/gi)]
    .map(m => parseVndAmountToken(m[1]))
    .filter(n => n !== null);
  const uniqMoney = [...new Set(allMoney)];
  if (!uniqMoney.length) {
    return { amount: null, unit: null, ambiguous: false };
  }
  if (uniqMoney.length > 1) {
    return { amount: null, unit: null, ambiguous: true };
  }

  const amount = uniqMoney[0];
  let unit = 'VND/room/night';
  if (/(?:\/\s*(?:PHONG\s*NGU|PN|BEDROOM|BR)(?:\s*\/\s*(?:DEM|NIGHT))?|\b(?:PHONG\s*NGU|PN|BEDROOM|BR)\s*\/\s*(?:DEM|NIGHT)|MOI\s*PHONG\s*NGU|PER\s*BEDROOM)\b/.test(f)) {
    unit = 'VND/bedroom/night';
  } else if (/(?:\/\s*(?:NGUOI\s*LON|NL|ADULT)|\b(?:NGUOI\s*LON|NL|ADULT)\s*\/\s*(?:DEM|NIGHT)|MOI\s*NGUOI\s*LON|PER\s*ADULT)\b/.test(f)) {
    unit = 'VND/adult/night';
  } else if (/(?:\/\s*(?:KHACH|NGUOI|PAX|SUAT)(?!\s*LON)|\b(?:KHACH|NGUOI|PAX|PERSON)\s*\/\s*(?:DEM|NIGHT)|MOI\s*KHACH|PER\s*(?:PERSON|PAX|GUEST))\b/.test(f)) {
    unit = 'VND/person/night';
  } else if (/\b(?:GALA|TIEC\s*TOI|TIEC\s*DEM|BUFFET\s*TOI|COMPULSORY\s*DINNER)\b/.test(f) && !/\/\s*(?:PHONG|VILLA|CAN|DEM|ROOM)/.test(f)) {
    unit = 'VND/person/night';
  }
  return { amount, unit, childAmount: null, childBand: null, ambiguous: false };
}

export function evaluateStaySurcharges({
  program = null,
  detail = null,
  roomRow = null,
  roomName = '',
  programTitle = '',
  fromDate = '',
  toDate = '',
  rooms = 1,
  adults = 2,
  children = 0,
  rawChildAges = [],
  matchedNights = null,
  market = 'domestic'
} = {}) {
  const tStart = stamp(fromDate), tEnd = stamp(toDate);
  const len = (tStart !== null && tEnd !== null) ? Math.round((tEnd - tStart) / DAY) : 0;
  if (!integer(len, 1, 31)) {
    return {
      status: 'NONE',
      mandatorySurchargeVerification: 'NONE',
      hasUnconfirmedMandatory: false,
      hasUnconfirmedMandatorySurcharge: false,
      unconfirmedReason: '',
      blockQuoteActions: false,
      mandatoryTotal: 0,
      mandatoryItems: [],
      galaNotes: [],
      optionalItems: [],
      unconfirmedMandatoryItems: []
    };
  }
  const stayNights = Array.from({ length: len }, (_, i) => iso(tStart + DAY * i));
  const safeRooms = integer(Number(rooms), 1, 50) ? Number(rooms) : 1;
  const safeAdults = integer(Number(adults), 1, 250) ? Number(adults) : 2;
  const safeChildren = Math.max(0, Number.isInteger(Number(children)) ? Number(children) : 0);
  const ageCheck = parseAndValidateChildAges(rawChildAges, safeChildren);

  let resolvedProg = program;
  if (!resolvedProg && Array.isArray(detail?.programs)) {
    const wantTitle = normFold(programTitle);
    resolvedProg = (wantTitle && detail.programs.find(p => p && normFold(p.title ?? p.label) === wantTitle))
      || (wantTitle && detail.programs.find(p => p && normFold(p.title ?? p.label).includes(wantTitle)))
      || null;
  }

  let resolvedRow = roomRow;
  if (!resolvedRow && resolvedProg && roomName) {
    const targetKey = normalizeRoomKey(roomName);
    for (const tbl of (resolvedProg.prices || [])) {
      const healed = mergeSplitWeekdayRoomRows(tbl?.rows || []);
      const hit = healed.find(r => r && (String(r.room || '').trim() === roomName || normalizeRoomKey(r.room) === targetKey));
      if (hit) { resolvedRow = hit; break; }
    }
  }

  const effProgTitle = String(resolvedProg?.title ?? resolvedProg?.label ?? programTitle ?? '');
  const progYears = extractYearsFromText(effProgTitle);
  const singleProgYear = progYears.length === 1 ? progYears[0] : null;
  const tableWindows = (resolvedProg?.prices || []).flatMap(tbl =>
    (tbl?.rows || []).flatMap(rw => (rw?.rates || []).flatMap(rt => Array.isArray(rt?.period?.periods) ? rt.period.periods : []))
  ).filter(w => w?.from && w?.to);
  const progTitleWins = extractExplicitWindows(effProgTitle);
  const stayWindows = progTitleWins.length ? progTitleWins : (tableWindows.length ? tableWindows : extractExplicitWindows(String(detail?.stayPeriod || '')));
  const hasCrossYearStayWindow = stayWindows.some(w => String(w.from).slice(0, 4) !== String(w.to).slice(0, 4));
  const strictYearFence = (singleProgYear && !hasCrossYearStayWindow) ? singleProgYear : null;
  const parseOpts = { fallbackYear: singleProgYear, stayWindows };

  const mandatoryItems = [];
  const galaNotes = [];
  const optionalItems = [];
  const unconfirmedMandatoryItems = [];
  const seenMandatoryKeys = new Set();
  const seenGalaNoteKeys = new Set();
  const dinnerIncludedInPkg = isProgramDinnerIncludedInPackage(resolvedProg, detail, roomName || resolvedRow?.room || '', effProgTitle);

  const pushGalaNote = (noteObj) => {
    if (!noteObj || !noteObj.dates?.length) return;
    const dk = `${noteObj.dates.join(',')}|${noteObj.adultAmount ?? 'na'}|${normFold(noteObj.label)}`;
    if (seenGalaNoteKeys.has(dk)) return;
    seenGalaNoteKeys.add(dk);
    galaNotes.push(noteObj);
  };

  // Check if any matchedNight already came from a rate column explicitly stating "bao gồm phụ thu"
  const holidayInclusiveNights = new Set();
  if (Array.isArray(matchedNights)) {
    for (const mn of matchedNights) {
      if (mn?.date && /BAO\s*GOM\s*PHU\s*THU/.test(normFold(mn.colLabel || ''))) {
        holidayInclusiveNights.add(mn.date);
      }
    }
  }

  // 1. Structured mandatoryFees / optionalFees on roomRow or program
  const effRoomName = String(roomName || resolvedRow?.room || '').trim();
  const knownProgramRooms = (resolvedProg?.prices || []).flatMap(tbl => (tbl?.rows || []).map(r => r?.room).filter(Boolean));
  const effMarketNormTop = normFold(market || 'domestic');
  const isDomesticTop = !effMarketNormTop || effMarketNormTop === 'DOM' || effMarketNormTop === 'DOMESTIC' || effMarketNormTop === 'NOI DIA';
  const structMandatory = [...(resolvedRow?.mandatoryFees || []), ...(resolvedProg?.mandatoryFees || [])];
  for (const fee of structMandatory) {
    if (!fee) continue;
    if (fee.market) {
      const fm = normFold(fee.market);
      const feeIsDom = fm === 'DOM' || fm === 'DOMESTIC' || fm === 'NOI DIA';
      if (feeIsDom !== isDomesticTop) continue;
    }
    if (fee.roomScope && effRoomName && !matchesSurchargeRoomScope(fee.roomScope, effRoomName)) continue;
    const feeDates = Array.isArray(fee.dates)
      ? fee.dates
      : (fee.from && fee.to ? stayNights.filter(d => d >= fee.from && d <= fee.to) : []);
    const hitNights = stayNights.filter(d => feeDates.includes(d));
    if (!hitNights.length) continue;
    const lbl = clean(fee.label ?? fee.text, 180) || 'Phụ thu bắt buộc';
    if (fee.optional === true) {
      optionalItems.push({ label: lbl, dates: hitNights, amount: fee.amount ?? null, unit: fee.unit || 'VND/person/night' });
      continue;
    }
    // The 20 (#4.2): Gala / festive dinner fees are NOTE-ONLY (galaNotes[]), NEVER added to mandatoryTotal or blocking quote buttons!
    if (isGalaMealSurcharge(fee, fee.unit || '')) {
      pushGalaNote(buildGalaNoteObject({
        label: lbl,
        dates: hitNights,
        adultAmount: integer(fee.amount, 10000, limit) ? fee.amount : null,
        adultsCount: safeAdults,
        childrenCount: safeChildren,
        childPolicyLines: fee.childPolicySummary ? [fee.childPolicySummary] : [],
        ageCheck,
        includedInPackage: fee.includedInPackage === true || dinnerIncludedInPkg
      }));
      continue;
    }
    const unit = fee.unit || 'VND/room/night';
    let qty = safeRooms;
    if (unit === 'VND/bedroom/night') {
      const brCount = defaultBedroomCountFromRoomName(effRoomName);
      qty = brCount ? safeRooms * brCount : null;
    } else if (unit === 'VND/adult/night') {
      qty = safeAdults;
    } else if (unit === 'VND/person/night') {
      qty = safeChildren === 0 ? safeAdults : null;
    } else if (unit === 'VND/child/night') {
      qty = safeChildren;
    }
    if (qty === null || !integer(fee.amount, 0, limit)) {
      unconfirmedMandatoryItems.push({ label: lbl, dates: hitNights, reason: 'AMOUNT_OR_PAX_UNCONFIRMED' });
      continue;
    }
    const cat = 'holiday_room';
    const freshNights = hitNights.filter(dt => {
      const dedupeKey = `${dt}|${cat}|${fee.amount}|${unit}`;
      if (seenMandatoryKeys.has(dedupeKey)) return false;
      seenMandatoryKeys.add(dedupeKey);
      return true;
    });
    if (!freshNights.length) continue;
    const total = fee.amount * qty * freshNights.length;
    mandatoryItems.push({
      label: lbl,
      category: cat,
      dates: freshNights,
      nightsCount: freshNights.length,
      unitAmount: fee.amount,
      unit,
      quantityPerNight: qty,
      total
    });
  }

  // 2. Scoped text/table surcharges inside the active program ONLY
  const rawEntries = extractScopedProgramSurchargeEntries(resolvedProg, detail, effProgTitle);
  const stitchedEntries = stitchGalaMultilineBlocks(rawEntries, parseOpts);
  let carryHeader = null; // { amount, unit, childAmount, childBand, isOptional, category, label, hasNetToken, verifiedNet }
  let carryDates = null;  // { spans, label }

  const isEntryNetVerifiedAsCtv = (entry) => {
    if (!entry?.hasNetToken) return true;
    if (entry.explicitDeny || entry.hasCostNetPhrase) return false;
    if (entry.explicitAllow || entry.fromCtvPriceColumn) return true;
    if (entry.fromPublishedCtvBlock && entry.isTaxInclusiveNetFormat) return true;
    return false;
  };

  for (const entry of stitchedEntries) {
    // 2a. Stitched multi-line Gala block (e.g. Radisson Blu: header with date + adult price line + child 50%/free lines)
    // The 20 (#4.2): Gala dinners go strictly to galaNotes[] (NOTE-ONLY, mandatoryTotal += 0, NEVER push to unconfirmedMandatoryItems)
    if (entry.stitchedGala) {
      let spans = Array.isArray(entry.headerSpans) ? entry.headerSpans : parseFlexibleDateSpans(entry.headerText || entry.text, parseOpts);
      if (strictYearFence) {
        spans = spans.filter(sp => Number(sp.to.slice(0, 4)) >= strictYearFence);
      }
      if (!spans.length) continue;

      const hitNights = stayNights.filter(dt => {
        const t = stamp(dt);
        return spans.some(sp => {
          const ab = span(sp);
          return ab && t >= ab[0] && t <= ab[1];
        });
      });
      if (!hitNights.length) continue;

      const headerFold = normFold(`${entry.headerText || ''} ${entry.adultEntry?.text || ''}`);
      const hasExplicitOptional = /\b(?:TUY\s*CHON|KHONG\s*BAT\s*BUOC|OPTIONAL|NEU\s*KHACH\s*CHON|DAT\s*THEM\s*NEU\s*CAN|THEO\s*NHU\s*CAU)\b/.test(headerFold);
      const hasExplicitMandatory = entry.sectionMandatory === true || /\b(?:BAT\s*BUOC|COMPULSORY|MANDATORY)\b/.test(headerFold);
      const isOptional = hasExplicitOptional || (!hasExplicitMandatory && /\bDAT\s*THEM\b/.test(headerFold));

      const cleanHeaderLbl = clean(
        String(entry.headerText || entry.text || '')
          .replace(/^\d+[.)]\s*/, '')
          .replace(/[:：]\s*$/, ''),
        160
      ) || 'Bữa tối Gala';

      const parsedMoney = entry.adultEntry
        ? extractAmountsAndUnitFromSurchargeClause(entry.adultEntry.text)
        : { amount: null, unit: null, childAmount: null, childBand: null, ambiguous: false };

      if (isOptional) {
        optionalItems.push({
          label: cleanHeaderLbl,
          category: 'gala',
          dates: hitNights,
          unitAmount: parsedMoney.amount,
          unit: parsedMoney.unit || 'VND/adult/night'
        });
        continue;
      }

      const childBands = [];
      const childPolicyLines = [];
      if (parsedMoney.childAmount !== null && parsedMoney.childBand) {
        childBands.push({
          minAge: parsedMoney.childBand.minAge,
          maxAge: parsedMoney.childBand.maxAge,
          free: parsedMoney.childAmount === 0,
          amount: parsedMoney.childAmount
        });
      }
      for (const ce of (entry.childEntries || [])) {
        if (ce?.text) childPolicyLines.push(ce.text);
        const b = ce.parsedChildBand || parseGalaChildSubBand(ce.text);
        if (!b) continue;
        const resolvedAmt = b.amount !== null && b.amount !== undefined
          ? b.amount
          : (b.percent !== null && b.percent !== undefined && parsedMoney.amount !== null
            ? Math.round((parsedMoney.amount * b.percent) / 100)
            : null);
        if (resolvedAmt !== null) {
          childBands.push({
            minAge: b.minAge,
            maxAge: b.maxAge,
            free: resolvedAmt === 0,
            amount: resolvedAmt
          });
        }
      }

      pushGalaNote(buildGalaNoteObject({
        label: cleanHeaderLbl,
        dates: hitNights,
        adultAmount: (!parsedMoney.ambiguous && parsedMoney.amount !== null) ? parsedMoney.amount : null,
        adultsCount: safeAdults,
        childrenCount: safeChildren,
        childPolicyLines,
        childBands,
        ageCheck,
        includedInPackage: dinnerIncludedInPkg
      }));
      continue;
    }

    // 2b. Single-line / carry-down surcharge clauses
    const rawLine = entry.text;
    const clauses = splitSurchargeClauses(rawLine, parseOpts);
    for (const clause of clauses) {
      const f = normFold(clause);
      if (!f) continue;

      // Skip pure child-sharing / extra-bed / upgrade / early-late check-in / transfer policy lines
      const isGalaOrMeal = isGalaMealSurcharge(clause);
      const isPureChildPolicy = !isGalaOrMeal
        && /\b(?:TRE\s*EM|TRE\s*TU|TRE\s*DUOI|EM\s*BE|CHILD|CHILDREN)\b/.test(f)
        && !/\b(?:PHU\s*THU\s*(?:CAO\s*DIEM|LE|TET|PHONG|NGAY\s*LE|DINH\s*DIEM))\b/.test(f);
      if (isPureChildPolicy) continue;

      const isExtraBedOrTransfer = !isGalaOrMeal
        && /\b(?:GIUONG\s*PHU|EXTRA\s*BED|EX+E*TRABED|NANG\s*HANG|UPGRADE|EARLY\s*CHECK|LATE\s*CHECK|NHAN\s*PHONG\s*SOM|TRA\s*PHONG\s*MUON|XE\s*DUA\s*DON|SAN\s*BAY|HOAN\s*HUY|NO[\s-]*SHOW)\b/.test(f);
      if (isExtraBedOrTransfer) continue;

      // Ignore negative exclusion notes ("không áp dụng", "miễn phụ thu")
      if (/\b(?:MIEN\s*PHU\s*THU|KHONG\s*PHU\s*THU|KHONG\s*THU\s*PHU\s*THU)\b/.test(f)) continue;
      if (/\bKHONG\s*AP\s*DUNG\b/.test(f) && !/\d{1,3}[.,]\d{3}/.test(stripDateTokensFromSurchargeText(clause))) continue;

      // Quy chuẩn 2 (Marriott Non Nước): Fireworks TBA ("pháo hoa chưa công bố / thông báo sau / DIFF TBA") -> NEVER auto-apply arbitrary date/fee
      if (/\b(?:PHAO\s*HOA|DIFF|FIREWORKS?)\b/.test(f) && /\b(?:CHUA\s*CONG\s*BO|THONG\s*BAO\s*SAU|TBA|CHUA\s*CO\s*LICH|LIEN\s*HE)\b/.test(f)) {
        const fwSpans = parseFlexibleDateSpans(clause, parseOpts);
        const fwHit = fwSpans.length
          ? stayNights.filter(dt => { const t = stamp(dt); return fwSpans.some(sp => { const ab = span(sp); return ab && t >= ab[0] && t <= ab[1]; }); })
          : [];
        if (fwHit.length) {
          unconfirmedMandatoryItems.push({
            label: clean(clause, 180) || 'Phụ thu ngày pháo hoa (chưa công bố)',
            category: 'holiday_room',
            dates: fwHit,
            reason: 'DIFF_DATES_TBA'
          });
        }
        continue;
      }

      // Quy chuẩn 2 (Marriott Non Nước): Market-scoped holiday surcharge (e.g. "30/4-2/5 riêng nội địa")
      const effMarketNorm = normFold(market || 'domestic');
      const isDomesticReq = !effMarketNorm || effMarketNorm === 'DOM' || effMarketNorm === 'DOMESTIC' || effMarketNorm === 'NOI DIA';
      const clauseHasDomOnly = /\b(?:RIENG\s*NOI\s*DIA|CHI\s*(?:AP\s*DUNG\s*)?(?:CHO\s*)?(?:KHACH\s*)?NOI\s*DIA|DOMESTIC\s*ONLY)\b/.test(f);
      const clauseHasInbOnly = /\b(?:RIENG\s*(?:INBOUND|QUOC\s*TE)|CHI\s*(?:AP\s*DUNG\s*)?(?:CHO\s*)?(?:KHACH\s*)?(?:INBOUND|QUOC\s*TE)|INBOUND\s*ONLY)\b/.test(f);
      if (clauseHasDomOnly && !isDomesticReq) continue;
      if (clauseHasInbOnly && isDomesticReq) continue;

      const hasExplicitOptional = /\b(?:TUY\s*CHON|KHONG\s*BAT\s*BUOC|OPTIONAL|NEU\s*KHACH\s*CHON|DAT\s*THEM\s*NEU\s*CAN|THEO\s*NHU\s*CAU)\b/.test(f);
      const hasExplicitMandatory = entry.sectionMandatory === true || /\b(?:BAT\s*BUOC|COMPULSORY|MANDATORY)\b/.test(f);
      const isRoomHolidaySurcharge = /\b(?:PHU\s*THU|SURCHARGE)\b/.test(f) && !isGalaOrMeal;
      if (!isGalaOrMeal && !isRoomHolidaySurcharge && !carryHeader && !carryDates) continue;

      const clauseRoomScope = extractRoomScopeFromSurchargeClause(clause, knownProgramRooms);
      if (clauseRoomScope && effRoomName && !matchesSurchargeRoomScope(clauseRoomScope, effRoomName)) continue;

      const isOptional = hasExplicitOptional || (isGalaOrMeal && !hasExplicitMandatory && /\bDAT\s*THEM\b/.test(f));
      const category = isGalaOrMeal ? 'gala' : 'holiday_room';
      let spans = parseFlexibleDateSpans(clause, parseOpts);
      if (strictYearFence) {
        spans = spans.filter(sp => Number(sp.to.slice(0, 4)) >= strictYearFence);
      }
      const parsedMoney = extractAmountsAndUnitFromSurchargeClause(clause);
      const clauseNetVerified = isEntryNetVerifiedAsCtv(entry);

      // Carry-down Case A: Header has amount ("Phụ thu Lễ/Tết 350.000đ/phòng/đêm áp dụng:") without dates
      if (!spans.length && parsedMoney.amount !== null && (isRoomHolidaySurcharge || isGalaOrMeal)) {
        carryHeader = {
          ...parsedMoney,
          isOptional,
          category,
          hasNetToken: Boolean(entry.hasNetToken),
          netVerified: clauseNetVerified,
          label: clean(clause.replace(/[:：]\s*$/, ''), 140) || 'Phụ thu Lễ/Tết'
        };
        carryDates = null;
        continue;
      }
      // Carry-down Case B: Header has dates ("Đêm Giao thừa 31/12/2026:") without amount
      if (spans.length > 0 && parsedMoney.amount === null && !parsedMoney.ambiguous && !/\b(?:LIEN\s*HE|THEO\s*THONG\s*BAO|XAC\s*NHAN|CHUA\s*CO)\b/.test(f) && /[:：]\s*$/.test(clause.trim())) {
        carryDates = { spans, label: clean(clause.replace(/[:：]\s*$/, ''), 120) };
        continue;
      }

      const effSpans = spans.length ? spans : (carryDates?.spans || []);
      const effMoney = (parsedMoney.amount !== null || parsedMoney.ambiguous)
        ? parsedMoney
        : (spans.length && carryHeader ? carryHeader : parsedMoney);
      const effOptional = spans.length && parsedMoney.amount === null && carryHeader ? carryHeader.isOptional : isOptional;
      const effCategory = spans.length && parsedMoney.amount === null && carryHeader ? carryHeader.category : category;
      const effHasNet = (parsedMoney.amount !== null || parsedMoney.ambiguous)
        ? Boolean(entry.hasNetToken)
        : (spans.length && carryHeader ? Boolean(carryHeader.hasNetToken) : Boolean(entry.hasNetToken));
      const effNetVerified = (parsedMoney.amount !== null || parsedMoney.ambiguous)
        ? clauseNetVerified
        : (spans.length && carryHeader ? carryHeader.netVerified : clauseNetVerified);

      if (!effSpans.length) continue;

      const hitNights = stayNights.filter(dt => {
        if (effCategory === 'holiday_room' && holidayInclusiveNights.has(dt)) return false;
        const t = stamp(dt);
        return effSpans.some(sp => {
          const ab = span(sp);
          return ab && t >= ab[0] && t <= ab[1];
        });
      });
      if (!hitNights.length) continue;

      const displayLbl = clean(
        (spans.length && parsedMoney.amount === null && carryHeader)
          ? `${carryHeader.label} (${clause.replace(/^[-•*+\s]+/, '').trim()})`
          : (!spans.length && carryDates?.label ? `${carryDates.label} · ${clause}` : clause),
        180
      ) || (effCategory === 'gala' ? 'Tiệc Lễ/Tết' : 'Phụ thu Lễ/Tết');

      if (effOptional) {
        optionalItems.push({
          label: displayLbl,
          category: effCategory,
          dates: hitNights,
          unitAmount: effMoney.amount,
          unit: effMoney.unit || 'VND/person/night'
        });
        continue;
      }

      // The 20 (#4.2): Gala / festive dinner lines are ALWAYS note-only (galaNotes[]), NEVER added to mandatoryTotal or blocking quote buttons!
      if (effCategory === 'gala' && isGalaMealSurcharge(displayLbl, effMoney.unit || '')) {
        const inlineChildBands = [];
        if (effMoney.childAmount !== null && effMoney.childBand) {
          inlineChildBands.push({
            minAge: effMoney.childBand.minAge,
            maxAge: effMoney.childBand.maxAge,
            free: effMoney.childAmount === 0,
            amount: effMoney.childAmount
          });
        }
        const shortGalaLabel = clean(displayLbl.split(/[:：]/)[0].replace(/^\d+[.)]\s*/, ''), 120) || displayLbl;
        pushGalaNote(buildGalaNoteObject({
          label: shortGalaLabel,
          dates: hitNights,
          adultAmount: (!effMoney.ambiguous && effMoney.amount !== null) ? effMoney.amount : null,
          adultsCount: safeAdults,
          childrenCount: safeChildren,
          childBands: inlineChildBands,
          ageCheck,
          includedInPackage: dinnerIncludedInPkg
        }));
        continue;
      }

      if (effMoney.amount === null || effMoney.ambiguous) {
        unconfirmedMandatoryItems.push({
          label: displayLbl,
          category: effCategory,
          dates: hitNights,
          reason: effMoney.ambiguous ? 'AMBIGUOUS_AMOUNT' : 'MISSING_AMOUNT'
        });
        continue;
      }

      if (effHasNet && !effNetVerified) {
        unconfirmedMandatoryItems.push({
          label: displayLbl,
          category: effCategory,
          dates: hitNights,
          reason: 'UNVERIFIED_NET'
        });
        continue;
      }

      let perNightAmount = 0;
      let qtyPerNight = safeRooms;
      if (effMoney.unit === 'VND/bedroom/night') {
        const brCount = defaultBedroomCountFromRoomName(roomName || resolvedRow?.room || '');
        if (!brCount) {
          unconfirmedMandatoryItems.push({ label: `${displayLbl} (chưa rõ số phòng ngủ)`, category: effCategory, dates: hitNights, reason: 'UNKNOWN_BEDROOM_COUNT' });
          continue;
        }
        qtyPerNight = safeRooms * brCount;
        perNightAmount = effMoney.amount * qtyPerNight;
      } else if (effMoney.unit === 'VND/adult/night') {
        qtyPerNight = safeAdults;
        perNightAmount = effMoney.amount * safeAdults;
      } else if (effMoney.unit === 'VND/person/night') {
        if (safeChildren > 0) {
          unconfirmedMandatoryItems.push({ label: `${displayLbl} (cần xác nhận mức trẻ em)`, category: effCategory, dates: hitNights, reason: 'PERSON_UNIT_WITH_CHILDREN' });
          continue;
        }
        qtyPerNight = safeAdults;
        perNightAmount = effMoney.amount * safeAdults;
      } else {
        qtyPerNight = safeRooms;
        perNightAmount = effMoney.amount * safeRooms;
      }

      const freshNights = hitNights.filter(dt => {
        const dk = `${dt}|${effCategory}|${effMoney.amount}|${effMoney.unit}`;
        if (seenMandatoryKeys.has(dk)) return false;
        seenMandatoryKeys.add(dk);
        return true;
      });
      if (!freshNights.length) continue;

      const isPerPersonUnit = /person|guest|adult|child|pax|khach|nguoi/i.test(String(effMoney.unit || ''));
      const qtyNoun = effMoney.unit === 'VND/bedroom/night' ? 'phòng ngủ' : (isPerPersonUnit ? 'khách' : 'phòng');
      mandatoryItems.push({
        label: displayLbl,
        category: effCategory,
        dates: freshNights,
        nightsCount: freshNights.length,
        unitAmount: effMoney.amount,
        unitPrice: effMoney.amount,
        unit: effMoney.unit,
        quantityPerNight: qtyPerNight,
        qtyLabel: `${qtyPerNight} ${qtyNoun} x ${freshNights.length} đêm`,
        perNightTotal: perNightAmount,
        total: perNightAmount * freshNights.length,
        verificationStatus: 'VERIFIED_CTV',
        hasNetToken: effHasNet
      });
    }
  }

  const knownMandatorySum = mandatoryItems.reduce((s, it) => s + it.total, 0);
  if (unconfirmedMandatoryItems.length > 0) {
    const missingNames = unconfirmedMandatoryItems.map(x => typeof x === 'string' ? x : x?.label).filter(Boolean);
    const hasUnverifiedNet = unconfirmedMandatoryItems.some(x => x && typeof x === 'object' && x.reason === 'UNVERIFIED_NET');
    return {
      status: 'UNCONFIRMED_MANDATORY',
      mandatorySurchargeVerification: hasUnverifiedNet ? 'UNVERIFIED_NET' : 'UNCONFIRMED',
      hasUnconfirmedMandatory: true,
      hasUnconfirmedMandatorySurcharge: true,
      unconfirmedReason: 'Cần Sales kiểm phụ thu',
      blockQuoteActions: true,
      unconfirmedNote: missingNames.length
        ? `Cần Sales kiểm phụ thu — Chưa gồm phụ thu bắt buộc cần Sales xác nhận: ${missingNames.join('; ')}`
        : 'Cần Sales kiểm phụ thu — Chưa gồm phụ thu Lễ/Tết bắt buộc cần Sales xác nhận',
      mandatoryTotal: null,
      knownMandatoryTotal: knownMandatorySum,
      mandatoryItems,
      galaNotes,
      optionalItems,
      unconfirmedMandatoryItems
    };
  }

  return {
    status: mandatoryItems.length > 0 ? 'CONFIRMED' : 'NONE',
    mandatorySurchargeVerification: mandatoryItems.length > 0 ? 'VERIFIED_CTV' : 'NONE',
    hasUnconfirmedMandatory: false,
    hasUnconfirmedMandatorySurcharge: false,
    unconfirmedReason: '',
    blockQuoteActions: false,
    unconfirmedNote: '',
    mandatoryTotal: knownMandatorySum,
    knownMandatoryTotal: knownMandatorySum,
    mandatoryItems,
    galaNotes,
    optionalItems,
    unconfirmedMandatoryItems: []
  };
}

function isMealPlanTierLabel(lblNorm) {
  return /\b(?:RO|BB|HB|FB|AI|ROOM\s*ONLY|BED\s*&\s*BREAKFAST|HALF\s*BOARD|FULL\s*BOARD|ALL\s*INCLUSIVE|AN\s*SANG|AN\s*2\s*BUA|AN\s*3\s*BUA)\b/.test(lblNorm);
}

function resolveNightRateWithConflictCheck(hits, t) {
  const ranked = hits.map(({ r, period, cond }) => {
    const wc = Array.isArray(period?.weekdayCodes) ? period.weekdayCodes : [];
    const hasWeekday = (wc.length > 0 && wc.length < 7) ? 1 : 0;
    const spanDays = coveringSpanLengthDays(t, period);
    const lblN = normFold(r?.colLabel || '');
    const isPeakHol = /\b(?:LE[\s/&-]*TET|NGAY\s*LE|DINH\s*DIEM|PEAK|FESTIVE|HOLIDAY|NOEL|GIAO\s*THUA|GIANG\s*SINH|CAO\s*DIEM)\b/.test(lblN) ? 1 : 0;
    const isHolidayExact = /\b(?:LE[\s/&-]*TET|NGAY\s*LE|DINH\s*DIEM|FESTIVE|HOLIDAY|NOEL|GIAO\s*THUA|GIANG\s*SINH)\b/.test(lblN) || (Boolean(isPeakHol) && spanDays <= 21);
    const tier = isHolidayExact ? 3 : (hasWeekday ? 2 : 1);
    const condSpec = computeConditionSpecificity(cond || normalizeConditionObj(r));
    return { r, tier, hasWeekday, spanDays, isPeakHol, condSpec, lblN, amount: Number(r?.amount || 0) };
  });
  ranked.sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier;
    if (b.hasWeekday !== a.hasWeekday) return b.hasWeekday - a.hasWeekday;
    if (a.spanDays !== b.spanDays) return a.spanDays - b.spanDays;
    if (b.isPeakHol !== a.isPeakHol) return b.isPeakHol - a.isPeakHol;
    if (b.condSpec !== a.condSpec) return b.condSpec - a.condSpec;
    return a.amount - b.amount;
  });
  const top = ranked[0];
  const sameScope = ranked.filter(x =>
    x.tier === top.tier &&
    x.hasWeekday === top.hasWeekday &&
    x.spanDays === top.spanDays &&
    x.isPeakHol === top.isPeakHol &&
    x.condSpec === top.condSpec
  );
  const distinctAmounts = new Set(sameScope.map(x => x.amount));
  if (distinctAmounts.size > 1) {
    const allDistinctMealTiers = sameScope.every(x => isMealPlanTierLabel(x.lblN));
    if (!allDistinctMealTiers) {
      return { conflict: true, rate: null, conflictingRates: sameScope.map(x => x.r) };
    }
  }
  return { conflict: false, rate: top.r, conflictingRates: [] };
}

export function buildPublicQuoteViewModel({
  hotelName = '',
  stars = null,
  address = '',
  province = '',
  roomName = '',
  roomRow = null,
  occupancy = null,
  occupancyEval = null,
  program = null,
  detail = null,
  programTitle = '',
  programKind = '',
  fromDate = '',
  toDate = '',
  nights = 1,
  rooms = 1,
  adults = 2,
  declaredChildren = 0,
  rawChildAges = [],
  rateStatus = 'EXACT',
  roomTotal = 0,
  roomPerNight = 0,
  nightBreakdown = null,
  isVilla = false,
  customClientTotal = 0,
  structuredChildBands = null,
  defaultChildUnit = 'VND/child/night',
  childPolicyLines = [],
  allowChildTextParser = true,
  childBreakfastChoice = 'unconfirmed',
  staySurcharges = null,
  mandatorySurchargeTotal: explicitMandatoryTotal = undefined,
  mandatorySurchargeStatus: explicitMandatoryStatus = undefined,
  unconfirmedMandatorySurcharges = null,
  optionalSurcharges: explicitOptionalSurcharges = null,
  roomTotalIncludesMandatorySurcharges = false,
  needsSalesAllotmentCheck = null,
  missingDates = [],
  conflictDates = [],
  blackoutNights = [],
  stopSaleBlocked = false,
  stopSaleNights = [],
  stopSaleReason = '',
  fitLimitExceeded = false,
  fitLimitMessage = '',
  rawMarketLabel = '',
  marketLabel = '',
  programDisplayTitle = ''
} = {}) {
  // SECURITY BOUNDARY: ViewModel contains ZERO internal CTV/NET/markup fields!
  const hasInvalidDatePair = Boolean(
    (fromDate && toDate && (stamp(fromDate) === null || stamp(toDate) === null || stamp(toDate) <= stamp(fromDate)))
    || rateStatus === 'INVALID_DATES'
  );
  const computedNightsFromDates = (fromDate && toDate && stamp(fromDate) !== null && stamp(toDate) !== null && stamp(toDate) > stamp(fromDate))
    ? Math.round((stamp(toDate) - stamp(fromDate)) / DAY)
    : null;
  const safeNights = hasInvalidDatePair
    ? 0
    : (integer(computedNightsFromDates, 1, 31) ? computedNightsFromDates : (integer(nights, 1, 31) ? nights : 1));
  const safeRooms = integer(rooms, 1, 30) ? rooms : 1;
  const safeAdults = integer(adults, 1, 200) ? adults : 2;
  const safeDeclaredChildren = Math.max(0, Number.isInteger(Number(declaredChildren)) ? Number(declaredChildren) : 0);
  const needSalesCheck = needsSalesAllotmentCheck !== null
    ? Boolean(needsSalesAllotmentCheck)
    : classifyProgramAllotmentNeed(programTitle, programKind);
  const hasCustomTotal = Number.isSafeInteger(customClientTotal) && customClientTotal > 0;

  const occResult = occupancyEval || evaluateOccupancyForStay({
    roomRow,
    occupancy,
    roomName,
    program,
    detail,
    rooms: safeRooms,
    adults: safeAdults,
    children: safeDeclaredChildren
  });

  const isStopSale = Boolean(stopSaleBlocked || rateStatus === 'STOP_SALE' || (Array.isArray(stopSaleNights) && stopSaleNights.length > 0));
  const isFitLimit = Boolean(fitLimitExceeded || rateStatus === 'FIT_LIMIT_EXCEEDED');
  let effectiveStatus = hasInvalidDatePair
    ? 'INVALID_DATES'
    : (isStopSale
      ? 'STOP_SALE'
      : (isFitLimit
        ? 'FIT_LIMIT_EXCEEDED'
        : (occResult.status === 'CAPACITY_EXCEEDED'
          ? 'CAPACITY_EXCEEDED'
          : (hasCustomTotal && !['CONFLICT', 'BLACKOUT_DATES', 'EXPIRED_PROGRAM', 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY', 'STOP_SALE', 'FIT_LIMIT_EXCEEDED'].includes(rateStatus)
            ? 'EXACT'
            : String(rateStatus || 'NO_RATE_FOR_DATES')))));

  const childEval = evaluateChildSurcharges({
    declaredChildren: safeDeclaredChildren,
    rawChildAges,
    nights: Math.max(1, safeNights),
    structuredBands: structuredChildBands,
    defaultChildUnit,
    policyLines: childPolicyLines,
    allowTextParser: allowChildTextParser,
    childBreakfastChoice
  });

  const computedSurcharges = staySurcharges || ((program || detail) && fromDate && toDate && !hasInvalidDatePair
    ? evaluateStaySurcharges({
        program,
        detail,
        roomRow,
        roomName,
        programTitle,
        fromDate,
        toDate,
        rooms: safeRooms,
        adults: safeAdults,
        children: safeDeclaredChildren,
        rawChildAges
      })
    : null);

  const hasUnconfirmedMandatory = explicitMandatoryStatus === 'UNCONFIRMED'
    || explicitMandatoryStatus === 'UNCONFIRMED_MANDATORY'
    || (Array.isArray(unconfirmedMandatorySurcharges) && unconfirmedMandatorySurcharges.length > 0)
    || computedSurcharges?.status === 'UNCONFIRMED_MANDATORY';

  const resolvedMandatorySurchargeTotal = hasUnconfirmedMandatory
    ? null
    : (Number.isSafeInteger(explicitMandatoryTotal) && explicitMandatoryTotal >= 0
      ? explicitMandatoryTotal
      : (computedSurcharges?.mandatoryTotal || 0));

  const mandatorySurchargeBreakdown = computedSurcharges?.mandatoryItems || [];
  const resolvedGalaNotes = Array.isArray(computedSurcharges?.galaNotes) ? computedSurcharges.galaNotes : [];
  const resolvedOptionalSurcharges = Array.isArray(explicitOptionalSurcharges)
    ? explicitOptionalSurcharges
    : (computedSurcharges?.optionalItems || []);
  const resolvedUnconfirmedMandatory = Array.isArray(unconfirmedMandatorySurcharges)
    ? unconfirmedMandatorySurcharges
    : (computedSurcharges?.unconfirmedMandatoryItems || []);

  const extraBedTotal = occResult.status === 'OK_WITH_EXTRA_BED' && safeNights > 0
    ? occResult.extraBedsNeeded * occResult.extraBedFeePerNight * safeNights
    : 0;

  const validRoomTotal = effectiveStatus === 'EXACT'
    ? (hasCustomTotal ? customClientTotal : (Number.isSafeInteger(roomTotal) && roomTotal > 0 ? roomTotal : 0))
    : 0;
  const denomUnits = safeRooms * safeNights;
  let validRoomPerNight = 0;
  if (validRoomTotal > 0 && denomUnits > 0) {
    if (hasCustomTotal) {
      // Issue #10 Loi 1: Only emit derived unit rate when customClientTotal divides evenly; never round inaccurately!
      validRoomPerNight = (validRoomTotal % denomUnits === 0) ? (validRoomTotal / denomUnits) : 0;
    } else {
      validRoomPerNight = Number.isSafeInteger(roomPerNight) && roomPerNight > 0
        ? roomPerNight
        : Math.round(validRoomTotal / denomUnits);
    }
  }

  const unit = isVilla ? 'villa/đêm' : 'phòng/đêm';
  const unitNoun = isVilla ? 'villa' : 'phòng';

  const fmtMoney = n => Number.isSafeInteger(n) ? new Intl.NumberFormat('vi-VN').format(n) + ' đ' : '';
  const pricingLines = [];
  let showRoomTotal = false;
  let showGrandTotal = false;
  let grandTotal = null;
  let childSurchargeTotal = null;
  let provisionalRoomLabel = 'Tiền phòng';
  let statusNote = '';
  const safeBlackouts = Array.isArray(blackoutNights) ? [...blackoutNights] : [];

  if (effectiveStatus !== 'EXACT' || validRoomTotal <= 0) {
    showRoomTotal = false;
    showGrandTotal = false;
    grandTotal = null;
    if (effectiveStatus === 'INVALID_DATES') {
      statusNote = 'Ngày trả phòng phải sau ngày nhận phòng.';
    } else if (effectiveStatus === 'STOP_SALE') {
      const ssNightsTxt = Array.isArray(stopSaleNights) && stopSaleNights.length ? ` (${stopSaleNights.join(', ')})` : '';
      const ssDetail = stopSaleReason ? ` — ${stopSaleReason}` : '';
      statusNote = `Hạng phòng đang Dừng bán (Stop Sale)${ssNightsTxt}${ssDetail}. Không thể chốt hay sao chép báo giá — vui lòng liên hệ Sales kiểm tra hoặc chọn hạng phòng khác.`;
    } else if (effectiveStatus === 'FIT_LIMIT_EXCEEDED') {
      statusNote = fitLimitMessage || 'Đơn từ 9 phòng trở lên vượt giới hạn FIT — không chốt giá FIT tự động, vui lòng liên hệ Sales báo giá đoàn.';
    } else if (effectiveStatus === 'CAPACITY_EXCEEDED') {
      statusNote = occResult.message;
    } else if (effectiveStatus === 'BLACKOUT_DATES') {
      const boText = safeBlackouts.length ? ` (${safeBlackouts.join(', ')})` : '';
      statusNote = `Chương trình không áp dụng cho đêm bị loại trừ${boText} — vui lòng chọn chương trình khác hoặc liên hệ Sales kiểm tra.`;
    } else if (effectiveStatus === 'CONFLICT') {
      statusNote = 'Dữ liệu giá có mâu thuẫn cho giai đoạn chọn — vui lòng liên hệ Sales kiểm tra.';
    } else if (effectiveStatus === 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY') {
      statusNote = 'Chưa có quy định giá cho kỳ lưu trú dài đêm này (nguồn chỉ ghi mức số đêm liên tiếp cố định, không ghi "từ/tối thiểu N đêm") — vui lòng liên hệ Product / Sales xác minh hoặc chọn chương trình Hợp đồng.';
    } else if (effectiveStatus === 'MIN_STAY_NOT_MET') {
      statusNote = 'Yêu cầu tối thiểu 2 đêm (chương trình không áp dụng cho kỳ lưu trú ngắn hơn) — vui lòng chọn chương trình khác hoặc tăng số đêm lưu trú.';
    } else if (effectiveStatus === 'EXPIRED_PROGRAM') {
      statusNote = 'Chương trình đã hết hiệu lực — vui lòng liên hệ Sales kiểm tra bảng giá mới.';
    } else if (effectiveStatus === 'PARTIAL') {
      statusNote = 'Thiếu giá cho một số đêm trong kỳ ở — vui lòng liên hệ Sales kiểm tra.';
    } else {
      statusNote = 'Chưa có giá áp dụng cho giai đoạn chọn — vui lòng liên hệ Sales kiểm tra.';
    }
    pricingLines.push(statusNote);
    if (needSalesCheck && effectiveStatus !== 'INVALID_DATES') pricingLines.push('Liên hệ Sales kiểm quỹ');
  } else {
    showRoomTotal = true;
    const hasMultiTier = Array.isArray(nightBreakdown) && nightBreakdown.length > 1 && !hasCustomTotal;
    if (hasMultiTier) {
      pricingLines.push('Chi tiết đơn giá theo ngày:');
      for (const seg of nightBreakdown) {
        const segRange = seg.from === seg.to ? seg.from : `${seg.from} – ${seg.to}`;
        const lblStr = seg.label ? ` · ${seg.label}` : '';
        pricingLines.push(`- ${seg.rangeDisplay || segRange} (${seg.nights} đêm${lblStr}): ${fmtMoney(seg.sellingPerNight ?? seg.amount)}/${unit}`);
      }
    } else if (validRoomPerNight > 0) {
      pricingLines.push(`Đơn giá: ${fmtMoney(validRoomPerNight)}/${unit}`);
    }

    if (hasUnconfirmedMandatory) {
      // Mục 6: Phụ thu Lễ/Tết bắt buộc chưa rõ số tiền -> Tạm tính tiền phòng, CẤM ghi Tổng tiền trọn gói!
      showGrandTotal = false;
      grandTotal = null;
      provisionalRoomLabel = 'Tạm tính tiền phòng';
      pricingLines.push(`Tạm tính tiền phòng: ${fmtMoney(validRoomTotal)}`);
      const knownMand = computedSurcharges?.knownMandatoryTotal || 0;
      if (knownMand > 0 && !roomTotalIncludesMandatorySurcharges) {
        pricingLines.push(`Phụ thu bắt buộc đã xác định: ${fmtMoney(knownMand)}`);
      }
      const missingNames = resolvedUnconfirmedMandatory.map(x => typeof x === 'string' ? x : x?.label).filter(Boolean);
      pricingLines.push(
        missingNames.length
          ? `Chưa gồm phụ thu bắt buộc cần Sales xác nhận: ${missingNames.join('; ')}`
          : 'Chưa gồm phụ thu Lễ/Tết bắt buộc cần Sales xác nhận'
      );
      if (childEval.status === 'CONFIRMED') {
        childSurchargeTotal = childEval.childSurchargeTotal;
        pricingLines.push(`Phụ thu trẻ em: ${childEval.allFree ? '0 đ (Miễn phí theo chính sách)' : fmtMoney(childSurchargeTotal)}`);
      } else if (childEval.status === 'UNCONFIRMED') {
        pricingLines.push('Chưa gồm phụ thu trẻ em, nếu có');
      }
    } else {
      const addMand = roomTotalIncludesMandatorySurcharges ? 0 : (resolvedMandatorySurchargeTotal || 0);
      const basePlusMandatory = validRoomTotal + addMand + extraBedTotal;

      pricingLines.push(
        hasCustomTotal && validRoomPerNight === 0 && safeNights > 0
          ? `Tiền phòng (${safeNights} đêm): ${fmtMoney(validRoomTotal)}`
          : `Tiền phòng: ${fmtMoney(validRoomTotal)}`
      );
      if ((resolvedMandatorySurchargeTotal || 0) > 0 && !roomTotalIncludesMandatorySurcharges) {
        for (const item of mandatorySurchargeBreakdown) {
          pricingLines.push(`Phụ thu bắt buộc (${item.label}): ${fmtMoney(item.total)}`);
        }
        if (!mandatorySurchargeBreakdown.length) {
          pricingLines.push(`Phụ thu Lễ/Tết bắt buộc: ${fmtMoney(resolvedMandatorySurchargeTotal)}`);
        }
      }
      if (extraBedTotal > 0) {
        pricingLines.push(`Phụ thu giường phụ: ${fmtMoney(extraBedTotal)}`);
      }

      if (childEval.status === 'NONE') {
        showGrandTotal = true;
        grandTotal = basePlusMandatory;
        pricingLines.push(`Tổng tiền trọn gói: ${fmtMoney(grandTotal)}`);
      } else if (childEval.status === 'CONFIRMED') {
        childSurchargeTotal = childEval.childSurchargeTotal;
        grandTotal = basePlusMandatory + childSurchargeTotal;
        showGrandTotal = true;
        pricingLines.push(`Phụ thu trẻ em: ${childEval.allFree ? '0 đ (Miễn phí theo chính sách)' : fmtMoney(childSurchargeTotal)}`);
        pricingLines.push(`Tổng tiền (đã gồm phụ thu trẻ em): ${fmtMoney(grandTotal)}`);
      } else {
        // Mục 12 (v6.4 invariant): Chưa đủ căn cứ tính phụ thu trẻ em -> giữ nguyên Tiền phòng + Chưa gồm phụ thu trẻ em, nếu có
        showGrandTotal = false;
        grandTotal = null;
        pricingLines.push(
          childEval.reason === 'CHILD_BREAKFAST_CONFIRMATION_REQUIRED' && childEval.note
            ? childEval.note
            : 'Chưa gồm phụ thu trẻ em, nếu có'
        );
      }
    }

    for (const opt of resolvedOptionalSurcharges) {
      const optAmt = Number.isSafeInteger(opt?.unitAmount) ? `: ${fmtMoney(opt.unitAmount)}` : '';
      pricingLines.push(`Tùy chọn (không cộng tự động): ${opt.label}${optAmt}`);
    }

    if (resolvedGalaNotes.length) {
      pricingLines.push('Lưu ý bữa tối Gala (chưa cộng vào tổng):');
      for (const gn of resolvedGalaNotes) {
        if (gn?.noteText) pricingLines.push(`- ${gn.noteText}`);
      }
    }

    if (needSalesCheck) {
      pricingLines.push('Liên hệ Sales kiểm quỹ');
    }
  }

  return {
    hotelName,
    stars,
    address,
    province,
    roomName,
    programTitle,
    programDisplayTitle: programDisplayTitle || formatProgramTitleWithMarket(programTitle, rawMarketLabel, marketLabel),
    rawMarketLabel: String(rawMarketLabel || ''),
    marketLabel: String(marketLabel || ''),
    programKind,
    fromDate,
    toDate,
    nights: safeNights,
    rooms: safeRooms,
    adults: safeAdults,
    declaredChildren: safeDeclaredChildren,
    childAges: childEval.ages,
    unit,
    unitNoun,
    rateStatus: effectiveStatus,
    stopSaleBlocked: isStopSale,
    stopSaleNights: Array.isArray(stopSaleNights) ? [...stopSaleNights] : [],
    stopSaleReason: String(stopSaleReason || ''),
    fitLimitExceeded: isFitLimit,
    fitLimitMessage: String(fitLimitMessage || ''),
    occupancyStatus: occResult.status,
    occupancyEval: occResult,
    provisionalRoomLabel,
    showRoomTotal,
    roomTotal: showRoomTotal ? validRoomTotal : null,
    roomPerNight: showRoomTotal ? validRoomPerNight : null,
    mandatorySurchargeStatus: hasUnconfirmedMandatory ? 'UNCONFIRMED_MANDATORY' : ((resolvedMandatorySurchargeTotal || 0) > 0 ? 'CONFIRMED' : 'NONE'),
    mandatorySurchargeVerification: computedSurcharges?.mandatorySurchargeVerification || (hasUnconfirmedMandatory ? 'UNCONFIRMED' : ((resolvedMandatorySurchargeTotal || 0) > 0 ? 'VERIFIED_CTV' : 'NONE')),
    hasUnconfirmedMandatorySurcharge: Boolean(hasUnconfirmedMandatory),
    unconfirmedReason: hasUnconfirmedMandatory ? (computedSurcharges?.unconfirmedReason || 'Cần Sales kiểm phụ thu') : '',
    blockQuoteActions: Boolean(hasUnconfirmedMandatory || isStopSale || isFitLimit || effectiveStatus === 'CAPACITY_EXCEEDED'),
    mandatorySurchargeTotal: showRoomTotal ? resolvedMandatorySurchargeTotal : null,
    mandatorySurchargeBreakdown,
    galaNotes: resolvedGalaNotes,
    optionalSurcharges: resolvedOptionalSurcharges,
    unconfirmedMandatorySurcharges: resolvedUnconfirmedMandatory,
    extraBedTotal: showRoomTotal ? extraBedTotal : 0,
    childSurchargeStatus: childEval.status,
    childSurchargeTotal,
    childSurchargeAllFree: childEval.allFree,
    childSurchargeBreakdown: childEval.breakdown,
    childSurchargeNote: childEval.note,
    childBreakfastChoice,
    breakfastSurchargeInfo: childEval.breakfastSurchargeInfo || null,
    showGrandTotal,
    grandTotal,
    needsSalesAllotmentCheck: needSalesCheck,
    allotmentStatus: needSalesCheck ? 'NEEDS_SALES_CHECK' : 'STANDARD',
    allotmentLabel: needSalesCheck ? 'Cần Sales kiểm' : '',
    missingDates: Array.isArray(missingDates) ? [...missingDates] : [],
    conflictDates: Array.isArray(conflictDates) ? [...conflictDates] : [],
    blackoutNights: safeBlackouts,
    statusNote,
    pricingLines
  };
}

function extractProgramLevelStayRule(program, programTitle = '', inputRates = [], stayNights = []) {
  const titleRule = parseStayNightsRule(programTitle);
  if (titleRule?.kind === 'min') return titleRule;
  const anyExplicitColumnRule = (Array.isArray(inputRates) ? inputRates : []).some((r) => normalizeStayNightsRuleObj(r) !== null);
  if (anyExplicitColumnRule) return null;

  const progKind = String(program?.kind || '').trim().toLowerCase();
  const isStandardTable = progKind === 'commit' || progKind === 'contract'
    || /\b(?:COMMIT(?:MENT)?|HOP\s*DONG|CONTRACT)\b/.test(normFold(programTitle));

  for (const srcList of [program?.conditions, program?.notes]) {
    for (const item of (Array.isArray(srcList) ? srcList : [])) {
      const t = typeof item === 'string' ? item : item?.text;
      if (!t) continue;
      const f = normFold(t);
      const isPerkOnly = /\b(?:MIEN\s*PHI|TANG|NANG\s*HANG|UPGRADE|SPA|MASSAGE|VOUCHER|CREDIT|GIAM\s*\d|UU\s*DAI\s*THEM|TRA\s*CHIEU|AFTERNOON\s*TEA|LOUNGE)\b/.test(f)
        && !/\b(?:YEU\s*CAU|BAT\s*BUOC|CHI\s*AP\s*DUNG|AP\s*DUNG\s*CHO\s*BOOKING)\b/.test(f);
      if (isPerkOnly) continue;
      if (!/\b(?:YEU\s*CAU|TOI\s*THIEU|MIN(?:IMUM)?\s*STAY|BAT\s*BUOC|IT\s*NHAT)\b/.test(f)) continue;

      // Trap 2 fix (T22-M01C Silk Path): on Commit/Contract tables, NEVER bleed a promo/package/holiday-scoped
      // "tối thiểu 2 đêm" note onto unrelated standard 1-night dates!
      const isPromoOrSubScopeNote = /\b(?:UU\s*DAI|KHUYEN\s*MAI|PROMO(?:TION)?|COMBO|GOI|GIAI\s*DOAN\s*LE|NGAY\s*LE|LE[\s/&-]*TET|TET\s*AM|TET\s*DUONG|AP\s*DUNG\s*CHO\s*(?:GOI|UU\s*DAI|PROMO|KHUYEN\s*MAI|GIAI\s*DOAN|CAC\s*NGAY))\b/.test(f);
      const noteDateSpans = parseFlexibleDateSpans(t, { fallbackYear: extractYearsFromText(programTitle)[0] || null })
        .filter((sp) => sp && !sp.conflict && sp.from && sp.to);
      if (noteDateSpans.length > 0 && Array.isArray(stayNights) && stayNights.length > 0) {
        const overlapsStay = stayNights.some((dt) => {
          const td = stamp(dt);
          return td !== null && noteDateSpans.some((sp) => {
            const ab = span(sp);
            return ab && td >= ab[0] && td <= ab[1];
          });
        });
        if (!overlapsStay) continue;
      } else if (isStandardTable && isPromoOrSubScopeNote) {
        continue;
      }

      const r = parseStayNightsRule(t);
      if (r?.kind === 'min' && r.minNights >= 2) return r;
    }
  }
  return null;
}

function classifyBlockingSpecialOverride(r, period) {
  const lblN = normFold(r?.colLabel || '');
  const txtN = normFold(r?.displayText ?? r?.text ?? '');
  const isHoliday = /\b(?:CAC\s*NGAY\s*LE|NGAY\s*LE|LE[\s/&-]*TET|GIA\s*LE|HOLIDAYS?|FESTIVE|31\/12|24\/12|GIAO\s*THUA|NOEL)\b/.test(lblN);
  const isStopSell = r?.stopSell === true || r?.cellStatus === 'STOP_SELL' || /\b(?:STOP[\s-]*SELL|STOP[\s-]*SALE|DUNG\s*BAN|NGUNG\s*BAN)\b/.test(txtN);
  const isCaseByCase = r?.cellStatus === 'CASE_BY_CASE' || /\bCASE\s*BY\s*CASE\b/.test(txtN);
  const isContractRedirect = /\b(?:AP\s*GIA\s*HOP\s*DONG|THEO\s*GIA\s*HOP\s*DONG|GIA\s*HOP\s*DONG)\b/.test(txtN);
  const isHardOverride = isStopSell || isCaseByCase || isContractRedirect;
  return {
    r,
    period,
    isHoliday,
    isStopSell,
    isCaseByCase,
    isContractRedirect,
    isHardOverride,
    note: String(r?.displayText ?? r?.text ?? '').trim() || (isCaseByCase ? 'Case by case' : 'Điều kiện riêng')
  };
}

function shouldSpecialOverrideBlockDate(ov, t, dateHits) {
  if (!dateHits.length) return true;
  if (!ov.isHardOverride) return false;
  const minPricedSpan = dateHits.reduce((m, x) => Math.min(m, coveringSpanLengthDays(t, x.period)), 99999);
  const ovSpan = coveringSpanLengthDays(t, ov.period);
  if (ovSpan < minPricedSpan) return true;
  const anyPricedHoliday = dateHits.some((x) => /\b(?:LE[\s/&-]*TET|NGAY\s*LE|HOLIDAY|FESTIVE|31\/12|24\/12|GIAO\s*THUA|NOEL)\b/.test(normFold(x.r?.colLabel || '')));
  if (ov.isHoliday && !anyPricedHoliday && ovSpan <= minPricedSpan && ovSpan <= 7) return true;
  return false;
}

export function resolveRoomRatesForStay(roomRates, fromIso, toIso, opts = {}) {
  const programTitle = String(opts?.programTitle || opts?.program?.title || opts?.program?.label || '');
  const programKind = String(opts?.programKind || opts?.program?.kind || '');
  const isVilla = Boolean(opts?.isVilla);
  const defaultUnit = isVilla ? 'VND/villa/night' : 'VND/room/night';
  const needsSalesAllotmentCheck = classifyProgramAllotmentNeed(programTitle, programKind);
  const allotmentStatus = needsSalesAllotmentCheck ? 'NEEDS_SALES_CHECK' : 'STANDARD';
  const allotmentLabel = needsSalesAllotmentCheck ? 'Cần Sales kiểm' : '';

  const tStart = stamp(fromIso), tEnd = stamp(toIso);
  if (!fromIso || !toIso || tStart === null || tEnd === null || String(toIso) <= String(fromIso) || tEnd <= tStart) {
    return {
      status: 'INVALID_DATES',
      code: 'INVALID_DATE_RANGE',
      nights: [],
      matchedCount: 0,
      totalNights: 0,
      missingDates: [],
      conflictDates: [],
      blackoutNights: [],
      baseTotalPerRoom: null,
      minNightRate: 0,
      maxNightRate: 0,
      isUniformRate: false,
      segments: [],
      unit: defaultUnit,
      needsSalesAllotmentCheck,
      allotmentStatus,
      allotmentLabel
    };
  }

  const len = Math.round((tEnd - tStart) / DAY);
  if (!integer(len, 1, 31)) {
    return {
      status: 'INVALID_DATES',
      code: 'STAY_TOO_LONG',
      nights: [],
      matchedCount: 0,
      totalNights: 0,
      missingDates: [],
      conflictDates: [],
      blackoutNights: [],
      baseTotalPerRoom: null,
      minNightRate: 0,
      maxNightRate: 0,
      isUniformRate: false,
      segments: [],
      unit: defaultUnit,
      needsSalesAllotmentCheck,
      allotmentStatus,
      allotmentLabel
    };
  }

  const nights = Array.from({ length: len }, (_, i) => iso(tStart + DAY * i));
  if (opts?.expired === true) {
    return {
      status: 'EXPIRED_PROGRAM',
      rateValidityStatus: 'EXPIRED',
      nights: [],
      matchedCount: 0,
      totalNights: nights.length,
      missingDates: nights,
      conflictDates: [],
      blackoutNights: [],
      baseTotalPerRoom: 0,
      minNightRate: 0,
      maxNightRate: 0,
      isUniformRate: false,
      segments: [],
      unit: defaultUnit,
      needsSalesAllotmentCheck,
      allotmentStatus,
      allotmentLabel
    };
  }

  const rooms = integer(Number(opts?.rooms), 1, 100) ? Number(opts.rooms) : 1;
  const effBookingIso = (opts?.bookingDateIso && stamp(opts.bookingDateIso) !== null)
    ? opts.bookingDateIso
    : getVietnamTodayIso(opts?.now);
  const bStamp = stamp(effBookingIso);
  const leadDays = Number.isFinite(opts?.leadDays)
    ? Math.max(0, Math.round(Number(opts.leadDays)))
    : (bStamp !== null ? Math.max(0, Math.round((tStart - bStamp) / DAY)) : 0);

  const stayPeriodText = String(opts?.stayPeriod || '');
  const progYears = extractYearsFromText(programTitle);
  const fallbackProgYear = opts?.fallbackYear || (progYears.length === 1 ? progYears[0] : null);
  const progOwnWins = extractExplicitWindows(programTitle);
  const progCondWins = opts?.program ? extractProgramValidityWindows(opts.program, fallbackProgYear) : [];
  const allInputRates = Array.isArray(roomRates) ? roomRates : [];
  const strictProgramYear = detectStrictProgramYear(programTitle, progOwnWins, progCondWins, allInputRates);
  const hotelStayWins = filterStayWindowsForProgramYear(extractExplicitWindows(stayPeriodText), fallbackProgYear, Boolean(strictProgramYear));
  const explicitStayWindows = progOwnWins.length ? progOwnWins : (progCondWins.length ? progCondWins : hotelStayWins);

  const rawValid = allInputRates.filter(r =>
    r && r.internal !== true && r.isSupplement !== true && r.stopSell !== true
    && r.cellStatus !== 'STOP_SELL' && r.cellStatus !== 'NOT_APPLICABLE' && r.cellStatus !== 'TEXT_BENEFIT' && r.cellStatus !== 'CASE_BY_CASE'
    && !isSurchargeColumn(r.colLabel, r) && integer(r.amount, 250000, limit)
  );
  const maxRowAmt = rawValid.reduce((m, r) => Math.max(m, r.amount), 0);
  const validRates = rawValid.filter(r => {
    const colN = normFold(r.colLabel);
    const isWkndOrHol = r.period?.days === 'weekend' || /\b(?:CUOI TUAN|WEEKEND|NGAY LE|HOLIDAY|LE[\s/&-]*TET|PHU THU|SURCHARGE|T6|T7|THU 6|THU 7)\b/.test(colN);
    if (r.amount < 700000 && maxRowAmt >= 1100000 && (isWkndOrHol || r.amount < maxRowAmt * 0.55)) return false;
    return true;
  });

  // Collect explicit positive periods from sibling columns so year-less blackouts/dates inherit parent season window
  const siblingExplicitWindows = validRates.flatMap(r =>
    Array.isArray(r?.period?.periods) && r.period.periods.length
      ? r.period.periods
      : extractExplicitWindows(r?.colLabel || '')
  ).filter(w => w?.from && w?.to);
  const stayWindows = explicitStayWindows.length ? explicitStayWindows : siblingExplicitWindows;

  const progBlackouts = extractProgramSemanticBlackouts(
    opts?.program,
    programTitle,
    stayPeriodText,
    opts?.blackoutText || '',
    fallbackProgYear,
    stayWindows
  );

  // Also check program-level minimum stay requirement (e.g. Promo conditions/title "Yêu cầu tối thiểu 2 đêm")
  const progStayNightsRule = extractProgramLevelStayRule(opts?.program, programTitle, validRates, nights);

  // Stop Sale check (T21-M22D P0): check every stay night against structured & cell-level stopSales for this exact room/villa
  const stopSaleEval = evaluateStopSaleForStay({
    detail: opts?.detail || null,
    program: opts?.program || null,
    roomRow: opts?.roomRow || { room: opts?.roomName || '', rates: allInputRates },
    roomName: opts?.roomName || opts?.roomRow?.room || '',
    fromDate: fromIso,
    toDate: toIso,
    nights,
    stopSales: opts?.stopSales || null
  });
  if (stopSaleEval.blocked) {
    return {
      status: 'STOP_SALE',
      code: 'STOP_SALE',
      rateValidityStatus: 'STOP_SALE',
      stopSaleBlocked: true,
      stopSaleStatus: 'BLOCKED',
      stopSaleNights: stopSaleEval.stopSaleNights,
      stopSaleReason: stopSaleEval.stopSaleReason,
      statusNote: `Hạng phòng đang Dừng bán (Stop Sale): ${stopSaleEval.stopSaleReason || stopSaleEval.stopSaleNights.join(', ')}`,
      nights: nights.map((d) => ({
        date: d,
        matched: false,
        blackout: false,
        conflict: false,
        stopSale: stopSaleEval.stopSaleNights.includes(d),
        amount: null,
        colLabel: '',
        seasonLabel: '',
        unit: defaultUnit
      })),
      matchedCount: 0,
      totalNights: nights.length,
      missingDates: [...stopSaleEval.stopSaleNights],
      conflictDates: [],
      blackoutNights: [],
      baseTotalPerRoom: 0,
      minNightRate: 0,
      maxNightRate: 0,
      isUniformRate: false,
      segments: [],
      unit: defaultUnit,
      leadDays,
      bookingDateIso: effBookingIso,
      usedConditionFallback: false,
      needsSalesAllotmentCheck,
      allotmentStatus,
      allotmentLabel
    };
  }

  const periodOpts = { clampToProgramYear: Boolean(strictProgramYear) };
  let prepared = applySiblingHolidayBlackoutsToPrepared(validRates.map(r => {
    const mInfo = extractRawMarketInfo(r.colLabel || '');
    return {
      r,
      period: resolveRatePeriodWithFallback(r, fallbackProgYear, stayWindows, progBlackouts, periodOpts),
      cond: normalizeConditionObj(r),
      stayNightsRule: normalizeStayNightsRuleObj(r) || progStayNightsRule,
      market: r.market || mInfo.market || detectMarketFromText(r.colLabel || ''),
      marketCode: String(r.marketCode || mInfo.marketCode || r.market || '').trim().toLowerCase()
    };
  }));

  // Market filter: honor explicit opts.marketCode & opts.market against program/column market tags
  const requestedMarketCode = String(opts?.marketCode || '').trim().toLowerCase();
  const requestedMarket = String(opts?.market || '').trim().toLowerCase();
  const progMarket = String(opts?.program?.market || detectMarketFromText(programTitle)).trim().toLowerCase();
  if (requestedMarketCode) {
    prepared = prepared.filter(x => !x.marketCode || x.marketCode === requestedMarketCode || (requestedMarket && x.market === requestedMarket && !x.marketCode));
  } else if (requestedMarket && progMarket && progMarket !== requestedMarket) {
    prepared = [];
  } else if (requestedMarket) {
    prepared = prepared.filter(x => !x.market || x.market === requestedMarket);
  }

  // Non-priced special-condition override cells (e.g. 31/12 "Áp giá hợp đồng bên dưới" / "Case by case" / Stop-sell)
  // Trap 1 fix (T22-M01C Silk Path): only hard blocking overrides (STOP_SELL / CASE_BY_CASE / contract redirect)
  // with narrower explicit date spans override an already-priced standard rate column!
  const specialOverrides = allInputRates
    .filter(r => r && !isSurchargeColumn(r.colLabel, null) && isBlockingSpecialRateCell(r))
    .map(r => {
      const cond = normalizeConditionObj(r);
      if (cond.hasCondition) return null;
      const period = resolveRatePeriodWithFallback(r, fallbackProgYear, stayWindows, [], periodOpts);
      const hasPeriods = Array.isArray(period?.periods) && period.periods.length > 0;
      const ov = classifyBlockingSpecialOverride(r, period);
      if (!hasPeriods && !ov.isCaseByCase) return null;
      return ov;
    })
    .filter(Boolean);

  // Runtime self-heal when unmerged legacy weekday [0..5] sits next to explicit Friday [5]
  const hasExplicitFridayRate = prepared.some(x => {
    const wc = x.period?.weekdayCodes || [];
    return wc.length === 1 && wc[0] === 5;
  });
  if (hasExplicitFridayRate) {
    prepared = prepared.map(x => {
      const wc = x.period?.weekdayCodes || [];
      if (wc.length === 6 && wc.includes(5) && !wc.includes(6)) {
        return { ...x, period: { ...x.period, weekdayCodes: [0, 1, 2, 3, 4] } };
      }
      return x;
    });
  }

  const anyHasExplicitPeriods = prepared.some(x => Array.isArray(x.period?.periods) && x.period.periods.length > 0);
  const anyHasBlackouts = progBlackouts.length > 0 || prepared.some(x => Array.isArray(x.period?.blackouts) && x.period.blackouts.length > 0);
  const anyHasConditions = prepared.some(x => x.cond?.hasCondition);
  const anyHasWeekdays = prepared.some(x => Array.isArray(x.period?.weekdayCodes) && x.period.weekdayCodes.length > 0);
  const anyHasStayNightsRule = prepared.some(x => x.stayNightsRule !== null);
  const isAllYearFlat = !anyHasExplicitPeriods && !anyHasBlackouts && !anyHasConditions && !anyHasWeekdays && !anyHasStayNightsRule && !specialOverrides.length && prepared.length === 1;

  const nightResults = [];
  const missingDates = [];
  const conflictDates = [];
  const blackoutNights = [];
  const specialConditionDates = [];
  const unspecifiedLongStayDates = [];
  const minStayNotMetDates = [];
  let maxSpecifiedStayNights = null;
  let requiredMinStayNights = null;
  let usedConditionFallback = false;

  const coversAllowOpenPeriod = (t, p) => {
    if (anyHasExplicitPeriods) return covers(t, p) === true;
    const ba = (p?.blackouts || []).map(span);
    if (ba.some(x => !x)) return false;
    if (ba.some(a => t >= a[0] && t <= a[1])) return false;
    const w = p?.weekdayCodes || [];
    return !w.length || w.includes(new Date(t).getUTCDay());
  };

  for (const date of nights) {
    const t = stamp(date);
    // Strict Year Boundary Lock: a 2026-only program MUST NEVER pull prices into 2027 (and vice versa)
    if (strictProgramYear && Number(date.slice(0, 4)) !== strictProgramYear) {
      missingDates.push(date);
      nightResults.push({
        date,
        matched: false,
        blackout: false,
        conflict: false,
        amount: null,
        colLabel: '',
        seasonLabel: '',
        unit: defaultUnit
      });
      continue;
    }

    if (isAllYearFlat) {
      const r = prepared[0].r;
      nightResults.push({
        date,
        matched: true,
        blackout: false,
        conflict: false,
        amount: r.amount,
        colLabel: r.colLabel || '',
        seasonLabel: summarizeSeasonLabel(r.colLabel),
        unit: r.unit || defaultUnit
      });
      continue;
    }

    let dateHits = prepared.filter(x => coversAllowOpenPeriod(t, x.period));

    // Check if a narrower / dedicated holiday non-priced override cell (e.g. 31/12 "Áp giá hợp đồng bên dưới" or "Case by case") blocks broad normal-season rate
    if (specialOverrides.length) {
      const matchingOverrides = specialOverrides.filter(ov => {
        if (Array.isArray(ov.period?.periods) && ov.period.periods.length) {
          return covers(t, ov.period) === true;
        }
        return ov.isCaseByCase && !dateHits.length;
      });
      if (matchingOverrides.length) {
        const blockingOv = matchingOverrides.find(ov => shouldSpecialOverrideBlockDate(ov, t, dateHits));
        if (blockingOv) {
          specialConditionDates.push(date);
          missingDates.push(date);
          nightResults.push({
            date,
            matched: false,
            blackout: false,
            conflict: false,
            specialCondition: true,
            specialNote: blockingOv.note,
            amount: null,
            colLabel: blockingOv.r?.colLabel || '',
            seasonLabel: '',
            unit: defaultUnit
          });
          continue;
        }
      }
    }

    if (!dateHits.length) {
      const hitProgBo = progBlackouts.map(span).filter(Boolean).some(a => t >= a[0] && t <= a[1]);
      const hitColBo = prepared.some(x => isBlackoutExcludedOnNight(t, x.period));
      const isBo = hitProgBo || hitColBo;
      if (isBo) blackoutNights.push(date);
      missingDates.push(date);
      nightResults.push({
        date,
        matched: false,
        blackout: isBo,
        conflict: false,
        amount: null,
        colLabel: '',
        seasonLabel: '',
        unit: defaultUnit
      });
      continue;
    }

    // Default market tie-breaker when no opts.market is given: prefer domestic (VN) over inbound when both cover same night
    if (!requestedMarket && dateHits.length > 1) {
      const domHits = dateHits.filter(x => x.market === 'domestic');
      const inbHits = dateHits.filter(x => x.market === 'inbound');
      if (domHits.length && inbHits.length) {
        dateHits = dateHits.filter(x => x.market !== 'inbound');
      }
    }

    // Apply Stay-Nights Duration Rule (1N / 2N / 3N / min 3N) with Fail-Closed for >= 4N on exact-only tables!
    // Also detect explicit min-stay requirements (e.g. Promo min 2 nights when querying 1 night -> MIN_STAY_NOT_MET)
    const stayFilter = filterHitsByStayNights(dateHits, len);
    if (stayFilter.minStayNotMet) {
      minStayNotMetDates.push(date);
      if (stayFilter.requiredMinNights !== null) {
        requiredMinStayNights = requiredMinStayNights === null
          ? stayFilter.requiredMinNights
          : Math.min(requiredMinStayNights, stayFilter.requiredMinNights);
      }
      missingDates.push(date);
      nightResults.push({
        date,
        matched: false,
        blackout: false,
        conflict: false,
        minStayNotMet: true,
        requiredMinNights: stayFilter.requiredMinNights,
        amount: null,
        colLabel: '',
        seasonLabel: '',
        unit: defaultUnit
      });
      continue;
    }
    if (stayFilter.unspecifiedLongStay) {
      unspecifiedLongStayDates.push(date);
      if (stayFilter.maxSpecifiedNights !== null) {
        maxSpecifiedStayNights = maxSpecifiedStayNights === null
          ? stayFilter.maxSpecifiedNights
          : Math.max(maxSpecifiedStayNights, stayFilter.maxSpecifiedNights);
      }
      missingDates.push(date);
      nightResults.push({
        date,
        matched: false,
        blackout: false,
        conflict: false,
        stayNightsUnspecified: true,
        amount: null,
        colLabel: '',
        seasonLabel: '',
        unit: defaultUnit
      });
      continue;
    }
    if (!stayFilter.hits.length) {
      missingDates.push(date);
      nightResults.push({
        date,
        matched: false,
        blackout: false,
        conflict: false,
        amount: null,
        colLabel: '',
        seasonLabel: '',
        unit: defaultUnit
      });
      continue;
    }
    dateHits = stayFilter.hits;

    let effectiveHits = dateHits.filter(x => matchesRateColumnCondition(x.cond, { rooms, leadDays }));
    if (!effectiveHits.length) {
      // QUY TẮC SỐNG CÒN (Đo kiểm 3 - HAIAN Suite):
      // Khi khách đặt >=5 phòng hoặc tra sớm >=30 ngày mà cột ưu đãi ghi "Không áp dụng" (amount: null),
      // bắt buộc fallback về cột tiêu chuẩn (<5 phòng / baseline không đòi đặt sớm) của cùng mùa.
      const fallbackHits = dateHits.filter(x => isStandardBaselineCondition(x.cond));
      if (fallbackHits.length) {
        effectiveHits = fallbackHits;
        usedConditionFallback = true;
      } else {
        missingDates.push(date);
        nightResults.push({
          date,
          matched: false,
          blackout: false,
          conflict: false,
          amount: null,
          colLabel: '',
          seasonLabel: '',
          unit: defaultUnit
        });
        continue;
      }
    }

    const resolved = resolveNightRateWithConflictCheck(effectiveHits, t);
    if (resolved.conflict) {
      conflictDates.push(date);
      nightResults.push({
        date,
        matched: false,
        blackout: false,
        conflict: true,
        amount: null,
        colLabel: '',
        seasonLabel: '',
        unit: defaultUnit
      });
      continue;
    }

    const best = resolved.rate;
    nightResults.push({
      date,
      matched: true,
      blackout: false,
      conflict: false,
      amount: best.amount,
      colLabel: best.colLabel || '',
      seasonLabel: summarizeSeasonLabel(best.colLabel),
      unit: best.unit || defaultUnit
    });
  }

  const matchedNights = nightResults.filter(x => x.matched);
  const status = !nights.length
    ? 'NO_RATE_FOR_DATES'
    : (conflictDates.length > 0
      ? 'CONFLICT'
      : (blackoutNights.length > 0
        ? 'BLACKOUT_DATES'
        : (minStayNotMetDates.length > 0
          ? 'MIN_STAY_NOT_MET'
          : (unspecifiedLongStayDates.length > 0
            ? 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY'
            : (matchedNights.length === nights.length
              ? 'EXACT'
              : (matchedNights.length > 0 ? 'PARTIAL' : 'NO_RATE_FOR_DATES'))))));

  const segments = [];
  for (const n of matchedNights) {
    const prev = segments[segments.length - 1];
    if (prev && prev.amount === n.amount && prev.label === n.seasonLabel && stamp(n.date) === stamp(prev.to) + DAY) {
      prev.to = n.date;
      prev.nights += 1;
    } else {
      segments.push({ from: n.date, to: n.date, nights: 1, amount: n.amount, label: n.seasonLabel });
    }
  }

  const baseTotalPerRoom = status === 'EXACT' ? matchedNights.reduce((s, n) => s + n.amount, 0) : 0;
  const amounts = matchedNights.map(n => n.amount);
  const minNightRate = amounts.length ? Math.min(...amounts) : 0;
  const maxNightRate = amounts.length ? Math.max(...amounts) : 0;
  const isUniformRate = amounts.length > 0 && minNightRate === maxNightRate;
  const unit = matchedNights[0]?.unit || defaultUnit;

  return {
    status,
    ...(status === 'MIN_STAY_NOT_MET' ? {
      code: 'MIN_STAY_NOT_MET',
      requiredMinNights: requiredMinStayNights,
      reason: `Yêu cầu tối thiểu ${requiredMinStayNights || 2} đêm`,
      statusNote: `Yêu cầu tối thiểu ${requiredMinStayNights || 2} đêm — chương trình không áp dụng cho kỳ lưu trú ${len} đêm.`
    } : {}),
    ...(status === 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY' ? {
      code: 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY',
      maxSpecifiedStayNights,
      stayNightsVerificationRequired: true,
      statusNote: `Nguồn chỉ ghi mức tối đa ${maxSpecifiedStayNights} đêm liên tiếp (không ghi "từ ${maxSpecifiedStayNights} đêm trở lên") — cần Product xác minh cho kỳ ${len} đêm.`
    } : {}),
    rateValidityStatus: status === 'EXACT' ? 'VALID' : status,
    nights: nightResults,
    matchedCount: matchedNights.length,
    totalNights: nights.length,
    missingDates,
    conflictDates,
    blackoutNights,
    specialConditionDates,
    baseTotalPerRoom,
    minNightRate,
    maxNightRate,
    isUniformRate,
    segments,
    unit,
    leadDays,
    bookingDateIso: effBookingIso,
    usedConditionFallback,
    needsSalesAllotmentCheck,
    allotmentStatus,
    allotmentLabel
  };
}

export function resolveBestRoomProgramForStay(detail, {
  roomName = '',
  preferredProgramTitle = '',
  fromDate = '',
  toDate = '',
  rooms = 1,
  bookingDateIso = null,
  market = ''
} = {}) {
  const healedDetail = (detail && (Array.isArray(detail.programs) || detail.sheetMirror))
    ? healHotelProgramsV68(detail)
    : detail;
  const progs = Array.isArray(healedDetail?.programs) ? healedDetail.programs : [];
  const candidates = [];

  for (const p of progs) {
    if (!p || isNonRoomProgram(p)) continue;
    const pTitle = String(p.title ?? p.label ?? '').trim();
    if (isMismatchedBranchProgram(healedDetail, pTitle)) continue;
    // Collect all rows across program tables, expand mixed-market rows, then apply two-tier room matching
    const allProgRows = [];
    for (const tbl of (p.prices || [])) {
      const mergedRows = mergeSplitWeekdayRoomRows(tbl?.rows || []);
      const expandedRows = expandMixedMarketRoomRows(mergedRows, { program: p, tableTitle: tbl?.title || tbl?.label || '' });
      allProgRows.push(...expandedRows);
    }
    const matchedRows = matchRoomRowsForTarget(allProgRows, roomName);
    for (const row of matchedRows) {
      const effRowMarket = market || row.market || '';
      const effRowMarketCode = row.marketCode || effRowMarket;
      const rowMarketLabel = row.marketLabel || resolveMarketTagLabel(effRowMarket);
      const rowRawMarketLabel = row.rawMarketLabel || rowMarketLabel;
      const programDisplayTitle = row.programDisplayTitle || formatProgramTitleWithMarket(pTitle, rowRawMarketLabel, rowMarketLabel);
      const stay = resolveRoomRatesForStay(row.rates || [], fromDate, toDate, {
        detail: healedDetail,
        program: p,
        roomRow: row,
        roomName: row.room,
        programTitle: pTitle,
        programKind: p.kind || '',
        expired: p.expired === true,
        stayPeriod: healedDetail?.stayPeriod || '',
        isVilla: isVillaRoom(row.room),
        rooms,
        bookingDateIso,
        market: effRowMarket,
        marketCode: effRowMarketCode
      });
      const condKey = buildBookingWindowConditionKey(normalizeConditionObj(row.rates?.[0]));
      candidates.push({
        program: p,
        programTitle: pTitle,
        programDisplayTitle,
        roomRow: row,
        roomName: row.room,
        market: effRowMarket,
        marketCode: effRowMarketCode,
        rawMarketLabel: rowRawMarketLabel,
        marketLabel: rowMarketLabel,
        optionKey: buildPricingOptionIdentityKey({
          programId: p.id || '',
          programTitle: pTitle,
          roomName: row.room,
          marketCode: effRowMarketCode,
          marketSegment: effRowMarket,
          bookingWindowCondition: condKey
        }),
        stay
      });
    }
  }

  if (!candidates.length) return null;

  // Build sorted eligiblePrograms[] (all EXACT programs sorted ascending by total CTV stay cost,
  // deduplicated by (program + room + marketSegment + bookingWindowCondition) so Nội địa & Inbound both survive!)
  const exactCandidates = candidates
    .filter(c => c.stay?.status === 'EXACT' && Number.isSafeInteger(c.stay.baseTotalPerRoom) && c.stay.baseTotalPerRoom > 0)
    .sort((a, b) => a.stay.baseTotalPerRoom - b.stay.baseTotalPerRoom);
  const seenOptionKeys = new Set();
  const eligiblePrograms = [];
  for (const cand of exactCandidates) {
    const key = cand.optionKey || `${String(cand.program?.id || normFold(cand.programTitle) || '')}::${cand.market || 'all'}`;
    if (key && seenOptionKeys.has(key)) continue;
    if (key) seenOptionKeys.add(key);
    eligiblePrograms.push(cand);
  }
  const ineligiblePrograms = candidates
    .filter(c => c.stay?.status === 'MIN_STAY_NOT_MET' || c.stay?.status === 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY')
    .map(c => ({
      program: c.program,
      programTitle: c.programTitle,
      roomName: c.roomName,
      market: c.market,
      marketLabel: c.marketLabel,
      status: c.stay.status,
      reason: c.stay.reason || c.stay.statusNote || '',
      requiredMinNights: c.stay.requiredMinNights ?? null
    }));

  const wantTitleNorm = normFold(preferredProgramTitle);
  if (wantTitleNorm) {
    const currentHit = candidates.find(c => normFold(c.programTitle) === wantTitleNorm && (!market || !c.market || c.market === market))
      || candidates.find(c => normFold(c.programTitle).includes(wantTitleNorm) && (!market || !c.market || c.market === market));
    // Keep user-selected program when it is EXACT, BLACKOUT_DATES, PARTIAL, CONFLICT, INVALID_DATES, MIN_STAY_NOT_MET, or STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY
    if (currentHit && ['EXACT', 'BLACKOUT_DATES', 'PARTIAL', 'CONFLICT', 'INVALID_DATES', 'MIN_STAY_NOT_MET', 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY'].includes(currentHit.stay.status)) {
      return { ...currentHit, rebound: false, eligiblePrograms, ineligiblePrograms };
    }
    if (eligiblePrograms.length) {
      const lowest = eligiblePrograms[0];
      return { ...lowest, rebound: Boolean(currentHit && lowest !== currentHit), eligiblePrograms, ineligiblePrograms };
    }
    return { ...(currentHit || candidates[0]), rebound: false, eligiblePrograms, ineligiblePrograms };
  }

  // No preferred program -> select the lowest total CTV price among EXACT eligible programs (Bridge #11)
  if (eligiblePrograms.length) {
    return { ...eligiblePrograms[0], rebound: false, eligiblePrograms, ineligiblePrograms };
  }

  // No EXACT program exists -> prefer a meaningful status (MIN_STAY_NOT_MET / STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY / BLACKOUT_DATES / PARTIAL / CONFLICT) over generic NO_RATE
  const rankedNonExact = [...candidates].sort((a, b) => {
    const score = (st) => ({
      MIN_STAY_NOT_MET: 6,
      STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY: 5,
      BLACKOUT_DATES: 4,
      PARTIAL: 3,
      CONFLICT: 2,
      INVALID_DATES: 1
    }[st] || 0);
    return score(b.stay?.status) - score(a.stay?.status);
  });
  return { ...rankedNonExact[0], rebound: false, eligiblePrograms, ineligiblePrograms };
}

export function quoteStay(hotel, job = {}, options = {}) {
  const allowReference = Boolean(options?.allowReference ?? job?.allowReference);
  const before = stamp(job.from), end = stamp(job.to), len = before !== null && end !== null ? (end - before) / DAY : 0;
  const nights = integer(len, 1, 31) ? Array.from({ length: len }, (_, i) => iso(before + DAY * i)) : [];
  const params = {
    ...job,
    rooms: job.rooms ?? 1,
    adults: job.adults ?? 2,
    childAges: job.childAges ?? job.ages ?? [],
    markup: job.markup ?? job.margin ?? 0,
    markupMode: job.markupMode ?? job.marginType ?? 'total'
  };
  const offers = [], partialOffers = [], issues = [];
  const issue = (code, extras = {}) => {
    const help = msg[code] ?? 'Điều kiện giá chưa được xác nhận: ' + (clean(code, 80) || 'cần Sales kiểm tra') + '.';
    const scope = [extras.programTitle, extras.room].filter(Boolean).join(' · ');
    issues.push({ code, ...extras, message: (scope ? scope + ': ' : '') + (extras.date ? 'Đêm ' + extras.date + ': ' : '') + help });
  };
  const result = () => ({ ok: offers.length > 0, nights, offers, partialOffers, issues });
  if (!nights.length) { issue('INVALID_DATES'); return result(); }
  if (!integer(params.rooms, 1, 30) || !integer(params.adults, 1, 200) || !Array.isArray(params.childAges) ||
    params.childAges.length > 60 || params.childAges.some(x => !integer(x, 0, 17)) ||
    !integer(params.markup, 0, limit) || !['per-room-night', 'room-night', 'per-night', 'night', 'total', 'per-stay', 'order'].includes(params.markupMode) ||
    !['domestic', 'inbound'].includes(params.market) || !['FIT', 'GIT'].includes(params.segment)) { issue('INVALID_INPUT'); return result(); }
  if (!hotel || hotel.status !== 'PUBLISHED' || hotel.stale === true || isIgnoredHiddenHotelTab(hotel)) { issue('STALE'); return result(); }

  const effBookingIso = (job.bookingDateIso && stamp(job.bookingDateIso) !== null)
    ? job.bookingDateIso
    : getVietnamTodayIso(options?.now);
  const bStamp = stamp(effBookingIso);
  const leadDays = Number.isFinite(job.leadDays)
    ? Math.max(0, Math.round(Number(job.leadDays)))
    : (bStamp !== null ? Math.max(0, Math.round((before - bStamp) / DAY)) : 0);

  const healedHotel = (hotel && (Array.isArray(hotel.programs) || hotel.sheetMirror))
    ? healHotelProgramsV68(hotel)
    : hotel;
  const totalMode = ['total', 'per-stay', 'order'].includes(params.markupMode);
  for (const [programIndex, p] of (healedHotel?.programs ?? []).entries()) {
    const programId = p.id ?? 'p-' + programIndex, programTitle = clean(p.title ?? p.label, 220) || 'Chương trình';
    const program = { programId, programTitle };
    if (isNonRoomProgram(p)) continue;
    if (isMismatchedBranchProgram(healedHotel, programTitle)) continue;
    const isReference = p.quoteMode !== 'verified';
    if ((isReference && !allowReference) || p.status === 'PAUSED_ERROR' || !clean(p.title ?? p.label, 220)) { issue('REFERENCE_ONLY', program); continue; }
    if (p.market && p.market !== params.market || p.segment && p.segment !== params.segment) continue;
    if ((p.minRooms != null && !integer(p.minRooms, 1, 30)) || (p.maxRooms != null && !integer(p.maxRooms, 1, 30)) ||
      params.rooms < (p.minRooms ?? 1) || params.rooms > (p.maxRooms ?? 30)) { issue('ROOM_COUNT', program); continue; }
    const checks = [...(hotel.reviewLocks ?? []), ...(p.reviewLocks ?? p.pricingLocks ?? [])].flatMap(l => blocked(l, nights, params, allowReference));
    if (checks.length) { for (const c of checks) issue(c.code, { ...program, date: c.date }); continue; }

    for (const [tableIndex, t] of (p.prices ?? []).entries()) {
      const healedRows = mergeSplitWeekdayRoomRows(t.rows ?? []);
      for (const [roomIndex, row] of healedRows.entries()) {
        const room = clean(row.room, 160); if (!room || isNonRoomRowName(room)) continue;
        const context = { ...program, room };
        const villa = isVillaRoom(room), specialProduct = isCruiseOrCombo(hotel, p, room);
        const hasExplicitOcc = (typeof row.occupancy === 'object' && row.occupancy !== null && integer(row.occupancy.maxAdults, 1, 30)) || (typeof row.occupancy === 'string' && /\d/.test(row.occupancy));
        const hasExplicitPersonUnit = (row.rates ?? []).some(r => r?.unit === 'VND/person/night');
        if (allowReference && specialProduct && !hasExplicitOcc && !hasExplicitPersonUnit) {
          issue('SPECIAL_PRODUCT_CHECK', { ...context, message: `${programTitle} · ${room}: Du thuyền / combo cần Sales kiểm tra điều kiện riêng.` });
          continue;
        }
        const guestCheck = hasExplicitPersonUnit ? true : guests(row, params, allowReference);
        if (guestCheck !== true && guestCheck !== 'EXTRA_CHECK') { issue('OCCUPANCY', context); continue; }
        let surchargeUnconfirmed = guestCheck === 'EXTRA_CHECK' || (allowReference && villa && !hasExplicitOcc);
        const rowChecks = (row.reviewLocks ?? []).flatMap(l => blocked(l, nights, params, allowReference));
        if (rowChecks.length) { for (const c of rowChecks) issue(c.code, { ...context, date: c.date }); continue; }
        const ssCheck = evaluateStopSaleForStay({
          detail: healedHotel,
          program: p,
          roomRow: row,
          roomName: room,
          fromDate: job.from,
          toDate: job.to,
          nights
        });
        if (ssCheck.blocked) {
          issue('STOP_SELL', { ...context, date: ssCheck.stopSaleNights[0], stopSaleNights: ssCheck.stopSaleNights, stopSaleReason: ssCheck.stopSaleReason });
          continue;
        }

        const defaultUnit = (p.kind === 'voucher' || p.kind === 'package') ? 'VND/package' : (villa ? 'VND/villa/night' : 'VND/room/night');
        const rates = (row.rates ?? []).filter(r => {
          if (!r || r.internal === true || r.isSupplement === true || r.cellStatus === 'TEXT_BENEFIT' || r.cellStatus === 'NOT_APPLICABLE' || r.cellStatus === 'CASE_BY_CASE' || isSurchargeColumn(r.colLabel, r)) return false;
          const rm = r.market || detectMarketFromText(r.colLabel || '') || p.market, rs = r.segment ?? p.segment;
          const effMarket = allowReference ? (rm || 'domestic') : rm;
          const effSegment = allowReference ? (rs || 'FIT') : rs;
          return effMarket === params.market && effSegment === params.segment;
        });
        const progYears = extractYearsFromText(programTitle);
        const fallbackProgYear = progYears.length === 1 ? progYears[0] : null;
        const progOwnWins = extractExplicitWindows(String(programTitle || ''));
        const progCondWins = extractProgramValidityWindows(p, fallbackProgYear);
        const strictProgramYear = detectStrictProgramYear(programTitle, progOwnWins, progCondWins, row.rates ?? []);
        const filteredHotelWins = filterStayWindowsForProgramYear(extractExplicitWindows(String(healedHotel?.stayPeriod || '')), fallbackProgYear, Boolean(strictProgramYear));
        const stayWindows = progOwnWins.length ? progOwnWins : (progCondWins.length ? progCondWins : filteredHotelWins);
        const progBo = extractProgramSemanticBlackouts(p, programTitle, String(healedHotel?.stayPeriod || ''), '', fallbackProgYear, stayWindows);
        const resolveRatePeriod = (rate) => resolveRatePeriodWithFallback(rate, fallbackProgYear, stayWindows, progBo, { clampToProgramYear: Boolean(strictProgramYear) });
        const specialOverrides = (row.rates ?? [])
          .filter(r => r && !isSurchargeColumn(r.colLabel, null) && isBlockingSpecialRateCell(r))
          .map(r => {
            const cond = normalizeConditionObj(r);
            if (cond.hasCondition) return null;
            const period = resolveRatePeriod(r);
            const hasPeriods = Array.isArray(period?.periods) && period.periods.length > 0;
            const ov = classifyBlockingSpecialOverride(r, period);
            if (!hasPeriods && !ov.isCaseByCase) return null;
            return ov;
          })
          .filter(Boolean);

        const textAddonNotes = [];
        for (const r of (row.rates ?? [])) {
          if (r?.cellStatus === 'TEXT_BENEFIT' && r.displayText && /PHU THU|SURCHARGE|\d{3}/.test(normFold(r.displayText))) {
            const tp = resolveRatePeriod(r);
            const hitNight = nights.find(dt => covers(stamp(dt), tp) === true);
            if (hitNight) {
              surchargeUnconfirmed = true;
              textAddonNotes.push(`${clean(r.colLabel, 90) || hitNight}: ${clean(r.displayText, 180)}`);
            }
          }
        }

        const progStayRuleForQuote = extractProgramLevelStayRule(p, programTitle, rates, nights);
        const preparedQuoteRates = applySiblingHolidayBlackoutsToPrepared(
          rates.map(r => ({
            r,
            period: resolveRatePeriod(r),
            cond: normalizeConditionObj(r),
            stayNightsRule: normalizeStayNightsRuleObj(r) || progStayRuleForQuote
          }))
        );

        const rateDates = nights.map(date => {
          if (strictProgramYear && Number(date.slice(0, 4)) !== strictProgramYear) {
            return { date, code: 'MISSING_NIGHT' };
          }
          const tDate = stamp(date);
          const periodMatches = preparedQuoteRates.map(x => ({
            r: x.r,
            covered: covers(tDate, x.period),
            period: x.period,
            cond: x.cond,
            stayNightsRule: x.stayNightsRule
          }));
          let dateCovered = periodMatches.filter(x => x.covered === true);
          if (specialOverrides.length) {
            const matchingOvs = specialOverrides.filter(ov => Array.isArray(ov.period?.periods) && ov.period.periods.length ? covers(tDate, ov.period) === true : (ov.isCaseByCase && !dateCovered.length));
            if (matchingOvs.length && matchingOvs.some(ov => shouldSpecialOverrideBlockDate(ov, tDate, dateCovered))) {
              return { date, code: 'MISSING_NIGHT' };
            }
          }
          if (dateCovered.length) {
            const stayRes = filterHitsByStayNights(dateCovered, len);
            if (stayRes.minStayNotMet) return { date, code: 'MIN_STAY_NOT_MET', requiredMinNights: stayRes.requiredMinNights };
            if (stayRes.unspecifiedLongStay) return { date, code: 'STAY_NIGHTS_UNSPECIFIED_FOR_LONG_STAY' };
            dateCovered = stayRes.hits;
          }
          let match = dateCovered.filter(x => matchesRateColumnCondition(x.cond, { rooms: params.rooms, leadDays }));
          if (!match.length && dateCovered.length) {
            const pricedFallback = dateCovered.filter(x => isStandardBaselineCondition(x.cond) && integer(x.r.amount, 0, limit) && x.r.stopSell !== true && x.r.cellStatus !== 'STOP_SELL');
            if (pricedFallback.length) match = pricedFallback;
          }
          if (!allowReference && periodMatches.some(x => x.covered === null)) return { date, code: 'PERIOD_INVALID' };
          if (match.length !== 1) {
            if (match.length > 1) {
              if (allowReference) {
                const validMatch = match.filter(x => integer(x.r.amount, 0, limit) && x.r.stopSell !== true && x.r.cellStatus !== 'STOP_SELL').map(x => ({ r: x.r, period: x.period, cond: x.cond }));
                if (validMatch.length) {
                  const best = pickMostSpecificMatchingRate(validMatch, tDate);
                  const resolvedUnit = best.unit || (!specialProduct ? defaultUnit : '');
                  if (nightlyUnit(resolvedUnit) || packageUnit(resolvedUnit)) return { date, r: best, unit: resolvedUnit };
                }
              }
              return { date, code: 'OVERLAPPING_RATES' };
            }
            return { date, code: periodMatches.some(x => x.covered === null) ? 'PERIOD_INVALID' : 'MISSING_NIGHT' };
          }
          const r = match[0].r;
          if (r.stopSell === true || r.cellStatus === 'STOP_SELL') return { date, code: 'STOP_SELL' };
          const locks = (r.reviewLocks ?? []).flatMap(l => blocked(l, [date], params, allowReference));
          if (locks.length) return { date, code: locks[0].code };
          const resolvedUnit = r.unit || (allowReference && !specialProduct ? defaultUnit : '');
          if (!integer(r.amount, 0, limit) || r.cellStatus && !['PRICE', 'FREE', 'EXPLICIT_ZERO'].includes(r.cellStatus) ||
            (r.amount === 0 && !['FREE', 'EXPLICIT_ZERO'].includes(r.cellStatus)) || (!nightlyUnit(resolvedUnit) && !packageUnit(resolvedUnit))) return { date, code: 'PRICE_INVALID' };
          return { date, r, unit: resolvedUnit };
        });

        const validNights = rateDates.filter(x => !x.code);
        if (rateDates.some(x => x.code)) {
          if (allowReference && validNights.length > 0) {
            const includes = textLines(p.includes), conditions = textLines(p.conditions), children = textLines(p.children), surcharges = [...textLines(p.surcharges), ...textAddonNotes];
            partialOffers.push({
              ...context, programIndex, tableIndex, roomIndex, programKind: p.kind, unit: validNights[0].unit, isReference, partial: true, hasTotal: false,
              customerTotal: null, ctvTotal: null, surchargeUnconfirmed: true, includes, conditions, children, surcharges,
              nights: rateDates.map(x => x.code ? { date: x.date, needsCheck: true, label: 'Cần kiểm tra giá', customerPrice: null, perUnitCustomer: null } : { date: x.date, needsCheck: false, perUnitBase: x.r.amount, perUnitCustomer: x.r.amount + (totalMode ? 0 : params.markup), base: x.r.amount * params.rooms, ctv: x.r.amount * params.rooms, customer: x.r.amount * params.rooms + (totalMode ? 0 : params.markup * params.rooms), customerPrice: x.r.amount * params.rooms + (totalMode ? 0 : params.markup * params.rooms) })
            });
          }
          for (const n of rateDates.filter(x => x.code)) issue(n.code, { ...context, date: n.date }); continue;
        }
        const unit = rateDates[0].unit;
        if (!rateDates.every(x => x.unit === unit)) { issue('PRICE_INVALID', context); continue; }
        const includes = textLines(p.includes), conditions = textLines(p.conditions), children = textLines(p.children), surcharges = [...textLines(p.surcharges), ...textAddonNotes];
        const base = { ...context, programIndex, tableIndex, roomIndex, programKind: p.kind, unit, isReference, includes, conditions, children, surcharges };
        if (packageUnit(unit)) {
          const r = rateDates[0].r, duration = r.packageNights ?? row.packageNights ?? p.packageNights;
          if (!integer(duration, 1, 31) || len !== duration || !rateDates.every(x => x.r === r)) { issue('PACKAGE_LENGTH', context); continue; }
          if (params.childAges.length || p.mandatoryFees?.length || row.mandatoryFees?.length || !totalMode && params.markup > 0 ||
            (unit === 'VND/package' && params.rooms !== 1)) { issue('PACKAGE_SCOPE', context); continue; }
          if (p.packagePrice != null && p.packagePrice !== r.amount) { issue('PRICE_INVALID', context); continue; }
          const ctvTotal = r.amount * params.rooms, markupTotal = params.markup;
          offers.push({
            ...base, packageNights: duration, nights: [], ctvTotal, markupTotal, marginTotal: markupTotal,
            customerTotal: ctvTotal + markupTotal, surchargeUnconfirmed: false, appliedPolicy: []
          }); continue;
        }
        const rules = row.childFee?.bands ?? row.childRules ?? p.childFee?.bands ?? p.childRules;
        const defaultChildUnit = row.childFee?.unit ?? p.childFee?.unit;
        const fees = row.mandatoryFees ?? p.mandatoryFees ?? [];
        if (!Array.isArray(fees) || fees.some(f => !Array.isArray(f?.dates) || !f.dates.length || f.dates.some(d => stamp(d) === null))) {
          issue('GALA_REQUIRED', context); continue;
        }
        const applied = new Set(), lineItems = [];
        if (guestCheck === 'EXTRA_CHECK') applied.add('Giá phòng cơ bản cho 2 người lớn/phòng · Chưa gồm phụ thu thêm người hoặc giường phụ cần xác nhận.');
        if (allowReference && villa && !hasExplicitOcc) applied.add('Hạng Villa chưa ghi số khách tiêu chuẩn · Chưa gồm phụ thu thêm người cần xác nhận với Sales.');
        for (const note of textAddonNotes) applied.add(note);
        let fail = false;
        for (const [i, { date, r }] of rateDates.entries()) {
          let supplement = 0;
          for (const age of params.childAges) {
            const applicable = Array.isArray(rules) ? rules.filter(b => integer(b?.minAge, 0, 17) && integer(b?.maxAge, b.minAge, 17) &&
              age >= b.minAge && age <= b.maxAge) : [];
            if (applicable.length !== 1 || !integer(applicable[0].amount, 0, limit) || (applicable[0].unit ?? defaultChildUnit) !== 'VND/child/night') {
              if (allowReference) {
                surchargeUnconfirmed = true;
                applied.add('Trẻ ' + age + ' tuổi: Chưa gồm phụ thu cần xác nhận với Sales.');
                continue;
              }
              issue('CHILD_PRICE_UNKNOWN', { ...context, date }); fail = true; break;
            }
            supplement += applicable[0].amount;
            if (applicable[0].amount) applied.add('Trẻ ' + age + ' tuổi: ' + fmt(applicable[0].amount) + '/trẻ/đêm.');
          }
          const onNight = fees.filter(f =>
            f.dates.includes(date)
            && (!f.market || f.market === params.market)
            && (!f.roomScope || matchesSurchargeRoomScope(f.roomScope, room))
          );
          for (const [j, f] of onNight.entries()) {
            const label = clean(f.label ?? f.text, 160);
            if (isGalaMealSurcharge(f, f.unit || '')) {
              if (label) {
                applied.add(`${date} · ${label} (Lưu ý bữa tối Gala — chưa cộng vào tổng tiền phòng).`);
              }
              continue;
            }
            const brCount = f.unit === 'VND/bedroom/night' ? defaultBedroomCountFromRoomName(room) : null;
            const qty = f.unit === 'VND/bedroom/night' ? (brCount ? params.rooms * brCount : null) :
              f.unit === 'VND/person/night' ? params.adults + params.childAges.length :
              f.unit === 'VND/adult/night' ? params.adults : f.unit === 'VND/child/night' ? params.childAges.length :
              (f.unit === unit || (f.unit === 'VND/room/night' && unit === 'VND/villa/night')) ? params.rooms : null;
            if (!label || qty === null || !integer(f.amount, 0, limit) || onNight.slice(0, j).some(x => (x.label ?? x.text) === label)) {
              issue('GALA_REQUIRED', { ...context, date }); fail = true; continue;
            }
            supplement += f.amount * qty;
            applied.add(date + ' · ' + label + ': ' + fmt(f.amount * qty) + '.');
          }
          const multiplier = unit === 'VND/person/night' ? params.adults : params.rooms;
          const markup = totalMode ? Math.floor(params.markup / len) + (i < params.markup % len ? 1 : 0) : params.markup * multiplier;
          const amount = r.amount * multiplier, ctv = amount + supplement, customer = ctv + markup;
          const perUnitCustomer = r.amount + (totalMode ? 0 : params.markup);
          if (!Number.isSafeInteger(customer)) { issue('PRICE_INVALID', { ...context, date }); fail = true; break; }
          lineItems.push({ date, base: amount, perUnitBase: r.amount, perUnitCustomer, rooms: multiplier, supplement, ctv, customer, customerPrice: customer, guestTotal: customer, markup });
        }
        if (fail) continue;
        const sum = k => lineItems.reduce((s, n) => s + n[k], 0);
        offers.push({
          ...base, nights: lineItems, ctvTotal: sum('ctv'), markupTotal: sum('markup'), marginTotal: sum('markup'),
          customerTotal: sum('customer'), surchargeUnconfirmed,
          totalLabel: surchargeUnconfirmed ? 'Tổng tiền phòng cơ bản (Chưa gồm phụ thu cần xác nhận)' : 'Tổng giá báo khách',
          appliedPolicy: [...applied]
        });
      }
    }
  }
  if (!offers.length && !issues.length) issue('NO_RATE');
  offers.sort((a, b) => a.customerTotal - b.customerTotal);
  return result();
}

export function quoteText(hotel, job, offer) {
  if (!hotel || hotel.status !== 'PUBLISHED' || hotel.stale === true || !offer || !Number.isSafeInteger(offer.customerTotal)) return '';
  const title = clean(hotel.hotelName ?? hotel.name, 220), room = clean(offer.room, 160);
  if (!title || !room) return '';
  const unitTxt = offer.unit === 'VND/villa/night' ? '/villa/đêm' : offer.unit === 'VND/person/night' ? '/khách/đêm' : '/phòng/đêm';
  const text = [...(hotel.demo ? ['BẢN THỬ · KHÔNG GỬI KHÁCH'] : []), title, room + ' · ' + job.rooms + (offer.unit === 'VND/villa/night' ? ' villa' : ' phòng'),
    'Nhận ' + job.from + ' · trả ' + job.to + ' · ' + (offer.packageNights ?? offer.nights.length) + ' đêm'];
  if (offer.packageNights) text.push('Gói trọn kỳ ' + offer.packageNights + ' đêm.');
  else for (const n of offer.nights) text.push(n.date + ': ' + fmt(n.perUnitCustomer ?? n.customerPrice) + unitTxt);
  const qtyHint = (!offer.packageNights && job.rooms > 1) ? ' (' + job.rooms + (offer.unit === 'VND/villa/night' ? ' villa' : ' phòng') + ' × ' + offer.nights.length + ' đêm)' : '';
  text.push((offer.surchargeUnconfirmed ? 'Tổng tiền phòng cơ bản' : 'Tổng giá báo khách') + qtyHint + ': ' + fmt(offer.customerTotal));
  if (offer.surchargeUnconfirmed) text.push('Lưu ý: Chưa gồm phụ thu cần xác nhận.');
  const included = textLines(offer.includes), extras = textLines(offer.appliedPolicy);
  if (included.length) text.push('Bao gồm:', ...included);
  if (extras.length) text.push('Phụ thu đã áp dụng:', ...extras);
  return text.concat(QUOTE_CLOSING).join('\n');
}
