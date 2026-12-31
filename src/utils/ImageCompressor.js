/* TimesTravelCTV v6.2 | Client-Side WebP Image Compressor (<=1600px, adaptive maxBytes <=280KB, Canvas 4-ratio Crop, JPEG fallback) + Batch Packer. */

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(Error('BLOB_READ_FAILED'));
    fr.onload = () => resolve(String(fr.result || ''));
    fr.readAsDataURL(blob);
  });
}

let _webpEncodeSupported = null;
let _webpDetectPromise = null;

export function resetWebpSupportCacheForTest() {
  _webpEncodeSupported = null;
  _webpDetectPromise = null;
}

export async function detectWebpEncodeSupport() {
  if (_webpEncodeSupported !== null) return _webpEncodeSupported;
  if (_webpDetectPromise) return _webpDetectPromise;
  _webpDetectPromise = (async () => {
    try {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
        _webpEncodeSupported = false;
        return false;
      }
      const probe = document.createElement('canvas');
      probe.width = 2;
      probe.height = 2;
      const blob = await canvasToBlob(probe, 'image/webp', 0.8);
      _webpEncodeSupported = Boolean(blob && blob.type === 'image/webp');
      return _webpEncodeSupported;
    } catch (_) {
      _webpEncodeSupported = false;
      return false;
    } finally {
      _webpDetectPromise = null;
    }
  })();
  return _webpDetectPromise;
}

function loadBitmapOrImage(file) {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file).then(bmp => ({
      width: bmp.width,
      height: bmp.height,
      draw: (ctx, sx, sy, sw, sh, dx, dy, dw, dh) => ctx.drawImage(bmp, sx, sy, sw, sh, dx, dy, dw, dh),
      release: () => { try { bmp.close?.(); } catch (_) {} }
    })).catch(() => loadViaImageElement(file));
  }
  return loadViaImageElement(file);
}

function loadViaFileReader(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(Error('FILE_READ_FAILED'));
    fr.onload = () => {
      const img = new Image();
      img.onload = () => resolve({
        width: img.naturalWidth || img.width || 1,
        height: img.naturalHeight || img.height || 1,
        draw: (ctx, sx, sy, sw, sh, dx, dy, dw, dh) => ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh),
        release: () => {}
      });
      img.onerror = () => reject(Error('IMAGE_DECODE_FAILED'));
      img.src = String(fr.result || '');
    };
    fr.readAsDataURL(file);
  });
}

function loadViaImageElement(file) {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    return new Promise((resolve, reject) => {
      let objectUrl = '';
      try {
        objectUrl = URL.createObjectURL(file);
      } catch (_) {
        loadViaFileReader(file).then(resolve, reject);
        return;
      }
      const revoke = () => {
        if (objectUrl) {
          try { URL.revokeObjectURL?.(objectUrl); } catch (_) {}
          objectUrl = '';
        }
      };
      const img = new Image();
      img.onload = () => resolve({
        width: img.naturalWidth || img.width || 1,
        height: img.naturalHeight || img.height || 1,
        draw: (ctx, sx, sy, sw, sh, dx, dy, dw, dh) => ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh),
        release: revoke
      });
      img.onerror = () => {
        revoke();
        reject(Error('IMAGE_DECODE_FAILED'));
      };
      img.src = objectUrl;
    });
  }
  return loadViaFileReader(file);
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob(b => resolve(b || null), mime, quality);
    } else {
      resolve(null);
    }
  });
}

/**
 * Computes centered crop rectangle for a target aspect ratio (e.g. 16/10, 4/3, 1, 16/9)
 * or clamps an explicit normalized cropRect { x, y, w, h } in [0..1].
 */
export function computeCropRect(srcW, srcH, { aspectRatio = 0, cropRect = null } = {}) {
  const sw0 = Math.max(1, Number(srcW) || 1);
  const sh0 = Math.max(1, Number(srcH) || 1);
  if (cropRect && typeof cropRect === 'object' && cropRect.w > 0 && cropRect.h > 0) {
    const isNorm = cropRect.w <= 1.01 && cropRect.h <= 1.01 && cropRect.x <= 1 && cropRect.y <= 1;
    const sx = Math.max(0, Math.min(sw0 - 1, Math.round(isNorm ? cropRect.x * sw0 : cropRect.x)));
    const sy = Math.max(0, Math.min(sh0 - 1, Math.round(isNorm ? cropRect.y * sh0 : cropRect.y)));
    const sw = Math.max(1, Math.min(sw0 - sx, Math.round(isNorm ? cropRect.w * sw0 : cropRect.w)));
    const sh = Math.max(1, Math.min(sh0 - sy, Math.round(isNorm ? cropRect.h * sh0 : cropRect.h)));
    return { sx, sy, sw, sh };
  }
  if (Number.isFinite(aspectRatio) && aspectRatio > 0) {
    const curRatio = sw0 / sh0;
    if (Math.abs(curRatio - aspectRatio) > 0.01) {
      if (curRatio > aspectRatio) {
        const sw = Math.max(1, Math.round(sh0 * aspectRatio));
        const sx = Math.max(0, Math.round((sw0 - sw) / 2));
        return { sx, sy: 0, sw, sh: sh0 };
      }
      const sh = Math.max(1, Math.round(sw0 / aspectRatio));
      const sy = Math.max(0, Math.round((sh0 - sh) / 2));
      return { sx: 0, sy, sw: sw0, sh };
    }
  }
  return { sx: 0, sy: 0, sw: sw0, sh: sh0 };
}

async function encodeCanvasBest(canvas, quality, { skipDataUrl = false } = {}) {
  const supportsWebp = await detectWebpEncodeSupport();
  let blob = null;
  if (supportsWebp) {
    blob = await canvasToBlob(canvas, 'image/webp', quality);
    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    }
  } else {
    blob = await canvasToBlob(canvas, 'image/jpeg', quality);
  }
  if (blob) {
    const dataUrl = skipDataUrl ? '' : await blobToDataUrl(blob);
    return { blob, dataUrl, byteSize: blob.size, mime: blob.type || 'image/jpeg' };
  }
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return { blob: null, dataUrl, byteSize: Math.round((dataUrl.length * 3) / 4), mime: 'image/jpeg' };
}

function toUint8Array(buf) {
  if (!buf) return null;
  if (buf instanceof Uint8Array) return buf;
  if (ArrayBuffer.isView(buf)) return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf instanceof ArrayBuffer || Object.prototype.toString.call(buf) === '[object ArrayBuffer]') {
    return new Uint8Array(buf);
  }
  return null;
}

function matchAscii4(u8, offset, str) {
  return (
    offset + 4 <= u8.length &&
    u8[offset] === str.charCodeAt(0) &&
    u8[offset + 1] === str.charCodeAt(1) &&
    u8[offset + 2] === str.charCodeAt(2) &&
    u8[offset + 3] === str.charCodeAt(3)
  );
}

function isGifHeader(u8) {
  return (
    u8.length >= 6 &&
    u8[0] === 0x47 &&
    u8[1] === 0x49 &&
    u8[2] === 0x46 &&
    u8[3] === 0x38 &&
    (u8[4] === 0x37 || u8[4] === 0x39) &&
    u8[5] === 0x61
  );
}

function isWebpContainer(u8) {
  return u8.length >= 12 && matchAscii4(u8, 0, 'RIFF') && matchAscii4(u8, 8, 'WEBP');
}

/**
 * Pure binary header detector for animated GIF (GIF87a/GIF89a) and animated WebP (VP8X animation bit or ANIM/ANMF chunks).
 */
export function isAnimatedImageBuffer(buf) {
  const u8 = toUint8Array(buf);
  if (!u8 || u8.length < 6) return false;
  if (isGifHeader(u8)) return true;
  if (!isWebpContainer(u8)) return false;

  if (u8.length > 20 && matchAscii4(u8, 12, 'VP8X') && (u8[20] & 0x02) !== 0) {
    return true;
  }

  const limit = Math.min(u8.length, 65536);
  let offset = 12;
  while (offset + 8 <= limit) {
    if (matchAscii4(u8, offset, 'ANIM') || matchAscii4(u8, offset, 'ANMF')) {
      return true;
    }
    const chunkSize = (
      u8[offset + 4] |
      (u8[offset + 5] << 8) |
      (u8[offset + 6] << 16) |
      (u8[offset + 7] << 24)
    ) >>> 0;
    const paddedSize = chunkSize + (chunkSize & 1);
    const nextOffset = offset + 8 + paddedSize;
    if (nextOffset <= offset) break;
    offset = nextOffset;
  }
  return false;
}

export async function compressImageFile(file, opts = {}) {
  const {
    maxDim = 1600,
    quality = 0.82,
    maxBytes = 0,
    aspectRatio = 0,
    cropRect = null,
    skipDataUrl = false
  } = opts || {};
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw Error('NOT_AN_IMAGE');
  }

  const fileMime = String(file.type || '').toLowerCase();
  const shouldInspectHeader = fileMime === 'image/gif' || fileMime === 'image/webp' || fileMime === '';
  let buf = null;
  let hasHeaderReader = false;
  if (shouldInspectHeader) {
    if (typeof file.slice === 'function') {
      const headSlice = file.slice(0, 65536);
      if (headSlice && typeof headSlice.arrayBuffer === 'function') {
        hasHeaderReader = true;
        try {
          buf = await headSlice.arrayBuffer();
        } catch (_) {
          buf = null;
        }
      }
    }
    if (!hasHeaderReader && typeof file.arrayBuffer === 'function') {
      hasHeaderReader = true;
      try {
        buf = await file.arrayBuffer();
      } catch (_) {
        buf = null;
      }
    }
  }
  const isAnimated = buf ? isAnimatedImageBuffer(buf) : (!hasHeaderReader && fileMime === 'image/gif');
  if (isAnimated) {
    const maxAnimBytes = Number(opts?.maxAnimBytes) || 1_500_000;
    const rawSize = Number(file.size || 0);
    if (rawSize > maxAnimBytes) {
      throw Error('Ảnh động GIF/WebP vượt quá 1.5 MB. Vui lòng chọn tệp nhẹ hơn hoặc dán link trực tiếp.');
    }
    const animBlob = (typeof Blob === 'function' && file instanceof Blob) ? file : null;
    const dataUrl = (skipDataUrl && animBlob) ? '' : await blobToDataUrl(file);
    const u8 = toUint8Array(buf);
    const isGif = (u8 && isGifHeader(u8)) || fileMime === 'image/gif';
    const mime = isGif ? 'image/gif' : 'image/webp';
    const ext = isGif ? 'gif' : 'webp';
    const baseName = String(file.name || 'media').replace(/\.[^.]+$/, '');
    return {
      fileName: `${baseName}.${ext}`,
      blob: animBlob,
      dataUrl,
      mime,
      width: 0,
      height: 0,
      byteSize: rawSize,
      originalSize: rawSize,
      animated: true
    };
  }
  const src = await loadBitmapOrImage(file);
  try {
    const crop = computeCropRect(src.width, src.height, { aspectRatio, cropRect });
    let curMaxDim = Math.max(240, Number(maxDim) || 1600);
    let curQuality = Math.min(0.95, Math.max(0.45, Number(quality) || 0.82));
    let out = null;
    let finalW = crop.sw;
    let finalH = crop.sh;

    // Smart adaptive compression loop (max 3 passes): steps down both quality & maxDim on large first-pass overshoot
    const maxAttempts = maxBytes > 0 ? 3 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const scale = Math.min(1, curMaxDim / Math.max(crop.sw || 1, crop.sh || 1));
      finalW = Math.max(1, Math.round(crop.sw * scale));
      finalH = Math.max(1, Math.round(crop.sh * scale));
      const canvas = document.createElement('canvas');
      canvas.width = finalW;
      canvas.height = finalH;
      const ctx = canvas.getContext('2d');
      // White fill prevents black background when transparent PNG converts to JPEG
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, finalW, finalH);
      src.draw(ctx, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, finalW, finalH);

      out = await encodeCanvasBest(canvas, curQuality, { skipDataUrl: true });
      if (!maxBytes || out.byteSize <= maxBytes) break;
      if (attempt === 0 && out.byteSize > maxBytes * 1.6) {
        curQuality = Math.max(0.56, Number((curQuality - 0.14).toFixed(2)));
        curMaxDim = Math.max(480, Math.round(curMaxDim * 0.78));
      } else if (curQuality > 0.56) {
        curQuality = Math.max(0.54, Number((curQuality - 0.12).toFixed(2)));
      } else {
        curMaxDim = Math.max(480, Math.round(curMaxDim * 0.78));
      }
    }

    if (!skipDataUrl && out.blob && !out.dataUrl) {
      out.dataUrl = await blobToDataUrl(out.blob);
    }

    const baseName = String(file.name || 'media').replace(/\.[^.]+$/, '');
    const ext = out.mime === 'image/webp' ? 'webp' : 'jpg';
    return {
      fileName: `${baseName}.${ext}`,
      blob: out.blob || null,
      dataUrl: out.dataUrl,
      mime: out.mime,
      width: finalW,
      height: finalH,
      byteSize: out.byteSize,
      originalSize: Number(file.size || 0)
    };
  } finally {
    src.release();
  }
}

export function packImageBatches(compressedItems, { maxPerBatch = 3, maxRawBytes = 800 * 1024 } = {}) {
  const batches = [];
  let cur = [];
  let curBytes = 0;
  for (const item of (compressedItems || [])) {
    if (!item || !item.dataUrl) continue;
    const sz = Number(item.byteSize) || Math.round((String(item.dataUrl).length * 3) / 4);
    if (cur.length > 0 && (cur.length >= maxPerBatch || (curBytes + sz) > maxRawBytes)) {
      batches.push(cur);
      cur = [];
      curBytes = 0;
    }
    cur.push(item);
    curBytes += sz;
  }
  if (cur.length) batches.push(cur);
  return batches;
}
