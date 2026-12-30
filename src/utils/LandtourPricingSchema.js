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
export function computeLandtourOrderTotals({
  selections = [],
  markup = 0,
  useDate = '',
  tour = null,
  tetSurchargeAlreadyApplied = false
} = {}) {
  const safeMarkup = Math.max(0, Math.round(Number(markup) || 0));
  const list = Array.isArray(selections) ? selections : [];

  let ctvNetAcc = 0;
  let customerAcc = 0;
  let totalPax = 0;
  let paidPaxCount = 0;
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

    paidPaxCount += qty;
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
  const tetEval = (useDate || tour)
    ? evaluateLandtourDateAndTetPricing({
        tour,
        useDate,
        selections: list,
        paidPaxCount,
        baseTotalVnd: canTotal ? ctvNetAcc : null,
        tetSurchargeAlreadyApplied
      })
    : null;

  const isBlocked = Boolean(tetEval && tetEval.blocked);
  const tetDelta = (tetEval && tetEval.isTetSurcharge && canTotal && !isBlocked)
    ? tetEval.tetSurchargeAppliedDeltaVnd
    : 0;
  const finalCtvNet = (!isBlocked && canTotal) ? (ctvNetAcc + tetDelta) : null;
  const finalCustomerQuote = (!isBlocked && canTotal) ? (customerAcc + tetDelta) : null;

  return {
    ctvNetTotal: finalCtvNet,
    customerQuoteTotal: finalCustomerQuote,
    baseCtvNetTotal: canTotal ? ctvNetAcc : null,
    baseCustomerQuoteTotal: canTotal ? customerAcc : null,
    markupAppliedToCtv: 0,
    markupPerPax: safeMarkup,
    totalPax,
    paidPaxCount,
    breakdownLines,
    breakdownItems,
    hasUnpricedSelection: hasUnpriced,
    discontinued: Boolean(tetEval?.discontinued),
    tetBlocked: Boolean(tetEval?.isTetBlackout),
    blocked: isBlocked,
    tetErrorCode: tetEval?.errorCode || '',
    tetMessage: tetEval?.message || '',
    tetSurchargeApplied: Boolean(tetEval?.isTetSurcharge && (tetDelta > 0 || tetSurchargeAlreadyApplied)),
    tetSurchargePerPaxVnd: tetEval?.surchargePerPaxVnd || 0,
    tetChargeablePax: tetEval?.isTetSurcharge ? (tetEval.chargeablePax || 0) : 0,
    tetSurchargeTotalVnd: tetEval?.tetSurchargeTotalVnd || 0,
    tetSurchargeNotice: tetEval?.surchargeNotice || ''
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

/* ============================================================================
 * v6.11.62 (Thẻ 35 — M35.04): Single Source of Truth for 2027 Da Nang Landtours
 * - Tet 2027 blackout dates: 2027-02-05 & 2027-02-06 (hard block booking)
 * - Tet 2027 surcharge dates: 2027-02-07 & 2027-02-08 (+50,000 VND / paid pax NL & TE, 0 VND free infants, 0 double-apply)
 * - Discontinued tour detection (HẾT HIỆU LỰC – NGỪNG BÁN, active === false, INACTIVE) keeping 7/7 canonical history
 * - Canonical 2027 parser for Sheet tab 'LAND TOUR ĐÀ NẴNG' (gid=878309545, A5:D120) & _WEB_LANDTOUR_SYNC row builder
 * ============================================================================ */

export const LANDTOUR_TET_2027_BLACKOUT_DATES = Object.freeze(['2027-02-05', '2027-02-06']);
export const LANDTOUR_TET_2027_SURCHARGE_DATES = Object.freeze(['2027-02-07', '2027-02-08']);
export const LANDTOUR_TET_2027_SURCHARGE_PER_PAX_VND = 50000;
export const LANDTOUR_TET_2027_BLACKOUT_MESSAGE = 'Không nhận khách ngày 05–06/02/2027 (nghỉ Tết)';
export const LANDTOUR_TET_2027_SURCHARGE_LABEL = 'Phụ thu Tết 07–08/02/2027 (+50.000đ/khách NL & TE)';
export const LANDTOUR_DISCONTINUED_MESSAGE = 'Chương trình tour đã hết hiệu lực – ngừng bán mới (chỉ lưu lịch sử).';
export const LANDTOUR_DISCONTINUED_IDS = Object.freeze(['lt-59259559f13a']);

export const DISCONTINUED_LANDTOUR_MARKER_RE =
  /h[ếe]t\s*hi[ệe]u\s*l[ựự]c\s*[-–—:,·\s]*ng[ừu]ng\s*b[áa]n|ng[ừu]ng\s*b[áa]n\s*m[ớo]i|kh[ôo]ng\s*nh[ậa]n\s*kh[áa]ch\s*v[àa]\s*kh[ôo]ng\s*hi[ểe]n\s*th[ịi]/iu;

const ISO_CALENDAR_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_CALENDAR_RE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/;

function isValidCalendarYmd(y, m, d) {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function normalizeLandtourIsoDate(raw) {
  const s = String(raw || '').normalize('NFC').trim();
  if (!s) return '';
  const isoM = ISO_CALENDAR_RE.exec(s.slice(0, 10));
  if (isoM) {
    const y = Number(isoM[1]);
    const m = Number(isoM[2]);
    const d = Number(isoM[3]);
    return isValidCalendarYmd(y, m, d) ? `${isoM[1]}-${isoM[2]}-${isoM[3]}` : '';
  }
  const dmyM = DMY_CALENDAR_RE.exec(s);
  if (dmyM) {
    const d = Number(dmyM[1]);
    const m = Number(dmyM[2]);
    const y = Number(dmyM[3]);
    return isValidCalendarYmd(y, m, d)
      ? `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      : '';
  }
  return '';
}

export function extractLandtourIsoDatesFromText(raw) {
  const s = String(raw || '').normalize('NFC').trim();
  if (!s) return [];
  const out = [];
  const push = (iso) => {
    if (iso && !out.includes(iso)) out.push(iso);
  };
  const direct = normalizeLandtourIsoDate(s);
  if (direct) push(direct);
  for (const m of s.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    push(normalizeLandtourIsoDate(m[0]));
  }
  for (const m of s.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g)) {
    push(normalizeLandtourIsoDate(m[0]));
  }
  return out;
}

export function isLandtourDiscontinued(tour) {
  if (!tour || typeof tour !== 'object') return false;
  if (tour.active === false || tour.discontinued === true || tour.sellable === false) return true;
  const st = String(tour.status || '').normalize('NFC').trim().toUpperCase();
  if (st === 'INACTIVE' || st === 'DISCONTINUED' || st === 'ARCHIVED' || st === 'DELETED_ON_WEB') return true;
  const notesJoined = [
    Array.isArray(tour.notes) ? tour.notes.join('\n') : String(tour.notes || ''),
    String(tour.statusNote || ''),
    String(tour.discontinuedReason || ''),
    String(tour.validPeriod || '')
  ].filter(Boolean).join('\n');
  if (notesJoined && DISCONTINUED_LANDTOUR_MARKER_RE.test(notesJoined)) return true;
  return false;
}

export function getDefaultLandtourTet2027Rules() {
  return {
    blackoutDates: [...LANDTOUR_TET_2027_BLACKOUT_DATES],
    surchargeDates: [...LANDTOUR_TET_2027_SURCHARGE_DATES],
    surchargePerPaxVnd: LANDTOUR_TET_2027_SURCHARGE_PER_PAX_VND,
    appliesTo: ['adult', 'child'],
    excludeFreeInfants: true,
    blackoutMessage: LANDTOUR_TET_2027_BLACKOUT_MESSAGE
  };
}

export function parseLandtourTetRulesFromNotes(rawNotes, { fallbackDefaults = true } = {}) {
  const text = Array.isArray(rawNotes) ? rawNotes.join('\n') : String(rawNotes || '');
  const norm = text.normalize('NFC');
  const hasTetBlackoutText = /kh[ôo]ng\s*nh[ậa]n\s*kh[áa]ch[^\n]*0?5\s*[-–—]\s*0?6\s*[/.-]\s*0?2\s*[/.-]\s*2027/iu.test(norm);
  const hasTetSurchargeText = /ph[ụu]\s*thu[^\n]*50[.,]?000[^\n]*0?7\s*[-–—]\s*0?8\s*[/.-]\s*0?2\s*[/.-]\s*2027|0?7\s*[-–—]\s*0?8\s*[/.-]\s*0?2\s*[/.-]\s*2027[^\n]*50[.,]?000/iu.test(norm);
  if (hasTetBlackoutText || hasTetSurchargeText || fallbackDefaults) {
    return getDefaultLandtourTet2027Rules();
  }
  return null;
}

/**
 * Single Source of Truth for Landtour 2027 Tet blackout, Tet surcharge & discontinued enforcement.
 * - Blocks 2027-02-05 & 2027-02-06 with errorCode='TET_BLACKOUT_DATE'.
 * - Blocks discontinued/INACTIVE tours with errorCode='LANDTOUR_DISCONTINUED'.
 * - Applies +50,000 VND/pax for Adults & Children (excluding free infants) on 2027-02-07 & 2027-02-08.
 * - Idempotent: when `tetSurchargeAlreadyApplied === true`, `tetSurchargeAppliedDeltaVnd === 0` (NEVER double-charged).
 */
export function evaluateLandtourDateAndTetPricing({
  tour = null,
  useDate = '',
  selections = null,
  adultCount = null,
  childCount = null,
  infantCount = null,
  paidPaxCount = null,
  baseTotalVnd = null,
  tetSurchargeAlreadyApplied = false
} = {}) {
  void infantCount;
  const discontinued = Boolean(tour && isLandtourDiscontinued(tour));
  const candidates = extractLandtourIsoDatesFromText(useDate);
  const isoDate = candidates[0] || '';

  const rules = (tour && tour.tetRules === null)
    ? null
    : (tour && tour.tetRules && typeof tour.tetRules === 'object'
      ? {
          blackoutDates: Array.isArray(tour.tetRules.blackoutDates)
            ? tour.tetRules.blackoutDates.map(normalizeLandtourIsoDate).filter(Boolean)
            : [...LANDTOUR_TET_2027_BLACKOUT_DATES],
          surchargeDates: Array.isArray(tour.tetRules.surchargeDates)
            ? tour.tetRules.surchargeDates.map(normalizeLandtourIsoDate).filter(Boolean)
            : [...LANDTOUR_TET_2027_SURCHARGE_DATES],
          surchargePerPaxVnd: Number.isFinite(Number(tour.tetRules.surchargePerPaxVnd))
            ? Math.max(0, Math.round(Number(tour.tetRules.surchargePerPaxVnd)))
            : LANDTOUR_TET_2027_SURCHARGE_PER_PAX_VND,
          blackoutMessage: String(tour.tetRules.blackoutMessage || LANDTOUR_TET_2027_BLACKOUT_MESSAGE)
        }
      : getDefaultLandtourTet2027Rules());

  let chargeablePax = 0;
  if (Array.isArray(selections) && selections.length > 0) {
    for (const row of selections) {
      if (!row || typeof row !== 'object') continue;
      const qty = Math.max(0, Math.floor(Number(row.qty || 0)));
      if (qty <= 0) continue;
      if (isExplicitFreeLandtourPrice(row)) continue;
      chargeablePax += qty;
    }
  } else if (paidPaxCount !== null && paidPaxCount !== undefined && paidPaxCount !== '') {
    chargeablePax = Math.max(0, Math.floor(Number(paidPaxCount) || 0));
  } else if (adultCount !== null || childCount !== null) {
    chargeablePax = Math.max(0, Math.floor(Number(adultCount || 0)))
      + Math.max(0, Math.floor(Number(childCount || 0)));
  }

  const parsedBase = (baseTotalVnd !== null && baseTotalVnd !== undefined && baseTotalVnd !== '' && Number.isFinite(Number(baseTotalVnd)) && Number(baseTotalVnd) > 0)
    ? Math.round(Number(baseTotalVnd))
    : null;

  if (discontinued) {
    return {
      ok: false,
      blocked: true,
      discontinued: true,
      isoDate,
      isTetBlackout: false,
      isTetSurcharge: false,
      surchargePerPaxVnd: 0,
      chargeablePax,
      tetSurchargeTotalVnd: 0,
      tetSurchargeAppliedDeltaVnd: 0,
      tetSurchargeAlreadyApplied: false,
      baseTotalVnd: parsedBase,
      finalTotalVnd: null,
      errorCode: 'LANDTOUR_DISCONTINUED',
      message: LANDTOUR_DISCONTINUED_MESSAGE,
      surchargeNotice: ''
    };
  }

  const blackoutHit = rules && candidates.find((d) => rules.blackoutDates.includes(d));
  if (blackoutHit) {
    return {
      ok: false,
      blocked: true,
      discontinued: false,
      isoDate: blackoutHit,
      isTetBlackout: true,
      isTetSurcharge: false,
      surchargePerPaxVnd: 0,
      chargeablePax,
      tetSurchargeTotalVnd: 0,
      tetSurchargeAppliedDeltaVnd: 0,
      tetSurchargeAlreadyApplied: false,
      baseTotalVnd: parsedBase,
      finalTotalVnd: null,
      errorCode: 'TET_BLACKOUT_DATE',
      message: rules.blackoutMessage || LANDTOUR_TET_2027_BLACKOUT_MESSAGE,
      surchargeNotice: ''
    };
  }

  const surchargeHit = rules && candidates.find((d) => rules.surchargeDates.includes(d));
  if (surchargeHit && rules.surchargePerPaxVnd > 0) {
    const perPax = rules.surchargePerPaxVnd;
    const surchargeTotal = chargeablePax * perPax;
    const already = Boolean(tetSurchargeAlreadyApplied);
    const delta = already ? 0 : surchargeTotal;
    const finalTotal = parsedBase !== null ? parsedBase + delta : null;
    const notice = chargeablePax > 0
      ? `Phụ thu Tết (07–08/02/2027): +${formatPrice(perPax)}/khách NL & TE (em bé miễn phí không tính phụ thu) — tổng phụ thu: +${formatPrice(surchargeTotal)} (${chargeablePax} khách tính phí).`
      : `Phụ thu Tết (07–08/02/2027): +${formatPrice(perPax)}/khách cho Người lớn & Trẻ em (em bé miễn phí không tính phụ thu).`;
    return {
      ok: true,
      blocked: false,
      discontinued: false,
      isoDate: surchargeHit,
      isTetBlackout: false,
      isTetSurcharge: true,
      surchargePerPaxVnd: perPax,
      chargeablePax,
      tetSurchargeTotalVnd: surchargeTotal,
      tetSurchargeAppliedDeltaVnd: delta,
      tetSurchargeAlreadyApplied: already,
      baseTotalVnd: parsedBase,
      finalTotalVnd: finalTotal,
      errorCode: '',
      message: '',
      surchargeNotice: notice
    };
  }

  return {
    ok: true,
    blocked: false,
    discontinued: false,
    isoDate,
    isTetBlackout: false,
    isTetSurcharge: false,
    surchargePerPaxVnd: 0,
    chargeablePax,
    tetSurchargeTotalVnd: 0,
    tetSurchargeAppliedDeltaVnd: 0,
    tetSurchargeAlreadyApplied: false,
    baseTotalVnd: parsedBase,
    finalTotalVnd: parsedBase,
    errorCode: '',
    message: '',
    surchargeNotice: ''
  };
}

const CANONICAL_DN_PARSER_DEFS = Object.freeze([
  { id: 'lt-53e9fce8a4ed', canonicalTitle: 'ĐÀ NẴNG – BÀ NÀ HILLS', freeInfantCondition: 'Dưới 1m', ensureFreeInfantRow: true, rx: /\bBA\s*NA\b/ },
  { id: 'lt-59259559f13a', canonicalTitle: 'NGŨ HÀNH SƠN – RỪNG DỪA BẢY MẪU – PHỐ CỔ HỘI AN', freeInfantCondition: 'Dưới 1 tuổi', ensureFreeInfantRow: false, rx: /\bRUNG\s*DUA\b/ },
  { id: 'lt-73ed46823fd7', canonicalTitle: 'LINH ỨNG – NGŨ HÀNH SƠN – HỘI AN', freeInfantCondition: '1–4 tuổi', ensureFreeInfantRow: false, rx: /\bLINH\s*UNG\b/ },
  { id: 'lt-db1b04d7c908', canonicalTitle: 'ĐÀ NẴNG – SUỐI KHOÁNG THẦN TÀI', freeInfantCondition: 'Dưới 1m', ensureFreeInfantRow: true, rx: /\bTHAN\s*TAI\b/ },
  { id: 'lt-95c77a8b5d80', canonicalTitle: 'ĐÀ NẴNG – CÙ LAO CHÀM', freeInfantCondition: 'Dưới 1 tuổi', ensureFreeInfantRow: false, rx: /\bCU\s*LAO\s*CHAM\b/ },
  { id: 'lt-edd626bd7a73', canonicalTitle: 'ĐÀ NẴNG – NGŨ HÀNH SƠN – HỘI AN', freeInfantCondition: '1–4 tuổi', ensureFreeInfantRow: false, rx: /\bNGU\s*HANH\s*SON\b/ },
  { id: 'lt-c323a92b6ee2', canonicalTitle: 'ĐÀ NẴNG – HUẾ', freeInfantCondition: '1–4 tuổi', ensureFreeInfantRow: false, rx: /\bHUE\b/ }
]);

function parseCanonicalValidSpanJs(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?\s*[–—-]\s*(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (!m) return { validFrom: '', validTo: '' };
  const toYear = (y) => {
    const n = Number(y);
    return n < 100 ? 2000 + n : n;
  };
  const pad = (n) => String(Number(n)).padStart(2, '0');
  const yTo = toYear(m[6]);
  const yFrom = m[3] ? toYear(m[3]) : yTo;
  return {
    validFrom: `${yFrom}-${pad(m[2])}-${pad(m[1])}`,
    validTo: `${yTo}-${pad(m[5])}-${pad(m[4])}`
  };
}

function matchCanonicalDnTourHeader(rawTitle, row) {
  const t = String(rawTitle || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 95) return null;
  if (/^[•\-*\u2022\u25AA\u25CF+]/.test(t)) return null;
  const otherColsNonEmpty = (row || []).slice(1, 4).some((c) => String(c || '').trim() !== '');
  if (otherColsNonEmpty) return null;
  if (t !== t.toUpperCase()) return null;
  const f = foldAscii(t);
  if (!f || /^(?:TIMES TRAVEL|BANG GIA|HIEU LUC|DA CHOT|DOI TUONG|ANH LICH TRINH|TOUR BAO GOM|GIA BAO GOM|BAO GOM|KHONG BAO GOM|GHI CHU|HET HIEU LUC)/.test(f)) {
    return null;
  }
  for (const def of CANONICAL_DN_PARSER_DEFS) {
    if (def.rx.test(f)) return def;
  }
  return null;
}

function cleanCanonicalNoteLine(rawLine) {
  const cleaned = String(rawLine || '')
    .normalize('NFC')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/gu, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (/(?:^|\W)net(?:t)?(?:\W|$)|gi[áa]\s*(?:v[ốo]n|nh[ậa]p)|wholesale|m[ậa]t\s*kh[ẩa]u|ng[âa]n\s*h[àa]ng|s[ốo]\s*t[àa]i\s*kho[ảa]n/iu.test(cleaned)) {
    return '';
  }
  return cleaned.slice(0, 4000);
}

/**
 * Pure parser for Google Sheet tab 'LAND TOUR ĐÀ NẴNG' (gid=878309545, A1:D150) — 2027 Canonical Schema.
 * - Preserves 7/7 canonical IDs (including INACTIVE Rừng Dừa lt-59259559f13a with 'HẾT HIỆU LỰC – NGỪNG BÁN').
 * - NEVER adds +100,000đ a second time to international prices (uses exact numeric values from Sheet columns C & D).
 * - Preserves existing coverUrl / scheduleImageUrl from _WEB_LANDTOUR_SYNC (G/H) or Firestore index.
 * - NEVER reads prices from _LANDTOUR_TOUR_DB.
 */
export function parseCanonicalLandtourDnValues(values, {
  sourceTab = 'LAND TOUR ĐÀ NẴNG',
  sourceGid = String(CANONICAL_LANDTOUR_DN_TAB_GID),
  existingById = null,
  syncTabById = null,
  nowIso = new Date().toISOString()
} = {}) {
  const rows = Array.isArray(values) ? values : [];
  let globalValidPeriod = '01/01/2027 – 18/04/2027';
  for (let r = 0; r < Math.min(6, rows.length); r++) {
    const line = String(rows[r]?.[0] || '').normalize('NFC').trim();
    const vm = line.match(/Hi[ệe]u\s*l[ựự]c(?:\s*ngu[ồo]n)?\s*[:]\s*(.+)$/iu);
    if (vm && vm[1].trim()) {
      globalValidPeriod = vm[1].trim();
      break;
    }
  }

  const getLookup = (mapOrObj, id) => {
    if (!mapOrObj || !id) return null;
    if (mapOrObj instanceof Map) return mapOrObj.get(id) || mapOrObj.get(id.toLowerCase()) || null;
    return mapOrObj[id] || mapOrObj[id.toLowerCase()] || null;
  };

  const parsedById = new Map();
  let cur = null;
  let sec = '';

  const finalizeTour = (t) => {
    if (!t) return;
    if (t.def.ensureFreeInfantRow) {
      const hasFree = t.prices.some((p) => p.isFree === true || /em\s*b[ée]|d[ưu][ớo]i\s*1\s*m/iu.test(`${p.label || ''} ${p.condition || ''}`));
      if (!hasFree) {
        t.prices.push({
          label: 'Em bé',
          condition: t.def.freeInfantCondition || 'Dưới 1m',
          retailPrice: 0,
          agencyPrice: 0,
          isFree: true,
          unit: 'khách'
        });
      }
    }

    const prevFs = getLookup(existingById, t.def.id) || {};
    const prevSync = getLookup(syncTabById, t.def.id) || {};
    const validPeriod = t.validPeriod || globalValidPeriod;
    const span = parseCanonicalValidSpanJs(validPeriod);

    const sheetImg = isValidLandtourItineraryImageUrl(t.scheduleImageUrl) ? t.scheduleImageUrl : '';
    const syncCover = isValidLandtourItineraryImageUrl(prevSync.coverUrl) ? prevSync.coverUrl : '';
    const syncSched = isValidLandtourItineraryImageUrl(prevSync.scheduleImageUrl) ? prevSync.scheduleImageUrl : '';
    const fsCover = isValidLandtourItineraryImageUrl(prevFs.coverUrl) ? prevFs.coverUrl : '';
    const fsThumb = isValidLandtourItineraryImageUrl(prevFs.thumbnail) ? prevFs.thumbnail : '';
    const fsSched = isValidLandtourItineraryImageUrl(prevFs.scheduleImageUrl) ? prevFs.scheduleImageUrl : '';

    const finalScheduleUrl = sheetImg || syncSched || fsSched || '';
    const imgStatus = finalScheduleUrl ? 'READY' : 'PENDING_UPDATE';
    const finalCoverUrl = imgStatus === 'READY' ? (syncCover || fsCover || finalScheduleUrl) : '';
    const finalThumb = imgStatus === 'READY' ? (syncCover || fsThumb || fsCover || finalScheduleUrl) : '';

    const includesText = t.includesLines.join('\n');
    const cleanExcludesLines = [];
    const mergedNoteLines = [...t.noteLines];
    const seenNormNotes = new Set(mergedNoteLines.map((ln) => foldAscii(ln)));

    for (const ln of t.excludesLines) {
      if (isUnconfirmedLandtourPlaceholder(ln)) continue;
      if (isLandtourPickupSurchargeLine(ln)) {
        const key = foldAscii(ln);
        if (key && !seenNormNotes.has(key)) {
          seenNormNotes.add(key);
          mergedNoteLines.push(ln);
        }
        continue;
      }
      cleanExcludesLines.push(ln);
    }

    const excludesText = cleanExcludesLines.join('\n');
    const notesText = mergedNoteLines.join('\n');
    const isDiscontinued = Boolean(
      t.hasDiscontinuedMarker
      || DISCONTINUED_LANDTOUR_MARKER_RE.test(notesText)
    );
    const tetRules = isDiscontinued
      ? null
      : parseLandtourTetRulesFromNotes(notesText, { fallbackDefaults: true });

    parsedById.set(t.def.id, {
      id: t.def.id,
      kind: 'landtour',
      title: t.rawTitle || t.def.canonicalTitle,
      name: t.rawTitle || t.def.canonicalTitle,
      sourceTab,
      sourceGid: String(sourceGid || CANONICAL_LANDTOUR_DN_TAB_GID),
      canonicalSource: 'LANDTOUR_DN_CHUAN_MOI',
      priceVerified: true,
      regionLabel: 'Đà Nẵng',
      destination: 'Đà Nẵng',
      keywords: prevFs.keywords || '',
      departure: t.departure || '',
      validPeriod,
      validFrom: span.validFrom || (isDiscontinued ? '2026-09-20' : '2027-01-01'),
      validTo: span.validTo || (isDiscontinued ? '2026-12-31' : '2027-04-18'),
      shortDesc: '',
      docUrl: imgStatus === 'READY' ? (prevFs.docUrl || '') : '',
      docSource: imgStatus === 'READY' ? (prevFs.docSource || null) : null,
      coverUrl: finalCoverUrl,
      thumbnail: finalThumb,
      scheduleImageUrl: finalScheduleUrl,
      itineraryImageStatus: imgStatus,
      itineraryImageRaw: t.itineraryImageRaw || '',
      prices: t.prices,
      includes: includesText,
      excludes: excludesText,
      childPolicy: '',
      surcharges: '',
      notes: notesText,
      tetRules,
      active: !isDiscontinued,
      status: isDiscontinued ? 'INACTIVE' : 'ACTIVE',
      discontinued: isDiscontinued,
      sellable: !isDiscontinued,
      ...(isDiscontinued ? { discontinuedReason: 'Hết hiệu lực – Ngừng bán' } : {}),
      updatedAt: nowIso
    });
  };

  for (let r = 0; r < rows.length; r++) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    const c0 = String(row[0] ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
    const c1 = String(row[1] ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
    const c2 = String(row[2] ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
    const c3 = String(row[3] ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!c0 && !c1 && !c2 && !c3) continue;

    const matchedDef = matchCanonicalDnTourHeader(c0, row);
    if (matchedDef) {
      finalizeTour(cur);
      cur = {
        def: matchedDef,
        rawTitle: c0,
        departure: '',
        validPeriod: '',
        scheduleImageUrl: '',
        itineraryImageRaw: '',
        prices: [],
        includesLines: [],
        excludesLines: [],
        noteLines: [],
        hasDiscontinuedMarker: false
      };
      sec = 'META';
      continue;
    }
    if (!cur) continue;

    const rowJoined = [c0, c1, c2, c3].filter(Boolean).join(' ');
    if (DISCONTINUED_LANDTOUR_MARKER_RE.test(rowJoined)) {
      cur.hasDiscontinuedMarker = true;
    }

    const c0Norm = foldAscii(c0);
    if (/^GIO\s*KHOI\s*HANH\b/.test(c0Norm)) {
      if (c1) cur.departure = c1;
      if (c3) cur.validPeriod = c3;
      continue;
    }
    if (/^DOI\s*TUONG\b/.test(c0Norm) && /GIA\s*KHACH\s*LE|GIA\s*DAI\s*LY|DIEU\s*KIEN/.test(foldAscii(`${c1} ${c2} ${c3}`))) {
      sec = 'PRICES';
      continue;
    }
    if (/^ANH\s*LICH\s*TRINH\b/.test(c0Norm)) {
      cur.itineraryImageRaw = c1;
      const urlMatch = c1.match(/https:\/\/[^\s"'<>]+/i);
      cur.scheduleImageUrl = urlMatch ? urlMatch[0].trim() : '';
      sec = 'AFTER_IMG';
      continue;
    }
    if (/^KHONG\s*BAO\s*GOM\b/.test(c0Norm)) { sec = 'EXCLUDES'; continue; }
    if (/^(?:TOUR|GIA)?\s*BAO\s*GOM\b/.test(c0Norm)) { sec = 'INCLUDES'; continue; }
    if (/^GHI\s*CHU\b/.test(c0Norm)) { sec = 'NOTES'; continue; }

    if (sec === 'PRICES') {
      if (!c0) continue;
      const ret = parseLandtourPriceValue(row[2]);
      const ag = parseLandtourPriceValue(row[3]);
      const hasPos = (ret.amount !== null && ret.amount > 0) || (ag.amount !== null && ag.amount > 0);
      const isFree = !hasPos && (ret.isFree || ag.isFree);
      if (!isFree && ret.isMissing && ag.isMissing) continue;
      const rowObj = {
        label: c0,
        retailPrice: isFree ? 0 : ret.amount,
        agencyPrice: isFree ? 0 : ag.amount,
        isFree,
        unit: 'khách'
      };
      if (c1) rowObj.condition = c1;
      cur.prices.push(rowObj);
      continue;
    }

    const rawMultiline = String(row[0] || row[1] || '').normalize('NFC').replace(/\r\n?/g, '\n');
    const subLines = rawMultiline
      .split('\n')
      .flatMap((ln) => String(ln || '').split(/\s+[\u2022\u25AA\u25CF]\s+/u))
      .map(cleanCanonicalNoteLine)
      .filter(Boolean);
    if (!subLines.length) continue;
    if (sec === 'INCLUDES') cur.includesLines.push(...subLines);
    else if (sec === 'EXCLUDES') cur.excludesLines.push(...subLines);
    else if (sec === 'NOTES' || DISCONTINUED_LANDTOUR_MARKER_RE.test(rawMultiline)) {
      cur.noteLines.push(...subLines);
    }
  }
  finalizeTour(cur);
  return Array.from(parsedById.values());
}

/**
 * Formats a canonical Landtour object into a 17-column row (A..Q) for tab '_WEB_LANDTOUR_SYNC' (gid=1927516478),
 * preserving 100% of existing Col G (coverUrl) and Col H (scheduleImageUrl) when present.
 */
export function buildWebLandtourSyncRow(tour, {
  existingSyncRow = null,
  nowIso = new Date().toISOString(),
  actorEmail = 'edge-sync@timestravel.vn'
} = {}) {
  const t = tour && typeof tour === 'object' ? tour : {};
  const existingG = String(existingSyncRow?.[6] || '').trim();
  const existingH = String(existingSyncRow?.[7] || '').trim();
  const existingJ = String(existingSyncRow?.[9] || '').trim();

  const preserveG = isValidLandtourItineraryImageUrl(existingG)
    ? existingG
    : (t.coverUrl || t.thumbnail || t.scheduleImageUrl || '');
  const preserveH = isValidLandtourItineraryImageUrl(existingH)
    ? existingH
    : (t.scheduleImageUrl || '');

  const pricesSummary = (Array.isArray(t.prices) ? t.prices : [])
    .map((r) => {
      if (!r || typeof r !== 'object') return '';
      const lbl = String(r.label || 'Tiêu chuẩn').trim();
      const cond = String(r.condition || '').trim();
      const head = cond ? `${lbl} (${cond})` : lbl;
      const unit = String(r.unit || 'khách').trim();
      if (r.isFree === true || (r.agencyPrice === 0 && r.retailPrice === 0)) {
        return `${head}: Miễn phí (${unit})`;
      }
      const ag = Number(r.agencyPrice || 0);
      const rt = Number(r.retailPrice || 0);
      return `${head}: ĐL ${ag.toLocaleString('en-US')} / Lẻ ${rt.toLocaleString('en-US')} (${unit})`;
    })
    .filter(Boolean)
    .join('\n')
    .slice(0, 1500);

  const noteLines = splitCleanLandtourBlockLines(t.notes);
  const childLinesFromNotes = noteLines.filter((ln) => /tr[ẻe]\s*em|em\s*b[ée]|d[ưu][ớo]i\s*1/iu.test(ln));
  const surchargeLinesFromNotes = noteLines.filter((ln) => /ph[ụu]\s*thu|kh[ôo]ng\s*nh[ậa]n\s*kh[áa]ch|t[ếe]t/iu.test(ln));
  const childPolicyCol = String(t.childPolicy || '').trim() || childLinesFromNotes.join('\n');
  const surchargesCol = String(t.surcharges || '').trim() || surchargeLinesFromNotes.join('\n');
  const statusCol = isLandtourDiscontinued(t) ? 'INACTIVE' : 'ACTIVE';

  return [
    String(t.id || '').trim().slice(0, 120),
    t.kind === 'package' ? 'Tour trọn gói' : 'Landtour',
    String(t.title || t.name || '').trim().slice(0, 250),
    String(t.destination || 'Đà Nẵng').trim().slice(0, 120),
    String(t.departure || '').trim().slice(0, 200),
    String(t.validPeriod || '').trim().slice(0, 120),
    String(preserveG || '').trim().slice(0, 500),
    String(preserveH || '').trim().slice(0, 500),
    pricesSummary,
    String(existingJ || t.shortDesc || '').trim().slice(0, 600),
    String(t.includes || '').trim().slice(0, 1200),
    String(childPolicyCol || '').trim().slice(0, 1000),
    String(surchargesCol || '').trim().slice(0, 1000),
    String(t.notes || '').trim().slice(0, 1200),
    statusCol,
    String(nowIso || new Date().toISOString()).slice(0, 40),
    String(actorEmail || '').trim().slice(0, 120)
  ];
}
