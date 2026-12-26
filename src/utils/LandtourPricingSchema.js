/* TimesTravelCTV v6.10.5 | Landtour Pricing Schema (Single Source of Truth)
 * - Strict 3-state price parser: positive number (> 0) vs explicit free (0 / isFree) vs missing (null / Lien he)
 * - 2-layer defense for Ba Na Hills Em be duoi 1m (0d Mien phi) without misclassifying missing-price tours (Rung Dua)
 * - Composite-key duplicate filter removing legacy duplicate STT 23 Ba Na rows while merging preserved metadata
 * - Orthogonal 2-axis booking schema (variantAxis x paxCounters) built strictly from real numeric/free price rows
 * - Rule [5.2 A]: CTV Sales order total uses agencyPrice ONLY (markup = 0), free infants = 0d included in totalPax
 * - Zero Unicode Emoji, Zero external CDN, Zero Ops/VisualEditor imports
 */

import { formatPrice } from '../PortalData.js';

const DATE_TOKEN_RE = /\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g;
const VERSION_LABEL_RE = /\b(?:BÀ\s*NÀ|BA\s*NA|NGŨ\s*HÀNH\s*SƠN|NGU\s*HANH\s*SON|NÚI\s*THẦN\s*TÀI|NUI\s*THAN\s*TAI|CÙ\s*LAO\s*CHÀM|CU\s*LAO\s*CHAM|HUẾ|HUE|RỪNG\s*DỪA|RUNG\s*DUA)\s*\d{1,2}\.\d{1,2}\.\d{2,4}\b/giu;
const GLUED_AUDIENCE_RE = /\s*(?:[-–—|/·:]*\s*)?(?:Khách\s+Việt\s+Nam|Khách\s+Quốc\s+tế|Khách\s+Đà\s+Nẵng|Khách\s+nước\s+ngoài|Người\s+lớn|Trẻ\s+em|Có\s+buffet|Không\s+buffet)(?=$|[^\p{L}\p{N}_])[\s\S]*$/iu;

const EXPLICIT_FREE_VALUE_RE = /^(?:0\s*(?:đ|₫|vnđ|vnd)?|mi[ễe]n\s*ph[íi]|free|foc)$/iu;
const EXPLICIT_MISSING_VALUE_RE = /^(?:li[êe]n\s*h[ệe]|c[ầa]n\s*ki[ểe]m\s*gi[áa]|[-–—]+|n\/a|null|undefined|nan|tba|tbd|ch[ưu]a\s*c[óo]\s*gi[áa])$/iu;
const FREE_WORD_RE = /(?:^|[^\p{L}\p{N}_])mi[ễe]n\s*ph[íi](?=$|[^\p{L}\p{N}_])/iu;
const EXPLICIT_FREE_LABEL_RE = /(?:em\s*b[ée].*(?:d[ưu][ớo]i\s*1\s*m|mi[ễe]n\s*ph[íi])|tr[ẻe]\s*(?:em\s*)?d[ưu][ớo]i\s*1\s*m.*(?:mi[ễe]n\s*ph[íi]|li[êe]n\s*h[ệe])|\(\s*mi[ễe]n\s*ph[íi]\s*\)|(?:^|[^\p{L}\p{N}_])mi[ễe]n\s*ph[íi](?=$|[^\p{L}\p{N}_])|\bfree\b)/iu;
const PLACEHOLDER_PERIOD_RE = /^cập\s+nhật\s+từ\s+google\s+sheet$/iu;

function foldAscii(raw) {
  return String(raw || '')
    .normalize('NFC')
    .replace(/Đ/g, 'D')
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses a raw Landtour price value into 3 strict states:
 * - Positive number (> 0): { amount: <int>, isFree: false, isMissing: false }
 * - Explicit free (0, '0', '0đ', 'miễn phí', 'free', or { isFree: true }): { amount: 0, isFree: true, isMissing: false }
 * - Missing / empty / 'liên hệ' / null / undefined / NaN / date-only: { amount: null, isFree: false, isMissing: true }
 */
export function parseLandtourPriceValue(raw) {
  if (raw && typeof raw === 'object') {
    if (raw.isFree === true) {
      return { amount: 0, isFree: true, isMissing: false };
    }
    if (raw.amount !== undefined) {
      return parseLandtourPriceValue(raw.amount);
    }
    return { amount: null, isFree: false, isMissing: true };
  }

  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') {
    return { amount: null, isFree: false, isMissing: true };
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return { amount: null, isFree: false, isMissing: true };
    }
    if (raw === 0) {
      return { amount: 0, isFree: true, isMissing: false };
    }
    if (raw > 0) {
      return { amount: Math.round(raw), isFree: false, isMissing: false };
    }
    return { amount: null, isFree: false, isMissing: true };
  }

  if (typeof raw === 'string') {
    const s = raw.normalize('NFC').trim();
    if (!s) {
      return { amount: null, isFree: false, isMissing: true };
    }
    if (EXPLICIT_FREE_VALUE_RE.test(s)) {
      return { amount: 0, isFree: true, isMissing: false };
    }
    if (EXPLICIT_MISSING_VALUE_RE.test(s)) {
      return { amount: null, isFree: false, isMissing: true };
    }

    // Strip date tokens like 1.1.25 / 20.09.2026 / 20/09/2026 BEFORE reading numeric currency
    const noDates = s.replace(DATE_TOKEN_RE, ' ').replace(/\s+/g, ' ').trim();
    if (!noDates) {
      return { amount: null, isFree: false, isMissing: true };
    }
    if (EXPLICIT_FREE_VALUE_RE.test(noDates)) {
      return { amount: 0, isFree: true, isMissing: false };
    }
    if (EXPLICIT_MISSING_VALUE_RE.test(noDates)) {
      return { amount: null, isFree: false, isMissing: true };
    }

    // Match thousand-grouped currency (1.320.000 / 1,320,000đ) or plain >= 4-digit integer (1320000)
    const groupedMatch = noDates.match(/\b(\d{1,3}(?:[.,]\d{3})+)\b/);
    if (groupedMatch) {
      const n = Number(groupedMatch[1].replace(/[.,]/g, ''));
      if (Number.isFinite(n) && n > 0) {
        return { amount: Math.round(n), isFree: false, isMissing: false };
      }
    }

    const plainIntMatch = noDates.match(/\b(\d{4,9})\b/);
    if (plainIntMatch) {
      const n = Number(plainIntMatch[1]);
      if (Number.isFinite(n) && n > 0) {
        return { amount: Math.round(n), isFree: false, isMissing: false };
      }
    }

    // Pure numeric + optional currency suffix (e.g. "500đ", "100")
    const pureNumMatch = noDates.match(/^(\d{1,9})\s*(?:đ|₫|vnđ|vnd)?$/iu);
    if (pureNumMatch) {
      const n = Number(pureNumMatch[1]);
      if (n === 0) return { amount: 0, isFree: true, isMissing: false };
      if (Number.isFinite(n) && n > 0) {
        return { amount: Math.round(n), isFree: false, isMissing: false };
      }
    }
  }

  return { amount: null, isFree: false, isMissing: true };
}

/**
 * Returns true ONLY when a Landtour price row is explicitly free:
 * - row.isFree === true, OR
 * - retailPrice / agencyPrice / sellingPrice is numeric 0 / '0đ' / 'miễn phí' (with NO positive price > 0 on the row), OR
 * - row.label explicitly indicates infant under 1m / miễn phí (with NO positive price > 0 on the row).
 * NEVER misclassifies missing-price tours (e.g., Rung Dua with null prices & normal label) as free.
 */
export function isExplicitFreeLandtourPrice(row) {
  if (!row || typeof row !== 'object') return false;
  if (row.isFree === true) return true;
  if (row.isFree === false) return false;

  const retail = parseLandtourPriceValue(row.retailPrice);
  const agency = parseLandtourPriceValue(row.agencyPrice);
  const selling = row.sellingPrice !== undefined
    ? parseLandtourPriceValue(row.sellingPrice)
    : { amount: null, isFree: false, isMissing: true };

  const hasPositive = (
    (retail.amount !== null && retail.amount > 0)
    || (agency.amount !== null && agency.amount > 0)
    || (selling.amount !== null && selling.amount > 0)
  );
  if (hasPositive) return false;

  if (retail.isFree || agency.isFree || selling.isFree) {
    return true;
  }

  const label = String(row.label || row.item || row.name || '').normalize('NFC').trim();
  if (label && EXPLICIT_FREE_LABEL_RE.test(label)) {
    return true;
  }

  return false;
}

/**
 * Normalizes a single Landtour price row while strictly separating 0 (free) from null (missing).
 * Automatically rewrites legacy Ba Na label "Em bé dưới 1m (liên hệ)" -> "Em bé dưới 1m (miễn phí)".
 */
export function normalizeLandtourPriceRow(row) {
  const src = row && typeof row === 'object' ? row : {};
  const isFree = isExplicitFreeLandtourPrice(src);
  let label = String(src.label || src.item || src.name || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();

  if (isFree && label) {
    label = label
      .replace(/\(\s*li[êe]n\s*h[ệe]\s*\)/giu, '(miễn phí)')
      .replace(/\s*[-–—:]\s*li[êe]n\s*h[ệe]\s*$/giu, ' (miễn phí)')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const unit = String(src.unit || 'khách').normalize('NFC').trim() || 'khách';
  const condition = String(src.condition || '').normalize('NFC').replace(/\s+/g, ' ').trim();

  if (isFree) {
    return {
      label: label || 'Em bé dưới 1m (miễn phí)',
      ...(condition ? { condition } : {}),
      retailPrice: 0,
      agencyPrice: 0,
      isFree: true,
      unit
    };
  }

  const retail = parseLandtourPriceValue(src.retailPrice);
  const agency = parseLandtourPriceValue(src.agencyPrice);
  return {
    label: label || 'Tiêu chuẩn',
    ...(condition ? { condition } : {}),
    retailPrice: retail.amount !== null && retail.amount > 0 ? retail.amount : null,
    agencyPrice: agency.amount !== null && agency.amount > 0 ? agency.amount : null,
    isFree: false,
    unit
  };
}

/**
 * Formats a single Landtour price cell:
 * - Free (isFree === true or amount === 0 with isFree !== false) -> 'Miễn phí' (NEVER adds markup)
 * - Positive number -> formatPrice(amount + max(0, markup))
 * - Missing / null -> missingLabel ('Liên hệ')
 */
export function formatLandtourCellPrice(amount, { isFree, markup = 0, missingLabel = 'Liên hệ' } = {}) {
  if (isFree === true || (amount === 0 && isFree !== false)) {
    return 'Miễn phí';
  }
  if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0) {
    const safeMarkup = Math.max(0, Math.round(Number(markup) || 0));
    return formatPrice(Math.round(amount) + safeMarkup);
  }
  return missingLabel;
}

function cleanCanonicalTitleForDedupe(rawTitle) {
  let s = String(rawTitle || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  s = s.replace(GLUED_AUDIENCE_RE, '').trim();
  s = s.replace(VERSION_LABEL_RE, ' ').replace(DATE_TOKEN_RE, ' ').trim();
  let f = foldAscii(s);
  f = f
    .replace(/\bDA\s+NANG\b/g, 'DN')
    .replace(/\bBA\s+NA\s+HILLS?\b/g, 'BA NA')
    .replace(/\bSUOI\s+KHOANG(?:\s+NONG)?\s+(?:NUI\s+)?THAN\s+TAI\b/g, 'NUI THAN TAI')
    .replace(/\s+/g, ' ')
    .trim();
  return f;
}

function isBaNaCanonicalTitle(canonTitle) {
  return /\bBA\s+NA\b/.test(canonTitle);
}

function isLegacyDuplicateCandidate(item) {
  if (!item || typeof item !== 'object') return false;
  const sttNum = Number(item.stt ?? item.rowStt ?? item.sheetStt);
  if (Number.isFinite(sttNum) && sttNum === 23) return true;
  const shortDesc = String(item.shortDesc || '').normalize('NFC').trim().toLowerCase();
  const prices = Array.isArray(item.prices) ? item.prices : [];
  if (shortDesc === 'landtour' && prices.length <= 1) return true;
  const rawTitle = String(item.title || item.name || '').normalize('NFC');
  if (GLUED_AUDIENCE_RE.test(rawTitle)) return true;
  return false;
}

function scoreLandtourPrimaryCandidate(item) {
  if (!item || typeof item !== 'object') return -1000;
  let score = 0;
  const prices = Array.isArray(item.prices) ? item.prices : [];
  const validRows = prices.filter((r) => {
    if (!r || typeof r !== 'object') return false;
    const n = normalizeLandtourPriceRow(r);
    return n.isFree || (n.retailPrice !== null && n.retailPrice > 0) || (n.agencyPrice !== null && n.agencyPrice > 0);
  });
  if (validRows.length > 1) score += 100 + validRows.length * 12;
  else if (validRows.length === 1) score += 20;

  if (validRows.some((r) => isExplicitFreeLandtourPrice(r))) score += 25;

  const rawTitle = String(item.title || item.name || '').normalize('NFC').trim();
  if (rawTitle && !GLUED_AUDIENCE_RE.test(rawTitle)) score += 35;

  const vp = String(item.validPeriod || '').normalize('NFC').trim();
  if (vp && !PLACEHOLDER_PERIOD_RE.test(vp)) score += 20;
  if (item.validFrom || item.validTo) score += 10;

  const sttNum = Number(item.stt ?? item.rowStt ?? item.sheetStt);
  if (Number.isFinite(sttNum) && sttNum === 23) score -= 45;

  const shortDesc = String(item.shortDesc || '').normalize('NFC').trim();
  if (shortDesc.toLowerCase() === 'landtour' && validRows.length <= 1) score -= 25;
  else if (shortDesc) score += 8;

  if (item.docSource && typeof item.docSource === 'object') score += 10;
  if (String(item.coverUrl || '').trim()) score += 6;
  if (String(item.scheduleImageUrl || '').trim()) score += 6;
  if (String(item.id || '').trim() === 'lt-53e9fce8a4ed') score += 5;

  return score;
}

function mergeLandtourMetadata(primary, sibling) {
  if (!sibling || typeof sibling !== 'object') return primary;
  const out = { ...primary };

  const primaryVp = String(out.validPeriod || '').normalize('NFC').trim();
  const siblingVp = String(sibling.validPeriod || '').normalize('NFC').trim();
  if ((!primaryVp || PLACEHOLDER_PERIOD_RE.test(primaryVp)) && siblingVp && !PLACEHOLDER_PERIOD_RE.test(siblingVp)) {
    out.validPeriod = siblingVp;
  }

  for (const field of [
    'docSource',
    'docUrl',
    'sectionHint',
    'coverUrl',
    'scheduleImageUrl',
    'thumbnail',
    'validFrom',
    'validTo',
    'driveUrl',
    'includes',
    'childPolicy',
    'surcharges',
    'notes',
    'contentHtml'
  ]) {
    const cur = out[field];
    const alt = sibling[field];
    const curEmpty = cur === null || cur === undefined || cur === '' || (typeof cur === 'string' && !cur.trim());
    const altHas = alt !== null && alt !== undefined && alt !== '' && (typeof alt !== 'string' || Boolean(alt.trim()));
    if (curEmpty && altHas) {
      out[field] = alt;
    }
  }

  if ((!Array.isArray(out.itineraryImages) || !out.itineraryImages.length) && Array.isArray(sibling.itineraryImages) && sibling.itineraryImages.length) {
    out.itineraryImages = [...sibling.itineraryImages];
  }

  return out;
}

/**
 * Composite-key duplicate filter:
 * - Removes legacy duplicate STT 23 / simple Ba Na rows when a primary Ba Na record exists,
 *   AND deduplicates exact same-ID duplicates.
 * - Preserves metadata (docSource, coverUrl, scheduleImageUrl, validPeriod, validFrom, validTo, etc.)
 *   by merging missing fields from dropped duplicates into the primary record.
 * - NEVER deletes a unique tour (even if its stt === 23) and NEVER deletes the sole record of a tour.
 */
export function filterDuplicateLandtourRows(list) {
  if (!Array.isArray(list) || !list.length) return [];

  const groups = [];
  const byId = new Map();
  const byBaNaDest = new Map();
  const byCanonDup = new Map();

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id || '').trim();
    const canonTitle = cleanCanonicalTitleForDedupe(raw.title || raw.name || '');
    const destKey = foldAscii(raw.destination || raw.regionLabel || '');
    const canonKey = canonTitle ? `${destKey}|${canonTitle}` : '';
    const isBaNa = isBaNaCanonicalTitle(canonTitle);

    let targetGroup = null;
    if (id && byId.has(id)) {
      targetGroup = byId.get(id);
    } else if (isBaNa && byBaNaDest.has(destKey)) {
      const existing = byBaNaDest.get(destKey);
      // Merge Ba Na siblings when either record is a duplicate legacy candidate (stt 23 / simple 1-row / 'Landtour')
      if (isLegacyDuplicateCandidate(raw) || existing.items.some(isLegacyDuplicateCandidate)) {
        targetGroup = existing;
      }
    } else if (canonKey && byCanonDup.has(canonKey)) {
      const existing = byCanonDup.get(canonKey);
      if (isLegacyDuplicateCandidate(raw) || existing.items.some(isLegacyDuplicateCandidate)) {
        targetGroup = existing;
      }
    }

    if (targetGroup) {
      targetGroup.items.push(raw);
      if (id && !byId.has(id)) byId.set(id, targetGroup);
    } else {
      const grp = { items: [raw] };
      groups.push(grp);
      if (id) byId.set(id, grp);
      if (isBaNa && !byBaNaDest.has(destKey)) byBaNaDest.set(destKey, grp);
      if (canonKey && !byCanonDup.has(canonKey)) byCanonDup.set(canonKey, grp);
    }
  }

  return groups.map((grp) => {
    if (grp.items.length === 1) return grp.items[0];
    const ranked = [...grp.items].sort((a, b) => scoreLandtourPrimaryCandidate(b) - scoreLandtourPrimaryCandidate(a));
    let winner = { ...ranked[0] };
    for (let i = 1; i < ranked.length; i++) {
      winner = mergeLandtourMetadata(winner, ranked[i]);
    }
    return winner;
  });
}

function classifyRowMetadata(row, idx) {
  const norm = normalizeLandtourPriceRow(row);
  const f = foldAscii(norm.label);

  const isIntl = /\b(?:QUOC\s+TE|NUOC\s+NGOAI|INBOUND|FOREIGN|FOREIGNER|QT)\b/.test(f);
  const isVn = !isIntl && /\b(?:VIET\s+NAM|NOI\s+DIA|VN|DOMESTIC|NGUOI\s+DA\s+NANG|KHACH\s+DA\s+NANG)\b/.test(f);

  const isPickupPort = /\b(?:DON\s+(?:TAI\s+)?(?:CANG|BEN\s+TAU|CUA\s+DAI)|TAI\s+(?:CANG|BEN\s+TAU|CUA\s+DAI))\b/.test(f);
  const isPickupHoiAn = !isPickupPort && /\b(?:DON\s+(?:TAI\s+)?(?:HOI\s+AN|HA)|TU\s+(?:HOI\s+AN|HA))\b/.test(f);
  const isPickupDn = !isPickupPort && !isPickupHoiAn && /\b(?:DON\s+(?:TAI\s+)?(?:DA\s+NANG|DN|TRUNG\s+TAM)|TU\s+(?:DA\s+NANG|DN))\b/.test(f);

  let pickupKey = '';
  let pickupLabel = '';
  if (isPickupDn) { pickupKey = 'pickup_dn'; pickupLabel = 'Đón tại Đà Nẵng'; }
  else if (isPickupPort) { pickupKey = 'pickup_port'; pickupLabel = 'Đón tại cảng'; }
  else if (isPickupHoiAn) { pickupKey = 'pickup_ha'; pickupLabel = 'Đón tại Hội An'; }
  else {
    const genericPickup = norm.label.match(/(?:đón\s+(?:tại|ở)\s+[^(\-–—|,/]+)/iu);
    if (genericPickup) {
      const cleanP = genericPickup[0].replace(/\s+/g, ' ').trim();
      pickupKey = 'pickup_' + foldAscii(cleanP).replace(/\s+/g, '_').toLowerCase();
      pickupLabel = cleanP.charAt(0).toUpperCase() + cleanP.slice(1);
    }
  }

  const isNoBuffet = /\b(?:KHONG\s+(?:AN\s+)?BUFFET|KO\s+BUFFET|CHUA\s+BUFFET|NO\s+BUFFET|KHONG\s+AN\s+TRUA)\b/.test(f);
  const isWithBuffet = !isNoBuffet && /\b(?:CO\s+(?:AN\s+)?BUFFET|BUFFET|AN\s+TRUA)\b/.test(f);
  const buffetKey = isNoBuffet ? 'no_buffet' : (isWithBuffet ? 'with_buffet' : '');

  const fForAge = f.replace(/\bQUOC\s+TE\b/g, 'INTERNATIONAL');
  const isInfant = norm.isFree || /\b(?:EM\s+BE|DUOI\s+1\s*M|TRE\s+NHO|INFANT)\b/.test(fForAge);
  const isChild = !isInfant && /\b(?:TRE\s+EM|TE|1\s*M\s*1\s*M\s*4|1\s*1\s*4\s*M|1M\s*1M4|CHILD)\b/.test(fForAge);
  const isSenior = !isInfant && !isChild && /\b(?:NGUOI\s+CAO\s+TUOI|NGUOI\s+LON\s+TUOI|NCT|SENIOR)\b/.test(fForAge);
  const isAdult = !isInfant && !isChild && !isSenior && (/\b(?:NGUOI\s+LON|NL|ADULT)\b/.test(fForAge) || isVn || isIntl);

  let role = 'general';
  if (isInfant) role = 'infant';
  else if (isChild) role = 'child';
  else if (isSenior) role = 'senior';
  else if (isAdult) role = 'adult';

  const hasPrice = norm.isFree
    || (norm.retailPrice !== null && norm.retailPrice > 0)
    || (norm.agencyPrice !== null && norm.agencyPrice > 0);

  return {
    idx,
    norm,
    f,
    hasPrice,
    nationalityKey: isIntl ? 'intl' : (isVn ? 'vn' : ''),
    pickupKey,
    pickupLabel,
    buffetKey,
    role
  };
}

function buildFriendlyCounterLabels(meta, axisKind) {
  const srcLabel = meta.norm.label;
  if (meta.role === 'infant' || meta.norm.isFree) {
    const base = FREE_WORD_RE.test(srcLabel)
      ? srcLabel
      : `${srcLabel} (Miễn phí)`;
    return { label: base, mixedLabel: base };
  }

  if (axisKind === 'nationality') {
    const natShort = meta.nationalityKey === 'intl' ? 'Quốc tế' : (meta.nationalityKey === 'vn' ? 'VN' : '');
    const buffetTag = meta.buffetKey === 'with_buffet'
      ? ' (Có Buffet)'
      : (meta.buffetKey === 'no_buffet' ? ' (Không Buffet)' : '');

    if (meta.role === 'child') {
      const heightTag = /1\s*m?\s*[-–]\s*1[.,]?4\s*m?/iu.test(srcLabel) ? ' (1–1,4m)' : '';
      return {
        label: `Trẻ em${heightTag}${buffetTag}`,
        mixedLabel: natShort ? `Trẻ em ${natShort}${heightTag}${buffetTag}` : `Trẻ em${heightTag}${buffetTag}`
      };
    }
    if (meta.role === 'adult') {
      if (meta.buffetKey) {
        return {
          label: `Người lớn${buffetTag}`,
          mixedLabel: natShort ? `Người lớn ${natShort}${buffetTag}` : srcLabel
        };
      }
      return {
        label: 'Người lớn',
        mixedLabel: natShort ? `Người lớn ${natShort}` : 'Người lớn'
      };
    }
    if (meta.role === 'senior') {
      return {
        label: srcLabel,
        mixedLabel: natShort && !foldAscii(srcLabel).includes(foldAscii(natShort)) ? `${srcLabel} ${natShort}` : srcLabel
      };
    }
    return { label: srcLabel, mixedLabel: srcLabel };
  }

  if (axisKind === 'pickup') {
    if (meta.role === 'child') return { label: 'Trẻ em', mixedLabel: srcLabel };
    if (meta.role === 'adult') return { label: 'Người lớn', mixedLabel: srcLabel };
    if (meta.role === 'senior') return { label: srcLabel, mixedLabel: srcLabel };
    return { label: 'Số khách', mixedLabel: srcLabel };
  }

  if (axisKind === 'custom_option') {
    if (meta.role === 'child') return { label: 'Trẻ em', mixedLabel: srcLabel };
    if (meta.role === 'adult') return { label: 'Người lớn', mixedLabel: srcLabel };
    return { label: srcLabel, mixedLabel: srcLabel };
  }

  return { label: srcLabel, mixedLabel: srcLabel };
}

function makeCounterDef(meta, { key, variantKey, sharedAcrossVariants, axisKind, forceSingleLabel = false }) {
  const friendly = buildFriendlyCounterLabels(meta, axisKind);
  const label = forceSingleLabel ? 'Số khách' : friendly.label;
  const mixedLabel = forceSingleLabel ? (meta.norm.label || 'Số khách') : friendly.mixedLabel;
  return {
    key,
    label,
    mixedLabel,
    sourceLabel: meta.norm.label,
    role: meta.role,
    variantKey,
    sharedAcrossVariants: Boolean(sharedAcrossVariants),
    retailPrice: meta.norm.retailPrice,
    agencyPrice: meta.norm.agencyPrice,
    isFree: meta.norm.isFree,
    unit: meta.norm.unit,
    defaultQty: 0
  };
}

function assignDefaultQuantities(counters) {
  if (!counters.length) return counters;
  const primaryIdx = counters.findIndex((c) => !c.isFree && (c.role === 'adult' || c.role === 'general'));
  const targetIdx = primaryIdx >= 0 ? primaryIdx : 0;
  return counters.map((c, idx) => ({
    ...c,
    defaultQty: idx === targetIdx && !c.isFree ? 2 : 0
  }));
}

/**
 * Orthogonal 2-Axis Landtour Price Schema Detector (variantAxis x paxCounters):
 * - Builds strictly from real numeric or explicitly free rows in `tour.prices` (NEVER infers % from text notes/childPolicy).
 * - Automatically adapts to future rows added on Google Sheet (e.g. Người cao tuổi) without code edits.
 */
export function detectLandtourPriceSchema(tour) {
  const rawPrices = Array.isArray(tour?.prices) ? tour.prices : [];
  const classified = rawPrices.map((r, idx) => classifyRowMetadata(r, idx));
  const normalizedPrices = classified.map((c) => c.norm);
  const realRows = classified.filter((c) => c.hasPrice);

  if (!realRows.length) {
    const fallbackCounter = {
      key: 'default_0',
      label: 'Số khách',
      mixedLabel: 'Số khách',
      sourceLabel: normalizedPrices[0]?.label || 'Tiêu chuẩn (Sales báo giá)',
      role: 'general',
      variantKey: 'default',
      sharedAcrossVariants: false,
      retailPrice: null,
      agencyPrice: null,
      isFree: false,
      unit: normalizedPrices[0]?.unit || 'khách',
      defaultQty: 2
    };
    const countersByVariant = { default: [fallbackCounter] };
    return {
      hasNumericPrices: false,
      isSinglePrice: true,
      variantAxis: { kind: 'none', label: '', options: [], allowMixedSplit: false },
      defaultVariantKey: 'default',
      paxCounters: [fallbackCounter],
      countersByVariant,
      mixedCounters: [fallbackCounter],
      normalizedPrices,
      getCountersForVariant: () => [fallbackCounter]
    };
  }

  // Detect Axis 1: variantAxis
  const hasVn = realRows.some((r) => r.nationalityKey === 'vn');
  const hasIntl = realRows.some((r) => r.nationalityKey === 'intl');

  const pickupMap = new Map();
  for (const r of realRows) {
    if (r.pickupKey && !pickupMap.has(r.pickupKey)) {
      pickupMap.set(r.pickupKey, r.pickupLabel);
    }
  }

  const hasWithBuffet = realRows.some((r) => r.buffetKey === 'with_buffet');
  const hasNoBuffet = realRows.some((r) => r.buffetKey === 'no_buffet');

  let variantAxis = { kind: 'none', label: '', options: [], allowMixedSplit: false };
  let pickupAxis = { kind: 'none', label: '', options: [] };
  const countersByVariant = {};
  const countersByPickupAndVariant = {};
  const mixedCounters = [];

  if (hasVn && hasIntl && pickupMap.size >= 2) {
    // Dual-axis tour (e.g. Cù Lao Chàm on LANDTOUR ĐÀ NẴNG – CHUẨN MỚI: 2 pickup points × VN/Intl × age tiers)
    const pickupOptions = [...pickupMap.entries()].map(([key, label]) => ({ key, label }));
    pickupAxis = {
      kind: 'pickup',
      label: 'Điểm đón tính giá',
      options: pickupOptions
    };
    variantAxis = {
      kind: 'nationality',
      label: 'Nhóm khách',
      options: [
        { key: 'vn', label: 'Khách Việt Nam' },
        { key: 'intl', label: 'Khách Quốc tế' }
      ],
      allowMixedSplit: true
    };
    const sharedGlobalRows = realRows.filter((r) => !r.nationalityKey && !r.pickupKey);
    const sharedGlobalDefs = sharedGlobalRows.map((r, i) => makeCounterDef(r, {
      key: `shared_${r.role}_${i}`,
      variantKey: 'shared',
      sharedAcrossVariants: true,
      axisKind: 'nationality'
    }));

    for (const pOpt of pickupOptions) {
      const pRows = realRows.filter((r) => r.pickupKey === pOpt.key);
      const vnRows = pRows.filter((r) => r.nationalityKey === 'vn');
      const intlRows = pRows.filter((r) => r.nationalityKey === 'intl');
      const pShared = pRows.filter((r) => !r.nationalityKey);

      const pSharedDefs = [
        ...pShared.map((r, i) => makeCounterDef(r, {
          key: `${pOpt.key}_shared_${r.role}_${i}`,
          variantKey: 'shared',
          sharedAcrossVariants: true,
          axisKind: 'nationality'
        })),
        ...sharedGlobalDefs
      ];
      const vnDefs = vnRows.map((r, i) => makeCounterDef(r, {
        key: `${pOpt.key}_vn_${r.role}_${i}`,
        variantKey: 'vn',
        sharedAcrossVariants: false,
        axisKind: 'nationality'
      }));
      const intlDefs = intlRows.map((r, i) => makeCounterDef(r, {
        key: `${pOpt.key}_intl_${r.role}_${i}`,
        variantKey: 'intl',
        sharedAcrossVariants: false,
        axisKind: 'nationality'
      }));
      countersByPickupAndVariant[pOpt.key] = {
        vn: assignDefaultQuantities([...vnDefs, ...pSharedDefs]),
        intl: assignDefaultQuantities([...intlDefs, ...pSharedDefs]),
        mixed: assignDefaultQuantities([...vnDefs, ...intlDefs, ...pSharedDefs])
      };
    }

    const firstPickup = pickupOptions[0].key;
    countersByVariant.vn = countersByPickupAndVariant[firstPickup].vn;
    countersByVariant.intl = countersByPickupAndVariant[firstPickup].intl;
    mixedCounters.push(...countersByPickupAndVariant[firstPickup].mixed);
  } else if (hasVn && hasIntl) {
    variantAxis = {
      kind: 'nationality',
      label: 'Nhóm khách',
      options: [
        { key: 'vn', label: 'Khách Việt Nam' },
        { key: 'intl', label: 'Khách Quốc tế' }
      ],
      allowMixedSplit: true
    };
    const vnRows = realRows.filter((r) => r.nationalityKey === 'vn');
    const intlRows = realRows.filter((r) => r.nationalityKey === 'intl');
    const sharedRows = realRows.filter((r) => !r.nationalityKey);

    const sharedDefs = sharedRows.map((r, i) => makeCounterDef(r, {
      key: `shared_${r.role}_${i}`,
      variantKey: 'shared',
      sharedAcrossVariants: true,
      axisKind: 'nationality'
    }));

    const vnDefs = vnRows.map((r, i) => makeCounterDef(r, {
      key: `vn_${r.role}_${i}`,
      variantKey: 'vn',
      sharedAcrossVariants: false,
      axisKind: 'nationality'
    }));
    const intlDefs = intlRows.map((r, i) => makeCounterDef(r, {
      key: `intl_${r.role}_${i}`,
      variantKey: 'intl',
      sharedAcrossVariants: false,
      axisKind: 'nationality'
    }));

    countersByVariant.vn = assignDefaultQuantities([...vnDefs, ...sharedDefs]);
    countersByVariant.intl = assignDefaultQuantities([...intlDefs, ...sharedDefs]);
    mixedCounters.push(...assignDefaultQuantities([...vnDefs, ...intlDefs, ...sharedDefs]));
  } else if (pickupMap.size >= 2) {
    const options = [...pickupMap.entries()].map(([key, label]) => ({ key, label }));
    variantAxis = {
      kind: 'pickup',
      label: 'Điểm đón tính giá',
      options,
      allowMixedSplit: false
    };
    const sharedRows = realRows.filter((r) => !r.pickupKey);
    const sharedDefs = sharedRows.map((r, i) => makeCounterDef(r, {
      key: `shared_${r.role}_${i}`,
      variantKey: 'shared',
      sharedAcrossVariants: true,
      axisKind: 'pickup'
    }));

    for (const opt of options) {
      const optRows = realRows.filter((r) => r.pickupKey === opt.key);
      const singleForOpt = optRows.length === 1 && sharedDefs.length === 0;
      const optDefs = optRows.map((r, i) => makeCounterDef(r, {
        key: `${opt.key}_${r.role}_${i}`,
        variantKey: opt.key,
        sharedAcrossVariants: false,
        axisKind: 'pickup',
        forceSingleLabel: singleForOpt
      }));
      countersByVariant[opt.key] = assignDefaultQuantities([...optDefs, ...sharedDefs]);
    }
    mixedCounters.push(...(countersByVariant[options[0].key] || []));
  } else if (hasWithBuffet && hasNoBuffet) {
    const options = [
      { key: 'with_buffet', label: 'Có Buffet' },
      { key: 'no_buffet', label: 'Không Buffet' }
    ];
    variantAxis = {
      kind: 'custom_option',
      label: 'Tùy chọn gói',
      options,
      allowMixedSplit: false
    };
    const sharedRows = realRows.filter((r) => !r.buffetKey);
    const sharedDefs = sharedRows.map((r, i) => makeCounterDef(r, {
      key: `shared_${r.role}_${i}`,
      variantKey: 'shared',
      sharedAcrossVariants: true,
      axisKind: 'custom_option'
    }));

    for (const opt of options) {
      const optRows = realRows.filter((r) => r.buffetKey === opt.key);
      const singleForOpt = optRows.length === 1 && sharedDefs.length === 0;
      const optDefs = optRows.map((r, i) => makeCounterDef(r, {
        key: `${opt.key}_${r.role}_${i}`,
        variantKey: opt.key,
        sharedAcrossVariants: false,
        axisKind: 'custom_option',
        forceSingleLabel: singleForOpt
      }));
      countersByVariant[opt.key] = assignDefaultQuantities([...optDefs, ...sharedDefs]);
    }
    mixedCounters.push(...(countersByVariant[options[0].key] || []));
  } else {
    const isSingle = realRows.length === 1;
    const defs = realRows.map((r, i) => makeCounterDef(r, {
      key: `row_${r.role}_${i}`,
      variantKey: 'default',
      sharedAcrossVariants: false,
      axisKind: 'none',
      forceSingleLabel: isSingle
    }));
    countersByVariant.default = assignDefaultQuantities(defs);
    mixedCounters.push(...countersByVariant.default);
  }

  const defaultVariantKey = variantAxis.options.length ? variantAxis.options[0].key : 'default';
  const defaultPickupKey = pickupAxis.options.length ? pickupAxis.options[0].key : '';
  const defaultCounters = countersByVariant[defaultVariantKey] || [];
  const isSinglePrice = variantAxis.kind === 'none' && pickupAxis.kind === 'none' && defaultCounters.length === 1;

  return {
    hasNumericPrices: true,
    isSinglePrice,
    variantAxis,
    pickupAxis,
    defaultVariantKey,
    defaultPickupKey,
    paxCounters: defaultCounters,
    countersByVariant,
    countersByPickupAndVariant,
    mixedCounters,
    normalizedPrices,
    getCountersForVariant(variantKey, mixedMode = false, pickupKey = '') {
      if (pickupAxis.kind === 'pickup') {
        const effPickup = (pickupKey && countersByPickupAndVariant[pickupKey])
          ? pickupKey
          : defaultPickupKey;
        const bucket = countersByPickupAndVariant[effPickup];
        if (bucket) {
          if (mixedMode && variantAxis.allowMixedSplit) return bucket.mixed;
          return bucket[variantKey] || bucket.vn || defaultCounters;
        }
      }
      if (mixedMode && variantAxis.allowMixedSplit) {
        return mixedCounters;
      }
      return countersByVariant[variantKey] || defaultCounters;
    }
  };
}

/**
 * Computes Landtour order totals under locked Rule [5.2 A]:
 * - ctvNetTotal: ALWAYS sum(qty * agencyPrice), free rows = 0, NEVER adds markup.
 * - customerQuoteTotal: sum(qty * (isFree ? 0 : retailPrice + max(0, markup))), NEVER adds markup to free rows.
 * - totalPax: total headcount INCLUDING free infants (e.g., 2 NL + 1 TE + 1 EB = 4).
 * - breakdownLines: concise human-readable breakdown for every row with qty > 0.
 */
export function computeLandtourOrderTotals({ selections = [], markup = 0 } = {}) {
  const safeMarkup = Math.max(0, Math.round(Number(markup) || 0));
  const list = Array.isArray(selections) ? selections : [];

  let ctvNetAcc = 0;
  let customerAcc = 0;
  let totalPax = 0;
  let hasPriced = false;
  let hasUnpriced = false;
  const breakdownLines = [];
  const breakdownItems = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const qty = Math.max(0, Math.floor(Number(item.qty || 0)));
    if (qty <= 0) continue;

    totalPax += qty;
    const isFree = isExplicitFreeLandtourPrice(item);
    const agencyParsed = parseLandtourPriceValue(item.agencyPrice);
    const retailParsed = parseLandtourPriceValue(item.retailPrice);
    const rawLbl = String(item.displayLabel || item.label || item.sourceLabel || 'Khách')
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim();

    if (isFree) {
      hasPriced = true;
      const cleanFreeLbl = FREE_WORD_RE.test(rawLbl)
        ? rawLbl.replace(/\(\s*li[êe]n\s*h[ệe]\s*\)/giu, '(Miễn phí)')
        : `${rawLbl} (Miễn phí)`;
      breakdownLines.push(`${qty} ${cleanFreeLbl}`);
      breakdownItems.push({
        label: cleanFreeLbl,
        qty,
        isFree: true,
        unitAgencyPrice: 0,
        lineAgencyTotal: 0,
        unitCustomerPrice: 0,
        lineCustomerTotal: 0
      });
      continue;
    }

    const effAgency = (agencyParsed.amount !== null && agencyParsed.amount > 0)
      ? agencyParsed.amount
      : ((retailParsed.amount !== null && retailParsed.amount > 0) ? retailParsed.amount : null);
    const effRetailBase = (retailParsed.amount !== null && retailParsed.amount > 0)
      ? retailParsed.amount
      : effAgency;

    if (effAgency !== null) {
      hasPriced = true;
      const lineAgencyTotal = qty * effAgency;
      const unitCustomerPrice = effRetailBase !== null ? effRetailBase + safeMarkup : effAgency + safeMarkup;
      const lineCustomerTotal = qty * unitCustomerPrice;
      ctvNetAcc += lineAgencyTotal;
      customerAcc += lineCustomerTotal;
      breakdownLines.push(`${qty} ${rawLbl}`);
      breakdownItems.push({
        label: rawLbl,
        qty,
        isFree: false,
        unitAgencyPrice: effAgency,
        lineAgencyTotal,
        unitCustomerPrice,
        lineCustomerTotal
      });
    } else {
      hasUnpriced = true;
      breakdownLines.push(`${qty} ${rawLbl}`);
      breakdownItems.push({
        label: rawLbl,
        qty,
        isFree: false,
        unitAgencyPrice: null,
        lineAgencyTotal: null,
        unitCustomerPrice: null,
        lineCustomerTotal: null
      });
    }
  }

  const canTotal = totalPax > 0 && hasPriced && !hasUnpriced;

  return {
    ctvNetTotal: canTotal ? ctvNetAcc : null,
    customerQuoteTotal: canTotal ? customerAcc : null,
    markupAppliedToCtv: 0,
    markupPerPax: safeMarkup,
    totalPax,
    breakdownLines,
    breakdownItems,
    hasUnpricedSelection: hasUnpriced
  };
}

/**
 * v6.10.6 (T25-M06 [6.1]) — Canonical 7 Landtours on File Chuẩn tab
 * 'LANDTOUR ĐÀ NẴNG – CHUẨN MỚI' (gid=878309545, 7 tours / 40 numeric price rows / 80 prices).
 */
export const CANONICAL_LANDTOUR_DN_TAB_NAME = 'LANDTOUR ĐÀ NẴNG – CHUẨN MỚI';
export const CANONICAL_LANDTOUR_DN_TAB_GID = 878309545;
export const LEGACY_LANDTOUR_DN_TAB_GID = 414894054;

export const CANONICAL_LANDTOUR_DN_7_TOURS = Object.freeze([
  Object.freeze({
    id: 'lt-53e9fce8a4ed',
    canonicalTitle: 'ĐÀ NẴNG – BÀ NÀ HILLS',
    expectedRows: 5,
    freeInfantCondition: 'Dưới 1m',
    freeInfantIsZero: true
  }),
  Object.freeze({
    id: 'lt-edd626bd7a73',
    canonicalTitle: 'ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN',
    expectedRows: 4,
    freeInfantCondition: '1–4 tuổi',
    freeInfantIsZero: true
  }),
  Object.freeze({
    id: 'lt-db1b04d7c908',
    canonicalTitle: 'ĐÀ NẴNG – SUỐI KHOÁNG THẦN TÀI',
    expectedRows: 5,
    freeInfantCondition: 'Dưới 1m',
    freeInfantIsZero: true
  }),
  Object.freeze({
    id: 'lt-95c77a8b5d80',
    canonicalTitle: 'ĐÀ NẴNG – CÙ LAO CHÀM',
    expectedRows: 12,
    freeInfantCondition: 'Dưới 1 tuổi',
    freeInfantIsZero: true
  }),
  Object.freeze({
    id: 'lt-c323a92b6ee2',
    canonicalTitle: 'ĐÀ NẴNG – HUẾ',
    expectedRows: 4,
    freeInfantCondition: '1–4 tuổi',
    freeInfantIsZero: true
  }),
  Object.freeze({
    id: 'lt-73ed46823fd7',
    canonicalTitle: 'LINH ỨNG – NGŨ HÀNH SƠN – HỘI AN',
    expectedRows: 4,
    freeInfantCondition: '1–4 tuổi',
    freeInfantIsZero: true
  }),
  Object.freeze({
    id: 'lt-59259559f13a',
    canonicalTitle: 'NGŨ HÀNH SƠN – RỪNG DỪA – HỘI AN',
    expectedRows: 6,
    freeInfantCondition: 'Dưới 1 tuổi',
    freeInfantIsZero: true
  })
]);

export function isValidLandtourItineraryImageUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return false;
  return /^https:\/\/[^\s"'<>]+$/i.test(s);
}

export function detectLandtourFreeInfantPolicy(tour) {
  const id = String(tour?.id || '').trim();
  const byId = CANONICAL_LANDTOUR_DN_7_TOURS.find((t) => t.id === id);
  if (byId) {
    return {
      hasFreeInfant: byId.freeInfantIsZero === true,
      condition: byId.freeInfantCondition,
      label: `Em bé (${byId.freeInfantCondition})`
    };
  }
  const titleFold = foldAscii(tour?.title || tour?.name || '');
  if (/\bBA\s+NA\b|\bTHAN\s+TAI\b/.test(titleFold)) {
    return { hasFreeInfant: true, condition: 'Dưới 1m', label: 'Em bé (Dưới 1m)' };
  }
  if (/\bCU\s+LAO\s+CHAM\b|\bRUNG\s+DUA\b/.test(titleFold)) {
    return { hasFreeInfant: true, condition: 'Dưới 1 tuổi', label: 'Em bé (Dưới 1 tuổi)' };
  }
  if (/\bNGU\s+HANH\s+SON\b|\bHOI\s+AN\b|\bHUE\b|\bLINH\s+UNG\b/.test(titleFold)) {
    return { hasFreeInfant: true, condition: '1–4 tuổi', label: 'Em bé (1–4 tuổi)' };
  }
  return { hasFreeInfant: false, condition: '', label: 'Em bé' };
}

/* ============================================================================
 * v6.10.9 (Thẻ 26 #4 / T26-M04 — Wave 0 Canonical 3-Block Landtour Normalizer)
 * - Strictly separates Bao gồm (includes) | Không bao gồm (excludes) | Ghi chú & lưu ý (notes)
 * - Hides unconfirmed placeholder lines (4.1 A) without moving lines across sections (4.2 A)
 * - Never duplicates notes into childPolicy / surcharges for LANDTOUR_DN_CHUAN_MOI (gid=878309545)
 * ============================================================================ */

const UNCONFIRMED_LANDTOUR_PLACEHOLDER_RE = /^(?:ch[ưu]a\s*x[áa]c\s*nh[ậa]n\s*danh\s*s[áa]ch\s*ri[êe]ng(?:\s*c[ủu]a\s*ch[ưu][ơo]ng\s*tr[ìi]nh)?|ch[ưu]a\s*x[áa]c\s*nh[ậa]n|đang\s*c[ậa]p\s*nh[ậa]t)$/iu;
const LANDTOUR_PICKUP_SURCHARGE_RE = /^ph[ụu]\s*thu\s*đ[óo]n\s*ti[ễe]n\b/iu;

export function isLandtourPickupSurchargeLine(line) {
  const clean = stripLandtourBulletPrefix(line);
  if (!clean) return false;
  return LANDTOUR_PICKUP_SURCHARGE_RE.test(clean);
}

function stripLandtourBulletPrefix(rawLine) {
  return String(rawLine || '')
    .normalize('NFC')
    .replace(/^\s*(?:[\u2022\u25AA\u25CF\u25E6\u2023\u2219]+|[-–—*]+|\+)\s*/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitCleanLandtourBlockLines(rawVal) {
  const joined = Array.isArray(rawVal) ? rawVal.join('\n') : String(rawVal || '');
  if (!joined.trim()) return [];
  const out = [];
  const seen = new Set();
  for (const rawLine of joined.split(/\r?\n/)) {
    // Also split inline bullet-delimited items ("A • B • C") onto separate lines so Web mirrors Sheet line breaks cleanly
    const bulletParts = String(rawLine || '').split(/\s+[\u2022\u25AA\u25CF]\s+/u);
    for (const part of bulletParts) {
      const clean = stripLandtourBulletPrefix(part);
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

/**
 * True when a Landtour bullet line is an unconfirmed placeholder from the canonical Sheet
 * (e.g. "Chưa xác nhận danh sách riêng của chương trình" on Ngũ Hành Sơn – Hội An).
 */
export function isUnconfirmedLandtourPlaceholder(line) {
  const clean = stripLandtourBulletPrefix(line);
  if (!clean) return true;
  return UNCONFIRMED_LANDTOUR_PLACEHOLDER_RE.test(clean);
}

/**
 * Normalizes the 3 independent policy blocks for a Landtour record:
 * - For canonical LANDTOUR_DN_CHUAN_MOI (gid=878309545): returns ONLY 3 independent arrays
 *   (includes | excludes | notes), hides unconfirmed placeholders in excludes, keeps lines
 *   verbatim in their original Sheet section, and clears duplicated childPolicy / surcharges.
 * - For non-canonical legacy tours: preserves includes, excludes, childPolicy, surcharges, notes.
 */
export function normalizeCanonicalLandtourBlocks(lt) {
  const rec = lt && typeof lt === 'object' ? lt : {};
  const isCanonicalSource = Boolean(
    rec.canonicalSource === 'LANDTOUR_DN_CHUAN_MOI'
    || String(rec.sourceGid || '') === String(CANONICAL_LANDTOUR_DN_TAB_GID)
  );
  const includes = splitCleanLandtourBlockLines(rec.includes);
  const rawExcludes = splitCleanLandtourBlockLines(rec.excludes)
    .filter((ln) => !isUnconfirmedLandtourPlaceholder(ln));
  const excludes = [];
  const movedPickupSurcharges = [];
  for (const ln of rawExcludes) {
    // T27-M04 [4.1 A]: Separate pickup surcharge line accidentally placed at end of KHÔNG BAO GỒM (Rừng Dừa A118) into Ghi chú & lưu ý
    if (isLandtourPickupSurchargeLine(ln)) {
      movedPickupSurcharges.push(ln);
    } else {
      excludes.push(ln);
    }
  }
  const notes = splitCleanLandtourBlockLines([
    ...splitCleanLandtourBlockLines(rec.notes),
    ...movedPickupSurcharges
  ]);

  if (isCanonicalSource) {
    return {
      isCanonicalSource: true,
      includes,
      excludes,
      notes,
      childPolicy: [],
      surcharges: []
    };
  }

  return {
    isCanonicalSource: false,
    includes,
    excludes,
    notes,
    childPolicy: splitCleanLandtourBlockLines(rec.childPolicy),
    surcharges: splitCleanLandtourBlockLines(rec.surcharges)
  };
}
