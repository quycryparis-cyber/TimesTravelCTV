/**
 * Times Travel CTV v6.11.77 (Thẻ 36 — Wave 0 Pure ES Module: M19 / M19.2)
 * Zero-dependency Supplier Confirmation CODE Extractor & Pure-JS PDF Text Extractor.
 * Covers all 19 M19.2 test cases (Đề 01..Đề 19):
 *   - Quoted history / signature / footer stripping + HTML table flattening
 *   - 5-intent email classifier (CONFIRMATION, PAYMENT_RECEIPT, CANCEL_OR_HOLD, AVAILABILITY_OR_QUOTE, NEUTRAL_CHAT)
 *   - Group A priority labels (single-line, multiline, HTML table) & Group B context-checked labels
 *   - Strict TEXT preservation (leading zeros, hyphens/slashes, casing, "Party 1234567", promo suffix stripping)
 *   - Strict exclusion blocklist (TIMESBK/TIMESTD/TIMESDVL, PT/PC/PTC/DNC, OTA-prefix, TET-prefix/promo, SWIFT, bank/phone/date/MST/memo)
 *   - Multi-code service disambiguation (current vs referenced other booking, service context matching, Fail-Closed ties)
 *   - Pure-JS PDF FlateDecode text extractor using Web DecompressionStream + /Encrypt password-locked guard
 */

export const SUPPLIER_EMAIL_INTENTS = Object.freeze({
  CONFIRMATION: 'CONFIRMATION',
  PAYMENT_RECEIPT: 'PAYMENT_RECEIPT',
  CANCEL_OR_HOLD: 'CANCEL_OR_HOLD',
  AVAILABILITY_OR_QUOTE: 'AVAILABILITY_OR_QUOTE',
  NEUTRAL_CHAT: 'NEUTRAL_CHAT'
});

const HTML_ENTITY_MAP = Object.freeze({
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ndash: '–',
  mdash: '—',
  laquo: '«',
  raquo: '»',
  bull: '·',
  middot: '·',
  hellip: '...'
});

function decodeHtmlEntities(str) {
  return String(str || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, ent) => {
    const low = String(ent || '').toLowerCase();
    if (low.startsWith('#x')) {
      const cp = parseInt(low.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    if (low.startsWith('#')) {
      const cp = parseInt(low.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    return Object.prototype.hasOwnProperty.call(HTML_ENTITY_MAP, low) ? HTML_ENTITY_MAP[low] : full;
  });
}

function foldAscii(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function stripPlainQuotesAndSignatures(rawText) {
  const normalized = String(rawText ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00A0/g, ' ');
  if (!normalized.trim()) return { text: '', hadQuotedHistory: false, hadSignature: false };

  let hadQuotedHistory = false;
  let hadSignature = false;

  const lines = normalized.split('\n');
  const kept = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    const nextLine = i + 1 < lines.length ? lines[i + 1].trim() : '';

    // Quoted reply / forward boundary headers
    if (
      /^-{2,}\s*(?:Original Message|Forwarded message|Thư được chuyển tiếp|Tin nhắn gốc)\s*-{2,}$/i.test(trimmed)
      || /^On\s+.+wrote:\s*$/i.test(trimmed)
      || /^Vào\s+.+(?:đã viết|viết):\s*$/i.test(trimmed)
      || /^Begin forwarded message:\s*$/i.test(trimmed)
      || /^_{5,}$/.test(trimmed)
      || (/^(?:From|Từ)\s*:\s*.+$/i.test(trimmed) && /^(?:Sent|Date|Ngày|To|Đến|Subject|Chủ đề)\s*:/i.test(nextLine))
    ) {
      hadQuotedHistory = true;
      break;
    }

    // Standard signature / footer delimiter ("-- ", "Best regards,", "Trân trọng,")
    if (/^--\s*$/.test(line)) {
      hadSignature = true;
      break;
    }

    // Strip standard quoted '>' lines
    if (/^\s*>/.test(line)) {
      hadQuotedHistory = true;
      continue;
    }

    kept.push(line);
  }

  // Soft signature / disclaimer tail strip (only after at least 1 content line)
  const afterQuote = kept.join('\n');
  const sigLines = afterQuote.split('\n');
  const finalLines = [];
  for (let i = 0; i < sigLines.length; i += 1) {
    const line = sigLines[i];
    const trimmed = line.trim();
    if (
      finalLines.some((l) => l.trim().length > 0)
      && (
        /^(?:This\s+email\s+(?:and\s+any\s+attachments?\s+)?is\s+confidential|CONFIDENTIALITY\s+NOTICE|DISCLAIMER\s*:)/i.test(trimmed)
        || /^(?:Sent\s+from\s+my\s+(?:iPhone|iPad|Android|Samsung|Outlook|Mail))/i.test(trimmed)
        || /^(?:Được\s+gửi\s+từ\s+(?:iPhone|iPad|Android))/i.test(trimmed)
      )
    ) {
      hadSignature = true;
      break;
    }
    finalLines.push(line);
  }

  const text = finalLines
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text, hadQuotedHistory, hadSignature };
}

function flattenHtmlToCleanText(rawHtml) {
  let html = String(rawHtml ?? '');
  if (!html.trim()) return { text: '', hadQuotedHistory: false, hadTables: false };

  let hadQuotedHistory = false;
  const hadTables = /<(?:table|tr|td|th)\b/i.test(html);

  // Strip <head>, <style>, <script>, <noscript>, <svg>, HTML comments
  html = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(head|style|script|noscript|svg|title)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  // Strip Gmail / Outlook quoted reply containers before flattening
  const beforeQuoteStrip = html;
  html = html
    .replace(/<div\b[^>]*class=["'][^"']*(?:gmail_quote|gmail_extra|yahoo_quoted|moz-cite-prefix)[^"']*["'][^>]*>[\s\S]*$/gi, '')
    .replace(/<div\b[^>]*id=["'](?:appendonsend|divRplyFwdMsg|mail-editor-reference-message-container)["'][^>]*>[\s\S]*$/gi, '')
    .replace(/<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/gi, '');
  if (html.length < beforeQuoteStrip.length) hadQuotedHistory = true;

  // Strip decorative footer / signature containers if explicitly tagged
  html = html.replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, ' ');

  // Flatten HTML tables row-by-row: <tr><td>Label</td><td>Value</td></tr> -> "Label: Value\n"
  html = html.replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (_match, rowInner) => {
    const cells = [];
    const cellRe = /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;
    let cm;
    while ((cm = cellRe.exec(rowInner)) !== null) {
      const cellClean = decodeHtmlEntities(
        cm[1]
          .replace(/<br\s*\/?>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
      )
        .replace(/\u00A0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cellClean) cells.push(cellClean);
    }
    if (cells.length === 0) return '\n';
    if (cells.length === 2) {
      const left = cells[0].replace(/[:：]\s*$/, '');
      return `\n${left}: ${cells[1]}\n`;
    }
    return `\n${cells.join(' | ')}\n`;
  });

  // Convert remaining block tags to newlines and strip inline tags
  html = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|section|article|header|table|ul|ol|dl|dt|dd|hr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(html)
    .replace(/\u00A0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const stripped = stripPlainQuotesAndSignatures(decoded);
  return {
    text: stripped.text,
    hadQuotedHistory: hadQuotedHistory || stripped.hadQuotedHistory,
    hadTables
  };
}

/**
 * Detailed variant of `stripEmailQuotedAndNoise` returning structured parts.
 */
export function stripEmailQuotedAndNoiseDetailed(text = '', html = '') {
  const plainRes = stripPlainQuotesAndSignatures(text);
  const htmlRes = flattenHtmlToCleanText(html);

  let latestText = '';
  const plainIsStub = !plainRes.text
    || plainRes.text.length < 36
    || /^(?:please\s+view\s+(?:this\s+email\s+in\s+)?html|view\s+html|see\s+attached|html\s+only)/i.test(plainRes.text);

  if (plainIsStub && htmlRes.text) {
    latestText = htmlRes.text;
  } else if (htmlRes.text && htmlRes.hadTables) {
    // Merge HTML table lines missing from plain text so Đề 06 (HTML table with plain stub) always preserves table pairs
    const plainFold = foldAscii(plainRes.text);
    const extraTableLines = htmlRes.text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && l.includes(':') && !plainFold.includes(foldAscii(l)));
    latestText = extraTableLines.length > 0
      ? `${plainRes.text}\n${extraTableLines.join('\n')}`.trim()
      : plainRes.text;
  } else {
    latestText = plainRes.text || htmlRes.text;
  }

  return {
    latestText,
    plainLatestText: plainRes.text,
    htmlLatestText: htmlRes.text,
    hadQuotedHistory: plainRes.hadQuotedHistory || htmlRes.hadQuotedHistory,
    hadSignature: plainRes.hadSignature,
    hadHtmlTables: htmlRes.hadTables
  };
}

/**
 * Strips RE/FW quoted reply history, email signatures, footers, and decorative HTML while
 * cleanly flattening HTML tables (`<td>Label</td><td>Value</td>` -> `Label: Value`).
 * Returns the cleaned latest message string.
 */
export function stripEmailQuotedAndNoise(text = '', html = '') {
  return stripEmailQuotedAndNoiseDetailed(text, html).latestText;
}

function unwrapLatestTextArg(latestTextOrObj) {
  if (latestTextOrObj && typeof latestTextOrObj === 'object') {
    return String(latestTextOrObj.latestText ?? latestTextOrObj.text ?? '');
  }
  return String(latestTextOrObj ?? '');
}

function removePolicyDisclaimerPhrases(foldedText) {
  // Neutralize standard cancellation policy clauses so "Chính sách hủy: miễn phí hủy..." never triggers CANCEL_OR_HOLD
  return foldedText
    .replace(/(?:chinh sach huy|dieu kien huy|quy dinh huy|cancellation policy|cancel policy|free cancellation|non[- ]refundable|mien phi huy)[^\n.]{0,120}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Classifies the latest supplier email into 5 mutually-exclusive intents:
 *   - `CONFIRMATION`
 *   - `PAYMENT_RECEIPT`
 *   - `CANCEL_OR_HOLD`
 *   - `AVAILABILITY_OR_QUOTE`
 *   - `NEUTRAL_CHAT`
 */
export function classifySupplierEmailIntent(latestText = '', subject = '') {
  const cleanLatest = unwrapLatestTextArg(latestText);
  const cleanSubj = String(subject ?? '').trim();
  const combinedRaw = [cleanSubj, cleanLatest].filter(Boolean).join('\n');
  const foldedAll = foldAscii(combinedRaw);
  const foldedNoPolicy = removePolicyDisclaimerPhrases(foldedAll);
  const foldedSubject = foldAscii(cleanSubj);

  const signals = [];

  // 1. Strong confirmation patterns (hotel/booking confirmation code or explicit confirmed room)
  // Scrub transfer-memo / bank / promo lines before checking bare "code:" so payment remittance memos (DE_10) never masquerade as confirmation codes
  const foldedForBareCode = foldedAll
    .replace(/(?:noi\s*dung\s*(?:ck|chuyen\s*khoan)|transfer\s*(?:memo|content|remark)|remittance\s*info|ma\s*giam\s*gia|promo\s*code|voucher\s*code|coupon\s*code)[^\n]*/g, ' ');
  const hasExplicitConfirmLabel = /(?:ma\s*xac\s*nhan(?:\s*dat\s*phong|\s*booking)?|ma\s*dat\s*phong(?:\s*khach\s*san)?|ma\s*booking|code\s*dat\s*phong|gui\s*(?:lai\s*)?(?:code(?:\s*(?:dat\s*phong|booking|xac\s*nhan))?|xac\s*nhan(?:\s*(?:dat\s*phong|booking|phong))?)\s*[:：#\-]?\s*(?:party\s+\d|(?!times(?:bk|td|dvl)|ptc?\d|pc\d|dnc\d|ota\d|tet\d|swift)[a-z0-9][a-z0-9\-/]*\d)|booking\s*confirmation|confirmation\s*(?:no|number|code|#|ref|id)|reservation\s*(?:no|number|code|#|ref|id)|hotel\s*(?:confirmation|booking)\s*(?:no|number|ref|code|#)|booking\s*(?:no|number|code|#|ref|reference|id)|\bpnr\b)/i.test(foldedAll);
  const hasBareCodeLabel = /(?<!promo\s)(?<!voucher\s)(?<!coupon\s)(?<!discount\s)\bcode\s*[:：#]\s*(?:party\s+\d|(?!times(?:bk|td|dvl)|ptc?\d|pc\d|dnc\d|ota\d|tet\d|swift)[a-z0-9][a-z0-9\-/]*\d)/i.test(foldedForBareCode);
  const hasConfirmVerb = /(?:da\s*xac\s*nhan(?:\s*(?:dat\s*phong|booking|phong))?|xac\s*nhan\s*(?:dat\s*phong|booking|phong|giu\s*phong\s*thanh\s*cong)|gui\s*xac\s*nhan\s*[:：#\-]|dat\s*phong\s*thanh\s*cong|booking\s*(?:is\s*)?confirmed|reservation\s*(?:is\s*)?confirmed|we\s+(?:are\s+pleased\s+to\s+|are\s+happy\s+to\s+)?confirm\s+(?:your\s+)?(?:room|booking|reservation)|pleased\s+to\s+confirm|confirmed\s+under\s+code|confirm\s+your\s+room\s+reservation)/i.test(foldedAll);

  // 2. Cancel / Hold / Waitlist / Sold Out cues (checked on policy-scrubbed text!)
  const hasCancelCue = /(?:da\s*huy(?:\s*(?:dat\s*phong|booking|phong))?|huy\s*(?:dat\s*phong|booking|don)|xac\s*nhan\s*huy|booking\s*(?:has\s*been\s*)?cancel(?:l)?ed|reservation\s*(?:has\s*been\s*)?cancel(?:l)?ed|cancellation\s*(?:confirmation|notice|number)|cancelled\s+successfully|tu\s*choi\s*(?:dat\s*phong|booking)|het\s*phong|khong\s*con\s*phong|fully\s*booked|sold\s*out)/i.test(foldedNoPolicy);
  const hasHoldWaitlistCue = /(?:wait\s*list|waitlisted|danh\s*sach\s*cho|tam\s*giu|giu\s*phong\s*tam|on\s*hold|hold\s*(?:only|until|booking)|chua\s*xac\s*nhan|chua\s*duoc\s*xac\s*nhan|pending\s*confirmation|tentative\s*(?:booking|hold)|release\s*(?:date|booking)|auto\s*release|not\s+(?:yet\s+)?confirmed)/i.test(foldedNoPolicy);

  // 3. Payment receipt / remittance advice cues
  const hasPaymentReceiptCue = /(?:bien\s*lai\s*thanh\s*toan|bien\s*nhan\s*(?:thanh\s*toan|thu\s*tien)|xac\s*nhan\s*(?:da\s*nhan\s*)?(?:thanh\s*toan|chuyen\s*khoan|tien\s*coc)|da\s*nhan\s*(?:du\s*)?(?:thanh\s*toan|tien|coc|chuyen\s*khoan)|payment\s*(?:receipt|received|confirmation|acknowledged)|receipt\s*of\s*payment|remittance\s*advice|uy\s*nhiem\s*chi|giao\s*dich\s*(?:thanh\s*toan|chuyen\s*khoan)\s*thanh\s*cong|deposit\s*received|we\s+have\s+received\s+(?:your\s+)?payment)/i.test(foldedAll);

  // 4. Availability / Quotation / Proforma cues
  const hasQuoteOrAvailCue = /(?:bao\s*gia|bang\s*gia|quotation|\bquote\b|rate\s*offer|gia\s*phong\s*(?:ap\s*dung|du\s*kien|tham\s*khao)|hien\s*con\s*phong|con\s*phong\s*trong|room\s*availability|available\s+for\s+your\s+dates|proforma\s*invoice|de\s*nghi\s*thanh\s*toan|vui\s*long\s*thanh\s*toan\s*de\s*(?:giu\s*phong|xac\s*nhan)|chua\s*giu\s*phong|please\s+advise\s+if\s+you\s+(?:would\s+like|wish)\s+to\s+(?:book|proceed)|check\s*availability)/i.test(foldedAll);

  // Priority evaluation:
  // A. Cancel / Waitlist / Hold takes precedence when explicit (and not merely a confirmed rebooking)
  if (hasCancelCue || (hasHoldWaitlistCue && !hasConfirmVerb)) {
    if (hasCancelCue) signals.push('cancel_or_soldout_cue');
    if (hasHoldWaitlistCue) signals.push('hold_or_waitlist_cue');
    return {
      intent: SUPPLIER_EMAIL_INTENTS.CANCEL_OR_HOLD,
      confidence: 'high',
      signals,
      isConfirmable: false,
      recommendedAction: hasCancelCue ? 'ALERT_CANCEL_REVIEW' : 'HOLD_PENDING'
    };
  }

  // B. Payment receipt ONLY (no explicit booking/room confirmation code)
  const hasRoomBookingConfirmContext = hasExplicitConfirmLabel || hasConfirmVerb;
  const isPaymentSubject = /(?:bien\s*lai|payment\s*receipt|remittance|xac\s*nhan\s*thanh\s*toan|da\s*nhan\s*tien)/i.test(foldedSubject);
  if (hasPaymentReceiptCue && (!hasRoomBookingConfirmContext || (isPaymentSubject && !hasExplicitConfirmLabel))) {
    signals.push('payment_receipt_only');
    return {
      intent: SUPPLIER_EMAIL_INTENTS.PAYMENT_RECEIPT,
      confidence: 'high',
      signals,
      isConfirmable: false,
      recommendedAction: 'IGNORE_PAYMENT_ONLY'
    };
  }

  // C. Availability / Quote ONLY (no explicit booking confirmation)
  if (hasQuoteOrAvailCue && !hasExplicitConfirmLabel && !hasConfirmVerb) {
    signals.push('availability_or_quote_only');
    return {
      intent: SUPPLIER_EMAIL_INTENTS.AVAILABILITY_OR_QUOTE,
      confidence: 'high',
      signals,
      isConfirmable: false,
      recommendedAction: 'HOLD_PENDING'
    };
  }

  // D. Explicit confirmation (or bare "Code: <CODE>" when no payment/cancel/quote intent matched)
  if (hasExplicitConfirmLabel || hasBareCodeLabel || hasConfirmVerb) {
    if (hasExplicitConfirmLabel) signals.push('explicit_confirmation_label');
    if (hasBareCodeLabel) signals.push('bare_code_label');
    if (hasConfirmVerb) signals.push('explicit_confirmation_verb');
    return {
      intent: SUPPLIER_EMAIL_INTENTS.CONFIRMATION,
      confidence: hasExplicitConfirmLabel && hasConfirmVerb ? 'high' : 'medium',
      signals,
      isConfirmable: true,
      recommendedAction: 'SUGGEST_CODE'
    };
  }

  // E. Neutral chat / acknowledgement
  signals.push('neutral_or_no_confirm_signal');
  return {
    intent: SUPPLIER_EMAIL_INTENTS.NEUTRAL_CHAT,
    confidence: 'low',
    signals,
    isConfirmable: false,
    recommendedAction: 'HOLD_PENDING'
  };
}

// Promo / campaign suffixes stripped ONLY when clearly separated by space + dash/en-dash/em-dash/pipe/parens
const PROMO_SUFFIX_RE = /\s+(?:[-–—|]\s*(?:SPRING|SUMMER|AUTUMN|FALL|WINTER|TET|HOLIDAY|PROMO|SALE|DEAL|FLASH|EARLY\s*BIRD|SPECIAL|OFFER|PACKAGE|COMBO|VIP|DISCOUNT|VOUCHER|CAMPAIGN)\b.*|\((?:SPRING|SUMMER|AUTUMN|WINTER|TET|PROMO|SALE|DEAL|EARLY\s*BIRD|SPECIAL|OFFER|VIP|DISCOUNT)[^)]*\))$/i;

const EXCLUDED_STOPWORDS = new Set([
  'CONFIRM', 'CONFIRMED', 'CONFIRMATION', 'BOOKING', 'RESERVATION', 'HOTEL', 'RESORT', 'VILLA',
  'NUMBER', 'CODE', 'REF', 'REFERENCE', 'ID', 'NO', 'NUM', 'PNR', 'VND', 'USD', 'EUR',
  'PDF', 'JPG', 'JPEG', 'PNG', 'HTML', 'EMAIL', 'MAIL', 'TEAM', 'SALES', 'ADMIN', 'NOTE',
  'PENDING', 'CANCEL', 'CANCELLED', 'CANCELED', 'HOLD', 'WAITLIST', 'NONE', 'NULL', 'NA', 'N/A',
  'UNC', 'SWIFT', 'IBAN', 'BANK', 'ACCOUNT', 'TRANSFER', 'PAYMENT', 'RECEIPT', 'INVOICE',
  'SPRING', 'SUMMER', 'AUTUMN', 'WINTER', 'SALE', 'PROMO', 'VOUCHER', 'COUPON', 'DISCOUNT',
  'CHECKIN', 'CHECKOUT', 'ROOM', 'ROOMS', 'GUEST', 'ADULT', 'CHILD', 'NIGHT', 'NIGHTS',
  'THANKS', 'REGARDS', 'DEAR', 'HELLO', 'ATTACHED', 'BELOW', 'ABOVE', 'PLEASE', 'VIETNAM'
]);

function cleanCandidateToken(rawToken, options = {}) {
  let token = String(rawToken ?? '').trim();
  if (!token) return '';

  // Strip surrounding quotes / brackets / trailing punctuation
  token = token
    .replace(/^[\s:：#\-–—"'`([{]+/, '')
    .replace(/[\s.,;:!?)"'`\]}]+$/, '')
    .trim();

  // Strip promo suffix like "001234 – SPRING SALE" -> "001234"
  token = token.replace(PROMO_SUFFIX_RE, '').trim();

  // Also strip trailing Vietnamese/English prose after a separator ("BK1234567 - Đã xác nhận", "001234 | Confirmed")
  token = token.replace(/\s+[-–—|]\s+[A-Za-zÀ-ỹ\s]{3,}$/u, '').trim();

  // Handle "Party 1234567": preserve full "Party 1234567" unless verified NCC rule explicitly sets nccStripPartyPrefix=true
  const partyMatch = /^(Party)\s+([A-Za-z0-9][A-Za-z0-9\-/]{2,20})\b/i.exec(token);
  if (partyMatch) {
    if (options.nccStripPartyPrefix === true) {
      return partyMatch[2];
    }
    return `${partyMatch[1]} ${partyMatch[2]}`;
  }

  // Otherwise stop at first whitespace (keep internal hyphens/slashes like AB-00123, HT-00123, XY/123)
  const firstPart = token.split(/\s+/)[0] || '';
  return firstPart.replace(/[\s.,;:!?)"'`\]}]+$/, '').trim();
}

function isExcludedSupplierCodeCandidate(candidate, lineText = '', label = '', options = {}) {
  const code = String(candidate || '').trim();
  if (!code || code.length < 2 || code.length > 32) return { excluded: true, reason: 'LENGTH' };

  const upper = code.toUpperCase();
  const compactUpper = upper.replace(/[\s\-/]/g, '');

  // Explicit orderCode exclusion
  const ownOrderCode = String(options.orderCode || '').trim().toUpperCase();
  if (ownOrderCode && upper === ownOrderCode) return { excluded: true, reason: 'OWN_ORDER_CODE' };

  // Internal Times Travel codes, vouchers, OTA, TET/promo, SWIFT/BANK codes
  if (/^TIMES(?:BK|TD|DVL)\d*/i.test(upper)) return { excluded: true, reason: 'INTERNAL_TIMES_CODE' };
  if (/^(?:PTC|PT|PC|DNC|CQ|GD|VAY|CT)\d+$/i.test(upper)) return { excluded: true, reason: 'INTERNAL_VOUCHER_CODE' };
  if (/^OTA\d+$/i.test(upper)) return { excluded: true, reason: 'OTA_BLOCKLIST' };
  if (/^TET\d+$/i.test(upper)) return { excluded: true, reason: 'PROMO_TET_BLOCKLIST' };
  if (/^(?:SALE|PROMO|VOUCHER|COUPON|DISCOUNT|SPRING|SUMMER|AUTUMN|WINTER)\d*$/i.test(upper)) {
    return { excluded: true, reason: 'PROMO_BLOCKLIST' };
  }
  if (/^SWIFT/i.test(upper) || /^BANK[A-Z0-9]{2,}$/i.test(upper)) {
    return { excluded: true, reason: 'SWIFT_OR_BANK_CODE' };
  }
  if (EXCLUDED_STOPWORDS.has(upper) || EXCLUDED_STOPWORDS.has(compactUpper)) {
    return { excluded: true, reason: 'STOPWORD' };
  }

  // Must contain at least 1 digit, EXCEPT explicit 6-char PNR label (not SWIFT/bank)
  const isPnrLabel = /\bpnr\b/i.test(String(label || ''));
  const hasDigit = /\d/.test(code);
  if (!hasDigit) {
    if (!(isPnrLabel && /^[A-Z]{6}$/.test(upper))) {
      return { excluded: true, reason: 'NO_DIGIT' };
    }
  }

  // Reject dates (DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD, DD/MM/YY)
  if (
    /^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(code)
    || /^\d{4}[/-]\d{1,2}[/-]\d{1,2}$/.test(code)
  ) {
    return { excluded: true, reason: 'DATE_VALUE' };
  }

  // Reject money amounts (e.g. 1.500.000, 2,000,000)
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(code)) {
    return { excluded: true, reason: 'MONEY_AMOUNT' };
  }

  // Reject Vietnamese phone numbers & hotlines
  if (/^(?:\+?84|0)[35789]\d{8}$/.test(compactUpper) || /^(?:1800|1900)\d{4,6}$/.test(compactUpper)) {
    return { excluded: true, reason: 'PHONE_NUMBER' };
  }

  // Reject bank account numbers / MST / SWIFT / transfer memo lines
  const foldedLine = foldAscii(lineText);
  if (
    /\b(?:swift|bic|iban)\b/.test(foldedLine)
    || /\b(?:so\s*tai\s*khoan|stk|account\s*(?:no|number|#)|bank\s*account|ngan\s*hang|chi\s*nhanh)\b/.test(foldedLine)
    || /\b(?:ma\s*so\s*thue|\bmst\b|tax\s*(?:code|id|no))\b/.test(foldedLine)
    || /\b(?:hotline|dien\s*thoai|tel|phone|mobile|fax|zalo)\b/.test(foldedLine)
    || /\b(?:noi\s*dung\s*(?:ck|chuyen\s*khoan)|transfer\s*(?:memo|content|remark)|remittance\s*info)\b/.test(foldedLine)
    || /\b(?:ma\s*giam\s*gia|promo\s*code|voucher\s*code|coupon\s*code|uu\s*dai)\b/.test(foldedLine)
  ) {
    // Allow ONLY if the matched label itself is an explicit Group A booking confirmation label on the same line
    // AND the candidate itself does not appear right after SWIFT/STK/MST/Hotline!
    const escaped = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nearBadCtx = new RegExp(`(?:swift|bic|iban|stk|so\\s*tai\\s*khoan|account\\s*(?:no|number|#)|mst|ma\\s*so\\s*thue|tax\\s*(?:code|id)|hotline|tel|phone|noi\\s*dung\\s*(?:ck|chuyen\\s*khoan)|transfer\\s*memo|promo\\s*code|voucher\\s*code|ma\\s*giam\\s*gia)[^\\n]{0,28}${escaped}`, 'i');
    if (nearBadCtx.test(lineText) || nearBadCtx.test(foldedLine)) {
      return { excluded: true, reason: 'NOISE_CONTEXT' };
    }
  }

  // Reject pure 12+ digit strings (bank accounts / transaction hashes) unless explicitly labeled Confirmation/Reservation
  if (/^\d{12,}$/.test(code) && !/confirmation|reservation|booking|xac\s*nhan/i.test(foldAscii(label))) {
    return { excluded: true, reason: 'TOO_MANY_DIGITS_BANK_LIKE' };
  }

  return { excluded: false, reason: '' };
}

const GROUP_A_LABELS = [
  'mã\\s*xác\\s*nhận\\s*đặt\\s*phòng',
  'mã\\s*đặt\\s*phòng\\s*khách\\s*sạn',
  'mã\\s*đặt\\s*phòng',
  'mã\\s*xác\\s*nhận\\s*booking',
  'mã\\s*booking',
  'code\\s*đặt\\s*phòng',
  'gửi\\s*xác\\s*nhận(?:\\s*(?:đặt\\s*phòng|booking|phòng))?',
  'xác\\s*nhận\\s*(?:đặt\\s*phòng|booking|phòng)',
  'mã\\s*xác\\s*nhận',
  'hotel\\s*confirmation\\s*(?:no\\.?|number|code|#|ref\\.?)?',
  'hotel\\s*booking\\s*(?:ref\\.?|reference|no\\.?|number|code|#)',
  'booking\\s*confirmation\\s*(?:no\\.?|number|code|#|ref\\.?)?',
  'confirmation\\s*(?:no\\.?|number|code|#|ref\\.?)',
  'reservation\\s*(?:no\\.?|number|code|#|ref\\.?)',
  'booking\\s*(?:no\\.?|number|code|#|ref\\.?|reference)',
  'pnr\\s*(?:no\\.?|code|#)?'
];

const GROUP_B_LABELS = [
  'mã\\s*đơn\\s*hàng\\s*khách\\s*sạn',
  'gửi\\s*(?:lại\\s*)?code(?:\\s*(?:đặt\\s*phòng|booking|xác\\s*nhận))?',
  'booking\\s*id',
  'reservation\\s*id',
  'confirmation\\s*id',
  'hotel\\s*ref\\.?',
  'code\\s*(?:xác\\s*nhận|booking|đặt\\s*phòng|ks|ncc)',
  '\\bcode\\b',
  '\\bref\\.(?!\\s*to)'
];

const REFERENCED_OTHER_BOOKING_RE = /(?:tham\s*chieu|don\s*(?:cu|truoc|khac)|booking\s*(?:cu|truoc|khac)|xep\s*gan(?:\s*nhom)?|gan\s*(?:nhom\s*)?(?:booking|don|ma\s*dat\s*phong|phong|code)|ghep\s*gan|cung\s*tang\s*voi|lien\s*ket\s*voi|previous\s*(?:booking|reservation|confirmation|code)|old\s*(?:booking|reservation|code)|instead\s*of|thay\s*(?:cho|the)|khac\s*voi|reference\s*to|lien\s*quan\s*den\s*don|other\s*booking|another\s*booking|cancelled\s*booking|canceled\s*booking|don\s*da\s*huy)/i;

const CURRENT_BOOKING_BOOST_RE = /(?:xac\s*nhan\s*(?:moi|chinh\s*thuc|cho\s*don\s*nay)|new\s*(?:confirmation|booking|code)|current\s*booking|confirmed\s*(?:under|as|with)|ma\s*xac\s*nhan\s*(?:moi|dat\s*phong))/i;

function buildDateVariants(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate || '').trim());
  if (!m) return [];
  const [, yyyy, mm, dd] = m;
  const dNoZero = String(Number(dd));
  const mNoZero = String(Number(mm));
  return [
    `${yyyy}-${mm}-${dd}`,
    `${dd}/${mm}/${yyyy}`,
    `${dd}-${mm}-${yyyy}`,
    `${dd}/${mm}`,
    `${dNoZero}/${mNoZero}/${yyyy}`,
    `${dNoZero}/${mNoZero}`
  ];
}

/**
 * Disambiguates multiple CODE candidates for a target service (Đề 07 & Đề 08).
 * - Strongly demotes codes mentioned as referenced / previous / old / cancelled bookings.
 * - Matches candidate context windows against `serviceContext` (guestName, roomName, hotelName, checkIn, checkOut).
 * - Prefers Group A over Group B when tied.
 * - Fails closed (`ambiguous: true, bestCode: ''`) if 2+ active candidates remain equally tied!
 */
export function disambiguateMultiCodeForService(candidates = [], serviceContext = {}) {
  const list = Array.isArray(candidates) ? candidates.filter((c) => c && c.code) : [];
  if (list.length === 0) {
    return { bestCode: '', winner: null, ambiguous: false, ranked: [] };
  }
  if (list.length === 1) {
    const only = list[0];
    if (only.isReferencedOther) {
      return { bestCode: '', winner: null, ambiguous: false, ranked: [{ ...only, score: -10 }] };
    }
    return { bestCode: only.code, winner: only, ambiguous: false, ranked: [{ ...only, score: only.group === 'A' ? 10 : 6 }] };
  }

  const ctx = serviceContext && typeof serviceContext === 'object' ? serviceContext : {};
  const guestFold = foldAscii(ctx.guestName || ctx.guestRepName || '');
  const roomFold = foldAscii(ctx.roomName || ctx.roomSummary || '');
  const hotelFold = foldAscii(ctx.hotelName || ctx.supplierName || '');
  const checkInVariants = buildDateVariants(ctx.checkIn || '');
  const checkOutVariants = buildDateVariants(ctx.checkOut || '');

  const scored = list.map((cand) => {
    let score = cand.group === 'A' ? 10 : 5;
    const reasons = [cand.group === 'A' ? 'group_a' : 'group_b'];
    const lineFold = foldAscii(cand.line || '');
    const nearFold = foldAscii(cand.contextWindow || cand.line || '');
    const beforeFold = foldAscii(cand.beforeSnippet || cand.line || '');

    // Check referenced/other booking cue immediately preceding or on same clause
    const isRefOther = cand.isReferencedOther === true || REFERENCED_OTHER_BOOKING_RE.test(beforeFold);
    if (isRefOther) {
      score -= 12;
      reasons.push('referenced_other_booking');
    }
    if (CURRENT_BOOKING_BOOST_RE.test(beforeFold) && !isRefOther) {
      score += 4;
      reasons.push('current_booking_boost');
    }

    // Match serviceContext fields in local context window (prefer line match > window match)
    if (guestFold && guestFold.length >= 3) {
      if (lineFold.includes(guestFold)) {
        score += 6;
        reasons.push('guest_line_match');
      } else if (nearFold.includes(guestFold)) {
        score += 3;
        reasons.push('guest_ctx_match');
      }
    }
    if (roomFold && roomFold.length >= 3) {
      if (lineFold.includes(roomFold)) {
        score += 6;
        reasons.push('room_line_match');
      } else if (nearFold.includes(roomFold)) {
        score += 3;
        reasons.push('room_ctx_match');
      }
    }
    if (hotelFold && hotelFold.length >= 3) {
      if (lineFold.includes(hotelFold)) {
        score += 4;
        reasons.push('hotel_line_match');
      } else if (nearFold.includes(hotelFold)) {
        score += 2;
        reasons.push('hotel_ctx_match');
      }
    }
    const rawNear = String(cand.contextWindow || cand.line || '');
    if (checkInVariants.some((v) => rawNear.includes(v))) {
      score += 4;
      reasons.push('checkin_match');
    }
    if (checkOutVariants.some((v) => rawNear.includes(v))) {
      score += 2;
      reasons.push('checkout_match');
    }

    return {
      ...cand,
      isReferencedOther: isRefOther,
      score,
      scoreReasons: reasons
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const active = scored.filter((c) => !c.isReferencedOther && c.score > 0);
  if (active.length === 0) {
    return { bestCode: '', winner: null, ambiguous: false, ranked: scored };
  }
  if (active.length === 1) {
    return { bestCode: active[0].code, winner: active[0], ambiguous: false, ranked: scored };
  }
  if (active[0].score > active[1].score) {
    return { bestCode: active[0].code, winner: active[0], ambiguous: false, ranked: scored };
  }
  // Tied top candidates -> Fail-Closed ambiguous
  return { bestCode: '', winner: null, ambiguous: true, ranked: scored };
}

/**
 * Extracts supplier confirmation CODE candidates from latest email text / HTML / subject.
 * Pure, deterministic, zero-mutation (never alters itemStatus or deducts Commit).
 */
export function extractSupplierCodeCandidates(latestText = '', html = '', subject = '', options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const stripped = stripEmailQuotedAndNoiseDetailed(unwrapLatestTextArg(latestText), html);
  const cleanedLatest = stripped.latestText;
  const cleanSubject = String(subject ?? '').trim();
  const intentResult = classifySupplierEmailIntent(cleanedLatest, cleanSubject);

  const existingCode = String(opts.existingCode || opts.existingManualCode || '').trim();

  // Short-circuit non-confirmable intents (Đề 09 PAYMENT_RECEIPT, Đề 10 CANCEL_OR_HOLD, Đề 11 AVAILABILITY_OR_QUOTE, Đề 12 NEUTRAL_CHAT)
  if (!intentResult.isConfirmable) {
    return {
      intent: intentResult.intent,
      intentResult,
      recommendedAction: intentResult.recommendedAction,
      candidates: [],
      rejectedCandidates: [],
      bestCode: '',
      confidence: 'none',
      ambiguous: false,
      multipleFound: false,
      conflictWithExisting: false,
      keepExistingCode: existingCode,
      evidenceSnippet: cleanedLatest.slice(0, 200),
      latestText: cleanedLatest
    };
  }

  // Search body first, then subject (if subject contains explicit confirmation code)
  const searchSpace = [cleanedLatest, cleanSubject].filter(Boolean).join('\n');
  const lines = searchSpace.split('\n');

  const rawCandidates = [];
  const rejectedCandidates = [];
  const seenCodes = new Map();

  const recordCandidate = (rawToken, group, label, matchIndex, matchedText) => {
    // Locate exact line & local context window around matchIndex
    let lineStart = searchSpace.lastIndexOf('\n', matchIndex);
    lineStart = lineStart === -1 ? 0 : lineStart + 1;
    let lineEnd = searchSpace.indexOf('\n', matchIndex + matchedText.length);
    if (lineEnd === -1) lineEnd = searchSpace.length;
    const lineText = searchSpace.slice(lineStart, lineEnd).trim();
    const ctxStart = Math.max(0, matchIndex - 90);
    const ctxEnd = Math.min(searchSpace.length, matchIndex + matchedText.length + 90);
    const contextWindow = searchSpace.slice(ctxStart, ctxEnd).replace(/\s+/g, ' ').trim();
    const rawPreBefore = searchSpace.slice(Math.max(lineStart, matchIndex - 50), matchIndex);
    const lastClauseBreak = Math.max(
      rawPreBefore.lastIndexOf(','),
      rawPreBefore.lastIndexOf(';'),
      rawPreBefore.lastIndexOf('.'),
      rawPreBefore.lastIndexOf('!'),
      rawPreBefore.lastIndexOf('?'),
      rawPreBefore.lastIndexOf('|')
    );
    const clauseBefore = lastClauseBreak >= 0 ? rawPreBefore.slice(lastClauseBreak + 1) : rawPreBefore;
    const beforeSnippet = `${clauseBefore}${matchedText}`.trim();

    const code = cleanCandidateToken(rawToken, opts);
    if (!code) return;

    const excl = isExcludedSupplierCodeCandidate(code, lineText, label, opts);
    if (excl.excluded) {
      rejectedCandidates.push({ code, reason: excl.reason, label, line: lineText });
      return;
    }

    const isReferencedOther = REFERENCED_OTHER_BOOKING_RE.test(foldAscii(beforeSnippet));

    const existingRec = seenCodes.get(code);
    if (existingRec) {
      // Upgrade group B -> A if seen again under a stronger label
      if (group === 'A' && existingRec.group !== 'A') {
        existingRec.group = 'A';
        existingRec.label = label;
      }
      if (!isReferencedOther && existingRec.isReferencedOther) {
        existingRec.isReferencedOther = false;
      }
      return;
    }

    const rec = {
      code,
      group,
      label,
      line: lineText,
      contextWindow,
      beforeSnippet,
      evidenceSnippet: lineText.slice(0, 220),
      index: matchIndex,
      isReferencedOther
    };
    seenCodes.set(code, rec);
    rawCandidates.push(rec);
  };

  // Pass 1: Group A priority labels (same-line OR multiline `Label\nCODE`)
  const groupARe = new RegExp(
    `(${GROUP_A_LABELS.join('|')})(?:\\s*[:：#\\-–—]\\s*|\\s*\\n\\s*)((?:Party\\s+)?[A-Za-z0-9][A-Za-z0-9\\-/]{1,24}(?:\\s+[-–—|]\\s+[A-Za-zÀ-ỹ0-9\\s]{2,30})?)`,
    'giu'
  );
  let m;
  while ((m = groupARe.exec(searchSpace)) !== null) {
    recordCandidate(m[2], 'A', m[1].trim(), m.index, m[0]);
  }

  // Pass 2: Group B context-checked labels (same-line or multiline)
  const groupBRe = new RegExp(
    `(${GROUP_B_LABELS.join('|')})(?:\\s*[:：#\\-–—]\\s*|\\s*\\n\\s*)((?:Party\\s+)?[A-Za-z0-9][A-Za-z0-9\\-/]{1,24}(?:\\s+[-–—|]\\s+[A-Za-zÀ-ỹ0-9\\s]{2,30})?)`,
    'giu'
  );
  while ((m = groupBRe.exec(searchSpace)) !== null) {
    recordCandidate(m[2], 'B', m[1].trim(), m.index, m[0]);
  }

  // Pass 3: Natural confirmation phrasing ("We confirm your room reservation under code K123")
  const naturalRe = /(?:confirm(?:ed|ing)?|xác\s*nhận|gửi(?:\s*lại)?)[^\n.]{0,65}?\b(?:under\s+code|with\s+code|booking\s+code|confirmation\s+code|mã\s*xác\s*nhận|mã\s*đặt\s*phòng|mã\s*booking|code\s*đặt\s*phòng|mã\s*code|code)\s*[:：#\-]?\s*((?:Party\s+)?[A-Za-z0-9][A-Za-z0-9\-/]{1,24})/giu;
  while ((m = naturalRe.exec(searchSpace)) !== null) {
    recordCandidate(m[1], 'B', 'natural_confirm_phrase', m.index, m[0]);
  }

  // Pass 3b: Vietnamese direct space/colon confirmation phrasing ("Em xác nhận booking BK1376875", "Em gửi code BK1376875", "Gửi xác nhận: BK1376875", "gần booking BK9999999")
  const vnDirectRe = /(?:gửi\s*(?:lại\s*)?(?:mã\s*đặt\s*phòng|mã\s*booking|code(?:\s*(?:đặt\s*phòng|booking|xác\s*nhận))?|xác\s*nhận(?:\s*(?:đặt\s*phòng|booking|phòng))?)|(?:đã\s*)?xác\s*nhận\s*(?:đặt\s*phòng|booking|phòng)|mã\s*đặt\s*phòng|mã\s*booking|code\s*đặt\s*phòng|\bbooking)\s*(?:[:：#\-–—]\s*|\s+)((?:Party\s+\d[A-Za-z0-9\-/]{1,20})|(?:[A-Za-z0-9][A-Za-z0-9\-/]*\d[A-Za-z0-9\-/]{0,23}))/giu;
  while ((m = vnDirectRe.exec(searchSpace)) !== null) {
    const matchedPrefix = m[0].slice(0, m[0].length - m[1].length).trim();
    const isBareBooking = /^booking$/i.test(matchedPrefix.replace(/[:：#\-–—\s]+$/g, ''));
    recordCandidate(m[1], isBareBooking ? 'B' : 'A', matchedPrefix || 'vn_direct_confirm', m.index, m[0]);
  }

  // Pass 4: Disambiguate multi-code candidates using service context
  const disambig = disambiguateMultiCodeForService(rawCandidates, opts.serviceContext || opts);
  const bestCode = disambig.bestCode;
  const ambiguous = disambig.ambiguous;

  let recommendedAction = 'HOLD_PENDING';
  let confidence = 'none';
  let conflictWithExisting = false;

  if (bestCode) {
    if (existingCode && existingCode !== bestCode) {
      conflictWithExisting = true;
      recommendedAction = 'ALERT_CONFLICT_KEEP_EXISTING';
      confidence = disambig.winner?.group === 'A' ? 'high' : 'medium';
    } else {
      recommendedAction = 'SUGGEST_CODE';
      confidence = disambig.winner?.group === 'A' ? 'high' : 'medium';
    }
  } else if (ambiguous) {
    recommendedAction = 'HOLD_PENDING';
    confidence = 'ambiguous';
  }

  const evidenceSnippet = disambig.winner?.evidenceSnippet
    || rawCandidates[0]?.evidenceSnippet
    || (lines.find((l) => l.trim().length > 0) || '').slice(0, 220);

  return {
    intent: intentResult.intent,
    intentResult,
    recommendedAction,
    candidates: rawCandidates.map((c) => c.code),
    detailedCandidates: disambig.ranked,
    rejectedCandidates,
    bestCode,
    confidence,
    ambiguous,
    multipleFound: rawCandidates.length > 1,
    conflictWithExisting,
    keepExistingCode: conflictWithExisting ? existingCode : '',
    evidenceSnippet,
    latestText: cleanedLatest
  };
}

/* ============================================================================
 * Pure-JS PDF Text & FlateDecode Extractor (Đề 14 Tier 1 — 0 External Deps)
 *   - Uses Web `DecompressionStream('deflate')` with `'deflate-raw'` fallback
 *   - Detects `/Encrypt` password-locked PDFs -> `{ ok: false, encrypted: true, needsOcr: true, text: '' }`
 *   - Parses `Tj`, `TJ`, `'`, `"` operators + literal/hex strings + basic ToUnicode CMap
 * ============================================================================ */

function bytesToLatin1(bytes) {
  let out = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    out += String.fromCharCode(...slice);
  }
  return out;
}

async function decompressFlateStream(rawBytes) {
  if (typeof DecompressionStream !== 'function') return null;
  for (const format of ['deflate', 'deflate-raw']) {
    try {
      const ds = new DecompressionStream(format);
      const writer = ds.writable.getWriter();
      writer.write(rawBytes);
      writer.close();
      const reader = ds.readable.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.byteLength;
          if (total > 8 * 1024 * 1024) break; // 8MB safety cap against zip-bomb PDFs
        }
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      return merged;
    } catch {
      // try next deflate format
    }
  }
  return null;
}

function parseToUnicodeCMap(text) {
  const map = new Map();
  if (!text.includes('beginbfchar') && !text.includes('beginbfrange')) return map;

  const bfCharRe = /beginbfchar([\s\S]*?)endbfchar/g;
  let m;
  while ((m = bfCharRe.exec(text)) !== null) {
    const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let pm;
    while ((pm = pairRe.exec(m[1])) !== null) {
      const src = pm[1].toUpperCase();
      const dstHex = pm[2];
      let decoded = '';
      for (let i = 0; i < dstHex.length; i += 4) {
        const cp = parseInt(dstHex.slice(i, i + 4), 16);
        if (Number.isFinite(cp) && cp > 0) decoded += String.fromCharCode(cp);
      }
      if (decoded) map.set(src, decoded);
    }
  }

  const bfRangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfRangeRe.exec(text)) !== null) {
    const rangeRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let rm;
    while ((rm = rangeRe.exec(m[1])) !== null) {
      const start = parseInt(rm[1], 16);
      const end = parseInt(rm[2], 16);
      const dstStart = parseInt(rm[3], 16);
      const width = rm[1].length;
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start && (end - start) <= 256) {
        for (let k = 0; k <= end - start; k += 1) {
          const hexKey = (start + k).toString(16).toUpperCase().padStart(width, '0');
          map.set(hexKey, String.fromCharCode(dstStart + k));
        }
      }
    }
  }
  return map;
}

function decodePdfLiteralString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= raw.length) break;
    const esc = raw[i];
    if (esc === 'n') out += '\n';
    else if (esc === 'r') out += '\r';
    else if (esc === 't') out += '\t';
    else if (esc === 'b') out += '\b';
    else if (esc === 'f') out += '\f';
    else if (esc === '(' || esc === ')' || esc === '\\') out += esc;
    else if (esc === '\n' || esc === '\r') {
      if (esc === '\r' && raw[i + 1] === '\n') i += 1;
    } else if (/[0-7]/.test(esc)) {
      let oct = esc;
      if (/[0-7]/.test(raw[i + 1] || '')) { i += 1; oct += raw[i]; }
      if (/[0-7]/.test(raw[i + 1] || '')) { i += 1; oct += raw[i]; }
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += esc;
    }
  }
  return out;
}

function decodePdfHexString(hexRaw, cmap) {
  const clean = String(hexRaw || '').replace(/\s+/g, '').toUpperCase();
  if (!clean) return '';
  // UTF-16BE BOM
  if (clean.startsWith('FEFF') && clean.length >= 8) {
    let out = '';
    for (let i = 4; i + 3 < clean.length; i += 4) {
      out += String.fromCharCode(parseInt(clean.slice(i, i + 4), 16));
    }
    return out;
  }
  if (cmap && cmap.size > 0) {
    let out = '';
    let matched = 0;
    const step = clean.length % 4 === 0 && cmap.has(clean.slice(0, 4)) ? 4 : 2;
    for (let i = 0; i + step <= clean.length; i += step) {
      const tok = clean.slice(i, i + step);
      if (cmap.has(tok)) {
        out += cmap.get(tok);
        matched += 1;
      } else {
        const cp = parseInt(tok, 16);
        if (cp >= 32 && cp <= 126) out += String.fromCharCode(cp);
      }
    }
    if (matched > 0) return out;
  }
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  let out = '';
  for (let i = 0; i < padded.length; i += 2) {
    const byte = parseInt(padded.slice(i, i + 2), 16);
    if (byte === 10 || byte === 13 || byte === 9 || (byte >= 32 && byte <= 255)) {
      out += String.fromCharCode(byte);
    }
  }
  return out;
}

function extractTextFromPdfContentStream(contentStr, cmap) {
  const fragments = [];
  const len = contentStr.length;
  let i = 0;

  const readLiteral = () => {
    let depth = 1;
    let buf = '';
    i += 1; // skip '('
    while (i < len && depth > 0) {
      const ch = contentStr[i];
      if (ch === '\\' && i + 1 < len) {
        buf += ch + contentStr[i + 1];
        i += 2;
        continue;
      }
      if (ch === '(') depth += 1;
      else if (ch === ')') {
        depth -= 1;
        if (depth === 0) {
          i += 1;
          break;
        }
      }
      buf += ch;
      i += 1;
    }
    return decodePdfLiteralString(buf);
  };

  const readHex = () => {
    i += 1; // skip '<'
    const end = contentStr.indexOf('>', i);
    if (end === -1) {
      i = len;
      return '';
    }
    const hex = contentStr.slice(i, end);
    i = end + 1;
    return decodePdfHexString(hex, cmap);
  };

  const tokenStack = [];
  while (i < len) {
    const ch = contentStr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '%') {
      const nl = contentStr.indexOf('\n', i);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (ch === '(') {
      tokenStack.push({ type: 'str', val: readLiteral() });
      continue;
    }
    if (ch === '<' && contentStr[i + 1] !== '<') {
      tokenStack.push({ type: 'str', val: readHex() });
      continue;
    }
    if (ch === '[') {
      i += 1;
      let arrText = '';
      while (i < len && contentStr[i] !== ']') {
        if (contentStr[i] === '(') {
          arrText += readLiteral();
        } else if (contentStr[i] === '<' && contentStr[i + 1] !== '<') {
          arrText += readHex();
        } else if (/[-+\d.]/.test(contentStr[i])) {
          let numStr = '';
          while (i < len && /[-+\d.]/.test(contentStr[i])) {
            numStr += contentStr[i];
            i += 1;
          }
          const kerning = Number(numStr);
          if (Number.isFinite(kerning) && kerning < -180) arrText += ' ';
        } else {
          i += 1;
        }
      }
      if (contentStr[i] === ']') i += 1;
      tokenStack.push({ type: 'arr', val: arrText });
      continue;
    }
    // Operator / keyword
    let word = '';
    while (i < len && !/[\s()<>[\]{}/%]/.test(contentStr[i])) {
      word += contentStr[i];
      i += 1;
    }
    if (!word) {
      i += 1;
      continue;
    }
    if (word === 'Tj' || word === "'" || word === '"') {
      const top = tokenStack.pop();
      if (top && top.val) {
        fragments.push(word === "'" || word === '"' ? `\n${top.val}` : top.val);
      }
      tokenStack.length = 0;
    } else if (word === 'TJ') {
      const top = tokenStack.pop();
      if (top && top.val) fragments.push(top.val);
      tokenStack.length = 0;
    } else if (word === 'T*' || word === 'Td' || word === 'TD' || word === 'Tm' || word === 'ET') {
      if (fragments.length > 0 && !fragments[fragments.length - 1].endsWith('\n')) {
        fragments.push('\n');
      }
      tokenStack.length = 0;
    } else if (tokenStack.length > 12) {
      tokenStack.length = 0;
    }
  }

  return fragments.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Pure-JS PDF text/FlateDecode extractor (0 external deps, Web DecompressionStream).
 * Detects `/Encrypt` password-locked PDFs immediately (`encrypted: true, text: ''`) to route
 * cleanly to OCR Relay or Fail-Closed `Chờ CODE`.
 */
export async function extractTextFromPdfBytesPureJs(uint8Array) {
  let bytes = null;
  if (uint8Array instanceof Uint8Array) {
    bytes = uint8Array;
  } else if (uint8Array instanceof ArrayBuffer) {
    bytes = new Uint8Array(uint8Array);
  } else if (ArrayBuffer.isView(uint8Array)) {
    bytes = new Uint8Array(uint8Array.buffer, uint8Array.byteOffset, uint8Array.byteLength);
  }

  if (!bytes || bytes.byteLength < 8) {
    return { ok: false, encrypted: false, needsOcr: true, text: '', pageCount: 0, streamCount: 0, errorCode: 'EMPTY_PDF' };
  }

  const headerStr = bytesToLatin1(bytes.subarray(0, Math.min(32, bytes.byteLength)));
  if (!headerStr.includes('%PDF-')) {
    return { ok: false, encrypted: false, needsOcr: true, text: '', pageCount: 0, streamCount: 0, errorCode: 'NOT_A_PDF' };
  }

  const latin = bytesToLatin1(bytes);

  // Detect password-locked / encrypted PDFs immediately
  if (/\/Encrypt\b/.test(latin)) {
    return {
      ok: false,
      encrypted: true,
      needsOcr: true,
      text: '',
      pageCount: 0,
      streamCount: 0,
      errorCode: 'PDF_ENCRYPTED'
    };
  }

  const pageMatches = latin.match(/\/Type\s*\/Page\b(?!s)/g);
  const pageCount = pageMatches ? pageMatches.length : 1;

  // Locate all stream ... endstream blocks
  const decodedStreams = [];
  const globalCmap = new Map();
  let streamCount = 0;
  let searchPos = 0;

  while (searchPos < latin.length && streamCount < 200) {
    const streamIdx = latin.indexOf('stream', searchPos);
    if (streamIdx === -1) break;
    // Verify token boundary before 'stream'
    const prevChar = streamIdx > 0 ? latin[streamIdx - 1] : '\n';
    const afterPos = streamIdx + 6;
    const after1 = latin[afterPos];
    const after2 = latin[afterPos + 1];
    if (!/[\s>\]\r\n]/.test(prevChar) || (after1 !== '\n' && !(after1 === '\r' && after2 === '\n') && after1 !== '\r')) {
      searchPos = afterPos;
      continue;
    }

    let dataStart = afterPos;
    if (after1 === '\r' && after2 === '\n') dataStart += 2;
    else dataStart += 1;

    const endIdx = latin.indexOf('endstream', dataStart);
    if (endIdx === -1) break;

    let dataEnd = endIdx;
    while (dataEnd > dataStart && (bytes[dataEnd - 1] === 10 || bytes[dataEnd - 1] === 13)) {
      dataEnd -= 1;
    }

    const dictWindow = latin.slice(Math.max(0, streamIdx - 400), streamIdx);
    const isFlate = /\/Filter\s*(?:\[[^\]]*)?\/(?:FlateDecode|Fl)\b/.test(dictWindow);
    const isUnsupportedFilter = /\/Filter\s*(?:\[[^\]]*)?\/(?:DCTDecode|JPXDecode|JBIG2Decode|CCITTFaxDecode)\b/.test(dictWindow);
    streamCount += 1;
    searchPos = endIdx + 9;

    if (isUnsupportedFilter || dataEnd <= dataStart) continue;

    const slice = bytes.subarray(dataStart, dataEnd);
    let contentBytes = slice;
    if (isFlate) {
      const inflated = await decompressFlateStream(slice);
      if (!inflated) continue;
      contentBytes = inflated;
    }
    const contentStr = bytesToLatin1(contentBytes);
    if (contentStr.includes('beginbfchar') || contentStr.includes('beginbfrange')) {
      const cmap = parseToUnicodeCMap(contentStr);
      for (const [k, v] of cmap.entries()) globalCmap.set(k, v);
    } else if (/\b(?:Tj|TJ|BT)\b/.test(contentStr)) {
      decodedStreams.push(contentStr);
    }
  }

  const textParts = [];
  for (const s of decodedStreams) {
    const extracted = extractTextFromPdfContentStream(s, globalCmap);
    if (extracted) textParts.push(extracted);
  }

  const text = textParts
    .join('\n')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    ok: true,
    encrypted: false,
    needsOcr: text.length < 4,
    text,
    pageCount,
    streamCount,
    errorCode: ''
  };
}
