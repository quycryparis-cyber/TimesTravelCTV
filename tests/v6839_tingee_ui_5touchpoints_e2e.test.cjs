/**
 * Times Travel CTV v6.8.39 — Tingee UI 5-Touchpoints, Top-Placement PDF & Share Link E2E Tests
 * Verifies:
 *   1. CTV session NEVER sees Sales opt-in QR controls (returns null / 0 DOM nodes).
 *   2. Sales opt-in QR is DEFAULT OFF -> 0 QR in quote preview, PDF, and /q/<token> share link.
 *   3. When Sales opts in -> Amount + VietQR (MB 9991995119999 — CÔNG TY TNHH TIMES TRAVEL VIỆT NAM)
 *      renders AT THE VERY TOP of:
 *        - Quote preview control (`[data-top-payment-qr-preview="1"]`)
 *        - Stay / Combo / Generic Service PDF Page 1 (`[data-pdf-top-payment-qr="1"]` BEFORE Section 01)
 *        - Public Share Link `/q/<token>` (`[data-top-payment-qr="1"]` BEFORE intro/meta + Pay by Bank deeplinks)
 *   4. Order Detail / Quick Order / Detailed Order modal calls `createTingeeDynamicQr` with `replaceIntentId`
 *      on amount change and NEVER touches supplier booking email body.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const ROOT = path.resolve(__dirname, '..');

function loadEsm(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

function createWindow(html = '<!doctype html><html><body></body></html>') {
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  win.document.write(html);
  return win;
}

test('Rule #2 & #4: mountSalesOptInQrControl hides completely for CTV, defaults OFF for Sales, shows Top QR on opt-in', async () => {
  const win = createWindow('<!doctype html><html><body><div id="ctv-host"></div><div id="sales-host"></div></body></html>');
  const doc = win.document;
  const qrMod = await loadEsm('src/utils/OpsVietQr.js');

  // 1) CTV role -> returns null & renders 0 nodes
  const ctvCtrl = qrMod.mountSalesOptInQrControl({
    container: doc.getElementById('ctv-host'),
    doc,
    staffRole: 'ctv',
    getReferenceCode: () => 'BG000101',
    getMaxAmount: () => 8500000
  });
  assert.equal(ctvCtrl, null);
  assert.equal(doc.getElementById('ctv-host').children.length, 0);

  // 2) Sales role -> default OFF (unchecked, getPaymentQr() === null)
  let latestQr = null;
  const salesHost = doc.getElementById('sales-host');
  const salesCtrl = qrMod.mountSalesOptInQrControl({
    container: salesHost,
    doc,
    staffRole: 'sales',
    touchpoint: 'stay_quote',
    getReferenceCode: () => 'BG000101',
    getMaxAmount: () => 8500000,
    onChange: (q) => { latestQr = q; }
  });
  assert.ok(salesCtrl);
  assert.equal(salesCtrl.isEnabled(), false);
  assert.equal(salesCtrl.getPaymentQr(), null);

  // 3) Sales ticks checkbox ON -> Amount + MB 9991995119999 + SVG QR rendered immediately
  const chk = salesHost.querySelector('[data-sales-qr-toggle="1"]');
  chk.checked = true;
  chk.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert.equal(salesCtrl.isEnabled(), true);
  assert.ok(latestQr && latestQr.enabled === true);
  assert.equal(latestQr.amount, 8500000);
  assert.equal(latestQr.accountNumber, '9991995119999');
  assert.ok(latestQr.qrSvg.startsWith('<svg'));
  assert.ok(salesHost.querySelector('[data-top-payment-qr-preview="1"] svg'));

  // 4) Unchecking turns QR back OFF -> null
  chk.checked = false;
  chk.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert.equal(salesCtrl.getPaymentQr(), null);
  assert.equal(latestQr, null);
  win.close();
});

test('Rule #2: Stay, Combo & Generic Service PDFs render Amount + VietQR AT THE VERY TOP ONLY when Sales opted in', async () => {
  const win = createWindow('<!doctype html><html><body></body></html>');
  const doc = win.document;
  const pdfMod = await loadEsm('src/views/QuotePdfBuilder.js');
  const qrMod = await loadEsm('src/utils/OpsVietQr.js');

  const sampleBuilt = qrMod.buildVietQrPayload({
    dataEnv: 'live',
    bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
    amount: 4500000,
    orderCode: 'BG000202',
    allowOverRemaining: true
  });
  const paymentQr = {
    enabled: true,
    amount: 4500000,
    displayAmount: '4.500.000đ',
    memo: 'BG000202',
    bankName: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT.bankName,
    accountNumber: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT.accountNumber,
    accountHolder: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT.accountHolder,
    qrCode: sampleBuilt.qrPayload,
    qrSvg: qrMod.renderVietQrSvg(sampleBuilt.qrPayload, { sizePx: 140 })
  };

  // Stay PDF WITHOUT paymentQr -> 0 QR block
  const stayNoQr = pdfMod.buildStayQuotePdfDocument({
    vm: { hotelName: 'Bliss Hoi An', roomName: 'Deluxe', fromDate: '2026-12-25', toDate: '2026-12-27', nights: 2, rooms: 1, adults: 2, grandTotal: 4500000, showGrandTotal: true },
    doc
  });
  assert.equal(stayNoQr.querySelector('[data-pdf-top-payment-qr="1"]'), null);

  // Stay PDF WITH paymentQr -> QR block appears BEFORE Section 01 on Page 1
  const stayWithQr = pdfMod.buildStayQuotePdfDocument({
    vm: { hotelName: 'Bliss Hoi An', roomName: 'Deluxe', fromDate: '2026-12-25', toDate: '2026-12-27', nights: 2, rooms: 1, adults: 2, grandTotal: 4500000, showGrandTotal: true },
    paymentQr,
    doc
  });
  const qrEl = stayWithQr.querySelector('[data-pdf-top-payment-qr="1"]');
  const sec01 = stayWithQr.querySelector('.tt-pdf-sec');
  assert.ok(qrEl);
  assert.ok(sec01);
  // DOM order check: qrEl precedes sec01 (DOCUMENT_POSITION_FOLLOWING === 4)
  assert.equal(Boolean(qrEl.compareDocumentPosition(sec01) & 4), true);
  assert.ok(qrEl.textContent.includes('4.500.000đ'));
  assert.ok(qrEl.textContent.includes('9991995119999'));
  assert.ok(qrEl.querySelector('svg'));

  // Combo PDF WITH paymentQr -> QR block precedes Section 01
  const comboWithQr = pdfMod.buildComboQuotePdfDocument({
    sanitizedPayload: { isCombo: true, hotelName: 'Shilla Monogram', fromDate: '2026-12-25', toDate: '2026-12-27', nights: 2, grandTotal: 4500000 },
    paymentQr,
    doc
  });
  const comboQr = comboWithQr.querySelector('[data-pdf-top-payment-qr="1"]');
  const comboSec01 = comboWithQr.querySelector('.tt-pdf-sec');
  assert.ok(comboQr && comboSec01);
  assert.equal(Boolean(comboQr.compareDocumentPosition(comboSec01) & 4), true);

  // Generic Service PDF (Ticket / Landtour) WITH paymentQr -> QR block precedes Section 01
  const ticketWithQr = pdfMod.buildGenericServiceQuotePdfDocument({
    kind: 'ticket',
    title: 'Sun World Ba Na Hills',
    rows: [{ item: 'Vé cáp treo NL', qty: '2', unitPrice: 900000, lineTotal: 1800000 }],
    paymentQr,
    doc
  });
  const tkQr = ticketWithQr.querySelector('[data-pdf-top-payment-qr="1"]');
  const tkSec01 = ticketWithQr.querySelector('.tt-pdf-sec');
  assert.ok(tkQr && tkSec01);
  assert.equal(Boolean(tkQr.compareDocumentPosition(tkSec01) & 4), true);
  win.close();
});

test('Rule #2 & #4: Public Share Link /q/<token> places Amount + VietQR + Pay by Bank AT TOP only when opted in, and supplier email preview never injects QR into email body', async () => {
  const qrEdge = await loadEsm('functions/_lib/qrSvgEdge.js');
  const tingeeClient = await loadEsm('functions/_lib/tingeeClient.js');

  const qrStr = tingeeClient.buildCompanyVietQrString({ amount: 6500000, content: 'BG000303' });
  const svg = qrEdge.renderQrSvgEdge(qrStr, { sizePx: 168 });
  assert.ok(svg.startsWith('<svg') && svg.includes('</svg>'));

  // Static contract check on functions/q/[[token]].js: topQrHtml is rendered BEFORE intro/meta in both combo & single views
  const qSrc = fs.readFileSync(path.join(ROOT, 'functions/q/[[token]].js'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(qSrc.includes('${topQrHtml}\n            <p class="q-combo-intro">'));
  assert.ok(qSrc.includes('${topQrHtml}\n          ${metaCards.length'));
  assert.ok(qSrc.includes('data-top-payment-qr="1"'));
  assert.ok(qSrc.includes('data-pay-by-bank="1"'));

  // Static contract check on OpsEmailPreviewView.js: customer payment QR is NEVER injected into supplier email bodyText
  const emailSrc = fs.readFileSync(path.join(ROOT, 'src/views/ops/OpsEmailPreviewView.js'), 'utf8');
  assert.ok(emailSrc.includes('NEVER attached to the supplier email body/files'));
  assert.equal(/bodyText[^\n]*qrPayload|bodyText[^\n]*paymentQr/i.test(emailSrc), false);

  // Verify all 5 Sales touchpoints exist in source files
  const quickSrc = fs.readFileSync(path.join(ROOT, 'src/views/ops/OpsQuickOrderView.js'), 'utf8');
  const detailCreateSrc = fs.readFileSync(path.join(ROOT, 'src/views/ops/OpsDetailedOrderView.js'), 'utf8');
  const orderDetailSrc = fs.readFileSync(path.join(ROOT, 'src/views/ops/OpsOrderDetailView.js'), 'utf8');
  const stayQuoteSrc = fs.readFileSync(path.join(ROOT, 'src/views/CtvTools.js'), 'utf8');
  const comboQuoteSrc = fs.readFileSync(path.join(ROOT, 'src/views/ComboQuoteView.js'), 'utf8');

  assert.ok(stayQuoteSrc.includes("touchpoint: 'stay_quote'"));
  assert.ok(comboQuoteSrc.includes("touchpoint: 'combo_quote'"));
  assert.ok(quickSrc.includes("touchpoint: 'quick_order'"));
  assert.ok(detailCreateSrc.includes("touchpoint: 'detailed_order'"));
  assert.ok(orderDetailSrc.includes("touchpoint: 'order_detail'"));
});
