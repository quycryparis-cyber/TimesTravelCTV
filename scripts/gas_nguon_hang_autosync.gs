/**
 * Times Travel CTV — Google Apps Script Auto-Sync cho file "NGUỒN HÀNG TIMES TRAVEL"
 * (Spreadsheet ID: 1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20)
 *
 * Kiến trúc chuẩn Luật #8 (Version-Agnostic, Lock-Isolated, 15s Coalescing + 25s Wait + 60s Retry):
 *   1. Tab "EMAIL NHÀ CUNG CẤP" (sửa E To / F CC / G Trạng thái) -> gọi ngay
 *      POST https://ctv.timestravel.vn/api/ops-suppliers { action: "sync_email_ncc_from_sheet", dryRun: false }
 *      (khớp chặt đồng thời cột A Mã NCC + cột I ID cơ sở, 0 ghi đè sai).
 *   2. Tab "KS TOÀN QUỐC" (sửa cột G SĐT -> gọi sync_supplier_phones_from_sheet; thêm/sửa dòng KS hoặc link Product cột P) -> gọi ngay
 *      POST https://ctv.timestravel.vn/api/ops-suppliers { action: "sync_ks_toan_quoc_col_s", dryRun: false }
 *      (tự đối chiếu ghép mã NCC Web vào các ô cột S còn trống, 0 tạo trùng).
 *   3. Tab "COMMIT - VOUCHER - TOP ACCOUNT" (sửa cột F SĐT -> sync_supplier_phones_from_sheet; sửa cột H PHÂN CÔNG hoặc cột V/W/X) -> gọi ngay
 *      POST https://ctv.timestravel.vn/api/ops-suppliers { action: "sync_commit_sheet_to_web", dryRun: false }.
 *   4. Tab "KHÁCH SẠN KHÁC" (sửa cột C Mã NCC Web hoặc cột I SĐT / LIÊN HỆ) -> gọi ngay
 *      POST https://ctv.timestravel.vn/api/ops-suppliers { action: "sync_supplier_phones_from_sheet", dryRun: false }.
 *   5. Đối soát tổng định kỳ mỗi 1 giờ (timesNguonHangHourlySync_):
 *      Chạy đủ cả 5 luồng trên (EMAIL, KS_COL_S, PHONES, COMMIT, UNPRICED — cập nhật tab "NCC CHƯA CÓ GIÁ",
 *      chỉ đẩy KS thật sự chưa có giá, bảo toàn 100% cột G & J, tách riêng hết hạn & lỗi kỹ thuật).
 *
 * Tên 3 Trigger cố định (KHÔNG gắn hậu tố phiên bản, hoạt động xuyên suốt mọi bản nâng cấp):
 *   - timesNguonHangOnEdit_
 *   - timesNguonHangOnChange_
 *   - timesNguonHangHourlySync_
 *
 * Script Properties (Project Settings > Script properties):
 *   - TT_BRIDGE_HMAC_SECRET (hoặc TT_BRIDGE_SECRET): khớp với TT_BRIDGE_HMAC_SECRET trên Cloudflare Pages
 *   - TT_API_BASE_URL: tùy chọn (mặc định https://ctv.timestravel.vn)
 */

var TT_NGUON_HANG_CFG = {
  DEFAULT_BASE_URL: 'https://ctv.timestravel.vn',
  SUPPLIERS_PATH: '/api/ops-suppliers',
  DEBOUNCE_SEC: 15,
  LOCK_WAIT_MS: 25000,
  RETRY_HANDLER: 'timesNguonHangRetryOnce_',
  PENDING_LANES_PROP: 'TT_NH_PENDING_LANES_JSON',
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
    throw new Error('MISSING_SCRIPT_PROPERTY: TT_BRIDGE_HMAC_SECRET (can khop voi Cloudflare Pages)');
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

function ttNguonHangEnqueueLane_(laneName) {
  var props = PropertiesService.getScriptProperties();
  var list = [];
  try {
    var raw = props.getProperty(TT_NGUON_HANG_CFG.PENDING_LANES_PROP);
    if (raw) list = JSON.parse(raw);
    if (!Array.isArray(list)) list = [];
  } catch (_) { list = []; }
  if (list.indexOf(laneName) < 0) {
    list.push(laneName);
    props.setProperty(TT_NGUON_HANG_CFG.PENDING_LANES_PROP, JSON.stringify(list));
  }
}

function ttNguonHangPopPendingLanes_() {
  var props = PropertiesService.getScriptProperties();
  var list = [];
  try {
    var raw = props.getProperty(TT_NGUON_HANG_CFG.PENDING_LANES_PROP);
    if (raw) list = JSON.parse(raw);
    if (!Array.isArray(list)) list = [];
  } catch (_) { list = []; }
  props.deleteProperty(TT_NGUON_HANG_CFG.PENDING_LANES_PROP);
  return list;
}

function ttNguonHangScheduleRetryOnce_(laneName) {
  if (laneName) ttNguonHangEnqueueLane_(laneName);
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
  var lanes = ttNguonHangPopPendingLanes_();
  if (!lanes.length) lanes = ['EMAIL', 'KS_COL_S', 'PHONES', 'COMMIT'];
  var out = {};
  for (var j = 0; j < lanes.length; j++) {
    out[lanes[j]] = ttNguonHangRunLane_(lanes[j], 'retry_once');
  }
  return out;
}

/**
 * Isolated CacheService Lease Mutex (KHÔNG dùng chung ScriptLock với các luồng nền nặng).
 * DocumentLock chỉ dùng siêu ngắn để check-and-set.
 */
function ttNguonHangAcquireLaneLock_(laneName, waitMs, ttlSec) {
  var lockKey = 'TT_NH_LEASE_' + String(laneName || 'ALL').toUpperCase();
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

function ttNguonHangRunLane_(laneName, sourceTag) {
  var lane = String(laneName || 'EMAIL').toUpperCase();
  var cache = CacheService.getScriptCache();
  var debounceKey = 'TT_NH_DEBOUNCE_' + lane;
  if (sourceTag !== 'manual' && sourceTag !== 'retry_once' && sourceTag !== 'hourly_reconcile' && cache.get(debounceKey)) {
    ttNguonHangScheduleRetryOnce_(lane);
    return { skipped: true, lane: lane, reason: 'DEBOUNCED_15S_RETRY_SCHEDULED' };
  }
  var lease = ttNguonHangAcquireLaneLock_(lane, TT_NGUON_HANG_CFG.LOCK_WAIT_MS, 90);
  if (!lease.acquired) {
    ttNguonHangScheduleRetryOnce_(lane);
    return { skipped: true, lane: lane, reason: 'LEASE_BUSY_RETRY_SCHEDULED' };
  }
  try {
    cache.put(debounceKey, '1', TT_NGUON_HANG_CFG.DEBOUNCE_SEC);
    var payload = null;
    if (lane === 'EMAIL') {
      payload = { action: 'sync_email_ncc_from_sheet', dryRun: false, forceUpsert: true, source: sourceTag || 'gas_auto_sync' };
    } else if (lane === 'KS_COL_S') {
      payload = { action: 'sync_ks_toan_quoc_col_s', dryRun: false, forceUpsert: true, source: sourceTag || 'gas_auto_sync' };
    } else if (lane === 'PHONES') {
      payload = { action: 'sync_supplier_phones_from_sheet', dryRun: false, forceUpsert: true, source: sourceTag || 'gas_auto_sync' };
    } else if (lane === 'COMMIT') {
      payload = { action: 'sync_commit_sheet_to_web', dryRun: false, forceUpsert: true, source: sourceTag || 'gas_auto_sync' };
    } else if (lane === 'UNPRICED') {
      payload = { action: 'build_unpriced_suppliers_sheet_payload', writeToSheet: true, forceUpsert: true, source: sourceTag || 'gas_auto_sync' };
    } else {
      return { skipped: true, lane: lane, reason: 'UNKNOWN_LANE' };
    }
    var res = ttNguonHangPostJson_(TT_NGUON_HANG_CFG.SUPPLIERS_PATH, payload);
    Logger.log('[TT NguonHang ' + lane + '] ' + sourceTag + ' -> HTTP ' + res.status + ' ' + JSON.stringify(res.json || res.text));
    return res;
  } finally {
    ttNguonHangReleaseLaneLock_(lease);
  }
}

/**
 * Lọc nhanh <20ms với 0 khóa: chỉ chạy khi sửa đúng tab mục tiêu.
 */
function timesNguonHangOnEdit_(e) {
  try {
    var range = e && e.range ? e.range : null;
    var sheetName = range && range.getSheet ? String(range.getSheet().getName() || '').trim() : '';
    if (!sheetName) return;
    var upper = sheetName.toUpperCase();
    var col = range && range.getColumn ? Number(range.getColumn()) : 0;

    if (upper.indexOf('EMAIL') >= 0 && upper.indexOf('NHÀ CUNG CẤP') >= 0) {
      // Chỉ đồng bộ khi sửa các cột dữ liệu A..I (đặc biệt E/F/G)
      if (col >= 1 && col <= 9) ttNguonHangRunLane_('EMAIL', 'onEdit');
      return;
    }
    if (upper.indexOf('KS TOÀN QUỐC') >= 0 || upper.indexOf('KS TOAN QUOC') >= 0) {
      // Bỏ qua nếu chính Web vừa ghi cột S (col 19) hoặc T (col 20) để tránh vòng lặp
      if (col === 19 || col === 20) return;
      // Cột G (col 7) là SĐT / LIÊN HỆ KS -> chạy lane PHONES ngay
      if (col === 7) {
        ttNguonHangRunLane_('PHONES', 'onEdit');
        return;
      }
      ttNguonHangRunLane_('KS_COL_S', 'onEdit');
      return;
    }
    if (upper.indexOf('COMMIT') >= 0 && upper.indexOf('TOP ACCOUNT') >= 0) {
      // Cột F (col 6) là SĐT đầu mối Commit -> chạy lane PHONES
      if (col === 6) {
        ttNguonHangRunLane_('PHONES', 'onEdit');
        return;
      }
      // Cột H (col 8 = PHÂN CÔNG) và V/W/X (col 22..24) -> chạy lane COMMIT (tuyệt đối bỏ qua cột N = col 14)
      if (col === 8 || (col >= 22 && col <= 24)) {
        ttNguonHangRunLane_('COMMIT', 'onEdit');
      }
      return;
    }
    if (upper.indexOf('KHÁCH SẠN KHÁC') >= 0 || upper.indexOf('KHACH SAN KHAC') >= 0) {
      // Cột C (col 3 = MÃ NCC WEB) hoặc cột I (col 9 = SĐT / LIÊN HỆ) -> chạy lane PHONES
      if (col === 3 || col === 9) {
        ttNguonHangRunLane_('PHONES', 'onEdit');
      }
      return;
    }
  } catch (err) {
    Logger.log('[timesNguonHangOnEdit_] error: ' + err);
  }
}

function timesNguonHangOnChange_(e) {
  try {
    var ct = e && e.changeType ? String(e.changeType).toUpperCase() : '';
    if (ct && ct !== 'EDIT' && ct !== 'INSERT_ROW' && ct !== 'REMOVE_ROW' && ct !== 'FORMAT' && ct !== 'OTHER') return;
    ttNguonHangRunLane_('EMAIL', 'onChange:' + (ct || 'UNKNOWN'));
    ttNguonHangRunLane_('KS_COL_S', 'onChange:' + (ct || 'UNKNOWN'));
    ttNguonHangRunLane_('PHONES', 'onChange:' + (ct || 'UNKNOWN'));
    ttNguonHangRunLane_('COMMIT', 'onChange:' + (ct || 'UNKNOWN'));
  } catch (err) {
    Logger.log('[timesNguonHangOnChange_] error: ' + err);
  }
}

function timesNguonHangHourlySync_() {
  try {
    var rEmail = ttNguonHangRunLane_('EMAIL', 'hourly_reconcile');
    var rKs = ttNguonHangRunLane_('KS_COL_S', 'hourly_reconcile');
    var rPhones = ttNguonHangRunLane_('PHONES', 'hourly_reconcile');
    var rCommit = ttNguonHangRunLane_('COMMIT', 'hourly_reconcile');
    var rUnpriced = ttNguonHangRunLane_('UNPRICED', 'hourly_reconcile');
    return { email: rEmail, ksColS: rKs, phones: rPhones, commit: rCommit, unpriced: rUnpriced };
  } catch (err) {
    Logger.log('[timesNguonHangHourlySync_] error: ' + err);
    return { ok: false, error: String(err) };
  }
}

/**
 * Cài đặt lại đúng 3 Trigger cố định chuẩn Luật #8 (xóa sạch trigger trùng cũ trước khi cài)
 * và chạy kiểm chứng live 3 luồng ngay lập tức.
 */
function SETUP_NGUON_HANG_AUTOSYNC_TRIGGERS() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Script phai gan voi Google Sheet NGUON HANG TIMES TRAVEL.');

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

  var verifyEmail = ttNguonHangRunLane_('EMAIL', 'manual');
  var verifyKs = ttNguonHangRunLane_('KS_COL_S', 'manual');
  var verifyPhones = ttNguonHangRunLane_('PHONES', 'manual');
  var verifyCommit = ttNguonHangRunLane_('COMMIT', 'manual');
  var verifyUnpriced = ttNguonHangRunLane_('UNPRICED', 'manual');
  var summary = {
    ok: Boolean(verifyEmail.ok && verifyKs.ok && verifyPhones.ok && verifyCommit.ok && verifyUnpriced.ok),
    removed: removed,
    installed: 3,
    emailStatus: verifyEmail.status,
    ksStatus: verifyKs.status,
    phonesStatus: verifyPhones.status,
    commitStatus: verifyCommit.status,
    unpricedStatus: verifyUnpriced.status
  };
  Logger.log('[SETUP_NGUON_HANG_AUTOSYNC_TRIGGERS] ' + JSON.stringify(summary));
  return summary;
}
