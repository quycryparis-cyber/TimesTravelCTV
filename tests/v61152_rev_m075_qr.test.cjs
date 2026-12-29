'use strict';

/**
 * Times Travel CTV v6.11.53 -> v6.11.54 (M07.5 Opt-A — Sao chép QR CODE: PNG giữ đúng 2 dòng + Dual-MIME ClipboardItem + nút "Sao chép mã đơn" cạnh phải)
 * Verification suite:
 *   TC01: Hygiene Gate (0 Unicode Emoji, 0 External CDN) in OpsVietQr.js & test file
 *   TC02: buildQrFooterLines returns exact 2-line PNG footer (line3 === ''):
 *         - line1: "Số tiền: 12.000.000đ | Nội dung CK: TIMESBK2326" (uses memo || orderCode)
 *         - line2: "Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản."
 *         - line3: "" (NEVER injects 3rd orderCode line into PNG)
 *   TC03: renderOrderQrPngCanvas draws strictly 2 centered lines (NO 3rd line in PNG),
 *         preserves EMVCo QR payload/amount/memo, 0 "Tham chiếu"
 *   TC04: Modal DOM + Dual-MIME Copy QR (image/png + text/plain=open orderCode) + Order A -> Order B isolation:
 *         - Static inline QR & Tingee dynamic QR keep 2 lines in PNG and display clean orderCode below in modal DOM
 *         - Copy QR writes dual-MIME ClipboardItem({ 'image/png': Promise<Blob>, 'text/plain': Promise<Blob(orderCode)> })
 *         - text/plain contains strictly the open internal orderCode (0 "Tham chiếu", ignores decorated res.memo, 0 stale cache from previous order)
 *   TC05: Automatic single-MIME image/png fallback when browser / iOS Safari rejects multi-MIME ClipboardItem
 *         (both async rejection on clip.write and synchronous throw on ClipboardItem constructor)
 *   TC06: v6.11.54 Opt-A button "Sao chép mã đơn" ([data-qr-copy-order-code="1"]):
 *         - Placed immediately after "Sao chép QR CODE" in BOTH Modal Tingee (hasServerQrClient) and Static Inline modes
 *         - Copies strictly open internal orderCode (TIMESBK2126 -> TIMESBK9999, 0 "TT-", 0 "Tham chiếu", 0 stale cache)
 *         - Always enabled before/after "Tạo QR" when orderCode is valid; disabled/blocked when orderCode is empty
 *         - Falls back cleanly to hidden textarea + doc.execCommand('copy') when writeText is missing or rejects
 *         - Switches label to "Đã chép mã đơn" for 1800ms, restores label, and clears timer cleanly on destroy()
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
// TC02: buildQrFooterLines exact 2-line PNG contract (line3 === '')
// ============================================================================
test('v6.11.53 [M07.5 TC02] buildQrFooterLines trả đúng 2 dòng chuẩn cho PNG (line3 rỗng, KHÔNG nhét dòng mã đơn thứ 3 vào ảnh)', async () => {
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');

  // Exact customer example from IMG_4693: 12.000.000đ + TIMESBK2326
  const ex = qrMod.buildQrFooterLines({ amount: 12000000, orderCode: ' timesbk2326 ' });
  assert.deepEqual(ex, {
    line1: 'Số tiền: 12.000.000đ | Nội dung CK: TIMESBK2326',
    line2: 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
    line3: ''
  });
  assert.equal(/tham\s*chiếu/i.test(`${ex.line1}\n${ex.line2}\n${ex.line3}`), false);

  // Explicit memo distinct from internal orderCode -> line1 uses memo, line3 stays ''
  const withMemo = qrMod.buildQrFooterLines({
    amount: 3500000,
    orderCode: 'timesbk9999',
    memo: 'TT-TIMESBK9999'
  });
  assert.deepEqual(withMemo, {
    line1: 'Số tiền: 3.500.000đ | Nội dung CK: TT-TIMESBK9999',
    line2: 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
    line3: ''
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
// TC03: renderOrderQrPngCanvas draws strictly 2 centered lines (NO 3rd line)
// ============================================================================
test('v6.11.53 [M07.5 TC03] renderOrderQrPngCanvas chỉ vẽ đúng 2 dòng căn giữa trong ảnh PNG (KHÔNG vẽ dòng mã đơn thứ 3), giữ nguyên QR payload', async () => {
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  try {
    const drawn = [];
    patchCanvasForHappyDom(doc, drawn);

    const built = qrMod.buildVietQrPayload({
      dataEnv: 'live',
      bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
      amount: 12000000,
      orderCode: 'TIMESBK2326',
      allowOverRemaining: true
    });
    assert.equal(built.ok, true);
    assert.equal(built.amount, 12000000);
    assert.equal(built.memo, 'TIMESBK2326');

    const canvas = qrMod.renderOrderQrPngCanvas({
      qrPayload: built.qrPayload,
      amount: 12000000,
      orderCode: 'TIMESBK2326',
      memo: built.memo,
      isPilotMock: false,
      doc
    });
    assert.ok(canvas);
    assert.equal(drawn.length, 2, 'Non-pilot QR PNG must draw strictly 2 text lines (NO 3rd orderCode line)');
    assert.deepEqual(drawn.map((d) => d.text), [
      'Số tiền: 12.000.000đ | Nội dung CK: TIMESBK2326',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.'
    ]);

    // Centered, strictly increasing Y positions, crisp hierarchy styles, zero "Tham chiếu"
    assert.equal(drawn[0].textAlign, 'center');
    assert.equal(drawn[1].textAlign, 'center');
    assert.ok(drawn[0].y < drawn[1].y && drawn[1].y < canvas.height, '2 footer lines must stack vertically inside canvas height');
    assert.equal(drawn[0].fillStyle, '#111827');
    assert.equal(drawn[1].fillStyle, '#4B5563');
    assert.equal(drawn.some((d) => /tham\s*chiếu/i.test(d.text)), false);

    // Canvas height stays identical with or without orderCode (no extra 3rd line space)
    drawn.length = 0;
    const canvasNoCode = qrMod.renderOrderQrPngCanvas({
      qrPayload: built.qrPayload,
      amount: 12000000,
      orderCode: '',
      memo: 'TIMESBK2326',
      isPilotMock: false,
      doc
    });
    assert.equal(drawn.length, 2);
    assert.equal(canvas.height, canvasNoCode.height, 'PNG height must remain fixed 2-line footer regardless of orderCode');
  } finally {
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }
});

// ============================================================================
// TC04: Dual-MIME ClipboardItem (image/png + text/plain=orderCode) & Zero Cache Leakage
// ============================================================================
test('v6.11.53 [M07.5 TC04] Copy QR gửi dual-MIME (image/png 2 dòng + text/plain đúng mã đơn nội bộ), chuyển đơn TIMESBK2126 -> TIMESBK9999 không dính cache', async () => {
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
          const entry = [];
          for (const item of arr) {
            const keys = Object.keys(item.items).sort();
            const pngBlob = item.items['image/png'] ? await item.items['image/png'] : null;
            const txtBlob = item.items['text/plain'] ? await item.items['text/plain'] : null;
            const txtVal = txtBlob ? await txtBlob.text() : null;
            entry.push({ keys, pngType: pngBlob?.type || '', txtType: txtBlob?.type || '', txtVal });
          }
          clipWrites.push(entry);
        },
        writeText: async (txt) => { clipTexts.push(txt); }
      }
    }
  });

  try {
    // Part A: Static inline QR renders 2 footer lines + clean open orderCode below in modal UI
    const inlineHost = doc.createElement('div');
    doc.body.appendChild(inlineHost);
    const inlineCtrl = qrMod.mountInlineOrderPaymentQr({
      container: inlineHost,
      order: { orderCode: 'TIMESBK2126', totalReceivable: 12000000, actualReceived: 0, remainingReceivable: 12000000 },
      dataEnv: 'live',
      doc
    });
    const inlineInfo = inlineHost.querySelector('[data-qr-info-line="1"]');
    assert.ok(inlineInfo);
    const inlineDivs = [...inlineInfo.children];
    assert.equal(inlineDivs.length, 3);
    assert.equal(inlineDivs[0].textContent, 'Số tiền: 12.000.000đ | Nội dung CK: TIMESBK2126');
    assert.equal(inlineDivs[1].textContent, 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.');
    assert.equal(inlineDivs[2].textContent, 'TIMESBK2126');
    assert.equal(inlineDivs[2].getAttribute('data-qr-order-code-line'), '1');
    assert.equal(/tham\s*chiếu/i.test(inlineInfo.textContent), false);
    inlineCtrl.destroy();
    inlineHost.remove();

    // Part B: Modal Tingee dynamic QR — Order A (TIMESBK2126, decorated memo) -> Order B (TIMESBK9999)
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
          memo: `TT-${args.orderCode}`,
          qrCode: built.qrPayload,
          qrCodeImage: '',
          tingeeEnv: 'uat',
          simulatedUat: true,
          status: 'PENDING_PAYMENT',
          companyAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT
        };
      }
    };

    // 1) Open TIMESBK2126 (12.000.000đ)
    const modalA = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK2126', totalReceivable: 12000000, actualReceived: 0, remainingReceivable: 12000000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc
    });
    doc.querySelector('[data-tingee-create-dynamic-qr="1"]').click();
    await tick(40);

    assert.equal(doc.querySelector('[data-qr-order-code-line="1"]').textContent, 'TIMESBK2126');

    drawn.length = 0;
    doc.querySelector('[data-qr-copy-image="1"]').click();
    await tick(40);
    assert.equal(clipWrites.length, 1);
    assert.deepEqual(clipWrites[0], [{
      keys: ['image/png', 'text/plain'],
      pngType: 'image/png',
      txtType: 'text/plain',
      txtVal: 'TIMESBK2126'
    }], 'Dual-MIME ClipboardItem must send image/png + pure open orderCode in text/plain');
    assert.deepEqual(drawn.map((d) => d.text), [
      'Số tiền: 12.000.000đ | Nội dung CK: TT-TIMESBK2126',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.'
    ], 'PNG canvas must draw strictly 2 lines');

    // 2) Switch immediately to TIMESBK9999 (1.500.000đ) -> singleton modal replaces TIMESBK2126
    const modalB = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK9999', totalReceivable: 1500000, actualReceived: 0, remainingReceivable: 1500000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc
    });
    assert.equal(doc.querySelectorAll('[data-tt-ops-qr-modal-backdrop="1"]').length, 1, 'Singleton modal guard must remove previous modal');

    doc.querySelector('[data-tingee-create-dynamic-qr="1"]').click();
    await tick(40);

    assert.equal(doc.querySelector('[data-qr-order-code-line="1"]').textContent, 'TIMESBK9999');
    assert.equal(doc.body.textContent.includes('TIMESBK2126'), false, 'Modal B DOM must contain ZERO leftover TIMESBK2126');

    // Copy QR for TIMESBK9999
    drawn.length = 0;
    doc.querySelector('[data-qr-copy-image="1"]').click();
    await tick(40);
    assert.equal(clipWrites.length, 2);
    assert.deepEqual(clipWrites[1], [{
      keys: ['image/png', 'text/plain'],
      pngType: 'image/png',
      txtType: 'text/plain',
      txtVal: 'TIMESBK9999'
    }], 'Order B text/plain must be strictly TIMESBK9999 with zero cache from TIMESBK2126');
    assert.deepEqual(drawn.map((d) => d.text), [
      'Số tiền: 1.500.000đ | Nội dung CK: TT-TIMESBK9999',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.'
    ]);
    assert.equal(drawn.some((d) => d.text.includes('TIMESBK2126')), false, 'Copy PNG must NOT leak previous order TIMESBK2126');
    assert.equal(drawn.some((d) => /tham\s*chiếu/i.test(d.text)), false, 'Copy PNG must NEVER contain "Tham chiếu"');

    // Download PNG for TIMESBK9999 (still 2 lines only)
    drawn.length = 0;
    doc.querySelector('[data-qr-download-png="1"]').click();
    await tick(25);
    assert.deepEqual(drawn.map((d) => d.text), [
      'Số tiền: 1.500.000đ | Nội dung CK: TT-TIMESBK9999',
      'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.'
    ]);

    // Copy transfer text for TIMESBK9999
    doc.querySelector('[data-qr-copy-memo="1"]').click();
    await tick(30);
    assert.equal(clipTexts.length, 1);
    assert.ok(clipTexts[0].includes('Số tiền: 1.500.000đ'));
    assert.ok(clipTexts[0].includes('Nội dung CK: TIMESBK9999'));
    assert.equal(clipTexts[0].includes('TIMESBK2126'), false);

    modalA.close();
    modalB.close();
  } finally {
    if (origClipboardItem === undefined) delete globalThis.ClipboardItem;
    else globalThis.ClipboardItem = origClipboardItem;
    if (origNavigatorDesc) Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }
});

// ============================================================================
// TC05: Automatic single-MIME image/png fallback when dual-MIME fails (iOS Safari)
// ============================================================================
test('v6.11.53 [M07.5 TC05] Tự động fallback sang single-MIME image/png khi trình duyệt / iOS Safari từ chối multi-MIME ClipboardItem', async () => {
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  patchCanvasForHappyDom(doc, []);

  const origClipboardItem = globalThis.ClipboardItem;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  try {
    // Case A: clip.write rejects multi-MIME asynchronously (iOS Safari / WebKit) -> auto fallback to single-MIME image/png
    const attemptsA = [];
    const toastsA = [];
    class MockClipboardItemA {
      constructor(items) {
        this.items = items;
      }
    }
    globalThis.ClipboardItem = MockClipboardItemA;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          write: async (arr) => {
            const keys = Object.keys(arr[0].items).sort();
            attemptsA.push(keys);
            if (keys.length > 1) {
              throw new Error('NotAllowedError: Multi-MIME ClipboardItem rejected on iOS Safari');
            }
            const blob = await arr[0].items['image/png'];
            assert.equal(blob.type, 'image/png');
          }
        }
      }
    });

    const hostA = doc.createElement('div');
    doc.body.appendChild(hostA);
    const ctrlA = qrMod.mountInlineOrderPaymentQr({
      container: hostA,
      order: { orderCode: 'TIMESBK_IOS_A', totalReceivable: 2500000, actualReceived: 0, remainingReceivable: 2500000 },
      dataEnv: 'live',
      doc,
      onToast: (msg, type) => toastsA.push({ msg, type })
    });
    hostA.querySelector('[data-qr-copy-image="1"]').click();
    await tick(40);
    assert.deepEqual(attemptsA, [
      ['image/png', 'text/plain'],
      ['image/png']
    ], 'Must attempt dual-MIME first, then automatically fall back to single-MIME image/png');
    assert.ok(toastsA.some((t) => t.type === 'success' && t.msg.includes('TIMESBK_IOS_A')));
    ctrlA.destroy();
    hostA.remove();

    // Case B: ClipboardItem constructor throws synchronously on multi-MIME -> sync fallback to single-MIME image/png
    const attemptsB = [];
    const toastsB = [];
    class MockClipboardItemSyncReject {
      constructor(items) {
        const keys = Object.keys(items).sort();
        if (keys.length > 1) {
          throw new TypeError('Multi-MIME ClipboardItem not supported');
        }
        this.items = items;
      }
    }
    globalThis.ClipboardItem = MockClipboardItemSyncReject;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          write: async (arr) => {
            const keys = Object.keys(arr[0].items).sort();
            attemptsB.push(keys);
            const blob = await arr[0].items['image/png'];
            assert.equal(blob.type, 'image/png');
          }
        }
      }
    });

    const hostB = doc.createElement('div');
    doc.body.appendChild(hostB);
    const ctrlB = qrMod.mountInlineOrderPaymentQr({
      container: hostB,
      order: { orderCode: 'TIMESBK_IOS_B', totalReceivable: 3200000, actualReceived: 0, remainingReceivable: 3200000 },
      dataEnv: 'live',
      doc,
      onToast: (msg, type) => toastsB.push({ msg, type })
    });
    hostB.querySelector('[data-qr-copy-image="1"]').click();
    await tick(40);
    assert.deepEqual(attemptsB, [['image/png']], 'Sync throw on dual-MIME constructor must fall back immediately to single-MIME image/png');
    assert.ok(toastsB.some((t) => t.type === 'success' && t.msg.includes('TIMESBK_IOS_B')));
    ctrlB.destroy();
    hostB.remove();
  } finally {
    if (origClipboardItem === undefined) delete globalThis.ClipboardItem;
    else globalThis.ClipboardItem = origClipboardItem;
    if (origNavigatorDesc) Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }
});

// ============================================================================
// TC06: v6.11.54 Opt-A — Nút "Sao chép mã đơn" cạnh phải "Sao chép QR CODE"
// ============================================================================
test('v6.11.54 [M07.5 TC06] Nút "Sao chép mã đơn" đặt ngay sau "Sao chép QR CODE" (Tingee + Static), chép thuần mã đơn A -> B, fallback execCommand, guard rỗng & clearTimeout khi destroy', async () => {
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  patchCanvasForHappyDom(doc, []);

  const origClipboardItem = globalThis.ClipboardItem;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;

  class MockClipboardItem {
    constructor(items) {
      this.items = items;
    }
  }
  globalThis.ClipboardItem = MockClipboardItem;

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
        memo: `TT-${args.orderCode}`,
        qrCode: built.qrPayload,
        qrCodeImage: '',
        tingeeEnv: 'uat',
        simulatedUat: true,
        status: 'PENDING_PAYMENT',
        companyAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT
      };
    }
  };

  try {
    const clipTexts = [];
    const clipWrites = [];
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          write: async (arr) => {
            clipWrites.push(arr);
            for (const item of arr) {
              if (item.items['image/png']) await item.items['image/png'];
              if (item.items['text/plain']) await item.items['text/plain'];
            }
          },
          writeText: async (txt) => { clipTexts.push(txt); }
        }
      }
    });

    // 1) Static inline mode (hasServerQrClient = false): exact button order & attributes
    const staticHost = doc.createElement('div');
    doc.body.appendChild(staticHost);
    const staticToasts = [];
    const staticCtrl = qrMod.mountInlineOrderPaymentQr({
      container: staticHost,
      order: { orderCode: ' timesbk2126 ', totalReceivable: 12000000, actualReceived: 0, remainingReceivable: 12000000 },
      dataEnv: 'live',
      doc,
      onToast: (msg, type) => staticToasts.push({ msg, type })
    });
    const staticCopyQrBtn = staticHost.querySelector('[data-qr-copy-image="1"]');
    const staticCopyCodeBtn = staticHost.querySelector('[data-qr-copy-order-code="1"]');
    assert.ok(staticCopyQrBtn && staticCopyCodeBtn);
    assert.equal(staticCopyCodeBtn.type, 'button');
    assert.equal(staticCopyCodeBtn.className, 'ops-btn ops-btn-outline ops-btn-sm');
    assert.equal(staticCopyCodeBtn.textContent, 'Sao chép mã đơn');
    assert.equal(staticCopyCodeBtn.disabled, false);
    assert.equal(staticCopyQrBtn.nextElementSibling, staticCopyCodeBtn, 'Static Inline: Sao chép mã đơn must be immediately after Sao chép QR CODE');
    const staticOrder = [...staticCopyQrBtn.parentElement.children].map((b) => b.textContent);
    assert.deepEqual(staticOrder, [
      'Sao chép QR CODE',
      'Sao chép mã đơn',
      'Sao chép nội dung CK',
      'Tải ảnh QR (PNG)'
    ]);

    // Verify Sao chép QR CODE toast mentions "Sao chép mã đơn" + orderCode + type: success
    staticCopyQrBtn.click();
    await tick(35);
    assert.equal(clipWrites.length, 1);
    assert.ok(
      staticToasts.some((t) => t.type === 'success' && t.msg.includes('TIMESBK2126') && t.msg.includes('Sao chép mã đơn')),
      'Copy QR toast must suggest clicking "Sao chép mã đơn" while keeping orderCode and type=success'
    );
    staticCtrl.destroy();
    staticHost.remove();

    // 2) Modal Tingee mode (hasServerQrClient = true): button order, enabled before & after Tạo QR, A -> B isolation
    const modalToasts = [];
    const modalA = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK2126', totalReceivable: 12000000, actualReceived: 0, remainingReceivable: 12000000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc,
      onToast: (msg, type) => modalToasts.push({ msg, type })
    });
    const tingeeCopyQrA = doc.querySelector('[data-qr-copy-image="1"]');
    const tingeeCopyCodeA = doc.querySelector('[data-qr-copy-order-code="1"]');
    assert.ok(tingeeCopyQrA && tingeeCopyCodeA);
    assert.equal(tingeeCopyQrA.nextElementSibling, tingeeCopyCodeA, 'Modal Tingee: Sao chép mã đơn must be immediately after Sao chép QR CODE');
    const tingeeOrder = [...tingeeCopyQrA.parentElement.children].map((b) => b.textContent);
    assert.deepEqual(tingeeOrder, [
      'Tạo QR',
      'Sao chép QR CODE',
      'Sao chép mã đơn',
      'Sao chép nội dung CK',
      'Tải ảnh QR (PNG)'
    ]);

    // Before clicking Tạo QR: copyQr is disabled, but copyOrderCode is ALREADY enabled and copies pure TIMESBK2126
    assert.equal(tingeeCopyQrA.disabled, true);
    assert.equal(tingeeCopyCodeA.disabled, false);
    tingeeCopyCodeA.click();
    await tick(25);
    assert.deepEqual(clipTexts, ['TIMESBK2126']);
    assert.equal(tingeeCopyCodeA.textContent, 'Đã chép mã đơn');
    assert.ok(modalToasts.some((t) => t.type === 'success' && t.msg === 'Đã sao chép mã đơn TIMESBK2126. Dán vào ô chú thích ảnh QR trên Zalo trước khi gửi.'));

    // Generate Tingee QR (returns decorated res.memo = TT-TIMESBK2126) -> copyOrderCode STILL copies pure TIMESBK2126
    doc.querySelector('[data-tingee-create-dynamic-qr="1"]').click();
    await tick(40);
    tingeeCopyCodeA.click();
    await tick(25);
    assert.deepEqual(clipTexts, ['TIMESBK2126', 'TIMESBK2126']);
    assert.equal(clipTexts.some((s) => s.includes('TT-') || /tham\s*chiếu/i.test(s)), false);

    // Switch immediately to Order B (TIMESBK9999 with res.memo = TT-TIMESBK9999)
    const modalB = qrMod.openOrderPaymentQrModal({
      order: { orderCode: 'TIMESBK9999', totalReceivable: 1500000, actualReceived: 0, remainingReceivable: 1500000 },
      dataEnv: 'live',
      opsClient: mockOpsClient,
      doc,
      onToast: (msg, type) => modalToasts.push({ msg, type })
    });
    doc.querySelector('[data-tingee-create-dynamic-qr="1"]').click();
    await tick(40);
    const tingeeCopyCodeB = doc.querySelector('[data-qr-copy-order-code="1"]');
    assert.equal(tingeeCopyCodeB.disabled, false);
    tingeeCopyCodeB.click();
    await tick(25);
    assert.equal(clipTexts[clipTexts.length - 1], 'TIMESBK9999', 'Order B must copy strictly TIMESBK9999 without TT- or stale TIMESBK2126');
    assert.equal(tingeeCopyCodeB.textContent, 'Đã chép mã đơn');
    assert.ok(modalToasts.some((t) => t.type === 'success' && t.msg === 'Đã sao chép mã đơn TIMESBK9999. Dán vào ô chú thích ảnh QR trên Zalo trước khi gửi.'));
    modalA.close();
    modalB.close();

    // 3) Fallback doc.execCommand('copy') when writeText is missing AND when writeText rejects
    const origExecCommand = doc.execCommand;
    const execCaptured = [];
    doc.execCommand = (cmd) => {
      if (cmd === 'copy') {
        const activeTa = doc.querySelector('textarea');
        execCaptured.push(activeTa ? activeTa.value : null);
        return true;
      }
      return false;
    };

    try {
      // Case 3a: navigator.clipboard.writeText missing
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { clipboard: {} }
      });
      const fbHostA = doc.createElement('div');
      doc.body.appendChild(fbHostA);
      const fbToastsA = [];
      const fbCtrlA = qrMod.mountInlineOrderPaymentQr({
        container: fbHostA,
        order: { orderCode: 'TIMESBK_FB_MISSING', totalReceivable: 2000000, actualReceived: 0, remainingReceivable: 2000000 },
        dataEnv: 'live',
        doc,
        onToast: (msg, type) => fbToastsA.push({ msg, type })
      });
      const fbBtnA = fbHostA.querySelector('[data-qr-copy-order-code="1"]');
      fbBtnA.click();
      await tick(25);
      assert.deepEqual(execCaptured, ['TIMESBK_FB_MISSING'], 'Fallback execCommand must copy exact orderCode when writeText is missing');
      assert.equal(doc.querySelectorAll('textarea').length, 0, 'Hidden textarea must be removed immediately after execCommand');
      assert.equal(fbBtnA.textContent, 'Đã chép mã đơn');
      assert.ok(fbToastsA.some((t) => t.type === 'success' && t.msg.includes('TIMESBK_FB_MISSING')));
      fbCtrlA.destroy();
      fbHostA.remove();

      // Case 3b: navigator.clipboard.writeText rejects asynchronously
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          clipboard: {
            writeText: async () => { throw new Error('NotAllowedError: Clipboard denied'); }
          }
        }
      });
      const fbHostB = doc.createElement('div');
      doc.body.appendChild(fbHostB);
      const fbToastsB = [];
      const fbCtrlB = qrMod.mountInlineOrderPaymentQr({
        container: fbHostB,
        order: { orderCode: 'TIMESBK_FB_REJECT', totalReceivable: 2500000, actualReceived: 0, remainingReceivable: 2500000 },
        dataEnv: 'live',
        doc,
        onToast: (msg, type) => fbToastsB.push({ msg, type })
      });
      const fbBtnB = fbHostB.querySelector('[data-qr-copy-order-code="1"]');
      fbBtnB.click();
      await tick(25);
      assert.deepEqual(execCaptured, ['TIMESBK_FB_MISSING', 'TIMESBK_FB_REJECT'], 'Fallback execCommand must run when writeText rejects');
      assert.equal(doc.querySelectorAll('textarea').length, 0, 'Hidden textarea must be removed immediately after fallback');
      assert.equal(fbBtnB.textContent, 'Đã chép mã đơn');
      assert.ok(fbToastsB.some((t) => t.type === 'success' && t.msg.includes('TIMESBK_FB_REJECT')));
      fbCtrlB.destroy();
      fbHostB.remove();
    } finally {
      if (origExecCommand === undefined) delete doc.execCommand;
      else doc.execCommand = origExecCommand;
    }

    // 4) Empty orderCode guard (blocks via BLOCKED_PENDING_ATTACH + disabled = !orderCode contract)
    const emptyHost = doc.createElement('div');
    doc.body.appendChild(emptyHost);
    const emptyCtrl = qrMod.mountInlineOrderPaymentQr({
      container: emptyHost,
      order: { orderCode: '   ', totalReceivable: 1000000, actualReceived: 0, remainingReceivable: 1000000 },
      dataEnv: 'live',
      doc
    });
    assert.equal(emptyCtrl.root.dataset.qrState, 'BLOCKED_PENDING_ATTACH');
    const emptyCopyBtn = emptyHost.querySelector('[data-qr-copy-order-code="1"]');
    assert.ok(emptyCopyBtn === null || emptyCopyBtn.disabled === true, 'Empty orderCode must never expose an enabled Sao chép mã đơn button');
    assert.ok(read('src/utils/OpsVietQr.js').includes('copyOrderCodeBtn.disabled = !orderCode;'), 'Button must explicitly bind disabled = !orderCode');
    emptyCtrl.destroy();
    emptyHost.remove();

    // 5) Timer lifecycle: 1800ms restore label + clearTimeout(copyOrderCodeTimer) on destroy()
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText: async () => {} } }
    });
    const scheduled = [];
    const cleared = [];
    let nextTimerId = 9001;
    globalThis.setTimeout = (fn, ms) => {
      if (ms === 1800) {
        const id = nextTimerId++;
        scheduled.push({ id, fn, ms });
        return id;
      }
      return origSetTimeout(fn, ms);
    };
    globalThis.clearTimeout = (id) => {
      if (typeof id === 'number' && id >= 9001) {
        cleared.push(id);
        return;
      }
      return origClearTimeout(id);
    };

    const timerHost = doc.createElement('div');
    doc.body.appendChild(timerHost);
    const timerCtrl = qrMod.mountInlineOrderPaymentQr({
      container: timerHost,
      order: { orderCode: 'TIMESBK_TIMER', totalReceivable: 1800000, actualReceived: 0, remainingReceivable: 1800000 },
      dataEnv: 'live',
      doc
    });
    const timerBtn = timerHost.querySelector('[data-qr-copy-order-code="1"]');

    // Click #1 -> schedules 1800ms timer, label becomes "Đã chép mã đơn", firing callback restores "Sao chép mã đơn"
    timerBtn.click();
    await tick(20);
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].ms, 1800);
    assert.equal(timerBtn.textContent, 'Đã chép mã đơn');
    scheduled[0].fn();
    assert.equal(timerBtn.textContent, 'Sao chép mã đơn');

    // Click #2 -> schedules new 1800ms timer, then destroy() immediately -> clearTimeout must cancel it
    timerBtn.click();
    await tick(20);
    assert.equal(scheduled.length, 2);
    assert.equal(timerBtn.textContent, 'Đã chép mã đơn');
    timerCtrl.destroy();
    assert.ok(cleared.includes(scheduled[1].id), 'destroy() MUST call clearTimeout(copyOrderCodeTimer) to prevent timer leak');
    timerHost.remove();
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    if (origClipboardItem === undefined) delete globalThis.ClipboardItem;
    else globalThis.ClipboardItem = origClipboardItem;
    if (origNavigatorDesc) Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }
});
