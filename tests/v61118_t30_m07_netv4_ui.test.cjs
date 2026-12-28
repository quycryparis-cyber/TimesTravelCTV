'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const zlib = require('node:zlib');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;

async function waitFor(fn, { timeout = 2500, step = 15, label = 'condition' } = {}) {
  const start = Date.now();
  for (;;) {
    let val;
    try { val = fn(); } catch (_) { val = false; }
    if (val) return val;
    if (Date.now() - start > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

function withDom(fn, width = 1366) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 768 });
    const keys = [
      'window', 'document', 'Event', 'Node', 'HTMLElement',
      'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage', 'Blob'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    const prevCreateObjectUrl = URL.createObjectURL;
    const prevRevokeObjectUrl = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:mock-xlsx';
    URL.revokeObjectURL = () => {};
    try {
      await fn(win, win.document);
    } finally {
      URL.createObjectURL = prevCreateObjectUrl;
      URL.revokeObjectURL = prevRevokeObjectUrl;
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

/**
 * Helper: Build a real DEFLATE-compressed (method 8) ZIP archive for testing Excel/Sheets exports.
 */
function buildDeflateZip(entries) {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf) => {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) crc = crcTable[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  };
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const rawBuf = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data || ''), 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034B50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0x0800, 6);
    lfh.writeUInt16LE(8, 8); // DEFLATE
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(lfh, 30);
    localParts.push(lfh, compBuf);

    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014B50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(8, 10); // DEFLATE
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);
    nameBuf.copy(cdh, 46);
    centralParts.push(cdh);

    offset += lfh.length + compBuf.length;
  }
  const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054B50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function makeNineHotelRowsFixture() {
  return [
    {
      supplierCode: 'KS0001',
      productId: 'HD2027_DLX_DBL',
      rateLineId: 'RL_01',
      productLabel: 'HĐ 2027 · Deluxe Double',
      periodObjectLabel: '01/01–31/03/2027 · Thấp điểm\n2 NL · Ngày thường · Nội địa · Phòng/đêm',
      ctvPriceVnd: 2200000,
      netPriceVnd: 1850000,
      note: '',
      variantLabel: '2 NL',
      marketCondition: 'Thấp điểm · Ngày thường · Nội địa',
      netValidFrom: '2027-01-01',
      netValidTo: '2027-03-31',
      unit: 'Phòng/đêm',
      currency: 'VND',
      baselineNetVnd: 1850000,
      rowVersion: 1
    },
    {
      supplierCode: 'KS0001',
      productId: 'HD2027_DLX_DBL',
      rateLineId: 'RL_02',
      productLabel: 'HĐ 2027 · Deluxe Double',
      periodObjectLabel: '01/01–31/03/2027 · Thấp điểm\n2 NL · Cuối tuần · Nội địa · Phòng/đêm',
      ctvPriceVnd: 2700000,
      netPriceVnd: 2400000,
      note: '',
      variantLabel: '2 NL',
      marketCondition: 'Thấp điểm · Cuối tuần · Nội địa',
      netValidFrom: '2027-01-01',
      netValidTo: '2027-03-31',
      unit: 'Phòng/đêm',
      currency: 'VND',
      baselineNetVnd: 2400000,
      rowVersion: 1
    },
    {
      supplierCode: 'KS0001',
      productId: 'HD2027_DLX_DBL',
      rateLineId: 'RL_03',
      productLabel: 'HĐ 2027 · Deluxe Double',
      periodObjectLabel: '01/06–31/08/2027 · Cao điểm\n2 NL · Ngày thường · Nội địa · Phòng/đêm',
      ctvPriceVnd: 3000000,
      netPriceVnd: 2600000,
      note: '',
      variantLabel: '2 NL',
      marketCondition: 'Cao điểm · Ngày thường · Nội địa',
      netValidFrom: '2027-06-01',
      netValidTo: '2027-08-31',
      unit: 'Phòng/đêm',
      currency: 'VND',
      baselineNetVnd: 2600000,
      rowVersion: 1
    },
    {
      supplierCode: 'KS0001',
      productId: 'HD2027_DLX_DBL',
      rateLineId: 'RL_04',
      productLabel: 'HĐ 2027 · Deluxe Double',
      periodObjectLabel: '01/06–31/08/2027 · Cao điểm\n2 NL · Cuối tuần · Nội địa · Phòng/đêm',
      ctvPriceVnd: 3500000,
      netPriceVnd: 3100000,
      note: '',
      variantLabel: '2 NL',
      marketCondition: 'Cao điểm · Cuối tuần · Nội địa',
      netValidFrom: '2027-06-01',
      netValidTo: '2027-08-31',
      unit: 'Phòng/đêm',
      currency: 'VND',
      baselineNetVnd: 3100000,
      rowVersion: 1
    },
    {
      supplierCode: 'KS0001',
      productId: 'HD2027_DLX_TWN',
      rateLineId: 'RL_05',
      productLabel: 'HĐ 2027 · Deluxe Twin',
      periodObjectLabel: '01/01–31/03/2027 · Thấp điểm\n2 NL · Ngày thường · Nội địa · Phòng/đêm',
      ctvPriceVnd: 2300000,
      netPriceVnd: 2000000,
      note: '',
      variantLabel: '2 NL',
      marketCondition: 'Thấp điểm · Ngày thường · Nội địa',
      netValidFrom: '2027-01-01',
      netValidTo: '2027-03-31',
      unit: 'Phòng/đêm',
      currency: 'VND',
      baselineNetVnd: 2000000,
      rowVersion: 1
    },
    {
      supplierCode: 'KS0001',
      productId: 'HD2027_SUITE',
      rateLineId: 'RL_06',
      productLabel: 'HĐ 2027 · Suite',
      periodObjectLabel: '01/01–31/03/2027 · Thấp điểm\n2 NL · Ngày thường · Nội địa · Phòng/đêm',
      ctvPriceVnd: 3900000,
      netPriceVnd: 3500000,
      note: '',
      variantLabel: '2 NL',
      marketCondition: 'Thấp điểm · Ngày thường · Nội địa',
      netValidFrom: '2027-01-01',
      netValidTo: '2027-03-31',
      unit: 'Phòng/đêm',
      currency: 'VND',
      baselineNetVnd: 3500000,
      rowVersion: 1
    },
    {
      supplierCode: 'KS0001',
      productId: 'HD2027_SUITE',
      rateLineId: 'RL_07',
      productLabel: 'HĐ 2027 · Suite',
      periodObjectLabel: '07/02–10/02/2027\n2 NL · Nội địa · Lễ Tết · Phòng/đêm',
      ctvPriceVnd: 5100000,
      netPriceVnd: null,
      note: 'Chờ NCC xác nhận',
      variantLabel: '2 NL',
      marketCondition: 'Lễ Tết · Nội địa',
      netValidFrom: '2027-02-07',
      netValidTo: '2027-02-10',
      unit: 'Phòng/đêm',
      currency: 'VND',
      baselineNetVnd: null,
      rowVersion: 1
    },
    {
      supplierCode: 'KS0001',
      productId: 'SC_EXTRA_BED',
      rateLineId: 'RL_08',
      productLabel: 'Phụ thu · Giường phụ',
      periodObjectLabel: '01/01–31/03/2027\nNL · Nội địa · Giường/đêm',
      ctvPriceVnd: 900000,
      netPriceVnd: 800000,
      note: 'Gồm ăn sáng (mẫu)',
      variantLabel: 'NL',
      marketCondition: 'Nội địa',
      netValidFrom: '2027-01-01',
      netValidTo: '2027-03-31',
      unit: 'Giường/đêm',
      currency: 'VND',
      baselineNetVnd: 800000,
      rowVersion: 1
    },
    {
      supplierCode: 'KS0001',
      productId: 'SC_CHILD_BF',
      rateLineId: 'RL_09',
      productLabel: 'Phụ thu · Bữa sáng trẻ em',
      periodObjectLabel: '01/01–31/03/2027\n6–<12 tuổi · Trẻ/đêm',
      ctvPriceVnd: 400000,
      netPriceVnd: 400000,
      note: '=SUM(1+1) Không cộng lãi TE',
      variantLabel: '6–<12 tuổi',
      marketCondition: 'Nội địa',
      netValidFrom: '2027-01-01',
      netValidTo: '2027-03-31',
      unit: 'Trẻ/đêm',
      currency: 'VND',
      baselineNetVnd: 400000,
      rowVersion: 2
    }
  ];
}

/* ==================== TEST 1: OpsXlsxBuilder NET V4 Round-Trip (STORE + DEFLATE + Ignore VI_DU_*) ==================== */

test('T30-M07 [1/5] OpsXlsxBuilder NET_IMPORT_V4 round-trip: NHAP_NET, B2/C3/R3, hidden G:R, 9 hotel rows, OWASP guard, DEFLATE & ignore VI_DU_VE/VI_DU_KS', async () => {
  const xlsxMod = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');
  const {
    buildNetV4WorkbookXlsx,
    parseNetV4WorkbookXlsx,
    buildNetV4ExportFilename,
    NET_IMPORT_V4_SCHEMA,
    NET_IMPORT_V4_SHEET_NAME
  } = xlsxMod;

  assert.equal(buildNetV4ExportFilename('KKDAY', 2027), 'KKDAY_NhapNET_2027.xlsx');
  assert.equal(buildNetV4ExportFilename('Khách sạn Mẫu Đà Nẵng', 2027), 'Khach_san_Mau_Da_Nang_NhapNET_2027.xlsx');

  const hotelRows = makeNineHotelRowsFixture();
  const bytes = buildNetV4WorkbookXlsx({
    supplierName: 'Khách sạn Mẫu',
    supplierCode: 'KS0001',
    commonSource: 'Hợp đồng mẫu 2027',
    exportToken: 'EXP_KS0001_2027_TOK',
    rows: hotelRows
  });

  assert.ok(bytes instanceof Uint8Array && bytes.length > 500);
  // PKZIP magic PK\x03\x04
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4B);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);

  // Verify raw XML contains frozenRows=6, mergeCells B2:F2 / C3:F3 / B5:F5, hidden G:R (min="7" max="18")
  const rawAscii = Buffer.from(bytes).toString('utf8');
  assert.ok(rawAscii.includes('ySplit="6"'), 'Must freeze top 6 rows');
  assert.ok(rawAscii.includes('<mergeCell ref="B2:F2"/>'));
  assert.ok(rawAscii.includes('<mergeCell ref="C3:F3"/>'));
  assert.ok(rawAscii.includes('<mergeCell ref="B5:F5"/>'));
  assert.ok(rawAscii.includes('min="7" max="18" width="16" hidden="1"'), 'Cols G:R must be hidden in OpenXML');

  // Round-trip parse
  const parsed = await parseNetV4WorkbookXlsx(bytes);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.sheetName, NET_IMPORT_V4_SHEET_NAME);
  assert.deepEqual(parsed.sheetNames, ['NHAP_NET']);
  assert.equal(parsed.title, 'NHẬP NET – KHÁCH SẠN MẪU');
  assert.equal(parsed.commonSource, 'Hợp đồng mẫu 2027');
  assert.equal(parsed.schemaMarker, NET_IMPORT_V4_SCHEMA);
  assert.equal(parsed.exportToken, 'EXP_KS0001_2027_TOK');
  assert.deepEqual(parsed.hiddenColumns, ['G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R']);
  assert.equal(parsed.rows.length, 9, 'Must preserve all 9 hotel rows (seasons/weekday-weekend/Tet/surcharges)');

  assert.equal(parsed.rows[0].rowNumber, 7);
  assert.equal(parsed.rows[0].ctvPriceVnd, 2200000);
  assert.equal(parsed.rows[0].netPriceVnd, 1850000);
  assert.equal(parsed.rows[0].rateLineId, 'RL_01');
  assert.equal(parsed.rows[3].ctvPriceVnd, 3500000);
  assert.equal(parsed.rows[3].netPriceVnd, 3100000);
  // Row 7 (index 6): Suite Tet has blank NET & note preserved
  assert.equal(parsed.rows[6].ctvPriceVnd, 5100000);
  assert.equal(parsed.rows[6].netPriceVnd, null);
  assert.equal(parsed.rows[6].note, 'Chờ NCC xác nhận');
  // Row 9 (index 8): OWASP formula injection neutralized with leading apostrophe
  assert.equal(parsed.rows[8].note.startsWith("'="), true, 'Formula-like note must be OWASP-neutralized');

  // DEFLATE-compressed multi-sheet .xlsx with sharedStrings + VI_DU_VE + VI_DU_KS (MUST ignore example tabs!)
  const deflateXlsx = buildDeflateZip([
    {
      name: 'xl/workbook.xml',
      data: '<?xml version="1.0" encoding="UTF-8"?>'
        + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        + '<sheets>'
        + '<sheet name="VI_DU_VE" sheetId="1" r:id="rId1"/>'
        + '<sheet name="NHAP_NET" sheetId="2" r:id="rId2"/>'
        + '<sheet name="VI_DU_KS" sheetId="3" r:id="rId3"/>'
        + '</sheets></workbook>'
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: '<?xml version="1.0" encoding="UTF-8"?>'
        + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>'
        + '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>'
        + '</Relationships>'
    },
    {
      name: 'xl/sharedStrings.xml',
      data: '<?xml version="1.0" encoding="UTF-8"?>'
        + '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + '<si><t>NHẬP NET – KKDAY</t></si>'
        + '<si><t>Báo giá KKDAY 2027</t></si>'
        + '<si><t>NET_IMPORT_V4</t></si>'
        + '<si><t>VinWonders Phú Quốc</t></si>'
        + '<si><t>01/01–31/03/2027 · &gt;= 140cm</t></si>'
        + '<si><t>KKDAY</t></si>'
        + '<si><t>VW_ADULT</t></si>'
        + '<si><t>TOK_DEFLATE</t></si>'
        + '</sst>'
    },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: '<worksheet><sheetData><row r="7"><c r="B7" t="inlineStr"><is><t>FAKE_VI_DU_VE</t></is></c><c r="E7"><v>999999</v></c></row></sheetData></worksheet>'
    },
    {
      name: 'xl/worksheets/sheet2.xml',
      data: '<?xml version="1.0" encoding="UTF-8"?>'
        + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + '<cols><col min="7" max="18" hidden="1"/></cols>'
        + '<sheetData>'
        + '<row r="2"><c r="B2" t="s"><v>0</v></c></row>'
        + '<row r="3"><c r="C3" t="s"><v>1</v></c><c r="R3" t="s"><v>2</v></c></row>'
        + '<row r="7"><c r="B7" t="s"><v>3</v></c><c r="C7" t="s"><v>4</v></c><c r="D7"><v>850000</v></c><c r="E7"><v>720000</v></c><c r="G7" t="s"><v>5</v></c><c r="I7" t="s"><v>6</v></c><c r="R7" t="s"><v>7</v></c></row>'
        + '</sheetData></worksheet>'
    },
    {
      name: 'xl/worksheets/sheet3.xml',
      data: '<worksheet><sheetData><row r="7"><c r="B7" t="inlineStr"><is><t>FAKE_VI_DU_KS</t></is></c><c r="E7"><v>888888</v></c></row></sheetData></worksheet>'
    }
  ]);

  const parsedDeflate = await parseNetV4WorkbookXlsx(deflateXlsx);
  assert.equal(parsedDeflate.ok, true);
  assert.equal(parsedDeflate.sheetName, 'NHAP_NET');
  assert.deepEqual(parsedDeflate.ignoredTabs, ['VI_DU_VE', 'VI_DU_KS']);
  assert.equal(parsedDeflate.schemaMarker, 'NET_IMPORT_V4');
  assert.equal(parsedDeflate.commonSource, 'Báo giá KKDAY 2027');
  assert.equal(parsedDeflate.rows.length, 1, 'Must ONLY read NHAP_NET and ignore VI_DU_VE / VI_DU_KS');
  assert.equal(parsedDeflate.rows[0].productLabel, 'VinWonders Phú Quốc');
  assert.equal(parsedDeflate.rows[0].periodObjectLabel, '01/01–31/03/2027 · >= 140cm');
  assert.equal(parsedDeflate.rows[0].ctvPriceVnd, 850000);
  assert.equal(parsedDeflate.rows[0].netPriceVnd, 720000);
  assert.equal(parsedDeflate.rows[0].rateLineId, 'VW_ADULT');
  assert.equal(parsedDeflate.rows[0].exportToken, 'TOK_DEFLATE');
});

/* ==================== TEST 2: Tab Giá & NET 5 Columns (NET-01) + Strict RBAC + Tingee Hide ==================== */

test('T30-M07 [2/5] Tab Giá & NET (NET-01): RBAC Founder/SP(K+AX) visible vs Sales/CTV/KTTT/KT thuế/Tingee hidden, 5 cols inline edit -> Preview -> Save', withDom(async (win, doc) => {
  const supMod = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const { renderOpsSuppliersView, canAccessSupplierNetV4Ui, isPaymentServiceOnlySupplierUi } = supMod;

  // 1) Pure RBAC matrix verification
  assert.equal(canAccessSupplierNetV4Ui({ isSuperAdmin: true, staffRole: 'founder' }), true);
  assert.equal(canAccessSupplierNetV4Ui({ staffRole: 'product', permissions: { grp_K: true, col_AX: true } }), true);
  assert.equal(canAccessSupplierNetV4Ui({ staffRole: 'product', isProduct: true }), false, 'Product without K+AX must NOT auto-get NET access');
  assert.equal(canAccessSupplierNetV4Ui({ staffRole: 'product', permissions: { grp_K: true, col_BR: true } }), false, 'K+BR without AX must NOT get NET access');
  assert.equal(canAccessSupplierNetV4Ui({ staffRole: 'product', permissions: { grp_K: false, col_AX: true } }), false, 'AX without K must NOT get NET access');
  assert.equal(canAccessSupplierNetV4Ui({ staffRole: 'sales' }), false);
  assert.equal(canAccessSupplierNetV4Ui({ isCtv: true, role: 'ctv' }), false);
  assert.equal(canAccessSupplierNetV4Ui({ staffRole: 'accountant_payment', isPaymentAccountant: true }), false);
  assert.equal(canAccessSupplierNetV4Ui({ staffRole: 'accountant_tax', isTaxAccountant: true }), false);
  assert.equal(canAccessSupplierNetV4Ui({ isSuperAdmin: true, pilotPersonaActive: 'sales' }), false);

  assert.equal(isPaymentServiceOnlySupplierUi({ supplierCode: 'TINGEE', name: 'Tingee QR', isPaymentServiceOnly: true }), true);
  assert.equal(isPaymentServiceOnlySupplierUi({ supplierCode: 'KKDAY', name: 'KKDAY', serviceType: 'ticket' }), false);

  const suppliersFixture = [
    { supplierCode: 'VE0001', shortSupplierCode: 'VE001', name: 'KKDAY', serviceType: 'ticket', region: 'Toàn quốc', bookingEmail: 'ops@kkday.com', emailVerified: true },
    { supplierCode: 'TINGEE', shortSupplierCode: 'TINGEE', name: 'Tingee · Thanh toán QR & Top-up', serviceType: 'other', supplierType: 'payment_service', isPaymentServiceOnly: true }
  ];

  const netRowsFixture = [
    {
      rateLineId: 'KK_VW_NL',
      productId: 'VW_PQ',
      supplierCode: 'VE0001',
      productTitle: 'VinWonders mẫu',
      productSub: 'Vé vào cửa',
      periodTitle: '01/01 – 31/03/2027',
      periodSub: '>= 140cm · Nội địa · Vé',
      netValidFrom: '2027-01-01',
      netValidTo: '2027-03-31',
      ctvPriceVnd: 850000,
      netPriceVnd: null,
      note: '',
      rowVersion: 1
    },
    {
      rateLineId: 'KK_VW_TE',
      productId: 'VW_PQ',
      supplierCode: 'VE0001',
      productTitle: 'VinWonders mẫu',
      productSub: 'Vé vào cửa',
      periodTitle: '01/01 – 31/03/2027',
      periodSub: '100–<140cm · Nội địa · Vé',
      netValidFrom: '2027-01-01',
      netValidTo: '2027-03-31',
      ctvPriceVnd: 650000,
      netPriceVnd: 570000,
      note: 'Giá cũ',
      rowVersion: 2
    },
    {
      rateLineId: 'KK_SW_NL',
      productId: 'SW_BN',
      supplierCode: 'VE0001',
      productTitle: 'Sun World mẫu',
      productSub: 'Cáp treo khứ hồi',
      periodTitle: '01/01 – 31/03/2027',
      periodSub: 'NL · Nội địa · Vé',
      netValidFrom: '2027-01-01',
      netValidTo: '2027-03-31',
      ctvPriceVnd: 900000,
      netPriceVnd: null,
      note: '',
      rowVersion: 1
    }
  ];

  const calls = [];
  const makeClient = () => ({
    async listSuppliers() {
      return { ok: true, suppliers: suppliersFixture, totalFacilities: 2, codedCount: 2, missingBookingEmailCount: 1 };
    },
    async listSupplierProducts() {
      return { ok: true, products: [] };
    },
    async listSupplierNetV4(payload) {
      calls.push({ fn: 'listSupplierNetV4', payload });
      return { ok: true, rows: netRowsFixture.map((r) => ({ ...r })), commonSource: '', exportToken: 'EXP_KK_01' };
    },
    async exportSupplierNetV4Payload(payload) {
      calls.push({ fn: 'exportSupplierNetV4Payload', payload });
      return { ok: true, supplierName: 'KKDAY', periodYear: 2027, exportToken: 'EXP_KK_01', rows: netRowsFixture };
    },
    async saveSupplierNetV4Direct(payload) {
      calls.push({ fn: 'saveSupplierNetV4Direct', payload });
      return { ok: true, updatedCount: payload.changes.length };
    }
  });

  // 2) Sales / KTTT / KT thuế MUST NOT see Tab Giá & NET
  for (const deniedActor of [
    { staffRole: 'sales' },
    { staffRole: 'accountant_payment', isPaymentAccountant: true },
    { staffRole: 'accountant_tax', isTaxAccountant: true },
    { isCtv: true, role: 'ctv' }
  ]) {
    const h = doc.createElement('div');
    doc.body.appendChild(h);
    const handle = await renderOpsSuppliersView(h, { doc, actor: deniedActor, client: makeClient(), onToast() {} });
    h.querySelector('.tt-sup-table-wrap tr[data-short-code="VE001"] .tt-sup-name-btn').click();
    const modal = await waitFor(() => doc.querySelector('[data-sup-detail-modal-v2="true"]'), { label: 'denied detail modal' });
    assert.equal(modal.querySelector('[data-sup-detail-tab="net_v4"]'), null, `Role ${deniedActor.staffRole || deniedActor.role} MUST NOT see Tab Giá & NET`);
    handle.destroy();
    h.remove();
  }

  // 3) Founder opening Tingee MUST NOT see Tab Giá & NET
  {
    const h = doc.createElement('div');
    doc.body.appendChild(h);
    const handle = await renderOpsSuppliersView(h, { doc, actor: { isSuperAdmin: true, staffRole: 'founder' }, client: makeClient(), onToast() {} });
    h.querySelector('.tt-sup-table-wrap tr[data-short-code="TINGEE"] .tt-sup-name-btn').click();
    const modal = await waitFor(() => doc.querySelector('[data-sup-detail-modal-v2="true"]'), { label: 'tingee detail modal' });
    assert.equal(modal.querySelector('[data-sup-detail-tab="net_v4"]'), null, 'Tingee MUST hide Tab Giá & NET even for Founder');
    handle.destroy();
    h.remove();
  }

  // 4) Product (K + AX) opening KKDAY -> sees Tab Giá & NET, 5 cols, inline edit -> Preview -> Save
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { staffRole: 'product', permissions: { grp_K: true, col_AX: true } },
    client: makeClient(),
    onToast() {}
  });

  host.querySelector('.tt-sup-table-wrap tr[data-short-code="VE001"] .tt-sup-name-btn').click();
  const modal = await waitFor(() => doc.querySelector('[data-sup-detail-modal-v2="true"]'), { label: 'KKDAY detail modal' });
  const netTabBtn = modal.querySelector('[data-sup-detail-tab="net_v4"]');
  assert.ok(netTabBtn, 'Product (K+AX) MUST see Tab Giá & NET');
  netTabBtn.click();

  const table = await waitFor(() => modal.querySelector('[data-netv4-table="true"]'), { label: 'NET-01 5-col table' });

  // Verify strictly 5 column headers
  const ths = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(ths, ['Sản phẩm / Loại vé', 'Kỳ giá / Đối tượng', 'Giá CTV', 'NET (VND)', 'Ghi chú']);

  // Verify NO "Sửa" button per row and NO "NET cũ"/"NET mới" column in main table
  const bodyBtns = Array.from(table.querySelectorAll('tbody button'));
  assert.equal(bodyBtns.length, 0, 'Main NET-01 table must have ZERO per-row Edit buttons');
  assert.equal(ths.some((h) => /NET cũ|NET mới/i.test(h)), false);

  // Verify 3 action buttons & count
  assert.ok(modal.querySelector('[data-netv4-action="export-excel"]'));
  assert.ok(modal.querySelector('[data-netv4-action="open-import-modal"]'));
  assert.ok(modal.querySelector('[data-netv4-action="focus-direct-input"]'));
  assert.equal(modal.querySelector('[data-netv4-count="true"]').textContent.trim(), '3 dòng');

  // Set common source & edit 2 NET inputs inline directly
  const srcInp = modal.querySelector('[data-netv4-field="commonSource"]');
  srcInp.value = 'Báo giá NCC mẫu';
  srcInp.dispatchEvent(new win.Event('input', { bubbles: true }));

  const net1 = modal.querySelector('[data-netv4-input="net"][data-netv4-row-id="KK_VW_NL"]');
  assert.equal(net1.placeholder, 'Chờ NET');
  net1.value = '720000';
  net1.dispatchEvent(new win.Event('input', { bubbles: true }));

  const net2 = modal.querySelector('[data-netv4-input="net"][data-netv4-row-id="KK_VW_TE"]');
  net2.value = '550000';
  net2.dispatchEvent(new win.Event('input', { bubbles: true }));

  // Footer summary reflects 2 changed + 1 waiting
  assert.equal(modal.querySelector('[data-netv4-summary="true"]').textContent.trim(), '2 dòng có thay đổi · 1 dòng giữ Chờ NET');

  // Export button calls exportSupplierNetV4Payload
  modal.querySelector('[data-netv4-action="export-excel"]').click();
  await waitFor(() => calls.some((c) => c.fn === 'exportSupplierNetV4Payload'), { label: 'exportSupplierNetV4Payload call' });

  // Click Xem trước lưu -> shows old -> new NET -> Xác nhận lưu
  const pvBtn = modal.querySelector('[data-netv4-action="preview-save"]');
  assert.equal(pvBtn.disabled, false);
  pvBtn.click();

  const pvCard = await waitFor(() => modal.querySelector('[data-netv4-direct-preview="true"]'), { label: 'direct save preview' });
  assert.ok(pvCard.textContent.includes('Chờ NET -> 720.000'));
  assert.ok(pvCard.textContent.includes('570.000 -> 550.000'));

  const confirmSaveBtn = pvCard.querySelector('[data-netv4-action="confirm-save-direct"]');
  assert.equal(confirmSaveBtn.disabled, false);
  confirmSaveBtn.click();

  await waitFor(() => calls.some((c) => c.fn === 'saveSupplierNetV4Direct'), { label: 'saveSupplierNetV4Direct call' });
  const saveCall = calls.find((c) => c.fn === 'saveSupplierNetV4Direct');
  assert.equal(saveCall.payload.supplierCode, 'VE0001');
  assert.equal(saveCall.payload.commonSource, 'Báo giá NCC mẫu');
  assert.equal(saveCall.payload.changes.length, 2);
  assert.equal(saveCall.payload.changes[0].netPriceVnd, 720000);
  assert.equal(saveCall.payload.changes[1].netPriceVnd, 550000);

  handle.destroy();
}));

/* ==================== TEST 3: Modal Nhập giá NET từ Excel (NET-02) Error Lock & Valid Commit ==================== */

test('T30-M07 [3/5] Modal Import Excel (NET-02): 3 steps, 4 count cards, 3-col table, hard-locked commit on error/CTV modified, valid commit succeeds', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const { buildNetV4WorkbookXlsx } = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');

  const sampleBytes = buildNetV4WorkbookXlsx({
    supplierName: 'KKDAY',
    supplierCode: 'VE0001',
    commonSource: 'Báo giá KKDAY 2027',
    exportToken: 'EXP_KK_99',
    rows: [
      { rateLineId: 'RL1', productLabel: 'Vé vào cửa', periodObjectLabel: '>= 140cm', ctvPriceVnd: 850000, netPriceVnd: 720000, baselineNetVnd: null },
      { rateLineId: 'RL2', productLabel: 'Vé vào cửa', periodObjectLabel: '100-<140cm', ctvPriceVnd: 650000, netPriceVnd: 550000, baselineNetVnd: 570000 },
      { rateLineId: 'RL3', productLabel: 'Cáp treo', periodObjectLabel: 'NL', ctvPriceVnd: 900000, netPriceVnd: null, baselineNetVnd: null }
    ]
  });

  let previewMode = 'with_error';
  const calls = [];
  const client = {
    async listSuppliers() {
      return {
        ok: true,
        suppliers: [{ supplierCode: 'VE0001', shortSupplierCode: 'VE001', name: 'KKDAY', serviceType: 'ticket', bookingEmail: 'ops@kkday.com', emailVerified: true }]
      };
    },
    async listSupplierProducts() { return { ok: true, products: [] }; },
    async listSupplierNetV4() { return { ok: true, rows: [], exportToken: 'EXP_KK_99' }; },
    async previewSupplierNetV4Import(payload) {
      calls.push({ fn: 'previewSupplierNetV4Import', payload });
      if (previewMode === 'with_error') {
        return {
          ok: true,
          totalReadCount: 4,
          validCount: 2,
          skippedBlankCount: 1,
          errorCount: 1,
          ctvModifiedCount: 0,
          canCommit: false,
          rows: [
            { rowNumber: 7, productObjectDisplay: 'Dòng 7 · Vé vào cửa · >=140cm', netChangeDisplay: 'Chờ NET -> 720.000', resultLabel: 'Hợp lệ', status: 'valid' },
            { rowNumber: 8, productObjectDisplay: 'Dòng 8 · Vé vào cửa · 100-<140cm', netChangeDisplay: '570.000 -> 550.000', resultLabel: 'Hợp lệ', status: 'valid' },
            { rowNumber: 9, productObjectDisplay: 'Dòng 9 · Cáp treo · NL', netChangeDisplay: '—', resultLabel: 'Bỏ qua: NET trống', status: 'skipped_blank' },
            { rowNumber: 10, productObjectDisplay: 'Dòng 10 · Mã dòng giá không khớp', netChangeDisplay: '650.000', resultLabel: 'Lỗi: kiểm lại mã', status: 'error' }
          ]
        };
      }
      if (previewMode === 'ctv_modified') {
        return {
          ok: true,
          totalReadCount: 3,
          validCount: 2,
          skippedBlankCount: 0,
          errorCount: 0,
          ctvModifiedCount: 1,
          canCommit: false,
          rows: [
            { rowNumber: 7, productObjectDisplay: 'Dòng 7 · Vé vào cửa · >=140cm', netChangeDisplay: 'Chờ NET -> 720.000', resultLabel: 'Lỗi: Giá CTV bị sửa', status: 'ctv_modified' }
          ]
        };
      }
      return {
        ok: true,
        previewToken: 'PV_CLEAN_01',
        totalReadCount: 3,
        validCount: 2,
        skippedBlankCount: 1,
        errorCount: 0,
        ctvModifiedCount: 0,
        canCommit: true,
        rows: [
          { rowNumber: 7, productObjectDisplay: 'Dòng 7 · Vé vào cửa · >=140cm', netChangeDisplay: 'Chờ NET -> 720.000', resultLabel: 'Hợp lệ', status: 'valid' },
          { rowNumber: 8, productObjectDisplay: 'Dòng 8 · Vé vào cửa · 100-<140cm', netChangeDisplay: '570.000 -> 550.000', resultLabel: 'Hợp lệ', status: 'valid' },
          { rowNumber: 9, productObjectDisplay: 'Dòng 9 · Cáp treo · NL', netChangeDisplay: '—', resultLabel: 'Bỏ qua: NET trống', status: 'skipped_blank' }
        ]
      };
    },
    async commitSupplierNetV4Import(payload) {
      calls.push({ fn: 'commitSupplierNetV4Import', payload });
      return { ok: true, updatedCount: 2 };
    }
  };

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { isSuperAdmin: true, staffRole: 'founder' },
    client,
    onToast() {}
  });

  host.querySelector('.tt-sup-table-wrap tr[data-short-code="VE001"] .tt-sup-name-btn').click();
  const detailModal = await waitFor(() => doc.querySelector('[data-sup-detail-modal-v2="true"]'), { label: 'detail modal' });
  detailModal.querySelector('[data-sup-detail-tab="net_v4"]').click();
  const openImpBtn = await waitFor(() => detailModal.querySelector('[data-netv4-action="open-import-modal"]'), { label: 'Nhập Excel btn' });
  openImpBtn.click();

  const impModal = await waitFor(() => doc.querySelector('[data-netv4-import-modal="true"]'), { label: 'Import Excel modal' });
  const steps = Array.from(impModal.querySelectorAll('[data-netv4-step]')).map((s) => s.textContent.trim());
  assert.deepEqual(steps, ['1Chọn file', '2Kiểm tra dữ liệu', '3Xác nhận nhập']);

  const triggerUpload = (fileName) => {
    const fileInput = impModal.querySelector('[data-netv4-import-file="true"]');
    const mockFile = {
      name: fileName,
      async arrayBuffer() {
        return sampleBytes.buffer.slice(sampleBytes.byteOffset, sampleBytes.byteOffset + sampleBytes.byteLength);
      }
    };
    Object.defineProperty(fileInput, 'files', { value: [mockFile], configurable: true });
    fileInput.dispatchEvent(new win.Event('change', { bubbles: true }));
  };

  // Case A: errorCount = 1 -> commit button HARD-DISABLED + error bar + Tải báo lỗi
  triggerUpload('KKDAY_NhapNET_2027_loi.xlsx');
  await waitFor(() => impModal.querySelector('[data-netv4-import-cards="true"]'), { label: 'Step 2 cards' });

  assert.equal(impModal.querySelector('[data-netv4-stat="valid"]').textContent.includes('2'), true);
  assert.equal(impModal.querySelector('[data-netv4-stat="skipped"]').textContent.includes('1'), true);
  assert.equal(impModal.querySelector('[data-netv4-stat="error"]').textContent.includes('1'), true);
  assert.equal(impModal.querySelector('[data-netv4-stat="ctv-modified"]').textContent.includes('0'), true);

  const impCols = Array.from(impModal.querySelectorAll('[data-netv4-import-table="true"] thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(impCols, ['Sản phẩm / Đối tượng', 'NET thay đổi (VND)', 'Kết quả']);

  assert.ok(impModal.querySelector('[data-netv4-import-error-bar="true"]'), 'Must render red error bar');
  assert.ok(impModal.querySelector('[data-netv4-import-action="download-errors"]'), 'Must render Tải báo lỗi button');
  assert.ok(impModal.querySelector('[data-netv4-import-action="choose-other"]'), 'Must render Chọn file khác button');
  const commitBtnErr = impModal.querySelector('[data-netv4-import-action="commit"]');
  assert.equal(commitBtnErr.disabled, true, 'Commit button MUST be disabled when errorCount > 0');

  // Case B: ctvModifiedCount = 1 -> commit button HARD-DISABLED
  previewMode = 'ctv_modified';
  impModal.querySelector('[data-netv4-import-action="choose-other"]').click();
  await waitFor(() => impModal.querySelector('[data-netv4-import-file="true"]'), { label: 'back to Step 1' });
  triggerUpload('KKDAY_NhapNET_2027_ctvmod.xlsx');
  await waitFor(() => impModal.querySelector('[data-netv4-stat="ctv-modified"]'), { label: 'Step 2 ctv-modified' });
  assert.equal(impModal.querySelector('[data-netv4-stat="ctv-modified"]').textContent.includes('1'), true);
  assert.equal(impModal.querySelector('[data-netv4-import-action="commit"]').disabled, true, 'Commit button MUST be disabled when ctvModifiedCount > 0');

  // Case C: 100% valid -> commit button ENABLED -> calls commitSupplierNetV4Import -> Step 3
  previewMode = 'clean';
  impModal.querySelector('[data-netv4-import-action="choose-other"]').click();
  await waitFor(() => impModal.querySelector('[data-netv4-import-file="true"]'), { label: 'back to Step 1 clean' });
  triggerUpload('KKDAY_NhapNET_2027_clean.xlsx');
  await waitFor(() => impModal.querySelector('[data-netv4-import-action="commit"]'), { label: 'Step 2 clean' });

  assert.equal(impModal.querySelector('[data-netv4-import-error-bar="true"]'), null, 'No error bar on clean file');
  const commitBtnClean = impModal.querySelector('[data-netv4-import-action="commit"]');
  assert.equal(commitBtnClean.disabled, false, 'Commit button MUST be enabled when 0 errors & validCount > 0');
  commitBtnClean.click();

  await waitFor(() => impModal.querySelector('[data-netv4-import-done="true"]'), { label: 'Step 3 done' });
  const commitCall = calls.find((c) => c.fn === 'commitSupplierNetV4Import');
  assert.ok(commitCall);
  assert.equal(commitCall.payload.supplierCode, 'VE0001');
  assert.equal(commitCall.payload.previewToken, 'PV_CLEAN_01');
  assert.equal(commitCall.payload.rows.length, 3);

  handle.destroy();
}));

/* ==================== TEST 4: M06 Audit (3+3 Groups & 333 vs 335), 7 NCC Vé Preview & Form 3 Checkboxes ==================== */

test('T30-M07 [4/5] Tab Chưa làm giá (M06) separates 3 pricing + 3 email groups & 333 vs 335 non-summing note; 7 NCC Vé dryRun preview; Edit form 3 checkboxes', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const suppliersFixture = [
    {
      supplierCode: 'KS0001',
      shortSupplierCode: 'KS001',
      name: 'Resort A',
      serviceType: 'hotel',
      region: 'Đà Nẵng',
      bookingEmail: 'rsvn@resorta.vn',
      emailVerified: true,
      priceSheetStatus: 'HAS_PRICE_SHEET',
      fundGroups: ['commit'],
      hasCommit: true
    },
    {
      supplierCode: 'KS0002',
      shortSupplierCode: 'KS002',
      name: 'Resort B Hết Hạn',
      serviceType: 'hotel',
      region: 'Phú Quốc',
      bookingEmail: 'pending@resortb.vn',
      emailVerified: false,
      priceSheetStatus: 'PRICE_EXPIRED'
    },
    {
      supplierCode: 'KS0003',
      shortSupplierCode: 'KS003',
      name: 'Resort C Chưa Giá',
      serviceType: 'hotel',
      region: 'Nha Trang',
      bookingEmail: '',
      priceSheetStatus: 'NOT_PRICED_YET'
    }
  ];

  const calls = [];
  const client = {
    async listSuppliers() {
      return { ok: true, suppliers: suppliersFixture, totalFacilities: 3, codedCount: 3, missingBookingEmailCount: 1 };
    },
    async getSupplierPricingEmailAudit() {
      calls.push({ fn: 'getSupplierPricingEmailAudit' });
      return {
        ok: true,
        pricing: {
          evaluatedHotelCount: 320,
          activePriceCount: 280,
          missingPriceCount: 18,
          expiredPriceCount: 12,
          pendingTechMappingCount: 10,
          buckets: {
            missing_price: [{ supplierCode: 'KS0003', name: 'Resort C Chưa Giá', serviceType: 'hotel', detail: 'Chưa có bảng giá trong danh mục.' }],
            expired_price: [{ supplierCode: 'KS0002', name: 'Resort B Hết Hạn', serviceType: 'hotel', detail: 'Tất cả chương trình đã hết hạn.' }],
            pending_tech_mapping: [{ supplierCode: 'KS0099', name: 'Resort Tech Pending', serviceType: 'hotel', detail: 'Chưa ghép productId / facilityId.' }]
          }
        },
        email: {
          totalEvaluatedCount: 335,
          missingToCount: 45,
          unverifiedToCount: 30,
          verifiedToCount: 260,
          missingTo: [{ supplierCode: 'KS0003', name: 'Resort C Chưa Giá', serviceType: 'hotel' }],
          unverifiedTo: [{ supplierCode: 'KS0002', name: 'Resort B Hết Hạn', bookingEmail: 'pending@resortb.vn', serviceType: 'hotel' }],
          verifiedTo: [{ supplierCode: 'KS0001', name: 'Resort A', bookingEmail: 'rsvn@resorta.vn', serviceType: 'hotel' }]
        },
        scopeExplanation: {
          ctvCatalogScope: 333,
          realSupplierScope: 335,
          pendingNewServiceSuppliersCount: 7,
          doNotSumScopes: true,
          explanationVi: 'Danh mục Cổng CTV (333 thẻ KS) và Danh mục NCC thật (335 hồ sơ NCC thật, chưa tính 7 NCC vé mới nếu chưa cấp ID Live) là 2 nguồn độc lập — tuyệt đối không cộng dồn 333 + 335.'
        }
      };
    },
    async previewServiceSuppliersSync(payload) {
      calls.push({ fn: 'previewServiceSuppliersSync', payload });
      return {
        ok: true,
        dryRun: true,
        pendingApproveList: [
          { supplierName: 'KKDAY', serviceType: 'ticket', approvalStatus: 'Chờ Founder duyệt', bookingEmail: 'ops@kkday.com' },
          { supplierName: 'Sun World', serviceType: 'ticket', approvalStatus: 'Chờ Founder duyệt', bookingEmail: 'booking@sunworld.vn' }
        ],
        emailUpdatesToWeb: [],
        emailUnmatchedList: []
      };
    },
    async syncServiceSuppliersTwoWay(payload) {
      calls.push({ fn: 'syncServiceSuppliersTwoWay', payload });
      return { ok: true };
    },
    async updateSupplier(code, patch) {
      calls.push({ fn: 'updateSupplier', code, patch });
      return { ok: true };
    }
  };

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { isSuperAdmin: true, staffRole: 'founder' },
    client,
    onToast() {}
  });

  // 1) Switch to Tab "Chưa làm giá" -> M06 Audit (3 pricing + 3 email + 333 vs 335 note)
  host.querySelector('[data-sup-mode="unpriced"]').click();
  await waitFor(() => calls.some((c) => c.fn === 'getSupplierPricingEmailAudit'), { label: 'M06 audit call' });
  const auditBox = await waitFor(() => host.querySelector('[data-m06-audit-summary="true"]'), { label: 'M06 audit UI' });

  const pMissing = auditBox.querySelector('[data-m06-pricing-group="missing_price"]');
  const pExpired = auditBox.querySelector('[data-m06-pricing-group="expired_price"]');
  const pTech = auditBox.querySelector('[data-m06-pricing-group="pending_tech_mapping"]');
  assert.ok(pMissing.textContent.includes('Chưa có giá') && pMissing.textContent.includes('18'));
  assert.ok(pExpired.textContent.includes('Hết hiệu lực') && pExpired.textContent.includes('12'));
  assert.ok(pTech.textContent.includes('Chờ kỹ thuật / nguồn lỗi') && pTech.textContent.includes('10'));

  const eMissing = auditBox.querySelector('[data-m06-email-group="missing_to"]');
  const eUnver = auditBox.querySelector('[data-m06-email-group="unverified_to"]');
  const eVer = auditBox.querySelector('[data-m06-email-group="verified_to"]');
  assert.ok(eMissing.textContent.includes('Thiếu email To thật') && eMissing.textContent.includes('45'));
  assert.ok(eUnver.textContent.includes('Email To chưa xác minh') && eUnver.textContent.includes('30'));
  assert.ok(eVer.textContent.includes('Email To đã xác minh') && eVer.textContent.includes('260'));

  const scopeNote = auditBox.querySelector('[data-m06-scope-note="true"]').textContent;
  assert.ok(scopeNote.includes('333') && scopeNote.includes('335') && scopeNote.includes('7 NCC vé'), 'Must explain 333 vs 335 + 7 ticket NCCs');
  assert.ok(/không cộng dồn/i.test(scopeNote), 'Must state NOT to sum 333 + 335');

  // Clicking "Chờ kỹ thuật / nguồn lỗi" filters table to pending_tech_mapping bucket
  pTech.click();
  const techTable = await waitFor(() => host.querySelector('[data-unpriced-table="pending_tech_mapping"]'), { label: 'tech mapping table' });
  assert.ok(techTable.textContent.includes('Resort Tech Pending'));

  // 2) Switch back to Danh mục NCC -> Đồng bộ & kiểm tra -> Xem trước 7 NCC Vé (dryRun only!)
  host.querySelector('[data-sup-mode="directory"]').click();
  const preview7Btn = await waitFor(() => host.querySelector('[data-sup-action="preview-service-suppliers-sync"]'), { label: '7 NCC Vé preview btn' });
  preview7Btn.click();

  const syncModal = await waitFor(() => doc.querySelector('[data-service-suppliers-sync-modal="true"]'), { label: '7 NCC Vé modal' });
  await waitFor(() => syncModal.querySelector('[data-service-sync-table="true"]'), { label: '7 NCC Vé table' });
  assert.ok(syncModal.textContent.includes('KKDAY'));
  assert.ok(syncModal.textContent.includes('Sun World'));
  assert.ok(syncModal.querySelector('[data-service-sync-action="export-csv"]'), 'Must expose Xuất CSV button');
  assert.equal(calls.some((c) => c.fn === 'previewServiceSuppliersSync' && c.payload?.dryRun === true), true);
  assert.equal(calls.some((c) => c.fn === 'syncServiceSuppliersTwoWay'), false, 'MUST NEVER auto-write syncServiceSuppliersTwoWay without Founder approval');
  doc.querySelector('[data-sup-modal-close="true"]').click();

  // 3) Edit Supplier form -> toggle multiple checkboxes Commit + Voucher + Top Account -> saves to updateSupplier
  const editBtn = host.querySelector('.tt-sup-table-wrap tr[data-short-code="KS001"] [data-sup-action="edit"]');
  assert.ok(editBtn);
  editBtn.click();
  const cbCommit = await waitFor(() => doc.querySelector('[data-fund-cb="commit"]'), { label: 'Commit checkbox' });
  const cbVoucher = doc.querySelector('[data-fund-cb="voucher"]');
  const cbTopAcc = doc.querySelector('[data-fund-cb="top_account"]');
  assert.equal(cbCommit.checked, true);
  cbVoucher.checked = true;
  cbTopAcc.checked = true;

  const saveBtn = Array.from(doc.querySelectorAll('.tt-ol-modal-foot button')).find((b) => b.textContent.includes('Lưu cập nhật'));
  saveBtn.click();
  await waitFor(() => calls.some((c) => c.fn === 'updateSupplier'), { label: 'updateSupplier call' });
  const updCall = calls.find((c) => c.fn === 'updateSupplier');
  assert.deepEqual(updCall.patch.fundGroups, ['commit', 'voucher', 'top_account']);
  assert.equal(updCall.patch.fundGroupsExplicit, true);
  assert.equal(updCall.patch.hasCommit, true);
  assert.equal(updCall.patch.hasVoucher, true);
  assert.equal(updCall.patch.hasTopAccount, true);

  handle.destroy();
}));

/* ==================== TEST 5: Hygiene (Zero-Emoji, Zero-CDN) ==================== */

test('T30-M07 [5/5] Hygiene: Zero Unicode Emoji & Zero External CDN across OpsXlsxBuilder.js and OpsSuppliersView.js', () => {
  for (const rel of ['src/utils/OpsXlsxBuilder.js', 'src/views/ops/OpsSuppliersView.js']) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `${rel} must contain ZERO Unicode Emoji`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${rel} must contain ZERO External CDN links`);
  }
});
