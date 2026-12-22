'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const GMAIL_WATCHER_PATH = path.join(ROOT, '_work', 'RC6', 'SOURCE-PRIVATE', 'gas', 'GmailDealWatcher.gs');
const SHEET4_PATH = path.join(ROOT, '_work', 'RC6', 'SOURCE-PRIVATE', 'gas', 'Sheet4-QuyOm-Standalone.gs');

function loadGasFile(filePath, extraGlobals) {
  const code = fs.readFileSync(filePath, 'utf8');
  // Verify 100% valid JS syntax via vm.Script
  const script = new vm.Script(code, { filename: path.basename(filePath) });
  const sandbox = Object.assign(
    {
      console,
      Date,
      Math,
      JSON,
      RegExp,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Set,
      Map,
      Error
    },
    extraGlobals || {}
  );
  const ctx = vm.createContext(sandbox);
  script.runInContext(ctx);
  return { code, ctx };
}

function makeMockProps(map) {
  const store = Object.assign({}, map || {});
  return {
    getProperty(k) {
      return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null;
    },
    setProperty(k, v) {
      store[k] = String(v);
    }
  };
}

function makeMockSpreadsheet() {
  const sheets = new Map();
  function createSheet(name) {
    const rows = [];
    const sheet = {
      getName: () => name,
      isSheetHidden: () => false,
      getLastRow: () => rows.length,
      getLastColumn: () => (rows.length ? rows[0].length : 0),
      getRange(r, c, numRows, numCols) {
        return {
          setValues(vals) {
            for (let i = 0; i < vals.length; i++) {
              const rowIdx = r - 1 + i;
              if (!rows[rowIdx]) rows[rowIdx] = [];
              for (let j = 0; j < vals[i].length; j++) {
                rows[rowIdx][c - 1 + j] = vals[i][j];
              }
            }
          },
          getValues() {
            const out = [];
            for (let i = 0; i < numRows; i++) {
              const src = rows[r - 1 + i] || [];
              const slice = [];
              for (let j = 0; j < numCols; j++) {
                slice.push(src[c - 1 + j] !== undefined ? src[c - 1 + j] : '');
              }
              out.push(slice);
            }
            return out;
          }
        };
      },
      appendRow(arr) {
        rows.push(arr.slice());
      },
      _rows: rows
    };
    sheets.set(name, sheet);
    return sheet;
  }

  return {
    getSheetByName(name) {
      return sheets.get(name) || null;
    },
    insertSheet(name) {
      return createSheet(name);
    },
    getSheets() {
      return Array.from(sheets.values());
    }
  };
}

test('1. Syntax (vm.Script), Luat #9 header v6.8.25, and Zero Emoji in both GAS files', () => {
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const [filePath, expectedFile] of [
    [GMAIL_WATCHER_PATH, 'GmailDealWatcher.gs'],
    [SHEET4_PATH, 'Sheet4-QuyOm-Standalone.gs']
  ]) {
    const { code, ctx } = loadGasFile(filePath, {
      PropertiesService: { getScriptProperties: () => makeMockProps({}) }
    });
    const top10 = code.split(/\r?\n/).slice(0, 10).join('\n');
    assert.match(top10, /@project\s+TimesTravelCTV/, expectedFile + ' missing @project');
    assert.match(top10, /@version\s+v6\.8\.25/, expectedFile + ' missing @version v6.8.25');
    assert.match(top10, /@updatedAt\s+2026-12-22/, expectedFile + ' missing @updatedAt 2026-12-22');
    assert.match(top10, new RegExp('@file\\s+' + expectedFile.replace('.', '\\.')), expectedFile + ' missing @file');
    assert.match(top10, /@changelog\s+v6\.8\.25/, expectedFile + ' missing @changelog');
    assert.match(top10, /const\s+GAS_SCRIPT_VERSION\s*=\s*'v6\.8\.25';/, expectedFile + ' missing GAS_SCRIPT_VERSION');
    assert.equal(vm.runInContext('GAS_SCRIPT_VERSION', ctx), 'v6.8.25');
    assert.equal(emojiRx.test(code), false, expectedFile + ' must have Zero Emoji');
  }
});

test('2. detectQuyOmKeywords_ matches all 4 whole phrases (case/diacritic/space insensitive) and rejects partial words', () => {
  const { ctx } = loadGasFile(GMAIL_WATCHER_PATH);
  const detect = ctx.detectQuyOmKeywords_;

  const positiveCases = [
    ['[QUỸ ÔM] Marriott Non Nuoc 30/4', '', 'QUỸ ÔM', 'subject'],
    ['Dat phong', 'Anh check giup em   quy   om  nhe', 'QUỸ ÔM', 'body'],
    ['Bao gia QUỸ LOCK He 2026', '', 'QUỸ LOCK', 'subject'],
    ['Check phong', 'Don nay lay tu quy  lock ngay 2/9', 'QUỸ LOCK', 'body'],
    ['LOCK QUỸ Da Nang', '', 'LOCK QUỸ', 'subject'],
    ['Cap nhat', 'Em xin lock   quy 5 phong Deluxe', 'LOCK QUỸ', 'body'],
    ['ÔM QUỸ Phu Quoc', '', 'ÔM QUỸ', 'subject'],
    ['Thong bao', 'Team dang om   quy cho doan 20 khach', 'ÔM QUỸ', 'body']
  ];

  for (const [subj, body, expectedKw, expectedSrc] of positiveCases) {
    const res = detect(subj, body);
    assert.equal(res.matched, true, 'Expected match for: ' + subj + ' | ' + body);
    assert.equal(res.matchedKeyword, expectedKw);
    assert.equal(res.source, expectedSrc);
    assert.equal(res.autoConfirmRoom, false);
    assert.equal(res.autoDeductInventory, false);
  }

  const negativeCases = [
    ['Bao gia quy phong le tet', 'Chao anh chi, gui bang gia phong mua he'],
    ['Check quyom', 'Khong co khoang trang thi quyom khong khop'],
    ['Test', 'Tu ghep cat nua: xquy om, quy omy, quy lockup, lock quyen, om quyet']
  ];

  for (const [subj, body] of negativeCases) {
    const res = detect(subj, body);
    assert.equal(res.matched, false, 'Expected NO match for: ' + subj + ' | ' + body);
    assert.equal(res.matchedKeyword, '');
    assert.equal(res.source, '');
    assert.equal(res.autoConfirmRoom, false);
    assert.equal(res.autoDeductInventory, false);
  }
});

test('3. stripQuotedAndForwardedMailBody_ ignores quotes, signatures, and forwarded blocks', () => {
  const { ctx } = loadGasFile(GMAIL_WATCHER_PATH);
  const detect = ctx.detectQuyOmKeywords_;
  const strip = ctx.stripQuotedAndForwardedMailBody_;

  const quotedEn = [
    'Em gui lai thong tin khach hang binh thuong nhe.',
    '',
    'On Mon, Dec 21, 2026 at 10:00 AM Sales <sales@timestravel.vn> wrote:',
    '> Nho anh check QUY OM 30/4 nhe'
  ].join('\n');
  assert.equal(strip(quotedEn), 'Em gui lai thong tin khach hang binh thuong nhe.');
  assert.equal(detect('Re: Booking', quotedEn).matched, false);

  const quotedVi = [
    'Da nhan du thong tin khach.',
    'Vào Th 2, 21 thg 12, 2026 vào lúc 14:30 Lan <lan@timestravel.vn> đã viết:',
    'Đơn này lấy QUỸ LOCK nhé'
  ].join('\n');
  assert.equal(strip(quotedVi), 'Da nhan du thong tin khach.');
  assert.equal(detect('Re: Xac nhan', quotedVi).matched, false);

  const inlineQuote = [
    'Khach dat them an toi.',
    '> Don cu co LOCK QUY 2 phong'
  ].join('\n');
  assert.equal(strip(inlineQuote), 'Khach dat them an toi.');
  assert.equal(detect('Bo sung dich vu', inlineQuote).matched, false);

  const sigDash = [
    'Xin chao anh chi, gui lich trinh tour.',
    '--',
    'Nguyen Van A - Phu trach QUY OM Times Travel'
  ].join('\n');
  assert.equal(detect('Lich trinh', sigDash).matched, false);

  const sigVi = [
    'Em da cap nhat danh sach doan.',
    'Trân trọng,',
    'Bo phan OM QUY & Allotment'
  ].join('\n');
  assert.equal(detect('Danh sach doan', sigVi).matched, false);

  const sigEn = [
    'Please find attached invoice.',
    'Best regards,',
    'QUY LOCK Team'
  ].join('\n');
  assert.equal(detect('Invoice', sigEn).matched, false);

  const fwdEn = [
    'Nho team xem giup mail nay.',
    '---------- Forwarded message ---------',
    'Subject: QUY OM Da Nang',
    'Noi dung co LOCK QUY'
  ].join('\n');
  assert.equal(detect('Fwd: Thong tin', fwdEn).matched, false);

  const fwdVi = [
    'Chuyen tiep anh chi tham khao.',
    'Thư được chuyển tiếp',
    'Noi dung: OM QUY 30/4'
  ].join('\n');
  assert.equal(detect('Chuyen tiep', fwdVi).matched, false);
});

test('4. Default safety switch OFF never calls GmailApp; broad book.timestravel@gmail.com scan is hard-blocked', () => {
  let gmailSearchCalls = 0;
  const mockGmailApp = {
    search() {
      gmailSearchCalls++;
      return [];
    }
  };

  // Case A: Default OFF (no property set)
  const propsOff = makeMockProps({});
  const { ctx: ctxOff } = loadGasFile(GMAIL_WATCHER_PATH, {
    PropertiesService: { getScriptProperties: () => propsOff },
    GmailApp: mockGmailApp
  });
  const resOff = ctxOff.scanQuyOmInternalMailbox_v6_8_25();
  assert.equal(resOff.ok, true);
  assert.equal(resOff.skipped, true);
  assert.equal(resOff.reason, 'QUY_OM_WATCHER_DISABLED_WAITING_MAILBOX');
  assert.equal(gmailSearchCalls, 0);

  // Wrapper delegates identically
  const resWrapper = ctxOff.scanQuyOmInternalMailbox();
  assert.equal(resWrapper.reason, 'QUY_OM_WATCHER_DISABLED_WAITING_MAILBOX');
  assert.equal(gmailSearchCalls, 0);

  // Case B: Enabled=true, but source mailbox is broad book.timestravel@gmail.com without internal filter -> BLOCKED
  const propsBook = makeMockProps({
    QUY_OM_WATCHER_ENABLED: 'true',
    QUY_OM_SOURCE_MAILBOX: 'book.timestravel@gmail.com'
  });
  const { ctx: ctxBook } = loadGasFile(GMAIL_WATCHER_PATH, {
    PropertiesService: { getScriptProperties: () => propsBook },
    GmailApp: mockGmailApp
  });
  const resBook = ctxBook.scanQuyOmInternalMailbox_v6_8_25();
  assert.equal(resBook.ok, false);
  assert.equal(resBook.blocked, true);
  assert.equal(resBook.reason, 'FORBIDDEN_BROAD_BOOK_MAILBOX_SCAN');
  assert.equal(gmailSearchCalls, 0);

  // Case C: Enabled=true with dedicated internal mailbox -> scans cleanly without auto-confirm/auto-deduct
  const propsOk = makeMockProps({
    QUY_OM_WATCHER_ENABLED: 'true',
    QUY_OM_SOURCE_MAILBOX: 'quyom-internal@timestravel.vn'
  });
  const { ctx: ctxOk } = loadGasFile(GMAIL_WATCHER_PATH, {
    PropertiesService: { getScriptProperties: () => propsOk },
    GmailApp: {
      search(q) {
        gmailSearchCalls++;
        assert.match(q, /quyom-internal@timestravel\.vn/);
        return [
          {
            getMessages: () => [
              {
                getId: () => 'msg_001',
                getDate: () => new Date('2026-12-22T07:00:00.000Z'),
                getFrom: () => 'sales1@timestravel.vn',
                getSubject: () => 'Check phong',
                getPlainBody: () => 'Anh lay 2 phong QUỸ ÔM giup em.\n--\nSignature'
              }
            ]
          },
          {
            getMessages: () => [
              {
                getId: () => 'msg_002',
                getDate: () => new Date('2026-12-22T07:05:00.000Z'),
                getFrom: () => 'sales2@timestravel.vn',
                getSubject: () => 'Re: Hoi phong',
                getPlainBody: () => 'Da ro anh nhe.\nOn Mon, Dec 21, 2026 at 9:00 AM A wrote:\n> QUY LOCK 3 phong'
              }
            ]
          }
        ];
      }
    }
  });
  const resOk = ctxOk.scanQuyOmInternalMailbox_v6_8_25();
  assert.equal(gmailSearchCalls, 1);
  assert.equal(resOk.ok, true);
  assert.equal(resOk.skipped, false);
  assert.equal(resOk.scanned, 2);
  assert.equal(resOk.matched, 1);
  assert.equal(resOk.matches[0].messageId, 'msg_001');
  assert.equal(resOk.matches[0].matchedKeyword, 'QUỸ ÔM');
  assert.equal(resOk.autoConfirmRoom, false);
  assert.equal(resOk.autoDeductInventory, false);
});

test('5. Sheet4 pending reconcile row (CHO_DOI_CHIEU_QUY_OM) is created cleanly and idempotent by messageId', () => {
  const { ctx } = loadGasFile(SHEET4_PATH, {
    PropertiesService: { getScriptProperties: () => makeMockProps({}) }
  });
  const ss = makeMockSpreadsheet();

  const row = ctx.buildQuyOmPendingReconcileRow_({
    messageId: 'gm_1001',
    detectedAt: '2026-12-22T07:10:00.000Z',
    matchedKeyword: 'QUỸ ÔM',
    senderEmail: 'sales1@timestravel.vn',
    subject: 'Lay 2 phong quy om Prince'
  });
  assert.equal(row.status, 'CHO_DOI_CHIEU');
  assert.equal(row.inventoryDeducted, false);
  assert.equal(row.orderCode, '');
  assert.equal(row.supplierCodeRef, '');
  assert.equal(row.matchedServiceLineId, '');

  const first = ctx.appendQuyOmPendingReconcileRow_(ss, row);
  assert.equal(first.ok, true);
  assert.equal(first.created, true);
  assert.equal(first.duplicate, false);
  assert.equal(first.inventoryMutated, false);

  // Second call with same messageId -> idempotent, no duplicate row
  const second = ctx.appendQuyOmPendingReconcileRow_(ss, row);
  assert.equal(second.ok, true);
  assert.equal(second.created, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.inventoryMutated, false);

  const tab = ss.getSheetByName('CHO_DOI_CHIEU_QUY_OM');
  assert.ok(tab);
  // Header + 1 data row = 2 rows total
  assert.equal(tab.getLastRow(), 2);
  assert.equal(tab._rows[1][0], 'gm_1001');
  assert.equal(tab._rows[1][8], false);
  assert.equal(tab._rows[1][9], 'CHO_DOI_CHIEU');
});

test('6. attachQuyOmLabelToServiceLine_ labels ONLY 1 matched service line and rejects incomplete reconcile data', () => {
  const { ctx } = loadGasFile(SHEET4_PATH, {
    PropertiesService: { getScriptProperties: () => makeMockProps({}) }
  });

  const multiHotelOrder = [
    { serviceLineId: 'SVC_1', hotelName: 'SEL DE MER (PRINCE HOTEL) 5*', orderCode: 'TIMESBK260401', supplierCodeRef: 'CODE-PRC-881' },
    { serviceLineId: 'SVC_2', hotelName: 'MARRIOTT DANANG NON NUOC 5*', orderCode: 'TIMESBK260401', supplierCodeRef: 'CODE-MNN-992' }
  ];

  // Missing supplierCodeRef -> rejected, no mutation
  const missingRef = ctx.attachQuyOmLabelToServiceLine_(multiHotelOrder, {
    serviceLineId: 'SVC_1',
    orderCode: 'TIMESBK260401',
    supplierCodeRef: ''
  });
  assert.equal(missingRef.ok, false);
  assert.equal(missingRef.reason, 'INCOMPLETE_RECONCILE_DATA');
  assert.equal(missingRef.inventoryMutated, false);
  assert.equal(missingRef.items[0].isQuyOm, undefined);

  // Missing orderCode -> rejected, no mutation
  const missingOrder = ctx.attachQuyOmLabelToServiceLine_(multiHotelOrder, {
    serviceLineId: 'SVC_1',
    orderCode: '',
    supplierCodeRef: 'CODE-PRC-881'
  });
  assert.equal(missingOrder.ok, false);
  assert.equal(missingOrder.reason, 'INCOMPLETE_RECONCILE_DATA');
  assert.equal(missingOrder.inventoryMutated, false);

  // Complete match -> ONLY SVC_1 gets isQuyOm: true; SVC_2 stays untouched; inventoryMutated: false
  const okRes = ctx.attachQuyOmLabelToServiceLine_(multiHotelOrder, {
    serviceLineId: 'SVC_1',
    orderCode: 'TIMESBK260401',
    supplierCodeRef: 'CODE-PRC-881'
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.matchedCount, 1);
  assert.equal(okRes.inventoryMutated, false);
  assert.equal(okRes.items[0].isQuyOm, true);
  assert.equal(okRes.items[0].inventoryDeducted, false);
  assert.equal(okRes.items[1].isQuyOm, undefined);
});

test('7. Sheet4 SETUP_SHEET4_ALLOTMENT_TRIGGERS cleans legacy triggers and installs _v6_8_25 handlers', () => {
  const deleted = [];
  const created = [];
  const legacyTriggers = [
    { getHandlerFunction: () => 'onAllotmentSheetEdit_' },
    { getHandlerFunction: () => 'onAllotmentSheetChange_' },
    { getHandlerFunction: () => 'onAllotmentSafetySync_' }
  ];

  const ss = makeMockSpreadsheet();
  const { ctx } = loadGasFile(SHEET4_PATH, {
    PropertiesService: { getScriptProperties: () => makeMockProps({}) },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      getUi: () => ({ alert: () => {}, ButtonSet: { OK: 'OK' } })
    },
    LockService: {
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} })
    },
    Utilities: {
      formatDate: () => '2026-12-22'
    },
    Session: {
      getScriptTimeZone: () => 'Asia/Ho_Chi_Minh'
    },
    ScriptApp: {
      getProjectTriggers: () => legacyTriggers,
      deleteTrigger: (t) => deleted.push(t.getHandlerFunction()),
      newTrigger: (fn) => ({
        forSpreadsheet: () => ({
          onEdit: () => ({ create: () => created.push(fn) }),
          onChange: () => ({ create: () => created.push(fn) })
        })
      })
    }
  });

  ctx.SETUP_SHEET4_ALLOTMENT_TRIGGERS();
  assert.deepEqual(deleted.sort(), ['onAllotmentSafetySync_', 'onAllotmentSheetChange_', 'onAllotmentSheetEdit_']);
  assert.deepEqual(created.sort(), ['onAllotmentSheetChange_v6_8_25', 'onAllotmentSheetEdit_v6_8_25']);
});
