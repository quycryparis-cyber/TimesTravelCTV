/**
 * Times Travel CTV v6.8.2 — Zero-CDN Multi-Sheet .xlsx (OOXML + ZIP STORE) Builder
 * Lazy-loaded ONLY inside Khu lam viec (0 KB on CTV portal bundles).
 * Guarantees:
 *   - Valid PKZIP archive (PK\x03\x04, method 0 STORE + IEEE 802.3 CRC32) readable on Excel/Sheets/Numbers
 *   - Inline strings (`t="inlineStr"`) with XML 1.0 control-char stripping & full entity escaping
 *   - OWASP Spreadsheet Formula Injection neutralization (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'`)
 *   - Role-based column stripping (never leaks NET or commission columns to unauthorized roles)
 */

const textEnc = new TextEncoder();

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32Bytes(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

export function stripInvalidXmlChars(raw) {
  return String(raw ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

export function sanitizeXlsxFormulaString(raw, maxLen = 500) {
  const clean = stripInvalidXmlChars(raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const sliced = clean.length > maxLen ? clean.slice(0, maxLen) : clean;
  if (/^\s*[=+\-@\t\r]/.test(sliced)) {
    return `'${sliced}`;
  }
  return sliced;
}

function xmlEscape(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetter(idx) {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetName(name, fallbackIdx) {
  const cleaned = stripInvalidXmlChars(name || `Sheet${fallbackIdx}`)
    .replace(/[\\/*?:[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || `Sheet${fallbackIdx}`;
}

function isoDateToExcelSerial(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw ?? '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const utcMs = Date.UTC(y, mo - 1, d);
  const dt = new Date(utcMs);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null;
  return Math.round((utcMs - Date.UTC(1899, 11, 30)) / 86400000);
}

/**
 * v6.11.62 (Thẻ 35 M35.12): Explicit US-comma integer accounting format code (`1,000,000`, `-250,000`, `0`).
 * Preserves substring `#,##0` for v6.8.6 contract compatibility.
 */
export const ACCOUNTING_NUMBER_FORMAT_CODE = '[$-409]#,##0;-[$-409]#,##0;0';

/**
 * v6.11.71: Locale-independent literal-comma integer formats for Microsoft Excel (including vi-VN Windows
 * where Regional Settings sets ThousandsSeparator='.' and ignores [$-409] on #,##0).
 * Keeps every cell a pure IEEE-754 numeric <v>...</v> so SUM / SUMIF / sort / filter work 100%,
 * while guaranteeing literal commas (`115,534,000`, `4,000`, `-250,000`, `1,250,000,000`, `0`) everywhere.
 */
export const LITERAL_COMMA_FMT_THOUSANDS = '0&quot;,&quot;000;-0&quot;,&quot;000;0';
export const LITERAL_COMMA_FMT_MILLIONS = '0&quot;,&quot;000&quot;,&quot;000;-0&quot;,&quot;000&quot;,&quot;000;0';
export const LITERAL_COMMA_FMT_BILLIONS = '0&quot;,&quot;000&quot;,&quot;000&quot;,&quot;000;-0&quot;,&quot;000&quot;,&quot;000&quot;,&quot;000;0';
export const LITERAL_COMMA_FMT_UNITS = '0;-0;0';

export function pickCommaMagnitudeOffset(rawNumericVal) {
  const n = Number(rawNumericVal);
  if (!Number.isFinite(n)) return 0;
  const abs = Math.abs(Math.round(n));
  if (abs >= 1000000000) return 3;
  if (abs >= 1000000) return 2;
  if (abs >= 1000) return 1;
  return 0;
}

function buildLiteralCommaNumFmtsXml() {
  return `<numFmt numFmtId="170" formatCode="${LITERAL_COMMA_FMT_THOUSANDS}"/>`
    + `<numFmt numFmtId="171" formatCode="${LITERAL_COMMA_FMT_MILLIONS}"/>`
    + `<numFmt numFmtId="172" formatCode="${LITERAL_COMMA_FMT_BILLIONS}"/>`
    + `<numFmt numFmtId="173" formatCode="${LITERAL_COMMA_FMT_UNITS}"/>`;
}

function buildLiteralCommaDxfsXml() {
  return `<dxfs count="4">`
    + `<dxf><numFmt numFmtId="172" formatCode="${LITERAL_COMMA_FMT_BILLIONS}"/></dxf>`
    + `<dxf><numFmt numFmtId="171" formatCode="${LITERAL_COMMA_FMT_MILLIONS}"/></dxf>`
    + `<dxf><numFmt numFmtId="170" formatCode="${LITERAL_COMMA_FMT_THOUSANDS}"/></dxf>`
    + `<dxf><numFmt numFmtId="173" formatCode="${LITERAL_COMMA_FMT_UNITS}"/></dxf>`
    + `</dxfs>`;
}

function buildLiteralCommaConditionalFormattingXml(ranges = []) {
  const valid = (Array.isArray(ranges) ? ranges : []).filter((r) => r && r.sqref && r.anchor);
  if (!valid.length) return '';
  let nextPriority = 1;
  return valid.map(({ sqref, anchor }) => {
    const p1 = nextPriority++;
    const p2 = nextPriority++;
    const p3 = nextPriority++;
    const p4 = nextPriority++;
    return `<conditionalFormatting sqref="${sqref}">`
      + `<cfRule type="expression" dxfId="0" priority="${p1}" stopIfTrue="1"><formula>AND(ISNUMBER(${anchor}),ABS(${anchor})&gt;=1000000000)</formula></cfRule>`
      + `<cfRule type="expression" dxfId="1" priority="${p2}" stopIfTrue="1"><formula>AND(ISNUMBER(${anchor}),ABS(${anchor})&gt;=1000000)</formula></cfRule>`
      + `<cfRule type="expression" dxfId="2" priority="${p3}" stopIfTrue="1"><formula>AND(ISNUMBER(${anchor}),ABS(${anchor})&gt;=1000)</formula></cfRule>`
      + `<cfRule type="expression" dxfId="3" priority="${p4}" stopIfTrue="1"><formula>AND(ISNUMBER(${anchor}),ABS(${anchor})&lt;1000)</formula></cfRule>`
      + `</conditionalFormatting>`;
  }).join('');
}

/**
 * v6.11.62 (Thẻ 35 M35.12): Coerce any accounting money cell (positive, 0, or negative adjustment like -250000)
 * into a clean integer number so Excel/Sheets write `<v>...</v>` and support SUM / filter / sort 100%.
 * Never converts null/undefined/'' into 0.
 */
export function coerceAccountingNumberCell(rawVal) {
  if (rawVal === null || rawVal === undefined) return null;
  if (typeof rawVal === 'boolean') return null;
  if (typeof rawVal === 'number') {
    if (!Number.isFinite(rawVal)) return null;
    const rounded = Math.round(rawVal);
    return rounded === 0 ? 0 : rounded;
  }
  const s = String(rawVal).trim();
  if (!s) return null;
  let negative = false;
  let work = s.replace(/[đ₫vnd\s]/gi, '');
  if (work.startsWith('(') && work.endsWith(')')) {
    negative = true;
    work = work.slice(1, -1).trim();
  }
  if (work.startsWith('-')) {
    negative = !negative;
    work = work.slice(1).trim();
  } else if (work.startsWith('+')) {
    work = work.slice(1).trim();
  }
  if (!work) return null;
  // Standard integer with comma or dot thousand separators: 1,000,000 or 1.000.000
  let numericStr = work;
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(work)) {
    numericStr = work.replace(/,/g, '');
  } else if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(work)) {
    numericStr = work.replace(/\./g, '').replace(',', '.');
  } else if (/^\d+(?:\.\d+)?$/.test(work)) {
    numericStr = work;
  } else if (/^\d+(?:,\d+)?$/.test(work)) {
    numericStr = work.replace(',', '.');
  } else {
    return null;
  }
  const parsed = Number(numericStr);
  if (!Number.isFinite(parsed)) return null;
  const signed = negative ? -parsed : parsed;
  const rounded = Math.round(signed);
  return rounded === 0 ? 0 : rounded;
}

const SAFE_XLSX_SUMMARY_FORMULA_RE = /^(?:SUM\([A-Z]+\d+:[A-Z]+\d+\)|SUMIF\([A-Z]+\d+:[A-Z]+\d+,"<>\*\[ĐÃ HỦY\]\*",[A-Z]+\d+:[A-Z]+\d+\))$/i;

function buildWorksheetXml(columns, rows, summaryTopRow = null, { freezeRows = null, isFirstSheet = true } = {}) {
  const xmlRows = [];
  let nextRowNum = 1;

  // Optional Row 1: Summary top row (supports plain numbers, strings, OR { formula: 'SUM(...)' / 'SUMIF(...)', value } for Row 1)
  if (summaryTopRow && typeof summaryTopRow === 'object') {
    const sumCells = columns.map((col, cIdx) => {
      const ref = `${colIndexToLetter(cIdx)}${nextRowNum}`;
      const rawVal = summaryTopRow[col.key];
      if (rawVal && typeof rawVal === 'object' && typeof rawVal.formula === 'string' && SAFE_XLSX_SUMMARY_FORMULA_RE.test(rawVal.formula.trim())) {
        const safeF = rawVal.formula.trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const coercedCached = coerceAccountingNumberCell(rawVal.value);
        const cached = coercedCached !== null ? `<v>${coercedCached}</v>` : '';
        const sumStyle = coercedCached !== null ? (12 + pickCommaMagnitudeOffset(coercedCached)) : 7;
        return `<c r="${ref}" s="${sumStyle}"><f>${safeF}</f>${cached}</c>`;
      }
      if (col.type === 'number') {
        const coerced = coerceAccountingNumberCell(rawVal);
        if (coerced !== null) {
          const sumStyle = 12 + pickCommaMagnitudeOffset(coerced);
          return `<c r="${ref}" s="${sumStyle}"><v>${coerced}</v></c>`;
        }
      }
      const safeStr = xmlEscape(sanitizeXlsxFormulaString(rawVal ?? ''));
      return `<c r="${ref}" t="inlineStr" s="6"><is><t>${safeStr}</t></is></c>`;
    }).join('');
    xmlRows.push(`<row r="${nextRowNum}">${sumCells}</row>`);
    nextRowNum += 1;
  }

  // Header row (style s="1" bold white on burgundy with borders & wrapText)
  const headerRowNum = nextRowNum;
  const hdrCells = columns.map((col, cIdx) => {
    const ref = `${colIndexToLetter(cIdx)}${headerRowNum}`;
    const val = xmlEscape(sanitizeXlsxFormulaString(col.header || col.key || ''));
    return `<c r="${ref}" t="inlineStr" s="1"><is><t>${val}</t></is></c>`;
  }).join('');
  xmlRows.push(`<row r="${headerRowNum}">${hdrCells}</row>`);
  nextRowNum += 1;

  // Data rows (bordered cells; literal-comma numbers across all OS locales; dd/mm/yyyy dates; wrapText for multiline/wrap columns)
  rows.forEach((row, rIdx) => {
    const rowNum = nextRowNum + rIdx;
    const cells = columns.map((col, cIdx) => {
      const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
      const rawVal = row && typeof row === 'object' ? row[col.key] : '';
      if (col.type === 'number') {
        const coerced = coerceAccountingNumberCell(rawVal);
        if (coerced !== null) {
          const numStyle = 8 + pickCommaMagnitudeOffset(coerced);
          return `<c r="${ref}" s="${numStyle}"><v>${coerced}</v></c>`;
        }
      }
      if (col.type === 'date' && rawVal !== null && rawVal !== undefined && rawVal !== '') {
        const serial = isoDateToExcelSerial(rawVal);
        if (serial !== null) {
          return `<c r="${ref}" s="5"><v>${serial}</v></c>`;
        }
      }
      const cleanStr = sanitizeXlsxFormulaString(rawVal ?? '');
      const styleIdx = (col.wrapText === true || cleanStr.includes('\n')) ? 4 : 3;
      const safeStr = xmlEscape(cleanStr);
      return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t>${safeStr}</t></is></c>`;
    }).join('');
    xmlRows.push(`<row r="${rowNum}">${cells}</row>`);
  });

  const colsXml = columns.map((col, cIdx) => {
    const w = Math.max(10, Math.min(48, Number(col.width) || 18));
    return `<col min="${cIdx + 1}" max="${cIdx + 1}" width="${w}" customWidth="1"/>`;
  }).join('');

  const cfEndRow = Math.max(nextRowNum + rows.length + 50, 200);
  const numRanges = [];
  columns.forEach((col, cIdx) => {
    if (col && col.type === 'number') {
      const ltr = colIndexToLetter(cIdx);
      numRanges.push({ sqref: `${ltr}1:${ltr}${cfEndRow}`, anchor: `${ltr}1` });
    }
  });
  const cfXml = buildLiteralCommaConditionalFormattingXml(numRanges);

  const effectiveFreeze = Number.isInteger(freezeRows) && freezeRows >= 0
    ? freezeRows
    : (summaryTopRow ? 2 : 1);
  const sheetViewsXml = effectiveFreeze > 0
    ? `<sheetViews><sheetView${isFirstSheet ? ' tabSelected="1"' : ''} workbookViewId="0"><pane ySplit="${effectiveFreeze}" topLeftCell="A${effectiveFreeze + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView${isFirstSheet ? ' tabSelected="1"' : ''} workbookViewId="0"/></sheetViews>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + sheetViewsXml
    + `<cols>${colsXml}</cols>`
    + `<sheetData>${xmlRows.join('')}</sheetData>`
    + cfXml
    + `</worksheet>`;
}

function buildZipStore(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = textEnc.encode(entry.name);
    const dataBytes = entry.bytes instanceof Uint8Array ? entry.bytes : textEnc.encode(String(entry.bytes || ''));
    const crc = crc32Bytes(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 bytes + name)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034B50, true); // PK\x03\x04
    lv.setUint16(4, 20, true);         // Version needed 2.0
    lv.setUint16(6, 0x0800, true);     // UTF-8 flag
    lv.setUint16(8, 0, true);          // Method 0 = STORE
    lv.setUint16(10, 0, true);         // Mod time
    lv.setUint16(12, 0x5421, true);    // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, dataBytes);

    // Central Directory Header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014B50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);
    centralParts.push(cdh);

    offset += lfh.length + size;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054B50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

/**
 * Filter sensitive columns by RBAC before building workbook sheets.
 */
export function filterColumnsByRole(columns = [], { canViewFinancialColumns = false, canViewNet = false, canViewCommission = false, canViewActualPaid = undefined } = {}) {
  const allowActualPaid = canViewActualPaid === undefined ? canViewFinancialColumns : Boolean(canViewActualPaid);
  return (Array.isArray(columns) ? columns : []).filter((col) => {
    if (!col) return false;
    if (col.requiresFinance && !canViewFinancialColumns) return false;
    if (col.requiresNet && !canViewNet) return false;
    if (col.requiresCommission && !canViewCommission) return false;
    if (col.requiresActualPaid && !allowActualPaid) return false;
    return true;
  });
}

/**
 * Build a valid multi-sheet .xlsx Uint8Array from sheet specs.
 * Each sheet: { name, columns: [{ key, header, type?: 'string'|'number', width?, requiresFinance?, requiresNet?, requiresCommission?, requiresActualPaid? }], rows: [...], summaryTopRow?: {...} }
 */
export function buildOpsWorkbookXlsx({
  sheets = [],
  canViewFinancialColumns = false,
  canViewNet = false,
  canViewCommission = false,
  canViewActualPaid = undefined
} = {}) {
  const usedNames = new Set();
  const normalizedSheets = (Array.isArray(sheets) && sheets.length ? sheets : [{ name: 'BaoCao', columns: [{ key: 'note', header: 'Ghi chú' }], rows: [] }])
    .map((s, idx) => {
      let baseName = sanitizeSheetName(s.name, idx + 1);
      while (usedNames.has(baseName.toLowerCase())) {
        baseName = `${baseName.slice(0, 28)}_${idx + 1}`;
      }
      usedNames.add(baseName.toLowerCase());
      const cols = filterColumnsByRole(s.columns || [], { canViewFinancialColumns, canViewNet, canViewCommission, canViewActualPaid });
      return {
        name: baseName,
        columns: cols.length ? cols : [{ key: 'info', header: 'Thông tin' }],
        rows: Array.isArray(s.rows) ? s.rows : [],
        summaryTopRow: s.summaryTopRow && typeof s.summaryTopRow === 'object' ? s.summaryTopRow : null,
        freezeRows: Number.isInteger(s.freezeRows) ? s.freezeRows : null
      };
    });

  const contentTypesOverrides = normalizedSheets.map((_, i) =>
    `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  ).join('');

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
    + `<Default Extension="xml" ContentType="application/xml"/>`
    + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
    + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
    + contentTypesOverrides
    + `</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`
    + `</Relationships>`;

  const sheetsXml = normalizedSheets.map((s, i) =>
    `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
  ).join('');

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `<sheets>${sheetsXml}</sheets>`
    + `</workbook>`;

  const wbRelsList = normalizedSheets.map((_, i) =>
    `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
  ).join('');

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + wbRelsList
    + `<Relationship Id="rId${normalizedSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    + `</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<numFmts count="6">`
    + `<numFmt numFmtId="164" formatCode="${ACCOUNTING_NUMBER_FORMAT_CODE}"/>`
    + `<numFmt numFmtId="165" formatCode="dd/mm/yyyy"/>`
    + buildLiteralCommaNumFmtsXml()
    + `</numFmts>`
    + `<fonts count="3">`
    + `<font><sz val="11"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FF111827"/><name val="Calibri"/></font>`
    + `</fonts>`
    + `<fills count="4">`
    + `<fill><patternFill patternType="none"/></fill>`
    + `<fill><patternFill patternType="gray125"/></fill>`
    + `<fill><patternFill patternType="solid"><fgColor rgb="FFA3164B"/></patternFill></fill>`
    + `<fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>`
    + `</fills>`
    + `<borders count="2">`
    + `<border><left/><right/><top/><bottom/><diagonal/></border>`
    + `<border>`
    + `<left style="thin"><color rgb="FFD1D5DB"/></left>`
    + `<right style="thin"><color rgb="FFD1D5DB"/></right>`
    + `<top style="thin"><color rgb="FFD1D5DB"/></top>`
    + `<bottom style="thin"><color rgb="FFD1D5DB"/></bottom>`
    + `<diagonal/>`
    + `</border>`
    + `</borders>`
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
    + `<cellXfs count="16">`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
    + `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>`
    + `<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="173" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="170" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="171" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="172" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="173" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="170" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="171" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="172" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `</cellXfs>`
    + buildLiteralCommaDxfsXml()
    + `</styleSheet>`;

  const entries = [
    { name: '[Content_Types].xml', bytes: contentTypesXml },
    { name: '_rels/.rels', bytes: rootRelsXml },
    { name: 'xl/workbook.xml', bytes: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', bytes: workbookRelsXml },
    { name: 'xl/styles.xml', bytes: stylesXml }
  ];

  normalizedSheets.forEach((s, i) => {
    entries.push({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      bytes: buildWorksheetXml(s.columns, s.rows, s.summaryTopRow, {
        freezeRows: s.freezeRows,
        isFirstSheet: i === 0
      })
    });
  });

  return buildZipStore(entries);
}

export const KIEU_GIANG_23_COLUMNS = Object.freeze([
  { key: 'stt', header: 'STT', type: 'number', width: 8 },
  { key: 'orderCode', header: 'Mã yêu cầu', type: 'string', width: 16 },
  { key: 'bookingDate', header: 'Ngày đặt', type: 'date', width: 14 },
  { key: 'checkIn', header: 'Ngày đi', type: 'date', width: 14 },
  { key: 'checkOut', header: 'Ngày về', type: 'date', width: 14 },
  { key: 'guestRepName', header: 'Khách hàng', type: 'string', width: 24, wrapText: true },
  { key: 'guestPhone', header: 'Số điện thoại', type: 'string', width: 16 },
  { key: 'ctvName', header: 'CTV / Nguồn', type: 'string', width: 20 },
  { key: 'serviceName', header: 'Dịch vụ / Khách sạn', type: 'string', width: 30, wrapText: true },
  { key: 'roomSummary', header: 'Hạng phòng / Chi tiết', type: 'string', width: 28, wrapText: true },
  { key: 'supplierCodeRef', header: 'CODE NCC', type: 'string', width: 16 },
  { key: 'qty', header: 'SL', type: 'number', width: 8 },
  { key: 'roomNights', header: 'Đêm phòng', type: 'number', width: 12 },
  { key: 'totalReceivable', header: 'Tổng thu', type: 'number', width: 18, sumFormula: true },
  { key: 'actualReceived', header: 'Thực thu', type: 'number', width: 18, sumFormula: true },
  { key: 'remainingReceivable', header: 'Còn phải thu', type: 'number', width: 18, sumFormula: true },
  { key: 'totalNet', header: 'Tổng chi (NET)', type: 'number', width: 18, sumFormula: true },
  { key: 'actualPaid', header: 'Thực chi', type: 'number', width: 18, sumFormula: true },
  { key: 'remainingPayable', header: 'Còn phải chi', type: 'number', width: 18, sumFormula: true },
  { key: 'orderProfit', header: 'Lợi nhuận', type: 'number', width: 18, sumFormula: true },
  { key: 'creatorName', header: 'Người tạo', type: 'string', width: 20 },
  { key: 'note', header: 'Ghi chú', type: 'string', width: 28, wrapText: true },
  { key: 'operatorName', header: 'Nhân viên Điều hành', type: 'string', width: 20 }
]);

function isCancelledKieuGiangRow(r) {
  if (!r || typeof r !== 'object') return false;
  if (r.isCancelled === true || r.isDeleted === true) return true;
  const st = String(r.status ?? r.orderStatus ?? '').trim().toLowerCase();
  if (st === 'cancelled' || st === 'deleted') return true;
  return /\[ĐÃ HỦY\]/i.test(String(r.note || ''));
}

export function buildKieuGiang23SummaryRow(rows = [], { hideActualPaid = false } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const lastRow = Math.max(3, list.length + 2);
  const summary = {};
  KIEU_GIANG_23_COLUMNS.forEach((col, cIdx) => {
    if (!col.sumFormula) {
      summary[col.key] = '';
      return;
    }
    if (hideActualPaid && (col.key === 'actualPaid' || col.key === 'remainingPayable')) {
      summary[col.key] = '';
      return;
    }
    const letter = colIndexToLetter(cIdx);
    const sumVal = list.reduce((acc, r) => {
      if (isCancelledKieuGiangRow(r)) return acc;
      const raw = r?.[col.key];
      if (raw === '' || raw === null || raw === undefined) return acc;
      const n = Number(raw);
      return acc + (Number.isFinite(n) ? n : 0);
    }, 0);
    summary[col.key] = {
      formula: `SUMIF(V3:V${lastRow},"<>*[ĐÃ HỦY]*",${letter}3:${letter}${lastRow})`,
      value: Math.round(sumVal)
    };
  });
  return summary;
}

export function triggerXlsxDownload(uint8Bytes, fileName = 'TimesTravel_BaoCao.xlsx') {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return false;
  const blob = new Blob([uint8Bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 4000);
  return true;
}

/* ============================================================================
 * T30-M07 (v6.11.18): NET_IMPORT_V4 (.xlsx Builder & Zero-CDN ZIP/OOXML Parser)
 * Matches TimesTravel_MauNhapNET_Gon_v4.xlsx:
 *   - Sole operational tab: NHAP_NET (frozenRows = 6)
 *   - B2:F2 = "NHẬP NET – [TÊN NCC]"
 *   - B3 = "Nguồn NET (nếu có)", C3:F3 = commonSource, R3 = "NET_IMPORT_V4"
 *   - B5:F5 = concise user guidance
 *   - Row 6 (B6:R6) = headers; Row 7+ = data rows
 *   - Visible 5 cols B..F; Hidden 12 cols G..R (<col min="7" max="18" hidden="1"/>)
 *   - Parser supports ZIP STORE (0) & DEFLATE (8), sharedStrings & inlineStr,
 *     strictly reads NHAP_NET only (ignores VI_DU_VE / VI_DU_KS), never runs formulas/macros.
 * ============================================================================ */

const textDec = new TextDecoder('utf-8');

export const NET_IMPORT_V4_SCHEMA = 'NET_IMPORT_V4';
export const NET_IMPORT_V4_SHEET_NAME = 'NHAP_NET';
export const NET_IMPORT_V4_IGNORED_TABS = Object.freeze(['VI_DU_VE', 'VI_DU_KS']);

export const NET_V4_COLUMNS = Object.freeze([
  Object.freeze({ col: 'B', colNum: 2, key: 'productLabel', header: 'Sản phẩm / Loại vé', visible: true, width: 32 }),
  Object.freeze({ col: 'C', colNum: 3, key: 'periodObjectLabel', header: 'Kỳ giá / Đối tượng', visible: true, width: 38 }),
  Object.freeze({ col: 'D', colNum: 4, key: 'ctvPriceVnd', header: 'Giá CTV', visible: true, width: 16, type: 'number' }),
  Object.freeze({ col: 'E', colNum: 5, key: 'netPriceVnd', header: 'NET', visible: true, width: 16, type: 'number' }),
  Object.freeze({ col: 'F', colNum: 6, key: 'note', header: 'Ghi chú', visible: true, width: 28 }),
  Object.freeze({ col: 'G', colNum: 7, key: 'supplierCode', header: 'Mã NCC', visible: false, width: 14 }),
  Object.freeze({ col: 'H', colNum: 8, key: 'productId', header: 'Mã SP/DV', visible: false, width: 18 }),
  Object.freeze({ col: 'I', colNum: 9, key: 'rateLineId', header: 'Mã dòng giá', visible: false, width: 22 }),
  Object.freeze({ col: 'J', colNum: 10, key: 'variantLabel', header: 'Đối tượng / biến thể', visible: false, width: 20 }),
  Object.freeze({ col: 'K', colNum: 11, key: 'marketCondition', header: 'Thị trường / Điều kiện', visible: false, width: 22 }),
  Object.freeze({ col: 'L', colNum: 12, key: 'netValidFrom', header: 'Từ ngày NET', visible: false, width: 14 }),
  Object.freeze({ col: 'M', colNum: 13, key: 'netValidTo', header: 'Đến ngày NET', visible: false, width: 14 }),
  Object.freeze({ col: 'N', colNum: 14, key: 'unit', header: 'Đơn vị', visible: false, width: 14 }),
  Object.freeze({ col: 'O', colNum: 15, key: 'currency', header: 'Tiền tệ', visible: false, width: 10 }),
  Object.freeze({ col: 'P', colNum: 16, key: 'baselineNetVnd', header: 'NET tại lúc tải', visible: false, width: 16, type: 'number' }),
  Object.freeze({ col: 'Q', colNum: 17, key: 'rowVersion', header: 'Phiên bản dòng', visible: false, width: 14 }),
  Object.freeze({ col: 'R', colNum: 18, key: 'exportToken', header: 'Mã lượt xuất kỹ thuật', visible: false, width: 24 })
]);

export function buildNetV4ExportFilename(supplierName = '', periodYear = new Date().getFullYear()) {
  const folded = String(supplierName || 'NCC')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'NCC';
  const yr = String(periodYear || new Date().getFullYear()).replace(/[^\d]/g, '').slice(0, 4) || String(new Date().getFullYear());
  return `${folded}_NhapNET_${yr}.xlsx`;
}

function toOptionalVndInt(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? Math.round(val) : null;
  }
  const s = String(val).trim();
  if (!s) return null;
  const cleaned = s.replace(/\s+/g, '');
  if (/^-?\d+(?:\.\d+)?$/.test(cleaned)) {
    const n = Number(cleaned);
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  // Handle Vietnamese/grouped thousand separators like "1.850.000" or "1,850,000"
  if (/^-?\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) {
    const n = Number(cleaned.replace(/[.,]/g, ''));
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  return null;
}

function pickNetV4RowField(row, keys, fallback = '') {
  if (!row || typeof row !== 'object') return fallback;
  for (const k of keys) {
    if (row[k] !== undefined && row[k] !== null && row[k] !== '') return row[k];
  }
  return fallback;
}

function buildNetV4InlineCell(ref, val, styleIdx) {
  const clean = sanitizeXlsxFormulaString(val ?? '', 800);
  const safe = xmlEscape(clean);
  return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${safe}</t></is></c>`;
}

function resolveNetV4CommaStyle(styleIdx, numVal) {
  const off = pickCommaMagnitudeOffset(numVal);
  if (styleIdx === 7 || styleIdx === 10) return 11 + off;
  if (styleIdx === 8) return 15 + off;
  return styleIdx;
}

function buildNetV4NumericOrEmptyCell(ref, rawVal, styleIdx) {
  const num = toOptionalVndInt(rawVal);
  if (num !== null) {
    return `<c r="${ref}" s="${resolveNetV4CommaStyle(styleIdx, num)}"><v>${num}</v></c>`;
  }
  return `<c r="${ref}" s="${styleIdx}"/>`;
}

/**
 * Build a genuine OpenXML .xlsx Uint8Array matching TimesTravel_MauNhapNET_Gon_v4.xlsx.
 */
export function buildNetV4WorkbookXlsx({
  supplierName = '',
  supplierCode = '',
  commonSource = '',
  rows = [],
  exportToken = '',
  guidanceText = ''
} = {}) {
  const cleanSupplierName = String(supplierName || supplierCode || 'NHÀ CUNG CẤP').trim();
  const titleText = `NHẬP NET – ${cleanSupplierName.toUpperCase()}`;
  const cleanCommonSource = String(commonSource || '').trim();
  const cleanExportToken = String(exportToken || '').trim();
  const cleanGuidance = String(
    guidanceText || 'Web tự điền sản phẩm, kỳ giá, đối tượng và giá CTV. Chỉ nhập NET (VND) và ghi chú nếu cần. Ô NET trống giữ nguyên giá cũ.'
  ).trim();

  const xmlRows = [];
  // Row 1: narrow top spacer
  xmlRows.push('<row r="1" ht="10" customHeight="1"/>');

  // Row 2: B2:F2 merged title
  xmlRows.push(
    `<row r="2" ht="26" customHeight="1">`
    + buildNetV4InlineCell('B2', titleText, 1)
    + '<c r="C2" s="1"/><c r="D2" s="1"/><c r="E2" s="1"/><c r="F2" s="1"/>'
    + `</row>`
  );

  // Row 3: B3 label, C3:F3 commonSource, R3 = NET_IMPORT_V4
  xmlRows.push(
    `<row r="3" ht="22" customHeight="1">`
    + buildNetV4InlineCell('B3', 'Nguồn NET (nếu có)', 2)
    + buildNetV4InlineCell('C3', cleanCommonSource, 3)
    + '<c r="D3" s="3"/><c r="E3" s="3"/><c r="F3" s="3"/>'
    + buildNetV4InlineCell('R3', NET_IMPORT_V4_SCHEMA, 6)
    + `</row>`
  );

  // Row 4: blank spacer
  xmlRows.push('<row r="4" ht="10" customHeight="1"/>');

  // Row 5: B5:F5 guidance banner
  xmlRows.push(
    `<row r="5" ht="24" customHeight="1">`
    + buildNetV4InlineCell('B5', cleanGuidance, 4)
    + '<c r="C5" s="4"/><c r="D5" s="4"/><c r="E5" s="4"/><c r="F5" s="4"/>'
    + `</row>`
  );

  // Row 6: Header B6:R6
  const hdrCells = NET_V4_COLUMNS.map((colDef) =>
    buildNetV4InlineCell(`${colDef.col}6`, colDef.header, 5)
  ).join('');
  xmlRows.push(`<row r="6" ht="28" customHeight="1">${hdrCells}</row>`);

  // Row 7+: Data rows
  const safeRows = Array.isArray(rows) ? rows : [];
  safeRows.forEach((rawRow, idx) => {
    const rowNum = 7 + idx;
    const r = rawRow && typeof rawRow === 'object' ? rawRow : {};

    const productLabel = pickNetV4RowField(r, ['productLabel', 'productDisplay', 'productName', 'title', 'B'], '');
    const periodObjectLabel = pickNetV4RowField(r, ['periodObjectLabel', 'periodDisplay', 'periodTargetDisplay', 'periodLabel', 'C'], '');
    const ctvRaw = pickNetV4RowField(r, ['ctvPriceVnd', 'ctvPrice', 'sellPriceVnd', 'D'], null);
    const netRaw = pickNetV4RowField(r, ['netPriceVnd', 'netVnd', 'currentNetVnd', 'netPrice', 'E'], null);
    const note = pickNetV4RowField(r, ['note', 'netNote', 'ghiChu', 'F'], '');

    const rowSupplierCode = pickNetV4RowField(r, ['supplierCode', 'G'], supplierCode || '');
    const productId = pickNetV4RowField(r, ['productId', 'serviceId', 'H'], '');
    const rateLineId = pickNetV4RowField(r, ['rateLineId', 'lineId', 'id', 'I'], '');
    const variantLabel = pickNetV4RowField(r, ['variantLabel', 'objectLabel', 'guestType', 'targetGroup', 'J'], '');
    const marketCondition = pickNetV4RowField(r, ['marketCondition', 'conditions', 'market', 'K'], '');
    const netValidFrom = pickNetV4RowField(r, ['netValidFrom', 'validFrom', 'fromDate', 'L'], '');
    const netValidTo = pickNetV4RowField(r, ['netValidTo', 'validTo', 'toDate', 'M'], '');
    const unit = pickNetV4RowField(r, ['unit', 'N'], '');
    const currency = pickNetV4RowField(r, ['currency', 'O'], 'VND');
    const baselineRaw = pickNetV4RowField(r, ['baselineNetVnd', 'netAtExportVnd', 'previousNetVnd', 'P'], netRaw);
    const rowVersion = pickNetV4RowField(r, ['rowVersion', 'version', 'Q'], 1);
    const rowExportToken = pickNetV4RowField(r, ['exportToken', 'R'], cleanExportToken);

    const cells = [
      buildNetV4InlineCell(`B${rowNum}`, productLabel, 6),
      buildNetV4InlineCell(`C${rowNum}`, periodObjectLabel, 6),
      buildNetV4NumericOrEmptyCell(`D${rowNum}`, ctvRaw, 7),
      buildNetV4NumericOrEmptyCell(`E${rowNum}`, netRaw, 8),
      buildNetV4InlineCell(`F${rowNum}`, note, 9),
      buildNetV4InlineCell(`G${rowNum}`, rowSupplierCode, 6),
      buildNetV4InlineCell(`H${rowNum}`, productId, 6),
      buildNetV4InlineCell(`I${rowNum}`, rateLineId, 6),
      buildNetV4InlineCell(`J${rowNum}`, variantLabel, 6),
      buildNetV4InlineCell(`K${rowNum}`, marketCondition, 6),
      buildNetV4InlineCell(`L${rowNum}`, netValidFrom, 6),
      buildNetV4InlineCell(`M${rowNum}`, netValidTo, 6),
      buildNetV4InlineCell(`N${rowNum}`, unit, 6),
      buildNetV4InlineCell(`O${rowNum}`, currency, 6),
      buildNetV4NumericOrEmptyCell(`P${rowNum}`, baselineRaw, 10),
      buildNetV4InlineCell(`Q${rowNum}`, String(rowVersion), 6),
      buildNetV4InlineCell(`R${rowNum}`, rowExportToken, 6)
    ].join('');

    xmlRows.push(`<row r="${rowNum}" ht="30" customHeight="1">${cells}</row>`);
  });

  // Columns: A narrow gutter, B..F visible, G..R hidden (min="7" max="18" hidden="1")
  const colsXml = [
    '<col min="1" max="1" width="3" customWidth="1"/>',
    '<col min="2" max="2" width="32" customWidth="1"/>',
    '<col min="3" max="3" width="38" customWidth="1"/>',
    '<col min="4" max="4" width="16" customWidth="1"/>',
    '<col min="5" max="5" width="16" customWidth="1"/>',
    '<col min="6" max="6" width="28" customWidth="1"/>',
    '<col min="7" max="18" width="16" hidden="1" customWidth="1"/>'
  ].join('');

  const sheetViewsXml =
    '<sheetViews>'
    + '<sheetView tabSelected="1" workbookViewId="0">'
    + '<pane ySplit="6" topLeftCell="A7" activePane="bottomLeft" state="frozen"/>'
    + '</sheetView>'
    + '</sheetViews>';

  const mergeCellsXml =
    '<mergeCells count="3">'
    + '<mergeCell ref="B2:F2"/>'
    + '<mergeCell ref="C3:F3"/>'
    + '<mergeCell ref="B5:F5"/>'
    + '</mergeCells>';

  const netV4CfEndRow = Math.max(safeRows.length + 56, 200);
  const netV4CfXml = buildLiteralCommaConditionalFormattingXml([
    { sqref: `D7:E${netV4CfEndRow}`, anchor: 'D7' },
    { sqref: `P7:P${netV4CfEndRow}`, anchor: 'P7' }
  ]);

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + sheetViewsXml
    + `<cols>${colsXml}</cols>`
    + `<sheetData>${xmlRows.join('')}</sheetData>`
    + mergeCellsXml
    + netV4CfXml
    + `</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<numFmts count="5"><numFmt numFmtId="164" formatCode="${ACCOUNTING_NUMBER_FORMAT_CODE}"/>${buildLiteralCommaNumFmtsXml()}</numFmts>`
    + `<fonts count="5">`
    + `<font><sz val="11"/><color rgb="FF111827"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="14"/><color rgb="FF0D5A4D"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FF0D5A4D"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>`
    + `<font><sz val="10.5"/><color rgb="FF0D5A4D"/><name val="Calibri"/></font>`
    + `</fonts>`
    + `<fills count="5">`
    + `<fill><patternFill patternType="none"/></fill>`
    + `<fill><patternFill patternType="gray125"/></fill>`
    + `<fill><patternFill patternType="solid"><fgColor rgb="FF0D5A4D"/></patternFill></fill>`
    + `<fill><patternFill patternType="solid"><fgColor rgb="FFFFF8DC"/></patternFill></fill>`
    + `<fill><patternFill patternType="solid"><fgColor rgb="FFEAF6F1"/></patternFill></fill>`
    + `</fills>`
    + `<borders count="2">`
    + `<border><left/><right/><top/><bottom/><diagonal/></border>`
    + `<border>`
    + `<left style="thin"><color rgb="FFE2E8F0"/></left>`
    + `<right style="thin"><color rgb="FFE2E8F0"/></right>`
    + `<top style="thin"><color rgb="FFE2E8F0"/></top>`
    + `<bottom style="thin"><color rgb="FFE2E8F0"/></bottom>`
    + `<diagonal/>`
    + `</border>`
    + `</borders>`
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
    + `<cellXfs count="19">`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
    + `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="173" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="170" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="171" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="172" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="173" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="170" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="171" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="172" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `</cellXfs>`
    + buildLiteralCommaDxfsXml()
    + `</styleSheet>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
    + `<Default Extension="xml" ContentType="application/xml"/>`
    + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
    + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
    + `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    + `</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`
    + `</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `<sheets><sheet name="${NET_IMPORT_V4_SHEET_NAME}" sheetId="1" r:id="rId1"/></sheets>`
    + `</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>`
    + `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    + `</Relationships>`;

  return buildZipStore([
    { name: '[Content_Types].xml', bytes: contentTypesXml },
    { name: '_rels/.rels', bytes: rootRelsXml },
    { name: 'xl/workbook.xml', bytes: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', bytes: workbookRelsXml },
    { name: 'xl/styles.xml', bytes: stylesXml },
    { name: 'xl/worksheets/sheet1.xml', bytes: worksheetXml }
  ]);
}

function xmlUnescape(str) {
  return String(str ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function parseXmlAttr(attrText, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const m = re.exec(attrText);
  return m ? xmlUnescape(m[1] !== undefined ? m[1] : m[2]) : '';
}

function extractTagTextConcat(xmlFragment) {
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let m;
  while ((m = re.exec(xmlFragment)) !== null) {
    out += xmlUnescape(m[1]);
  }
  return out;
}

async function inflateRawBytes(compressedBytes) {
  const DecompCtor = globalThis.DecompressionStream;
  if (typeof DecompCtor === 'function') {
    const ds = new DecompCtor('deflate-raw');
    const writer = ds.writable.getWriter();
    const writePromise = writer.write(compressedBytes).then(() => writer.close());
    const reader = ds.readable.getReader();
    const chunks = [];
    let totalLen = 0;
    const MAX_OUT = 25 * 1024 * 1024;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        totalLen += value.byteLength;
        if (totalLen > MAX_OUT) {
          throw new Error('XLSX_ENTRY_TOO_LARGE');
        }
        chunks.push(value);
      }
    }
    await writePromise;
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }
  // Node.js fallback if DecompressionStream is unavailable
  const zlibMod = await import('node:zlib');
  const buf = zlibMod.inflateRawSync(compressedBytes);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

async function readZipEntriesMap(input) {
  let bytes;
  if (input instanceof Uint8Array) {
    bytes = input;
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
  } else if (ArrayBuffer.isView(input)) {
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  } else {
    throw new Error('INVALID_XLSX_BUFFER');
  }

  if (bytes.byteLength < 22 || bytes.byteLength > 15 * 1024 * 1024) {
    throw new Error('INVALID_XLSX_SIZE');
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Find End of Central Directory (PK\x05\x06) scanning backwards
  const minEocd = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let pos = bytes.byteLength - 22; pos >= minEocd; pos -= 1) {
    if (dv.getUint32(pos, true) === 0x06054B50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('INVALID_ZIP_EOCD');
  }

  const totalEntries = dv.getUint16(eocdOffset + 10, true);
  const cdSize = dv.getUint32(eocdOffset + 12, true);
  const cdOffset = dv.getUint32(eocdOffset + 16, true);
  if (totalEntries > 250 || cdOffset + cdSize > bytes.byteLength) {
    throw new Error('INVALID_ZIP_CENTRAL_DIR');
  }

  const entries = new Map();
  let ptr = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (ptr + 46 > bytes.byteLength || dv.getUint32(ptr, true) !== 0x02014B50) {
      throw new Error('INVALID_ZIP_CD_ENTRY');
    }
    const method = dv.getUint16(ptr + 10, true);
    const compSize = dv.getUint32(ptr + 20, true);
    const uncompSize = dv.getUint32(ptr + 24, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    const localOff = dv.getUint32(ptr + 42, true);

    const rawName = textDec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    const normName = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    ptr += 46 + nameLen + extraLen + commentLen;

    if (!normName || normName.endsWith('/') || normName.includes('..')) continue;
    if (uncompSize > 25 * 1024 * 1024) throw new Error('XLSX_ENTRY_TOO_LARGE');

    if (localOff + 30 > bytes.byteLength || dv.getUint32(localOff, true) !== 0x04034B50) {
      throw new Error('INVALID_ZIP_LOCAL_HEADER');
    }
    const lfNameLen = dv.getUint16(localOff + 26, true);
    const lfExtraLen = dv.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lfNameLen + lfExtraLen;
    if (dataStart + compSize > bytes.byteLength) {
      throw new Error('INVALID_ZIP_DATA_RANGE');
    }
    const slice = bytes.subarray(dataStart, dataStart + compSize);
    entries.set(normName, { method, slice });
  }

  return entries;
}

async function readZipEntryText(entriesMap, entryPath) {
  const key = String(entryPath || '').replace(/^\/+/, '');
  let rec = entriesMap.get(key);
  if (!rec) {
    const low = key.toLowerCase();
    for (const [k, v] of entriesMap.entries()) {
      if (k.toLowerCase() === low) {
        rec = v;
        break;
      }
    }
  }
  if (!rec) return null;
  if (rec.method === 0) {
    return textDec.decode(rec.slice);
  }
  if (rec.method === 8) {
    const raw = await inflateRawBytes(rec.slice);
    return textDec.decode(raw);
  }
  throw new Error(`UNSUPPORTED_ZIP_METHOD_${rec.method}`);
}

function parseSharedStringsXml(xmlText) {
  const list = [];
  if (!xmlText) return list;
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xmlText)) !== null) {
    list.push(extractTagTextConcat(m[1]));
  }
  return list;
}

function parseWorkbookSheetsMeta(workbookXml, workbookRelsXml) {
  const relMap = new Map();
  if (workbookRelsXml) {
    const relRe = /<Relationship\b([^>]*?)\/>/g;
    let rm;
    while ((rm = relRe.exec(workbookRelsXml)) !== null) {
      const id = parseXmlAttr(rm[1], 'Id');
      const target = parseXmlAttr(rm[1], 'Target');
      if (id && target) {
        const cleanTarget = target.replace(/^\/+/, '');
        relMap.set(id, cleanTarget.startsWith('xl/') ? cleanTarget : `xl/${cleanTarget.replace(/^\.\//, '')}`);
      }
    }
  }
  const sheets = [];
  if (workbookXml) {
    const shRe = /<sheet\b([^>]*?)\/?>/g;
    let sm;
    while ((sm = shRe.exec(workbookXml)) !== null) {
      const name = parseXmlAttr(sm[1], 'name');
      const rId = parseXmlAttr(sm[1], 'r:id') || parseXmlAttr(sm[1], 'id');
      const sheetId = parseXmlAttr(sm[1], 'sheetId');
      const target = relMap.get(rId) || (sheetId ? `xl/worksheets/sheet${sheetId}.xml` : '');
      if (name) {
        sheets.push({ name, rId, target });
      }
    }
  }
  return sheets;
}

function parseHiddenColsFromWorksheet(wsXml) {
  const hidden = [];
  const colRe = /<col\b([^>]*?)\/?>/g;
  let m;
  while ((m = colRe.exec(wsXml)) !== null) {
    const attrs = m[1];
    const hid = parseXmlAttr(attrs, 'hidden');
    if (hid === '1' || hid === 'true') {
      const min = Math.max(1, Number(parseXmlAttr(attrs, 'min')) || 0);
      const max = Math.max(min, Number(parseXmlAttr(attrs, 'max')) || min);
      for (let c = min; c <= max && c <= 64; c += 1) {
        hidden.push(colIndexToLetter(c - 1));
      }
    }
  }
  return hidden;
}

function parseWorksheetCellsByRow(wsXml, sharedStrings = []) {
  const rowsMap = new Map();
  let formulaWarningCount = 0;
  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(wsXml)) !== null) {
    const rowNumAttr = Number(parseXmlAttr(rm[1], 'r'));
    const rowInner = rm[2];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(rowInner)) !== null) {
      const attrs = cm[1];
      const inner = cm[2] || '';
      const ref = parseXmlAttr(attrs, 'r').toUpperCase();
      const refMatch = /^([A-Z]+)(\d+)$/.exec(ref);
      if (!refMatch) continue;
      const col = refMatch[1];
      const rowNum = Number(refMatch[2]) || rowNumAttr;
      if (!rowNum) continue;

      const cellType = parseXmlAttr(attrs, 't');
      const hasFormula = /<f(?:\s[^>]*)?>[\s\S]*?<\/f>|<f\b[^>]*\/>/.test(inner);
      if (hasFormula) formulaWarningCount += 1;

      let value = '';
      if (cellType === 'inlineStr') {
        const isMatch = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner);
        value = isMatch ? extractTagTextConcat(isMatch[1]) : '';
      } else if (cellType === 's') {
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(inner);
        const idx = vMatch ? Number(vMatch[1].trim()) : -1;
        value = (idx >= 0 && idx < sharedStrings.length) ? sharedStrings[idx] : '';
      } else if (cellType === 'str' || cellType === 'e') {
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(inner);
        value = vMatch ? xmlUnescape(vMatch[1]) : '';
      } else if (cellType === 'b') {
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(inner);
        value = vMatch && vMatch[1].trim() === '1' ? 'TRUE' : 'FALSE';
      } else {
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(inner);
        if (vMatch) {
          const rawTxt = xmlUnescape(vMatch[1]).trim();
          const num = Number(rawTxt);
          value = (rawTxt !== '' && Number.isFinite(num)) ? num : rawTxt;
        }
      }

      if (!rowsMap.has(rowNum)) rowsMap.set(rowNum, { cells: {}, formulaCols: [] });
      const entry = rowsMap.get(rowNum);
      entry.cells[col] = value;
      if (hasFormula) entry.formulaCols.push(col);
    }
  }
  return { rowsMap, formulaWarningCount };
}

/**
 * Parse a NET_IMPORT_V4 .xlsx workbook (STORE or DEFLATE) strictly reading ONLY tab `NHAP_NET`.
 * Ignores VI_DU_VE / VI_DU_KS and NEVER evaluates macros, formulas, or external links.
 */
export async function parseNetV4WorkbookXlsx(arrayBufferOrUint8Array) {
  const entries = await readZipEntriesMap(arrayBufferOrUint8Array);
  let hasMacros = false;
  for (const name of entries.keys()) {
    if (/vbaproject\.bin$/i.test(name) || /\.bin$/i.test(name)) {
      hasMacros = true;
    }
  }

  const workbookXml = await readZipEntryText(entries, 'xl/workbook.xml');
  const workbookRelsXml = await readZipEntryText(entries, 'xl/_rels/workbook.xml.rels');
  if (!workbookXml) {
    return {
      ok: false,
      error: 'INVALID_XLSX_WORKBOOK',
      message: 'File .xlsx không hợp lệ (thiếu xl/workbook.xml).',
      rows: []
    };
  }

  const sheets = parseWorkbookSheetsMeta(workbookXml, workbookRelsXml);
  const sheetNames = sheets.map((s) => s.name);
  const targetSheet = sheets.find((s) => String(s.name || '').trim().toUpperCase() === NET_IMPORT_V4_SHEET_NAME);
  const ignoredTabs = sheetNames.filter((n) => String(n || '').trim().toUpperCase() !== NET_IMPORT_V4_SHEET_NAME);

  if (!targetSheet || !targetSheet.target) {
    return {
      ok: false,
      error: 'MISSING_NHAP_NET_SHEET',
      message: `File Excel không có tab bắt buộc "${NET_IMPORT_V4_SHEET_NAME}".`,
      sheetNames,
      ignoredTabs,
      hasMacros,
      rows: []
    };
  }

  const sharedStringsXml = await readZipEntryText(entries, 'xl/sharedStrings.xml');
  const sharedStrings = parseSharedStringsXml(sharedStringsXml);
  const wsXml = await readZipEntryText(entries, targetSheet.target);
  if (!wsXml) {
    return {
      ok: false,
      error: 'MISSING_WORKSHEET_XML',
      message: `Không đọc được nội dung tab "${NET_IMPORT_V4_SHEET_NAME}".`,
      sheetNames,
      ignoredTabs,
      hasMacros,
      rows: []
    };
  }

  const hiddenColumns = parseHiddenColsFromWorksheet(wsXml);
  const { rowsMap, formulaWarningCount } = parseWorksheetCellsByRow(wsXml, sharedStrings);

  const cellVal = (rNum, col) => {
    const rec = rowsMap.get(rNum);
    return rec && rec.cells[col] !== undefined ? rec.cells[col] : '';
  };

  const title = String(cellVal(2, 'B') ?? '').trim();
  const commonSource = String(cellVal(3, 'C') ?? '').trim();
  const schemaMarker = String(cellVal(3, 'R') ?? '').trim();

  const headers = {};
  for (const colDef of NET_V4_COLUMNS) {
    headers[colDef.col] = String(cellVal(6, colDef.col) ?? '').trim();
  }

  const sortedRowNums = Array.from(rowsMap.keys())
    .filter((n) => n >= 7)
    .sort((a, b) => a - b);

  const rows = [];
  let exportToken = '';

  for (const rowNum of sortedRowNums) {
    const rec = rowsMap.get(rowNum);
    const c = rec.cells || {};
    const colsObj = {};
    let hasAnyValue = false;
    for (const colDef of NET_V4_COLUMNS) {
      const v = c[colDef.col] !== undefined ? c[colDef.col] : '';
      colsObj[colDef.col] = v;
      if (v !== '' && v !== null && v !== undefined) hasAnyValue = true;
    }
    if (!hasAnyValue) continue;

    const ctvRaw = colsObj.D;
    const netRaw = colsObj.E;
    const baseRaw = colsObj.P;
    const rowExportTok = String(colsObj.R ?? '').trim();
    if (!exportToken && rowExportTok) exportToken = rowExportTok;

    rows.push({
      rowNumber: rowNum,
      productLabel: String(colsObj.B ?? '').trim(),
      periodObjectLabel: String(colsObj.C ?? '').trim(),
      ctvPriceRaw: ctvRaw,
      ctvPriceVnd: toOptionalVndInt(ctvRaw),
      netPriceRaw: netRaw,
      netPriceVnd: toOptionalVndInt(netRaw),
      note: String(colsObj.F ?? '').trim(),
      supplierCode: String(colsObj.G ?? '').trim(),
      productId: String(colsObj.H ?? '').trim(),
      rateLineId: String(colsObj.I ?? '').trim(),
      variantLabel: String(colsObj.J ?? '').trim(),
      marketCondition: String(colsObj.K ?? '').trim(),
      netValidFrom: String(colsObj.L ?? '').trim(),
      netValidTo: String(colsObj.M ?? '').trim(),
      unit: String(colsObj.N ?? '').trim(),
      currency: String(colsObj.O ?? '').trim() || 'VND',
      baselineNetVnd: toOptionalVndInt(baseRaw),
      rowVersion: String(colsObj.Q ?? '').trim(),
      exportToken: rowExportTok,
      hasFormula: Array.isArray(rec.formulaCols) && rec.formulaCols.length > 0,
      formulaCols: Array.isArray(rec.formulaCols) ? rec.formulaCols.slice() : [],
      cells: colsObj
    });
  }

  return {
    ok: true,
    sheetName: NET_IMPORT_V4_SHEET_NAME,
    sheetNames,
    ignoredTabs,
    title,
    commonSource,
    schemaMarker,
    exportToken,
    hiddenColumns,
    hasMacros,
    formulaWarningCount,
    headers,
    rows
  };
}

/**
 * Parse a simple Voucher Batch Excel (.xlsx) workbook (reading first sheet),
 * preserving 100% leading zeros on voucher codes (e.g. "001234" -> "001234").
 */
export async function parseVoucherBatchWorkbookXlsx(arrayBufferOrUint8Array) {
  const entries = await readZipEntriesMap(arrayBufferOrUint8Array);
  const workbookXml = await readZipEntryText(entries, 'xl/workbook.xml');
  const workbookRelsXml = await readZipEntryText(entries, 'xl/_rels/workbook.xml.rels');
  if (!workbookXml) {
    return { ok: false, error: 'INVALID_XLSX', message: 'File .xlsx không hợp lệ.', items: [] };
  }
  const sheets = parseWorkbookSheetsMeta(workbookXml, workbookRelsXml);
  const firstSheet = sheets.find((s) => s && s.target);
  if (!firstSheet) {
    return { ok: false, error: 'EMPTY_WORKBOOK', message: 'File .xlsx không có trang tính hợp lệ.', items: [] };
  }
  const sharedStringsXml = await readZipEntryText(entries, 'xl/sharedStrings.xml');
  const sharedStrings = parseSharedStringsXml(sharedStringsXml);
  const wsXml = await readZipEntryText(entries, firstSheet.target);
  if (!wsXml) {
    return { ok: false, error: 'MISSING_SHEET', message: 'Không đọc được trang tính Excel.', items: [] };
  }
  const { rowsMap } = parseWorksheetCellsByRow(wsXml, sharedStrings);
  const rowNums = Array.from(rowsMap.keys()).sort((a, b) => a - b);
  if (!rowNums.length) {
    return { ok: true, sheetName: firstSheet.name, items: [] };
  }

  const foldHdr = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().trim();
  const headerRowNum = rowNums[0];
  const headerCols = rowsMap.get(headerRowNum)?.cols || {};
  const colKeys = Object.keys(headerCols);
  let codeCol = 'A';
  let batchCol = '';
  let expiryCol = '';
  let priceCol = '';
  let noteCol = '';
  let hasHeader = false;

  for (const ck of colKeys) {
    const h = foldHdr(headerCols[ck]);
    if (!h) continue;
    if (/(ma\s*voucher|voucher\s*code|so\s*voucher|code)/.test(h)) {
      codeCol = ck;
      hasHeader = true;
    } else if (/(lo|batch|dot)/.test(h)) {
      batchCol = ck;
      hasHeader = true;
    } else if (/(han|expiry|het\s*han|valid\s*to)/.test(h)) {
      expiryCol = ck;
      hasHeader = true;
    } else if (/(gia|net|mua|cost|price)/.test(h)) {
      priceCol = ck;
      hasHeader = true;
    } else if (/(ghi\s*chu|note)/.test(h)) {
      noteCol = ck;
      hasHeader = true;
    }
  }

  const items = [];
  const startIdx = hasHeader ? 1 : 0;
  for (let i = startIdx; i < rowNums.length; i += 1) {
    const colsObj = rowsMap.get(rowNums[i])?.cols || {};
    const rawCode = String(colsObj[codeCol] ?? '').trim();
    if (!rawCode) continue;
    const rawPrice = priceCol ? String(colsObj[priceCol] ?? '').replace(/[^\d]/g, '') : '';
    items.push({
      code: rawCode,
      batchCode: batchCol ? String(colsObj[batchCol] ?? '').trim() : '',
      expiryDate: expiryCol ? String(colsObj[expiryCol] ?? '').trim() : '',
      purchasePriceVnd: rawPrice ? Number(rawPrice) : null,
      note: noteCol ? String(colsObj[noteCol] ?? '').trim() : ''
    });
  }
  return { ok: true, sheetName: firstSheet.name, items };
}

/* ============================================================================
 * v6.11.51 (Thẻ 33 — Wave 0 Tax Report OOXML Builders)
 * Matches Mau-Bao-cao-thue-Times-Travel.xlsx 100%:
 *   - buildTaxOrderStatus1TabXlsx: 1 sheet (B7:Q7, 16 cols, col J bold, #17483E/#F4F8F5/#E8F3EE, ySplit=7, autoFilter)
 *   - buildTaxReport4TabsXlsx: 4 sheets (Tình trạng đơn | Tổng hợp | Đầu vào | Đầu ra)
 *     + Tab 2 Tổng hợp: 5 unissued rows B13:F17 + Total B18:F18 with COUNTIFS/SUMIFS/SUM + cached <v>
 *     + Tab 3 Đầu vào & Tab 4 Đầu ra: 13 cols B7:N7 with IF/ROUND/SUM formulas + cached <v>
 *     + lastRow = Math.max(8, rows.length + 7) preventing #REF! on 0 rows
 * ============================================================================ */

const TAX_STYLE = Object.freeze({
  DEFAULT: 0,
  TITLE: 1,
  SUBTITLE: 2,
  BANNER: 3,
  HEADER: 4,
  TEXT: 5,
  TEXT_ZEBRA: 6,
  CENTER: 7,
  CENTER_ZEBRA: 8,
  NUM: 9,
  NUM_ZEBRA: 10,
  NUM_BOLD: 11,
  NUM_BOLD_ZEBRA: 12,
  DATE_SHORT: 13,
  DATE_SHORT_ZEBRA: 14,
  DATE_LONG: 15,
  DATE_LONG_ZEBRA: 16,
  PCT: 17,
  PCT_ZEBRA: 18,
  TOTAL_TEXT: 19,
  TOTAL_NUM: 20,
  NOTE_ITALIC: 21,
  GROUP_TEXT: 22,
  GROUP_NUM: 23,
  GROUP_CENTER: 24,
  TOTAL_CENTER: 25,
  TEXT_AT: 26,
  TEXT_AT_ZEBRA: 27,
  CODE_BOLD: 28,
  CODE_BOLD_ZEBRA: 29,
  WAIT_CODE: 30,
  WAIT_CODE_ZEBRA: 31,
  INTL_BURGUNDY: 32,
  INTL_BURGUNDY_ZEBRA: 33,
  BADGE_RED: 34,
  BADGE_GREEN: 35,
  BADGE_AMBER: 36,
  SUBTITLE_GREY: 37,
  TEXT_AT_CENTER: 38,
  TEXT_AT_CENTER_ZEBRA: 39
});

function xmlEscapeFormula(expr) {
  return String(expr ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function toTaxOptNum(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function normalizeTaxRateForXlsx(raw) {
  const n = toTaxOptNum(raw);
  if (n === null || n < 0) return null;
  if (n > 1 && n <= 100) return Number((n / 100).toFixed(4));
  if (n >= 0 && n <= 1) return Number(n.toFixed(4));
  return null;
}

function buildTaxTextCell(ref, val, styleIdx) {
  const clean = sanitizeXlsxFormulaString(val ?? '', 800);
  if (clean === '') {
    return `<c r="${ref}" s="${styleIdx}"/>`;
  }
  return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${xmlEscape(clean)}</t></is></c>`;
}

const TAX_COMMA_STYLE_BASE = Object.freeze({
  9: 40,  // TAX_STYLE.NUM (font 0, fill 0)
  10: 44, // TAX_STYLE.NUM_ZEBRA (font 0, fill 3)
  11: 48, // TAX_STYLE.NUM_BOLD (font 2, fill 0)
  12: 52, // TAX_STYLE.NUM_BOLD_ZEBRA (font 2, fill 3)
  20: 56, // TAX_STYLE.TOTAL_NUM (font 2, fill 4)
  23: 60  // TAX_STYLE.GROUP_NUM (font 2, fill 3)
});

function resolveTaxCommaStyle(styleIdx, numericVal) {
  const base = TAX_COMMA_STYLE_BASE[styleIdx];
  if (base === undefined) return styleIdx;
  return base + pickCommaMagnitudeOffset(numericVal);
}

function buildTaxNumCell(ref, rawVal, styleIdx) {
  const n = toTaxOptNum(rawVal);
  if (n === null) return `<c r="${ref}" s="${styleIdx}"/>`;
  const rounded = Math.round(n);
  return `<c r="${ref}" s="${resolveTaxCommaStyle(styleIdx, rounded)}"><v>${rounded}</v></c>`;
}

function buildTaxPctCell(ref, rawVal, styleIdx) {
  const n = normalizeTaxRateForXlsx(rawVal);
  if (n === null) return `<c r="${ref}" s="${styleIdx}"/>`;
  return `<c r="${ref}" s="${styleIdx}"><v>${n}</v></c>`;
}

function buildTaxDateCell(ref, rawVal, dateStyleIdx, textFallbackStyleIdx) {
  const s = String(rawVal ?? '').trim();
  if (!s) return `<c r="${ref}" s="${dateStyleIdx}"/>`;
  const isoCandidate = /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
  const serial = isoDateToExcelSerial(isoCandidate);
  if (serial !== null) {
    return `<c r="${ref}" s="${dateStyleIdx}"><v>${serial}</v></c>`;
  }
  return buildTaxTextCell(ref, s, textFallbackStyleIdx);
}

function buildTaxFormulaNumCell(ref, formulaExpr, cachedNumber, styleIdx) {
  const fXml = `<f>${xmlEscapeFormula(formulaExpr)}</f>`;
  if (cachedNumber !== null && cachedNumber !== undefined && Number.isFinite(Number(cachedNumber))) {
    const rounded = Math.round(Number(cachedNumber));
    return `<c r="${ref}" s="${resolveTaxCommaStyle(styleIdx, rounded)}">${fXml}<v>${rounded}</v></c>`;
  }
  return `<c r="${ref}" t="str" s="${styleIdx}">${fXml}<v></v></c>`;
}

function buildTaxStylesXml() {
  const makeTaxCommaXfGroup = (fontId, fillId) => {
    const fillAttr = fillId > 0 ? ' applyFill="1"' : '';
    return [173, 170, 171, 172].map((nfId) =>
      `<xf numFmtId="${nfId}" fontId="${fontId}" fillId="${fillId}" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1"${fillAttr} applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    ).join('');
  };
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<numFmts count="9">`
    + `<numFmt numFmtId="164" formatCode="${ACCOUNTING_NUMBER_FORMAT_CODE}"/>`
    + `<numFmt numFmtId="165" formatCode="dd/mm/yy"/>`
    + `<numFmt numFmtId="166" formatCode="dd/mm/yyyy"/>`
    + `<numFmt numFmtId="167" formatCode="0%"/>`
    + `<numFmt numFmtId="168" formatCode="@"/>`
    + buildLiteralCommaNumFmtsXml()
    + `</numFmts>`
    + `<fonts count="12">`
    + `<font><sz val="11"/><color rgb="FF111827"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FF111827"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="14"/><color rgb="FF174A3B"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FF174A3B"/><name val="Calibri"/></font>`
    + `<font><i/><sz val="10"/><color rgb="FF4B5563"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FFB45309"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FF9B1C31"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FFB91C1C"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FF166534"/><name val="Calibri"/></font>`
    + `<font><b/><sz val="11"/><color rgb="FF92400E"/><name val="Calibri"/></font>`
    + `<font><sz val="10.5"/><color rgb="FF4B5563"/><name val="Calibri"/></font>`
    + `</fonts>`
    + `<fills count="8">`
    + `<fill><patternFill patternType="none"/></fill>`
    + `<fill><patternFill patternType="gray125"/></fill>`
    + `<fill><patternFill patternType="solid"><fgColor rgb="FF174A3B"/></patternFill></fill>`
    + `<fill><patternFill patternType="solid"><fgColor rgb="FFF4F8F5"/></patternFill></fill>`
    + `<fill><patternFill patternType="solid"><fgColor rgb="FFE8F3EE"/></patternFill></fill>`
    + `<fill><patternFill patternType="solid"><fgColor rgb="FFFDE8EC"/></patternFill></fill>`
    + `<fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>`
    + `<fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>`
    + `</fills>`
    + `<borders count="2">`
    + `<border><left/><right/><top/><bottom/><diagonal/></border>`
    + `<border>`
    + `<left style="thin"><color rgb="FFD1D5DB"/></left>`
    + `<right style="thin"><color rgb="FFD1D5DB"/></right>`
    + `<top style="thin"><color rgb="FFD1D5DB"/></top>`
    + `<bottom style="thin"><color rgb="FFD1D5DB"/></bottom>`
    + `<diagonal/>`
    + `</border>`
    + `</borders>`
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
    + `<cellXfs count="64">`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
    + `<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + `<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="164" fontId="2" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + `<xf numFmtId="165" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + `<xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + `<xf numFmtId="166" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + `<xf numFmtId="167" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="167" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="164" fontId="2" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + `<xf numFmtId="168" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="168" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="6" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="6" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="7" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="7" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="8" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="9" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="10" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="0" fontId="11" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>`
    + `<xf numFmtId="168" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + `<xf numFmtId="168" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + makeTaxCommaXfGroup(0, 0)
    + makeTaxCommaXfGroup(0, 3)
    + makeTaxCommaXfGroup(2, 0)
    + makeTaxCommaXfGroup(2, 3)
    + makeTaxCommaXfGroup(2, 4)
    + makeTaxCommaXfGroup(2, 3)
    + `</cellXfs>`
    + buildLiteralCommaDxfsXml()
    + `</styleSheet>`;
}

export const TAX_TAB1_19_HEADERS = Object.freeze([
  'Mã đơn',
  'CODE NCC',
  'Nhân viên phụ trách',
  'Check-in',
  'Check-out',
  'Dịch vụ / NCC',
  'Hạng phòng',
  'Số phòng',
  'Tổng thu khách',
  'Đã thu',
  'Nguồn thu',
  'Tên khách / đơn vị',
  'Tên người / đơn vị chuyển tiền',
  'Trạng thái VAT',
  'Tiền yêu cầu VAT',
  'Số hóa đơn',
  'Ghi chú',
  'Tên đơn hàng',
  'Trạng thái đơn'
]);

const TAX_TAB1_WIDTHS = Object.freeze([
  16, 14, 18, 13, 13, 24, 20, 10, 16, 16, 14, 22, 26, 18, 16, 15, 22, 24, 16
]);

function formatTaxSubtitleBanner(periodLabel = '') {
  const clean = String(periodLabel || '').trim();
  if (!clean) return 'Tháng hiện tại (VND) · Bảng tình trạng đơn phục vụ theo dõi hóa đơn VAT';
  if (/^(?:Tháng|Kỳ)\b/i.test(clean)) {
    return `${clean} (VND) · Bảng tình trạng đơn phục vụ theo dõi hóa đơn VAT`;
  }
  const ymMatch = /^(\d{4})-(\d{2})$/.exec(clean);
  if (ymMatch) {
    return `Tháng ${ymMatch[2]}/${ymMatch[1]} (VND) · Bảng tình trạng đơn phục vụ theo dõi hóa đơn VAT`;
  }
  return `Tháng ${clean} (VND) · Bảng tình trạng đơn phục vụ theo dõi hóa đơn VAT`;
}

function resolveVatStatusCellStyle(vatStatusLabel, isZebra) {
  const lbl = String(vatStatusLabel || '').trim();
  if (/Dừng xuất|Cần xuất VAT/i.test(lbl)) return TAX_STYLE.BADGE_RED;
  if (/^Đã xuất$/i.test(lbl)) return TAX_STYLE.BADGE_GREEN;
  if (/Chờ tiếp nhận|Sales đã bổ sung|Đang xử lý|Chờ Sales|Trả lại/i.test(lbl)) return TAX_STYLE.BADGE_AMBER;
  return isZebra ? TAX_STYLE.CENTER_ZEBRA : TAX_STYLE.CENTER;
}

function resolveOrderStatusCellStyle(orderStatusLabel, isZebra) {
  const lbl = String(orderStatusLabel || '').trim();
  if (/^Đã hủy$/i.test(lbl)) return TAX_STYLE.BADGE_RED;
  if (/^Đã xác nhận$|^Hoàn tất$/i.test(lbl)) return TAX_STYLE.BADGE_GREEN;
  if (/Chờ duyệt hủy|Hủy một phần|Chờ xác nhận/i.test(lbl)) return TAX_STYLE.BADGE_AMBER;
  return isZebra ? TAX_STYLE.CENTER_ZEBRA : TAX_STYLE.CENTER;
}

function buildTaxTab1WorksheetXml(rows = [], { periodLabel = '', subtitle = 'TÌNH TRẠNG ĐƠN', isFirstSheet = true } = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const lastRow = Math.max(4, safeRows.length + 3);
  const titleUpper = String(subtitle || 'TÌNH TRẠNG ĐƠN').trim().toUpperCase();
  const titleText = `TIMES TRAVEL | ${titleUpper}`;
  const bannerText = formatTaxSubtitleBanner(periodLabel);

  const xmlRows = [];
  // Row 1: TIMES TRAVEL | TÌNH TRẠNG ĐƠN (A1:S1)
  xmlRows.push(`<row r="1" ht="26" customHeight="1">${buildTaxTextCell('A1', titleText, TAX_STYLE.TITLE)}</row>`);
  // Row 2: Tháng MM/YYYY (VND) · Bảng tình trạng đơn phục vụ theo dõi hóa đơn VAT (A2:S2)
  xmlRows.push(`<row r="2" ht="20" customHeight="1">${buildTaxTextCell('A2', bannerText, TAX_STYLE.SUBTITLE_GREY)}</row>`);
  // Row 3: Dark forest green #174A3B white bold headers A3:S3
  const hdrCells = TAX_TAB1_19_HEADERS.map((hdr, idx) =>
    buildTaxTextCell(`${colIndexToLetter(idx)}3`, hdr, TAX_STYLE.HEADER)
  ).join('');
  xmlRows.push(`<row r="3" ht="30" customHeight="1">${hdrCells}</row>`);

  safeRows.forEach((rawRow, rIdx) => {
    const r = rawRow && typeof rawRow === 'object' ? rawRow : {};
    const rowNum = 4 + rIdx;
    const isZebra = rIdx % 2 === 1;
    const sText = isZebra ? TAX_STYLE.TEXT_ZEBRA : TAX_STYLE.TEXT;
    const sCenter = isZebra ? TAX_STYLE.CENTER_ZEBRA : TAX_STYLE.CENTER;
    const sNum = isZebra ? TAX_STYLE.NUM_ZEBRA : TAX_STYLE.NUM;
    const sNumBold = isZebra ? TAX_STYLE.NUM_BOLD_ZEBRA : TAX_STYLE.NUM_BOLD;
    const sDate = isZebra ? TAX_STYLE.DATE_LONG_ZEBRA : TAX_STYLE.DATE_LONG;
    const sCode = isZebra ? TAX_STYLE.CODE_BOLD_ZEBRA : TAX_STYLE.CODE_BOLD;
    const sWaitCode = isZebra ? TAX_STYLE.WAIT_CODE_ZEBRA : TAX_STYLE.WAIT_CODE;
    const sTextAt = isZebra ? TAX_STYLE.TEXT_AT_ZEBRA : TAX_STYLE.TEXT_AT;
    const sTextAtCenter = isZebra ? TAX_STYLE.TEXT_AT_CENTER_ZEBRA : TAX_STYLE.TEXT_AT_CENTER;
    const sIntl = isZebra ? TAX_STYLE.INTL_BURGUNDY_ZEBRA : TAX_STYLE.INTL_BURGUNDY;

    const supplierCode = String(r.supplierCodeDisplay || r.supplierCodeRef || '').trim() || 'Chờ CODE';
    const isWaitCode = supplierCode === 'Chờ CODE';
    const serviceDisplay = String(r.serviceSummaryMultiline || r.serviceSummary || r.serviceName || '').trim();
    const roomDisplay = String(r.roomSummaryMultiline || r.roomSummary || r.roomName || '').trim() || '\u2014';
    const roomNum = toTaxOptNum(r.roomCountDisplay);
    const roomCell = (roomNum !== null && Math.floor(roomNum) > 0)
      ? `<c r="H${rowNum}" s="${sCenter}"><v>${Math.floor(roomNum)}</v></c>`
      : buildTaxTextCell(`H${rowNum}`, '\u2014', sCenter);

    const paymentSrcLabel = (
      r.paymentSourcesLabel !== undefined
        ? String(r.paymentSourcesLabel || '').trim()
        : (Array.isArray(r.paymentSources) ? r.paymentSources.join(', ') : '')
    ) || '\u2014';

    const payerDisplay = String(
      r.payerEntityDisplay
      || (r.payerEntity && r.payerEntity.displayText)
      || (r.payerNamesLabel !== undefined ? r.payerNamesLabel : (Array.isArray(r.payerNames) ? r.payerNames.join('\n') : ''))
      || (Number(r.actualReceived) > 0 ? 'Chưa xác minh\nngười chuyển' : 'Chưa thu')
    ).trim();

    const vatStatusLabel = String(r.vatStatusLabel || 'Chưa yêu cầu').trim();
    const vatStyle = resolveVatStatusCellStyle(vatStatusLabel, isZebra);

    const reqAmtNum = toTaxOptNum(r.requestedInvoiceAmount);
    const reqAmtCell = reqAmtNum !== null
      ? buildTaxNumCell(`O${rowNum}`, reqAmtNum, sNum)
      : buildTaxTextCell(`O${rowNum}`, '\u2014', sCenter);

    const isIssuedRow = String(r.vatStatus || '').trim().toLowerCase() === 'issued'
      || String(r.vatBucket?.bucket || '').trim().toLowerCase() === 'issued'
      || /^Đã xuất/i.test(vatStatusLabel);
    const invNoStr = String(r.invoiceNumber || '').trim();
    const invNoCell = invNoStr
      ? buildTaxTextCell(`P${rowNum}`, invNoStr, sTextAt)
      : (isIssuedRow
        ? buildTaxTextCell(`P${rowNum}`, 'Chưa nhập số HĐ', TAX_STYLE.BADGE_AMBER)
        : buildTaxTextCell(`P${rowNum}`, '\u2014', sTextAtCenter));

    const noteDisplay = String(r.effectiveNote ?? r.note ?? '').trim() || '\u2014';

    const orderNameRaw = String(r.orderDisplayName || r.orderName || serviceDisplay || r.orderCode || '').trim();
    const isIntl = Boolean(r.isInternational === true || /^NƯỚC NGOÀI\b/i.test(orderNameRaw));
    const orderNameDisplay = isIntl && !/^NƯỚC NGOÀI\b/i.test(orderNameRaw)
      ? `NƯỚC NGOÀI - ${orderNameRaw}`
      : orderNameRaw;

    const orderStatusLabel = String(
      r.orderStatusLabelVi
      || (r.isOrderCancelled === true || String(r.orderStatus || '').toLowerCase() === 'cancelled' ? 'Đã hủy' : 'Đã xác nhận')
    ).trim();
    const orderStatusStyle = resolveOrderStatusCellStyle(orderStatusLabel, isZebra);

    const maxLines = Math.max(
      1,
      ...[supplierCode, serviceDisplay, roomDisplay, payerDisplay, vatStatusLabel, noteDisplay, orderNameDisplay]
        .map((v) => String(v || '').split('\n').length)
    );
    const rowHeight = maxLines > 1 ? Math.min(84, maxLines * 15 + 6) : 24;

    const cells = [
      buildTaxTextCell(`A${rowNum}`, r.orderCode || '', sCode),
      buildTaxTextCell(`B${rowNum}`, supplierCode, isWaitCode ? sWaitCode : sText),
      buildTaxTextCell(`C${rowNum}`, r.createdByName || r.createdBy || r.staffName || '', sText),
      buildTaxDateCell(`D${rowNum}`, r.checkIn || '', sDate, sCenter),
      buildTaxDateCell(`E${rowNum}`, r.checkOut || '', sDate, sCenter),
      buildTaxTextCell(`F${rowNum}`, serviceDisplay, sText),
      buildTaxTextCell(`G${rowNum}`, roomDisplay, roomDisplay === '\u2014' ? sCenter : sText),
      roomCell,
      buildTaxNumCell(`I${rowNum}`, r.totalReceivable ?? 0, sNumBold),
      buildTaxNumCell(`J${rowNum}`, r.actualReceived ?? 0, sNumBold),
      buildTaxTextCell(`K${rowNum}`, paymentSrcLabel, paymentSrcLabel === '\u2014' ? sCenter : sText),
      buildTaxTextCell(`L${rowNum}`, r.customerOrCompanyName || r.companyName || r.guestRepName || '', sText),
      buildTaxTextCell(`M${rowNum}`, payerDisplay, sText),
      buildTaxTextCell(`N${rowNum}`, vatStatusLabel, vatStyle),
      reqAmtCell,
      invNoCell,
      buildTaxTextCell(`Q${rowNum}`, noteDisplay, noteDisplay === '\u2014' ? sCenter : sText),
      buildTaxTextCell(`R${rowNum}`, orderNameDisplay, isIntl ? sIntl : sText),
      buildTaxTextCell(`S${rowNum}`, orderStatusLabel, orderStatusStyle)
    ].join('');
    xmlRows.push(`<row r="${rowNum}" ht="${rowHeight}" customHeight="1">${cells}</row>`);
  });

  const colsXml = TAX_TAB1_WIDTHS.map((w, idx) =>
    `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
  ).join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<sheetViews><sheetView${isFirstSheet ? ' tabSelected="1"' : ''} workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${colsXml}</cols>`
    + `<sheetData>${xmlRows.join('')}</sheetData>`
    + `<autoFilter ref="A3:S${lastRow}"/>`
    + `<mergeCells count="2"><mergeCell ref="A1:S1"/><mergeCell ref="A2:S2"/></mergeCells>`
    + buildLiteralCommaConditionalFormattingXml([
      { sqref: `H4:J${Math.max(lastRow + 50, 200)}`, anchor: 'H4' },
      { sqref: `O4:O${Math.max(lastRow + 50, 200)}`, anchor: 'O4' }
    ])
    + `</worksheet>`;
}

const TAX_TAB3_HEADERS = Object.freeze([
  'Mã đơn',
  'Văn phòng',
  'NCC trên hóa đơn',
  'Số hóa đơn',
  'Ngày HĐ',
  'MST NCC',
  'Nội dung',
  'Tiền trước VAT',
  'Thuế suất',
  'Tiền VAT',
  'Tổng tiền',
  'Tình trạng chứng từ',
  'Ghi chú'
]);

const TAX_TAB4_HEADERS = Object.freeze([
  'Mã đơn',
  'Văn phòng',
  'Số hóa đơn',
  'Ngày xuất',
  'Người mua',
  'MST',
  'Nội dung hóa đơn',
  'Tiền trước VAT',
  'Thuế suất',
  'Tiền VAT',
  'Tổng tiền',
  'Trạng thái',
  'Ghi chú Sales'
]);

const TAX_TAB34_WIDTHS = Object.freeze([
  3, 16, 14, 24, 16, 14, 16, 26, 16, 12, 15, 16, 18, 28
]);

function buildTaxTab3InputWorksheetXml(inputInvoiceRows = [], { periodLabel = '' } = {}) {
  const safeRows = Array.isArray(inputInvoiceRows) ? inputInvoiceRows : [];
  const lastRow = Math.max(8, safeRows.length + 7);
  const bannerText = periodLabel
    ? `Kỳ ${String(periodLabel).trim()} (VND) - Chứng từ hóa đơn đầu vào từ NCC`
    : 'Chứng từ hóa đơn đầu vào từ NCC (VND)';

  const xmlRows = [];
  xmlRows.push('<row r="1" ht="10" customHeight="1"/>');
  xmlRows.push(`<row r="2" ht="26" customHeight="1">${buildTaxTextCell('B2', 'TIMES TRAVEL - Hóa đơn đầu vào', TAX_STYLE.TITLE)}</row>`);
  xmlRows.push(`<row r="3" ht="20" customHeight="1">${buildTaxTextCell('B3', 'Đầu vào', TAX_STYLE.SUBTITLE)}</row>`);
  xmlRows.push('<row r="4" ht="8" customHeight="1"/>');
  xmlRows.push(
    `<row r="5" ht="22" customHeight="1">`
    + buildTaxTextCell('B5', bannerText, TAX_STYLE.BANNER)
    + Array.from({ length: 12 }, (_, idx) => `<c r="${colIndexToLetter(idx + 2)}5" s="${TAX_STYLE.BANNER}"/>`).join('')
    + `</row>`
  );
  xmlRows.push('<row r="6" ht="8" customHeight="1"/>');

  const hdrCells = TAX_TAB3_HEADERS.map((hdr, idx) =>
    buildTaxTextCell(`${colIndexToLetter(idx + 1)}7`, hdr, TAX_STYLE.HEADER)
  ).join('');
  xmlRows.push(`<row r="7" ht="28" customHeight="1">${hdrCells}</row>`);

  safeRows.forEach((rawRow, rIdx) => {
    const r = rawRow && typeof rawRow === 'object' ? rawRow : {};
    const rowNum = 8 + rIdx;
    const isZebra = rIdx % 2 === 0;
    const sText = isZebra ? TAX_STYLE.TEXT_ZEBRA : TAX_STYLE.TEXT;
    const sCenter = isZebra ? TAX_STYLE.CENTER_ZEBRA : TAX_STYLE.CENTER;
    const sNum = isZebra ? TAX_STYLE.NUM_ZEBRA : TAX_STYLE.NUM;
    const sDate = isZebra ? TAX_STYLE.DATE_LONG_ZEBRA : TAX_STYLE.DATE_LONG;
    const sPct = isZebra ? TAX_STYLE.PCT_ZEBRA : TAX_STYLE.PCT;

    const amtBefore = toTaxOptNum(r.amountBeforeVat ?? r.preTaxAmount);
    const rateDec = normalizeTaxRateForXlsx(r.vatRate);
    const cachedVat = (amtBefore !== null && rateDec !== null) ? Math.round(amtBefore * rateDec) : null;
    const cachedTotal = (amtBefore !== null && cachedVat !== null) ? Math.round(amtBefore) + cachedVat : null;
    const docStatusLabel = r.docStatusLabel || (String(r.docStatus || '').toLowerCase() === 'received' ? 'Đã nhận' : 'Thiếu chứng từ');

    const sTextAt = isZebra ? TAX_STYLE.TEXT_AT_ZEBRA : TAX_STYLE.TEXT_AT;
    const cells = [
      buildTaxTextCell(`B${rowNum}`, r.orderCode || '', sText),
      buildTaxTextCell(`C${rowNum}`, r.branchName || r.branchCode || '', sText),
      buildTaxTextCell(`D${rowNum}`, r.supplierName || '', sText),
      buildTaxTextCell(`E${rowNum}`, r.invoiceNumber || '', sTextAt),
      buildTaxDateCell(`F${rowNum}`, r.invoiceDate || '', sDate, sCenter),
      buildTaxTextCell(`G${rowNum}`, r.supplierTaxCode || r.taxCode || '', sTextAt),
      buildTaxTextCell(`H${rowNum}`, r.description || '', sText),
      buildTaxNumCell(`I${rowNum}`, amtBefore, sNum),
      buildTaxPctCell(`J${rowNum}`, rateDec, sPct),
      buildTaxFormulaNumCell(`K${rowNum}`, `IF(OR(I${rowNum}="",J${rowNum}=""),"",ROUND(I${rowNum}*J${rowNum},0))`, cachedVat, sNum),
      buildTaxFormulaNumCell(`L${rowNum}`, `IF(K${rowNum}="","",SUM(I${rowNum},K${rowNum}))`, cachedTotal, sNum),
      buildTaxTextCell(`M${rowNum}`, docStatusLabel, sCenter),
      buildTaxTextCell(`N${rowNum}`, r.note || '', sText)
    ].join('');
    xmlRows.push(`<row r="${rowNum}" ht="22" customHeight="1">${cells}</row>`);
  });

  const colsXml = TAX_TAB34_WIDTHS.map((w, idx) =>
    `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
  ).join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="7" topLeftCell="A8" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${colsXml}</cols>`
    + `<sheetData>${xmlRows.join('')}</sheetData>`
    + `<autoFilter ref="B7:N${lastRow}"/>`
    + `<mergeCells count="2"><mergeCell ref="B2:N2"/><mergeCell ref="B5:N5"/></mergeCells>`
    + buildLiteralCommaConditionalFormattingXml([
      { sqref: `H8:I${Math.max(lastRow + 50, 200)}`, anchor: 'H8' },
      { sqref: `K8:L${Math.max(lastRow + 50, 200)}`, anchor: 'K8' }
    ])
    + `</worksheet>`;
}

function buildTaxTab4OutputWorksheetXml(outputInvoiceRows = [], { periodLabel = '' } = {}) {
  const safeRows = Array.isArray(outputInvoiceRows) ? outputInvoiceRows : [];
  const lastRow = Math.max(8, safeRows.length + 7);
  const bannerText = periodLabel
    ? `Kỳ ${String(periodLabel).trim()} (VND) - Hóa đơn đầu ra đã xác nhận xuất`
    : 'Hóa đơn đầu ra đã xác nhận xuất (VND)';

  const xmlRows = [];
  xmlRows.push('<row r="1" ht="10" customHeight="1"/>');
  xmlRows.push(`<row r="2" ht="26" customHeight="1">${buildTaxTextCell('B2', 'TIMES TRAVEL - Hóa đơn đầu ra', TAX_STYLE.TITLE)}</row>`);
  xmlRows.push(`<row r="3" ht="20" customHeight="1">${buildTaxTextCell('B3', 'Đầu ra', TAX_STYLE.SUBTITLE)}</row>`);
  xmlRows.push('<row r="4" ht="8" customHeight="1"/>');
  xmlRows.push(
    `<row r="5" ht="22" customHeight="1">`
    + buildTaxTextCell('B5', bannerText, TAX_STYLE.BANNER)
    + Array.from({ length: 12 }, (_, idx) => `<c r="${colIndexToLetter(idx + 2)}5" s="${TAX_STYLE.BANNER}"/>`).join('')
    + `</row>`
  );
  xmlRows.push('<row r="6" ht="8" customHeight="1"/>');

  const hdrCells = TAX_TAB4_HEADERS.map((hdr, idx) =>
    buildTaxTextCell(`${colIndexToLetter(idx + 1)}7`, hdr, TAX_STYLE.HEADER)
  ).join('');
  xmlRows.push(`<row r="7" ht="28" customHeight="1">${hdrCells}</row>`);

  safeRows.forEach((rawRow, rIdx) => {
    const r = rawRow && typeof rawRow === 'object' ? rawRow : {};
    const rowNum = 8 + rIdx;
    const isZebra = rIdx % 2 === 0;
    const sText = isZebra ? TAX_STYLE.TEXT_ZEBRA : TAX_STYLE.TEXT;
    const sCenter = isZebra ? TAX_STYLE.CENTER_ZEBRA : TAX_STYLE.CENTER;
    const sNum = isZebra ? TAX_STYLE.NUM_ZEBRA : TAX_STYLE.NUM;
    const sDate = isZebra ? TAX_STYLE.DATE_LONG_ZEBRA : TAX_STYLE.DATE_LONG;
    const sPct = isZebra ? TAX_STYLE.PCT_ZEBRA : TAX_STYLE.PCT;

    // NEVER reverse-divide VAT rate for 1-click confirmed rows without tax rate breakdown!
    const amtBefore = toTaxOptNum(r.amountBeforeVat ?? r.preTaxAmount);
    const rateDec = normalizeTaxRateForXlsx(r.vatRate);
    const cachedVat = (amtBefore !== null && rateDec !== null) ? Math.round(amtBefore * rateDec) : null;
    const explicitTotal = toTaxOptNum(r.totalAmount);
    let totalFormula = `IF(K${rowNum}="","",SUM(I${rowNum},K${rowNum}))`;
    let cachedTotal = null;
    if (amtBefore !== null && cachedVat !== null) {
      cachedTotal = Math.round(amtBefore) + cachedVat;
    } else if (explicitTotal !== null && explicitTotal >= 0) {
      const totalInt = Math.round(explicitTotal);
      totalFormula = `IF(K${rowNum}="",${totalInt},SUM(I${rowNum},K${rowNum}))`;
      cachedTotal = totalInt;
    }

    const sTextAt = isZebra ? TAX_STYLE.TEXT_AT_ZEBRA : TAX_STYLE.TEXT_AT;
    const cells = [
      buildTaxTextCell(`B${rowNum}`, r.orderCode || '', sText),
      buildTaxTextCell(`C${rowNum}`, r.branchName || r.branchCode || '', sText),
      buildTaxTextCell(`D${rowNum}`, r.invoiceNumber || '', sTextAt),
      buildTaxDateCell(`E${rowNum}`, r.issuedDate || r.invoiceDate || '', sDate, sCenter),
      buildTaxTextCell(`F${rowNum}`, r.buyerName || r.companyName || '', sText),
      buildTaxTextCell(`G${rowNum}`, r.taxCode || '', sTextAt),
      buildTaxTextCell(`H${rowNum}`, r.description || r.invoiceContent || '', sText),
      buildTaxNumCell(`I${rowNum}`, amtBefore, sNum),
      buildTaxPctCell(`J${rowNum}`, rateDec, sPct),
      buildTaxFormulaNumCell(`K${rowNum}`, `IF(OR(I${rowNum}="",J${rowNum}=""),"",ROUND(I${rowNum}*J${rowNum},0))`, cachedVat, sNum),
      buildTaxFormulaNumCell(`L${rowNum}`, totalFormula, cachedTotal, sNum),
      buildTaxTextCell(`M${rowNum}`, r.statusLabel || 'Đã xuất', sCenter),
      buildTaxTextCell(`N${rowNum}`, r.note || '', sText)
    ].join('');
    xmlRows.push(`<row r="${rowNum}" ht="22" customHeight="1">${cells}</row>`);
  });

  const colsXml = TAX_TAB34_WIDTHS.map((w, idx) =>
    `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
  ).join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="7" topLeftCell="A8" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${colsXml}</cols>`
    + `<sheetData>${xmlRows.join('')}</sheetData>`
    + `<autoFilter ref="B7:N${lastRow}"/>`
    + `<mergeCells count="2"><mergeCell ref="B2:N2"/><mergeCell ref="B5:N5"/></mergeCells>`
    + buildLiteralCommaConditionalFormattingXml([
      { sqref: `H8:I${Math.max(lastRow + 50, 200)}`, anchor: 'H8' },
      { sqref: `K8:L${Math.max(lastRow + 50, 200)}`, anchor: 'K8' }
    ])
    + `</worksheet>`;
}

function buildTaxTab2SummaryWorksheetXml({
  periodLabel = '',
  orderStatusRows = [],
  inputInvoiceRows = [],
  outputInvoiceRows = []
} = {}) {
  const safeOrders = Array.isArray(orderStatusRows) ? orderStatusRows : [];
  const safeInputs = Array.isArray(inputInvoiceRows) ? inputInvoiceRows : [];
  const safeOutputs = Array.isArray(outputInvoiceRows) ? outputInvoiceRows : [];

  const lastOrderRow = Math.max(4, safeOrders.length + 3);
  const lastInputRow = Math.max(8, safeInputs.length + 7);
  const lastOutputRow = Math.max(8, safeOutputs.length + 7);

  // Cached aggregates matching formulas 100%
  const outputIssuedCount = safeOutputs.filter((r) => (r?.statusLabel || 'Đã xuất') === 'Đã xuất').length;
  const outputBeforeVatTotal = safeOutputs.reduce((s, r) => {
    const v = toTaxOptNum(r?.amountBeforeVat ?? r?.preTaxAmount);
    return s + (v !== null ? Math.round(v) : 0);
  }, 0);
  const outputVatTotal = safeOutputs.reduce((s, r) => {
    const b = toTaxOptNum(r?.amountBeforeVat ?? r?.preTaxAmount);
    const rt = normalizeTaxRateForXlsx(r?.vatRate);
    return s + (b !== null && rt !== null ? Math.round(b * rt) : 0);
  }, 0);

  const inputReceivedCount = safeInputs.filter((r) => {
    const lbl = r?.docStatusLabel || (String(r?.docStatus || '').toLowerCase() === 'received' ? 'Đã nhận' : 'Thiếu chứng từ');
    return lbl === 'Đã nhận';
  }).length;
  const inputMissingCount = safeInputs.filter((r) => {
    const lbl = r?.docStatusLabel || (String(r?.docStatus || '').toLowerCase() === 'received' ? 'Đã nhận' : 'Thiếu chứng từ');
    return lbl === 'Thiếu chứng từ';
  }).length;
  const inputBeforeVatTotal = safeInputs.reduce((s, r) => {
    const v = toTaxOptNum(r?.amountBeforeVat ?? r?.preTaxAmount);
    return s + (v !== null ? Math.round(v) : 0);
  }, 0);
  const inputVatTotal = safeInputs.reduce((s, r) => {
    const b = toTaxOptNum(r?.amountBeforeVat ?? r?.preTaxAmount);
    const rt = normalizeTaxRateForXlsx(r?.vatRate);
    return s + (b !== null && rt !== null ? Math.round(b * rt) : 0);
  }, 0);

  const unissuedSpecs = [
    { row: 13, status: 'Chờ tiếp nhận', label: 'Chờ tiếp nhận (có yêu cầu)', note: 'Chưa khóa sửa yêu cầu Sales', includeVatReq: true },
    { row: 14, status: 'Sales đã bổ sung', label: 'Sales đã bổ sung (có yêu cầu)', note: 'Sales đã cập nhật sau khi trả lại', includeVatReq: true },
    { row: 15, status: 'Đang xử lý', label: 'Đang xử lý (có yêu cầu)', note: 'Kế toán đã tiếp nhận', includeVatReq: true },
    { row: 16, status: 'Chờ Sales', label: 'Chờ Sales bổ sung', note: 'Đã trả lại yêu cầu cho Sales', includeVatReq: true },
    { row: 17, status: 'Chưa yêu cầu', label: 'Chưa yêu cầu VAT', note: 'Rà thông tin, không tự phát hành', includeVatReq: false }
  ];

  let totalUnissuedCount = 0;
  let totalUnissuedRecv = 0;
  let totalUnissuedVatReq = 0;

  const unissuedRowsXml = unissuedSpecs.map((spec) => {
    const isUnreq = spec.status === 'Chưa yêu cầu';
    const criteriaStr = isUnreq ? 'Chưa yêu cầu*' : spec.status;
    const matched = safeOrders.filter((o) => {
      if (o?.isOrderCancelled === true || String(o?.orderStatusLabelVi || '') === 'Đã hủy' || String(o?.orderStatus || '').toLowerCase() === 'cancelled') {
        return false;
      }
      const lbl = String(o?.vatStatusLabel || 'Chưa yêu cầu');
      return isUnreq ? lbl.startsWith('Chưa yêu cầu') : lbl === spec.status;
    });
    const cnt = matched.length;
    const recv = matched.reduce((s, o) => s + (toTaxOptNum(o?.totalReceivable) !== null ? Math.round(toTaxOptNum(o.totalReceivable)) : 0), 0);
    const vatReq = spec.includeVatReq
      ? matched.reduce((s, o) => s + (toTaxOptNum(o?.requestedInvoiceAmount) !== null ? Math.round(toTaxOptNum(o.requestedInvoiceAmount)) : 0), 0)
      : null;

    totalUnissuedCount += cnt;
    totalUnissuedRecv += recv;
    if (vatReq !== null) totalUnissuedVatReq += vatReq;

    const eCell = spec.includeVatReq
      ? buildTaxFormulaNumCell(
        `E${spec.row}`,
        `SUMIFS('Tình trạng đơn'!O4:O${lastOrderRow},'Tình trạng đơn'!N4:N${lastOrderRow},"${criteriaStr}",'Tình trạng đơn'!S4:S${lastOrderRow},"<>Đã hủy")`,
        vatReq,
        TAX_STYLE.NUM
      )
      : `<c r="E${spec.row}" s="${TAX_STYLE.NUM}"/>`;

    return `<row r="${spec.row}" ht="22" customHeight="1">`
      + buildTaxTextCell(`B${spec.row}`, spec.label, TAX_STYLE.TEXT)
      + buildTaxFormulaNumCell(`C${spec.row}`, `COUNTIFS('Tình trạng đơn'!N4:N${lastOrderRow},"${criteriaStr}",'Tình trạng đơn'!S4:S${lastOrderRow},"<>Đã hủy")`, cnt, TAX_STYLE.NUM)
      + buildTaxFormulaNumCell(`D${spec.row}`, `SUMIFS('Tình trạng đơn'!I4:I${lastOrderRow},'Tình trạng đơn'!N4:N${lastOrderRow},"${criteriaStr}",'Tình trạng đơn'!S4:S${lastOrderRow},"<>Đã hủy")`, recv, TAX_STYLE.NUM)
      + eCell
      + buildTaxTextCell(`F${spec.row}`, spec.note, TAX_STYLE.TEXT)
      + `</row>`;
  });

  const bannerText = periodLabel
    ? `Kỳ ${String(periodLabel).trim()} (VND) - Tổng hợp hóa đơn đầu ra, đầu vào và đơn chưa xuất VAT`
    : 'Tổng hợp hóa đơn đầu ra, đầu vào và đơn chưa xuất VAT (VND)';

  const xmlRows = [
    '<row r="1" ht="10" customHeight="1"/>',
    `<row r="2" ht="26" customHeight="1">${buildTaxTextCell('B2', 'TIMES TRAVEL - Báo cáo thuế theo kỳ', TAX_STYLE.TITLE)}</row>`,
    `<row r="3" ht="20" customHeight="1">${buildTaxTextCell('B3', 'Tổng hợp', TAX_STYLE.SUBTITLE)}</row>`,
    '<row r="4" ht="8" customHeight="1"/>',
    `<row r="5" ht="22" customHeight="1">`
      + buildTaxTextCell('B5', bannerText, TAX_STYLE.BANNER)
      + `<c r="C5" s="${TAX_STYLE.BANNER}"/><c r="D5" s="${TAX_STYLE.BANNER}"/><c r="E5" s="${TAX_STYLE.BANNER}"/><c r="F5" s="${TAX_STYLE.BANNER}"/>`
      + `</row>`,
    '<row r="6" ht="8" customHeight="1"/>',
    `<row r="7" ht="26" customHeight="1">`
      + buildTaxTextCell('B7', 'Tình trạng', TAX_STYLE.HEADER)
      + buildTaxTextCell('C7', 'Số hồ sơ', TAX_STYLE.HEADER)
      + buildTaxTextCell('D7', 'Giá trị trước VAT', TAX_STYLE.HEADER)
      + buildTaxTextCell('E7', 'Tiền VAT', TAX_STYLE.HEADER)
      + buildTaxTextCell('F7', 'Ghi chú', TAX_STYLE.HEADER)
      + `</row>`,
    `<row r="8" ht="22" customHeight="1">`
      + buildTaxTextCell('B8', 'Hóa đơn đầu ra đã xuất', TAX_STYLE.TEXT)
      + buildTaxFormulaNumCell('C8', `COUNTIFS('Đầu ra'!M8:M${lastOutputRow},"Đã xuất")`, outputIssuedCount, TAX_STYLE.NUM)
      + buildTaxFormulaNumCell('D8', `SUM('Đầu ra'!I8:I${lastOutputRow})`, outputBeforeVatTotal, TAX_STYLE.NUM)
      + buildTaxFormulaNumCell('E8', `SUM('Đầu ra'!K8:K${lastOutputRow})`, outputVatTotal, TAX_STYLE.NUM)
      + buildTaxTextCell('F8', 'Theo ngày hóa đơn phát hành', TAX_STYLE.TEXT)
      + `</row>`,
    `<row r="9" ht="22" customHeight="1">`
      + buildTaxTextCell('B9', 'Hóa đơn đầu vào đã nhận', TAX_STYLE.TEXT)
      + buildTaxFormulaNumCell('C9', `COUNTIFS('Đầu vào'!M8:M${lastInputRow},"Đã nhận")`, inputReceivedCount, TAX_STYLE.NUM)
      + buildTaxFormulaNumCell('D9', `SUM('Đầu vào'!I8:I${lastInputRow})`, inputBeforeVatTotal, TAX_STYLE.NUM)
      + buildTaxFormulaNumCell('E9', `SUM('Đầu vào'!K8:K${lastInputRow})`, inputVatTotal, TAX_STYLE.NUM)
      + buildTaxTextCell('F9', 'Theo chứng từ đã nhận', TAX_STYLE.TEXT)
      + `</row>`,
    `<row r="10" ht="22" customHeight="1">`
      + buildTaxTextCell('B10', 'Hóa đơn đầu vào thiếu chứng từ', TAX_STYLE.TEXT)
      + buildTaxFormulaNumCell('C10', `COUNTIFS('Đầu vào'!M8:M${lastInputRow},"Thiếu chứng từ")`, inputMissingCount, TAX_STYLE.NUM)
      + `<c r="D10" s="${TAX_STYLE.NUM}"/>`
      + `<c r="E10" s="${TAX_STYLE.NUM}"/>`
      + buildTaxTextCell('F10', 'Chưa có số liệu, không coi là 0', TAX_STYLE.TEXT)
      + `</row>`,
    '<row r="11" ht="10" customHeight="1"/>',
    `<row r="12" ht="26" customHeight="1">`
      + buildTaxTextCell('B12', 'Đơn chưa xuất', TAX_STYLE.HEADER)
      + buildTaxTextCell('C12', 'Số đơn', TAX_STYLE.HEADER)
      + buildTaxTextCell('D12', 'Tổng thu khách', TAX_STYLE.HEADER)
      + buildTaxTextCell('E12', 'Tiền yêu cầu VAT', TAX_STYLE.HEADER)
      + buildTaxTextCell('F12', 'Ghi chú', TAX_STYLE.HEADER)
      + `</row>`,
    ...unissuedRowsXml,
    `<row r="18" ht="24" customHeight="1">`
      + buildTaxTextCell('B18', 'Tổng đơn chưa xuất', TAX_STYLE.TOTAL_TEXT)
      + buildTaxFormulaNumCell('C18', 'SUM(C13:C17)', totalUnissuedCount, TAX_STYLE.TOTAL_NUM)
      + buildTaxFormulaNumCell('D18', 'SUM(D13:D17)', totalUnissuedRecv, TAX_STYLE.TOTAL_NUM)
      + buildTaxFormulaNumCell('E18', 'SUM(E13:E17)', totalUnissuedVatReq, TAX_STYLE.TOTAL_NUM)
      + buildTaxTextCell('F18', '', TAX_STYLE.TOTAL_TEXT)
      + `</row>`,
    '<row r="19" ht="10" customHeight="1"/>',
    `<row r="20" ht="20" customHeight="1">${buildTaxTextCell('B20', 'Lưu ý kỳ báo cáo', TAX_STYLE.SUBTITLE)}</row>`,
    `<row r="21" ht="20" customHeight="1">${buildTaxTextCell('B21', 'Chỉ giá trị hóa đơn và tổng thu khách phục vụ VAT. Không bao gồm NET, lợi nhuận, hoa hồng hay chi NCC nội bộ.', TAX_STYLE.NOTE_ITALIC)}</row>`
  ];

  const colsXml = [
    '<col min="1" max="1" width="3" customWidth="1"/>',
    '<col min="2" max="2" width="34" customWidth="1"/>',
    '<col min="3" max="3" width="14" customWidth="1"/>',
    '<col min="4" max="4" width="20" customWidth="1"/>',
    '<col min="5" max="5" width="20" customWidth="1"/>',
    '<col min="6" max="6" width="38" customWidth="1"/>'
  ].join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`
    + `<cols>${colsXml}</cols>`
    + `<sheetData>${xmlRows.join('')}</sheetData>`
    + `<mergeCells count="2"><mergeCell ref="B2:F2"/><mergeCell ref="B5:F5"/></mergeCells>`
    + buildLiteralCommaConditionalFormattingXml([
      { sqref: 'D8:F60', anchor: 'D8' }
    ])
    + `</worksheet>`;
}

function buildTaxWorkbookZip(sheetDefs) {
  const contentTypesOverrides = sheetDefs.map((_, i) =>
    `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  ).join('');

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
    + `<Default Extension="xml" ContentType="application/xml"/>`
    + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
    + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
    + contentTypesOverrides
    + `</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`
    + `</Relationships>`;

  const sheetsXml = sheetDefs.map((s, i) =>
    `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
  ).join('');

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `<sheets>${sheetsXml}</sheets>`
    + `</workbook>`;

  const wbRelsList = sheetDefs.map((_, i) =>
    `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
  ).join('');

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + wbRelsList
    + `<Relationship Id="rId${sheetDefs.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    + `</Relationships>`;

  const entries = [
    { name: '[Content_Types].xml', bytes: contentTypesXml },
    { name: '_rels/.rels', bytes: rootRelsXml },
    { name: 'xl/workbook.xml', bytes: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', bytes: workbookRelsXml },
    { name: 'xl/styles.xml', bytes: buildTaxStylesXml() }
  ];

  sheetDefs.forEach((s, i) => {
    entries.push({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      bytes: s.xml
    });
  });

  return buildZipStore(entries);
}

const VAT_DETAIL_13_HEADERS = Object.freeze([
  'STT',
  'Mã booking',
  'Tên công ty',
  'MST',
  'Địa chỉ',
  'Email nhận HĐĐT',
  'Nội dung HĐ',
  'Tiền trước thuế',
  'Thuế suất',
  'Tiền thuế VAT',
  'Tổng thanh toán',
  'Ký hiệu HĐ',
  'Số HĐ'
]);

const VAT_DETAIL_13_WIDTHS = Object.freeze([
  6, 18, 28, 16, 32, 24, 30, 16, 12, 16, 18, 14, 16
]);

function buildVatDetail13WorksheetXml(detailRows = [], { periodLabel = '' } = {}) {
  const safeRows = Array.isArray(detailRows) ? detailRows : [];
  const lastRow = Math.max(4, safeRows.length + 3);
  const bannerText = periodLabel
    ? `${formatTaxSubtitleBanner(periodLabel).split('·')[0].trim()} · Chi tiết xuất hóa đơn VAT`
    : 'Chi tiết xuất hóa đơn VAT (VND)';

  const xmlRows = [];
  xmlRows.push(`<row r="1" ht="26" customHeight="1">${buildTaxTextCell('A1', 'TIMES TRAVEL | CHI TIẾT XUẤT HÓA ĐƠN', TAX_STYLE.TITLE)}</row>`);
  xmlRows.push(`<row r="2" ht="20" customHeight="1">${buildTaxTextCell('A2', bannerText, TAX_STYLE.SUBTITLE_GREY)}</row>`);
  const hdrCells = VAT_DETAIL_13_HEADERS.map((hdr, idx) =>
    buildTaxTextCell(`${colIndexToLetter(idx)}3`, hdr, TAX_STYLE.HEADER)
  ).join('');
  xmlRows.push(`<row r="3" ht="30" customHeight="1">${hdrCells}</row>`);

  safeRows.forEach((rawRow, rIdx) => {
    const r = rawRow && typeof rawRow === 'object' ? rawRow : {};
    const rowNum = 4 + rIdx;
    const isZebra = rIdx % 2 === 1;
    const sText = isZebra ? TAX_STYLE.TEXT_ZEBRA : TAX_STYLE.TEXT;
    const sCenter = isZebra ? TAX_STYLE.CENTER_ZEBRA : TAX_STYLE.CENTER;
    const sNum = isZebra ? TAX_STYLE.NUM_ZEBRA : TAX_STYLE.NUM;
    const sNumBold = isZebra ? TAX_STYLE.NUM_BOLD_ZEBRA : TAX_STYLE.NUM_BOLD;
    const sTextAt = isZebra ? TAX_STYLE.TEXT_AT_ZEBRA : TAX_STYLE.TEXT_AT;

    const isIssuedDetail = String(r.status || r.vatStatus || '').trim().toLowerCase() === 'issued'
      || r.missingInvoiceNumber === true;
    const rawDetailInvNo = String(r.invoiceNumber || '').trim();
    const detailInvNo = rawDetailInvNo || (isIssuedDetail ? 'Chưa nhập số HĐ' : '');
    const detailInvStyle = !rawDetailInvNo && isIssuedDetail ? TAX_STYLE.BADGE_AMBER : sTextAt;

    const cells = [
      buildTaxNumCell(`A${rowNum}`, r.stt ?? (rIdx + 1), sCenter),
      buildTaxTextCell(`B${rowNum}`, r.orderCode || '', sText),
      buildTaxTextCell(`C${rowNum}`, r.companyName || r.buyerName || '', sText),
      buildTaxTextCell(`D${rowNum}`, r.taxCode || '', sTextAt),
      buildTaxTextCell(`E${rowNum}`, r.companyAddress || '', sText),
      buildTaxTextCell(`F${rowNum}`, r.receiverEmail || r.buyerEmail || '', sText),
      buildTaxTextCell(`G${rowNum}`, r.invoiceContent || r.description || '', sText),
      buildTaxNumCell(`H${rowNum}`, r.amountPreTax ?? r.amountBeforeVat ?? null, sNum),
      buildTaxNumCell(`I${rowNum}`, r.vatRatePct ?? null, sCenter),
      buildTaxNumCell(`J${rowNum}`, r.vatAmount ?? null, sNum),
      buildTaxNumCell(`K${rowNum}`, r.totalAmount ?? null, sNumBold),
      buildTaxTextCell(`L${rowNum}`, r.invoiceSymbol || '', sTextAt),
      buildTaxTextCell(`M${rowNum}`, detailInvNo, detailInvStyle)
    ].join('');
    xmlRows.push(`<row r="${rowNum}" ht="24" customHeight="1">${cells}</row>`);
  });

  const colsXml = VAT_DETAIL_13_WIDTHS.map((w, idx) =>
    `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`
  ).join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${colsXml}</cols>`
    + `<sheetData>${xmlRows.join('')}</sheetData>`
    + `<autoFilter ref="A3:M${lastRow}"/>`
    + `<mergeCells count="2"><mergeCell ref="A1:M1"/><mergeCell ref="A2:M2"/></mergeCells>`
    + buildLiteralCommaConditionalFormattingXml([
      { sqref: `J4:J${Math.max(lastRow + 50, 200)}`, anchor: 'J4' }
    ])
    + `</worksheet>`;
}

/**
 * Build 2-tab VAT Excel .xlsx Uint8Array (v6.11.68 Item 9):
 *   Sheet 1: Tình trạng đơn (exact 19 cols A:S matching 02-Excel-Tinh-trang-don-19-cot-CHOT.png)
 *   Sheet 2: CHI TIẾT XUẤT HÓA ĐƠN (exact 13 cols A:M, excluding unissued cancelled orders)
 */
export function buildVatExcel2TabsXlsx({
  periodLabel = '',
  orderStatusRows = [],
  detailRows = []
} = {}) {
  return buildTaxWorkbookZip([
    {
      name: 'Tình trạng đơn',
      xml: buildTaxTab1WorksheetXml(orderStatusRows, { periodLabel, subtitle: 'TÌNH TRẠNG ĐƠN', isFirstSheet: true })
    },
    {
      name: 'CHI TIẾT XUẤT HÓA ĐƠN',
      xml: buildVatDetail13WorksheetXml(detailRows, { periodLabel })
    }
  ]);
}

/**
 * Build 1-tab Tax Order Status .xlsx Uint8Array matching 02-Excel-Tinh-trang-don-19-cot-CHOT.png (A3:S3, 19 cols).
 */
export function buildTaxOrderStatus1TabXlsx({
  rows = [],
  periodLabel = '',
  sheetName = 'Tình trạng đơn'
} = {}) {
  const cleanName = sanitizeSheetName(sheetName || 'Tình trạng đơn', 1);
  return buildTaxWorkbookZip([
    {
      name: cleanName,
      xml: buildTaxTab1WorksheetXml(rows, { periodLabel, subtitle: cleanName, isFirstSheet: true })
    }
  ]);
}

/**
 * Build 4-tab Tax Report .xlsx Uint8Array:
 *   Tab 1: Tình trạng đơn (19 cols A:S) | Tab 2: Tổng hợp | Tab 3: Đầu vào | Tab 4: Đầu ra
 */
export function buildTaxReport4TabsXlsx({
  periodLabel = '',
  orderStatusRows = [],
  inputInvoiceRows = [],
  outputInvoiceRows = []
} = {}) {
  return buildTaxWorkbookZip([
    {
      name: 'Tình trạng đơn',
      xml: buildTaxTab1WorksheetXml(orderStatusRows, { periodLabel, subtitle: 'TÌNH TRẠNG ĐƠN', isFirstSheet: true })
    },
    {
      name: 'Tổng hợp',
      xml: buildTaxTab2SummaryWorksheetXml({ periodLabel, orderStatusRows, inputInvoiceRows, outputInvoiceRows })
    },
    {
      name: 'Đầu vào',
      xml: buildTaxTab3InputWorksheetXml(inputInvoiceRows, { periodLabel })
    },
    {
      name: 'Đầu ra',
      xml: buildTaxTab4OutputWorksheetXml(outputInvoiceRows, { periodLabel })
    }
  ]);
}

/* ============================================================================
 * v6.11.65 (Item #6 — Lan Anh 7-Group Unified Summary Report Excel Builder)
 * Supports:
 *   - 7 canonical groups (I..VII) + sub-items x 5 unit columns (VP Phú Thọ, VP Đà Nẵng, VP Hà Nội, Trụ sở, Tổng cộng)
 *   - Modes: 'actual' (1 col/unit), 'projected' (1 col/unit), 'compare' (2 adjacent cols 'Dự kiến' | 'Thực tế' per unit)
 *   - null/missing cells rendered as '—' (NEVER coerced to 0); numeric cells formatted with [$-409]#,##0;-[$-409]#,##0;0
 * ============================================================================ */

const UNIFIED_SUMMARY_DEFAULT_UNITS = Object.freeze([
  Object.freeze({ key: 'VPPT', label: 'VP Phú Thọ' }),
  Object.freeze({ key: 'VPDN', label: 'VP Đà Nẵng' }),
  Object.freeze({ key: 'VPHN', label: 'VP Hà Nội' }),
  Object.freeze({ key: 'HQ', label: 'Trụ sở' }),
  Object.freeze({ key: 'TOTAL', label: 'Tổng cộng' })
]);

const UNIFIED_SUMMARY_DEFAULT_GROUPS = Object.freeze([
  Object.freeze({
    id: 'GROUP_I_REVENUE',
    roman: 'I',
    key: 'revenue',
    label: 'I. Thu',
    unit: 'VND',
    subItems: Object.freeze([
      Object.freeze({ key: 'booking_received', label: 'Thu booking' }),
      Object.freeze({ key: 'office_income', label: 'Thu văn phòng' }),
      Object.freeze({ key: 'other_income', label: 'Thu khác' })
    ])
  }),
  Object.freeze({
    id: 'GROUP_II_COSTS',
    roman: 'II',
    key: 'costs',
    label: 'II. Chi phí',
    unit: 'VND',
    subItems: Object.freeze([
      Object.freeze({ key: 'paid', label: 'Đã chi' }),
      Object.freeze({ key: 'remaining_payable', label: 'Còn phải chi' })
    ])
  }),
  Object.freeze({
    id: 'GROUP_III_BOOKING_PROFIT',
    roman: 'III',
    key: 'booking_profit',
    label: 'III. Lợi nhuận booking',
    unit: 'VND',
    subItems: Object.freeze([
      Object.freeze({ key: 'prior_period_booking_profit', label: 'Lợi nhuận booking kỳ trước' }),
      Object.freeze({ key: 'profit_after_cost_before_other', label: 'Lợi nhuận sau chi phí (trước chi phí khác)' })
    ])
  }),
  Object.freeze({
    id: 'GROUP_IV_REMAINING_RECEIVABLE',
    roman: 'IV',
    key: 'remaining_receivable',
    label: 'IV. Còn phải thu',
    unit: 'VND',
    subItems: Object.freeze([])
  }),
  Object.freeze({
    id: 'GROUP_V_TOTAL_ORDERS',
    roman: 'V',
    key: 'total_orders',
    label: 'V. Tổng số đơn trong kỳ',
    unit: 'COUNT',
    subItems: Object.freeze([])
  }),
  Object.freeze({
    id: 'GROUP_VI_OTHER_COSTS',
    roman: 'VI',
    key: 'other_costs',
    label: 'VI. Chi phí khác',
    unit: 'VND',
    subItems: Object.freeze([])
  }),
  Object.freeze({
    id: 'GROUP_VII_COMPANY_NET_PL',
    roman: 'VII',
    key: 'company_net_profit_loss',
    label: 'VII. Lỗ / Lãi công ty',
    unit: 'VND',
    subItems: Object.freeze([])
  })
]);

function pickUnifiedUnitValue(entry, unitKey, bucketName = '') {
  if (!entry || typeof entry !== 'object') return null;
  const aliases = (unitKey === 'VPDN' || unitKey === 'VPĐN') ? ['VPDN', 'VPĐN'] : [unitKey];
  const readFromMap = (obj) => {
    if (!obj || typeof obj !== 'object') return undefined;
    for (const k of aliases) {
      if (Object.prototype.hasOwnProperty.call(obj, k)) return obj[k];
    }
    return undefined;
  };

  if (bucketName) {
    const fromBucket = readFromMap(entry[bucketName]);
    if (fromBucket !== undefined) return fromBucket;
    const fromValues = readFromMap(entry.values);
    if (fromValues && typeof fromValues === 'object' && Object.prototype.hasOwnProperty.call(fromValues, bucketName)) {
      return fromValues[bucketName];
    }
    const fromCompare = readFromMap(entry.compare);
    if (fromCompare && typeof fromCompare === 'object' && Object.prototype.hasOwnProperty.call(fromCompare, bucketName)) {
      return fromCompare[bucketName];
    }
    return null;
  }

  const fromValues = readFromMap(entry.values);
  if (fromValues !== undefined) {
    if (fromValues && typeof fromValues === 'object') {
      return fromValues.actual ?? fromValues.projected ?? fromValues.value ?? null;
    }
    return fromValues;
  }
  const direct = readFromMap(entry);
  if (direct !== undefined) return direct;
  return null;
}

function hasExplicitUnifiedBucket(entry, unitKey, bucketName) {
  if (!entry || typeof entry !== 'object' || !bucketName) return false;
  if (entry[bucketName] && typeof entry[bucketName] === 'object') return true;
  const aliases = (unitKey === 'VPDN' || unitKey === 'VPĐN') ? ['VPDN', 'VPĐN'] : [unitKey];
  if (entry.values && typeof entry.values === 'object') {
    for (const k of aliases) {
      const v = entry.values[k];
      if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, bucketName)) return true;
    }
  }
  if (entry.compare && typeof entry.compare === 'object') {
    for (const k of aliases) {
      const v = entry.compare[k];
      if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, bucketName)) return true;
    }
  }
  return false;
}

function resolveUnifiedSubList(groupObj) {
  if (!groupObj || typeof groupObj !== 'object') return [];
  const hasSubRows = Array.isArray(groupObj.subRows) && groupObj.subRows.length > 0;
  const hasSubItems = Array.isArray(groupObj.subItems) && groupObj.subItems.length > 0;
  if (hasSubRows) {
    if (!hasSubItems) return groupObj.subRows;
    const itemByKey = new Map();
    for (const it of groupObj.subItems) {
      if (it && it.key) itemByKey.set(it.key, it);
    }
    return groupObj.subRows.map((sr, idx) => {
      const base = (sr && sr.key && itemByKey.get(sr.key)) || groupObj.subItems[idx] || {};
      return { ...base, ...(sr || {}) };
    });
  }
  if (hasSubItems) return groupObj.subItems;
  if (Array.isArray(groupObj.children) && groupObj.children.length > 0) return groupObj.children;
  if (Array.isArray(groupObj.rows) && groupObj.rows.length > 0) return groupObj.rows;
  return [];
}

function buildUnifiedSummaryCellXml(ref, rawVal, { numStyle, nullStyle }) {
  if (rawVal === null || rawVal === undefined || rawVal === '') {
    return buildTaxTextCell(ref, '\u2014', nullStyle);
  }
  const num = coerceAccountingNumberCell(rawVal);
  if (num === null) {
    return buildTaxTextCell(ref, '\u2014', nullStyle);
  }
  return `<c r="${ref}" s="${resolveTaxCommaStyle(numStyle, num)}"><v>${num}</v></c>`;
}

function normalizeUnifiedSummaryRows(reportData = {}, mode = 'actual') {
  const rd = reportData && typeof reportData === 'object' ? reportData : {};

  if (Array.isArray(rd.rows) && rd.rows.length > 0 && !Array.isArray(rd.groups)) {
    return rd.rows.map((r, idx) => ({
      key: r?.key || `row_${idx}`,
      label: String(r?.label || r?.name || ''),
      isGroup: r?.isGroup === true || r?.level === 0 || /^[IVX]+\.\s/.test(String(r?.label || '')),
      isNetPl: r?.key === 'company_net_profit_loss' || r?.id === 'GROUP_VII_COMPANY_NET_PL' || /^VII\./.test(String(r?.label || '')),
      entry: r || {},
      projEntry: null,
      actEntry: null
    }));
  }

  const inputGroups = Array.isArray(rd.groups) && rd.groups.length > 0
    ? rd.groups
    : UNIFIED_SUMMARY_DEFAULT_GROUPS;
  const projGroups = Array.isArray(rd.projected?.groups) ? rd.projected.groups : null;
  const actGroups = Array.isArray(rd.actual?.groups) ? rd.actual.groups : null;
  const byGroup = rd.byGroup && typeof rd.byGroup === 'object' ? rd.byGroup : null;

  const findMatchingGroup = (list, g, idx) => {
    if (!Array.isArray(list)) return null;
    return list.find((x) => (g.id && x?.id === g.id) || (g.key && x?.key === g.key)) || list[idx] || null;
  };
  const findMatchingSub = (groupObj, sub, sIdx) => {
    const subs = resolveUnifiedSubList(groupObj);
    if (!subs.length) return null;
    return subs.find((x) => (sub?.key && x?.key === sub.key) || (sub?.id && x?.id === sub.id)) || subs[sIdx] || null;
  };

  const flatRows = [];
  inputGroups.forEach((g, gIdx) => {
    const resolvedEntry = g?.values || g?.actual || g?.projected
      ? g
      : ((byGroup && (byGroup[g.key] || byGroup[g.id])) || g || {});
    const pGroup = findMatchingGroup(projGroups, g, gIdx);
    const aGroup = findMatchingGroup(actGroups, g, gIdx);
    const isNetPl = g?.key === 'company_net_profit_loss' || g?.id === 'GROUP_VII_COMPANY_NET_PL' || g?.roman === 'VII';
    const isCostsGroup = g?.key === 'costs' || g?.id === 'GROUP_II_COSTS' || g?.roman === 'II';
    const rawGroupLabel = String(g?.label || '').trim();
    const displayGroupLabel = isCostsGroup && rawGroupLabel === 'II. Chi phí'
      ? 'II. Chi phí (tổng gồm chưa chi)'
      : rawGroupLabel;

    flatRows.push({
      key: g?.key || g?.id || `group_${gIdx}`,
      label: displayGroupLabel,
      isGroup: true,
      isNetPl,
      entry: resolvedEntry,
      projEntry: pGroup,
      actEntry: aGroup
    });

    const subList = resolveUnifiedSubList(resolvedEntry);

    subList.forEach((sub, sIdx) => {
      flatRows.push({
        key: sub?.key || `sub_${gIdx}_${sIdx}`,
        label: `   ${String(sub?.label || sub?.name || '')}`,
        isGroup: false,
        isNetPl: false,
        entry: sub || {},
        projEntry: findMatchingSub(pGroup, sub, sIdx),
        actEntry: findMatchingSub(aGroup, sub, sIdx)
      });
    });
  });

  return flatRows;
}

/**
 * Build Lan Anh 7-Group Unified Summary Report .xlsx Uint8Array (Item #6).
 * @param {object} reportData
 * @param {object} opts { mode?: 'actual' | 'projected' | 'compare', periodLabel?: string, sheetName?: string, unitColumns?: Array }
 * @returns {Uint8Array}
 */
export function buildUnifiedSummaryReportXlsx(reportData = {}, opts = {}) {
  const rd = reportData && typeof reportData === 'object' ? reportData : {};
  const rawMode = String(opts?.mode || rd.mode || rd.viewMode || 'actual').trim().toLowerCase();
  const mode = (rawMode === 'compare' || rawMode === 'projected') ? rawMode : 'actual';
  const isCompare = mode === 'compare';

  const rawUnits = Array.isArray(opts?.unitColumns) && opts.unitColumns.length
    ? opts.unitColumns
    : (Array.isArray(rd.unitColumns) && rd.unitColumns.length ? rd.unitColumns : UNIFIED_SUMMARY_DEFAULT_UNITS);
  const unitColumns = rawUnits.map((u) => ({
    key: String(u?.key || u?.code || '').trim().toUpperCase(),
    label: String(u?.label || u?.key || '').trim()
  }));

  const periodLabel = String(opts?.periodLabel || rd.periodLabel || rd.ym || '').trim();
  const modeLabelVi = mode === 'compare'
    ? 'So sánh Dự kiến & Thực tế'
    : (mode === 'projected' ? 'Dự kiến (Booking trong kỳ)' : 'Thực tế (Dòng tiền đã đối soát)');
  const sheetName = sanitizeSheetName(opts?.sheetName || rd.sheetName || 'Báo cáo tổng hợp', 1);

  const flatRows = normalizeUnifiedSummaryRows(rd, mode);

  // Column B = Chỉ tiêu; Columns C.. = unitColumns (1 col each for actual/projected, 2 cols each for compare)
  const dataColCount = unitColumns.length * (isCompare ? 2 : 1);
  const lastColIdx = 1 + dataColCount; // 0-based index of last column (A=0, B=1, C=2...)
  const lastColLetter = colIndexToLetter(lastColIdx);

  const bannerText = periodLabel
    ? (/^(?:Kỳ|Tháng|Quý|Năm)\b/i.test(periodLabel)
      ? `${periodLabel} (VND) - ${modeLabelVi}`
      : `Kỳ ${periodLabel} (VND) - ${modeLabelVi}`)
    : `Báo cáo tổng hợp 7 nhóm (VND) - ${modeLabelVi}`;

  const xmlRows = [];
  const merges = [];
  xmlRows.push('<row r="1" ht="10" customHeight="1"/>');
  xmlRows.push(`<row r="2" ht="26" customHeight="1">${buildTaxTextCell('B2', 'TIMES TRAVEL - Báo cáo tổng hợp (7 nhóm)', TAX_STYLE.TITLE)}</row>`);
  xmlRows.push(`<row r="3" ht="20" customHeight="1">${buildTaxTextCell('B3', modeLabelVi, TAX_STYLE.SUBTITLE)}</row>`);
  xmlRows.push('<row r="4" ht="8" customHeight="1"/>');
  xmlRows.push(
    `<row r="5" ht="22" customHeight="1">`
    + buildTaxTextCell('B5', bannerText, TAX_STYLE.BANNER)
    + Array.from({ length: dataColCount }, (_, idx) => `<c r="${colIndexToLetter(idx + 2)}5" s="${TAX_STYLE.BANNER}"/>`).join('')
    + `</row>`
  );
  xmlRows.push('<row r="6" ht="8" customHeight="1"/>');
  merges.push(`B2:${lastColLetter}2`, `B5:${lastColLetter}5`);

  let dataStartRow = 8;
  if (isCompare) {
    // 2-tier header: Row 7 = Chỉ tiêu + 5 merged unit headers; Row 8 = Dự kiến | Thực tế per unit
    const row7Cells = [buildTaxTextCell('B7', 'Chỉ tiêu', TAX_STYLE.HEADER)];
    const row8Cells = [`<c r="B8" s="${TAX_STYLE.HEADER}"/>`];
    merges.push('B7:B8');
    unitColumns.forEach((u, uIdx) => {
      const cProjIdx = 2 + uIdx * 2;
      const cActIdx = cProjIdx + 1;
      const projCol = colIndexToLetter(cProjIdx);
      const actCol = colIndexToLetter(cActIdx);
      row7Cells.push(
        buildTaxTextCell(`${projCol}7`, u.label, TAX_STYLE.HEADER),
        `<c r="${actCol}7" s="${TAX_STYLE.HEADER}"/>`
      );
      merges.push(`${projCol}7:${actCol}7`);
      row8Cells.push(
        buildTaxTextCell(`${projCol}8`, 'Dự kiến', TAX_STYLE.HEADER),
        buildTaxTextCell(`${actCol}8`, 'Thực tế', TAX_STYLE.HEADER)
      );
    });
    xmlRows.push(`<row r="7" ht="24" customHeight="1">${row7Cells.join('')}</row>`);
    xmlRows.push(`<row r="8" ht="22" customHeight="1">${row8Cells.join('')}</row>`);
    dataStartRow = 9;
  } else {
    const row7Cells = [buildTaxTextCell('B7', 'Chỉ tiêu', TAX_STYLE.HEADER)];
    unitColumns.forEach((u, uIdx) => {
      const colLtr = colIndexToLetter(2 + uIdx);
      row7Cells.push(buildTaxTextCell(`${colLtr}7`, u.label, TAX_STYLE.HEADER));
    });
    xmlRows.push(`<row r="7" ht="28" customHeight="1">${row7Cells.join('')}</row>`);
    dataStartRow = 8;
  }

  flatRows.forEach((rowDef, rIdx) => {
    const rowNum = dataStartRow + rIdx;
    const isNetPl = rowDef.isNetPl === true;
    const isGroup = rowDef.isGroup === true;
    const labelStyle = isNetPl
      ? TAX_STYLE.TOTAL_TEXT
      : (isGroup ? TAX_STYLE.GROUP_TEXT : (rIdx % 2 === 0 ? TAX_STYLE.TEXT : TAX_STYLE.TEXT_ZEBRA));
    const numStyle = isNetPl
      ? TAX_STYLE.TOTAL_NUM
      : (isGroup ? TAX_STYLE.GROUP_NUM : (rIdx % 2 === 0 ? TAX_STYLE.NUM : TAX_STYLE.NUM_ZEBRA));
    const nullStyle = isNetPl
      ? TAX_STYLE.TOTAL_CENTER
      : (isGroup ? TAX_STYLE.GROUP_CENTER : (rIdx % 2 === 0 ? TAX_STYLE.CENTER : TAX_STYLE.CENTER_ZEBRA));

    const cells = [buildTaxTextCell(`B${rowNum}`, rowDef.label, labelStyle)];

    if (isCompare) {
      unitColumns.forEach((u, uIdx) => {
        const projCol = colIndexToLetter(2 + uIdx * 2);
        const actCol = colIndexToLetter(2 + uIdx * 2 + 1);
        const projVal = rowDef.projEntry
          ? pickUnifiedUnitValue(rowDef.projEntry, u.key, '')
          : pickUnifiedUnitValue(rowDef.entry, u.key, 'projected');
        const actVal = rowDef.actEntry
          ? pickUnifiedUnitValue(rowDef.actEntry, u.key, '')
          : pickUnifiedUnitValue(rowDef.entry, u.key, 'actual');
        cells.push(
          buildUnifiedSummaryCellXml(`${projCol}${rowNum}`, projVal, { numStyle, nullStyle }),
          buildUnifiedSummaryCellXml(`${actCol}${rowNum}`, actVal, { numStyle, nullStyle })
        );
      });
    } else {
      unitColumns.forEach((u, uIdx) => {
        const colLtr = colIndexToLetter(2 + uIdx);
        let rawVal = pickUnifiedUnitValue(rowDef.entry, u.key, mode);
        if (rawVal === null && !hasExplicitUnifiedBucket(rowDef.entry, u.key, mode)) {
          rawVal = pickUnifiedUnitValue(rowDef.entry, u.key, '');
        }
        if (rawVal === null && mode === 'projected' && rowDef.projEntry) {
          rawVal = pickUnifiedUnitValue(rowDef.projEntry, u.key, '');
        }
        if (rawVal === null && mode === 'actual' && rowDef.actEntry) {
          rawVal = pickUnifiedUnitValue(rowDef.actEntry, u.key, '');
        }
        cells.push(buildUnifiedSummaryCellXml(`${colLtr}${rowNum}`, rawVal, { numStyle, nullStyle }));
      });
    }

    xmlRows.push(`<row r="${rowNum}" ht="${isGroup ? 24 : 21}" customHeight="1">${cells.join('')}</row>`);
  });

  const noteRowNum = dataStartRow + flatRows.length + 1;
  xmlRows.push(`<row r="${noteRowNum - 1}" ht="10" customHeight="1"/>`);
  xmlRows.push(
    `<row r="${noteRowNum}" ht="20" customHeight="1">`
    + buildTaxTextCell(`B${noteRowNum}`, 'Ghi chú: Ô hiển thị "\u2014" nghĩa là chưa có số liệu (null), không tự chuyển thành 0. Dòng II. Chi phí gồm Đã chi + Còn phải chi.', TAX_STYLE.NOTE_ITALIC)
    + `</row>`
  );

  const colsXmlParts = [
    '<col min="1" max="1" width="3" customWidth="1"/>',
    '<col min="2" max="2" width="42" customWidth="1"/>'
  ];
  for (let i = 0; i < dataColCount; i += 1) {
    colsXmlParts.push(`<col min="${3 + i}" max="${3 + i}" width="${isCompare ? 16 : 18}" customWidth="1"/>`);
  }

  const freezeY = isCompare ? 8 : 7;
  const mergeXml = `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`;

  const unifiedCfEndRow = dataStartRow + flatRows.length + 20;
  const unifiedCfXml = buildLiteralCommaConditionalFormattingXml([
    { sqref: `C${dataStartRow}:${lastColLetter}${unifiedCfEndRow}`, anchor: `C${dataStartRow}` }
  ]);

  const wsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="${freezeY}" topLeftCell="A${freezeY + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${colsXmlParts.join('')}</cols>`
    + `<sheetData>${xmlRows.join('')}</sheetData>`
    + mergeXml
    + unifiedCfXml
    + `</worksheet>`;

  return buildTaxWorkbookZip([{ name: sheetName, xml: wsXml }]);
}
