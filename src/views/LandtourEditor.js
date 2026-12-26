/* TimesTravelCTV v3.0 | Trình soạn bài Landtour & Tour trọn gói kiểu Word (chèn bảng, chèn ảnh, thumbnail, từ khóa tìm kiếm & ánh xạ ngược về Sheet).
 * Chuẩn giao diện chữ thuần — 0 icon emoji. */
import { formatPrice, CLOSING } from '../PortalData.js';
import { normalizeMediaUrl, dedupeLandtoursById } from '../FirestoreCatalog.js';
import { compressAndUploadMedia } from '../utils/MediaUploader.js';
import { loadDomPurify } from '../utils/lazyVendor.js';
import {
  parseLandtourPriceValue,
  normalizeLandtourPriceRow,
  formatLandtourCellPrice
} from '../utils/LandtourPricingSchema.js';
import {
  resolveLandtourItineraryKey,
  resolveLandtourItineraryImage,
  resolveLandtourCoverImage,
  getRuntimeLandtourItineraryOverrides,
  setRuntimeLandtourItineraryOverrides,
  getRuntimeLandtourCoverOverrides,
  setRuntimeLandtourCoverOverrides
} from './LandtourDocViewer.js';

let _domPurify = null;
if (typeof window !== 'undefined') {
  loadDomPurify().then(dp => {
    const inst = dp?.default || dp;
    if (inst && typeof inst.sanitize === 'function') _domPurify = inst;
  }).catch(() => {});
}

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};
const btn = (label, onClick, cls = 'action soft') => {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = onClick;
  return b;
};

const ALLOWED_TAGS = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'H3', 'H4', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'IMG', 'HR', 'SPAN', 'DIV']);
const DOMPURIFY_TAGS = [...ALLOWED_TAGS].map(t => t.toLowerCase());
const DOMPURIFY_ATTR = ['src', 'alt', 'colspan', 'rowspan'];

/** Strict allowlist sanitizer (DOMPurify + DOMParser fallback) preventing XSS/script injection in rich articles */
export function sanitizeRichHtml(rawHtml) {
  const src = String(rawHtml || '');
  if (!src.trim()) return '';
  if (_domPurify && typeof _domPurify.sanitize === 'function') {
    const cleaned = _domPurify.sanitize(src, {
      ALLOWED_TAGS: DOMPURIFY_TAGS,
      ALLOWED_ATTR: DOMPURIFY_ATTR,
      ALLOW_DATA_ATTR: false,
      FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'link', 'meta']
    });
    if (typeof DOMParser === 'undefined') return cleaned;
    const checkDoc = new DOMParser().parseFromString('<div>' + cleaned + '</div>', 'text/html');
    const checkRoot = checkDoc.body.firstElementChild;
    if (checkRoot) {
      for (const img of checkRoot.querySelectorAll('img')) {
        const safeUrl = normalizeMediaUrl(img.getAttribute('src') || '');
        if (!safeUrl) img.removeAttribute('src');
        else img.setAttribute('src', safeUrl);
      }
      return checkRoot.innerHTML;
    }
    return cleaned;
  }
  if (typeof DOMParser === 'undefined') {
    // Node/test fallback sanitizer
    return src
      .replace(/<\s*(?:script|style|iframe|object|embed|form)[^>]*>[\s\S]*?<\s*\/\s*(?:script|style|iframe|object|embed|form)\s*>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/javascript\s*:/gi, '');
  }
  const doc = new DOMParser().parseFromString('<div>' + src + '</div>', 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';
  const walk = (node) => {
    const children = [...node.childNodes];
    for (const child of children) {
      if (child.nodeType === 3) continue; // Text node
      if (child.nodeType !== 1) { child.remove(); continue; }
      const tag = child.tagName.toUpperCase();
      if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'FORM'].includes(tag)) {
        child.remove();
        continue;
      }
      if (!ALLOWED_TAGS.has(tag)) {
        walk(child);
        const frag = doc.createDocumentFragment();
        while (child.firstChild) frag.appendChild(child.firstChild);
        child.replaceWith(frag);
        continue;
      }
      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase();
        const val = attr.value || '';
        if (name.startsWith('on')) { child.removeAttribute(attr.name); continue; }
        if (tag === 'IMG' && name === 'src') {
          const safeUrl = normalizeMediaUrl(val);
          if (!safeUrl) child.removeAttribute('src');
          else child.setAttribute('src', safeUrl);
        } else if (tag === 'IMG' && name === 'alt') {
          child.setAttribute('alt', val.slice(0, 200));
        } else if ((tag === 'TD' || tag === 'TH') && (name === 'colspan' || name === 'rowspan')) {
          const n = Math.min(12, Math.max(1, parseInt(val, 10) || 1));
          child.setAttribute(name, String(n));
        } else {
          child.removeAttribute(attr.name);
        }
      }
      walk(child);
    }
  };
  walk(root);
  return root.innerHTML;
}

const LANDTOUR_PLACEHOLDER_PERIOD_RE = /^cập nhật từ google sheet$/i;

function formatIsoDateVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function resolveLandtourPostValidPeriod(item) {
  const raw = String(item?.validPeriod || item?.validity || '').trim();
  if (raw && !LANDTOUR_PLACEHOLDER_PERIOD_RE.test(raw)) return raw;
  const fromVi = formatIsoDateVi(item?.validFrom);
  const toVi = formatIsoDateVi(item?.validTo);
  if (fromVi && toVi) return `${fromVi} – ${toVi}`;
  if (toVi) return `Đến ${toVi}`;
  if (fromVi) return `Từ ${fromVi}`;
  return 'Đang cập nhật';
}

export function buildLandtourPostText(item, markup = 0) {
  const safeItem = item && typeof item === 'object' ? item : {};
  const safeMarkup = Math.max(0, Number(markup || 0) || 0);
  const lines = [];
  const kindLabel = safeItem.kind === 'package' ? 'TOUR TRỌN GÓI' : 'LANDTOUR KHỞI HÀNH HẰNG NGÀY';
  lines.push(`${kindLabel}: ${safeItem.title || ''}`);
  if (safeItem.destination) lines.push(`Điểm đến: ${safeItem.destination}`);
  if (safeItem.departure) lines.push(`Thời gian / Khởi hành: ${safeItem.departure}`);
  lines.push(`Hiệu lực áp dụng: ${resolveLandtourPostValidPeriod(safeItem)}`);
  if (safeItem.shortDesc) lines.push('', safeItem.shortDesc);
  if (Array.isArray(safeItem.prices) && safeItem.prices.length) {
    lines.push('', 'Bảng giá tham khảo:');
    for (const r of safeItem.prices) {
      const rawLabel = String(r?.label || 'Tiêu chuẩn').normalize('NFC').trim() || 'Tiêu chuẩn';
      const retailParsed = parseLandtourPriceValue(r?.retailPrice);
      const rawRetailStr = typeof r?.retailPrice === 'string' ? r.retailPrice.normalize('NFC').trim() : '';
      const explicitFree = r?.isFree === true
        || (rawRetailStr !== '' && /^(?:0\s*(?:đ|₫|vnđ|vnd)|mi[ễe]n\s*ph[íi]|free)$/iu.test(rawRetailStr))
        || ((retailParsed.isFree || retailParsed.isMissing) && /(?:^|[^\p{L}\p{N}_])mi[ễe]n\s*ph[íi](?=$|[^\p{L}\p{N}_])|\bfree\b/iu.test(rawLabel));
      if (explicitFree) {
        const cleanFreeLabel = rawLabel.replace(/\(\s*li[êe]n\s*h[ệe]\s*\)/giu, '(miễn phí)');
        lines.push(`- ${cleanFreeLabel}: Miễn phí`);
        continue;
      }
      const base = retailParsed.amount !== null && retailParsed.amount > 0 ? retailParsed.amount : 0;
      const finalPrice = base > 0 ? formatPrice(base + safeMarkup) : 'Liên hệ';
      lines.push(base > 0
        ? `- ${rawLabel}: ${finalPrice}/${r?.unit || 'khách'}`
        : `- ${rawLabel}: Liên hệ`);
    }
  }
  if (safeItem.includes) lines.push('', 'Bao gồm:', safeItem.includes);
  if (safeItem.childPolicy) lines.push('', 'Chính sách trẻ em:', safeItem.childPolicy);
  if (safeItem.surcharges) lines.push('', 'Phụ thu:', safeItem.surcharges);
  if (safeItem.notes) lines.push('', 'Lưu ý:', safeItem.notes);
  lines.push('', CLOSING);
  return lines.join('\n');
}

function makeEmptyTour() {
  return {
    id: 'lt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    kind: 'landtour',
    title: '',
    destination: 'Đà Nẵng',
    keywords: '',
    coverUrl: '',
    thumbnail: '',
    scheduleImageUrl: '',
    shortDesc: '',
    departure: '',
    validPeriod: '',
    prices: [{ label: 'Người lớn', retailPrice: null, agencyPrice: null, isFree: false, unit: 'khách' }],
    contentHtml: '<p>Nhập lịch trình chi tiết từng chặng tại đây. Có thể in đậm, thêm danh sách, chèn bảng lịch trình hoặc chèn ảnh minh họa.</p>',
    includes: '',
    childPolicy: '',
    surcharges: '',
    notes: '',
    active: true
  };
}

const ALLOWED_ITINERARY_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ALLOWED_ITINERARY_IMAGE_EXT_RE = /\.(?:png|jpe?g|webp)$/i;

export function canEditLandtourItineraryImage(ctx = {}) {
  if (!ctx || typeof ctx !== 'object') return false;
  if (ctx.canEdit === false || ctx.readOnly === true || ctx.isAdmin === false) return false;
  const role = String(ctx.role || '').trim().toLowerCase();
  if (role === 'ctv' || role === 'viewer' || role === 'guest') return false;
  if (typeof ctx.canWriteContent === 'function') return Boolean(ctx.canWriteContent());
  if (typeof ctx.canEditVisual === 'function') return Boolean(ctx.canEditVisual());
  if (ctx.canEdit === true || ctx.isAdmin === true) return true;
  return typeof ctx.getAdminToken === 'function';
}

function isSupportedItineraryImageFile(file) {
  if (!file) return false;
  const type = String(file.type || '').trim().toLowerCase();
  if (type && ALLOWED_ITINERARY_IMAGE_MIMES.has(type)) return true;
  const name = String(file.name || '').trim();
  return ALLOWED_ITINERARY_IMAGE_EXT_RE.test(name);
}

/**
 * Admin-only "Chương trình tour" itinerary image uploader/replacer panel.
 * Strictly isolated from tour cover thumbnail, 0 Base64 to Firestore, Mobile/Desktop preview, Lưu/Hủy.
 */
export function createLandtourItineraryImagePanel(tour, ctx = {}) {
  const canEdit = canEditLandtourItineraryImage(ctx);
  const rawOverrides = ctx.designOverrides !== undefined
    ? ctx.designOverrides
    : (ctx.design?.landtourItineraryImages || getRuntimeLandtourItineraryOverrides() || {});
  const overrides = (rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides))
    ? (rawOverrides.landtourItineraryImages && typeof rawOverrides.landtourItineraryImages === 'object'
        ? { ...rawOverrides.landtourItineraryImages }
        : { ...rawOverrides })
    : {};

  const tourKey = resolveLandtourItineraryKey(tour) || String(tour?.tourKey || tour?.id || '').trim();
  let savedInfo = resolveLandtourItineraryImage(tour, overrides);
  let pendingFile = null;
  let pendingPreviewUrl = '';
  let previewMode = 'mobile';

  const section = el('section', undefined, 'tt-admin-card tt-lt-itinerary-panel');
  section.setAttribute('data-tt-itinerary-panel', '1');
  section.setAttribute('data-tt-tour-key', tourKey);

  const head = el('div', undefined, 'ds-sec-head');
  const titleWrap = el('div');
  titleWrap.append(
    el('h3', 'Chương trình tour'),
    el('p', `Ảnh lịch trình dọc theo tourKey (${tourKey || 'chưa định danh'}) — tách riêng hoàn toàn với ảnh bìa tour.`, 'p4note')
  );

  const modeBar = el('div', undefined, 'p4controls');
  const btnPrevMobile = el('button', 'Mobile', 'action p4primary');
  btnPrevMobile.type = 'button';
  btnPrevMobile.setAttribute('data-tt-preview-toggle', 'mobile');
  const btnPrevDesktop = el('button', 'Desktop', 'action soft');
  btnPrevDesktop.type = 'button';
  btnPrevDesktop.setAttribute('data-tt-preview-toggle', 'desktop');
  modeBar.append(btnPrevMobile, btnPrevDesktop);
  head.append(titleWrap, modeBar);
  section.append(head);

  const panelStatus = el('p', '', 'p4note');
  panelStatus.setAttribute('role', 'status');
  panelStatus.setAttribute('data-tt-itinerary-status', '1');
  const setPanelStatus = (msg) => {
    panelStatus.textContent = String(msg || '');
    ctx.onStatus?.(msg);
  };

  const previewFrame = el('div', undefined, 'tt-lt-itinerary-preview-frame');
  previewFrame.setAttribute('data-tt-preview-frame', '1');
  previewFrame.setAttribute('data-tt-preview-mode', previewMode);
  previewFrame.style.cssText = 'width:100%;max-width:360px;margin:8px auto;border:1px solid #d7dfd9;border-radius:10px;padding:8px;background:#ffffff;overflow-x:hidden;';

  const previewImg = el('img', undefined, 'tt-lt-itinerary-preview-img');
  previewImg.setAttribute('data-tt-itinerary-preview', '1');
  previewImg.alt = `Xem trước chương trình tour ${tour?.title || tour?.name || ''}`;
  previewImg.style.cssText = 'width:100%;height:auto;display:block;border-radius:6px;';

  const emptyNote = el('p', 'Tour này chưa có ảnh lịch trình — đang dùng khung PDF dự phòng.', 'p4note');
  emptyNote.setAttribute('data-tt-itinerary-empty', '1');

  previewFrame.append(previewImg, emptyNote);

  const applyPreviewMode = (mode) => {
    previewMode = mode === 'desktop' ? 'desktop' : 'mobile';
    previewFrame.setAttribute('data-tt-preview-mode', previewMode);
    previewFrame.style.maxWidth = previewMode === 'desktop' ? '720px' : '360px';
    btnPrevMobile.className = previewMode === 'mobile' ? 'action p4primary' : 'action soft';
    btnPrevDesktop.className = previewMode === 'desktop' ? 'action p4primary' : 'action soft';
  };
  btnPrevMobile.onclick = () => applyPreviewMode('mobile');
  btnPrevDesktop.onclick = () => applyPreviewMode('desktop');

  const revokePendingUrl = () => {
    if (pendingPreviewUrl && pendingPreviewUrl.startsWith('blob:')) {
      try { URL.revokeObjectURL(pendingPreviewUrl); } catch (_) {}
    }
    pendingPreviewUrl = '';
  };

  let uploadBtn = null;
  let saveBtn = null;
  let cancelBtn = null;
  let fileInput = null;

  const refreshView = () => {
    const activeUrl = pendingPreviewUrl || savedInfo?.url || '';
    if (activeUrl) {
      previewImg.src = activeUrl;
      previewImg.hidden = false;
      emptyNote.hidden = true;
    } else {
      previewImg.removeAttribute('src');
      previewImg.hidden = true;
      emptyNote.hidden = false;
    }
    if (uploadBtn) {
      uploadBtn.textContent = savedInfo?.url ? 'Thay ảnh' : 'Tải ảnh lên';
    }
    if (saveBtn) saveBtn.disabled = !pendingFile;
    if (cancelBtn) cancelBtn.disabled = !pendingFile;
  };

  if (!canEdit) {
    const roNote = el('p', 'Chế độ chỉ xem: Chỉ Quản trị viên có quyền tải hoặc thay ảnh chương trình tour.', 'p4note');
    roNote.setAttribute('data-tt-itinerary-readonly', '1');
    section.append(previewFrame, roNote, panelStatus);
    refreshView();
    return section;
  }

  fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.hidden = true;
  fileInput.setAttribute('data-tt-itinerary-file', '1');

  uploadBtn = btn(savedInfo?.url ? 'Thay ảnh' : 'Tải ảnh lên', () => fileInput.click(), 'action p4primary');
  uploadBtn.setAttribute('data-tt-itinerary-upload', '1');

  saveBtn = btn('Lưu', async () => {
    if (!pendingFile) return;
    if (!tourKey) {
      setPanelStatus('Chưa xác định tourKey cho tour này.');
      return;
    }
    saveBtn.disabled = true;
    cancelBtn.disabled = true;
    uploadBtn.disabled = true;
    setPanelStatus('Đang tải ảnh lịch trình lên máy chủ ảnh…');
    try {
      const tok = await ctx.getAdminToken?.();
      if (!tok) throw new Error('Vui lòng đăng nhập Quản trị viên để lưu ảnh chương trình tour.');

      const uploadOpts = {
        preset: 'tour',
        maxDim: 1600,
        maxBytes: 420 * 1024,
        folder: 'landtour-itineraries',
        idToken: tok,
        getAdminToken: ctx.getAdminToken,
        webhookUrl: ctx.webhookUrl || '',
        firestore: ctx.firestore || null,
        fetcher: ctx.fetcher,
        allowTinyInlineFallback: false,
        onProgress: (m) => setPanelStatus(m)
      };

      const up = typeof ctx.uploader === 'function'
        ? await ctx.uploader(pendingFile, uploadOpts)
        : await compressAndUploadMedia(pendingFile, uploadOpts);

      const uploadedUrl = String(up?.url || '').trim();
      if (!uploadedUrl || /^data:/i.test(uploadedUrl)) {
        throw new Error('BASE64_FORBIDDEN_IN_FIRESTORE');
      }

      if (!ctx.firestore || typeof ctx.firestore.saveLandtourItineraryImage !== 'function') {
        throw new Error('FIRESTORE_SAVE_ITINERARY_UNAVAILABLE');
      }

      const rev = String(ctx.revFactory ? ctx.revFactory() : Date.now());
      const updatedBy = String(ctx.actorEmail || '');
      await ctx.firestore.saveLandtourItineraryImage(tourKey, { url: uploadedUrl, rev, updatedBy }, tok);
      if (typeof ctx.firestore.syncCatalogWriteback === 'function') {
        await ctx.firestore.syncCatalogWriteback('sync_landtour_to_sheet', {
          operation: 'upsert',
          tour: { ...(tour || {}), id: tour?.id || tourKey, tourKey, scheduleImageUrl: uploadedUrl }
        }, tok).catch(() => {});
      }

      const entry = {
        url: uploadedUrl,
        rev,
        updatedBy,
        updatedAt: new Date().toISOString()
      };
      overrides[tourKey] = entry;
      setRuntimeLandtourItineraryOverrides(overrides);
      savedInfo = resolveLandtourItineraryImage(tour, overrides);
      revokePendingUrl();
      pendingFile = null;
      fileInput.value = '';
      setPanelStatus(`Đã lưu ảnh chương trình tour (${tourKey}, rev ${rev}).`);
      ctx.onItineraryImageSaved?.({
        tourKey,
        url: uploadedUrl,
        rev,
        cacheBustedUrl: savedInfo?.url || uploadedUrl,
        entry,
        overrides: { ...overrides }
      });
    } catch (err) {
      setPanelStatus('Chưa lưu được ảnh chương trình tour: ' + (err?.message || 'Lỗi kết nối.'));
    } finally {
      uploadBtn.disabled = false;
      refreshView();
    }
  }, 'action p4primary');
  saveBtn.setAttribute('data-tt-itinerary-save', '1');
  saveBtn.disabled = true;

  cancelBtn = btn('Hủy', () => {
    revokePendingUrl();
    pendingFile = null;
    fileInput.value = '';
    setPanelStatus('Đã hủy thay đổi — giữ nguyên ảnh chương trình tour cũ.');
    refreshView();
  }, 'action soft');
  cancelBtn.setAttribute('data-tt-itinerary-cancel', '1');
  cancelBtn.disabled = true;

  fileInput.onchange = () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    if (!isSupportedItineraryImageFile(f)) {
      fileInput.value = '';
      setPanelStatus('Chỉ hỗ trợ ảnh định dạng PNG, JPG hoặc WebP.');
      return;
    }
    revokePendingUrl();
    pendingFile = f;
    try {
      pendingPreviewUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(f)
        : '';
    } catch (_) {
      pendingPreviewUrl = '';
    }
    setPanelStatus(`Đã chọn "${f.name || 'ảnh mới'}". Xem trước Mobile/Desktop rồi bấm "Lưu" hoặc "Hủy".`);
    refreshView();
  };

  const ctrlRow = el('div', undefined, 'p4controls');
  ctrlRow.append(uploadBtn, saveBtn, cancelBtn, fileInput);
  section.append(ctrlRow, previewFrame, panelStatus);
  refreshView();
  return section;
}

/**
 * Admin-only "Ảnh bìa thẻ Landtour" (`coverUrl`) panel, strictly isolated from vertical `scheduleImageUrl`.
 * Falls back visually to top-cropped landscape from the 6 official WebP itinerary images when no custom cover is set.
 */
export function createLandtourCoverImagePanel(tour, ctx = {}) {
  const canEdit = canEditLandtourItineraryImage(ctx);
  const tourKey = resolveLandtourItineraryKey(tour) || String(tour?.tourKey || tour?.id || '').trim();
  const designCtx = ctx.designOverrides !== undefined
    ? ctx.designOverrides
    : {
        landtourItineraryImages: ctx.design?.landtourItineraryImages || getRuntimeLandtourItineraryOverrides() || {},
        landtourCoverImages: ctx.design?.landtourCoverImages || getRuntimeLandtourCoverOverrides() || {}
      };

  let savedCoverInfo = resolveLandtourCoverImage(tour, designCtx);
  let pendingFile = null;
  let pendingPreviewUrl = '';

  const section = el('section', undefined, 'tt-admin-card tt-lt-cover-panel');
  section.setAttribute('data-tt-cover-panel', '1');
  section.setAttribute('data-tt-tour-key', tourKey);

  const head = el('div', undefined, 'ds-sec-head');
  const titleWrap = el('div');
  titleWrap.append(
    el('h3', 'Ảnh bìa thẻ danh mục (16:9 / Vuông Mobile)'),
    el('p', 'Tách biệt hoàn toàn với ảnh lịch trình dọc. Khi để trống, hệ thống tự cắt lấy phần ảnh phong cảnh phía trên của ảnh lịch trình WebP.', 'p4note')
  );
  head.append(titleWrap);
  section.append(head);

  const panelStatus = el('p', '', 'p4note');
  panelStatus.setAttribute('role', 'status');
  panelStatus.setAttribute('data-tt-cover-status', '1');
  const setPanelStatus = (msg) => {
    panelStatus.textContent = String(msg || '');
    ctx.onStatus?.(msg);
  };

  const previewBox = el('div', undefined, 'tt-ltv2-cover-preview');
  previewBox.style.cssText = 'width:100%;max-width:340px;height:140px;border-radius:10px;overflow:hidden;border:1px solid #d7dfd9;background:#f4f1ec;margin:8px 0;position:relative;';

  const previewImg = el('img', undefined, 'tt-ltv2-cover-preview-img');
  previewImg.setAttribute('data-tt-cover-preview', '1');
  previewImg.alt = `Ảnh bìa ${tour?.title || tour?.name || 'Landtour'}`;
  previewImg.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';

  const sourceNote = el('p', '', 'p4note');
  sourceNote.setAttribute('data-tt-cover-source-note', '1');

  previewBox.append(previewImg);

  const revokePending = () => {
    if (pendingPreviewUrl && pendingPreviewUrl.startsWith('blob:')) {
      try { URL.revokeObjectURL(pendingPreviewUrl); } catch (_) {}
    }
    pendingPreviewUrl = '';
  };

  let uploadBtn = null;
  let saveBtn = null;
  let resetBtn = null;
  let cancelBtn = null;
  let fileInput = null;

  const refreshView = () => {
    const activeUrl = pendingPreviewUrl || savedCoverInfo?.url || '';
    const isCrop = !pendingPreviewUrl && Boolean(savedCoverInfo?.isCroppedFromItinerary);
    if (activeUrl) {
      previewImg.src = activeUrl;
      previewImg.hidden = false;
      previewImg.style.objectPosition = isCrop ? 'top center' : 'center';
      previewImg.setAttribute('data-tt-is-itinerary-crop', isCrop ? '1' : '0');
    } else {
      previewImg.removeAttribute('src');
      previewImg.hidden = true;
    }
    if (pendingPreviewUrl) {
      sourceNote.textContent = 'Đang xem trước ảnh bìa mới — bấm "Lưu ảnh bìa" để áp dụng.';
    } else if (isCrop) {
      sourceNote.textContent = 'Đang dùng ảnh bìa tự cắt từ phần phong cảnh phía trên của ảnh lịch trình WebP.';
    } else if (activeUrl) {
      sourceNote.textContent = 'Đang dùng ảnh bìa tùy chỉnh riêng (tách biệt với ảnh lịch trình dọc).';
    } else {
      sourceNote.textContent = 'Chưa có ảnh bìa riêng.';
    }
    if (uploadBtn) {
      uploadBtn.textContent = (!isCrop && activeUrl) ? 'Thay ảnh bìa' : 'Thêm ảnh bìa';
    }
    if (saveBtn) saveBtn.disabled = !pendingFile;
    if (cancelBtn) cancelBtn.disabled = !pendingFile;
    if (resetBtn) resetBtn.disabled = Boolean(isCrop || !activeUrl);
  };

  if (!canEdit) {
    const roNote = el('p', 'Chế độ chỉ xem: Chỉ Quản trị viên có quyền thêm hoặc thay ảnh bìa Landtour.', 'p4note');
    roNote.setAttribute('data-tt-cover-readonly', '1');
    section.append(previewBox, sourceNote, roNote, panelStatus);
    refreshView();
    return section;
  }

  fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.hidden = true;
  fileInput.setAttribute('data-tt-cover-file', '1');

  uploadBtn = btn('Thêm ảnh bìa', () => fileInput.click(), 'action p4primary');
  uploadBtn.setAttribute('data-tt-cover-upload', '1');

  saveBtn = btn('Lưu ảnh bìa', async () => {
    if (!pendingFile) return;
    saveBtn.disabled = true;
    cancelBtn.disabled = true;
    uploadBtn.disabled = true;
    setPanelStatus('Đang tải ảnh bìa riêng lên máy chủ ảnh…');
    try {
      const tok = await ctx.getAdminToken?.();
      if (!tok) throw new Error('Vui lòng đăng nhập Quản trị viên để lưu ảnh bìa.');

      const uploadOpts = {
        preset: 'tour',
        maxDim: 1200,
        maxBytes: 260 * 1024,
        folder: 'landtour-covers',
        idToken: tok,
        getAdminToken: ctx.getAdminToken,
        webhookUrl: ctx.webhookUrl || '',
        firestore: ctx.firestore || null,
        fetcher: ctx.fetcher,
        allowTinyInlineFallback: false,
        onProgress: (m) => setPanelStatus(m)
      };

      const up = typeof ctx.uploader === 'function'
        ? await ctx.uploader(pendingFile, uploadOpts)
        : await compressAndUploadMedia(pendingFile, uploadOpts);

      const uploadedUrl = String(up?.url || '').trim();
      if (!uploadedUrl || /^data:/i.test(uploadedUrl)) {
        throw new Error('BASE64_FORBIDDEN_IN_FIRESTORE');
      }

      const rev = String(ctx.revFactory ? ctx.revFactory() : Date.now());
      const updatedBy = String(ctx.actorEmail || '');

      if (tour && typeof tour === 'object') {
        tour.coverUrl = uploadedUrl;
        tour.coverRev = rev;
      }

      if (ctx.firestore && typeof ctx.firestore.saveLandtourCoverImage === 'function' && tourKey) {
        await ctx.firestore.saveLandtourCoverImage(tourKey, { url: uploadedUrl, rev, updatedBy }, tok);
      }
      if (ctx.firestore && typeof ctx.firestore.syncCatalogWriteback === 'function' && tourKey) {
        await ctx.firestore.syncCatalogWriteback('sync_landtour_to_sheet', {
          operation: 'upsert',
          tour: { ...(tour || {}), id: tour?.id || tourKey, tourKey, coverUrl: uploadedUrl }
        }, tok).catch(() => {});
      }

      const coverMap = { ...(getRuntimeLandtourCoverOverrides() || {}) };
      if (tourKey) {
        coverMap[tourKey] = { url: uploadedUrl, rev, updatedBy, updatedAt: new Date().toISOString() };
        setRuntimeLandtourCoverOverrides(coverMap);
      }

      savedCoverInfo = resolveLandtourCoverImage(tour, { ...designCtx, landtourCoverImages: coverMap });
      revokePending();
      pendingFile = null;
      fileInput.value = '';
      setPanelStatus('Đã lưu ảnh bìa riêng thành công (giữ nguyên ảnh lịch trình dọc).');
      ctx.onCoverImageSaved?.({
        tourKey,
        coverUrl: uploadedUrl,
        rev,
        scheduleImageUrl: tour?.scheduleImageUrl || ''
      });
    } catch (err) {
      setPanelStatus('Chưa lưu được ảnh bìa: ' + (err?.message || 'Lỗi kết nối.'));
    } finally {
      uploadBtn.disabled = false;
      refreshView();
    }
  }, 'action p4primary');
  saveBtn.setAttribute('data-tt-cover-save', '1');
  saveBtn.disabled = true;

  resetBtn = btn('Dùng ảnh cắt lịch trình', () => {
    revokePending();
    pendingFile = null;
    fileInput.value = '';
    if (tour && typeof tour === 'object') {
      tour.coverUrl = '';
      tour.coverRev = '';
    }
    const coverMap = { ...(getRuntimeLandtourCoverOverrides() || {}) };
    if (tourKey && Object.prototype.hasOwnProperty.call(coverMap, tourKey)) {
      delete coverMap[tourKey];
      setRuntimeLandtourCoverOverrides(coverMap);
    }
    savedCoverInfo = resolveLandtourCoverImage({ ...tour, coverUrl: '', thumbnail: '' }, { ...designCtx, landtourCoverImages: coverMap });
    setPanelStatus('Đã chuyển về ảnh bìa tự cắt từ phần phong cảnh phía trên của ảnh lịch trình WebP.');
    ctx.onCoverImageSaved?.({ tourKey, coverUrl: '', rev: '', resetToItineraryCrop: true });
    refreshView();
  }, 'action soft');
  resetBtn.setAttribute('data-tt-cover-reset', '1');

  cancelBtn = btn('Hủy', () => {
    revokePending();
    pendingFile = null;
    fileInput.value = '';
    setPanelStatus('Đã hủy thay đổi ảnh bìa.');
    refreshView();
  }, 'action soft');
  cancelBtn.setAttribute('data-tt-cover-cancel', '1');
  cancelBtn.disabled = true;

  fileInput.onchange = () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    if (!isSupportedItineraryImageFile(f)) {
      fileInput.value = '';
      setPanelStatus('Chỉ hỗ trợ ảnh định dạng PNG, JPG hoặc WebP.');
      return;
    }
    revokePending();
    pendingFile = f;
    try {
      pendingPreviewUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(f)
        : '';
    } catch (_) {
      pendingPreviewUrl = '';
    }
    setPanelStatus(`Đã chọn ảnh bìa "${f.name || 'ảnh mới'}". Bấm "Lưu ảnh bìa" hoặc "Hủy".`);
    refreshView();
  };

  const ctrlRow = el('div', undefined, 'p4controls');
  ctrlRow.append(uploadBtn, saveBtn, resetBtn, cancelBtn, fileInput);
  section.append(ctrlRow, previewBox, sourceNote, panelStatus);
  refreshView();
  return section;
}

export function renderLandtourEditor(container, ctx) {
  container.replaceChildren();
  let items = dedupeLandtoursById(structuredClone(ctx.landtours || []));
  let editing = ctx.editTourId ? structuredClone(items.find(x => x.id === ctx.editTourId) || makeEmptyTour()) : null;
  let filterKind = 'all';

  const statusBar = el('p', '', 'p4note');
  statusBar.setAttribute('role', 'status');
  const setStatus = (msg) => { statusBar.textContent = msg; };

  const body = el('div');
  container.append(statusBar, body);

  async function saveTour(tour, operation = 'upsert') {
    setStatus('Đang lưu bài viết lên hệ thống và ánh xạ ngược về Google Sheet…');
    try {
      const tok = await ctx.getAdminToken();
      if (!tok) throw Error('Vui lòng đăng nhập bằng tài khoản được cấp quyền viết bài.');
      const cleanCover = normalizeMediaUrl(tour.coverUrl) || String(tour.coverUrl || '').trim();
      const cleanThumb = normalizeMediaUrl(tour.thumbnail) || String(tour.thumbnail || '').trim();
      const cleanSchedule = normalizeMediaUrl(tour.scheduleImageUrl) || String(tour.scheduleImageUrl || '').trim();
      const cleanTour = {
        ...tour,
        title: String(tour.title || '').trim(),
        destination: String(tour.destination || '').trim(),
        keywords: String(tour.keywords || '').trim(),
        coverUrl: cleanCover,
        thumbnail: cleanThumb || cleanCover,
        scheduleImageUrl: cleanSchedule,
        shortDesc: String(tour.shortDesc || '').trim(),
        departure: String(tour.departure || '').trim(),
        validPeriod: String(tour.validPeriod || '').trim(),
        contentHtml: sanitizeRichHtml(tour.contentHtml || ''),
        prices: (tour.prices || [])
          .filter((r) => r && (
            String(r.label || '').trim()
            || r.isFree === true
            || r.retailPrice === 0
            || r.agencyPrice === 0
            || Number(r.retailPrice) > 0
            || Number(r.agencyPrice) > 0
          ))
          .map((r) => normalizeLandtourPriceRow(r)),
        updatedAt: new Date().toISOString()
      };
      if (operation === 'delete') {
        items = items.filter(x => x.id !== cleanTour.id);
      } else {
        if (!cleanTour.title) throw Error('Vui lòng nhập tiêu đề bài viết.');
        const idx = items.findIndex(x => x.id === cleanTour.id);
        if (idx >= 0) items[idx] = cleanTour;
        else items.unshift(cleanTour);
      }
      items = dedupeLandtoursById(items);
      const payloadSize = JSON.stringify(items).length;
      if (payloadSize > 900000) {
        throw Error('Tổng dung lượng ảnh nhúng vượt quá giới hạn 900KB của Firestore. Hãy bấm "Tải ảnh từ máy" lại để đẩy lên Google Drive hoặc dán đường dẫn ảnh Drive.');
      }
      await ctx.firestore.saveLandtours(items, tok);
      ctx.onUpdatedLandtours?.(items);
      let sheetNote = '';
      if (typeof ctx.firestore.syncCatalogWriteback === 'function') {
        const wbRes = await ctx.firestore.syncCatalogWriteback('sync_landtour_to_sheet', {
          operation,
          tour: cleanTour
        }, tok);
        if (wbRes?.sheetWriteback?.ok) {
          sheetNote = ` Đã xóa cache Edge & đồng bộ ngược 2 chiều về Google Sheet (tab ${wbRes.sheetWriteback.tabName || '_WEB_LANDTOUR_SYNC'}, dòng ${wbRes.sheetWriteback.rowNumber || ''}).`;
        } else if (wbRes?.sheetWriteback?.hint) {
          sheetNote = ` (${wbRes.sheetWriteback.hint})`;
        } else if (wbRes?.ok) {
          sheetNote = ' Đã lưu vĩnh viễn lên Firebase & xóa cache Edge (không bao giờ bị mất khi tải lại).';
        }
      } else if (ctx.webhookUrl) {
        const res = await ctx.firestore.syncBackToSheet(ctx.webhookUrl, {
          action: 'webSyncBackTour',
          idToken: tok,
          operation,
          tour: cleanTour
        });
        sheetNote = res?.ok ? ' Đã ánh xạ ngược về Google Sheet.' : ' (Đã lưu trực tuyến lên web.)';
      }
      setStatus((operation === 'delete' ? 'Đã xóa bài viết.' : 'Đã lưu bài viết "' + cleanTour.title + '".') + sheetNote);
      editing = null;
      draw();
    } catch (e) {
      setStatus('Chưa lưu được: ' + (e?.status === 403 ? 'Tài khoản chưa có quyền viết bài (write_content).' : (e?.message || 'Lỗi kết nối.')));
    }
  }

  function renderList() {
    const box = el('div', undefined, 'p4input');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', `Quản lý bài viết Landtour & Tour trọn gói (${items.length})`),
      btn('Viết bài mới', () => { editing = makeEmptyTour(); draw(); }, 'action p4primary')
    );
    box.append(head);

    const fbar = el('div', undefined, 'tt-lt-filters');
    for (const [k, lbl] of [['all', 'Tất cả'], ['landtour', 'Landtour khởi hành hằng ngày'], ['package', 'Tour trọn gói']]) {
      fbar.append(btn(lbl, () => { filterKind = k; draw(); }, filterKind === k ? 'action p4primary' : 'action soft'));
    }
    box.append(fbar);

    const shown = items.filter(x => filterKind === 'all' || x.kind === filterKind);
    if (!shown.length) {
      box.append(el('p', 'Chưa có bài viết nào trong nhóm này. Bấm "Viết bài mới" để bắt đầu soạn thảo.', 'p4note'));
      return box;
    }

    for (const it of shown) {
      const card = el('div', undefined, 'tt-admin-card');
      const ch = el('div', undefined, 'ds-sec-head');
      const titleWrap = el('div');
      titleWrap.append(
        el('span', it.kind === 'package' ? 'Tour trọn gói' : 'Landtour', 'tt-role-pill'),
        el('strong', ' ' + (it.title || 'Chưa đặt tên'))
      );
      const acts = el('div', undefined, 'p4controls');
      acts.append(
        btn('Chỉnh sửa', () => { editing = structuredClone(it); draw(); }, 'action p4primary'),
        btn('Xóa bài', () => { if (confirm('Xóa bài viết "' + it.title + '"?')) saveTour(it, 'delete'); })
      );
      ch.append(titleWrap, acts);
      card.append(ch);
      const minAgency = (it.prices || []).map(p => Number(p.agencyPrice || p.retailPrice || 0)).filter(n => n > 0);
      const meta = [it.destination, it.departure, minAgency.length ? 'Giá đại lý từ ' + formatPrice(Math.min(...minAgency)) : ''].filter(Boolean).join(' · ');
      if (meta) card.append(el('p', meta, 'p4note'));
      if (it.shortDesc) card.append(el('p', it.shortDesc));
      box.append(card);
    }
    return box;
  }

  function renderEditorForm() {
    const form = el('div', undefined, 'p4input tt-admin-card');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', editing.title ? 'Chỉnh sửa bài viết' : 'Soạn bài viết Landtour / Tour trọn gói mới'),
      btn('Quay lại danh sách', () => { editing = null; draw(); })
    );
    form.append(head);

    const g1 = el('div', undefined, 'p4grid');
    const lKind = el('label', 'Phân loại bài viết');
    const sKind = el('select');
    for (const [v, t] of [['landtour', 'Landtour (khởi hành hằng ngày / ghép khách lẻ)'], ['package', 'Tour trọn gói (thiết kế đoàn đi riêng)']]) {
      const o = el('option', t); o.value = v; sKind.append(o);
    }
    sKind.value = editing.kind || 'landtour';
    sKind.onchange = () => { editing.kind = sKind.value; };
    lKind.append(sKind);

    const lTitle = el('label', 'Tiêu đề bài viết');
    const iTitle = el('input'); iTitle.value = editing.title || ''; iTitle.placeholder = 'Ví dụ: Bà Nà Hills 1 ngày · Khởi hành hằng ngày';
    iTitle.oninput = () => { editing.title = iTitle.value; };
    lTitle.append(iTitle);

    const lDest = el('label', 'Điểm đến / Tỉnh thành');
    const iDest = el('input'); iDest.value = editing.destination || ''; iDest.placeholder = 'Ví dụ: Đà Nẵng, Phú Quốc, Hạ Long';
    iDest.oninput = () => { editing.destination = iDest.value; };
    lDest.append(iDest);

    const lKw = el('label', 'Từ khóa tra cứu trên thanh tìm kiếm');
    const iKw = el('input'); iKw.value = editing.keywords || ''; iKw.placeholder = 'Ví dụ: ba na, cau vang, da nang, landtour';
    iKw.oninput = () => { editing.keywords = iKw.value; };
    lKw.append(iKw);

    const lDep = el('label', 'Giờ khởi hành / Thời lượng');
    const iDep = el('input'); iDep.value = editing.departure || ''; iDep.placeholder = 'Ví dụ: 07h30 – 17h00 hoặc 3N2Đ';
    iDep.oninput = () => { editing.departure = iDep.value; };
    lDep.append(iDep);

    const lVal = el('label', 'Hiệu lực áp dụng');
    const iVal = el('input'); iVal.value = editing.validPeriod || ''; iVal.placeholder = 'Ví dụ: 20/09/2026 – 31/12/2026';
    iVal.oninput = () => { editing.validPeriod = iVal.value; };
    lVal.append(iVal);

    g1.append(lKind, lTitle, lDest, lKw, lDep, lVal);
    form.append(g1);

    // Cover URL picker (`coverUrl`, isolated from vertical `scheduleImageUrl`)
    const lThumb = el('label', 'Ảnh bìa thẻ danh mục (`coverUrl` — tách riêng với ảnh lịch trình dọc)');
    const tRow = el('div', undefined, 'ds-media-row');
    const iThumb = el('input'); iThumb.type = 'text'; iThumb.value = editing.coverUrl || editing.thumbnail || ''; iThumb.placeholder = 'Để trống để tự cắt phong cảnh từ ảnh lịch trình WebP, hoặc dán link / tải ảnh bìa riêng…';
    const thumbPreview = el('img', undefined, 'ds-thumb-preview');
    thumbPreview.alt = 'Ảnh bìa bài viết';
    thumbPreview.onerror = () => {
      thumbPreview.hidden = true;
      setStatus('Đường dẫn ảnh bìa không tải được (nếu là link Google Drive, hãy chia sẻ chế độ "Bất kỳ ai có đường liên kết").');
    };
    const refreshThumb = () => {
      const explicitCover = normalizeMediaUrl(editing.coverUrl || editing.thumbnail);
      if (explicitCover) {
        thumbPreview.hidden = false;
        thumbPreview.src = explicitCover;
        thumbPreview.style.objectFit = 'cover';
        thumbPreview.style.objectPosition = 'center';
        return;
      }
      const autoCrop = resolveLandtourCoverImage(editing, ctx.designOverrides || ctx.design || null);
      if (autoCrop?.url) {
        thumbPreview.hidden = false;
        thumbPreview.src = autoCrop.url;
        thumbPreview.style.objectFit = 'cover';
        thumbPreview.style.objectPosition = autoCrop.isCroppedFromItinerary ? 'top center' : 'center';
      } else {
        thumbPreview.hidden = true;
      }
    };
    iThumb.oninput = () => {
      const val = iThumb.value.trim();
      editing.coverUrl = val;
      editing.thumbnail = val;
      refreshThumb();
    };
    const tFile = el('input'); tFile.type = 'file'; tFile.accept = 'image/*'; tFile.hidden = true;
    const tBtn = btn('Thêm / Thay ảnh bìa', () => tFile.click(), 'action p4primary');
    tBtn.setAttribute('data-tt-editor-cover-upload', '1');
    const tClear = btn('Dùng ảnh cắt lịch trình', () => {
      editing.coverUrl = '';
      editing.thumbnail = '';
      iThumb.value = '';
      refreshThumb();
    }, 'action soft');
    tFile.onchange = async () => {
      const f = tFile.files?.[0]; if (!f) return;
      tBtn.disabled = true; tBtn.textContent = 'Đang nén WebP…';
      try {
        const up = await compressAndUploadMedia(f, {
          preset: 'tour',
          getAdminToken: ctx.getAdminToken,
          webhookUrl: ctx.webhookUrl || '',
          firestore: ctx.firestore || null,
          allowTinyInlineFallback: true,
          onProgress: (m) => { tBtn.textContent = m; }
        });
        const finalUrl = up.url;
        editing.coverUrl = finalUrl;
        editing.thumbnail = finalUrl;
        iThumb.value = finalUrl;
        refreshThumb();
        setStatus(`Đã tải ảnh bìa WebP (${Math.round((up.byteSize || 0) / 1024)} KB) thành công (giữ nguyên ảnh lịch trình dọc). Bấm "Lưu & Đăng lên web" để hoàn tất.`);
      } catch (e) { setStatus(e.message || 'Không đọc được ảnh.'); }
      finally { tBtn.disabled = false; tBtn.textContent = 'Thêm / Thay ảnh bìa'; tFile.value = ''; }
    };
    tRow.append(iThumb, tBtn, tClear, tFile);
    lThumb.append(tRow);
    refreshThumb();
    form.append(lThumb, thumbPreview);

    // Short description
    const lShort = el('label', 'Mô tả ngắn gọn (hiển thị trên thẻ bài viết)');
    const iShort = el('textarea'); iShort.rows = 2; iShort.value = editing.shortDesc || '';
    iShort.placeholder = 'Tóm tắt điểm nhấn hấp dẫn nhất trong 1–2 câu…';
    iShort.oninput = () => { editing.shortDesc = iShort.value; };
    lShort.append(iShort);
    form.append(lShort);

    // Dynamic Price Table (preserves 3-state pricing: positive VND vs 0/isFree Miễn phí vs empty/null Liên hệ)
    const priceSec = el('div', undefined, 'tt-admin-card');
    const pHead = el('div', undefined, 'ds-sec-head');
    pHead.append(
      el('h3', 'Bảng giá khách lẻ & giá đại lý / CTV'),
      btn('Thêm dòng giá', () => {
        editing.prices.push({ label: '', retailPrice: null, agencyPrice: null, isFree: false, unit: 'khách' });
        renderPriceRows();
      })
    );
    priceSec.append(pHead);
    priceSec.append(el('p', 'Nhập 0 hoặc tích "Miễn phí (0đ)" cho nhóm miễn phí (VD: Em bé dưới 1m); để trống nếu chưa có giá ("Liên hệ").', 'p4note'));
    const priceList = el('div');
    const formatEditorInputVal = (val, isFreeFlag) => {
      if (isFreeFlag === true) return '0';
      if (val === 0) return '0';
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) return String(Math.round(val));
      const parsed = parseLandtourPriceValue(val);
      if (parsed.isFree) return '0';
      if (parsed.amount !== null && parsed.amount > 0) return String(parsed.amount);
      return '';
    };
    const parseEditorInputField = (rawStr) => {
      const s = String(rawStr ?? '').trim();
      if (s === '') return { value: null, isZero: false };
      const parsed = parseLandtourPriceValue(s);
      if (parsed.isFree) return { value: 0, isZero: true };
      if (parsed.amount !== null && parsed.amount > 0) return { value: parsed.amount, isZero: false };
      return { value: null, isZero: false };
    };
    const renderPriceRows = () => {
      priceList.replaceChildren();
      editing.prices.forEach((row, idx) => {
        const rGrid = el('div', undefined, 'p4grid');
        const rowIsFree = Boolean(row.isFree === true || (row.isFree !== false && (row.retailPrice === 0 || row.agencyPrice === 0) && !(Number(row.retailPrice) > 0 || Number(row.agencyPrice) > 0)));

        const la = el('label', 'Đối tượng / Tùy chọn');
        const ia = el('input');
        ia.value = row.label || '';
        ia.placeholder = 'Vd: Có Buffet trưa / Em bé dưới 1m (miễn phí)';
        ia.setAttribute('data-tt-lt-ed-label', String(idx));
        ia.oninput = () => { row.label = ia.value; };
        la.append(ia);

        const lb = el('label', 'Giá khách lẻ (VNĐ)');
        const ib = el('input');
        ib.type = 'number';
        ib.min = '0';
        ib.step = '1000';
        ib.placeholder = 'Trống = Liên hệ; 0 = Miễn phí';
        ib.setAttribute('data-tt-lt-ed-retail', String(idx));
        ib.value = formatEditorInputVal(row.retailPrice, rowIsFree);
        lb.append(ib);

        const lc = el('label', 'Giá Đại lý / CTV (VNĐ)');
        const ic = el('input');
        ic.type = 'number';
        ic.min = '0';
        ic.step = '1000';
        ic.placeholder = 'Trống = Liên hệ; 0 = Miễn phí';
        ic.setAttribute('data-tt-lt-ed-agency', String(idx));
        ic.value = formatEditorInputVal(row.agencyPrice, rowIsFree);
        lc.append(ic);

        const ld = el('label', 'Đơn vị');
        const id = el('input');
        id.value = row.unit || 'khách';
        id.setAttribute('data-tt-lt-ed-unit', String(idx));
        id.oninput = () => { row.unit = id.value; };
        ld.append(id);

        const statusRow = el('div', undefined, 'p4controls');
        const freeLbl = el('label');
        freeLbl.style.cssText = 'display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;cursor:pointer;';
        const freeCb = el('input');
        freeCb.type = 'checkbox';
        freeCb.checked = rowIsFree;
        freeCb.setAttribute('data-tt-lt-ed-free', String(idx));
        freeLbl.append(freeCb, el('span', 'Miễn phí (0đ)'));

        const statePill = el('span', '', 'tt-role-pill');
        statePill.setAttribute('data-tt-lt-ed-price-badge', String(idx));

        const syncRowBadge = () => {
          const isFreeNow = row.isFree === true;
          const rTxt = formatLandtourCellPrice(row.retailPrice, { isFree: isFreeNow });
          const aTxt = formatLandtourCellPrice(row.agencyPrice, { isFree: isFreeNow });
          if (isFreeNow) {
            statePill.textContent = 'Hiển thị: Miễn phí (0đ)';
          } else if (rTxt === 'Liên hệ' && aTxt === 'Liên hệ') {
            statePill.textContent = 'Hiển thị: Liên hệ (bỏ trống)';
          } else {
            statePill.textContent = `Khách lẻ: ${rTxt} · CTV: ${aTxt}`;
          }
        };

        const syncFromNumericInputs = () => {
          const rParsed = parseEditorInputField(ib.value);
          const aParsed = parseEditorInputField(ic.value);
          row.retailPrice = rParsed.value;
          row.agencyPrice = aParsed.value;
          const hasPos = (rParsed.value !== null && rParsed.value > 0) || (aParsed.value !== null && aParsed.value > 0);
          const hasZero = rParsed.isZero || aParsed.isZero;
          row.isFree = !hasPos && hasZero;
          freeCb.checked = row.isFree;
          syncRowBadge();
        };

        ib.oninput = syncFromNumericInputs;
        ic.oninput = syncFromNumericInputs;

        freeCb.onchange = () => {
          if (freeCb.checked) {
            row.isFree = true;
            row.retailPrice = 0;
            row.agencyPrice = 0;
            ib.value = '0';
            ic.value = '0';
          } else {
            row.isFree = false;
            if (row.retailPrice === 0) { row.retailPrice = null; ib.value = ''; }
            if (row.agencyPrice === 0) { row.agencyPrice = null; ic.value = ''; }
          }
          syncRowBadge();
        };

        syncRowBadge();
        rGrid.append(la, lb, lc, ld);
        statusRow.append(freeLbl, statePill);
        if (editing.prices.length > 1) {
          statusRow.append(btn('Xóa dòng này', () => { editing.prices.splice(idx, 1); renderPriceRows(); }));
        }
        const wrap = el('div', undefined, 'p4block');
        wrap.setAttribute('data-tt-lt-ed-price-row', String(idx));
        wrap.append(rGrid, statusRow);
        priceList.append(wrap);
      });
    };
    renderPriceRows();
    priceSec.append(priceList);
    form.append(priceSec);

    // Admin-only "Chương trình tour" vertical itinerary image section (isolated from tour thumbnail)
    const itineraryPanel = createLandtourItineraryImagePanel(editing, {
      ...ctx,
      designOverrides: ctx.designOverrides !== undefined
        ? ctx.designOverrides
        : (ctx.design?.landtourItineraryImages || getRuntimeLandtourItineraryOverrides() || {}),
      onStatus: setStatus
    });
    form.append(itineraryPanel);

    // Word-like Rich Text Editor (Bold, Italic, Underline, H3, List, Insert Table, Insert Image)
    form.append(el('h3', 'Nội dung chi tiết & Lịch trình chương trình (trình soạn thảo kiểu Word)'));
    const rteWrap = el('div', undefined, 'tt-rte-wrap');
    const toolbar = el('div', undefined, 'tt-rte-toolbar');
    const rteBody = el('div', undefined, 'tt-rte-body');
    rteBody.contentEditable = 'true';
    rteBody.innerHTML = sanitizeRichHtml(editing.contentHtml || '');
    const syncHtml = () => { editing.contentHtml = rteBody.innerHTML; };
    rteBody.addEventListener('input', syncHtml);

    const exec = (cmd, val = null) => {
      rteBody.focus();
      try { document.execCommand(cmd, false, val); } catch (_) {}
      syncHtml();
    };
    const inlineFile = el('input'); inlineFile.type = 'file'; inlineFile.accept = 'image/*'; inlineFile.hidden = true;
    inlineFile.onchange = async () => {
      const f = inlineFile.files?.[0]; if (!f) return;
      setStatus('Đang nén WebP & tải ảnh minh họa vào bài…');
      try {
        const up = await compressAndUploadMedia(f, {
          preset: 'tour',
          getAdminToken: ctx.getAdminToken,
          webhookUrl: ctx.webhookUrl || '',
          firestore: ctx.firestore || null,
          allowTinyInlineFallback: true
        });
        exec('insertHTML', `<p><img src="${up.url}" alt="Ảnh minh họa"></p>`);
        setStatus(`Đã chèn ảnh WebP (${Math.round((up.byteSize || 0) / 1024)} KB) vào bài viết.`);
      } catch (e) { setStatus(e.message || 'Không chèn được ảnh.'); }
      finally { inlineFile.value = ''; }
    };

    toolbar.append(
      btn('In đậm', () => exec('bold')),
      btn('In nghiêng', () => exec('italic')),
      btn('Gạch chân', () => exec('underline')),
      btn('Tiêu đề mục', () => exec('formatBlock', 'H3')),
      btn('Đoạn văn', () => exec('formatBlock', 'P')),
      btn('Danh sách chấm', () => exec('insertUnorderedList')),
      btn('Danh sách số', () => exec('insertOrderedList')),
      btn('Chèn bảng', () => {
        const rows = Math.min(20, Math.max(2, parseInt(prompt('Số dòng của bảng (gồm tiêu đề):', '4') || '4', 10) || 4));
        const cols = Math.min(8, Math.max(2, parseInt(prompt('Số cột của bảng:', '3') || '3', 10) || 3));
        let html = '<table><thead><tr>' + Array.from({ length: cols }, (_, i) => `<th>Cột ${i + 1}</th>`).join('') + '</tr></thead><tbody>';
        for (let r = 1; r < rows; r++) html += '<tr>' + Array.from({ length: cols }, () => '<td>Nội dung</td>').join('') + '</tr>';
        html += '</tbody></table><p></p>';
        exec('insertHTML', html);
      }),
      btn('Chèn ảnh URL', () => {
        const rawUrl = prompt('Dán đường dẫn ảnh hoặc link Google Drive:');
        const safe = normalizeMediaUrl(rawUrl || '');
        if (!safe) { setStatus('Đường dẫn ảnh chưa hợp lệ.'); return; }
        exec('insertHTML', `<p><img src="${safe}" alt="Ảnh chương trình"></p>`);
      }),
      btn('Tải ảnh vào bài', () => inlineFile.click()),
      btn('Xóa định dạng', () => exec('removeFormat')),
      inlineFile
    );
    rteWrap.append(toolbar, rteBody);
    form.append(rteWrap);

    // Structured sections suggested from LAND TOUR DA NANG
    const g2 = el('div', undefined, 'p4grid');
    for (const [key, lbl, ph] of [
      ['includes', 'Giá bao gồm', 'Xe đưa đón, HDV, vé tham quan, ăn trưa, nước suối, VAT…'],
      ['childPolicy', 'Chính sách trẻ em', 'Trẻ dưới 1m miễn phí; 1m–1m4 tính 75%; trên 1m4 tính như người lớn…'],
      ['surcharges', 'Phụ thu (nước ngoài / ngoài trung tâm / Lễ Tết)', 'Phụ thu khách nước ngoài +100.000đ/khách…'],
      ['notes', 'Ghi chú & Điều kiện đặt tour', 'Chốt danh sách trước 17h ngày hôm trước…']
    ]) {
      const l = el('label', lbl);
      const ta = el('textarea'); ta.rows = 3; ta.value = editing[key] || ''; ta.placeholder = ph;
      ta.oninput = () => { editing[key] = ta.value; };
      l.append(ta);
      g2.append(l);
    }
    form.append(g2);

    const foot = el('div', undefined, 'p4controls');
    foot.append(
      btn('Lưu & Đăng lên web (ánh xạ về Sheet)', () => { syncHtml(); saveTour(editing, 'upsert'); }, 'action p4primary'),
      btn('Hủy bỏ', () => { editing = null; draw(); })
    );
    form.append(foot);
    return form;
  }

  function draw() {
    body.replaceChildren(editing ? renderEditorForm() : renderList());
  }
  draw();
}
