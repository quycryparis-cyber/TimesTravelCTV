import { buildOccupancyGrid } from './sheetMirrorRenderer.js';

export const CANONICAL_PORTAL_ORIGIN = 'https://ctv.timestravel.vn';
export const PUBLIC_ID_RE = /^[a-z0-9_-]{1,80}$/i;

const KIND_MAP = Object.freeze({
  hotel: 'hotel',
  hotels: 'hotel',
  ticket: 'tickets',
  tickets: 'tickets',
  landtour: 'landtours',
  landtours: 'landtours'
});

const HEIGHT_POLICY_RE = /(?:chi[eề]u\s*cao|tr[eẻ]\s*em|\b1m\d?\b|\b1[.,][0-4]\s*m\b|\b0[.,][89]\s*m\b|100\s*cm|130\s*cm|140\s*cm|<\s*1m|>\s*1m|d[uư][oớ]i\s*1m|t[uừ]\s*1m)/i;
const EXPLICIT_NO_HEIGHT_RE = /(?:đ[oồ]ng\s*gi[aá]|kh[oô]ng\s*ph[aâ]n\s*bi[eệ]t\s*chi[eề]u\s*cao|m[oọ]i\s*l[uứ]a\s*tu[oổ]i|ng[uư][oờ]i\s*l[oớ]n\s*&\s*tr[eẻ]\s*em\s*nh[uư]\s*nhau|ch[iỉ]\s*d[aà]nh\s*cho\s*ng[uư][oờ]i\s*l[oớ]n)/i;
const PRICE_VALUE_RE = /(?:\b\d{1,3}(?:[.,]\d{3})+\b|\b\d{2,4}\s*k\b|vn[dđ]|\b\d{4,}\b)/i;
const HEADER_SKIP_RE = /^(?:stt|tt|m[aã]|h[aạ]ng\s*m[uụ]c|lo[aạ]i\s*v[eé]|d[iị]ch\s*v[uụ]|s[aả]n\s*ph[aẩ]m|t[eê]n\s*v[eé]|đ[oố]i\s*t[uư][oợ]ng|gi[aá]|gi[aá]\s*b[aá]n|gi[aá]\s*ctv|gi[aá]\s*ni[eê]m\s*y[eế]t|ghi\s*ch[uú]|l[uư]u\s*[yý]|quy\s*đ[iị]nh|ch[ií]nh\s*s[aá]ch)$/i;
const NOTE_ROW_RE = /^(?:l[uư]u\s*[yý]|ghi\s*ch[uú]|ch[ií]nh\s*s[aá]ch|quy\s*đ[iị]nh|đ[iị]a\s*ch[iỉ]|hotline|th[oờ]i\s*gian\s*m[oở]\s*c[uử]a|gi[oờ]\s*ho[aạ]t\s*đ[oộ]ng|khung\s*gi[oờ])\b/i;

export function isValidPublicId(raw) {
  return PUBLIC_ID_RE.test(String(raw || '').trim());
}

export function normalizeProductKind(kind) {
  return KIND_MAP[String(kind || '').trim().toLowerCase()] || '';
}

export function buildCanonicalProductUrl(kind, id) {
  const normKind = normalizeProductKind(kind);
  const cleanId = String(id || '').trim();
  if (!normKind || !isValidPublicId(cleanId)) return '';
  return `${CANONICAL_PORTAL_ORIGIN}/#${normKind}/${encodeURIComponent(cleanId)}`;
}

export function parseDeepLinkHash(rawHash) {
  const raw = String(rawHash || '').trim();
  if (!raw) return null;
  const withoutHash = raw.replace(/^#/, '').split('?')[0].trim();
  const parts = withoutHash.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  const normKind = normalizeProductKind(parts[0]);
  if (!normKind) return null;
  let decodedId = '';
  try {
    decodedId = decodeURIComponent(parts[1]).trim();
  } catch (_) {
    return null;
  }
  if (!isValidPublicId(decodedId)) return null;
  return {
    kind: normKind,
    id: decodedId,
    canonicalHash: `#${normKind}/${encodeURIComponent(decodedId)}`,
    canonicalUrl: `${CANONICAL_PORTAL_ORIGIN}/#${normKind}/${encodeURIComponent(decodedId)}`
  };
}

function cleanCellText(raw) {
  return String(raw || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isPriceCell(cell) {
  if (!cell) return false;
  if (cell.m === 1 || cell.isMoney === true) return true;
  const txt = cleanCellText(cell.t ?? cell.text ?? cell.v ?? '');
  if (!txt) return false;
  if (/^\d{1,2}$/.test(txt)) return false;
  return PRICE_VALUE_RE.test(txt);
}

function isPureIndexCell(txt) {
  return /^\d{1,3}[.)]?$/.test(txt);
}

export function extractTicketTypesFromProduct(ticket, mirrorDoc = null) {
  const options = [];
  const seen = new Set();
  let productHasChildHeightPolicy = false;

  const checkPolicyText = (txt) => {
    const s = cleanCellText(txt);
    if (!s) return;
    if (HEIGHT_POLICY_RE.test(s) && !EXPLICIT_NO_HEIGHT_RE.test(s)) {
      productHasChildHeightPolicy = true;
    }
  };

  checkPolicyText(ticket?.title);
  checkPolicyText(ticket?.summary);
  checkPolicyText(ticket?.note);
  checkPolicyText(ticket?.policy);
  checkPolicyText(ticket?.childPolicy);

  const pushOption = (label, rowContextText = '') => {
    const cleanLabel = cleanCellText(label);
    if (!cleanLabel || cleanLabel.length < 2) return;
    if (HEADER_SKIP_RE.test(cleanLabel) || NOTE_ROW_RE.test(cleanLabel)) return;
    const key = cleanLabel.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const fullCtx = `${cleanLabel} ${cleanCellText(rowContextText)}`.trim();
    const explicitNoHeightRule = EXPLICIT_NO_HEIGHT_RE.test(fullCtx);
    const hasHeightRule = !explicitNoHeightRule && HEIGHT_POLICY_RE.test(fullCtx);
    if (hasHeightRule) productHasChildHeightPolicy = true;
    options.push({
      label: cleanLabel,
      hasHeightRule,
      explicitNoHeightRule
    });
  };

  // Scan text blocks in mirrorDoc for global child height policy notes
  const textBlocks = Array.isArray(mirrorDoc?.textBlocks) ? mirrorDoc.textBlocks : [];
  for (const tb of textBlocks) {
    if (typeof tb === 'string') checkPolicyText(tb);
    else if (tb && typeof tb === 'object') {
      checkPolicyText(tb.title);
      checkPolicyText(tb.text);
      if (Array.isArray(tb.lines)) tb.lines.forEach(checkPolicyText);
    }
  }

  const blocks = Array.isArray(mirrorDoc?.blocks)
    ? mirrorDoc.blocks
    : (Array.isArray(mirrorDoc?.tables) ? mirrorDoc.tables : []);

  for (const blk of blocks) {
    if (!blk || !Array.isArray(blk.rows) || !blk.rows.length) {
      if (blk?.type === 'text' || blk?.lines) {
        checkPolicyText(blk.title);
        checkPolicyText(blk.text);
        if (Array.isArray(blk.lines)) blk.lines.forEach(checkPolicyText);
      }
      continue;
    }
    checkPolicyText(blk.title);
    const { grid, rowCount, colCount } = buildOccupancyGrid(blk.rows);
    if (!rowCount || !colCount) continue;

    for (let r = 0; r < rowCount; r++) {
      const rowSlots = grid[r] || [];
      let firstPriceCol = -1;
      const allRowTexts = [];
      for (let c = 0; c < colCount; c++) {
        const slot = rowSlots[c];
        const cell = slot?.cell;
        const txt = cleanCellText(cell?.t ?? cell?.text ?? cell?.v ?? '');
        if (txt) allRowTexts.push(txt);
        if (firstPriceCol === -1 && isPriceCell(cell)) {
          firstPriceCol = c;
        }
      }
      const rowContext = allRowTexts.join(' ');
      checkPolicyText(rowContext);
      if (firstPriceCol <= 0) continue;

      const textCols = [];
      for (let c = 0; c < firstPriceCol; c++) {
        const slot = rowSlots[c];
        const txt = cleanCellText(slot?.cell?.t ?? slot?.cell?.text ?? slot?.cell?.v ?? '');
        if (!txt) continue;
        if (c === 0 && isPureIndexCell(txt)) continue;
        if (HEADER_SKIP_RE.test(txt)) continue;
        if (!textCols.length || textCols[textCols.length - 1].toLowerCase() !== txt.toLowerCase()) {
          textCols.push(txt);
        }
      }
      if (!textCols.length) continue;
      const mergedLabel = textCols.join(' — ');
      pushOption(mergedLabel, rowContext);
    }
  }

  // Fallback to ticket.items / ticket.ticketTypes if mirrorDoc has no parsed options yet
  if (!options.length) {
    const rawItems = Array.isArray(ticket?.items)
      ? ticket.items
      : (Array.isArray(ticket?.ticketTypes) ? ticket.ticketTypes : []);
    for (const it of rawItems) {
      if (typeof it === 'string') {
        pushOption(it, it);
      } else if (it && typeof it === 'object') {
        const name = cleanCellText(it.name || it.label || it.title || it.type || '');
        const ctx = [name, it.note, it.policy, it.audience, it.condition].filter(Boolean).join(' ');
        pushOption(name, ctx);
      }
    }
  }

  return {
    options,
    productHasChildHeightPolicy
  };
}

export function ticketRequiresChildHeight({ option = null, childCount = 0, productHasChildHeightPolicy = false } = {}) {
  const kids = Math.max(0, Number(childCount || 0));
  if (kids <= 0) return false;
  if (option?.explicitNoHeightRule) return false;
  if (option?.hasHeightRule) return true;
  return Boolean(productHasChildHeightPolicy);
}

export function buildTicketInquiryMessage({
  ticket = null,
  ticketType = '',
  visitDate = '',
  adults = 2,
  children = 0,
  childHeight = '',
  requiresChildHeight = false,
  note = ''
} = {}) {
  const title = cleanCellText(ticket?.title || ticket?.name || 'Vé vui chơi');
  const dest = cleanCellText(ticket?.destination || ticket?.province || '');
  const id = String(ticket?.id || '').trim();
  const productUrl = buildCanonicalProductUrl('tickets', id);
  const typeLabel = cleanCellText(ticketType);
  const dateLabel = cleanCellText(visitDate);
  const ad = Math.max(1, Number(adults || 1));
  const ch = Math.max(0, Number(children || 0));
  const paxLine = ch > 0 ? `${ad} người lớn, ${ch} trẻ em` : `${ad} người lớn`;
  const cleanHeight = requiresChildHeight && ch > 0 ? cleanCellText(childHeight) : '';
  const cleanNote = cleanCellText(note);

  const lines = [
    `Chào Sales Times Travel, nhờ anh/chị kiểm tra giúp em vé vui chơi: ${title}${dest ? ` (${dest})` : ''}`
  ];
  if (typeLabel) lines.push(`- Loại vé: ${typeLabel}`);
  if (dateLabel) lines.push(`- Ngày đi: ${dateLabel}`);
  lines.push(`- Số lượng khách: ${paxLine}`);
  if (requiresChildHeight && ch > 0 && cleanHeight) {
    lines.push(`- Chiều cao trẻ em: ${cleanHeight}`);
  }
  if (cleanNote) lines.push(`- Ghi chú: ${cleanNote}`);
  if (productUrl) lines.push(`- Link bảng giá vé: ${productUrl}`);
  lines.push('Nhờ anh/chị kiểm tra tình trạng vé và báo giá tốt nhất giúp em ạ.');
  return lines.join('\n');
}

export function buildTicketSystemDraft({
  ticket = null,
  ticketType = '',
  visitDate = '',
  adults = 2,
  children = 0,
  childHeight = '',
  requiresChildHeight = false,
  note = ''
} = {}) {
  const id = String(ticket?.id || '').trim();
  const title = cleanCellText(ticket?.title || ticket?.name || 'Vé vui chơi');
  const ad = Math.max(1, Number(adults || 1));
  const ch = Math.max(0, Number(children || 0));
  const safeHeight = requiresChildHeight && ch > 0 ? cleanCellText(childHeight) : '';
  const productUrl = buildCanonicalProductUrl('tickets', id);
  const text = buildTicketInquiryMessage({
    ticket,
    ticketType,
    visitDate,
    adults: ad,
    children: ch,
    childHeight: safeHeight,
    requiresChildHeight,
    note
  });

  return {
    text,
    draft: {
      hotelPublicId: id,
      hotelName: title,
      productKind: 'ticket',
      productUrl,
      ticketType: cleanCellText(ticketType),
      visitDate: cleanCellText(visitDate),
      adults: ad,
      children: ch,
      childHeight: safeHeight,
      note: cleanCellText(note),
      summary: text
    }
  };
}
