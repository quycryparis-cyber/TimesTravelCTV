/**
 * Times Travel CTV v6.11.77 - Google Apps Script "Booking Thread Watcher" + Zero-Storage OCR Relay (0 VND, no external library).
 *
 * Purpose
 *   1) pollActiveBookingThreads()  : every 5 minutes (catch-up watcher when Web is closed) asks the Ops API
 *      to check active & post_confirm_watch booking email threads for supplier replies, extract confirmation
 *      CODEs (auto-filling empty supplierCodeRef with "Gợi ý" badge & sending a Sales bell notification, NEVER
 *      overwriting an existing CODE, NEVER auto-mutating itemStatus/Commit), and process pending Tier-2 OCR jobs
 *      using pure Drive REST API v3 (UrlFetchApp + ScriptApp.getOAuthToken() + DELETE in finally — zero stored files!).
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
 *   - Drive REST v3 uses pure UrlFetchApp + ScriptApp.getOAuthToken() (no GAS Drive Advanced Service v2/v3 mismatch).
 *
 * One-touch setup
 *   Run installTriggers() once from the editor (it removes old copies first, so it is safe to re-run).
 *   Kill-switch: set ops_system_config/default.gasAutoPollEnabled = false (server answers skipped=true).
 */

var TT_GAS_CONFIG = {
  POLL_PATH: '/api/ops-email',
  POLL_ACTION: 'gas_poll_active_threads',
  OCR_CLAIM_ACTION: 'gas_claim_ocr_jobs',
  OCR_FETCH_ACTION: 'gas_fetch_ocr_blob',
  OCR_SUBMIT_ACTION: 'gas_submit_ocr_text',
  OCR_MAX_JOBS_PER_RUN: 2,
  OCR_MAX_BYTES: 3670016, // 3.5 MB hard cap
  DRIVE_UPLOAD_V3_URL: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&ocrLanguage=vi',
  DRIVE_FILES_V3_URL: 'https://www.googleapis.com/drive/v3/files',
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
 * Also drains Tier-2 Zero-Storage OCR jobs queued by ops-email.js (Đề 14).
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
    if (result && result.ok !== false && !result.skipped) {
      var ocrSummary = processPendingOcrJobs_();
      if (result && typeof result === 'object') {
        result.ocrSummary = ocrSummary;
      }
    }
    return result;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Zero-Storage Streaming OCR Relay (Đề 14 Tier 2):
 *   1) Claim leased ops_ocr_jobs from Edge (120s lease, max 2/run)
 *   2) Stream attachment bytes via HMAC-authenticated gas_fetch_ocr_blob(jobId)
 *   3) Upload temporarily to Drive REST API v3 with OCR -> export text/plain -> DELETE in finally!
 *   4) Submit extracted OCR text via gas_submit_ocr_text(jobId)
 */
function processPendingOcrJobs_() {
  var claimRes = ttSignedPost_(TT_GAS_CONFIG.POLL_PATH, {
    action: TT_GAS_CONFIG.OCR_CLAIM_ACTION,
    limit: TT_GAS_CONFIG.OCR_MAX_JOBS_PER_RUN
  });
  if (!claimRes || claimRes.ok === false || !Array.isArray(claimRes.jobs) || claimRes.jobs.length === 0) {
    return { claimed: 0, processed: 0 };
  }

  var processed = 0;
  for (var i = 0; i < claimRes.jobs.length; i++) {
    var job = claimRes.jobs[i];
    if (!job || !job.jobId) continue;

    var fetchRes = ttSignedPostRaw_(TT_GAS_CONFIG.POLL_PATH, {
      action: TT_GAS_CONFIG.OCR_FETCH_ACTION,
      jobId: job.jobId
    });
    if (!fetchRes.ok || !fetchRes.bytes || fetchRes.bytes.length === 0) {
      ttSignedPost_(TT_GAS_CONFIG.POLL_PATH, {
        action: TT_GAS_CONFIG.OCR_SUBMIT_ACTION,
        jobId: job.jobId,
        ok: false,
        ocrText: '',
        errorCode: fetchRes.error || 'OCR_BLOB_FETCH_FAILED'
      });
      processed += 1;
      continue;
    }

    var ocrRes = ttRunDriveV3OcrZeroStorage_(
      fetchRes.bytes,
      job.filename || 'confirmation.pdf',
      job.mimeType || 'application/pdf',
      job.jobId
    );

    ttSignedPost_(TT_GAS_CONFIG.POLL_PATH, {
      action: TT_GAS_CONFIG.OCR_SUBMIT_ACTION,
      jobId: job.jobId,
      ok: ocrRes.ok,
      ocrText: ocrRes.text || '',
      errorCode: ocrRes.errorCode || ''
    });
    processed += 1;
  }

  Logger.log('processPendingOcrJobs_: claimed=' + claimRes.jobs.length + ', processed=' + processed);
  return { claimed: claimRes.jobs.length, processed: processed };
}

/**
 * Pure Drive REST API v3 OCR via UrlFetchApp + ScriptApp.getOAuthToken().
 * Guarantees DELETE in finally so ZERO permanent files remain on Google Drive.
 */
function ttRunDriveV3OcrZeroStorage_(fileBytes, filename, mimeType, jobId) {
  var oauthToken = ScriptApp.getOAuthToken();
  var tempFileId = '';
  try {
    var boundary = 'tt_ocr_v3_' + String(Date.now()) + '_' + Math.floor(Math.random() * 100000);
    var metadata = JSON.stringify({
      name: 'tt_tmp_ocr_' + String(jobId || Date.now()),
      mimeType: 'application/vnd.google-apps.document'
    });
    var safeMime = String(mimeType || 'application/octet-stream').replace(/[\r\n]+/g, '');

    var part1 = Utilities.newBlob(
      '--' + boundary + '\r\n'
      + 'Content-Type: application/json; charset=UTF-8\r\n\r\n'
      + metadata + '\r\n'
      + '--' + boundary + '\r\n'
      + 'Content-Type: ' + safeMime + '\r\n\r\n'
    ).getBytes();
    var part3 = Utilities.newBlob('\r\n--' + boundary + '--').getBytes();
    var payloadBytes = part1.concat(fileBytes).concat(part3);

    var uploadResp = UrlFetchApp.fetch(TT_GAS_CONFIG.DRIVE_UPLOAD_V3_URL, {
      method: 'post',
      contentType: 'multipart/related; boundary=' + boundary,
      payload: payloadBytes,
      muteHttpExceptions: true,
      headers: {
        Authorization: 'Bearer ' + oauthToken
      }
    });

    var uploadStatus = uploadResp.getResponseCode();
    var uploadJson = null;
    try {
      uploadJson = JSON.parse(uploadResp.getContentText());
    } catch (e) {
      uploadJson = null;
    }
    if (uploadStatus < 200 || uploadStatus >= 300 || !uploadJson || !uploadJson.id) {
      return { ok: false, text: '', errorCode: 'DRIVE_V3_OCR_UPLOAD_' + uploadStatus };
    }
    tempFileId = String(uploadJson.id);

    var exportUrl = TT_GAS_CONFIG.DRIVE_FILES_V3_URL + '/' + encodeURIComponent(tempFileId) + '/export?mimeType=text%2Fplain';
    var exportResp = UrlFetchApp.fetch(exportUrl, {
      method: 'get',
      muteHttpExceptions: true,
      headers: {
        Authorization: 'Bearer ' + oauthToken
      }
    });
    var exportStatus = exportResp.getResponseCode();
    if (exportStatus < 200 || exportStatus >= 300) {
      return { ok: false, text: '', errorCode: 'DRIVE_V3_OCR_EXPORT_' + exportStatus };
    }
    var extractedText = String(exportResp.getContentText('UTF-8') || '').trim();
    return {
      ok: extractedText.length > 0,
      text: extractedText,
      errorCode: extractedText.length > 0 ? '' : 'OCR_EMPTY_TEXT'
    };
  } catch (err) {
    return { ok: false, text: '', errorCode: 'DRIVE_V3_OCR_EXCEPTION' };
  } finally {
    // ZERO-STORAGE GUARANTEE: Always delete temporary Drive OCR file!
    if (tempFileId) {
      try {
        UrlFetchApp.fetch(TT_GAS_CONFIG.DRIVE_FILES_V3_URL + '/' + encodeURIComponent(tempFileId), {
          method: 'delete',
          muteHttpExceptions: true,
          headers: {
            Authorization: 'Bearer ' + oauthToken
          }
        });
      } catch (cleanupErr) {
        Logger.log('Drive temp OCR cleanup warning for ' + tempFileId + ': ' + cleanupErr);
      }
    }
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

function ttSignedPostRaw_(path, bodyObject) {
  var cfg = ttGetConfig_();
  var rawBody = JSON.stringify(bodyObject);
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
  if (status < 200 || status >= 300) {
    return { ok: false, httpStatus: status, bytes: [], error: 'HTTP_' + status };
  }
  var blob = response.getBlob();
  var bytes = blob ? blob.getBytes() : [];
  if (bytes.length > TT_GAS_CONFIG.OCR_MAX_BYTES) {
    return { ok: false, httpStatus: 413, bytes: [], error: 'OCR_BLOB_TOO_LARGE' };
  }
  return { ok: true, httpStatus: status, bytes: bytes, error: '' };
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
