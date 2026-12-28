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

function buildNetV4NumericOrEmptyCell(ref, rawVal, styleIdx) {
  const num = toOptionalVndInt(rawVal);
  if (num !== null) {
    return `<c r="${ref}" s="${styleIdx}"><v>${num}</v></c>`;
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

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + sheetViewsXml
    + `<cols>${colsXml}</cols>`
    + `<sheetData>${xmlRows.join('')}</sheetData>`
    + mergeCellsXml
    + `</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0"/></numFmts>`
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
    + `<cellXfs count="11">`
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
    + `</cellXfs></styleSheet>`;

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
