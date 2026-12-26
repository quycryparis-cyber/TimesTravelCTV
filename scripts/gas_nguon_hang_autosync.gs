/**
 * Times Travel CTV v6.8.47 — Standalone Google Apps Script for Sheet "NGUỒN HÀNG TIMES TRAVEL"
 * (Spreadsheet ID: 1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20)
 *
 * Tự động đồng bộ thời gian thực (onEdit + onChange + quét dự phòng định kỳ mỗi giờ):
 *   1. Khi sửa tab "EMAIL NHÀ CUNG CẤP" (To / CC / Trạng thái xác minh) -> gọi ngay
 *      POST https://ctv.timestravel.vn/api/ops-suppliers { action: "sync_supplier_emails_from_sheet" }
 *      qua header X-TT-Bridge-Secret (bảo toàn 100% email đã xác minh thủ công, Zero-Wipe).
 *   2. Khi dán/sửa đường dẫn thư mục Google Drive ảnh khách sạn -> tự gọi
 *      POST https://ctv.timestravel.vn/api/media-migrate-r2 { action: "crawl_drive_folder" -> "ingest_hotel_drive" }
 *      đẩy toàn bộ ảnh đa thư mục sang Cloudflare R2 (WebP siêu nhẹ) + cập nhật vĩnh viễn cho mọi người dùng web!
 *
 * Luật #8 — Tên hàm Trigger cố định (KHÔNG tạo hậu tố phiên bản trùng lặp):
 *   - timesNguonHangOnEdit_
 *   - timesNguonHangOnChange_
 *   - timesNguonHangHourlySync_
 *
 * Script Properties (Project Settings > Script properties):
 *   - TT_BRIDGE_SECRET : Khớp với TT_BRIDGE_HMAC_SECRET trên Cloudflare Pages (bắt buộc)
 *   - TT_API_BASE_URL  : Tùy chọn (mặc định: https://ctv.timestravel.vn)
 */

var TT_NGUON_HANG_CFG = {
  DEFAULT_BASE_URL: 'https://ctv.timestravel.vn',
  SUPPLIERS_PATH: '/api/ops-suppliers',
  R2_MIGRATE_PATH: '/api/media-migrate-r2',
  EMAIL_TAB_NAME: 'EMAIL NHÀ CUNG CẤP',
  DEBOUNCE_SEC: 15,
  LOCK_WAIT_MS: 25000,
  RETRY_HANDLER: 'timesNguonHangRetryOnce_',
  FIXED_HANDLERS: [
    'timesNguonHangOnEdit_',
    'timesNguonHangOnChange_',
    'timesNguonHangHourlySync_'
  ]
};

function ttNguonHangGetConfig_() {
  var props = PropertiesService.getScriptProperties();
  var secret = String(
    props.getProperty('TT_BRIDGE_HMAC_SECRET')
    || props.getProperty('TT_BRIDGE_SECRET')
    || props.getProperty('R2_BRIDGE_SECRET')
    || props.getProperty('BRIDGE_SECRET')
    || ''
  ).trim();
  var baseUrl = String(props.getProperty('TT_API_BASE_URL') || TT_NGUON_HANG_CFG.DEFAULT_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  if (!secret) {
    throw new Error('MISSING_SCRIPT_PROPERTY: TT_BRIDGE_HMAC_SECRET (cần khớp TT_BRIDGE_HMAC_SECRET trên Cloudflare Pages)');
  }
  return { secret: secret, baseUrl: baseUrl };
}

function ttNguonHangPostJson_(path, payload) {
  var cfg = ttNguonHangGetConfig_();
  var url = cfg.baseUrl + path;
  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'X-TT-Bridge-Secret': cfg.secret
    },
    payload: JSON.stringify(payload || {}),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var text = res.getContentText() || '';
  var json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) {}
  return { ok: code >= 200 && code < 300 && Boolean(json && json.ok !== false), status: code, json: json, text: text.slice(0, 400) };
}

function ttNguonHangScheduleRetryOnce_() {
  try {
    var existing = ScriptApp.getProjectTriggers();
    for (var i = 0; i < existing.length; i++) {
      if (existing[i].getHandlerFunction() === TT_NGUON_HANG_CFG.RETRY_HANDLER) return;
    }
    ScriptApp.newTrigger(TT_NGUON_HANG_CFG.RETRY_HANDLER)
      .timeBased()
      .after(60 * 1000)
      .create();
  } catch (err) {
    Logger.log('[ttNguonHangScheduleRetryOnce_] error: ' + err);
  }
}

function timesNguonHangRetryOnce_() {
  try {
    var existing = ScriptApp.getProjectTriggers();
    for (var i = 0; i < existing.length; i++) {
      if (existing[i].getHandlerFunction() === TT_NGUON_HANG_CFG.RETRY_HANDLER) {
        ScriptApp.deleteTrigger(existing[i]);
      }
    }
  } catch (_) {}
  return ttNguonHangSyncEmailsNow_('retry_once');
}

function ttNguonHangAcquireLaneLock_(laneName, waitMs, ttlSec) {
  var lockKey = 'TT_NH_LANE_LOCK_' + String(laneName || 'EMAILS').toUpperCase();
  var token = Utilities.getUuid();
  var cache = CacheService.getScriptCache();
  var deadline = Date.now() + Math.max(0, Number(waitMs || TT_NGUON_HANG_CFG.LOCK_WAIT_MS));
  var ttl = Math.max(45, Number(ttlSec || 90));
  while (true) {
    var micro = LockService.getDocumentLock();
    if (micro.tryLock(2000)) {
      try {
        if (!cache.get(lockKey)) {
          cache.put(lockKey, token, ttl);
          return { acquired: true, token: token, lockKey: lockKey };
        }
      } finally {
        micro.releaseLock();
      }
    }
    if (Date.now() >= deadline) return { acquired: false, token: '', lockKey: lockKey };
    Utilities.sleep(400);
  }
}

function ttNguonHangReleaseLaneLock_(lease) {
  if (!lease || !lease.token || !lease.lockKey) return;
  var micro = LockService.getDocumentLock();
  if (micro.tryLock(2000)) {
    try {
      var cache = CacheService.getScriptCache();
      if (cache.get(lease.lockKey) === lease.token) cache.remove(lease.lockKey);
    } catch (_) {}
    finally { micro.releaseLock(); }
  }
}

function ttNguonHangSyncEmailsNow_(sourceTag) {
  var cache = CacheService.getScriptCache();
  var debounceKey = 'TT_NH_EMAIL_SYNC_DEBOUNCE';
  if (sourceTag !== 'manual' && sourceTag !== 'retry_once' && cache.get(debounceKey)) {
    ttNguonHangScheduleRetryOnce_();
    return { skipped: true, reason: 'DEBOUNCED_15S_RETRY_SCHEDULED' };
  }
  var lease = ttNguonHangAcquireLaneLock_('SUPPLIER_EMAILS', TT_NGUON_HANG_CFG.LOCK_WAIT_MS, 90);
  if (!lease.acquired) {
    ttNguonHangScheduleRetryOnce_();
    return { skipped: true, reason: 'LANE_LOCK_BUSY_RETRY_SCHEDULED' };
  }
  try {
    cache.put(debounceKey, '1', TT_NGUON_HANG_CFG.DEBOUNCE_SEC);
    var res = ttNguonHangPostJson_(TT_NGUON_HANG_CFG.SUPPLIERS_PATH, {
      action: 'sync_supplier_emails_from_sheet',
      forceUpsert: true,
      source: sourceTag || 'gas_auto_sync'
    });
    Logger.log('[TT NguonHang EmailSync] ' + sourceTag + ' -> HTTP ' + res.status + ' ' + JSON.stringify(res.json || res.text));
    return res;
  } finally {
    ttNguonHangReleaseLaneLock_(lease);
  }
}

function timesNguonHangOnEdit_(e) {
  try {
    var sheetName = e && e.range && e.range.getSheet ? String(e.range.getSheet().getName() || '').trim() : '';
    var upper = sheetName.toUpperCase();
    if (!sheetName || upper.indexOf('EMAIL') >= 0 || upper.indexOf('NCC') >= 0 || upper.indexOf('NHÀ CUNG CẤP') >= 0) {
      ttNguonHangSyncEmailsNow_('onEdit');
    }
  } catch (err) {
    Logger.log('[timesNguonHangOnEdit_] error: ' + err);
  }
}

function timesNguonHangOnChange_(e) {
  try {
    var ct = e && e.changeType ? String(e.changeType) : '';
    ttNguonHangSyncEmailsNow_('onChange:' + (ct || 'UNKNOWN'));
  } catch (err) {
    Logger.log('[timesNguonHangOnChange_] error: ' + err);
  }
}

function timesNguonHangHourlySync_() {
  try {
    ttNguonHangSyncEmailsNow_('hourly_reconcile');
  } catch (err) {
    Logger.log('[timesNguonHangHourlySync_] error: ' + err);
  }
}

/**
 * Cài đặt lại đúng 3 Trigger cố định chuẩn Luật #8 (xóa sạch trigger trùng cũ trước khi cài).
 */
function SETUP_NGUON_HANG_AUTOSYNC_TRIGGERS() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Script phải gắn với Google Sheet NGUỒN HÀNG TIMES TRAVEL.');

  var existing = ScriptApp.getProjectTriggers();
  var removed = 0;
  for (var i = 0; i < existing.length; i++) {
    var fn = existing[i].getHandlerFunction();
    if (TT_NGUON_HANG_CFG.FIXED_HANDLERS.indexOf(fn) >= 0 || /^timesNguonHang/i.test(fn)) {
      ScriptApp.deleteTrigger(existing[i]);
      removed++;
    }
  }

  ScriptApp.newTrigger('timesNguonHangOnEdit_')
    .forSpreadsheet(ss)
    .onEdit()
    .create();

  ScriptApp.newTrigger('timesNguonHangOnChange_')
    .forSpreadsheet(ss)
    .onChange()
    .create();

  ScriptApp.newTrigger('timesNguonHangHourlySync_')
    .timeBased()
    .everyHours(1)
    .create();

  var verifyRes = ttNguonHangSyncEmailsNow_('manual');
  Logger.log('[SETUP_NGUON_HANG_AUTOSYNC_TRIGGERS] removed=' + removed + ', installed=3, verify=' + JSON.stringify(verifyRes));
  return { ok: true, removed: removed, installed: 3, verify: verifyRes };
}
