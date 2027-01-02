/**
 * ============================================================================
 * @project   TimesTravelCTV
 * @version   v6.11.92
 * @file      scripts/gas_reconcile_2027_autosync.gs
 * @scope     File Doi Soat 2027 (1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc)
 *            4 Real Sources: TK cong ty | TK PL | TK NTS | Nguon khac
 * ============================================================================
 *
 * Production Zero-Trust Google Apps Script AutoSync for Reconcile 2027:
 *  1. Lock Isolation: CacheService lease mutex acquired via micro DocumentLock (< 10ms)
 *     + tryLock(25000) execution lock + automatic 60s retry trigger (`onReconcile2027RetryPending_`).
 *  2. 15s Debounce for rapid onEdit bursts (`forceSync: true` bypasses debounce).
 *  3. Fast Pre-Filter: skips blank rows and already-finalized green PT/PC rows in RAM
 *     (NEVER skips rows where Booking 2026 cols AN/AO are populated or changed),
 *     while ALWAYS forwarding incomplete/error/wrong-year rows in `errorRows[]` (0 silent drop!).
 *  4. Full A2:AO5000 width (41 cols, backward-compatible with 39/40-col tabs): extracts `bankPayerName`
 *     strictly from col H (3 standard tabs) / col O (TK PL), col D `postingDate` (standard),
 *     col AI `directorParty`, col AJ `reserveFundCode`, col AN `booking2026Flag`, col AO `booking2026AmountVnd`.
 *  5. Protects `TK PL!U:W` 100% read-only (Web vouchers use AC:AD on TK PL, U:W on standard tabs).
 *  6. CAS Row-Guard (`writeBackReconcileRowCas_`) inside DocumentLock prevents Row-Drift overwrites.
 *  7. Sends `forceUpsert: true` so incremental edits never trip Zero-Wipe false positives.
 *  8. Version-agnostic triggers (`onReconcile2027Edit`, `onReconcile2027Change`, `onReconcile2027PeriodicSync`).
 *  9. ZERO Service Account private keys on Sheets; signs 5-part canonical HMAC-SHA256.
 */

var TT_R27_SCRIPT_VERSION_ = 'v6.11.92';
var TT_R27_PATCH_LEVEL_ = 'v6.11.99';
var TT_R27_SHEET_ID_ = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
var TT_R27_DOMAIN_ = 'reconcile_2027_v23';
var TT_R27_TARGET_YEAR_ = 2027;
var TT_R27_REAL_TABS_ = ['TK công ty', 'TK PL', 'TK NTS', 'Nguồn khác'];
var TT_R27_DEBOUNCE_MS_ = 15000;
var TT_R27_LOCK_WAIT_MS_ = 25000;
var TT_R27_MICRO_LOCK_MS_ = 10;
var TT_R27_RETRY_AFTER_MS_ = 60000;
var TT_R27_MAX_ROWS_ = 5000;
var TT_R27_MAX_COLS_ = 41; // Col A..AO
var TT_R27_MAX_BODY_BYTES_ = 512000;
var TT_R27_FORBIDDEN_PRICE_SHEET_ID_ = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';
var TT_R27_FORBIDDEN_PRICE_SHA256_ = '7d4eb14915a5a1eb9c1d5cb932ca838c5b98a93ab17d8f73ac3c3cf560c7921a';

function ttR27BytesToHex_(bytes) {
  var out = [];
  for (var i = 0; i < bytes.length; i++) {
    var v = (bytes[i] + 256) % 256;
    out.push((v < 16 ? '0' : '') + v.toString(16));
  }
  return out.join('');
}

function ttR27Sha256Hex_(input) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(input || ''),
    Utilities.Charset.UTF_8
  );
  return ttR27BytesToHex_(digest);
}

function ttR27HmacSha256Hex_(canonical, secret) {
  var sigBytes = Utilities.computeHmacSha256Signature(
    String(canonical || ''),
    String(secret || ''),
    Utilities.Charset.UTF_8
  );
  return ttR27BytesToHex_(sigBytes);
}

function ttR27AssertAllowedWorkbook_(workbookId, domain) {
  var id = String(workbookId || '').trim();
  var dom = String(domain || '').trim().toLowerCase();
  if (!id) throw new Error('MISSING_WORKBOOK_ID');
  if (id === TT_R27_FORBIDDEN_PRICE_SHEET_ID_ || ttR27Sha256Hex_(id) === TT_R27_FORBIDDEN_PRICE_SHA256_) {
    throw new Error('FORBIDDEN_PRICE_SHEET_BLOCKED');
  }
  if (id !== TT_R27_SHEET_ID_ || dom !== TT_R27_DOMAIN_) {
    throw new Error('UNAUTHORIZED_RECONCILE_2027_WORKBOOK_OR_DOMAIN');
  }
  return true;
}

function ttR27IsManagedTab_(tabName) {
  var clean = String(tabName || '').trim();
  for (var i = 0; i < TT_R27_REAL_TABS_.length; i++) {
    if (TT_R27_REAL_TABS_[i] === clean) return true;
  }
  return false;
}

function ttR27FoldVi_(raw) {
  return String(raw === null || raw === undefined ? '' : raw)
    .toLowerCase()
    .replace(/[àáạảãâầấậẩẫăằắặẳẵ]/g, 'a')
    .replace(/[èéẹẻẽêềếệểễ]/g, 'e')
    .replace(/[ìíịỉĩ]/g, 'i')
    .replace(/[òóọỏõôồốộổỗơờớợởỡ]/g, 'o')
    .replace(/[ùúụủũưừứựửữ]/g, 'u')
    .replace(/[ỳýỵỷỹ]/g, 'y')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Safe VND money parser strictly for mapped money columns (debit / credit).
 * Converts VN dot-thousands ("11.840.000" -> 11840000, "21.000" -> 21000, "11.840.000,00" -> 11840000)
 * and US comma-thousands ("92,286,338" -> 92286338) WITHOUT blindly multiplying numbers by 1000.
 * Prefers string displayValOpt from getDisplayValues() when provided and logs a warning on suspect
 * US-locale floats < 1000 (e.g. Sheets US locale turning "21.000" into numeric 21).
 */
function ttR27ParseVnd_(raw, displayValOpt) {
  if (typeof displayValOpt === 'string' && String(displayValOpt).trim() !== '') {
    raw = displayValOpt;
  }
  if (typeof raw === 'number') {
    if (!isFinite(raw)) return 0;
    var absNum = Math.abs(raw);
    if (absNum > 0 && absNum < 1000) {
      Logger.log('[ttR27ParseVnd_] WARNING SUSPECT_US_LOCALE_FLOAT_LT_1000: raw=' + raw + ' (prefer getDisplayValues string; NOT blindly x1000)');
    }
    return Math.max(0, Math.round(absNum));
  }
  var s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!s || s === '-' || s === '—' || s === '–') return 0;
  if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(s) || /^\d{4}-\d{2}-\d{2}/.test(s)) return 0;
  var cleaned = s.replace(/[đĐ]|vnd/gi, '').replace(/\s+/g, '').replace(/[^0-9.,-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === ',') return 0;
  // VN dot-thousands with optional decimal comma: 11.840.000 or 11.840.000,00 or 21.000
  if (/^-?\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(/,\d{1,2}$/, '');
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(cleaned)) {
    // US comma-thousands with optional decimal dot: 11,840,000 or 92,286,338.00
    cleaned = cleaned.replace(/,/g, '').replace(/\.\d{1,2}$/, '');
  } else if (/^-?\d+,\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.');
  } else if (/^-?\d+\.\d{1,2}$/.test(cleaned)) {
    // Plain decimal like 21000.00 -> keep as decimal (NEVER multiply by 1000!)
  } else {
    cleaned = cleaned.replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(/,/g, '');
  }
  var n = Number(cleaned);
  return isFinite(n) ? Math.max(0, Math.round(Math.abs(n))) : 0;
}

/**
 * Parse a running balance cell (preserves 0 and negative balances; returns null when blank/unparseable).
 */
function ttR27ParseBalanceVnd_(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return isFinite(raw) ? Math.round(raw) : null;
  }
  var s = String(raw).trim();
  if (!s || s === '-' || s === '—' || s === '–') return null;
  if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/.test(s) || /^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  var sign = s.charAt(0) === '-' ? -1 : 1;
  var cleaned = s.replace(/[đĐ]|vnd/gi, '').replace(/\s+/g, '').replace(/[^0-9.,-]/g, '').replace(/^-/, '');
  if (!cleaned || cleaned === '.' || cleaned === ',') return null;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(/,\d{1,2}$/, '');
  } else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, '').replace(/\.\d{1,2}$/, '');
  } else if (/^\d+,\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(',', '.');
  } else if (!/^\d+\.\d{1,2}$/.test(cleaned)) {
    cleaned = cleaned.replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(/,/g, '');
  }
  var n = Number(cleaned);
  return isFinite(n) ? Math.round(n * sign) : null;
}

/**
 * Safe 000-recovery verified strictly by adjacent running-balance diff:
 * - ONLY recovers `amount * 1000` when `amount` is a positive integer `< 1000` AND
 *   adjacent balance diff matches EXACTLY (`Math.abs(balDelta) === amount * 1000` with `balDelta !== 0`),
 *   tagging `RECOVERED_X1000_BY_BALANCE_DIFF` for accountant review.
 * - Without exact balance-diff proof, preserves `amount` unchanged and warns `SUSPECT_US_LOCALE_AMOUNT_LT_1000`.
 */
function ttR27RecoverLocaleAmountByBalanceDiff_(rawAmount, balanceEvidenceOpt) {
  var amount = typeof rawAmount === 'number' ? rawAmount : ttR27ParseVnd_(rawAmount);
  var isSuspectInt = typeof amount === 'number' && isFinite(amount) && amount > 0 && amount < 1000 && Math.floor(amount) === amount;
  if (!isSuspectInt) {
    var safeAmt = (typeof amount === 'number' && isFinite(amount)) ? Math.max(0, Math.round(Math.abs(amount))) : 0;
    return {
      amountVnd: safeAmt,
      originalAmountVnd: safeAmt,
      recovered: false,
      suspect: false,
      flag: '',
      warningCode: '',
      balDelta: null,
      needsAccountantReview: false
    };
  }
  var ev = (balanceEvidenceOpt && typeof balanceEvidenceOpt === 'object') ? balanceEvidenceOpt : {};
  var candidate = amount * 1000;
  var prevBal = ttR27ParseBalanceVnd_(ev.prevBalanceVnd !== undefined ? ev.prevBalanceVnd : ev.prevBalance);
  var currBal = ttR27ParseBalanceVnd_(ev.currBalanceVnd !== undefined ? ev.currBalanceVnd : (ev.balanceVnd !== undefined ? ev.balanceVnd : ev.currBalance));
  var nextBal = ttR27ParseBalanceVnd_(ev.nextBalanceVnd !== undefined ? ev.nextBalanceVnd : ev.nextBalance);
  var explicitDelta = (ev.balDelta !== undefined && ev.balDelta !== null && isFinite(Number(ev.balDelta)))
    ? Math.round(Number(ev.balDelta))
    : null;

  var deltas = [];
  if (explicitDelta !== null) deltas.push(explicitDelta);
  if (prevBal !== null && currBal !== null) deltas.push(Math.round(currBal - prevBal));
  if (currBal !== null && nextBal !== null) deltas.push(Math.round(currBal - nextBal));

  var matchedDelta = null;
  for (var i = 0; i < deltas.length; i++) {
    if (deltas[i] !== 0 && Math.abs(deltas[i]) === candidate) {
      matchedDelta = deltas[i];
      break;
    }
  }
  if (matchedDelta !== null) {
    return {
      amountVnd: candidate,
      originalAmountVnd: amount,
      recovered: true,
      suspect: true,
      flag: 'RECOVERED_X1000_BY_BALANCE_DIFF',
      warningCode: 'RECOVERED_X1000_BY_BALANCE_DIFF',
      balDelta: matchedDelta,
      needsAccountantReview: true
    };
  }
  return {
    amountVnd: amount,
    originalAmountVnd: amount,
    recovered: false,
    suspect: true,
    flag: 'SUSPECT_US_LOCALE_AMOUNT_LT_1000',
    warningCode: 'SUSPECT_US_LOCALE_AMOUNT_LT_1000',
    balDelta: deltas.length > 0 ? deltas[0] : null,
    needsAccountantReview: true
  };
}

/**
 * Inspect whether a raw numeric/display money cell is suspiciously < 1000 VND
 * (typical when US-locale Google Sheets parses "21.000" as float 21).
 * When `balanceEvidenceOpt` is supplied, delegates to `ttR27RecoverLocaleAmountByBalanceDiff_`.
 */
function ttR27DetectSuspectLocaleMoney_(rawVal, displayVal, balanceEvidenceOpt) {
  var dispStr = String(displayVal === null || displayVal === undefined ? '' : displayVal).trim();
  var parsed = ttR27ParseVnd_(rawVal, dispStr);
  var rawNumSuspect = typeof rawVal === 'number' && isFinite(rawVal) && Math.abs(rawVal) > 0 && Math.abs(rawVal) < 1000;
  var recovery = ttR27RecoverLocaleAmountByBalanceDiff_(parsed, balanceEvidenceOpt);
  var isSuspect = Boolean(recovery.suspect || (rawNumSuspect && parsed < 1000));
  return {
    suspect: isSuspect,
    parsedVnd: recovery.amountVnd,
    originalVnd: parsed,
    recovered: recovery.recovered,
    balDelta: recovery.balDelta,
    displayValue: dispStr,
    flag: recovery.flag || (isSuspect ? 'SUSPECT_US_LOCALE_AMOUNT_LT_1000' : ''),
    warningCode: recovery.warningCode || (isSuspect ? 'SUSPECT_US_LOCALE_AMOUNT_LT_1000' : ''),
    needsAccountantReview: Boolean(recovery.needsAccountantReview || isSuspect)
  };
}

/**
 * Resolve mapped debit/credit/balance column indices (0-based) for a managed Reconcile 2027 tab,
 * honoring dynamic header row if shifted while falling back strictly to E/F/G (3 standard tabs) or I/J (TK PL).
 */
function ttR27ResolveDynamicMoneyCols_(tabName, headerRow) {
  var isPl = (String(tabName || '').trim() === 'TK PL');
  var result = {
    debitIdx: isPl ? 8 : 4,
    creditIdx: isPl ? 9 : 5,
    balanceIdx: isPl ? -1 : 6
  };
  if (!headerRow || !headerRow.length) return result;
  var foundDebit = -1;
  var foundCredit = -1;
  var foundBalance = -1;
  for (var c = 0; c < Math.min(headerRow.length, 20); c++) {
    var h = ttR27FoldVi_(headerRow[c]);
    if (!h) continue;
    if (
      foundDebit < 0
      && (h.indexOf('ghi no') !== -1 || h.indexOf('phat sinh no') !== -1 || h === 'chi' || h.indexOf('so tien chi') !== -1 || h.indexOf('tien chi') !== -1 || h === 'debit')
    ) {
      foundDebit = c;
    } else if (
      foundCredit < 0
      && (h.indexOf('ghi co') !== -1 || h.indexOf('phat sinh co') !== -1 || h === 'thu' || h.indexOf('so tien thu') !== -1 || h.indexOf('tien thu') !== -1 || h === 'credit')
    ) {
      foundCredit = c;
    } else if (
      foundBalance < 0
      && (h.indexOf('so du') !== -1 || h === 'balance' || h.indexOf('du cuoi') !== -1)
    ) {
      foundBalance = c;
    }
  }
  if (foundDebit >= 0 && foundCredit >= 0 && foundDebit !== foundCredit) {
    result.debitIdx = foundDebit;
    result.creditIdx = foundCredit;
  }
  if (foundBalance >= 0) {
    result.balanceIdx = foundBalance;
  }
  return result;
}

/**
 * Normalize money values ONLY on mapped debit/credit columns (NEVER touches date, txRef, description, or other columns,
 * and NEVER blindly multiplies by 1000).
 */
function ttR27NormalizeMappedMoneyRow_(tabName, rawRow, headerRow) {
  var out = Array.isArray(rawRow) ? rawRow.slice() : [];
  var cols = ttR27ResolveDynamicMoneyCols_(tabName, headerRow);
  if (cols.debitIdx < out.length && String(out[cols.debitIdx] || '').trim() !== '') {
    out[cols.debitIdx] = ttR27ParseVnd_(out[cols.debitIdx]);
  }
  if (cols.creditIdx < out.length && String(out[cols.creditIdx] || '').trim() !== '') {
    out[cols.creditIdx] = ttR27ParseVnd_(out[cols.creditIdx]);
  }
  return out;
}

/**
 * Extract suggested order codes safely WITHOUT mis-merging or falsely truncating broken spaced/newline tokens
 * like "TIMESTD42 0", "TIMESTD42\n0", "TIMESTD42 012", and WITHOUT matching bank transfer refs (MB / MBCT / MBVCB).
 */
function ttR27ExtractSuggestedOrderCodes_(text) {
  var src = String(text === null || text === undefined ? '' : text);
  var re = /\b(?:TIMES(?:BK|TD|DVL)|BOOKING|TOUR|LT|LANDTOUR|VE|VMB|AIR|XE)[A-Z0-9_-]*\d+[A-Z0-9_-]*/gi;
  var out = [];
  var seen = {};
  var m;
  while ((m = re.exec(src)) !== null) {
    var code = String(m[0] || '').toUpperCase();
    if (/^MB(?:CT|VCB|FT|BANK)?\d/i.test(code)) continue;
    var after = src.slice(m.index + m[0].length);
    // Reject broken split-digit fragment including newline or up to 3 stray digits (not date/amount/colon)
    if (/^[ \t\r\n]+\d{1,3}(?=$|[\s,;)\]])/.test(after) && !/^[ \t\r\n]+\d{1,3}[\/\-.:]\d/.test(after)) {
      continue;
    }
    if (!seen[code]) {
      seen[code] = true;
      out.push(code);
    }
  }
  return out;
}

/**
 * Formula M/X first, fallback only when M/X is blank:
 *  - 'formula_mx' when col M/X has data (NEVER overwrites M/X, NEVER invokes regex/AI over M/X).
 *  - 'regex_fallback' when col M/X is blank and strict regex finds order code(s).
 *  - 'ai_pending' when both col M/X is blank and regex finds 0 codes (NEVER fabricates fake AI call).
 */
function ttR27ResolveSuggestionMatch_(rawSuggest, description) {
  var suggestStr = String(rawSuggest === null || rawSuggest === undefined ? '' : rawSuggest).trim();
  if (suggestStr && suggestStr !== '-' && suggestStr !== '—' && suggestStr !== '–') {
    return {
      matchSource: 'formula_mx',
      suggestedCode: suggestStr,
      fallbackCodes: [],
      aiPending: false
    };
  }
  var fallbackCodes = ttR27ExtractSuggestedOrderCodes_(description || '');
  if (fallbackCodes.length > 0) {
    return {
      matchSource: 'regex_fallback',
      suggestedCode: '',
      fallbackCodes: fallbackCodes,
      aiPending: false
    };
  }
  return {
    matchSource: 'ai_pending',
    suggestedCode: '',
    fallbackCodes: [],
    aiPending: true
  };
}

/**
 * Detect AG (Thế Giới Vé Rẻ / AG29) or KK (KKday) supplier fund top-up outflow on Debit rows
 * so outflow top-ups classify as NAP_QUY_NCC instead of falling into Thu khác.
 */
function ttR27DetectSupplierTopupOutflow_(direction, bankPayerName, description, partnerBankU) {
  if (String(direction || '').toUpperCase() !== 'OUT') return null;
  var beneficiary = ttR27FoldVi_(String(bankPayerName || '') + ' ' + String(partnerBankU || ''));
  var memo = ttR27FoldVi_(description || '');
  if (
    beneficiary.indexOf('the gioi ve re') !== -1
    || memo.indexOf('the gioi ve re') !== -1
    || /\bag29\b/.test(memo)
    || /\bnap\s*quy\s*ag\b/.test(memo)
    || /\btopup\s*ag\b/.test(memo)
  ) {
    return {
      supplierCode: 'AG',
      supplierKey: 'AG29',
      category30Id: 'NAP_QUY_NCC',
      category30Label: 'Nạp quỹ NCC'
    };
  }
  if (beneficiary.indexOf('kkday') !== -1 || memo.indexOf('kkday') !== -1 || /\bnap\s*quy\s*kk\b/.test(memo)) {
    return {
      supplierCode: 'KK',
      supplierKey: 'KKDAY',
      category30Id: 'NAP_QUY_NCC',
      category30Label: 'Nạp quỹ NCC'
    };
  }
  return null;
}

function ttR27ParseStrictDateIso_(rawVal) {
  var s = String(rawVal === null || rawVal === undefined ? '' : rawVal).trim();
  if (!s) return '';
  // Reject corrupted huge serial numbers such as "4,630,039,647"
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s) || /^\d{6,}$/.test(s)) return '';
  var isoM = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoM) {
    var iy = Number(isoM[1]);
    var im = Number(isoM[2]);
    var id = Number(isoM[3]);
    if (iy >= 2020 && iy <= 2099 && im >= 1 && im <= 12 && id >= 1 && id <= 31) {
      return isoM[1] + '-' + isoM[2] + '-' + isoM[3];
    }
    return '';
  }
  var vnM = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (vnM) {
    var d = Number(vnM[1]);
    var mo = Number(vnM[2]);
    var y = Number(vnM[3]);
    if (y >= 2020 && y <= 2099 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (d < 10 ? '0' : '') + d;
    }
  }
  return '';
}

function ttR27HasBooking2026Cell_(rawAn, rawAo) {
  var anStr = String(rawAn === null || rawAn === undefined ? '' : rawAn).trim();
  var aoStr = String(rawAo === null || rawAo === undefined ? '' : rawAo).trim();
  if (aoStr && aoStr !== '-' && aoStr !== '—' && aoStr !== '0') return true;
  if (!anStr) return false;
  var folded = ttR27FoldVi_(anStr);
  if (folded === 'false' || folded === '0' || folded === 'no' || folded === 'khong' || anStr === '-' || anStr === '—') {
    return false;
  }
  return true;
}

function ttR27IsTerminalGreenRow_(webCode, webStatus, occCount, rawBooking2026AN, rawBooking2026AmountAO, forceInclude) {
  if (forceInclude === true) return false;
  if (occCount !== 1) return false;
  // KT37.05: NEVER skip a row if Booking 2026 cols AN/AO are populated or status references Booking 2026
  if (ttR27HasBooking2026Cell_(rawBooking2026AN, rawBooking2026AmountAO)) return false;
  var code = String(webCode || '').trim().toUpperCase();
  if (!code || code.indexOf('PTC') === 0) return false;
  if (!/^(?:PT|PC)\d{3,}/.test(code)) return false;
  var st = ttR27FoldVi_(webStatus);
  if (!st) return false;
  if (
    st.indexOf('booking 2026') !== -1
    || st.indexOf('cho') !== -1
    || st.indexOf('loi') !== -1
    || st.indexOf('mot phan') !== -1
    || st.indexOf('partial') !== -1
    || st.indexOf('thieu') !== -1
    || st.indexOf('sai') !== -1
    || st.indexOf('trung') !== -1
  ) {
    return false;
  }
  return st.indexOf('da khop') !== -1
    || st.indexOf('da doi chieu') !== -1
    || st.indexOf('da lap') !== -1
    || st.indexOf('da chi') !== -1;
}

/**
 * Lock Isolation: acquires a CacheService lease using a micro DocumentLock (< 10ms)
 * so concurrent Sheet edits never starve the spreadsheet UI thread.
 */
function ttR27AcquireIsolatedLease_(laneKey, ttlSec) {
  var cache = CacheService.getScriptCache();
  var key = 'TT_R27_LEASE_' + String(laneKey || 'MAIN').toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  var token = Utilities.getUuid();
  var ttl = Math.max(45, Number(ttlSec || 90));
  var docLock = LockService.getDocumentLock();
  if (!docLock.tryLock(TT_R27_MICRO_LOCK_MS_)) {
    return { acquired: false, token: '', key: key };
  }
  try {
    if (cache.get(key)) {
      return { acquired: false, token: '', key: key };
    }
    cache.put(key, token, ttl);
    return { acquired: true, token: token, key: key };
  } finally {
    docLock.releaseLock();
  }
}

function ttR27ReleaseIsolatedLease_(lease) {
  if (!lease || !lease.acquired || !lease.key || !lease.token) return;
  var docLock = LockService.getDocumentLock();
  if (!docLock.tryLock(TT_R27_MICRO_LOCK_MS_)) return;
  try {
    var cache = CacheService.getScriptCache();
    if (cache.get(lease.key) === lease.token) {
      cache.remove(lease.key);
    }
  } catch (_) {} finally {
    docLock.releaseLock();
  }
}

function ttR27ScheduleRetry60s_(tabHint) {
  try {
    var props = PropertiesService.getScriptProperties();
    props.setProperty('TT_R27_RETRY_PENDING', JSON.stringify({
      tab: String(tabHint || ''),
      scheduledAtMs: Date.now()
    }));
    var existing = ScriptApp.getProjectTriggers();
    for (var i = 0; i < existing.length; i++) {
      if (String(existing[i].getHandlerFunction() || '') === 'onReconcile2027RetryPending_') {
        return true;
      }
    }
    ScriptApp.newTrigger('onReconcile2027RetryPending_')
      .timeBased()
      .after(TT_R27_RETRY_AFTER_MS_)
      .create();
    return true;
  } catch (err) {
    Logger.log('[ttR27ScheduleRetry60s_] ' + err);
    return false;
  }
}

function onReconcile2027RetryPending_() {
  try {
    var existing = ScriptApp.getProjectTriggers();
    for (var i = 0; i < existing.length; i++) {
      if (String(existing[i].getHandlerFunction() || '') === 'onReconcile2027RetryPending_') {
        ScriptApp.deleteTrigger(existing[i]);
      }
    }
  } catch (_) {}
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty('TT_R27_RETRY_PENDING') || '';
  props.deleteProperty('TT_R27_RETRY_PENDING');
  var tabHint = '';
  try {
    var parsed = JSON.parse(raw || '{}');
    tabHint = String(parsed.tab || '');
  } catch (_) {}
  return syncReconcile2027AutoSync(tabHint || null, {
    triggerSource: 'retry_60s',
    forceSync: true
  });
}

function ttR27PushSignedBatch_(rows, errorRows, meta) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var workbookId = ss.getId();
  ttR27AssertAllowedWorkbook_(workbookId, TT_R27_DOMAIN_);

  var props = PropertiesService.getScriptProperties();
  var bridgeUrl = String(props.getProperty('TT_EDGE_BRIDGE_URL') || 'https://ctv.timestravel.vn/api/ops-sheet-bridge').trim();
  var secret = String(props.getProperty('TT_BRIDGE_HMAC_SECRET') || '').trim();
  if (!secret || secret.length < 16) {
    throw new Error('MISSING_TT_BRIDGE_HMAC_SECRET');
  }

  var payloadObj = {
    domain: TT_R27_DOMAIN_,
    workbookId: workbookId,
    dataEnv: String((meta && meta.dataEnv) || props.getProperty('TT_R27_DATA_ENV') || 'live'),
    forceUpsert: true,
    rows: rows,
    errorRows: errorRows,
    meta: meta || {}
  };
  payloadObj.meta.forceUpsert = true;
  payloadObj.meta.scriptVersion = TT_R27_SCRIPT_VERSION_;

  var rawBody = JSON.stringify(payloadObj);
  var bodyBytes = Utilities.newBlob(rawBody).getBytes().length;
  if (bodyBytes > TT_R27_MAX_BODY_BYTES_) {
    throw new Error('BRIDGE_PAYLOAD_EXCEEDS_512KB');
  }

  var bodyHash = ttR27Sha256Hex_(rawBody);
  var forceSync = Boolean(meta && meta.forceSync === true);
  var prevHash = props.getProperty('TT_R27_LAST_PAYLOAD_HASH') || '';
  if (!forceSync && prevHash && prevHash === bodyHash) {
    return { status: 200, skipped: true, body: { ok: true, reason: 'UNCHANGED_DELTA_HASH' } };
  }

  var ts = String(Math.floor(Date.now() / 1000));
  var nonce = Utilities.getUuid();
  var canonical = [ts, nonce, TT_R27_DOMAIN_, workbookId, bodyHash].join('\n');
  var signature = ttR27HmacSha256Hex_(canonical, secret);

  var res = UrlFetchApp.fetch(bridgeUrl, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'X-TT-Timestamp': ts,
      'X-TT-Nonce': nonce,
      'X-TT-Domain': TT_R27_DOMAIN_,
      'X-TT-Workbook-Id': workbookId,
      'X-TT-Signature': signature
    },
    payload: rawBody,
    muteHttpExceptions: true
  });
  var status = res.getResponseCode();
  var text = res.getContentText() || '{}';
  var parsed = {};
  try { parsed = JSON.parse(text); } catch (_) { parsed = { raw: text.slice(0, 300) }; }
  if (status >= 200 && status < 300 && parsed.ok !== false) {
    props.setProperty('TT_R27_LAST_PAYLOAD_HASH', bodyHash);
  }
  return { status: status, skipped: false, body: parsed };
}

/**
 * CAS Row-Guard writeback helper inside DocumentLock:
 * Re-reads `(txRef, amount)` on the exact target row before writing back voucher code/status.
 * Protects `TK PL!U:W` 100% (writes ONLY AC:AD on TK PL; U:W on the 3 standard tabs).
 * Aborts safely with `ROW_DRIFT_CAS_ABORT` if rows shifted since the read!
 */
function writeBackReconcileRowCas_(sheetTab, rowIndex, expectedTxRef, expectedAmountVnd, voucherCode, statusLabel, allocatedAmount) {
  if (!ttR27IsManagedTab_(sheetTab)) {
    return { ok: false, error: 'INVALID_MANAGED_TAB' };
  }
  var rIdx = Math.floor(Number(rowIndex) || 0);
  if (rIdx < 2) return { ok: false, error: 'INVALID_ROW_INDEX' };

  var docLock = LockService.getDocumentLock();
  if (!docLock.tryLock(TT_R27_LOCK_WAIT_MS_)) {
    return { ok: false, error: 'CAS_DOCUMENT_LOCK_TIMEOUT' };
  }
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(sheetTab);
    if (!sh) return { ok: false, error: 'TAB_NOT_FOUND' };
    var isPl = (sheetTab === 'TK PL');
    var rowVals = sh.getRange(rIdx, 1, 1, 16).getDisplayValues()[0] || [];
    var liveTxRef = String(isPl ? (rowVals[5] || '') : (rowVals[9] || '')).trim().toUpperCase();
    var liveDebit = ttR27ParseVnd_(isPl ? rowVals[8] : rowVals[4]);
    var liveCredit = ttR27ParseVnd_(isPl ? rowVals[9] : rowVals[5]);
    var liveAmt = liveCredit > 0 ? liveCredit : liveDebit;
    var expRef = String(expectedTxRef || '').trim().toUpperCase();
    var expAmt = Math.round(Number(expectedAmountVnd) || 0);

    if ((expRef && liveTxRef !== expRef) || (expAmt > 0 && liveAmt !== expAmt)) {
      return {
        ok: false,
        aborted: true,
        error: 'ROW_DRIFT_CAS_ABORT',
        expected: { txRef: expRef, amount: expAmt },
        actual: { txRef: liveTxRef, amount: liveAmt }
      };
    }

    if (isPl) {
      // STRICT INVARIANT: On TK PL write ONLY AC (col 29) & AD (col 30); NEVER touch U:W (cols 21..23)!
      sh.getRange(rIdx, 29, 1, 2).setValues([[String(voucherCode || ''), String(statusLabel || '')]]);
      return { ok: true, sheetTab: sheetTab, rowIndex: rIdx, writtenRange: 'AC' + rIdx + ':AD' + rIdx };
    }
    var amtCell = Number(allocatedAmount) > 0 ? Math.round(Number(allocatedAmount)) : '';
    sh.getRange(rIdx, 21, 1, 3).setValues([[String(voucherCode || ''), String(statusLabel || ''), amtCell]]);
    return { ok: true, sheetTab: sheetTab, rowIndex: rIdx, writtenRange: 'U' + rIdx + ':W' + rIdx };
  } finally {
    docLock.releaseLock();
  }
}

/**
 * Main Reconcile 2027 4-Tab AutoSync entry point:
 *  - 15s debounce (bypassed when `forceSync: true`)
 *  - Isolated CacheService lease (< 10ms DocumentLock) + ScriptLock `tryLock(25000)` + 60s retry
 *  - Fast Pre-Filter skips blank & terminal green rows (NEVER skips Booking 2026 AN/AO rows), forwards ALL error/wrong-year rows in `errorRows[]`
 *  - Reads full width A2:AO5000 (supports 39/40/41-col tabs) including col H/O `bankPayerName`, col D `postingDate`, col AI, col AJ, col AN, col AO
 *  - Preserves `TK PL!U:W` 100% read-only
 */
function syncReconcile2027AutoSync(tabNameOrNull, options) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var wbId = ss.getId();
  ttR27AssertAllowedWorkbook_(wbId, TT_R27_DOMAIN_);
  var opts = (options && typeof options === 'object') ? options : {};
  var props = PropertiesService.getScriptProperties();

  // 1) 15s debounce guard for rapid edit bursts
  if (opts.forceSync !== true) {
    var lastRunMs = Number(props.getProperty('TT_R27_LAST_RUN_MS') || 0);
    var nowMs = Date.now();
    if (lastRunMs > 0 && (nowMs - lastRunMs) < TT_R27_DEBOUNCE_MS_) {
      ttR27ScheduleRetry60s_(tabNameOrNull || '');
      return {
        status: 202,
        skipped: true,
        body: { ok: true, skipped: true, reason: 'DEBOUNCED_15S_QUEUED_RETRY', retryAfterMs: TT_R27_RETRY_AFTER_MS_ }
      };
    }
    props.setProperty('TT_R27_LAST_RUN_MS', String(nowMs));
  }

  // 2) Lock Isolation: CacheService lease (<10ms DocumentLock) + ScriptLock tryLock(25000)
  var lease = ttR27AcquireIsolatedLease_('RECONCILE_2027', 90);
  if (!lease.acquired) {
    ttR27ScheduleRetry60s_(tabNameOrNull || '');
    return {
      status: 202,
      skipped: true,
      body: { ok: true, queuedForRetry: true, reason: 'ISOLATED_LEASE_BUSY_RETRY_60S' }
    };
  }

  var scriptLock = LockService.getScriptLock();
  if (!scriptLock.tryLock(TT_R27_LOCK_WAIT_MS_)) {
    ttR27ReleaseIsolatedLease_(lease);
    ttR27ScheduleRetry60s_(tabNameOrNull || '');
    return {
      status: 202,
      skipped: true,
      body: { ok: true, queuedForRetry: true, reason: 'SCRIPT_LOCK_BUSY_25S_RETRY_60S' }
    };
  }

  try {
    var tabsToRead = [];
    if (typeof tabNameOrNull === 'string' && ttR27IsManagedTab_(tabNameOrNull)) {
      tabsToRead.push(tabNameOrNull);
    } else {
      tabsToRead = TT_R27_REAL_TABS_.slice();
    }

    var rows = [];
    var errorRows = [];
    var skippedTerminalGreenCount = 0;
    var forceIncludeRowMap = {};
    if (Array.isArray(opts.forceIncludeRows)) {
      for (var fi = 0; fi < opts.forceIncludeRows.length; fi++) {
        var fKey = String(opts.forceIncludeRows[fi] || '').trim();
        if (fKey) forceIncludeRowMap[fKey] = true;
      }
    } else if (opts.forceIncludeRows && typeof opts.forceIncludeRows === 'object') {
      for (var fk in opts.forceIncludeRows) {
        if (opts.forceIncludeRows[fk]) forceIncludeRowMap[String(fk)] = true;
      }
    }

    for (var t = 0; t < tabsToRead.length; t++) {
      var tabName = tabsToRead[t];
      var sh = ss.getSheetByName(tabName);
      if (!sh) continue;
      var lastRow = Math.min(sh.getLastRow(), TT_R27_MAX_ROWS_);
      if (lastRow < 2) continue;
      var isPl = (tabName === 'TK PL');
      var maxCols = Math.min(Math.max(sh.getLastColumn(), 12), TT_R27_MAX_COLS_);
      var headerRow = sh.getRange(1, 1, 1, Math.min(maxCols, 20)).getDisplayValues()[0] || [];
      var moneyCols = ttR27ResolveDynamicMoneyCols_(tabName, headerRow);
      var values = sh.getRange(2, 1, lastRow - 1, maxCols).getDisplayValues();

      // Pre-pass: count txRef occurrences in tab for duplicate detection
      var txRefCountMap = {};
      for (var p = 0; p < values.length; p++) {
        var pr = values[p];
        var pRef = String(isPl ? (pr[5] || '') : (pr[9] || '')).trim().toUpperCase();
        if (pRef) txRefCountMap[pRef] = (txRefCountMap[pRef] || 0) + 1;
      }

      for (var i = 0; i < values.length; i++) {
        var r = values[i];
        var rowIndex = i + 2;
        var rawDate = isPl ? (r[3] || '') : (r[2] || '');
        var rawPostingDate = isPl ? '' : (r[3] || '');
        var rawTxRef = isPl ? (r[5] || '') : (r[9] || '');
        var rawDebit = r[moneyCols.debitIdx] || '';
        var rawCredit = r[moneyCols.creditIdx] || '';
        var rawDesc = isPl ? (r[10] || '') : (r[8] || '');
        // Strictly extract bankPayerName from col H (idx 7, standard 3 tabs) / col O (idx 14, TK PL)
        var rawBankPayerName = isPl ? (r[14] || '') : (r[7] || '');
        var rawConfirm = isPl ? (r[22] || '') : (r[11] || '');
        var rawSuggest = isPl ? (r[23] || '') : (r[12] || '');
        var rawCat = isPl ? (r[24] || '') : (r[13] || '');
        var rawNote = isPl ? (r[25] || '') : (r[14] || '');
        var rawWebCode = isPl ? (r[28] || '') : (r[20] || '');
        var rawWebStatus = isPl ? (r[29] || '') : (r[21] || '');
        var rawWebAmt = isPl ? '' : (r[22] || '');
        var rawPartnerBankU = isPl ? (r[20] || '') : '';
        var rawDirectorAI = r[34] || '';
        var rawReserveAJ = r[35] || '';
        var rawBooking2026AN = r.length > 39 ? (r[39] === undefined || r[39] === null ? '' : r[39]) : '';
        var rawBooking2026AmountAO = r.length > 40 ? (r[40] === undefined || r[40] === null ? '' : r[40]) : '';
        var booking2026FlagStr = String(rawBooking2026AN).trim();
        var booking2026AmountStr = String(rawBooking2026AmountAO).trim();
        var hasBooking2026Cells = ttR27HasBooking2026Cell_(rawBooking2026AN, rawBooking2026AmountAO);

        var debit = ttR27ParseVnd_(rawDebit);
        var credit = ttR27ParseVnd_(rawCredit);
        var txRef = String(rawTxRef || '').trim();
        var txRefUp = txRef.toUpperCase();
        var confirmStr = String(rawConfirm || '').trim();
        var descStr = String(rawDesc || '').trim();
        var catStr = String(rawCat || '').trim();

        // Skip completely blank row
        if (!String(rawDate || '').trim() && !debit && !credit && !txRef && !confirmStr && !descStr && !catStr && !hasBooking2026Cells) {
          continue;
        }

        var occCount = txRefUp ? (txRefCountMap[txRefUp] || 1) : 1;
        var isForceIncluded = Boolean(forceIncludeRowMap[String(rowIndex)] || forceIncludeRowMap[tabName + ':' + rowIndex]);

        // Fast Pre-Filter: skip already-finalized green PT/PC rows with unique txRef
        // (NEVER skip Booking 2026 AN/AO populated rows OR rows explicitly edited on cols AN/AO via forceIncludeRows!)
        if (!isForceIncluded && ttR27IsTerminalGreenRow_(rawWebCode, rawWebStatus, occCount, rawBooking2026AN, rawBooking2026AmountAO, false)) {
          skippedTerminalGreenCount += 1;
          continue;
        }

        var txDateIso = ttR27ParseStrictDateIso_(rawDate);
        var postingDateIso = rawPostingDate ? ttR27ParseStrictDateIso_(rawPostingDate) : '';
        var amountVnd = (credit > 0 && debit === 0) ? credit : ((debit > 0 && credit === 0) ? debit : 0);
        var direction = (credit > 0 && debit === 0) ? 'IN' : ((debit > 0 && credit === 0) ? 'OUT' : '');
        var bankPayerName = String(rawBankPayerName || '').trim();
        var rawMoneyDisp = direction === 'IN' ? rawCredit : (direction === 'OUT' ? rawDebit : '');
        var balEvidence = moneyCols.balanceIdx >= 0 ? {
          prevBalanceVnd: i > 0 ? ttR27ParseBalanceVnd_(values[i - 1][moneyCols.balanceIdx]) : null,
          currBalanceVnd: ttR27ParseBalanceVnd_(r[moneyCols.balanceIdx]),
          nextBalanceVnd: (i + 1) < values.length ? ttR27ParseBalanceVnd_(values[i + 1][moneyCols.balanceIdx]) : null
        } : null;
        var localeMoneyCheck = amountVnd > 0
          ? ttR27DetectSuspectLocaleMoney_(amountVnd, rawMoneyDisp, balEvidence)
          : { suspect: false, recovered: false, parsedVnd: 0, originalVnd: 0, balDelta: null, flag: '', warningCode: '' };
        if (localeMoneyCheck.recovered) {
          amountVnd = localeMoneyCheck.parsedVnd;
          if (direction === 'IN') credit = amountVnd;
          else if (direction === 'OUT') debit = amountVnd;
          Logger.log('[syncReconcile2027AutoSync] INFO RECOVERED_X1000_BY_BALANCE_DIFF tab=' + tabName + ' row=' + rowIndex + ' orig=' + localeMoneyCheck.originalVnd + ' recovered=' + amountVnd + ' balDelta=' + localeMoneyCheck.balDelta);
        } else if (localeMoneyCheck.suspect) {
          Logger.log('[syncReconcile2027AutoSync] WARNING ' + localeMoneyCheck.warningCode + ' tab=' + tabName + ' row=' + rowIndex + ' display=' + rawMoneyDisp + ' parsed=' + amountVnd);
        }

        // Classify error / incomplete / wrong-year rows -> forward in errorRows[] (0 silent drop!)
        var errCode = '';
        if (!String(rawDate || '').trim()) {
          errCode = 'MISSING_TX_DATE';
        } else if (!txDateIso) {
          errCode = 'INVALID_TX_DATE';
        } else if (!txRef) {
          errCode = 'MISSING_TX_REF';
        } else if (!direction || amountVnd <= 0) {
          errCode = 'INVALID_AMOUNT';
        } else if (Number(txDateIso.slice(0, 4)) !== TT_R27_TARGET_YEAR_) {
          errCode = 'WRONG_YEAR_NOT_2027';
        } else if (occCount > 1) {
          errCode = 'DUPLICATE_TX_REF';
        }

        if (errCode) {
          errorRows.push({
            sheetTab: tabName,
            sheetRowIndex: rowIndex,
            rawDate: String(rawDate || '').trim(),
            txDate: txDateIso,
            direction: direction,
            debitVnd: debit,
            creditVnd: credit,
            amountVnd: amountVnd,
            bankTxRef: txRef,
            bankPayerName: bankPayerName,
            description: descStr,
            confirmedCode: confirmStr,
            category30: catStr,
            AN: booking2026FlagStr,
            AO: booking2026AmountStr,
            booking2026Flag: booking2026FlagStr,
            booking2026AmountVnd: booking2026AmountStr,
            errorCode: errCode
          });
          continue;
        }

        var topupHint = ttR27DetectSupplierTopupOutflow_(direction, bankPayerName, descStr, rawPartnerBankU);
        var sugMatch = ttR27ResolveSuggestionMatch_(rawSuggest, descStr);
        var rowObj = {
          sheetTab: tabName,
          sheetRowIndex: rowIndex,
          txDate: txDateIso,
          postingDate: postingDateIso,
          direction: direction,
          debitVnd: debit,
          creditVnd: credit,
          amountVnd: amountVnd,
          bankTxRef: txRef,
          requireTxRef: true,
          bankPayerName: bankPayerName,
          description: descStr,
          confirmedCode: confirmStr,
          suggestedCode: String(rawSuggest || '').trim(),
          matchSource: sugMatch.matchSource,
          fallbackSuggestedCodes: sugMatch.fallbackCodes,
          aiPending: sugMatch.aiPending,
          category30: catStr || (topupHint ? topupHint.category30Label : ''),
          note: String(rawNote || '').trim(),
          webVoucherCode: String(rawWebCode || '').trim(),
          webSyncStatus: String(rawWebStatus || '').trim(),
          webVoucherAmount: isPl ? '' : String(rawWebAmt || '').trim(),
          directorParty: String(rawDirectorAI || '').trim(),
          reserveFundCode: String(rawReserveAJ || '').trim(),
          AN: booking2026FlagStr,
          AO: booking2026AmountStr,
          booking2026Flag: booking2026FlagStr,
          booking2026AmountVnd: booking2026AmountStr,
          booking2026EditedFromSheet: isForceIncluded === true
        };
        if (localeMoneyCheck.recovered) {
          rowObj.amountRecoveryFlag = 'RECOVERED_X1000_BY_BALANCE_DIFF';
          rowObj.moneyLocaleWarning = 'RECOVERED_X1000_BY_BALANCE_DIFF';
          rowObj.originalAmountVnd = localeMoneyCheck.originalVnd;
          rowObj.balanceDiffEvidenceVnd = localeMoneyCheck.balDelta;
          rowObj.needsAccountantReview = true;
        } else if (localeMoneyCheck.suspect) {
          rowObj.amountRecoveryFlag = localeMoneyCheck.warningCode;
          rowObj.moneyLocaleWarning = localeMoneyCheck.warningCode;
          rowObj.needsAccountantReview = true;
        }
        if (topupHint) {
          rowObj.isSupplierFundTopup = true;
          rowObj.supplierTopupCode = topupHint.supplierCode;
          rowObj.suggestedCategory30Id = topupHint.category30Id;
          rowObj.suggestedCategory30Label = topupHint.category30Label;
        }
        if (isPl) {
          rowObj.O = bankPayerName;
          rowObj.U = String(rawPartnerBankU || '').trim();
        } else {
          rowObj.H = bankPayerName;
          rowObj.D = postingDateIso;
        }
        rows.push(rowObj);
      }
    }

    if (rows.length === 0 && errorRows.length === 0) {
      return {
        status: 200,
        skipped: true,
        body: {
          ok: true,
          skipped: true,
          reason: 'NO_PENDING_RECONCILE_ROWS',
          skippedTerminalGreenCount: skippedTerminalGreenCount
        }
      };
    }

    var meta = {
      triggerSource: opts.triggerSource || 'reconcile_2027_autosync',
      forceSync: opts.forceSync === true,
      forceUpsert: true,
      tabsSynced: tabsToRead,
      skippedTerminalGreenCount: skippedTerminalGreenCount,
      forwardedErrorRowsCount: errorRows.length,
      schemaVersion: 'reconcile_2027_v23_t36'
    };
    return ttR27PushSignedBatch_(rows, errorRows, meta);
  } finally {
    scriptLock.releaseLock();
    ttR27ReleaseIsolatedLease_(lease);
  }
}

/* ==================== VERSION-AGNOSTIC INSTALLABLE TRIGGERS ==================== */

function onReconcile2027Edit(e) {
  var sh = (e && e.range && e.range.getSheet) ? e.range.getSheet() : SpreadsheetApp.getActiveSheet();
  var name = sh ? String(sh.getName() || '').trim() : '';
  if (!ttR27IsManagedTab_(name)) {
    return { status: 200, skipped: true, body: { ok: true, reason: 'IGNORED_TAB_' + name } };
  }
  var syncOpts = { triggerSource: 'on_edit' };
  if (e && e.range && typeof e.range.getColumn === 'function') {
    var startCol = Number(e.range.getColumn()) || 0;
    var endCol = typeof e.range.getLastColumn === 'function'
      ? (Number(e.range.getLastColumn()) || startCol)
      : (startCol + Math.max(0, (typeof e.range.getNumColumns === 'function' ? Number(e.range.getNumColumns()) : 1) - 1));
    // Col 40 = AN (Booking 2026 pure checkbox), Col 41 = AO (Booking 2026 mixed amount)
    if (startCol <= 41 && endCol >= 40) {
      var startRow = typeof e.range.getRow === 'function' ? (Number(e.range.getRow()) || 2) : 2;
      var endRow = typeof e.range.getLastRow === 'function'
        ? (Number(e.range.getLastRow()) || startRow)
        : (startRow + Math.max(0, (typeof e.range.getNumRows === 'function' ? Number(e.range.getNumRows()) : 1) - 1));
      var forceRows = [];
      for (var r = Math.max(2, startRow); r <= Math.min(TT_R27_MAX_ROWS_, endRow); r++) {
        forceRows.push(r);
      }
      if (forceRows.length > 0) {
        syncOpts.forceIncludeRows = forceRows;
        syncOpts.forceSync = true;
      }
    }
  }
  return syncReconcile2027AutoSync(name, syncOpts);
}

function onReconcile2027Change(e) {
  var changeType = String((e && e.changeType) || 'OTHER').trim().toUpperCase();
  if (changeType === 'EDIT') {
    return { status: 200, skipped: true, body: { ok: true, reason: 'HANDLED_BY_ON_EDIT' } };
  }
  return syncReconcile2027AutoSync(null, { triggerSource: 'on_change_' + changeType, forceSync: false });
}

function onReconcile2027PeriodicSync() {
  return syncReconcile2027AutoSync(null, { triggerSource: 'periodic_15m', forceSync: false });
}

function removeReconcile2027Triggers() {
  var managedRe = /^(?:onReconcile2027Edit|onReconcile2027Change|onReconcile2027PeriodicSync|onReconcile2027RetryPending_|onBridgeEdit|onBridgeChange)(?:_v\d+(?:_\d+)*)?$/;
  var existing = ScriptApp.getProjectTriggers();
  var removed = 0;
  for (var i = 0; i < existing.length; i++) {
    if (managedRe.test(String(existing[i].getHandlerFunction() || ''))) {
      ScriptApp.deleteTrigger(existing[i]);
      removed += 1;
    }
  }
  return { ok: true, removed: removed };
}

function setupReconcile2027Triggers() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ttR27AssertAllowedWorkbook_(ss.getId(), TT_R27_DOMAIN_);
  removeReconcile2027Triggers();

  ScriptApp.newTrigger('onReconcile2027Edit').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('onReconcile2027Change').forSpreadsheet(ss).onChange().create();
  ScriptApp.newTrigger('onReconcile2027PeriodicSync').timeBased().everyMinutes(15).create();

  return {
    ok: true,
    version: TT_R27_SCRIPT_VERSION_,
    workbookId: ss.getId(),
    installed: ['onReconcile2027Edit', 'onReconcile2027Change', 'onReconcile2027PeriodicSync']
  };
}

function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('Times Travel Doi Soat 2027')
      .addItem('Cai dat Trigger tu dong (Edit + Change + 15 phut)', 'setupReconcile2027Triggers')
      .addItem('Go bo toan bo Trigger tu dong', 'removeReconcile2027Triggers')
      .addSeparator()
      .addItem('Dong bo ngay 4 nguon sao ke', 'syncReconcile2027AutoSync')
      .addToUi();
  } catch (err) {
    Logger.log('onOpen menu skipped: ' + err);
  }
}
