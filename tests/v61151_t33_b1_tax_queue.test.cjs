'use strict';

/**
 * v6.11.51 (Thẻ 33 — Đợt 1/2, Worker w1-b1-tax-queue: #5 OpsTaxQueueView + assets/ops-tax-vat.css)
 * Real Happy DOM + Contract Verification Suite:
 *   - TC01: Strictly 3 internal sub-tabs (Yêu cầu VAT | HĐ đầu ra | HĐ đầu vào), NO Báo cáo thuế tab here
 *   - TC02: Tab 1 default "Còn mở · mọi kỳ" keeps prior-month open items; 4 open bucket counters unified Desktop & Mobile;
 *           click filtering, search, branch filter, nearest-deadline sorting, overdue / due-today badges, ZERO fabricated deadline when empty
 *   - TC03: Opening detail NEVER locks Sales (0 mutating API calls); Desktop 2-col (Thông tin xuất hóa đơn | Đối chiếu số tiền);
 *           Tiếp nhận locks VAT only, Trả Sales bổ sung re-opens, Hạn nội bộ editable via updateVatInternalDeadline
 *   - TC04: Neutral diff-check box (not framed as error), Kiểm tra lý do expands discussion + checked checkbox -> checkVatDiffReason;
 *           Nhắc Sales calls remindVatSales (web bell only); dedicated Export Excel calls exportVatRequests1Tab (ONLY VAT-requested orders) + builds valid OOXML .xlsx
 *   - TC05: Single 1-click "Xác nhận đã xuất VAT" -> confirmVatIssued with anti-double-click guard, NO invoiceNumber/invoiceDate/PDF required,
 *           turns VAT badge red (.ops-vat-badge--issued), AND supports retail orders without Sales request
 *   - TC06: Tab 2 (HĐ đầu ra) & Tab 3 (HĐ đầu vào) CRUD matching 4-tab Excel columns (Đã nhận / Thiếu chứng từ, 0..N per order),
 *           strict 0-leakage of NET / supplier cost / disbursement / profit / commission / CRM fields
 *   - TC07: CSS contract (all OPS_TAX_CSS_CLASSES defined & scoped to #tt-ops-root), responsive mobile <=768px 1-column cards,
 *           0 Unicode Emoji, 0 External CDN, 0 hardcoded staff IDs
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;
const HARDCODED_STAFF_ID_RE = /\bNV0(?:0[1-9]|1[0-9]|2[0-9])\b/;
const FORBIDDEN_TAX_DOM_RE = /(totalNet|unitNet|netCost|actualPaid|totalPayable|supplierPaid|orderProfit|commissionAmount|paymentSchedules|creditOffset|uncReminders|fundLedgers|crmCustomer)/i;

const ACTOR_TAX = {
  email: 'ketoanthue@timestravel.vn',
  name: 'Kế toán thuế',
  staffRole: 'accountant_tax',
  accountingSubrole: 'accountant_tax',
  isTaxAccountant: true,
  permissions: { col_BK: true, col_AS: false }
};

function withDom(fn, width = 1280) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 860 });
    const keys = [
      'window', 'document', 'Event', 'Node', 'HTMLElement',
      'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'Blob', 'URL'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys.slice(2)) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

function makeSampleQueues() {
  return {
    ok: true,
    requestedQueue: [
      {
        requestId: 'VAT-TIMESBK2601',
        orderCode: 'TIMESBK2601',
        status: 'requested',
        resubmittedAfterReturn: false,
        companyName: 'Công ty TNHH Ánh Dương',
        taxCode: '0100109106',
        companyAddress: '12 Tràng Tiền, Hà Nội',
        buyerEmail: 'kt@anhduong.vn',
        branchCode: 'VPHN',
        salesName: 'Lan Hương',
        bookedDate: '2026-12-18',
        checkIn: '2026-12-20',
        checkOut: '2026-12-25', // Overdue relative to 2027-01-05 (prior period open!)
        totalReceivable: 12000000,
        requestedAmount: 10000000, // Diff -2,000,000 (not an error)
        paymentSources: ['TK công ty'],
        payerNames: ['CONG TY TNHH ANH DUONG'],
        lockVersion: 1,
        // Defensively inject forbidden fields to prove UI strips & never renders them
        totalNet: 8888888,
        orderProfit: 3111112,
        supplierPaid: 4444444
      },
      {
        requestId: 'VAT-TIMESBK2602',
        orderCode: 'TIMESBK2602',
        status: 'requested',
        resubmittedAfterReturn: true,
        companyName: 'Công ty CP Biển Xanh',
        taxCode: '0100109106-001',
        companyAddress: '88 Võ Nguyên Giáp, Đà Nẵng',
        buyerEmail: 'ketoan@bienxanh.vn',
        branchCode: 'VPDN',
        salesName: 'Minh Tú',
        checkOut: '2027-01-05', // Due today relative to 2027-01-05
        totalReceivable: 8500000,
        requestedAmount: 8500000,
        paymentSources: ['TK công ty', 'TK PL'],
        payerNames: ['CONG TY CP BIEN XANH', 'NGUYEN VAN B'],
        lockVersion: 2
      },
      {
        requestId: 'VAT-TIMESBK2603',
        orderCode: 'TIMESBK2603',
        status: 'processing',
        companyName: 'Công ty Phú Thọ Travel',
        taxCode: '0100109106',
        branchCode: 'VPPT',
        salesName: 'Hải Yến',
        // Deliberately NO checkOut, NO serviceDate, NO internalDeadline -> MUST NOT fabricate today!
        totalReceivable: 5000000,
        requestedAmount: 5000000,
        lockVersion: 3
      },
      {
        requestId: 'VAT-TIMESBK2604',
        orderCode: 'TIMESBK2604',
        status: 'returned',
        companyName: 'Công ty Sông Hồng',
        taxCode: '0100109106',
        branchCode: 'VPHN',
        salesName: 'Ngọc Anh',
        checkOut: '2027-01-12',
        totalReceivable: 6000000,
        requestedAmount: 6000000,
        lockVersion: 2
      },
      {
        requestId: 'VAT-TIMESBK2605',
        orderCode: 'TIMESBK2605',
        status: 'issued',
        vatConfirmedAt: '2027-01-02T09:00:00Z',
        vatConfirmedByName: 'Kế toán thuế',
        companyName: 'Công ty Đã Xuất',
        taxCode: '0100109106',
        branchCode: 'VPHN',
        checkOut: '2027-01-02',
        totalReceivable: 9000000,
        requestedAmount: 9000000,
        lockVersion: 4
      }
    ],
    companyBankUnrequestedQueue: [
      {
        orderCode: 'TIMESBK2699',
        guestRepName: 'Nguyễn Văn Khách Lẻ',
        branchCode: 'VPHN',
        totalReceivable: 4200000,
        paymentSources: ['TK công ty']
      }
    ]
  };
}

test('T33-B1 [TC01] Strictly 3 internal sub-tabs (Yêu cầu VAT | HĐ đầu ra | HĐ đầu vào), NO Báo cáo thuế tab', withDom(async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsTaxQueueView.js');
  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await mod.renderOpsTaxQueueView(host, {
    doc,
    actor: ACTOR_TAX,
    client: {
      listVatQueues: async () => makeSampleQueues()
    }
  }, { todayIso: '2027-01-05' });

  const tabs = Array.from(host.querySelectorAll('[data-tax-subtab]'));
  assert.equal(tabs.length, 3, 'Must render strictly 3 internal sub-tabs');
  assert.deepEqual(
    tabs.map((b) => b.getAttribute('data-tax-subtab')),
    ['requests', 'output', 'input']
  );
  const tabLabels = tabs.map((b) => b.textContent.trim());
  assert.ok(tabLabels[0].startsWith('Yêu cầu VAT'));
  assert.ok(tabLabels[1].startsWith('HĐ đầu ra'));
  assert.ok(tabLabels[2].startsWith('HĐ đầu vào'));
  assert.ok(!host.textContent.includes('Báo cáo thuế'), 'Tax Report tab must NOT appear inside OpsTaxQueueView');

  cleanup();
}));

test('T33-B1 [TC02] Default "Còn mở · mọi kỳ", 4 unified open counters, filtering, sorting & zero fabricated deadline', withDom(async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsTaxQueueView.js');
  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await mod.renderOpsTaxQueueView(host, {
    doc,
    actor: ACTOR_TAX,
    client: {
      listVatQueues: async () => makeSampleQueues()
    }
  }, { todayIso: '2027-01-05' });

  // Default shows all 4 open items across periods (including prior-month 2026-12-25) and excludes issued TIMESBK2605
  const initialItems = Array.from(host.querySelectorAll('[data-tax-item]'));
  assert.equal(initialItems.length, 4);
  assert.deepEqual(
    initialItems.map((el) => el.getAttribute('data-tax-item')),
    ['TIMESBK2601', 'TIMESBK2602', 'TIMESBK2604', 'TIMESBK2603'],
    'Sorted nearest deadline first: overdue (12-25) -> today (01-05) -> upcoming (01-12) -> no deadline last'
  );

  // Verify 4 bucket counters
  assert.equal(host.querySelector('[data-tax-bucket-count="unaccepted"]').textContent, '1');
  assert.equal(host.querySelector('[data-tax-bucket-count="sales_updated"]').textContent, '1');
  assert.equal(host.querySelector('[data-tax-bucket-count="processing"]').textContent, '1');
  assert.equal(host.querySelector('[data-tax-bucket-count="waiting_sales"]').textContent, '1');

  // Verify overdue, due_today, and NO fabricated deadline on TIMESBK2603
  assert.equal(host.querySelector('[data-tax-item="TIMESBK2601"] [data-tax-due-state]').getAttribute('data-tax-due-state'), 'overdue');
  assert.equal(host.querySelector('[data-tax-item="TIMESBK2602"] [data-tax-due-state]').getAttribute('data-tax-due-state'), 'due_today');
  const noDlEl = host.querySelector('[data-tax-item="TIMESBK2603"] [data-tax-due-state]');
  assert.equal(noDlEl.getAttribute('data-tax-due-state'), 'none');
  assert.equal(noDlEl.textContent, 'Chưa có hạn');

  // Click bucket "Sales đã bổ sung" -> filters immediately to TIMESBK2602
  host.querySelector('[data-tax-bucket-filter="sales_updated"]').click();
  assert.deepEqual(
    Array.from(host.querySelectorAll('[data-tax-item]')).map((el) => el.getAttribute('data-tax-item')),
    ['TIMESBK2602']
  );

  // Click "Còn mở · mọi kỳ" -> restores all 4 open items
  host.querySelector('[data-tax-bucket-filter="OPEN_ALL"]').click();
  assert.equal(host.querySelectorAll('[data-tax-item]').length, 4);

  // Branch filter VPDN -> only TIMESBK2602
  const branchSel = host.querySelector('[data-tax-branch-filter]');
  branchSel.value = 'VPDN';
  branchSel.dispatchEvent(new win.Event('change'));
  assert.deepEqual(
    Array.from(host.querySelectorAll('[data-tax-item]')).map((el) => el.getAttribute('data-tax-item')),
    ['TIMESBK2602']
  );

  // Reset branch & search by MST/company
  branchSel.value = 'ALL';
  branchSel.dispatchEvent(new win.Event('change'));
  const searchInput = host.querySelector('[data-tax-search]');
  searchInput.value = 'Ánh Dương';
  searchInput.dispatchEvent(new win.Event('input'));
  assert.deepEqual(
    Array.from(host.querySelectorAll('[data-tax-item]')).map((el) => el.getAttribute('data-tax-item')),
    ['TIMESBK2601']
  );

  cleanup();
}));

test('T33-B1 [TC03] Read-only open does NOT lock Sales; Tiếp nhận locks VAT; Trả Sales bổ sung re-opens; editable Hạn nội bộ', withDom(async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsTaxQueueView.js');
  const calls = [];

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await mod.renderOpsTaxQueueView(host, {
    doc,
    actor: ACTOR_TAX,
    client: {
      listVatQueues: async () => makeSampleQueues(),
      acceptVatInvoice: async (payload) => {
        calls.push({ fn: 'acceptVatInvoice', payload });
        return { ok: true, request: { status: 'processing', lockVersion: 2 } };
      },
      returnVatInvoice: async (payload) => {
        calls.push({ fn: 'returnVatInvoice', payload });
        return { ok: true, request: { status: 'returned', lockVersion: 3 } };
      },
      updateVatInternalDeadline: async (payload) => {
        calls.push({ fn: 'updateVatInternalDeadline', payload });
        return { ok: true, request: { internalDeadline: payload.internalDeadline, lockVersion: 4 } };
      }
    }
  }, { todayIso: '2027-01-05' });

  // Open detail of TIMESBK2601 -> MUST NOT call any mutating API!
  host.querySelector('[data-tax-item-toggle="TIMESBK2601"]').click();
  assert.equal(calls.length, 0, 'Opening detail must NOT lock Sales or invoke mutations');

  const panel = host.querySelector('[data-tax-detail-panel="TIMESBK2601"]');
  assert.ok(panel, 'Detail panel should render inline');
  assert.ok(panel.querySelector('.ops-tax-detail-2col'), 'Detail panel must use 2-column grid');
  assert.ok(panel.querySelector('[data-tax-col="invoice-info"]').textContent.includes('Thông tin xuất hóa đơn'));
  assert.ok(panel.querySelector('[data-tax-col="amount-reconcile"]').textContent.includes('Đối chiếu số tiền'));
  assert.equal(panel.querySelector('[data-tax-lock-state]').getAttribute('data-tax-lock-state'), 'unlocked');

  // Verify 0 restricted financial fields rendered in DOM
  assert.ok(!panel.textContent.includes('8.888.888'), 'Must never render totalNet');
  assert.ok(!panel.textContent.includes('3.111.112'), 'Must never render orderProfit');
  assert.ok(!panel.textContent.includes('4.444.444'), 'Must never render supplierPaid');
  assert.equal(FORBIDDEN_TAX_DOM_RE.test(panel.innerHTML), false, 'Detail DOM must not contain forbidden financial keys');

  // Edit Hạn nội bộ -> calls updateVatInternalDeadline
  const dlInput = panel.querySelector('[data-tax-deadline-input="TIMESBK2601"]');
  assert.equal(dlInput.value, '2026-12-25', 'Defaults to checkOut');
  dlInput.value = '2027-01-08';
  dlInput.dispatchEvent(new win.Event('change'));
  panel.querySelector('[data-tax-deadline-save="TIMESBK2601"]').click();
  await tick();
  assert.equal(calls.filter((c) => c.fn === 'updateVatInternalDeadline').length, 1);
  assert.equal(calls[0].payload.internalDeadline, '2027-01-08');

  // Click Tiếp nhận -> locks VAT request only
  host.querySelector('[data-tax-action="accept"][data-order-code="TIMESBK2601"]').click();
  await tick();
  assert.equal(calls.filter((c) => c.fn === 'acceptVatInvoice').length, 1);
  assert.equal(host.querySelector('[data-tax-detail-panel="TIMESBK2601"] [data-tax-lock-state]').getAttribute('data-tax-lock-state'), 'locked');

  // Click Trả Sales bổ sung -> enter reason -> calls returnVatInvoice & unlocks
  host.querySelector('[data-tax-action="return-toggle"][data-order-code="TIMESBK2601"]').click();
  const reasonTa = host.querySelector('[data-tax-return-reason="TIMESBK2601"]');
  reasonTa.value = 'Thiếu email nhận hóa đơn mới';
  reasonTa.dispatchEvent(new win.Event('input'));
  host.querySelector('[data-tax-action="return-submit"][data-order-code="TIMESBK2601"]').click();
  await tick();
  const retCall = calls.find((c) => c.fn === 'returnVatInvoice');
  assert.ok(retCall);
  assert.equal(retCall.payload.reason, 'Thiếu email nhận hóa đơn mới');
  assert.equal(host.querySelector('[data-tax-detail-panel="TIMESBK2601"] [data-tax-lock-state]').getAttribute('data-tax-lock-state'), 'unlocked');

  cleanup();
}));

test('T33-B1 [TC04] Diff reason check + Nhắc Sales (web bell) + Export Excel (ONLY VAT-requested orders)', withDom(async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsTaxQueueView.js');
  const calls = [];

  // Mock URL.createObjectURL & anchor click for download verification
  let downloadedBlob = null;
  win.URL.createObjectURL = (blob) => {
    downloadedBlob = blob;
    return 'blob:mock-vat-export';
  };
  win.URL.revokeObjectURL = () => {};

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await mod.renderOpsTaxQueueView(host, {
    doc,
    actor: ACTOR_TAX,
    client: {
      listVatQueues: async () => makeSampleQueues(),
      checkVatDiffReason: async (payload) => {
        calls.push({ fn: 'checkVatDiffReason', payload });
        return { ok: true, request: { diffReasonChecked: payload.checked, diffReasonNote: payload.note, lockVersion: 2 } };
      },
      remindVatSales: async (payload) => {
        calls.push({ fn: 'remindVatSales', payload });
        return { ok: true };
      },
      exportVatRequests1Tab: async (filters) => {
        calls.push({ fn: 'exportVatRequests1Tab', filters });
        return {
          ok: true,
          fileName: 'YeuCauVAT_TimesTravel_Test.xlsx',
          periodLabel: 'Mọi kỳ',
          rows: [
            { orderCode: 'TIMESBK2601', hasVatRequest: true, vatRequestLabel: 'Có', totalReceivable: 12000000, requestedInvoiceAmount: 10000000, vatStatusLabel: 'Chờ tiếp nhận' },
            { orderCode: 'TIMESBK2699', hasVatRequest: false, vatRequestLabel: 'Không', totalReceivable: 4200000, requestedInvoiceAmount: null, vatStatusLabel: 'Chưa yêu cầu' }
          ]
        };
      }
    }
  }, { todayIso: '2027-01-05' });

  // Open TIMESBK2601 (has -2,000,000đ diff)
  host.querySelector('[data-tax-item-toggle="TIMESBK2601"]').click();
  const diffBox = host.querySelector('[data-tax-diff-box="TIMESBK2601"]');
  assert.ok(diffBox.textContent.includes('không mặc định là lỗi'), 'Diff block must frame difference neutrally');

  // Toggle Kiểm tra lý do -> fill note + tick checkbox -> save
  host.querySelector('[data-tax-diff-toggle="TIMESBK2601"]').click();
  const noteTa = host.querySelector('[data-tax-diff-note="TIMESBK2601"]');
  noteTa.value = 'Khách chỉ xuất VAT phần phòng, phần vé lẻ không lấy HĐ';
  noteTa.dispatchEvent(new win.Event('input'));
  const chk = host.querySelector('[data-tax-diff-checked="TIMESBK2601"]');
  chk.checked = true;
  chk.dispatchEvent(new win.Event('change'));
  host.querySelector('[data-tax-diff-save="TIMESBK2601"]').click();
  await tick();

  const diffCall = calls.find((c) => c.fn === 'checkVatDiffReason');
  assert.ok(diffCall);
  assert.equal(diffCall.payload.checked, true);
  assert.equal(diffCall.payload.note, 'Khách chỉ xuất VAT phần phòng, phần vé lẻ không lấy HĐ');
  assert.ok(host.querySelector('[data-tax-diff-box="TIMESBK2601"]').classList.contains('is-checked'));

  // Click Nhắc Sales -> web bell only
  host.querySelector('[data-tax-action="remind-sales"][data-order-code="TIMESBK2601"]').click();
  await tick();
  assert.equal(calls.filter((c) => c.fn === 'remindVatSales').length, 1);

  // Click Export Excel -> calls exportVatRequests1Tab with onlyVatRequested: true & produces valid ZIP (.xlsx PK\x03\x04)
  host.querySelector('[data-tax-export-vat-requests]').click();
  await tick();
  const expCall = calls.find((c) => c.fn === 'exportVatRequests1Tab');
  assert.ok(expCall);
  assert.equal(expCall.filters.onlyVatRequested, true);
  assert.ok(downloadedBlob, 'Should trigger .xlsx Blob download');
  const ab = await downloadedBlob.arrayBuffer();
  const bytes = new Uint8Array(ab);
  assert.equal(bytes[0], 0x50); // P
  assert.equal(bytes[1], 0x4B); // K
  const textContent = new TextDecoder('utf-8').decode(bytes);
  assert.ok(textContent.includes('TIMESBK2601'), 'Exported xlsx must include VAT-requested order');
  assert.ok(!textContent.includes('TIMESBK2699'), 'Exported xlsx must exclude non-VAT-requested order');

  cleanup();
}));

test('T33-B1 [TC05] Single 1-click "Xác nhận đã xuất VAT": anti-double-click, no invoiceNo/PDF, red badge & retail support', withDom(async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsTaxQueueView.js');
  const confirmCalls = [];
  let resolveFirst;

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await mod.renderOpsTaxQueueView(host, {
    doc,
    actor: ACTOR_TAX,
    client: {
      listVatQueues: async () => makeSampleQueues(),
      confirmVatIssued: (payload) => {
        confirmCalls.push(payload);
        if (payload.orderCode === 'TIMESBK2601') {
          return new Promise((resolve) => {
            resolveFirst = () => resolve({ ok: true, request: { status: 'issued', vatConfirmedAt: '2027-01-05T10:00:00Z', lockVersion: 2 } });
          });
        }
        return Promise.resolve({
          ok: true,
          request: {
            orderCode: payload.orderCode,
            requestedBySales: false,
            status: 'issued',
            vatConfirmedAt: '2027-01-05T10:05:00Z'
          }
        });
      }
    }
  }, { todayIso: '2027-01-05' });

  // Expand TIMESBK2601 — verify requested badge is green (#17483E class)
  host.querySelector('[data-tax-item-toggle="TIMESBK2601"]').click();
  const badgeBefore = host.querySelector('[data-tax-item="TIMESBK2601"] .ops-vat-badge');
  assert.ok(badgeBefore.classList.contains('ops-vat-badge--requested'));

  // Verify NO mandatory manual invoiceNumber / PDF inputs exist in detail panel
  const detailPanel = host.querySelector('[data-tax-detail-panel="TIMESBK2601"]');
  assert.equal(detailPanel.querySelector('input[type="file"]'), null, 'Must NOT ask for PDF upload');

  // Rapid double-click on single "Xác nhận đã xuất VAT" button -> strictly 1 API call!
  const confirmBtn = detailPanel.querySelector('[data-tax-action="confirm-issued"]');
  assert.ok(confirmBtn.classList.contains('ops-tax-confirm-issued-btn'));
  assert.ok(confirmBtn.textContent.includes('Xác nhận đã xuất VAT'));
  confirmBtn.click();
  const btnWhileBusy = host.querySelector('[data-tax-action="confirm-issued"]');
  if (btnWhileBusy) btnWhileBusy.click();
  assert.equal(confirmCalls.length, 1, 'Anti-double-click guard must fire confirmVatIssued strictly once');

  resolveFirst();
  await tick();

  // Switch to Đã xuất tab to verify TIMESBK2601 badge turned red (.ops-vat-badge--issued)
  host.querySelector('[data-tax-bucket-filter="issued"]').click();
  const badgeAfter = host.querySelector('[data-tax-item="TIMESBK2601"] .ops-vat-badge');
  assert.ok(badgeAfter.classList.contains('ops-vat-badge--issued'), 'Issued VAT badge must turn red immediately without invoiceNumber');

  // Retail order without Sales request (TIMESBK2699) via 1-click retail confirm
  host.querySelector('[data-tax-retail-toggle]').click();
  const retailInput = host.querySelector('[data-tax-retail-order-input]');
  retailInput.value = 'TIMESBK2699';
  retailInput.dispatchEvent(new win.Event('input'));
  host.querySelector('[data-tax-retail-confirm-btn]').click();
  await tick();

  assert.equal(confirmCalls.length, 2);
  assert.equal(confirmCalls[1].orderCode, 'TIMESBK2699');
  const retailIssuedBadge = host.querySelector('[data-tax-item="TIMESBK2699"] .ops-vat-badge');
  assert.ok(retailIssuedBadge.classList.contains('ops-vat-badge--issued'));

  cleanup();
}));

test('T33-B1 [TC06] Tab 2 (HĐ đầu ra) & Tab 3 (HĐ đầu vào) CRUD matching 4-tab Excel columns & 0 forbidden fields', withDom(async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsTaxQueueView.js');
  const calls = [];

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await mod.renderOpsTaxQueueView(host, {
    doc,
    actor: ACTOR_TAX,
    client: {
      listVatQueues: async () => makeSampleQueues(),
      listTaxOutputInvoices: async () => ({
        ok: true,
        items: [
          {
            requestId: 'VAT-TIMESBK2605',
            orderCode: 'TIMESBK2605',
            branchName: 'Hà Nội',
            invoiceNumber: '00000123',
            issuedDate: '2027-01-02',
            buyerName: 'Công ty Đã Xuất',
            taxCode: '0100109106',
            description: 'Dịch vụ lưu trú',
            amountBeforeVat: 10000000,
            vatRate: 0.08,
            vatAmount: 800000,
            totalAmount: 10800000,
            statusLabel: 'Đã xuất',
            totalNet: 7777777
          }
        ]
      }),
      upsertTaxOutputInvoice: async (payload) => {
        calls.push({ fn: 'upsertTaxOutputInvoice', payload });
        return { ok: true, invoice: { ...payload, requestId: 'VAT-' + payload.orderCode, statusLabel: 'Đã xuất' } };
      },
      listTaxInputInvoices: async () => ({
        ok: true,
        items: [
          {
            inputInvoiceId: 'TIN-1',
            orderCode: 'TIMESBK2605',
            branchName: 'Hà Nội',
            supplierName: 'Resort A',
            invoiceNumber: '00009999',
            invoiceDate: '2027-01-03',
            supplierTaxCode: '0100109106',
            description: 'Phòng khách sạn',
            amountBeforeVat: 5000000,
            vatRate: 0.08,
            vatAmount: 400000,
            totalAmount: 5400000,
            docStatus: 'received',
            note: 'Đủ bản gốc',
            netCost: 4500000
          }
        ]
      }),
      upsertTaxInputInvoice: async (payload) => {
        calls.push({ fn: 'upsertTaxInputInvoice', payload });
        return { ok: true, invoice: { ...payload, inputInvoiceId: 'TIN-2' } };
      },
      deleteTaxInputInvoice: async (payload) => {
        calls.push({ fn: 'deleteTaxInputInvoice', payload });
        return { ok: true };
      }
    }
  }, { todayIso: '2027-01-05' });

  // Switch to Tab 2: HĐ đầu ra
  host.querySelector('[data-tax-subtab="output"]').click();
  await tick();
  const outTable = host.querySelector('[data-tax-output-table]');
  assert.ok(outTable);
  assert.ok(outTable.textContent.includes('00000123'));
  assert.ok(!outTable.textContent.includes('7.777.777'), 'Must never render totalNet in output table');

  // Add output invoice
  host.querySelector('[data-tax-output-add]').click();
  const setOut = (name, val) => {
    const el = host.querySelector(`[data-output-field="${name}"]`);
    el.value = val;
    el.dispatchEvent(new win.Event(el.tagName === 'SELECT' ? 'change' : 'input'));
  };
  setOut('orderCode', 'TIMESBK2610');
  setOut('invoiceNumber', '00000456');
  setOut('buyerName', 'Công ty B');
  setOut('taxCode', '0100109106');
  setOut('amountBeforeVat', '20.000.000');
  setOut('vatRate', '0.08');
  host.querySelector('[data-tax-output-form]').dispatchEvent(new win.Event('submit', { cancelable: true }));
  await tick();
  const outSave = calls.find((c) => c.fn === 'upsertTaxOutputInvoice');
  assert.ok(outSave);
  assert.equal(outSave.payload.amountBeforeVat, 20000000);
  assert.equal(outSave.payload.vatAmount, 1600000);
  assert.equal(outSave.payload.totalAmount, 21600000);

  // Switch to Tab 3: HĐ đầu vào
  host.querySelector('[data-tax-subtab="input"]').click();
  await tick();
  const inTable = host.querySelector('[data-tax-input-table]');
  assert.ok(inTable);
  assert.ok(inTable.textContent.includes('Resort A'));
  assert.ok(inTable.textContent.includes('Đã nhận'));
  assert.ok(!inTable.textContent.includes('4.500.000'), 'Must never render netCost in input table');

  // Add a 2nd input invoice for the same order (0..N support, status Thiếu chứng từ)
  host.querySelector('[data-tax-input-add]').click();
  const setIn = (name, val) => {
    const el = host.querySelector(`[data-input-field="${name}"]`);
    el.value = val;
    el.dispatchEvent(new win.Event(el.tagName === 'SELECT' ? 'change' : 'input'));
  };
  setIn('orderCode', 'TIMESBK2605');
  setIn('supplierName', 'Nhà hàng B');
  setIn('docStatus', 'missing');
  host.querySelector('[data-tax-input-form]').dispatchEvent(new win.Event('submit', { cancelable: true }));
  await tick();
  const inSave = calls.find((c) => c.fn === 'upsertTaxInputInvoice');
  assert.ok(inSave);
  assert.equal(inSave.payload.docStatus, 'missing');
  assert.equal(inSave.payload.amountBeforeVat, null, 'Missing invoice must NOT fabricate 0');

  // Delete TIN-1 (2-step inline confirm)
  host.querySelector('[data-tax-input-delete="TIN-1"]').click();
  host.querySelector('[data-tax-input-delete-confirm="TIN-1"]').click();
  await tick();
  assert.equal(calls.filter((c) => c.fn === 'deleteTaxInputInvoice').length, 1);

  cleanup();
}));

test('T33-B1 [TC07] CSS contract coverage, #tt-ops-root scoping, Mobile viewport, 0 Emoji, 0 CDN, 0 hardcoded staff IDs', async () => {
  const shared = await importEsm('src', 'utils', 'OpsVatShared.js');
  const cssSrc = read('assets/ops-tax-vat.css');
  const viewSrc = read('src/views/ops/OpsTaxQueueView.js');

  // Every class in OPS_TAX_CSS_CLASSES must exist in assets/ops-tax-vat.css
  for (const [key, cls] of Object.entries(shared.OPS_TAX_CSS_CLASSES)) {
    assert.ok(
      cssSrc.includes(`.${cls}`),
      `assets/ops-tax-vat.css must define class .${cls} (${key})`
    );
  }

  // Quiet Luxury palette & badge color specs
  assert.ok(cssSrc.includes('#17483E'), 'Must use Quiet Luxury emerald #17483E');
  assert.ok(cssSrc.includes('#F4F8F5'), 'Must use Quiet Luxury surface/zebra #F4F8F5');
  assert.ok(cssSrc.includes('#E8F3EE'), 'Must use Quiet Luxury soft tint #E8F3EE');
  assert.ok(cssSrc.includes('#DC2626'), 'Must define red issued VAT badge #DC2626');
  assert.ok(cssSrc.includes('@media (max-width: 768px)'), 'Must define mobile responsive rules');

  // Strict #tt-ops-root scoping (0 bare global selectors leaking into CTV portal)
  const strippedCss = cssSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@media[^{]*\{/g, '');
  const selectorLines = strippedCss
    .split('}')
    .map((block) => block.split('{')[0].trim())
    .filter((sel) => sel && !sel.startsWith('@'));
  for (const selGroup of selectorLines) {
    for (const sel of selGroup.split(',').map((s) => s.trim()).filter(Boolean)) {
      assert.ok(
        sel.startsWith('#tt-ops-root'),
        `Selector "${sel}" must be strictly scoped under #tt-ops-root to prevent CTV leakage`
      );
    }
  }

  // Hygiene gates: 0 Emoji Unicode, 0 External CDN, 0 hardcoded staff IDs
  assert.equal(STRICT_EMOJI_RE.test(viewSrc), false, 'OpsTaxQueueView.js must have 0 Unicode Emoji');
  assert.equal(STRICT_EMOJI_RE.test(cssSrc), false, 'ops-tax-vat.css must have 0 Unicode Emoji');
  assert.equal(CDN_RE.test(viewSrc), false, 'OpsTaxQueueView.js must have 0 external CDN URLs');
  assert.equal(CDN_RE.test(cssSrc), false, 'ops-tax-vat.css must have 0 external CDN URLs');
  assert.equal(HARDCODED_STAFF_ID_RE.test(viewSrc), false, 'OpsTaxQueueView.js must have 0 hardcoded staff IDs');
  assert.equal(HARDCODED_STAFF_ID_RE.test(cssSrc), false, 'ops-tax-vat.css must have 0 hardcoded staff IDs');
});

test('T33-B1 [TC08] Mobile 375px inline expansion + unified 4 counters + read-only persona lock', withDom(async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsTaxQueueView.js');
  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await mod.renderOpsTaxQueueView(host, {
    doc,
    actor: { ...ACTOR_TAX, isPersonaReadOnly: true },
    client: {
      listVatQueues: async () => makeSampleQueues()
    }
  }, { todayIso: '2027-01-05' });

  // Unified 4 open counters exist on Mobile 375px identically to Desktop
  const bucketCards = host.querySelectorAll('.ops-tax-queue-4 [data-tax-bucket-filter]');
  assert.equal(bucketCards.length, 4);

  // Tap card TIMESBK2602 -> expands inline directly inside the card
  const card = host.querySelector('[data-tax-item="TIMESBK2602"]');
  card.querySelector('[data-tax-item-toggle="TIMESBK2602"]').click();
  const expandedCard = host.querySelector('[data-tax-item="TIMESBK2602"]');
  const inlinePanel = expandedCard.querySelector('[data-tax-detail-panel="TIMESBK2602"]');
  assert.ok(inlinePanel, 'Detail panel must expand directly inline inside mobile card');

  // Read-only persona must disable all mutating buttons
  assert.equal(inlinePanel.querySelector('[data-tax-action="confirm-issued"]').disabled, true);
  assert.equal(inlinePanel.querySelector('[data-tax-action="accept"]').disabled, true);
  assert.equal(inlinePanel.querySelector('[data-tax-deadline-save="TIMESBK2602"]').disabled, true);

  cleanup();
}, 375));
