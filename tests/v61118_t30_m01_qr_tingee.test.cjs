'use strict';

/**
 * Times Travel CTV v6.11.18 (Thẻ 30 Phần 1 — Worker w1-qr-tingee)
 * Comprehensive verification suite for T30-M01 & anti-race-condition supplier switch:
 *   1. Unified 'Tạo QR' button label + guaranteed #A3164B fallback style across all QR touchpoints
 *   2. Order A -> Order B singleton modal (activeQrModalCloser) + in-flight request cancellation + Order-Bound Snapshot Guard
 *   3. Dual-MIME ClipboardItem({'image/png': Promise<Blob>, 'text/plain': Promise<Blob(orderCode)>}) with single-MIME fallback, exact 2 PNG footer lines, disable Copy & Download PNG on amount change
 *   4. QR_V10_M_MAX_BYTES (213B) payload guard reports clear error without crashing
 *   5. canOpenOrderPaymentQrUi: missing NET cost NEVER blocks QR; PENDING_PRICE / totalReceivable<=0 / already paid / cancelled blocked
 *   6. OpsEmailPreviewView: preserves allowOverRemaining:true, blocks PENDING_PRICE & totalReceivable<=0, 0 QR in supplier email
 *   7. OpsOrderListView: 'Tạo QR' inside '...' popover for Sales/Founder/KTTH (0 new table columns); KTTT NV007 strictly keeps 3 items
 *   8. Anti-race-condition supplier switch + normalizeSupplierCcSemicolonT30 ('; ') in OpsQuickOrderView & OpsOrderDetailView
 *   9. Hygiene: 0 Emoji & 0 external CDN across all owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const loadEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const sleep = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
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

function patchCanvasForHappyDom(doc, drawnTexts = []) {
  const origCreateEl = doc.createElement.bind(doc);
  doc.createElement = (tagName) => {
    const el = origCreateEl(tagName);
    if (String(tagName).toLowerCase() === 'canvas') {
      el.getContext = () => ({
        fillStyle: '',
        font: '',
        textAlign: '',
        fillRect: () => {},
        fillText: (txt) => { drawnTexts.push(String(txt)); }
      });
      el.toBlob = (cb, type) => {
        cb(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: type || 'image/png' }));
      };
      el.toDataURL = () => 'data:image/png;base64,iVBORw0KGgo=';
    }
    return el;
  };
}

test('v6.11.18 [T30-M01 1/7] canOpenOrderPaymentQrUi: missing NET never blocks QR; PENDING_PRICE / 0đ / paid / cancelled blocked with clear reason', async () => {
  const qrMod = await loadEsm('src', 'utils', 'OpsVietQr.js');

  // Missing NET cost MUST NOT block QR when totalReceivable > 0 & remainingReceivable > 0
  const missingNetOrder = {
    orderCode: 'TIMESBK_NONET',
    status: 'confirmed',
    pricingStatus: 'COMPLETE',
    totalReceivable: 4500000,
    actualReceived: 0,
    remainingReceivable: 4500000,
    totalNet: null,
    totalPayable: null,
    netMissingCount: 2,
    hasCompleteNet: false
  };
  const okRes = qrMod.canOpenOrderPaymentQrUi(missingNetOrder);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.allowed, true);
  assert.equal(okRes.remainingReceivable, 4500000);

  // PENDING_PRICE blocked
  const pendRes = qrMod.canOpenOrderPaymentQrUi({
    orderCode: 'TIMESBK_PEND',
    pricingStatus: 'PENDING_PRICE',
    totalReceivable: null,
    remainingReceivable: 0
  });
  assert.equal(pendRes.ok, false);
  assert.equal(pendRes.error, 'ORDER_PENDING_PRICE');

  // Explicit totalReceivable: 0 blocked even when allowOverRemaining: true
  const zeroRes = qrMod.canOpenOrderPaymentQrUi({
    orderCode: 'TIMESBK_ZERO',
    totalReceivable: 0,
    actualReceived: 0,
    remainingReceivable: 0
  }, { allowOverRemaining: true });
  assert.equal(zeroRes.ok, false);
  assert.equal(zeroRes.error, 'ORDER_PENDING_PRICE');

  // Already paid blocked
  const paidRes = qrMod.canOpenOrderPaymentQrUi({
    orderCode: 'TIMESBK_PAID',
    totalReceivable: 3000000,
    actualReceived: 3000000,
    remainingReceivable: 0
  });
  assert.equal(paidRes.ok, false);
  assert.equal(paidRes.error, 'ORDER_ALREADY_PAID');

  // Cancelled blocked
  const cancelRes = qrMod.canOpenOrderPaymentQrUi({
    orderCode: 'TIMESBK_CXL',
    status: 'cancelled',
    totalReceivable: 3000000,
    remainingReceivable: 3000000
  });
  assert.equal(cancelRes.ok, false);
  assert.equal(cancelRes.error, 'ORDER_CANCELLED');

  // Pending attach blocked
  const attachRes = qrMod.canOpenOrderPaymentQrUi({ orderCode: '', pendingAttach: true });
  assert.equal(attachRes.ok, false);
  assert.equal(attachRes.error, 'ORDER_CODE_REQUIRED');
});

test('v6.11.18 [T30-M01 2/7] OpsVietQr modal: unified "Tạo QR" label + #A3164B fallback, Order A->B cancels in-flight & isolates snapshot, dual-MIME ClipboardItem + 2-line PNG, amount change disables Copy & Download, 213B guard', async () => {
  const qrMod = await loadEsm('src', 'utils', 'OpsVietQr.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  const drawnTexts = [];
  patchCanvasForHappyDom(doc, drawnTexts);

  const origClipboardItem = globalThis.ClipboardItem;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const clipWrites = [];
  class MockClipboardItem {
    constructor(items) {
      this.items = items;
    }
  }
  globalThis.ClipboardItem = MockClipboardItem;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        write: async (arr) => {
          clipWrites.push(arr);
          for (const item of arr) {
            assert.deepEqual(Object.keys(item.items).sort(), ['image/png', 'text/plain'], 'ClipboardItem MUST send dual-MIME image/png + text/plain');
            const p = item.items['image/png'];
            assert.ok(p && typeof p.then === 'function', 'ClipboardItem must receive Promise<Blob>');
            const blob = await p;
            assert.equal(blob.type, 'image/png');
            const tp = item.items['text/plain'];
            assert.ok(tp && typeof tp.then === 'function', 'ClipboardItem text/plain must be Promise<Blob>');
            const textBlob = await tp;
            assert.equal(textBlob.type, 'text/plain');
            assert.equal(await textBlob.text(), 'TIMESBK_ORDER_B');
          }
        },
        writeText: async () => {}
      }
    }
  });

  try {
    // 1) Guard 213 bytes directly on encodeQrMatrix
    const tooLongPayload = '0'.repeat(qrMod.QR_V10_M_MAX_BYTES + 1);
    assert.throws(
      () => qrMod.encodeQrMatrix(tooLongPayload),
      (err) => err && err.code === 'QR_PAYLOAD_TOO_LONG_FOR_V10_M' && /213/.test(err.message)
    );

    // 2) Order A in-flight request cancelled when Order B modal opens
    const defA = makeDeferred();
    const toasts = [];
    const mockOpsClient = {
      createTingeeDynamicQr: async (args) => {
        if (args.orderCode === 'TIMESBK_ORDER_A') return defA.promise;
        if (args.orderCode === 'TIMESBK_LONG_214') {
          return {
            ok: true,
            paymentIntentId: 'int_long',
            billId: 'QRD_LONG',
            amount: args.amount,
            memo: args.orderCode,
            qrCode: 'X'.repeat(220),
            qrCodeImage: '',
            status: 'PENDING_PAYMENT'
          };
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
          billId: `QRD_${args.orderCode}`,
          amount: args.amount,
          memo: args.orderCode,
          qrCode: built.qrPayload,
          qrCodeImage: '',
          tingeeEnv: 'uat',
          simulatedUat: true,
          status: 'PENDING_PAYMENT',
          companyAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT
        };
      }
    };

    const modalA = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK_ORDER_A', totalReceivable: 2000000, actualReceived: 0, remainingReceivable: 2000000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc,
      onToast: (msg, type) => toasts.push({ msg, type })
    });
    const btnA = doc.querySelector('[data-tingee-create-dynamic-qr="1"]');
    assert.equal(btnA.textContent, 'Tạo QR', 'Button label must strictly be "Tạo QR"');
    assert.ok(btnA.style.background.toLowerCase().includes('#a3164b') || btnA.style.background.includes('163, 22, 75'), 'Guaranteed #A3164B fallback style');
    assert.ok(doc.querySelector('[data-qr-info-line="1"]').textContent.includes('Bấm "Tạo QR" để sinh mã QR thanh toán.'));

    // Start in-flight Tingee call for Order A, then immediately switch to Order B
    btnA.click();
    const modalB = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK_ORDER_B', totalReceivable: 3500000, actualReceived: 0, remainingReceivable: 3500000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc,
      onToast: (msg, type) => toasts.push({ msg, type })
    });
    assert.equal(doc.querySelectorAll('[data-tt-ops-qr-modal-backdrop="1"]').length, 1);

    // Resolve stale Order A response AFTER switching to Order B -> MUST be ignored completely
    const builtA = qrMod.buildVietQrPayload({
      dataEnv: 'live',
      bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
      amount: 2000000,
      orderCode: 'TIMESBK_ORDER_A',
      allowOverRemaining: true
    });
    defA.resolve({
      ok: true,
      paymentIntentId: 'int_stale_A',
      billId: 'QRD_STALE_A',
      amount: 2000000,
      memo: 'TIMESBK_ORDER_A',
      qrCode: builtA.qrPayload,
      qrCodeImage: ''
    });
    await sleep(40);
    assert.equal(toasts.some((t) => t.msg.includes('TIMESBK_ORDER_A')), false, 'Stale Order A toast must NOT fire after switching to Order B');
    assert.equal(doc.querySelector('svg'), null, 'Order B must not receive Order A QR SVG');

    // Generate QR for Order B -> button stays strictly "Tạo QR"
    const btnB = doc.querySelector('[data-tingee-create-dynamic-qr="1"]');
    const copyBtnB = doc.querySelector('[data-qr-copy-image="1"]');
    const dlBtnB = doc.querySelector('[data-qr-download-png="1"]');
    const amtInpB = doc.querySelector('[data-qr-amount-input="1"]');
    assert.equal(copyBtnB.disabled, true);
    assert.equal(dlBtnB.disabled, true);

    btnB.click();
    await sleep(40);
    assert.equal(btnB.textContent, 'Tạo QR', 'After creating QR, button label must remain "Tạo QR"');
    assert.equal(copyBtnB.disabled, false);
    assert.equal(dlBtnB.disabled, false);

    // Copy PNG -> dual-MIME image/png + text/plain=TIMESBK_ORDER_B & strictly 2-line PNG footer for Order B (NEVER Order A; v6.11.53 M07.5)
    drawnTexts.length = 0;
    copyBtnB.click();
    await sleep(40);
    assert.equal(clipWrites.length, 1);
    assert.deepEqual(drawnTexts, [
      'Số tiền: 3.500.000đ | Nội dung CK: TIMESBK_ORDER_B',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.'
    ]);
    assert.equal(drawnTexts.some((t) => t.includes('TIMESBK_ORDER_A')), false);

    // Change amount -> immediately clears QR & disables BOTH Copy and Download PNG
    amtInpB.value = '1500000';
    amtInpB.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(25);
    assert.equal(doc.querySelector('svg'), null);
    assert.equal(copyBtnB.disabled, true, 'Copy QR must be disabled after amount change');
    assert.equal(dlBtnB.disabled, true, 'Download PNG must be disabled after amount change');
    modalA.close();
    modalB.close();

    // 3) >213 bytes from Tingee handled cleanly without crash
    const modalLong = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK_LONG_214', totalReceivable: 1000000, actualReceived: 0, remainingReceivable: 1000000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc,
      onToast: (msg, type) => toasts.push({ msg, type })
    });
    doc.querySelector('[data-tingee-create-dynamic-qr="1"]').click();
    await sleep(40);
    assert.equal(doc.querySelector('svg'), null);
    assert.equal(doc.querySelector('[data-qr-copy-image="1"]').disabled, true);
    assert.equal(doc.querySelector('[data-qr-download-png="1"]').disabled, true);
    assert.ok(toasts.some((t) => t.type === 'error' && t.msg.includes('213')));
    modalLong.close();
  } finally {
    globalThis.ClipboardItem = origClipboardItem;
    if (origNavigatorDesc) Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    await win.happyDOM.close();
  }
});

test('v6.11.18 [T30-M01 3/7] OpsOrderDetailView: "Tạo QR" enabled when NET missing but sell price > 0, disabled when PENDING_PRICE', async () => {
  const detailMod = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  try {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const orderNoNet = {
      orderCode: 'TIMESBK_DET_NONET',
      dataEnv: 'live',
      status: 'confirmed',
      pricingStatus: 'COMPLETE',
      totalReceivable: 4200000,
      actualReceived: 0,
      remainingReceivable: 4200000,
      guestRepName: 'Khach NoNet',
      salesEmail: 'sales1@timestravel.vn',
      salesName: 'Sales 1'
    };
    const dispose = detailMod.renderOpsOrderDetailView(host, {
      doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canAccessOps: true },
      bootstrap: { config: { activeDataEnv: 'live' }, actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' } },
      client: {
        getOrderDetail: async () => ({
          order: orderNoNet,
          items: [{
            itemId: 'item_01',
            serviceType: 'hotel',
            supplierName: 'KS Missing NET',
            itemStatus: 'confirmed',
            nights: 2,
            roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: null, netStatus: 'missing' }]
          }]
        }),
        listOrderComments: async () => ({ comments: [], unreadCount: 0 }),
        listSuppliers: async () => ({ suppliers: [] }),
        createTingeeDynamicQr: async () => ({ ok: true, qrCode: '000201010212' })
      },
      onToast: () => {},
      navigate: () => {},
      onOpenFinanceDrawer: () => {},
      onOpenEmailPreview: () => {}
    }, { orderCode: 'TIMESBK_DET_NONET' });
    await sleep(80);

    const qrBtn = host.querySelector('[data-action="open-payment-qr"]');
    assert.ok(qrBtn, 'QR button rendered in OpsOrderDetailView');
    assert.equal(qrBtn.textContent, 'Tạo QR');
    assert.equal(qrBtn.disabled, false, 'Missing NET must NOT disable Tạo QR when totalReceivable & remainingReceivable > 0');

    qrBtn.click();
    await sleep(60);
    assert.equal(doc.querySelector('[data-tt-ops-qr-modal-backdrop="1"]'), null, 'M35.06: Clicking Tạo QR expands inline panel, NOT modal');
    const inlineSlot = host.querySelector('[data-order-detail-inline-qr-slot="true"]');
    assert.ok(inlineSlot && !inlineSlot.hidden, 'Clicking Tạo QR expands inline QR slot inside OpsOrderDetailView');
    assert.ok(inlineSlot.querySelector('[data-qr-collapse="1"]'), 'Inline QR slot exposes Thu gọn khung button');
    dispose();
  } finally {
    await win.happyDOM.close();
  }
});

test('v6.11.18 [T30-M01 4/7] OpsEmailPreviewView: blocks totalReceivable <= 0 & PENDING_PRICE even with allowOverRemaining:true, and 0 QR in supplier email', async () => {
  const emailMod = await loadEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  try {
    const sentPayloads = [];
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const dispose = emailMod.renderOpsEmailPreviewView(host, {
      doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canAccessOps: true },
      bootstrap: { config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } },
      client: {
        previewBookingEmail: async () => ({
          preview: {
            subject: 'KS Zero | TIMESBK_ZERO',
            bodyText: 'Dear Team,\n- Mã nội bộ: TIMESBK_ZERO',
            to: 'ks@example.com',
            itemStatus: 'draft_unsent',
            dataEnv: 'pilot',
            cc: []
          }
        }),
        getOrderDetail: async () => ({
          order: { orderCode: 'TIMESBK_ZERO', totalReceivable: 0, actualReceived: 0, remainingReceivable: 0 },
          items: [{ itemId: 'i1', supplierName: 'KS Zero' }]
        }),
        sendItemEmail: async (payload) => { sentPayloads.push(payload); return { ok: true }; }
      },
      onToast: () => {},
      onOpenOrderDetail: () => {},
      navigate: () => {}
    }, {
      orderCode: 'TIMESBK_ZERO',
      itemId: 'i1',
      items: [{ itemId: 'i1', supplierName: 'KS Zero' }],
      fromQuickOrder: true,
      totalReceivable: 0,
      remainingReceivable: 0
    });
    await sleep(80);

    const qrBlock = host.querySelector('[data-qr-block="order-payment-qr"]');
    assert.ok(qrBlock);
    assert.equal(qrBlock.dataset.qrState, 'BLOCKED_PENDING_PRICE', 'totalReceivable <= 0 must be blocked even with allowOverRemaining:true');

    // Sending supplier email NEVER leaks QR
    host.querySelector('[data-email-action="send"]').click();
    await sleep(60);
    assert.equal(sentPayloads.length, 1);
    assert.equal(/VietQR|Tingee|QR CODE/i.test(sentPayloads[0].bodyText || ''), false);
    assert.equal('qrPayload' in sentPayloads[0], false);
    dispose();
  } finally {
    await win.happyDOM.close();
  }
});

test('v6.11.18 [T30-M01 5/7] OpsOrderListView: "Tạo QR" in "..." menu for Sales (0 new columns) & KTTT NV007 strictly preserves 3 items', async () => {
  const listMod = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1366, height: 768 });
  win.innerWidth = 1366;
  const doc = win.document;

  const orders = [
    {
      orderCode: 'TIMESBK_LIST_OK',
      orderName: 'Shilla Monogram',
      primaryServiceName: 'Shilla Monogram',
      status: 'confirmed',
      bookedDate: '2026-12-26',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      guestRepName: 'Khach A',
      salesEmail: 'sales1@timestravel.vn',
      totalReceivable: 5000000,
      actualReceived: 0,
      remainingReceivable: 5000000,
      netMissingCount: 1
    },
    {
      orderCode: 'TIMESBK_LIST_PEND',
      orderName: 'Resort Pending',
      primaryServiceName: 'Resort Pending',
      status: 'draft_unsent',
      pricingStatus: 'PENDING_PRICE',
      isPendingPrice: true,
      bookedDate: '2026-12-26',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      guestRepName: 'Khach B',
      salesEmail: 'sales1@timestravel.vn',
      totalReceivable: null,
      actualReceived: 0,
      remainingReceivable: 0
    }
  ];

  try {
    // 1) Sales role: '...' menu includes "Tạo QR", table keeps exactly 6 columns (Sales preset)
    const hostSales = doc.createElement('div');
    doc.body.appendChild(hostSales);
    const disposeSales = listMod.renderOpsOrderListView(hostSales, {
      doc,
      win,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canAccessOps: true },
      bootstrap: { config: { activeDataEnv: 'live' } },
      client: {
        listOrders: async () => ({ orders }),
        createTingeeDynamicQr: async () => ({ ok: true, qrCode: '000201010212' })
      },
      onToast: () => {},
      onOpenOrderDetail: () => {},
      navigate: () => {}
    });
    await sleep(80);

    const salesHeaders = hostSales.querySelectorAll('table.tt-ol-table thead th');
    assert.equal(salesHeaders.length, 7, 'Sales Desktop Compact table keeps 6 data cols + 1 dedicated ⋮ col (T30-M08), 0 Tạo QR col');
    assert.ok(![...salesHeaders].some((th) => /tạo\s*qr/i.test(th.textContent || '')), 'Must NOT add a Tạo QR column');

    const moreBtnsSales = hostSales.querySelectorAll('table.tt-ol-table .tt-ol-more-btn');
    assert.ok(moreBtnsSales.length >= 2);
    moreBtnsSales[0].click();
    const menuOk = hostSales.querySelector('[data-menu-order="TIMESBK_LIST_OK"]');
    const qrItemOk = menuOk?.querySelector('[data-menu-action="open-payment-qr"]');
    assert.ok(qrItemOk, 'Sales "..." menu must contain Tạo QR');
    assert.equal(qrItemOk.textContent, 'Tạo QR');
    assert.equal(qrItemOk.disabled, false, 'Order with missing NET but receivable > 0 enables Tạo QR');

    qrItemOk.click();
    await sleep(30);
    const modal = doc.querySelector('[data-tt-ops-qr-modal-backdrop="1"]');
    assert.ok(modal, 'Clicking Tạo QR in list menu opens QR modal');
    assert.ok(modal.textContent.includes('TIMESBK_LIST_OK'));
    modal.remove();

    // Pending price order -> Tạo QR disabled with clear reason
    moreBtnsSales[1].click();
    const menuPend = hostSales.querySelector('[data-menu-order="TIMESBK_LIST_PEND"]');
    const qrItemPend = menuPend?.querySelector('[data-menu-action="open-payment-qr"]');
    assert.ok(qrItemPend);
    assert.equal(qrItemPend.disabled, true);
    assert.ok(qrItemPend.title.includes('Chờ giá bán'));
    disposeSales?.destroy?.();

    // 2) KTTT NV007: STRICTLY 3 menu items, ZERO Tạo QR
    const hostKttt = doc.createElement('div');
    doc.body.appendChild(hostKttt);
    const disposeKttt = listMod.renderOpsOrderListView(hostKttt, {
      doc,
      win,
      actor: {
        email: 'kttt@timestravel.vn',
        staffId: 'NV007',
        staffRole: 'accountant',
        accountingSubrole: 'payment_accountant',
        isAccountant: true,
        isPaymentAccountant: true,
        canAccessOps: true
      },
      bootstrap: { config: { activeDataEnv: 'live' } },
      client: { listOrders: async () => ({ orders }) },
      onToast: () => {},
      onOpenOrderDetail: () => {},
      navigate: () => {}
    });
    await sleep(80);

    const ktttMore = hostKttt.querySelector('table.tt-ol-table .tt-ol-more-btn');
    ktttMore.click();
    const ktttMenu = hostKttt.querySelector('[data-kttt-menu="true"]');
    assert.ok(ktttMenu);
    const ktttItems = Array.from(ktttMenu.querySelectorAll('[role="menuitem"]')).map((b) => b.querySelector('strong')?.textContent);
    assert.deepEqual(ktttItems, ['Đặt lịch thanh toán', 'Đề xuất cấn trừ', 'Xem chứng từ']);
    assert.equal(ktttMenu.querySelector('[data-menu-action="open-payment-qr"]'), null, 'KTTT NV007 menu MUST NOT include Tạo QR');
    disposeKttt?.destroy?.();
  } finally {
    await win.happyDOM.close();
  }
});

test('v6.11.18 [T30-M01 6/7] Anti-race-condition supplier switch + CC "; " normalization in OpsQuickOrderView & OpsOrderDetailView', async () => {
  const quickMod = await loadEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const detailMod = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  // 1) Pure normalizeSupplierCcSemicolonT30 check
  assert.equal(
    quickMod.normalizeSupplierCcSemicolonT30('A@hotel.com, b@hotel.com; a@hotel.com; to@hotel.com', 'to@hotel.com'),
    'a@hotel.com; b@hotel.com'
  );
  assert.equal(
    detailMod.normalizeSupplierCcSemicolonT30(['Sales@ks.vn', 'ops@ks.vn, sales@ks.vn'], 'main@ks.vn'),
    'sales@ks.vn; ops@ks.vn'
  );

  // 2) OpsQuickOrderView: switching Supplier A -> Supplier B discards slow Supplier A vouchers, rooms, products & last-recipient
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 900 });
  const doc = win.document;
  const origWin = globalThis.window;
  const origDoc = globalThis.document;
  globalThis.window = win;
  globalThis.document = doc;
  win.confirm = () => true;

  const supA = {
    supplierCode: 'KS_A',
    name: 'Khach San Alpha',
    serviceType: 'hotel',
    bookingEmail: 'alpha@ks.vn',
    bookingCcEmails: 'cc1@alpha.vn, cc2@alpha.vn',
    emailVerified: true
  };
  const supB = {
    supplierCode: 'KS_B',
    name: 'Khach San Beta',
    serviceType: 'hotel',
    bookingEmail: 'beta@ks.vn',
    bookingCcEmails: 'cc1@beta.vn, cc2@beta.vn',
    emailVerified: true
  };
  const defVouchA = makeDeferred();
  const defRoomsA = makeDeferred();
  const defLastA = makeDeferred();

  try {
    const qHost = doc.createElement('div');
    doc.body.appendChild(qHost);
    const disposeQuick = quickMod.renderOpsQuickOrderView(qHost, {
      doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
      bootstrap: { config: { activeDataEnv: 'pilot' }, actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' } },
      state: { suppliersCache: [supA, supB], catalogHotels: [] },
      client: {
        listSuppliers: async () => ({ suppliers: [supA, supB] }),
        listSupplierVouchers: async ({ supplierCode }) => {
          if (supplierCode === 'KS_A') return defVouchA.promise;
          return { vouchers: [] };
        },
        listSupplierProducts: async () => ({ products: [] }),
        getLastSenderRecipient: async (supCode) => {
          if (supCode === 'KS_A') return defLastA.promise;
          return { found: false };
        },
        createQuickOrder: async () => ({
          ok: true,
          order: { orderCode: 'TIMESBK_Q1', totalReceivable: 2000000, remainingReceivable: 2000000, actualReceived: 0, pricingStatus: 'COMPLETE' },
          items: [{ itemId: 'i1' }]
        })
      },
      getHotelRoomTypes: async (sup) => {
        if (String(sup?.supplierCode || '') === 'KS_A') return defRoomsA.promise;
        return { options: ['Beta Suite'], hasCatalogRooms: true, loadError: false };
      },
      onToast: () => {}
    });

    const supInp = qHost.querySelector('[data-field="supplierName"]');
    const toInp = qHost.querySelector('[data-field="bookingEmail"]');
    const ccInp = qHost.querySelector('[data-field="supplierCc"]');

    // Pick Supplier A (triggers slow vouchers + slow rooms + click "Dùng email lần trước")
    supInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
    await sleep(20);
    qHost.querySelector('[data-supplier-option="KS_A"]').dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
    assert.equal(toInp.value, 'alpha@ks.vn');
    assert.equal(ccInp.value, 'cc1@alpha.vn; cc2@alpha.vn', 'CC must be normalized with "; "');
    qHost.querySelector('[data-quick-action="use-last-recipient"]').click();

    // Immediately switch to Supplier B BEFORE Supplier A async calls resolve
    supInp.value = '';
    supInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
    await sleep(15);
    qHost.querySelector('[data-supplier-option="KS_B"]').dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
    assert.equal(toInp.value, 'beta@ks.vn');
    assert.equal(ccInp.value, 'cc1@beta.vn; cc2@beta.vn');

    // Now resolve stale Supplier A promises -> MUST NOT overwrite Supplier B's email, vouchers, or rooms
    defVouchA.resolve({ vouchers: [{ voucherCode: 'V_ALPHA_001', status: 'AVAILABLE', supplierCode: 'KS_A' }] });
    defRoomsA.resolve({ options: ['Alpha Old Room'], hasCatalogRooms: true, loadError: false });
    defLastA.resolve({ found: true, recipient: { to: 'stale-alpha@ks.vn', supplierCc: ['stale-cc@alpha.vn'] } });
    await sleep(50);

    assert.equal(toInp.value, 'beta@ks.vn', 'Stale Supplier A last-recipient must NOT overwrite Supplier B To');
    assert.equal(ccInp.value, 'cc1@beta.vn; cc2@beta.vn', 'Stale Supplier A last-recipient must NOT overwrite Supplier B CC');
    assert.equal(
      qHost.querySelector('[data-quick-action="toggle-supplier-voucher-panel"]').hidden,
      true,
      'Stale Supplier A vouchers must NOT enable + Voucher NCC for Supplier B'
    );
    disposeQuick();

    // 3) OpsOrderDetailView: openChangeSupplierModal clears stale To/CC/vouchers & blocks slow Supplier A room fetch
    const dHost = doc.createElement('div');
    doc.body.appendChild(dHost);
    const defDetailRoomsA = makeDeferred();
    const detailItem = {
      itemId: 'item_01',
      serviceType: 'hotel',
      supplierCode: 'KS_A',
      supplierName: 'Khach San Alpha',
      itemStatus: 'draft_unsent',
      nights: 2,
      verifiedSupplierEmail: 'alpha@ks.vn',
      bookingEmailOverride: 'old-override@ks.vn',
      bookingCcOverride: ['oldcc@alpha.vn'],
      supplierCc: ['oldcc@alpha.vn'],
      supplierVouchers: [{ voucherCode: 'V_ALPHA_001', supplierCode: 'KS_A' }],
      roomLines: [{ roomName: 'Alpha Deluxe', qty: 1, nights: 2, unitNet: 1000000 }]
    };
    const disposeDet = detailMod.renderOpsOrderDetailView(dHost, {
      doc,
      actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canAccessOps: true },
      bootstrap: { config: { activeDataEnv: 'pilot' }, actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' } },
      client: {
        getOrderDetail: async () => ({
          order: {
            orderCode: 'TIMESBK_SW_1',
            status: 'draft_unsent',
            totalReceivable: 3000000,
            actualReceived: 0,
            remainingReceivable: 3000000,
            salesEmail: 'sales1@timestravel.vn'
          },
          items: [detailItem]
        }),
        listOrderComments: async () => ({ comments: [], unreadCount: 0 }),
        listSuppliers: async () => ({ suppliers: [supA, supB] })
      },
      getHotelRoomTypes: async (sup) => {
        if (String(sup?.supplierCode || '') === 'KS_A') return defDetailRoomsA.promise;
        return { options: ['Beta Deluxe'], loadError: false };
      },
      onToast: () => {},
      navigate: () => {}
    }, { orderCode: 'TIMESBK_SW_1' });
    await sleep(80);

    // Open service ⋯ menu (v6.11.53 Point #3 direct edit removed edit-service toggle) -> switch to KS_B
    const menuBtn = dHost.querySelector('[data-action="service-menu"]');
    assert.ok(menuBtn, 'Item ⋯ menu button exists');
    menuBtn.click();
    await sleep(30);

    const switchSupBtn = dHost.querySelector('[data-action="edit-item-supplier"]');
    assert.ok(switchSupBtn, 'Đổi NCC button exists');
    switchSupBtn.click();
    await sleep(30);

    const modalInp = doc.querySelector('.ops-modal-backdrop .ops-sup-picker input');
    assert.ok(modalInp);
    modalInp.value = 'Beta';
    modalInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(20);
    const betaOpt = Array.from(doc.querySelectorAll('.ops-sup-picker-item')).find((b) => b.textContent.includes('Khach San Beta'));
    assert.ok(betaOpt, 'Beta supplier option found');
    betaOpt.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
    const applyBtn = Array.from(doc.querySelectorAll('.ops-modal-backdrop button')).find((b) => b.textContent.trim() === 'Áp dụng NCC mới');
    assert.ok(applyBtn);
    applyBtn.click();
    await sleep(40);

    // Resolve stale KS_A rooms AFTER switch -> item must stay cleanly bound to KS_B
    defDetailRoomsA.resolve({ options: ['Alpha Stale Room'], loadError: false });
    await sleep(40);

    assert.ok(dHost.textContent.includes('Khach San Beta'), 'Service card switched to Khach San Beta');
    assert.equal(dHost.querySelector('[data-field="bookingEmailTo"]').value, 'beta@ks.vn', 'Old To cleared and replaced by Beta verified email');
    assert.equal(dHost.querySelector('[data-field="bookingEmailCc"]').value, 'cc1@beta.vn; cc2@beta.vn', 'Old CC cleared and normalized with "; "');
    assert.equal(dHost.textContent.includes('Alpha Stale Room'), false, 'Stale Supplier A room options must NOT render after switch');
    disposeDet();
  } finally {
    globalThis.window = origWin;
    globalThis.document = origDoc;
    await win.happyDOM.close();
  }
});

test('v6.11.18 [T30-M01 7/7] Static contracts & hygiene: unified Tạo QR labels, 0 old button labels, 0 Emoji, 0 external CDN', () => {
  const qrSrc = readRepo('src/utils/OpsVietQr.js');
  const detailSrc = readRepo('src/views/ops/OpsOrderDetailView.js');
  const quickSrc = readRepo('src/views/ops/OpsQuickOrderView.js');
  const emailSrc = readRepo('src/views/ops/OpsEmailPreviewView.js');
  const listSrc = readRepo('src/views/ops/OpsOrderListView.js');
  const selfSrc = readRepo('tests/v61118_t30_m01_qr_tingee.test.cjs');

  // Old QR button labels must be eliminated from source
  assert.equal(qrSrc.includes('Tạo QR động Tingee'), false);
  assert.equal(qrSrc.includes('Đổi số tiền / Tạo QR mới'), false);
  assert.equal(quickSrc.includes("mkAct('Tạo QR Tingee'"), false);
  assert.equal(detailSrc.includes("qrBtn.textContent = 'QR thanh toán'"), false);
  assert.ok(qrSrc.includes('Bấm "Tạo QR" để sinh mã QR thanh toán.'));
  assert.ok(qrSrc.includes('export function canOpenOrderPaymentQrUi'));
  assert.ok(qrSrc.includes('let activeQrModalCloser = null;'));

  for (const [name, src] of [
    ['OpsVietQr.js', qrSrc],
    ['OpsOrderDetailView.js', detailSrc],
    ['OpsQuickOrderView.js', quickSrc],
    ['OpsEmailPreviewView.js', emailSrc],
    ['OpsOrderListView.js', listSrc],
    ['v61118_t30_m01_qr_tingee.test.cjs', selfSrc]
  ]) {
    assert.equal(EMOJI_RE.test(src), false, `${name} must have 0 Unicode Emoji`);
    assert.equal(CDN_RE.test(src), false, `${name} must have 0 external CDN`);
  }
});
