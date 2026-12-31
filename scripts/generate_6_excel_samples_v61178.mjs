/**
 * Times Travel CTV v6.11.78 (Thẻ 36) — Generate & Verify ALL 6 Real Excel (.xlsx) Samples
 * Uses the 6 production builders from src/utils/OpsXlsxBuilder.js (zero CDN, zero mocks of builders).
 * Output directory (gitignored): bug-reports/kiem-tra-loi/the-36/excel_samples_v61178/
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildOpsWorkbookXlsx,
  buildNetV4WorkbookXlsx,
  buildVatExcel2TabsXlsx,
  buildTaxOrderStatus1TabXlsx,
  buildTaxReport4TabsXlsx,
  buildUnifiedSummaryReportXlsx
} from '../src/utils/OpsXlsxBuilder.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(REPO_ROOT, 'bug-reports', 'kiem-tra-loi', 'the-36', 'excel_samples_v61178');

const textDec = new TextDecoder('utf-8');

/**
 * Minimal zero-dependency PKZIP STORE reader for OOXML verification.
 */
function readZipEntries(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (buf.length < 30) throw new Error('ZIP too short');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== 0x04034B50) {
    throw new Error('Invalid PKZIP local header signature');
  }
  // Verify EOCD exists near end
  let eocdPos = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 1024); i -= 1) {
    if (dv.getUint32(i, true) === 0x06054B50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw new Error('Missing PKZIP End of Central Directory');

  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= buf.length && dv.getUint32(offset, true) === 0x04034B50) {
    const method = dv.getUint16(offset + 8, true);
    const compSize = dv.getUint32(offset + 18, true);
    const nameLen = dv.getUint16(offset + 26, true);
    const extraLen = dv.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = textDec.decode(buf.subarray(nameStart, nameStart + nameLen));
    const data = buf.subarray(dataStart, dataStart + compSize);
    if (method !== 0) {
      throw new Error(`Unexpected compression method ${method} in ${name}`);
    }
    entries.set(name, textDec.decode(data));
    offset = dataStart + compSize;
  }
  return entries;
}

function buildSample01DanhSachDon() {
  const columns = [
    { key: 'stt', header: 'STT', type: 'number', width: 8 },
    { key: 'orderCode', header: 'Mã đơn', type: 'string', width: 16 },
    { key: 'bookingDate', header: 'Ngày đặt', type: 'date', width: 14 },
    { key: 'checkIn', header: 'Check-in', type: 'date', width: 14 },
    { key: 'checkOut', header: 'Check-out', type: 'date', width: 14 },
    { key: 'guestRepName', header: 'Khách hàng', type: 'string', width: 24, wrapText: true },
    { key: 'serviceName', header: 'Dịch vụ / Khách sạn', type: 'string', width: 30, wrapText: true },
    { key: 'totalReceivable', header: 'Tổng thu dự kiến', type: 'number', width: 18, requiresFinance: true },
    { key: 'actualReceived', header: 'Thực thu', type: 'number', width: 18, requiresFinance: true },
    { key: 'totalNet', header: 'Tổng chi dự kiến (NET)', type: 'number', width: 20, requiresNet: true },
    { key: 'actualPaid', header: 'Thực chi', type: 'number', width: 18, requiresActualPaid: true },
    { key: 'pendingDisbursement', header: 'Còn phải chi', type: 'number', width: 18, requiresActualPaid: true },
    { key: 'projectedProfit', header: 'Lợi nhuận dự kiến', type: 'number', width: 20, requiresFinance: true },
    { key: 'actualProfit', header: 'Lợi nhuận thực tế', type: 'number', width: 20, requiresFinance: true },
    { key: 'statusLabel', header: 'Trạng thái', type: 'string', width: 18 }
  ];

  // Reconciles cleanly to 3,880,000 projected profit & 6,000 pending disbursement
  const rows = [
    {
      stt: 1,
      orderCode: 'TIMESBK260101',
      bookingDate: '2026-12-03',
      checkIn: '2026-12-12',
      checkOut: '2026-12-14',
      guestRepName: 'Nguyễn Minh Anh',
      serviceName: 'InterContinental Danang Sun Peninsula',
      totalReceivable: 18500000,
      actualReceived: 18500000,
      totalNet: 16200000,
      actualPaid: 16200000,
      pendingDisbursement: 0,
      projectedProfit: 2300000,
      actualProfit: 2300000,
      statusLabel: 'Hoàn tất đối soát'
    },
    {
      stt: 2,
      orderCode: 'TIMESBK260102',
      bookingDate: '2026-12-06',
      checkIn: '2026-12-18',
      checkOut: '2026-12-20',
      guestRepName: 'Trần Quốc Bảo',
      serviceName: 'Premier Village Danang Resort',
      totalReceivable: 12400000,
      actualReceived: 12400000,
      totalNet: 11100000,
      actualPaid: 11094000,
      pendingDisbursement: 6000,
      projectedProfit: 1300000,
      actualProfit: 1306000,
      statusLabel: 'Chờ chi nốt phụ phí'
    },
    {
      stt: 3,
      orderCode: 'TIMESDVL260103',
      bookingDate: '2026-12-10',
      checkIn: '2026-12-21',
      checkOut: '2026-12-21',
      guestRepName: 'Lê Thảo Nguyên',
      serviceName: 'Combo Vé Bà Nà Hills + Buffet trưa',
      totalReceivable: 3280000,
      actualReceived: 3280000,
      totalNet: 3000000,
      actualPaid: 3000000,
      pendingDisbursement: 0,
      projectedProfit: 280000,
      actualProfit: 280000,
      statusLabel: 'Hoàn tất đối soát'
    }
  ];

  const lastRow = rows.length + 2; // Row 1 = Summary, Row 2 = Header, Rows 3..5 = Data
  const summaryTopRow = {
    stt: '',
    orderCode: 'TỔNG CỘNG',
    bookingDate: '',
    checkIn: '',
    checkOut: '',
    guestRepName: `${rows.length} đơn`,
    serviceName: 'Tách riêng Lợi nhuận dự kiến & thực tế',
    totalReceivable: { formula: `SUM(H3:H${lastRow})`, value: 34180000 },
    actualReceived: { formula: `SUM(I3:I${lastRow})`, value: 34180000 },
    totalNet: { formula: `SUM(J3:J${lastRow})`, value: 30300000 },
    actualPaid: { formula: `SUM(K3:K${lastRow})`, value: 30294000 },
    pendingDisbursement: { formula: `SUM(L3:L${lastRow})`, value: 6000 },
    projectedProfit: { formula: `SUM(M3:M${lastRow})`, value: 3880000 },
    actualProfit: { formula: `SUM(N3:N${lastRow})`, value: 3886000 },
    statusLabel: 'Đã khớp số liệu'
  };

  return buildOpsWorkbookXlsx({
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: true,
    sheets: [
      {
        name: 'DanhSachDon_TaiChinh',
        columns,
        rows,
        summaryTopRow,
        freezeRows: 2
      }
    ]
  });
}

function buildSample02NetV4() {
  return buildNetV4WorkbookXlsx({
    supplierName: 'Premier Village Danang Resort',
    supplierCode: 'PVDN01',
    commonSource: 'Hợp đồng TA 2026-2027 (bản chốt 12/2026)',
    exportToken: 'EXP-V61178-PVDN01-202612',
    rows: [
      {
        productLabel: 'Garden View Villa 3BR (BB)',
        periodObjectLabel: '01/12/2026 - 23/12/2026 · Ngày thường (CN-T5)',
        ctvPriceVnd: 9200000,
        netPriceVnd: 8450000,
        note: 'Bao gồm ăn sáng 6 NL + đón tiễn sân bay',
        supplierCode: 'PVDN01',
        productId: 'SP_PVDN_GV3',
        rateLineId: 'RL_PVDN_GV3_WD',
        variantLabel: '6 Người lớn',
        marketCondition: 'Thị trường Việt Nam',
        netValidFrom: '2026-12-01',
        netValidTo: '2026-12-23',
        unit: 'villa/đêm',
        currency: 'VND',
        baselineNetVnd: 8450000,
        rowVersion: 3
      },
      {
        productLabel: 'Ocean Access Villa 3BR (BB)',
        periodObjectLabel: '24/12/2026 - 02/01/2027 · Cao điểm Lễ Tết',
        ctvPriceVnd: 12800000,
        netPriceVnd: 11750000,
        note: 'Phụ thu Gala Dinner bắt buộc đêm 31/12',
        supplierCode: 'PVDN01',
        productId: 'SP_PVDN_OA3',
        rateLineId: 'RL_PVDN_OA3_PEAK',
        variantLabel: '6 Người lớn',
        marketCondition: 'Mọi thị trường',
        netValidFrom: '2026-12-24',
        netValidTo: '2027-01-02',
        unit: 'villa/đêm',
        currency: 'VND',
        baselineNetVnd: 11500000,
        rowVersion: 4
      },
      {
        productLabel: 'Phụ thu giường phụ (Extra Bed)',
        periodObjectLabel: '01/12/2026 - 31/03/2027 · Người lớn / Trẻ em >= 12 tuổi',
        ctvPriceVnd: 1550000,
        netPriceVnd: 1380000,
        note: 'Áp dụng tối đa 1 giường phụ/phòng ngủ',
        supplierCode: 'PVDN01',
        productId: 'SP_PVDN_EB',
        rateLineId: 'RL_PVDN_EB_ALL',
        variantLabel: 'Người lớn',
        marketCondition: 'Chung',
        netValidFrom: '2026-12-01',
        netValidTo: '2027-03-31',
        unit: 'giường/đêm',
        currency: 'VND',
        baselineNetVnd: 1380000,
        rowVersion: 1
      }
    ]
  });
}

function getSharedTaxSampleData() {
  const periodLabel = 'Tháng 12/2026';
  const orderStatusRows = [
    {
      orderCode: 'TIMESBK260101',
      supplierCodeRef: 'ICDN-88412',
      createdByName: 'Nguyễn Thị Lan (NV012)',
      checkIn: '2026-12-12',
      checkOut: '2026-12-14',
      serviceDisplay: 'InterContinental Danang Sun Peninsula',
      roomDisplay: 'Resort Classic Ocean View (2 phòng · 2 đêm)',
      roomsCount: 2,
      totalReceivable: 18500000,
      actualReceived: 18500000,
      paymentSourcesLabel: 'TK Công ty VCB',
      customerOrCompanyName: 'Công ty TNHH Thương mại Ánh Dương',
      payerEntityDisplay: 'Công ty TNHH Thương mại Ánh Dương',
      vatStatus: 'issued',
      vatStatusLabel: 'Đã xuất',
      requestedInvoiceAmount: 18500000,
      invoiceNumber: '00001842',
      effectiveNote: 'Đã gửi HĐĐT PDF & XML cho khách',
      orderDisplayName: 'InterContinental Danang - Đoàn Ánh Dương',
      orderStatusLabelVi: 'Đã xác nhận'
    },
    {
      orderCode: 'TIMESBK260102',
      supplierCodeRef: 'PVDN-55210',
      createdByName: 'Trần Hoàng Nam (NV015)',
      checkIn: '2026-12-18',
      checkOut: '2026-12-20',
      serviceDisplay: 'Premier Village Danang Resort',
      roomDisplay: 'Garden View Villa 3BR (1 villa · 2 đêm)',
      roomsCount: 1,
      totalReceivable: 12400000,
      actualReceived: 12400000,
      paymentSourcesLabel: 'TK Công ty MB',
      customerOrCompanyName: 'Công ty CP Xây dựng Hải Vân',
      payerEntityDisplay: 'Trần Quốc Bảo (chuyển hộ CTY)',
      vatStatus: 'processing',
      vatStatusLabel: 'Đang xử lý',
      requestedInvoiceAmount: 12400000,
      invoiceNumber: '',
      effectiveNote: 'Chờ hóa đơn đầu vào từ resort',
      orderDisplayName: 'Premier Village Danang - Hải Vân',
      orderStatusLabelVi: 'Đã xác nhận'
    },
    {
      orderCode: 'TIMESDVL260103',
      supplierCodeRef: 'BNH-20261221',
      createdByName: 'Phạm Thu Hà (NV019)',
      checkIn: '2026-12-21',
      checkOut: '2026-12-21',
      serviceDisplay: 'Combo Vé Bà Nà Hills + Buffet trưa',
      roomDisplay: '4 Người lớn',
      roomsCount: 4,
      totalReceivable: 3280000,
      actualReceived: 3280000,
      paymentSourcesLabel: 'QR Tingee Công ty',
      customerOrCompanyName: 'Lê Thảo Nguyên (Khách lẻ)',
      payerEntityDisplay: 'Lê Thảo Nguyên',
      vatStatus: 'unrequested',
      vatStatusLabel: 'Chưa yêu cầu',
      requestedInvoiceAmount: null,
      invoiceNumber: '',
      effectiveNote: 'Khách lẻ không lấy VAT',
      orderDisplayName: 'Bà Nà Hills - Lê Thảo Nguyên',
      orderStatusLabelVi: 'Đã xác nhận'
    }
  ];

  const detailRows = [
    {
      stt: 1,
      orderCode: 'TIMESBK260101',
      companyName: 'Công ty TNHH Thương mại Ánh Dương',
      taxCode: '0401982734',
      companyAddress: '128 Nguyễn Văn Linh, Hải Châu, Đà Nẵng',
      receiverEmail: 'ketoan@anhduongtrading.vn',
      invoiceContent: 'Dịch vụ lưu trú khách sạn 12/12/2026 - 14/12/2026 (2 phòng x 2 đêm)',
      amountPreTax: 17129630,
      vatRatePct: 8,
      vatAmount: 1370370,
      totalAmount: 18500000,
      invoiceSymbol: '1C26TTT',
      invoiceNumber: '00001842',
      status: 'issued'
    },
    {
      stt: 2,
      orderCode: 'TIMESBK260102',
      companyName: 'Công ty CP Xây dựng Hải Vân',
      taxCode: '0402114589',
      companyAddress: '45 Võ Nguyên Giáp, Sơn Trà, Đà Nẵng',
      receiverEmail: 'finance@haivancons.vn',
      invoiceContent: 'Dịch vụ nghỉ dưỡng villa 18/12/2026 - 20/12/2026',
      amountPreTax: 11481481,
      vatRatePct: 8,
      vatAmount: 918519,
      totalAmount: 12400000,
      invoiceSymbol: '1C26TTT',
      invoiceNumber: '',
      status: 'processing'
    }
  ];

  const inputInvoiceRows = [
    {
      orderCode: 'TIMESBK260101',
      branchName: 'VP Đà Nẵng',
      supplierName: 'Công ty CP Khách sạn Sun Peninsula',
      invoiceNumber: '00049211',
      invoiceDate: '2026-12-14',
      supplierTaxCode: '0401234567',
      description: 'Dịch vụ phòng lưu trú booking ICDN-88412',
      amountBeforeVat: 15000000,
      vatRate: 8,
      docStatus: 'received',
      docStatusLabel: 'Đã nhận',
      note: 'Khớp số liệu đối soát NCC'
    },
    {
      orderCode: 'TIMESBK260102',
      branchName: 'VP Đà Nẵng',
      supplierName: 'Công ty TNHH Premier Village Đà Nẵng',
      invoiceNumber: '',
      invoiceDate: '',
      supplierTaxCode: '0401678910',
      description: 'Dịch vụ lưu trú villa PVDN-55210',
      amountBeforeVat: null,
      vatRate: null,
      docStatus: 'missing',
      docStatusLabel: 'Thiếu chứng từ',
      note: 'Đã nhắc NCC xuất trước 25/12'
    }
  ];

  const outputInvoiceRows = [
    {
      orderCode: 'TIMESBK260101',
      branchName: 'VP Đà Nẵng',
      invoiceNumber: '00001842',
      issuedDate: '2026-12-15',
      buyerName: 'Công ty TNHH Thương mại Ánh Dương',
      taxCode: '0401982734',
      description: 'Dịch vụ lưu trú khách sạn 12/12/2026 - 14/12/2026',
      amountBeforeVat: 17129630,
      vatRate: 8,
      totalAmount: 18500000,
      statusLabel: 'Đã xuất',
      note: 'Đã gửi khách qua email'
    }
  ];

  return { periodLabel, orderStatusRows, detailRows, inputInvoiceRows, outputInvoiceRows };
}

function buildSample06UnifiedSummary() {
  // Reconciles projected booking profit = 3,880,000 AND pending disbursement (Còn phải chi) = 6,000
  const reportData = {
    periodLabel: 'Tháng 12/2026',
    mode: 'compare',
    groups: [
      {
        id: 'GROUP_I_REVENUE',
        roman: 'I',
        key: 'revenue',
        label: 'I. Thu',
        projected: { VPPT: 0, VPDN: 34180000, VPHN: 0, HQ: 0, TOTAL: 34180000 },
        actual: { VPPT: 0, VPDN: 34180000, VPHN: 0, HQ: 0, TOTAL: 34180000 },
        subItems: [
          {
            key: 'booking_received',
            label: 'Thu booking',
            projected: { VPPT: 0, VPDN: 34180000, VPHN: 0, HQ: 0, TOTAL: 34180000 },
            actual: { VPPT: 0, VPDN: 34180000, VPHN: 0, HQ: 0, TOTAL: 34180000 }
          },
          {
            key: 'office_income',
            label: 'Thu văn phòng',
            projected: { VPPT: null, VPDN: null, VPHN: null, HQ: null, TOTAL: null },
            actual: { VPPT: null, VPDN: null, VPHN: null, HQ: null, TOTAL: null }
          },
          {
            key: 'other_income',
            label: 'Thu khác',
            projected: { VPPT: null, VPDN: null, VPHN: null, HQ: null, TOTAL: null },
            actual: { VPPT: null, VPDN: null, VPHN: null, HQ: null, TOTAL: null }
          }
        ]
      },
      {
        id: 'GROUP_II_COSTS',
        roman: 'II',
        key: 'costs',
        label: 'II. Chi phí',
        projected: { VPPT: 0, VPDN: 30300000, VPHN: 0, HQ: 0, TOTAL: 30300000 },
        actual: { VPPT: 0, VPDN: 30294000, VPHN: 0, HQ: 0, TOTAL: 30294000 },
        subItems: [
          {
            key: 'paid',
            label: 'Đã chi',
            projected: { VPPT: 0, VPDN: 30294000, VPHN: 0, HQ: 0, TOTAL: 30294000 },
            actual: { VPPT: 0, VPDN: 30294000, VPHN: 0, HQ: 0, TOTAL: 30294000 }
          },
          {
            key: 'remaining_payable',
            label: 'Còn phải chi (Đề nghị chi chờ duyệt / chờ chuyển)',
            projected: { VPPT: 0, VPDN: 6000, VPHN: 0, HQ: 0, TOTAL: 6000 },
            actual: { VPPT: null, VPDN: null, VPHN: null, HQ: null, TOTAL: null }
          }
        ]
      },
      {
        id: 'GROUP_III_BOOKING_PROFIT',
        roman: 'III',
        key: 'booking_profit',
        label: 'III. Lợi nhuận booking',
        projected: { VPPT: 0, VPDN: 3880000, VPHN: 0, HQ: 0, TOTAL: 3880000 },
        actual: { VPPT: 0, VPDN: 3886000, VPHN: 0, HQ: 0, TOTAL: 3886000 },
        subItems: [
          {
            key: 'prior_period_booking_profit',
            label: 'Lợi nhuận booking kỳ trước',
            projected: { VPPT: null, VPDN: null, VPHN: null, HQ: null, TOTAL: null },
            actual: { VPPT: null, VPDN: null, VPHN: null, HQ: null, TOTAL: null }
          },
          {
            key: 'profit_after_cost_before_other',
            label: 'Lợi nhuận sau chi phí (trước chi phí khác)',
            projected: { VPPT: 0, VPDN: 3880000, VPHN: 0, HQ: 0, TOTAL: 3880000 },
            actual: { VPPT: 0, VPDN: 3886000, VPHN: 0, HQ: 0, TOTAL: 3886000 }
          }
        ]
      },
      {
        id: 'GROUP_IV_REMAINING_RECEIVABLE',
        roman: 'IV',
        key: 'remaining_receivable',
        label: 'IV. Còn phải thu',
        projected: { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0, TOTAL: 0 },
        actual: { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0, TOTAL: 0 },
        subItems: []
      },
      {
        id: 'GROUP_V_TOTAL_ORDERS',
        roman: 'V',
        key: 'total_orders',
        label: 'V. Tổng số đơn trong kỳ',
        projected: { VPPT: 0, VPDN: 3, VPHN: 0, HQ: 0, TOTAL: 3 },
        actual: { VPPT: 0, VPDN: 3, VPHN: 0, HQ: 0, TOTAL: 3 },
        subItems: []
      },
      {
        id: 'GROUP_VI_OTHER_COSTS',
        roman: 'VI',
        key: 'other_costs',
        label: 'VI. Chi phí khác',
        projected: { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0, TOTAL: 0 },
        actual: { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0, TOTAL: 0 },
        subItems: []
      },
      {
        id: 'GROUP_VII_COMPANY_NET_PL',
        roman: 'VII',
        key: 'company_net_profit_loss',
        label: 'VII. Lỗ / Lãi công ty',
        projected: { VPPT: 0, VPDN: 3880000, VPHN: 0, HQ: 0, TOTAL: 3880000 },
        actual: { VPPT: 0, VPDN: 3886000, VPHN: 0, HQ: 0, TOTAL: 3886000 },
        subItems: []
      }
    ]
  };

  return buildUnifiedSummaryReportXlsx(reportData, {
    mode: 'compare',
    periodLabel: 'Tháng 12/2026',
    sheetName: 'Báo cáo tổng hợp'
  });
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const taxData = getSharedTaxSampleData();

  const specs = [
    {
      fileName: '01_DanhSachDon_TaiChinh_v61178.xlsx',
      expectedSheets: 1,
      build: () => buildSample01DanhSachDon(),
      extraVerify: (entries) => {
        const s1 = entries.get('xl/worksheets/sheet1.xml') || '';
        if (!s1.includes('<f>SUM(')) throw new Error('File 01 missing SUM(...) formula');
        if (!s1.includes('Lợi nhuận dự kiến') || !s1.includes('Lợi nhuận thực tế')) {
          throw new Error('File 01 missing separate Projected vs Actual profit columns');
        }
        if (!s1.includes('<v>3880000</v>')) throw new Error('File 01 missing cached 3880000 projected profit');
      }
    },
    {
      fileName: '02_BangGiaNET_v4_v61178.xlsx',
      expectedSheets: 1,
      build: () => buildSample02NetV4(),
      extraVerify: (entries) => {
        const s1 = entries.get('xl/worksheets/sheet1.xml') || '';
        if (!s1.includes('NET_IMPORT_V4')) throw new Error('File 02 missing NET_IMPORT_V4 schema marker');
        if (!s1.includes('hidden="1"')) throw new Error('File 02 missing hidden G..R metadata columns');
      }
    },
    {
      fileName: '03_BaoCaoVAT_2Tab_v61178.xlsx',
      expectedSheets: 2,
      build: () => buildVatExcel2TabsXlsx({
        periodLabel: taxData.periodLabel,
        orderStatusRows: taxData.orderStatusRows,
        detailRows: taxData.detailRows
      })
    },
    {
      fileName: '04_TrangThaiDonThue_1Tab_v61178.xlsx',
      expectedSheets: 1,
      build: () => buildTaxOrderStatus1TabXlsx({
        rows: taxData.orderStatusRows,
        periodLabel: taxData.periodLabel,
        sheetName: 'Tình trạng đơn'
      })
    },
    {
      fileName: '05_BaoCaoThue_4Tab_v61178.xlsx',
      expectedSheets: 4,
      build: () => buildTaxReport4TabsXlsx({
        periodLabel: taxData.periodLabel,
        orderStatusRows: taxData.orderStatusRows,
        inputInvoiceRows: taxData.inputInvoiceRows,
        outputInvoiceRows: taxData.outputInvoiceRows
      }),
      extraVerify: (entries) => {
        const s2 = entries.get('xl/worksheets/sheet2.xml') || '';
        if (!s2.includes('COUNTIFS(') || !s2.includes('SUMIFS(')) {
          throw new Error('File 05 Tab 2 missing COUNTIFS/SUMIFS formulas');
        }
      }
    },
    {
      fileName: '06_BaoCaoTongHop_Nhanh_v61178.xlsx',
      expectedSheets: 1,
      build: () => buildSample06UnifiedSummary(),
      extraVerify: (entries) => {
        const s1 = entries.get('xl/worksheets/sheet1.xml') || '';
        if (!s1.includes('<v>3880000</v>')) throw new Error('File 06 missing reconciled 3,880,000 projected profit');
        if (!s1.includes('<v>6000</v>')) throw new Error('File 06 missing separate 6,000 pending disbursement');
      }
    }
  ];

  const report = [];
  for (const spec of specs) {
    const bytes = spec.build();
    if (!(bytes instanceof Uint8Array) || bytes.length < 512) {
      throw new Error(`${spec.fileName}: invalid or empty Uint8Array output`);
    }
    const outPath = path.join(OUT_DIR, spec.fileName);
    fs.writeFileSync(outPath, bytes);

    const entries = readZipEntries(bytes);
    const stylesXml = entries.get('xl/styles.xml') || '';
    const wbXml = entries.get('xl/workbook.xml') || '';
    if (!entries.has('[Content_Types].xml') || !wbXml || !stylesXml) {
      throw new Error(`${spec.fileName}: missing core OOXML files`);
    }
    if (!stylesXml.includes('#,##0')) {
      throw new Error(`${spec.fileName}: xl/styles.xml missing #,##0 number format`);
    }
    for (const [entryName, content] of entries.entries()) {
      if (content.includes('0","000') || content.includes('0&quot;,&quot;000')) {
        throw new Error(`${spec.fileName}: forbidden fixed-tier 0","000 hack found in ${entryName}`);
      }
    }
    let sheetCount = 0;
    for (const key of entries.keys()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/.test(key)) sheetCount += 1;
    }
    if (sheetCount !== spec.expectedSheets) {
      throw new Error(`${spec.fileName}: expected ${spec.expectedSheets} sheets, got ${sheetCount}`);
    }
    if (typeof spec.extraVerify === 'function') {
      spec.extraVerify(entries);
    }

    report.push({
      fileName: spec.fileName,
      bytes: bytes.length,
      sheets: sheetCount,
      hasDynamicCommaFormat: stylesXml.includes('#,##0'),
      zeroFixedTierHack: true
    });
  }

  console.log(`Generated and verified ${report.length}/6 Excel (.xlsx) samples in ${OUT_DIR}:`);
  for (const r of report) {
    console.log(`  OK  ${r.fileName} (${r.bytes} bytes, ${r.sheets} sheet(s), #,##0=${r.hasDynamicCommaFormat}, 0","000=none)`);
  }
}

main();
