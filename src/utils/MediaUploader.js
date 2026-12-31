/* TimesTravelCTV v6.8.33 | Unified WebP Media Uploader (<=280KB -> POST /api/media-upload -> Dual R2/GDrive, with GAS fallback).
 * Eliminates raw Base64 bloat inside Firestore portal_public/design & landtours_index!
 * - Forwards X-TT-Pilot-Persona header when active
 * - Localizes 100% technical error codes (never leaks raw SERVICE_UNAVAILABLE)
 */
import { compressImageFile, blobToDataUrl } from './ImageCompressor.js';
import { normalizeMediaUrl } from '../FirestoreCatalog.js';

export async function runWithConcurrency(items, concurrency = 3, taskFn, { stopOnError = true } = {}) {
  const list = Array.isArray(items) ? items : Array.from(items || []);
  if (!list.length) return [];
  const limit = Math.max(1, Math.min(list.length, Math.floor(Number(concurrency) || 3)));
  const results = new Array(list.length);
  let nextIdx = 0;
  let firstError = null;
  let aborted = false;

  const worker = async () => {
    while (true) {
      if (aborted) return;
      const idx = nextIdx++;
      if (idx >= list.length) return;
      try {
        results[idx] = await taskFn(list[idx], idx);
      } catch (err) {
        if (!firstError) firstError = err;
        if (stopOnError) {
          aborted = true;
          return;
        }
        results[idx] = { ok: false, error: err };
      }
    }
  };

  const workers = [];
  for (let i = 0; i < limit; i++) workers.push(worker());
  await Promise.all(workers);
  if (stopOnError && firstError) throw firstError;
  return results;
}

export const MEDIA_PRESETS = Object.freeze({
  banner: { maxDim: 1280, quality: 0.82, maxBytes: 280 * 1024, folder: 'banners' },
  block: { maxDim: 1200, quality: 0.80, maxBytes: 280 * 1024, folder: 'blocks' },
  hotel: { maxDim: 1600, quality: 0.82, maxBytes: 380 * 1024, folder: 'hotels' },
  card: { maxDim: 900, quality: 0.84, maxBytes: 180 * 1024, folder: 'hotels' },
  ticket: { maxDim: 1200, quality: 0.82, maxBytes: 280 * 1024, folder: 'tickets' },
  logo: { maxDim: 640, quality: 0.85, maxBytes: 140 * 1024, folder: 'brand' },
  tour: { maxDim: 1100, quality: 0.80, maxBytes: 260 * 1024, folder: 'landtours' },
  anim: { maxDim: 1600, quality: 0.9, maxBytes: 1500 * 1024, folder: 'anim' }
});

export function isEdgeUploadOrigin() {
  const host = String(globalThis.location?.hostname || '');
  return /(?:^|\.)timestravel\.vn$|pages\.dev$|^localhost$|^127\.0\.0\.1$/i.test(host);
}

function readClientPilotPersona() {
  try {
    return String(globalThis?.sessionStorage?.getItem('tt_ops_pilot_persona') || '').trim().toLowerCase();
  } catch (_) {
    return '';
  }
}

function buildMediaAuthHeaders(token, { includeJsonContentType = true } = {}) {
  const headers = {
    Authorization: 'Bearer ' + token
  };
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const persona = readClientPilotPersona();
  if (persona) {
    headers['X-TT-Pilot-Persona'] = persona;
  }
  return headers;
}

const VI_MEDIA_ERROR_MAP = Object.freeze({
  AUTH_REQUIRED: 'Vui lòng đăng nhập Quản trị viên để tải hoặc chỉnh sửa ảnh.',
  INVALID_AUTH_TOKEN: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.',
  ACCOUNT_LOGIN_LOCKED: 'Tài khoản đang bị tạm khóa đăng nhập.',
  FORBIDDEN: 'Tài khoản hoặc chế độ xem thử hiện tại không có quyền tải hoặc sửa ảnh.',
  FORBIDDEN_HOTEL_MEDIA: 'Chỉ Quản trị viên hoặc nhân sự Sản phẩm được cấp quyền mới được sửa ảnh.',
  PILOT_PERSONA_MEDIA_BLOCKED: 'Đang bật chế độ xem thử vai trò — không được tải hoặc chỉnh sửa ảnh.',
  SERVICE_UNAVAILABLE: 'Dịch vụ lưu trữ ảnh tạm thời gián đoạn. Vui lòng bấm Thử lại sau vài giây.',
  EDGE_SA_NOT_CONFIGURED: 'Hệ thống xác thực máy chủ ảnh đang tạm bảo trì. Vui lòng báo quản trị viên.',
  R2_BINDING_NOT_CONFIGURED: 'Kho lưu trữ ảnh Cloudflare R2 chưa sẵn sàng trên máy chủ. Vui lòng thử lại sau.',
  R2_UNAVAILABLE: 'Kho lưu trữ ảnh R2 đang tạm gián đoạn. Vui lòng thử lại sau ít giây.',
  MEDIA_WRITE_FAILED: 'Không lưu được dữ liệu ảnh xuống máy chủ. Vui lòng bấm Thử lại.',
  UPSTREAM_READ_FAILED: 'Không thể kiểm tra quyền quản trị lúc này. Vui lòng thử lại.',
  UPSTREAM_WRITE_FAILED: 'Không thể cập nhật dữ liệu ảnh lúc này. Vui lòng thử lại.',
  UNSUPPORTED_IMAGE_FORMAT: 'Định dạng ảnh chưa được hỗ trợ (chỉ nhận WebP, JPG, PNG, GIF).',
  IMAGE_TOO_LARGE: 'Dung lượng ảnh vượt quá giới hạn cho phép. Vui lòng chọn ảnh nhẹ hơn.',
  SSRF_URL_BLOCKED: 'Đường dẫn ảnh không hợp lệ hoặc bị chặn vì lý do bảo mật (chỉ nhận link HTTPS công khai).',
  TOO_MANY_REDIRECTS: 'Đường dẫn ảnh chuyển hướng quá nhiều lần. Vui lòng dùng link ảnh trực tiếp.',
  DRIVE_FOLDER_NOT_SINGLE_IMAGE: 'Đây là link thư mục Google Drive. Vui lòng dán link từng file ảnh riêng lẻ.',
  DRIVE_IMPORT_FAILED: 'Không tải được ảnh từ đường dẫn Drive/HTTPS. Kiểm tra quyền chia sẻ công khai.',
  GDRIVE_UPLOAD_FAILED: 'Không tải được ảnh sang kho Google Drive dự phòng. Vui lòng thử lại.',
  GAS_URL_NOT_CONFIGURED: 'Kênh dự phòng Google Drive chưa được cấu hình. Vui lòng thử lại sau.',
  INVALID_MEDIA_KEY: 'Mã tệp ảnh cần xóa không hợp lệ.',
  INVALID_JSON: 'Dữ liệu yêu cầu tải ảnh không hợp lệ.'
});

export function localizeMediaError(rawCodeOrMessage, httpStatus = 0) {
  const raw = String(rawCodeOrMessage || '').trim();
  if (raw) {
    const upperKey = raw.toUpperCase().replace(/[^A-Z0-9_]/g, '');
    if (VI_MEDIA_ERROR_MAP[upperKey]) {
      return VI_MEDIA_ERROR_MAP[upperKey];
    }
    if (/SERVICE_UNAVAILABLE/i.test(raw)) {
      return VI_MEDIA_ERROR_MAP.SERVICE_UNAVAILABLE;
    }
    if (/R2_BINDING_NOT_CONFIGURED/i.test(raw)) {
      return VI_MEDIA_ERROR_MAP.R2_BINDING_NOT_CONFIGURED;
    }
    if (/MEDIA_WRITE_FAILED/i.test(raw)) {
      return VI_MEDIA_ERROR_MAP.MEDIA_WRITE_FAILED;
    }
    if (/EDGE_SA_NOT_CONFIGURED/i.test(raw)) {
      return VI_MEDIA_ERROR_MAP.EDGE_SA_NOT_CONFIGURED;
    }
    if (/^[A-Z0-9_]{3,}$/.test(raw)) {
      if (httpStatus === 503) return VI_MEDIA_ERROR_MAP.SERVICE_UNAVAILABLE;
      if (httpStatus === 401) return VI_MEDIA_ERROR_MAP.AUTH_REQUIRED;
      if (httpStatus === 403) return VI_MEDIA_ERROR_MAP.FORBIDDEN;
      if (httpStatus === 413) return VI_MEDIA_ERROR_MAP.IMAGE_TOO_LARGE;
      return 'Không thể xử lý tải ảnh lúc này. Vui lòng thử lại.';
    }
    if (!/^HTTP\s*\d+$/i.test(raw)) {
      return raw;
    }
  }
  if (httpStatus === 401) return VI_MEDIA_ERROR_MAP.AUTH_REQUIRED;
  if (httpStatus === 403) return VI_MEDIA_ERROR_MAP.FORBIDDEN;
  if (httpStatus === 413) return VI_MEDIA_ERROR_MAP.IMAGE_TOO_LARGE;
  if (httpStatus === 503) return VI_MEDIA_ERROR_MAP.SERVICE_UNAVAILABLE;
  if (httpStatus >= 500) return 'Máy chủ ảnh đang gặp sự cố tạm thời. Vui lòng bấm Thử lại.';
  return 'Lỗi kết nối máy chủ ảnh. Vui lòng kiểm tra mạng và bấm Thử lại.';
}

/**
 * Compresses an image File to WebP (<= maxBytes) and uploads to /api/media-upload (Dual R2/GDrive).
 * Falls back cleanly to GAS uploadWebMedia if Edge endpoint is unavailable (e.g. legacy GitHub Pages preview).
 * Never embeds giant Base64 blobs into Firestore unless allowTinyInlineFallback is explicitly true and <= 42 KB.
 */
export async function compressAndUploadMedia(file, {
  preset = 'banner',
  maxDim,
  quality,
  maxBytes,
  aspectRatio = 0,
  cropRect = null,
  folder,
  idToken = null,
  getAdminToken = null,
  webhookUrl = '',
  firestore = null,
  fetcher = (...a) => globalThis.fetch(...a),
  allowTinyInlineFallback = false,
  onProgress = null
} = {}) {
  const cfg = MEDIA_PRESETS[preset] || MEDIA_PRESETS.banner;
  const targetMaxDim = maxDim ?? cfg.maxDim;
  const targetQuality = quality ?? cfg.quality;
  const targetMaxBytes = maxBytes ?? cfg.maxBytes;
  const targetFolder = folder || cfg.folder;

  const token = idToken || (typeof getAdminToken === 'function' ? await getAdminToken().catch(() => null) : null);
  const canUseBinaryForm = typeof FormData === 'function' && typeof Blob === 'function';
  const preferBinaryEdge = Boolean(token && isEdgeUploadOrigin() && canUseBinaryForm);

  onProgress?.('Đang nén ảnh sang WebP siêu nhẹ…');
  const compressed = await compressImageFile(file, {
    maxDim: targetMaxDim,
    quality: targetQuality,
    maxBytes: targetMaxBytes,
    maxAnimBytes: 1_500_000,
    aspectRatio,
    cropRect,
    skipDataUrl: preferBinaryEdge
  });

  const ensureCompressedDataUrl = async () => {
    if (compressed.dataUrl) return compressed.dataUrl;
    if (compressed.blob) {
      compressed.dataUrl = await blobToDataUrl(compressed.blob);
      return compressed.dataUrl;
    }
    return '';
  };

  let lastErrorDetail = '';
  let lastRawCode = '';
  let lastHttpStatus = 0;

  // 1. Primary path: Cloudflare Edge Dual-Driver Gateway (/api/media-upload -> R2 / GDrive / Dual)
  if (token && isEdgeUploadOrigin()) {
    onProgress?.(`Đang tải ảnh ${compressed.animated ? 'động' : 'WebP'} (${Math.round(compressed.byteSize / 1024)} KB) lên máy chủ…`);
    const postJsonEdge = async () => {
      const dataUrl = await ensureCompressedDataUrl();
      return fetcher('/api/media-upload', {
        method: 'POST',
        headers: buildMediaAuthHeaders(token, { includeJsonContentType: true }),
        body: JSON.stringify({
          dataUrl,
          fileName: compressed.fileName,
          folder: targetFolder
        })
      });
    };
    try {
      let res = null;
      let json = null;
      if (preferBinaryEdge && compressed.blob) {
        const fd = new FormData();
        fd.append('file', compressed.blob, compressed.fileName);
        fd.append('folder', targetFolder);
        fd.append('fileName', compressed.fileName);
        try {
          res = await fetcher('/api/media-upload', {
            method: 'POST',
            headers: buildMediaAuthHeaders(token, { includeJsonContentType: false }),
            body: fd
          });
          json = await res.json().catch(() => null);
          if (!res.ok && (res.status === 415 || json?.error === 'INVALID_JSON')) {
            res = await postJsonEdge();
            json = await res.json().catch(() => null);
          }
        } catch (binErr) {
          if (binErr instanceof SyntaxError || /JSON/i.test(String(binErr?.message || ''))) {
            res = await postJsonEdge();
            json = await res.json().catch(() => null);
          } else {
            throw binErr;
          }
        }
      } else {
        res = await postJsonEdge();
        json = await res.json().catch(() => null);
      }

      if (res.ok && json?.ok && json.url) {
        return {
          ok: true,
          url: normalizeMediaUrl(json.url) || json.url,
          driver: json.driver || 'edge',
          r2Url: json.r2Url || null,
          driveUrl: json.driveUrl || null,
          key: json.key || '',
          byteSize: compressed.byteSize,
          width: compressed.width,
          height: compressed.height,
          mime: compressed.mime,
          animated: Boolean(compressed.animated)
        };
      }
      lastHttpStatus = Number(res.status || 0);
      lastRawCode = String(json?.error || '').trim();
      if (res.status === 401 || res.status === 403) {
        const msg = localizeMediaError(json?.message || json?.reason || json?.error, res.status);
        throw Object.assign(new Error(msg), { status: res.status, code: json?.error || 'FORBIDDEN' });
      }
      lastErrorDetail = localizeMediaError(json?.message || json?.error || `HTTP ${res.status}`, res.status);
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) throw err;
      lastErrorDetail = localizeMediaError(err?.message || 'Lỗi kết nối máy chủ ảnh R2', lastHttpStatus);
      // Fall through to GAS fallback if Edge route is not mounted
    }
  }

  // 2. Fallback path: Direct GAS Web App uploadWebMedia (for GitHub Pages legacy mirror)
  if (token && webhookUrl && firestore && typeof firestore.uploadWebMedia === 'function') {
    onProgress?.(`Đang tải ảnh ${compressed.animated ? 'động' : 'WebP'} (${Math.round(compressed.byteSize / 1024)} KB) sang Google Drive…`);
    try {
      const dataUrl = await ensureCompressedDataUrl();
      const up = await firestore.uploadWebMedia(webhookUrl, token, dataUrl, compressed.fileName);
      const rawUrl = up?.url || up?.result?.url || '';
      if (up?.ok && rawUrl) {
        return {
          ok: true,
          url: normalizeMediaUrl(rawUrl) || rawUrl,
          driver: 'gas_gdrive',
          byteSize: compressed.byteSize,
          width: compressed.width,
          height: compressed.height,
          mime: compressed.mime,
          animated: Boolean(compressed.animated)
        };
      }
      if (up?.error) {
        lastRawCode = String(up.error).trim();
        lastErrorDetail = localizeMediaError(up.error);
      }
    } catch (err) {
      if (!lastErrorDetail && err?.message) lastErrorDetail = localizeMediaError(err.message);
    }
  }

  // 3. Controlled tiny inline fallback (disabled by default; strictly requires explicit opt-in and <= 42 KB)
  if (allowTinyInlineFallback === true && compressed.byteSize <= 42 * 1024) {
    const dataUrl = await ensureCompressedDataUrl();
    return {
      ok: true,
      url: dataUrl,
      driver: 'inline_tiny',
      byteSize: compressed.byteSize,
      width: compressed.width,
      height: compressed.height,
      mime: compressed.mime,
      animated: Boolean(compressed.animated)
    };
  }

  const knownTechnicalCodes = new Set([
    'SERVICE_UNAVAILABLE',
    'EDGE_SA_NOT_CONFIGURED',
    'R2_BINDING_NOT_CONFIGURED',
    'MEDIA_WRITE_FAILED',
    'UPSTREAM_READ_FAILED',
    'UPSTREAM_WRITE_FAILED',
    'AUTH_REQUIRED',
    'INVALID_AUTH_TOKEN',
    'FORBIDDEN',
    'FORBIDDEN_HOTEL_MEDIA',
    'PILOT_PERSONA_MEDIA_BLOCKED'
  ]);
  const upperRaw = String(lastRawCode || '').trim().toUpperCase();
  const detailText = upperRaw && !knownTechnicalCodes.has(upperRaw) && /^[A-Z0-9_]{3,}$/.test(upperRaw)
    ? `${lastErrorDetail} [${upperRaw}]`
    : lastErrorDetail;
  const rawSuffix = detailText ? ` (${detailText})` : '';
  throw Object.assign(
    new Error(`Không thể tải ảnh lên kho lưu trữ R2/Drive${rawSuffix}. Vui lòng bấm "Thử tải ảnh lại" hoặc dán link ảnh HTTPS trực tiếp.`),
    { code: 'MEDIA_UPLOAD_FAILED', serverCode: lastRawCode || undefined, detail: lastErrorDetail }
  );
}

/**
 * Server-side Google Drive / HTTPS image import directly into Cloudflare R2 (/api/media-upload action=import_drive_url).
 */
export async function importDriveImageToMedia(sourceUrl, {
  folder = 'hotels',
  fileName = 'drive_img',
  idToken = null,
  getAdminToken = null,
  fetcher = (...a) => globalThis.fetch(...a)
} = {}) {
  const cleanSrc = String(sourceUrl || '').trim();
  if (!cleanSrc || !/^https?:\/\//i.test(cleanSrc)) {
    throw Object.assign(new Error('Vui lòng dán đường dẫn ảnh hợp lệ (https://...).'), { status: 400 });
  }
  const token = idToken || (typeof getAdminToken === 'function' ? await getAdminToken().catch(() => null) : null);
  if (!token) {
    throw Object.assign(new Error('Vui lòng đăng nhập Quản trị viên để nhập ảnh vào kho R2.'), { status: 401 });
  }
  if (!isEdgeUploadOrigin()) {
    const norm = normalizeMediaUrl(cleanSrc) || cleanSrc;
    return { ok: true, url: norm, driver: 'direct_normalize' };
  }
  const res = await fetcher('/api/media-upload', {
    method: 'POST',
    headers: buildMediaAuthHeaders(token),
    body: JSON.stringify({
      action: 'import_drive_url',
      sourceUrl: cleanSrc,
      folder,
      fileName
    })
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok || !json.url) {
    throw Object.assign(
      new Error(localizeMediaError(json?.message || json?.reason || json?.error, res.status)),
      { status: res.status, code: json?.error || 'DRIVE_IMPORT_FAILED' }
    );
  }
  return {
    ok: true,
    url: normalizeMediaUrl(json.url) || json.url,
    driver: json.driver || 'r2',
    key: json.key || '',
    driveId: json.driveId || null,
    byteSize: Number(json.byteSize || 0)
  };
}

/**
 * Deletes an uploaded R2 object cleanly via /api/media-upload action=delete_r2.
 */
export async function deleteUploadedR2Media(mediaUrl, {
  idToken = null,
  getAdminToken = null,
  fetcher = (...a) => globalThis.fetch(...a)
} = {}) {
  const raw = String(mediaUrl || '').trim();
  const m = /\/api\/media-img\?(?:[^#]*&)?k=([^&#]+)/i.exec(raw);
  if (!m) return { ok: false, skipped: true };
  let key = '';
  try { key = decodeURIComponent(m[1]); } catch { key = m[1]; }
  const token = idToken || (typeof getAdminToken === 'function' ? await getAdminToken().catch(() => null) : null);
  if (!token || !key || !isEdgeUploadOrigin()) return { ok: false, skipped: true };
  const res = await fetcher('/api/media-upload', {
    method: 'POST',
    headers: buildMediaAuthHeaders(token),
    body: JSON.stringify({ action: 'delete_r2', key })
  });
  return res.json().catch(() => ({ ok: res.ok }));
}
