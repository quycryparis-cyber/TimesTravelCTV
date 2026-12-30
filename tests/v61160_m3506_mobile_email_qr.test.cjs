'use strict';

/**
 * Times Travel CTV v6.11.60 (M35.06 — Wave 1: Mobile Email + Unified Inline QR + M35.05 Label Sync)
 * Comprehensive verification suite covering all 7 owned files:
 *   1. OpsVietQr.js: locked company transfer copy template (MB 9991995119999 / CTY TNHH TIMES TRAVEL VIET NAM /
 *      MB Bank – Chi nhánh Việt Trì, blocks external override), auto-generate inline QR (3.900.000đ) ->
 *      edit 1.000.000đ (shows Cập nhật QR, stale overlay QR CHỜ CẬP NHẬT, locks Copy QR + Copy CK + onStateChange.canCopy=false,
 *      0 API calls while typing) -> confirm 1.000.000đ -> race-condition out-of-order discarded ->
 *      API error preserves draft input & never falls back to old QR -> Thu gọn khung button -> Dual-MIME Copy QR.
 *   2. OpsDetailedOrderView.js: Mobile Gửi email below TO/CC (0 duplicate on same viewport), Tạo QR inline at
 *      Còn phải thu (saves once, 0 email, 0 modal, unfolds inline QR), preserves 'Chốt theo Sales' label.
 *   3. OpsQuickOrderView.js: Tạo QR inline inside Tổng phải thu (saves once, 0 email, 0 modal, unfolds inline QR),
 *      savedBox toggles same inline QR, preserves 'Chốt theo Sales' label & 3 footer buttons.
 *   4. OpsOrderDetailView.js: inline QR at Còn phải thu on BOTH Desktop (1366px) and Mobile (390px) with 0 modal,
 *      Thu gọn khung collapses cleanly, 'Chốt theo Sales' + normalized CC.
 *   5. OpsEmailPreviewView.js: 0 QR leak on Tab Gửi NCC even with fromQuickOrder:true, Tab Gửi khách uses shared
 *      mountInlineOrderPaymentQr, locks Đính kèm QR & Gửi khách when QR dirty/updating, strict double-click guard
 *      on both send handlers, tab switch preserves draft, displays 'Chốt theo Sales' instead of hardcoded 'đã xác minh'.
 *   6. Hygiene Gate: 0 Unicode Emoji & 0 external CDN across all 7 owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const loadEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const sleep = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function patchCanvasForHappyDom(doc) {
  const origCreateEl = doc.createElement.bind(doc);
  doc.createElement = (tagName) => {
    const el = origCreateEl(tagName);
    if (String(tagName).toLowerCase() === 'canvas') {
      el.getContext = () => ({
        fillStyle: '',
        font: '',
        textAlign: '',
        fillRect: () => {},
        fillText: () => {}
      });
      el.toBlob = (cb, type) => {
        cb(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: type || 'image/png' }));
      };
      el.toDataURL = () => 'data:image/png;base64,iVBORw0KGgo=';
    }
    return el;
  };
}

// ============================================================================
// TC01: OpsVietQr.js — Locked company transfer template + Full Inline QR State Machine
// ============================================================================
test('v6.11.60 [M35.06 1/6] OpsVietQr: locked company transfer copy + inline auto-generate 3.9M -> dirty 1M -> confirm -> out-of-order race -> API error -> Thu gọn khung', async () => {
  const qrMod = await loadEsm('src', 'utils', 'OpsVietQr.js');

  // 1) Locked company account in buildTransferCopyText (ignores spoofed bankAccount override — L890 fix)
  const copyBuilt = qrMod.buildTransferCopyText({
    orderCode: 'timesbk3506',
    amount: 3900000,
    remainingReceivable: 3900000,
    bankAccount: {
      accountGroup: 'COMPANY_BANK',
      accountNumber: '111122223333',
      accountHolder: 'CA NHAN GIA MAO',
      bankName: 'FAKE BANK'
    }
  });
  assert.equal(copyBuilt.ok, true);
  assert.equal(
    copyBuilt.text,
    [
      'Em gửi anh/chị thông tin chuyển khoản của Times Travel ạ:',
      '',
      'Số tài khoản: 9991995119999',
      'Chủ tài khoản: CTY TNHH TIMES TRAVEL VIET NAM',
      'Ngân hàng: MB Bank – Chi nhánh Việt Trì',
      'Số tiền: 3.900.000đ',
      'Nội dung CK: TIMESBK3506',
      '',
      'Lưu ý: Booking không hoàn, không hủy.',
      '',
      'Đối với booking có yêu cầu xuất hóa đơn, anh/chị vui lòng liên hệ Sales trước khi đặt phòng và thanh toán để được hỗ trợ ạ.'
    ].join('\n')
  );
  assert.equal(copyBuilt.text.includes('111122223333'), false);

  // 2) Full inline QR state machine in DOM
  const win = new Window({ url: 'https://ctv.timestravel.vn/', width: 390, height: 844 });
  const doc = win.document;
  patchCanvasForHappyDom(doc);

  const origClipboardItem = globalThis.ClipboardItem;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const clipWrites = [];
  const clipTexts = [];
  class MockClipboardItem {
    constructor(items) { this.items = items; }
  }
  globalThis.ClipboardItem = MockClipboardItem;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        write: async (arr) => {
          const item = arr[0];
          const pngBlob = await item.items['image/png'];
          const txtBlob = await item.items['text/plain'];
          clipWrites.push({
            keys: Object.keys(item.items).sort(),
            pngType: pngBlob.type,
            txtVal: await txtBlob.text()
          });
        },
        writeText: async (txt) => { clipTexts.push(txt); }
      }
    }
  });

  try {
    const apiCalls = [];
    const deferredByAmount = new Map();
    let failNextAmount = null;
    const mockOpsClient = {
      createTingeeDynamicQr: async (args) => {
        apiCalls.push({ amount: args.amount, orderCode: args.orderCode });
        if (failNextAmount !== null && args.amount === failNextAmount) {
          failNextAmount = null;
          throw new Error('Tingee timeout 504');
        }
        if (deferredByAmount.has(args.amount)) {
          return deferredByAmount.get(args.amount).promise;
        }
        const built = qrMod.buildVietQrPayload({
          dataEnv: 'live',
          bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
          amount: args.amount,
          orderCode: args.orderCode,
          allowOverRemaining: true
        });
        return {
          ok: true,
          paymentIntentId: `int_${args.orderCode}_${args.amount}`,
          billId: `QRD_${args.amount}`,
          amount: args.amount,
          memo: args.orderCode,
          qrCode: built.qrPayload,
          qrCodeImage: '',
          status: 'PENDING_PAYMENT',
          companyAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT
        };
      }
    };

    const host = doc.createElement('div');
    doc.body.appendChild(host);
    let lastState = null;
    let collapsedCount = 0;

    const ctrl = qrMod.mountInlineOrderPaymentQr({
      container: host,
      order: {
        orderCode: 'TIMESBK3506',
        totalReceivable: 3900000,
        actualReceived: 0,
        remainingReceivable: 3900000
      },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc,
      onCollapse: () => { collapsedCount += 1; },
      onStateChange: (st) => { lastState = st; }
    });

    await sleep(45);
    // Clean auto-generated state for 3.900.000đ
    assert.equal(apiCalls.length, 1);
    assert.equal(apiCalls[0].amount, 3900000);
    const amtInp = host.querySelector('[data-qr-amount-input="1"]');
    const updateBtn = host.querySelector('[data-qr-update-btn="1"]');
    const hintLine = host.querySelector('[data-qr-hint-line="1"]');
    const staleOverlay = host.querySelector('[data-qr-stale-overlay="1"]');
    const copyQrBtn = host.querySelector('[data-qr-copy-image="1"]');
    const copyMemoBtn = host.querySelector('[data-qr-copy-memo="1"]');
    const collapseBtn = host.querySelector('[data-qr-collapse="1"]');

    assert.equal(amtInp.value, '3.900.000');
    assert.equal(updateBtn.hidden, true, 'Clean state must hide Cập nhật QR button');
    assert.equal(hintLine.textContent, 'Có thể sửa số tiền thu đợt này.');
    assert.equal(staleOverlay.hidden, true, 'Clean state must hide stale overlay');
    assert.ok(host.querySelector('[data-qr-visual="1"] svg'), 'Clean state renders crisp QR SVG');
    assert.equal(host.querySelector('[data-qr-order-code-line="1"]').textContent, 'TIMESBK3506');
    assert.equal(copyQrBtn.disabled, false);
    assert.equal(copyMemoBtn.disabled, false);
    assert.equal(lastState.canCopy, true);
    assert.equal(lastState.isDirty, false);
    assert.equal(collapseBtn.textContent, 'Thu gọn khung');

    // Dual-MIME Sao chép QR writes image/png + exact pure TIMESBK3506 text/plain
    copyQrBtn.click();
    await sleep(30);
    assert.equal(clipWrites.length, 1);
    assert.deepEqual(clipWrites[0], {
      keys: ['image/png', 'text/plain'],
      pngType: 'image/png',
      txtVal: 'TIMESBK3506'
    });

    // Edit amount to 1.000.000đ -> NO API call on keystroke, shows Cập nhật QR + stale overlay + locks ALL copy
    amtInp.value = '1000000';
    amtInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(25);
    assert.equal(apiCalls.length, 1, 'Typing must NOT call API automatically');
    assert.equal(updateBtn.hidden, false, 'Dirty state must reveal Cập nhật QR');
    assert.equal(updateBtn.disabled, false);
    assert.equal(hintLine.textContent, 'Bấm Cập nhật QR sau khi sửa số tiền.');
    assert.equal(staleOverlay.hidden, false, 'Dirty state must show QR CHỜ CẬP NHẬT overlay');
    assert.ok(staleOverlay.textContent.includes('QR CHỜ CẬP NHẬT'));
    assert.ok(staleOverlay.textContent.includes('Chưa xác nhận số tiền mới'));
    assert.equal(copyQrBtn.disabled, true, 'Copy QR MUST be locked while dirty');
    assert.equal(copyMemoBtn.disabled, true, 'Copy CK MUST be locked while dirty (L1420 fix)');
    assert.equal(lastState.canCopy, false);
    assert.equal(lastState.isDirty, true);

    // Click Cập nhật QR -> confirms 1.000.000đ & unlocks copy with 1.000.000đ
    updateBtn.click();
    await sleep(45);
    assert.equal(apiCalls.length, 2);
    assert.equal(apiCalls[1].amount, 1000000);
    assert.equal(updateBtn.hidden, true);
    assert.equal(staleOverlay.hidden, true);
    assert.equal(copyQrBtn.disabled, false);
    assert.equal(copyMemoBtn.disabled, false);
    assert.equal(lastState.canCopy, true);
    assert.equal(lastState.confirmedAmount, 1000000);

    copyMemoBtn.click();
    await sleep(25);
    assert.equal(clipTexts.length, 1);
    assert.ok(clipTexts[0].includes('Số tiền: 1.000.000đ'));
    assert.ok(clipTexts[0].includes('Số tài khoản: 9991995119999'));
    assert.ok(clipTexts[0].includes('Nội dung CK: TIMESBK3506'));

    // Race-condition out-of-order test: start slow 1.200.000đ, then switch to fast 1.500.000đ -> slow response MUST be discarded
    const slowDef = makeDeferred();
    deferredByAmount.set(1200000, slowDef);
    amtInp.value = '1200000';
    amtInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    updateBtn.click();
    await sleep(15);
    assert.equal(lastState.isUpdating, true);
    assert.equal(copyQrBtn.disabled, true);
    assert.equal(copyMemoBtn.disabled, true);

    // While 1.2M is still in-flight, user edits to 1.5M and clicks Cập nhật QR
    amtInp.value = '1500000';
    amtInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    updateBtn.click();
    await sleep(45);
    assert.equal(lastState.confirmedAmount, 1500000);
    assert.equal(lastState.canCopy, true);

    // Now resolve stale 1.2M response LATE -> must be completely ignored!
    const staleBuilt = qrMod.buildVietQrPayload({
      dataEnv: 'live',
      bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
      amount: 1200000,
      orderCode: 'TIMESBK3506',
      allowOverRemaining: true
    });
    slowDef.resolve({
      ok: true,
      paymentIntentId: 'int_stale_1200000',
      billId: 'QRD_STALE',
      amount: 1200000,
      memo: 'TIMESBK3506',
      qrCode: staleBuilt.qrPayload
    });
    deferredByAmount.delete(1200000);
    await sleep(40);
    assert.equal(lastState.confirmedAmount, 1500000, 'Late out-of-order response MUST NOT overwrite newer confirmed QR');
    assert.equal(ctrl.getActiveSnapshot().amount, 1500000);

    // API Error test: edit to 1.200.000đ -> API rejects -> keeps 1.200.000 in input, NEVER uses old QR, keeps Copy locked
    failNextAmount = 1200000;
    amtInp.value = '1200000';
    amtInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    updateBtn.click();
    await sleep(45);
    assert.equal(amtInp.value, '1.200.000', 'API failure MUST preserve user typed amount');
    assert.equal(lastState.canCopy, false, 'API failure MUST keep Copy locked');
    assert.equal(lastState.hasConfirmedQr, false, 'API failure MUST NOT reuse old QR as confirmed');
    assert.equal(copyQrBtn.disabled, true);
    assert.equal(copyMemoBtn.disabled, true);
    assert.equal(updateBtn.hidden, false, 'Cập nhật QR remains visible for retry');
    assert.equal(host.querySelector('[data-qr-error-line="1"]').hidden, false);

    // Exceeds remaining (> 3.900.000) -> blocked
    amtInp.value = '4500000';
    amtInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(20);
    assert.equal(updateBtn.disabled, true, 'Amount exceeding Còn phải thu must disable Cập nhật QR');
    assert.equal(copyQrBtn.disabled, true);
    assert.equal(copyMemoBtn.disabled, true);

    // Collapse button invokes onCollapse without leaving page
    collapseBtn.click();
    assert.equal(collapsedCount, 1);

    ctrl.destroy();
  } finally {
    if (origClipboardItem === undefined) delete globalThis.ClipboardItem;
    else globalThis.ClipboardItem = origClipboardItem;
    if (origNavigatorDesc) Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    await win.happyDOM.close();
  }
});

// ============================================================================
// TC02: OpsDetailedOrderView.js — Mobile Gửi email below TO/CC + Inline Tạo QR + Chốt theo Sales
// ============================================================================
test('v6.11.60 [M35.06 2/6] OpsDetailedOrderView: Mobile Gửi email below TO/CC, Inline Tạo QR at Còn phải thu (1 save, 0 mail, 0 modal), Chốt theo Sales', async () => {
  const detailedMod = await loadEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 390, height: 844 });
  win.innerWidth = 390;
  const doc = win.document;

  const supChotSales = {
    supplierCode: 'KS_SALES_01',
    name: 'ADORA ART HOTEL 4*',
    serviceType: 'hotel',
    bookingEmail: 'booking@adora.com',
    bookingCcEmails: 'sales@adora.com; ketoan@adora.com; founder@timestravel.vn',
    emailVerifiedStatus: 'Chốt theo Sales'
  };

  let createCalls = 0;
  const emailOpened = [];
  const detailOpened = [];

  try {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const ctrl = detailedMod.renderOpsDetailedOrderView(host, {
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', canCreateEditOrder: true },
      bootstrap: { config: { activeDataEnv: 'live' }, actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' } },
      state: { suppliersCache: [supChotSales], catalogHotels: [] },
      client: {
        listSuppliers: async () => ({ suppliers: [supChotSales] }),
        listSupplierVouchers: async () => ({ vouchers: [] }),
        listSupplierProducts: async () => ({ products: [] }),
        createDetailedOrder: async (payload) => {
          createCalls += 1;
          return {
            ok: true,
            orderCode: `TIMESBK_DET_${createCalls}`,
            order: {
              orderCode: `TIMESBK_DET_${createCalls}`,
              totalReceivable: payload.totalReceivable || 3900000,
              actualReceived: 0,
              remainingReceivable: payload.totalReceivable || 3900000
            },
            items: [{ itemId: `TIMESBK_DET_${createCalls}_i1`, supplierName: 'ADORA ART HOTEL 4*' }]
          };
        }
      },
      onOpenEmailPreview: (p) => emailOpened.push(p),
      onOpenOrderDetail: (c) => detailOpened.push(c),
      onToast: () => {}
    }, {
      guestRepName: 'Nguyễn Văn A',
      items: [{
        serviceType: 'hotel',
        selectedSupplier: supChotSales,
        supplierCode: 'KS_SALES_01',
        supplierName: 'ADORA ART HOTEL 4*',
        checkIn: '2027-01-02',
        checkOut: '2027-01-04',
        adults: 2,
        roomLines: [{
          roomName: 'Premium Twin',
          qty: 1,
          nights: 2,
          bedType: 'Double',
          unitSell: 1950000,
          unitNet: null
        }],
        expanded: true
      }]
    });
    await sleep(60);

    // 1) M35.05 label sync: displays 'Chốt theo Sales' (NOT hardcoded 'Đã xác minh') & cleans disallowed CC
    const toTag = host.querySelector('.ops-do-email-tag');
    assert.ok(toTag);
    assert.equal(toTag.textContent, 'Chốt theo Sales');
    const ccInput = host.querySelector('[data-field="bookingCcText"]');
    assert.equal(ccInput.value, 'sales@adora.com', 'Disallowed finance/internal CC must be stripped');

    // 2) Mobile Gửi email placed directly below TO/CC inside .ops-do-email-mobile-act-row
    const emailBar = host.querySelector('.ops-do-email-inline-bar');
    const mobileEmailRow = emailBar.querySelector('.ops-do-email-mobile-act-row');
    const mobileEmailBtn = mobileEmailRow?.querySelector('[data-action="mobile-service-email"]');
    assert.ok(mobileEmailBtn, 'Mobile Gửi email button rendered below TO/CC');
    assert.equal(mobileEmailBtn.textContent, 'Gửi email');
    const detailedCss = doc.head.textContent;
    assert.ok(detailedCss.includes('.ops-do-svc-head-acts [data-action="toggle-service-email"]{display:none!important}'));
    assert.ok(detailedCss.includes('.ops-do-email-mobile-act-row{display:none!important}'));
    // Desktop @media (min-width:1024px) spans .ops-do-inline-qr-slot across full summary grid row (grid-column: 1 / -1)
    const detailedDesktopMedia = detailedCss.slice(detailedCss.indexOf('@media (min-width:1024px)'));
    assert.ok(
      /\.ops-do-summary-card\s+\.ops-do-inline-qr-slot\{[^}]*grid-column\s*:\s*1\s*\/\s*-1/.test(detailedDesktopMedia),
      'OpsDetailedOrderView desktop @media (min-width:1024px) must set .ops-do-summary-card .ops-do-inline-qr-slot { grid-column: 1 / -1 }'
    );
    assert.ok(
      detailedDesktopMedia.includes('.ops-do-inline-qr-slot[hidden]{display:none!important}'),
      'OpsDetailedOrderView desktop @media (min-width:1024px) must enforce .ops-do-inline-qr-slot[hidden]{display:none!important}'
    );
    const workspaceCss = readRepo('assets/ops-workspace.css');
    assert.ok(
      /@media\s*\(\s*min-width\s*:\s*1024px\s*\)\s*\{[^@]*\.ops-do-summary-card\s+\.ops-do-inline-qr-slot\s*\{[^}]*grid-column\s*:\s*1\s*\/\s*-1/s.test(workspaceCss),
      'assets/ops-workspace.css @media (min-width:1024px) must set .ops-do-summary-card .ops-do-inline-qr-slot { grid-column: 1 / -1 }'
    );
    assert.ok(
      /@media\s*\(\s*min-width\s*:\s*1024px\s*\)\s*\{[^@]*\.ops-do-inline-qr-slot\[hidden\]\s*\{[^}]*display\s*:\s*none\s*!important/s.test(workspaceCss),
      'assets/ops-workspace.css @media (min-width:1024px) must enforce .ops-do-inline-qr-slot[hidden]{display:none!important}'
    );

    // 3) Inline Tạo QR at Còn phải thu: saves ONCE (0 email, 0 navigation, 0 modal) & unfolds inline QR right below Còn phải thu
    const remRow = host.querySelector('[data-summary-row="remaining-receivable"]');
    const inlineQrBtn = remRow?.querySelector('[data-action="toggle-detailed-inline-qr"]');
    assert.ok(inlineQrBtn, 'Tạo QR button present inside Còn phải thu box');
    inlineQrBtn.click();
    await sleep(80);

    assert.equal(createCalls, 1, 'Unsaved Detailed Order must save exactly 1 time on Tạo QR');
    assert.equal(emailOpened.length, 0, 'Tạo QR must NEVER send/open email');
    assert.equal(detailOpened.length, 0, 'Tạo QR must NOT leave Detailed Order page');
    assert.equal(doc.querySelector('[data-tt-ops-qr-modal-backdrop="1"]'), null, 'Tạo QR must NEVER open modal');
    const qrSlot = host.querySelector('[data-detailed-inline-qr-slot="true"]');
    assert.equal(qrSlot.hidden, false);
    assert.ok(qrSlot.querySelector('[data-qr-block="order-payment-qr"]'));
    assert.equal(qrSlot.querySelector('[data-qr-order-code-line="1"]').textContent, 'TIMESBK_DET_1');

    // Thu gọn khung collapses inline QR while staying on page
    qrSlot.querySelector('[data-qr-collapse="1"]').click();
    assert.equal(qrSlot.hidden, true);

    // Clicking Mobile Gửi email after already saving reuses saved order without duplicate createDetailedOrder call!
    mobileEmailBtn.click();
    await sleep(40);
    assert.equal(createCalls, 1, 'Clicking Gửi email after saving must NOT create duplicate order');
    assert.equal(emailOpened.length, 1);
    assert.equal(emailOpened[0].orderCode, 'TIMESBK_DET_1');

    ctrl.destroy();
  } finally {
    await win.happyDOM.close();
  }
});

// ============================================================================
// TC03: OpsQuickOrderView.js — Inline Tạo QR in Tổng phải thu + Chốt theo Sales
// ============================================================================
test('v6.11.60 [M35.06 3/6] OpsQuickOrderView: Inline Tạo QR inside Tổng phải thu (1 save, 0 mail, 0 modal), savedBox toggles inline, Chốt theo Sales', async () => {
  const quickMod = await loadEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 390, height: 844 });
  win.innerWidth = 390;
  const doc = win.document;

  const supSales = {
    supplierCode: 'KS_Q_SALES',
    name: 'ADORA ART HOTEL 4*',
    region: 'TP.HCM',
    serviceType: 'hotel',
    bookingEmail: 'booking@adora.com',
    bookingCcEmails: 'sales@adora.com; ketoan@adora.com',
    emailVerifiedStatus: 'Chốt theo Sales'
  };

  let createQuickCalls = 0;
  const openedEmails = [];

  try {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const dispose = quickMod.renderOpsQuickOrderView(host, {
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', canCreateEditOrder: true },
      bootstrap: { config: { activeDataEnv: 'live' }, actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' } },
      state: { suppliersCache: [supSales], catalogHotels: [] },
      client: {
        listSuppliers: async () => ({ suppliers: [supSales] }),
        listSupplierVouchers: async () => ({ vouchers: [] }),
        listSupplierProducts: async () => ({ products: [] }),
        createQuickOrder: async (payload) => {
          createQuickCalls += 1;
          return {
            ok: true,
            order: {
              orderCode: `TIMESBK_QK_${createQuickCalls}`,
              totalReceivable: payload.totalReceivable || 3900000,
              actualReceived: 0,
              remainingReceivable: payload.totalReceivable || 3900000,
              pricingStatus: 'COMPLETE'
            },
            items: [{ itemId: 'i1' }]
          };
        }
      },
      getHotelRoomTypes: async () => ({ options: ['Premium Twin'], hasCatalogRooms: true, loadError: false }),
      onOpenEmailPreview: (p) => openedEmails.push(p),
      onToast: () => {}
    });

    // Pick supplier with 'Chốt theo Sales'
    const supInp = host.querySelector('[data-field="supplierName"]');
    supInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
    await sleep(25);
    const supOpt = host.querySelector('[data-supplier-option="KS_Q_SALES"]');
    assert.ok(supOpt.textContent.includes('Chốt theo Sales'), 'Dropdown must display Chốt theo Sales');
    assert.equal(supOpt.textContent.includes('Email đã xác minh'), false);
    supOpt.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
    await sleep(25);

    assert.equal(host.querySelector('[data-supplier-verified-badge="true"]').textContent.trim(), 'Chốt theo Sales');
    assert.equal(host.querySelector('[data-field="supplierCc"]').value, 'sales@adora.com');

    // Fill guest name & sell price (1.950.000 x 1 x 2 = 3.900.000đ)
    const guestInp = host.querySelector('[data-field="guestRepName"]');
    guestInp.value = 'Nguyễn Văn A';
    guestInp.dispatchEvent(new win.Event('input', { bubbles: true }));

    const sellInp = host.querySelector('[data-field="unitSell"]');
    assert.ok(sellInp, 'Sell price input present');
    sellInp.value = '1950000';
    sellInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(30);

    // Keep 3 footer buttons intact
    assert.ok(host.querySelector('[data-action="cancel-order"]'));
    assert.ok(host.querySelector('[data-action="save-only"]'));
    assert.ok(host.querySelector('[data-action="save-and-email"]'));

    // Click inline Tạo QR inside Tổng phải thu tile
    const qrTrigger = host.querySelector('[data-action="toggle-quick-inline-qr"]');
    assert.ok(qrTrigger, 'Tạo QR button present inside Tổng phải thu tile');
    qrTrigger.click();
    await sleep(80);

    assert.equal(createQuickCalls, 1, 'Unsaved Quick Order must save 1 time on Tạo QR');
    assert.equal(openedEmails.length, 0, 'Tạo QR must NOT open/send email');
    assert.equal(doc.querySelector('[data-tt-ops-qr-modal-backdrop="1"]'), null, 'Must NOT open QR modal');

    const slot = host.querySelector('[data-quick-inline-qr-slot="true"]');
    assert.equal(slot.hidden, false);
    assert.ok(slot.querySelector('[data-qr-block="order-payment-qr"]'));
    assert.equal(slot.querySelector('[data-qr-order-code-line="1"]').textContent, 'TIMESBK_QK_1');

    // Collapse via Thu gọn khung, then re-open via savedBox Tạo QR (still inline, 0 modal)
    slot.querySelector('[data-qr-collapse="1"]').click();
    assert.equal(slot.hidden, true);
    const savedQrBtn = host.querySelector('[data-action="open-quick-order-qr"]');
    assert.ok(savedQrBtn);
    savedQrBtn.click();
    await sleep(40);
    assert.equal(doc.querySelector('[data-tt-ops-qr-modal-backdrop="1"]'), null);
    assert.equal(slot.hidden, false);

    dispose();
  } finally {
    await win.happyDOM.close();
  }
});

// ============================================================================
// TC04: OpsOrderDetailView.js — Inline QR at Còn phải thu on BOTH Desktop & Mobile
// ============================================================================
test('v6.11.60 [M35.06 4/6] OpsOrderDetailView: Inline QR at Còn phải thu on Desktop (1366px) & Mobile (390px), 0 modal, Thu gọn khung & Chốt theo Sales', async () => {
  const detailMod = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  for (const vp of [
    { name: 'Desktop', width: 1366, height: 768 },
    { name: 'Mobile', width: 390, height: 844 }
  ]) {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: vp.width, height: vp.height });
    win.innerWidth = vp.width;
    const doc = win.document;
    try {
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const dispose = detailMod.renderOpsOrderDetailView(host, {
        doc,
        win,
        actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canAccessOps: true },
        bootstrap: { config: { activeDataEnv: 'live' }, actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' } },
        client: {
          getOrderDetail: async () => ({
            order: {
              orderCode: 'TIMESBK_OD_60',
              dataEnv: 'live',
              status: 'confirmed',
              pricingStatus: 'COMPLETE',
              totalReceivable: 3900000,
              actualReceived: 0,
              remainingReceivable: 3900000,
              guestRepName: 'Nguyễn Văn A',
              salesEmail: 'sales1@timestravel.vn'
            },
            items: [{
              itemId: 'item_01',
              serviceType: 'hotel',
              supplierCode: 'KS_SALES_OD',
              supplierName: 'ADORA ART HOTEL 4*',
              itemStatus: 'draft_unsent',
              nights: 2,
              verifiedSupplierEmail: 'booking@adora.com',
              supplierCc: ['sales@adora.com', 'ketoan@adora.com'],
              roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitSell: 1950000, unitNet: null, netStatus: 'missing' }]
            }]
          }),
          listOrderComments: async () => ({ comments: [], unreadCount: 0 }),
          listSuppliers: async () => ({
            suppliers: [{
              supplierCode: 'KS_SALES_OD',
              name: 'ADORA ART HOTEL 4*',
              bookingEmail: 'booking@adora.com',
              bookingCcEmails: 'sales@adora.com',
              emailVerifiedStatus: 'Chốt theo Sales'
            }]
          })
        },
        onToast: () => {},
        navigate: () => {},
        onOpenEmailPreview: () => {}
      }, { orderCode: 'TIMESBK_OD_60' });
      await sleep(80);

      // Supplier email status badge shows 'Chốt theo Sales' & disallowed finance CC stripped
      const statusBadge = host.querySelector('[data-item-email-status="Chốt theo Sales"]');
      assert.ok(statusBadge, `${vp.name}: must display Chốt theo Sales status`);
      const ccField = host.querySelector('[data-field="bookingEmailCc"]');
      assert.equal(ccField.value, 'sales@adora.com', `${vp.name}: disallowed finance CC must be stripped`);

      // Click Tạo QR -> unfolds inline QR frame right below Còn phải thu (ZERO modal!)
      const qrBtn = host.querySelector('[data-action="open-payment-qr"]');
      assert.ok(qrBtn, `${vp.name}: Tạo QR button rendered`);
      assert.equal(qrBtn.disabled, false);
      qrBtn.click();
      await sleep(50);

      assert.equal(doc.querySelector('[data-tt-ops-qr-modal-backdrop="1"]'), null, `${vp.name}: must NEVER open modal`);
      const inlineSlot = host.querySelector('[data-order-detail-inline-qr-slot="true"]');
      assert.ok(inlineSlot, `${vp.name}: inline QR slot rendered`);
      assert.ok(inlineSlot.querySelector('[data-qr-block="order-payment-qr"]'));
      assert.equal(inlineSlot.querySelector('[data-qr-order-code-line="1"]').textContent, 'TIMESBK_OD_60');

      // Click Thu gọn khung -> collapses inline QR cleanly
      inlineSlot.querySelector('[data-qr-collapse="1"]').click();
      await sleep(30);
      assert.equal(host.querySelector('[data-order-detail-inline-qr-slot="true"]'), null, `${vp.name}: Thu gọn khung collapses slot`);

      dispose();
    } finally {
      await win.happyDOM.close();
    }
  }
});

// ============================================================================
// TC05: OpsEmailPreviewView.js — 0 QR on Gửi NCC + Inline QR on Gửi khách + Dirty Lock + Double-Click Guard + Chốt theo Sales
// ============================================================================
test('v6.11.60 [M35.06 5/6] OpsEmailPreviewView: 0 QR leak on Gửi NCC, lazy-mount QR on Gửi khách + dirty lock on Gửi khách, double-click guard, draft preservation, Chốt theo Sales', async () => {
  const emailMod = await loadEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const qrMod = await loadEsm('src', 'utils', 'OpsVietQr.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 390, height: 844 });
  const doc = win.document;

  const supSendDef = makeDeferred();
  const custSendDef = makeDeferred();
  let supSendCount = 0;
  let createTingeeCalls = 0;
  let custSendPayloads = [];
  let custSendShouldFail = false;

  try {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const dispose = emailMod.renderOpsEmailPreviewView(host, {
      doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canAccessOps: true },
      bootstrap: { config: { activeDataEnv: 'live', gmailSendMode: 'live' } },
      client: {
        previewBookingEmail: async () => ({
          preview: {
            subject: 'TIMES TRAVEL | TIMESBK_EM60 | ADORA ART HOTEL',
            bodyText: 'Dear Team,\n- Mã nội bộ: TIMESBK_EM60',
            to: 'booking@adora.com',
            supplierCc: ['sales@adora.com'],
            supplierEmailVerified: true,
            emailVerifiedStatus: 'Chốt theo Sales',
            itemStatus: 'draft_unsent',
            dataEnv: 'live',
            cc: []
          }
        }),
        getOrderDetail: async () => ({
          order: {
            orderCode: 'TIMESBK_EM60',
            guestRepName: 'Nguyễn Văn A',
            customerEmail: 'customer@example.com',
            totalReceivable: 3900000,
            actualReceived: 0,
            remainingReceivable: 3900000,
            pricingStatus: 'COMPLETE'
          },
          items: [
            {
              itemId: 'i1',
              serviceType: 'hotel',
              supplierName: 'ADORA ART HOTEL 4*',
              checkIn: '2027-01-02',
              checkOut: '2027-01-04',
              nights: 2,
              adults: 2,
              roomLines: [{ roomName: 'Premium Twin', qty: 1, nights: 2, bedType: 'Double', unitSell: 1950000 }]
            },
            {
              itemId: 'i2',
              serviceType: 'hotel',
              supplierName: 'FURAMA RESORT 5*',
              checkIn: '2027-01-04',
              checkOut: '2027-01-05',
              nights: 1,
              adults: 2,
              roomLines: [{ roomName: 'Garden Deluxe', qty: 1, nights: 1, bedType: 'Double', unitSell: 0 }]
            }
          ]
        }),
        createTingeeDynamicQr: async (args) => {
          createTingeeCalls += 1;
          const built = qrMod.buildVietQrPayload({
            dataEnv: 'live',
            bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
            amount: args.amount,
            orderCode: args.orderCode,
            allowOverRemaining: true
          });
          return {
            ok: true,
            paymentIntentId: `int_em60_${args.amount}_${createTingeeCalls}`,
            billId: `QRD_EM60_${createTingeeCalls}`,
            amount: args.amount,
            memo: args.orderCode,
            qrCode: built.qrPayload,
            qrCodeImage: '',
            status: 'PENDING_PAYMENT',
            companyAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT
          };
        },
        sendItemEmail: async () => {
          supSendCount += 1;
          return supSendDef.promise;
        },
        sendCustomerEmail: async (payload) => {
          custSendPayloads.push(payload);
          if (custSendShouldFail) throw new Error('SMTP temporary error');
          return custSendDef.promise;
        }
      },
      onToast: () => {},
      onOpenOrderDetail: () => {},
      navigate: () => {}
    }, {
      orderCode: 'TIMESBK_EM60',
      itemId: 'i1',
      items: [
        { itemId: 'i1', supplierName: 'ADORA ART HOTEL 4*' },
        { itemId: 'i2', supplierName: 'FURAMA RESORT 5*' }
      ],
      fromQuickOrder: true,
      allowOverRemainingQr: true,
      totalReceivable: 3900000,
      remainingReceivable: 3900000
    });
    await sleep(80);

    // 1) Tab Gửi NCC has ZERO QR block, ZERO [data-quick-order-qr-host] leak, and ZERO createTingeeDynamicQr calls!
    assert.equal(createTingeeCalls, 0, 'Opening preview on default Tab Gửi NCC must fire 0 createTingeeDynamicQr calls');
    // Switching services via switcherBar while on Tab Gửi NCC must ALSO fire 0 createTingeeDynamicQr calls
    const switchToI2 = host.querySelector('[data-switch-item-id="i2"]');
    assert.ok(switchToI2, 'switcherBar rendered for multi-service order');
    switchToI2.click();
    await sleep(60);
    assert.equal(createTingeeCalls, 0, 'Switching service in switcherBar while on Tab Gửi NCC must fire 0 createTingeeDynamicQr calls');
    host.querySelector('[data-switch-item-id="i1"]').click();
    await sleep(60);
    assert.equal(createTingeeCalls, 0, 'Switching back in switcherBar while on Tab Gửi NCC must fire 0 createTingeeDynamicQr calls');

    const supPanel = host.querySelector('[data-email-panel="supplier"]');
    const custPanel = host.querySelector('[data-email-panel="customer"]');
    assert.equal(supPanel.hidden, false);
    assert.equal(custPanel.hidden, true);
    assert.equal(supPanel.querySelector('[data-qr-block="order-payment-qr"]'), null, 'Tab Gửi NCC MUST NOT contain QR');
    assert.equal(host.querySelector('[data-quick-order-qr-host="true"]'), null, 'Legacy showQuickOrderQr host MUST be removed');
    assert.equal(custPanel.querySelector('[data-qr-block="order-payment-qr"]'), null, 'Customer QR must stay lazy-unmounted while on Tab Gửi NCC');

    // 2) Displays 'Chốt theo Sales' (NOT hardcoded 'đã xác minh')
    const verHelp = supPanel.querySelector('[data-supplier-email-verified-status="Chốt theo Sales"]');
    assert.ok(verHelp, 'Supplier preview must show Chốt theo Sales status');
    assert.ok(verHelp.textContent.includes('Chốt theo Sales'));

    // 3) Edit draft on Tab Gửi NCC -> switch to Tab Gửi khách -> lazy mounts & auto-generates QR once
    const supBody = supPanel.querySelector('[data-email-field="bodyText"]');
    supBody.value = 'Dear Team,\n- Mã nội bộ: TIMESBK_EM60\n#Note: Tầng cao';
    supBody.dispatchEvent(new win.Event('input', { bubbles: true }));

    host.querySelector('[data-email-tab="customer"]').click();
    await sleep(50);
    assert.equal(supPanel.hidden, true);
    assert.equal(custPanel.hidden, false);
    assert.equal(createTingeeCalls, 1, 'Switching to Tab Gửi khách must lazy-mount & fire exactly 1 createTingeeDynamicQr call');

    // 4) Tab Gửi khách uses shared mountInlineOrderPaymentQr + locks Gửi khách & checkbox when QR dirty!
    const custQrBox = custPanel.querySelector('[data-qr-block="order-payment-qr"]');
    assert.ok(custQrBox, 'Tab Gửi khách mounts shared mountInlineOrderPaymentQr');
    const includeQrChk = custPanel.querySelector('[data-customer-field="includeQr"]');
    const sendCustBtn = custPanel.querySelector('[data-customer-action="send-customer"]');
    const qrAmtInp = custQrBox.querySelector('[data-qr-amount-input="1"]');
    const qrUpdateBtn = custQrBox.querySelector('[data-qr-update-btn="1"]');

    assert.equal(includeQrChk.checked, true);
    assert.equal(sendCustBtn.disabled, false);

    // Edit QR amount without clicking Cập nhật QR -> locks Đính kèm QR & Gửi khách!
    qrAmtInp.value = '1000000';
    qrAmtInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(25);
    assert.equal(includeQrChk.disabled, true, 'Dirty QR must lock Đính kèm QR checkbox');
    assert.equal(sendCustBtn.disabled, true, 'Dirty QR must hard-lock Gửi khách button');

    // Click Cập nhật QR -> unlocks Gửi khách with confirmed 1.000.000đ
    qrUpdateBtn.click();
    await sleep(45);
    assert.equal(createTingeeCalls, 2);
    assert.equal(includeQrChk.disabled, false);
    assert.equal(sendCustBtn.disabled, false);

    // Edit customer body draft -> verify preserved across tab switch & error
    const custBody = custPanel.querySelector('[data-customer-field="bodyText"]');
    custBody.value = 'Bản nháp khách hàng chỉnh tay TIMESBK_EM60';
    custBody.dispatchEvent(new win.Event('input', { bubbles: true }));

    host.querySelector('[data-email-tab="supplier"]').click();
    await sleep(20);
    assert.ok(supBody.value.includes('#Note: Tầng cao'), 'Tab Gửi NCC draft preserved');

    // Double-click guard on Tab Gửi NCC
    const sendSupBtn = supPanel.querySelector('[data-email-action="send"]');
    sendSupBtn.click();
    sendSupBtn.click();
    await sleep(20);
    assert.equal(supSendCount, 1, 'Double-click on Gửi NCC must send strictly once');
    supSendDef.resolve({ ok: true, sendStatus: 'preview_blocked', previewOnly: true });
    await sleep(30);

    // Switch back to Tab Gửi khách -> customer draft still preserved & QR not re-generated!
    host.querySelector('[data-email-tab="customer"]').click();
    await sleep(25);
    assert.equal(createTingeeCalls, 2, 'Re-visiting Tab Gửi khách must NOT re-trigger createTingeeDynamicQr');
    assert.equal(custBody.value, 'Bản nháp khách hàng chỉnh tay TIMESBK_EM60', 'Tab Gửi khách draft preserved');

    // Send error preserves draft & does not mark sent
    custSendShouldFail = true;
    sendCustBtn.click();
    await sleep(35);
    assert.equal(custSendPayloads.length, 1);
    assert.equal(custSendPayloads[0].qrAmount, 1000000, 'Customer send uses confirmed 1.000.000đ');
    assert.equal(custBody.value, 'Bản nháp khách hàng chỉnh tay TIMESBK_EM60', 'Error keeps preview draft');
    assert.ok(custPanel.textContent.includes('SMTP temporary error'));

    // Double-click guard on Tab Gửi khách
    custSendShouldFail = false;
    sendCustBtn.click();
    sendCustBtn.click();
    await sleep(20);
    assert.equal(custSendPayloads.length, 2, 'Double-click on Gửi khách must send strictly once');
    custSendDef.resolve({ ok: true, message: 'Đã gửi thành công' });
    await sleep(30);

    dispose();
  } finally {
    await win.happyDOM.close();
  }
});

// ============================================================================
// TC06: Hygiene Gate — 0 Unicode Emoji & 0 External CDN across all 7 owned files
// ============================================================================
test('v6.11.60 [M35.06 6/6] Hygiene Gate: 0 Unicode Emoji & 0 external CDN across all 7 owned files', () => {
  const ownedFiles = [
    'src/utils/OpsVietQr.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsEmailPreviewView.js',
    'assets/ops-workspace.css',
    'tests/v61160_m3506_mobile_email_qr.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
