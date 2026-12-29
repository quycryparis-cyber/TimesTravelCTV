'use strict';

/**
 * Times Travel CTV v6.11.51 (Thẻ 33 Đợt 1 — Worker w1-b1-sales-vat)
 * Verification suite for M03 (Tra cứu MST) & M04 (Sales VAT Form chốt 10:51):
 *   TC01: Hygiene (0 Emoji Unicode, 0 External CDN, 0 hardcoded NV005/NV006/NV007) & .tt-net-inline-dd* CSS guard
 *   TC02: Tax Accountant delegation to OpsTaxQueueView.js (contract 2.5) vs Sales form mode
 *   TC03: M03 MST lookup (valid 10 & 10-3, valid placeholder, 3 error states inline next to MST without wiping user data, Nhập thủ công)
 *   TC04: M04 Layout chốt 10:51 (Desktop 2-col without 1/2 or duplicate headings, read-only Dịch vụ trong đơn, Mobile Chi tiết toggle in-place, lock policy copy)
 *   TC05: M04 Auto-fill Total Receivable with dots (5.000.000 -> 3.000.000), amountDirtyByUser persistence, over-limit block (incl. when order total drops), lock on processing & unlock on returned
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

function withDom(fn, { width = 1280, height = 800 } = {}) {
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

// ============================================================================
// TC01: Hygiene, 0 Hardcoded Staff IDs & CSS Protection
// ============================================================================

test('v6.11.51 [TC01] Hygiene: 0 Emoji, 0 CDN, 0 hardcoded NV005/NV006/NV007 in OpsInvoiceView.js & .tt-net-inline-dd* preserved in ops-workspace.css', () => {
  const invSrc = readText('src', 'views', 'ops', 'OpsInvoiceView.js');
  const cssSrc = readText('assets', 'ops-workspace.css');
  const testSrc = readText('tests', 'v61151_t33_b1_sales_vat.test.cjs');

  assert.equal(EMOJI_RE.test(invSrc), false, 'OpsInvoiceView.js must have 0 Unicode Emoji');
  assert.equal(EXTERNAL_CDN_RE.test(invSrc), false, 'OpsInvoiceView.js must have 0 external CDN URLs');
  assert.equal(/\bNV00[567]\b/.test(invSrc), false, 'OpsInvoiceView.js must NOT hardcode NV005/NV006/NV007');
  assert.ok(invSrc.includes('OpsVatShared.js'), 'OpsInvoiceView.js must import OpsVatShared.js');
  assert.ok(invSrc.includes('OpsTaxQueueView.js'), 'OpsInvoiceView.js must delegate to OpsTaxQueueView.js');

  assert.equal(EMOJI_RE.test(testSrc), false, 'Test file must have 0 Unicode Emoji');

  // Verify new Sales VAT CSS block is clean & .tt-net-inline-dd* rules remain intact
  const vatCssIdx = cssSrc.indexOf('Sales VAT Request Form');
  assert.ok(vatCssIdx > 0, 'ops-workspace.css must include Sales VAT Form CSS block');
  const vatCssSlice = cssSrc.slice(vatCssIdx);
  assert.equal(EMOJI_RE.test(vatCssSlice), false, 'New CSS block must have 0 Unicode Emoji');
  assert.ok(cssSrc.includes('#tt-ops-root .tt-net-inline-dd:not(.is-mobile)'), '.tt-net-inline-dd* desktop rule must remain intact');
  assert.ok(cssSrc.includes('min-width: 560px;'), '.tt-net-inline-dd* min-width: 560px must remain intact');
});

// ============================================================================
// TC02: Delegation to OpsTaxQueueView.js (Contract 2.5)
// ============================================================================

test('v6.11.51 [TC02] OpsInvoiceView delegates Tax Accountant (col_BK && !col_AS) to renderOpsTaxQueueView, but renders Sales form when forceSalesForm/mode=sales_form or Sales actor', withDom(async (win, doc, host) => {
  const { renderOpsInvoiceView } = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  let delegatedCalls = [];
  let cleanupCalled = 0;
  const mockTaxQueueRenderer = async (elHost, ctxArg, paramsArg) => {
    delegatedCalls.push({ elHost, ctxArg, paramsArg });
    elHost.innerHTML = '<div data-delegated-tax-queue="true">Tax Queue 3 Tabs</div>';
    return () => { cleanupCalled += 1; };
  };

  const taxActorDynamic = {
    email: 'ktthue@timestravel.vn',
    permissions: { col_BK: true, col_AS: false }
  };

  const taxClient = {
    async confirmVatIssued() { return { ok: true }; },
    async listVatQueues() { return { ok: true, requestedQueue: [], companyBankUnrequestedQueue: [] }; },
    async listOrders() { return { ok: true, orders: [] }; }
  };

  // 2a. Tax Accountant default mode -> delegates cleanly
  const cleanup1 = await renderOpsInvoiceView(host, {
    doc,
    client: taxClient,
    actor: taxActorDynamic,
    renderOpsTaxQueueView: mockTaxQueueRenderer
  }, { initialSubTab: 'requests' });
  assert.equal(delegatedCalls.length, 1, 'Tax Accountant must delegate to renderOpsTaxQueueView');
  assert.ok(host.querySelector('[data-delegated-tax-queue="true"]'));
  cleanup1();
  assert.equal(cleanupCalled, 1);

  // 2b. Tax Accountant with forceSalesForm: true -> renders Sales form instead of delegating
  delegatedCalls = [];
  const cleanup2 = await renderOpsInvoiceView(host, {
    doc,
    client: taxClient,
    actor: taxActorDynamic,
    renderOpsTaxQueueView: mockTaxQueueRenderer
  }, { forceSalesForm: true, orderCode: 'TIMESBK5001' });
  await tick(30);
  assert.equal(delegatedCalls.length, 0, 'forceSalesForm: true must NOT delegate to Tax Queue');
  assert.ok(host.querySelector('[data-vat-sales-form="true"]'), 'forceSalesForm must render Sales VAT form');
  cleanup2();

  // 2c. Sales actor -> never delegates
  delegatedCalls = [];
  const cleanup3 = await renderOpsInvoiceView(host, {
    doc,
    client: taxClient,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    renderOpsTaxQueueView: mockTaxQueueRenderer
  }, { orderCode: 'TIMESBK5001' });
  await tick(30);
  assert.equal(delegatedCalls.length, 0, 'Sales actor must NEVER delegate to Tax Queue');
  assert.ok(host.querySelector('[data-vat-sales-form="true"]'));
  cleanup3();
}));

// ============================================================================
// TC03: M03 MST Lookup (10 & 10-3, Valid Placeholder, 3 Error States, No Wipe)
// ============================================================================

test('v6.11.51 [TC03] M03 MST Lookup: valid checksum placeholder, 10 & 10-3 verified auto-fill, and 3 error states inline next to MST without wiping user data', withDom(async (win, doc, host) => {
  const { renderOpsInvoiceView, VALID_MST_PLACEHOLDER, validateVietnamTaxCodeStrictClient } = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  assert.equal(VALID_MST_PLACEHOLDER, 'VD: 0100109106 hoặc 0100109106-001');
  assert.equal(validateVietnamTaxCodeStrictClient(VALID_MST_10).ok, true);
  assert.equal(validateVietnamTaxCodeStrictClient(VALID_MST_BRANCH).ok, true);

  let lookupMode = 'verified_branch';
  const mockClient = {
    async listVatQueues() { return { ok: true, requestedQueue: [], companyBankUnrequestedQueue: [] }; },
    async listOrders() {
      return {
        ok: true,
        orders: [{ orderCode: 'TIMESBK6001', guestRepName: 'Nguyễn Minh', totalReceivable: 5000000 }]
      };
    },
    async lookupTaxCode(mst) {
      if (lookupMode === 'verified_branch') {
        return {
          ok: true,
          found: true,
          verifiedGdt: true,
          verificationStatus: 'verified_gdt',
          companyName: 'CHI NHÁNH CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG',
          companyAddress: '10 Đường Mẫu, Đà Nẵng',
          taxCode: mst
        };
      }
      if (lookupMode === 'not_found') {
        return {
          ok: true,
          found: false,
          verifiedGdt: false,
          reason: 'not_found',
          message: 'Không tìm thấy doanh nghiệp với MST này trên hệ thống Tổng cục Thuế.'
        };
      }
      if (lookupMode === 'busy') {
        return {
          ok: true,
          found: false,
          verifiedGdt: false,
          reason: 'upstream_unavailable',
          message: 'Dịch vụ tra cứu MST tạm bận (503). Vui lòng thử lại sau hoặc nhập thủ công.'
        };
      }
      throw new Error('Timeout 3000ms');
    }
  };

  const cleanup = await renderOpsInvoiceView(host, {
    doc,
    client: mockClient,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    onToast: () => {}
  }, { orderCode: 'TIMESBK6001' });
  await tick(40);

  // Placeholder must be valid checksum placeholder
  const mstInp = host.querySelector('[data-field="taxCode"]');
  assert.equal(mstInp.placeholder, VALID_MST_PLACEHOLDER);

  // 3a. Valid 10-3 branch lookup -> verified box + auto-fill + Nhập thủ công button
  mstInp.value = VALID_MST_BRANCH;
  mstInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  host.querySelector('[data-action="lookup-mst"]').click();
  await tick(30);

  assert.equal(host.querySelector('[data-mst-feedback="verified_gdt"]') !== null, true);
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CHI NHÁNH CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG');
  assert.equal(host.querySelector('[data-field="companyAddress"]').value, '10 Đường Mẫu, Đà Nẵng');
  assert.ok(host.querySelector('[data-action="manual-company-entry"]'), 'Verified result must offer Nhập thủ công button');

  // User types custom values to ensure subsequent failed lookups NEVER wipe them
  host.querySelector('[data-action="manual-company-entry"]').click();
  await tick(20);
  const nameInp = host.querySelector('[data-field="companyName"]');
  const addrInp = host.querySelector('[data-field="companyAddress"]');
  nameInp.value = 'CÔNG TY SALES ĐANG GÕ TAY';
  nameInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  addrInp.value = '99 Lê Duẩn, Hải Châu, Đà Nẵng';
  addrInp.dispatchEvent(new win.Event('input', { bubbles: true }));

  // 3b. State 1 — Invalid format / fake MST -> red alert inline next to MST, ZERO wipe
  const mstInp2 = host.querySelector('[data-field="taxCode"]');
  mstInp2.value = '0000000000';
  mstInp2.dispatchEvent(new win.Event('input', { bubbles: true }));
  host.querySelector('[data-action="lookup-mst"]').click();
  await tick(30);

  const fbFail = host.querySelector('[data-mst-feedback="failed"]');
  assert.ok(fbFail && fbFail.className.includes('ops-alert-red'));
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CÔNG TY SALES ĐANG GÕ TAY', 'Invalid MST must NOT wipe companyName');
  assert.equal(host.querySelector('[data-field="companyAddress"]').value, '99 Lê Duẩn, Hải Châu, Đà Nẵng', 'Invalid MST must NOT wipe companyAddress');

  // 3c. State 2 — Not found -> displays res.message & res.reason='not_found', ZERO wipe, not verified
  lookupMode = 'not_found';
  const mstInp3 = host.querySelector('[data-field="taxCode"]');
  mstInp3.value = VALID_MST_10;
  mstInp3.dispatchEvent(new win.Event('input', { bubbles: true }));
  host.querySelector('[data-action="lookup-mst"]').click();
  await tick(30);

  const fbNotFound = host.querySelector('[data-mst-state="not_found"]');
  assert.ok(fbNotFound, 'Not found state must render inline feedback');
  assert.equal(fbNotFound.getAttribute('data-mst-reason'), 'not_found');
  assert.ok(fbNotFound.textContent.includes('Không tìm thấy doanh nghiệp'));
  assert.equal(host.querySelector('[data-mst-feedback="verified_gdt"]'), null, 'Not found must NEVER show verified badge');
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CÔNG TY SALES ĐANG GÕ TAY', 'Not found must NOT wipe companyName');

  // 3d. State 3 — Service busy -> displays res.message & res.reason='upstream_unavailable', ZERO wipe, Nhập thủ công available
  lookupMode = 'busy';
  host.querySelector('[data-action="lookup-mst"]').click();
  await tick(30);

  const fbBusy = host.querySelector('[data-mst-state="busy"]');
  assert.ok(fbBusy, 'Service busy state must render inline feedback');
  assert.equal(fbBusy.getAttribute('data-mst-reason'), 'upstream_unavailable');
  assert.ok(fbBusy.textContent.includes('tạm bận'));
  assert.equal(host.querySelector('[data-field="companyName"]').value, 'CÔNG TY SALES ĐANG GÕ TAY', 'Busy error must NOT wipe companyName');
  assert.ok(fbBusy.querySelector('[data-action="manual-company-entry"]'), 'Busy notice must allow clicking Nhập thủ công');

  cleanup();
}));

// ============================================================================
// TC04: M04 Layout Chốt 10:51 (Desktop 2-col, Mobile 1-block Chi tiết, Lock Copy)
// ============================================================================

test('v6.11.51 [TC04] M04 Layout chốt 10:51: 2-col Desktop without 1/2 or duplicate headings, read-only Dịch vụ trong đơn, Mobile Chi tiết toggle in-place & lock copy', withDom(async (win, doc, host) => {
  const { renderOpsInvoiceView } = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  let navigated = 0;
  const mockClient = {
    async listVatQueues() { return { ok: true, requestedQueue: [], companyBankUnrequestedQueue: [] }; },
    async listOrders() {
      return {
        ok: true,
        orders: [{ orderCode: 'TIMESBK7001', guestRepName: 'Trần Anh', totalReceivable: 5000000, totalNet: 3800000, orderProfit: 1200000 }]
      };
    },
    async getOrderDetail() {
      return {
        ok: true,
        order: { orderCode: 'TIMESBK7001', guestRepName: 'Trần Anh', totalReceivable: 5000000, totalNet: 3800000 },
        items: [
          { serviceType: 'hotel', supplierName: 'Khách sạn Minh Họa', roomTypeName: 'Deluxe', roomsCount: 2, nights: 1, checkIn: '2026-12-29', checkOut: '2026-12-30', totalSellVnd: 4500000, netAmount: 3500000 },
          { serviceType: 'other', supplierName: 'Xe tiễn sân bay', qty: 1, serviceDate: '2026-12-30', totalSellVnd: 500000, netAmount: 300000 }
        ]
      };
    }
  };

  const cleanup = await renderOpsInvoiceView(host, {
    doc,
    client: mockClient,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    navigate: () => { navigated += 1; },
    onToast: () => {}
  }, { orderCode: 'TIMESBK7001' });
  await tick(60);

  const salesForm = host.querySelector('[data-vat-sales-form="true"]');
  assert.ok(salesForm, 'Sales VAT form card must render');

  // Verify exact column titles without 1/2 numbering and without duplicated heading
  const colTitles = [...salesForm.querySelectorAll('.ops-vat-col-title')].map((n) => n.textContent.trim());
  assert.deepEqual(colTitles, ['Thông tin xuất hóa đơn', 'Dịch vụ trong đơn']);
  const allHeadingsText = [...salesForm.querySelectorAll('h1, h2, h3, h4')].map((n) => n.textContent.trim());
  assert.equal(allHeadingsText.filter((t) => t === 'Thông tin xuất hóa đơn').length, 1, 'Must NOT repeat Thông tin xuất hóa đơn heading');
  assert.equal(allHeadingsText.some((t) => /^[12]\s/.test(t)), false, 'Must NOT prefix headings with 1/2');

  // Right read-only panel: Tự đồng bộ, 2 service cards, 0 checkboxes, 0 NET/profit, Tổng đơn 5.000.000đ
  const rightPanel = salesForm.querySelector('[data-vat-services-panel="true"]');
  assert.ok(rightPanel.querySelector('[data-vat-auto-sync-pill="true"]').textContent.includes('Tự đồng bộ'));
  assert.equal(rightPanel.querySelectorAll('.ops-vat-service-card').length, 2);
  assert.equal(rightPanel.querySelectorAll('input[type="checkbox"]').length, 0, 'Must NOT allow selecting individual services via checkboxes');
  assert.equal(rightPanel.textContent.includes('3.500.000'), false, 'Right panel must NEVER show NET cost');
  assert.ok(rightPanel.querySelector('[data-vat-services-total="5000000"]').textContent.includes('5.000.000đ'));

  // Mobile Chi tiết toggle expands/collapses right in place without navigation
  const mobToggle = rightPanel.querySelector('[data-action="toggle-mobile-services"]');
  assert.ok(mobToggle, 'Mobile Chi tiết button must exist');
  assert.equal(rightPanel.getAttribute('data-services-expanded'), 'false');
  mobToggle.click();
  assert.equal(rightPanel.getAttribute('data-services-expanded'), 'true');
  assert.equal(mobToggle.getAttribute('aria-expanded'), 'true');
  mobToggle.click();
  assert.equal(rightPanel.getAttribute('data-services-expanded'), 'false');
  assert.equal(navigated, 0, 'Toggling Chi tiết must NOT navigate away');

  // Updated lock policy copy mentions Tiếp nhận & trả lại bổ sung
  const lockCopy = salesForm.querySelector('[data-vat-lock-policy="true"]').textContent;
  assert.ok(lockCopy.includes('Tiếp nhận'), 'Lock copy must specify lock after Kế toán thuế bấm Tiếp nhận');
  assert.ok(lockCopy.includes('trả lại bổ sung'), 'Lock copy must mention unlock when trả lại bổ sung');

  cleanup();
}));

// ============================================================================
// TC05: M04 Auto-fill Dots, amountDirtyByUser, Over-limit Block & Lock States
// ============================================================================

test('v6.11.51 [TC05] M04 Auto-fill 5.000.000 -> edit 3.000.000 (amountDirtyByUser), survives sync/reopen, updates on order switch, blocks over-limit & respects processing/returned lock', withDom(async (win, doc, host) => {
  const { renderOpsInvoiceView } = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  let orderTotal5001 = 5000000;
  let savedReq5001 = null;
  const submitted = [];

  const mockClient = {
    async listVatQueues() {
      return {
        ok: true,
        requestedQueue: savedReq5001 ? [savedReq5001] : [],
        companyBankUnrequestedQueue: []
      };
    },
    async listOrders() {
      return {
        ok: true,
        orders: [
          { orderCode: 'TIMESBK8001', guestRepName: 'Khách 5tr', totalReceivable: orderTotal5001 },
          { orderCode: 'TIMESBK8002', guestRepName: 'Khách 8tr', totalReceivable: 8000000 }
        ]
      };
    },
    async getOrderDetail(code) {
      if (code === 'TIMESBK8001') {
        return { ok: true, order: { orderCode: 'TIMESBK8001', totalReceivable: orderTotal5001 }, items: [] };
      }
      return { ok: true, order: { orderCode: 'TIMESBK8002', totalReceivable: 8000000 }, items: [] };
    },
    async requestVatInvoice(payload) {
      submitted.push(payload);
      savedReq5001 = {
        requestId: `VAT-${payload.orderCode}`,
        ...payload,
        totalReceivable: orderTotal5001,
        status: 'requested',
        lockVersion: 1
      };
      return { ok: true, request: savedReq5001 };
    }
  };

  const cleanup = await renderOpsInvoiceView(host, {
    doc,
    client: mockClient,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    onToast: () => {}
  }, { orderCode: 'TIMESBK8001' });
  await tick(50);

  // 5a. Auto-filled 5.000.000 on text numeric input with amountDirtyByUser = false
  const amtInput = host.querySelector('[data-field="requestedInvoiceAmount"]');
  assert.equal(amtInput.type, 'text');
  assert.equal(amtInput.getAttribute('inputmode'), 'numeric');
  assert.equal(amtInput.value, '5.000.000', 'New order must auto-fill Total Receivable formatted with dots');
  assert.equal(amtInput.getAttribute('data-amount-dirty'), 'false');

  // 5b. Sales clicks directly into input and edits down to 3.000.000 -> saves integer 3000000
  amtInput.value = '3000000';
  amtInput.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(amtInput.value, '3.000.000', 'Typed amount formats cleanly with dots');
  assert.equal(amtInput.getAttribute('data-amount-dirty'), 'true');

  // Fill required company fields & submit
  const mstInp = host.querySelector('[data-field="taxCode"]');
  mstInp.value = VALID_MST_10;
  mstInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  const nameInp = host.querySelector('[data-field="companyName"]');
  nameInp.value = 'CÔNG TY TNHH ĐÀ NẴNG';
  nameInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  const addrInp = host.querySelector('[data-field="companyAddress"]');
  addrInp.value = '15 Trần Phú, Đà Nẵng';
  addrInp.dispatchEvent(new win.Event('input', { bubbles: true }));

  host.querySelector('.ops-vat-sales-form-el').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(60);
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].requestedInvoiceAmount, 3000000, 'Saved payload must store integer 3000000');

  // 5c. Order total changes upward (5tr -> 5.5tr) & user refreshes -> saved 3.000.000 MUST NOT be overwritten!
  orderTotal5001 = 5500000;
  const refreshBtn = [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Làm mới');
  refreshBtn.click();
  await tick(50);
  assert.equal(host.querySelector('[data-field="requestedInvoiceAmount"]').value, '3.000.000', 'Sync/reload MUST NOT overwrite Sales-edited 3.000.000');

  // 5d. Order total drops BELOW previously entered 3.000.000 (e.g. drops to 2.500.000) -> inline warning + submit blocked!
  orderTotal5001 = 2500000;
  [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Làm mới').click();
  await tick(50);
  const exceedWarn = host.querySelector('[data-vat-amount-warning="exceeds"]');
  assert.ok(exceedWarn && !exceedWarn.hidden, 'Must warn clearly when order total drops below entered VAT amount');
  assert.ok(exceedWarn.textContent.includes('2.500.000đ'));
  const prevSubmittedLen = submitted.length;
  host.querySelector('.ops-vat-sales-form-el').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(40);
  assert.equal(submitted.length, prevSubmittedLen, 'Over-limit submit MUST be blocked');

  // 5e. Switching to another new order (TIMESBK8002, 8tr) updates amount to 8.000.000 with amountDirtyByUser = false
  const orderSel = host.querySelector('[data-field="orderCode"]');
  orderSel.value = 'TIMESBK8002';
  orderSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(50);
  const amtOrder2 = host.querySelector('[data-field="requestedInvoiceAmount"]');
  assert.equal(amtOrder2.value, '8.000.000', 'Switching to new order must auto-fill new Total Receivable');
  assert.equal(amtOrder2.getAttribute('data-amount-dirty'), 'false');

  // Entering 9.000.000 (> 8.000.000) triggers immediate over-limit warning
  amtOrder2.value = '9000000';
  amtOrder2.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.ok(host.querySelector('[data-vat-amount-warning="exceeds"]'), 'Typing > order total must warn immediately');

  // 5f. Lock rules: processing locks readOnly for Sales; returned unlocks for Sales
  orderTotal5001 = 5000000;
  savedReq5001.status = 'processing';
  orderSel.value = 'TIMESBK8001';
  orderSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(50);
  assert.equal(host.querySelector('[data-field="requestedInvoiceAmount"]').readOnly, true, 'processing status must lock Sales VAT form');

  savedReq5001.status = 'returned';
  [...host.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Làm mới').click();
  await tick(50);
  assert.equal(host.querySelector('[data-field="requestedInvoiceAmount"]').readOnly, false, 'returned status must unlock Sales VAT form');

  cleanup();
}));
