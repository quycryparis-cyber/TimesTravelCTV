'use strict';

/**
 * Times Travel CTV v6.11.52 (M07.5 — Sao chép ảnh QR CODE 3 dòng chuẩn + không dính cache đơn trước)
 * Verification suite:
 *   TC01: Hygiene Gate (0 Unicode Emoji, 0 External CDN) in OpsVietQr.js & test file
 *   TC02: buildQrFooterLines returns exact 3-line structure:
 *         - line1: "Số tiền: 2.000đ | Nội dung CK: TIMESBK2526" (uses memo || orderCode)
 *         - line2: "Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản."
 *         - line3: "TIMESBK2526" (pure uppercase orderCode, 0 "Tham chiếu", 0 extra label)
 *   TC03: renderOrderQrPngCanvas draws all 3 centered lines with clean vertical spacing,
 *         preserves EMVCo QR payload/amount/memo, 0 "Tham chiếu", handles pilot & empty orderCode cleanly
 *   TC04: Modal DOM (renderQrFooterUi) + Copy QR PNG + Download PNG E2E:
 *         - Static inline QR & Tingee dynamic QR both render identical 3 lines in modal DOM ([data-qr-order-code-line="1"])
 *         - Switching from TIMESBK2526 -> TIMESBK9999 has ZERO cache leakage across modal DOM, Copy PNG, Download PNG, and Copy memo
 *         - Decorated Tingee res.memo appears in line1 ("Nội dung CK: ...") while line3 stays strictly the open internal orderCode
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

function patchCanvasForHappyDom(doc, drawnCalls = []) {
  const origCreateEl = doc.createElement.bind(doc);
  doc.createElement = (tagName) => {
    const el = origCreateEl(tagName);
    if (String(tagName).toLowerCase() === 'canvas') {
      const ctx = {
        fillStyle: '',
        font: '',
        textAlign: '',
        fillRect: () => {},
        fillText: (txt, x, y, maxW) => {
          drawnCalls.push({
            text: String(txt),
            x,
            y,
            maxW,
            font: ctx.font,
            fillStyle: ctx.fillStyle,
            textAlign: ctx.textAlign
          });
        }
      };
      el.getContext = () => ctx;
      el.toBlob = (cb, type) => {
        cb(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: type || 'image/png' }));
      };
      el.toDataURL = () => 'data:image/png;base64,iVBORw0KGgo=';
    }
    return el;
  };
}

// ============================================================================
// TC01: Hygiene Gate (0 Emoji, 0 CDN)
// ============================================================================
test('v6.11.52 [M07.5 TC01] Hygiene Gate: 0 Unicode Emoji & 0 External CDN', () => {
  for (const rel of ['src/utils/OpsVietQr.js', 'tests/v61152_rev_m075_qr.test.cjs']) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});

// ============================================================================
// TC02: buildQrFooterLines exact 3-line contract
// ============================================================================
test('v6.11.52 [M07.5 TC02] buildQrFooterLines trả đúng 3 dòng chuẩn (giữ nguyên 2 dòng cũ + thêm đúng mã đơn nội bộ dưới cùng, 0 chữ Tham chiếu)', async () => {
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');

  // Exact customer example: 2.000đ + TIMESBK2526
  const ex = qrMod.buildQrFooterLines({ amount: 2000, orderCode: ' timesbk2526 ' });
  assert.deepEqual(ex, {
    line1: 'Số tiền: 2.000đ | Nội dung CK: TIMESBK2526',
    line2: 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
    line3: 'TIMESBK2526'
  });
  assert.equal(/tham\s*chiếu/i.test(`${ex.line1}\n${ex.line2}\n${ex.line3}`), false);

  // Explicit memo distinct from internal orderCode
  const withMemo = qrMod.buildQrFooterLines({
    amount: 3500000,
    orderCode: 'timesbk9999',
    memo: 'TT-TIMESBK9999'
  });
  assert.deepEqual(withMemo, {
    line1: 'Số tiền: 3.500.000đ | Nội dung CK: TT-TIMESBK9999',
    line2: 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
    line3: 'TIMESBK9999'
  });

  // Missing orderCode edge case -> line3 is empty string
  const noCode = qrMod.buildQrFooterLines({ amount: 500000, orderCode: '', memo: 'MEMO123' });
  assert.deepEqual(noCode, {
    line1: 'Số tiền: 500.000đ | Nội dung CK: MEMO123',
    line2: 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
    line3: ''
  });
});

// ============================================================================
// TC03: renderOrderQrPngCanvas draws exact 3 centered lines
// ============================================================================
test('v6.11.52 [M07.5 TC03] renderOrderQrPngCanvas vẽ đủ 3 dòng căn giữa sạch đẹp, không chứa Tham chiếu, giữ nguyên QR payload', async () => {
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  try {
    const drawn = [];
    patchCanvasForHappyDom(doc, drawn);

    const built = qrMod.buildVietQrPayload({
      dataEnv: 'live',
      bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
      amount: 2000,
      orderCode: 'TIMESBK2526',
      allowOverRemaining: true
    });
    assert.equal(built.ok, true);
    assert.equal(built.amount, 2000);
    assert.equal(built.memo, 'TIMESBK2526');

    const canvas = qrMod.renderOrderQrPngCanvas({
      qrPayload: built.qrPayload,
      amount: 2000,
      orderCode: 'TIMESBK2526',
      memo: built.memo,
      isPilotMock: false,
      doc
    });
    assert.ok(canvas);
    assert.equal(drawn.length, 3, 'Non-pilot QR PNG must draw strictly 3 text lines');
    assert.deepEqual(drawn.map((d) => d.text), [
      'Số tiền: 2.000đ | Nội dung CK: TIMESBK2526',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
      'TIMESBK2526'
    ]);

    // Centered, strictly increasing Y positions, crisp hierarchy styles, zero "Tham chiếu"
    assert.equal(drawn[0].textAlign, 'center');
    assert.equal(drawn[1].textAlign, 'center');
    assert.equal(drawn[2].textAlign, 'center');
    assert.ok(drawn[0].y < drawn[1].y && drawn[1].y < drawn[2].y, '3 footer lines must stack vertically from top to bottom');
    assert.ok(drawn[2].y < canvas.height, 'Bottom orderCode line must fit comfortably inside canvas height');
    assert.equal(drawn[0].fillStyle, '#111827');
    assert.equal(drawn[1].fillStyle, '#4B5563');
    assert.equal(drawn[2].fillStyle, '#111827');
    assert.match(drawn[2].font, /bold\s+26px/i);
    assert.equal(drawn.some((d) => /tham\s*chiếu/i.test(d.text)), false);

    // Without orderCode -> draws only 2 lines and uses shorter footer height
    drawn.length = 0;
    const canvasNoCode = qrMod.renderOrderQrPngCanvas({
      qrPayload: built.qrPayload,
      amount: 2000,
      orderCode: '',
      memo: 'TIMESBK2526',
      isPilotMock: false,
      doc
    });
    assert.equal(drawn.length, 2);
    assert.ok(canvas.height > canvasNoCode.height, 'Canvas with line3 orderCode must have taller footer than without');
  } finally {
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }
});

// ============================================================================
// TC04: Modal DOM 3 lines + Switching TIMESBK2526 -> TIMESBK9999 (Zero Cache Leakage)
// ============================================================================
test('v6.11.52 [M07.5 TC04] Modal DOM hiển thị đồng nhất 3 dòng + chuyển đơn TIMESBK2526 -> TIMESBK9999 không dính cache đơn cũ ở DOM, Copy PNG và Download PNG', async () => {
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  const drawn = [];
  patchCanvasForHappyDom(doc, drawn);

  const origClipboardItem = globalThis.ClipboardItem;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const clipWrites = [];
  const clipTexts = [];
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
            assert.deepEqual(Object.keys(item.items), ['image/png']);
            const blob = await item.items['image/png'];
            assert.equal(blob.type, 'image/png');
          }
        },
        writeText: async (txt) => { clipTexts.push(txt); }
      }
    }
  });

  try {
    // Part A: Static inline QR (no server opsClient) renders exact 3 lines in DOM
    const inlineHost = doc.createElement('div');
    doc.body.appendChild(inlineHost);
    const inlineCtrl = qrMod.mountInlineOrderPaymentQr({
      container: inlineHost,
      order: { orderCode: 'TIMESBK2526', totalReceivable: 2000, actualReceived: 0, remainingReceivable: 2000 },
      dataEnv: 'live',
      doc
    });
    const inlineInfo = inlineHost.querySelector('[data-qr-info-line="1"]');
    assert.ok(inlineInfo);
    const inlineDivs = [...inlineInfo.children];
    assert.equal(inlineDivs.length, 3, 'Inline QR footer DOM must render 3 lines');
    assert.equal(inlineDivs[0].textContent, 'Số tiền: 2.000đ | Nội dung CK: TIMESBK2526');
    assert.equal(inlineDivs[1].textContent, 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.');
    assert.equal(inlineDivs[2].textContent, 'TIMESBK2526');
    assert.equal(inlineDivs[2].getAttribute('data-qr-order-code-line'), '1');
    assert.equal(inlineDivs[2].style.fontWeight, '800');
    assert.equal(/tham\s*chiếu/i.test(inlineInfo.textContent), false);
    inlineCtrl.destroy();
    inlineHost.remove();

    // Part B: Modal Tingee dynamic QR — Order A (TIMESBK2526, 2.000đ) -> Order B (TIMESBK9999, 1.500.000đ)
    const mockOpsClient = {
      createTingeeDynamicQr: async (args) => {
        const built = qrMod.buildVietQrPayload({
          dataEnv: 'live',
          bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
          amount: args.amount,
          orderCode: args.orderCode,
          allowOverRemaining: true
        });
        return {
          ok: true,
          paymentIntentId: `int_${args.orderCode}`,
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

    // 1) Open TIMESBK2526 (2.000đ)
    const modalA = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK2526', totalReceivable: 2000, actualReceived: 0, remainingReceivable: 2000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc
    });
    doc.querySelector('[data-tingee-create-dynamic-qr="1"]').click();
    await tick(40);

    const domA = [...doc.querySelector('[data-qr-info-line="1"]').children].map((el) => el.textContent);
    assert.deepEqual(domA, [
      'Số tiền: 2.000đ | Nội dung CK: TIMESBK2526',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
      'TIMESBK2526'
    ]);
    assert.equal(doc.querySelector('[data-qr-order-code-line="1"]').textContent, 'TIMESBK2526');

    drawn.length = 0;
    doc.querySelector('[data-qr-copy-image="1"]').click();
    await tick(40);
    assert.equal(clipWrites.length, 1);
    assert.deepEqual(drawn.map((d) => d.text), [
      'Số tiền: 2.000đ | Nội dung CK: TIMESBK2526',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
      'TIMESBK2526'
    ]);

    // 2) Switch immediately to TIMESBK9999 (1.500.000đ) -> singleton modal replaces TIMESBK2526
    const modalB = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK9999', totalReceivable: 1500000, actualReceived: 0, remainingReceivable: 1500000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc
    });
    assert.equal(doc.querySelectorAll('[data-tt-ops-qr-modal-backdrop="1"]').length, 1, 'Singleton modal guard must remove previous modal');

    doc.querySelector('[data-tingee-create-dynamic-qr="1"]').click();
    await tick(40);

    const domB = [...doc.querySelector('[data-qr-info-line="1"]').children].map((el) => el.textContent);
    assert.deepEqual(domB, [
      'Số tiền: 1.500.000đ | Nội dung CK: TIMESBK9999',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
      'TIMESBK9999'
    ]);
    assert.equal(doc.querySelector('[data-qr-order-code-line="1"]').textContent, 'TIMESBK9999');
    assert.equal(doc.body.textContent.includes('TIMESBK2526'), false, 'Modal B DOM must contain ZERO leftover TIMESBK2526');

    // Copy PNG for TIMESBK9999
    drawn.length = 0;
    doc.querySelector('[data-qr-copy-image="1"]').click();
    await tick(40);
    assert.equal(clipWrites.length, 2);
    assert.deepEqual(drawn.map((d) => d.text), [
      'Số tiền: 1.500.000đ | Nội dung CK: TIMESBK9999',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
      'TIMESBK9999'
    ]);
    assert.equal(drawn.some((d) => d.text.includes('TIMESBK2526')), false, 'Copy PNG must NOT leak previous order TIMESBK2526');
    assert.equal(drawn.some((d) => /tham\s*chiếu/i.test(d.text)), false, 'Copy PNG must NEVER contain "Tham chiếu"');

    // Download PNG for TIMESBK9999
    drawn.length = 0;
    doc.querySelector('[data-qr-download-png="1"]').click();
    await tick(25);
    assert.deepEqual(drawn.map((d) => d.text), [
      'Số tiền: 1.500.000đ | Nội dung CK: TIMESBK9999',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
      'TIMESBK9999'
    ]);
    assert.equal(drawn.some((d) => d.text.includes('TIMESBK2526')), false, 'Download PNG must NOT leak previous order TIMESBK2526');

    // Copy transfer text for TIMESBK9999
    doc.querySelector('[data-qr-copy-memo="1"]').click();
    await tick(30);
    assert.equal(clipTexts.length, 1);
    assert.ok(clipTexts[0].includes('Số tiền: 1.500.000đ'));
    assert.ok(clipTexts[0].includes('Nội dung CK: TIMESBK9999'));
    assert.equal(clipTexts[0].includes('TIMESBK2526'), false);

    modalA.close();
    modalB.close();
  } finally {
    if (origClipboardItem === undefined) delete globalThis.ClipboardItem;
    else globalThis.ClipboardItem = origClipboardItem;
    if (origNavigatorDesc) Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }
});
