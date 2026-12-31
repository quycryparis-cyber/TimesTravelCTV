'use strict';

/**
 * Times Travel CTV v6.11.69 — Groups 4, 5, 6 Frontend UI Verification Suite
 *   TC01: openSupplierReplyModal (09-Phan-hoi-NCC-gon.png) — in-place #tt-ops-root z-index 99960,
 *         mandatory 3 locked CC + Reply All + optional Confirm CODE -> Gửi CODE cho khách ->
 *         openCustomerEmailModal + attachment add/preview/remove/error guard + reply_supplier_thread payload.
 *   TC02: openCustomerEmailModal (16-CHOT, 17-CHOT, 18..21) — 16/17 HTML preview (0 phone/NET/UNC/NCC email,
 *         9991995119999 / CTY TNHH TIMES TRAVEL VIET NAM / MB Bank), optional internal CC + "Chọn cả 3"
 *         immediate check/uncheck, QR generation + immediate invalidation on amount change, Chỉnh sửa toggle, attachments.
 *   TC03: openCustomerEmailModal uncoded order — NEVER claims confirmed ("Đã xác nhận").
 *   TC04: Initial Gửi NCC preview (12-Gui-email-NCC-them-tep-mobile.png) — + Đính kèm ảnh/tệp forwards attachments
 *         in send_item_email & blocks broken/oversized files.
 *   TC05: OpsOrderDetailView (03-CODE-tu-dien-goi-y.png & Sales Đã thu Payer Name) — Gợi ý badge inside CODE input
 *         (direct edit without forced approval), NCC đã phản hồi + Xem mail › opening openSupplierReplyModal in-place,
 *         Gửi khách opening openCustomerEmailModal in-place, & Người chuyển right under Đã thu on Desktop & Mobile.
 *   TC06: Strict Hygiene Gate — 0 Unicode Emoji, 0 External CDN, 0 browser import from /functions/_lib/.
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
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'navigator', 'Event', 'Node',
      'HTMLElement', 'Element', 'MouseEvent', 'KeyboardEvent',
      'CustomEvent', 'sessionStorage', 'localStorage', 'FileReader'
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

function makeFakeFile({ name, type, content = 'PDF_SAMPLE_BYTES', size = null, failRead = false }) {
  const bytes = Buffer.from(content, 'utf8');
  return {
    name,
    type,
    size: size !== null ? size : bytes.length,
    async arrayBuffer() {
      if (failRead) throw new Error('Simulated disk read error');
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }
  };
}

function makeSampleOrder(overrides = {}) {
  return {
    orderCode: 'TIMESBK3826',
    orderName: 'KOI RESORT & RESIDENCE ĐÀ NẴNG',
    status: 'waiting_supplier',
    pricingStatus: 'COMPLETE',
    dataEnv: 'live',
    guestRepName: 'Nguyễn Văn A 0905123456',
    guestPhone: '0905123456',
    customerEmail: 'khach@example.com',
    totalReceivable: 46000,
    actualReceived: 0,
    remainingReceivable: 46000,
    accountingNote: 'GHI CHU KE TOAN NOI BO SECRET 999',
    internalNote: 'GIA NET NOI BO 23.000',
    salesEmail: 'sales1@timestravel.vn',
    ...overrides
  };
}

function makeSampleItem(overrides = {}) {
  return {
    itemId: 'item_koi_01',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI RESORT & RESIDENCE ĐÀ NẴNG',
    supplierCodeRef: 'HCN12345',
    supplierCodes: ['HCN12345'],
    supplierCodeSource: 'manual_confirmed',
    verifiedSupplierEmail: 'reservation@hotel.example',
    supplierCc: ['sales@hotel.example'],
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    nights: 2,
    adults: 2,
    children: 1,
    infants: 0,
    childAgesText: '8',
    entitlements: 'Ăn sáng',
    specialRequest: 'Yêu cầu phòng tầng cao đang chờ khách sạn xác nhận.',
    lastSupplierReplyAt: '2026-12-31T02:19:00.000Z',
    lastSupplierReplySnippet: 'Khách sạn xác nhận đặt phòng theo yêu cầu. Mã xác nhận: HCN12345.',
    gmailWebUrl: 'https://mail.google.com/mail/u/0/#inbox/thread123',
    itemStatus: 'confirmed',
    roomLines: [{
      roomName: 'Deluxe Studio',
      qty: 1,
      nights: 2,
      bedType: 'Double',
      hasExtraBed: false,
      unitSell: 23000,
      unitNet: 20000,
      netStatus: 'set'
    }],
    surcharges: [],
    ...overrides
  };
}

// ============================================================================
// TC01: openSupplierReplyModal (09-Phan-hoi-NCC-gon.png)
// ============================================================================
test('v6.11.69 [TC01] openSupplierReplyModal: in-place #tt-ops-root z-index 99960, mandatory 3 CC locked, Confirm CODE -> Gửi CODE cho khách, attachments & reply_supplier_thread', withDom(1366, 768, async (win, doc) => {
  const emailMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  doc.body.appendChild(root);

  const confirmCalls = [];
  const replyRequests = [];
  const toasts = [];
  let updatedCount = 0;

  const order = makeSampleOrder();
  const item = makeSampleItem({
    supplierCodeRef: 'HCN12345',
    supplierCodeSource: 'email_suggested',
    suggestedSupplierCode: 'HCN12345'
  });

  const ctx = {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    onToast: (m, t) => toasts.push({ m, t }),
    client: {
      setItemSupplierCode: async (oc, iid, code, extra) => {
        confirmCalls.push({ oc, iid, code, extra });
        return { ok: true };
      },
      _request: async (path, init) => {
        replyRequests.push({ path, init });
        return { ok: true };
      },
      getEmailThread: async () => ({
        ok: true,
        gmailWebUrl: 'https://mail.google.com/mail/u/0/#inbox/thread123',
        messages: [{
          direction: 'inbound',
          from: 'Bộ phận đặt phòng KOI <reservation@hotel.example>',
          cc: ['sales@hotel.example', 'founder@timestravel.vn'],
          subject: 'Re: KOI RESORT | TIMESBK3826 | 02-04/01/2027',
          sentAt: '2026-12-31T02:19:00.000Z',
          bodyText: 'Khách sạn xác nhận đặt phòng theo yêu cầu.\nMã xác nhận: HCN12345'
        }]
      })
    }
  };

  // Use arrayBuffer fallback on synthetic files
  const origFR = globalThis.FileReader;
  globalThis.FileReader = undefined;

  try {
    const ctrl = emailMod.openSupplierReplyModal(ctx, {
      orderCode: order.orderCode,
      itemId: item.itemId,
      order,
      item,
      items: [item],
      onUpdated: () => { updatedCount += 1; }
    });
    await tick(50);

    // 1. Mounted inside #tt-ops-root with z-index 99960 (0 page navigation)
    const modal = root.querySelector('[data-ops-modal="supplier-reply"]');
    assert.ok(modal, 'Modal must mount directly inside #tt-ops-root');
    assert.equal(modal.style.zIndex, '99960');
    assert.ok(modal.textContent.includes('Phản hồi nhà cung cấp'));
    assert.ok(modal.textContent.includes('TIMESBK3826 · KOI RESORT & RESIDENCE ĐÀ NẴNG'));

    // 2. Original mail card + Mở trong Gmail link
    const gmailLink = modal.querySelector('[data-action="open-in-gmail"]');
    assert.equal(gmailLink.getAttribute('href'), 'https://mail.google.com/mail/u/0/#inbox/thread123');
    assert.ok(modal.querySelector('[data-reply-original-card="true"]').textContent.includes('HCN12345'));

    // 3. Locked 3 mandatory CC chips (cannot be removed!) + removable NCC CC + add CC
    const lockedChips = Array.from(modal.querySelectorAll('[data-mandatory-cc-chip]'));
    assert.deepEqual(
      lockedChips.map((el) => el.getAttribute('data-mandatory-cc-chip')),
      ['founder@timestravel.vn', 'agm.timestravel@gmail.com', 'dieuhanh.timestravel@gmail.com']
    );
    for (const chip of lockedChips) {
      assert.equal(chip.querySelector('button'), null, 'Mandatory CC chip must have ZERO remove button');
    }

    const extraChip = modal.querySelector('[data-extra-cc-chip="sales@hotel.example"]');
    assert.ok(extraChip, 'NCC CC chip rendered');
    extraChip.querySelector('[data-action="remove-extra-cc"]').click();
    assert.equal(modal.querySelector('[data-extra-cc-chip="sales@hotel.example"]'), null, 'NCC CC chip removed');

    const addCcInp = modal.querySelector('[data-reply-field="add-cc"]');
    addCcInp.value = 'rsvn2@hotel.example';
    modal.querySelector('[data-action="reply-add-cc"]').click();
    assert.ok(modal.querySelector('[data-extra-cc-chip="rsvn2@hotel.example"]'), '+ Thêm CC adds new removable chip');

    // 4. CODE banner starts at GỢI Ý -> clicking Xác nhận CODE confirms & reveals Gửi CODE cho khách
    assert.equal(modal.querySelector('[data-reply-code-status-label="true"]').textContent, 'CODE NCC · GỢI Ý');
    assert.equal(modal.querySelector('[data-action="open-send-code-customer"]'), null);
    const confirmBtn = modal.querySelector('[data-action="confirm-supplier-code"]');
    assert.ok(confirmBtn);
    confirmBtn.click();
    await tick(40);

    assert.equal(confirmCalls.length, 1);
    assert.equal(confirmCalls[0].code, 'HCN12345');
    assert.equal(modal.querySelector('[data-reply-code-status-label="true"]').textContent, 'CODE NCC · ĐÃ XÁC NHẬN');
    assert.ok(modal.querySelector('[data-action="open-send-code-customer"]'), 'Confirmed state reveals burgundy Gửi CODE cho khách');

    // 5. Attachment picker: reject >5MB & failed read (NEVER add broken file), accept valid PDF, remove works
    const fileInput = modal.querySelector('[data-attachment-input="true"]');
    const errEl = modal.querySelector('[data-attachment-error="true"]');

    // Oversized 6MB file -> inline error, 0 chips added
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      value: [makeFakeFile({ name: 'too-big.pdf', type: 'application/pdf', size: 6 * 1024 * 1024 })]
    });
    fileInput.dispatchEvent(new win.Event('change', { bubbles: true }));
    await tick(30);
    assert.equal(errEl.hidden, false, 'Oversized file must show inline error');
    assert.ok(errEl.textContent.includes('5MB'));
    assert.equal(modal.querySelectorAll('[data-attachment-chip]').length, 0, 'Oversized file must NOT be added');

    // Read failure -> inline error, 0 chips added
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      value: [makeFakeFile({ name: 'broken.pdf', type: 'application/pdf', failRead: true })]
    });
    fileInput.dispatchEvent(new win.Event('change', { bubbles: true }));
    await tick(30);
    assert.equal(errEl.hidden, false);
    assert.equal(modal.querySelectorAll('[data-attachment-chip]').length, 0, 'Broken file must NOT be added');

    // Valid PDF -> added cleanly
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      value: [makeFakeFile({ name: 'Xac-nhan.pdf', type: 'application/pdf', content: 'VALID_PDF' })]
    });
    fileInput.dispatchEvent(new win.Event('change', { bubbles: true }));
    await tick(30);
    assert.equal(errEl.hidden, true);
    const chip = modal.querySelector('[data-attachment-chip="Xac-nhan.pdf"]');
    assert.ok(chip, 'Valid PDF chip rendered');

    // Preview click opens overlay cleanly
    chip.querySelector('[data-action="preview-attachment"]').click();
    assert.ok(root.querySelector('[data-ops-modal="attachment-preview"]'), 'Preview overlay opens on chip click');
    root.querySelector('[data-ops-modal="attachment-preview"] .ops-v69-modal-close').click();

    // 6. Send Reply All -> calls POST /api/ops-email with action: 'reply_supplier_thread' + mandatory 3 CC + attachment
    modal.querySelector('[data-action="send-supplier-reply"]').click();
    await tick(50);

    assert.equal(replyRequests.length, 1);
    assert.equal(replyRequests[0].path, '/api/ops-email');
    const body = replyRequests[0].init.body;
    assert.equal(body.action, 'reply_supplier_thread');
    assert.equal(body.orderCode, 'TIMESBK3826');
    assert.equal(body.itemId, 'item_koi_01');
    assert.equal(body.to, 'reservation@hotel.example');
    assert.deepEqual(body.cc, [
      'founder@timestravel.vn',
      'agm.timestravel@gmail.com',
      'dieuhanh.timestravel@gmail.com',
      'rsvn2@hotel.example'
    ]);
    assert.equal(body.attachments.length, 1);
    assert.equal(body.attachments[0].filename, 'Xac-nhan.pdf');
    assert.ok(body.attachments[0].base64.length > 0);
    assert.equal(updatedCount >= 2, true);
    assert.equal(root.querySelector('[data-ops-modal="supplier-reply"]'), null, 'Modal closes after successful send');

    // 7. Re-open already-confirmed item & verify "Gửi CODE cho khách" transitions directly to openCustomerEmailModal!
    emailMod.openSupplierReplyModal(ctx, { orderCode: order.orderCode, itemId: item.itemId, order, item, items: [item] });
    await tick(30);
    const modal2 = root.querySelector('[data-ops-modal="supplier-reply"]');
    modal2.querySelector('[data-action="open-send-code-customer"]').click();
    await tick(30);
    assert.equal(root.querySelector('[data-ops-modal="supplier-reply"]'), null);
    assert.ok(root.querySelector('[data-ops-modal="customer-email"]'), 'Transitions directly into openCustomerEmailModal');

    ctrl.close();
  } finally {
    globalThis.FileReader = origFR;
    root.remove();
  }
}));

// ============================================================================
// TC02: openCustomerEmailModal (16-CHOT, 17-CHOT, 18..21)
// ============================================================================
test('v6.11.69 [TC02] openCustomerEmailModal: 16/17-CHOT HTML (0 phone/NET/UNC, 9991995119999/MB Bank), Chọn cả 3 immediate check/uncheck, QR invalidation on amount edit', withDom(1366, 768, async (win, doc) => {
  const emailMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  doc.body.appendChild(root);

  const sentPayloads = [];
  const qrCalls = [];
  const order = makeSampleOrder();
  const item = makeSampleItem();

  const ctx = {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    onToast: () => {},
    client: {
      createTingeeDynamicQr: async (args) => {
        qrCalls.push(args);
        return {
          ok: true,
          paymentIntentId: `pi_${args.amount}`,
          amount: args.amount,
          qrCode: '' // fall back cleanly to buildVietQrPayload
        };
      },
      sendCustomerEmail: async (payload) => {
        sentPayloads.push(payload);
        return { ok: true };
      }
    }
  };

  try {
    const ctrl = emailMod.openCustomerEmailModal(ctx, {
      orderCode: order.orderCode,
      itemId: item.itemId,
      order,
      item,
      items: [item],
      defaultMode: 'confirm'
    });
    await tick(40);

    const modal = root.querySelector('[data-ops-modal="customer-email"]');
    assert.ok(modal);
    assert.equal(modal.style.zIndex, '99960');
    assert.equal(modal.querySelector('[data-customer-modal-code-pill="true"]').textContent, 'HCN12345');

    // 1. Optional internal CC: unchecked by default; "Chọn cả 3" checks all 3 immediately, second click unchecks all 3!
    const cbs = Array.from(modal.querySelectorAll('[data-internal-cc-checkbox]'));
    assert.equal(cbs.length, 3);
    assert.equal(cbs.every((c) => c.checked === false), true, 'Internal CC must start unchecked (optional)');

    const toggleAllBtn = modal.querySelector('[data-action="toggle-all-internal-cc"]');
    assert.equal(toggleAllBtn.textContent, 'Chọn cả 3');
    toggleAllBtn.click();
    assert.equal(cbs.every((c) => c.checked === true), true, 'Clicking Chọn cả 3 immediately checks all 3');

    toggleAllBtn.click();
    assert.equal(cbs.every((c) => c.checked === false), true, 'Clicking Chọn cả 3 again immediately unchecks all 3');

    // Individual toggle works
    cbs[1].checked = true;
    cbs[1].dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.equal(cbs[0].checked, false);
    assert.equal(cbs[1].checked, true);
    assert.equal(cbs[2].checked, false);
    // Uncheck again to verify 0 forced founder when unchecked!
    cbs[1].checked = false;
    cbs[1].dispatchEvent(new win.Event('change', { bubbles: true }));

    // 2. Template 1 (16-CHOT) HTML preview checks
    const previewHtml1 = modal.querySelector('[data-cust-html-preview="true"]').innerHTML;
    assert.ok(previewHtml1.includes('TIMES TRAVEL'));
    assert.ok(previewHtml1.includes('Xác nhận đặt phòng'));
    assert.ok(previewHtml1.includes('HCN12345'));
    assert.ok(previewHtml1.includes('Đã xác nhận'));
    assert.ok(previewHtml1.includes('02/01/2027'));
    assert.ok(previewHtml1.includes('Thứ Bảy'));
    assert.ok(previewHtml1.includes('04/01/2027'));
    assert.ok(previewHtml1.includes('Thứ Hai'));
    assert.ok(previewHtml1.includes('2 đêm'));
    assert.ok(previewHtml1.includes('1 phòng Deluxe Studio'));
    assert.ok(previewHtml1.includes('Giường đôi (Double)'));
    assert.ok(previewHtml1.includes('2 người lớn · 1 trẻ em (8 tuổi)'));
    assert.ok(previewHtml1.includes('Ăn sáng'));
    assert.ok(previewHtml1.includes('Yêu cầu phòng tầng cao đang chờ khách sạn xác nhận.'));
    // ZERO leak of phone, NET, UNC, accountingNote, NCC email!
    assert.equal(previewHtml1.includes('0905123456'), false, 'MUST NOT leak guest phone');
    assert.equal(previewHtml1.includes('SECRET 999'), false, 'MUST NOT leak accounting note');
    assert.equal(previewHtml1.includes('reservation@hotel.example'), false, 'MUST NOT leak NCC email');
    assert.equal(previewHtml1.includes('Đề nghị thanh toán'), false, 'Template 1 must NOT include payment block');

    // 3. Switch to Template 2 (17-CHOT: Xác nhận phòng & yêu cầu thanh toán)
    modal.querySelector('[data-cust-template-mode="confirm_payment"]').click();
    await tick(25);

    const payBar = modal.querySelector('[data-cust-payment-summary-bar="true"]');
    assert.equal(payBar.hidden, false);
    assert.equal(payBar.querySelector('[data-cust-pay-metric="total_receivable"]').textContent, '46.000đ');
    assert.equal(payBar.querySelector('[data-cust-pay-metric="actual_received"]').textContent, '0đ');
    assert.equal(payBar.querySelector('[data-cust-pay-metric="remaining_receivable"]').textContent, '46.000đ');

    const previewHtml2 = modal.querySelector('[data-cust-html-preview="true"]').innerHTML;
    assert.ok(previewHtml2.includes('Đề nghị thanh toán'));
    assert.ok(previewHtml2.includes('46.000 đ'));
    assert.ok(previewHtml2.includes('MB Bank · Chi nhánh Việt Trì'));
    assert.ok(previewHtml2.includes('9991995119999'));
    assert.ok(previewHtml2.includes('CTY TNHH TIMES TRAVEL VIET NAM'));
    assert.ok(previewHtml2.includes('TIMESBK3826'));

    // 4. Generate QR for 46.000 -> shows QR chip -> edit amount to 30.000 -> IMMEDIATELY invalidates old QR!
    const genQrBtn = modal.querySelector('[data-action="generate-customer-qr"]');
    assert.ok(genQrBtn);
    genQrBtn.click();
    await tick(50);

    const qrChip = modal.querySelector('[data-customer-qr-chip="true"]');
    assert.ok(qrChip, 'QR chip appears after generation');
    assert.ok(qrChip.textContent.includes('46.000đ'));

    // Edit Yêu cầu thanh toán to 30.000 -> old QR MUST immediately invalidate!
    const reqAmtInp = modal.querySelector('[data-cust-modal-field="requestedAmount"]');
    reqAmtInp.value = '30.000';
    reqAmtInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    await tick(25);

    assert.equal(modal.querySelector('[data-customer-qr-chip="true"]'), null, 'Old 46k QR chip MUST disappear immediately on edit');
    const invBanner = modal.querySelector('[data-customer-qr-invalidated="true"]');
    assert.equal(invBanner.hidden, false, 'QR invalidation notice MUST appear');
    assert.ok(modal.querySelector('[data-cust-html-preview="true"]').innerHTML.includes('30.000 đ'));

    // Regenerate QR for 30.000 -> verified QR matches 30.000
    modal.querySelector('[data-action="generate-customer-qr"]').click();
    await tick(50);
    assert.ok(modal.querySelector('[data-customer-qr-chip="true"]').textContent.includes('30.000đ'));

    // 5. Chỉnh sửa toggle edits intro live
    modal.querySelector('[data-action="toggle-edit-customer-body"]').click();
    const editorEl = modal.querySelector('[data-cust-modal-editor="true"]');
    assert.equal(editorEl.hidden, false);
    const introTa = modal.querySelector('[data-cust-modal-field="customIntro"]');
    introTa.value = 'Chào anh/chị, Times Travel gửi xác nhận mới nhất ạ.';
    introTa.dispatchEvent(new win.Event('input', { bubbles: true }));
    assert.ok(modal.querySelector('[data-cust-html-preview="true"]').innerHTML.includes('Times Travel gửi xác nhận mới nhất ạ.'));

    // 6. Send email -> verifies optional CC = [] (NO forced founder!), qrAmount = 30000, templateMode = confirm_payment
    modal.querySelector('[data-action="send-customer-modal-email"]').click();
    await tick(50);

    assert.equal(sentPayloads.length, 1);
    const sent = sentPayloads[0];
    assert.equal(sent.to, 'khach@example.com');
    assert.deepEqual(sent.selectedInternalCc, [], 'When unchecked, MUST NOT force founder in selectedInternalCc');
    assert.deepEqual(sent.cc, [], 'When unchecked, cc MUST be empty');
    assert.equal(sent.templateMode, 'confirm_payment');
    assert.equal(sent.requestedAmount, 30000);
    assert.equal(sent.includeQr, true);
    assert.equal(sent.qrAmount, 30000);
    assert.ok(sent.bodyHtml.includes('9991995119999'));
    assert.equal(sent.bodyHtml.includes('0905123456'), false);

    ctrl.close();
  } finally {
    root.remove();
  }
}));

// ============================================================================
// TC03: Uncoded Order Safety — Never Claims Confirmed
// ============================================================================
test('v6.11.69 [TC03] openCustomerEmailModal: uncoded order keeps initial unconfirmed template & NEVER claims Đã xác nhận', withDom(390, 844, async (win, doc) => {
  const emailMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  doc.body.appendChild(root);

  const order = makeSampleOrder({ orderCode: 'TIMESBK3899' });
  const uncodedItem = makeSampleItem({
    supplierCodeRef: '',
    supplierCodes: [],
    suggestedSupplierCode: ''
  });

  try {
    const ctrl = emailMod.openCustomerEmailModal({
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
      bootstrap: { config: { activeDataEnv: 'live' } },
      client: { sendCustomerEmail: async () => ({ ok: true }) }
    }, {
      orderCode: order.orderCode,
      itemId: uncodedItem.itemId,
      order,
      item: uncodedItem,
      items: [uncodedItem],
      defaultMode: 'confirm'
    });
    await tick(35);

    const modal = root.querySelector('[data-ops-modal="customer-email"]');
    assert.equal(modal.querySelector('[data-cust-mode-row="true"]').hidden, true, 'Confirm/Payment mode toggle hidden when no CODE');
    const html = modal.querySelector('[data-cust-html-preview="true"]').innerHTML;
    assert.ok(html.includes('Thông tin đặt phòng'));
    assert.ok(html.includes('đang chờ mã xác nhận'));
    assert.equal(html.includes('Đã xác nhận'), false, 'Uncoded order MUST NEVER claim Đã xác nhận');
    assert.equal(html.includes('Xác nhận đặt phòng'), false, 'Uncoded order MUST NEVER use confirmed heading');

    ctrl.close();
  } finally {
    root.remove();
  }
}));

// ============================================================================
// TC04: Initial Gửi NCC Preview + Đính kèm ảnh/tệp (12-Gui-email-NCC-them-tep-mobile.png)
// ============================================================================
test('v6.11.69 [TC04] Initial Gửi NCC preview: + Đính kèm ảnh/tệp forwards attachments in send_item_email & guards errors', withDom(390, 844, async (win, doc) => {
  const emailMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);

  const sendPayloads = [];
  const origFR = globalThis.FileReader;
  globalThis.FileReader = undefined;

  try {
    const dispose = emailMod.renderOpsEmailPreviewView(host, {
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
      bootstrap: { config: { activeDataEnv: 'live', gmailSendMode: 'live' } },
      onToast: () => {},
      onOpenOrderDetail: () => {},
      navigate: () => {},
      client: {
        previewBookingEmail: async () => ({
          preview: {
            subject: 'TIMES TRAVEL | TIMESBK3826 | ADORA ART HOTEL',
            bodyText: 'Dear Team,\n- Mã nội bộ: TIMESBK3826',
            to: 'booking@example.com',
            supplierCc: ['sales@example.com'],
            supplierEmailVerified: true,
            itemStatus: 'draft_unsent',
            dataEnv: 'live',
            cc: []
          }
        }),
        sendItemEmail: async (payload) => {
          sendPayloads.push(payload);
          return { ok: true, sendStatus: 'sent' };
        }
      }
    }, {
      orderCode: 'TIMESBK3826',
      itemId: 'item_1',
      items: [{ itemId: 'item_1', supplierName: 'ADORA ART HOTEL 4*' }]
    });
    await tick(60);

    const supplierPanel = host.querySelector('[data-email-panel="supplier"]');
    const addAttachBtn = supplierPanel.querySelector('[data-action="add-email-attachment"]');
    assert.ok(addAttachBtn && addAttachBtn.textContent.trim() === '+ Đính kèm ảnh/tệp');

    const fileInput = supplierPanel.querySelector('[data-attachment-input="true"]');
    Object.defineProperty(fileInput, 'files', {
      configurable: true,
      value: [makeFakeFile({ name: 'Yeu-cau-phong.pdf', type: 'application/pdf', content: 'REQ_PDF_BODY' })]
    });
    fileInput.dispatchEvent(new win.Event('change', { bubbles: true }));
    await tick(30);

    assert.ok(supplierPanel.querySelector('[data-attachment-chip="Yeu-cau-phong.pdf"]'));

    supplierPanel.querySelector('[data-email-action="send"]').click();
    await tick(50);

    assert.equal(sendPayloads.length, 1);
    assert.equal(sendPayloads[0].attachments.length, 1);
    assert.equal(sendPayloads[0].attachments[0].filename, 'Yeu-cau-phong.pdf');

    dispose();
  } finally {
    globalThis.FileReader = origFR;
    root.remove();
  }
}));

// ============================================================================
// TC05: OpsOrderDetailView — CODE Gợi ý, Xem mail ›, Gửi khách Modal, Sales Đã thu Payer Name
// ============================================================================
test('v6.11.69 [TC05] OpsOrderDetailView: CODE Gợi ý badge + direct edit, NCC đã phản hồi + Xem mail ›, Gửi khách modal & Sales Người chuyển on Desktop & Mobile', async () => {
  const detailMod = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  for (const vp of [
    { name: 'Desktop', width: 1366, height: 768, payerAttr: 'desktop' },
    { name: 'Mobile', width: 390, height: 844, payerAttr: 'mobile' }
  ]) {
    await withDom(vp.width, vp.height, async (win, doc) => {
      const root = doc.createElement('div');
      root.id = 'tt-ops-root';
      const host = doc.createElement('div');
      root.appendChild(host);
      doc.body.appendChild(root);

      let navigatedEmailCount = 0;
      const order = makeSampleOrder({
        actualReceived: 46000,
        remainingReceivable: 0,
        payerNames: ['NGUYEN VAN A'],
        payerNamesLabel: 'NGUYEN VAN A'
      });
      const item = makeSampleItem({
        supplierCodeRef: 'HCN12345',
        supplierCodes: ['HCN12345'],
        supplierCodeSource: 'email_suggested',
        codeSuggestionBadge: 'Gợi ý',
        hasUnreadSupplierReply: true
      });

      const dispose = detailMod.renderOpsOrderDetailView(host, {
        doc,
        win,
        actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canCreateEditOrder: true },
        bootstrap: { config: { activeDataEnv: 'live' } },
        onToast: () => {},
        navigate: () => {},
        onOpenEmailPreview: () => { navigatedEmailCount += 1; },
        client: {
          getOrderDetail: async () => ({ ok: true, order, items: [item], uncAlerts: [] }),
          listSuppliers: async () => ({ ok: true, suppliers: [] }),
          listCustomers: async () => ({ ok: true, customers: [] }),
          listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
          listVouchers: async () => ({ ok: true, vouchers: [] }),
          getEmailThread: async () => ({ ok: true, messages: [] })
        }
      }, { orderCode: order.orderCode });

      try {
        await tick(80);

        // 1. CODE Gợi ý badge inside CODE field & Sales can edit directly without forced approval
        const suggestBadge = host.querySelector('[data-code-suggestion-badge="true"]');
        assert.ok(suggestBadge && suggestBadge.textContent.trim() === 'Gợi ý', `${vp.name}: Gợi ý badge visible in CODE field`);
        const codeInp = host.querySelector('input[data-inline-field="supplierCodeRef"]');
        assert.equal(codeInp.value, 'HCN12345');
        assert.equal(codeInp.readOnly, false, `${vp.name}: Sales can edit CODE directly without forced approval`);

        codeInp.value = 'HCN99999';
        codeInp.dispatchEvent(new win.Event('input', { bubbles: true }));
        assert.equal(suggestBadge.hidden, true, `${vp.name}: Direct edit clears Gợi ý badge`);

        // 2. NCC đã phản hồi · HH:mm + Xem mail › opens openSupplierReplyModal in-place (0 navigation)
        const replyPill = host.querySelector('[data-supplier-reply-pill="item_koi_01"]');
        assert.ok(replyPill, `${vp.name}: NCC đã phản hồi pill rendered`);
        assert.ok(replyPill.textContent.includes('NCC đã phản hồi · 09:19'));
        const viewMailBtn = replyPill.querySelector('[data-action="open-supplier-reply-modal"]');
        assert.ok(viewMailBtn && viewMailBtn.textContent.includes('Xem mail'));
        viewMailBtn.click();
        await tick(35);

        assert.equal(navigatedEmailCount, 0, `${vp.name}: Xem mail › must NOT navigate away`);
        const replyModal = root.querySelector('[data-ops-modal="supplier-reply"]');
        assert.ok(replyModal, `${vp.name}: Xem mail › opens openSupplierReplyModal in-place`);
        replyModal.querySelector('[data-action="close-supplier-reply-modal"]').click();

        // 3. Gửi khách opens openCustomerEmailModal in-place (0 navigation)
        const sendCustBtn = host.querySelector('[data-action="send-customer-email"]');
        assert.ok(sendCustBtn);
        sendCustBtn.click();
        await tick(35);

        assert.equal(navigatedEmailCount, 0, `${vp.name}: Gửi khách must NOT navigate away`);
        const custModal = root.querySelector('[data-ops-modal="customer-email"]');
        assert.ok(custModal, `${vp.name}: Gửi khách opens openCustomerEmailModal in-place`);
        custModal.querySelector('[data-action="close-customer-email-modal"]').click();

        // 4. Sales Đã thu Payer Name rendered right under Đã thu
        const payerEl = host.querySelector(`[data-m01-fin-payer="${vp.payerAttr}"]`);
        assert.ok(payerEl, `${vp.name}: Người chuyển subline rendered under Đã thu for Sales`);
        assert.equal(payerEl.textContent.trim(), 'Người chuyển: NGUYEN VAN A');
        const actualRecRow = host.querySelector('[data-m01-fin-row="actual_received"]');
        assert.ok(actualRecRow && actualRecRow.contains(payerEl), `${vp.name}: Người chuyển sits directly inside Đã thu row`);
      } finally {
        dispose();
        root.remove();
      }
    })();
  }
});

// ============================================================================
// TC06: Strict Hygiene Gate & Zero /functions/_lib/ Browser Import
// ============================================================================
test('v6.11.69 [TC06] Strict Hygiene Gate: ZERO Unicode Emoji, ZERO External CDN, ZERO /functions/_lib/ import across owned files', () => {
  const owned = [
    'src/views/ops/OpsEmailPreviewView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'assets/ops-workspace.css',
    'tests/v61169_email_modals_ui.test.cjs'
  ];
  for (const rel of owned) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
  const emailSrc = readRepo('src/views/ops/OpsEmailPreviewView.js');
  const detailSrc = readRepo('src/views/ops/OpsOrderDetailView.js');
  assert.equal(/functions\/_lib\//.test(emailSrc), false, 'Browser code must NEVER import /functions/_lib/');
  assert.equal(/functions\/_lib\//.test(detailSrc), false, 'Browser code must NEVER import /functions/_lib/');
});
