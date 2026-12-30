'use strict';

/**
 * Times Travel CTV v6.11.60 — Wave 0 Shared Core Unit Tests (M35.05 Supplier Email + 5 Sales Push Copies)
 * Covers:
 *   1. Single-source-of-truth parity between functions/_lib/opsSchema.js and src/utils/OpsSupplierPicker.js
 *   2. 4 real Sheet sample rows: TUI BLUE Nha Trang (row 11), Marriott (row 111), Nava (row 208), VOCO (row 338)
 *   3. Strict preservation of 'Chốt theo Sales' label across status canonicalization, picker extraction & DOM UI
 *   4. Hard-block of unverified statuses (Cần rà / Chờ xác minh / Chưa xác minh / Chưa có / Chỉ xin giá / Từ chối / Không dùng)
 *   5. Hard-block of disallowed booking emails: Times internal, finance/accounting local-parts, OTA/agency domains & subdomains
 *   6. sanitizeSupplierBookingToAndCc: first valid TO, CC split (;/,/CRLF), dedupe, remove TO from CC, droppedTo/droppedCc
 *   7. 5 Sales push copy templates (chốt 17:34): created, confirmed, replied, receipt_qr, receipt_bank_transfer
 *      + unnamed/generic fallbacks + phone/NET/lợi nhuận defensive scrubbing + buildTingeePushCopy backward compatibility
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const loadEsm = (...parts) => import(repoFileUrl(...parts));

async function withDom(fn) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/', width: 1280, height: 860 });
  try {
    return await fn(win, win.document);
  } finally {
    await win.happyDOM.close();
  }
}

/* ==================== 1. Status Eligibility & Canonicalization ==================== */

test('M35.05 [1/6]: isAutoFillEligibleSupplierEmailStatus & canonicalizeSupplierEmailStatus preserve "Chốt theo Sales" and block unsafe statuses', async () => {
  const schema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const picker = await loadEsm('src', 'utils', 'OpsSupplierPicker.js');

  for (const mod of [schema, picker]) {
    const { isAutoFillEligibleSupplierEmailStatus, canonicalizeSupplierEmailStatus } = mod;

    // Eligible statuses
    assert.equal(isAutoFillEligibleSupplierEmailStatus('Đã xác minh'), true);
    assert.equal(isAutoFillEligibleSupplierEmailStatus('  đã   xác minh '), true);
    assert.equal(isAutoFillEligibleSupplierEmailStatus('Verified'), true);
    assert.equal(isAutoFillEligibleSupplierEmailStatus('Chốt theo Sales'), true);
    assert.equal(isAutoFillEligibleSupplierEmailStatus('CHỐT THEO SALES'), true);

    // Blocked statuses (even if mixed with other text)
    const blockedCases = [
      '',
      '   ',
      'Cần rà email',
      'Cần rà lại',
      'Chờ xác minh',
      'Chưa xác minh',
      'Chưa có email',
      'Chưa có',
      'Chỉ xin giá',
      'Email xin giá',
      'Từ chối',
      'Không dùng',
      'Đã xác minh (chỉ xin giá)',
      'Chốt theo Sales - cần rà lại'
    ];
    for (const raw of blockedCases) {
      assert.equal(isAutoFillEligibleSupplierEmailStatus(raw), false, `Must block "${raw}"`);
    }

    // Canonicalize WITH valid TO
    assert.equal(canonicalizeSupplierEmailStatus('Đã xác minh', 'rsvn@hotel.vn'), 'Đã xác minh');
    assert.equal(canonicalizeSupplierEmailStatus('verified', true), 'Đã xác minh');
    assert.equal(canonicalizeSupplierEmailStatus('Chốt theo Sales', 'rsvn@marriott.com'), 'Chốt theo Sales');
    assert.equal(canonicalizeSupplierEmailStatus('chốt theo sales', true), 'Chốt theo Sales');
    assert.equal(canonicalizeSupplierEmailStatus('Cần rà lại', 'rsvn@nava.vn'), 'Cần rà email');
    assert.equal(canonicalizeSupplierEmailStatus('Chưa có email', 'rsvn@voco.vn'), 'Chưa có email');
    assert.equal(canonicalizeSupplierEmailStatus('chỉ xin giá', 'quote@voco.vn'), 'Chỉ xin giá');
    assert.equal(canonicalizeSupplierEmailStatus('xin giá mùa cao điểm', 'quote@voco.vn'), 'Chỉ xin giá');
    assert.equal(canonicalizeSupplierEmailStatus('', 'rsvn@hotel.vn'), 'Chờ xác minh');
    assert.equal(canonicalizeSupplierEmailStatus('Đang liên hệ', 'rsvn@hotel.vn'), 'Đang liên hệ');

    // Canonicalize WITHOUT valid TO
    assert.equal(canonicalizeSupplierEmailStatus('Cần rà email', ''), 'Cần rà email');
    assert.equal(canonicalizeSupplierEmailStatus('Cần rà lại', false), 'Cần rà email');
    assert.equal(canonicalizeSupplierEmailStatus('Đã xác minh', ''), 'Chưa có email');
    assert.equal(canonicalizeSupplierEmailStatus('Chốt theo Sales', ''), 'Chưa có email');
    assert.equal(canonicalizeSupplierEmailStatus('', ''), 'Chưa có email');
  }
});

/* ==================== 2. Disallowed Supplier Booking Email Guard ==================== */

test('M35.05 [2/6]: isDisallowedSupplierBookingEmail blocks Times internal, finance/accounting & OTA/agency domains without false positives', async () => {
  const schema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const picker = await loadEsm('src', 'utils', 'OpsSupplierPicker.js');

  const disallowed = [
    // Malformed
    '',
    'not-an-email',
    'rsvn@localhost',
    'rsvn@hotel..com',
    'a b@hotel.com',
    // Times internal (@timestravel.vn & gmail aliases)
    'sales@timestravel.vn',
    'founder@timestravel.vn',
    'dieuhanh@mail.timestravel.vn',
    'book.timestravel@gmail.com',
    'sales12.timestravel@gmail.com',
    'sales.timestravel@gmail.com',
    'agm.timestravel@gmail.com',
    'dieuhanh.timestravel@gmail.com',
    'founder.timestravel@gmail.com',
    'ketoan.timestravel@gmail.com',
    'admin.timestravel@gmail.com',
    'ops.timestravel@gmail.com',
    'info.timestravel@gmail.com',
    // Finance / accounting local-parts
    'ketoan@hotel.vn',
    'ke.toan@resort.com',
    'kt.nhatrang@resort.vn',
    'accounting@marriott.com',
    'accountant.dn@hotel.vn',
    'accounts@voco.com',
    'account@hotel.vn',
    'finance@tuibluenhatrang.com',
    'fin-dept@hotel.vn',
    'taichinh@resort.vn',
    'tai.chinh@resort.vn',
    'billing@hotel.com',
    'invoice@hotel.com',
    'ar.danang@hotel.com',
    'ap_team@hotel.com',
    'congno@hotel.vn',
    'cong.no@hotel.vn',
    'payment@hotel.com',
    'payments@hotel.com',
    'treasury@hotel.com',
    'cashier@hotel.com',
    'chief.accountant@hotel.com',
    'thungan@hotel.vn',
    'thu.ngan@hotel.vn',
    // Disallowed OTA / agency domains + subdomains
    'sales@phuongngotravel.com',
    'booking@sub.phuongngotravel.com',
    'rsvn@mytour.vn',
    'rsvn@ivivu.com',
    'rsvn@chudu24.com',
    'rsvn@bestprice.vn',
    'rsvn@gotadi.com',
    'rsvn@tripi.vn',
    'rsvn@vntrip.vn',
    'rsvn@vietravel.com',
    'rsvn@saigontourist.net',
    'rsvn@vietnambooking.com',
    'rsvn@agoda.com',
    'noreply@mail.agoda.com',
    'rsvn@booking.com',
    'rsvn@expedia.com',
    'rsvn@klook.com',
    'rsvn@trip.com',
    'rsvn@traveloka.com'
  ];

  const allowed = [
    'reservations@tuibluenhatrang.com',
    'dos@tuibluenhatrang.com',
    'mhrs.dadmr.reservations@marriott.com',
    'rsvn@navahotel.vn',
    'reservations@vocodanang.com',
    'sales@ks.vn',
    'ops@ks.vn',
    'info@resort.vn',
    'booking@hotel.vn',
    'art.hotel@gmail.com',
    'april.nguyen@resort.vn',
    'fiona.tran@hotel.vn',
    'rsvn@mybooking.com',
    'sales@notatrip.com',
    'booking.resort.timestravelpartner@gmail.com'
  ];

  for (const mod of [schema, picker]) {
    for (const email of disallowed) {
      assert.equal(mod.isDisallowedSupplierBookingEmail(email), true, `Must block "${email}"`);
    }
    for (const email of allowed) {
      assert.equal(mod.isDisallowedSupplierBookingEmail(email), false, `Must allow "${email}"`);
    }
  }
});

/* ==================== 3. sanitizeSupplierBookingToAndCc & Dedupe ==================== */

test('M35.05 [3/6]: sanitizeSupplierBookingToAndCc picks 1st valid TO, strips disallowed & duplicate TO from CC, keeps server/client parity', async () => {
  const schema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const picker = await loadEsm('src', 'utils', 'OpsSupplierPicker.js');

  const rawTo = 'book.timestravel@gmail.com; RSVN@TuiBlueNhaTrang.com; backup@tuibluenhatrang.com; ketoan@tuibluenhatrang.com';
  const rawCc = [
    'rsvn@tuibluenhatrang.com, DOS@TuiBlueNhaTrang.com; sales@timestravel.vn',
    'finance@tuibluenhatrang.com\nsales@phuongngotravel.com\r\nsales@tuibluenhatrang.com; dos@tuibluenhatrang.com; invalid-email'
  ];

  const serverRes = schema.sanitizeSupplierBookingToAndCc(rawTo, rawCc);
  const clientRes = picker.sanitizeSupplierBookingToAndCc(rawTo, rawCc);

  assert.deepEqual(clientRes, serverRes, 'Client and server sanitizeSupplierBookingToAndCc must be 100% identical');
  assert.equal(serverRes.to, 'rsvn@tuibluenhatrang.com');
  assert.deepEqual(serverRes.ccList, ['dos@tuibluenhatrang.com', 'sales@tuibluenhatrang.com']);
  assert.equal(serverRes.ccText, 'dos@tuibluenhatrang.com; sales@tuibluenhatrang.com');
  assert.deepEqual(serverRes.droppedTo, [
    'book.timestravel@gmail.com',
    'backup@tuibluenhatrang.com',
    'ketoan@tuibluenhatrang.com'
  ]);
  assert.deepEqual(serverRes.droppedCc, [
    'sales@timestravel.vn',
    'finance@tuibluenhatrang.com',
    'sales@phuongngotravel.com',
    'invalid-email'
  ]);

  // normalizeSupplierCcText & normalizeSupplierCcSemicolonT30 also strip disallowed + TO dupes
  const normServer = schema.normalizeSupplierCcSemicolonT30(rawCc, 'rsvn@tuibluenhatrang.com');
  const normClient = picker.normalizeSupplierCcText(rawCc, 'rsvn@tuibluenhatrang.com');
  assert.equal(normServer, 'dos@tuibluenhatrang.com; sales@tuibluenhatrang.com');
  assert.equal(normClient, normServer);
});

/* ==================== 4. Four Real Sheet Sample Rows + Picker DOM Label Preservation ==================== */

test('M35.05 [4/6]: 4 real samples (TUI BLUE row 11, Marriott row 111, Nava row 208, VOCO row 338) across schema + OpsSupplierPicker DOM', async () => {
  const schema = await loadEsm('functions', '_lib', 'opsSchema.js');
  const picker = await loadEsm('src', 'utils', 'OpsSupplierPicker.js');

  // Row 11 — TUI BLUE Nha Trang: Đã xác minh, TO + CC (with TO duplicate & internal Times CC filtered out)
  const tuiBlueRow11 = {
    supplierCode: 'KS0011',
    name: 'TUI BLUE Nha Trang',
    region: 'Nha Trang',
    bookingEmail: 'reservations@tuibluenhatrang.com',
    bookingCcEmails: [
      'reservations@tuibluenhatrang.com',
      'dos@tuibluenhatrang.com',
      'sales12@timestravel.vn',
      'ketoan@tuibluenhatrang.com'
    ],
    emailVerified: true,
    emailVerifiedStatus: 'Đã xác minh'
  };

  // Row 111 — Marriott: Chốt theo Sales -> MUST auto-fill AND keep exact label 'Chốt theo Sales'
  const marriottRow111 = {
    supplierCode: 'KS0111',
    name: 'Danang Marriott Resort & Spa',
    region: 'Đà Nẵng',
    bookingEmail: 'mhrs.dadmr.reservations@marriott.com',
    bookingCcText: 'sales.dadmr@marriott.com; book.timestravel@gmail.com; rsvn@agoda.com',
    emailVerified: false,
    emailVerifiedStatus: 'Chốt theo Sales'
  };

  // Row 208 — Nava: Cần rà email -> MUST NOT auto-fill even if stale emailVerified=true
  const navaRow208 = {
    supplierCode: 'KS0208',
    name: 'Nava Hotel',
    region: 'Đà Nẵng',
    bookingEmail: 'sales@navahotel.vn',
    bookingCcEmails: ['ops@navahotel.vn'],
    emailVerified: true,
    emailVerifiedStatus: 'Cần rà email'
  };

  // Row 338 — VOCO: Chưa có email / chỉ có email xin giá cột J -> MUST NOT auto-fill
  const vocoRow338 = {
    supplierCode: 'KS0338',
    name: 'voco Ma Belle Danang',
    region: 'Đà Nẵng',
    bookingEmail: '',
    referenceEmail: 'quote@vocodanang.com',
    bookingCcEmails: ['sales@vocodanang.com'],
    emailVerified: false,
    emailVerifiedStatus: 'Chưa có email'
  };

  // Extra VOCO variant: has TO but marked 'Chỉ xin giá' -> blocked as needs_review
  const vocoQuoteOnly = {
    ...vocoRow338,
    bookingEmail: 'quote@vocodanang.com',
    emailVerified: true,
    emailVerifiedStatus: 'Chỉ xin giá'
  };

  // 1) Server classifySupplierEmailGroupT30
  assert.equal(schema.classifySupplierEmailGroupT30(tuiBlueRow11), 'verified');
  assert.equal(schema.classifySupplierEmailGroupT30(marriottRow111), 'verified');
  assert.equal(schema.classifySupplierEmailGroupT30(navaRow208), 'needs_review');
  assert.equal(schema.classifySupplierEmailGroupT30(vocoRow338), 'missing_to');
  assert.equal(schema.classifySupplierEmailGroupT30(vocoQuoteOnly), 'needs_review');
  assert.equal(
    schema.classifySupplierEmailGroupT30({
      bookingEmail: 'sales@phuongngotravel.com',
      emailVerified: true,
      emailVerifiedStatus: 'Đã xác minh'
    }),
    'missing_to'
  );

  // 2) Client extractVerifiedSupplierEmails & getSupplierEmailStatusBadgeLabel
  const tuiInfo = picker.extractVerifiedSupplierEmails(tuiBlueRow11);
  assert.equal(tuiInfo.verified, true);
  assert.equal(tuiInfo.to, 'reservations@tuibluenhatrang.com');
  assert.deepEqual(tuiInfo.ccList, ['dos@tuibluenhatrang.com']);
  assert.equal(tuiInfo.ccText, 'dos@tuibluenhatrang.com');
  assert.equal(tuiInfo.statusLabel, 'Đã xác minh');
  assert.equal(picker.getSupplierEmailStatusBadgeLabel(tuiBlueRow11), 'Đã xác minh');

  const marriottInfo = picker.extractVerifiedSupplierEmails(marriottRow111);
  assert.equal(marriottInfo.verified, true);
  assert.equal(marriottInfo.to, 'mhrs.dadmr.reservations@marriott.com');
  assert.deepEqual(marriottInfo.ccList, ['sales.dadmr@marriott.com']);
  assert.equal(marriottInfo.ccText, 'sales.dadmr@marriott.com');
  assert.equal(marriottInfo.statusLabel, 'Chốt theo Sales');
  assert.equal(picker.getSupplierEmailStatusBadgeLabel(marriottRow111), 'Chốt theo Sales');

  const marriottPatch = picker.buildCleanSupplierSwitchPatch(marriottRow111);
  assert.equal(marriottPatch.bookingEmail, 'mhrs.dadmr.reservations@marriott.com');
  assert.equal(marriottPatch.bookingCcText, 'sales.dadmr@marriott.com');
  assert.equal(marriottPatch.emailVerified, true);
  assert.equal(marriottPatch.emailStatusLabel, 'Chốt theo Sales');

  const navaInfo = picker.extractVerifiedSupplierEmails(navaRow208);
  assert.equal(navaInfo.verified, false);
  assert.equal(navaInfo.to, '');
  assert.equal(navaInfo.emailGroup, 'needs_review');
  assert.equal(navaInfo.statusLabel, 'Cần rà email');
  assert.equal(picker.getSupplierEmailStatusBadgeLabel(navaRow208), 'Cần rà email');

  const vocoInfo = picker.extractVerifiedSupplierEmails(vocoRow338);
  assert.equal(vocoInfo.verified, false);
  assert.equal(vocoInfo.to, '');
  assert.equal(vocoInfo.emailGroup, 'missing_to');
  assert.equal(vocoInfo.statusLabel, 'Chưa có email');
  assert.equal(picker.getSupplierEmailStatusBadgeLabel(vocoRow338), 'Chưa có email');

  const vocoQuoteInfo = picker.extractVerifiedSupplierEmails(vocoQuoteOnly);
  assert.equal(vocoQuoteInfo.verified, false);
  assert.equal(vocoQuoteInfo.to, '');
  assert.equal(vocoQuoteInfo.emailGroup, 'needs_review');
  assert.equal(vocoQuoteInfo.statusLabel, 'Chỉ xin giá');

  // 3) OpsSupplierPicker DOM displays exact statusLabel ('Chốt theo Sales' NOT hardcoded 'Email đã xác minh')
  await withDom((win, doc) => {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const handle = picker.mountOpsSupplierPicker(host, {
      doc,
      getSuppliers: () => [tuiBlueRow11, marriottRow111, navaRow208, vocoRow338],
      initialSupplier: marriottRow111
    });

    const meta = host.querySelector('.ops-sup-picker-meta');
    assert.ok(meta.textContent.includes('Chốt theo Sales'), `Meta must show "Chốt theo Sales", got: ${meta.textContent}`);
    assert.ok(!meta.textContent.includes('Email đã xác minh'), 'Meta must NOT hardcode "Email đã xác minh" for Chốt theo Sales');

    // Open dropdown for Marriott and check item sub-label
    handle.input.value = 'Marriott';
    handle.input.dispatchEvent(new win.Event('focus', { bubbles: true }));
    const item = host.querySelector('.ops-sup-picker-item');
    assert.ok(item, 'Dropdown item should render');
    assert.ok(item.textContent.includes('Chốt theo Sales'), `Dropdown item must show "Chốt theo Sales", got: ${item.textContent}`);
    assert.ok(!item.textContent.includes('Email đã xác minh'), 'Dropdown item must NOT hardcode "Email đã xác minh"');

    handle.destroy();
  });
});

/* ==================== 5. Five Sales Push Copy Templates (chốt 17:34) ==================== */

test('M35.05 [5/6]: 5 Sales push copy templates (created, confirmed, replied, receipt_qr, receipt_bank_transfer) + unnamed fallbacks', async () => {
  const {
    buildSalesReceiptPushCopy,
    buildSalesCtvEventPushCopy,
    buildTingeePushCopy
  } = await loadEsm('functions', '_lib', 'opsSchema.js');

  // 1) created — named CTV (also strips duplicate leading 'CTV ')
  const c1 = buildSalesCtvEventPushCopy({
    eventKind: 'created',
    actorName: 'Minh Anh',
    sourceType: 'ctv',
    hotelName: 'KOI Đà Nẵng',
    dateRange: '02–04/01',
    roomCount: 2
  });
  assert.equal(c1.title, 'Yêu cầu mới từ CTV Minh Anh');
  assert.equal(c1.body, 'KOI Đà Nẵng · 02–04/01 · 2 phòng');
  assert.equal(c1.title.includes('\n'), false);
  assert.equal(c1.body.includes('\n'), false);

  const c1DupPrefix = buildSalesCtvEventPushCopy({
    eventKind: 'created',
    actorName: 'CTV Lan Anh',
    sourceType: 'ctv',
    hotelName: 'KOI Đà Nẵng',
    dateRange: '02–04/01',
    roomCount: '3 phòng'
  });
  assert.equal(c1DupPrefix.title, 'Yêu cầu mới từ CTV Lan Anh');
  assert.equal(c1DupPrefix.body, 'KOI Đà Nẵng · 02–04/01 · 3 phòng');

  // 1b) created — named direct customer
  const c1Direct = buildSalesCtvEventPushCopy({
    eventKind: 'created',
    actorName: 'Nguyễn Hoàng Nam',
    sourceType: 'direct',
    hotelName: 'Furama Resort',
    dateRange: '10–12/05',
    roomCount: 1
  });
  assert.equal(c1Direct.title, 'Yêu cầu mới từ Nguyễn Hoàng Nam');
  assert.equal(c1Direct.body, 'Furama Resort · 10–12/05 · 1 phòng');

  // 1c) created — unnamed / generic / phone / email actor fallbacks
  for (const badActor of ['', '   ', 'CTV', 'Khách lẻ', '0901234567', 'ctv.user@gmail.com']) {
    const fbCtv = buildSalesCtvEventPushCopy({
      eventKind: 'created',
      actorName: badActor,
      sourceType: 'ctv'
    });
    assert.equal(fbCtv.title, 'Yêu cầu mới – CTV gửi yêu cầu', `CTV fallback failed for "${badActor}"`);
    assert.equal(fbCtv.body, 'Bấm để xem chi tiết');

    const fbDirect = buildSalesCtvEventPushCopy({
      eventKind: 'created',
      actorName: badActor,
      sourceType: 'customer'
    });
    assert.equal(fbDirect.title, 'Yêu cầu mới – Khách lẻ gửi yêu cầu', `Direct fallback failed for "${badActor}"`);
    assert.equal(fbDirect.body, 'Bấm để xem chi tiết');
  }

  // 2) confirmed
  const c2 = buildSalesCtvEventPushCopy({
    eventKind: 'confirmed',
    actorName: 'Trần Thu Hà',
    hotelName: 'KOI Đà Nẵng',
    dateRange: '02–04/01',
    orderCode: 'TIMESBK3826'
  });
  assert.equal(c2.title, 'Khách đã chốt đơn');
  assert.equal(c2.body, 'Trần Thu Hà · KOI Đà Nẵng · 02–04/01');

  const c2FallbackOrder = buildSalesCtvEventPushCopy({
    eventKind: 'confirmed',
    actorName: '',
    hotelName: '',
    dateRange: '',
    orderCode: 'TIMESBK3826'
  });
  assert.equal(c2FallbackOrder.title, 'Khách đã chốt đơn');
  assert.equal(c2FallbackOrder.body, 'TIMESBK3826');

  const c2FallbackEmpty = buildSalesCtvEventPushCopy({ eventKind: 'confirmed' });
  assert.equal(c2FallbackEmpty.title, 'Khách đã chốt đơn');
  assert.equal(c2FallbackEmpty.body, 'Bấm để xem chi tiết');

  // 3) replied
  const c3 = buildSalesCtvEventPushCopy({
    eventKind: 'replied',
    actorName: 'Minh Anh',
    orderCode: 'TIMESBK3826',
    hotelName: 'KOI Đà Nẵng'
  });
  assert.equal(c3.title, 'Có phản hồi mới');
  assert.equal(c3.body, 'Minh Anh · TIMESBK3826 · KOI Đà Nẵng');

  const c3Fallback = buildSalesCtvEventPushCopy({ eventKind: 'replied' });
  assert.equal(c3Fallback.title, 'Có phản hồi mới');
  assert.equal(c3Fallback.body, 'Bấm để xem chi tiết');

  // 4) receipt_qr (including 10.000.000đ which must NOT be mangled by phone regex!)
  const rQr = buildSalesReceiptPushCopy({
    orderCode: 'TIMESBK3826',
    amountReceived: 1_000_000,
    receiptSource: 'qr'
  });
  assert.equal(rQr.title, 'Đã thu tiền QR');
  assert.equal(rQr.body, 'TIMESBK3826 · 1.000.000đ');
  assert.equal(rQr.eventKind, 'receipt_qr');

  const rQrBig = buildSalesReceiptPushCopy({
    orderCode: 'TIMESBK3826',
    amountReceived: 10_000_000,
    receiptSource: 'qr'
  });
  assert.equal(rQrBig.body, 'TIMESBK3826 · 10.000.000đ');

  // 5) receipt_bank_transfer
  const rBank = buildSalesReceiptPushCopy({
    orderCode: 'timesbk3826',
    amountReceived: 1_000_000,
    receiptSource: 'bank_transfer'
  });
  assert.equal(rBank.title, 'Đã thu tiền chuyển khoản');
  assert.equal(rBank.body, 'TIMESBK3826 · 1.000.000đ · Đã đối soát');
  assert.equal(rBank.eventKind, 'receipt_bank_transfer');

  // Backward compatibility: buildTingeePushCopy MUST remain unchanged for legacy tests
  const legacyPartial = buildTingeePushCopy({
    orderCode: 'TIMESBK3826',
    amountReceived: 5_000_000,
    remainingReceivable: 3_000_000
  });
  assert.equal(legacyPartial.title, 'Đã nhận tiền');
  const legacyFull = buildTingeePushCopy({
    orderCode: 'TIMESBK3826',
    amountReceived: 3_000_000,
    remainingReceivable: 0
  });
  assert.equal(legacyFull.title, 'Đã thanh toán đủ');
});

/* ==================== 6. Defensive Phone / NET / Lợi Nhuận Scrubbing ==================== */

test('M35.05 [6/6]: Push copy builders scrub leaked phone numbers, NET cost, lợi nhuận & số dư tài khoản from every field', async () => {
  const { buildSalesCtvEventPushCopy, buildSalesReceiptPushCopy } = await loadEsm('functions', '_lib', 'opsSchema.js');

  const scrubbed = buildSalesCtvEventPushCopy({
    eventKind: 'created',
    actorName: 'Nguyễn Lan (+84 905 123 456)',
    sourceType: 'ctv',
    hotelName: 'KOI Đà Nẵng - NET 1.850.000đ - lợi nhuận 350k - Số dư tài khoản 50tr - 0901.234.567',
    dateRange: '02–04/01',
    roomCount: 2
  });

  const combined = `${scrubbed.title} ${scrubbed.body}`;
  assert.equal(scrubbed.title, 'Yêu cầu mới từ CTV Nguyễn Lan');
  assert.equal(scrubbed.body, 'KOI Đà Nẵng · 02–04/01 · 2 phòng');
  assert.equal(/(?:\+?84|0)\s*[\d.\-\s]{8,12}/.test(combined), false, `Phone leaked: ${combined}`);
  assert.equal(/\bnet\b/i.test(combined), false, `NET leaked: ${combined}`);
  assert.equal(/lợi\s*nhuận/i.test(combined), false, `Profit leaked: ${combined}`);
  assert.equal(/s[ốo]\s*d[ưuu]|50tr/i.test(combined), false, `Account balance leaked: ${combined}`);

  // Standalone balance text is scrubbed 100% on backend (parity with sw.js)
  const balanceOnly = buildSalesCtvEventPushCopy({
    eventKind: 'replied',
    actorName: 'Minh Anh',
    orderCode: 'TIMESBK3826',
    hotelName: 'Số dư tài khoản 50tr'
  });
  assert.equal(balanceOnly.title, 'Có phản hồi mới');
  assert.equal(balanceOnly.body, 'Minh Anh · TIMESBK3826');
  assert.equal(/s[ốo]\s*d[ưuu]|t[àa]i\s*kho[ảa]n|50tr/i.test(`${balanceOnly.title} ${balanceOnly.body}`), false);

  // Receipt push copy also scrubs accidental phone/NET/số dư in orderCode
  const receiptScrubbed = buildSalesReceiptPushCopy({
    orderCode: 'TIMESBK3826 0987-654-321 NET 2tr Số dư tài khoản 50tr',
    amountReceived: 2_500_000,
    receiptSource: 'bank_transfer'
  });
  assert.equal(receiptScrubbed.title, 'Đã thu tiền chuyển khoản');
  assert.equal(receiptScrubbed.body, 'TIMESBK3826 · 2.500.000đ · Đã đối soát');
});
