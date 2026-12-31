'use strict';

/**
 * Times Travel CTV v6.11.77 (Thẻ 36 Batch 2 — b2-xlsx-mail-photo)
 * Comprehensive Verification Suite for M20, M20.1, M21, and M22:
 *   TC01 (M20): Pure dynamic OOXML #,##0;-#,##0;0 across ALL 6 OpsXlsxBuilder exports
 *               (0 fixed-tier 0","000, 0 numFmtId 170..173, 0 dxfs/CF hacks, true <v> numbers, preserved leading-zero text).
 *   TC02 (M20.1): Unified Summary Report footnote & Group II label accurately distinguish Dự kiến vs Thực tế.
 *   TC03 (M21 BE): sanitizeCustomerDisplayOverrides Allowlist + Anti-Leak Blocklist (verified public hotel hotline survives;
 *                  Sales/guest/CTV/internal phones & NET/UNC blocked).
 *   TC04 (M21 BE): buildCustomerConfirmationEmail parity with IMG_01/IMG_02 (address, public phone, inline CI/CO times
 *                  with 0 guessing, exact disclaimer, dynamic region wish, uncoded+payment, multi-hotel separation).
 *   TC05 (M21 FE): OpsEmailPreviewView ALWAYS renders 2 compact buttons ("Gửi CODE" & "Gửi CODE + thanh toán") even
 *                  without CODE (fixes live .74 TIMESBK4826 bug), non-destructive Chỉnh sửa, HTML === Canvas 2D PNG parity.
 *   TC06 (M22): BenchmarkHub photo prepend (device + Drive/R2), stopOnError:false partial-failure retry without dropping
 *               succeeded uploads, "Ảnh mới" badge, per-photo crop (photoMeta[key]), and prompt4.js /api/hotel-media normalization.
 *   TC07 (Hygiene): 0 Unicode Emoji, 0 External CDN, 0 browser import from /functions/_lib/.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 45) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const PICTOGRAPHIC_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const SAMPLE_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89
]);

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

function assertCleanDynamicOoxml(files, label) {
  const styles = files['xl/styles.xml'] || '';
  assert.ok(styles.includes('numFmtId="169" formatCode="#,##0;-#,##0;0"'), `${label}: styles.xml must emit dynamic #,##0;-#,##0;0`);
  assert.equal(styles.includes('0&quot;,&quot;000'), false, `${label}: styles.xml must have 0 fixed-tier 0","000`);
  assert.equal(styles.includes('numFmtId="170"'), false, `${label}: styles.xml must NOT contain numFmtId 170`);
  assert.equal(styles.includes('numFmtId="171"'), false, `${label}: styles.xml must NOT contain numFmtId 171`);
  assert.equal(styles.includes('numFmtId="172"'), false, `${label}: styles.xml must NOT contain numFmtId 172`);
  assert.equal(styles.includes('numFmtId="173"'), false, `${label}: styles.xml must NOT contain numFmtId 173`);
  assert.equal(styles.includes('<dxfs'), false, `${label}: styles.xml must NOT emit dxfs conditional formatting hacks`);
  for (const [name, xml] of Object.entries(files)) {
    if (!name.startsWith('xl/worksheets/')) continue;
    assert.equal(xml.includes('<conditionalFormatting'), false, `${label} (${name}): must have 0 conditionalFormatting hacks`);
    assert.equal(xml.includes('0&quot;,&quot;000'), false, `${label} (${name}): must have 0 literal 0","000`);
  }
}

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'navigator', 'Event', 'Node',
      'HTMLElement', 'Element', 'MouseEvent', 'KeyboardEvent',
      'CustomEvent', 'sessionStorage', 'localStorage', 'FileReader',
      'Blob', 'URL'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (k === 'window' || k === 'document') continue;
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
    }
  };
}

function installCanvasRecorder(doc) {
  const canvases = [];
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tagName, ...rest) => {
    const el = origCreate(tagName, ...rest);
    if (String(tagName || '').toLowerCase() === 'canvas') {
      const ops = [];
      const ctx2d = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: 'left',
        textBaseline: 'top',
        scale(sx, sy) { ops.push({ op: 'scale', sx, sy }); },
        fillRect(x, y, w, h) { ops.push({ op: 'fillRect', x, y, w, h, fillStyle: this.fillStyle }); },
        strokeRect(x, y, w, h) { ops.push({ op: 'strokeRect', x, y, w, h, strokeStyle: this.strokeStyle }); },
        fillText(text, x, y) { ops.push({ op: 'fillText', text: String(text), x, y, fillStyle: this.fillStyle }); },
        measureText(text) { return { width: String(text || '').length * 7 }; },
        beginPath() {},
        moveTo() {},
        lineTo() {},
        quadraticCurveTo() {},
        closePath() {},
        fill() { ops.push({ op: 'fill', fillStyle: this.fillStyle }); },
        stroke() { ops.push({ op: 'stroke', strokeStyle: this.strokeStyle }); },
        drawImage(img, x, y, w, h) { ops.push({ op: 'drawImage', x, y, w, h, src: img?.src || '' }); }
      };
      el.getContext = (kind) => (kind === '2d' ? ctx2d : null);
      el.toBlob = (cb, mime = 'image/png') => {
        cb(new Blob([SAMPLE_PNG_BYTES], { type: mime }));
      };
      el.toDataURL = () => `data:image/png;base64,${SAMPLE_PNG_BYTES.toString('base64')}`;
      el.__recordedOps = ops;
      canvases.push(el);
    }
    return el;
  };
  return {
    canvases,
    restore() {
      doc.createElement = origCreate;
    }
  };
}

// ============================================================================
// TC01: M20 — Pure Dynamic OOXML #,##0;-#,##0;0 Across ALL 6 Builders
// ============================================================================
test('v6.11.77 [TC01] M20: ALL 6 OpsXlsxBuilder exports use pure dynamic #,##0;-#,##0;0 (0 fixed-tier 0","000, 0 dxfs/CF, true <v> numbers, preserved leading zeros)', async () => {
  const mod = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');
  assert.equal(mod.DYNAMIC_NUMBER_FORMAT_CODE, '#,##0;-#,##0;0');
  assert.equal(mod.pickCommaMagnitudeOffset, undefined, 'pickCommaMagnitudeOffset fixed-tier hack must be removed');
  assert.equal(mod.LITERAL_COMMA_FMT_THOUSANDS, undefined, 'LITERAL_COMMA_FMT_THOUSANDS must be removed');

  // 1) buildOpsWorkbookXlsx (0, thousands, negatives, millions, billions, trillions + leading-zero text)
  const rows = [
    {
      stt: 1,
      orderCode: 'TIMESBK5126',
      bookingDate: '2027-01-02',
      checkIn: '2027-01-05',
      checkOut: '2027-01-07',
      guestRepName: 'Nguyễn Văn A',
      guestPhone: '0905111222',
      ctvName: 'An Travel',
      serviceName: 'KOI Resort',
      roomSummary: 'Deluxe x1',
      supplierCodeRef: '004926',
      qty: 1,
      roomNights: 2,
      totalReceivable: 4000,
      actualReceived: 0,
      remainingReceivable: 4000,
      totalNet: 254000,
      actualPaid: 0,
      remainingPayable: 254000,
      orderProfit: -250000,
      creatorName: 'Lan Anh',
      note: 'STK 9991995119999',
      operatorName: 'Lan Anh'
    },
    {
      stt: 2,
      orderCode: 'TIMESBK5127',
      bookingDate: '2027-01-03',
      checkIn: '2027-01-10',
      checkOut: '2027-01-15',
      guestRepName: 'Tập đoàn X',
      guestPhone: '0988000111',
      ctvName: 'CTV VIP',
      serviceName: 'InterContinental',
      roomSummary: 'Villa x5',
      supplierCodeRef: '000777',
      qty: 5,
      roomNights: 25,
      totalReceivable: 5000000000000, // 5 trillion!
      actualReceived: 1250000000,
      remainingReceivable: 115530000,
      totalNet: 1100000000,
      actualPaid: 1100000000,
      remainingPayable: 0,
      orderProfit: 150000000,
      creatorName: 'Lan Anh',
      note: 'MST 0109998888',
      operatorName: 'Lan Anh'
    }
  ];
  const summaryTopRow = mod.buildKieuGiang23SummaryRow(rows, { hideActualPaid: false });
  const wbFiles = extractZipEntries(mod.buildOpsWorkbookXlsx({
    sheets: [{ name: 'T01-2027', columns: mod.KIEU_GIANG_23_COLUMNS, rows, summaryTopRow }],
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: true
  }));
  assertCleanDynamicOoxml(wbFiles, 'buildOpsWorkbookXlsx');
  const s1 = wbFiles['xl/worksheets/sheet1.xml'];
  assert.ok(s1.includes('<c r="N3" s="2"><v>4000</v></c>'), '4,000 must use dynamic style s=2');
  assert.ok(s1.includes('<c r="O3" s="2"><v>0</v></c>'), '0 must use dynamic style s=2');
  assert.ok(s1.includes('<c r="T3" s="2"><v>-250000</v></c>'), '-250,000 must use dynamic style s=2');
  assert.ok(s1.includes('<c r="N4" s="2"><v>5000000000000</v></c>'), '5 trillion must use dynamic style s=2');
  assert.ok(s1.includes('<c r="N1" s="7"><f>SUMIF('), 'Summary Row 1 SUMIF must use bold dynamic style s=7');
  assert.ok(s1.includes('<c r="G3" t="inlineStr" s="3"><is><t>0905111222</t></is></c>'), 'Leading-zero phone preserved as text');
  assert.ok(s1.includes('<c r="K3" t="inlineStr" s="3"><is><t>004926</t></is></c>'), 'Leading-zero CODE preserved as text');

  // 2) buildNetV4WorkbookXlsx
  const netFiles = extractZipEntries(mod.buildNetV4WorkbookXlsx({
    supplierName: 'KOI Resort',
    rows: [{ productLabel: 'Deluxe', periodObjectLabel: 'T1/2027', ctvPriceVnd: 4500000, netPriceVnd: 3900000, baselineNetVnd: 3900000 }]
  }));
  assertCleanDynamicOoxml(netFiles, 'buildNetV4WorkbookXlsx');
  assert.ok(netFiles['xl/worksheets/sheet1.xml'].includes('<c r="D7" s="7"><v>4500000</v></c>'));
  assert.ok(netFiles['xl/worksheets/sheet1.xml'].includes('<c r="E7" s="8"><v>3900000</v></c>'));

  // 3) buildVatExcel2TabsXlsx
  const vatFiles = extractZipEntries(mod.buildVatExcel2TabsXlsx({
    periodLabel: 'Tháng 01/2027',
    orderStatusRows: [{
      orderCode: 'TIMESBK4926',
      supplierCodeRef: '004926',
      totalReceivable: 115534000,
      actualReceived: 4000,
      requestedInvoiceAmount: 115534000
    }],
    detailRows: [{
      orderCode: 'TIMESBK4926',
      taxCode: '0109998888',
      amountPreTax: 105030909,
      vatRatePct: 10,
      vatAmount: 10503091,
      totalAmount: 115534000,
      invoiceNumber: '0000123'
    }]
  }));
  assertCleanDynamicOoxml(vatFiles, 'buildVatExcel2TabsXlsx');
  assert.ok(vatFiles['xl/worksheets/sheet2.xml'].includes('<v>105030909</v>'));
  assert.ok(vatFiles['xl/worksheets/sheet2.xml'].includes('<v>115534000</v>'));
  assert.ok(vatFiles['xl/worksheets/sheet2.xml'].includes('>0109998888<'), 'MST leading zero preserved');
  assert.ok(vatFiles['xl/worksheets/sheet2.xml'].includes('>0000123<'), 'Invoice number leading zero preserved');

  // 4) buildTaxOrderStatus1TabXlsx
  const tax1Files = extractZipEntries(mod.buildTaxOrderStatus1TabXlsx({
    periodLabel: '2027-01',
    rows: [{ orderCode: 'TIMESBK4926', totalReceivable: 2000000, actualReceived: 1000000 }]
  }));
  assertCleanDynamicOoxml(tax1Files, 'buildTaxOrderStatus1TabXlsx');

  // 5) buildTaxReport4TabsXlsx
  const tax4Files = extractZipEntries(mod.buildTaxReport4TabsXlsx({
    periodLabel: '01/2027',
    orderStatusRows: [{ orderCode: 'TIMESBK4926', totalReceivable: 2000000, actualReceived: 1000000 }],
    inputInvoiceRows: [{ orderCode: 'TIMESBK4926', supplierTaxCode: '0401234567', amountBeforeVat: 1500000, vatRate: 0.1 }],
    outputInvoiceRows: [{ orderCode: 'TIMESBK4926', taxCode: '0109998888', amountBeforeVat: 1818182, vatRate: 0.1, totalAmount: 2000000 }]
  }));
  assertCleanDynamicOoxml(tax4Files, 'buildTaxReport4TabsXlsx');
  assert.ok(tax4Files['xl/worksheets/sheet3.xml'].includes('<v>1500000</v>'));
  assert.ok(tax4Files['xl/worksheets/sheet4.xml'].includes('<v>2000000</v>'));
});

// ============================================================================
// TC02: M20.1 — Unified Summary Report Footnote & Group II Label
// ============================================================================
test('v6.11.77 [TC02] M20.1: Unified Summary Report clearly distinguishes cột Dự kiến vs cột Thực tế on Group II label & footnote', async () => {
  const mod = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');
  const sampleReport = {
    periodLabel: 'Tháng 01/2027',
    groups: [
      {
        id: 'GROUP_I_REVENUE',
        label: 'I. Thu',
        projected: { TOTAL: 40000000 },
        actual: { TOTAL: 15000000 },
        subRows: [{ key: 'booking_received', label: 'Thu booking', projected: { TOTAL: 40000000 }, actual: { TOTAL: 15000000 } }]
      },
      {
        id: 'GROUP_II_COSTS',
        label: 'II. Chi phí',
        projected: { TOTAL: 32954000 },
        actual: { TOTAL: 0 },
        subRows: [
          { key: 'paid', label: 'Đã chi', projected: { TOTAL: 0 }, actual: { TOTAL: 0 } },
          { key: 'remaining_payable', label: 'Còn phải chi', projected: { TOTAL: 32954000 }, actual: { TOTAL: 32954000 } }
        ]
      }
    ]
  };

  for (const mode of ['actual', 'projected', 'compare']) {
    const files = extractZipEntries(mod.buildUnifiedSummaryReportXlsx(sampleReport, { mode, periodLabel: 'Tháng 01/2027' }));
    assertCleanDynamicOoxml(files, `buildUnifiedSummaryReportXlsx(${mode})`);
    const xml = files['xl/worksheets/sheet1.xml'];
    assert.ok(
      xml.includes('cột Dự kiến gồm Đã chi + Còn phải chi; cột Thực tế chỉ tính khoản đã chi có chứng từ đối soát'),
      `${mode}: footnote must clearly separate Dự kiến vs Thực tế`
    );
    if (mode === 'actual') {
      assert.equal(xml.includes('II. Chi phí (tổng gồm chưa chi)'), false, 'actual mode must NEVER mislabel Group II as (tổng gồm chưa chi)');
      assert.ok(xml.includes('II. Chi phí (Thực tế: chỉ tính khoản đã chi có chứng từ đối soát)'));
    } else if (mode === 'projected') {
      assert.ok(xml.includes('II. Chi phí (Dự kiến: gồm Đã chi + Còn phải chi)'));
    } else {
      assert.ok(xml.includes('II. Chi phí (Dự kiến gồm chưa chi; Thực tế chỉ tính đã chi)'));
    }
  }
});

// ============================================================================
// TC03: M21 Backend — sanitizeCustomerDisplayOverrides (Allowlist + Anti-Leak)
// ============================================================================
test('v6.11.77 [TC03] M21: sanitizeCustomerDisplayOverrides keeps verified public hotel hotline while blocking Sales/guest/CTV/internal phones & NET/UNC', async () => {
  const tplMod = await importEsm('functions', '_lib', 'opsEmailTemplates.js');
  assert.equal(typeof tplMod.sanitizeCustomerDisplayOverrides, 'function', 'Must export sanitizeCustomerDisplayOverrides');

  const guardCtx = {
    order: {
      guestPhone: '0905123456',
      ctvPhone: '0911222333',
      salesPhone: '0988777666',
      accountingNote: 'SECRET_ACC_99'
    },
    supplier: {
      phone: 'Ms. Linh Sales KS - 0933444555',
      publicHotelPhone: '0236 3556 999'
    },
    vaultHotel: {
      hotline: '0236 3556 999'
    },
    staffDirectory: [
      { name: 'Lan Sales', phone: '0977888999', zalo: '+84 977 888 999' }
    ]
  };

  // 1) Verified public hotel hotline survives cleanly!
  const okRes = tplMod.sanitizeCustomerDisplayOverrides({
    hotelAddress: '11 Trường Sa, phường Ngũ Hành Sơn, Đà Nẵng',
    hotelPublicPhone: '0236 3556 999',
    checkInTime: '15:00',
    checkOutTime: '12:00',
    closingWish: 'Chúc anh/chị có một kỳ nghỉ trọn vẹn tại Đà Nẵng!',
    guestRepName: 'Nguyễn Văn A 0905123456',
    specialRequestText: 'Phòng tầng cao\nGiá NET: 1.500.000đ\nUNC_9988\nSECRET_ACC_99'
  }, guardCtx);

  assert.equal(okRes.hotelAddress, '11 Trường Sa, phường Ngũ Hành Sơn, Đà Nẵng');
  assert.equal(okRes.hotelPublicPhone, '0236 3556 999', 'Verified public hotel hotline MUST survive');
  assert.equal(okRes.checkInTime, '15:00');
  assert.equal(okRes.checkOutTime, '12:00');
  assert.equal(okRes.guestRepName, 'Nguyễn Văn A', 'Guest phone must be scrubbed from guestRepName');
  assert.equal(okRes.specialRequestText.includes('Giá NET'), false);
  assert.equal(okRes.specialRequestText.includes('UNC_9988'), false);
  assert.equal(okRes.specialRequestText.includes('SECRET_ACC_99'), false);

  // 2) Anti-leak blocklist rejects Sales phone, Guest phone, CTV phone, internal supplier booking-rep phone
  for (const leakedPhone of ['0977888999', '+84 977.888.999', '0905123456', '0911222333', '0988777666', '0933444555', 'Sales 0909111222']) {
    const blocked = tplMod.sanitizeCustomerDisplayOverrides({ hotelPublicPhone: leakedPhone }, guardCtx);
    assert.equal(blocked.hotelPublicPhone, '', `Blocked/internal phone "${leakedPhone}" MUST NEVER pass hotelPublicPhone`);
  }
});

// ============================================================================
// TC04: M21 Backend — buildCustomerConfirmationEmail IMG_01/02 + Multi-Hotel + No-Guess
// ============================================================================
test('v6.11.77 [TC04] M21 Backend Template: IMG_01/IMG_02 address/hotline/inline CI-CO/disclaimer/region wish, no-guess 14:00/12:00, uncoded+payment, multi-hotel', async () => {
  const tplMod = await importEsm('functions', '_lib', 'opsEmailTemplates.js');

  // 1) Exact IMG_01 / IMG_02 layout with verified hotel metadata
  const res1 = tplMod.buildCustomerConfirmationEmail({
    order: {
      orderCode: 'TIMESBK3826',
      guestRepName: 'Nguyễn Văn A',
      guestPhone: '0905123456'
    },
    targetItem: {
      itemId: 'it1',
      supplierName: 'KOI Resort & Residence Đà Nẵng',
      supplierCodeRef: 'HCN12345',
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      nights: 2,
      adults: 2,
      children: 1,
      childAgesText: '8',
      entitlements: 'Ăn sáng',
      checkInTime: '15:00',
      checkOutTime: '12:00',
      roomLines: [{ roomName: 'Deluxe Studio', qty: 1, bedType: 'Double' }]
    },
    supplier: {
      region: 'Đà Nẵng',
      phone: '0933444555', // internal booking rep -> MUST NOT leak
      publicHotelPhone: '0236 3556 999'
    },
    vaultHotel: {
      address: '11 Trường Sa, phường Ngũ Hành Sơn, Đà Nẵng',
      hotline: '0236 3556 999',
      province: 'Đà Nẵng'
    },
    includePayment: true,
    requestedAmount: 46000
  });

  assert.equal(res1.templateType, '17-CHOT');
  assert.ok(res1.bodyHtml.includes('11 Trường Sa, phường Ngũ Hành Sơn, Đà Nẵng'), 'Hotel address rendered under hotel name');
  assert.ok(res1.bodyHtml.includes('0236 3556 999'), 'Verified public hotel phone rendered under address');
  assert.equal(res1.bodyHtml.includes('0933444555'), false, 'Internal supplier booking rep phone MUST NOT leak');
  assert.equal(res1.bodyHtml.includes('0905123456'), false, 'Guest phone MUST NOT leak');
  assert.ok(res1.bodyHtml.includes('Thứ Bảy · Từ 15:00'), 'Verified check-in time inline in #EEF6F2 date strip');
  assert.ok(res1.bodyHtml.includes('Thứ Hai · Trước 12:00'), 'Verified check-out time inline in #EEF6F2 date strip');
  assert.equal(res1.bodyHtml.includes('Giờ nhận / trả phòng'), false, 'Must NOT render old separate Giờ nhận / trả phòng row');
  assert.ok(res1.bodyHtml.includes('Các yêu cầu đặc biệt được ghi nhận và sẽ đáp ứng tuỳ tình trạng phòng.'), 'Exact approved disclaimer');
  assert.ok(res1.bodyHtml.includes('Chúc anh/chị có một kỳ nghỉ trọn vẹn tại Đà Nẵng!'), 'Dynamic single-region greeting');
  assert.equal(PICTOGRAPHIC_EMOJI_RE.test(res1.bodyHtml), false, 'Zero Unicode emoji in HTML email');

  // 2) Missing hotel metadata & missing CI/CO times -> hide blank rows, NEVER guess 14:00/12:00, fallback wish!
  const resNoMeta = tplMod.buildCustomerConfirmationEmail({
    order: { orderCode: 'TIMESBK4826', guestRepName: 'Trần Thị B' },
    targetItem: {
      itemId: 'it_nometa',
      supplierName: 'Shilla Monogram',
      supplierCodeRef: '',
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      nights: 2,
      roomLines: [{ roomName: 'Superior', qty: 1 }]
    },
    includePayment: true,
    requestedAmount: 5000000
  });
  assert.equal(resNoMeta.templateType, 'initial-payment');
  assert.equal(resNoMeta.bodyHtml.includes('Đã xác nhận'), false, 'No CODE -> NEVER claim Đã xác nhận');
  assert.ok(resNoMeta.bodyHtml.includes('Đang chờ xác nhận'), 'Pending status shown cleanly');
  assert.ok(resNoMeta.bodyHtml.includes('Đề nghị thanh toán'), 'Uncoded payment mode includes payment block');
  assert.ok(resNoMeta.bodyHtml.includes('5.000.000 đ'));
  assert.equal(resNoMeta.bodyHtml.includes('14:00'), false, 'NEVER guess 14:00 check-in time');
  assert.equal(resNoMeta.bodyHtml.includes('12:00'), false, 'NEVER guess 12:00 check-out time');
  assert.ok(resNoMeta.bodyHtml.includes('Chúc anh/chị có một kỳ nghỉ trọn vẹn!'), 'Fallback wish when no region');

  // 3) Multi-hotel order across 2 regions -> separates each hotel cleanly + fallback wish!
  const resMulti = tplMod.buildCustomerConfirmationEmail({
    order: { orderCode: 'TIMESBK9900', guestRepName: 'Lê Minh' },
    items: [
      {
        itemId: 'h1',
        supplierName: 'KOI Resort Đà Nẵng',
        hotelAddress: '11 Trường Sa, Đà Nẵng',
        hotelPublicPhone: '0236 3556 999',
        hotelRegion: 'Đà Nẵng',
        supplierCodeRef: 'KOI01',
        checkIn: '2027-02-01',
        checkOut: '2027-02-03',
        nights: 2
      },
      {
        itemId: 'h2',
        supplierName: 'Regent Phú Quốc',
        hotelAddress: 'Bãi Trường, Phú Quốc',
        hotelPublicPhone: '0297 3880 000',
        hotelRegion: 'Phú Quốc',
        supplierCodeRef: 'REG02',
        checkIn: '2027-02-03',
        checkOut: '2027-02-05',
        nights: 2
      }
    ],
    showAllItems: true
  });
  assert.ok(resMulti.bodyHtml.includes('KOI Resort Đà Nẵng'));
  assert.ok(resMulti.bodyHtml.includes('11 Trường Sa, Đà Nẵng'));
  assert.ok(resMulti.bodyHtml.includes('0236 3556 999'));
  assert.ok(resMulti.bodyHtml.includes('KOI01'));
  assert.ok(resMulti.bodyHtml.includes('Regent Phú Quốc'));
  assert.ok(resMulti.bodyHtml.includes('Bãi Trường, Phú Quốc'));
  assert.ok(resMulti.bodyHtml.includes('0297 3880 000'));
  assert.ok(resMulti.bodyHtml.includes('REG02'));
  assert.ok(resMulti.bodyHtml.includes('Chúc anh/chị có một kỳ nghỉ trọn vẹn!'), 'Multi-region order uses generic fallback wish');
  assert.equal(resMulti.bodyHtml.includes('tại Đà Nẵng!'), false);
});

// ============================================================================
// TC05: M21 Frontend — TIMESBK4826 Uncoded 2 Buttons + Chỉnh sửa + Canvas PNG Parity
// ============================================================================
test('v6.11.77 [TC05] M21 Frontend: Uncoded TIMESBK4826 ALWAYS shows both "Gửi CODE" & "Gửi CODE + thanh toán", editable hotel/CI-CO/wish non-destructive, HTML === Canvas 2D PNG', withDom(1366, 768, async (win, doc) => {
  const emailMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const recorder = installCanvasRecorder(doc);
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  doc.body.appendChild(root);

  const sentPayloads = [];
  const masterSupplier = {
    supplierCode: 'KS_KOI_DN',
    name: 'KOI Resort & Residence Đà Nẵng',
    region: 'Đà Nẵng',
    address: '11 Trường Sa, phường Ngũ Hành Sơn, Đà Nẵng',
    publicHotelPhone: '0236 3556 999',
    phone: '0933444555' // internal sales rep -> must NEVER leak!
  };
  const masterSnapshot = JSON.stringify(masterSupplier);

  const order = {
    orderCode: 'TIMESBK4826',
    guestRepName: 'Nguyễn Văn A',
    guestPhone: '0905123456',
    customerEmail: 'khach@example.com',
    totalReceivable: 4600000,
    actualReceived: 0,
    remainingReceivable: 4600000
  };
  const uncodedItem = {
    itemId: 'item_4826_1',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    supplierCodeRef: '',
    supplierCodes: [],
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    nights: 2,
    adults: 2,
    children: 1,
    childAgesText: '8',
    entitlements: 'Ăn sáng',
    roomLines: [{ roomName: 'Deluxe Studio', qty: 1, bedType: 'Double', unitSell: 2300000 }]
  };

  try {
    const ctrl = emailMod.openCustomerEmailModal({
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
      bootstrap: { config: { activeDataEnv: 'live' } },
      suppliers: [masterSupplier],
      onToast: () => {},
      client: {
        sendCustomerEmail: async (payload) => {
          sentPayloads.push(payload);
          return { ok: true };
        }
      }
    }, {
      orderCode: 'TIMESBK4826',
      itemId: 'item_4826_1',
      order,
      item: uncodedItem,
      items: [uncodedItem],
      defaultMode: 'confirm'
    });
    await tick(45);

    const modal = root.querySelector('[data-ops-modal="customer-email"]');
    assert.ok(modal);

    // 1) BOTH compact buttons ALWAYS visible even when !hasCode (fixes live .74 TIMESBK4826 bug!)
    const modeRow = modal.querySelector('[data-cust-mode-row="true"]');
    assert.equal(modeRow.hidden, false, 'Mode row MUST remain visible when order has no CODE yet');
    const btnConfirm = modal.querySelector('[data-cust-template-mode="confirm"]');
    const btnPay = modal.querySelector('[data-cust-template-mode="confirm_payment"]');
    assert.equal(btnConfirm.textContent.trim(), 'Gửi CODE');
    assert.equal(btnPay.textContent.trim(), 'Gửi CODE + thanh toán');

    // Initial "Gửi CODE" without CODE: pending content (NO fake confirmation), auto-hydrated address/hotline/region, NO guessed 14:00/12:00!
    const html1 = modal.querySelector('[data-cust-html-preview="true"]').innerHTML;
    assert.ok(html1.includes('Thông tin đặt phòng'));
    assert.ok(html1.includes('Đang chờ xác nhận'));
    assert.equal(html1.includes('Đã xác nhận'), false, 'No CODE -> NEVER claim Đã xác nhận');
    assert.ok(html1.includes('11 Trường Sa, phường Ngũ Hành Sơn, Đà Nẵng'), 'Auto-hydrated hotel address');
    assert.ok(html1.includes('0236 3556 999'), 'Auto-hydrated public hotel phone');
    assert.equal(html1.includes('0933444555'), false, 'Internal supplier phone MUST NOT leak');
    assert.equal(html1.includes('0905123456'), false, 'Guest phone MUST NOT leak');
    assert.equal(html1.includes('14:00'), false, 'NEVER guess 14:00 when unverified');
    assert.equal(html1.includes('12:00'), false, 'NEVER guess 12:00 when unverified');
    assert.ok(html1.includes('Các yêu cầu đặc biệt được ghi nhận và sẽ đáp ứng tuỳ tình trạng phòng.'));
    assert.ok(html1.includes('Chúc anh/chị có một kỳ nghỉ trọn vẹn tại Đà Nẵng!'));
    assert.equal(html1.includes('Đề nghị thanh toán'), false);

    // 2) Switch to "Gửi CODE + thanh toán" while STILL uncoded -> shows payment bar + payment block + QR bar WITHOUT fake confirmation!
    btnPay.click();
    await tick(30);
    assert.equal(modal.querySelector('[data-cust-payment-summary-bar="true"]').hidden, false, 'Payment summary bar opens even without CODE');
    assert.equal(modal.querySelector('[data-customer-qr-bar="true"]').hidden, false, 'QR bar opens even without CODE');
    const html2 = modal.querySelector('[data-cust-html-preview="true"]').innerHTML;
    assert.equal(html2.includes('Đã xác nhận'), false, 'Still NO fake Đã xác nhận');
    assert.ok(html2.includes('Đề nghị thanh toán'));
    assert.ok(html2.includes('4.600.000 đ'));
    assert.ok(html2.includes('9991995119999'));

    // 3) Edit hotelAddress, hotelPublicPhone, checkInTime, checkOutTime, closingWish in Chỉnh sửa (non-destructive!)
    modal.querySelector('[data-action="toggle-edit-customer-body"]').click();
    const setField = (k, v) => {
      const inp = modal.querySelector(`[data-cust-modal-field="${k}"]`);
      assert.ok(inp, `Chỉnh sửa field ${k} must exist`);
      inp.value = v;
      inp.dispatchEvent(new win.Event('input', { bubbles: true }));
    };
    setField('hotelAddress', '11 Trường Sa, Ngũ Hành Sơn, Đà Nẵng (Cổng biển)');
    setField('hotelPublicPhone', '0236 3556 888');
    setField('checkInTime', '15:00');
    setField('checkOutTime', '12:00');
    setField('closingWish', 'Chúc gia đình anh có kỳ nghỉ thật vui tại Đà Nẵng!');
    await tick(30);

    const htmlEdited = modal.querySelector('[data-cust-html-preview="true"]').innerHTML;
    assert.ok(htmlEdited.includes('11 Trường Sa, Ngũ Hành Sơn, Đà Nẵng (Cổng biển)'));
    assert.ok(htmlEdited.includes('0236 3556 888'));
    assert.ok(htmlEdited.includes('Thứ Bảy · Từ 15:00'));
    assert.ok(htmlEdited.includes('Thứ Hai · Trước 12:00'));
    assert.ok(htmlEdited.includes('Chúc gia đình anh có kỳ nghỉ thật vui tại Đà Nẵng!'));
    assert.equal(JSON.stringify(masterSupplier), masterSnapshot, 'Chỉnh sửa MUST NEVER mutate master supplier record');

    // 4) Canvas 2D PNG renders the EXACT SAME edited content!
    const previewBuilt = emailMod.buildCustomerChotHtmlPreview({
      order,
      item: uncodedItem,
      items: [uncodedItem],
      mode: 'confirm_payment',
      requestedAmount: 4600000,
      displayOverrides: {
        hotelAddress: '11 Trường Sa, Ngũ Hành Sơn, Đà Nẵng (Cổng biển)',
        hotelPublicPhone: '0236 3556 888',
        checkInTime: '15:00',
        checkOutTime: '12:00',
        closingWish: 'Chúc gia đình anh có kỳ nghỉ thật vui tại Đà Nẵng!'
      }
    });
    const pngBlob = await emailMod.renderCustomerConfirmationCardToPngBlob(previewBuilt.cardModel, '', { doc });
    assert.ok(pngBlob instanceof Blob && pngBlob.type === 'image/png');
    const drawCanvas = recorder.canvases[recorder.canvases.length - 1];
    const allCanvasText = drawCanvas.__recordedOps.filter((o) => o.op === 'fillText').map((o) => o.text).join('\n');
    assert.ok(allCanvasText.includes('11 Trường Sa, Ngũ Hành Sơn, Đà Nẵng (Cổng biển)'), 'Canvas PNG must include edited address');
    assert.ok(allCanvasText.includes('0236 3556 888'), 'Canvas PNG must include edited public hotel phone');
    assert.ok(allCanvasText.includes('Thứ Bảy · Từ 15:00'), 'Canvas PNG must include inline check-in time');
    assert.ok(allCanvasText.includes('Thứ Hai · Trước 12:00'), 'Canvas PNG must include inline check-out time');
    assert.ok(allCanvasText.includes('Chúc gia đình anh có kỳ nghỉ thật vui tại Đà Nẵng!'), 'Canvas PNG must include edited closing wish');
    assert.ok(allCanvasText.includes('Các yêu cầu đặc biệt được ghi nhận và sẽ đáp ứng tuỳ tình trạng phòng.'));
    assert.ok(allCanvasText.includes('4.600.000 đ'));
    assert.equal(allCanvasText.includes('0905123456'), false);

    // 5) Send uncoded + payment email succeeds with includePayment: true
    modal.querySelector('[data-action="send-customer-modal-email"]').click();
    await tick(45);
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].includePayment, true);
    assert.equal(sentPayloads[0].templateMode, 'initial_payment');
    assert.equal(sentPayloads[0].displayOverrides.hotelPublicPhone, '0236 3556 888');
    assert.equal(sentPayloads[0].displayOverrides.checkInTime, '15:00');

    ctrl.close();
  } finally {
    recorder.restore();
    root.remove();
  }
}));

// ============================================================================
// TC06: M22 — Hotel Photo Prepend (All 3 Sources) + Per-Photo Crop + stopOnError:false
// ============================================================================
test('v6.11.77 [TC06] M22: Per-photo crop isolation (photoMeta[key]), prepend on all 3 sources, stopOnError:false retry & prompt4.js /api/hotel-media', async () => {
  const bhMod = await importEsm('src', 'views', 'BenchmarkHub.js');
  assert.equal(typeof bhMod.mergeHotelPhotoMeta, 'function');
  assert.equal(typeof bhMod.resolvePerPhotoFocal, 'function');

  const urlOldCover = 'https://ctv.timestravel.vn/api/media-img?k=hotels_h1%2Fold_cover.webp';
  const urlNewPhoto = 'https://ctv.timestravel.vn/api/media-img?k=hotels_h1%2Fnew_photo.webp';

  // 1) mergeHotelPhotoMeta preserves per-photo fit & position alongside roomLabel
  const mergedMeta = bhMod.mergeHotelPhotoMeta(
    {
      coverFit: 'contain',
      coverPosition: '20% 80%',
      photoMeta: {
        [urlOldCover]: { roomLabel: 'Deluxe', roomLabelVerified: true, fit: 'contain', position: '20% 80%' }
      }
    },
    null
  );
  // Old cover keeps its own crop
  const oldFocal = bhMod.resolvePerPhotoFocal(urlOldCover, mergedMeta, { coverFit: 'contain', coverPosition: '20% 80%' }, urlOldCover);
  assert.equal(oldFocal.coverFit, 'contain');
  assert.equal(oldFocal.coverPosition, '20% 80%');

  // New photo prepended to #1 MUST NOT inherit old cover's crop -> clean default cover / 50% 50%!
  const newFocal = bhMod.resolvePerPhotoFocal(urlNewPhoto, mergedMeta, { coverFit: 'contain', coverPosition: '20% 80%' }, urlOldCover);
  assert.equal(newFocal.coverFit, 'cover', 'New photo #1 must NEVER inherit old cover contain crop');
  assert.equal(newFocal.coverPosition, '50% 50%', 'New photo #1 must NEVER inherit old cover focal position');

  // 2) Verify BenchmarkHub.js source invariants for M22:
  const bhSrc = readRepo('src/views/BenchmarkHub.js');
  assert.match(bhSrc, /runWithConcurrency\(files,\s*3,[\s\S]*?stopOnError:\s*false/, 'Device upload must use concurrency=3 with stopOnError: false');
  assert.match(bhSrc, /const nextWorking = \[\.\.\.stagedItems,\s*\.\.\.prevWorkingSnapshot\]/, 'Device upload must prepend stagedItems to TOP');
  assert.match(bhSrc, /working = \[\s*newDriveItem,\s*\.\.\.working\.filter/, 'Drive/URL R2 import must prepend newDriveItem to TOP');
  assert.ok(bhSrc.includes('data-tt-pm-new-badge'), 'Must render subtle Ảnh mới badge in session');
  assert.ok(bhSrc.includes('scrollPhotoListToTop'), 'Must scroll photo list to top after adding photos');
  assert.ok(bhSrc.includes('data-tt-pm-retry-single'), 'Must render per-file Retry button for failed uploads');
  assert.ok(bhSrc.includes('getActiveCoverFocal'), 'Must read cover focal per photo key');
  assert.ok(bhSrc.includes('setActiveCoverFocal'), 'Must write cover focal per photo key');
  assert.equal(bhSrc.includes('lưu vào cuối Album'), false, 'Old append status text must be removed');

  // 3) Verify assets/prompt4.js AI Photo Helper normalizes save to /api/hotel-media & preserves per-photo crop
  const p4Src = readRepo('assets/prompt4.js');
  const aiSaveStart = p4Src.indexOf('function openAiPhotoHelperForHotel');
  assert.ok(aiSaveStart > 0);
  const aiSaveSlice = p4Src.slice(aiSaveStart, aiSaveStart + 3000);
  assert.ok(aiSaveSlice.includes('dedupePhotoUrls([...proposedUrls,...prevOrdered'), 'AI Photo Helper must prepend proposedUrls to TOP');
  assert.ok(aiSaveSlice.includes('fsClient.saveHotelMediaOrder(h.id,entryPatch,tok)'), 'AI Photo Helper must save via /api/hotel-media (saveHotelMediaOrder)');
  assert.ok(aiSaveSlice.includes('prevPhotoMeta[prevCoverUrl]'), 'AI Photo Helper must preserve old cover crop on old photo key');
  assert.ok(aiSaveSlice.includes('coverFit:nextCoverMeta.fit||\'cover\''), 'AI Photo Helper must reset top-level coverFit to new cover #1 own crop');
});

// ============================================================================
// TC07: Strict Hygiene Gate (Zero Emoji, Zero External CDN, Zero /functions/_lib/ in Browser)
// ============================================================================
test('v6.11.77 [TC07] Strict Hygiene Gate: ZERO Unicode Emoji, ZERO External CDN, ZERO /functions/_lib/ browser import across all 6 owned files', () => {
  const strictEmojiFiles = [
    'src/utils/OpsXlsxBuilder.js',
    'src/views/ops/OpsEmailPreviewView.js',
    'tests/v61177_t36_b2_xlsx_mail_photo.test.cjs'
  ];
  for (const rel of strictEmojiFiles) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
  for (const rel of ['functions/_lib/opsEmailTemplates.js', 'src/views/BenchmarkHub.js', 'assets/prompt4.js']) {
    const src = readRepo(rel);
    assert.equal(PICTOGRAPHIC_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
  for (const rel of ['src/utils/OpsXlsxBuilder.js', 'src/views/ops/OpsEmailPreviewView.js', 'src/views/BenchmarkHub.js', 'assets/prompt4.js']) {
    const src = readRepo(rel);
    assert.equal(/functions\/_lib\//.test(src), false, `Browser file ${rel} must NEVER import /functions/_lib/`);
  }
});
