/**
 * Times Travel CTV v6.8.44 - Standalone Google Apps Script: Hotel Drive Folder -> Cloudflare R2 Auto-Sync.
 *
 * Features:
 *   - Recursively crawls Google Drive hotel folders across all nested subfolders (maxDepth=6, maxFolders=120, maxPhotos=400)
 *     with full nextPageToken pagination per folder and Drive shortcut resolution.
 *   - Preserves folder categories (group + folderPath) and folderSummary.
 *   - Pushes mirrored photos in safe 25-photo chunks to https://ctv.timestravel.vn/api/media-migrate-r2
 *     (action: "ingest_hotel_drive", persistToFirestore: true, mode: "replace" -> "append", isFinalChunk)
 *     using X-TT-Bridge-Secret (Zero-Wipe: preserves manual cover, customUploads, hiddenIds, orderedUrls).
 *   - Rule #8 fixed installable trigger handler names (NEVER versioned duplicates):
 *       timesHotelDriveR2OnEdit_
 *       timesHotelDriveR2OnChange_
 *       timesHotelDriveR2DailySync_
 *
 * Script Properties (Project Settings > Script properties):
 *   - R2_BRIDGE_SECRET : Shared secret matching Cloudflare env TT_BRIDGE_HMAC_SECRET (required)
 *   - R2_API_BASE_URL  : Optional base URL (default: https://ctv.timestravel.vn)
 */

var TT_DRIVE_R2_CONFIG = {
  DEFAULT_BASE_URL: 'https://ctv.timestravel.vn',
  MIGRATE_PATH: '/api/media-migrate-r2',
  MAX_DEPTH: 6,
  MAX_FOLDERS: 120,
  MAX_PHOTOS: 400,
  CHUNK_SIZE: 25,
  PAGE_SIZE: 100,
  MAX_PAGES_PER_FOLDER: 25,
  TIME_BUDGET_MS: 240000,
  CURSOR_PROP: 'TT_DRIVE_R2_DAILY_CURSOR',
  TIMEZONE: 'Asia/Ho_Chi_Minh',
  FETCH_RETRIES: 2,
  MUTEX_CACHE_KEY: 'TT_DRIVE_R2_ISOLATED_MUTEX_V1',
  MUTEX_TTL_SEC: 330,
  ONCHANGE_DEBOUNCE_KEY: 'TT_DRIVE_R2_ONCHANGE_DEBOUNCE_V1',
  ONCHANGE_DEBOUNCE_SEC: 15,
  DOC_LOCK_WAIT_MS: 3000
};

var TT_DRIVE_R2_FIXED_HANDLERS = [
  'timesHotelDriveR2OnEdit_',
  'timesHotelDriveR2OnChange_',
  'timesHotelDriveR2DailySync_'
];

/**
 * Extracts a Google Drive Folder ID from standard Drive folder URLs, query ?id=, or raw IDs.
 */
function extractDriveFolderId_(rawUrl) {
  var s = String(rawUrl || '').trim();
  if (!s) return '';
  if (/^[A-Za-z0-9_-]{12,120}$/.test(s)) return s;
  if (/drive\.google\.com\/file\/d\//i.test(s) || /lh3\.googleusercontent\.com\/d\//i.test(s)) {
    return '';
  }
  var patterns = [
    /drive\.google\.com\/drive\/(?:u\/\d+\/)?(?:mobile\/)?folders\/([A-Za-z0-9_-]{12,})/i,
    /drive\.google\.com\/(?:folderview|open|drive)\?[^#\s]*\bid=([A-Za-z0-9_-]{12,})/i
  ];
  for (var i = 0; i < patterns.length; i++) {
    var m = s.match(patterns[i]);
    if (m && m[1]) return m[1];
  }
  return '';
}

function ttDriveR2GetConfig_() {
  var props = PropertiesService.getScriptProperties();
  var secret = String(
    props.getProperty('TT_BRIDGE_HMAC_SECRET')
    || props.getProperty('R2_BRIDGE_SECRET')
    || props.getProperty('TT_BRIDGE_SECRET')
    || ''
  ).trim();
  var baseUrl = String(props.getProperty('R2_API_BASE_URL') || TT_DRIVE_R2_CONFIG.DEFAULT_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  if (!secret) {
    throw new Error('MISSING_SCRIPT_PROPERTY: TT_BRIDGE_HMAC_SECRET or R2_BRIDGE_SECRET');
  }
  return { secret: secret, baseUrl: baseUrl };
}

function ttDriveApiFetch_(url) {
  var token = ScriptApp.getOAuthToken();
  var res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + token },
    muteHttpExceptions: true
  });
  return {
    code: res.getResponseCode(),
    text: res.getContentText() || ''
  };
}

/**
 * Recursively BFS-crawls a Google Drive folder with full nextPageToken pagination per folder.
 */
function scanDriveFolderRecursive_(rootFolderId, opts) {
  var options = opts || {};
  var maxDepth = Number(options.maxDepth || TT_DRIVE_R2_CONFIG.MAX_DEPTH);
  var maxFolders = Number(options.maxFolders || TT_DRIVE_R2_CONFIG.MAX_FOLDERS);
  var maxPhotos = Number(options.maxPhotos || TT_DRIVE_R2_CONFIG.MAX_PHOTOS);
  var fetchFn = typeof options.fetchFn === 'function' ? options.fetchFn : ttDriveApiFetch_;

  var PRIORITY_RE = /(?:room|phong|villa|suite|overview|tong\s*quan|exterior|pool|beach|lobby|sanh|photo|anh|hinh|accommodation|facility)/i;
  var LOW_PRI_RE = /(?:mice|event|meeting|menu|brochure|factsheet|video|pdf|contract|bang\s*gia)/i;

  var rootMetaUrl = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(rootFolderId)
    + '?supportsAllDrives=true&fields=id,name,mimeType,trashed,shortcutDetails';
  var rootRes = fetchFn(rootMetaUrl);
  if (rootRes.code === 401 || rootRes.code === 403) {
    return {
      mediaStatus: 'DRIVE_PRIVATE_403',
      httpStatus: rootRes.code,
      trackedFolderIds: [rootFolderId],
      folderSummary: [],
      drivePhotos: [],
      nonImageCount: 0
    };
  }
  if (rootRes.code !== 200) {
    return {
      mediaStatus: 'DRIVE_DEAD_404',
      httpStatus: rootRes.code || 404,
      trackedFolderIds: [rootFolderId],
      folderSummary: [],
      drivePhotos: [],
      nonImageCount: 0
    };
  }

  var rootObj = {};
  try { rootObj = JSON.parse(rootRes.text || '{}'); } catch (e) {}
  if (rootObj.trashed) {
    return {
      mediaStatus: 'DRIVE_DEAD_404',
      httpStatus: 404,
      trackedFolderIds: [rootFolderId],
      folderSummary: [],
      drivePhotos: [],
      nonImageCount: 0
    };
  }

  var effectiveRootId = (
    rootObj.mimeType === 'application/vnd.google-apps.shortcut'
    && rootObj.shortcutDetails
    && rootObj.shortcutDetails.targetId
  ) ? String(rootObj.shortcutDetails.targetId) : String(rootFolderId);

  var visited = {};
  visited[effectiveRootId] = true;
  var visitedCount = 1;
  var trackedFolderIds = [effectiveRootId];
  var folderNames = {};
  var folderPaths = {};
  folderNames[effectiveRootId] = 'Tổng quan';
  folderPaths[effectiveRootId] = 'Tổng quan';

  var currentLayer = [effectiveRootId];
  var photos = [];
  var seenPhotoIds = {};
  var nonImageCount = 0;

  function buildListUrl(folderId, pageToken) {
    var q = "'" + String(folderId).replace(/'/g, '') + "' in parents and trashed = false";
    var u = 'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true'
      + '&pageSize=' + TT_DRIVE_R2_CONFIG.PAGE_SIZE
      + '&fields=' + encodeURIComponent('nextPageToken,files(id,name,mimeType,modifiedTime,shortcutDetails,imageMediaMetadata)')
      + '&q=' + encodeURIComponent(q);
    if (pageToken) u += '&pageToken=' + encodeURIComponent(pageToken);
    return u;
  }

  function processFiles(fid, files, nextCandidates) {
    var groupName = folderNames[fid] || 'Tổng quan';
    var parentPath = folderPaths[fid] || groupName;

    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!f || !f.id) continue;
      var mime = String(f.mimeType || '');

      if (mime === 'application/vnd.google-apps.folder') {
        if (!visited[f.id] && visitedCount < maxFolders) {
          visited[f.id] = true;
          visitedCount++;
          trackedFolderIds.push(f.id);
          var fname = String(f.name || 'Album').trim().slice(0, 100) || 'Album';
          var fpath = (fid === effectiveRootId ? fname : (parentPath + ' / ' + fname)).slice(0, 200);
          folderNames[f.id] = fname;
          folderPaths[f.id] = fpath;
          nextCandidates.push({ id: f.id, name: fname, path: fpath });
        }
      } else if (mime === 'application/vnd.google-apps.shortcut' && f.shortcutDetails && f.shortcutDetails.targetId) {
        var tid = String(f.shortcutDetails.targetId);
        var tm = String(f.shortcutDetails.targetMimeType || '');
        if (tm === 'application/vnd.google-apps.folder') {
          if (!visited[tid] && visitedCount < maxFolders) {
            visited[tid] = true;
            visitedCount++;
            trackedFolderIds.push(tid);
            var sname = String(f.name || 'Album').trim().slice(0, 100) || 'Album';
            var spath = (fid === effectiveRootId ? sname : (parentPath + ' / ' + sname)).slice(0, 200);
            folderNames[tid] = sname;
            folderPaths[tid] = spath;
            nextCandidates.push({ id: tid, name: sname, path: spath });
          }
        } else if (tm.indexOf('image/') === 0) {
          if (!seenPhotoIds[tid] && photos.length < maxPhotos) {
            seenPhotoIds[tid] = true;
            photos.push({
              id: tid,
              driveId: tid,
              name: String(f.name || '').replace(/\.[^.]+$/, '').trim().slice(0, 120),
              group: groupName,
              folderPath: parentPath,
              w: Number(f.imageMediaMetadata && f.imageMediaMetadata.width) || 0,
              h: Number(f.imageMediaMetadata && f.imageMediaMetadata.height) || 0,
              m: f.modifiedTime ? Math.floor(Date.parse(f.modifiedTime) / 1000) : 0,
              url: 'https://lh3.googleusercontent.com/d/' + tid + '=w1400',
              thumb: 'https://lh3.googleusercontent.com/d/' + tid + '=w480'
            });
          }
        } else {
          nonImageCount++;
        }
      } else if (mime.indexOf('image/') === 0) {
        if (!seenPhotoIds[f.id] && photos.length < maxPhotos) {
          seenPhotoIds[f.id] = true;
          photos.push({
            id: f.id,
            driveId: f.id,
            name: String(f.name || '').replace(/\.[^.]+$/, '').trim().slice(0, 120),
            group: groupName,
            folderPath: parentPath,
            w: Number(f.imageMediaMetadata && f.imageMediaMetadata.width) || 0,
            h: Number(f.imageMediaMetadata && f.imageMediaMetadata.height) || 0,
            m: f.modifiedTime ? Math.floor(Date.parse(f.modifiedTime) / 1000) : 0,
            url: 'https://lh3.googleusercontent.com/d/' + f.id + '=w1400',
            thumb: 'https://lh3.googleusercontent.com/d/' + f.id + '=w480'
          });
        }
      } else {
        nonImageCount++;
      }
    }
  }

  for (var depth = 0; depth < maxDepth && currentLayer.length > 0 && photos.length < maxPhotos; depth++) {
    var nextCandidates = [];
    for (var li = 0; li < currentLayer.length; li++) {
      if (photos.length >= maxPhotos) break;
      var fid = currentLayer[li];
      var pageToken = '';
      var pageGuard = 0;
      do {
        pageGuard++;
        var lr = fetchFn(buildListUrl(fid, pageToken));
        if (!lr || lr.code !== 200) break;
        var parsed = {};
        try { parsed = JSON.parse(lr.text || '{}'); } catch (e) { break; }
        var files = Array.isArray(parsed.files) ? parsed.files : [];
        processFiles(fid, files, nextCandidates);
        pageToken = String(parsed.nextPageToken || '').trim();
      } while (pageToken && pageGuard < TT_DRIVE_R2_CONFIG.MAX_PAGES_PER_FOLDER && photos.length < maxPhotos);
    }

    nextCandidates.sort(function (a, b) {
      var sa = (PRIORITY_RE.test(a.name) ? -2 : 0) + (LOW_PRI_RE.test(a.name) ? 2 : 0);
      var sb = (PRIORITY_RE.test(b.name) ? -2 : 0) + (LOW_PRI_RE.test(b.name) ? 2 : 0);
      if (sa !== sb) return sa - sb;
      return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
    });

    currentLayer = [];
    for (var ni = 0; ni < nextCandidates.length; ni++) {
      currentLayer.push(nextCandidates[ni].id);
    }
  }

  var summaryMap = {};
  var folderSummary = [];
  for (var pi = 0; pi < photos.length; pi++) {
    var ph = photos[pi];
    var pKey = String(ph.folderPath || ph.group || 'Tổng quan');
    if (!summaryMap[pKey]) {
      summaryMap[pKey] = { name: String(ph.group || 'Tổng quan'), path: pKey, count: 0 };
      folderSummary.push(summaryMap[pKey]);
    }
    summaryMap[pKey].count += 1;
  }

  var mediaStatus = photos.length > 0
    ? 'READY'
    : (nonImageCount > 0 ? 'DRIVE_NON_IMAGE' : 'DRIVE_EMPTY');

  return {
    mediaStatus: mediaStatus,
    httpStatus: 200,
    trackedFolderIds: trackedFolderIds,
    folderSummary: folderSummary,
    drivePhotos: photos,
    nonImageCount: nonImageCount
  };
}

/**
 * Pushes discovered hotel photos to Cloudflare R2 in safe chunks (default 25/chunk).
 */
function pushHotelPhotosToR2Chunked_(hotelId, sourceUrl, drivePhotos, trackedFolderIds, opts) {
  var options = opts || {};
  var cfg = options.config || ttDriveR2GetConfig_();
  var chunkSize = Math.min(60, Math.max(5, Number(options.chunkSize || TT_DRIVE_R2_CONFIG.CHUNK_SIZE)));
  var postFn = typeof options.postFn === 'function' ? options.postFn : function (url, payload, secret) {
    var res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'X-TT-Bridge-Secret': secret },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true,
      followRedirects: true
    });
    var text = res.getContentText() || '';
    var json = null;
    try { json = JSON.parse(text); } catch (e) { json = { ok: false, error: 'NON_JSON_RESPONSE' }; }
    return { code: res.getResponseCode(), json: json };
  };

  if (!hotelId || !Array.isArray(drivePhotos) || !drivePhotos.length) {
    return { ok: true, hotelId: String(hotelId || ''), chunksSent: 0, migratedCount: 0, reusedR2Count: 0, failedCount: 0, photos: [] };
  }

  var endpoint = cfg.baseUrl + TT_DRIVE_R2_CONFIG.MIGRATE_PATH;
  var totalChunks = Math.ceil(drivePhotos.length / chunkSize);
  var mirrored = [];
  var migratedCount = 0;
  var reusedR2Count = 0;
  var failedCount = 0;

  for (var ci = 0; ci < totalChunks; ci++) {
    var slice = drivePhotos.slice(ci * chunkSize, (ci + 1) * chunkSize);
    var body = {
      action: 'ingest_hotel_drive',
      hotelId: String(hotelId),
      sourceUrl: String(sourceUrl || ''),
      trackedFolderIds: Array.isArray(trackedFolderIds) ? trackedFolderIds : [],
      drivePhotos: slice,
      persistToFirestore: true,
      mode: ci === 0 ? 'replace' : 'append',
      chunkIndex: ci,
      totalChunks: totalChunks,
      isFinalChunk: ci === totalChunks - 1
    };

    var resp = null;
    for (var attempt = 0; attempt <= TT_DRIVE_R2_CONFIG.FETCH_RETRIES; attempt++) {
      resp = postFn(endpoint, body, cfg.secret);
      if (resp && resp.code >= 200 && resp.code < 300 && resp.json && resp.json.ok) {
        break;
      }
      if (resp && resp.code >= 400 && resp.code < 500) {
        break;
      }
      if (typeof Utilities !== 'undefined' && Utilities.sleep) {
        Utilities.sleep(1000 * (attempt + 1));
      }
    }

    if (!resp || resp.code < 200 || resp.code >= 300 || !resp.json || !resp.json.ok) {
      return {
        ok: false,
        hotelId: String(hotelId),
        chunkIndex: ci,
        httpStatus: resp ? resp.code : 0,
        error: (resp && resp.json && resp.json.error) || ('HTTP_' + (resp ? resp.code : 0))
      };
    }

    if (Array.isArray(resp.json.photos)) {
      for (var k = 0; k < resp.json.photos.length; k++) {
        mirrored.push(resp.json.photos[k]);
      }
    }
    migratedCount += Number(resp.json.migratedCount || 0);
    reusedR2Count += Number(resp.json.reusedR2Count || 0);
    failedCount += Array.isArray(resp.json.failedIds) ? resp.json.failedIds.length : 0;
  }

  return {
    ok: true,
    hotelId: String(hotelId),
    chunksSent: totalChunks,
    migratedCount: migratedCount,
    reusedR2Count: reusedR2Count,
    failedCount: failedCount,
    photos: mirrored
  };
}

function slugifyHotelId_(rawName, fallbackId) {
  var s = String(rawName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return s || String(fallbackId || '').trim();
}

function detectSheetColumns_(headerRow) {
  var idCol = -1;
  var nameCol = -1;
  var linkCol = -1;
  for (var c = 0; c < headerRow.length; c++) {
    var h = String(headerRow[c] || '').trim().toLowerCase();
    if (!h) continue;
    if (idCol < 0 && /^(hotel.?id|id|ma.?ks|gid)$/.test(h)) idCol = c;
    if (nameCol < 0 && /(hotel.?name|ten.?khach.?san|ten.?ks|khach.?san|resort|name)/.test(h)) nameCol = c;
    if (linkCol < 0 && /(album|drive|link.?anh|hinh.?anh|photo|media|folder)/.test(h)) linkCol = c;
  }
  return { idCol: idCol, nameCol: nameCol, linkCol: linkCol };
}

function extractHotelRowRecord_(row, cols, sheet, rowNumber) {
  var driveUrl = '';
  if (cols.linkCol >= 0 && extractDriveFolderId_(row[cols.linkCol])) {
    driveUrl = String(row[cols.linkCol]).trim();
  } else {
    for (var c = 0; c < row.length; c++) {
      if (extractDriveFolderId_(row[c])) {
        driveUrl = String(row[c]).trim();
        break;
      }
    }
  }
  if (!driveUrl) return null;

  var rawId = cols.idCol >= 0 ? String(row[cols.idCol] || '').trim() : '';
  var rawName = cols.nameCol >= 0 ? String(row[cols.nameCol] || '').trim() : '';
  var sheetFallback = sheet ? ('gid-' + sheet.getSheetId() + '-r' + rowNumber) : ('row-' + rowNumber);
  var hotelId = rawId || slugifyHotelId_(rawName, sheetFallback);
  return {
    hotelId: hotelId,
    hotelName: rawName || hotelId,
    driveUrl: driveUrl,
    folderId: extractDriveFolderId_(driveUrl)
  };
}

/**
 * Crawls & syncs a single hotel's Drive folder to R2.
 */
function syncSingleHotelDriveToR2_(hotelId, driveUrl, opts) {
  var folderId = extractDriveFolderId_(driveUrl);
  if (!folderId || !hotelId) {
    return { ok: false, skipped: true, reason: 'INVALID_HOTEL_OR_FOLDER' };
  }
  var scan = scanDriveFolderRecursive_(folderId, opts);
  if (scan.mediaStatus !== 'READY' || !scan.drivePhotos.length) {
    return {
      ok: true,
      hotelId: String(hotelId),
      mediaStatus: scan.mediaStatus,
      totalPhotos: 0,
      totalFolders: scan.trackedFolderIds.length
    };
  }
  var push = pushHotelPhotosToR2Chunked_(hotelId, driveUrl, scan.drivePhotos, scan.trackedFolderIds, opts);
  return {
    ok: Boolean(push.ok),
    hotelId: String(hotelId),
    mediaStatus: scan.mediaStatus,
    totalFolders: scan.trackedFolderIds.length,
    totalPhotos: scan.drivePhotos.length,
    folderSummary: scan.folderSummary,
    push: push
  };
}

/**
 * Syncs all rows containing Drive folder links in a given sheet tab (or active sheet).
 */
function syncSheetAllHotelsDriveToR2_(sheetName, opts) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = sheetName ? ss.getSheetByName(sheetName) : ss.getActiveSheet();
  if (!sheet) return { ok: false, error: 'SHEET_NOT_FOUND' };

  var values = sheet.getDataRange().getValues();
  if (!values || values.length < 2) return { ok: true, synced: 0, skipped: 0 };

  var cols = detectSheetColumns_(values[0]);
  var startedAt = Date.now();
  var budgetMs = Number((opts && opts.timeLimitMs) || TT_DRIVE_R2_CONFIG.TIME_BUDGET_MS);
  var synced = 0;
  var skipped = 0;
  var errors = [];

  for (var r = 1; r < values.length; r++) {
    if (Date.now() - startedAt >= budgetMs) break;
    var rec = extractHotelRowRecord_(values[r], cols, sheet, r + 1);
    if (!rec) {
      skipped++;
      continue;
    }
    var res = syncSingleHotelDriveToR2_(rec.hotelId, rec.driveUrl, opts);
    if (res.ok) synced++;
    else errors.push({ hotelId: rec.hotelId, error: res.error || (res.push && res.push.error) || 'SYNC_FAILED' });
  }

  return { ok: true, sheetName: sheet.getName(), synced: synced, skipped: skipped, errors: errors };
}

/* ============================ Isolated Mutex & Fast Pre-Filter ============================ */

/**
 * Acquires an isolated R2-only mutex stored in CacheService (guarded only for <10ms by DocumentLock).
 * NEVER touches LockService.getScriptLock(), so sheet price/format onEdit/onChange sync in Ma.gs
 * runs 100% independently in parallel without ever blocking or starving.
 */
function ttDriveR2AcquireIsolatedMutex_(ownerTag) {
  var cache = CacheService.getScriptCache();
  var key = TT_DRIVE_R2_CONFIG.MUTEX_CACHE_KEY;
  var ttl = Number(TT_DRIVE_R2_CONFIG.MUTEX_TTL_SEC || 330);
  var token = String(ownerTag || 'r2') + ':' + String(Date.now()) + ':' + String(Math.floor(Math.random() * 1000000));
  var docLock = null;
  try {
    if (typeof LockService !== 'undefined' && LockService && typeof LockService.getDocumentLock === 'function') {
      docLock = LockService.getDocumentLock();
    }
  } catch (_) {
    docLock = null;
  }

  if (docLock) {
    if (!docLock.tryLock(Number(TT_DRIVE_R2_CONFIG.DOC_LOCK_WAIT_MS || 3000))) {
      return '';
    }
    try {
      if (cache.get(key)) return '';
      cache.put(key, token, ttl);
      return token;
    } finally {
      docLock.releaseLock();
    }
  }

  if (cache.get(key)) return '';
  cache.put(key, token, ttl);
  return token;
}

function ttDriveR2ReleaseIsolatedMutex_(token) {
  if (!token) return;
  try {
    var cache = CacheService.getScriptCache();
    var key = TT_DRIVE_R2_CONFIG.MUTEX_CACHE_KEY;
    if (cache.get(key) === token) {
      cache.remove(key);
    }
  } catch (_) {}
}

/**
 * Fast zero-lock pre-filter: returns the first Drive folder URL in the edited range, or '' if none.
 */
function ttExtractDriveUrlFromEditEvent_(e) {
  if (!e) return '';
  if (typeof e.value === 'string') {
    var directId = extractDriveFolderId_(e.value);
    if (directId && /drive\.google\.com/i.test(e.value)) {
      return String(e.value).trim();
    }
  }
  if (!e.range) return '';
  try {
    var rows = typeof e.range.getNumRows === 'function' ? Number(e.range.getNumRows() || 1) : 1;
    var cols = typeof e.range.getNumColumns === 'function' ? Number(e.range.getNumColumns() || 1) : 1;
    if (rows === 1 && cols === 1 && typeof e.range.getDisplayValue === 'function') {
      var singleVal = String(e.range.getDisplayValue() || '').trim();
      if (/drive\.google\.com/i.test(singleVal) && extractDriveFolderId_(singleVal)) {
        return singleVal;
      }
      return '';
    }
    if (rows * cols <= 50 && typeof e.range.getDisplayValues === 'function') {
      var grid = e.range.getDisplayValues();
      for (var r = 0; r < grid.length; r++) {
        for (var c = 0; c < grid[r].length; c++) {
          var cellVal = String(grid[r][c] || '').trim();
          if (/drive\.google\.com/i.test(cellVal) && extractDriveFolderId_(cellVal)) {
            return cellVal;
          }
        }
      }
      return '';
    }
  } catch (_) {}
  return '';
}

/* ============================ Fixed Trigger Handlers (Rule #8) ============================ */

/**
 * Installable onEdit trigger handler (fixed name).
 * Fast pre-filter exits in <20ms with ZERO lock whenever the edited cell has no Google Drive folder link.
 * Never acquires LockService.getScriptLock().
 */
function timesHotelDriveR2OnEdit_(e) {
  if (!e || !e.range) return { skipped: true, reason: 'NO_EVENT_RANGE' };
  var editedDriveUrl = ttExtractDriveUrlFromEditEvent_(e);
  if (!editedDriveUrl) {
    return { skipped: true, reason: 'NO_DRIVE_LINK_IN_EDITED_CELL' };
  }

  var sheet = e.range.getSheet();
  var rowIdx = e.range.getRow();
  if (!sheet || rowIdx < 1) return { skipped: true, reason: 'INVALID_ROW' };

  var mutexToken = ttDriveR2AcquireIsolatedMutex_('onEdit');
  if (!mutexToken) return { skipped: true, reason: 'R2_MUTEX_BUSY' };
  try {
    var lastCol = Math.max(1, sheet.getLastColumn());
    var headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    var targetRow = sheet.getRange(rowIdx, 1, 1, lastCol).getValues()[0];
    var cols = detectSheetColumns_(headerRow);
    var rec = extractHotelRowRecord_(targetRow, cols, sheet, rowIdx);
    if (!rec) {
      rec = {
        hotelId: slugifyHotelId_(sheet.getName(), 'gid-' + sheet.getSheetId()),
        driveUrl: editedDriveUrl
      };
    }
    var res = syncSingleHotelDriveToR2_(rec.hotelId, rec.driveUrl);
    Logger.log('timesHotelDriveR2OnEdit_: ' + JSON.stringify(res));
    return res;
  } finally {
    ttDriveR2ReleaseIsolatedMutex_(mutexToken);
  }
}

/**
 * Installable onChange trigger handler (fixed name).
 * Checks changeType + 15s debounce + Drive link presence BEFORE acquiring the isolated R2 mutex.
 * Never acquires LockService.getScriptLock().
 */
function timesHotelDriveR2OnChange_(e) {
  var changeType = String((e && e.changeType) || '');
  if (changeType && changeType !== 'EDIT' && changeType !== 'INSERT_ROW' && changeType !== 'INSERT_GRID' && changeType !== 'OTHER') {
    return { skipped: true, reason: 'IGNORED_CHANGE_TYPE_' + changeType };
  }

  var cache = CacheService.getScriptCache();
  var debounceKey = TT_DRIVE_R2_CONFIG.ONCHANGE_DEBOUNCE_KEY;
  if (cache.get(debounceKey)) {
    return { skipped: true, reason: 'R2_DEBOUNCED_15S' };
  }

  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  if (!sheet) return { skipped: true, reason: 'NO_ACTIVE_SHEET' };

  // Fast pre-check: skip immediately if active tab has no drive.google.com links at all
  if (typeof sheet.createTextFinder === 'function') {
    var finderHit = sheet.createTextFinder('drive.google.com').findNext();
    if (!finderHit) {
      return { skipped: true, reason: 'NO_DRIVE_LINK_IN_ACTIVE_SHEET' };
    }
  }

  var mutexToken = ttDriveR2AcquireIsolatedMutex_('onChange');
  if (!mutexToken) return { skipped: true, reason: 'R2_MUTEX_BUSY' };
  try {
    cache.put(debounceKey, '1', Number(TT_DRIVE_R2_CONFIG.ONCHANGE_DEBOUNCE_SEC || 15));
    var res = syncSheetAllHotelsDriveToR2_(sheet.getName(), { timeLimitMs: 120000 });
    Logger.log('timesHotelDriveR2OnChange_: ' + JSON.stringify(res));
    return res;
  } finally {
    ttDriveR2ReleaseIsolatedMutex_(mutexToken);
  }
}

/**
 * Daily scheduled full sweep across all tabs with cursor resume so 332+ hotels finish safely within 6 min.
 * Uses isolated R2 mutex (zero ScriptLock contention with Ma.gs).
 */
function timesHotelDriveR2DailySync_() {
  var mutexToken = ttDriveR2AcquireIsolatedMutex_('dailySync');
  if (!mutexToken) return { skipped: true, reason: 'R2_MUTEX_BUSY' };
  try {
    var props = PropertiesService.getScriptProperties();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheets = ss.getSheets();
    var startIdx = Math.max(0, Number(props.getProperty(TT_DRIVE_R2_CONFIG.CURSOR_PROP) || 0) || 0);
    if (startIdx >= sheets.length) startIdx = 0;

    var startedAt = Date.now();
    var syncedTotal = 0;
    var processedSheets = 0;
    var nextIdx = startIdx;

    for (var i = startIdx; i < sheets.length; i++) {
      var elapsed = Date.now() - startedAt;
      if (elapsed >= TT_DRIVE_R2_CONFIG.TIME_BUDGET_MS) break;
      var s = sheets[i];
      if (s.isSheetHidden && s.isSheetHidden()) {
        nextIdx = i + 1;
        continue;
      }
      var r = syncSheetAllHotelsDriveToR2_(s.getName(), {
        timeLimitMs: Math.max(15000, TT_DRIVE_R2_CONFIG.TIME_BUDGET_MS - elapsed)
      });
      if (r && r.ok) syncedTotal += Number(r.synced || 0);
      processedSheets++;
      nextIdx = i + 1;
    }

    if (nextIdx >= sheets.length) {
      props.deleteProperty(TT_DRIVE_R2_CONFIG.CURSOR_PROP);
    } else {
      props.setProperty(TT_DRIVE_R2_CONFIG.CURSOR_PROP, String(nextIdx));
    }

    var summary = {
      ok: true,
      processedSheets: processedSheets,
      totalSheets: sheets.length,
      syncedTotal: syncedTotal,
      completed: nextIdx >= sheets.length,
      nextSheetIndex: nextIdx
    };
    Logger.log('timesHotelDriveR2DailySync_: ' + JSON.stringify(summary));
    return summary;
  } finally {
    ttDriveR2ReleaseIsolatedMutex_(mutexToken);
  }
}

/**
 * One-touch idempotent trigger installer (removes existing copies of the 3 fixed handlers first).
 */
function installHotelDriveR2Triggers() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var handlerMap = {};
  for (var i = 0; i < TT_DRIVE_R2_FIXED_HANDLERS.length; i++) {
    handlerMap[TT_DRIVE_R2_FIXED_HANDLERS[i]] = true;
  }

  var existing = ScriptApp.getProjectTriggers();
  for (var j = 0; j < existing.length; j++) {
    if (handlerMap[existing[j].getHandlerFunction()]) {
      ScriptApp.deleteTrigger(existing[j]);
    }
  }

  ScriptApp.newTrigger('timesHotelDriveR2OnEdit_')
    .forSpreadsheet(ss)
    .onEdit()
    .create();

  ScriptApp.newTrigger('timesHotelDriveR2OnChange_')
    .forSpreadsheet(ss)
    .onChange()
    .create();

  ScriptApp.newTrigger('timesHotelDriveR2DailySync_')
    .timeBased()
    .atHour(2)
    .nearMinute(15)
    .everyDays(1)
    .inTimezone(TT_DRIVE_R2_CONFIG.TIMEZONE)
    .create();

  Logger.log('Installed 3 fixed triggers: ' + TT_DRIVE_R2_FIXED_HANDLERS.join(', '));
}

/**
 * Removes all triggers installed by installHotelDriveR2Triggers().
 */
function removeHotelDriveR2Triggers() {
  var handlerMap = {};
  for (var i = 0; i < TT_DRIVE_R2_FIXED_HANDLERS.length; i++) {
    handlerMap[TT_DRIVE_R2_FIXED_HANDLERS[i]] = true;
  }
  var removed = 0;
  var existing = ScriptApp.getProjectTriggers();
  for (var j = 0; j < existing.length; j++) {
    if (handlerMap[existing[j].getHandlerFunction()]) {
      ScriptApp.deleteTrigger(existing[j]);
      removed++;
    }
  }
  Logger.log('Removed triggers: ' + removed);
  return removed;
}
