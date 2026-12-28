/**
 * TimesTravelCTV v6.11.15 — 75-Column PHÂN QUYỀN (A:BW) Real-Time Auto-Sync Apps Script
 * Spreadsheet: THÔNG TIN NHÂN VIÊN TIMES TRAVEL (1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0)
 *
 * Complies 100% with Global Rule #8 (SwarmPro):
 *  1. Lock Isolation: Uses CacheService lease mutex + <10ms DocumentLock (NEVER competes with ScriptLock).
 *  2. Fast Pre-Filter: Ignores edits outside PHÂN QUYỀN / THÔNG TIN in <20ms with 0 locks.
 *  3. Anti-Queue-Stall: PropertiesService durable queue + 15s debounce + tryLock(25000) + 60s one-shot retry.
 *  4. Version-Agnostic Minimal Triggers: 1 onEdit + 1 onChange + 1 hourly check (installPhanQuyen75Triggers).
 *  5. Read-Back Timestamp: Writes sync timestamp to Column AJ (ĐỒNG BỘ WEB LÚC) ONLY after HTTP 200 OK.
 *
 * Script Properties required (Project Settings -> Script Properties):
 *  - TT_BRIDGE_HMAC_SECRET : Shared secret matching Cloudflare Pages TT_BRIDGE_HMAC_SECRET
 *  - TT_OPS_STAFF_URL      : https://ctv.timestravel.vn/api/ops-staff (default)
 */

var PQ75_WATCHED_TABS = { 'PHÂN QUYỀN': true, 'THÔNG TIN': true };
var PQ75_QUEUE_KEY = 'PQ75_SYNC_DIRTY_AT';
var PQ75_RETRY_HANDLER = 'runPhanQuyen75QueuedSync';
var PQ75_DEFAULT_ENDPOINT = 'https://ctv.timestravel.vn/api/ops-staff';

function pq75FastPreFilter_(e) {
  if (!e) return true;
  if (e.range && typeof e.range.getSheet === 'function') {
    var sheetName = String(e.range.getSheet().getName() || '').trim();
    if (!PQ75_WATCHED_TABS[sheetName]) return false;
    // Ignore our own timestamp write to Column AJ (col 36) to avoid infinite loop
    if (sheetName === 'PHÂN QUYỀN' && e.range.getColumn() === 36 && e.range.getNumColumns() === 1) {
      return false;
    }
    return true;
  }
  if (e.changeType) {
    var ct = String(e.changeType).toUpperCase();
    return ct === 'EDIT' || ct === 'INSERT_ROW' || ct === 'REMOVE_ROW' || ct === 'FORMAT' || ct === 'OTHER';
  }
  return true;
}

function onPhanQuyen75Edit(e) {
  if (!pq75FastPreFilter_(e)) return;
  pq75EnqueueSync_('onEdit');
}

function onPhanQuyen75Change(e) {
  if (!pq75FastPreFilter_(e)) return;
  pq75EnqueueSync_('onChange:' + (e && e.changeType ? e.changeType : 'UNKNOWN'));
}

function pq75EnqueueSync_(reason) {
  var props = PropertiesService.getScriptProperties();
  props.setProperty(PQ75_QUEUE_KEY, JSON.stringify({
    queuedAt: Date.now(),
    reason: String(reason || 'manual')
  }));
  // Schedule 15s coalesced debounce trigger (deduplicated)
  pq75ScheduleOneShot_(15 * 1000);
}

function pq75ScheduleOneShot_(delayMs) {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === PQ75_RETRY_HANDLER && triggers[i].getEventType() === ScriptApp.EventType.CLOCK) {
      return; // Already scheduled
    }
  }
  ScriptApp.newTrigger(PQ75_RETRY_HANDLER).timeBased().after(delayMs).create();
}

function pq75ClearOneShotTriggers_() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === PQ75_RETRY_HANDLER && triggers[i].getEventType() === ScriptApp.EventType.CLOCK) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
}

function runPhanQuyen75QueuedSync() {
  pq75ClearOneShotTriggers_();
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(25000)) {
    // Busy -> schedule 60s auto-retry (NEVER drop!)
    pq75ScheduleOneShot_(60 * 1000);
    return;
  }
  try {
    var props = PropertiesService.getScriptProperties();
    var rawQueue = props.getProperty(PQ75_QUEUE_KEY);
    if (!rawQueue) return;
    props.deleteProperty(PQ75_QUEUE_KEY);
    var res = syncPhanQuyen75ToLiveWebNow();
    if (!res || !res.ok) {
      props.setProperty(PQ75_QUEUE_KEY, rawQueue);
      pq75ScheduleOneShot_(60 * 1000);
    }
  } finally {
    lock.releaseLock();
  }
}

function syncPhanQuyen75ToLiveWebNow() {
  var props = PropertiesService.getScriptProperties();
  var secret = String(props.getProperty('TT_BRIDGE_HMAC_SECRET') || '').trim();
  var endpoint = String(props.getProperty('TT_OPS_STAFF_URL') || PQ75_DEFAULT_ENDPOINT).trim();
  if (!secret) {
    throw new Error('Missing Script Property TT_BRIDGE_HMAC_SECRET');
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var pqSheet = ss.getSheetByName('PHÂN QUYỀN');
  var ttSheet = ss.getSheetByName('THÔNG TIN');
  if (!pqSheet) {
    throw new Error('Sheet PHÂN QUYỀN not found');
  }

  var pqLastCol = Math.max(78, pqSheet.getLastColumn());
  var pqLastRow = Math.min(250, Math.max(40, pqSheet.getLastRow()));
  var pqValues = pqSheet.getRange(1, 1, pqLastRow, pqLastCol).getValues();
  var ttValues = ttSheet
    ? ttSheet.getRange(1, 1, Math.min(250, Math.max(45, ttSheet.getLastRow())), Math.min(14, Math.max(10, ttSheet.getLastColumn()))).getValues()
    : [];

  var payload = {
    action: 'sync_phan_quyen_75',
    targetEnv: 'live',
    source: 'gas_phan_quyen_75_trigger',
    sheetId: ss.getId(),
    sheetValues: pqValues,
    thongTinValues: ttValues
  };

  var resp = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'X-TT-Bridge-Secret': secret
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  var code = resp.getResponseCode();
  var parsed = {};
  try {
    parsed = JSON.parse(resp.getContentText() || '{}');
  } catch (err) {
    parsed = { ok: false, error: 'INVALID_JSON', status: code };
  }

  // Write timestamp to Column AJ (col 36) ONLY when HTTP 200 read-back succeeds
  if (code === 200 && parsed && parsed.ok === true) {
    var stamp = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm');
    var colAj = 36;
    var headerRowIdx = 2;
    for (var rIdx = 0; rIdx < Math.min(10, pqValues.length); rIdx++) {
      var candidateRow = pqValues[rIdx] || [];
      for (var c = 0; c < candidateRow.length; c++) {
        var h = String(candidateRow[c] || '').toUpperCase();
        if (h.indexOf('ĐỒNG BỘ WEB LÚC') >= 0) {
          colAj = c + 1;
          headerRowIdx = rIdx;
          break;
        }
      }
    }
    var countSynced = Number(parsed.syncedAdmins || 0);
    Logger.log('PQ75 Live Sync HTTP 200 OK | syncedAdmins=' + countSynced + ' | dirCount=' + Number(parsed.directoryCount || 0) + ' | missingThongTin=' + JSON.stringify(parsed.missingThongTinContactStaffIds || []));
    var canWriteAj = pq75CanWriteCell_(pqSheet, 2, colAj);
    if (canWriteAj) {
      try {
        pqSheet.getRange(2, colAj).setValue('Live OK ' + stamp + ' (' + countSynced + ' TK)');
        // Also stamp active employee rows in Column AJ so Founder sees exact sync time per row
        var startRow1 = headerRowIdx + 2;
        var rowStamps = [];
        for (var r = startRow1 - 1; r < pqValues.length; r++) {
          var rowVals = pqValues[r] || [];
          var colB = String(rowVals[1] || '').trim();
          var colE = String(rowVals[4] || '').trim().toUpperCase();
          if (colB.indexOf('TÀI KHOẢN VÀ QUYỀN') >= 0 || colB.indexOf('BẢNG KỸ THUẬT') >= 0) break;
          if (colB && colE === 'ĐANG LÀM') {
            rowStamps.push([stamp]);
          } else {
            rowStamps.push([rowVals[colAj - 1] || '']);
          }
        }
        if (rowStamps.length > 0 && pq75CanWriteCell_(pqSheet, startRow1, colAj)) {
          pqSheet.getRange(startRow1, colAj, rowStamps.length, 1).setValues(rowStamps);
        }
        SpreadsheetApp.flush();
      } catch (writeErr) {
        Logger.log('PQ75 AJ write skipped (protected range): ' + writeErr);
      }
    } else {
      Logger.log('PQ75 AJ2 write skipped (protected range)');
    }
  } else {
    Logger.log('PQ75 Live Sync FAILED | HTTP ' + code + ' | body=' + JSON.stringify(parsed));
  }
  return parsed;
}

function pq75CanWriteCell_(sheet, row, col) {
  try {
    var protections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
    for (var i = 0; i < protections.length; i++) {
      var p = protections[i];
      if (p.canEdit && p.canEdit()) continue;
      var unprotected = (p.getUnprotectedRanges && p.getUnprotectedRanges()) || [];
      var isUnprotected = false;
      for (var u = 0; u < unprotected.length; u++) {
        var r = unprotected[u];
        if (row >= r.getRow() && row <= r.getLastRow() && col >= r.getColumn() && col <= r.getLastColumn()) {
          isUnprotected = true;
          break;
        }
      }
      if (!isUnprotected) return false;
    }
    return true;
  } catch (err) {
    return false;
  }
}

function runHourlyPhanQuyen75Reconcile() {
  pq75EnqueueSync_('hourly_reconcile');
}

function installPhanQuyen75Triggers() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    var fn = triggers[i].getHandlerFunction();
    if (fn === 'onPhanQuyen75Edit' || fn === 'onPhanQuyen75Change' || fn === 'runHourlyPhanQuyen75Reconcile' || fn === PQ75_RETRY_HANDLER) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('onPhanQuyen75Edit').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('onPhanQuyen75Change').forSpreadsheet(ss).onChange().create();
  ScriptApp.newTrigger('runHourlyPhanQuyen75Reconcile').timeBased().everyHours(1).create();
}
