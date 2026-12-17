/* TimesTravelCTV v6.2 | Paint/Canva-Style No-Code Visual Web Editor (Lazy-Loaded: 0 KB on regular CTV devices!)
 * Features:
 * - Top Dock 48px: Edit <-> Preview/Navigate toggle, 1:1 Desktop/Mobile 390px switch, Undo/Redo 50 steps
 * - 7 Anchor Zones (data-tt-zone) + 7 Responsive Block Templates + SortableJS drag-and-drop reorder
 * - Direct edit for 6 Hybrid Home Banners (auto/manual + expiresAt) & Hotel Card Floating Chip
 * - Orange Sheet Lock protection on synced Sheet 1 rate tables
 * - Canvas 4-Ratio Image Cropper (16:10 / 4:3 / 1:1 / 16:9 / Free) -> WebP < 280KB -> /api/media-upload
 * - 6 Quiet Luxury Theme Presets + Live WCAG 2.1 Contrast Checker
 * - Draft conflict check (draftRev), Atomic Publish to portal_public/design + 1-click History Restore (15 versions)
 */
import { DEFAULT_THEME, normalizeMediaUrl } from '../FirestoreCatalog.js';
import { VISUAL_ZONES, BLOCK_TEMPLATES, createDefaultBlock, sanitizeZoneHtml, renderZoneInto } from '../utils/ZoneRenderer.js';
import { mergeBannerSlotConfigs, FALLBACK_BANNER_IMAGES } from './HomeBannerGrid.js';
import { compressAndUploadMedia } from '../utils/MediaUploader.js';
import { loadSortable, loadDomPurify } from '../utils/lazyVendor.js';

export const LOCAL_DRAFT_KEY = 'tt_visual_editor_draft_v62';
export const MAX_UNDO_STEPS = 50;
export const MAX_HISTORY_SNAPSHOTS = 15;

export const THEME_PRESETS_6 = Object.freeze([
  { id: 'emerald', name: 'Xanh Lục Bảo (Mặc định)', bannerBg: '#133C31', bannerText: '#F8F7F3', copperAccent: '#C47B5B', ctaBg: '#A65E42' },
  { id: 'navy', name: 'Xanh Navy Sang Trọng', bannerBg: '#14284B', bannerText: '#F8FAFC', copperAccent: '#C89B5B', ctaBg: '#9B5A3A' },
  { id: 'moss', name: 'Rêu Trầm Cổ Điển', bannerBg: '#1F3A32', bannerText: '#F8F7F3', copperAccent: '#C48A5A', ctaBg: '#8E4B32' },
  { id: 'burgundy', name: 'Đỏ Đô Thượng Lưu', bannerBg: '#5C1B2E', bannerText: '#FFF7F5', copperAccent: '#D2A16E', ctaBg: '#9B3D47' },
  { id: 'espresso', name: 'Nâu Cà Phê Ấm', bannerBg: '#3B261C', bannerText: '#FAF6F2', copperAccent: '#C88D55', ctaBg: '#9A5432' },
  { id: 'obsidian', name: 'Đen Than Ánh Đồng', bannerBg: '#181E24', bannerText: '#F8F9FA', copperAccent: '#D19A66', ctaBg: '#A45D3F' }
]);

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
  return {
    theme: structuredClone(design?.theme || DEFAULT_THEME),
    homeBanners: structuredClone(Array.isArray(design?.homeBanners) ? design.homeBanners : []),
    zones: structuredClone(design?.zones && typeof design.zones === 'object' ? design.zones : {}),
    heroEnabled: design?.heroEnabled !== false,
    heroEffect: design?.heroEffect || 'slide',
    heroAutoplayMs: Number(design?.heroAutoplayMs ?? 5000),
    heroSlides: structuredClone(Array.isArray(design?.heroSlides) ? design.heroSlides : [])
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

  return {
    ...structuredClone(currentDesign),
    theme: { ...DEFAULT_THEME, ...(snap.theme || {}) },
    homeBanners: Array.isArray(snap.homeBanners) ? snap.homeBanners : [],
    zones: snap.zones && typeof snap.zones === 'object' ? snap.zones : {},
    heroEnabled: snap.heroEnabled !== false,
    heroEffect: snap.heroEffect || 'slide',
    heroAutoplayMs: Number(snap.heroAutoplayMs ?? 5000),
    heroSlides: Array.isArray(snap.heroSlides) ? snap.heroSlides : [],
    designRev: curRev + 1,
    publishedBy: String(actorEmail || 'Quản trị viên'),
    publishNote: `Khôi phục từ phiên bản #${historyEntry.rev || '?'}`,
    updatedAt: new Date().toISOString(),
    history: nextHistory
  };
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

/* ===== Canvas 4-Ratio Interactive Cropper Modal ===== */
function openImageCropModal(file, { defaultRatio = 16 / 10, onConfirm } = {}) {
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

  const backdrop = el('div', undefined, 'tt-ve-modal-backdrop');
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
    try {
      const cropRect = computeCurrentCropRect();
      await onConfirm({ cropRect, aspectRatio: activeRatio });
      backdrop.remove();
    } catch (e) {
      infoLine.textContent = 'Lỗi: ' + (e?.message || 'Không tải được ảnh');
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Cắt, Nén WebP & Tải lên ngay';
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
export function mountVisualEditor(ctx) {
  let active = true;
  let editMode = true; // true = Edit, false = Preview / Navigate
  let mobilePreview = false;
  let dirty = false;
  let selectedBlockRef = null; // { zoneId, blockId }
  let activeChip = null;
  let activeDrawer = null;
  let sortableInstances = [];
  let SortableCtor = null;
  let domPurifyInst = null;

  const baseDesign = structuredClone(ctx.getSiteContent?.()?.design || {});
  baseDesign.theme = { ...DEFAULT_THEME, ...(baseDesign.theme || {}) };
  baseDesign.homeBanners = mergeBannerSlotConfigs(baseDesign.homeBanners);
  baseDesign.zones = (baseDesign.zones && typeof baseDesign.zones === 'object') ? baseDesign.zones : {};
  baseDesign.hotelMedia = (baseDesign.hotelMedia && typeof baseDesign.hotelMedia === 'object') ? baseDesign.hotelMedia : {};
  const baseRev = Math.max(1, Number(baseDesign.designRev || 1));

  // Check if an unsaved local draft exists
  let workingDesign = structuredClone(baseDesign);
  try {
    const savedRaw = localStorage.getItem(LOCAL_DRAFT_KEY);
    if (savedRaw) {
      const parsed = JSON.parse(savedRaw);
      if (parsed && parsed.design && Number(parsed.baseRev || 0) === baseRev) {
        if (window.confirm('Có bản nháp chỉnh sửa chưa xuất bản từ lần trước. Bạn muốn khôi phục bản nháp này không?')) {
          workingDesign = parsed.design;
          dirty = true;
        }
      }
    }
  } catch (_) {}

  const historyStack = createEditorHistory(workingDesign, MAX_UNDO_STEPS);

  // Lazy-load SortableJS & DOMPurify in background
  loadSortable().then((S) => { SortableCtor = S; refreshOverlays(); }).catch(() => {});
  loadDomPurify().then((dp) => { domPurifyInst = dp; }).catch(() => {});

  const dock = el('div', undefined, 'tt-ve-dock');
  dock.id = 'tt-ve-dock';
  const statusPill = el('span', 'Đang bật chế độ Sửa trực quan', 'tt-ve-status-pill');
  const setStatus = (msg) => { statusPill.textContent = String(msg || ''); };

  const applyWorkingToLivePreview = ({ zoneId = null, refreshBanners = false, full = false } = {}) => {
    ctx.onPreviewDesign?.(structuredClone(workingDesign), { zoneId, refreshBanners, full });
    if (zoneId) {
      const hostEl = document.querySelector(`[data-tt-zone="${zoneId}"]`);
      if (hostEl) {
        renderZoneInto(hostEl, zoneId, workingDesign.zones, {
          editMode,
          domPurify: domPurifyInst,
          onSelectHotel: ctx.onSelectHotel,
          onSelectTab: ctx.onSelectTab
        });
      }
    }
    refreshOverlays();
    syncDockButtons();
  };

  const commitChange = (statusText, renderHints = {}) => {
    dirty = true;
    historyStack.push(workingDesign);
    try {
      localStorage.setItem(LOCAL_DRAFT_KEY, JSON.stringify({ baseRev, savedAt: new Date().toISOString(), design: workingDesign }));
    } catch (_) {}
    if (statusText) setStatus(statusText);
    applyWorkingToLivePreview(renderHints);
  };

  const closeDrawer = () => {
    if (activeDrawer) { activeDrawer.remove(); activeDrawer = null; }
  };
  const closeChip = () => {
    if (activeChip) { activeChip.remove(); activeChip = null; }
  };

  const openDrawer = (title, buildBodyFn) => {
    closeDrawer();
    closeChip();
    const dr = el('aside', undefined, 'tt-ve-drawer');
    const hd = el('div', undefined, 'tt-ve-drawer-head');
    hd.append(el('h3', title), btn('Đóng', closeDrawer, 'tt-ve-btn'));
    const bd = el('div', undefined, 'tt-ve-drawer-body');
    buildBodyFn(bd);
    dr.append(hd, bd);
    document.body.appendChild(dr);
    activeDrawer = dr;
  };

  /* ----- Upload + Crop Helper inside Editor ----- */
  const makeEditorMediaRow = (labelTxt, currentUrl, { preset = 'block', defaultRatio = 16 / 10, onUrl }) => {
    const wrap = el('div');
    const l = el('label', labelTxt);
    const inp = el('input');
    inp.type = 'text';
    inp.value = currentUrl || '';
    inp.placeholder = 'Dán link ảnh / Google Drive hoặc bấm Tải & Cắt ảnh…';
    inp.oninput = () => onUrl(normalizeMediaUrl(inp.value) || inp.value.trim());
    l.append(inp);

    const fileIn = el('input');
    fileIn.type = 'file'; fileIn.accept = 'image/*'; fileIn.hidden = true;
    const upBtn = btn('Tải & Cắt ảnh (WebP < 280KB)', () => fileIn.click(), 'action soft');
    fileIn.onchange = () => {
      const f = fileIn.files?.[0];
      fileIn.value = '';
      if (!f) return;
      openImageCropModal(f, {
        defaultRatio,
        onConfirm: async ({ cropRect, aspectRatio }) => {
          const uploaded = await compressAndUploadMedia(f, {
            preset,
            cropRect,
            aspectRatio,
            getAdminToken: ctx.getAdminToken,
            webhookUrl: ctx.webhookUrl || '',
            firestore: ctx.firestore || null,
            allowTinyInlineFallback: true
          });
          inp.value = uploaded.url;
          onUrl(uploaded.url);
          setStatus(`Đã tải ảnh WebP (${Math.round((uploaded.byteSize || 0) / 1024)} KB)`);
        }
      });
    };
    const row = el('div', undefined, 'p4controls');
    row.style.marginTop = '.35rem';
    row.append(upBtn, fileIn);
    wrap.append(l, row);
    return wrap;
  };

  const makeHotelDropdown = (selectedId, onChange) => {
    const sel = el('select');
    const empty = el('option', '— Không gắn khách sạn —'); empty.value = '';
    sel.append(empty);
    for (const h of (ctx.getHotels?.() || [])) {
      const o = el('option', `${h.hotelName}${h.province ? ' · ' + h.province : ''}`);
      o.value = h.id;
      sel.append(o);
    }
    sel.value = selectedId || '';
    sel.onchange = () => onChange(sel.value);
    return sel;
  };

  /* ----- Block Picker Modal (7 Templates) ----- */
  const openAddBlockDrawer = (zoneId) => {
    const zInfo = VISUAL_ZONES.find((z) => z.id === zoneId);
    openDrawer(`Chèn khối vào: ${zInfo?.label || zoneId}`, (bd) => {
      bd.append(el('p', 'Chọn 1 trong 7 mẫu khối chuẩn Responsive (tự đẹp trên cả Điện thoại & Máy tính):', 'p4note'));
      const grid = el('div', undefined, 'tt-ve-tpl-grid');
      for (const tpl of BLOCK_TEMPLATES) {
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
    });
  };

  /* ----- Block Inspector Drawer ----- */
  const openBlockInspector = (zoneId, blockId) => {
    const arr = Array.isArray(workingDesign.zones?.[zoneId]) ? workingDesign.zones[zoneId] : [];
    const blk = arr.find((b) => b && b.id === blockId);
    if (!blk) return;
    selectedBlockRef = { zoneId, blockId };

    const tplInfo = BLOCK_TEMPLATES.find((t) => t.type === blk.type);
    openDrawer(`Sửa: ${tplInfo?.name || blk.type}`, (bd) => {
      const saveZone = () => commitChange('Đã cập nhật khối', { zoneId });

      // Move to another zone selector (super easy on mobile!)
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
        // Strip Word/Zalo/Web garbage HTML immediately on paste via DOMPurify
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
        const lH = el('label', 'Bấm vào ảnh mở khách sạn');
        lH.append(makeHotelDropdown(blk.hotelId, (v) => { blk.hotelId = v; saveZone(); }));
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
        const lH = el('label', 'Nút bấm dẫn tới khách sạn');
        lH.append(makeHotelDropdown(blk.hotelId, (v) => { blk.hotelId = v; blk.ctaActionType = v ? 'hotel' : 'url'; saveZone(); }));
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
            const l4 = el('label', bItem.actionType === 'phone' ? 'Số điện thoại' : bItem.actionType === 'hotel' ? 'Chọn khách sạn' : 'Đích đến');
            if (bItem.actionType === 'hotel') {
              l4.append(makeHotelDropdown(bItem.value, (v) => { bItem.value = v; saveZone(); }));
            } else {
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
          blk.buttons.push({ label: 'Nút hành động mới', style: 'soft', actionType: 'url', value: 'https://www.timestravel.vn' });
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
              makeHotelDropdown(cItem.hotelId, (v) => { cItem.hotelId = v; saveZone(); }),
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

  /* ----- 6 Hybrid Banner Inspector ----- */
  const openBannerInspector = (slotId) => {
    workingDesign.homeBanners = mergeBannerSlotConfigs(workingDesign.homeBanners);
    const slot = workingDesign.homeBanners.find((s) => s.id === slotId);
    if (!slot) return;
    openDrawer(`Sửa Banner: ${slot.label}`, (bd) => {
      const saveBanners = () => commitChange(`Đã cập nhật ${slot.label}`, { refreshBanners: true });
      const lMode = el('label', 'Chế độ hiển thị (Hybrid)');
      const sMode = el('select');
      for (const [v, t] of [['auto', 'Tự động (Auto — luôn lấy KS/Ưu đãi mới nhất)'], ['manual', 'Thủ công (Manual — ghim nội dung & ảnh riêng)']]) {
        const o = el('option', t); o.value = v; sMode.append(o);
      }
      sMode.value = slot.mode || 'auto';
      sMode.onchange = () => { slot.mode = sMode.value; saveBanners(); openBannerInspector(slotId); };
      lMode.append(sMode);
      bd.append(lMode);

      if (slot.mode === 'manual') {
        const lExp = el('label', 'Ngày tự động hết hạn (quá ngày này tự quay về Tự động)');
        const iExp = el('input'); iExp.type = 'date'; iExp.value = slot.expiresAt || '';
        iExp.onchange = () => { slot.expiresAt = iExp.value; saveBanners(); };
        lExp.append(iExp);

        const mk = (lbl, key, ph = '') => {
          const l = el('label', lbl);
          const i = el('input'); i.type = 'text'; i.value = slot[key] || ''; i.placeholder = ph;
          i.onchange = () => { slot[key] = i.value; saveBanners(); };
          l.append(i); return l;
        };
        const lHotel = el('label', 'Gắn khách sạn (bấm banner mở thẳng bảng giá)');
        lHotel.append(makeHotelDropdown(slot.hotelId, (v) => { slot.hotelId = v; saveBanners(); }));

        bd.append(
          lExp,
          mk('Nhãn góc trái', 'badge', slot.defaultBadge),
          mk('Tiêu đề Banner', 'title', 'Nhập tiêu đề hấp dẫn…'),
          mk('Mô tả ngắn', 'subtitle', 'VD: Đà Nẵng · 5★ · từ 2.450.000đ/đêm'),
          mk('Chữ nút CTA', 'ctaText', 'Xem bảng giá'),
          lHotel,
          makeEditorMediaRow('Ảnh Banner (16:10 · để trống sẽ tự Fallback 4 tầng)', slot.imageUrl, {
            preset: 'banner', defaultRatio: 16 / 10,
            onUrl: (u) => { slot.imageUrl = u; saveBanners(); }
          })
        );
      } else {
        bd.append(el('p', 'Đang chạy chế độ TỰ ĐỘNG: hệ thống tự chọn khách sạn/ưu đãi phù hợp kèm ảnh thật 4 tầng (0% ô hồng trống). Chuyển sang "Thủ công" để ghim banner chiến dịch riêng.', 'p4note'));
      }
    });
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

      workingDesign.heroSlides.forEach((sl, idx) => {
        const card = el('div', undefined, 'p4block');
        const headRow = el('div', undefined, 'p4controls');
        headRow.append(el('strong', `Khung #${idx + 1} (${sl.mediaType === 'video' ? 'Video' : 'Ảnh'})`));
        if (idx > 0) headRow.append(btn('Lên', () => { [workingDesign.heroSlides[idx - 1], workingDesign.heroSlides[idx]] = [sl, workingDesign.heroSlides[idx - 1]]; saveHero(); openHeroSliderDrawer(); }, 'action soft'));
        if (idx < workingDesign.heroSlides.length - 1) headRow.append(btn('Xuống', () => { [workingDesign.heroSlides[idx + 1], workingDesign.heroSlides[idx]] = [sl, workingDesign.heroSlides[idx + 1]]; saveHero(); openHeroSliderDrawer(); }, 'action soft'));
        headRow.append(btn('Xóa', () => { workingDesign.heroSlides.splice(idx, 1); saveHero('Đã xóa khung Hero Slider'); openHeroSliderDrawer(); }, 'action soft'));

        const mkIn = (lbl, key) => {
          const l = el('label', lbl);
          const i = el('input'); i.type = 'text'; i.value = sl[key] || '';
          i.onchange = () => { sl[key] = i.value; saveHero(); };
          l.append(i); return l;
        };
        const lHotel = el('label', 'Liên kết khách sạn');
        lHotel.append(makeHotelDropdown(sl.hotelId, (v) => { sl.hotelId = v; saveHero(); }));

        card.append(
          headRow,
          mkIn('Nhãn nhỏ', 'badge'),
          mkIn('Tiêu đề', 'title'),
          mkIn('Mô tả ngắn', 'subtitle'),
          mkIn('Chữ nút CTA', 'ctaText'),
          lHotel,
          makeEditorMediaRow(sl.mediaType === 'video' ? 'Link Video (YouTube / MP4)' : 'Ảnh Hero (16:9 / 16:10)', sl.mediaUrl, {
            preset: 'banner', defaultRatio: 16 / 9,
            onUrl: (u) => { sl.mediaUrl = u; saveHero(); }
          })
        );
        bd.append(card);
      });
    });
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

  /* ----- 15-Version History Drawer ----- */
  const openHistoryDrawer = () => {
    const hist = Array.isArray(workingDesign.history) ? workingDesign.history : [];
    openDrawer(`Lịch sử phiên bản (${hist.length}/${MAX_HISTORY_SNAPSHOTS})`, (bd) => {
      if (!hist.length) {
        bd.append(el('p', 'Chưa có phiên bản cũ nào được lưu. Từ lần xuất bản tiếp theo, hệ thống tự động lưu tối đa 15 bản lịch sử để khôi phục 1 chạm.', 'p4note'));
        return;
      }
      for (const entry of hist) {
        const c = el('div', undefined, 'p4block');
        c.append(
          el('strong', `Phiên bản #${entry.rev || '?'} · ${entry.note || 'Bản xuất bản'}`),
          el('p', `${String(entry.publishedAt || '').slice(0, 16).replace('T', ' ')} · ${entry.publishedBy || 'Quản trị viên'}`, 'p4note'),
          btn('Khôi phục bản này (1 chạm)', () => {
            if (!window.confirm(`Khôi phục giao diện về phiên bản #${entry.rev}? Bạn vẫn có thể xem trước rồi bấm Xuất bản.`)) return;
            const restored = restoreFromHistorySnapshot(workingDesign, entry, ctx.adminEmail);
            if (restored) {
              workingDesign = restored;
              commitChange(`Đã khôi phục bản #${entry.rev} — bấm Xuất bản để đẩy live`, { full: true });
              closeDrawer();
            }
          }, 'action p4primary')
        );
        bd.append(c);
      }
    });
  };

  /* ----- Atomic Publish with draftRev Conflict Guard ----- */
  const publishNow = async (forceOverwrite = false) => {
    setStatus('Đang kiểm tra phiên bản & xuất bản…');
    try {
      const token = await ctx.getAdminToken?.();
      if (!token) throw new Error('Vui lòng đăng nhập Email Quản trị viên có quyền design_media.');
      const freshRemote = await ctx.firestore?.fetchPublicContent?.({ idToken: token, force: true }).catch(() => null);
      const serverDesign = freshRemote?.design || null;
      const built = buildPublishedDesignPayload({
        draftDesign: workingDesign,
        baseRev,
        serverDesign,
        actorEmail: ctx.adminEmail || '',
        note: `Cập nhật trực quan lúc ${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`,
        forceOverwrite
      });
      if (built.conflict) {
        const okForce = window.confirm(
          `Phát hiện xung đột phiên bản (draftRev #${built.baseRev} < máy chủ #${built.serverRev} do ${built.serverUpdatedBy || 'QTV khác'} vừa xuất bản).\n\nBấm OK để GHI ĐÈ bằng bản của bạn, hoặc Hủy để kiểm tra lại.`
        );
        if (okForce) return publishNow(true);
        setStatus('Đã hủy xuất bản để tránh ghi đè bản mới hơn.');
        return;
      }
      const saved = await ctx.firestore.saveDesign(built.payload, token);
      workingDesign = structuredClone(saved);
      dirty = false;
      try { localStorage.removeItem(LOCAL_DRAFT_KEY); } catch (_) {}
      ctx.onPublished?.(structuredClone(saved));
      setStatus(`Đã xuất bản thành công phiên bản #${saved.designRev} (CTV thấy ngay)`);
    } catch (err) {
      setStatus('Lỗi xuất bản: ' + (err?.message || 'Kiểm tra quyền design_media'));
    }
  };

  /* ----- Decorate All Zones, Blocks & Sheet Locks on DOM ----- */
  const destroySortables = () => {
    while (sortableInstances.length) {
      try { sortableInstances.pop().destroy(); } catch (_) {}
    }
  };

  const refreshOverlays = () => {
    if (!active) return;
    destroySortables();
    document.body.classList.toggle('tt-ve-editing', editMode);

    // Clear previous editor chrome
    document.querySelectorAll('.tt-ve-zone-bar, .tt-ve-block-bar, .tt-ve-sheet-lock-bar').forEach((n) => n.remove());
    if (!editMode) return;

    // 1. Decorate all visible [data-tt-zone] containers
    for (const hostEl of document.querySelectorAll('[data-tt-zone]')) {
      const zoneId = hostEl.getAttribute('data-tt-zone');
      const zMeta = VISUAL_ZONES.find((z) => z.id === zoneId);
      const bar = el('div', undefined, 'tt-ve-zone-bar');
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
        const tb = el('div', undefined, 'tt-ve-block-bar');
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
            const copy = { ...structuredClone(blk), id: 'blk_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5) };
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
            if (selectedBlockRef?.blockId === bid) { selectedBlockRef = null; closeDrawer(); }
            commitChange('Đã xóa khối', { zoneId });
          }, '')
        );
        bNode.prepend(tb);
      });

      // Attach SortableJS drag-and-drop reorder using .tt-ve-drag-handle (safe on touch screens!)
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

    // 2. Attach Orange Sheet Lock banner on synced Google Sheet rate tables
    const effectiveSheetBase = String(workingDesign.sheetBaseUrl || ctx.sheetBaseUrl || '').trim();
    for (const lockedEl of document.querySelectorAll('[data-tt-sheet-locked]')) {
      const lockBar = el('div', undefined, 'tt-ve-sheet-lock-bar');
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

  /* ----- Delegated Click Interceptor in Edit Mode (Banners, Hero Slider & Hotel Card Floating Chip) ----- */
  const onDocClickCapture = (ev) => {
    if (!active || !editMode) return;
    if (ev.target.closest('#tt-ve-dock, .tt-ve-drawer, .tt-ve-modal-backdrop, .tt-ve-chip-pop, .tt-ve-zone-bar, .tt-ve-block-bar, .tt-ve-sheet-lock-bar')) {
      return;
    }
    const sliderEl = ev.target.closest('.tt-slider');
    if (sliderEl) {
      ev.preventDefault();
      ev.stopPropagation();
      openHeroSliderDrawer();
      return;
    }
    const bannerEl = ev.target.closest('[data-tt-banner-slot]');
    if (bannerEl) {
      ev.preventDefault();
      ev.stopPropagation();
      openBannerInspector(bannerEl.getAttribute('data-tt-banner-slot'));
      return;
    }
    const hotelCard = ev.target.closest('[data-tt-hotel-card]');
    if (hotelCard) {
      ev.preventDefault();
      ev.stopPropagation();
      const hid = hotelCard.getAttribute('data-tt-hotel-card');
      closeChip();
      const chip = el('div', undefined, 'tt-ve-chip-pop');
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
      return;
    }
    const blkNode = ev.target.closest('.tt-zb[data-tt-block-id]');
    if (blkNode) {
      const zHost = blkNode.closest('[data-tt-zone]');
      if (zHost) {
        ev.preventDefault();
        ev.stopPropagation();
        openBlockInspector(zHost.getAttribute('data-tt-zone'), blkNode.getAttribute('data-tt-block-id'));
      }
    }
  };

  const onKeyDown = (ev) => {
    if (!active) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
      if (ev.target.closest('input, textarea, [contenteditable="true"]')) return;
      ev.preventDefault();
      if (ev.shiftKey) handleRedo();
      else handleUndo();
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
      if (ev.target.closest('input, textarea, [contenteditable="true"]')) return;
      ev.preventDefault();
      handleRedo();
    }
  };

  const handleUndo = () => {
    const prev = historyStack.undo();
    if (!prev) return;
    workingDesign = prev;
    setStatus('Đã hoàn tác 1 bước');
    applyWorkingToLivePreview({ full: true });
  };
  const handleRedo = () => {
    const next = historyStack.redo();
    if (!next) return;
    workingDesign = next;
    setStatus('Đã làm lại 1 bước');
    applyWorkingToLivePreview({ full: true });
  };

  /* ----- Build Top Dock 48px ----- */
  const btnModeEdit = btn('Đang sửa', () => { editMode = true; closeChip(); setStatus('Chế độ Đang sửa (chạm khối/banner để sửa)'); refreshOverlays(); syncDockButtons(); }, 'tt-ve-btn active');
  const btnModeView = btn('Xem thử / Di chuyển', () => { editMode = false; closeDrawer(); closeChip(); setStatus('Chế độ Xem thử (bấm link & cuộn tự do)'); refreshOverlays(); syncDockButtons(); }, 'tt-ve-btn');
  const btnDesktop = btn('Máy tính', () => { mobilePreview = false; document.body.classList.remove('tt-ve-preview-mobile'); ctx.onViewportChange?.(false); syncDockButtons(); }, 'tt-ve-btn active');
  const btnMobile = btn('Mobile 390px', () => { mobilePreview = true; document.body.classList.add('tt-ve-preview-mobile'); ctx.onViewportChange?.(true); syncDockButtons(); }, 'tt-ve-btn');
  const btnUndo = btn('↩ Hoàn tác', handleUndo, 'tt-ve-btn');
  const btnRedo = btn('↪ Làm lại', handleRedo, 'tt-ve-btn');
  const btnTheme = btn('Màu & Logo', openThemeDrawer, 'tt-ve-btn');
  const btnSlider = btn('Hero Slider', openHeroSliderDrawer, 'tt-ve-btn');
  const btnHist = btn('Lịch sử', openHistoryDrawer, 'tt-ve-btn');
  const btnDraft = btn('Lưu nháp', () => {
    try {
      localStorage.setItem(LOCAL_DRAFT_KEY, JSON.stringify({ baseRev, savedAt: new Date().toISOString(), design: workingDesign }));
      setStatus('Đã lưu nháp cục bộ (chưa phát ra CTV)');
    } catch (_) {
      setStatus('Không thể lưu nháp cục bộ');
    }
  }, 'tt-ve-btn');
  const btnPub = btn('Xuất bản', () => publishNow(false), 'tt-ve-btn publish');
  const btnExit = btn('Thoát', () => {
    if (dirty && !window.confirm('Bạn có thay đổi chưa xuất bản. Thoát chế độ chỉnh sửa trực quan? (Bản nháp vẫn được giữ cục bộ)')) return;
    destroy();
  }, 'tt-ve-btn danger');

  const syncDockButtons = () => {
    const st = historyStack.status();
    btnModeEdit.classList.toggle('active', editMode);
    btnModeView.classList.toggle('active', !editMode);
    btnDesktop.classList.toggle('active', !mobilePreview);
    btnMobile.classList.toggle('active', mobilePreview);
    btnUndo.disabled = !st.canUndo;
    btnRedo.disabled = !st.canRedo;
    btnUndo.textContent = st.index > 0 ? `↩ Hoàn tác (${st.index})` : '↩ Hoàn tác';
  };

  const gLeft = el('div', undefined, 'tt-ve-dock-group');
  gLeft.append(btnModeEdit, btnModeView, btnDesktop, btnMobile);
  const gMid = el('div', undefined, 'tt-ve-dock-group');
  gMid.append(btnUndo, btnRedo, btnTheme, btnSlider, statusPill);
  const gRight = el('div', undefined, 'tt-ve-dock-group');
  gRight.append(btnHist, btnDraft, btnPub, btnExit);
  dock.append(gLeft, gMid, gRight);

  document.body.classList.add('tt-ve-active', 'tt-ve-editing');
  document.body.prepend(dock);
  document.addEventListener('click', onDocClickCapture, true);
  document.addEventListener('keydown', onKeyDown);

  applyWorkingToLivePreview({ full: true });

  function destroy() {
    if (!active) return;
    active = false;
    destroySortables();
    closeDrawer();
    closeChip();
    dock.remove();
    document.querySelectorAll('.tt-ve-zone-bar, .tt-ve-block-bar, .tt-ve-sheet-lock-bar').forEach((n) => n.remove());
    document.body.classList.remove('tt-ve-active', 'tt-ve-editing', 'tt-ve-preview-mobile');
    document.removeEventListener('click', onDocClickCapture, true);
    document.removeEventListener('keydown', onKeyDown);
    ctx.onExit?.();
  }

  return {
    isActive: () => active,
    isEditing: () => active && editMode,
    refreshOverlays,
    destroy
  };
}
