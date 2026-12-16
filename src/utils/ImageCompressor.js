/* TimesTravelCTV v6.0 | Client-Side WebP Image Compressor (<=1600px, quality 0.82, JPEG fallback) + Batch Packer (<=3 images, <=800KB raw). */

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(Error('BLOB_READ_FAILED'));
    fr.onload = () => resolve(String(fr.result || ''));
    fr.readAsDataURL(blob);
  });
}

function loadBitmapOrImage(file) {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file).then(bmp => ({
      width: bmp.width,
      height: bmp.height,
      draw: (ctx, w, h) => ctx.drawImage(bmp, 0, 0, w, h),
      release: () => { try { bmp.close?.(); } catch (_) {} }
    })).catch(() => loadViaImageElement(file));
  }
  return loadViaImageElement(file);
}

function loadViaImageElement(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(Error('FILE_READ_FAILED'));
    fr.onload = () => {
      const img = new Image();
      img.onload = () => resolve({
        width: img.naturalWidth || img.width || 1,
        height: img.naturalHeight || img.height || 1,
        draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
        release: () => {}
      });
      img.onerror = () => reject(Error('IMAGE_DECODE_FAILED'));
      img.src = String(fr.result || '');
    };
    fr.readAsDataURL(file);
  });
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

export async function compressImageFile(file, { maxDim = 1600, quality = 0.82 } = {}) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw Error('NOT_AN_IMAGE');
  }
  const src = await loadBitmapOrImage(file);
  try {
    const scale = Math.min(1, maxDim / Math.max(src.width || 1, src.height || 1));
    const width = Math.max(1, Math.round((src.width || 1) * scale));
    const height = Math.max(1, Math.round((src.height || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    // White fill prevents black background when transparent PNG converts to JPEG
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    src.draw(ctx, width, height);

    let blob = await canvasToBlob(canvas, 'image/webp', quality);
    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    }
    let dataUrl = '';
    let byteSize = 0;
    let mime = 'image/webp';
    if (blob) {
      dataUrl = await blobToDataUrl(blob);
      byteSize = blob.size;
      mime = blob.type || 'image/jpeg';
    } else {
      dataUrl = canvas.toDataURL('image/jpeg', quality);
      byteSize = Math.round((dataUrl.length * 3) / 4);
      mime = 'image/jpeg';
    }
    return {
      fileName: String(file.name || 'hotel.webp'),
      dataUrl,
      mime,
      width,
      height,
      byteSize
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
