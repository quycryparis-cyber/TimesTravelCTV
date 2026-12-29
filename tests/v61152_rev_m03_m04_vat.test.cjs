'use strict';

/**
 * Times Travel CTV v6.11.52 (Review fix M03 & M04 — Worker w-rev-vat)
 * Verification suite for:
 *   TC01: CSS layout guards — .ops-vat-mst-feedback (flex-direction: row, min-height: 0, no flex: 1 1 200px),
 *         .ops-vat-lock-note & .ops-vat-order-strip-left & .ops-vat-order-select (no vertical dead-space flex-basis 280px/220px),
 *         .ops-vat-wrap-textarea (overflow-wrap: anywhere, white-space: pre-wrap),
 *         .ops-alert base rule & .tt-net-inline-dd* preserved untouched.
 *   TC02: M04 DOM wrap — companyName & companyAddress are <textarea rows="2" class="ops-input ops-vat-wrap-textarea">
 *         retaining data-field, readOnly, value, and input listeners for long Vietnamese company names & addresses.
 *   TC03: M03 MST lookup source badges — accurately distinguishes fromCache (Bộ nhớ đệm),
 *         fallbackUsed (Nguồn dự phòng), direct GDT verification (Đã xác thực GDT),
 *         and error states next to MST without wiping user-entered fields.
 *   TC04: M04 amountDirtyByUser persistence, lock on processing/issued & Hygiene (0 Emoji, 0 hardcoded NV005/NV006/NV007).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);
const readText = (...segs) => fs.readFileSync(path.join(ROOT, ...segs), 'utf8');
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|stackpath\.bootstrapcdn\.com)/i;

const VALID_MST_10 = '0100109106';
const VALID_MST_BRANCH = '0100109106-001';

function withDom(fn, { width = 390, height = 844 } = {}) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    const doc = win.document;
    const root = doc.createElement('div');
    root.id = 'tt-ops-root';
    const host = doc.createElement('div');
    root.appendChild(host);
    doc.body.appendChild(root);

    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = doc;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent']) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, doc, host, root);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

function extractCssRule(cssText, selectorLiteral) {
  const escaped = selectorLiteral.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g');
  const matches = [];
  let m;
  while ((m = re.exec(cssText)) !== null) {
    matches.push(m[1]);
  }
  return matches;
}

// ============================================================================
// TC01: CSS Guards — Zero Vertical Dead Space & Protected Blocks Intact
// ============================================================================

test('v6.11.52 [TC01] CSS: .ops-vat-mst-feedback has flex-direction: row & min-height: 0, no flex-basis 200px/280px dead space, wrap-textarea configured, and base .ops-alert / .tt-net-inline-dd* preserved', () => {
  const cssSrc = readText('assets', 'ops-workspace.css');
  const vatBlockIdx = cssSrc.indexOf('Sales VAT Request Form');
  assert.ok(vatBlockIdx > 0, 'Sales VAT Request Form CSS section must exist');
  const vatBlock = cssSrc.slice(vatBlockIdx);

  // 1a. M03 feedback box must explicitly override .ops-alert flex-direction: column
  const fbRules = extractCssRule(vatBlock, ':where(#tt-ops-root) .ops-vat-mst-feedback');
  assert.ok(fbRules.length >= 1, '.ops-vat-mst-feedback rule must exist');
  assert.match(fbRules[0], /display\s*:\s*flex\s*;/);
  assert.match(fbRules[0], /flex-direction\s*:\s*row\s*;/);
  assert.match(fbRules[0], /min-height\s*:\s*0\s*;/);
  assert.match(fbRules[0], /height\s*:\s*auto\s*;/);

  const fbTextRules = extractCssRule(vatBlock, ':where(#tt-ops-root) .ops-vat-mst-feedback-text');
  assert.ok(fbTextRules.length >= 1, '.ops-vat-mst-feedback-text rule must exist');
  assert.match(fbTextRules[0], /flex\s*:\s*1\s+1\s+auto\s*;/);
  assert.match(fbTextRules[0], /overflow-wrap\s*:\s*anywhere\s*;/);

  // 1b. No vertical dead-space flex-basis values (200px / 220px / 280px) anywhere inside VAT block
  assert.equal(/flex\s*:\s*1\s+1\s+200px/i.test(vatBlock), false, 'Must NOT contain flex: 1 1 200px in VAT CSS block');
  assert.equal(/flex\s*:\s*1\s+1\s+280px/i.test(vatBlock), false, 'Must NOT contain flex: 1 1 280px in VAT CSS block');
  assert.equal(/flex\s*:\s*1\s+1\s+220px/i.test(vatBlock), false, 'Must NOT contain flex: 1 1 220px in VAT CSS block');

  // 1c. Mobile @media (max-width: 900px) explicitly collapses .ops-vat-lock-note to flex: 0 0 auto; width: 100%
  const mediaIdx = vatBlock.indexOf('@media (max-width: 900px)');
  assert.ok(mediaIdx > 0, '@media (max-width: 900px) block must exist in VAT CSS');
  const mobileBlock = vatBlock.slice(mediaIdx);
  const mobileLockRules = extractCssRule(mobileBlock, ':where(#tt-ops-root) .ops-vat-lock-note');
  assert.ok(mobileLockRules.length >= 1, 'Mobile .ops-vat-lock-note rule must exist');
  assert.match(mobileLockRules[0], /flex\s*:\s*0\s+0\s+auto\s*;/);
  assert.match(mobileLockRules[0], /width\s*:\s*100%\s*;/);

  // 1d. .ops-vat-wrap-textarea rules for multiline wrapping
  const taRules = extractCssRule(vatBlock, ':where(#tt-ops-root) .ops-vat-wrap-textarea');
  assert.ok(taRules.length >= 1, '.ops-vat-wrap-textarea rule must exist');
  assert.match(taRules[0], /overflow-wrap\s*:\s*anywhere\s*;/);
  assert.match(taRules[0], /white-space\s*:\s*pre-wrap\s*;/);
  assert.match(taRules[0], /min-height\s*:\s*40px\s*;/);

  // 1e. Protected blocks outside VAT CSS remain untouched
  const baseAlertIdx = cssSrc.indexOf('.ops-alert {');
  assert.ok(baseAlertIdx > 0 && baseAlertIdx < vatBlockIdx, 'Base .ops-alert rule must remain before VAT block');
  const baseAlertSlice = cssSrc.slice(baseAlertIdx, baseAlertIdx + 220);
  assert.match(baseAlertSlice, /flex-direction\s*:\s*column\s*;/, 'Base .ops-alert must keep flex-direction: column for other views');
  assert.ok(cssSrc.includes('#tt-ops-root .tt-net-inline-dd:not(.is-mobile)'), '.tt-net-inline-dd* block must remain intact');
});

// ============================================================================
// TC02: M04 Long Company Name & Address Render as Wrapping Textareas
// ============================================================================

test('v6.11.52 [TC02] M04 DOM: companyName & companyAddress render as <textarea rows="2" class="ops-input ops-vat-wrap-textarea"> with full value, input sync & readOnly lock', withDom(async (win, doc, host) => {
  const { renderOpsInvoiceView } = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  const longName = 'CÔNG TY TNHH THƯƠNG MẠI DỊCH VỤ DU LỊCH VÀ TỔ CHỨC SỰ KIỆN QUỐC TẾ ÁNH DƯƠNG MIỀN TRUNG';
  const longAddr = 'Tầng 12, Tòa nhà Trung tâm Hành chính Thương mại Quốc tế, Số 258 Đường Bạch Đằng, Phường Phước Ninh, Quận Hải Châu, Thành phố Đà Nẵng, Việt Nam';

  let savedReq = null;
  const submitted = [];
  const mockClient = {
    async listVatQueues() {
      return { ok: true, requestedQueue: savedReq ? [savedReq] : [], companyBankUnrequestedQueue: [] };
    },
    async listOrders() {
      return {
        ok: true,
        orders: [{ orderCode: 'TIMESBK9101', guestRepName: 'Nguyễn Thảo', totalReceivable: 7500000 }]
      };
    },
    async requestVatInvoice(payload) {
      submitted.push(payload);
      savedReq = { requestId: `VAT-${payload.orderCode}`, ...payload, status: 'processing', totalReceivable: 7500000 };
      return { ok: true, request: savedReq };
    }
  };

  const cleanup = await renderOpsInvoiceView(host, {
    doc,
    client: mockClient,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    onToast: () => {}
  }, { orderCode: 'TIMESBK9101' });
  await tick(50);

  const nameEl = host.querySelector('[data-field="companyName"]');
  const addrEl = host.querySelector('[data-field="companyAddress"]');

  assert.equal(nameEl.tagName, 'TEXTAREA', 'companyName must be a <textarea> so long names wrap cleanly');
  assert.equal(addrEl.tagName, 'TEXTAREA', 'companyAddress must be a <textarea> so long addresses wrap cleanly');
  assert.equal(Number(nameEl.rows), 2);
  assert.equal(Number(addrEl.rows), 2);
  assert.ok(nameEl.className.includes('ops-input') && nameEl.className.includes('ops-vat-wrap-textarea'));
  assert.ok(addrEl.className.includes('ops-input') && addrEl.className.includes('ops-vat-wrap-textarea'));
  assert.equal(nameEl.readOnly, false);
  assert.equal(addrEl.readOnly, false);

  // Fill long values and submit
  const mstEl = host.querySelector('[data-field="taxCode"]');
  mstEl.value = VALID_MST_10;
  mstEl.dispatchEvent(new win.Event('input', { bubbles: true }));
  nameEl.value = longName;
  nameEl.dispatchEvent(new win.Event('input', { bubbles: true }));
  addrEl.value = longAddr;
  addrEl.dispatchEvent(new win.Event('input', { bubbles: true }));

  host.querySelector('.ops-vat-sales-form-el').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(60);

  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].companyName, longName);
  assert.equal(submitted[0].companyAddress, longAddr);

  // After transitioning to processing, both textareas become readOnly for Sales
  const lockedName = host.querySelector('[data-field="companyName"]');
  const lockedAddr = host.querySelector('[data-field="companyAddress"]');
  assert.equal(lockedName.tagName, 'TEXTAREA');
  assert.equal(lockedAddr.tagName, 'TEXTAREA');
  assert.equal(lockedName.readOnly, true);
  assert.equal(lockedAddr.readOnly, true);
  assert.equal(lockedName.value, longName);
  assert.equal(lockedAddr.value, longAddr);

  cleanup();
}));

// ============================================================================
// TC03: M03 MST Lookup Source Labels (Cache / Fallback / Direct GDT) + Error No-Wipe
// ============================================================================

test('v6.11.52 [TC03] M03 MST Source Labels: displays exact source for cache, fallback, and direct GDT lookup, and clears source without wiping fields on error', withDom(async (win, doc, host) => {
  const { renderOpsInvoiceView } = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  let mode = 'cache';
  const mockClient = {
    async listVatQueues() { return { ok: true, requestedQueue: [], companyBankUnrequestedQueue: [] }; },
    async listOrders() {
      return {
        ok: true,
        orders: [{ orderCode: 'TIMESBK9201', guestRepName: 'Lê Minh', totalReceivable: 6000000 }]
      };
    },
    async lookupTaxCode(mst) {
      if (mode === 'cache') {
        return {
          ok: true,
          found: true,
          fromCache: true,
          fallbackUsed: false,
          verifiedGdt: true,
          verificationStatus: 'verified_gdt',
          reason: 'CACHE_HIT',
          company: {
            taxCode: mst,
            companyName: 'CÔNG TY CACHE ĐÀ NẴNG',
            companyAddress: '01 Đường Cache, Đà Nẵng'
          }
        };
      }
      if (mode === 'fallback') {
        return {
          ok: true,
          found: true,
          fromCache: false,
          fallbackUsed: true,
          verifiedGdt: true,
          verificationStatus: 'verified_gdt',
          reason: 'FOUND_FALLBACK',
          company: {
            taxCode: mst,
            companyName: 'CÔNG TY DỰ PHÒNG HÀ NỘI',
            companyAddress: '02 Đường Dự Phòng, Hà Nội'
          }
        };
      }
      if (mode === 'direct') {
        return {
          ok: true,
          found: true,
          fromCache: false,
          fallbackUsed: false,
          verifiedGdt: true,
          verificationStatus: 'verified_gdt',
          reason: 'FOUND',
          company: {
            taxCode: mst,
            companyName: 'CÔNG TY TRỰC TIẾP GDT',
            companyAddress: '03 Đường Trực Tiếp, TP.HCM'
          }
        };
      }
      return {
        ok: true,
        found: false,
        fromCache: false,
        fallbackUsed: true,
        verifiedGdt: false,
        reason: 'UPSTREAM_UNAVAILABLE',
        message: 'Dịch vụ tra cứu MST tạm bận.'
      };
    }
  };

  const cleanup = await renderOpsInvoiceView(host, {
    doc,
    client: mockClient,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    onToast: () => {}
  }, { orderCode: 'TIMESBK9201' });
  await tick(40);

  const runLookup = async (mstVal) => {
    const mstEl = host.querySelector('[data-field="taxCode"]');
    mstEl.value = mstVal;
    mstEl.dispatchEvent(new win.Event('input', { bubbles: true }));
    host.querySelector('[data-action="lookup-mst"]').click();
    await tick(30);
  };

  // 3a. Cache hit -> Bộ nhớ đệm
  mode = 'cache';
  await runLookup(VALID_MST_10);
  let fb = host.querySelector('.ops-vat-mst-feedback');
  assert.equal(fb.getAttribute('data-mst-source'), 'cache');
  assert.equal(fb.querySelector('[data-mst-source-badge="cache"]').textContent, 'Bộ nhớ đệm');
  assert.ok(fb.textContent.includes('bộ nhớ đệm'));
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CÔNG TY CACHE ĐÀ NẴNG');

  // 3b. Fallback provider -> Nguồn dự phòng
  mode = 'fallback';
  await runLookup(VALID_MST_BRANCH);
  fb = host.querySelector('.ops-vat-mst-feedback');
  assert.equal(fb.getAttribute('data-mst-source'), 'fallback');
  assert.equal(fb.querySelector('[data-mst-source-badge="fallback"]').textContent, 'Nguồn dự phòng');
  assert.ok(fb.textContent.includes('nguồn dự phòng'));
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CÔNG TY DỰ PHÒNG HÀ NỘI');

  // 3c. Direct GDT verified -> Đã xác thực GDT
  mode = 'direct';
  await runLookup(VALID_MST_10);
  fb = host.querySelector('.ops-vat-mst-feedback');
  assert.equal(fb.getAttribute('data-mst-source'), 'direct');
  assert.equal(fb.querySelector('[data-mst-source-badge="direct"]').textContent, 'Đã xác thực GDT');
  assert.ok(fb.textContent.includes('Đã xác thực GDT'));
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CÔNG TY TRỰC TIẾP GDT');

  // 3d. Error after found (even when API returns fallbackUsed: true with found: false) -> NO source tag, NO data wipe
  mode = 'busy';
  await runLookup(VALID_MST_10);
  fb = host.querySelector('.ops-vat-mst-feedback');
  assert.equal(fb.getAttribute('data-mst-state'), 'busy');
  assert.equal(fb.getAttribute('data-mst-source'), null, 'Failed lookup must NOT display a success source badge');
  assert.equal(fb.querySelector('.ops-vat-mst-source-tag'), null);
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CÔNG TY TRỰC TIẾP GDT', 'Failed lookup must NOT wipe companyName');
  assert.equal(host.querySelector('[data-field="companyAddress"]').value, '03 Đường Trực Tiếp, TP.HCM', 'Failed lookup must NOT wipe companyAddress');

  cleanup();
}));

// ============================================================================
// TC04: amountDirtyByUser Guard & Strict Hygiene (0 Emoji, 0 CDN, 0 Hardcoded Staff IDs)
// ============================================================================

test('v6.11.52 [TC04] amountDirtyByUser persistence & hygiene checks across owned files', withDom(async (win, doc, host) => {
  const invSrc = readText('src', 'views', 'ops', 'OpsInvoiceView.js');
  const cssSrc = readText('assets', 'ops-workspace.css');
  const testSrc = readText('tests', 'v61152_rev_m03_m04_vat.test.cjs');

  assert.equal(EMOJI_RE.test(invSrc), false, 'OpsInvoiceView.js must have 0 Unicode Emoji');
  assert.equal(EXTERNAL_CDN_RE.test(invSrc), false, 'OpsInvoiceView.js must have 0 external CDN URLs');
  assert.equal(/\bNV00[567]\b/.test(invSrc), false, 'OpsInvoiceView.js must NOT hardcode NV005/NV006/NV007');
  assert.equal(EMOJI_RE.test(testSrc), false, 'v61152 test file must have 0 Unicode Emoji');

  const vatCssSlice = cssSrc.slice(cssSrc.indexOf('Sales VAT Request Form'));
  assert.equal(EMOJI_RE.test(vatCssSlice), false, 'VAT CSS block must have 0 Unicode Emoji');

  const { renderOpsInvoiceView } = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');
  let orderTotal = 5000000;
  const mockClient = {
    async listVatQueues() { return { ok: true, requestedQueue: [], companyBankUnrequestedQueue: [] }; },
    async listOrders() {
      return { ok: true, orders: [{ orderCode: 'TIMESBK9301', guestRepName: 'Khách A', totalReceivable: orderTotal }] };
    },
    async getOrderDetail() {
      return { ok: true, order: { orderCode: 'TIMESBK9301', totalReceivable: orderTotal }, items: [] };
    }
  };

  const cleanup = await renderOpsInvoiceView(host, {
    doc,
    client: mockClient,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    onToast: () => {}
  }, { orderCode: 'TIMESBK9301' });
  await tick(50);

  const amtEl = host.querySelector('[data-field="requestedInvoiceAmount"]');
  assert.equal(amtEl.value, '5.000.000');
  assert.equal(amtEl.getAttribute('data-amount-dirty'), 'false');

  amtEl.value = '3500000';
  amtEl.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(amtEl.value, '3.500.000');
  assert.equal(amtEl.getAttribute('data-amount-dirty'), 'true');

  // Refresh after order total increases -> user-edited amount must remain 3.500.000
  orderTotal = 6000000;
  [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Làm mới').click();
  await tick(50);
  assert.equal(host.querySelector('[data-field="requestedInvoiceAmount"]').value, '3.500.000');

  cleanup();
}));
