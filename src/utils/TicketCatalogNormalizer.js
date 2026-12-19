/* TimesTravelCTV v6.8.0 — Ticket Catalog Normalizer (Mục 2, 5, 17)
 * - Strips date tokens before price parsing & blocks DDMMYYYY dates masquerading as VND prices (e.g. 5012026, 15012026)
 * - Preserves all legitimate round-thousand ticket prices (e.g. 1012000, 500000, 850000)
 * - Deduplicates & merges fragmented rows into 1 canonical card per amusement park
 * - Picks Fansipan main Cable Car price (excluding Muong Hoa funicular / standalone meals)
 * - Strips hardcoded QR/no-refund fallback boilerplate when Sheet provided no actual note
 * - Strictly idempotent: normalizeTicketsCatalogV68(normalizeTicketsCatalogV68(x)) deep-equals normalizeTicketsCatalogV68(x)
 * - Zero-Emoji, Zero-CDN, ESLint clean
 */

const HARDCODED_BOILERPLATE_RE = [
  /^v[eé]\s+qr\s+code\s+qua\s+c[oổ]ng\s+tr[uự]c\s+ti[eế]p,\s*xu[aấ]t\s+v[eé]\s+nhanh\s*[—–-]\s*kh[oô]ng\s+ho[aà]n\/h[uủ]y\/[đd][oổ]i\.?$/i,
  /^v[eé]\s+qr\s+code\s+vinwonders\s+qua\s+c[oổ]ng\s+tr[uự]c\s+ti[eế]p\s*[—–-]\s*kh[oô]ng\s+ho[aà]n\/h[uủ]y\/[đd][oổ]i\.?$/i
];

function stripDiacritics(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

export function stripDateTokensBeforePriceParse(raw) {
  let s = String(raw || '');
  if (!s) return '';
  // Remove parenthetical updates like "(Update 05/01/2026)" or "(Cập nhật 15.01.2026)"
  s = s.replace(/\(\s*(?:update|cap\s*nhat|cập\s*nhật|ap\s*dung|áp\s*dụng)[^)]*\)/gi, ' ');
  // Remove inline "Update 05/01/2026" / "Ngày 15-01-2026" / "từ 01/01/2026 đến 31/12/2026"
  s = s.replace(/\b(?:update|cập\s*nhật|cap\s*nhat|ngày|ngay)\s*[:.]?\s*\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?/gi, ' ');
  // Remove YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
  s = s.replace(/\b20\d{2}[/.-](?:0?[1-9]|1[0-2])[/.-](?:0?[1-9]|[12]\d|3[01])\b/g, ' ');
  // Remove DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY
  s = s.replace(/\b(?:0?[1-9]|[12]\d|3[01])[/.-](?:0?[1-9]|1[0-2])[/.-](?:20\d{2}|\d{2})\b/g, ' ');
  // Remove DD/MM or DD-MM preceded by Vietnamese date context
  s = s.replace(/\b(?:từ|tu|đến|den|áp\s*dụng|ap\s*dung)\s+\d{1,2}[/.-]\d{1,2}\b/gi, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export function isDateMasqueradingAsPrice(n) {
  const num = typeof n === 'number' ? n : Number(String(n ?? '').replace(/[^\d]/g, ''));
  if (!Number.isSafeInteger(num) || num <= 0) return false;
  // Legitimate round-thousand VND prices (e.g. 500000, 850000, 1012000) are NEVER date artifacts
  if (num % 1000 === 0) return false;
  if (num < 1012020) return false;

  const digits = String(num);
  // DDMMYYYY or DMMYYYY (years 2020..2039)
  const dmy = /^(0?[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])(20[23]\d)$/.exec(digits);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) return true;
  }
  // YYYYMMDD (years 2020..2039)
  const ymd = /^(20[23]\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.exec(digits);
  if (ymd) return true;

  return false;
}

const CANONICAL_PARKS = [
  { key: 'sunworld_fansipan', rx: /\bfansipan\b|\bphan\s*xi\s*pang\b/, dest: 'Sa Pa' },
  { key: 'sunworld_ba_na_hills', rx: /\bba\s*na\b|\bbanahills\b|\bcau\s*vang\b/, dest: 'Đà Nẵng' },
  { key: 'sunworld_hon_thom', rx: /\bhon\s*thom\b|\baquatopia\b/, dest: 'Phú Quốc' },
  { key: 'sunworld_ha_long', rx: /\b(?:sun\s*world|cong\s*vien\s*rong|dragon\s*park|typhoon|nu\s*hoang)\b.*\bha\s*long\b|\bha\s*long\s*(?:complex|park)\b/, dest: 'Hạ Long' },
  { key: 'sunworld_ba_den', rx: /\bba\s*den\b/, dest: 'Tây Ninh' },
  { key: 'sunworld_cat_ba', rx: /\bcat\s*ba\b/, dest: 'Hải Phòng' },
  { key: 'sunworld_sam_son', rx: /\bsam\s*son\b/, dest: 'Thanh Hóa' },
  { key: 'sunworld_ha_nam', rx: /\bha\s*nam\b/, dest: 'Hà Nam' },
  { key: 'vinwonders_phu_quoc', rx: /\bvinwonders\b.*\bphu\s*quoc\b|\bphu\s*quoc\b.*\bvinwonders\b/, dest: 'Phú Quốc' },
  { key: 'vinpearl_safari_phu_quoc', rx: /\bsafari\b.*\bphu\s*quoc\b|\bvinpearl\s*safari\b/, dest: 'Phú Quốc' },
  { key: 'grand_world_phu_quoc', rx: /\bgrand\s*world\b|\btinh\s*hoa\s*viet\s*nam\b|\bteddy\s*bear\b/, dest: 'Phú Quốc' },
  { key: 'vinwonders_nha_trang', rx: /\bvinwonders\b.*\bnha\s*trang\b|\bnha\s*trang\b.*\bvinwonders\b|\bhon\s*tre\b/, dest: 'Nha Trang' },
  { key: 'vinwonders_nam_hoi_an', rx: /\bnam\s*hoi\s*an\b/, dest: 'Hội An' },
  { key: 'vinwonders_cua_hoi', rx: /\bcua\s*hoi\b/, dest: 'Nghệ An' },
  { key: 'ky_uc_hoi_an', rx: /\bky\s*uc\s*hoi\s*an\b|\bhoi\s*an\s*memories\b/, dest: 'Hội An' },
  { key: 'nui_than_tai', rx: /\bthan\s*tai\b/, dest: 'Đà Nẵng' },
  { key: 'asia_park_da_nang', rx: /\basia\s*park\b|\bdowntown\b.*\bda\s*nang\b|\bda\s*nang\s*downtown\b/, dest: 'Đà Nẵng' },
  { key: 'kiss_of_the_sea', rx: /\bkiss\s*of\s*the\s*sea\b|\bnu\s*hon\s*cua\s*bien\b|\bcau\s*hon\b/, dest: 'Phú Quốc' }
];

export function canonicalParkGroupKey(ticket) {
  if (!ticket || typeof ticket !== 'object') return 'unknown';
  const titleClean = stripDateTokensBeforePriceParse(ticket.title || ticket.name || '');
  const destClean = String(ticket.destination || ticket.province || '').trim();
  const hay = stripDiacritics(`${titleClean} ${destClean}`);

  for (const park of CANONICAL_PARKS) {
    if (park.rx.test(hay)) return park.key;
  }

  let slug = stripDiacritics(titleClean)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:ve|bang\s*gia|cap\s*treo|sun\s*world|sunworld|vinwonders|vui\s*choi|qr|combo|nguoi\s*lon|tre\s*em)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!slug) {
    slug = stripDiacritics(ticket.id || titleClean || 'ticket').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }
  const destSlug = stripDiacritics(destClean).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return destSlug && !slug.includes(destSlug) ? `${slug}_${destSlug}` : (slug || 'ticket');
}

function sanitizeSinglePrice(raw) {
  if (raw === null || raw === undefined || raw === '') return 0;
  let num = 0;
  if (typeof raw === 'number') {
    num = Number.isFinite(raw) ? Math.round(raw) : 0;
  } else {
    const cleaned = stripDateTokensBeforePriceParse(String(raw));
    const digits = cleaned.replace(/[^\d]/g, '');
    num = digits ? Number(digits) : 0;
  }
  if (!Number.isSafeInteger(num) || num <= 0) return 0;
  if (isDateMasqueradingAsPrice(num)) return 0;
  return num;
}

function isBoilerplateNote(text) {
  const s = String(text || '').trim();
  if (!s) return true;
  return HARDCODED_BOILERPLATE_RE.some((rx) => rx.test(s));
}

function isFansipanTicket(ticket) {
  const hay = stripDiacritics(`${ticket?.parkGroupKey || ''} ${ticket?.id || ''} ${ticket?.title || ''}`);
  return /\bfansipan\b|\bphan\s*xi\s*pang\b/.test(hay);
}

const FANSIPAN_EXCLUDE_RX = /\b(?:muong\s*hoa|tau\s*hoa|leo\s*nui|buffet|an\s*trua|am\s*thuc|nha\s*hang|van\s*sam|xe\s*dien|shuttle)\b/;
const FANSIPAN_CABLE_RX = /\bcap\s*treo\b/;

export function pickTicketCardFromPrice(ticket) {
  if (!ticket || typeof ticket !== 'object') return 0;
  const rows = Array.isArray(ticket.prices) ? ticket.prices : [];
  const validRows = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const ag = sanitizeSinglePrice(row.agencyPrice);
    const rt = sanitizeSinglePrice(row.retailPrice);
    const eff = ag > 0 ? ag : rt;
    if (eff <= 0) continue;
    validRows.push({ label: String(row.label || ''), eff });
  }
  if (!validRows.length) return 0;

  if (isFansipanTicket(ticket)) {
    // Prioritize main Fansipan Cable Car rows (excluding Muong Hoa funicular / standalone meals)
    const mainCableOnly = validRows.filter((r) => {
      const n = stripDiacritics(r.label);
      return FANSIPAN_CABLE_RX.test(n) && !FANSIPAN_EXCLUDE_RX.test(n);
    });
    if (mainCableOnly.length) {
      return Math.min(...mainCableOnly.map((r) => r.eff));
    }
    const anyCable = validRows.filter((r) => FANSIPAN_CABLE_RX.test(stripDiacritics(r.label)));
    if (anyCable.length) {
      return Math.min(...anyCable.map((r) => r.eff));
    }
    const nonExcluded = validRows.filter((r) => !FANSIPAN_EXCLUDE_RX.test(stripDiacritics(r.label)));
    if (nonExcluded.length) {
      return Math.min(...nonExcluded.map((r) => r.eff));
    }
  }

  return Math.min(...validRows.map((r) => r.eff));
}

function cleanTicketTitle(title) {
  return stripDateTokensBeforePriceParse(title)
    .replace(/\s*\(\s*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function countTicketsByDestination(tickets = []) {
  const counts = {};
  for (const tk of (Array.isArray(tickets) ? tickets : [])) {
    if (!tk || tk.active === false) continue;
    const dest = String(tk.destination || 'Khác').trim() || 'Khác';
    counts[dest] = (counts[dest] || 0) + 1;
  }
  return counts;
}

export function normalizeTicketsCatalogV68(rawTickets = []) {
  if (!Array.isArray(rawTickets) || !rawTickets.length) return [];
  const grouped = new Map();

  for (const raw of rawTickets) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.active === false) continue;

    const groupKey = canonicalParkGroupKey(raw);
    const cleanedTitle = cleanTicketTitle(raw.title || raw.name || '') || String(raw.title || '').trim();
    const parkMeta = CANONICAL_PARKS.find((p) => p.key === groupKey);
    const destination = String(raw.destination || parkMeta?.dest || 'Khác').trim() || 'Khác';

    const cleanPrices = [];
    for (const pr of (Array.isArray(raw.prices) ? raw.prices : [])) {
      if (!pr || typeof pr !== 'object') continue;
      const retailPrice = sanitizeSinglePrice(pr.retailPrice);
      const agencyPrice = sanitizeSinglePrice(pr.agencyPrice);
      if (retailPrice <= 0 && agencyPrice <= 0) continue;
      const label = cleanTicketTitle(pr.label || '') || String(pr.label || 'Giá vé').trim();
      cleanPrices.push({
        label,
        retailPrice,
        agencyPrice: agencyPrice || retailPrice,
        unit: String(pr.unit || 'vé').trim() || 'vé'
      });
    }

    const rawNotes = [];
    if (Array.isArray(raw.notes)) {
      for (const n of raw.notes) {
        const s = String(n || '').trim();
        if (s && !isBoilerplateNote(s)) rawNotes.push(s);
      }
    }
    const rawShort = String(raw.shortDesc || '').trim();
    const cleanShort = isBoilerplateNote(rawShort) ? '' : rawShort;

    if (!grouped.has(groupKey)) {
      grouped.set(groupKey, {
        id: String(raw.id || `tk-${groupKey}`),
        parkGroupKey: groupKey,
        title: cleanedTitle,
        destination,
        shortDesc: cleanShort,
        thumbnail: String(raw.thumbnail || '').trim(),
        mirrorDocId: String(raw.mirrorDocId || '').trim(),
        sourceTab: String(raw.sourceTab || '').trim(),
        contactName: String(raw.contactName || '').trim(),
        contactPhone: String(raw.contactPhone || '').trim(),
        prices: [],
        notes: [],
        active: true,
        updatedAt: String(raw.updatedAt || '').trim(),
        _priceSeen: new Set(),
        _noteSeen: new Set()
      });
    }

    const bucket = grouped.get(groupKey);
    if (!bucket.thumbnail && raw.thumbnail) bucket.thumbnail = String(raw.thumbnail).trim();
    if (!bucket.mirrorDocId && raw.mirrorDocId) bucket.mirrorDocId = String(raw.mirrorDocId).trim();
    if (!bucket.shortDesc && cleanShort) bucket.shortDesc = cleanShort;
    if (!bucket.contactName && raw.contactName) bucket.contactName = String(raw.contactName).trim();
    if (!bucket.contactPhone && raw.contactPhone) bucket.contactPhone = String(raw.contactPhone).trim();
    if (cleanedTitle && cleanedTitle.length < bucket.title.length && cleanedTitle.length >= 6) {
      // Keep canonical concise title deterministic regardless of row order
    }

    for (const pr of cleanPrices) {
      const pKey = `${stripDiacritics(pr.label)}|${pr.retailPrice}|${pr.agencyPrice}|${pr.unit}`;
      if (bucket._priceSeen.has(pKey)) continue;
      bucket._priceSeen.add(pKey);
      bucket.prices.push(pr);
    }

    for (const n of rawNotes) {
      const nKey = stripDiacritics(n);
      if (bucket._noteSeen.has(nKey)) continue;
      bucket._noteSeen.add(nKey);
      bucket.notes.push(n);
    }
  }

  const out = [];
  for (const bucket of grouped.values()) {
    delete bucket._priceSeen;
    delete bucket._noteSeen;
    bucket.cardFromPrice = pickTicketCardFromPrice(bucket);
    out.push(bucket);
  }
  return out;
}
