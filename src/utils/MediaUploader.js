/* TimesTravelCTV v6.2 | Unified WebP Media Uploader (<=280KB -> POST /api/media-upload -> Dual R2/GDrive, with GAS fallback).
 * Eliminates raw Base64 bloat inside Firestore portal_public/design & landtours_index!
 */
import { compressImageFile } from './ImageCompressor.js';
import { normalizeMediaUrl } from '../FirestoreCatalog.js';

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

  onProgress?.('Đang nén ảnh sang WebP siêu nhẹ…');
  const compressed = await compressImageFile(file, {
    maxDim: targetMaxDim,
    quality: targetQuality,
    maxBytes: targetMaxBytes,
    maxAnimBytes: 1_500_000,
    aspectRatio,
    cropRect
  });

  const token = idToken || (typeof getAdminToken === 'function' ? await getAdminToken().catch(() => null) : null);
  let lastErrorDetail = '';

  // 1. Primary path: Cloudflare Edge Dual-Driver Gateway (/api/media-upload -> R2 / GDrive / Dual)
  if (token && isEdgeUploadOrigin()) {
    onProgress?.(`Đang tải ảnh ${compressed.animated ? 'động' : 'WebP'} (${Math.round(compressed.byteSize / 1024)} KB) lên máy chủ…`);
    try {
      const res = await fetcher('/api/media-upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify({
          dataUrl: compressed.dataUrl,
          fileName: compressed.fileName,
          folder: targetFolder
        })
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok && json.url) {
        return {
          ok: true,
          url: normalizeMediaUrl(json.url) || json.url,
          driver: json.driver || 'edge',
          r2Url: json.r2Url || null,
          driveUrl: json.driveUrl || null,
          byteSize: compressed.byteSize,
          width: compressed.width,
          height: compressed.height,
          mime: compressed.mime,
          animated: Boolean(compressed.animated)
        };
      }
      if (res.status === 401 || res.status === 403) {
        throw Object.assign(new Error('Vui lòng đăng nhập Quản trị viên để tải ảnh.'), { status: res.status });
      }
      lastErrorDetail = String(json?.message || json?.error || `HTTP ${res.status}`).trim();
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) throw err;
      lastErrorDetail = String(err?.message || 'Lỗi kết nối máy chủ ảnh R2').trim();
      // Fall through to GAS fallback if Edge route is not mounted
    }
  }

  // 2. Fallback path: Direct GAS Web App uploadWebMedia (for GitHub Pages legacy mirror)
  if (token && webhookUrl && firestore && typeof firestore.uploadWebMedia === 'function') {
    onProgress?.(`Đang tải ảnh ${compressed.animated ? 'động' : 'WebP'} (${Math.round(compressed.byteSize / 1024)} KB) sang Google Drive…`);
    try {
      const up = await firestore.uploadWebMedia(webhookUrl, token, compressed.dataUrl, compressed.fileName);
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
      if (up?.error) lastErrorDetail = String(up.error).trim();
    } catch (err) {
      if (!lastErrorDetail && err?.message) lastErrorDetail = String(err.message).trim();
    }
  }

  // 3. Controlled tiny inline fallback (disabled by default; strictly requires explicit opt-in and <= 42 KB)
  if (allowTinyInlineFallback === true && compressed.byteSize <= 42 * 1024) {
    return {
      ok: true,
      url: compressed.dataUrl,
      driver: 'inline_tiny',
      byteSize: compressed.byteSize,
      width: compressed.width,
      height: compressed.height,
      mime: compressed.mime,
      animated: Boolean(compressed.animated)
    };
  }

  const reasonSuffix = lastErrorDetail ? ` (${lastErrorDetail})` : '';
  throw Object.assign(
    new Error(`Không thể tải ảnh lên kho lưu trữ R2/Drive${reasonSuffix}. Vui lòng bấm "Thử tải ảnh lại" hoặc dán link ảnh HTTPS trực tiếp.`),
    { code: 'MEDIA_UPLOAD_FAILED', detail: lastErrorDetail }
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
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token
    },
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
      new Error(json?.message || json?.error || `Không nhập được ảnh từ Drive (HTTP ${res.status}).`),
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
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token
    },
    body: JSON.stringify({ action: 'delete_r2', key })
  });
  return res.json().catch(() => ({ ok: res.ok }));
}
