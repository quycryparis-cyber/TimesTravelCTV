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

function buildWorksheetXml(columns, rows, summaryTopRow = null, { freezeRows = null, isFirstSheet = true } = {}) {
  const xmlRows = [];
  let nextRowNum = 1;

  // Optional Row 1: Summary top row (supports plain numbers, strings, OR { formula: 'SUM(...)', value } for Kiều Giang 23-col Row 1)
  if (summaryTopRow && typeof summaryTopRow === 'object') {
    const sumCells = columns.map((col, cIdx) => {
      const ref = `${colIndexToLetter(cIdx)}${nextRowNum}`;
      const rawVal = summaryTopRow[col.key];
      if (rawVal && typeof rawVal === 'object' && typeof rawVal.formula === 'string' && /^SUM\([A-Z]+\d+:[A-Z]+\d+\)$/i.test(rawVal.formula.trim())) {
        const safeF = xmlEscape(rawVal.formula.trim().toUpperCase());
        const cached = Number.isFinite(Number(rawVal.value)) ? `<v>${Number(rawVal.value)}</v>` : '';
        return `<c r="${ref}" s="7"><f>${safeF}</f>${cached}</c>`;
      }
      if (col.type === 'number' && rawVal !== null && rawVal !== undefined && rawVal !== '' && Number.isFinite(Number(rawVal))) {
        return `<c r="${ref}" s="7"><v>${Number(rawVal)}</v></c>`;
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

  // Data rows (bordered cells; #,##0 numbers; dd/mm/yyyy dates; wrapText for multiline/wrap columns)
  rows.forEach((row, rIdx) => {
    const rowNum = nextRowNum + rIdx;
    const cells = columns.map((col, cIdx) => {
      const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
      const rawVal = row && typeof row === 'object' ? row[col.key] : '';
      if (col.type === 'number' && rawVal !== null && rawVal !== undefined && rawVal !== '' && Number.isFinite(Number(rawVal))) {
        return `<c r="${ref}" s="2"><v>${Number(rawVal)}</v></c>`;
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
    + `<numFmts count="2">`
    + `<numFmt numFmtId="164" formatCode="#,##0"/>`
    + `<numFmt numFmtId="165" formatCode="dd/mm/yyyy"/>`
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
    + `<cellXfs count="8">`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
    + `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>`
    + `<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>`
    + `<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>`
    + `<xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>`
    + `</cellXfs></styleSheet>`;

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
      const n = Number(r?.[col.key]);
      return acc + (Number.isFinite(n) ? n : 0);
    }, 0);
    summary[col.key] = { formula: `SUM(${letter}3:${letter}${lastRow})`, value: Math.round(sumVal) };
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
