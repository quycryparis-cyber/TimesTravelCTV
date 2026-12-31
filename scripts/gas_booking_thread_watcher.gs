/**
 * Times Travel CTV v6.9 - Google Apps Script "Booking Thread Watcher" (0 VND, no external library).
 *
 * Purpose
 *   1) pollActiveBookingThreads()  : every 5 minutes (catch-up watcher when Web is closed) asks the Ops API
 *      to check the oldest un-polled booking email threads waiting for a supplier reply, extract the confirmation
 *      CODE (auto-filling empty supplierCodeRef with "Gợi ý" badge & sending a Sales bell notification, NEVER
 *      overwriting an existing CODE) and deduct the Commit fund atomically on the server.
 *   2) drainMaturedLoyaltyDaily() : once a day at 00:30 (GMT+7) asks the Loyalty API to credit the
 *      points that have matured after check-out.
 *
 * Security
 *   - NO secret is hardcoded. Configure Script Properties (Project Settings > Script properties):
 *       OPS_GAS_WEBHOOK_SECRET : shared HMAC secret (same value as the Cloudflare env OPS_GAS_WEBHOOK_SECRET)
 *       OPS_API_BASE_URL       : e.g. https://ctv.timestravel.vn   (no trailing slash needed)
 *   - Every request is signed: header X-TT-Gas-Timestamp = unix seconds,
 *     header X-TT-Gas-Signature = hex(HMAC_SHA256(secret, timestamp + "." + rawBody)).
 *     The server rejects requests older/newer than 300 seconds (anti-replay).
 *
 * One-touch setup
 *   Run installTriggers() once from the editor (it removes old copies first, so it is safe to re-run).
 *   Kill-switch: set ops_system_config/default.gasAutoPollEnabled = false (server answers skipped=true).
 */

var TT_GAS_CONFIG = {
  POLL_PATH: '/api/ops-email',
  POLL_ACTION: 'gas_poll_active_threads',
  LOYALTY_PATH: '/api/loyalty-ledger',
  LOYALTY_ACTION: 'gas_drain_matured_loyalty',
  POLL_EVERY_MINUTES: 5,
  POLL_MIN_INTERVAL_MS: 5 * 60 * 1000,
  LAST_POLL_PROP: 'TT_LAST_POLL_AT_MS',
  TIMEZONE: 'Asia/Ho_Chi_Minh',
  FETCH_RETRIES: 2
};

/**
 * Trigger target (installed natively at 5-minute interval for reliable catch-up when Web is closed,
 * with a self-throttle guard to avoid overlapping duplicate runs).
 */
function pollActiveBookingThreads() {
  var props = PropertiesService.getScriptProperties();
  var now = Date.now();
  var last = Number(props.getProperty(TT_GAS_CONFIG.LAST_POLL_PROP) || 0);
  if (last && now - last < TT_GAS_CONFIG.POLL_MIN_INTERVAL_MS - 15000) {
    return { skipped: true, reason: 'THROTTLED' };
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    return { skipped: true, reason: 'LOCK_BUSY' };
  }
  try {
    props.setProperty(TT_GAS_CONFIG.LAST_POLL_PROP, String(now));
    var result = ttSignedPost_(TT_GAS_CONFIG.POLL_PATH, { action: TT_GAS_CONFIG.POLL_ACTION });
    ttLogSummary_('pollActiveBookingThreads', result);
    return result;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Trigger target (installed daily around 00:30 GMT+7).
 */
function drainMaturedLoyaltyDaily() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    return { skipped: true, reason: 'LOCK_BUSY' };
  }
  try {
    var result = ttSignedPost_(TT_GAS_CONFIG.LOYALTY_PATH, { action: TT_GAS_CONFIG.LOYALTY_ACTION });
    ttLogSummary_('drainMaturedLoyaltyDaily', result);
    return result;
  } finally {
    lock.releaseLock();
  }
}

/**
 * One-touch trigger installer. Safe to run repeatedly.
 * Installs pollActiveBookingThreads every 5 minutes (native Apps Script 5-min trigger)
 * and drainMaturedLoyaltyDaily at 00:30 GMT+7.
 */
function installTriggers(pollIntervalMinutes) {
  var interval = Number(pollIntervalMinutes) || TT_GAS_CONFIG.POLL_EVERY_MINUTES;
  if (interval !== 1 && interval !== 5 && interval !== 10 && interval !== 15 && interval !== 30) {
    interval = 5;
  }

  var handlers = { pollActiveBookingThreads: true, drainMaturedLoyaltyDaily: true };
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (handlers[trigger.getHandlerFunction()]) {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  ScriptApp.newTrigger('pollActiveBookingThreads')
    .timeBased()
    .everyMinutes(interval)
    .create();

  ScriptApp.newTrigger('drainMaturedLoyaltyDaily')
    .timeBased()
    .atHour(0)
    .nearMinute(30)
    .everyDays(1)
    .inTimezone(TT_GAS_CONFIG.TIMEZONE)
    .create();

  Logger.log('Triggers installed: pollActiveBookingThreads (every ' + interval + ' min) + drainMaturedLoyaltyDaily (00:30 GMT+7).');
}

/**
 * Removes every trigger created by installTriggers().
 */
function removeTriggers() {
  var handlers = { pollActiveBookingThreads: true, drainMaturedLoyaltyDaily: true };
  var removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (handlers[trigger.getHandlerFunction()]) {
      ScriptApp.deleteTrigger(trigger);
      removed += 1;
    }
  });
  Logger.log('Triggers removed: ' + removed);
  return removed;
}

/* ---------------------------------- internals ---------------------------------- */

function ttGetConfig_() {
  var props = PropertiesService.getScriptProperties();
  var secret = String(props.getProperty('OPS_GAS_WEBHOOK_SECRET') || '').trim();
  var baseUrl = String(props.getProperty('OPS_API_BASE_URL') || '').trim().replace(/\/+$/, '');
  if (!secret) {
    throw new Error('MISSING_SCRIPT_PROPERTY: OPS_GAS_WEBHOOK_SECRET');
  }
  if (!baseUrl) {
    throw new Error('MISSING_SCRIPT_PROPERTY: OPS_API_BASE_URL');
  }
  return { secret: secret, baseUrl: baseUrl };
}

function ttToHex_(byteArray) {
  var out = '';
  for (var i = 0; i < byteArray.length; i++) {
    var b = byteArray[i];
    if (b < 0) {
      b += 256;
    }
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}

function ttSign_(secret, timestamp, rawBody) {
  var signature = Utilities.computeHmacSha256Signature(
    timestamp + '.' + rawBody,
    secret,
    Utilities.Charset.UTF_8
  );
  return ttToHex_(signature);
}

function ttSignedPost_(path, bodyObject) {
  var cfg = ttGetConfig_();
  var rawBody = JSON.stringify(bodyObject);
  var lastError = null;

  for (var attempt = 0; attempt <= TT_GAS_CONFIG.FETCH_RETRIES; attempt++) {
    // Fresh timestamp + signature on every attempt (anti-replay window is 300 seconds)
    var timestamp = String(Math.floor(Date.now() / 1000));
    var response = UrlFetchApp.fetch(cfg.baseUrl + path, {
      method: 'post',
      contentType: 'application/json',
      payload: rawBody,
      muteHttpExceptions: true,
      followRedirects: true,
      headers: {
        'X-TT-Gas-Timestamp': timestamp,
        'X-TT-Gas-Signature': ttSign_(cfg.secret, timestamp, rawBody)
      }
    });

    var status = response.getResponseCode();
    var text = response.getContentText();
    var parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch (parseErr) {
      parsed = { ok: false, error: 'NON_JSON_RESPONSE', raw: String(text).slice(0, 200) };
    }

    if (status >= 200 && status < 300) {
      return parsed;
    }
    lastError = { ok: false, httpStatus: status, error: parsed && parsed.error ? parsed.error : 'HTTP_' + status };
    // Auth / validation errors are not retryable
    if (status >= 400 && status < 500) {
      break;
    }
    Utilities.sleep(1000 * (attempt + 1));
  }

  Logger.log('Request to ' + path + ' failed: ' + JSON.stringify(lastError));
  return lastError;
}

function ttLogSummary_(label, result) {
  if (!result) {
    Logger.log(label + ': empty result');
    return;
  }
  if (result.skipped) {
    Logger.log(label + ': skipped (' + (result.reason || 'n/a') + ')');
    return;
  }
  if (result.ok === false) {
    Logger.log(label + ': ERROR ' + (result.error || 'UNKNOWN'));
    return;
  }
  Logger.log(label + ': ok, scanned=' + (result.scannedCount || 0) + ', updated=' + (result.updatedCount || 0));
}
