'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

test('v6.8.23 Wave 0 [1/3]: DateRangePicker allowSameDay supports from=to, Clear commits empty, Cancel restores, hotel stay mode untouched', async () => {
  const { Window } = require(path.join(ROOT, '_work', 'tools', 'node_modules', 'happy-dom'));
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'utils', 'DateRangePicker.js')).href);

  // 1. Hotel stay default mode still forbids from === to
  assert.equal(mod.formatCompactRangeLabel('2026-12-22', '2026-12-22'), 'Chọn ngày nhận – trả phòng');
  assert.equal(mod.formatCompactRangeLabel('2026-12-22', '2026-12-24'), '22/12 → 24/12 · 2 đêm');

  // 2. allowSameDay mode renders single-day compactly and range cleanly
  assert.equal(mod.formatCompactRangeLabel('', '', { allowSameDay: true }), 'Chọn khoảng ngày');
  assert.equal(mod.formatCompactRangeLabel('2026-12-22', '2026-12-22', { allowSameDay: true }), '22/12/2026');
  assert.equal(mod.formatCompactRangeLabel('2026-12-22', '2026-12-25', { allowSameDay: true }), '22/12/2026 → 25/12/2026');

  // 3. DOM interaction: tap same day twice commits from === to; Cancel restores prior; Clear commits empty
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const changes = [];
  const picker = mod.mountDateRangePicker(host, {
    doc,
    allowSameDay: true,
    placeholder: 'Khoảng ngày đặt',
    fromDate: '2026-12-01',
    toDate: '2026-12-10',
    onChange: (r) => changes.push(r)
  });

  assert.deepEqual(picker.getRange(), { fromDate: '2026-12-01', toDate: '2026-12-10', nights: 9 });
  assert.equal(picker.el.getAttribute('data-tt-drp'), 'filter-range');

  // Open & tap 2026-12-15 twice -> single day from=to
  picker.open();
  const d15 = picker.el.querySelector('button[data-date="2026-12-15"]');
  assert.ok(d15, 'day 15 button should exist');
  d15.click();
  const d15Second = picker.el.querySelector('button[data-date="2026-12-15"]');
  d15Second.click();
  assert.deepEqual(picker.getRange(), { fromDate: '2026-12-15', toDate: '2026-12-15', nights: 0 });
  assert.equal(picker.el.querySelector('.tt-drp-label').textContent, '15/12/2026');

  // Open, tap 2026-12-18 once, then click Cancel -> restores 2026-12-15..2026-12-15
  const countBeforeCancel = changes.length;
  picker.open();
  picker.el.querySelector('button[data-date="2026-12-18"]').click();
  picker.el.querySelector('.tt-drp-cancel').click();
  assert.deepEqual(picker.getRange(), { fromDate: '2026-12-15', toDate: '2026-12-15', nights: 0 });
  assert.equal(changes.length, countBeforeCancel);

  // Open & click Clear -> clears ONLY this picker & commits empty range
  picker.open();
  picker.el.querySelector('.tt-drp-clear').click();
  assert.deepEqual(picker.getRange(), { fromDate: '', toDate: '', nights: 0 });
  assert.equal(picker.el.querySelector('.tt-drp-label').textContent, 'Khoảng ngày đặt');
  assert.equal(changes.length, countBeforeCancel + 1);
  picker.destroy();
  win.close();
});

test('v6.8.23 Wave 0 [2/3]: Founder 2 Kill-Switches & Live All-Sales Policy contracts', async () => {
  const fin = await import(pathToFileURL(path.join(ROOT, 'functions', '_lib', 'opsFinanceSchema.js')).href);

  assert.deepEqual(fin.assertFinanceWriteAllowed({}), { ok: true });
  assert.deepEqual(fin.assertRealEmailSendAllowed({}), { ok: true });

  const blockedFin = fin.assertFinanceWriteAllowed({ killSwitchFinanceWrite: true });
  assert.equal(blockedFin.ok, false);
  assert.equal(blockedFin.status, 423);
  assert.equal(blockedFin.error, 'FOUNDER_KILL_SWITCH_FINANCE_WRITE');

  const blockedMail = fin.assertRealEmailSendAllowed({ killSwitchRealEmailSend: true });
  assert.equal(blockedMail.ok, false);
  assert.equal(blockedMail.status, 423);
  assert.equal(blockedMail.error, 'FOUNDER_KILL_SWITCH_REAL_EMAIL');

  const livePolicy = fin.evaluateLiveAccessPolicy({ activeDataEnv: 'live', killSwitchFinanceWrite: true });
  assert.equal(livePolicy.activeDataEnv, 'live');
  assert.equal(livePolicy.allAuthorizedSalesAllowed, true);
  assert.equal(livePolicy.accountantOnlyVoucherApproval, true);
  assert.equal(livePolicy.founderReadOnlyOnVouchers, true);
  assert.equal(livePolicy.salesHiddenFromActualPaid, true);
  assert.equal(livePolicy.vatIncludedInSalePrice, true);
  assert.equal(livePolicy.separateCommissionToggleRemoved, true);
  assert.equal(livePolicy.killSwitches.killSwitchFinanceWrite, true);
  assert.equal(livePolicy.killSwitches.killSwitchRealEmailSend, false);
});

test('v6.8.23 Wave 0 [3/3]: Contract L1 Reconcile Idempotency Key & Pending Receipt decision rules', async () => {
  const fin = await import(pathToFileURL(path.join(ROOT, 'functions', '_lib', 'opsFinanceSchema.js')).href);

  const k1 = await fin.computeReconcileIdempotencyKeyAsync({
    bankAccountKey: 'mb-9999',
    txRefNormalized: ' FT 26356 001 ',
    txDateIso: '2026-12-22T09:10:00Z',
    amountVnd: 4500000
  });
  const k2 = await fin.computeReconcileIdempotencyKeyAsync({
    bankAccountKey: 'MB-9999',
    txRefNormalized: 'ft26356001',
    txDateIso: '2026-12-22',
    amountVnd: 4500000
  });
  assert.equal(k1, k2);
  assert.match(k1, /^rec_[0-9a-f]{32}$/);

  // Reopen existing voucher instead of duplicating
  const reopen = fin.evaluatePendingReceiptAction({
    order: { orderCode: 'TIMESBK0726', totalReceivable: 5000000, actualReceived: 0 },
    amountVnd: 5000000,
    existingVoucher: { id: 'v1', voucherNo: 'PT2026-0001', status: 'confirmed' }
  });
  assert.equal(reopen.action, 'REOPEN_EXISTING');
  assert.equal(reopen.voucherNo, 'PT2026-0001');

  // Overpaid / mismatch -> HOLD_PENDING
  const hold = fin.evaluatePendingReceiptAction({
    order: { orderCode: 'TIMESBK0726', totalReceivable: 5000000, actualReceived: 2000000 },
    amountVnd: 4000000
  });
  assert.equal(hold.action, 'HOLD_PENDING');
  assert.equal(hold.reason, 'OVERPAID_OR_MISMATCH');

  // Exact / partial match -> ISSUE_RECEIPT
  const okPartial = fin.evaluatePendingReceiptAction({
    order: { orderCode: 'TIMESBK0726', totalReceivable: 5000000, actualReceived: 2000000 },
    amountVnd: 1500000
  });
  assert.equal(okPartial.action, 'ISSUE_RECEIPT');
  assert.equal(okPartial.status, 'PARTIAL');
  assert.equal(okPartial.remainingAfter, 1500000);
});
