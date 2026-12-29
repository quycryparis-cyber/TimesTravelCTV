/* TimesTravelCTV v6.8.24 — Ticket Catalog Normalizer (Mục 2, 5, 17, #18, #20 V2)
 * - Strips date, height & opening-hour tokens before price parsing & blocks DDMMYYYY dates & anomalous prices (e.g. 5012026, 15012026, 30000031, 31114)
 * - Classifies QR/height/age/opening-hour/policy rows into conditions[] / notes[], NEVER into sellable ticket prices
 * - Distinguishes explicit free (0đ) vs blank/unparseable -> ctvPrice: null, priceStatus: 'CONFIRM_SALES' ('Chờ Sales xác nhận')
 * - Separates ctvPrice (Giá CTV) vs publicPrice (Giá công bố) & NEVER adds publicPrice into CTV total
 * - Flags requiresUseDate: true for date/weekday/weekend/holiday-dependent tickets
 * - Preserves all legitimate round-thousand / 500đ ticket prices (e.g. 1012000, 500000, 850000)
 * - Strictly strips any NET/cost price fields (0 lộ giá NET)
 * - Strictly idempotent: normalizeTicketsCatalogV68(normalizeTicketsCatalogV68(x)) deep-equals normalizeTicketsCatalogV68(x)
 * - Zero-Emoji, Zero-CDN, ESLint clean
 */

const HARDCODED_BOILERPLATE_RE = [
  /^v[eé]\s+qr\s+code\s+qua\s+c[oổ]ng\s+tr[uự]c\s+ti[eế]p,\s*xu[aấ]t\s+v[eé]\s+nhanh\s*[—–-]\s*kh[oô]ng\s+ho[aà]n\/h[uủ]y\/[đd][oổ]i\.?$/i,
  /^v[eé]\s+qr\s+code\s+vinwonders\s+qua\s+c[oổ]ng\s+tr[uự]c\s+ti[eế]p\s*[—–-]\s*kh[oô]ng\s+ho[aà]n\/h[uủ]y\/[đd][oổ]i\.?$/i
];

export const SUNWORLD_SENIOR_THRESHOLD_LABEL = 'NCT: theo quy định SunWorld (cần Sales xác nhận)';
export const SUNWORLD_TICKETS_SHEET_GID = '1577846474';

/**
 * Safely matches the Sun World tickets tab ('VÉ SUNWORLD ' with trailing space or gid=1577846474).
 */
export function isSunWorldSourceTab(tabOrTicket) {
  if (!tabOrTicket) return false;
  if (typeof tabOrTicket === 'object') {
    const gid = String(tabOrTicket.sourceGid || tabOrTicket.gid || '').trim();
    if (gid === SUNWORLD_TICKETS_SHEET_GID) return true;
    const tab = String(tabOrTicket.sourceTab || tabOrTicket.tabName || '').trim();
    return /^ve\s*sun\s*world$/i.test(stripDiacritics(tab));
  }
  const s = String(tabOrTicket).trim();
  if (s === SUNWORLD_TICKETS_SHEET_GID) return true;
  return /^ve\s*sun\s*world$/i.test(stripDiacritics(s));
}

/**
 * Returns today's ISO date (YYYY-MM-DD) in Vietnam timezone (UTC+7).
 */
export function getTodayIsoVn(now = new Date()) {
  const dt = now instanceof Date ? now : new Date(now);
  const ms = Number.isFinite(dt.getTime()) ? dt.getTime() : Date.now();
  const vn = new Date(ms + 7 * 60 * 60 * 1000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toIsoDateParts(dRaw, mRaw, yRaw) {
  const d = Number(dRaw);
  const m = Number(mRaw);
  let y = Number(yRaw);
  if (y < 100) y += 2000;
  if (!Number.isSafeInteger(d) || !Number.isSafeInteger(m) || !Number.isSafeInteger(y)) return '';
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2020 || y > 2099) return '';
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Parses validity dates & seasonal blackout months from NGÀY ÁP DỤNG (col B), GHI CHÚ (col I/J), and label.
 * Examples:
 * - "Từ nay đến hết 31/03/2026" / "now - 31/03/2026" -> { validTo: '2026-03-31' }
 * - "07/01 - 31/12/2026" -> { validFrom: '2026-01-07', validTo: '2026-12-31' }
 * - "Đã hết hạn theo nguồn; không bán khi chưa có giá mới." -> { isExpiredSource: true }
 * - "(Đóng GĐ tháng 6-7-8)" -> { blackoutMonths: [6, 7, 8] }
 */
export function parseTicketValidityWindow(applyPeriodRaw = '', noteText = '', labelText = '') {
  const periodStr = String(applyPeriodRaw || '').trim();
  const noteStr = String(noteText || '').trim();
  const labelStr = String(labelText || '').trim();
  const combined = [periodStr, noteStr, labelStr].filter(Boolean).join(' | ');
  const combinedNorm = stripDiacritics(combined);

  let validFrom = '';
  let validTo = '';
  let isExpiredSource = false;
  const blackoutSet = new Set();

  if (/(?:da\s*het\s*han\s*theo\s*nguon|khong\s*ban\s*khi\s*chua\s*co\s*gia\s*moi|\bhet\s*han\s*theo\s*nguon\b|\bexpired\b)/.test(combinedNorm)) {
    isExpiredSource = true;
  }

  // Parse explicit date ranges in periodStr first, then noteStr ("Thời gian áp dụng: ...")
  const dateSources = [periodStr, noteStr].filter(Boolean);
  for (const src of dateSources) {
    const normSrc = stripDiacritics(src);
    // Pattern 1: DD/MM/YYYY - DD/MM/YYYY
    const fullRange = /\b(0?[1-9]|[12]\d|3[01])[/.-](0?[1-9]|1[0-2])[/.-](20\d{2})\s*[-–~]\s*(0?[1-9]|[12]\d|3[01])[/.-](0?[1-9]|1[0-2])[/.-](20\d{2})\b/.exec(normSrc);
    if (fullRange) {
      validFrom = validFrom || toIsoDateParts(fullRange[1], fullRange[2], fullRange[3]);
      validTo = validTo || toIsoDateParts(fullRange[4], fullRange[5], fullRange[6]);
    }
    // Pattern 2: DD/MM - DD/MM/YYYY (shared year)
    const shortStartRange = /\b(0?[1-9]|[12]\d|3[01])[/.-](0?[1-9]|1[0-2])\s*[-–~]\s*(0?[1-9]|[12]\d|3[01])[/.-](0?[1-9]|1[0-2])[/.-](20\d{2})\b/.exec(normSrc);
    if (shortStartRange) {
      validFrom = validFrom || toIsoDateParts(shortStartRange[1], shortStartRange[2], shortStartRange[5]);
      validTo = validTo || toIsoDateParts(shortStartRange[3], shortStartRange[4], shortStartRange[5]);
    }
    // Pattern 3: "tu nay den het DD/MM/YYYY" | "now - DD/MM/YYYY" | "den het DD/MM/YYYY" | "den DD/MM/YYYY"
    const untilMatch = /(?:tu\s*nay\s*den\s*(?:het\s*)?|now\s*[-–~]\s*|den\s*het\s*|het\s*ngay\s*|ap\s*dung\s*den\s*(?:het\s*)?)(0?[1-9]|[12]\d|3[01])[/.-](0?[1-9]|1[0-2])[/.-](20\d{2})\b/.exec(normSrc);
    if (untilMatch) {
      validTo = validTo || toIsoDateParts(untilMatch[1], untilMatch[2], untilMatch[3]);
    }
  }

  // Parse blackout months: "dong gd thang 6-7-8", "dong giai doan thang 6, 7, 8", "tam dong thang 6-8"
  const closedRe = /(?:dong\s*(?:gd|giai\s*doan)?|tam\s*dong(?:\s*giai\s*doan)?)\s*thang\s*([0-9,\s\-–~va]+)/g;
  let mClosed;
  while ((mClosed = closedRe.exec(combinedNorm)) !== null) {
    const expr = String(mClosed[1] || '').trim();
    const nums = (expr.match(/\d{1,2}/g) || []).map((n) => Number(n)).filter((n) => n >= 1 && n <= 12);
    if (nums.length === 2 && /[-–~]/.test(expr) && nums[0] < nums[1]) {
      for (let mo = nums[0]; mo <= nums[1]; mo++) blackoutSet.add(mo);
    } else {
      for (const mo of nums) blackoutSet.add(mo);
    }
  }

  return {
    validFrom,
    validTo,
    isExpiredSource,
    blackoutMonths: [...blackoutSet].sort((a, b) => a - b)
  };
}

/**
 * Evaluates real-time availability of a ticket price row against useDateIso and todayIso (VN UTC+7).
 * - EXPIRED: source explicitly flagged expired OR validTo < todayIso OR (useDateIso && validTo && useDateIso > validTo)
 * - CLOSED_SEASON: useDateIso falls inside blackoutMonths (e.g. months 6, 7, 8 for VinWonders Nha Trang Buggy)
 * - AVAILABLE: sellable
 */
export function evaluateTicketRowAvailability(row, useDateIso = '', todayIso = getTodayIsoVn()) {
  const src = row && typeof row === 'object' ? row : {};
  const parsed = parseTicketValidityWindow(
    src.applyPeriodRaw || src.applyPeriod || '',
    src.detailNote || src.ghiChu || src.note || src.condition || '',
    src.label || ''
  );
  const validFrom = String(src.validFrom || parsed.validFrom || '').trim();
  const validTo = String(src.validTo || parsed.validTo || '').trim();
  const isExpiredSource = src.isExpiredSource === true || src.isExpired === true || parsed.isExpiredSource === true;
  const blackoutMonths = Array.isArray(src.blackoutMonths) && src.blackoutMonths.length
    ? [...new Set(src.blackoutMonths.map(Number).filter((m) => m >= 1 && m <= 12))].sort((a, b) => a - b)
    : parsed.blackoutMonths;

  const cleanUse = String(useDateIso || '').trim();
  const cleanToday = String(todayIso || '').trim();
  const fmtIsoVi = (iso) => {
    const mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return mm ? `${mm[3]}/${mm[2]}/${mm[1]}` : iso;
  };

  const expiredByToday = Boolean(validTo && cleanToday && cleanToday > validTo);
  const expiredByUseDate = Boolean(validTo && cleanUse && cleanUse > validTo);
  const isExpired = Boolean(isExpiredSource || expiredByToday || expiredByUseDate);

  if (isExpired) {
    return {
      status: 'EXPIRED',
      isExpired: true,
      isClosedSeason: false,
      validFrom,
      validTo,
      blackoutMonths,
      reason: validTo
        ? `Hết hiệu lực theo nguồn (đến ${fmtIsoVi(validTo)}) — không bán giá cũ.`
        : 'Đã hết hạn theo nguồn — không bán khi chưa có giá mới.'
    };
  }

  let isClosedSeason = false;
  let closedMonth = 0;
  if (cleanUse && blackoutMonths.length) {
    const mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanUse);
    if (mm) {
      const mo = Number(mm[2]);
      if (blackoutMonths.includes(mo)) {
        isClosedSeason = true;
        closedMonth = mo;
      }
    }
  }
  if (isClosedSeason) {
    const rangeTxt = blackoutMonths.join('–');
    return {
      status: 'CLOSED_SEASON',
      isExpired: false,
      isClosedSeason: true,
      closedMonth,
      validFrom,
      validTo,
      blackoutMonths,
      reason: `Tạm đóng giai đoạn tháng ${rangeTxt} theo nguồn — Liên hệ Sales.`
    };
  }

  return {
    status: 'AVAILABLE',
    isExpired: false,
    isClosedSeason: false,
    validFrom,
    validTo,
    blackoutMonths,
    reason: ''
  };
}

export function normalizeTicketDisplayText(raw) {
  const s = String(raw ?? '').normalize('NFC');
  if (!s) return '';
  return s
    .replace(/đưọc/g, 'được')
    .replace(/Đưọc/g, 'Được')
    .replace(/ĐƯỌC/g, 'ĐƯỢC')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Preserves explicit line breaks (multi-line column I notes & merged cells)
 * while normalizing NFC, fixing common typos, and trimming horizontal whitespace per line.
 */
export function normalizeTicketMultilineText(raw) {
  const s = String(raw ?? '').normalize('NFC');
  if (!s) return '';
  const fixed = s
    .replace(/đưọc/g, 'được')
    .replace(/Đưọc/g, 'Được')
    .replace(/ĐƯỌC/g, 'ĐƯỢC')
    .replace(/\r\n?/g, '\n');
  const lines = fixed
    .split('\n')
    .map((ln) => ln.replace(/[ \t]+/g, ' ').trim())
    .filter((ln, idx, arr) => ln.length > 0 || (idx > 0 && idx < arr.length - 1 && arr[idx - 1].length > 0));
  return lines.join('\n').trim();
}

function stripDiacritics(raw) {
  return normalizeTicketDisplayText(raw)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

const TICKET_PER_ROW_STATUS_GARBAGE_RE = /^(?:het\s*han(?:\s*[·•\-–—:|/].*)?|chua\s*ro\s*ky\s*[·•\-–—:|/]\s*hoi\s*sales)$/i;

function isTicketPerRowStatusGarbageLine(raw) {
  const norm = stripDiacritics(raw);
  if (!norm) return false;
  return TICKET_PER_ROW_STATUS_GARBAGE_RE.test(norm);
}

const LEADING_NOTE_BULLET_RE = /^(?:[•\u2023\u25AA\u25B8\u27A4·]+\s*|[-*+–—]+\s+|[-*+–—]+(?=\p{L}))/u;

function hasWrappingOuterParens(text) {
  const s = String(text || '').trim();
  if (s.length < 2 || s[0] !== '(' || s[s.length - 1] !== ')') return false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') {
      depth--;
      if (depth === 0 && i < s.length - 1) return false;
    }
  }
  return depth === 0;
}

function normalizeViTonePlacement(lowerNfc) {
  return lowerNfc
    .replace(/oà/g, 'òa').replace(/oá/g, 'óa').replace(/oả/g, 'ỏa').replace(/oã/g, 'õa').replace(/oạ/g, 'ọa')
    .replace(/oè/g, 'òe').replace(/oé/g, 'óe').replace(/oẻ/g, 'ỏe').replace(/oẽ/g, 'õe').replace(/oẹ/g, 'ọe')
    .replace(/uỳ/g, 'ùy').replace(/uý/g, 'úy').replace(/uỷ/g, 'ủy').replace(/uỹ/g, 'ũy').replace(/uỵ/g, 'ụy');
}

function stripLeadingBulletForDisplay(rawLine) {
  return String(rawLine || '').trim().replace(LEADING_NOTE_BULLET_RE, '').trim();
}

/**
 * Canonical deduplication key for a ticket note line / clause (v6.11.52 M06):
 * - NFC + lowercase preserving Vietnamese diacritics (normalizing old/new tone placement)
 * - Strips leading bullets and wrapping outer parentheses
 * - Normalizes spacing around `/`, `-`/`–`/`—`, parentheses, quotes, and before punctuation
 * - Strips trailing punctuation `[.;,:!?\s]+` and collapses repeated spaces
 */
export function normalizeNoteLineForDedupeKey(raw) {
  const display = normalizeTicketDisplayText(raw);
  if (!display) return '';
  let s = normalizeViTonePlacement(display.toLowerCase())
    .replace(/^[-•*+–—·\u2023\u25AA\u25B8\u27A4\s]+/, '')
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s*[-–—]\s*/g, '-')
    .replace(/([^\s(])\(/g, '$1 (')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s+([,;:.!?])/g, '$1')
    .replace(/\s*;\s*/g, '; ')
    .replace(/[.;,:!?\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  while (hasWrappingOuterParens(s)) {
    s = s.slice(1, -1).replace(/[.;,:!?\s]+$/g, '').replace(/\s+/g, ' ').trim();
  }
  return s;
}

function normalizeNoteLineForContain(raw) {
  return stripDiacritics(normalizeNoteLineForDedupeKey(raw));
}

function scoreNoteLineCleanliness(rawLine) {
  const trimmed = String(rawLine || '').trim();
  if (!trimmed) return -1;
  const body = stripLeadingBulletForDisplay(trimmed);
  if (!body) return 0;

  let score = 0;
  const firstLetter = body.match(/\p{L}/u)?.[0] || '';
  if (firstLetter && firstLetter === firstLetter.toLocaleUpperCase('vi-VN') && firstLetter !== firstLetter.toLocaleLowerCase('vi-VN')) {
    score += 40;
  }
  const lettersOnly = body.replace(/[^\p{L}]/gu, '');
  if (lettersOnly.length >= 8 && /\p{Ll}/u.test(lettersOnly)) {
    score += 15;
  }
  if (!/[;,:]+$/.test(body) || isPureNoteSectionHeading(trimmed)) {
    score += 25;
  }
  if (!/[.;,:!?]+$/.test(body)) {
    score += 5;
  }
  if (!/\s+\/|\s*\/\s+/.test(body)) {
    score += 10;
  }
  if (!/\s+[,;:.!?]/.test(body) && !/\(\s+|\s+\)/.test(body)) {
    score += 5;
  }
  if (!hasWrappingOuterParens(body)) {
    score += 8;
  }
  if (/^[-*+–—]\s*/.test(trimmed) && LEADING_NOTE_BULLET_RE.test(trimmed)) {
    score -= 2;
  }
  return score;
}

function pickCleanerNoteLine(existing, candidate) {
  if (!existing) return candidate;
  if (!candidate) return existing;
  return scoreNoteLineCleanliness(candidate) > scoreNoteLineCleanliness(existing)
    ? candidate
    : existing;
}

function splitTopLevelSemicolons(text) {
  const s = String(text || '');
  if (!s.includes(';')) return [s];
  const parts = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === ';' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}

function extractLeadingLabelBody(seg) {
  const m = /^([^:\n]{2,48}):\s+(.+)$/.exec(String(seg || '').trim());
  if (!m) return null;
  return { prefix: m[1].trim(), body: m[2].trim() };
}

function collectBestLinesByKey(lineList, bestLineByKey) {
  for (const rawLine of lineList) {
    const ln = String(rawLine || '').trim();
    if (!ln) continue;
    const lk = normalizeNoteLineForDedupeKey(ln);
    if (lk) bestLineByKey.set(lk, pickCleanerNoteLine(bestLineByKey.get(lk), ln));
    const body = stripLeadingBulletForDisplay(ln);
    if (body.includes(';')) {
      const segs = splitTopLevelSemicolons(body).map((p) => p.trim()).filter(Boolean);
      if (segs.length >= 2) {
        for (const seg of segs) {
          const sk = normalizeNoteLineForDedupeKey(seg);
          if (sk.length >= 12) bestLineByKey.set(sk, pickCleanerNoteLine(bestLineByKey.get(sk), seg));
        }
      }
    }
  }
}

function registerNoteLineClauseKeys(rawLine, clauseKeySet) {
  if (!rawLine || !clauseKeySet) return;
  const fullKey = normalizeNoteLineForDedupeKey(rawLine);
  if (fullKey.length >= 12) clauseKeySet.add(fullKey);

  const body = stripLeadingBulletForDisplay(rawLine);
  const labelInfo = extractLeadingLabelBody(body);
  if (labelInfo && isPureNoteSectionHeading(`${labelInfo.prefix}:`)) {
    const bodyKey = normalizeNoteLineForDedupeKey(labelInfo.body);
    if (bodyKey.length >= 12) clauseKeySet.add(bodyKey);
  }

  if (body.includes(';')) {
    const segs = splitTopLevelSemicolons(body).map((p) => p.trim()).filter(Boolean);
    if (segs.length >= 2) {
      for (const seg of segs) {
        const sk = normalizeNoteLineForDedupeKey(seg);
        if (sk.length >= 12) clauseKeySet.add(sk);
      }
    }
  }
}

/**
 * Deduplicates repeated semicolon-separated clauses within a single line (and optionally
 * strips clauses already emitted earlier in the same park scope). Preserves distinct
 * clauses (e.g. height ranges `1m - 1m4`, NCT 70 wording, per-package rules) 100% verbatim.
 */
function dedupeSemicolonClausesInLine(rawLine, externalSeenClauseKeys = null) {
  const trimmed = String(rawLine || '').trim();
  if (!trimmed || !trimmed.includes(';')) return trimmed;

  const bulletMatch = LEADING_NOTE_BULLET_RE.exec(trimmed);
  const bulletPrefix = bulletMatch ? bulletMatch[0] : '';
  const body = bulletPrefix ? trimmed.slice(bulletPrefix.length).trim() : trimmed;
  if (!body || !body.includes(';')) return trimmed;

  const rawParts = splitTopLevelSemicolons(body);
  const nonEmptySegs = rawParts.map((p) => p.trim()).filter(Boolean);
  if (nonEmptySegs.length < 2) return trimmed;

  const keptSegs = [];
  const segIdxByKey = new Map();
  const prefixBodyKeys = new Set();
  let removedAny = false;

  for (const seg of nonEmptySegs) {
    const sk = normalizeNoteLineForDedupeKey(seg);
    if (!sk) {
      removedAny = true;
      continue;
    }
    if (segIdxByKey.has(sk)) {
      const idx = segIdxByKey.get(sk);
      keptSegs[idx] = pickCleanerNoteLine(keptSegs[idx], seg);
      removedAny = true;
      continue;
    }
    if (prefixBodyKeys.has(sk)) {
      removedAny = true;
      continue;
    }
    if (externalSeenClauseKeys && externalSeenClauseKeys.has(sk)) {
      removedAny = true;
      continue;
    }
    segIdxByKey.set(sk, keptSegs.length);
    keptSegs.push(seg);
    const labelInfo = extractLeadingLabelBody(seg);
    if (labelInfo) {
      const bKey = normalizeNoteLineForDedupeKey(labelInfo.body);
      if (bKey.length >= 12) prefixBodyKeys.add(bKey);
    }
  }

  if (!removedAny) return trimmed;
  if (!keptSegs.length) return '';
  return `${bulletPrefix}${keptSegs.join('; ')}`.trim();
}

const INLINE_HEADING_BREAK_RE = /([.!?;)])\s+((?:GHI\s*CHÚ|LƯU\s*Ý|ĐIỀU\s*KIỆN\s*SỬ\s*DỤNG|ĐIỀU\s*KIỆN\s*ÁP\s*DỤNG|QUY\s*ĐỊNH|BAO\s*GỒM|KHÔNG\s*BAO\s*GỒM)(?:\s+[^:\n]{0,32})?:)/g;

/**
 * Splits inline bullet clauses and inline section headings onto separate lines so
 * flattened single-paragraph notes can be accurately deduplicated and rendered
 * line-by-line. Preserves already-multiline text untouched.
 */
function expandInlineNoteClauses(normalized) {
  if (!normalized) return '';
  return normalized
    .replace(INLINE_HEADING_BREAK_RE, '$1\n$2')
    .replace(/(:)[ \t]*([•\u2023\u25AA\u25B8\u27A4])[ \t]+/g, '$1\n$2 ')
    .replace(/([^\n])[ \t]+([•\u2023\u25AA\u25B8\u27A4])[ \t]+/g, '$1\n$2 ');
}

const PURE_NOTE_SECTION_HEADING_RE = /^(?:ghi\s*chu|luu\s*y|dieu\s*kien(?:\s*(?:su\s*dung|ap\s*dung|chung))?|quy\s*dinh(?:\s*chung)?|chinh\s*sach(?:\s*(?:chieu\s*cao|do\s*tuoi|tre\s*em|chung))?|chieu\s*cao\s*[/&-]\s*do\s*tuoi|bao\s*gom(?:\s*[/&]\s*khong\s*bao\s*gom)?|khong\s*bao\s*gom|goi\s*rieng)(?:\s+[^:]{0,40})?:\s*$/i;

function isPureNoteSectionHeading(rawLine) {
  const norm = stripDiacritics(rawLine).replace(/^[-•*+–—·\u2023\u25AA\u25B8\u27A4\s]+/, '').trim();
  if (!norm) return false;
  return PURE_NOTE_SECTION_HEADING_RE.test(norm);
}

/**
 * Pure, 100% idempotent multiline note deduplicator (v6.11.51 T33-M06):
 * - Preserves explicit `\n` line breaks via `normalizeTicketMultilineText` (NEVER flattens `\n`).
 * - Splits flattened inline bullet clauses (`• ... • ...`) onto separate lines before deduplication.
 * - Strips per-row status garbage lines (e.g. "HẾT HẠN", "HẾT HẠN · Giá chung", "Chưa rõ kỳ · Hỏi Sales").
 * - Collapses consecutive repeated blocks of ANY length (`k = 1..Math.floor(lines.length / 2)`),
 *   removing the legacy 6-line cap, AND runs a line-level seen-set pass (NFC + bullet-stripped)
 *   so every regulation appears at most once per park across all ticket parks.
 */
export function dedupeMultilineNoteText(raw) {
  const rawStr = typeof raw === 'string'
    ? raw
    : (raw && typeof raw === 'object' ? (raw.t ?? raw.text ?? '') : String(raw ?? ''));
  const normalized = normalizeTicketMultilineText(rawStr);
  if (!normalized) return '';

  const expanded = expandInlineNoteClauses(normalized);

  const cleanBlankLines = (arr) => {
    const out = [];
    for (const ln of arr) {
      if (!ln) {
        if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      } else {
        out.push(ln);
      }
    }
    while (out.length && out[out.length - 1] === '') out.pop();
    return out;
  };

  let lines = cleanBlankLines(
    expanded
      .split('\n')
      .map((ln) => dedupeSemicolonClausesInLine(ln.replace(/[ \t]+/g, ' ').trim()))
      .filter((ln) => !isTicketPerRowStatusGarbageLine(ln))
  );
  if (!lines.length) return '';

  const lineKey = (ln) => normalizeNoteLineForDedupeKey(ln);

  let changed = true;
  let guard = 0;
  while (changed && guard < 16) {
    changed = false;
    guard++;
    const maxK = Math.floor(lines.length / 2);
    for (let k = 1; k <= maxK; k++) {
      if (lines.length < k * 2) continue;
      const next = [];
      let i = 0;
      while (i < lines.length) {
        if (i + k <= lines.length && lines[i] !== '' && lines[i + k - 1] !== '') {
          const blockKeys = [];
          const bestBlock = [];
          for (let m = 0; m < k; m++) {
            blockKeys.push(lineKey(lines[i + m]));
            bestBlock.push(lines[i + m]);
          }
          let cursor = i + k;
          let skippedAny = false;
          while (cursor < lines.length) {
            let probe = cursor;
            if (lines[probe] === '') probe++;
            if (probe + k > lines.length) break;
            let allMatch = true;
            for (let m = 0; m < k; m++) {
              if (lineKey(lines[probe + m]) !== blockKeys[m]) {
                allMatch = false;
                break;
              }
            }
            if (!allMatch) break;
            for (let m = 0; m < k; m++) {
              bestBlock[m] = pickCleanerNoteLine(bestBlock[m], lines[probe + m]);
            }
            cursor = probe + k;
            skippedAny = true;
          }
          if (skippedAny) {
            for (let m = 0; m < k; m++) next.push(bestBlock[m]);
            i = cursor;
            changed = true;
            continue;
          }
        }
        next.push(lines[i]);
        i++;
      }
      lines = cleanBlankLines(next);
    }
  }

  // Line-level seen-set pass (removes non-consecutive repeated clauses and upgrades to the cleanest variant)
  const bestLineByKey = new Map();
  collectBestLinesByKey(lines, bestLineByKey);
  const seenLineIdxByKey = new Map();
  const seenClauseKeys = new Set();
  const uniqueLines = [];
  for (const rawLn of lines) {
    if (!rawLn) {
      uniqueLines.push('');
      continue;
    }
    const ln = dedupeSemicolonClausesInLine(rawLn, seenClauseKeys);
    if (!ln) continue;
    const lk = lineKey(ln);
    if (!lk) continue;
    if (seenLineIdxByKey.has(lk)) {
      const prevIdx = seenLineIdxByKey.get(lk);
      uniqueLines[prevIdx] = pickCleanerNoteLine(uniqueLines[prevIdx], ln);
      continue;
    }
    if (seenClauseKeys.has(lk)) continue;
    const chosenLn = pickCleanerNoteLine(ln, bestLineByKey.get(lk));
    seenLineIdxByKey.set(lk, uniqueLines.length);
    uniqueLines.push(chosenLn);
    registerNoteLineClauseKeys(chosenLn, seenClauseKeys);
  }

  return cleanBlankLines(uniqueLines).join('\n').trim();
}

/**
 * Pure, 100% idempotent park-level note list deduplicator (v6.11.52 T33-M06):
 * - Runs `dedupeMultilineNoteText` on every note (preserving `\n`, splitting inline bullets,
 *   removing arbitrary-length block repeats, semicolon-joined duplicates & status garbage).
 * - Selects the cleanest wording across case/punctuation/spacing variants of the same line.
 * - Removes exact duplicates and shorter notes completely contained inside a fuller note of the same park.
 * - Runs a park-wide line-level & clause-level seen-set across remaining notes so each
 *   common condition/regulation renders EXACTLY ONCE per park across all ticket parks.
 */
export function dedupeTicketNotesList(rawNotes = []) {
  if (!Array.isArray(rawNotes) || !rawNotes.length) return [];
  const cleanedList = [];
  const exactSeen = new Set();

  for (const item of rawNotes) {
    const cleaned = dedupeMultilineNoteText(item);
    if (!cleaned) continue;
    if (isBoilerplateNote(cleaned) || isPurePriceCellValue(cleaned) || isTicketHeaderRowTitle(cleaned)) continue;
    if (exactSeen.has(cleaned)) continue;
    exactSeen.add(cleaned);
    cleanedList.push(cleaned);
  }

  if (cleanedList.length <= 1) return cleanedList;

  // Pre-collect the cleanest version of every line/clause across all notes of the park
  const bestLineByKey = new Map();
  for (const text of cleanedList) {
    collectBestLinesByKey(text.split('\n'), bestLineByKey);
  }

  const meta = cleanedList.map((text) => {
    const lines = text.split('\n').map(normalizeNoteLineForContain).filter(Boolean);
    const joined = lines.join(' ');
    return { text, lines, lineSet: new Set(lines), joined };
  });

  const containedFiltered = [];
  for (let i = 0; i < meta.length; i++) {
    const a = meta[i];
    if (!a.joined) continue;
    let isContainedInFuller = false;
    for (let j = 0; j < meta.length; j++) {
      if (i === j) continue;
      const b = meta[j];
      if (b.joined.length <= a.joined.length) continue;
      const allLinesInB = a.lines.length > 0 && a.lines.every((ln) => (
        b.lineSet.has(ln) || (ln.length >= 12 && b.joined.includes(ln))
      ));
      if (allLinesInB || (a.joined.length >= 15 && b.joined.includes(a.joined))) {
        isContainedInFuller = true;
        break;
      }
    }
    if (!isContainedInFuller) containedFiltered.push(a.text);
  }

  // Park-wide line-level & clause-level seen-set deduplication (preserves fuller notes while eliminating partial overlap)
  const parkSeenLines = new Set();
  const parkSeenClauses = new Set();
  const kept = [];
  for (const text of containedFiltered) {
    const outLines = [];
    let hasContentLine = false;
    for (const rawLine of text.split('\n')) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        if (outLines.length > 0 && outLines[outLines.length - 1] !== '') outLines.push('');
        continue;
      }
      const dedupedLine = dedupeSemicolonClausesInLine(trimmed, parkSeenClauses);
      if (!dedupedLine) continue;
      const lk = normalizeNoteLineForDedupeKey(dedupedLine);
      if (!lk || parkSeenLines.has(lk) || parkSeenClauses.has(lk)) continue;
      const chosenLine = pickCleanerNoteLine(dedupedLine, bestLineByKey.get(lk));
      parkSeenLines.add(lk);
      registerNoteLineClauseKeys(chosenLine, parkSeenClauses);
      outLines.push(chosenLine);
      if (!isPureNoteSectionHeading(chosenLine)) hasContentLine = true;
    }
    while (outLines.length && outLines[outLines.length - 1] === '') outLines.pop();
    if (outLines.length && hasContentLine) {
      kept.push(outLines.join('\n').trim());
    }
  }
  return kept;
}

export const TICKET_NOTE_GROUP_SPECS = Object.freeze([
  { key: 'height_age', title: 'Chiều cao / độ tuổi' },
  { key: 'usage_conditions', title: 'Điều kiện sử dụng' },
  { key: 'inclusions', title: 'Bao gồm / không bao gồm' },
  { key: 'packages', title: 'Gói riêng' }
]);

const NOTE_GROUP_HEIGHT_AGE_RE = /\b(?:chieu\s*cao|do\s*tuoi|duoi\s*1\s*m|tren\s*1\s*m|1\s*m\s*[-–~]\s*1\s*m\s*[34]|100\s*[-–~]\s*140\s*cm|>=?\s*1\s*m\s*4|nguoi\s*(?:cao|lon)\s*tuoi|khach\s*cao\s*tuoi|\bnct\b|nguoi\s*lon\s*\(nl\)|tre\s*em\s*\(te\)|tu\s*\d+\s*tuoi|tren\s*\d+\s*tuoi|moc\s*nct|nam\s*sinh|giay\s*to\s*tuy\s*than|cccd|can\s*cuoc|giay\s*khai\s*sinh)\b/;
const NOTE_GROUP_INCLUSIONS_RE = /\b(?:bao\s*gom|khong\s*bao\s*gom|da\s*bao\s*gom|chua\s*bao\s*gom|qua\s*tang|tang\s*kem|uu\s*tien\s*xem|khong\s*gioi\s*han\s*so\s*luot|gioi\s*han\s*so\s*lan|tru\s*dich\s*vu|bao\s*tang\s*sap|ham\s*ruou)\b/;
const NOTE_GROUP_PACKAGES_RE = /\b(?:combo|wowpass|wow\s*pass|fast\s*pass|fastpass|buggy|buffet|voucher\s*am\s*thuc|f&b|tau\s*hoa|muong\s*hoa|xe\s*truot|mang\s*truot|leo\s*nui|gia\s*gop|goi\s*rieng|after\s*glow|kiss\s*of\s*the\s*sea|safari|aquatopia|exotica|shuttle)\b/;

function inferHeadingGroupKey(normHeading) {
  if (/chieu\s*cao|do\s*tuoi|tre\s*em|nguoi\s*cao\s*tuoi/.test(normHeading)) return 'height_age';
  if (/bao\s*gom|khong\s*bao\s*gom/.test(normHeading)) return 'inclusions';
  if (/goi\s*rieng|combo|wowpass/.test(normHeading)) return 'packages';
  return 'usage_conditions';
}

function classifyTicketNoteLine(lineText, activeHeadingGroup = '') {
  const norm = normalizeNoteLineForContain(lineText);
  if (!norm) return 'usage_conditions';
  if (NOTE_GROUP_HEIGHT_AGE_RE.test(norm)) return 'height_age';
  if (NOTE_GROUP_INCLUSIONS_RE.test(norm)) return 'inclusions';
  if (NOTE_GROUP_PACKAGES_RE.test(norm)) return 'packages';
  if (activeHeadingGroup) return activeHeadingGroup;
  return 'usage_conditions';
}

/**
 * Splits deduplicated park-level notes into clean, line-by-line bullet groups
 * keyed by source topic headings (Chiều cao / độ tuổi, Điều kiện sử dụng,
 * Bao gồm / không bao gồm, Gói riêng).
 * Strictly preserves 100% verbatim source wording (never alters NCT 70 age thresholds).
 */
export function groupTicketNotesForDisplay(rawNotes = []) {
  const dedupedBlocks = dedupeTicketNotesList(rawNotes);
  if (!dedupedBlocks.length) return [];

  const buckets = new Map(TICKET_NOTE_GROUP_SPECS.map((sp) => [sp.key, []]));
  const emittedByKey = new Map();
  const emittedClauseKeys = new Set();

  for (const block of dedupedBlocks) {
    let activeHeadingGroup = '';
    for (const rawLine of block.split('\n')) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      if (isPureNoteSectionHeading(trimmed)) {
        activeHeadingGroup = inferHeadingGroupKey(normalizeNoteLineForContain(trimmed));
        continue;
      }
      const rawDisplay = stripLeadingBulletForDisplay(trimmed);
      const displayLine = dedupeSemicolonClausesInLine(rawDisplay, emittedClauseKeys);
      if (!displayLine) continue;
      const dedupeKey = normalizeNoteLineForDedupeKey(displayLine);
      if (!dedupeKey) continue;
      if (emittedByKey.has(dedupeKey)) {
        const ref = emittedByKey.get(dedupeKey);
        const list = buckets.get(ref.grpKey);
        list[ref.idx] = pickCleanerNoteLine(list[ref.idx], displayLine);
        continue;
      }
      if (emittedClauseKeys.has(dedupeKey)) continue;
      const grpKey = classifyTicketNoteLine(displayLine, activeHeadingGroup);
      const list = buckets.get(grpKey);
      emittedByKey.set(dedupeKey, { grpKey, idx: list.length });
      list.push(displayLine);
      registerNoteLineClauseKeys(displayLine, emittedClauseKeys);
    }
  }

  return TICKET_NOTE_GROUP_SPECS
    .map((sp) => ({ key: sp.key, title: sp.title, items: buckets.get(sp.key) || [] }))
    .filter((g) => g.items.length > 0);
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

const CONDITION_ROW_PREFIX_RE = /^(?:luu\s*y|dieu\s*kien|quy\s*dinh|chu\s*y|ghi\s*chu|chinh\s*sach|huong\s*dan|gio\s*mo\s*cua|thoi\s*gian\s*(?:mo\s*cua|hoat\s*dong|ap\s*dung)|thoi\s*han|ve\s*qr|ma\s*qr|xuat\s*ve|hoan\s*huy|khong\s*hoan|ap\s*dung\s*(?:tu|cho|ngay)|chieu\s*cao|do\s*tuoi|tre\s*em\s*(?:duoi|<)\s*1\s*m|duoi\s*1\s*m|<=\s*1\s*m|<\s*1\s*m|1\s*m\s*[-–~]\s*1\s*m\s*4|>=\s*1\s*m\s*4)\b/;
const CONDITION_KEYWORD_RE = /\b(?:qr\s*code|ma\s*qr|xuat\s*ve|hoan\s*huy|khong\s*hoan|gio\s*mo\s*cua|thoi\s*gian\s*(?:mo\s*cua|hoat\s*dong)|quy\s*dinh|dieu\s*kien|luu\s*y|chieu\s*cao|do\s*tuoi|mang\s*theo\s*cccd|giay\s*khai\s*sinh)\b/;
const EXPLICIT_FREE_RE = /\b(?:mien\s*phi|free)\b/;
const USE_DATE_REQUIRED_RE = /\b(?:cuoi\s*tuan|ngay\s*thuong|t2\s*[-–~]\s*t6|t7|chu\s*nhat|\bcn\b|thu\s*[2-7]|ngay\s*le|le\s*tet|cao\s*diem|thap\s*diem|theo\s*ngay|ngay\s*su\s*dung|weekday|weekend|holiday|peak\s*season)\b/;
const SELLABLE_TICKET_NOUN_RE = /\b(?:ve\s+(?:vao|cap|cong|vui|tham|tron|combo|show|buffet|nguoi|tre)|cap\s*treo|combo|buffet|vao\s*cong|tham\s*quan|tron\s*goi|tau\s*hoa|xe\s*truot|show|thuy\s*cung|safari|aquatopia|kiss\s*of\s*the\s*sea|cau\s*hon|bao\s*tang|vong\s*quay|nguoi\s*lon|tre\s*em|nguoi\s*(?:cao|lon)\s*tuoi)\b/;

export function isTicketConditionOrNoteText(rawText) {
  const s = String(rawText || '').trim();
  if (!s) return false;
  if (isBoilerplateNote(s)) return true;
  const norm = stripDiacritics(s);
  if (!norm) return false;
  if (CONDITION_ROW_PREFIX_RE.test(norm)) return true;
  // Pure opening-hours line like "08:00 - 17:30 hàng ngày" or "8h00 - 18h00"
  if (/\b\d{1,2}\s*[:h]\s*\d{2}\s*[-–~]\s*\d{1,2}\s*[:h]\s*\d{2}\b/.test(norm) && !SELLABLE_TICKET_NOUN_RE.test(norm)) {
    return true;
  }
  // Pure height/age policy statement (e.g. "Trẻ em dưới 1m miễn phí; 1m - 1m4 tính vé trẻ em; >= 1m4 tính người lớn")
  if (/(?:<\s*1\s*m|duoi\s*1\s*m|1\s*m\s*[-–~]\s*1\s*m\s*4|>=\s*1\s*m\s*4|\b\d{2,3}\s*[-–~]\s*\d{2,3}\s*cm\b)/.test(norm)) {
    const hasPolicyVerb = /\b(?:mien\s*phi|tinh\s*ve|ap\s*dung|quy\s*dinh|chieu\s*cao|do\s*tuoi|duoi\s*\d+\s*tuoi)\b/.test(norm);
    if (hasPolicyVerb && !/^(?:ve|cap\s*treo|combo|buffet)\b/.test(norm)) return true;
  }
  // Long explanatory note containing QR/policy keywords without being a concise ticket SKU
  if (CONDITION_KEYWORD_RE.test(norm) && !/^(?:ve|cap\s*treo|combo|buffet|goi)\b/.test(norm)) {
    return true;
  }
  return false;
}

export function isExplicitFreePrice(rawPrice, contextText = '') {
  const ctxNorm = stripDiacritics(contextText || '');
  const rawStr = String(rawPrice ?? '').trim();
  const rawNorm = stripDiacritics(rawStr);
  if (EXPLICIT_FREE_RE.test(rawNorm)) return true;
  if ((rawPrice === 0 || /^0\s*(?:d|đ|vnd|vnđ)?$/i.test(rawStr)) && EXPLICIT_FREE_RE.test(ctxNorm)) {
    return true;
  }
  return false;
}

export function isAnomalousTicketPrice(n, contextText = '') {
  const num = typeof n === 'number' ? n : Number(String(n ?? '').replace(/[^\d]/g, ''));
  if (!Number.isSafeInteger(num) || num <= 0) return false;
  if (isDateMasqueradingAsPrice(num)) return true;
  // Reject absurdly large single-ticket numbers (> 20M VND) or non-500đ tail artifacts (e.g. 30.000.031, 31.114)
  if (num > 20000000) return true;
  if (num % 500 !== 0) return true;
  // Reject tiny numbers < 10.000đ when paired with condition/height/QR context (e.g. 1000 from "1m" or "100cm")
  if (num < 10000 && CONDITION_KEYWORD_RE.test(stripDiacritics(contextText || ''))) return true;
  return false;
}

export function detectTicketRequiresUseDate(ticketOrRow) {
  if (!ticketOrRow || typeof ticketOrRow !== 'object') return false;
  if (ticketOrRow.requiresUseDate === true) return true;
  const parts = [
    ticketOrRow.title,
    ticketOrRow.group,
    ticketOrRow.label,
    ticketOrRow.condition,
    ticketOrRow.shortDesc,
    ...(Array.isArray(ticketOrRow.notes) ? ticketOrRow.notes : []),
    ...(Array.isArray(ticketOrRow.conditions) ? ticketOrRow.conditions : []),
    ...(Array.isArray(ticketOrRow.prices) ? ticketOrRow.prices.flatMap((p) => [p?.group, p?.label, p?.condition]) : [])
  ].filter(Boolean).join(' ');
  return USE_DATE_REQUIRED_RE.test(stripDiacritics(parts));
}

export function extractAudienceThreshold(label = '', condition = '', parkContext = '') {
  const hay = `${label || ''} ${condition || ''}`.trim();
  const norm = stripDiacritics(hay);
  if (!norm) return '';
  const parkNorm = stripDiacritics(`${parkContext || ''} ${hay}`);
  const isBaNaOrSunWorld = /\bba\s*na\b|\bbanahills\b|\bsun\s*world\b|\bsunworld\b/.test(parkNorm);
  const isSenior = /\bnguoi\s*(?:cao|lon)\s*tuoi\b|\bnct\b/.test(norm);
  // Chốt [11.2] Bà Nà: tuyệt đối không hardcode >= 60 tuổi hay tự chốt >=70/>70
  if (isSenior && isBaNaOrSunWorld) return SUNWORLD_SENIOR_THRESHOLD_LABEL;
  const heightRange = hay.match(/(?:>=|<=|>|<|từ|dưới|trên)?\s*\d(?:[.,]\d{1,2})?\s*m\d?(?:\s*[-–~]\s*\d(?:[.,]\d{1,2})?\s*m\d?)?|\b\d{2,3}\s*[-–~]\s*\d{2,3}\s*cm\b|(?:>=|<=|>|<)\s*\d{2,3}\s*cm\b/i);
  if (heightRange) return heightRange[0].replace(/\s+/g, ' ').trim();
  const ageRange = hay.match(/(?:>=|<=|>|<|từ|dưới|trên)?\s*\d{1,2}\s*(?:[-–~]\s*\d{1,2}\s*)?(?:tuổi|t\b)/i);
  if (ageRange) return ageRange[0].replace(/\s+/g, ' ').trim();
  if (isSenior) return SUNWORLD_SENIOR_THRESHOLD_LABEL;
  if (/\btre\s*em\b|\bte\b/.test(norm)) return '1m – 1m4';
  if (/\bnguoi\s*lon\b|\bnl\b/.test(norm)) return '>= 1m4';
  return '';
}

export function computeTicketCartSummary(selectedItems = [], { markup = 0, todayIso = getTodayIsoVn() } = {}) {
  const extra = Math.max(0, Math.round(Number(markup) || 0));
  let confirmedTotal = 0;
  let hasPriced = false;
  let hasUnpriced = false;
  let unpricedCount = 0;
  let totalQty = 0;
  let missingUseDate = false;
  let hasExpiredBlocked = false;
  let hasClosedSeasonBlocked = false;
  let blockedUnavailableCount = 0;
  const lines = [];
  const blockedLines = [];

  for (const item of (Array.isArray(selectedItems) ? selectedItems : [])) {
    if (!item || typeof item !== 'object') continue;
    const qty = Math.max(0, Math.floor(Number(item.qty || 0)));
    if (qty <= 0) continue;
    totalQty += qty;
    const needsDate = Boolean(item.requiresUseDate);
    const useDate = String(item.useDate || '').trim();
    if (needsDate && !useDate) missingUseDate = true;

    const avail = evaluateTicketRowAvailability(item, useDate, todayIso);
    if (avail.isExpired || avail.isClosedSeason) {
      if (avail.isExpired) hasExpiredBlocked = true;
      if (avail.isClosedSeason) hasClosedSeasonBlocked = true;
      blockedUnavailableCount += qty;
      const blockedLine = {
        ...item,
        qty,
        unitCtvPrice: null,
        lineTotal: null,
        priceStatus: avail.status,
        availabilityStatus: avail.status,
        availabilityReason: avail.reason
      };
      blockedLines.push(blockedLine);
      lines.push(blockedLine);
      continue;
    }

    const isFree = item.priceStatus === 'FREE' || (item.isFree === true && item.ctvPrice === 0);
    // STRICT: Only use ctvPrice (NEVER fall back to publicPrice / retailPrice for CTV total!)
    const rawCtv = item.ctvPrice !== undefined ? item.ctvPrice : (item.agencyPrice > 0 ? item.agencyPrice : null);
    const validCtv = (rawCtv !== null && rawCtv !== undefined && Number.isSafeInteger(Number(rawCtv)) && Number(rawCtv) > 0 && !isAnomalousTicketPrice(Number(rawCtv)))
      ? Number(rawCtv)
      : null;

    if (isFree) {
      hasPriced = true;
      lines.push({ ...item, qty, unitCtvPrice: 0, lineTotal: 0, priceStatus: 'FREE', availabilityStatus: 'AVAILABLE' });
    } else if (validCtv !== null) {
      hasPriced = true;
      const unitCtvPrice = validCtv + extra;
      const lineTotal = unitCtvPrice * qty;
      confirmedTotal += lineTotal;
      lines.push({ ...item, qty, unitCtvPrice, lineTotal, priceStatus: 'CONFIRMED', availabilityStatus: 'AVAILABLE' });
    } else {
      hasUnpriced = true;
      unpricedCount += qty;
      lines.push({ ...item, qty, unitCtvPrice: null, lineTotal: null, priceStatus: 'CONFIRM_SALES', availabilityStatus: 'AVAILABLE' });
    }
  }

  let summaryLabel = 'Tổng tạm tính';
  if (hasExpiredBlocked || hasClosedSeasonBlocked) {
    summaryLabel = hasClosedSeasonBlocked
      ? 'Có vé tạm đóng theo ngày đã chọn'
      : 'Có vé đã hết hạn theo nguồn';
  } else if (missingUseDate) {
    summaryLabel = 'Chọn ngày sử dụng để tính tổng';
  } else if (hasPriced && hasUnpriced) {
    summaryLabel = 'Tạm tính phần đã có giá';
  } else if (!hasPriced && hasUnpriced) {
    summaryLabel = 'Chờ Sales xác nhận';
  }

  return {
    confirmedTotal: missingUseDate ? null : confirmedTotal,
    hasPriced,
    hasUnpriced,
    unpricedCount,
    totalQty,
    missingUseDate,
    hasExpiredBlocked,
    hasClosedSeasonBlocked,
    blockedUnavailableCount,
    summaryLabel,
    lines,
    blockedLines
  };
}

const CANONICAL_PARKS = [
  { key: 'sunworld_fansipan', rx: /\bfansipan\b|\bphan\s*xi\s*pang\b|\bmuong\s*hoa\b|\bvan\s*sam\b/, dest: 'Sa Pa' },
  { key: 'sunworld_ba_na_hills', rx: /\bba\s*na\b|\bbanahills\b|\bcau\s*vang\b/, dest: 'Đà Nẵng' },
  { key: 'sunworld_hon_thom', rx: /\bhon\s*thom\b|\baquatopia\b|\bexotica\b|\bsun\s*world\b.*\bphu\s*quoc\b|\bsunworld\b.*\bphu\s*quoc\b|\bphu\s*quoc\b.*\bsun\s*world\b|\bphu\s*quoc\b.*\bsunworld\b/, dest: 'Phú Quốc' },
  { key: 'sunworld_ha_long', rx: /\b(?:sun\s*world|sunworld|cong\s*vien\s*rong|dragon\s*park|typhoon|nu\s*hoang|sun\s*wheel)\b.*\bha\s*long\b|\bha\s*long\s*(?:complex|park)\b/, dest: 'Hạ Long' },
  { key: 'sunworld_ba_den', rx: /\bba\s*den\b/, dest: 'Tây Ninh' },
  { key: 'sunworld_cat_ba', rx: /\bcat\s*ba\b/, dest: 'Hải Phòng' },
  { key: 'sunworld_sam_son', rx: /\bsam\s*son\b/, dest: 'Thanh Hóa' },
  { key: 'sunworld_ha_nam', rx: /\bha\s*nam\b/, dest: 'Hà Nam' },
  { key: 'vinwonders_nha_trang', rx: /\bnha\s*trang\b|\bhon\s*tre\b|\bvinpearl\s*harbour\b/, dest: 'Nha Trang' },
  { key: 'vinwonders_nam_hoi_an', rx: /\bnam\s*hoi\s*an\b|\bnam\b.*\bhoi\s*an\b|\bwonders\s*(?:ngon|go)\b|\bsunset\s*(?:go|premium)\b/, dest: 'Hội An' },
  { key: 'grand_world_phu_quoc', rx: /\bgrand\s*world\b|\bgrandworld\b|\bbao\s*tang\s*gau\b(?!.*\bcombo\s*venice\b)|\bvenice\s*water\s*taxi\b|\btour\s*daily\s*grand/, dest: 'Phú Quốc' },
  { key: 'vinwonders_phu_quoc', rx: /\bvinwonders\b.*\bphu\s*quoc\b|\bphu\s*quoc\b.*\bvinwonders\b|\bsafari\b|\bcombo\s*venice\b|\bmeet\s*&\s*greet\b|\bnhot\s*nguoi\s*tha\s*thu\b|\blang\s*nghe\s*ky\s*uc\s*viet\b|\bdang\s*xua\s*hon\s*viet\b|\bvinwonders\b.*\b(?:combo|fastpass|buggy|buffet|tieu\s*chuan|all\s*in\s*one|ve\s*vao\s*cua)\b/, dest: 'Phú Quốc' },
  { key: 'vinwonders_cua_hoi', rx: /\bcua\s*hoi\b/, dest: 'Nghệ An' },
  { key: 'ky_uc_hoi_an', rx: /\bky\s*uc\s*hoi\s*an\b|\bhoi\s*an\s*memories\b/, dest: 'Hội An' },
  { key: 'nui_than_tai', rx: /\bthan\s*tai\b/, dest: 'Đà Nẵng' },
  { key: 'asia_park_da_nang', rx: /\basia\s*park\b|\bdowntown\b.*\bda\s*nang\b|\bda\s*nang\s*downtown\b/, dest: 'Đà Nẵng' },
  { key: 'kiss_of_the_sea', rx: /\bkiss\s*of\s*the\s*sea\b|\bnu\s*hon\s*cua\s*bien\b|\bcau\s*hon\b/, dest: 'Phú Quốc' }
];

const REAL_PARK_NOUN_RE = /\b(?:sun\s*world|sunworld|vinwonders|vinpearl|safari|grand\s*world|asia\s*park|downtown|ky\s*uc|memories|than\s*tai|kiss\s*of\s*the\s*sea|nu\s*hon|cau\s*hon|suoi\s*tien|dam\s*sen|ba\s*na|fansipan|phan\s*xi\s*pang|hon\s*thom|hon\s*tre|ba\s*den|ha\s*long|cat\s*ba|sam\s*son|ha\s*nam|cua\s*hoi|nam\s*hoi\s*an|vu\s*yen|wave\s*park|water\s*park|harbour|aquatopia|dragon\s*park|typhoon|park|land|world|resort|khu\s*du\s*lich|khu\s*vui\s*choi|cong\s*vien|thuy\s*cung|vuon\s*thu|show|du\s*thuyen|suoi\s*khoang|thung\s*lung|dambri|langbiang|dao)\b/;
const PURE_PRICE_OR_TOKEN_RE = /^(?:[\d.,\s]+(?:d|đ|vnd|vnđ|k|cm|m|tuoi|t)?|[—–\-/\\|+*:=<>()[\]\s]+|(?:>=|<=|>|<|tu|duoi|tren)?\s*\d+(?:[.,]\d+)?\s*(?:cm|m|tuoi|t)(?:\s*[-–~]\s*\d+(?:[.,]\d+)?\s*(?:cm|m|tuoi|t)?)?)$/i;
const SUB_ROW_TICKET_RE = /^(?:(?:ve|gia\s*ve|goi|hang\s*ve)\s+)?(?:cap\s*treo|vao\s*cong|vao\s*cua|tham\s*quan|vui\s*choi|tron\s*goi|tieu\s*chuan|uu\s*dai|khuyen\s*mai|combo|buffet|an\s*trua|an\s*toi|set\s*menu|tau\s*hoa|xe\s*truot|xe\s*dien|shuttle|du\s*luon|tro\s*choi|khu\s*vuc|bao\s*tang\s*sap|vong\s*quay|nguoi\s*lon|tre\s*em|nguoi\s*(?:cao|lon)\s*tuoi|khach\s*(?:dia\s*phuong|ngoai\s*tinh|quoc\s*te|noi\s*dia)|hoc\s*sinh|sinh\s*vien|chieu\s*cao|duoi\s*1m|tren\s*1m|1m\s*[-–]|tu\s*1m|bang\s*gia|loai\s*ve|doi\s*tuong|ghi\s*chu|dieu\s*kien|gia\s*(?:cong\s*bo|dai\s*ly|ctv))\b/;

const TICKET_HEADER_ROW_RE = /^(?:stt|loai\s*ve|hang\s*ve|nhom\s*ve|ngay\s*ap\s*dung|thoi\s*gian\s*ap\s*dung|gia\s*cong\s*bo|gia\s*niem\s*yet|gia\s*ban\s*le|gia\s*dai\s*ly|gia\s*ctv|gia\s*net|ghi\s*chu|dieu\s*kien|doi\s*tuong|san\s*pham|dich\s*vu|bang\s*gia(?:\s*ve)?|khu\s*vuc|chuong\s*trinh|noi\s*dung)$/;
const BRAND_PREFIX_STRIP_RE = /^(?:(?:ve\s+)?(?:vinwonders?|vinpearl|sun\s*world|sunworld)(?:\s*[·•\-–—:/|]\s*|\s+))+/;

export function isTicketHeaderRowTitle(rawTitle) {
  const cleaned = cleanTicketTitle(rawTitle || '');
  if (!cleaned) return true;
  const norm = stripDiacritics(cleaned)
    .replace(/[·•\-–—:/|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return true;
  if (TICKET_HEADER_ROW_RE.test(norm)) return true;
  // Also catch park-prefixed header garbage like "VinWonders · LOẠI VÉ", "VinWonders - NGÀY ÁP DỤNG", "SunWorld · GIÁ CÔNG BỐ"
  const strippedBrand = stripDiacritics(cleaned)
    .replace(BRAND_PREFIX_STRIP_RE, '')
    .replace(/^[·•\-–—:/|\s]+|[·•\-–—:/|\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (strippedBrand && strippedBrand !== norm && TICKET_HEADER_ROW_RE.test(strippedBrand)) {
    return true;
  }
  // Catch combined header cells like "LOẠI VÉ | NGÀY ÁP DỤNG | GIÁ CÔNG BỐ"
  const segments = stripDiacritics(cleaned)
    .replace(BRAND_PREFIX_STRIP_RE, '')
    .split(/[·•|/;]+/)
    .map((s) => s.replace(/^[\-–—:\s]+|[\-–—:\s]+$/g, '').trim())
    .filter(Boolean);
  if (segments.length > 0 && segments.every((seg) => TICKET_HEADER_ROW_RE.test(seg))) {
    return true;
  }
  return false;
}

export function isTicketSubRowTitle(rawTitle) {
  const cleaned = cleanTicketTitle(rawTitle || '');
  if (!cleaned) return true;
  const norm = stripDiacritics(cleaned);
  if (!norm) return true;
  if (PURE_PRICE_OR_TOKEN_RE.test(norm)) return true;
  if (isTicketHeaderRowTitle(cleaned)) return true;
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

function sanitizeSinglePrice(raw, contextText = '') {
  if (raw === null || raw === undefined || raw === '') return 0;
  let num = 0;
  if (typeof raw === 'number') {
    num = Number.isFinite(raw) ? Math.round(raw) : 0;
  } else {
    let cleaned = stripDateTokensBeforePriceParse(String(raw));
    // Strip height/age/time tokens before extracting currency digits to avoid concatenation (e.g. 31.114, 30.000.031)
    cleaned = cleaned
      .replace(/\b\d{1,2}\s*[:h]\s*\d{2}\b/gi, ' ')
      .replace(/(?:>=|<=|>|<)?\s*\d(?:[.,]\d{1,2})?\s*m\d?\b/gi, ' ')
      .replace(/\b\d{2,3}\s*cm\b/gi, ' ')
      .replace(/\b\d{1,2}\s*(?:tuổi|tuoi)\b/gi, ' ');
    // Extract individual formatted number tokens instead of merging unrelated numbers across the string
    const tokens = cleaned.match(/\d{1,3}(?:[.,]\d{3})+|\d{4,9}/g) || [];
    if (tokens.length === 1) {
      num = Number(tokens[0].replace(/[^\d]/g, ''));
    } else if (tokens.length > 1) {
      // Pick first valid non-anomalous currency token; if none valid, reject as 0
      for (const tok of tokens) {
        const cand = Number(tok.replace(/[^\d]/g, ''));
        if (Number.isSafeInteger(cand) && cand >= 10000 && !isAnomalousTicketPrice(cand, contextText)) {
          num = cand;
          break;
        }
      }
    } else {
      num = 0;
    }
  }
  if (!Number.isSafeInteger(num) || num <= 0) return 0;
  if (isAnomalousTicketPrice(num, contextText)) return 0;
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

export function pickTicketCardFromPrice(ticket, { todayIso = getTodayIsoVn(), useDateIso = '' } = {}) {
  if (!ticket || typeof ticket !== 'object') return 0;
  const rows = Array.isArray(ticket.prices) ? ticket.prices : [];
  const agencyRows = [];
  const allValidRows = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    // T27-M03: Never display expired ticket prices as card "Giá CTV từ ..."
    if (evaluateTicketRowAvailability(row, useDateIso, todayIso).isExpired) continue;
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
  return normalizeTicketDisplayText(
    stripDateTokensBeforePriceParse(title)
      .replace(/\s*\(\s*\)\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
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

function isPurePriceCellValue(raw) {
  const s = normalizeTicketDisplayText(raw);
  if (!s) return false;
  if (PURE_PRICE_OR_TOKEN_RE.test(stripDiacritics(s))) return true;
  if (sanitizeSinglePrice(s) >= 10000) {
    const leftover = s.replace(/[\d.,\sđdvndVNĐkK/–—-]+/g, '').trim();
    if (leftover.length <= 2) return true;
  }
  return false;
}

function sanitizePriceRow(pr, fallbackLabel = '', collectedConditions = null, parkContext = '') {
  if (!pr || typeof pr !== 'object') return null;
  const rawLbl = cleanTicketTitle(pr.label || '');
  const rawDetailInput = pr.detailNote ?? pr.ghiChu ?? pr.colJNote ?? pr.colINote ?? pr.note ?? pr.condition ?? pr.audience ?? '';
  const rawDetailMulti = normalizeTicketMultilineText(rawDetailInput);
  const rawCondMulti = isPurePriceCellValue(rawDetailMulti) ? '' : rawDetailMulti;
  const rawCond = rawCondMulti && !isBoilerplateNote(rawCondMulti) ? rawCondMulti : '';
  const useFallback = (!rawLbl || /^gi[aá]\s*v[eé]$/i.test(rawLbl)) && fallbackLabel && !PURE_PRICE_OR_TOKEN_RE.test(stripDiacritics(fallbackLabel));
  const label = normalizeTicketDisplayText((useFallback ? fallbackLabel : (rawLbl || String(pr.label || '').trim())));
  if (!label || isPurePriceCellValue(label) || isTicketHeaderRowTitle(label)) return null;

  const contextText = `${label} ${rawCond}`;
  const explicitFree = pr.isFree === true
    || pr.priceStatus === 'FREE'
    || isExplicitFreePrice(pr.ctvPrice ?? pr.agencyPrice, contextText);

  // Block QR / height / age / opening-hours / policy rows from ever becoming sellable ticket items
  // (Explicit free ticket rows marked isFree/FREE remain valid 0đ rows)
  if (!explicitFree && isTicketConditionOrNoteText(label)) {
    if (Array.isArray(collectedConditions) && !isBoilerplateNote(label)) {
      collectedConditions.push(label);
    }
    return null;
  }

  const rawCtvInput = pr.ctvPrice !== undefined ? pr.ctvPrice : pr.agencyPrice;
  const rawPubInput = pr.publicPrice !== undefined ? pr.publicPrice : pr.retailPrice;
  const hadRawCtvDigits = rawCtvInput !== null && rawCtvInput !== undefined && String(rawCtvInput).replace(/[^\d]/g, '').length > 0;
  const hadRawPubDigits = rawPubInput !== null && rawPubInput !== undefined && String(rawPubInput).replace(/[^\d]/g, '').length > 0;

  let retailPrice = sanitizeSinglePrice(rawPubInput, contextText);
  let agencyPrice = sanitizeSinglePrice(rawCtvInput, contextText);
  let pricePairAnomaly = Boolean(pr.pricePairAnomaly);
  let priceGuardReason = String(pr.priceGuardReason || '').trim();

  // Price Pair Guard: CTV/agency price must NEVER exceed public/retail price
  if (!explicitFree && agencyPrice > 0 && retailPrice > 0 && agencyPrice > retailPrice) {
    pricePairAnomaly = true;
    priceGuardReason = priceGuardReason || 'CTV_EXCEEDS_PUBLIC';
    agencyPrice = 0;
  }

  // If raw inputs had corrupt/anomalous numbers (e.g. 5012026, 15012026, 30000031, 31114) and both sanitized to 0 -> drop row
  const explicitConfirmSales = pr.priceStatus === 'CONFIRM_SALES' || pr.confirmSales === true || pricePairAnomaly;
  if (!explicitFree && retailPrice <= 0 && agencyPrice <= 0) {
    if (!explicitConfirmSales) return null;
    if (hadRawCtvDigits && !explicitConfirmSales) return null;
    if (hadRawPubDigits && !explicitConfirmSales) return null;
  }

  const ctvPrice = explicitFree ? 0 : (agencyPrice > 0 ? agencyPrice : null);
  const publicPrice = retailPrice > 0 ? retailPrice : null;
  const priceStatus = explicitFree
    ? 'FREE'
    : (ctvPrice !== null ? 'CONFIRMED' : 'CONFIRM_SALES');
  const requiresUseDate = detectTicketRequiresUseDate({ label, group: pr.group || pr.groupName || '', condition: rawCond, requiresUseDate: pr.requiresUseDate });
  const rawAud = normalizeTicketDisplayText(pr.audienceThreshold || '');
  const isStaleSeniorHardcode = /^>=?\s*60\s*(?:tuổi|tuoi|t)?$/i.test(rawAud) && /\b(?:ba\s*na|banahills|sun\s*world|sunworld|nguoi\s*(?:cao|lon)\s*tuoi|nct)\b/.test(stripDiacritics(`${parkContext} ${label}`));
  const audienceThreshold = isStaleSeniorHardcode
    ? SUNWORLD_SENIOR_THRESHOLD_LABEL
    : normalizeTicketDisplayText(rawAud || extractAudienceThreshold(label, rawCond, parkContext) || '');
  const useDate = String(pr.useDate || '').trim();
  const applyPeriodRaw = normalizeTicketDisplayText(pr.applyPeriodRaw || pr.applyPeriod || '');
  const validity = parseTicketValidityWindow(applyPeriodRaw, rawCond, label);
  const validFrom = String(pr.validFrom || validity.validFrom || '').trim();
  const validTo = String(pr.validTo || validity.validTo || '').trim();
  const isExpiredSource = pr.isExpiredSource === true || pr.isExpired === true || validity.isExpiredSource === true;
  const blackoutMonths = Array.isArray(pr.blackoutMonths) && pr.blackoutMonths.length
    ? [...new Set(pr.blackoutMonths.map(Number).filter((m) => m >= 1 && m <= 12))].sort((a, b) => a - b)
    : validity.blackoutMonths;

  const cleanRow = {
    label,
    retailPrice,
    agencyPrice,
    ctvPrice,
    publicPrice,
    priceStatus,
    requiresUseDate,
    unit: normalizeTicketDisplayText(pr.unit || 'vé') || 'vé'
  };
  if (useDate) cleanRow.useDate = useDate;
  if (applyPeriodRaw) cleanRow.applyPeriodRaw = applyPeriodRaw;
  if (validFrom) cleanRow.validFrom = validFrom;
  if (validTo) cleanRow.validTo = validTo;
  if (isExpiredSource) cleanRow.isExpiredSource = true;
  if (blackoutMonths.length) cleanRow.blackoutMonths = blackoutMonths;
  if (audienceThreshold) cleanRow.audienceThreshold = audienceThreshold;
  const group = normalizeTicketDisplayText(pr.group || pr.groupName || pr.category || '');
  if (group && !isTicketHeaderRowTitle(group)) cleanRow.group = group;
  if (rawCond) {
    cleanRow.condition = rawCond;
    cleanRow.detailNote = rawCond;
  }
  if (explicitFree) cleanRow.isFree = true;
  if (pricePairAnomaly) {
    cleanRow.pricePairAnomaly = true;
    cleanRow.priceGuardReason = priceGuardReason;
  }
  return cleanRow;
}

function extractCleanPricesFromRaw(raw, fallbackLabel = '', collectedConditions = null, parkContext = '') {
  const out = [];
  if (Array.isArray(raw.prices) && raw.prices.length) {
    for (const pr of raw.prices) {
      const row = sanitizePriceRow(pr, fallbackLabel, collectedConditions, parkContext);
      if (row) out.push(row);
    }
  } else {
    const topRetail = sanitizeSinglePrice(raw.publicPrice ?? raw.retailPrice, fallbackLabel);
    const topAgency = sanitizeSinglePrice(raw.ctvPrice ?? raw.agencyPrice, fallbackLabel);
    const explicitFree = raw.isFree === true || isExplicitFreePrice(raw.ctvPrice ?? raw.agencyPrice, fallbackLabel);
    if (topRetail > 0 || topAgency > 0 || explicitFree || raw.priceStatus === 'CONFIRM_SALES') {
      const row = sanitizePriceRow({
        label: fallbackLabel || raw.label || 'Giá vé',
        retailPrice: topRetail,
        agencyPrice: topAgency,
        ctvPrice: explicitFree ? 0 : (topAgency > 0 ? topAgency : null),
        publicPrice: topRetail > 0 ? topRetail : null,
        isFree: explicitFree,
        priceStatus: raw.priceStatus,
        requiresUseDate: raw.requiresUseDate,
        unit: raw.unit || 'vé',
        group: raw.group || raw.groupName || '',
        condition: raw.condition || '',
        detailNote: raw.detailNote || raw.ghiChu || raw.colINote || raw.note || ''
      }, fallbackLabel, collectedConditions, parkContext);
      if (row) out.push(row);
    }
  }
  return out;
}

function extractCleanNotesFromRaw(raw) {
  const rawNotes = [];
  if (Array.isArray(raw.notes)) {
    for (const n of raw.notes) {
      const s = dedupeMultilineNoteText(n);
      if (s && !isBoilerplateNote(s) && !isPurePriceCellValue(s)) rawNotes.push(s);
    }
  }
  if (Array.isArray(raw.conditions)) {
    for (const c of raw.conditions) {
      const s = dedupeMultilineNoteText(c);
      if (s && !isBoilerplateNote(s) && !isPurePriceCellValue(s)) rawNotes.push(s);
    }
  }
  return dedupeTicketNotesList(rawNotes);
}

function appendPricesAndNotesToBucket(bucket, cleanPrices, rawNotes, extraConditions = []) {
  for (const pr of cleanPrices) {
    const pKey = `${stripDiacritics(pr.group || '')}|${stripDiacritics(pr.label)}|${pr.retailPrice}|${pr.agencyPrice}|${pr.priceStatus}|${pr.unit}`;
    if (bucket._priceSeen.has(pKey)) continue;
    bucket._priceSeen.add(pKey);
    bucket.prices.push(pr);
  }
  for (const n of rawNotes) {
    if (!n || bucket._noteSeen.has(n)) continue;
    bucket._noteSeen.add(n);
    bucket.notes.push(n);
  }
  for (const c of extraConditions) {
    if (!c || bucket._condSeen.has(c)) continue;
    bucket._condSeen.add(c);
    bucket.conditions.push(c);
    if (!bucket._noteSeen.has(c)) {
      bucket._noteSeen.add(c);
      bucket.notes.push(c);
    }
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
    // Strictly reject header rows like "VinWonders · LOẠI VÉ", "LOẠI VÉ", "NGÀY ÁP DỤNG", "GIÁ CÔNG BỐ"
    if (isTicketHeaderRowTitle(cleanedTitle)) {
      const rescuePrices = extractCleanPricesFromRaw(raw, '', null, cleanedTitle);
      if (!rescuePrices.length) continue;
    }
    const matchedCanonical = CANONICAL_PARKS.find((p) => p.rx.test(stripDiacritics(`${cleanedTitle} ${rawDest}`)));
    const isCondRow = !matchedCanonical && isTicketConditionOrNoteText(cleanedTitle);
    const isSubRow = isCondRow || (!matchedCanonical && isTicketSubRowTitle(cleanedTitle));

    if (isSubRow) {
      const collectedConds = isCondRow && !isBoilerplateNote(cleanedTitle) ? [cleanedTitle] : [];
      const cleanPrices = isCondRow ? [] : extractCleanPricesFromRaw(raw, cleanedTitle, collectedConds, cleanedTitle);
      const rawNotes = extractCleanNotesFromRaw(raw);
      const parentKey = resolveExistingParentKey(raw, rawDest);
      if (parentKey && grouped.has(parentKey)) {
        appendPricesAndNotesToBucket(grouped.get(parentKey), cleanPrices, rawNotes, collectedConds);
      } else if (cleanPrices.length || rawNotes.length || collectedConds.length) {
        deferredSubRows.push({ raw, destination: rawDest, cleanPrices, rawNotes, collectedConds });
      }
      continue;
    }

    const groupKey = canonicalParkGroupKey(raw);
    const parkMeta = matchedCanonical || CANONICAL_PARKS.find((p) => p.key === groupKey);
    const destination = String(rawDest || parkMeta?.dest || 'Khác').trim() || 'Khác';
    const collectedConds = [];
    const cleanPrices = extractCleanPricesFromRaw(raw, '', collectedConds, `${cleanedTitle} ${groupKey}`);
    const rawNotes = extractCleanNotesFromRaw(raw);
    const rawShort = normalizeTicketDisplayText(raw.shortDesc || '');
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
        ...(raw.sourceGid || raw.gid ? { sourceGid: String(raw.sourceGid || raw.gid).trim() } : {}),
        contactName: String(raw.contactName || '').trim(),
        contactPhone: String(raw.contactPhone || '').trim(),
        prices: [],
        notes: [],
        conditions: [],
        requiresUseDate: false,
        active: true,
        updatedAt: String(raw.updatedAt || '').trim(),
        _priceSeen: new Set(),
        _noteSeen: new Set(),
        _condSeen: new Set()
      });
    }

    const bucket = grouped.get(groupKey);
    if (!bucket.thumbnail && raw.thumbnail) bucket.thumbnail = String(raw.thumbnail).trim();
    if (!bucket.mirrorDocId && raw.mirrorDocId) bucket.mirrorDocId = String(raw.mirrorDocId).trim();
    if (!bucket.sourceGid && (raw.sourceGid || raw.gid)) bucket.sourceGid = String(raw.sourceGid || raw.gid).trim();
    if (!bucket.shortDesc && cleanShort) bucket.shortDesc = cleanShort;
    if (!bucket.contactName && raw.contactName) bucket.contactName = String(raw.contactName).trim();
    if (!bucket.contactPhone && raw.contactPhone) bucket.contactPhone = String(raw.contactPhone).trim();
    if (!bucket.updatedAt && raw.updatedAt) bucket.updatedAt = String(raw.updatedAt).trim();
    if (raw.requiresUseDate === true) bucket.requiresUseDate = true;

    const existingConds = Array.isArray(raw.conditions)
      ? dedupeTicketNotesList(raw.conditions)
      : [];
    appendPricesAndNotesToBucket(bucket, cleanPrices, rawNotes, [...existingConds, ...collectedConds]);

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
      appendPricesAndNotesToBucket(grouped.get(targetKey), sub.cleanPrices, sub.rawNotes, sub.collectedConds || []);
    }
  }

  const out = [];
  for (const bucket of grouped.values()) {
    delete bucket._priceSeen;
    delete bucket._noteSeen;
    delete bucket._condSeen;
    // T21-M04.2: Strictly drop header-only titles and empty 0-ticket cards (e.g. "VinWonders · LOẠI VÉ 0 loại")
    // Preserve mirror-backed canonical park entries that load rows lazily from mirrorDocId.
    if (isTicketHeaderRowTitle(bucket.title)) continue;
    if (bucket.prices.length === 0 && !bucket.mirrorDocId) continue;
    bucket.notes = dedupeTicketNotesList(bucket.notes);
    bucket.conditions = dedupeTicketNotesList(bucket.conditions);
    bucket.cardFromPrice = pickTicketCardFromPrice(bucket);
    bucket.requiresUseDate = bucket.requiresUseDate || detectTicketRequiresUseDate(bucket);
    out.push(bucket);
  }
  return out;
}

/**
 * Extracts park-scoped general notes strictly for a single ticket park (zero cross-park mixing).
 * Returns compact `quickSummary` (top 2 concise lines) + `fullNotes` (all general notes for this park).
 */
export function extractParkQuickNotes(ticket, mirrorNorm = null) {
  if (!ticket || typeof ticket !== 'object') return { quickSummary: [], fullNotes: [] };
  const rawCollected = [];
  const collect = (raw) => {
    const txt = typeof raw === 'string'
      ? raw
      : (raw && typeof raw === 'object' ? (raw.t ?? raw.text ?? '') : '');
    if (txt) rawCollected.push(txt);
  };

  if (ticket.shortDesc) collect(ticket.shortDesc);
  if (Array.isArray(ticket.conditions)) ticket.conditions.forEach(collect);
  if (Array.isArray(ticket.notes)) ticket.notes.forEach(collect);
  if (Array.isArray(ticket.generalNotes)) ticket.generalNotes.forEach(collect);
  if (Array.isArray(mirrorNorm?.blocks)) {
    for (const blk of mirrorNorm.blocks) {
      if (blk && blk.type === 'text_block' && Array.isArray(blk.lines)) {
        const blkLines = [];
        for (const ln of blk.lines) {
          const txt = typeof ln === 'string'
            ? ln
            : (ln && typeof ln === 'object' ? (ln.t ?? ln.text ?? '') : '');
          if (txt) blkLines.push(txt);
        }
        if (blkLines.length) collect(blkLines.join('\n'));
      }
    }
  }

  const fullNotes = dedupeTicketNotesList(rawCollected);

  const quickSummary = [];
  const quickSeen = new Set();
  for (const n of fullNotes) {
    for (const rawLine of n.split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      const k = normalizeNoteLineForDedupeKey(line);
      if (!k || quickSeen.has(k)) continue;
      quickSeen.add(k);
      quickSummary.push(line.length > 140 ? `${line.slice(0, 137)}…` : line);
      if (quickSummary.length >= 2) break;
    }
    if (quickSummary.length >= 2) break;
  }

  return { quickSummary, fullNotes };
}

const MIRROR_NET_COL_RE = /\bnet\b|gia\s*net|gia\s*von|gia\s*nhap|chi\s*phi\s*von/;
const MIRROR_CTV_COL_RE = /\b(?:dai\s*ly|dl|ctv|cong\s*tac\s*vien)\b/;
const MIRROR_RETAIL_COL_RE = /\b(?:cong\s*bo|niem\s*yet|ban\s*le|retail|public|gia\s*le|tai\s*quay|gia\s*quay|khach\s*le)\b/;
const MIRROR_TYPE_COL_RE = /\b(?:loai\s*ve|hang\s*ve|san\s*pham|dich\s*vu|ten\s*ve|goi\s*ve|combo|chuong\s*trinh|noi\s*dung)\b/;
const MIRROR_NOTE_COL_RE = /\b(?:ghi\s*chu|dieu\s*kien|thong\s*tin|luu\s*y|ap\s*dung|chi\s*tiet|mo\s*ta|quy\s*dinh)\b/;
const MIRROR_AREA_COL_RE = /\b(?:khu\s*vuc|nhom\s*ve|nhom|diem\s*den|co\s*so|stt)\b/;

function normalizeAudienceTag(rawHeader) {
  let cleaned = stripDiacritics(rawHeader || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:gia|bang\s*gia|cong\s*bo|niem\s*yet|ban\s*le|retail|public|tai\s*quay|khach\s*le|dai\s*ly|dl|ctv|cong\s*tac\s*vien|vnd|vnđ)\b/g, ' ')
    .replace(/[·•|:/\\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    // Retry keeping parenthetical threshold info (e.g. "(>=1m4)", "(1m-1m4)", "(>=60t)")
    cleaned = stripDiacritics(rawHeader || '')
      .replace(/\b(?:gia|bang\s*gia|cong\s*bo|niem\s*yet|ban\s*le|retail|public|tai\s*quay|khach\s*le|dai\s*ly|dl|ctv|cong\s*tac\s*vien|vnd|vnđ)\b/g, ' ')
      .replace(/[·•|:/\\()\-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  if (!cleaned) return { key: 'default', label: '' };
  if (/^(?:nl|nguoi\s*lon)(?:\s+.*)?$/.test(cleaned)) return { key: 'nl', label: 'Người lớn' };
  if (/^(?:te|tre\s*em)(?:\s+.*)?$/.test(cleaned)) return { key: 'te', label: 'Trẻ em' };
  if (/^(?:nct|nguoi\s*(?:cao|lon)\s*tuoi|>=?\s*60\s*t?)(?:\s+.*)?$/.test(cleaned)) return { key: 'nct', label: 'Người lớn tuổi' };
  if (/^(?:>=?\s*140\s*cm?|>=?\s*1m4|>?\s*1\.4\s*m|nguoi\s*lon\s*>=?\s*140\s*cm?)$/.test(cleaned)) return { key: 'ge140', label: 'Người lớn (>=1m4)' };
  if (/^(?:100\s*140\s*cm?|1m\s*1m4|tre\s*em\s*100\s*140|tre\s*em\s*1m\s*1m4)$/.test(cleaned)) return { key: '100_140', label: 'Trẻ em (1m–1m4)' };
  const pretty = normalizeTicketDisplayText(
    String(rawHeader || '')
      .replace(/(?:giá|bảng\s*giá|công\s*bố|niêm\s*yết|bán\s*lẻ|tại\s*quầy|đại\s*lý|đl|ctv|cộng\s*tác\s*viên)/gi, '')
      .replace(/^[\s·•|:/\\-]+|[\s·•|:/\\-]+$/g, '')
  );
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
      // Preserve intentional newlines (e.g. merged multi-line notes in column I)
      const text = normalizeTicketMultilineText(cell?.t ?? cell?.text ?? '');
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

function trimEmptyGridColumns(grid, colCount) {
  const activeCols = [];
  for (let c = 0; c < colCount; c++) {
    let nonEmpty = false;
    for (let r = 0; r < grid.length; r++) {
      if (String(grid[r]?.[c] || '').trim()) {
        nonEmpty = true;
        break;
      }
    }
    if (nonEmpty) activeCols.push(c);
  }
  if (!activeCols.length) return { grid: [], colCount: 0 };
  const nextGrid = grid.map((row) => activeCols.map((c) => String(row?.[c] || '').trim()));
  return { grid: nextGrid, colCount: activeCols.length };
}

function profileMirrorColumn(grid, c, hr) {
  let nonEmpty = 0;
  let priceHits = 0;
  let textHits = 0;
  let condHits = 0;
  for (let r = hr; r < grid.length; r++) {
    const val = normalizeTicketDisplayText(grid[r]?.[c] || '');
    if (!val) continue;
    nonEmpty++;
    if (isPurePriceCellValue(val)) {
      priceHits++;
    } else if (isTicketConditionOrNoteText(val)) {
      condHits++;
    } else if (val.length >= 3 && !/^\d{1,3}$/.test(val)) {
      textHits++;
    }
  }
  return {
    nonEmpty,
    priceHits,
    textHits,
    condHits,
    priceRatio: nonEmpty ? priceHits / nonEmpty : 0,
    textRatio: nonEmpty ? textHits / nonEmpty : 0,
    noteRatio: nonEmpty ? condHits / nonEmpty : 0
  };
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
      if (heading && !isPurePriceCellValue(heading) && !isTicketHeaderRowTitle(heading)) currentGroup = heading;
      continue;
    }
    if (blk.type !== 'table' || !Array.isArray(blk.rows) || !blk.rows.length) continue;

    const expanded = expandMirrorTableGrid(blk.rows);
    const { grid, colCount } = trimEmptyGridColumns(expanded.grid, expanded.colCount);
    if (!grid.length || colCount < 2) continue;

    let hr = Math.max(1, Math.min(Number(blk.hr ?? blk.headerRows ?? 1) || 1, grid.length - 1));
    // Auto-detect multi-row subheaders (e.g. Sun World Ba Na Hills B:G with NL/TE/NCT on row 2)
    const SUB_HEADER_CUE_RE = /\b(?:nl|te|nct|nguoi\s*lon|tre\s*em|nguoi\s*(?:cao|lon)\s*tuoi|cong\s*bo|dai\s*ly|ctv|niem\s*yet|>=?\s*1m4|1m\s*[-–~]\s*1m4|>=?\s*60)\b/;
    while (hr < Math.min(3, grid.length - 1)) {
      const rowCells = (grid[hr] || []).map((v) => String(v || '').trim()).filter(Boolean);
      const hasAnyPrice = rowCells.some((v) => isPurePriceCellValue(v));
      const cueHits = rowCells.filter((v) => SUB_HEADER_CUE_RE.test(stripDiacritics(v))).length;
      if (!hasAnyPrice && cueHits >= 2) {
        hr++;
      } else {
        break;
      }
    }

    const colHeaders = [];
    const colProfiles = [];
    for (let c = 0; c < colCount; c++) {
      const parts = [];
      for (let r = 0; r < hr; r++) {
        const val = normalizeTicketDisplayText(grid[r]?.[c] || '');
        if (val && !parts.includes(val)) parts.push(val);
      }
      colHeaders.push(parts.join(' · '));
      colProfiles.push(profileMirrorColumn(grid, c, hr));
    }

    let typeCol = -1;
    let periodCol = -1;
    let noteCol = -1;
    const areaCols = new Set();
    const ctvCols = [];
    const retailCols = [];
    const unknownNumericCols = [];

    for (let c = 0; c < colCount; c++) {
      const normH = stripDiacritics(colHeaders[c]);
      const prof = colProfiles[c];
      if (MIRROR_NET_COL_RE.test(normH)) continue; // Strictly block any NET column
      if (MIRROR_CTV_COL_RE.test(normH)) {
        ctvCols.push({ c, ...normalizeAudienceTag(colHeaders[c]) });
        continue;
      }
      if (MIRROR_RETAIL_COL_RE.test(normH)) {
        retailCols.push({ c, ...normalizeAudienceTag(colHeaders[c]) });
        continue;
      }
      if (MIRROR_TYPE_COL_RE.test(normH)) {
        if (typeCol < 0 && prof.priceRatio < 0.8) typeCol = c;
        continue;
      }
      if (/\b(?:ngay\s*ap\s*dung|thoi\s*gian\s*ap\s*dung|hieu\s*luc)\b/.test(normH)) {
        if (periodCol < 0 && prof.priceRatio < 0.8) periodCol = c;
        continue;
      }
      if (MIRROR_NOTE_COL_RE.test(normH)) {
        if (noteCol < 0 && prof.priceRatio < 0.8) noteCol = c;
        continue;
      }
      if (MIRROR_AREA_COL_RE.test(normH) && prof.priceRatio < 0.8) {
        areaCols.add(c);
        continue;
      }
      // Profile-scored numeric price column (e.g. VinWonders ">=140cm", "100-140", ">=60t" or unlabeled price col)
      if (prof.priceHits > 0 && prof.priceRatio >= 0.4) {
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

    // Profile-driven typeCol fallback: pick highest textRatio non-price column (NEVER blindly fall back to numeric col 0!)
    if (typeCol < 0) {
      let bestC = -1;
      let bestScore = -1;
      for (let c = 0; c < colCount; c++) {
        if (areaCols.has(c) || c === noteCol) continue;
        if (ctvCols.some((x) => x.c === c) || retailCols.some((x) => x.c === c)) continue;
        if (MIRROR_NET_COL_RE.test(stripDiacritics(colHeaders[c]))) continue;
        const prof = colProfiles[c];
        if (prof.priceRatio >= 0.3 || prof.textHits <= 0) continue;
        const score = prof.textRatio * 10 + (prof.textHits > 0 ? 1 : 0) - prof.noteRatio * 2;
        if (score > bestScore) {
          bestScore = score;
          bestC = c;
        }
      }
      typeCol = bestC;
    }
    if (typeCol < 0) continue;

    // Profile-driven noteCol fallback (prefer rightmost non-price text/note column such as column I)
    if (noteCol < 0) {
      for (let c = colCount - 1; c >= 0; c--) {
        if (c === typeCol || areaCols.has(c)) continue;
        if (ctvCols.some((x) => x.c === c) || retailCols.some((x) => x.c === c)) continue;
        if (MIRROR_NET_COL_RE.test(stripDiacritics(colHeaders[c]))) continue;
        const prof = colProfiles[c];
        if (prof.priceRatio < 0.2 && (prof.noteRatio >= 0.3 || (c > typeCol && prof.textRatio >= 0.35))) {
          noteCol = c;
          break;
        }
      }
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

    // Pre-scan pair inversion across table rows (Price Pair Guard)
    const pairGuardStats = pairs.map((pair) => {
      let compared = 0;
      let inverted = 0;
      for (let r = hr; r < grid.length; r++) {
        const row = grid[r] || [];
        const ag = pair.ctvCol >= 0 ? sanitizeSinglePrice(row[pair.ctvCol]) : 0;
        const rt = pair.retailCol >= 0 ? sanitizeSinglePrice(row[pair.retailCol]) : 0;
        if (ag > 0 && rt > 0) {
          compared++;
          if (ag > rt) inverted++;
        }
      }
      return { compared, inverted, tableMisaligned: compared > 0 && inverted / compared > 0.5 };
    });

    for (let r = hr; r < grid.length; r++) {
      const row = grid[r] || [];
      // Detect full-width group divider row inside table
      const distinctVals = [...new Set(row.map((x) => normalizeTicketDisplayText(x)).filter(Boolean))];
      const anyPrice = pairs.some((p) => (p.ctvCol >= 0 && sanitizeSinglePrice(row[p.ctvCol]) > 0) || (p.retailCol >= 0 && sanitizeSinglePrice(row[p.retailCol]) > 0));
      if (!anyPrice && distinctVals.length === 1) {
        const gTitle = cleanTicketTitle(distinctVals[0]);
        if (gTitle && !isPurePriceCellValue(gTitle) && !isTicketHeaderRowTitle(gTitle)) {
          currentGroup = gTitle;
        }
        continue;
      }
      if (!anyPrice) continue;

      const rawLabel = cleanTicketTitle(row[typeCol] || '');
      if (!rawLabel || isPurePriceCellValue(rawLabel) || isTicketHeaderRowTitle(rawLabel) || isTicketConditionOrNoteText(rawLabel)) continue;
      const periodRaw = periodCol >= 0 ? normalizeTicketDisplayText(row[periodCol] || '') : '';
      const condRaw = noteCol >= 0 ? normalizeTicketMultilineText(row[noteCol] || '') : '';
      const condition = condRaw && !isBoilerplateNote(condRaw) && !isPurePriceCellValue(condRaw) ? condRaw : '';
      const rowValidity = parseTicketValidityWindow(periodRaw, condition, rawLabel);
      const parkCtx = `${fallbackTicket?.title || ''} ${fallbackTicket?.parkGroupKey || ''} ${currentGroup}`;

      for (let pi = 0; pi < pairs.length; pi++) {
        const pair = pairs[pi];
        const guardStat = pairGuardStats[pi];
        const rawCtvCell = pair.ctvCol >= 0 ? row[pair.ctvCol] : '';
        const rawRtCell = pair.retailCol >= 0 ? row[pair.retailCol] : '';
        const ctx = `${rawLabel} ${pair.audience || ''} ${condition}`;
        const explicitFree = isExplicitFreePrice(rawCtvCell, ctx);
        let agencyPrice = pair.ctvCol >= 0 ? sanitizeSinglePrice(rawCtvCell, ctx) : 0;
        const retailPrice = pair.retailCol >= 0 ? sanitizeSinglePrice(rawRtCell, ctx) : 0;
        if (!explicitFree && agencyPrice <= 0 && retailPrice <= 0) continue;

        let pricePairAnomaly = false;
        let priceGuardReason = '';
        if (!explicitFree && ((agencyPrice > 0 && retailPrice > 0 && agencyPrice > retailPrice) || (guardStat.tableMisaligned && agencyPrice > 0))) {
          pricePairAnomaly = true;
          priceGuardReason = 'CTV_EXCEEDS_PUBLIC';
          agencyPrice = 0;
        }

        const fullLabel = normalizeTicketDisplayText(
          pair.audience && !stripDiacritics(rawLabel).includes(stripDiacritics(pair.audience))
            ? `${rawLabel} (${pair.audience})`
            : rawLabel
        );
        const ctvPrice = explicitFree ? 0 : (agencyPrice > 0 ? agencyPrice : null);
        const publicPrice = retailPrice > 0 ? retailPrice : null;
        const priceStatus = explicitFree ? 'FREE' : (ctvPrice !== null ? 'CONFIRMED' : 'CONFIRM_SALES');
        const outRow = {
          group: currentGroup,
          label: fullLabel,
          agencyPrice,
          retailPrice,
          ctvPrice,
          publicPrice,
          priceStatus,
          requiresUseDate: detectTicketRequiresUseDate({ group: currentGroup, label: fullLabel, condition }),
          useDate: '',
          audienceThreshold: extractAudienceThreshold(fullLabel, condition, parkCtx),
          condition,
          ...(periodRaw ? { applyPeriodRaw: periodRaw } : {}),
          ...(rowValidity.validFrom ? { validFrom: rowValidity.validFrom } : {}),
          ...(rowValidity.validTo ? { validTo: rowValidity.validTo } : {}),
          ...(rowValidity.isExpiredSource ? { isExpiredSource: true } : {}),
          ...(rowValidity.blackoutMonths.length ? { blackoutMonths: rowValidity.blackoutMonths } : {}),
          ...(condition ? { detailNote: condition } : {})
        };
        if (pricePairAnomaly) {
          outRow.pricePairAnomaly = true;
          outRow.priceGuardReason = priceGuardReason;
        }
        extracted.push(outRow);
      }
    }
  }

  if (extracted.length) return extracted;
  const fallbackPrices = Array.isArray(fallbackTicket?.prices) ? fallbackTicket.prices : [];
  const fbParkCtx = `${fallbackTicket?.title || ''} ${fallbackTicket?.parkGroupKey || ''}`;
  return fallbackPrices
    .map((pr) => sanitizePriceRow(pr, '', null, fbParkCtx))
    .filter(Boolean)
    .map((pr) => ({
      group: pr.group || '',
      label: pr.label || 'Giá vé',
      agencyPrice: pr.agencyPrice || 0,
      retailPrice: pr.retailPrice || 0,
      ctvPrice: pr.ctvPrice ?? null,
      publicPrice: pr.publicPrice ?? null,
      priceStatus: pr.priceStatus || (pr.agencyPrice > 0 ? 'CONFIRMED' : 'CONFIRM_SALES'),
      requiresUseDate: Boolean(pr.requiresUseDate),
      useDate: String(pr.useDate || '').trim(),
      audienceThreshold: pr.audienceThreshold || '',
      condition: pr.condition || '',
      ...(pr.detailNote ? { detailNote: pr.detailNote } : {}),
      ...(pr.pricePairAnomaly ? { pricePairAnomaly: true, priceGuardReason: pr.priceGuardReason || 'CTV_EXCEEDS_PUBLIC' } : {})
    }));
}

/**
 * v6.10.6 (T25-M02 [2.1]/[2.2 A]) — Verbatim per-row GHI CHÚ resolver & dynamic chip group counts.
 * NEVER fabricates text or mixes park-level general notes into per-row detailNote.
 */
export function resolveTicketRowDetailNote(row) {
  if (!row || typeof row !== 'object') return '';
  const raw = row.detailNote ?? row.ghiChu ?? row.colJNote ?? row.colINote ?? row.note ?? row.condition ?? '';
  const cleaned = normalizeTicketMultilineText(raw);
  if (!cleaned || isBoilerplateNote(cleaned) || isPurePriceCellValue(cleaned)) return '';
  return cleaned;
}

export function classifyTicketChipGroup(ticket) {
  const hay = stripDiacritics(`${ticket?.parkGroupKey || ''} ${ticket?.title || ''} ${ticket?.destination || ''} ${ticket?.brand || ''}`);
  if (/\bfansipan\b|\bsa\s*pa\b|\bsapa\b|\bmuong\s*hoa\b/.test(hay)) return 'Sa Pa';
  if (/\bvinwonders?\b|\bvinpearl\b|\bsafari\b|\bgrand\s*world\b/.test(hay)) return 'VinWonders';
  if (/\bsun\s*world\b|\bsunworld\b|\bba\s*na\b|\bhon\s*thom\b|\bha\s*long\b|\bba\s*den\b|\bcat\s*ba\b/.test(hay)) return 'Sun World';
  return 'Khác';
}

export function computeTicketChipCounts(tickets = []) {
  const list = (Array.isArray(tickets) ? tickets : []).filter((t) => t && t.active !== false);
  const counts = {
    all: list.length,
    'Sa Pa': 0,
    'Sun World': 0,
    VinWonders: 0,
    'Khác': 0
  };
  for (const tk of list) {
    const grp = classifyTicketChipGroup(tk);
    counts[grp] = (counts[grp] || 0) + 1;
  }
  return counts;
}
