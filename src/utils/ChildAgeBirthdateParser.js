/**
 * Times Travel CTV v6.8.21 (#4) — Shared 3-Layer Child Age & Birthdate Parser
 * - Shared by both CTV public tools (CtvTools, ComboQuoteView) and KLV Ops views.
 * - Accepts ages ("4, 8", "0, 8"), dd-mm-yy/yyyy ("2-2-22", "02/02/2022", "2.2.2022",
 *   "mùng 2 tháng 2 năm 2022"), or mixed ("4, 2-2-22"), separated by comma, semicolon, or newline.
 * - Strict 3-layer PII firewall:
 *   1. childAgesRaw     : exact trimmed string typed by Sales (email preview & form roundtrip ONLY)
 *   2. childAgesEntries : parsed internal entries with exact completed age on checkInDate
 *   3. childAgesPublic  : integer array [0..17] ONLY (ZERO birthdate strings — safe for quotes/PDF/Zalo/public links)
 */

const DAY_MS = 86400000;

function getVietnamTodayIsoFallback(nowInput = null) {
  if (typeof nowInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(nowInput.trim())) {
    return nowInput.trim();
  }
  const ms = nowInput instanceof Date
    ? nowInput.getTime()
    : (typeof nowInput === 'number' && Number.isFinite(nowInput) ? nowInput : Date.now());
  return new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
}

function parseIsoYmd(isoStr) {
  const s = String(isoStr || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const u = new Date(Date.UTC(y, mo - 1, d));
  if (u.getUTCFullYear() !== y || u.getUTCMonth() !== mo - 1 || u.getUTCDate() !== d) return null;
  return { y, m: mo, d, iso: s, ms: u.getTime() };
}

function makeValidCalendarDate(d, mo, y) {
  if (!Number.isInteger(d) || !Number.isInteger(mo) || !Number.isInteger(y)) return null;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1900 || y > 2199) return null;
  const u = new Date(Date.UTC(y, mo - 1, d));
  if (u.getUTCFullYear() !== y || u.getUTCMonth() !== mo - 1 || u.getUTCDate() !== d) return null;
  const iso = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return { y, m: mo, d, iso, ms: u.getTime() };
}

function computeCompletedAge(birth, ref) {
  let age = ref.y - birth.y;
  if (ref.m < birth.m || (ref.m === birth.m && ref.d < birth.d)) {
    age -= 1;
  }
  return age;
}

function parseSingleChildToken(rawToken, refDate) {
  const token = String(rawToken || '').replace(/\s+/g, ' ').trim();
  if (!token) return null;

  // 1. Natural Vietnamese "dưới 1 tuổi" / "< 1 tuổi"
  if (/^(?:dưới|duoi|<)\s*1\s*(?:tuổi|tuoi|t)?$/iu.test(token)) {
    return {
      ok: true,
      entry: { kind: 'age', rawToken: token, age: 0, birthIso: '', displayBirth: '' }
    };
  }

  // 2. Pure integer age (optional "tuổi" / "tuoi" / "t" suffix)
  const ageMatch = /^(-?\d{1,3})\s*(?:tuổi|tuoi|t)?$/iu.exec(token);
  if (ageMatch) {
    const n = Number(ageMatch[1]);
    if (!Number.isInteger(n) || n < 0 || n > 17) {
      return {
        ok: false,
        error: `Tuổi "${token}" không nằm trong phạm vi trẻ em (0–17 tuổi).`
      };
    }
    return {
      ok: true,
      entry: { kind: 'age', rawToken: token, age: n, birthIso: '', displayBirth: '' }
    };
  }

  // 3. Vietnamese prose date: "mùng 2 tháng 2 năm 2022" / "ngày 02 tháng 02 năm 22" / "2 tháng 2 năm 2022"
  let d = null;
  let mo = null;
  let yRaw = null;
  const viDateMatch = /^(?:(?:mùng|mung|ngày|ngay)\s+)?(\d{1,2})\s*(?:tháng|thang)\s*(\d{1,2})\s*(?:năm|nam)\s*(\d{2}|\d{4})$/iu.exec(token);
  if (viDateMatch) {
    d = Number(viDateMatch[1]);
    mo = Number(viDateMatch[2]);
    yRaw = viDateMatch[3];
  } else {
    // 4. Numeric dd-mm-yy / dd/mm/yyyy / dd.mm.yyyy (optional leading "ngày sinh:" or "ns:")
    const cleanedDate = token.replace(/^(?:ngày\s*sinh|ngay\s*sinh|ns|dob)\s*[:：-]?\s*/iu, '').trim();
    const numDateMatch = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/.exec(cleanedDate);
    if (numDateMatch) {
      d = Number(numDateMatch[1]);
      mo = Number(numDateMatch[2]);
      yRaw = numDateMatch[3];
    }
  }

  if (d !== null && mo !== null && yRaw !== null) {
    // 2-digit year strictly maps to 2000 + yy (never silently guess 19xx!)
    const yearNum = yRaw.length === 2 ? (2000 + Number(yRaw)) : Number(yRaw);
    const birth = makeValidCalendarDate(d, mo, yearNum);
    if (!birth) {
      return {
        ok: false,
        error: `Ngày sinh "${token}" không hợp lệ trên lịch (định dạng ngày-tháng-năm, vd: 2-2-22 hoặc 02/02/2022).`
      };
    }
    if (birth.ms > refDate.ms) {
      return {
        ok: false,
        error: `Ngày sinh "${token}" (${birth.iso}) nằm ở tương lai so với mốc tính (${refDate.iso}) — vui lòng nhập đúng năm sinh 4 chữ số.`
      };
    }
    const age = computeCompletedAge(birth, refDate);
    if (age < 0 || age >= 18) {
      return {
        ok: false,
        error: `Ngày sinh "${token}" tương ứng ${age} tuổi, nằm ngoài phạm vi trẻ em (0–17 tuổi) — vui lòng kiểm tra lại.`
      };
    }
    const displayBirth = token.replace(/^(?:ngày\s*sinh|ngay\s*sinh|ns|dob)\s*[:：-]?\s*/iu, '').trim();
    return {
      ok: true,
      entry: {
        kind: 'birthdate',
        rawToken: token,
        age,
        birthIso: birth.iso,
        displayBirth
      }
    };
  }

  return {
    ok: false,
    error: `Không nhận diện được "${token}" — nhập tuổi (0–17) hoặc ngày sinh theo ngày-tháng-năm (vd: 4, 8 hoặc 2-2-22 hoặc 4, 2-2-22).`
  };
}

/**
 * Parse and validate unified child age / birthdate input.
 * @param {string} rawInput
 * @param {{ expectedCount?: number|null, checkInDate?: string, todayIso?: string }} [opts]
 */
export function parseChildAgesAndBirthdates(rawInput, opts = {}) {
  const expectedCount = (opts && opts.expectedCount !== undefined && opts.expectedCount !== null && Number.isFinite(Number(opts.expectedCount)))
    ? Math.max(0, Math.floor(Number(opts.expectedCount)))
    : null;
  const rawTrimmed = String(rawInput ?? '').trim();

  // If children count is explicitly 0, clear everything cleanly
  if (expectedCount === 0) {
    return {
      ok: true,
      empty: true,
      childAgesRaw: '',
      childAgesEntries: [],
      childAgesPublic: [],
      ages: [],
      agesCsv: '',
      referenceDateIso: '',
      errors: []
    };
  }

  const refParsed = parseIsoYmd(opts?.checkInDate)
    || parseIsoYmd(opts?.todayIso)
    || parseIsoYmd(getVietnamTodayIsoFallback());

  if (!rawTrimmed) {
    return {
      ok: true,
      empty: true,
      childAgesRaw: '',
      childAgesEntries: [],
      childAgesPublic: [],
      ages: [],
      agesCsv: '',
      referenceDateIso: refParsed.iso,
      errors: []
    };
  }

  // Split by comma, semicolon, or newline (preserving spaces inside "mùng 2 tháng 2 năm 2022")
  const tokens = rawTrimmed
    .split(/[,;\r\n]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (!tokens.length) {
    return {
      ok: true,
      empty: true,
      childAgesRaw: '',
      childAgesEntries: [],
      childAgesPublic: [],
      ages: [],
      agesCsv: '',
      referenceDateIso: refParsed.iso,
      errors: []
    };
  }

  if (tokens.length > 20) {
    return {
      ok: false,
      empty: false,
      childAgesRaw: rawTrimmed,
      childAgesEntries: [],
      childAgesPublic: [],
      ages: [],
      agesCsv: '',
      referenceDateIso: refParsed.iso,
      errors: ['Tối đa 20 trẻ em cho một mục nhập.']
    };
  }

  const entries = [];
  const errors = [];
  for (const tok of tokens) {
    const res = parseSingleChildToken(tok, refParsed);
    if (!res) continue;
    if (!res.ok) errors.push(res.error);
    else entries.push(res.entry);
  }

  if (expectedCount !== null && expectedCount > 0 && tokens.length !== expectedCount) {
    if (tokens.length < expectedCount) {
      errors.push(`Đang chọn ${expectedCount} trẻ em nhưng mới nhập ${tokens.length} mục tuổi/ngày sinh (nhập đủ ${expectedCount} mục hoặc để trống).`);
    } else {
      errors.push(`Đang chọn ${expectedCount} trẻ em nhưng đã nhập ${tokens.length} mục tuổi/ngày sinh (vui lòng chỉnh lại đúng ${expectedCount} mục).`);
    }
  }

  const ok = errors.length === 0;
  const childAgesPublic = ok ? entries.map((e) => e.age) : [];

  return {
    ok,
    empty: false,
    childAgesRaw: rawTrimmed,
    childAgesEntries: ok ? entries : [],
    childAgesPublic,
    ages: childAgesPublic,
    agesCsv: childAgesPublic.join(','),
    referenceDateIso: refParsed.iso,
    errors
  };
}

function joinViListWithVa(items) {
  if (!items.length) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} và ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} và ${items[items.length - 1]}`;
}

/**
 * Format 1-line children summary for hotel booking email preview ONLY.
 * Preserves Sales' exact typing style (ages, birthdates, or mixed):
 * - Empty -> "Trẻ em: 2 bé"
 * - Ages ("4, 8") -> "Trẻ em: 2 bé (4 tuổi, 8 tuổi)"
 * - Birthdates ("2-2-22, 3-3-23") -> "Trẻ em: 2 bé (ngày sinh: 2-2-22 và 3-3-23)"
 * - Mixed ("4, 2-2-22") -> "Trẻ em: 2 bé (4 tuổi và ngày sinh: 2-2-22)"
 */
export function formatChildrenEmailLine({
  childrenCount = 0,
  childAgesRaw = '',
  childAgesEntries = null,
  checkInDate = '',
  todayIso = ''
} = {}) {
  const count = Math.max(0, Math.floor(Number(childrenCount) || 0));
  if (count <= 0) return '';

  const rawTrim = String(childAgesRaw || '').trim();
  let entries = Array.isArray(childAgesEntries) && childAgesEntries.length ? childAgesEntries : null;

  if (!entries && rawTrim) {
    const parsed = parseChildAgesAndBirthdates(rawTrim, {
      expectedCount: null,
      checkInDate,
      todayIso
    });
    if (parsed.ok && parsed.childAgesEntries.length) {
      entries = parsed.childAgesEntries;
    }
  }

  if (!entries || !entries.length) {
    return `Trẻ em: ${count} bé`;
  }

  const ageLabels = [];
  const birthLabels = [];
  for (const e of entries) {
    if (!e || typeof e !== 'object') continue;
    if (e.kind === 'birthdate') {
      const bText = String(e.displayBirth || e.rawToken || e.birthIso || '').trim();
      if (bText) birthLabels.push(bText);
    } else if (Number.isInteger(Number(e.age))) {
      const a = Math.max(0, Math.min(17, Number(e.age)));
      ageLabels.push(a === 0 ? 'dưới 1 tuổi' : `${a} tuổi`);
    }
  }

  if (!ageLabels.length && !birthLabels.length) {
    return `Trẻ em: ${count} bé`;
  }
  if (ageLabels.length && !birthLabels.length) {
    return `Trẻ em: ${count} bé (${ageLabels.join(', ')})`;
  }
  if (!ageLabels.length && birthLabels.length) {
    return `Trẻ em: ${count} bé (ngày sinh: ${joinViListWithVa(birthLabels)})`;
  }
  return `Trẻ em: ${count} bé (${ageLabels.join(', ')} và ngày sinh: ${joinViListWithVa(birthLabels)})`;
}

/**
 * STRICT PUBLIC PII FIREWALL: formats ONLY integer ages [0..17] for CTV quotes, PDF, Zalo, and /q/<token>.
 * NEVER accepts or emits birthdate strings!
 */
export function formatPublicChildAgesLabel(childAgesPublic = []) {
  if (!Array.isArray(childAgesPublic) || !childAgesPublic.length) return '';
  const nums = [];
  for (const val of childAgesPublic) {
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0 || val > 17) continue;
    nums.push(val === 0 ? 'dưới 1 tuổi' : `${val} tuổi`);
  }
  return nums.join(', ');
}

/**
 * Remove any birthdate PII fields before sending/exporting to public CTV quote / PDF / Zalo / /q/<token>.
 */
export function stripBirthdatePiiForPublic(payload = {}) {
  if (!payload || typeof payload !== 'object') return {};
  const clone = { ...payload };
  delete clone.childAgesRaw;
  delete clone.childAgesEntries;
  delete clone.childBirthdates;
  if (Array.isArray(clone.childAgesPublic)) {
    clone.childAgesPublic = clone.childAgesPublic.filter((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 17);
    clone.childAges = [...clone.childAgesPublic];
  } else if (Array.isArray(clone.childAges)) {
    clone.childAges = clone.childAges.filter((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 17);
  }
  return clone;
}

/**
 * Unified helper (#10 Thẻ 18): when childrenCount drops to 0 (or invalid/empty),
 * clears all child-age / birthdate fields from state object so stale ages never leak
 * back into quotes, email previews, or payloads when re-incrementing later.
 */
export function clearChildAgesIfZero(childrenCount, targetState = null) {
  const count = Math.max(0, Math.floor(Number(childrenCount) || 0));
  const isZero = count <= 0;
  const cleared = {
    isZero,
    children: count,
    childAgesRaw: '',
    childAgesText: '',
    childAgesEntries: [],
    childAgesPublic: [],
    ages: [],
    agesCsv: ''
  };
  if (isZero && targetState && typeof targetState === 'object') {
    targetState.childAgesRaw = '';
    if ('childAgesText' in targetState) targetState.childAgesText = '';
    if ('childAgesEntries' in targetState) targetState.childAgesEntries = [];
    if ('childAgesPublic' in targetState) targetState.childAgesPublic = [];
    if ('childAges' in targetState) targetState.childAges = Array.isArray(targetState.childAges) ? [] : '';
    if ('ages' in targetState) targetState.ages = [];
  }
  return cleared;
}

export const CHILD_AGE_INPUT_PLACEHOLDER = 'VD: 4, 8 hoặc 2-2-22 hoặc 4, 2-2-22';
export const CHILD_AGE_INPUT_HINT = 'Nhập tuổi (0–17) hoặc ngày sinh ngày-tháng-năm, cách nhau dấu phẩy (có thể trộn lẫn).';

export { DAY_MS };
