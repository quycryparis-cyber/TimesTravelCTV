const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..');

function extractZipEntries(uint8) {
  const buf = Buffer.from(uint8);
  const out = {};
  let off = 0;
  while (off + 30 <= buf.length) {
    if (buf.readUInt32LE(off) !== 0x04034b50) break;
    const compSize = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const name = buf.toString('utf8', off + 30, off + 30 + nameLen);
    const dataStart = off + 30 + nameLen + extraLen;
    out[name] = buf.toString('utf8', dataStart, dataStart + compSize);
    off = dataStart + compSize;
  }
  return out;
}

test('v6.11.71 [TC01] buildOpsWorkbookXlsx (Danh sách đơn 23 cột Lan Anh + Sales 14 cột + Đối soát/Thu-Chi/Công nợ/KPI/Quỹ): literal-comma styles + dynamic dxfs + pure numeric <v> + preserved IDs', async () => {
  const mod = await import('../src/utils/OpsXlsxBuilder.js');
  const rows = [
    {
      stt: 1,
      orderCode: 'TIMESBK5126',
      bookingDate: '2026-12-30',
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      guestRepName: 'Nguyễn Văn A',
      guestPhone: '0905111222',
      ctvName: 'An Travel',
      serviceName: 'Shilla Monogram',
      roomSummary: 'Deluxe x1',
      supplierCodeRef: '669766',
      qty: 1,
      roomNights: 2,
      totalReceivable: 115530000,
      actualReceived: 0,
      remainingReceivable: 115530000,
      totalNet: 111650000,
      actualPaid: 0,
      remainingPayable: 111650000,
      orderProfit: 3880000,
      creatorName: 'Lan Anh',
      note: 'STK 9991995119999',
      operatorName: 'Lan Anh'
    },
    {
      stt: 2,
      orderCode: 'TIMESBK5127',
      bookingDate: '2026-12-31',
      checkIn: '2027-01-05',
      checkOut: '2027-01-06',
      guestRepName: 'Trần Thị B',
      guestPhone: '0912000333',
      ctvName: 'Khách lẻ',
      serviceName: 'Koi Resort',
      roomSummary: 'Studio x1',
      supplierCodeRef: '004926',
      qty: 1,
      roomNights: 1,
      totalReceivable: 4000,
      actualReceived: 4000,
      remainingReceivable: 0,
      totalNet: 254000,
      actualPaid: 0,
      remainingPayable: 254000,
      orderProfit: -250000,
      creatorName: 'Lan Anh',
      note: '',
      operatorName: 'Lan Anh'
    },
    {
      stt: 3,
      orderCode: 'TIMESBK5128',
      bookingDate: '2026-12-31',
      checkIn: '2027-01-10',
      checkOut: '2027-01-15',
      guestRepName: 'Tập đoàn X',
      guestPhone: '0988777666',
      ctvName: 'CTV VIP',
      serviceName: 'InterContinental',
      roomSummary: 'Villa x5',
      supplierCodeRef: 'HCN999',
      qty: 5,
      roomNights: 25,
      totalReceivable: 1250000000,
      actualReceived: 1250000000,
      remainingReceivable: 0,
      totalNet: 1100000000,
      actualPaid: 1100000000,
      remainingPayable: 0,
      orderProfit: 150000000,
      creatorName: 'Lan Anh',
      note: '',
      operatorName: 'Lan Anh'
    }
  ];
  const summaryTopRow = mod.buildKieuGiang23SummaryRow(rows, { hideActualPaid: false });
  const bytes = mod.buildOpsWorkbookXlsx({
    sheets: [{ name: 'T12-2026', columns: mod.KIEU_GIANG_23_COLUMNS, rows, summaryTopRow }],
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: true
  });
  const files = extractZipEntries(bytes);
  const styles = files['xl/styles.xml'];
  const sheet = files['xl/worksheets/sheet1.xml'];

  assert.ok(styles.includes('numFmtId="170" formatCode="0&quot;,&quot;000;-0&quot;,&quot;000;0"'), 'Must emit literal-comma thousands numFmt');
  assert.ok(styles.includes('numFmtId="171" formatCode="0&quot;,&quot;000&quot;,&quot;000;-0&quot;,&quot;000&quot;,&quot;000;0"'), 'Must emit literal-comma millions numFmt');
  assert.ok(styles.includes('numFmtId="172" formatCode="0&quot;,&quot;000&quot;,&quot;000&quot;,&quot;000;-0&quot;,&quot;000&quot;,&quot;000&quot;,&quot;000;0"'), 'Must emit literal-comma billions numFmt');
  assert.ok(styles.includes('<dxfs count="4">'), 'Must emit 4 dynamic dxf rules for live Excel SUM/edits');
  assert.ok(sheet.includes('<conditionalFormatting sqref="N1:N'), 'Must emit conditionalFormatting on Total Receivable col N');
  assert.ok(sheet.includes('<c r="N3" s="10"><v>115530000</v></c>'), '115,530,000 must be pure numeric with millions literal-comma style s=10');
  assert.ok(sheet.includes('<c r="N4" s="9"><v>4000</v></c>'), '4,000 must be pure numeric with thousands literal-comma style s=9');
  assert.ok(sheet.includes('<c r="T4" s="9"><v>-250000</v></c>'), '-250,000 must be pure numeric with thousands literal-comma style s=9');
  assert.ok(sheet.includes('<c r="N5" s="11"><v>1250000000</v></c>'), '1,250,000,000 must be pure numeric with billions literal-comma style s=11');
  assert.ok(sheet.includes('<c r="O3" s="8"><v>0</v></c>'), '0 must be pure numeric with units style s=8');
  assert.ok(sheet.includes('<c r="N1" s="15"><f>SUMIF('), 'Summary Row 1 billions formula must use bold billions literal-comma style s=15');
  assert.ok(sheet.includes('<c r="G3" t="inlineStr" s="3"><is><t>0905111222</t></is></c>'), 'Phone leading zero must remain string');
  assert.ok(sheet.includes('<c r="K4" t="inlineStr" s="3"><is><t>004926</t></is></c>'), 'CODE leading zero must remain string');
});

test('v6.11.71 [TC02] buildVatExcel2TabsXlsx, buildUnifiedSummaryReportXlsx & buildNetV4WorkbookXlsx ALL emit literal-comma styles + dynamic dxfs + pure numeric <v>', async () => {
  const mod = await import('../src/utils/OpsXlsxBuilder.js');

  // 1. VAT 2 Tabs
  const vatBytes = mod.buildVatExcel2TabsXlsx({
    periodLabel: 'Tháng 12/2026',
    orderStatusRows: [{
      orderCode: 'TIMESBK4926',
      supplierCodeRef: '004926',
      salesName: 'Sales A',
      checkIn: '2026-12-20',
      checkOut: '2026-12-22',
      serviceName: 'Koi Resort',
      roomSummary: 'Deluxe',
      roomCount: 2,
      totalReceivable: 115534000,
      actualReceived: 4000,
      paymentSource: 'TK Công ty',
      customerName: 'Công ty ABC',
      payerEntityDisplay: 'CONG TY MINH PHAT (Công ty)',
      vatStatusLabel: 'Đã xuất',
      vatRequestedAmount: 115534000,
      invoiceNo: '',
      issueDate: '2026-12-25',
      orderStatusLabel: 'Đã xác nhận',
      note: ''
    }],
    vatDetailRows: [{
      orderCode: 'TIMESBK4926',
      customerName: 'Công ty ABC',
      taxCode: '0109998888',
      buyerCompanyName: 'Công ty ABC',
      buyerAddress: 'Hà Nội',
      receiverEmail: 'kt@abc.vn',
      serviceContent: 'Dịch vụ lưu trú',
      checkIn: '2026-12-20',
      checkOut: '2026-12-22',
      vatRequestedAmount: 115534000,
      vatStatusLabel: 'Đã xuất',
      invoiceNo: '',
      issueDate: '2026-12-25'
    }]
  });
  const vatFiles = extractZipEntries(vatBytes);
  assert.ok(vatFiles['xl/styles.xml'].includes('<dxfs count="4">'), 'Tax/VAT styles.xml must emit 4 dynamic dxfs');
  assert.ok(vatFiles['xl/worksheets/sheet1.xml'].includes('<v>115534000</v>'), 'Tab 1 totalReceivable must be pure numeric');
  assert.ok(vatFiles['xl/worksheets/sheet1.xml'].includes('<conditionalFormatting sqref="H4:J'), 'Tab 1 must include conditionalFormatting');
  assert.ok(vatFiles['xl/worksheets/sheet2.xml'].includes('<conditionalFormatting sqref="J4:J'), 'Tab 2 must include conditionalFormatting');

  // 2. Unified Summary Report 7 Groups
  const repBytes = mod.buildUnifiedSummaryReportXlsx({
    mode: 'compare',
    periodLabel: 'Tháng 12/2026',
    groups: [
      { id: 'GROUP_I_REVENUE', label: 'I. Thu', projected: { TOTAL: 115534000 }, actual: { TOTAL: 4000 }, subRows: [{ key: 'booking_received', label: 'Thu booking', projected: { TOTAL: 115534000 }, actual: { TOTAL: 4000 } }] },
      { id: 'GROUP_II_COSTS', label: 'II. Chi phí', projected: { TOTAL: 32954000 }, actual: { TOTAL: 32954000 }, subRows: [{ key: 'paid', label: 'Đã chi', projected: { TOTAL: 0 }, actual: { TOTAL: 0 } }, { key: 'remaining_payable', label: 'Còn phải chi', projected: { TOTAL: 32954000 }, actual: { TOTAL: 32954000 } }] }
    ]
  }, { mode: 'compare', periodLabel: 'Tháng 12/2026' });
  const repFiles = extractZipEntries(repBytes);
  assert.ok(repFiles['xl/styles.xml'].includes('<dxfs count="4">'), 'Unified Report styles.xml must emit 4 dynamic dxfs');
  assert.ok(repFiles['xl/worksheets/sheet1.xml'].includes('<v>115534000</v>'), 'Unified Report 115,534,000 pure numeric');
  assert.ok(repFiles['xl/worksheets/sheet1.xml'].includes('<v>0</v>'), 'Unified Report 0 pure numeric');
  assert.ok(repFiles['xl/worksheets/sheet1.xml'].includes('<conditionalFormatting sqref="C9:'), 'Unified Report must include conditionalFormatting');

  // 3. Net V4 Workbook
  const netBytes = mod.buildNetV4WorkbookXlsx({
    supplierName: 'Shilla Monogram',
    rows: [{ productLabel: 'Deluxe', periodObjectLabel: 'T1/2027', ctvPriceVnd: 4500000, netPriceVnd: 3900000, baselineNetVnd: 3900000 }]
  });
  const netFiles = extractZipEntries(netBytes);
  assert.ok(netFiles['xl/styles.xml'].includes('<dxfs count="4">'), 'Net V4 styles.xml must emit 4 dynamic dxfs');
  assert.ok(netFiles['xl/worksheets/sheet1.xml'].includes('<conditionalFormatting sqref="D7:E'), 'Net V4 must include conditionalFormatting');
});

test('v6.11.71 [TC03] Google Sheets export (ops-reports.js) enforces locale en_US + clean #,##0;-#,##0;0 pattern & hygiene', () => {
  const reportsSrc = fs.readFileSync(path.join(REPO, 'functions', 'api', 'ops-reports.js'), 'utf8');
  assert.ok(reportsSrc.includes("properties: { locale: 'en_US' }"), 'Google Sheets export must enforce locale en_US');
  assert.ok(reportsSrc.includes("pattern: '#,##0;-#,##0;0'"), 'Google Sheets export must use clean #,##0;-#,##0;0 comma pattern');
  const xlsxSrc = fs.readFileSync(path.join(REPO, 'src', 'utils', 'OpsXlsxBuilder.js'), 'utf8');
  assert.equal(/\p{Extended_Pictographic}/u.test(xlsxSrc), false, 'OpsXlsxBuilder.js must have 0 Unicode Emoji');
  assert.equal(/https?:\/\/(?:cdn|unpkg|cdnjs|jsdelivr)/i.test(xlsxSrc), false, 'OpsXlsxBuilder.js must have 0 External CDN');
});
