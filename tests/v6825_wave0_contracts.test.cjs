'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

test('v6.8.25 Wave 0 [1/2]: OpsXlsxBuilder Kieu Giang 23 cols A-W, Row 1 SUM formulas only (0 NET banner), Sales hides actualPaid', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'utils', 'OpsXlsxBuilder.js')).href);
  assert.equal(mod.KIEU_GIANG_23_COLUMNS.length, 23);
  assert.equal(mod.KIEU_GIANG_23_COLUMNS[1].key, 'orderCode');
  assert.equal(mod.KIEU_GIANG_23_COLUMNS[20].key, 'creatorName');
  assert.equal(mod.KIEU_GIANG_23_COLUMNS[22].key, 'operatorName');

  const rows = [
    {
      stt: 1,
      orderCode: 'TIMESBK0726',
      bookingDate: '2027-01-05',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      guestRepName: 'Nguyen Van A',
      guestPhone: '0912345678',
      totalReceivable: 8000000,
      actualReceived: 8000000,
      remainingReceivable: 0,
      totalNet: 6500000,
      actualPaid: '',
      remainingPayable: '',
      orderProfit: 1500000,
      creatorName: 'Kieu Giang',
      operatorName: ''
    }
  ];
  const summaryTopRow = mod.buildKieuGiang23SummaryRow(rows, { hideActualPaid: true });
  assert.equal(summaryTopRow.totalReceivable.formula, 'SUM(N3:N3)');
  assert.equal(summaryTopRow.actualPaid, '');
  assert.equal(JSON.stringify(summaryTopRow).includes('Chờ NET'), false);

  const bytes = mod.buildOpsWorkbookXlsx({
    sheets: [{ name: 'T01 EXPORT 2027', columns: mod.KIEU_GIANG_23_COLUMNS, rows, summaryTopRow }],
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: true
  });
  const txt = Buffer.from(bytes).toString('utf8');
  assert.ok(txt.includes('<f>SUM(N3:N3)</f>'), 'Row 1 must carry real Excel SUM formula');
  assert.ok(txt.includes('0912345678'), 'Leading zero phone preserved as inlineStr');
});

test('v6.8.25 Wave 0 [2/2]: opsFirestore blocks writing to forbidden Kieu Giang/template sheet IDs & resolves Sales export root folder', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'functions', '_lib', 'opsFirestore.js')).href);
  assert.throws(() => mod.assertNotForbiddenTemplateSheet('1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc'), /FORBIDDEN_TEMPLATE_SHEET_WRITE/);
  assert.throws(() => mod.assertNotForbiddenTemplateSheet('1Va-ROpyY1vH_UizSIiF3dku5yeMfdjwllgJ4Sd93JEI'), /FORBIDDEN_TEMPLATE_SHEET_WRITE/);
  assert.equal(mod.assertNotForbiddenTemplateSheet('safe_sheet_id'), 'safe_sheet_id');
  assert.equal(mod.resolveSalesExportRootFolderId({ OPS_SALES_EXPORT_ROOT_FOLDER_ID: 'folder_sales_root' }, {}), 'folder_sales_root');
});
