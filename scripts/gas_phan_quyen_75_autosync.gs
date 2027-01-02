/**
 * TimesTravelCTV v6.11.95 — Dynamic 85-91 Column PHÂN QUYỀN (A:CG / A:CL / A:CM) Real-Time Auto-Sync Apps Script
 * Spreadsheet: THÔNG TIN NHÂN VIÊN TIMES TRAVEL (1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0)
 *
 * Complies 100% with Global Rule #8 (SwarmPro) & Laws DB01/DB11:
 *  1. Lock Isolation: Uses CacheService document lease mutex + DocumentLock (NEVER competes with ScriptLock).
 *  2. Fast Pre-Filter: Ignores edits outside watched tabs in <20ms with 0 locks; watches dynamically up to A:CG (85) / A:CL (90) / A:CM (91) cols.
 *  3. Anti-Queue-Stall: PropertiesService durable queue + 15s debounce + tryLock(25000) + 60s one-shot retry.
 *  4. Version-Agnostic Minimal Triggers: 1 onEdit + 1 onChange + 1 hourly check (installPhanQuyen75Triggers).
 *  5. Safe Read-Back Timestamp: Writes sync timestamp ONLY to Column AJ (ĐỒNG BỘ WEB LÚC) after HTTP 200 OK,
 *     guarded by BOTH ProtectionType.SHEET and ProtectionType.RANGE (canEdit()) + SpreadsheetApp.flush() in try/catch.
 *  6. Protected Columns: NEVER writes to or modifies Columns R (18), BK (63), or BL (64).
 *
 * Script Properties required (Project Settings -> Script Properties):
 *  - TT_BRIDGE_HMAC_SECRET : Shared secret matching Cloudflare Pages TT_BRIDGE_HMAC_SECRET
 *  - TT_OPS_STAFF_URL      : https://ctv.timestravel.vn/api/ops-staff (default)
 */

var PQ75_WATCHED_TABS = {
  'PHÂN QUYỀN': true,
  'THÔNG TIN': true,
  'THÔNG TIN LIÊN HỆ': true,
  'NHÂN SỰ & PHÂN QUYỀN': true,
  'MÃ GIỚI THIỆU': true,
  'THONG_SO_HOA_HONG_2027': true
};
var PQ75_MGT_TAB_NAME = 'MÃ GIỚI THIỆU';
var PQ75_COMMISSION_TAB_NAME = 'THONG_SO_HOA_HONG_2027';
var PQ75_COMMISSION_QUEUE_KEY = 'PQ75_COMM_2027_SYNC_DIRTY_AT';
var PQ75_COMMISSION_LEASE_KEY = 'PQ75_COMM_2027_SYNC_LEASE_V1';
var PQ75_COMMISSION_RETRY_HANDLER = 'runCommissionPolicies2027QueuedSync';
var PQ75_DEFAULT_COMMISSIONS_ENDPOINT = 'https://ctv.timestravel.vn/api/ops-commissions';
var PQ75_COMMISSION_COLS = 11;
var PQ75_QUEUE_KEY = 'PQ75_SYNC_DIRTY_AT';
var PQ75_LEASE_KEY = 'PQ75_SYNC_LEASE_V78';
var PQ75_RETRY_HANDLER = 'runPhanQuyen75QueuedSync';
var PQ75_DEFAULT_ENDPOINT = 'https://ctv.timestravel.vn/api/ops-staff';
var PQ78_MIN_COLS = 78;
var PQ85_MIN_COLS = 85;
var PQ90_MIN_COLS = 90;
var PQ91_MIN_COLS = 91;
var PQ78_RANGE_LABEL = 'A:BZ';
var PQ85_RANGE_LABEL = 'A:CG';
var PQ90_RANGE_LABEL = 'A:CL';
var PQ91_RANGE_LABEL = 'A:CM';
var PQ78_PROTECTED_COL_R = 18; // Column R (AI / Gmail) — strictly read-only, never touched
var PQ78_PROTECTED_COL_BK = 63; // Column BK (Founder protected region) — strictly read-only
var PQ78_PROTECTED_COL_BL = 64; // Column BL (Founder protected region) — strictly read-only
var PQ78_PROTECTED_NO_WRITE_COLS = { R: true, BK: true, BL: true };
var PQ78_WRITABLE_CHECKBOX_COLS = {
  F: true, G: true, H: true, I: true, J: true, K: true, L: true, M: true, N: true, O: true, P: true, Q: true,
  S: true,
  AM: true, AN: true, AO: true, AP: true, AQ: true, AR: true, AS: true, AT: true, AU: true, AV: true,
  AW: true, AX: true, AY: true, AZ: true, BA: true, BB: true, BC: true, BD: true,
  BM: true, BN: true, BO: true, BP: true, BQ: true, BR: true, BS: true, BT: true, BU: true, BV: true,
  BW: true, BX: true, BY: true, BZ: true,
  CB: true, CD: true, CE: true, CF: true,
  CH: true, CI: true, CJ: true, CK: true, CL: true,
  CM: true
};
var PQ85_WRITABLE_DROPDOWN_COLS = { CA: true, CC: true, CG: true };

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
  var editedSheet = (e && e.range && typeof e.range.getSheet === 'function')
    ? String(e.range.getSheet().getName() || '').trim()
    : '';
  if (editedSheet === PQ75_COMMISSION_TAB_NAME) {
    pq75EnqueueCommission2027Sync_('onEdit:' + PQ75_COMMISSION_TAB_NAME);
    return;
  }
  pq75EnqueueSync_('onEdit');
}

function onPhanQuyen75Change(e) {
  if (!pq75FastPreFilter_(e)) return;
  var reason = 'onChange:' + (e && e.changeType ? e.changeType : 'UNKNOWN');
  pq75EnqueueSync_(reason);
  pq75EnqueueCommission2027Sync_(reason);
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

function pq75TryAcquireLease_() {
  try {
    var cache = (typeof CacheService !== 'undefined' && CacheService.getDocumentCache)
      ? CacheService.getDocumentCache()
      : null;
    if (!cache) return { acquired: true, cache: null };
    if (cache.get(PQ75_LEASE_KEY)) {
      return { acquired: false, cache: cache };
    }
    cache.put(PQ75_LEASE_KEY, String(Date.now()), 90);
    return { acquired: true, cache: cache };
  } catch (err) {
    return { acquired: true, cache: null };
  }
}

function pq75ReleaseLease_(lease) {
  try {
    if (lease && lease.cache && typeof lease.cache.remove === 'function') {
      lease.cache.remove(PQ75_LEASE_KEY);
    }
  } catch (err) {
    Logger.log('PQ78 lease release warning: ' + err);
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
  var lease = null;
  var rawQueue = null;
  var props = PropertiesService.getScriptProperties();
  try {
    rawQueue = props.getProperty(PQ75_QUEUE_KEY);
    if (!rawQueue) return;
    lease = pq75TryAcquireLease_();
    if (!lease.acquired) {
      pq75ScheduleOneShot_(60 * 1000);
      return;
    }
    props.deleteProperty(PQ75_QUEUE_KEY);
  } finally {
    lock.releaseLock();
  }

  try {
    var res = syncPhanQuyen75ToLiveWebNow();
    if (!res || !res.ok) {
      props.setProperty(PQ75_QUEUE_KEY, rawQueue);
      pq75ScheduleOneShot_(60 * 1000);
    }
  } catch (syncErr) {
    Logger.log('PQ78 queued sync error (re-enqueued): ' + syncErr);
    props.setProperty(PQ75_QUEUE_KEY, rawQueue);
    pq75ScheduleOneShot_(60 * 1000);
  } finally {
    pq75ReleaseLease_(lease);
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
  var ttSheet = ss.getSheetByName('THÔNG TIN')
    || ss.getSheetByName('THÔNG TIN LIÊN HỆ')
    || ss.getSheetByName('NHÂN SỰ & PHÂN QUYỀN');
  var mgtSheet = ss.getSheetByName(PQ75_MGT_TAB_NAME);
  if (!pqSheet) {
    throw new Error('Sheet PHÂN QUYỀN not found');
  }

  // v6.11.47: Drain any pending 2-way Web -> Sheet checkbox edits FIRST so Sheet NEVER overwrites newer Web edits!
  pq75DrainPendingWebWritebacks_(pqSheet, endpoint, secret);

  // v6.11.56: Auto-append any new active (ĐANG LÀM) staff from PHÂN QUYỀN into MÃ GIỚI THIỆU with unique ID-based code
  if (mgtSheet) {
    pq75EnsureNewStaffInMaGioiThieu_(ss, pqSheet, mgtSheet);
  }

  var pqMaxCols = (typeof pqSheet.getMaxColumns === 'function') ? pqSheet.getMaxColumns() : 0;
  var pqLastCol = (pqMaxCols === 0 || pqMaxCols >= PQ91_MIN_COLS)
    ? Math.max(PQ91_MIN_COLS, pqSheet.getLastColumn())
    : (pqMaxCols >= PQ90_MIN_COLS
      ? Math.max(PQ90_MIN_COLS, pqSheet.getLastColumn())
      : (pqMaxCols >= PQ85_MIN_COLS
        ? Math.max(PQ85_MIN_COLS, pqSheet.getLastColumn())
        : Math.max(PQ78_MIN_COLS, pqSheet.getLastColumn())));
  if (pqMaxCols > 0 && pqLastCol > pqMaxCols) {
    pqLastCol = pqMaxCols;
  }
  var pqActiveRange = pqLastCol >= PQ91_MIN_COLS
    ? PQ91_RANGE_LABEL
    : (pqLastCol >= PQ90_MIN_COLS
      ? PQ90_RANGE_LABEL
      : (pqLastCol >= PQ85_MIN_COLS ? PQ85_RANGE_LABEL : PQ78_RANGE_LABEL));
  var pqActiveSchemaVersion = pqLastCol >= PQ91_MIN_COLS
    ? 'phan_quyen_91col_a_cm'
    : (pqLastCol >= PQ90_MIN_COLS
      ? 'phan_quyen_90col_a_cl'
      : (pqLastCol >= PQ85_MIN_COLS ? 'phan_quyen_85col_a_cg' : 'phan_quyen_78col_a_bz'));
  var pqLastRow = Math.min(250, Math.max(40, pqSheet.getLastRow()));
  var pqValues = pqSheet.getRange(1, 1, pqLastRow, pqLastCol).getValues();
  var ttValues = [];
  if (ttSheet) {
    var ttLastRow = Math.min(250, Math.max(45, ttSheet.getLastRow()));
    var ttLastCol = Math.min(14, Math.max(10, ttSheet.getLastColumn()));
    if (typeof ttSheet.getMaxColumns === 'function') {
      var ttMaxCols = ttSheet.getMaxColumns();
      if (ttMaxCols > 0 && ttLastCol > ttMaxCols) ttLastCol = ttMaxCols;
    }
    ttValues = ttSheet.getRange(1, 1, ttLastRow, ttLastCol).getValues();
  }
  var mgtValues = [];
  if (mgtSheet) {
    var mgtLastRow = Math.min(250, Math.max(40, mgtSheet.getLastRow()));
    var mgtLastCol = 8;
    if (typeof mgtSheet.getMaxColumns === 'function') {
      var mgtMaxCols = mgtSheet.getMaxColumns();
      if (mgtMaxCols > 0 && mgtLastCol > mgtMaxCols) mgtLastCol = mgtMaxCols;
    }
    mgtValues = mgtSheet.getRange(1, 1, mgtLastRow, mgtLastCol).getValues();
  }

  var payload = {
    action: 'sync_phan_quyen_75',
    targetEnv: 'live',
    source: 'gas_phan_quyen_75_trigger',
    schemaVersion: pqActiveSchemaVersion,
    range: pqActiveRange,
    columnCount: pqLastCol,
    sheetId: ss.getId(),
    sheetValues: pqValues,
    thongTinValues: ttValues,
    maGioiThieuValues: mgtValues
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

  // Write timestamp ONLY to Column AJ (col 36) after HTTP 200 OK — NEVER touch Column R (col 18)!
  if (code === 200 && parsed && parsed.ok === true) {
    var stamp = Utilities.formatDate(new Date(), 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy HH:mm');
    var colAj = 36;
    var headerRowIdx = 2;
    for (var rIdx = 0; rIdx < Math.min(10, pqValues.length); rIdx++) {
      var candidateRow = pqValues[rIdx] || [];
      for (var c = 0; c < candidateRow.length; c++) {
        var h = String(candidateRow[c] || '').toUpperCase();
        if (h.indexOf('ĐỒNG BỘ WEB LÚC') >= 0 && (c + 1) !== PQ78_PROTECTED_COL_R) {
          colAj = c + 1;
          headerRowIdx = rIdx;
          break;
        }
      }
    }
    if (colAj === PQ78_PROTECTED_COL_R) {
      colAj = 36;
    }
    var countSynced = Number(parsed.syncedAdmins || 0);
    Logger.log('PQ78 Live Sync HTTP 200 OK | cols=' + pqLastCol + ' | syncedAdmins=' + countSynced + ' | dirCount=' + Number(parsed.directoryCount || 0) + ' | conflicts=' + Number(parsed.crossTabStatusConflictCount || 0) + ' | missingThongTin=' + JSON.stringify(parsed.missingThongTinContactStaffIds || []));
    var canWriteAjHeader = pq75CanWriteCell_(pqSheet, 2, colAj);
    if (canWriteAjHeader && colAj !== PQ78_PROTECTED_COL_R) {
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
        if (rowStamps.length > 0 && pq75CanWriteRange_(pqSheet, startRow1, colAj, rowStamps.length)) {
          pqSheet.getRange(startRow1, colAj, rowStamps.length, 1).setValues(rowStamps);
        }
        SpreadsheetApp.flush();
      } catch (writeErr) {
        Logger.log('PQ78 AJ write skipped (protected range/sheet): ' + writeErr);
      }
    } else {
      Logger.log('PQ78 AJ2 write skipped (protected range/sheet)');
    }
  } else {
    Logger.log('PQ78 Live Sync FAILED | HTTP ' + code + ' | body=' + JSON.stringify(parsed));
  }
  return parsed;
}

function pq75ColLetterToIndex_(colLetter) {
  var s = String(colLetter || '').trim().toUpperCase();
  if (!/^[A-Z]{1,2}$/.test(s)) return 0;
  var n = 0;
  for (var i = 0; i < s.length; i++) {
    n = n * 26 + (s.charCodeAt(i) - 64);
  }
  return n;
}

function pq75FoldText_(raw) {
  var s = String(raw || '');
  if (typeof s.normalize === 'function') {
    s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  return s.replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function pq75ExtractStrictStaffId_(raw) {
  var s = String(raw || '').trim().toUpperCase();
  if (!s || s.charAt(0) === '=') return '';
  return /^NV\d{3,}$/.test(s) ? s : '';
}

function pq75ExtractLabelStaffIdNoHist_(raw) {
  var s = String(raw || '').trim();
  if (!s || s.charAt(0) === '=' || /HIST:/i.test(s)) return '';
  var exact = pq75ExtractStrictStaffId_(s);
  if (exact) return exact;
  var m = s.match(/(?:^|[\s·•\-–—|(])(NV\d{3,})(?=$|[\s·•\-–—|),])/i);
  return m ? m[1].toUpperCase() : '';
}

function pq75ExtractEmailTokens_(raw) {
  var s = String(raw || '').trim();
  if (!s || s.charAt(0) === '=') return [];
  var parts = s.split(/[\s,;\/|]+/);
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    var tok = String(parts[i] || '').trim().toLowerCase();
    if (tok && tok.indexOf('@') > 0 && tok.indexOf('.') > 0) out.push(tok);
  }
  return out;
}

function pq75IsTechnicalStopRow_(row, colMap) {
  if (!row || !row.length) return false;
  var rawB = String(row[colMap.staffLabel] || '').trim();
  var rawT = String(row[colMap.staffId] || '').trim();
  var rawAK = String(row[colMap.stableKey] || '').trim().toUpperCase();
  if (pq75ExtractStrictStaffId_(rawT) || pq75ExtractLabelStaffIdNoHist_(rawB) || rawAK.indexOf('HIST:') === 0) {
    return false;
  }
  var stopRe = /^(?:bang\s*quy\s*uoc|quy\s*uoc|huong\s*dan|giai\s*thich|ghi\s*chu\s*ky\s*thuat|bang\s*ky\s*thuat|bang\s*ma|bang\s*mapping|thong\s*so\s*ky\s*thuat|phan\s*nhom\s*quyen|danh\s*muc\s*quyen|chu\s*thich|legend|technical|cau\s*hinh\s*he\s*thong|tham\s*so|bang\s*tong\s*hop|quy\s*tac\s*phan\s*quyen|mo\s*ta\s*cot|ten\s*cot|ma\s*nhom|bang\s*tra\s*cuu|luu\s*y\s*ky\s*thuat|phan\s*quyen\s*tai\s*khoan\s*va\s*quyen\s*day\s*du|tai\s*khoan\s*va\s*quyen\s*day\s*du)/i;
  var hasColHdr = false;
  var hasMeaningHdr = false;
  var limit = Math.min(row.length, 38);
  for (var i = 0; i < limit; i++) {
    var folded = pq75FoldText_(row[i]);
    if (!folded) continue;
    if ((i <= 5 || i === colMap.staffId || i === colMap.staffLabel) && stopRe.test(folded)) {
      return true;
    }
    if ((i <= 5 || i === colMap.staffId) && /^(?:cot|ma\s*cot|ky\s*hieu|nhom\s*quyen|ten\s*quyen|ma\s*quyen)$/i.test(folded)) {
      hasColHdr = true;
    }
    if (/^(?:y\s*nghia|mo\s*ta|ghi\s*chu|dien\s*giai|ap\s*dung|mapping)$/i.test(folded)) {
      hasMeaningHdr = true;
    }
  }
  return hasColHdr && hasMeaningHdr;
}

function pq75DetectHeaderAndColMap_(scanVals) {
  var colMap = {
    headerRowIdx: -1,
    staffId: 19,
    stableKey: 36,
    staffLabel: 1,
    klvEmail: 22,
    loginEmail: 3,
    title: 2,
    status: 4
  };
  var maxScan = Math.min(12, scanVals.length);
  var bestScore = 0;
  for (var r = 0; r < maxScan; r++) {
    var row = scanVals[r] || [];
    if (!row.length) continue;
    if (pq75ExtractStrictStaffId_(row[19]) || pq75ExtractLabelStaffIdNoHist_(row[1])) continue;
    var found = {};
    var score = 0;
    for (var c = 0; c < row.length; c++) {
      var h = pq75FoldText_(row[c]);
      if (!h) continue;
      if (h === 'ma nv' || h === 'staff id' || h === 'ma nhan vien') { found.staffId = c; score += 2; }
      else if (h === 'khoa ho so' || h === 'khoa on dinh' || h === 'stable key') { found.stableKey = c; score += 2; }
      else if (h === 'nhan vien ma nv' || h === 'nhan vien') { found.staffLabel = c; score += 1; }
      else if (h === 'email klv') { found.klvEmail = c; score += 2; }
      else if (h === 'email dang nhap' || h === 'login email') { found.loginEmail = c; score += 2; }
      else if (h === 'chuc vu' || h === 'title') { found.title = c; score += 1; }
      else if (h === 'trang thai' || h === 'status') { found.status = c; score += 1; }
    }
    if (score >= 4 && score > bestScore) {
      bestScore = score;
      colMap.headerRowIdx = r;
      if (found.staffId !== undefined) colMap.staffId = found.staffId;
      if (found.stableKey !== undefined) colMap.stableKey = found.stableKey;
      if (found.staffLabel !== undefined) colMap.staffLabel = found.staffLabel;
      if (found.klvEmail !== undefined) colMap.klvEmail = found.klvEmail;
      if (found.loginEmail !== undefined) colMap.loginEmail = found.loginEmail;
      if (found.title !== undefined) colMap.title = found.title;
      if (found.status !== undefined) colMap.status = found.status;
    }
  }
  return colMap;
}

function pq75FindStaffRowNumber_(scanVals, targetSid, targetEmail, colMap) {
  var strictTargetSid = pq75ExtractStrictStaffId_(targetSid);
  var normEmail = String(targetEmail || '').trim().toLowerCase();
  for (var r = 2; r < scanVals.length; r++) {
    if (r === colMap.headerRowIdx) continue;
    var rv = scanVals[r] || [];
    if (!rv.length) continue;
    if ((colMap.headerRowIdx >= 0 ? r > colMap.headerRowIdx : r >= 3) && pq75IsTechnicalStopRow_(rv, colMap)) {
      break;
    }
    var rawAK = String(rv[colMap.stableKey] || '').trim().toUpperCase();
    var rawT = String(rv[colMap.staffId] || '').trim().toUpperCase();
    var rawB = String(rv[colMap.staffLabel] || '').trim().toUpperCase();
    if (rawAK.indexOf('HIST:') === 0 || rawT.indexOf('HIST:') === 0 || /(?:^|[\s·•\-–—|(:])HIST:/i.test(rawB)) {
      continue;
    }
    var sidT = pq75ExtractStrictStaffId_(rawT);
    var sidAK = pq75ExtractStrictStaffId_(rawAK);
    var sidB = !sidT ? pq75ExtractLabelStaffIdNoHist_(rv[colMap.staffLabel]) : '';
    if (strictTargetSid) {
      if (sidT === strictTargetSid || sidAK === strictTargetSid || (!sidT && sidB === strictTargetSid)) {
        return r + 1;
      }
      continue;
    }
    if (normEmail) {
      var emW = pq75ExtractEmailTokens_(rv[colMap.klvEmail]);
      var emD = pq75ExtractEmailTokens_(rv[colMap.loginEmail]);
      if (emW.indexOf(normEmail) >= 0 || emD.indexOf(normEmail) >= 0) {
        return r + 1;
      }
    }
  }
  return 0;
}

function pq75GenerateUniqueRefCode_(staffId, usedCodesMap) {
  var cleanId = String(staffId || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleanId) return '';
  var used = usedCodesMap || {};
  var base = ('TT' + cleanId).slice(0, 32);
  if (!used[base]) {
    used[base] = true;
    return base;
  }
  for (var suffix = 2; suffix < 10000; suffix++) {
    var suffixStr = String(suffix);
    var candidate = base.slice(0, Math.max(2, 32 - suffixStr.length)) + suffixStr;
    if (!used[candidate]) {
      used[candidate] = true;
      return candidate;
    }
  }
  return '';
}

function pq75AdaptRow4Formula_(templateFormula, targetRow, fallbackFormula) {
  var tpl = String(templateFormula || '').trim();
  if (!tpl || tpl.charAt(0) !== '=') return fallbackFormula;
  return tpl.replace(/(^|[^A-Z0-9_$])(\$?[A-H])4(?![0-9])/g, '$1$2' + String(targetRow));
}

function pq75EnsureNewStaffInMaGioiThieu_(ss, pqSheet, mgtSheet) {
  if (!pqSheet || !mgtSheet) {
    return { added: 0, addedStaffIds: [], addedCodes: [] };
  }
  try {
    var pqLastRow = Math.min(250, Math.max(40, pqSheet.getLastRow()));
    var pqMaxCols = (typeof pqSheet.getMaxColumns === 'function') ? pqSheet.getMaxColumns() : 78;
    var pqScanCols = Math.min(pqMaxCols, Math.max(37, pqSheet.getLastColumn ? pqSheet.getLastColumn() : 37));
    var pqVals = pqSheet.getRange(1, 1, pqLastRow, pqScanCols).getValues();
    var colMap = pq75DetectHeaderAndColMap_(pqVals);
    var pqStartR = colMap.headerRowIdx >= 0 ? colMap.headerRowIdx + 1 : 3;

    var activeStaffIds = [];
    var seenPqSid = {};
    for (var r = pqStartR; r < pqVals.length; r++) {
      var rv = pqVals[r] || [];
      if (!rv.length) continue;
      if (pq75IsTechnicalStopRow_(rv, colMap)) break;
      var rawAK = String(rv[colMap.stableKey] || '').trim().toUpperCase();
      var rawT = String(rv[colMap.staffId] || '').trim().toUpperCase();
      if (rawAK.indexOf('HIST:') === 0 || rawT.indexOf('HIST:') === 0) continue;
      var sid = pq75ExtractStrictStaffId_(rawT);
      if (!sid || seenPqSid[sid]) continue;
      var statusFolded = pq75FoldText_(rv[colMap.status]);
      // Strictly issue referral codes ONLY for active ("ĐANG LÀM") staff — NEVER for TẠM NGHỈ / ĐÃ NGHỈ
      if (statusFolded !== 'dang lam') continue;
      seenPqSid[sid] = true;
      activeStaffIds.push(sid);
    }

    var mgtLastRow = Math.min(250, Math.max(4, mgtSheet.getLastRow()));
    var mgtVals = mgtSheet.getRange(1, 1, mgtLastRow, 8).getValues();
    var existingIds = {};
    var usedCodes = {};
    var lastPopulatedRow = 3; // Row 3 is header; data starts at row 4

    for (var m = 3; m < mgtVals.length; m++) {
      var mRow = mgtVals[m] || [];
      var existingSid = pq75ExtractStrictStaffId_(mRow[0]);
      var existingCode = String(mRow[2] || '').trim().toUpperCase();
      if (existingSid) existingIds[existingSid] = true;
      if (existingCode) usedCodes[existingCode] = true;
      if (existingSid || existingCode || String(mRow[0] || '').trim() !== '') {
        lastPopulatedRow = m + 1;
      }
    }

    var row4Formulas = ['', '', '', '', '', '', '', ''];
    try {
      var row4Range = mgtSheet.getRange(4, 1, 1, 8);
      if (row4Range && typeof row4Range.getFormulas === 'function') {
        var fGrid = row4Range.getFormulas();
        if (fGrid && fGrid[0]) row4Formulas = fGrid[0];
      }
    } catch (fErr) {
      Logger.log('PQ78 MGT row 4 formula probe warn: ' + fErr);
    }

    var missingStaffIds = [];
    for (var i = 0; i < activeStaffIds.length; i++) {
      if (!existingIds[activeStaffIds[i]]) {
        missingStaffIds.push(activeStaffIds[i]);
      }
    }
    if (!missingStaffIds.length) {
      return { added: 0, addedStaffIds: [], addedCodes: [] };
    }

    var addedStaffIds = [];
    var addedCodes = [];
    var nextRow = lastPopulatedRow + 1;

    for (var k = 0; k < missingStaffIds.length; k++) {
      var targetRow = nextRow;
      if (targetRow > 250) break;

      var canWriteRow = true;
      for (var cIdx = 1; cIdx <= 8; cIdx++) {
        if (!pq75CanWriteCell_(mgtSheet, targetRow, cIdx)) {
          canWriteRow = false;
          break;
        }
      }
      if (!canWriteRow) {
        nextRow += 1;
        continue;
      }

      var newSid = missingStaffIds[k];
      var newCode = pq75GenerateUniqueRefCode_(newSid, usedCodes);
      if (!newCode) continue;

      var fallbackB = '=IF(A' + targetRow + '="","",IFERROR(INDEX(\'PHÂN QUYỀN\'!$U$4:$U$200,MATCH(A' + targetRow + ',\'PHÂN QUYỀN\'!$T$4:$T$200,0)),""))';
      var fallbackD = '=IF(A' + targetRow + '="","",IFERROR(INDEX(\'PHÂN QUYỀN\'!$V$4:$V$200,MATCH(A' + targetRow + ',\'PHÂN QUYỀN\'!$T$4:$T$200,0)),""))';
      var fallbackE = '=IF(A' + targetRow + '="","",IFERROR(INDEX(\'PHÂN QUYỀN\'!$E$4:$E$200,MATCH(A' + targetRow + ',\'PHÂN QUYỀN\'!$T$4:$T$200,0)),""))';
      var fallbackG = '=IF(A' + targetRow + '="","",IF(COUNTIF($A$4:$A$250,A' + targetRow + ')>1,"TRÙNG MÃ NV",IF(E' + targetRow + '<>"ĐANG LÀM","KHÓA DO NV NGHỈ",IF(F' + targetRow + '<>"ĐANG DÙNG","ĐANG KHÓA MÃ",IF(C' + targetRow + '="","CHƯA CÓ MÃ",IF(NOT(REGEXMATCH(TRIM(C' + targetRow + '),"^[A-Za-z0-9]{2,32}$")),"SAI ĐỊNH DẠNG",IF(COUNTIF($C$4:$C$250,C' + targetRow + ')>1,"TRÙNG MÃ GIỚI THIỆU","HỢP LỆ")))))))';

      var formulaB = pq75AdaptRow4Formula_(row4Formulas[1], targetRow, fallbackB);
      var formulaD = pq75AdaptRow4Formula_(row4Formulas[3], targetRow, fallbackD);
      var formulaE = pq75AdaptRow4Formula_(row4Formulas[4], targetRow, fallbackE);
      var formulaG = pq75AdaptRow4Formula_(row4Formulas[6], targetRow, fallbackG);

      var newRowValues = [newSid, formulaB, newCode, formulaD, formulaE, 'ĐANG DÙNG', formulaG, 'Tự động cấp theo ID'];
      mgtSheet.getRange(targetRow, 1, 1, 8).setValues([newRowValues]);
      addedStaffIds.push(newSid);
      addedCodes.push(newCode);
      nextRow += 1;
    }

    if (addedStaffIds.length > 0) {
      try {
        SpreadsheetApp.flush();
      } catch (flushErr) {
        Logger.log('PQ78 MGT append flush warn: ' + flushErr);
      }
      Logger.log('PQ78 MGT auto-issued new staff codes: ' + JSON.stringify(addedStaffIds) + ' -> ' + JSON.stringify(addedCodes));
    }
    return { added: addedStaffIds.length, addedStaffIds: addedStaffIds, addedCodes: addedCodes };
  } catch (err) {
    Logger.log('PQ78 MGT ensure new staff warn: ' + err);
    return { added: 0, addedStaffIds: [], addedCodes: [] };
  }
}

function pq75DrainPendingWebWritebacks_(pqSheet, endpoint, secret) {
  var formulaCols = { B: true, C: true, D: true, V: true, AL: true };
  var skippedProtected = 0;
  var skippedDisallowed = 0;
  var skippedFormulas = 0;
  try {
    var pullResp = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'X-TT-Bridge-Secret': secret },
      payload: JSON.stringify({ action: 'pull_pending_sheet_writeback' }),
      muteHttpExceptions: true
    });
    if (pullResp.getResponseCode() !== 200) return { pulled: 0, applied: 0, skippedProtected: 0, skippedDisallowed: 0, skippedFormulas: 0 };
    var pullData = JSON.parse(pullResp.getContentText() || '{}');
    var items = (pullData && pullData.items && pullData.items.length) ? pullData.items : [];
    if (!items.length) return { pulled: 0, applied: 0, skippedProtected: 0, skippedDisallowed: 0, skippedFormulas: 0 };

    var lastRow = Math.min(200, Math.max(40, pqSheet.getLastRow()));
    var maxCols = (typeof pqSheet.getMaxColumns === 'function') ? pqSheet.getMaxColumns() : 78;
    var scanCols = Math.min(maxCols, Math.max(37, pqSheet.getLastColumn ? pqSheet.getLastColumn() : 37));
    var scanVals = pqSheet.getRange(1, 1, lastRow, scanCols).getValues();
    var colMap = pq75DetectHeaderAndColMap_(scanVals);
    var ackIds = [];
    var appliedCells = 0;

    for (var idx = 0; idx < items.length; idx++) {
      var it = items[idx] || {};
      var targetSid = String(it.staffId || '').trim().toUpperCase();
      var targetEmail = String(it.klvEmail || '').trim().toLowerCase();
      var rowNum = pq75FindStaffRowNumber_(scanVals, targetSid, targetEmail, colMap);
      if (!rowNum) {
        if (it.id) ackIds.push(it.id);
        continue;
      }
      var patches = it.cellPatches || {};
      var patchKeys = Object.keys(patches);
      for (var k = 0; k < patchKeys.length; k++) {
        var colKey = String(patchKeys[k] || '').trim().toUpperCase();
        if (PQ78_PROTECTED_NO_WRITE_COLS[colKey]) {
          skippedProtected++;
          continue;
        }
        var isWritableCheckbox = Boolean(PQ78_WRITABLE_CHECKBOX_COLS[colKey]);
        var isWritableDropdown = Boolean(PQ85_WRITABLE_DROPDOWN_COLS[colKey]);
        if (formulaCols[colKey] || (!isWritableCheckbox && !isWritableDropdown)) {
          skippedDisallowed++;
          continue;
        }
        var colIdx = pq75ColLetterToIndex_(colKey);
        if (colIdx <= 0 || colIdx === PQ78_PROTECTED_COL_R || colIdx === PQ78_PROTECTED_COL_BK || colIdx === PQ78_PROTECTED_COL_BL) {
          skippedProtected++;
          continue;
        }
        if (!pq75CanWriteCell_(pqSheet, rowNum, colIdx)) continue;
        try {
          var targetRange = pqSheet.getRange(rowNum, colIdx);
          if (typeof targetRange.getFormula === 'function') {
            var existingFormula = String(targetRange.getFormula() || '').trim();
            if (existingFormula !== '') {
              skippedFormulas++;
              Logger.log('PQ78 writeback skip formula cell ' + colKey + rowNum + ': ' + existingFormula);
              continue;
            }
          }
          if (typeof targetRange.getValue === 'function') {
            var existingVal = targetRange.getValue();
            if (typeof existingVal === 'string' && existingVal.trim().charAt(0) === '=') {
              skippedFormulas++;
              Logger.log('PQ78 writeback skip formula value ' + colKey + rowNum);
              continue;
            }
          }
          targetRange.setValue(isWritableDropdown ? String(patches[colKey] || '') : Boolean(patches[colKey]));
          appliedCells++;
        } catch (cellErr) {
          Logger.log('PQ78 writeback skip ' + colKey + rowNum + ': ' + cellErr);
        }
      }
      if (it.id) ackIds.push(it.id);
    }
    try { SpreadsheetApp.flush(); } catch (flushErr) { Logger.log('PQ78 writeback flush warn: ' + flushErr); }
    if (ackIds.length > 0) {
      UrlFetchApp.fetch(endpoint, {
        method: 'post',
        contentType: 'application/json',
        headers: { 'X-TT-Bridge-Secret': secret },
        payload: JSON.stringify({ action: 'ack_sheet_writeback', itemIds: ackIds }),
        muteHttpExceptions: true
      });
    }
    Logger.log('PQ78 Web->Sheet Writeback drained: items=' + ackIds.length + ', cells=' + appliedCells + ', skippedProtected=' + skippedProtected + ', skippedDisallowed=' + skippedDisallowed + ', skippedFormulas=' + skippedFormulas);
    return { pulled: items.length, applied: appliedCells, skippedProtected: skippedProtected, skippedDisallowed: skippedDisallowed, skippedFormulas: skippedFormulas };
  } catch (err) {
    Logger.log('PQ78 Web->Sheet Writeback warn: ' + err);
    return { pulled: 0, applied: 0, skippedProtected: skippedProtected, skippedDisallowed: skippedDisallowed, skippedFormulas: skippedFormulas };
  }
}

function pq75CanWriteCell_(sheet, row, col) {
  if (col === PQ78_PROTECTED_COL_R || col === PQ78_PROTECTED_COL_BK || col === PQ78_PROTECTED_COL_BL) {
    return false; // Hard guard: NEVER write to Column R (AI / Gmail) or protected Founder columns BK / BL
  }
  try {
    // 1. Check Sheet-level protections (ProtectionType.SHEET)
    var sheetProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET) || [];
    for (var i = 0; i < sheetProtections.length; i++) {
      var p = sheetProtections[i];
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

    // 2. Check Range-level protections (ProtectionType.RANGE) — Law DB01/DB11
    var rangeProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE) || [];
    for (var j = 0; j < rangeProtections.length; j++) {
      var rp = rangeProtections[j];
      if (rp.canEdit && rp.canEdit()) continue;
      var protectedRange = rp.getRange && rp.getRange();
      if (!protectedRange) continue;
      if (
        row >= protectedRange.getRow()
        && row <= protectedRange.getLastRow()
        && col >= protectedRange.getColumn()
        && col <= protectedRange.getLastColumn()
      ) {
        return false;
      }
    }
    return true;
  } catch (err) {
    return false;
  }
}

function pq75CanWriteRange_(sheet, startRow, col, numRows) {
  if (col === PQ78_PROTECTED_COL_R || numRows <= 0) return false;
  for (var offset = 0; offset < numRows; offset++) {
    if (!pq75CanWriteCell_(sheet, startRow + offset, col)) {
      return false;
    }
  }
  return true;
}

function pq75EnqueueCommission2027Sync_(reason) {
  var props = PropertiesService.getScriptProperties();
  props.setProperty(PQ75_COMMISSION_QUEUE_KEY, JSON.stringify({
    queuedAt: Date.now(),
    reason: String(reason || 'manual')
  }));
  // Schedule 15s coalesced debounce trigger (deduplicated)
  pq75ScheduleCommissionOneShot_(15 * 1000);
}

function pq75ScheduleCommissionOneShot_(delayMs) {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === PQ75_COMMISSION_RETRY_HANDLER && triggers[i].getEventType() === ScriptApp.EventType.CLOCK) {
      return; // Already scheduled
    }
  }
  ScriptApp.newTrigger(PQ75_COMMISSION_RETRY_HANDLER).timeBased().after(delayMs).create();
}

function pq75ClearCommissionOneShotTriggers_() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === PQ75_COMMISSION_RETRY_HANDLER && triggers[i].getEventType() === ScriptApp.EventType.CLOCK) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
}

function pq75TryAcquireCommissionLease_() {
  try {
    var cache = (typeof CacheService !== 'undefined' && CacheService.getDocumentCache)
      ? CacheService.getDocumentCache()
      : null;
    if (!cache) return { acquired: true, cache: null };
    if (cache.get(PQ75_COMMISSION_LEASE_KEY)) {
      return { acquired: false, cache: cache };
    }
    cache.put(PQ75_COMMISSION_LEASE_KEY, String(Date.now()), 90);
    return { acquired: true, cache: cache };
  } catch (err) {
    return { acquired: true, cache: null };
  }
}

function pq75ReleaseCommissionLease_(lease) {
  try {
    if (lease && lease.cache && typeof lease.cache.remove === 'function') {
      lease.cache.remove(PQ75_COMMISSION_LEASE_KEY);
    }
  } catch (err) {
    Logger.log('PQ78 commission lease release warning: ' + err);
  }
}

function runCommissionPolicies2027QueuedSync() {
  pq75ClearCommissionOneShotTriggers_();
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(25000)) {
    // Busy -> schedule 60s auto-retry (NEVER drop!)
    pq75ScheduleCommissionOneShot_(60 * 1000);
    return;
  }
  var lease = null;
  var rawQueue = null;
  var props = PropertiesService.getScriptProperties();
  try {
    rawQueue = props.getProperty(PQ75_COMMISSION_QUEUE_KEY);
    if (!rawQueue) return;
    lease = pq75TryAcquireCommissionLease_();
    if (!lease.acquired) {
      pq75ScheduleCommissionOneShot_(60 * 1000);
      return;
    }
    props.deleteProperty(PQ75_COMMISSION_QUEUE_KEY);
  } finally {
    lock.releaseLock();
  }

  try {
    var res = syncCommissionPolicies2027ToLiveWebNow();
    if (!res || !res.ok) {
      props.setProperty(PQ75_COMMISSION_QUEUE_KEY, rawQueue);
      pq75ScheduleCommissionOneShot_(60 * 1000);
    }
  } catch (syncErr) {
    Logger.log('PQ78 commission 2027 queued sync error (re-enqueued): ' + syncErr);
    props.setProperty(PQ75_COMMISSION_QUEUE_KEY, rawQueue);
    pq75ScheduleCommissionOneShot_(60 * 1000);
  } finally {
    pq75ReleaseCommissionLease_(lease);
  }
}

function syncCommissionPolicies2027ToLiveWebNow() {
  var props = PropertiesService.getScriptProperties();
  var secret = String(props.getProperty('TT_BRIDGE_HMAC_SECRET') || '').trim();
  var endpoint = String(props.getProperty('TT_OPS_COMMISSIONS_URL') || PQ75_DEFAULT_COMMISSIONS_ENDPOINT).trim();
  if (!secret) {
    throw new Error('Missing Script Property TT_BRIDGE_HMAC_SECRET');
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var commSheet = ss.getSheetByName(PQ75_COMMISSION_TAB_NAME);
  if (!commSheet) {
    Logger.log('PQ78 commission 2027 sync skipped: tab ' + PQ75_COMMISSION_TAB_NAME + ' not found');
    return { ok: true, skipped: true, reason: 'TAB_NOT_FOUND' };
  }

  var lastRow = Math.min(200, Math.max(2, commSheet.getLastRow()));
  var lastCol = PQ75_COMMISSION_COLS;
  if (typeof commSheet.getMaxColumns === 'function') {
    var maxCols = commSheet.getMaxColumns();
    if (maxCols > 0 && lastCol > maxCols) lastCol = maxCols;
  }
  var commValues = commSheet.getRange(1, 1, lastRow, lastCol).getValues();

  var payload = {
    action: 'sync_commission_policies_2027',
    dataEnv: 'live',
    targetEnv: 'live',
    source: 'gas_phan_quyen_75_commission_trigger',
    sheetId: ss.getId(),
    tabName: PQ75_COMMISSION_TAB_NAME,
    explicitZeroRetention: false,
    force: true,
    rows: commValues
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

  if (code === 200 && parsed && parsed.ok === true) {
    Logger.log('PQ78 THONG_SO_HOA_HONG_2027 Sync HTTP 200 OK | committed=' + Number(parsed.committedCount || 0) + ' | valid=' + Number(parsed.validCount || 0) + ' | pending=' + Number(parsed.pendingFormulaCount || 0) + ' | retentionWarnings=' + (parsed.retentionWarnings ? parsed.retentionWarnings.length : 0));
  } else {
    Logger.log('PQ78 THONG_SO_HOA_HONG_2027 Sync FAILED | HTTP ' + code + ' | body=' + JSON.stringify(parsed));
  }
  return parsed;
}

function runHourlyPhanQuyen75Reconcile() {
  pq75EnqueueSync_('hourly_reconcile');
  pq75EnqueueCommission2027Sync_('hourly_reconcile');
}

function installPhanQuyen75Triggers() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    var fn = triggers[i].getHandlerFunction();
    if (fn === 'onPhanQuyen75Edit' || fn === 'onPhanQuyen75Change' || fn === 'runHourlyPhanQuyen75Reconcile' || fn === PQ75_RETRY_HANDLER || fn === PQ75_COMMISSION_RETRY_HANDLER) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('onPhanQuyen75Edit').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('onPhanQuyen75Change').forSpreadsheet(ss).onChange().create();
  ScriptApp.newTrigger('runHourlyPhanQuyen75Reconcile').timeBased().everyHours(1).create();
}
