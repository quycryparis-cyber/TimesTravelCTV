'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

// Independent IEEE 802.3 CRC-32 verifier for PNG chunks
const VERIFY_CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function verifyCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = VERIFY_CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function readUint32Be(arr, off) {
  return (((arr[off] << 24) | (arr[off + 1] << 16) | (arr[off + 2] << 8) | arr[off + 3]) >>> 0);
}

test('Wave 0 [1/7]: opsSchema.js — 5 canonical branches (HQ separate from ONLINE), formatPublicStaffTitle, pricingStatus (no null->0), XSS sanitizer & Magic Bytes', async () => {
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');

  // 1a. 5 Canonical branches & strict HQ vs ONLINE separation
  assert.deepEqual(schema.OPS_CANONICAL_BRANCH_CODES, ['HQ', 'VPHN', 'VPĐN', 'VPPT', 'ONLINE']);
  assert.equal(schema.OPS_BRANCH_LABELS.HQ, 'Trụ sở');
  assert.equal(schema.OPS_BRANCH_LABELS.VPHN, 'VP Hà Nội');
  assert.equal(schema.OPS_BRANCH_LABELS['VPĐN'], 'VP Đà Nẵng');
  assert.equal(schema.OPS_BRANCH_LABELS.VPPT, 'VP Phú Thọ');
  assert.equal(schema.OPS_BRANCH_LABELS.ONLINE, 'Online');

  for (const hqAlias of ['HQ', 'hq', 'TRỤ SỞ', 'Trụ sở', 'TRU SO', 'Trụ sở chính', 'HEAD_OFFICE', 'head office']) {
    assert.equal(schema.formatCanonicalBranchCode(hqAlias), 'HQ', `Alias "${hqAlias}" must map to HQ`);
    assert.equal(schema.formatBranchDisplayLabel(hqAlias), 'Trụ sở');
  }
  assert.equal(schema.formatCanonicalBranchCode('ONLINE'), 'ONLINE');
  assert.equal(schema.formatCanonicalBranchCode('Online'), 'ONLINE');
  assert.notEqual(schema.formatCanonicalBranchCode('ONLINE'), 'HQ');
  assert.equal(schema.formatBranchDisplayLabel('ONLINE'), 'Online');
  assert.equal(schema.formatCanonicalBranchCode('VP Hà Nội'), 'VPHN');
  assert.equal(schema.formatCanonicalBranchCode('VP Đà Nẵng'), 'VPĐN');
  assert.equal(schema.formatCanonicalBranchCode('VP Phú Thọ'), 'VPPT');

  // 1b. formatPublicStaffTitle — ZERO "thử việc" / "thực tập" / "intern" leaked externally for ANY department
  assert.equal(schema.formatPublicStaffTitle('Sales thử việc', 'sales'), 'Sales');
  assert.equal(schema.formatPublicStaffTitle('NVKD thử việc', 'sales'), 'Sales');
  assert.equal(schema.formatPublicStaffTitle('Thử việc - Sales', 'sales'), 'Sales');
  assert.equal(schema.formatPublicStaffTitle('Sales (Thử việc)', ''), 'Sales');
  assert.equal(schema.formatPublicStaffTitle('Nhân viên thử việc', ''), 'Sales');
  assert.equal(schema.formatPublicStaffTitle('Thực tập sinh', ''), 'Sales');
  assert.equal(schema.formatPublicStaffTitle('Probation', 'sales'), 'Sales');
  assert.equal(schema.formatPublicStaffTitle('Kế toán thử việc', 'accountant'), 'Kế toán');
  assert.equal(schema.formatPublicStaffTitle('Kế toán (Thử việc)', 'accountant'), 'Kế toán');
  assert.equal(schema.formatPublicStaffTitle('Sản phẩm thử việc', 'product'), 'Sản phẩm');
  assert.equal(schema.formatPublicStaffTitle('Điều hành thực tập', 'operator'), 'Điều hành');
  assert.equal(schema.formatPublicStaffTitle('Marketing Intern', 'marketing'), 'Marketing');
  assert.equal(schema.formatPublicStaffTitle('Hành chính - Nhân sự (thử việc)', ''), 'Hành chính - Nhân sự');
  assert.equal(schema.formatPublicStaffTitle('IT Intern', 'it'), 'IT');
  assert.equal(schema.formatPublicStaffTitle('Trưởng phòng Sales', 'manager'), 'Trưởng phòng Sales');

  for (const raw of [
    'Sales thử việc', 'Kế toán thử việc', 'Sản phẩm thử việc',
    'Marketing thực tập sinh', 'IT Intern', 'Thử việc - Điều hành', 'Probation'
  ]) {
    const out = schema.formatPublicStaffTitle(raw, '');
    assert.equal(/thử\s*việc|thu\s*viec|probation|thực\s*tập|thuc\s*tap|intern/i.test(out), false, `Must strip probation from "${raw}" -> "${out}"`);
  }

  // 1c. ORDER_PRICING_STATUSES, hasValidSellPrice & computeOrderPricingStatus (NEVER coerces null -> 0)
  assert.deepEqual(schema.ORDER_PRICING_STATUSES, {
    PENDING_PRICE: 'PENDING_PRICE',
    PARTIAL_PRICE: 'PARTIAL_PRICE',
    COMPLETE: 'COMPLETE'
  });

  const pendingOrder = { orderCode: 'TIMESBK9901', totalReceivable: null, totalNet: null };
  assert.equal(schema.hasValidSellPrice(pendingOrder), false);
  assert.equal(schema.computeOrderPricingStatus(pendingOrder), 'PENDING_PRICE');
  assert.equal(pendingOrder.totalReceivable, null, 'Must preserve null, NEVER mutate or coerce to 0');

  assert.equal(schema.hasValidSellPrice({ totalReceivable: undefined }), false);
  assert.equal(schema.hasValidSellPrice({ totalReceivable: '' }), false);
  assert.equal(schema.hasValidSellPrice({ totalReceivable: 0 }), false);
  assert.equal(schema.computeOrderPricingStatus({ totalReceivable: undefined }), 'PENDING_PRICE');

  const partialOrder = { orderCode: 'TIMESBK9902', totalReceivable: 5500000, netMissingCount: 1 };
  assert.equal(schema.hasValidSellPrice(partialOrder), true);
  assert.equal(schema.computeOrderPricingStatus(partialOrder), 'PARTIAL_PRICE');

  const completeOrder = { orderCode: 'TIMESBK9903', totalReceivable: 5500000, totalNet: 4800000, netMissingCount: 0 };
  assert.equal(schema.hasValidSellPrice(completeOrder), true);
  assert.equal(schema.computeOrderPricingStatus(completeOrder), 'COMPLETE');

  // 1d. sanitizeEmailSignatureHtml — allows safe formatting & cid:, blocks XSS / on* / javascript: / data: / url() / SVG
  const dirtyHtml = [
    '<div style="font-family: Arial; color: #7A1638; background-image: url(https://evil.test/x.png); position: fixed;">',
    '  <p onclick="alert(1)"><strong>Nguyễn Lan</strong> — <em>Sales</em></p>',
    '  <script>alert("xss")</script>',
    '  <svg onload="alert(2)"><circle r="10"/></svg>',
    '  <a href="javascript:alert(3)" onmouseover="alert(4)">Bad Link</a>',
    '  <a href="https://timestravel.vn" target="_blank">Website</a>',
    '  <img src="cid:tt-sig-1@timestravel.vn" alt="Logo" width="180" height="60" onerror="alert(5)">',
    '  <img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" alt="SVGData">',
    '  <img src="https://evil.test/logo.svg" alt="RemoteSvg">',
    '  <img src="data:image/png;base64,iVBORw0KGgo=" alt="DataPngBlocked">',
    '</div>'
  ].join('\n');
  const cleanHtml = schema.sanitizeEmailSignatureHtml(dirtyHtml);
  assert.ok(cleanHtml.includes('<strong>Nguyễn Lan</strong>'));
  assert.ok(cleanHtml.includes('<em>Sales</em>'));
  assert.ok(cleanHtml.includes('href="https://timestravel.vn"'));
  assert.ok(cleanHtml.includes('src="cid:tt-sig-1@timestravel.vn"'));
  assert.ok(cleanHtml.includes('color: #7A1638'));
  assert.equal(/<script/i.test(cleanHtml), false);
  assert.equal(/<svg/i.test(cleanHtml), false);
  assert.equal(/on(?:click|load|error|mouseover)\s*=/i.test(cleanHtml), false);
  assert.equal(/javascript:/i.test(cleanHtml), false);
  assert.equal(/data:/i.test(cleanHtml), false);
  assert.equal(/url\s*\(/i.test(cleanHtml), false);
  assert.equal(/logo\.svg/i.test(cleanHtml), false);
  assert.equal(/position\s*:/i.test(cleanHtml), false);

  // 1e. validateImageMagicBytes — real PNG/JPG/WebP/GIF pass; SVG / HTML / polyglots blocked
  const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
  const validJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00]);
  const validWebp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
  const validGif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x3b]);

  assert.equal(schema.validateImageMagicBytes(validPng).ok, true);
  assert.equal(schema.validateImageMagicBytes(validPng).mime, 'image/png');
  assert.equal(schema.validateImageMagicBytes(validJpg).ok, true);
  assert.equal(schema.validateImageMagicBytes(validJpg).mime, 'image/jpeg');
  assert.equal(schema.validateImageMagicBytes(validWebp).ok, true);
  assert.equal(schema.validateImageMagicBytes(validWebp).mime, 'image/webp');
  assert.equal(schema.validateImageMagicBytes(validGif).ok, true);
  assert.equal(schema.validateImageMagicBytes(validGif).mime, 'image/gif');

  const rawSvg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const gifSvgPolyglot = new TextEncoder().encode('GIF89a/*<svg onload=alert(1)>*/');
  const pngScriptPolyglot = new Uint8Array([...validPng, ...new TextEncoder().encode('<script>alert(1)</script>')]);
  const htmlFakePng = new TextEncoder().encode('<!DOCTYPE html><html><body>fake</body></html>');

  assert.equal(schema.validateImageMagicBytes(rawSvg, { declaredMime: 'image/png' }).ok, false);
  assert.equal(schema.validateImageMagicBytes(gifSvgPolyglot).ok, false);
  assert.equal(schema.validateImageMagicBytes(pngScriptPolyglot).ok, false);
  assert.equal(schema.validateImageMagicBytes(htmlFakePng).ok, false);
  assert.equal(schema.validateImageMagicBytes(validPng, { declaredMime: 'image/svg+xml' }).ok, false);
});

test('Wave 0 [2/7]: opsFinanceSchema.js — isVerifiedCashVoucher & canExportOfficialReceiptPdf (locks PT1000, preserves valid legacy PT)', async () => {
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  // Unverified PT1000 variants (customer sent UNC, accountant has NOT confirmed bank money) -> HARD BLOCKED
  const blockedSamples = [
    null,
    undefined,
    {},
    { voucherNo: 'PTC0001', voucherType: 'PTC', status: 'pending', bankTxId: 'TX1', amount: 5000000 },
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'pending_verify', orderCode: 'TIMESBK100', amount: 5000000, paymentMethod: 'bank_transfer' },
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'active', isVerified: false, bankTxId: 'TX1', orderCode: 'TIMESBK100', amount: 5000000 },
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'active', exportablePdf: false, bankTxId: 'TX1', orderCode: 'TIMESBK100', amount: 5000000 },
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'active', orderCode: 'TIMESBK100', amount: 5000000, paymentMethod: 'bank_transfer' }, // Missing bankTxId & isVerified !== true!
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'unverified', orderCode: 'TIMESBK100', amount: 5000000 },
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'draft', bankTxId: 'TX1', orderCode: 'TIMESBK100', amount: 5000000 },
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'voided', bankTxId: 'TX1', orderCode: 'TIMESBK100', amount: 5000000 },
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'cancelled', bankTxId: 'TX1', orderCode: 'TIMESBK100', amount: 5000000 },
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'active', bankTxId: 'TX1', orderCode: 'TIMESBK100', allocationStatus: 'unallocated', amount: 5000000 },
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'active', bankTxId: 'TX1', orderCode: 'TIMESBK100', allocationStatus: 'pending_allocation', amount: 5000000 },
    { voucherNo: 'PT1001', voucherType: 'PT', status: 'active', paymentMethod: 'cash', amount: 2000000 } // Cash without approval/createdBy
  ];

  for (const sample of blockedSamples) {
    assert.equal(fin.isVerifiedCashVoucher(sample), false, `Expected isVerifiedCashVoucher=false for ${JSON.stringify(sample)}`);
    assert.equal(fin.canExportOfficialReceiptPdf(sample), false, `Expected canExportOfficialReceiptPdf=false for ${JSON.stringify(sample)}`);
  }

  // Valid legacy & verified PT vouchers -> MUST NOT false-lock
  const allowedSamples = [
    { voucherNo: 'PT0001', voucherType: 'PT', status: 'active', bankTxId: 'GD0001', orderCode: 'TIMESBK100', amount: 5000000, paymentMethod: 'bank_transfer' },
    { voucherNo: 'PT0002', voucherType: 'PT', status: 'active', linkedBankTxId: 'GD0002', orderCode: 'TIMESBK100', amount: 5000000 },
    { voucherNo: 'PT0003', voucherType: 'PT', status: 'active', reconcileIdemKey: 'rec_123456', orderCode: 'TIMESBK100', amount: 5000000 },
    { voucherNo: 'PT0004', voucherType: 'PT', status: 'active', sourcePtcVoucherNo: 'PTC0009', orderCode: 'TIMESBK100', amount: 5000000 },
    { voucherNo: 'PT0005', voucherType: 'PT', status: 'active', isVerifiedDynamicQr: true, orderCode: 'TIMESBK100', amount: 5000000 },
    { voucherNo: 'PT0006', voucherType: 'PT', status: 'active', isVerified: true, orderCode: 'TIMESBK100', amount: 5000000 },
    { voucherNo: 'PT0007', voucherType: 'PT', status: 'confirmed', paymentMethod: 'cash', createdBy: 'kt@timestravel.vn', orderCode: 'TIMESBK100', amount: 3000000 },
    { voucherNo: 'PT0008', voucherType: 'PT', status: 'active', approvalStatus: 'approved', paymentMethod: 'CASH', createdBy: 'kt@timestravel.vn', orderCode: 'TIMESBK100', amount: 3000000 },
    { voucherNo: 'PC0001', voucherType: 'PC', status: 'active', orderCode: 'TIMESBK100', amount: 4000000 }
  ];

  for (const sample of allowedSamples) {
    assert.equal(fin.isVerifiedCashVoucher(sample), true, `Expected isVerifiedCashVoucher=true for ${sample.voucherNo}`);
    assert.equal(fin.canExportOfficialReceiptPdf(sample), true, `Expected canExportOfficialReceiptPdf=true for ${sample.voucherNo}`);
  }
});

test('Wave 0 [3/7]: opsPolicyGuards.js — assertSignatureImageWriteAuthorized (internal staff self-write, Founder company override, CTV/Pilot/IDOR hard block)', async () => {
  const guards = await importEsm('functions', '_lib', 'opsPolicyGuards.js');

  // Active internal staff writing to own staffId -> ALLOWED with locked prefix
  for (const role of ['sales', 'ops_accountant', 'manager', 'product_staff', 'operator']) {
    const res = guards.assertSignatureImageWriteAuthorized(
      { email: `${role}@timestravel.vn`, staffId: 'NV010', staffRole: role, active: true },
      'NV010',
      { slot: 1, ext: 'png' }
    );
    assert.equal(res.ok, true, `Active ${role} must be allowed to write own signature`);
    assert.equal(res.allowedPrefix, 'signatures/NV010/');
    assert.equal(res.r2Key, 'signatures/NV010/slot_1.png');
  }

  // Sales trying IDOR on another staffId -> 403 FORBIDDEN
  const idor = guards.assertSignatureImageWriteAuthorized(
    { email: 'sales1@timestravel.vn', staffId: 'NV010', staffRole: 'sales', active: true },
    'NV011',
    { slot: 1, ext: 'png' }
  );
  assert.equal(idor.ok, false);
  assert.equal(idor.status, 403);
  assert.equal(idor.reason, 'SIGNATURE_IDOR_BLOCKED');

  // Sales trying company branding -> 403 FORBIDDEN
  const compBySales = guards.assertSignatureImageWriteAuthorized(
    { email: 'sales1@timestravel.vn', staffId: 'NV010', staffRole: 'sales', active: true },
    'COMPANY',
    { slot: 1, ext: 'png' }
  );
  assert.equal(compBySales.ok, false);
  assert.equal(compBySales.status, 403);

  // Founder / SuperAdmin writing company branding or another staff -> ALLOWED
  const founderComp = guards.assertSignatureImageWriteAuthorized(
    { email: 'book.timestravel@gmail.com', staffId: 'NV001', staffRole: 'super_admin', isSuperAdmin: true, active: true },
    'COMPANY',
    { slot: 2, ext: 'webp' }
  );
  assert.equal(founderComp.ok, true);
  assert.equal(founderComp.r2Key, 'signatures/COMPANY/slot_2.webp');

  // CTV and CTV Pilot Persona -> HARD BLOCKED 403
  const ctvRes = guards.assertSignatureImageWriteAuthorized(
    { email: 'ctv@gmail.com', staffId: 'CTV0001', staffRole: 'ctv', isCtv: true, active: true },
    'CTV0001'
  );
  assert.equal(ctvRes.ok, false);
  assert.equal(ctvRes.status, 403);

  const pilotCtvRes = guards.assertSignatureImageWriteAuthorized(
    { email: 'book.timestravel@gmail.com', staffId: 'NV001', isSuperAdmin: true, pilotPersonaActive: 'ctv', active: true },
    'NV001'
  );
  assert.equal(pilotCtvRes.ok, false);
  assert.equal(pilotCtvRes.status, 403);

  // Inactive staff, invalid slot, SVG extension, path traversal & mismatched R2 key -> BLOCKED
  assert.equal(guards.assertSignatureImageWriteAuthorized({ email: 's@timestravel.vn', staffId: 'NV010', staffRole: 'sales', active: false }, 'NV010').ok, false);
  assert.equal(guards.assertSignatureImageWriteAuthorized({ email: 's@timestravel.vn', staffId: 'NV010', staffRole: 'sales', active: true }, 'NV010', { slot: 3, ext: 'png' }).ok, false);
  assert.equal(guards.assertSignatureImageWriteAuthorized({ email: 's@timestravel.vn', staffId: 'NV010', staffRole: 'sales', active: true }, 'NV010', { slot: 1, ext: 'svg' }).ok, false);
  assert.equal(guards.assertSignatureImageWriteAuthorized({ email: 's@timestravel.vn', staffId: 'NV010', staffRole: 'sales', active: true }, '../NV011').ok, false);
  assert.equal(guards.assertSignatureImageWriteAuthorized({ email: 's@timestravel.vn', staffId: 'NV010', staffRole: 'sales', active: true }, 'NV010', { r2Key: 'signatures/NV011/slot_1.png' }).ok, false);
});

test('Wave 0 [4/7]: opsGmailAdapter.js — backwards-compatible plain email + RFC 2387 2-level MIME (multipart/alternative -> multipart/related CID) & Reply-To', async () => {
  const gmail = await importEsm('functions', '_lib', 'opsGmailAdapter.js');

  // Legacy plain text mode unchanged
  const legacy = gmail.buildRfc2822RawEmail({
    from: 'sales@timestravel.vn',
    to: 'booking@hotel.vn',
    cc: ['agm.timestravel@gmail.com'],
    subject: 'Booking Test',
    bodyText: 'Xin chào đối tác'
  });
  assert.ok(legacy.mimeText.includes('Content-Type: text/plain; charset="UTF-8"'));
  assert.ok(legacy.cc.includes('founder@timestravel.vn'));
  assert.equal(legacy.inlineImageCount, 0);

  // 2-level MIME with Reply-To + inlineImages (CID logo + VietQR PNG)
  const samplePngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64');
  const rich = gmail.buildRfc2822RawEmail({
    from: 'sales1@timestravel.vn',
    to: 'khach@example.com',
    cc: [],
    replyTo: 'Nguyễn Lan <sales1@timestravel.vn>',
    subject: 'Xác nhận đặt phòng & Mã VietQR TIMESBK0126',
    bodyText: 'Kính gửi Quý khách, vui lòng kiểm tra mã thanh toán.',
    bodyHtml: '<p>Kính gửi Quý khách</p><img src="cid:tt-payment-qr@timestravel.vn"><img src="cid:tt-sig-1@timestravel.vn">',
    inlineImages: [
      { cid: 'tt-payment-qr@timestravel.vn', mimeType: 'image/png', bytesBase64: samplePngB64, filename: 'vietqr_TIMESBK0126.png' },
      { cid: '<tt-sig-1@timestravel.vn>', mimeType: 'image/png', bytesBase64: samplePngB64, filename: 'logo.png' },
      { cid: 'blocked-svg', mimeType: 'image/svg+xml', bytesBase64: samplePngB64, filename: 'bad.svg' }
    ]
  });

  assert.equal(rich.replyTo, 'sales1@timestravel.vn');
  assert.equal(rich.inlineImageCount, 2, 'SVG inline image must be filtered out');
  assert.ok(rich.cc.includes('founder@timestravel.vn'), 'Founder CC must remain mandatory');
  assert.match(rich.mimeText, /^Reply-To: sales1@timestravel\.vn$/m);
  assert.match(rich.mimeText, /^Content-Type: multipart\/alternative; boundary="[^"]+"$/m);
  assert.ok(rich.mimeText.includes('Content-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64'));
  assert.match(rich.mimeText, /Content-Type: multipart\/related; type="text\/html"; boundary="[^"]+"/);
  assert.ok(rich.mimeText.includes('Content-Type: text/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64'));
  assert.ok(rich.mimeText.includes('Content-ID: <tt-payment-qr@timestravel.vn>'));
  assert.ok(rich.mimeText.includes('Content-Disposition: inline; filename="vietqr_TIMESBK0126.png"'));
  assert.ok(rich.mimeText.includes('Content-ID: <tt-sig-1@timestravel.vn>'));
  assert.equal(rich.mimeText.includes('blocked-svg'), false);
});

test('Wave 0 [5/7]: qrSvgEdge.js — hardcoded OFFICIAL_COMPANY_PAYMENT_ACCOUNT, EMVCo VietQR payload & valid 1-bit PNG (magic, CRC32 & zlib inflate)', async () => {
  const qrEdge = await importEsm('functions', '_lib', 'qrSvgEdge.js');

  assert.equal(qrEdge.OFFICIAL_COMPANY_PAYMENT_ACCOUNT.bankBin, '970422');
  assert.equal(qrEdge.OFFICIAL_COMPANY_PAYMENT_ACCOUNT.bankName, 'MB Bank');
  assert.equal(qrEdge.OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountNumber, '9991995119999');
  assert.equal(qrEdge.OFFICIAL_COMPANY_PAYMENT_ACCOUNT.accountName, 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM');

  assert.equal(qrEdge.buildCompanyVietQrPayloadEdge({ amount: 0, purpose: 'TIMESBK01' }), '');
  const emv = qrEdge.buildCompanyVietQrPayloadEdge({ amount: 2500000, purpose: 'TIMESBK0126' });
  assert.ok(emv.includes('970422'));
  assert.ok(emv.includes('9991995119999'));
  assert.ok(emv.includes('2500000'));
  assert.ok(emv.includes('TIMESBK0126'));
  assert.match(emv, /6304[0-9A-F]{4}$/);

  // Existing SVG renderer still works
  const svg = qrEdge.renderQrSvgEdge(emv, { sizePx: 196 });
  assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'));

  // New PNG renderer: verify magic bytes, dimensions, CRC32 of every chunk & zlib decompression!
  const t0 = performance.now();
  const pngBytes = qrEdge.renderQrPngBytesEdge(emv, { moduleSize: 5, quietModules: 4 });
  const elapsedMs = performance.now() - t0;

  assert.ok(pngBytes instanceof Uint8Array);
  assert.ok(pngBytes.byteLength >= 2000 && pngBytes.byteLength <= 20000, `Expected ~6-12 KB PNG, got ${pngBytes.byteLength} bytes`);
  assert.ok(elapsedMs < 50, `Expected fast Edge PNG generation, took ${elapsedMs.toFixed(2)}ms`);

  // Verify PNG magic signature: 89 50 4E 47 0D 0A 1A 0A
  assert.deepEqual(Array.from(pngBytes.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  // Parse chunks and verify every single CRC32 + inflate IDAT
  let pos = 8;
  const chunks = [];
  while (pos < pngBytes.length) {
    const len = readUint32Be(pngBytes, pos);
    const type = String.fromCharCode(pngBytes[pos + 4], pngBytes[pos + 5], pngBytes[pos + 6], pngBytes[pos + 7]);
    const data = pngBytes.subarray(pos + 8, pos + 8 + len);
    const crcStored = readUint32Be(pngBytes, pos + 8 + len);
    const crcCalc = verifyCrc32(pngBytes.subarray(pos + 4, pos + 8 + len));
    assert.equal(crcStored, crcCalc, `PNG chunk ${type} CRC32 mismatch`);
    chunks.push({ type, data });
    pos += 12 + len;
  }
  assert.deepEqual(chunks.map((c) => c.type), ['IHDR', 'IDAT', 'IEND']);

  const ihdr = chunks[0].data;
  const width = readUint32Be(ihdr, 0);
  const height = readUint32Be(ihdr, 4);
  assert.equal(width, height);
  assert.ok(width >= 145 && width <= 400);
  assert.equal(ihdr[8], 1, 'bitDepth must be 1-bit');
  assert.equal(ihdr[9], 0, 'colorType must be 0 (Grayscale)');

  // Decompress IDAT using Node's native zlib.inflateSync to guarantee 100% RFC 1950/1951 validity
  const inflated = zlib.inflateSync(Buffer.from(chunks[1].data));
  const expectedRowStride = 1 + Math.ceil(width / 8);
  assert.equal(inflated.length, height * expectedRowStride);
  // Top quiet-zone row must be filter=0 followed by all-white (0xFF) bytes
  assert.equal(inflated[0], 0);
  assert.equal(inflated[1], 0xff);
});

test('Wave 0 [6/7]: OpsVietQr.js — canGenerateOrderPaymentQr & buildVietQrPayload block PENDING_PRICE / remaining<=0 / invalid amounts', async () => {
  const qr = await importEsm('src', 'utils', 'OpsVietQr.js');

  assert.equal(qr.canGenerateOrderPaymentQr({ pricingStatus: 'PENDING_PRICE', totalReceivable: null, remainingReceivable: 0 }).allowed, false);
  assert.equal(qr.canGenerateOrderPaymentQr({ pricingStatus: 'PENDING_PRICE', totalReceivable: null }).error, 'ORDER_PENDING_PRICE');
  assert.equal(qr.canGenerateOrderPaymentQr({ totalReceivable: null }).error, 'ORDER_PENDING_PRICE');
  assert.equal(qr.canGenerateOrderPaymentQr({ totalReceivable: 5000000, actualReceived: 5000000, remainingReceivable: 0 }).error, 'ORDER_ALREADY_PAID');
  assert.equal(qr.canGenerateOrderPaymentQr({ totalReceivable: 5000000, remainingReceivable: 3000000 }, { amount: 0 }).error, 'INVALID_QR_AMOUNT');
  assert.equal(qr.canGenerateOrderPaymentQr({ totalReceivable: 5000000, remainingReceivable: 3000000 }, { amount: 3500000 }).error, 'AMOUNT_EXCEEDS_REMAINING');

  const okGate = qr.canGenerateOrderPaymentQr({ totalReceivable: 5000000, remainingReceivable: 3000000, pricingStatus: 'COMPLETE' }, { amount: 2000000 });
  assert.equal(okGate.allowed, true);
  assert.equal(okGate.amount, 2000000);

  const blockedPayload = qr.buildVietQrPayload({
    dataEnv: 'live',
    orderCode: 'TIMESBK0126',
    amount: 2000000,
    pricingStatus: 'PENDING_PRICE'
  });
  assert.equal(blockedPayload.ok, false);
  assert.equal(blockedPayload.error, 'ORDER_PENDING_PRICE');
});

test('Wave 0 [7/7]: OpsClient.js — 7 new Wave 0 API methods + rest forwarding on email methods', async () => {
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');

  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'tok_wave0',
    transport: async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body || '{}') });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });

  await client.lookupOrderOrQuote({ orderCode: 'TIMESBK01', quoteCode: 'BG001' });
  await client.previewCustomerEmail({ orderCode: 'TIMESBK01', includeQr: true, qrAmount: 1500000 });
  await client.sendCustomerEmail({ orderCode: 'TIMESBK01', to: 'khach@example.com', includeQr: true, qrAmount: 1500000 });
  await client.getEmailSignature({ staffId: 'NV010' });
  await client.saveEmailSignature({ staffId: 'NV010', html: '<p>Sales</p>' });
  await client.uploadSignatureImage({ staffId: 'NV010', slot: 1, mimeType: 'image/png', dataBase64: 'AA==' });
  await client.sendTestSignatureEmail({ to: 'test@timestravel.vn' });
  await client.sendItemEmail({ orderCode: 'TIMESBK01', itemId: 'it1', to: 'ks@hotel.vn', emailPurpose: 'room_inquiry' });

  assert.deepEqual(
    calls.map((c) => [c.url, c.body.action]),
    [
      ['/api/ops-orders', 'lookup_order_or_quote'],
      ['/api/ops-email', 'preview_customer_email'],
      ['/api/ops-email', 'send_customer_email'],
      ['/api/ops-email', 'get_email_signature'],
      ['/api/ops-email', 'save_email_signature'],
      ['/api/ops-email', 'upload_signature_image'],
      ['/api/ops-email', 'send_test_signature_email'],
      ['/api/ops-email', 'send_item_email']
    ]
  );
  assert.equal(calls[7].body.emailPurpose, 'room_inquiry');
});
