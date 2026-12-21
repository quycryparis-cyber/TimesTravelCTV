/* TimesTravelCTV v6.8.10 — Ticket Catalog Normalizer (Mục 2, 5, 17, #18)
 * - Strips date tokens before price parsing & blocks DDMMYYYY dates masquerading as VND prices (e.g. 5012026, 15012026)
 * - Preserves all legitimate round-thousand ticket prices (e.g. 1012000, 500000, 850000)
 * - Deduplicates & merges fragmented/sub-ticket rows (e.g. 'Cáp treo khứ hồi' 526.000) into 1 canonical card per amusement park
 * - Filters out orphan sub-row / price-only entries so park counter only counts real parks
 * - Preserves blank cells as 0 -> rendered as '—' (NEVER fabricates 0đ / Miễn phí or copies retail into blank CTV)
 * - Strictly strips any NET/cost price fields (0 lộ giá NET)
 * - Extracts structured Mobile parallel price rows (Giá CTV | Giá công bố) from 1:1 Sheet Mirror blocks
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
  { key: 'sunworld_fansipan', rx: /\bfansipan\b|\bphan\s*xi\s*pang\b|\bmuong\s*hoa\b|\bvan\s*sam\b/, dest: 'Sa Pa' },
  { key: 'sunworld_ba_na_hills', rx: /\bba\s*na\b|\bbanahills\b|\bcau\s*vang\b/, dest: 'Đà Nẵng' },
  { key: 'sunworld_hon_thom', rx: /\bhon\s*thom\b|\baquatopia\b|\bexotica\b/, dest: 'Phú Quốc' },
  { key: 'sunworld_ha_long', rx: /\b(?:sun\s*world|cong\s*vien\s*rong|dragon\s*park|typhoon|nu\s*hoang|sun\s*wheel)\b.*\bha\s*long\b|\bha\s*long\s*(?:complex|park)\b/, dest: 'Hạ Long' },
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

const REAL_PARK_NOUN_RE = /\b(?:sun\s*world|sunworld|vinwonders|vinpearl|safari|grand\s*world|asia\s*park|downtown|ky\s*uc|memories|than\s*tai|kiss\s*of\s*the\s*sea|nu\s*hon|cau\s*hon|suoi\s*tien|dam\s*sen|ba\s*na|fansipan|phan\s*xi\s*pang|hon\s*thom|hon\s*tre|ba\s*den|ha\s*long|cat\s*ba|sam\s*son|ha\s*nam|cua\s*hoi|nam\s*hoi\s*an|vu\s*yen|wave\s*park|water\s*park|harbour|aquatopia|dragon\s*park|typhoon|park|land|world|resort|khu\s*du\s*lich|khu\s*vui\s*choi|cong\s*vien|thuy\s*cung|vuon\s*thu|show|du\s*thuyen|suoi\s*khoang|thung\s*lung|dambri|langbiang|dao)\b/;
const PURE_PRICE_OR_TOKEN_RE = /^(?:[\d.,\s]+(?:d|đ|vnd|vnđ|k|cm|m|tuoi|t)?|[—–\-/\\|+*:=<>()[\]\s]+|(?:>=|<=|>|<|tu|duoi|tren)?\s*\d+(?:[.,]\d+)?\s*(?:cm|m|tuoi|t)(?:\s*[-–~]\s*\d+(?:[.,]\d+)?\s*(?:cm|m|tuoi|t)?)?)$/i;
const SUB_ROW_TICKET_RE = /^(?:(?:ve|gia\s*ve|goi|hang\s*ve)\s+)?(?:cap\s*treo|vao\s*cong|vao\s*cua|tham\s*quan|vui\s*choi|tron\s*goi|tieu\s*chuan|uu\s*dai|khuyen\s*mai|combo|buffet|an\s*trua|an\s*toi|set\s*menu|tau\s*hoa|xe\s*truot|xe\s*dien|shuttle|du\s*luon|tro\s*choi|khu\s*vuc|bao\s*tang\s*sap|vong\s*quay|nguoi\s*lon|tre\s*em|nguoi\s*(?:cao|lon)\s*tuoi|khach\s*(?:dia\s*phuong|ngoai\s*tinh|quoc\s*te|noi\s*dia)|hoc\s*sinh|sinh\s*vien|chieu\s*cao|duoi\s*1m|tren\s*1m|1m\s*[-–]|tu\s*1m|bang\s*gia|loai\s*ve|doi\s*tuong|ghi\s*chu|dieu\s*kien|gia\s*(?:cong\s*bo|dai\s*ly|ctv))\b/;

export function isTicketSubRowTitle(rawTitle) {
  const cleaned = cleanTicketTitle(rawTitle || '');
  if (!cleaned) return true;
  const norm = stripDiacritics(cleaned);
  if (!norm) return true;
  if (PURE_PRICE_OR_TOKEN_RE.test(norm)) return true;
  if (CANONICAL_PARKS.some((p) => p.rx.test(norm))) return false;
  if (REAL_PARK_NOUN_RE.test(norm)) return false;
  if (SUB_ROW_TICKET_RE.test(norm)) return true;
  return false;
}

export function formatTicketPriceCell(amount, markup = 0) {
  const base = sanitizeSinglePrice(amount);
  if (base <= 0) return '—';
  const extra = Math.max(0, Math.round(Number(markup) || 0));
  const total = base + extra;
  return `${String(total).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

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
  const agencyRows = [];
  const allValidRows = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const ag = sanitizeSinglePrice(row.agencyPrice);
    const rt = sanitizeSinglePrice(row.retailPrice);
    const eff = ag > 0 ? ag : rt;
    if (eff <= 0) continue;
    const entry = { label: String(row.label || ''), eff };
    allValidRows.push(entry);
    if (ag > 0) agencyRows.push({ label: entry.label, eff: ag });
  }
  const validRows = agencyRows.length ? agencyRows : allValidRows;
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

function sanitizePriceRow(pr, fallbackLabel = '') {
  if (!pr || typeof pr !== 'object') return null;
  const retailPrice = sanitizeSinglePrice(pr.retailPrice);
  const agencyPrice = sanitizeSinglePrice(pr.agencyPrice);
  if (retailPrice <= 0 && agencyPrice <= 0) return null;
  const rawLbl = cleanTicketTitle(pr.label || '');
  const useFallback = (!rawLbl || /^gi[aá]\s*v[eé]$/i.test(rawLbl)) && fallbackLabel && !PURE_PRICE_OR_TOKEN_RE.test(stripDiacritics(fallbackLabel));
  const label = (useFallback ? fallbackLabel : (rawLbl || String(pr.label || 'Giá vé').trim())) || 'Giá vé';
  const cleanRow = {
    label,
    retailPrice,
    agencyPrice,
    unit: String(pr.unit || 'vé').trim() || 'vé'
  };
  const group = String(pr.group || pr.groupName || pr.category || '').trim();
  const condition = String(pr.condition || pr.note || pr.audience || '').trim();
  if (group) cleanRow.group = group;
  if (condition && !isBoilerplateNote(condition)) cleanRow.condition = condition;
  return cleanRow;
}

function extractCleanPricesFromRaw(raw, fallbackLabel = '') {
  const out = [];
  if (Array.isArray(raw.prices) && raw.prices.length) {
    for (const pr of raw.prices) {
      const row = sanitizePriceRow(pr, fallbackLabel);
      if (row) out.push(row);
    }
  } else {
    const topRetail = sanitizeSinglePrice(raw.retailPrice);
    const topAgency = sanitizeSinglePrice(raw.agencyPrice);
    if (topRetail > 0 || topAgency > 0) {
      const row = sanitizePriceRow({
        label: fallbackLabel || raw.label || 'Giá vé',
        retailPrice: topRetail,
        agencyPrice: topAgency,
        unit: raw.unit || 'vé',
        group: raw.group || raw.groupName || '',
        condition: raw.condition || ''
      }, fallbackLabel);
      if (row) out.push(row);
    }
  }
  return out;
}

function extractCleanNotesFromRaw(raw) {
  const rawNotes = [];
  if (Array.isArray(raw.notes)) {
    for (const n of raw.notes) {
      const s = String(n || '').trim();
      if (s && !isBoilerplateNote(s)) rawNotes.push(s);
    }
  }
  return rawNotes;
}

function appendPricesAndNotesToBucket(bucket, cleanPrices, rawNotes) {
  for (const pr of cleanPrices) {
    const pKey = `${stripDiacritics(pr.group || '')}|${stripDiacritics(pr.label)}|${pr.retailPrice}|${pr.agencyPrice}|${pr.unit}`;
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

export function normalizeTicketsCatalogV68(rawTickets = []) {
  if (!Array.isArray(rawTickets) || !rawTickets.length) return [];
  const grouped = new Map();
  let lastParentKey = '';
  const lastParentByTab = new Map();
  const lastParentByDest = new Map();
  const deferredSubRows = [];

  const resolveExistingParentKey = (raw, destination) => {
    const explicitKey = String(raw.parkGroupKey || '').trim();
    if (explicitKey && grouped.has(explicitKey)) return explicitKey;
    const destNorm = stripDiacritics(destination);
    const tabNorm = stripDiacritics(raw.sourceTab || '');
    if (destNorm && destNorm !== 'khac' && lastParentByDest.has(destNorm)) {
      return lastParentByDest.get(destNorm);
    }
    if (tabNorm && lastParentByTab.has(tabNorm)) {
      const candidateKey = lastParentByTab.get(tabNorm);
      const cand = grouped.get(candidateKey);
      if (cand && (!destNorm || destNorm === 'khac' || stripDiacritics(cand.destination) === destNorm)) {
        return candidateKey;
      }
    }
    if (lastParentKey && grouped.has(lastParentKey)) {
      const cand = grouped.get(lastParentKey);
      if (!destNorm || destNorm === 'khac' || stripDiacritics(cand.destination) === destNorm) {
        return lastParentKey;
      }
    }
    return '';
  };

  for (const raw of rawTickets) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.active === false) continue;

    const cleanedTitle = cleanTicketTitle(raw.title || raw.name || '') || String(raw.title || '').trim();
    const rawDest = String(raw.destination || raw.province || '').trim();
    const matchedCanonical = CANONICAL_PARKS.find((p) => p.rx.test(stripDiacritics(`${cleanedTitle} ${rawDest}`)));
    const isSubRow = !matchedCanonical && isTicketSubRowTitle(cleanedTitle);

    if (isSubRow) {
      const cleanPrices = extractCleanPricesFromRaw(raw, cleanedTitle);
      const rawNotes = extractCleanNotesFromRaw(raw);
      const parentKey = resolveExistingParentKey(raw, rawDest);
      if (parentKey && grouped.has(parentKey)) {
        appendPricesAndNotesToBucket(grouped.get(parentKey), cleanPrices, rawNotes);
      } else if (cleanPrices.length || rawNotes.length) {
        deferredSubRows.push({ raw, destination: rawDest, cleanPrices, rawNotes });
      }
      continue;
    }

    const groupKey = canonicalParkGroupKey(raw);
    const parkMeta = matchedCanonical || CANONICAL_PARKS.find((p) => p.key === groupKey);
    const destination = String(rawDest || parkMeta?.dest || 'Khác').trim() || 'Khác';
    const cleanPrices = extractCleanPricesFromRaw(raw);
    const rawNotes = extractCleanNotesFromRaw(raw);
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
    if (!bucket.updatedAt && raw.updatedAt) bucket.updatedAt = String(raw.updatedAt).trim();

    appendPricesAndNotesToBucket(bucket, cleanPrices, rawNotes);

    lastParentKey = groupKey;
    const destNorm = stripDiacritics(destination);
    if (destNorm && destNorm !== 'khac') lastParentByDest.set(destNorm, groupKey);
    const tabNorm = stripDiacritics(raw.sourceTab || '');
    if (tabNorm) lastParentByTab.set(tabNorm, groupKey);
  }

  // Attach any deferred sub-rows that appeared before their parent park in the same destination/sourceTab; drop pure orphans
  for (const sub of deferredSubRows) {
    const destNorm = stripDiacritics(sub.destination);
    const tabNorm = stripDiacritics(sub.raw.sourceTab || '');
    const targetKey = (destNorm && destNorm !== 'khac' && lastParentByDest.get(destNorm))
      || (tabNorm && lastParentByTab.get(tabNorm))
      || '';
    if (targetKey && grouped.has(targetKey)) {
      appendPricesAndNotesToBucket(grouped.get(targetKey), sub.cleanPrices, sub.rawNotes);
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

const MIRROR_NET_COL_RE = /\bnet\b|gia\s*net|gia\s*von|gia\s*nhap|chi\s*phi\s*von/;
const MIRROR_CTV_COL_RE = /\b(?:dai\s*ly|dl|ctv|cong\s*tac\s*vien)\b/;
const MIRROR_RETAIL_COL_RE = /\b(?:cong\s*bo|niem\s*yet|ban\s*le|retail|public|gia\s*le|tai\s*quay|gia\s*quay|khach\s*le)\b/;
const MIRROR_TYPE_COL_RE = /\b(?:loai\s*ve|hang\s*ve|san\s*pham|dich\s*vu|ten\s*ve|goi\s*ve|combo|chuong\s*trinh|noi\s*dung)\b/;
const MIRROR_NOTE_COL_RE = /\b(?:ghi\s*chu|dieu\s*kien|thong\s*tin|luu\s*y|ap\s*dung|chi\s*tiet|mo\s*ta|quy\s*dinh)\b/;
const MIRROR_AREA_COL_RE = /\b(?:khu\s*vuc|nhom\s*ve|nhom|diem\s*den|co\s*so|stt)\b/;

function normalizeAudienceTag(rawHeader) {
  let cleaned = stripDiacritics(rawHeader || '')
    .replace(/\b(?:gia|bang\s*gia|cong\s*bo|niem\s*yet|ban\s*le|retail|public|tai\s*quay|khach\s*le|dai\s*ly|dl|ctv|cong\s*tac\s*vien|vnd|vnđ)\b/g, ' ')
    .replace(/[·•|:/\\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return { key: 'default', label: '' };
  if (/^(?:nl|nguoi\s*lon)$/.test(cleaned)) return { key: 'nl', label: 'Người lớn' };
  if (/^(?:te|tre\s*em)$/.test(cleaned)) return { key: 'te', label: 'Trẻ em' };
  if (/^(?:nct|nguoi\s*(?:cao|lon)\s*tuoi|>=?\s*60\s*t?)$/.test(cleaned)) return { key: 'nct', label: 'Người lớn tuổi' };
  if (/^(?:>=?\s*140\s*cm?|>=?\s*1m4|>?\s*1\.4\s*m|nguoi\s*lon\s*>=?\s*140\s*cm?)$/.test(cleaned)) return { key: 'ge140', label: 'Người lớn (>=1m4)' };
  if (/^(?:100\s*140\s*cm?|1m\s*1m4|tre\s*em\s*100\s*140|tre\s*em\s*1m\s*1m4)$/.test(cleaned)) return { key: '100_140', label: 'Trẻ em (1m–1m4)' };
  const pretty = String(rawHeader || '')
    .replace(/(?:giá|bảng\s*giá|công\s*bố|niêm\s*yết|bán\s*lẻ|tại\s*quầy|đại\s*lý|đl|ctv|cộng\s*tác\s*viên)/gi, '')
    .replace(/^[\s·•|:/\\-]+|[\s·•|:/\\-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { key: cleaned.replace(/[^a-z0-9]+/g, '_'), label: pretty || cleaned };
}

function expandMirrorTableGrid(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const grid = [];
  const occupied = [];
  let maxCols = 0;
  for (let r = 0; r < list.length; r++) {
    if (!grid[r]) grid[r] = [];
    if (!occupied[r]) occupied[r] = [];
    let c = 0;
    for (const cell of (list[r] || [])) {
      while (occupied[r][c]) c++;
      const rs = Math.max(1, Number(cell?.rs ?? cell?.rowSpan ?? 1) || 1);
      const cs = Math.max(1, Number(cell?.cs ?? cell?.colSpan ?? 1) || 1);
      const text = String(cell?.t ?? cell?.text ?? '').replace(/\s+/g, ' ').trim();
      for (let dr = 0; dr < rs; dr++) {
        if (!grid[r + dr]) grid[r + dr] = [];
        if (!occupied[r + dr]) occupied[r + dr] = [];
        for (let dc = 0; dc < cs; dc++) {
          occupied[r + dr][c + dc] = true;
          grid[r + dr][c + dc] = text;
        }
      }
      c += cs;
    }
    if (c > maxCols) maxCols = c;
  }
  return { grid, colCount: maxCols };
}

export function extractTicketPriceRowsFromMirror(mirrorPayload, fallbackTicket = null) {
  const blocks = Array.isArray(mirrorPayload?.blocks)
    ? mirrorPayload.blocks
    : (Array.isArray(mirrorPayload) ? mirrorPayload : []);
  const extracted = [];
  let currentGroup = '';

  for (const blk of blocks) {
    if (!blk || typeof blk !== 'object') continue;
    if (blk.type === 'program_banner' || blk.type === 'section_header') {
      const heading = cleanTicketTitle(blk.text || '');
      if (heading) currentGroup = heading;
      continue;
    }
    if (blk.type !== 'table' || !Array.isArray(blk.rows) || !blk.rows.length) continue;

    const { grid, colCount } = expandMirrorTableGrid(blk.rows);
    if (!grid.length || colCount < 2) continue;

    const hr = Math.max(1, Math.min(Number(blk.hr ?? blk.headerRows ?? 1) || 1, grid.length - 1));
    const colHeaders = [];
    for (let c = 0; c < colCount; c++) {
      const parts = [];
      for (let r = 0; r < hr; r++) {
        const val = String(grid[r]?.[c] || '').trim();
        if (val && !parts.includes(val)) parts.push(val);
      }
      colHeaders.push(parts.join(' · '));
    }

    let typeCol = -1;
    let noteCol = -1;
    const areaCols = new Set();
    const ctvCols = [];
    const retailCols = [];
    const unknownNumericCols = [];

    for (let c = 0; c < colCount; c++) {
      const normH = stripDiacritics(colHeaders[c]);
      if (MIRROR_NET_COL_RE.test(normH)) continue; // Strictly block any NET column
      if (MIRROR_CTV_COL_RE.test(normH)) {
        ctvCols.push({ c, ...normalizeAudienceTag(colHeaders[c]) });
        continue;
      }
      if (MIRROR_RETAIL_COL_RE.test(normH)) {
        retailCols.push({ c, ...normalizeAudienceTag(colHeaders[c]) });
        continue;
      }
      if (typeCol < 0 && MIRROR_TYPE_COL_RE.test(normH)) {
        typeCol = c;
        continue;
      }
      if (noteCol < 0 && MIRROR_NOTE_COL_RE.test(normH)) {
        noteCol = c;
        continue;
      }
      if (MIRROR_AREA_COL_RE.test(normH)) {
        areaCols.add(c);
        continue;
      }
      // Check if column holds prices in body rows (e.g. VinWonders ">=140cm", "100-140", ">=60t")
      let priceHits = 0;
      for (let r = hr; r < grid.length; r++) {
        if (sanitizeSinglePrice(grid[r]?.[c]) > 0) priceHits++;
      }
      if (priceHits > 0) {
        unknownNumericCols.push({ c, ...normalizeAudienceTag(colHeaders[c]) });
      }
    }

    // Treat unclassified numeric price columns as retail columns when paired with CTV columns
    if (unknownNumericCols.length) {
      if (ctvCols.length && !retailCols.length) {
        retailCols.push(...unknownNumericCols);
      } else if (!ctvCols.length && !retailCols.length) {
        ctvCols.push(...unknownNumericCols);
      } else {
        retailCols.push(...unknownNumericCols);
      }
    }

    if (typeCol < 0) {
      for (let c = 0; c < colCount; c++) {
        if (areaCols.has(c) || c === noteCol) continue;
        if (ctvCols.some((x) => x.c === c) || retailCols.some((x) => x.c === c)) continue;
        if (MIRROR_NET_COL_RE.test(stripDiacritics(colHeaders[c]))) continue;
        typeCol = c;
        break;
      }
      if (typeCol < 0) typeCol = 0;
    }

    // Build paired (ctvCol, retailCol) specs preserving Sheet order
    const pairs = [];
    const usedRetail = new Set();
    for (let i = 0; i < ctvCols.length; i++) {
      const ctv = ctvCols[i];
      let matchIdx = retailCols.findIndex((rt, ri) => !usedRetail.has(ri) && rt.key === ctv.key);
      if (matchIdx < 0 && retailCols.length === ctvCols.length && !usedRetail.has(i)) {
        matchIdx = i;
      }
      if (matchIdx >= 0) {
        usedRetail.add(matchIdx);
        const rt = retailCols[matchIdx];
        pairs.push({
          audience: ctv.label || rt.label || '',
          ctvCol: ctv.c,
          retailCol: rt.c
        });
      } else {
        pairs.push({
          audience: ctv.label || '',
          ctvCol: ctv.c,
          retailCol: -1
        });
      }
    }
    for (let ri = 0; ri < retailCols.length; ri++) {
      if (usedRetail.has(ri)) continue;
      const rt = retailCols[ri];
      pairs.push({
        audience: rt.label || '',
        ctvCol: -1,
        retailCol: rt.c
      });
    }
    if (!pairs.length) continue;

    for (let r = hr; r < grid.length; r++) {
      const row = grid[r] || [];
      // Detect full-width group divider row inside table
      const distinctVals = [...new Set(row.map((x) => String(x || '').trim()).filter(Boolean))];
      const anyPrice = pairs.some((p) => (p.ctvCol >= 0 && sanitizeSinglePrice(row[p.ctvCol]) > 0) || (p.retailCol >= 0 && sanitizeSinglePrice(row[p.retailCol]) > 0));
      if (!anyPrice && distinctVals.length === 1) {
        const gTitle = cleanTicketTitle(distinctVals[0]);
        if (gTitle && !PURE_PRICE_OR_TOKEN_RE.test(stripDiacritics(gTitle))) {
          currentGroup = gTitle;
        }
        continue;
      }
      if (!anyPrice) continue;

      const rawLabel = cleanTicketTitle(row[typeCol] || '');
      if (!rawLabel || PURE_PRICE_OR_TOKEN_RE.test(stripDiacritics(rawLabel))) continue;
      const condRaw = noteCol >= 0 ? String(row[noteCol] || '').trim() : '';
      const condition = condRaw && !isBoilerplateNote(condRaw) ? condRaw : '';

      for (const pair of pairs) {
        const agencyPrice = pair.ctvCol >= 0 ? sanitizeSinglePrice(row[pair.ctvCol]) : 0;
        const retailPrice = pair.retailCol >= 0 ? sanitizeSinglePrice(row[pair.retailCol]) : 0;
        if (agencyPrice <= 0 && retailPrice <= 0) continue;
        const fullLabel = pair.audience && !stripDiacritics(rawLabel).includes(stripDiacritics(pair.audience))
          ? `${rawLabel} (${pair.audience})`
          : rawLabel;
        extracted.push({
          group: currentGroup,
          label: fullLabel,
          agencyPrice,
          retailPrice,
          condition
        });
      }
    }
  }

  if (extracted.length) return extracted;
  const fallbackPrices = Array.isArray(fallbackTicket?.prices) ? fallbackTicket.prices : [];
  return fallbackPrices
    .map((pr) => sanitizePriceRow(pr))
    .filter(Boolean)
    .map((pr) => ({
      group: pr.group || '',
      label: pr.label || 'Giá vé',
      agencyPrice: pr.agencyPrice || 0,
      retailPrice: pr.retailPrice || 0,
      condition: pr.condition || ''
    }));
}
