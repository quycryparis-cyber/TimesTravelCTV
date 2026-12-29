/* TimesTravelCTV v6.5 | Pro 1-Click Visual Live Editor (Lazy-Loaded: 0 KB on regular CTV devices!)
 * Features:
 * - Top Dock 48px (#tt-ve-dock) + Draggable Left Toolbox (#tt-ve-toolbox) + 3-State Lifecycle (EDIT_ACTIVE <-> PAUSED_BROWSE)
 * - iLovePDF-Style 1-Click Auto Layer Scanner + 5-Tab Full Inspector (Chữ / Màu & Khung / Ảnh / Hiệu ứng / Liên kết)
 * - Marquee Draw-to-Insert (.tt-ve-marquee-rect via 'Vẽ khung' or Alt+Drag) + Touch Drop-Rail (.tt-ve-drop-rail) for 8 Media Formats
 * - 7 Legacy Anchor Zones (data-tt-zone) + 7 Responsive Block Templates + SortableJS drag-and-drop reorder
 * - Direct edit for 6 Hybrid Home Banners (auto/manual + expiresAt), Hero Slider & Hotel Cards
 * - Orange Sheet Lock protection on synced Sheet 1 rate tables
 * - Canvas 4-Ratio Image Cropper (< 280KB WebP) + Animated GIF/WebP (<= 1.5MB) bypass upload
 * - 400ms Autosave Journal (tt_ve_autosave_v65), Firestore Quota Guard, Key-Level 3-Way Rebase & 15-Version Cold History
 */
import { DEFAULT_THEME, normalizeMediaUrl, measureDesignFirestoreBodyBytes } from '../FirestoreCatalog.js';
import { VISUAL_ZONES, BLOCK_TEMPLATES, createDefaultBlock, sanitizeZoneHtml, renderZoneInto } from '../utils/ZoneRenderer.js';
import {
  MEDIA_BLOCK_TEMPLATES,
  MEDIA_TYPE_SET,
  DYNAMIC_ANCHORS,
  createDefaultMediaBlock,
  renderDynamicAnchorInto,
  ensureMediaRuntimeCss,
  makeSlotAnchorKey,
  parseSlotAnchorKey,
  syncSlotAnchoredMediaBlocks
} from '../utils/MediaZoneRuntime.js';
import {
  normalizeDesignSchemaV65,
  makeGroupKey,
  makeItemKey,
  safeCssColor,
  resolveLayerFontToken,
  mountCompiledLayerCss,
  ensureLayerActionCaptureInstalled,
  applyStructuralOverrides,
  checkDesignPayloadBudget,
  rebaseDesignKeyLevel3Way
} from '../utils/LayerOverrides.js';
import { ensureFontsLoaded } from '../utils/FontRegistry.js';
import { mergeBannerSlotConfigs, FALLBACK_BANNER_IMAGES } from './HomeBannerGrid.js';
import { compressAndUploadMedia } from '../utils/MediaUploader.js';
import { mountHotelSearchPicker } from '../utils/HotelSearchPicker.js';
import { loadSortable, loadDomPurify } from '../utils/lazyVendor.js';
import { mountFloatingToolbox } from './ve/FloatingToolbox.js';
import {
  resolveInspectableLayer,
  mountLayerHoverRing,
  renderLayerInspectorDrawer,
  extractPainterStyle,
  createInlineStyledTextField
} from './ve/LayerInspector.js';
import {
  mountMarqueeInserter,
  decorateDynamicAnchors
} from './ve/MarqueeInserter.js';
import { openMediaBlockModal } from './ve/MediaBlockModal.js';
import {
  PILOT_LANDTOUR_ITINERARY_IMAGES,
  resolveLandtourItineraryKey,
  setRuntimeLandtourItineraryOverrides
} from './LandtourDocViewer.js';
import {
  createLandtourItineraryImagePanel,
  canEditLandtourItineraryImage
} from './LandtourEditor.js';

export const LOCAL_DRAFT_KEY = 'tt_visual_editor_draft_v62';
export const AUTOSAVE_JOURNAL_KEY = 'tt_ve_autosave_v65';
export const MAX_UNDO_STEPS = 50;
export const MAX_HISTORY_SNAPSHOTS = 15;
export const FIRESTORE_DESIGN_BODY_LIMIT_BYTES = 850 * 1024;

export const THEME_PRESETS_6 = Object.freeze([
  { id: 'emerald', name: 'Xanh Lục Bảo (Mặc định)', bannerBg: '#133C31', bannerText: '#F8F7F3', copperAccent: '#C47B5B', ctaBg: '#A65E42' },
  { id: 'navy', name: 'Xanh Navy Sang Trọng', bannerBg: '#14284B', bannerText: '#F8FAFC', copperAccent: '#C89B5B', ctaBg: '#9B5A3A' },
  { id: 'moss', name: 'Rêu Trầm Cổ Điển', bannerBg: '#1F3A32', bannerText: '#F8F7F3', copperAccent: '#C48A5A', ctaBg: '#8E4B32' },
  { id: 'burgundy', name: 'Đỏ Đô Thượng Lưu', bannerBg: '#5C1B2E', bannerText: '#FFF7F5', copperAccent: '#D2A16E', ctaBg: '#9B3D47' },
  { id: 'espresso', name: 'Nâu Cà Phê Ấm', bannerBg: '#3B261C', bannerText: '#FAF6F2', copperAccent: '#C88D55', ctaBg: '#9A5432' },
  { id: 'obsidian', name: 'Đen Than Ánh Đồng', bannerBg: '#181E24', bannerText: '#F8F9FA', copperAccent: '#D19A66', ctaBg: '#A45D3F' }
]);

export const BANNER_UPLOAD_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
export const BANNER_UPLOAD_MAX_BYTES = 15 * 1024 * 1024;
const ALLOWED_BANNER_MIME_RE = /^image\/(?:jpeg|jpg|png|webp)$/i;
const ALLOWED_BANNER_EXT_RE = /\.(?:jpe?g|png|webp)$/i;
const BLOCKED_BANNER_EDIT_ROLES = new Set(['ctv', 'sales', 'accountant', 'viewer', 'guest', 'ctv_pilot', 'pilot_ctv']);

export function isAllowedBannerUploadFile(file) {
  if (!file || typeof file !== 'object') {
    return { ok: false, message: 'Chưa chọn tệp ảnh hợp lệ.' };
  }
  const mime = String(file.type || '').trim();
  const name = String(file.name || '').trim();
  const mimeOk = mime ? ALLOWED_BANNER_MIME_RE.test(mime) : false;
  const extOk = name ? ALLOWED_BANNER_EXT_RE.test(name) : false;
  if (!mimeOk && !(mime === '' && extOk)) {
    return { ok: false, message: 'Định dạng ảnh chưa được hỗ trợ. Vui lòng chọn ảnh JPG, PNG hoặc WebP.' };
  }
  if (mime && !mimeOk) {
    return { ok: false, message: 'Định dạng ảnh chưa được hỗ trợ. Vui lòng chọn ảnh JPG, PNG hoặc WebP.' };
  }
  const size = Number(file.size || 0);
  if (Number.isFinite(size) && size > BANNER_UPLOAD_MAX_BYTES) {
    return { ok: false, message: 'Dung lượng ảnh vượt quá 15 MB. Vui lòng chọn ảnh nhẹ hơn.' };
  }
  return { ok: true, message: '' };
}

export function canEditBannerMedia(ctx = {}) {
  if (!ctx || typeof ctx !== 'object') return false;
  if (ctx.readOnly === true || ctx.canEdit === false || ctx.canEditBanners === false || ctx.canEditHomeBanners === false) {
    return false;
  }
  let persona = String(ctx.pilotPersona || ctx.user?.pilotPersona || '').trim().toLowerCase();
  if (!persona) {
    try {
      persona = String(globalThis?.sessionStorage?.getItem?.('tt_ops_pilot_persona') || '').trim().toLowerCase();
    } catch (_) {}
  }
  if (persona && BLOCKED_BANNER_EDIT_ROLES.has(persona)) return false;

  // v6.11.47: 1:1 PHÂN QUYỀN (J=TRUE && AT=TRUE -> design_media) allows Sales/OP staff (e.g. NV024 Thu Hien)
  // to edit/upload visual & banner media without being blocked by legacy staffRole === 'sales'.
  const hasExplicitDesignPerm = Boolean(
    ctx.user?.permissions?.design_media === true
    || ctx.permissions?.design_media === true
    || (typeof ctx.canEditVisual === 'function' && Boolean(ctx.canEditVisual()))
  );
  if (hasExplicitDesignPerm) return true;

  const roles = [ctx.role, ctx.staffRole, ctx.user?.staffRole, ctx.user?.role]
    .map((r) => String(r || '').trim().toLowerCase())
    .filter(Boolean);
  if (roles.some((r) => BLOCKED_BANNER_EDIT_ROLES.has(r))) return false;
  if (typeof ctx.canEditBanners === 'function') return Boolean(ctx.canEditBanners());
  if (typeof ctx.canEditHomeBanners === 'function') return Boolean(ctx.canEditHomeBanners());
  if (typeof ctx.canEditVisual === 'function') return Boolean(ctx.canEditVisual());
  if (ctx.canEditVisual === false) return false;
  return true;
}

/* ===== Pure Exported Helpers (100% Unit-Testable) ===== */

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function relLuminance({ r, g, b }) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function computeWcagContrast(hexBg, hexFg = '#F8F7F3') {
  const a = hexToRgb(hexBg);
  const b = hexToRgb(hexFg);
  if (!a || !b) return { ratio: 1, passAA: false, passAAA: false, label: 'Mã màu không hợp lệ' };
  const l1 = relLuminance(a);
  const l2 = relLuminance(b);
  const ratio = Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
  const passAA = ratio >= 4.5;
  const passAAA = ratio >= 7.0;
  return {
    ratio,
    passAA,
    passAAA,
    label: passAAA
      ? `Rất rõ nét (${ratio}:1 · AAA Đạt)`
      : passAA
        ? `Dễ đọc (${ratio}:1 · AA Đạt)`
        : `Tương phản thấp (${ratio}:1 · Chữ dễ bị chìm!)`
  };
}

export function createEditorHistory(initialState, maxSteps = MAX_UNDO_STEPS) {
  const stack = [structuredClone(initialState)];
  let index = 0;
  return {
    current() { return structuredClone(stack[index]); },
    push(nextState) {
      stack.splice(index + 1);
      stack.push(structuredClone(nextState));
      if (stack.length > maxSteps) stack.shift();
      index = stack.length - 1;
      return this.status();
    },
    undo() {
      if (index <= 0) return null;
      index--;
      return structuredClone(stack[index]);
    },
    redo() {
      if (index >= stack.length - 1) return null;
      index++;
      return structuredClone(stack[index]);
    },
    canUndo() { return index > 0; },
    canRedo() { return index < stack.length - 1; },
    status() { return { index, length: stack.length, canUndo: index > 0, canRedo: index < stack.length - 1 }; }
  };
}

function compactDesignSnapshot(design) {
  const lo = (design?.layerOverrides && typeof design.layerOverrides === 'object')
    ? {
        groups: structuredClone(design.layerOverrides.groups || {}),
        items: structuredClone(design.layerOverrides.items || {})
      }
    : { groups: {}, items: {} };
  return {
    theme: structuredClone(design?.theme || DEFAULT_THEME),
    homeBanners: structuredClone(Array.isArray(design?.homeBanners) ? design.homeBanners : []),
    zones: structuredClone(design?.zones && typeof design.zones === 'object' ? design.zones : {}),
    dynamicZones: structuredClone(design?.dynamicZones && typeof design.dynamicZones === 'object' ? design.dynamicZones : {}),
    layerOverrides: lo,
    heroEnabled: design?.heroEnabled !== false,
    heroEffect: design?.heroEffect || 'slide',
    heroAutoplayMs: Number(design?.heroAutoplayMs ?? 5000),
    heroSlides: structuredClone(Array.isArray(design?.heroSlides) ? design.heroSlides : []),
    landtourItineraryImages: structuredClone(
      design?.landtourItineraryImages && typeof design.landtourItineraryImages === 'object' && !Array.isArray(design.landtourItineraryImages)
        ? design.landtourItineraryImages
        : {}
    )
  };
}

export function buildPublishedDesignPayload({
  draftDesign,
  baseRev = 1,
  serverDesign = null,
  actorEmail = '',
  note = '',
  forceOverwrite = false,
  maxHistory = MAX_HISTORY_SNAPSHOTS
} = {}) {
  const serverRev = Number(serverDesign?.designRev || baseRev || 1);
  if (!forceOverwrite && serverDesign && serverRev > Number(baseRev || 1)) {
    return {
      ok: false,
      conflict: true,
      serverRev,
      baseRev: Number(baseRev || 1),
      serverUpdatedBy: serverDesign.publishedBy || '',
      serverUpdatedAt: serverDesign.updatedAt || ''
    };
  }
  const prevHistory = Array.isArray(serverDesign?.history)
    ? serverDesign.history
    : (Array.isArray(draftDesign?.history) ? draftDesign.history : []);
  const nextHistory = [...prevHistory];
  if (serverDesign) {
    nextHistory.unshift({
      rev: serverRev,
      publishedAt: serverDesign.updatedAt || new Date().toISOString(),
      publishedBy: serverDesign.publishedBy || 'Quản trị viên',
      note: serverDesign.publishNote || `Phiên bản #${serverRev}`,
      snapshot: compactDesignSnapshot(serverDesign)
    });
  }
  const trimmedHistory = nextHistory.slice(0, maxHistory);
  const nextRev = serverRev + 1;
  const payload = {
    ...structuredClone(draftDesign),
    designRev: nextRev,
    publishedBy: String(actorEmail || 'Quản trị viên'),
    publishNote: String(note || `Xuất bản #${nextRev}`),
    updatedAt: new Date().toISOString(),
    history: trimmedHistory
  };
  return { ok: true, conflict: false, nextRev, payload };
}

export function restoreFromHistorySnapshot(currentDesign, historyEntry, actorEmail = '') {
  if (!historyEntry || !historyEntry.snapshot) return null;
  const curRev = Math.max(1, Number(currentDesign?.designRev || 1));
  const snap = structuredClone(historyEntry.snapshot);
  const existingHistory = Array.isArray(currentDesign?.history) ? currentDesign.history : [];
  const nextHistory = [
    {
      rev: curRev,
      publishedAt: currentDesign?.updatedAt || new Date().toISOString(),
      publishedBy: currentDesign?.publishedBy || 'Quản trị viên',
      note: `Trước khi khôi phục #${historyEntry.rev || '?'}`,
      snapshot: compactDesignSnapshot(currentDesign)
    },
    ...existingHistory
  ].slice(0, MAX_HISTORY_SNAPSHOTS);

  const restoredLo = (snap.layerOverrides && typeof snap.layerOverrides === 'object')
    ? {
        groups: snap.layerOverrides.groups && typeof snap.layerOverrides.groups === 'object' ? snap.layerOverrides.groups : {},
        items: snap.layerOverrides.items && typeof snap.layerOverrides.items === 'object' ? snap.layerOverrides.items : {}
      }
    : { groups: {}, items: {} };

  return {
    ...structuredClone(currentDesign),
    theme: { ...DEFAULT_THEME, ...(snap.theme || {}) },
    homeBanners: Array.isArray(snap.homeBanners) ? snap.homeBanners : [],
    zones: snap.zones && typeof snap.zones === 'object' ? snap.zones : {},
    dynamicZones: snap.dynamicZones && typeof snap.dynamicZones === 'object' ? snap.dynamicZones : {},
    layerOverrides: restoredLo,
    heroEnabled: snap.heroEnabled !== false,
    heroEffect: snap.heroEffect || 'slide',
    heroAutoplayMs: Number(snap.heroAutoplayMs ?? 5000),
    heroSlides: Array.isArray(snap.heroSlides) ? snap.heroSlides : [],
    landtourItineraryImages: (snap.landtourItineraryImages && typeof snap.landtourItineraryImages === 'object' && !Array.isArray(snap.landtourItineraryImages))
      ? snap.landtourItineraryImages
      : (currentDesign?.landtourItineraryImages && typeof currentDesign.landtourItineraryImages === 'object' ? structuredClone(currentDesign.landtourItineraryImages) : {}),
    designRev: curRev + 1,
    publishedBy: String(actorEmail || 'Quản trị viên'),
    publishNote: `Khôi phục từ phiên bản #${historyEntry.rev || '?'}`,
    updatedAt: new Date().toISOString(),
    history: nextHistory
  };
}

export function findInlineBase64ImagePaths(obj, prefix = '', out = [], { skipHistory = true } = {}) {
  if (!obj) return out;
  if (typeof obj === 'string') {
    if (/^data:image\//i.test(obj.trim())) out.push(prefix || '(root)');
    return out;
  }
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      findInlineBase64ImagePaths(obj[i], `${prefix}[${i}]`, out, { skipHistory });
      if (out.length >= 10) break;
    }
    return out;
  }
  if (typeof obj === 'object') {
    for (const k of Object.keys(obj)) {
      if (skipHistory && k === 'history' && !prefix) continue;
      const nextPath = prefix ? `${prefix}.${k}` : k;
      findInlineBase64ImagePaths(obj[k], nextPath, out, { skipHistory });
      if (out.length >= 10) break;
    }
  }
  return out;
}

export function enforceDesignFirestoreBodyBudget(payload, {
  maxBodyBytes = FIRESTORE_DESIGN_BODY_LIMIT_BYTES,
  updatedAt = ''
} = {}) {
  const working = structuredClone(payload || {});
  const ts = String(updatedAt || working.updatedAt || new Date().toISOString());
  const originalHistory = Array.isArray(working.history) ? working.history : [];
  const trimmedHistoryFrom = originalHistory.length;
  let trimmedHistoryTo = originalHistory.length;

  const initialBodyBytes = measureDesignFirestoreBodyBytes(working, ts);
  let finalBodyBytes = initialBodyBytes;

  if (finalBodyBytes > maxBodyBytes && originalHistory.length > 0) {
    if (!Array.isArray(working.historyIndex) || working.historyIndex.length === 0) {
      working.historyIndex = originalHistory.map((h) => ({
        rev: h?.rev,
        publishedAt: h?.publishedAt || '',
        publishedBy: h?.publishedBy || '',
        note: h?.note || ''
      }));
    }
    const trimSteps = [];
    if (originalHistory.length > 2) trimSteps.push(2);
    if (originalHistory.length > 1) trimSteps.push(1);
    trimSteps.push(0);

    for (const cap of trimSteps) {
      working.history = originalHistory.slice(0, cap);
      trimmedHistoryTo = working.history.length;
      finalBodyBytes = measureDesignFirestoreBodyBytes(working, ts);
      if (finalBodyBytes <= maxBodyBytes) break;
    }
  }

  const base64Paths = findInlineBase64ImagePaths(working, '', [], { skipHistory: true });
  const reasons = [];
  if (base64Paths.length > 0) {
    reasons.push(`chứa ${base64Paths.length} ảnh Base64 nhúng trực tiếp (${base64Paths.slice(0, 3).join(', ')})`);
  }
  if (finalBodyBytes > maxBodyBytes) {
    reasons.push(`dung lượng HTTP body Firestore đạt ${Math.round(finalBodyBytes / 1024)} KB > giới hạn an toàn ${Math.round(maxBodyBytes / 1024)} KB (trần 1.024 KB) dù đã cắt gọn lịch sử inline`);
  }

  if (reasons.length > 0) {
    return {
      ok: false,
      blocked: true,
      payload: working,
      initialBodyBytes,
      finalBodyBytes,
      trimmedHistoryFrom,
      trimmedHistoryTo,
      base64Paths,
      reasons,
      message: `Chặn xuất bản (giữ nguyên bản cũ trên máy chủ): ${reasons.join('; ')}.`
    };
  }

  return {
    ok: true,
    blocked: false,
    payload: working,
    initialBodyBytes,
    finalBodyBytes,
    trimmedHistoryFrom,
    trimmedHistoryTo,
    base64Paths: [],
    reasons: [],
    message: trimmedHistoryTo < trimmedHistoryFrom
      ? `Đã tự cắt gọn lịch sử inline (${trimmedHistoryFrom} -> ${trimmedHistoryTo} bản, còn ${Math.round(finalBodyBytes / 1024)} KB <= ${Math.round(maxBodyBytes / 1024)} KB).`
      : ''
  };
}

export function formatPublishErrorMessage(err) {
  if (!err) return 'Không rõ nguyên nhân (kiểm tra quyền design_media).';
  const msg = String(err.message || err || '').trim();
  const httpStatus = Number(err.httpStatus || err.status || 0);
  const fsStatus = String(err.firestoreStatus || '').trim();
  const detail = String(err.detail || '').trim();
  if (err.isTimeout || err.code === 'FIRESTORE_WRITE_TIMEOUT' || err.name === 'AbortError' || err.name === 'TimeoutError') {
    return msg || 'FIRESTORE_WRITE_TIMEOUT: Quá thời gian chờ ghi Firestore (12s, AbortError).';
  }
  const hasHttpInMsg = httpStatus > 0 && msg.includes(String(httpStatus));
  const hasFsInMsg = !fsStatus || msg.includes(fsStatus);
  if (msg && hasHttpInMsg && hasFsInMsg) return msg;
  const tagParts = [];
  if (httpStatus > 0) tagParts.push(`HTTP ${httpStatus}`);
  if (fsStatus) tagParts.push(fsStatus);
  const prefix = tagParts.length ? `[${tagParts.join(' ')}] ` : '';
  const body = detail && !msg.includes(detail) ? `${msg || 'FIRESTORE_WRITE_ERROR'}: ${detail}` : (msg || 'FIRESTORE_WRITE_ERROR');
  return `${prefix}${body}`;
}

/* ===== DOM Helpers ===== */
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};
const btn = (label, onClick, cls = 'tt-ve-btn') => {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = onClick;
  return b;
};
const markChrome = (node) => {
  if (node && typeof node.setAttribute === 'function') {
    node.setAttribute('data-tt-ve-chrome', '1');
  }
  return node;
};

/* ===== Canvas 4-Ratio Interactive Cropper Modal ===== */
export function openImageCropModal(file, { defaultRatio = 16 / 10, onConfirm } = {}) {
  const ratios = [
    ['16:10 (Banner)', 16 / 10],
    ['4:3 (Thẻ)', 4 / 3],
    ['1:1 (Vuông)', 1],
    ['16:9 (Rộng)', 16 / 9],
    ['Tự do', 0]
  ];
  let activeRatio = defaultRatio;
  let offsetX = 0.5;
  let offsetY = 0.5;
  let zoom = 1;

  const backdrop = markChrome(el('div', undefined, 'tt-ve-modal-backdrop'));
  const modal = el('div', undefined, 'tt-ve-modal');
  const head = el('div', undefined, 'tt-ve-drawer-head');
  head.append(el('h3', 'Cắt ảnh chuẩn & Nén WebP (< 280 KB)'), btn('Đóng', () => backdrop.remove(), 'tt-ve-btn'));
  const body = el('div', undefined, 'tt-ve-drawer-body');
  const canvas = el('canvas', undefined, 'tt-ve-crop-canvas');
  const infoLine = el('p', 'Đang đọc ảnh…', 'p4note');

  const ratioRow = el('div', undefined, 'p4controls');
  const ratioBtns = [];
  let loadedImg = null;

  const computeCurrentCropRect = () => {
    if (!loadedImg) return null;
    const sw = loadedImg.naturalWidth || loadedImg.width || 1;
    const sh = loadedImg.naturalHeight || loadedImg.height || 1;
    let cw = sw / zoom;
    let ch = sh / zoom;
    if (activeRatio > 0) {
      if (cw / ch > activeRatio) cw = ch * activeRatio;
      else ch = cw / activeRatio;
    }
    const maxX = Math.max(0, sw - cw);
    const maxY = Math.max(0, sh - ch);
    return {
      x: Math.round(maxX * offsetX),
      y: Math.round(maxY * offsetY),
      w: Math.max(1, Math.round(cw)),
      h: Math.max(1, Math.round(ch))
    };
  };

  const redrawPreview = () => {
    if (!loadedImg) return;
    const r = computeCurrentCropRect();
    const outW = 640;
    const outH = Math.max(160, Math.round(outW * (r.h / Math.max(1, r.w))));
    canvas.width = outW;
    canvas.height = outH;
    const c = canvas.getContext('2d');
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, outW, outH);
    c.drawImage(loadedImg, r.x, r.y, r.w, r.h, 0, 0, outW, outH);
    infoLine.textContent = `Khung cắt: ${r.w}×${r.h}px · Ảnh gốc: ${Math.round((file.size || 0) / 1024)} KB → Tự động nén WebP < 280 KB`;
  };

  for (const [lbl, val] of ratios) {
    const rb = btn(lbl, () => {
      activeRatio = val;
      ratioBtns.forEach((x) => x.b.classList.toggle('p4primary', x.val === val));
      redrawPreview();
    }, val === activeRatio ? 'action p4primary' : 'action soft');
    ratioBtns.push({ val, b: rb });
    ratioRow.append(rb);
  }

  const mkSlider = (labelTxt, min, max, step, val, onVal) => {
    const l = el('label', labelTxt);
    const inp = el('input');
    inp.type = 'range'; inp.min = String(min); inp.max = String(max); inp.step = String(step); inp.value = String(val);
    inp.oninput = () => { onVal(Number(inp.value)); redrawPreview(); };
    l.append(inp);
    return { wrap: l, input: inp };
  };

  const sZoom = mkSlider('Phóng to khung cắt', 1, 2.4, 0.05, 1, (v) => { zoom = v; });
  const sOffX = mkSlider('Dịch ngang (Trái - Phải)', 0, 1, 0.02, 0.5, (v) => { offsetX = v; });
  const sOffY = mkSlider('Dịch dọc (Trên - Dưới)', 0, 1, 0.02, 0.5, (v) => { offsetY = v; });
  const sliders = el('div', undefined, 'p4grid');
  sliders.append(sZoom.wrap, sOffX.wrap, sOffY.wrap);

  // Direct Canvas pointer drag-to-pan (mouse & touch)
  let dragStart = null;
  canvas.title = 'Kéo trực tiếp trên ảnh để căn góc cắt';
  canvas.addEventListener('pointerdown', (ev) => {
    if (!loadedImg) return;
    dragStart = { x: ev.clientX, y: ev.clientY, ox: offsetX, oy: offsetY };
    canvas.classList.add('is-dragging');
    try { canvas.setPointerCapture?.(ev.pointerId); } catch (_) {}
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!dragStart || !loadedImg) return;
    const rect = canvas.getBoundingClientRect();
    const dx = (ev.clientX - dragStart.x) / Math.max(120, rect.width || 300);
    const dy = (ev.clientY - dragStart.y) / Math.max(90, rect.height || 200);
    offsetX = Math.max(0, Math.min(1, Number((dragStart.ox - dx).toFixed(3))));
    offsetY = Math.max(0, Math.min(1, Number((dragStart.oy - dy).toFixed(3))));
    sOffX.input.value = String(offsetX);
    sOffY.input.value = String(offsetY);
    redrawPreview();
  });
  const endDrag = () => {
    dragStart = null;
    canvas.classList.remove('is-dragging');
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  const confirmBtn = btn('Cắt, Nén WebP & Tải lên ngay', async () => {
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Đang nén WebP & tải lên…';
    infoLine.style.color = '';
    infoLine.style.fontWeight = '';
    try {
      const cropRect = computeCurrentCropRect();
      await onConfirm({ cropRect, aspectRatio: activeRatio });
      backdrop.remove();
    } catch (e) {
      infoLine.textContent = 'Lỗi tải ảnh: ' + (e?.message || 'Không tải được ảnh lên máy chủ R2/Drive.');
      infoLine.style.color = '#B91C1C';
      infoLine.style.fontWeight = '600';
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Thử tải ảnh lại';
    }
  }, 'action p4primary');

  body.append(canvas, infoLine, ratioRow, sliders, confirmBtn);
  modal.append(head, body);
  backdrop.append(modal);
  document.body.appendChild(backdrop);

  const fr = new FileReader();
  fr.onload = () => {
    const img = new Image();
    img.onload = () => { loadedImg = img; redrawPreview(); };
    img.src = String(fr.result || '');
  };
  fr.readAsDataURL(file);
}

/* ===== Main Visual Web Editor Controller ===== */
export function mountVisualEditor(ctx = {}) {
  let active = true;
  let editMode = true; // true = EDIT_ACTIVE, false = PAUSED_BROWSE
  let activeTool = 'select'; // 'select' | 'marquee' | 'painter'
  let painterClipboard = null; // copied visual style props for Format Painter
  let lastInspectedLayer = null;
  let lastInspectorTab = '';
  let lastInspectorRole = '';
  let mobilePreview = false;
  let dirty = false;
  let selectedBlockRef = null; // { zoneId, anchorId, blockId }
  let activeChip = null;
  let activeDrawer = null;
  let activeDrawerReopener = null;
  let activeMediaModal = null;
  let sortableInstances = [];
  let SortableCtor = null;
  let domPurifyInst = null;
  let autosaveTimer = null;
  let styleScrubTimer = null;
  const handledKeyEvents = new WeakSet();

  const baseDesign = normalizeDesignSchemaV65(structuredClone(ctx.getSiteContent?.()?.design || {}));
  baseDesign.theme = { ...DEFAULT_THEME, ...(baseDesign.theme || {}) };
  baseDesign.homeBanners = mergeBannerSlotConfigs(baseDesign.homeBanners);
  let currentBaseRev = Math.max(1, Number(baseDesign.designRev || 1));
  let initialBaseDesign = structuredClone(baseDesign);

  // Check if an unsaved local draft exists (v6.5 journal first, fallback to legacy v6.2 key)
  let workingDesign = structuredClone(baseDesign);
  if (!workingDesign.landtourItineraryImages || typeof workingDesign.landtourItineraryImages !== 'object' || Array.isArray(workingDesign.landtourItineraryImages)) {
    workingDesign.landtourItineraryImages = {};
  }
  setRuntimeLandtourItineraryOverrides(workingDesign.landtourItineraryImages);
  try {
    const savedRaw = localStorage.getItem(AUTOSAVE_JOURNAL_KEY) || localStorage.getItem(LOCAL_DRAFT_KEY);
    if (savedRaw) {
      const parsed = JSON.parse(savedRaw);
      if (parsed && parsed.design && Number(parsed.baseRev || 0) === currentBaseRev) {
        if (window.confirm('Có bản nháp chỉnh sửa chưa xuất bản từ lần trước. Bạn muốn khôi phục bản nháp này không?')) {
          workingDesign = normalizeDesignSchemaV65(parsed.design);
          workingDesign.theme = { ...DEFAULT_THEME, ...(workingDesign.theme || {}) };
          workingDesign.homeBanners = mergeBannerSlotConfigs(workingDesign.homeBanners);
          dirty = true;
        }
      }
    }
  } catch (_) {}

  const historyStack = createEditorHistory(workingDesign, MAX_UNDO_STEPS);

  const getStateMode = () => {
    if (!active) return 'INACTIVE';
    return editMode ? 'EDIT_ACTIVE' : 'PAUSED_BROWSE';
  };

  const emitModeChange = () => {
    try {
      const EvCtor = globalThis.CustomEvent || window?.CustomEvent;
      if (typeof EvCtor === 'function') {
        document.dispatchEvent(new EvCtor('tt-ve-mode-change', {
          detail: {
            active,
            editMode: Boolean(active && editMode),
            dirty,
            stateMode: getStateMode()
          }
        }));
      }
    } catch (_) {}
  };

  const handleLayerActionNavigate = ({ type, target } = {}) => {
    if (!type) return;
    if (type === 'hotel' && target) ctx.onSelectHotel?.(target);
    else if (type === 'tab' && target) ctx.onSelectTab?.(target);
    else if (type === 'ticket') {
      if (typeof ctx.onSelectTicket === 'function') ctx.onSelectTicket(target);
      else ctx.onSelectTab?.('tickets');
    } else if (type === 'landtour') {
      if (typeof ctx.onSelectLandtour === 'function') ctx.onSelectLandtour(target);
      else ctx.onSelectTab?.('landtours');
    } else if (type === 'voucher') {
      ctx.onSelectTab?.('voucher');
    } else if (type === 'copy' && target) {
      if (typeof ctx.onCopy === 'function') ctx.onCopy(target);
      else try { navigator?.clipboard?.writeText?.(target); } catch (_) {}
    }
  };

  ensureLayerActionCaptureInstalled({ doc: document, onNavigate: handleLayerActionNavigate });
  ensureMediaRuntimeCss(document);

  // Lazy-load SortableJS & DOMPurify in background
  loadSortable().then((S) => { SortableCtor = S; if (active) refreshOverlays(); }).catch(() => {});
  loadDomPurify().then((dp) => { domPurifyInst = dp; }).catch(() => {});

  const dock = markChrome(el('div', undefined, 'tt-ve-dock'));
  dock.id = 'tt-ve-dock';
  const statusPill = el('span', 'Đang bật chế độ Sửa trực quan', 'tt-ve-status-pill');
  statusPill.title = 'Đang bật chế độ Sửa trực quan';
  const setStatus = (msg, opts = {}) => {
    const fullText = String(msg || '');
    statusPill.textContent = fullText;
    statusPill.title = fullText;
    statusPill.setAttribute('data-full-status', fullText);
    const isError = opts?.isError === true || /^(?:Lỗi|Chặn xuất bản|Không thể)/i.test(fullText);
    statusPill.classList.toggle('is-error', isError);
    if (isError) {
      statusPill.setAttribute('role', 'alert');
      statusPill.style.maxWidth = 'min(92vw, 680px)';
      statusPill.style.whiteSpace = 'normal';
      statusPill.style.overflow = 'visible';
      statusPill.style.textOverflow = 'clip';
      statusPill.style.borderRadius = '10px';
      statusPill.style.lineHeight = '1.3';
      statusPill.style.color = '#FEE2E2';
      statusPill.style.background = 'rgba(220,38,38,.28)';
      statusPill.style.borderColor = 'rgba(248,113,113,.75)';
    } else {
      statusPill.removeAttribute('role');
      statusPill.style.maxWidth = '';
      statusPill.style.whiteSpace = '';
      statusPill.style.overflow = '';
      statusPill.style.textOverflow = '';
      statusPill.style.borderRadius = '';
      statusPill.style.lineHeight = '';
      statusPill.style.color = '';
      statusPill.style.background = '';
      statusPill.style.borderColor = '';
    }
    if (dock.isConnected && typeof syncDockHeightVar === 'function') {
      syncDockHeightVar();
    }
  };

  const writeDraftImmediate = () => {
    if (!active) return false;
    const record = JSON.stringify({
      baseRev: currentBaseRev,
      savedAt: new Date().toISOString(),
      design: workingDesign
    });
    try {
      localStorage.setItem(AUTOSAVE_JOURNAL_KEY, record);
      localStorage.setItem(LOCAL_DRAFT_KEY, record);
      return true;
    } catch (_) {
      return false;
    }
  };

  const scheduleAutosave = () => {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      autosaveTimer = null;
      if (active && dirty) writeDraftImmediate();
    }, 400);
  };

  const clearSavedDrafts = () => {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    try {
      localStorage.removeItem(AUTOSAVE_JOURNAL_KEY);
      localStorage.removeItem(LOCAL_DRAFT_KEY);
    } catch (_) {}
  };

  const syncLayerEngineDom = () => {
    mountCompiledLayerCss(workingDesign.layerOverrides, { doc: document, design: workingDesign });
    applyStructuralOverrides(document.body, workingDesign.layerOverrides, { domPurify: domPurifyInst });
  };

  const getAnchorRenderOpts = () => ({
    editMode,
    doc: document,
    onSelectHotel: ctx.onSelectHotel,
    onSelectTab: ctx.onSelectTab,
    onSelectTicket: ctx.onSelectTicket,
    onSelectLandtour: ctx.onSelectLandtour,
    onNavigateAction: handleLayerActionNavigate
  });

  const renderAnchorNode = (anchorEl, anchorId) => {
    renderDynamicAnchorInto(anchorEl, anchorId, workingDesign.dynamicZones, getAnchorRenderOpts());
  };

  const applyWorkingToLivePreview = ({
    zoneId = null,
    anchorId = null,
    layerOnly = false,
    refreshBanners = false,
    full = false
  } = {}) => {
    ctx.onPreviewDesign?.(structuredClone(workingDesign), { zoneId, anchorId, layerOnly, refreshBanners, full });

    if (zoneId) {
      const hostEl = document.querySelector(`[data-tt-zone="${zoneId}"]`);
      if (hostEl) {
        renderZoneInto(hostEl, zoneId, workingDesign.zones, {
          editMode,
          domPurify: domPurifyInst,
          onSelectHotel: ctx.onSelectHotel,
          onSelectTab: ctx.onSelectTab,
          onNavigateAction: handleLayerActionNavigate
        });
      }
    }

    if (anchorId) {
      if (parseSlotAnchorKey(anchorId)) {
        syncSlotAnchoredMediaBlocks(document, workingDesign.dynamicZones, getAnchorRenderOpts());
      } else {
        const anchorEl = document.querySelector(`[data-tt-anchor="${anchorId}"]`);
        if (anchorEl) renderAnchorNode(anchorEl, anchorId);
      }
    } else if (full) {
      for (const anchorEl of document.querySelectorAll('[data-tt-anchor]')) {
        const aid = anchorEl.getAttribute('data-tt-anchor');
        if (aid && !parseSlotAnchorKey(aid)) renderAnchorNode(anchorEl, aid);
      }
      syncSlotAnchoredMediaBlocks(document, workingDesign.dynamicZones, getAnchorRenderOpts());
    }

    syncLayerEngineDom();
    if (!layerOnly) {
      refreshOverlays();
    }
    syncDockButtons();
  };

  const pushHistoryOnly = (statusText = '') => {
    const wasDirty = dirty;
    dirty = true;
    historyStack.push(workingDesign);
    scheduleAutosave();
    if (statusText) setStatus(statusText);
    syncDockButtons();
    if (!wasDirty) emitModeChange();
  };

  const commitChange = (statusText, renderHints = {}) => {
    const wasDirty = dirty;
    dirty = true;
    historyStack.push(workingDesign);
    scheduleAutosave();
    if (statusText) setStatus(statusText);
    applyWorkingToLivePreview(renderHints);
    if (!wasDirty) emitModeChange();
  };

  const closeDrawer = () => {
    activeDrawerReopener = null;
    if (activeDrawer) { activeDrawer.remove(); activeDrawer = null; }
    document.querySelectorAll('[data-tt-ve-selected]').forEach((n) => {
      n.removeAttribute('data-tt-ve-selected');
      n.removeAttribute('data-tt-ve-selected-role');
    });
  };
  const closeChip = () => {
    if (activeChip) { activeChip.remove(); activeChip = null; }
  };
  const closeMediaModal = () => {
    if (activeMediaModal) {
      try { activeMediaModal.close(); } catch (_) {}
      activeMediaModal = null;
    }
  };

  const openDrawer = (title, buildBodyFn) => {
    closeDrawer();
    closeChip();
    const dr = markChrome(el('aside', undefined, 'tt-ve-drawer'));
    const hd = el('div', undefined, 'tt-ve-drawer-head');
    hd.append(el('h3', title), btn('Đóng', closeDrawer, 'tt-ve-btn'));
    const bd = el('div', undefined, 'tt-ve-drawer-body');
    buildBodyFn(bd, dr);
    dr.append(hd, bd);
    document.body.appendChild(dr);
    activeDrawer = dr;
    return dr;
  };

  /* ----- Upload + Crop Helper inside Editor (T21-M04.3: Direct device R2 upload + instant preview + RBAC) ----- */
  const makeEditorMediaRow = (labelTxt, currentUrl, { preset = 'block', defaultRatio = 16 / 10, onUrl }) => {
    let lastValidUrl = currentUrl && !/^data:image\//i.test(String(currentUrl).trim()) ? String(currentUrl).trim() : '';
    let lastFailedAttempt = null;
    const allowUpload = canEditBannerMedia(ctx);
    const wrap = el('div', undefined, 'tt-ve-upload-field');
    const l = el('label', labelTxt);

    const previewWrap = el('div', undefined, 'tt-ve-upload-preview-wrap');
    previewWrap.setAttribute('data-ve-media-preview-wrap', '1');
    previewWrap.style.cssText = 'margin:.35rem 0;border-radius:8px;overflow:hidden;border:1px solid #E2E8F0;background:#F8FAFC;max-height:140px;display:flex;align-items:center;justify-content:center;';
    const previewImg = el('img', undefined, 'tt-ve-upload-preview-img');
    previewImg.setAttribute('data-ve-media-preview', '1');
    previewImg.alt = labelTxt || 'Xem trước ảnh';
    previewImg.style.cssText = 'width:100%;max-height:140px;object-fit:cover;display:block;';
    const syncPreviewSrc = (urlStr) => {
      const clean = String(urlStr || '').trim();
      if (clean) {
        previewImg.src = clean;
        previewWrap.hidden = false;
      } else {
        previewImg.removeAttribute('src');
        previewWrap.hidden = true;
      }
    };
    syncPreviewSrc(lastValidUrl);
    previewWrap.append(previewImg);

    const urlRow = el('div', undefined, 'tt-ve-url-upload-row');
    urlRow.style.cssText = 'display:flex;align-items:stretch;gap:.4rem;flex-wrap:wrap;margin-top:.25rem;';
    const inp = el('input');
    inp.type = 'text';
    inp.value = lastValidUrl;
    inp.setAttribute('data-ve-media-url', '1');
    inp.placeholder = 'Dán link ảnh / Google Drive hoặc bấm Tải ảnh từ máy…';
    inp.style.cssText = 'flex:1 1 180px;min-width:0;';

    const progressBox = el('div', '', 'tt-ve-upload-progress');
    progressBox.setAttribute('data-ve-upload-progress', '1');
    progressBox.setAttribute('role', 'status');
    progressBox.hidden = true;
    progressBox.style.cssText = 'margin-top:.3rem;padding:.35rem .55rem;border-radius:8px;border:1px solid #BBF7D0;background:#F0FDF4;color:#166534;font-size:.78rem;font-weight:600;';

    const errBox = el('div', undefined, 'tt-ve-upload-error');
    errBox.setAttribute('data-ve-upload-error', '1');
    errBox.setAttribute('role', 'alert');
    errBox.hidden = true;
    errBox.style.cssText = 'margin-top:.35rem;padding:.45rem .6rem;border-radius:8px;border:1px solid #FCA5A5;background:#FEF2F2;color:#B91C1C;font-size:.78rem;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.4rem;';
    const errMsg = el('span', '', 'tt-ve-upload-error-text');
    errMsg.style.cssText = 'flex:1 1 180px;font-weight:600;word-break:break-word;';
    const retryBtn = btn('Thử tải ảnh lại', () => { retryLastUpload(); }, 'action soft tt-ve-upload-retry-btn');
    retryBtn.setAttribute('data-ve-upload-retry', '1');
    retryBtn.style.cssText = 'border-color:#DC2626;color:#B91C1C;background:#FFFFFF;font-weight:700;';
    errBox.append(errMsg, retryBtn);

    const clearErr = () => {
      errBox.hidden = true;
      errMsg.textContent = '';
    };
    const showProgress = (msg) => {
      progressBox.textContent = String(msg || '');
      progressBox.hidden = !msg;
    };
    const showErr = (message, failedAttempt = null) => {
      lastFailedAttempt = failedAttempt;
      showProgress('');
      syncPreviewSrc(lastValidUrl);
      inp.value = lastValidUrl;
      const text = 'Lỗi tải ảnh: ' + String(message || 'Không thể tải ảnh lên kho R2/Drive.');
      errMsg.textContent = text;
      retryBtn.hidden = !failedAttempt;
      errBox.hidden = false;
      setStatus(text, { isError: true });
    };

    inp.oninput = () => {
      const rawVal = inp.value.trim();
      if (/^data:image\//i.test(rawVal)) {
        inp.value = lastValidUrl;
        showErr('Không cho phép nhúng ảnh Base64 trực tiếp vào giao diện. Hãy tải ảnh lên máy chủ R2/Drive hoặc dán link HTTPS.', null);
        return;
      }
      clearErr();
      showProgress('');
      const nextUrl = normalizeMediaUrl(rawVal) || rawVal;
      lastValidUrl = nextUrl;
      syncPreviewSrc(nextUrl);
      onUrl(nextUrl);
    };

    let directUploadBtn = null;
    const setUploadingBusy = (busy) => {
      if (directUploadBtn) {
        directUploadBtn.disabled = busy;
        directUploadBtn.textContent = busy ? 'Đang tải ảnh…' : 'Tải ảnh từ máy';
      }
    };

    const runUpload = async ({ fileObj, cropRect = null, aspectRatio = defaultRatio, validateFormat = false } = {}) => {
      clearErr();
      if (validateFormat) {
        const check = isAllowedBannerUploadFile(fileObj);
        if (!check.ok) {
          showErr(check.message, null);
          return;
        }
      }
      setUploadingBusy(true);
      showProgress('Đang chuẩn bị & nén ảnh để tải lên R2…');
      let objectPreviewUrl = '';
      try {
        if (typeof globalThis.URL?.createObjectURL === 'function' && fileObj) {
          try {
            objectPreviewUrl = globalThis.URL.createObjectURL(fileObj);
            if (objectPreviewUrl) syncPreviewSrc(objectPreviewUrl);
          } catch (_) {}
        }
        const uploadFn = typeof ctx.mediaUploader === 'function' ? ctx.mediaUploader : compressAndUploadMedia;
        const uploaded = await uploadFn(fileObj, {
          preset,
          folder: preset === 'banner' ? 'banners' : undefined,
          cropRect,
          aspectRatio,
          getAdminToken: ctx.getAdminToken,
          webhookUrl: ctx.webhookUrl || '',
          firestore: ctx.firestore || null,
          ...(typeof ctx.fetcher === 'function' ? { fetcher: ctx.fetcher } : {}),
          allowTinyInlineFallback: false,
          onProgress: (pMsg) => showProgress(pMsg)
        });
        const finalUrl = String(uploaded?.url || '').trim();
        if (!finalUrl || /^data:image\//i.test(finalUrl)) {
          throw new Error('Máy chủ không trả về URL ảnh hợp lệ (từ chối nhúng Base64 vào giao diện).');
        }
        lastFailedAttempt = null;
        lastValidUrl = finalUrl;
        inp.value = finalUrl;
        syncPreviewSrc(finalUrl);
        onUrl(finalUrl);
        const kbLabel = uploaded?.byteSize ? ` (${Math.round(uploaded.byteSize / 1024)} KB)` : '';
        showProgress(`Đã tải ảnh lên R2 thành công${kbLabel}.`);
        setStatus(`Đã tải ảnh WebP${kbLabel}`);
      } catch (err) {
        showErr(err?.message || 'Không thể tải ảnh lên kho lưu trữ R2/Drive.', {
          file: fileObj,
          cropRect,
          aspectRatio,
          validateFormat
        });
        throw err;
      } finally {
        setUploadingBusy(false);
        if (objectPreviewUrl && typeof globalThis.URL?.revokeObjectURL === 'function') {
          try { globalThis.URL.revokeObjectURL(objectPreviewUrl); } catch (_) {}
        }
      }
    };

    const retryLastUpload = async () => {
      if (!lastFailedAttempt?.file) return;
      retryBtn.disabled = true;
      retryBtn.textContent = 'Đang thử lại…';
      try {
        await runUpload({
          fileObj: lastFailedAttempt.file,
          cropRect: lastFailedAttempt.cropRect || null,
          aspectRatio: lastFailedAttempt.aspectRatio ?? defaultRatio,
          validateFormat: Boolean(lastFailedAttempt.validateFormat)
        }).catch(() => {});
      } finally {
        retryBtn.disabled = false;
        retryBtn.textContent = 'Thử tải ảnh lại';
      }
    };

    urlRow.append(inp);

    if (allowUpload) {
      const directFileIn = el('input');
      directFileIn.type = 'file';
      directFileIn.accept = BANNER_UPLOAD_ACCEPT;
      directFileIn.hidden = true;
      directFileIn.setAttribute('data-ve-upload-device-input', '1');
      directUploadBtn = btn('Tải ảnh từ máy', () => directFileIn.click(), 'action p4primary tt-ve-upload-device-btn');
      directUploadBtn.setAttribute('data-ve-upload-device-btn', '1');
      directFileIn.onchange = () => {
        const f = directFileIn.files?.[0];
        directFileIn.value = '';
        if (!f) return;
        runUpload({ fileObj: f, cropRect: null, aspectRatio: 0, validateFormat: true }).catch(() => {});
      };
      urlRow.append(directUploadBtn, directFileIn);
    }

    l.append(urlRow);
    wrap.append(l, previewWrap);

    if (allowUpload) {
      const fileIn = el('input');
      fileIn.type = 'file'; fileIn.accept = BANNER_UPLOAD_ACCEPT; fileIn.hidden = true;
      const upBtn = btn('Tải & Cắt ảnh (WebP < 280KB)', () => fileIn.click(), 'action soft');
      fileIn.onchange = () => {
        const f = fileIn.files?.[0];
        fileIn.value = '';
        if (!f) return;
        const check = isAllowedBannerUploadFile(f);
        if (!check.ok) {
          showErr(check.message, null);
          return;
        }
        openImageCropModal(f, {
          defaultRatio,
          onConfirm: ({ cropRect, aspectRatio }) => runUpload({ fileObj: f, cropRect, aspectRatio, validateFormat: true })
        });
      };
      const row = el('div', undefined, 'p4controls');
      row.style.marginTop = '.35rem';
      row.append(upBtn, fileIn);
      wrap.append(row);
    }

    wrap.append(progressBox, errBox);
    return wrap;
  };

  const makeHotelDropdown = (selectedId, onChange, labelText = '') => {
    const wrap = el('div', undefined, 'tt-ve-field-block');
    if (labelText) wrap.append(el('span', labelText, 'tt-ve-field-lbl'));
    const pickerHost = el('div', undefined, 'tt-ve-hsp-host');
    mountHotelSearchPicker(pickerHost, {
      hotels: ctx.getHotels?.() || [],
      value: selectedId || '',
      emptyLabel: 'Không gắn khách sạn',
      ariaLabel: labelText || 'Chọn khách sạn gắn vào banner',
      onChange: (nextId) => onChange(String(nextId || ''))
    });
    wrap.append(pickerHost);
    return wrap;
  };

  /* ----- Media Block Modal Openers (for Dynamic Anchors, Slot Anchors & Legacy Zones) ----- */
  const moveMediaBlockHost = (sourceKind, sourceHostId, blockId, nextHostId) => {
    if (!nextHostId || (sourceKind === 'anchor' && nextHostId === sourceHostId)) return false;
    const srcBucket = sourceKind === 'anchor' ? workingDesign.dynamicZones : workingDesign.zones;
    const srcArr = Array.isArray(srcBucket?.[sourceHostId]) ? srcBucket[sourceHostId] : [];
    const blk = srcArr.find((x) => x && x.id === blockId);
    if (!blk) return false;
    const remain = srcArr.filter((x) => x.id !== blockId);
    if (sourceKind === 'anchor' && parseSlotAnchorKey(sourceHostId) && remain.length === 0) {
      delete workingDesign.dynamicZones[sourceHostId];
    } else {
      srcBucket[sourceHostId] = remain;
    }
    const targetIsAnchor = sourceKind === 'anchor' || Boolean(parseSlotAnchorKey(nextHostId)) || DYNAMIC_ANCHORS.some((a) => a.id === nextHostId);
    blk.anchorSlot = parseSlotAnchorKey(nextHostId) || null;
    if (targetIsAnchor) {
      workingDesign.dynamicZones[nextHostId] = Array.isArray(workingDesign.dynamicZones[nextHostId])
        ? workingDesign.dynamicZones[nextHostId]
        : [];
      workingDesign.dynamicZones[nextHostId].push(blk);
      selectedBlockRef = { anchorId: nextHostId, blockId };
    } else {
      workingDesign.zones[nextHostId] = Array.isArray(workingDesign.zones[nextHostId])
        ? workingDesign.zones[nextHostId]
        : [];
      workingDesign.zones[nextHostId].push(blk);
      selectedBlockRef = { zoneId: nextHostId, blockId };
    }
    commitChange('Đã chuyển vị trí khối Media', { full: true });
    return targetIsAnchor ? 'anchor' : 'zone';
  };

  const startVisualSlotPickForBlock = (sourceKind, sourceHostId, blockId) => {
    setStatus('Di chuột tới vị trí muốn đặt (vạch cam Chèn TRƯỚC / SAU) rồi bấm để đặt khối (Esc để hủy)');
    marqueeCtrl?.startSlotPickMode?.({
      onPicked: (target) => {
        if (!target?.id) return;
        const movedKind = moveMediaBlockHost(sourceKind, sourceHostId, blockId, target.id);
        if (movedKind === 'anchor') openMediaBlockEditorForAnchor(target.id, blockId);
      },
      onCancel: () => setStatus('Đã hủy chọn vị trí trực quan')
    });
  };

  const openMediaBlockEditorForAnchor = (anchorId, blockId) => {
    const arr = Array.isArray(workingDesign.dynamicZones?.[anchorId]) ? workingDesign.dynamicZones[anchorId] : [];
    const blk = arr.find((b) => b && b.id === blockId);
    if (!blk) return;
    selectedBlockRef = { anchorId, blockId };
    closeDrawer();
    activeMediaModal = openMediaBlockModal({
      doc: document,
      block: blk,
      hostKind: 'anchor',
      hostId: anchorId,
      hostOptions: DYNAMIC_ANCHORS,
      ctx,
      openCropModal: openImageCropModal,
      onStatus: setStatus,
      onCommit: (msg) => commitChange(msg || 'Đã cập nhật khối Media', { anchorId }),
      onMoveHost: (nextAnchorId) => {
        moveMediaBlockHost('anchor', anchorId, blockId, nextAnchorId);
        anchorId = nextAnchorId;
      },
      onPickSlotVisual: () => startVisualSlotPickForBlock('anchor', anchorId, blockId),
      onClose: () => { activeMediaModal = null; }
    });
  };

  const openMediaBlockEditorForZone = (zoneId, blockId) => {
    const arr = Array.isArray(workingDesign.zones?.[zoneId]) ? workingDesign.zones[zoneId] : [];
    const blk = arr.find((b) => b && b.id === blockId);
    if (!blk) return;
    selectedBlockRef = { zoneId, blockId };
    closeDrawer();
    activeMediaModal = openMediaBlockModal({
      doc: document,
      block: blk,
      hostKind: 'zone',
      hostId: zoneId,
      hostOptions: VISUAL_ZONES,
      ctx,
      openCropModal: openImageCropModal,
      onStatus: setStatus,
      onCommit: (msg) => commitChange(msg || 'Đã cập nhật khối Media', { zoneId }),
      onMoveHost: (nextHostId) => {
        const nextKind = moveMediaBlockHost('zone', zoneId, blockId, nextHostId);
        if (nextKind === 'anchor') {
          openMediaBlockEditorForAnchor(nextHostId, blockId);
        } else {
          zoneId = nextHostId;
        }
      },
      onPickSlotVisual: () => startVisualSlotPickForBlock('zone', zoneId, blockId),
      onClose: () => { activeMediaModal = null; }
    });
  };

  const handleInsertDynamicMediaBlock = ({ type, hostKind = 'anchor', hostId = '', anchorSlot = null, widthPct = 100, aspectRatio = '16/9' } = {}) => {
    if (!hostId && anchorSlot?.slot) {
      hostKind = 'anchor';
      hostId = makeSlotAnchorKey(anchorSlot.scope || 'global', anchorSlot.slot, anchorSlot.position || 'after');
    }
    if (!hostId) {
      const fallbackHost = marqueeCtrl?.findNearestHost?.() || null;
      if (fallbackHost) {
        hostKind = fallbackHost.kind;
        hostId = fallbackHost.id;
      } else {
        hostKind = 'zone';
        hostId = 'home_top';
      }
    }
    const blk = createDefaultMediaBlock(type, { widthPct, aspectRatio });
    blk.lockRatio = true;
    const parsedSlot = parseSlotAnchorKey(hostId) || anchorSlot || null;
    if (parsedSlot) blk.anchorSlot = parsedSlot;
    const tplName = MEDIA_BLOCK_TEMPLATES.find((t) => t.type === type)?.name || type;

    if (activeTool === 'marquee') {
      activeTool = 'select';
      toolboxCtrl?.syncState({ activeTool, editMode, painterArmed: Boolean(painterClipboard) });
    }

    if (hostKind === 'anchor') {
      workingDesign.dynamicZones[hostId] = Array.isArray(workingDesign.dynamicZones[hostId])
        ? workingDesign.dynamicZones[hostId]
        : [];
      workingDesign.dynamicZones[hostId].push(blk);
      selectedBlockRef = { anchorId: hostId, blockId: blk.id };
      commitChange(`Đã chèn ${tplName}`, { anchorId: hostId });
      openMediaBlockEditorForAnchor(hostId, blk.id);
    } else {
      workingDesign.zones[hostId] = Array.isArray(workingDesign.zones[hostId])
        ? workingDesign.zones[hostId]
        : [];
      workingDesign.zones[hostId].push(blk);
      selectedBlockRef = { zoneId: hostId, blockId: blk.id };
      commitChange(`Đã chèn ${tplName}`, { zoneId: hostId });
      openMediaBlockEditorForZone(hostId, blk.id);
    }
  };

  /* ----- Block Picker Drawer (7 Basic .tt-ve-tpl-btn + 8 Media .tt-ve-media-tpl-btn) ----- */
  const openAddBlockDrawer = (zoneId) => {
    const zInfo = VISUAL_ZONES.find((z) => z.id === zoneId);
    openDrawer(`Chèn khối vào: ${zInfo?.label || zoneId}`, (bd) => {
      bd.append(el('p', '7 mẫu khối cơ bản chuẩn Responsive:', 'p4note'));
      const grid = el('div', undefined, 'tt-ve-tpl-grid');
      for (const tpl of BLOCK_TEMPLATES) {
        // CRITICAL REGRESSION CONTRACT: .tt-ve-tpl-btn MUST have exact count === 7 for v6_3_wave4 test!
        const b = el('button', undefined, 'tt-ve-tpl-btn');
        b.type = 'button';
        b.append(el('strong', tpl.name), el('small', tpl.desc));
        b.onclick = () => {
          workingDesign.zones[zoneId] = Array.isArray(workingDesign.zones[zoneId]) ? workingDesign.zones[zoneId] : [];
          const blk = createDefaultBlock(tpl.type);
          workingDesign.zones[zoneId].push(blk);
          selectedBlockRef = { zoneId, blockId: blk.id };
          commitChange(`Đã thêm ${tpl.name}`, { zoneId });
          openBlockInspector(zoneId, blk.id);
        };
        grid.append(b);
      }
      bd.append(grid);

      bd.append(el('p', '8 mẫu Ảnh động / Video nền / Slider chạy ngang:', 'p4note'));
      const mediaGrid = el('div', undefined, 'tt-ve-tpl-grid');
      for (const mTpl of MEDIA_BLOCK_TEMPLATES) {
        const mb = el('button', undefined, 'tt-ve-media-tpl-btn');
        mb.type = 'button';
        mb.setAttribute('data-media-tpl', mTpl.type);
        mb.append(el('strong', mTpl.name), el('small', mTpl.desc));
        mb.onclick = () => {
          handleInsertDynamicMediaBlock({ type: mTpl.type, hostKind: 'zone', hostId: zoneId, widthPct: 100 });
        };
        mediaGrid.append(mb);
      }
      bd.append(mediaGrid);
    });
  };

  /* ----- Block Inspector Drawer ----- */
  const openBlockInspector = (zoneId, blockId) => {
    const arr = Array.isArray(workingDesign.zones?.[zoneId]) ? workingDesign.zones[zoneId] : [];
    const blk = arr.find((b) => b && b.id === blockId);
    if (!blk) return;
    if (MEDIA_TYPE_SET.has(blk.type)) {
      openMediaBlockEditorForZone(zoneId, blockId);
      return;
    }
    selectedBlockRef = { zoneId, blockId };

    const tplInfo = BLOCK_TEMPLATES.find((t) => t.type === blk.type);
    openDrawer(`Sửa: ${tplInfo?.name || blk.type}`, (bd) => {
      const saveZone = () => commitChange('Đã cập nhật khối', { zoneId });

      const lMove = el('label', 'Vị trí vùng neo trên trang');
      const sMove = el('select');
      for (const z of VISUAL_ZONES) {
        const o = el('option', z.label); o.value = z.id; sMove.append(o);
      }
      sMove.value = zoneId;
      sMove.onchange = () => {
        const targetZone = sMove.value;
        if (targetZone === zoneId) return;
        workingDesign.zones[zoneId] = arr.filter((x) => x.id !== blockId);
        workingDesign.zones[targetZone] = Array.isArray(workingDesign.zones[targetZone]) ? workingDesign.zones[targetZone] : [];
        workingDesign.zones[targetZone].push(blk);
        selectedBlockRef = { zoneId: targetZone, blockId };
        commitChange(`Đã chuyển khối sang ${VISUAL_ZONES.find((z) => z.id === targetZone)?.label || targetZone}`, { full: true });
        openBlockInspector(targetZone, blockId);
      };
      lMove.append(sMove);
      bd.append(lMove);

      if (blk.type === 'rich_text') {
        const rteBar = el('div', undefined, 'tt-ve-rte-bar');
        const rteEdit = el('div', undefined, 'tt-ve-rte-edit');
        rteEdit.contentEditable = 'true';
        rteEdit.innerHTML = sanitizeZoneHtml(blk.html || '', domPurifyInst);
        const syncRte = () => {
          blk.html = sanitizeZoneHtml(rteEdit.innerHTML, domPurifyInst);
          saveZone();
        };
        rteEdit.onblur = syncRte;
        rteEdit.addEventListener('paste', (ev) => {
          ev.preventDefault();
          const rawHtml = ev.clipboardData?.getData('text/html') || '';
          const rawTxt = ev.clipboardData?.getData('text/plain') || '';
          const safeChunk = rawHtml
            ? sanitizeZoneHtml(rawHtml, domPurifyInst)
            : sanitizeZoneHtml(rawTxt.split(/\r?\n/).map((line) => `<p>${line.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`).join(''), domPurifyInst);
          try {
            if (!document.execCommand('insertHTML', false, safeChunk)) {
              rteEdit.innerHTML = sanitizeZoneHtml(rteEdit.innerHTML + safeChunk, domPurifyInst);
            }
          } catch (_) {
            rteEdit.innerHTML = sanitizeZoneHtml(rteEdit.innerHTML + safeChunk, domPurifyInst);
          }
          syncRte();
        });
        const execCmd = (cmd, val = null) => {
          rteEdit.focus();
          try { document.execCommand(cmd, false, val); } catch (_) {}
          syncRte();
        };
        const colorRow = el('div', undefined, 'tt-ve-rte-colors');
        for (const [hex, name] of [['#133C31', 'Xanh Times'], ['#A65E42', 'Đồng'], ['#0F172A', 'Đen'], ['#B91C1C', 'Đỏ lưu ý']]) {
          const cb = btn('', () => execCmd('foreColor', hex), 'tt-ve-rte-color-dot');
          cb.style.background = hex;
          cb.title = 'Màu chữ: ' + name;
          cb.setAttribute('aria-label', 'Màu chữ ' + name);
          colorRow.append(cb);
        }
        rteBar.append(
          btn('B', () => execCmd('bold'), ''),
          btn('I', () => execCmd('italic'), ''),
          btn('H3', () => execCmd('formatBlock', 'H3'), ''),
          btn('Danh sách', () => execCmd('insertUnorderedList'), ''),
          btn('Trái', () => { blk.align = 'left'; saveZone(); }, ''),
          btn('Giữa', () => { blk.align = 'center'; saveZone(); }, ''),
          btn('Link', () => {
            const u = window.prompt('Nhập đường dẫn (https://... hoặc tel:...):', 'https://');
            if (u) execCmd('createLink', u);
          }, ''),
          colorRow
        );
        const wrapRte = el('div');
        wrapRte.append(el('p', 'Soạn thảo 7 nút + Màu chữ (tự lọc sạch rác Word/Zalo khi dán qua DOMPurify):', 'p4note'), rteBar, rteEdit);
        bd.append(wrapRte);
      } else if (blk.type === 'image') {
        bd.append(makeEditorMediaRow('Ảnh hiển thị', blk.imageUrl, {
          preset: 'block', defaultRatio: 16 / 10,
          onUrl: (u) => { blk.imageUrl = u; saveZone(); }
        }));
        const lCap = el('label', 'Chú thích ảnh');
        const iCap = el('input'); iCap.type = 'text'; iCap.value = blk.caption || '';
        iCap.onchange = () => { blk.caption = iCap.value; saveZone(); };
        lCap.append(iCap);
        const lAsp = el('label', 'Tỉ lệ khung hiển thị');
        const sAsp = el('select');
        for (const [v, t] of [['16/10', '16:10 (Banner chuẩn)'], ['4/3', '4:3 (Thẻ)'], ['1/1', '1:1 (Vuông)'], ['16/9', '16:9 (Rộng)'], ['auto', 'Giữ tỉ lệ gốc']]) {
          const o = el('option', t); o.value = v; sAsp.append(o);
        }
        sAsp.value = blk.aspectRatio || '16/10';
        sAsp.onchange = () => { blk.aspectRatio = sAsp.value; saveZone(); };
        lAsp.append(sAsp);
        const lH = makeHotelDropdown(blk.hotelId, (v) => { blk.hotelId = v; saveZone(); }, 'Bấm vào ảnh mở khách sạn');
        const lUrl = el('label', 'Hoặc mở đường dẫn ngoài');
        const iUrl = el('input'); iUrl.type = 'url'; iUrl.value = blk.linkUrl || '';
        iUrl.onchange = () => { blk.linkUrl = iUrl.value.trim(); saveZone(); };
        lUrl.append(iUrl);
        bd.append(lCap, lAsp, lH, lUrl);
      } else if (blk.type === 'banner') {
        bd.append(makeEditorMediaRow('Ảnh nền Banner', blk.imageUrl, {
          preset: 'banner', defaultRatio: 16 / 10,
          onUrl: (u) => { blk.imageUrl = u; saveZone(); }
        }));
        const mkField = (lbl, key) => {
          const l = el('label', lbl);
          const i = el('input'); i.type = 'text'; i.value = blk[key] || '';
          i.onchange = () => { blk[key] = i.value; saveZone(); };
          l.append(i); return l;
        };
        const lH = makeHotelDropdown(blk.hotelId, (v) => { blk.hotelId = v; blk.ctaActionType = v ? 'hotel' : 'url'; saveZone(); }, 'Nút bấm dẫn tới khách sạn');
        const lUrl = el('label', 'Hoặc link ngoài (Zalo / Web)');
        const iUrl = el('input'); iUrl.type = 'url'; iUrl.value = blk.linkUrl || '';
        iUrl.onchange = () => { blk.linkUrl = iUrl.value.trim(); if (blk.linkUrl && !blk.hotelId) blk.ctaActionType = 'url'; saveZone(); };
        lUrl.append(iUrl);
        bd.append(mkField('Nhãn nổi bật', 'badge'), mkField('Tiêu đề Banner', 'title'), mkField('Mô tả ngắn', 'subtitle'), mkField('Chữ nút bấm CTA', 'ctaText'), lH, lUrl);
      } else if (blk.type === 'cta_bar') {
        blk.buttons = Array.isArray(blk.buttons) ? blk.buttons : [];
        const drawBtns = () => {
          const box = bd.querySelector('.tt-ve-cta-list') || el('div', undefined, 'tt-ve-cta-list');
          box.replaceChildren();
          blk.buttons.forEach((bItem, i) => {
            const card = el('div', undefined, 'p4block');
            const l1 = el('label', `Nút #${i + 1} — Nhãn`);
            const i1 = el('input'); i1.type = 'text'; i1.value = bItem.label || '';
            i1.onchange = () => { bItem.label = i1.value; saveZone(); }; l1.append(i1);
            const l2 = el('label', 'Kiểu nút');
            const s2 = el('select');
            for (const [v, t] of [['primary', 'Nút chính (Nổi bật)'], ['soft', 'Nút phụ (Viền)'], ['zalo', 'Nút Zalo'], ['phone', 'Nút Gọi điện']]) {
              const o = el('option', t); o.value = v; s2.append(o);
            }
            s2.value = bItem.style || 'primary';
            s2.onchange = () => { bItem.style = s2.value; saveZone(); }; l2.append(s2);
            const l3 = el('label', 'Hành động');
            const s3 = el('select');
            for (const [v, t] of [['url', 'Mở link web / Zalo'], ['phone', 'Gọi SĐT'], ['hotel', 'Mở bảng giá KS'], ['tab', 'Chuyển Tab sản phẩm']]) {
              const o = el('option', t); o.value = v; s3.append(o);
            }
            s3.value = bItem.actionType || 'url';
            s3.onchange = () => { bItem.actionType = s3.value; saveZone(); drawBtns(); }; l3.append(s3);
            let l4;
            if (bItem.actionType === 'hotel') {
              l4 = makeHotelDropdown(bItem.value, (v) => { bItem.value = v; saveZone(); }, 'Chọn khách sạn');
            } else {
              l4 = el('label', bItem.actionType === 'phone' ? 'Số điện thoại' : 'Đích đến');
              const i4 = el('input'); i4.type = 'text'; i4.value = bItem.value || '';
              i4.onchange = () => { bItem.value = i4.value.trim(); saveZone(); }; l4.append(i4);
            }
            card.append(l1, l2, l3, l4, btn('Xóa nút này', () => { blk.buttons.splice(i, 1); saveZone(); drawBtns(); }, 'action soft'));
            box.append(card);
          });
          if (!box.parentNode) bd.append(box);
        };
        bd.append(btn('+ Thêm nút bấm', () => {
          if (blk.buttons.length >= 4) return;
          blk.buttons.push({ label: 'Nút hành động mới', style: 'soft', actionType: 'url', value: 'https://timestravel.vn' });
          saveZone();
          drawBtns();
        }, 'action p4primary'));
        drawBtns();
      } else if (blk.type === 'card_grid') {
        const lT = el('label', 'Tiêu đề cụm thẻ');
        const iT = el('input'); iT.type = 'text'; iT.value = blk.title || '';
        iT.onchange = () => { blk.title = iT.value; saveZone(); }; lT.append(iT);
        const lC = el('label', 'Số cột trên máy tính');
        const sC = el('select');
        for (const [v, t] of [['2', '2 cột'], ['3', '3 cột']]) { const o = el('option', t); o.value = v; sC.append(o); }
        sC.value = String(blk.columns || 2);
        sC.onchange = () => { blk.columns = Number(sC.value); saveZone(); }; lC.append(sC);
        bd.append(lT, lC);
        blk.cards = Array.isArray(blk.cards) ? blk.cards : [];
        const drawCards = () => {
          const box = bd.querySelector('.tt-ve-card-list') || el('div', undefined, 'tt-ve-card-list');
          box.replaceChildren();
          blk.cards.forEach((cItem, ci) => {
            const c = el('div', undefined, 'p4block');
            c.append(el('strong', `Thẻ #${ci + 1}`));
            const iBadge = el('input'); iBadge.type = 'text'; iBadge.value = cItem.badge || ''; iBadge.placeholder = 'Nhãn (vd: HOT)';
            iBadge.onchange = () => { cItem.badge = iBadge.value; saveZone(); };
            const iTitle = el('input'); iTitle.type = 'text'; iTitle.value = cItem.title || ''; iTitle.placeholder = 'Tiêu đề thẻ';
            iTitle.onchange = () => { cItem.title = iTitle.value; saveZone(); };
            const iSub = el('input'); iSub.type = 'text'; iSub.value = cItem.subtitle || ''; iSub.placeholder = 'Mô tả ngắn';
            iSub.onchange = () => { cItem.subtitle = iSub.value; saveZone(); };
            c.append(
              iBadge, iTitle, iSub,
              makeEditorMediaRow('Ảnh thẻ', cItem.imageUrl, { preset: 'block', defaultRatio: 16 / 10, onUrl: (u) => { cItem.imageUrl = u; saveZone(); } }),
              makeHotelDropdown(cItem.hotelId, (v) => { cItem.hotelId = v; saveZone(); }, 'Liên kết khách sạn'),
              btn('Xóa thẻ', () => { blk.cards.splice(ci, 1); saveZone(); drawCards(); }, 'action soft')
            );
            box.append(c);
          });
          if (!box.parentNode) bd.append(box);
        };
        bd.append(btn('+ Thêm thẻ con', () => {
          if (blk.cards.length >= 6) return;
          blk.cards.push({ badge: 'MỚI', title: 'Thẻ nổi bật mới', subtitle: 'Mô tả ngắn gọn…', imageUrl: FALLBACK_BANNER_IMAGES.luxury, hotelId: '', linkUrl: '' });
          saveZone(); drawCards();
        }, 'action p4primary'));
        drawCards();
      } else if (blk.type === 'callout') {
        const lTone = el('label', 'Màu hộp lưu ý');
        const sTone = el('select');
        for (const [v, t] of [['emerald', 'Xanh Lục Bảo (Thông báo)'], ['copper', 'Đồng Sang Trọng (Ưu đãi)'], ['amber', 'Vàng Hổ Phách (Lưu ý)'], ['danger', 'Đỏ Trầm (Cảnh báo / Stop Sales)']]) {
          const o = el('option', t); o.value = v; sTone.append(o);
        }
        sTone.value = blk.tone || 'emerald';
        sTone.onchange = () => { blk.tone = sTone.value; saveZone(); }; lTone.append(sTone);
        const lTi = el('label', 'Tiêu đề'); const iTi = el('input'); iTi.type = 'text'; iTi.value = blk.title || '';
        iTi.onchange = () => { blk.title = iTi.value; saveZone(); }; lTi.append(iTi);
        const lBo = el('label', 'Nội dung'); const tBo = el('textarea'); tBo.rows = 4; tBo.value = blk.body || '';
        tBo.onchange = () => { blk.body = tBo.value; saveZone(); }; lBo.append(tBo);
        bd.append(lTone, lTi, lBo);
      } else if (blk.type === 'divider') {
        const lVar = el('label', 'Kiểu hiển thị');
        const sVar = el('select');
        for (const [v, t] of [['line', 'Đường kẻ có chữ giữa'], ['space', 'Khoảng trống thở']]) {
          const o = el('option', t); o.value = v; sVar.append(o);
        }
        sVar.value = blk.variant || 'line';
        sVar.onchange = () => { blk.variant = sVar.value; saveZone(); }; lVar.append(sVar);
        const lLbl = el('label', 'Chữ giữa (nếu chọn đường kẻ)');
        const iLbl = el('input'); iLbl.type = 'text'; iLbl.value = blk.label || '';
        iLbl.onchange = () => { blk.label = iLbl.value; saveZone(); }; lLbl.append(iLbl);
        const lH = el('label', 'Chiều cao (px)');
        const iH = el('input'); iH.type = 'number'; iH.min = '8'; iH.max = '80'; iH.value = String(blk.heightPx || 20);
        iH.onchange = () => { blk.heightPx = Number(iH.value || 20); saveZone(); }; lH.append(iH);
        bd.append(lVar, lLbl, lH);
      }
    });
  };

  /* ----- Banner / Hero Slide Inline Field Style Sync (fieldStyles + badgeBg + layerOverrides) ----- */
  const BANNER_FIELD_SLOT_MAP = Object.freeze({
    title: 'banner-title',
    subtitle: 'banner-desc',
    badge: 'banner-badge',
    ctaText: 'banner-cta'
  });
  const HERO_FIELD_SLOT_MAP = Object.freeze({
    badge: 'hero-badge',
    title: 'hero-title',
    subtitle: 'hero-desc',
    ctaText: 'hero-cta'
  });

  const applyEntityFieldStyleMutation = ({
    entity,
    entityId,
    slotMap,
    fieldKey,
    patch = {},
    immediate = true,
    renderHints = { refreshBanners: true },
    statusMsg = ''
  }) => {
    if (!entity || !fieldKey) return;
    entity.fieldStyles = (entity.fieldStyles && typeof entity.fieldStyles === 'object') ? entity.fieldStyles : {};
    const curFs = (entity.fieldStyles[fieldKey] && typeof entity.fieldStyles[fieldKey] === 'object')
      ? { ...entity.fieldStyles[fieldKey] }
      : {};

    if (Object.prototype.hasOwnProperty.call(patch, 'color')) {
      const cleanCol = safeCssColor(patch.color);
      if (cleanCol) curFs.color = cleanCol;
      else delete curFs.color;
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'backgroundColor')) {
      const cleanBg = safeCssColor(patch.backgroundColor);
      if (cleanBg) curFs.backgroundColor = cleanBg;
      else delete curFs.backgroundColor;
      if (fieldKey === 'badge') {
        if (cleanBg) entity.badgeBg = cleanBg;
        else delete entity.badgeBg;
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'fontFamily')) {
      const cleanFf = resolveLayerFontToken(patch.fontFamily);
      if (cleanFf) {
        ensureFontsLoaded([cleanFf], document);
        curFs.fontFamily = cleanFf;
      } else {
        delete curFs.fontFamily;
      }
    }

    if (Object.keys(curFs).length > 0) {
      entity.fieldStyles[fieldKey] = curFs;
    } else {
      delete entity.fieldStyles[fieldKey];
    }
    if (Object.keys(entity.fieldStyles).length === 0) {
      delete entity.fieldStyles;
    }

    // Mirror into workingDesign.layerOverrides.items so CTV shell & live preview render seamlessly
    const mappedSlot = slotMap?.[fieldKey];
    if (mappedSlot && entityId) {
      workingDesign.layerOverrides ||= { groups: {}, items: {} };
      workingDesign.layerOverrides.items ||= {};
      const itemKey = makeItemKey('home', mappedSlot, entityId);
      const nextOv = { ...(workingDesign.layerOverrides.items[itemKey] || {}) };
      if (Object.prototype.hasOwnProperty.call(patch, 'color')) {
        if (curFs.color) nextOv.col = curFs.color;
        else delete nextOv.col;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'backgroundColor')) {
        if (curFs.backgroundColor) {
          nextOv.bg = curFs.backgroundColor;
          nextOv.badgeBg = curFs.backgroundColor;
        } else {
          delete nextOv.bg;
          delete nextOv.badgeBg;
        }
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'fontFamily')) {
        if (curFs.fontFamily) nextOv.ff = curFs.fontFamily;
        else delete nextOv.ff;
      }
      if (Object.keys(nextOv).length > 0) {
        workingDesign.layerOverrides.items[itemKey] = nextOv;
      } else {
        delete workingDesign.layerOverrides.items[itemKey];
      }
    }

    clearTimeout(styleScrubTimer);
    if (immediate) {
      commitChange(statusMsg || 'Đã cập nhật kiểu chữ Banner', renderHints);
    } else {
      applyWorkingToLivePreview(renderHints);
      styleScrubTimer = setTimeout(() => {
        styleScrubTimer = null;
        if (active) pushHistoryOnly(statusMsg || 'Đã tinh chỉnh màu Banner');
      }, 250);
    }
  };

  /* ----- 6 Hybrid Banner Inspector (1-Click Quick Edit + Auto-Pin on Edit) ----- */
  const openBannerInspector = (slotId) => {
    workingDesign.homeBanners = mergeBannerSlotConfigs(workingDesign.homeBanners);
    if (Array.isArray(workingDesign.homeBannerOrder) && workingDesign.homeBannerOrder.length) {
      const byId = new Map(workingDesign.homeBanners.map((b) => [b.id, b]));
      const ordered = workingDesign.homeBannerOrder.map((id) => byId.get(id)).filter(Boolean);
      for (const b of workingDesign.homeBanners) {
        if (!ordered.includes(b)) ordered.push(b);
      }
      workingDesign.homeBanners = ordered;
    }
    const slot = workingDesign.homeBanners.find((s) => s.id === slotId);
    if (!slot) return;
    openDrawer(`Sửa nhanh Banner: ${slot.label}`, (bd) => {
      const saveBanners = (msg) => commitChange(msg || `Đã cập nhật ${slot.label}`, { refreshBanners: true });
      const ensureManualOnQuickEdit = () => {
        if (slot.mode !== 'manual') {
          slot.mode = 'manual';
          sMode.value = 'manual';
          modeHint.hidden = true;
        }
      };

      const quickHead = el('div', undefined, 'tt-ve-q1c-head');
      quickHead.append(el('strong', 'Sửa nhanh 1 chạm'), el('span', slot.mode === 'manual' ? 'Đang ghim' : 'Tự động', 'tt-ve-q1c-badge'));
      bd.append(quickHead);

      const lMode = el('label', 'Chế độ hiển thị (Hybrid)');
      const sMode = el('select');
      for (const [v, t] of [['auto', 'Tự động (luôn lấy KS/Ưu đãi mới nhất)'], ['manual', 'Thủ công (ghim nội dung & ảnh riêng)']]) {
        const o = el('option', t); o.value = v; sMode.append(o);
      }
      sMode.value = slot.mode || 'auto';
      sMode.onchange = () => { slot.mode = sMode.value; saveBanners(); openBannerInspector(slotId); };
      lMode.append(sMode);
      bd.append(lMode);

      const modeHint = el('p', 'Đang chạy TỰ ĐỘNG. Sửa bất kỳ ô nào bên dưới sẽ tự ghim Banner sang Thủ công ngay 1 chạm.', 'p4note');
      modeHint.hidden = slot.mode === 'manual';
      bd.append(modeHint);

      const mkBannerField = (lbl, key, ph = '', { allowBg = false } = {}) => {
        const fs = (slot.fieldStyles && slot.fieldStyles[key]) ? slot.fieldStyles[key] : {};
        const fieldCtrl = createInlineStyledTextField({
          doc: document,
          label: lbl,
          fieldKey: key,
          value: slot[key] || '',
          placeholder: ph,
          inputAttrs: { 'data-banner-inspector-field': key },
          color: fs.color || '',
          fontFamily: fs.fontFamily || '',
          allowBg,
          bgColor: allowBg ? (fs.backgroundColor || slot.badgeBg || '') : '',
          defaultColor: key === 'badge' ? '#FFFFFF' : '#0F172A',
          defaultBg: '#133C31',
          onChange: (nextVal) => {
            ensureManualOnQuickEdit();
            slot[key] = nextVal;
            saveBanners();
          },
          onColorChange: (hex, { immediate = true } = {}) => {
            applyEntityFieldStyleMutation({
              entity: slot,
              entityId: slot.id,
              slotMap: BANNER_FIELD_SLOT_MAP,
              fieldKey: key,
              patch: { color: hex },
              immediate,
              renderHints: { refreshBanners: true },
              statusMsg: `Đã đổi màu chữ ${lbl}`
            });
          },
          onBgChange: allowBg
            ? (hex, { immediate = true } = {}) => {
                applyEntityFieldStyleMutation({
                  entity: slot,
                  entityId: slot.id,
                  slotMap: BANNER_FIELD_SLOT_MAP,
                  fieldKey: key,
                  patch: { backgroundColor: hex },
                  immediate,
                  renderHints: { refreshBanners: true },
                  statusMsg: `Đã đổi màu nền ${lbl}`
                });
              }
            : null,
          onFontChange: (fid) => {
            applyEntityFieldStyleMutation({
              entity: slot,
              entityId: slot.id,
              slotMap: BANNER_FIELD_SLOT_MAP,
              fieldKey: key,
              patch: { fontFamily: fid },
              immediate: true,
              renderHints: { refreshBanners: true },
              statusMsg: `Đã đổi phông chữ ${lbl}`
            });
          }
        });
        return fieldCtrl.el;
      };
      const lHotel = makeHotelDropdown(slot.hotelId, (v) => {
        ensureManualOnQuickEdit();
        slot.hotelId = v;
        saveBanners();
      }, 'Gắn khách sạn (bấm banner mở thẳng bảng giá)');

      const lExp = el('label', 'Ngày tự hết hạn ghim (tùy chọn)');
      const iExp = el('input'); iExp.type = 'date'; iExp.value = slot.expiresAt || '';
      iExp.onchange = () => { ensureManualOnQuickEdit(); slot.expiresAt = iExp.value; saveBanners(); };
      lExp.append(iExp);

      bd.append(
        mkBannerField('Tiêu đề Banner', 'title', 'Nhập tiêu đề hấp dẫn…'),
        mkBannerField('Mô tả ngắn', 'subtitle', 'VD: Đà Nẵng · 5 sao · từ 2.450.000đ/đêm'),
        mkBannerField('Nhãn góc trái', 'badge', slot.defaultBadge, { allowBg: true }),
        mkBannerField('Chữ nút CTA', 'ctaText', 'Xem bảng giá'),
        lHotel,
        makeEditorMediaRow('Ảnh Banner (16:10 · để trống tự Fallback 4 tầng)', slot.imageUrl, {
          preset: 'banner', defaultRatio: 16 / 10,
          onUrl: (u) => { ensureManualOnQuickEdit(); slot.imageUrl = u; saveBanners(); }
        }),
        lExp
      );
    });
    activeDrawerReopener = () => openBannerInspector(slotId);
  };

  /* ----- Brand Theme & WCAG Palette Drawer ----- */
  const openThemeDrawer = () => {
    const th = workingDesign.theme ||= { ...DEFAULT_THEME };
    openDrawer('Màu sắc thương hiệu & Kiểm tra WCAG', (bd) => {
      const wcagEl = el('div', '', 'tt-ve-wcag-badge ok');
      const syncWcag = () => {
        const res = computeWcagContrast(th.bannerBg || '#133C31', th.bannerText || '#F8F7F3');
        wcagEl.textContent = `Độ tương phản chữ trên Banner: ${res.label}`;
        wcagEl.className = 'tt-ve-wcag-badge ' + (res.passAA ? 'ok' : 'warn');
      };
      syncWcag();
      bd.append(wcagEl);

      bd.append(el('strong', '6 Bộ màu Quiet Luxury chọn nhanh'));
      const pGrid = el('div', undefined, 'tt-ve-preset-grid');
      for (const pr of THEME_PRESETS_6) {
        const pb = el('button', undefined, 'tt-ve-preset-btn');
        pb.type = 'button';
        const sw = el('span', undefined, 'tt-ve-swatch');
        sw.style.background = pr.bannerBg;
        pb.append(sw, el('span', pr.name));
        pb.onclick = () => {
          th.bannerBg = pr.bannerBg;
          th.bannerText = pr.bannerText;
          th.copperAccent = pr.copperAccent;
          th.ctaBg = pr.ctaBg;
          syncWcag();
          commitChange(`Đã đổi sang bộ màu ${pr.name}`, { full: true });
          openThemeDrawer();
        };
        pGrid.append(pb);
      }
      bd.append(pGrid);

      const mkColor = (lbl, key) => {
        const l = el('label', lbl);
        const i = el('input'); i.type = 'color'; i.value = th[key] || DEFAULT_THEME[key] || '#133C31';
        i.oninput = () => { th[key] = i.value; syncWcag(); commitChange('Đã đổi màu tùy chỉnh', { full: true }); };
        l.append(i); return l;
      };
      bd.append(
        mkColor('Màu nền Banner đầu trang', 'bannerBg'),
        mkColor('Màu chữ trên Banner', 'bannerText'),
        mkColor('Màu điểm nhấn Đồng', 'copperAccent'),
        mkColor('Màu nút hành động chính', 'ctaBg')
      );
      const lWord = el('label', 'Tên thương hiệu');
      const iWord = el('input'); iWord.type = 'text'; iWord.value = th.brandWordmark || 'times travel.';
      iWord.onchange = () => { th.brandWordmark = iWord.value; commitChange('Đã đổi tên thương hiệu', { full: true }); };
      lWord.append(iWord);
      const lSlo = el('label', 'Khẩu hiệu');
      const iSlo = el('input'); iSlo.type = 'text'; iSlo.value = th.brandSlogan || '';
      iSlo.onchange = () => { th.brandSlogan = iSlo.value; commitChange('Đã đổi khẩu hiệu', { full: true }); };
      lSlo.append(iSlo);

      const showLogoLbl = el('label', undefined, 'tt-check-row');
      const cbLogo = el('input'); cbLogo.type = 'checkbox'; cbLogo.checked = Boolean(th.showLogoImage);
      cbLogo.onchange = () => { th.showLogoImage = cbLogo.checked; commitChange('Đã cập nhật hiển thị Logo', { full: true }); };
      showLogoLbl.append(cbLogo, el('span', 'Dùng ảnh Logo tùy chỉnh thay cho chữ thương hiệu'));

      const logoRow = makeEditorMediaRow('Ảnh Logo thương hiệu (PNG/WebP nền trong suốt)', th.customLogoUrl || '', {
        preset: 'logo', defaultRatio: 0,
        onUrl: (u) => { th.customLogoUrl = u; commitChange('Đã cập nhật ảnh Logo', { full: true }); }
      });

      const lSheetUrl = el('label', 'Link Google Sheet 1 gốc (tùy chọn — cho nút Mở Sheet trên Khóa cam)');
      const iSheetUrl = el('input'); iSheetUrl.type = 'url'; iSheetUrl.placeholder = 'https://docs.google.com/spreadsheets/d/.../edit';
      iSheetUrl.value = workingDesign.sheetBaseUrl || '';
      iSheetUrl.onchange = () => { workingDesign.sheetBaseUrl = iSheetUrl.value.trim(); commitChange('Đã lưu link Google Sheet 1', { full: true }); };
      lSheetUrl.append(iSheetUrl);

      bd.append(lWord, lSlo, showLogoLbl, logoRow, lSheetUrl);
    });
  };

  /* ----- Hero Slider Direct Editor Drawer ----- */
  const openHeroSliderDrawer = () => {
    workingDesign.heroSlides = Array.isArray(workingDesign.heroSlides) ? workingDesign.heroSlides : [];
    openDrawer(`Sửa Hero Slider đầu trang (${workingDesign.heroSlides.length} khung)`, (bd) => {
      const saveHero = (msg = 'Đã cập nhật Hero Slider') => commitChange(msg, { full: true });
      const chk = el('label', undefined, 'tt-check-row');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = workingDesign.heroEnabled !== false;
      cb.onchange = () => { workingDesign.heroEnabled = cb.checked; saveHero(); };
      chk.append(cb, el('span', 'Hiển thị Hero Slider đầu Trang chủ'));

      const lEff = el('label', 'Hiệu ứng chuyển khung');
      const sEff = el('select');
      for (const [v, t] of [['slide', 'Trượt ngang (Slide)'], ['fade', 'Mờ dần (Fade)'], ['kenburns', 'Phóng chậm (Ken Burns)']]) {
        const o = el('option', t); o.value = v; sEff.append(o);
      }
      sEff.value = workingDesign.heroEffect || 'slide';
      sEff.onchange = () => { workingDesign.heroEffect = sEff.value; saveHero(); };
      lEff.append(sEff);

      const addRow = el('div', undefined, 'p4controls');
      addRow.append(
        btn('+ Thêm khung Ảnh', () => {
          workingDesign.heroSlides.push({
            id: 'slide-' + Date.now(), badge: 'ƯU ĐÃI MỚI', title: 'Chương trình nổi bật Times Travel',
            subtitle: 'Mô tả ngắn gọn ưu đãi…', mediaType: 'image', mediaUrl: FALLBACK_BANNER_IMAGES.island,
            ctaText: 'Xem bảng giá', hotelId: ''
          });
          saveHero('Đã thêm khung ảnh Hero Slider');
          openHeroSliderDrawer();
        }, 'action p4primary'),
        btn('+ Thêm khung Video', () => {
          workingDesign.heroSlides.push({
            id: 'slide-' + Date.now(), badge: 'VIDEO', title: 'Video giới thiệu khách sạn',
            subtitle: 'Dán link YouTube hoặc MP4', mediaType: 'video', mediaUrl: '', ctaText: 'Xem chi tiết', hotelId: ''
          });
          saveHero('Đã thêm khung video Hero Slider');
          openHeroSliderDrawer();
        }, 'action soft')
      );
      bd.append(chk, lEff, addRow);

      const slidesListEl = el('div', undefined, 'tt-ve-hero-slides-list');
      workingDesign.heroSlides.forEach((sl, idx) => {
        const card = el('div', undefined, 'p4block tt-ve-hero-slide-card');
        card.setAttribute('data-hero-slide-id', String(sl.id || ('idx_' + idx)));
        const headRow = el('div', undefined, 'p4controls');
        const dragGrip = el('span', ':: Kéo', 'tt-ve-drag-handle tt-ve-hero-drag-handle');
        dragGrip.title = 'Kéo thả để đổi thứ tự khung Hero';
        headRow.append(dragGrip, el('strong', `Khung #${idx + 1} (${sl.mediaType === 'video' ? 'Video' : 'Ảnh'})`));
        if (idx > 0) headRow.append(btn('Lên', () => { [workingDesign.heroSlides[idx - 1], workingDesign.heroSlides[idx]] = [sl, workingDesign.heroSlides[idx - 1]]; saveHero(); openHeroSliderDrawer(); }, 'action soft'));
        if (idx < workingDesign.heroSlides.length - 1) headRow.append(btn('Xuống', () => { [workingDesign.heroSlides[idx + 1], workingDesign.heroSlides[idx]] = [sl, workingDesign.heroSlides[idx + 1]]; saveHero(); openHeroSliderDrawer(); }, 'action soft'));
        headRow.append(btn('Xóa', () => { workingDesign.heroSlides.splice(idx, 1); saveHero('Đã xóa khung Hero Slider'); openHeroSliderDrawer(); }, 'action soft'));

        const slideEntityId = String(sl.id || ('slide_' + idx));
        const mkSlideField = (lbl, key, { allowBg = false } = {}) => {
          const fs = (sl.fieldStyles && sl.fieldStyles[key]) ? sl.fieldStyles[key] : {};
          const fCtrl = createInlineStyledTextField({
            doc: document,
            label: lbl,
            fieldKey: key,
            value: sl[key] || '',
            inputAttrs: { 'data-hero-slide-field': key },
            color: fs.color || '',
            fontFamily: fs.fontFamily || '',
            allowBg,
            bgColor: allowBg ? (fs.backgroundColor || sl.badgeBg || '') : '',
            defaultColor: '#FFFFFF',
            defaultBg: '#133C31',
            onChange: (nextVal) => {
              sl[key] = nextVal;
              saveHero();
            },
            onColorChange: (hex, { immediate = true } = {}) => {
              applyEntityFieldStyleMutation({
                entity: sl,
                entityId: slideEntityId,
                slotMap: HERO_FIELD_SLOT_MAP,
                fieldKey: key,
                patch: { color: hex },
                immediate,
                renderHints: { full: true },
                statusMsg: `Đã đổi màu chữ ${lbl} Hero`
              });
            },
            onBgChange: allowBg
              ? (hex, { immediate = true } = {}) => {
                  applyEntityFieldStyleMutation({
                    entity: sl,
                    entityId: slideEntityId,
                    slotMap: HERO_FIELD_SLOT_MAP,
                    fieldKey: key,
                    patch: { backgroundColor: hex },
                    immediate,
                    renderHints: { full: true },
                    statusMsg: `Đã đổi màu nền ${lbl} Hero`
                  });
                }
              : null,
            onFontChange: (fid) => {
              applyEntityFieldStyleMutation({
                entity: sl,
                entityId: slideEntityId,
                slotMap: HERO_FIELD_SLOT_MAP,
                fieldKey: key,
                patch: { fontFamily: fid },
                immediate: true,
                renderHints: { full: true },
                statusMsg: `Đã đổi phông chữ ${lbl} Hero`
              });
            }
          });
          return fCtrl.el;
        };
        const lHotel = makeHotelDropdown(sl.hotelId, (v) => { sl.hotelId = v; saveHero(); }, 'Liên kết khách sạn');

        card.append(
          headRow,
          mkSlideField('Nhãn nhỏ', 'badge', { allowBg: true }),
          mkSlideField('Tiêu đề', 'title'),
          mkSlideField('Mô tả ngắn', 'subtitle'),
          mkSlideField('Chữ nút CTA', 'ctaText'),
          lHotel,
          makeEditorMediaRow(sl.mediaType === 'video' ? 'Link Video (YouTube / MP4)' : 'Ảnh Hero (16:9 / 16:10)', sl.mediaUrl, {
            preset: 'banner', defaultRatio: 16 / 9,
            onUrl: (u) => { sl.mediaUrl = u; saveHero(); }
          })
        );
        slidesListEl.append(card);
      });
      bd.append(slidesListEl);

      if (SortableCtor && workingDesign.heroSlides.length > 1) {
        try {
          const sInst = SortableCtor.create(slidesListEl, {
            draggable: '.tt-ve-hero-slide-card',
            handle: '.tt-ve-hero-drag-handle',
            animation: 150,
            delay: 80,
            delayOnTouchOnly: true,
            fallbackOnBody: false,
            ghostClass: 'tt-ve-sortable-ghost',
            onEnd: () => {
              const orderedIds = [...slidesListEl.querySelectorAll('.tt-ve-hero-slide-card')].map((n) => n.getAttribute('data-hero-slide-id'));
              const mapById = new Map(workingDesign.heroSlides.map((s, i) => [String(s.id || ('idx_' + i)), s]));
              const reordered = orderedIds.map((id) => mapById.get(id)).filter(Boolean);
              if (reordered.length === workingDesign.heroSlides.length) {
                workingDesign.heroSlides = reordered;
                saveHero('Đã đổi thứ tự khung Hero Slider bằng kéo-thả');
                openHeroSliderDrawer();
              }
            }
          });
          sortableInstances.push(sInst);
        } catch (_) {}
      }
    });
    activeDrawerReopener = () => openHeroSliderDrawer();
  };

  /* ----- Hotel Card Quick Cover & Badges Inspector ----- */
  const openHotelCardQuickEditor = (hotelId) => {
    const hotel = (ctx.getHotels?.() || []).find((h) => h.id === hotelId);
    if (!hotel) return;
    workingDesign.hotelMedia[hotelId] ||= { thumbnail: '', gallery: [], videoUrl: '', bestSeller: false, isNew: false, stopNote: '' };
    const hm = workingDesign.hotelMedia[hotelId];
    openDrawer(`Sửa thẻ KS: ${hotel.hotelName}`, (bd) => {
      const saveHm = () => commitChange(`Đã sửa thẻ ${hotel.hotelName}`, { full: true });
      bd.append(makeEditorMediaRow('Ảnh bìa hiển thị trên danh sách & Banner', hm.thumbnail, {
        preset: 'hotel', defaultRatio: 16 / 10,
        onUrl: (u) => { hm.thumbnail = u; saveHm(); }
      }));
      const mkChk = (lbl, key) => {
        const l = el('label', undefined, 'tt-check-row');
        const c = el('input'); c.type = 'checkbox'; c.checked = Boolean(hm[key]);
        c.onchange = () => { hm[key] = c.checked; saveHm(); };
        l.append(c, el('span', lbl)); return l;
      };
      const lStop = el('label', 'Cảnh báo Stop Sales riêng');
      const iStop = el('input'); iStop.type = 'text'; iStop.value = hm.stopNote || '';
      iStop.onchange = () => { hm.stopNote = iStop.value; saveHm(); };
      lStop.append(iStop);
      bd.append(mkChk('Gắn nhãn BEST SELLER', 'bestSeller'), mkChk('Gắn nhãn Khách sạn Mới', 'isNew'), lStop);
    });
  };

  /* ----- Landtour Itinerary Image Drawer (Admin-only upload/replace by tourKey, 0 Base64) ----- */
  const openLandtourItineraryDrawer = (selectedTourKeyOrId = null) => {
    const rawTours = typeof ctx.getLandtours === 'function' ? ctx.getLandtours() : [];
    const pilotFallbackTours = Object.values(PILOT_LANDTOUR_ITINERARY_IMAGES).map((p) => ({
      id: p.tourKey,
      tourKey: p.tourKey,
      title: p.label,
      destination: 'Đà Nẵng'
    }));
    const tourList = (Array.isArray(rawTours) && rawTours.length) ? rawTours : pilotFallbackTours;

    let currentTour = tourList[0] || pilotFallbackTours[0];
    if (selectedTourKeyOrId) {
      const targetStr = String(selectedTourKeyOrId).trim();
      const matched = tourList.find((t) =>
        String(t?.id || '') === targetStr ||
        String(t?.tourKey || '') === targetStr ||
        resolveLandtourItineraryKey(t) === targetStr
      );
      if (matched) currentTour = matched;
    }

    openDrawer('Chương trình tour (Ảnh lịch trình)', (bd) => {
      const selLabel = el('label', 'Chọn Landtour cần cập nhật ảnh chương trình tour');
      const sel = el('select');
      sel.setAttribute('data-tt-ve-landtour-select', '1');
      for (let i = 0; i < tourList.length; i++) {
        const t = tourList[i];
        const key = resolveLandtourItineraryKey(t) || String(t?.id || `tour_${i}`);
        const opt = el('option', `${t?.title || t?.name || key} (${key})`);
        opt.value = String(i);
        sel.append(opt);
      }
      const initialIdx = Math.max(0, tourList.indexOf(currentTour));
      sel.value = String(initialIdx);
      selLabel.append(sel);
      bd.append(selLabel);

      const panelHost = el('div');
      bd.append(panelHost);

      const mountSelectedPanel = () => {
        const idx = Math.max(0, Math.min(tourList.length - 1, Number(sel.value) || 0));
        const activeTour = tourList[idx] || currentTour;
        const canEdit = canEditLandtourItineraryImage({
          canEdit: ctx.canEdit,
          readOnly: ctx.readOnly,
          isAdmin: ctx.isAdmin,
          role: ctx.role,
          canWriteContent: ctx.canWriteContent,
          canEditVisual: ctx.canEditVisual,
          getAdminToken: ctx.getAdminToken
        });
        const panel = createLandtourItineraryImagePanel(activeTour, {
          canEdit,
          isAdmin: ctx.isAdmin,
          role: ctx.role,
          canWriteContent: ctx.canWriteContent,
          canEditVisual: ctx.canEditVisual,
          designOverrides: workingDesign.landtourItineraryImages || {},
          firestore: ctx.firestore,
          getAdminToken: ctx.getAdminToken,
          webhookUrl: ctx.webhookUrl || '',
          actorEmail: ctx.actorEmail || '',
          uploader: ctx.landtourItineraryUploader || ctx.uploader,
          fetcher: ctx.fetcher,
          revFactory: ctx.revFactory,
          onStatus: (m) => setStatus(m),
          onItineraryImageSaved: ({ tourKey, cacheBustedUrl, entry, overrides }) => {
            workingDesign.landtourItineraryImages = { ...(workingDesign.landtourItineraryImages || {}), ...overrides };
            setRuntimeLandtourItineraryOverrides(workingDesign.landtourItineraryImages);
            for (const imgEl of document.querySelectorAll(`img.tt-lt-itinerary-img[data-tt-tour-key="${tourKey}"]`)) {
              imgEl.src = cacheBustedUrl;
            }
            ctx.onPreviewDesign?.(structuredClone(workingDesign), { full: false });
            setStatus(`Đã cập nhật ảnh chương trình tour ${tourKey} (rev ${entry.rev}).`);
          }
        });
        panelHost.replaceChildren(panel);
      };

      sel.onchange = mountSelectedPanel;
      mountSelectedPanel();
    });
  };

  /* ----- 1-Click 5-Tab Layer Inspector Opener ----- */
  const armFormatPainterFromLayer = (styleObj, sourceLayerInfo = null) => {
    if (!styleObj || Object.keys(styleObj).length === 0) {
      setStatus('Hãy chỉnh màu / cỡ chữ / bo góc trên 1 mục trước rồi bấm Chép kiểu.');
      return;
    }
    painterClipboard = structuredClone(styleObj);
    activeTool = 'painter';
    toolboxCtrl?.syncState({ activeTool, editMode, painterArmed: true });
    setStatus(`Đã chép kiểu (${Object.keys(styleObj).length} thuộc tính) — bấm vào nút/thẻ khác để dán ngay${sourceLayerInfo ? '' : ''}`);
  };

  const openLayerInspectorFor = (layerInfo, initialRole = '') => {
    if (!layerInfo || !layerInfo.el) return;
    let activeLayerRef = layerInfo;
    let activeRoleRef = initialRole || '';
    lastInspectedLayer = layerInfo;
    lastInspectorRole = activeRoleRef;
    const roleTitleMap = { text: 'Chữ', bg: 'Nền', border: 'Viền', image: 'Ảnh' };
    const title = `Tùy chỉnh ${roleTitleMap[activeRoleRef] || layerInfo.kindLabel}: ${layerInfo.slot}`;
    openDrawer(title, (bd, dr) => {
      const ctrl = renderLayerInspectorDrawer({
        doc: document,
        win: window,
        drawerEl: dr,
        bodyEl: bd,
        layerInfo,
        workingDesign,
        initialTab: layerInfo.el.tagName === 'IMG' ? 'media' : lastInspectorTab,
        initialRole: activeRoleRef,
        ctx,
        computeWcagContrast,
        openCropModal: openImageCropModal,
        onArmFormatPainter: (styleObj, srcLayer) => armFormatPainterFromLayer(styleObj, srcLayer || activeLayerRef),
        onOpenHotelQuickBadges: (hid) => openHotelCardQuickEditor(hid),
        onSwitchLayer: (nextLayer, nextRole) => {
          activeLayerRef = nextLayer;
          activeRoleRef = nextRole || '';
          lastInspectedLayer = nextLayer;
          lastInspectorRole = activeRoleRef;
          const h3 = dr?.querySelector('.tt-ve-drawer-head h3');
          if (h3) h3.textContent = `Tùy chỉnh ${roleTitleMap[activeRoleRef] || nextLayer.kindLabel}: ${nextLayer.slot}`;
        },
        onInsertAtSlot: ({ type, scope: sc, slot: sl, position }) => {
          handleInsertDynamicMediaBlock({
            type,
            hostKind: 'anchor',
            hostId: makeSlotAnchorKey(sc, sl, position),
            anchorSlot: { scope: sc, slot: sl, position },
            widthPct: 100,
            aspectRatio: type === 'promo_banner' || type === 'ambient_video' ? '21/9' : '16/9'
          });
        },
        onLivePreview: () => {
          lastInspectorTab = ctrl?.getActiveTab?.() || lastInspectorTab;
          lastInspectorRole = ctrl?.getActiveRole?.() || lastInspectorRole;
          applyWorkingToLivePreview({ layerOnly: true });
        },
        onCommitHistory: (msg) => {
          lastInspectorTab = ctrl?.getActiveTab?.() || lastInspectorTab;
          lastInspectorRole = ctrl?.getActiveRole?.() || lastInspectorRole;
          pushHistoryOnly(msg);
        },
        onStatus: setStatus
      });
    });
    activeDrawerReopener = () => {
      if (activeLayerRef?.el?.isConnected) openLayerInspectorFor(activeLayerRef, activeRoleRef);
    };
  };

  /* ----- 15-Version History Drawer (Sync Inline + Async Cold design_history Merge) ----- */
  const mergeHistoryEntries = (inlineArr = [], coldArr = []) => {
    const map = new Map();
    for (const item of [...(Array.isArray(inlineArr) ? inlineArr : []), ...(Array.isArray(coldArr) ? coldArr : [])]) {
      if (!item || !item.snapshot) continue;
      const key = item.rev != null ? `rev_${item.rev}` : `ts_${item.publishedAt || Math.random()}`;
      if (!map.has(key)) map.set(key, item);
    }
    return [...map.values()]
      .sort((a, b) => Number(b.rev || 0) - Number(a.rev || 0))
      .slice(0, MAX_HISTORY_SNAPSHOTS);
  };

  const openHistoryDrawer = () => {
    const inlineHist = Array.isArray(workingDesign.history) ? workingDesign.history : [];
    const dr = openDrawer(`Lịch sử phiên bản (${inlineHist.length}/${MAX_HISTORY_SNAPSHOTS})`, (bd) => {
      const renderEntries = (entries, loadingCold = false) => {
        bd.replaceChildren();
        const h3 = activeDrawer?.querySelector('.tt-ve-drawer-head h3');
        if (h3) h3.textContent = `Lịch sử phiên bản (${entries.length}/${MAX_HISTORY_SNAPSHOTS})`;

        if (loadingCold) {
          bd.append(el('small', 'Đang đồng bộ đủ 15 bản lịch sử từ kho lưu trữ…', 'tt-ve-field-hint'));
        }
        if (!entries.length) {
          bd.append(el('p', 'Chưa có phiên bản cũ nào được lưu. Từ lần xuất bản tiếp theo, hệ thống tự động lưu tối đa 15 bản lịch sử để khôi phục 1 chạm.', 'p4note'));
          return;
        }
        for (const entry of entries) {
          const c = el('div', undefined, 'p4block');
          c.append(
            el('strong', `Phiên bản #${entry.rev || '?'} · ${entry.note || 'Bản xuất bản'}`),
            el('p', `${String(entry.publishedAt || '').slice(0, 16).replace('T', ' ')} · ${entry.publishedBy || 'Quản trị viên'}`, 'p4note'),
            btn('Khôi phục bản này (1 chạm)', () => {
              if (!window.confirm(`Khôi phục giao diện về phiên bản #${entry.rev}? Bạn vẫn có thể xem trước rồi bấm Xuất bản.`)) return;
              const restored = restoreFromHistorySnapshot(workingDesign, entry, ctx.adminEmail);
              if (restored) {
                workingDesign = normalizeDesignSchemaV65(restored);
                commitChange(`Đã khôi phục bản #${entry.rev} — bấm Xuất bản để đẩy live`, { full: true });
                closeDrawer();
              }
            }, 'action p4primary')
          );
          bd.append(c);
        }
      };

      const hasColdFetcher = typeof ctx.firestore?.fetchDesignHistory === 'function';
      renderEntries(inlineHist, hasColdFetcher);

      if (hasColdFetcher) {
        (async () => {
          try {
            const tok = await ctx.getAdminToken?.().catch(() => null);
            const cold = await ctx.firestore.fetchDesignHistory(tok);
            if (!active || activeDrawer !== dr) return;
            const merged = mergeHistoryEntries(inlineHist, cold?.entries || []);
            renderEntries(merged, false);
          } catch (_) {
            if (active && activeDrawer === dr) renderEntries(inlineHist, false);
          }
        })();
      }
    });
  };

  /* ----- Atomic Publish: Quota Guard + Key-Level 3-Way Rebase + Cold History Split + Post-History Body Budget ----- */
  const publishNow = async (forceOverwrite = false, preMergedDraft = null) => {
    const candidateDraft = normalizeDesignSchemaV65(preMergedDraft || workingDesign);
    const activeBase64Paths = findInlineBase64ImagePaths(candidateDraft, '', [], { skipHistory: true });
    if (activeBase64Paths.length > 0) {
      setStatus(
        `Chặn xuất bản (giữ nguyên bản cũ trên máy chủ): phát hiện ${activeBase64Paths.length} ảnh Base64 nhúng trực tiếp (${activeBase64Paths.slice(0, 3).join(', ')}). Vui lòng tải ảnh lên R2/Drive hoặc dùng URL HTTPS.`,
        { isError: true }
      );
      return;
    }
    const budget = checkDesignPayloadBudget({ ...candidateDraft, history: [] });
    if (budget.blockedRed) {
      setStatus(budget.message || 'Lỗi xuất bản: Dung lượng giao diện vượt giới hạn 750 KB.', { isError: true });
      return;
    }
    if (budget.warnYellow && budget.message) {
      setStatus(budget.message);
    } else {
      setStatus('Đang kiểm tra phiên bản & xuất bản…');
    }

    try {
      const token = await ctx.getAdminToken?.();
      if (!token) throw new Error('Vui lòng đăng nhập Email Quản trị viên có quyền design_media.');
      const freshRemote = await ctx.firestore?.fetchPublicContent?.({ idToken: token, force: true }).catch(() => null);
      const serverDesign = freshRemote?.design || null;

      let draftToPublish = candidateDraft;
      let effectiveBaseRev = currentBaseRev;

      // Key-Level 3-Way Rebase when another Admin published a newer revision cleanly
      if (serverDesign && Number(serverDesign.designRev || 1) > currentBaseRev && !forceOverwrite) {
        const rebased = rebaseDesignKeyLevel3Way(initialBaseDesign, candidateDraft, serverDesign);
        if (rebased.conflictKeys.length === 0) {
          draftToPublish = rebased.merged;
          effectiveBaseRev = Number(serverDesign.designRev || 1);
        } else {
          const okForce = window.confirm(
            `Phát hiện xung đột trực tiếp trên ${rebased.conflictKeys.length} mục (${rebased.conflictKeys.slice(0, 3).join(', ')}) giữa bản nháp (#${currentBaseRev}) và máy chủ (#${serverDesign.designRev} do ${serverDesign.publishedBy || 'QTV khác'} vừa xuất bản).\n\nBấm OK để GHI ĐÈ mục trùng bằng bản của bạn, hoặc Hủy để kiểm tra lại.`
          );
          if (okForce) return publishNow(true, rebased.merged);
          setStatus('Đã hủy xuất bản để tránh ghi đè bản mới hơn.');
          return;
        }
      }

      // Hydrate full 15-entry history before computing next snapshot if Cold History is active
      let serverForBuild = serverDesign ? structuredClone(serverDesign) : null;
      const hasColdSave = typeof ctx.firestore?.saveDesignHistory === 'function';
      if (hasColdSave && serverForBuild && typeof ctx.firestore?.fetchDesignHistory === 'function') {
        const cold = await ctx.firestore.fetchDesignHistory(token).catch(() => null);
        if (cold?.entries?.length) {
          serverForBuild.history = mergeHistoryEntries(serverForBuild.history, cold.entries);
        }
      }

      const built = buildPublishedDesignPayload({
        draftDesign: draftToPublish,
        baseRev: effectiveBaseRev,
        serverDesign: serverForBuild,
        actorEmail: ctx.adminEmail || '',
        note: `Cập nhật trực quan lúc ${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
        forceOverwrite
      });

      if (built.conflict) {
        const okForce = window.confirm(
          `Phát hiện xung đột phiên bản (draftRev #${built.baseRev} < máy chủ #${built.serverRev} do ${built.serverUpdatedBy || 'QTV khác'} vừa xuất bản).\n\nBấm OK để GHI ĐÈ bằng bản của bạn, hoặc Hủy để kiểm tra lại.`
        );
        if (okForce) return publishNow(true, draftToPublish);
        setStatus('Đã hủy xuất bản để tránh ghi đè bản mới hơn.');
        return;
      }

      // Offload 15 snapshots to portal_public/design_history & keep portal_public/design ultra-light (2 hot entries + historyIndex)
      if (hasColdSave) {
        const fullHistory = Array.isArray(built.payload.history) ? built.payload.history : [];
        const coldRes = await ctx.firestore.saveDesignHistory(fullHistory, token).catch(() => ({ ok: false, fallbackInline: true }));
        if (coldRes && coldRes.ok && !coldRes.fallbackInline) {
          built.payload.historyIndex = fullHistory.map(({ rev, publishedAt, publishedBy, note }) => ({
            rev,
            publishedAt,
            publishedBy,
            note
          }));
          built.payload.history = fullHistory.slice(0, 2);
        }
      }

      // Measure real UTF-8 HTTP PATCH body bytes AFTER history merge/offload; trim inline history (2->1->0) if > 850 KB; Zero-Wipe if still unsafe
      const bodyGuard = enforceDesignFirestoreBodyBudget(built.payload, {
        maxBodyBytes: FIRESTORE_DESIGN_BODY_LIMIT_BYTES
      });
      if (!bodyGuard.ok) {
        setStatus(bodyGuard.message, { isError: true });
        return;
      }
      built.payload = bodyGuard.payload;

      const saved = await ctx.firestore.saveDesign(built.payload, token);
      workingDesign = normalizeDesignSchemaV65(structuredClone(saved));
      initialBaseDesign = structuredClone(workingDesign);
      currentBaseRev = Math.max(1, Number(saved.designRev || 1));
      dirty = false;
      clearSavedDrafts();
      ctx.onPublished?.(structuredClone(saved));
      emitModeChange();
      const trimSuffix = bodyGuard.trimmedHistoryTo < bodyGuard.trimmedHistoryFrom
        ? ` · đã gọn lịch sử inline còn ${bodyGuard.trimmedHistoryTo} bản (${Math.round(bodyGuard.finalBodyBytes / 1024)} KB)`
        : '';
      setStatus(`Đã xuất bản thành công phiên bản #${saved.designRev} (CTV thấy ngay${trimSuffix})`);
    } catch (err) {
      setStatus('Lỗi xuất bản (bản cũ trên máy chủ vẫn giữ nguyên): ' + formatPublishErrorMessage(err), { isError: true });
    }
  };

  /* ----- Decorate All Legacy Zones, Dynamic Media Anchors & Sheet Locks on DOM ----- */
  const destroySortables = () => {
    while (sortableInstances.length) {
      try { sortableInstances.pop().destroy(); } catch (_) {}
    }
  };

  const refreshOverlays = () => {
    if (!active) return;
    destroySortables();
    document.body.classList.toggle('tt-ve-editing', editMode);
    document.body.classList.toggle('tt-ve-paused', !editMode);

    // Clear previous editor chrome bars
    document.querySelectorAll('.tt-ve-zone-bar, .tt-ve-block-bar, .tt-ve-banner-bar, .tt-ve-sheet-lock-bar, .tt-ve-drop-rail').forEach((n) => n.remove());
    if (!editMode) {
      for (const anchorEl of document.querySelectorAll('[data-tt-anchor]')) {
        anchorEl.classList.remove('is-editing');
      }
      return;
    }

    // 1. Decorate all visible [data-tt-zone] containers
    for (const hostEl of document.querySelectorAll('[data-tt-zone]')) {
      const zoneId = hostEl.getAttribute('data-tt-zone');
      const zMeta = VISUAL_ZONES.find((z) => z.id === zoneId);
      const bar = markChrome(el('div', undefined, 'tt-ve-zone-bar'));
      bar.append(
        el('span', `Vùng: ${zMeta?.label || zoneId}`),
        btn('+ Thêm khối tại đây', () => openAddBlockDrawer(zoneId), 'tt-ve-add-btn')
      );
      hostEl.prepend(bar);

      const blocks = Array.isArray(workingDesign.zones?.[zoneId]) ? workingDesign.zones[zoneId] : [];
      const blockNodes = [...hostEl.querySelectorAll(':scope > .tt-zb[data-tt-block-id]')];
      blockNodes.forEach((bNode, idx) => {
        const bid = bNode.getAttribute('data-tt-block-id');
        const blk = blocks.find((x) => x && x.id === bid);
        if (!blk) return;
        bNode.classList.toggle('tt-ve-selected', selectedBlockRef?.blockId === bid);
        const tb = markChrome(el('div', undefined, 'tt-ve-block-bar'));
        const grip = el('span', '⠿ Kéo', 'tt-ve-drag-handle');
        tb.append(
          grip,
          btn('Sửa', (e) => { e.stopPropagation(); openBlockInspector(zoneId, bid); }, ''),
          btn('↑', (e) => {
            e.stopPropagation();
            if (idx <= 0) return;
            [blocks[idx - 1], blocks[idx]] = [blocks[idx], blocks[idx - 1]];
            commitChange('Đã đẩy khối lên trên', { zoneId });
          }, ''),
          btn('↓', (e) => {
            e.stopPropagation();
            if (idx >= blocks.length - 1) return;
            [blocks[idx + 1], blocks[idx]] = [blocks[idx], blocks[idx + 1]];
            commitChange('Đã đẩy khối xuống dưới', { zoneId });
          }, ''),
          btn('Nhân bản', (e) => {
            e.stopPropagation();
            const prefix = MEDIA_TYPE_SET.has(blk.type) ? 'mzb_' : 'blk_';
            const copy = { ...structuredClone(blk), id: prefix + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5) };
            blocks.splice(idx + 1, 0, copy);
            commitChange('Đã nhân bản khối', { zoneId });
          }, ''),
          btn(blk.hidden ? 'Hiện' : 'Ẩn', (e) => {
            e.stopPropagation();
            blk.hidden = !blk.hidden;
            commitChange(blk.hidden ? 'Đã ẩn khối' : 'Đã hiện lại khối', { zoneId });
          }, ''),
          btn('Xóa', (e) => {
            e.stopPropagation();
            workingDesign.zones[zoneId] = blocks.filter((x) => x.id !== bid);
            if (selectedBlockRef?.blockId === bid) { selectedBlockRef = null; closeDrawer(); closeMediaModal(); }
            commitChange('Đã xóa khối', { zoneId });
          }, '')
        );
        bNode.prepend(tb);
      });

      if (SortableCtor && blockNodes.length > 1) {
        try {
          const inst = SortableCtor.create(hostEl, {
            draggable: '.tt-zb',
            handle: '.tt-ve-drag-handle',
            animation: 150,
            ghostClass: 'tt-ve-sortable-ghost',
            onEnd: () => {
              const orderedIds = [...hostEl.querySelectorAll(':scope > .tt-zb[data-tt-block-id]')].map((n) => n.getAttribute('data-tt-block-id'));
              const mapById = new Map(blocks.map((b) => [b.id, b]));
              const reordered = orderedIds.map((id) => mapById.get(id)).filter(Boolean);
              if (reordered.length === blocks.length) {
                workingDesign.zones[zoneId] = reordered;
                commitChange('Đã đổi thứ tự khối bằng kéo-thả', { zoneId });
              }
            }
          });
          sortableInstances.push(inst);
        } catch (_) {}
      }
    }

    // 2. Decorate all [data-tt-anchor] Dynamic Media Anchors with Touch Drop-Rail (.tt-ve-drop-rail)
    decorateDynamicAnchors({
      doc: document,
      workingDesign,
      selectedBlockId: selectedBlockRef?.blockId || '',
      SortableCtor,
      sortableInstances,
      onOpenQuickPopForAnchor: ({ anchorId, label, x, y }) => {
        marqueeCtrl?.openQuickPop?.({
          x,
          y,
          hostKind: 'anchor',
          hostId: anchorId,
          hostLabel: label,
          widthPct: 100,
          snappedRatio: '16/9'
        });
      },
      onEditMediaBlock: (anchorId, bid) => openMediaBlockEditorForAnchor(anchorId, bid),
      onPickSlotPosition: (anchorId, bid) => startVisualSlotPickForBlock('anchor', anchorId, bid),
      onCommitAnchorChange: (anchorId, msg, deletedBid = '') => {
        if (deletedBid && selectedBlockRef?.blockId === deletedBid) {
          selectedBlockRef = null;
          closeMediaModal();
        }
        if (parseSlotAnchorKey(anchorId) && (!Array.isArray(workingDesign.dynamicZones[anchorId]) || workingDesign.dynamicZones[anchorId].length === 0)) {
          delete workingDesign.dynamicZones[anchorId];
        }
        commitChange(msg, { anchorId });
      }
    });

    // 2b. Decorate Hybrid Home Banner Grids (.tt-hb-grid) with 1-Click & SortableJS drag-and-drop reorder (Mục 9)
    for (const hbGrid of document.querySelectorAll('.tt-hb-grid')) {
      const bannerNodes = [...hbGrid.querySelectorAll(':scope > [data-tt-banner-slot]')];
      for (const bNode of bannerNodes) {
        const slotId = bNode.getAttribute('data-tt-banner-slot');
        if (!slotId) continue;
        const bBar = markChrome(el('div', undefined, 'tt-ve-banner-bar'));
        const bGrip = el('span', ':: Kéo', 'tt-ve-drag-handle tt-ve-banner-drag-handle');
        bGrip.title = 'Kéo thả đổi thứ tự Banner';
        const bEdit = btn('Sửa 1 chạm', (e) => {
          e.stopPropagation();
          openBannerInspector(slotId);
        }, 'tt-ve-banner-edit-btn');
        bBar.append(bGrip, bEdit);
        bNode.prepend(bBar);
      }
      if (SortableCtor && bannerNodes.length > 0) {
        try {
          const hbSortable = SortableCtor.create(hbGrid, {
            draggable: '[data-tt-banner-slot]',
            handle: '.tt-ve-banner-drag-handle',
            animation: 150,
            delay: 80,
            delayOnTouchOnly: true,
            fallbackOnBody: false,
            ghostClass: 'tt-ve-sortable-ghost',
            onEnd: () => {
              const orderedSlotIds = [...hbGrid.querySelectorAll(':scope > [data-tt-banner-slot]')]
                .map((n) => n.getAttribute('data-tt-banner-slot'))
                .filter(Boolean);
              if (!orderedSlotIds.length) return;
              workingDesign.homeBanners = mergeBannerSlotConfigs(workingDesign.homeBanners);
              const byId = new Map(workingDesign.homeBanners.map((b) => [b.id, b]));
              const nextBanners = orderedSlotIds.map((id) => byId.get(id)).filter(Boolean);
              for (const b of workingDesign.homeBanners) {
                if (!nextBanners.includes(b)) nextBanners.push(b);
              }
              workingDesign.homeBanners = nextBanners;
              workingDesign.homeBannerOrder = orderedSlotIds;
              commitChange('Đã đổi thứ tự Banner bằng kéo-thả', { refreshBanners: true });
            }
          });
          sortableInstances.push(hbSortable);
        } catch (_) {}
      }
    }

    // 3. Attach Orange Sheet Lock banner on synced Google Sheet rate tables
    const effectiveSheetBase = String(workingDesign.sheetBaseUrl || ctx.sheetBaseUrl || '').trim();
    for (const lockedEl of document.querySelectorAll('[data-tt-sheet-locked]')) {
      const lockBar = markChrome(el('div', undefined, 'tt-ve-sheet-lock-bar'));
      lockBar.append(el('span', '[KHÓA BẢO VỆ] Bảng giá đồng bộ tự động từ Google Sheet 1 (không sửa đè tại đây để tránh mất dữ liệu khi đồng bộ lại).'));
      const acts = el('div', undefined, 'p4controls');
      const gid = lockedEl.getAttribute('data-tt-sheet-gid');
      const hid = lockedEl.getAttribute('data-tt-sheet-locked');
      if (effectiveSheetBase) {
        const a = el('a', 'Mở Google Sheet gốc ->', 'action soft');
        a.href = gid ? `${effectiveSheetBase}#gid=${encodeURIComponent(gid)}` : effectiveSheetBase;
        a.target = '_blank'; a.rel = 'noopener noreferrer';
        acts.append(a);
      }
      if (hid && typeof ctx.onEditHotelSync === 'function') {
        acts.append(btn('Sửa giá ánh xạ ngược Sheet', () => ctx.onEditHotelSync(hid), 'action p4primary'));
      }
      if (acts.childElementCount) lockBar.append(acts);
      lockedEl.prepend(lockBar);
    }
  };

  /* ----- Hover Ring, Marquee Draw-to-Insert & Floating Toolbox Controllers ----- */
  const hoverRingCtrl = mountLayerHoverRing({
    doc: document,
    isEnabled: () => active && editMode && activeTool !== 'marquee',
    isPainterArmed: () => Boolean(painterClipboard)
  });

  const marqueeCtrl = mountMarqueeInserter({
    doc: document,
    win: window,
    isEnabled: () => active && editMode,
    isMarqueeMode: () => activeTool === 'marquee',
    onInsertMediaBlock: handleInsertDynamicMediaBlock
  });

  const setEditMode = (nextBool) => {
    if (!active) return false;
    const next = Boolean(nextBool);
    if (editMode === next) return editMode;
    editMode = next;
    if (!editMode) {
      closeDrawer();
      closeChip();
      closeMediaModal();
      marqueeCtrl?.closeQuickPop?.();
      hoverRingCtrl?.hide?.();
      painterClipboard = null;
      if (activeTool === 'painter') activeTool = 'select';
      setStatus('Chế độ Xem thử / Di chuyển (bấm chuyển tab tự do · bản nháp vẫn giữ)');
    } else {
      setStatus('Chế độ Đang sửa (bấm nút/chữ/ảnh 1 chạm hoặc kéo vẽ khung)');
    }
    for (const anchorEl of document.querySelectorAll('[data-tt-anchor]')) {
      const aid = anchorEl.getAttribute('data-tt-anchor');
      if (aid && !parseSlotAnchorKey(aid)) renderAnchorNode(anchorEl, aid);
    }
    syncSlotAnchoredMediaBlocks(document, workingDesign.dynamicZones, getAnchorRenderOpts());
    syncLayerEngineDom();
    refreshOverlays();
    syncDockButtons();
    toolboxCtrl?.syncState({ activeTool, editMode, painterArmed: Boolean(painterClipboard) });
    emitModeChange();
    return editMode;
  };

  const togglePauseBrowse = () => setEditMode(!editMode);

  const toolboxCtrl = mountFloatingToolbox({
    doc: document,
    win: window,
    activeTool,
    editMode,
    painterArmed: false,
    onSelectTool: (tool) => {
      if (!editMode) setEditMode(true);
      if (tool === 'painter') {
        if (painterClipboard) {
          painterClipboard = null;
          activeTool = 'select';
          setStatus('Đã tắt chế độ Chép kiểu');
        } else if (lastInspectedLayer) {
          const { scope, slot, entityId } = lastInspectedLayer;
          const gOv = workingDesign.layerOverrides?.groups?.[makeGroupKey(scope, slot)] || {};
          const iOv = entityId ? (workingDesign.layerOverrides?.items?.[makeItemKey(scope, slot, entityId)] || {}) : {};
          const merged = extractPainterStyle({ ...gOv, ...iOv });
          if (Object.keys(merged).length > 0) {
            armFormatPainterFromLayer(merged, lastInspectedLayer);
            return;
          }
          setStatus('Hãy bấm chọn và chỉnh màu/kiểu cho 1 mục trước rồi bấm Chép kiểu.');
          activeTool = 'select';
        } else {
          setStatus('Hãy bấm chọn 1 mục đã chỉnh kiểu rồi bấm Chép kiểu.');
          activeTool = 'select';
        }
      } else {
        painterClipboard = null;
        activeTool = tool;
        if (tool === 'marquee') {
          hoverRingCtrl?.hide?.();
          setStatus('Chế độ Vẽ khung: Kéo chuột vẽ ô nét đứt tại vị trí muốn chèn Ảnh / Video / Slider');
        } else {
          setStatus('Chế độ Chọn 1 chạm: Bấm vào bất kỳ nút, chữ, ảnh nào trên trang để sửa ngay');
        }
      }
      toolboxCtrl.syncState({ activeTool, editMode, painterArmed: Boolean(painterClipboard) });
    },
    onQuickInsert: (mediaType) => {
      if (!editMode) setEditMode(true);
      const nearest = marqueeCtrl.findNearestHost(window.innerWidth / 2, Math.max(180, window.innerHeight * 0.35));
      handleInsertDynamicMediaBlock({
        type: mediaType,
        hostKind: nearest?.kind || 'zone',
        hostId: nearest?.id || 'home_top',
        widthPct: 100,
        aspectRatio: mediaType === 'promo_banner' || mediaType === 'ambient_video' ? '21/9' : '16/9'
      });
    },
    onTogglePause: () => togglePauseBrowse()
  });

  /* ----- Delegated Click Interceptor in Edit Mode ----- */
  const onDocClickCapture = (ev) => {
    if (!active || !editMode) return;
    if (ev.target?.closest?.('[data-tt-ve-chrome]')) {
      return;
    }
    if (ev.target?.closest?.('[data-banner-ctrl]')) {
      return;
    }
    if (activeTool === 'marquee') {
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }
    const sliderEl = ev.target.closest('.tt-slider');
    if (sliderEl) {
      ev.preventDefault();
      ev.stopPropagation();
      openHeroSliderDrawer();
      return;
    }
    const ltViewerEl = ev.target.closest('.tt-lt-doc-viewer, .tt-lt-doc-host');
    if (ltViewerEl) {
      ev.preventDefault();
      ev.stopPropagation();
      const articleEl = ltViewerEl.closest('.tt-lt-article');
      const tourKeyOrId = ltViewerEl.getAttribute('data-tt-tour-key')
        || ltViewerEl.querySelector?.('[data-tt-tour-key]')?.getAttribute?.('data-tt-tour-key')
        || articleEl?.getAttribute?.('data-tt-entity-id')
        || null;
      openLandtourItineraryDrawer(tourKeyOrId);
      return;
    }
    const bannerEl = ev.target.closest('[data-tt-banner-slot]');
    if (bannerEl) {
      ev.preventDefault();
      ev.stopPropagation();
      openBannerInspector(bannerEl.getAttribute('data-tt-banner-slot'));
      return;
    }
    const mzbNode = ev.target.closest('.tt-mzb[data-tt-block-id]');
    if (mzbNode) {
      const aHost = mzbNode.closest('[data-tt-anchor]');
      const zHost = mzbNode.closest('[data-tt-zone]');
      ev.preventDefault();
      ev.stopPropagation();
      if (aHost) openMediaBlockEditorForAnchor(aHost.getAttribute('data-tt-anchor'), mzbNode.getAttribute('data-tt-block-id'));
      else if (zHost) openMediaBlockEditorForZone(zHost.getAttribute('data-tt-zone'), mzbNode.getAttribute('data-tt-block-id'));
      return;
    }
    const blkNode = ev.target.closest('.tt-zb[data-tt-block-id]');
    if (blkNode) {
      const zHost = blkNode.closest('[data-tt-zone]');
      if (zHost) {
        ev.preventDefault();
        ev.stopPropagation();
        openBlockInspector(zHost.getAttribute('data-tt-zone'), blkNode.getAttribute('data-tt-block-id'));
        return;
      }
    }

    // 1-Click Auto-Layer Discovery & Format Painter
    const layerInfo = resolveInspectableLayer(ev.target, { assignIfMissing: true });
    if (layerInfo) {
      ev.preventDefault();
      ev.stopPropagation();
      if (layerInfo.priceLocked) {
        setStatus('Bảng giá Google Sheet 1 được khóa bảo vệ — dùng nút "Sửa giá ánh xạ ngược Sheet" trên thanh cam.');
        return;
      }
      if (painterClipboard && Object.keys(painterClipboard).length > 0) {
        workingDesign.layerOverrides ||= { groups: {}, items: {} };
        if (layerInfo.entityId) {
          const iKey = makeItemKey(layerInfo.scope, layerInfo.slot, layerInfo.entityId);
          workingDesign.layerOverrides.items[iKey] = {
            ...(workingDesign.layerOverrides.items[iKey] || {}),
            ...structuredClone(painterClipboard)
          };
        } else {
          const gKey = makeGroupKey(layerInfo.scope, layerInfo.slot);
          workingDesign.layerOverrides.groups[gKey] = {
            ...(workingDesign.layerOverrides.groups[gKey] || {}),
            ...structuredClone(painterClipboard)
          };
        }
        if (!ev.shiftKey) {
          painterClipboard = null;
          activeTool = 'select';
          toolboxCtrl.syncState({ activeTool, editMode, painterArmed: false });
        }
        commitChange(`Đã dán kiểu vào ${layerInfo.kindLabel}`, { layerOnly: true });
        openLayerInspectorFor(layerInfo);
        return;
      }
      openLayerInspectorFor(layerInfo);
      return;
    }

    // Legacy fallback if a [data-tt-hotel-card] lies outside standard containers
    const hotelCard = ev.target.closest('[data-tt-hotel-card]');
    if (hotelCard) {
      ev.preventDefault();
      ev.stopPropagation();
      const hid = hotelCard.getAttribute('data-tt-hotel-card');
      closeChip();
      const chip = markChrome(el('div', undefined, 'tt-ve-chip-pop'));
      const rect = hotelCard.getBoundingClientRect();
      chip.style.top = `${Math.max(58, Math.min(window.innerHeight - 80, rect.top + 8))}px`;
      chip.style.left = `${Math.max(12, Math.min(window.innerWidth - 360, rect.left + 8))}px`;
      chip.append(
        btn('Sửa ảnh bìa & nhãn thẻ', () => { closeChip(); openHotelCardQuickEditor(hid); }, 'tt-ve-btn active'),
        btn('Đi vào trang KS này →', () => { closeChip(); ctx.onSelectHotel?.(hid); }, 'tt-ve-btn'),
        btn('Đóng', closeChip, 'tt-ve-btn')
      );
      document.body.appendChild(chip);
      activeChip = chip;
    }
  };

  const TEXT_TYPING_INPUT_TYPES = new Set(['text', 'search', 'url', 'email', 'tel', 'password', 'number']);

  const isTextTypingTarget = (target) => {
    if (!target || target.nodeType !== 1) return false;
    if (target.closest?.('textarea, [contenteditable="true"], [contenteditable=""]')) return true;
    const inp = target.closest?.('input');
    if (!inp) return false;
    const rawType = String(inp.getAttribute?.('type') || inp.type || 'text').toLowerCase();
    return TEXT_TYPING_INPUT_TYPES.has(rawType);
  };

  const onKeyDown = (ev) => {
    if (!active || !ev) return;
    if (handledKeyEvents.has(ev)) return;
    handledKeyEvents.add(ev);

    if (ev.key === 'Escape' && (activeTool === 'marquee' || painterClipboard || marqueeCtrl?.isSlotPicking?.())) {
      painterClipboard = null;
      activeTool = 'select';
      marqueeCtrl?.cancelSlotPickMode?.();
      marqueeCtrl?.closeQuickPop?.();
      toolboxCtrl.syncState({ activeTool, editMode, painterArmed: false });
      setStatus('Đã quay về công cụ Chọn 1 chạm');
      return;
    }

    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const keyLow = String(ev.key || '').toLowerCase();
    const code = String(ev.code || '');
    const isUndoCombo = keyLow === 'z' || code === 'KeyZ';
    const isRedoYCombo = (keyLow === 'y' || code === 'KeyY') && !ev.shiftKey;
    if (!isUndoCombo && !isRedoYCombo) return;

    // Preserve native browser text Undo/Redo ONLY while actively typing in a text input/textarea/contenteditable.
    // Color pickers, range sliders, selects, checkboxes, buttons, inspector panels and canvas ALWAYS use 50-step Editor History!
    if (isTextTypingTarget(ev.target)) return;

    ev.preventDefault();
    if (isRedoYCombo || ev.shiftKey) {
      handleRedo();
    } else {
      handleUndo();
    }
  };

  const refreshOpenDrawerAfterHistoryStep = () => {
    if (activeDrawer && typeof activeDrawerReopener === 'function') {
      const reopen = activeDrawerReopener;
      reopen();
    }
  };

  const handleUndo = () => {
    clearTimeout(styleScrubTimer);
    styleScrubTimer = null;
    const prev = historyStack.undo();
    if (!prev) return;
    workingDesign = normalizeDesignSchemaV65(prev);
    scheduleAutosave();
    setStatus('Đã hoàn tác 1 bước');
    applyWorkingToLivePreview({ full: true, refreshBanners: true });
    refreshOpenDrawerAfterHistoryStep();
  };
  const handleRedo = () => {
    clearTimeout(styleScrubTimer);
    styleScrubTimer = null;
    const next = historyStack.redo();
    if (!next) return;
    workingDesign = normalizeDesignSchemaV65(next);
    scheduleAutosave();
    setStatus('Đã làm lại 1 bước');
    applyWorkingToLivePreview({ full: true, refreshBanners: true });
    refreshOpenDrawerAfterHistoryStep();
  };

  const onRouteChanged = () => {
    if (!active) return;
    setTimeout(() => {
      if (!active) return;
      syncSlotAnchoredMediaBlocks(document, workingDesign.dynamicZones, getAnchorRenderOpts());
      syncLayerEngineDom();
      if (editMode) refreshOverlays();
    }, 30);
  };

  /* ----- Build Top Dock 48px (Collapsible to ~44px slim bar on Mobile <= 768px — Mục 9 img_08) ----- */
  const isMobileDockViewport = () => Number(window?.innerWidth || 1280) <= 768;
  let dockCollapsed = isMobileDockViewport();
  let userToggledDock = false;

  const btnModeEdit = btn('Đang sửa', () => setEditMode(true), 'tt-ve-btn tt-ve-dock-extra active');
  const btnModeView = btn('Xem thử / Di chuyển', () => setEditMode(false), 'tt-ve-btn tt-ve-dock-extra');
  const btnDesktop = btn('Máy tính', () => {
    mobilePreview = false;
    document.body.classList.remove('tt-ve-preview-mobile');
    ctx.onViewportChange?.(false);
    toolboxCtrl.clampToViewport();
    syncDockButtons();
  }, 'tt-ve-btn tt-ve-dock-extra active');
  const btnMobile = btn('Mobile 390px', () => {
    mobilePreview = true;
    document.body.classList.add('tt-ve-preview-mobile');
    ctx.onViewportChange?.(true);
    toolboxCtrl.clampToViewport();
    syncDockButtons();
  }, 'tt-ve-btn tt-ve-dock-extra');
  const btnUndo = btn('Hoàn tác', handleUndo, 'tt-ve-btn tt-ve-dock-essential');
  const btnRedo = btn('Làm lại', handleRedo, 'tt-ve-btn tt-ve-dock-extra');
  const btnTheme = btn('Màu & Logo', openThemeDrawer, 'tt-ve-btn tt-ve-dock-extra');
  const btnSlider = btn('Hero Slider', openHeroSliderDrawer, 'tt-ve-btn tt-ve-dock-extra');
  const btnLandtourImg = btn('Ảnh Landtour', () => openLandtourItineraryDrawer(), 'tt-ve-btn tt-ve-dock-extra');
  btnLandtourImg.setAttribute('data-ve-action', 'landtour-itinerary');
  const btnHist = btn('Lịch sử', openHistoryDrawer, 'tt-ve-btn tt-ve-dock-extra');
  const btnDraft = btn('Lưu nháp', () => {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
    if (writeDraftImmediate()) {
      setStatus('Đã lưu nháp cục bộ (chưa phát ra CTV)');
    } else {
      setStatus('Không thể lưu nháp cục bộ');
    }
  }, 'tt-ve-btn tt-ve-dock-extra');
  const btnPub = btn('Xuất bản', () => publishNow(false), 'tt-ve-btn publish tt-ve-dock-essential');
  const btnExit = btn('Thoát', () => {
    if (dirty && !window.confirm('Bạn có thay đổi chưa xuất bản. Thoát chế độ chỉnh sửa trực quan? (Bản nháp vẫn được giữ cục bộ)')) return;
    destroy();
  }, 'tt-ve-btn danger tt-ve-dock-extra');

  const syncDockHeightVar = () => {
    if (!active) return;
    dock.classList.toggle('is-collapsed', dockCollapsed);
    const rectH = Math.round(dock.getBoundingClientRect?.().height || 0);
    const fallbackH = dockCollapsed ? 44 : (isMobileDockViewport() ? 136 : 48);
    const effectiveH = rectH > 20 ? rectH : fallbackH;
    document.documentElement.style.setProperty('--tt-ve-dock-h', `${effectiveH + 6}px`);
  };

  const toggleDockCollapse = (explicitBool = undefined) => {
    userToggledDock = true;
    dockCollapsed = explicitBool !== undefined ? Boolean(explicitBool) : !dockCollapsed;
    syncDockButtons();
    syncDockHeightVar();
    return dockCollapsed;
  };

  const btnDockCollapse = btn(dockCollapsed ? 'Mở rộng' : 'Thu gọn', () => toggleDockCollapse(), 'tt-ve-btn tt-ve-dock-toggle');
  btnDockCollapse.setAttribute('data-ve-action', 'toggle-dock-collapse');
  btnDockCollapse.setAttribute('aria-expanded', String(!dockCollapsed));

  function syncDockButtons() {
    const st = historyStack.status();
    btnModeEdit.classList.toggle('active', editMode);
    btnModeView.classList.toggle('active', !editMode);
    btnDesktop.classList.toggle('active', !mobilePreview);
    btnMobile.classList.toggle('active', mobilePreview);
    btnUndo.disabled = !st.canUndo;
    btnRedo.disabled = !st.canRedo;
    btnUndo.textContent = st.index > 0 ? `Hoàn tác (${st.index})` : 'Hoàn tác';
    dock.classList.toggle('is-collapsed', dockCollapsed);
    btnDockCollapse.textContent = dockCollapsed ? 'Mở rộng' : 'Thu gọn';
    btnDockCollapse.setAttribute('aria-expanded', String(!dockCollapsed));
  }

  const onDockResize = () => {
    if (!active) return;
    if (!userToggledDock) {
      const nextColl = isMobileDockViewport();
      if (nextColl !== dockCollapsed) {
        dockCollapsed = nextColl;
        syncDockButtons();
      }
    }
    syncDockHeightVar();
  };

  const gLeft = el('div', undefined, 'tt-ve-dock-group tt-ve-dock-extra');
  gLeft.append(btnModeEdit, btnModeView, btnDesktop, btnMobile);
  const gMid = el('div', undefined, 'tt-ve-dock-group tt-ve-dock-mid');
  gMid.append(statusPill, btnUndo, btnRedo, btnTheme, btnSlider, btnLandtourImg);
  const gRight = el('div', undefined, 'tt-ve-dock-group tt-ve-dock-right');
  gRight.append(btnHist, btnDraft, btnPub, btnExit, btnDockCollapse);
  dock.append(gLeft, gMid, gRight);

  document.body.classList.add('tt-ve-active', 'tt-ve-editing');
  document.body.prepend(dock);
  syncDockButtons();
  syncDockHeightVar();
  document.addEventListener('click', onDocClickCapture, true);
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener?.('keydown', onKeyDown, true);
  window.addEventListener?.('resize', onDockResize);
  window.addEventListener?.('hashchange', onRouteChanged);
  window.addEventListener?.('popstate', onRouteChanged);

  applyWorkingToLivePreview({ full: true });
  syncDockHeightVar();
  emitModeChange();

  function destroy() {
    if (!active) return;
    if (styleScrubTimer) {
      clearTimeout(styleScrubTimer);
      styleScrubTimer = null;
    }
    if (autosaveTimer) {
      clearTimeout(autosaveTimer);
      autosaveTimer = null;
      if (dirty) writeDraftImmediate();
    }
    active = false;
    destroySortables();
    closeDrawer();
    closeChip();
    closeMediaModal();
    marqueeCtrl.destroy();
    hoverRingCtrl.destroy();
    toolboxCtrl.destroy();
    dock.remove();
    document.documentElement.style.removeProperty('--tt-ve-dock-h');
    document.querySelectorAll('.tt-ve-zone-bar, .tt-ve-block-bar, .tt-ve-banner-bar, .tt-ve-sheet-lock-bar, .tt-ve-drop-rail').forEach((n) => n.remove());
    for (const anchorEl of document.querySelectorAll('[data-tt-anchor]')) {
      anchorEl.classList.remove('is-editing');
    }
    document.body.classList.remove('tt-ve-active', 'tt-ve-editing', 'tt-ve-paused', 'tt-ve-preview-mobile', 'tt-ve-slot-picking');
    document.removeEventListener('click', onDocClickCapture, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener?.('keydown', onKeyDown, true);
    window.removeEventListener?.('resize', onDockResize);
    window.removeEventListener?.('hashchange', onRouteChanged);
    window.removeEventListener?.('popstate', onRouteChanged);
    emitModeChange();
    ctx.onExit?.();
  }

  return {
    isActive: () => active,
    isEditing: () => active && editMode,
    isDockCollapsed: () => dockCollapsed,
    toggleDockCollapse,
    isToolboxCollapsed: () => Boolean(toolboxCtrl?.isCollapsed?.()),
    toggleToolboxCollapse: () => toolboxCtrl?.toggleCollapse?.(),
    getStateMode,
    setEditMode,
    togglePauseBrowse,
    refreshOverlays,
    openLandtourItineraryDrawer,
    destroy
  };
}
