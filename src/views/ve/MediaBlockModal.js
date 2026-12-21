/* TimesTravelCTV v6.5 | 8-Format Responsive Media Block Modal & Shared 9-Destination Action Picker
 * Supports: static_image, anim_image, promo_banner, ambient_video, embed_video,
 *           media_slider, infinite_marquee, video_slider_combo.
 * - Static WebP upload (< 280 KB via interactive 4-ratio Cropper)
 * - Animated GIF / VP8X WebP upload (<= 1.5 MB via preset: 'anim', bypassing <canvas> to preserve frames)
 * - Live probeVideoSource() status badge + 1-tap YouTube/Drive -> embed_video Lite-Facade upgrade suggestion
 * - Full slide/marquee child card editor with 9 deep-link destinations (url, tab, hotel, ticket, landtour, voucher, zalo, tel, copy)
 */
import { normalizeMediaUrl } from '../../FirestoreCatalog.js';
import { compressAndUploadMedia } from '../../utils/MediaUploader.js';
import {
  MEDIA_BLOCK_TEMPLATES,
  createDefaultMediaBlock,
  parseVideoEmbedInfo,
  probeVideoSource,
  makeSlotAnchorKey,
  parseSlotAnchorKey
} from '../../utils/MediaZoneRuntime.js';
import { collectVisibleSlotOptions } from './MarqueeInserter.js';
import { FALLBACK_BANNER_IMAGES } from '../HomeBannerGrid.js';
import { mountHotelSearchPicker } from '../../utils/HotelSearchPicker.js';

export const MAX_ANIM_BYTES = 1_500_000;

export const ACTION_DEST_TYPES = Object.freeze([
  { id: 'url', label: 'Mở link Web (https://)' },
  { id: 'tab', label: 'Chuyển Tab sản phẩm' },
  { id: 'hotel', label: 'Mở bảng giá Khách sạn' },
  { id: 'ticket', label: 'Mở Vé vui chơi' },
  { id: 'landtour', label: 'Mở Landtour & Tour' },
  { id: 'voucher', label: 'Mở mục Commit / Voucher' },
  { id: 'zalo', label: 'Chat Zalo (SĐT / link)' },
  { id: 'tel', label: 'Gọi điện thoại (SĐT)' },
  { id: 'copy', label: 'Sao chép nhanh mã / chữ' }
]);

const HUB_TAB_OPTIONS = Object.freeze([
  ['hotels', 'Khách sạn & Khu nghỉ dưỡng'],
  ['inventory', 'Quỹ phòng sẵn'],
  ['voucher', 'Commit / Voucher'],
  ['landtours', 'Landtour & Tour trọn gói'],
  ['tickets', 'Vé vui chơi'],
  ['flights', 'Vé máy bay']
]);

export function resolveTicketsList(ctx) {
  const list = ctx?.getTickets?.() || ctx?.getSiteContent?.()?.tickets || [];
  return Array.isArray(list) ? list : [];
}

export function resolveLandtoursList(ctx) {
  const list = ctx?.getLandtours?.() || ctx?.getSiteContent?.()?.landtours || [];
  return Array.isArray(list) ? list : [];
}

export async function uploadAnimatedMediaFile(file, ctx = {}, onStatus = null) {
  if (!file) throw new Error('Chưa chọn tệp ảnh động.');
  if (file.size > MAX_ANIM_BYTES) {
    throw new Error(`Ảnh động (${Math.round(file.size / 1024)} KB) vượt mức tối đa 1.5 MB. Vui lòng chọn tệp GIF/WebP gọn hơn.`);
  }
  onStatus?.('Đang tải ảnh động GIF/WebP (giữ nguyên chuyển động)…');
  const uploaded = await compressAndUploadMedia(file, {
    preset: 'anim',
    maxBytes: MAX_ANIM_BYTES,
    folder: 'anim',
    getAdminToken: ctx.getAdminToken,
    webhookUrl: ctx.webhookUrl || '',
    firestore: ctx.firestore || null,
    ...(typeof ctx.fetcher === 'function' ? { fetcher: ctx.fetcher } : {}),
    allowTinyInlineFallback: false,
    onProgress: onStatus
  });
  if (!uploaded?.url || /^data:image\//i.test(String(uploaded.url).trim())) {
    throw new Error('Máy chủ không trả về URL ảnh động hợp lệ (từ chối nhúng Base64 vào giao diện).');
  }
  onStatus?.(`Đã tải ảnh động (${Math.round((uploaded.byteSize || file.size || 0) / 1024)} KB)`);
  return uploaded;
}

/**
 * Shared 9-Destination Deep-Link Action Picker (used by both LayerInspector Tab 5 & MediaBlockModal)
 */
export function buildActionPickerControl({
  doc = globalThis.document,
  actionType = '',
  target = '',
  blank = true,
  showBlank = false,
  allowEmpty = true,
  ctx = {},
  onChange = null
} = {}) {
  const mk = (t, txt, cls) => {
    const n = doc.createElement(t);
    if (txt !== undefined && txt !== null) n.textContent = String(txt);
    if (cls) n.className = cls;
    return n;
  };

  let curType = actionType || (allowEmpty ? '' : 'url');
  let curTarget = String(target || '');
  let curBlank = blank !== false;

  const wrap = mk('div', null, 'tt-ve-act-picker');
  const lType = mk('label', 'Loại đích liên kết');
  const sType = mk('select');
  if (allowEmpty) {
    const opt0 = mk('option', '— Không gắn liên kết —');
    opt0.value = '';
    sType.append(opt0);
  }
  for (const d of ACTION_DEST_TYPES) {
    const o = mk('option', d.label);
    o.value = d.id;
    sType.append(o);
  }
  sType.value = curType;
  lType.append(sType);

  const targetSlot = mk('div', null, 'tt-ve-act-target-slot');

  const emit = () => {
    onChange?.({ actionType: curType, target: curTarget, blank: curBlank });
  };

  const renderTargetField = () => {
    targetSlot.replaceChildren();
    if (!curType) return;

    if (curType === 'tab') {
      const l = mk('label', 'Chọn Tab hiển thị');
      const sel = mk('select');
      for (const [val, lbl] of HUB_TAB_OPTIONS) {
        const o = mk('option', lbl);
        o.value = val;
        sel.append(o);
      }
      if (!HUB_TAB_OPTIONS.some(([v]) => v === curTarget)) curTarget = 'hotels';
      sel.value = curTarget;
      sel.onchange = () => { curTarget = sel.value; emit(); };
      l.append(sel);
      targetSlot.append(l);
    } else if (curType === 'hotel') {
      const fieldBox = mk('div', null, 'tt-ve-field-block');
      fieldBox.append(mk('span', 'Chọn Khách sạn', 'tt-ve-li-sublabel'));
      const pickerHost = mk('div', null, 'tt-ve-hsp-host');
      mountHotelSearchPicker(pickerHost, {
        hotels: ctx.getHotels?.() || [],
        value: curTarget,
        emptyLabel: 'Không gắn khách sạn',
        ariaLabel: 'Chọn khách sạn gắn liên kết',
        onChange: (nextHotelId) => {
          curTarget = String(nextHotelId || '');
          emit();
        }
      });
      fieldBox.append(pickerHost);
      targetSlot.append(fieldBox);
    } else if (curType === 'ticket') {
      const l = mk('label', 'Chọn Vé vui chơi');
      const tickets = resolveTicketsList(ctx);
      if (tickets.length) {
        const sel = mk('select');
        const e0 = mk('option', '— Tất cả Vé vui chơi —');
        e0.value = 'tickets';
        sel.append(e0);
        for (const tk of tickets) {
          const id = String(tk.id || tk.code || tk.name || tk.title || '').trim();
          if (!id) continue;
          const label = String(tk.name || tk.title || id) + (tk.area || tk.province ? ` · ${tk.area || tk.province}` : '');
          const o = mk('option', label);
          o.value = id;
          sel.append(o);
        }
        if (!curTarget) curTarget = 'tickets';
        sel.value = curTarget;
        sel.onchange = () => { curTarget = sel.value; emit(); };
        l.append(sel);
      } else {
        const inp = mk('input');
        inp.type = 'text';
        inp.value = curTarget || 'tickets';
        inp.placeholder = 'Mã vé hoặc tên khu vui chơi';
        inp.onchange = () => { curTarget = inp.value.trim(); emit(); };
        l.append(inp);
      }
      targetSlot.append(l);
    } else if (curType === 'landtour') {
      const l = mk('label', 'Chọn Landtour / Tour');
      const tours = resolveLandtoursList(ctx);
      if (tours.length) {
        const sel = mk('select');
        const e0 = mk('option', '— Danh sách Landtour —');
        e0.value = 'landtours';
        sel.append(e0);
        for (const lt of tours) {
          const id = String(lt.id || lt.code || lt.title || lt.name || '').trim();
          if (!id) continue;
          const label = String(lt.title || lt.name || id) + (lt.route || lt.province ? ` · ${lt.route || lt.province}` : '');
          const o = mk('option', label);
          o.value = id;
          sel.append(o);
        }
        if (!curTarget) curTarget = 'landtours';
        sel.value = curTarget;
        sel.onchange = () => { curTarget = sel.value; emit(); };
        l.append(sel);
      } else {
        const inp = mk('input');
        inp.type = 'text';
        inp.value = curTarget || 'landtours';
        inp.placeholder = 'Mã tour hoặc tên hành trình';
        inp.onchange = () => { curTarget = inp.value.trim(); emit(); };
        l.append(inp);
      }
      targetSlot.append(l);
    } else if (curType === 'voucher') {
      const l = mk('label', 'Mã Voucher / Từ khóa lọc (để trống = mở toàn bộ)');
      const inp = mk('input');
      inp.type = 'text';
      inp.value = curTarget === 'voucher' ? '' : curTarget;
      inp.placeholder = 'VD: Phú Quốc hoặc để trống';
      inp.onchange = () => { curTarget = inp.value.trim() || 'voucher'; emit(); };
      if (!curTarget) curTarget = 'voucher';
      l.append(inp);
      targetSlot.append(l);
    } else {
      const metaMap = {
        url: ['Đường dẫn Web', 'https://www.timestravel.vn'],
        zalo: ['Số Zalo hoặc link zalo.me', '0969024222 hoặc https://zalo.me/...'],
        tel: ['Số điện thoại gọi nhanh', '0969024222'],
        copy: ['Nội dung sao chép khi bấm', 'Nhập mã ưu đãi hoặc thông tin…']
      };
      const [lbl, ph] = metaMap[curType] || ['Đích đến', ''];
      const l = mk('label', lbl);
      const inp = mk('input');
      inp.type = curType === 'url' ? 'url' : 'text';
      inp.value = curTarget;
      inp.placeholder = ph;
      inp.onchange = () => { curTarget = inp.value.trim(); emit(); };
      l.append(inp);
      targetSlot.append(l);
    }

    if (showBlank && (curType === 'url' || curType === 'zalo')) {
      const chkRow = mk('label', null, 'tt-check-row');
      const cb = mk('input');
      cb.type = 'checkbox';
      cb.checked = curBlank;
      cb.onchange = () => { curBlank = cb.checked; emit(); };
      chkRow.append(cb, mk('span', 'Mở trong thẻ trình duyệt mới'));
      targetSlot.append(chkRow);
    }
  };

  sType.onchange = () => {
    curType = sType.value;
    if (curType === 'tab' && !curTarget) curTarget = 'hotels';
    if (curType === 'voucher' && !curTarget) curTarget = 'voucher';
    renderTargetField();
    emit();
  };

  wrap.append(lType, targetSlot);
  renderTargetField();
  return wrap;
}

export function parseAspectRatioNumeric(raw, fallback = 16 / 9) {
  const s = String(raw || '').trim().replace(':', '/');
  const m = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(s);
  if (m && Number(m[1]) > 0 && Number(m[2]) > 0) return Number(m[1]) / Number(m[2]);
  return fallback;
}

export function computeLockedDimensions({
  changed = 'width',
  nextVal = null,
  curWidth = null,
  curHeight = null,
  aspectRatio = '16/9',
  lockRatio = true
} = {}) {
  const val = Number(nextVal);
  if (!Number.isFinite(val) || val <= 0) {
    return {
      widthPx: changed === 'width' ? null : (Number(curWidth) > 0 ? Math.round(Number(curWidth)) : null),
      heightPx: changed === 'height' ? null : (Number(curHeight) > 0 ? Math.round(Number(curHeight)) : null)
    };
  }
  const cw = Number(curWidth);
  const ch = Number(curHeight);
  const ratio = (Number.isFinite(cw) && cw >= 80 && Number.isFinite(ch) && ch >= 60)
    ? (cw / ch)
    : parseAspectRatioNumeric(aspectRatio, 16 / 9);
  if (changed === 'width') {
    const w = Math.round(Math.min(1600, Math.max(80, val)));
    const h = lockRatio
      ? Math.round(Math.min(1200, Math.max(60, w / Math.max(0.25, ratio))))
      : (Number.isFinite(ch) && ch >= 60 ? Math.round(ch) : null);
    return { widthPx: w, heightPx: h };
  }
  const h = Math.round(Math.min(1200, Math.max(60, val)));
  const w = lockRatio
    ? Math.round(Math.min(1600, Math.max(80, h * Math.max(0.25, ratio))))
    : (Number.isFinite(cw) && cw >= 80 ? Math.round(cw) : null);
  return { widthPx: w, heightPx: h };
}

export function openMediaBlockModal({
  doc = globalThis.document,
  block,
  hostKind = 'anchor', // 'anchor' | 'zone'
  hostId = '',
  hostOptions = [],
  ctx = {},
  openCropModal = null,
  onStatus = null,
  onCommit = null,
  onMoveHost = null,
  onPickSlotVisual = null,
  onClose = null
} = {}) {
  if (!block) return null;

  const mk = (t, txt, cls) => {
    const n = doc.createElement(t);
    if (txt !== undefined && txt !== null) n.textContent = String(txt);
    if (cls) n.className = cls;
    return n;
  };
  const btn = (lbl, fn, cls = 'tt-ve-btn') => {
    const b = mk('button', lbl, cls);
    b.type = 'button';
    b.onclick = fn;
    return b;
  };

  // Remove any previous media modal
  doc.querySelectorAll('.tt-ve-media-modal-backdrop').forEach((n) => n.remove());

  const backdrop = mk('div', null, 'tt-ve-modal-backdrop tt-ve-media-modal-backdrop');
  backdrop.setAttribute('data-tt-ve-chrome', '1');
  const modal = mk('div', null, 'tt-ve-modal tt-ve-media-modal');
  const head = mk('div', null, 'tt-ve-drawer-head');
  const titleEl = mk('h3', '');
  const closeModal = () => {
    backdrop.remove();
    onClose?.();
  };
  head.append(titleEl, btn('Đóng', closeModal, 'tt-ve-btn'));
  const body = mk('div', null, 'tt-ve-drawer-body');
  modal.append(head, body);
  backdrop.append(modal);

  let probeSeq = 0;

  const saveBlock = (msg = 'Đã cập nhật khối Media') => {
    onCommit?.(msg);
  };

  const makeUploadControl = (labelTxt, currentVal, { allowAnim = true, defaultRatio = 16 / 9, preset = 'banner', onUrl }) => {
    let lastValidUrl = currentVal && !/^data:image\//i.test(String(currentVal).trim()) ? String(currentVal).trim() : '';
    let lastFailedAttempt = null;
    const box = mk('div', null, 'tt-ve-upload-field');
    const l = mk('label', labelTxt);
    const inp = mk('input');
    inp.type = 'text';
    inp.value = lastValidUrl;
    inp.placeholder = 'Dán URL ảnh / Google Drive hoặc tải tệp từ máy…';

    const staticIn = mk('input');
    staticIn.type = 'file';
    staticIn.accept = 'image/*';
    staticIn.hidden = true;

    const animIn = mk('input');
    animIn.type = 'file';
    animIn.accept = 'image/gif,image/webp';
    animIn.hidden = true;

    const statusLine = mk('small', '', 'tt-ve-field-hint');

    const errBox = mk('div', null, 'tt-ve-upload-error');
    errBox.setAttribute('data-ve-upload-error', '1');
    errBox.setAttribute('role', 'alert');
    errBox.hidden = true;
    errBox.style.cssText = 'margin-top:.35rem;padding:.45rem .6rem;border-radius:8px;border:1px solid #FCA5A5;background:#FEF2F2;color:#B91C1C;font-size:.78rem;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.4rem;';
    const errMsg = mk('span', '', 'tt-ve-upload-error-text');
    errMsg.style.cssText = 'flex:1 1 180px;font-weight:600;word-break:break-word;';
    const retryBtn = btn('Thử tải ảnh lại', () => { retryLastUpload(); }, 'action soft tt-ve-upload-retry-btn');
    retryBtn.setAttribute('data-ve-upload-retry', '1');
    retryBtn.style.cssText = 'border-color:#DC2626;color:#B91C1C;background:#FFFFFF;font-weight:700;';
    errBox.append(errMsg, retryBtn);

    const clearUploadError = () => {
      errBox.hidden = true;
      errMsg.textContent = '';
    };

    const showUploadError = (message, failedAttempt = null) => {
      lastFailedAttempt = failedAttempt;
      const text = 'Lỗi tải ảnh: ' + String(message || 'Không thể tải ảnh lên kho R2/Drive.');
      errMsg.textContent = text;
      retryBtn.hidden = !failedAttempt;
      errBox.hidden = false;
      statusLine.textContent = '';
      onStatus?.(text);
    };

    inp.onchange = () => {
      const rawVal = inp.value.trim();
      if (/^data:image\//i.test(rawVal)) {
        inp.value = lastValidUrl;
        showUploadError('Không cho phép nhúng ảnh Base64 trực tiếp vào giao diện. Hãy tải ảnh lên máy chủ R2/Drive hoặc dán link HTTPS.', null);
        return;
      }
      clearUploadError();
      const u = normalizeMediaUrl(rawVal) || rawVal;
      lastValidUrl = u;
      inp.value = u;
      onUrl(u);
    };
    l.append(inp);

    const runStaticUpload = async ({ fileObj, cropRect = null, aspectRatio = defaultRatio } = {}) => {
      clearUploadError();
      statusLine.textContent = 'Đang nén WebP (< 280 KB) & tải lên…';
      try {
        const uploaded = await compressAndUploadMedia(fileObj, {
          preset,
          cropRect,
          aspectRatio,
          getAdminToken: ctx.getAdminToken,
          webhookUrl: ctx.webhookUrl || '',
          firestore: ctx.firestore || null,
          ...(typeof ctx.fetcher === 'function' ? { fetcher: ctx.fetcher } : {}),
          allowTinyInlineFallback: false
        });
        const finalUrl = String(uploaded?.url || '').trim();
        if (!finalUrl || /^data:image\//i.test(finalUrl)) {
          throw new Error('Máy chủ không trả về URL ảnh hợp lệ (từ chối nhúng Base64 vào giao diện).');
        }
        lastFailedAttempt = null;
        lastValidUrl = finalUrl;
        inp.value = finalUrl;
        statusLine.textContent = `Đã tải WebP (${Math.round((uploaded.byteSize || 0) / 1024)} KB)`;
        onStatus?.(statusLine.textContent);
        onUrl(finalUrl);
      } catch (err) {
        showUploadError(err?.message || 'Không tải được ảnh lên máy chủ R2/Drive.', {
          kind: 'static',
          file: fileObj,
          cropRect,
          aspectRatio
        });
        throw err;
      }
    };

    const runAnimUpload = async (fileObj) => {
      clearUploadError();
      try {
        const up = await uploadAnimatedMediaFile(fileObj, ctx, (m) => {
          statusLine.textContent = m;
          onStatus?.(m);
        });
        const finalUrl = String(up?.url || '').trim();
        if (!finalUrl || /^data:image\//i.test(finalUrl)) {
          throw new Error('Máy chủ không trả về URL ảnh động hợp lệ (từ chối nhúng Base64 vào giao diện).');
        }
        lastFailedAttempt = null;
        lastValidUrl = finalUrl;
        inp.value = finalUrl;
        onUrl(finalUrl);
      } catch (err) {
        showUploadError(err?.message || 'Không tải được ảnh động lên máy chủ R2/Drive.', {
          kind: 'anim',
          file: fileObj
        });
      }
    };

    const retryLastUpload = async () => {
      if (!lastFailedAttempt?.file) return;
      retryBtn.disabled = true;
      retryBtn.textContent = 'Đang thử lại…';
      try {
        if (lastFailedAttempt.kind === 'anim') {
          await runAnimUpload(lastFailedAttempt.file);
        } else {
          await runStaticUpload({
            fileObj: lastFailedAttempt.file,
            cropRect: lastFailedAttempt.cropRect || null,
            aspectRatio: lastFailedAttempt.aspectRatio ?? defaultRatio
          }).catch(() => {});
        }
      } finally {
        retryBtn.disabled = false;
        retryBtn.textContent = 'Thử tải ảnh lại';
      }
    };

    staticIn.onchange = () => {
      const f = staticIn.files?.[0];
      staticIn.value = '';
      if (!f) return;
      if (typeof openCropModal === 'function') {
        openCropModal(f, {
          defaultRatio,
          onConfirm: ({ cropRect = null, aspectRatio = defaultRatio } = {}) => runStaticUpload({ fileObj: f, cropRect, aspectRatio })
        });
      } else {
        runStaticUpload({ fileObj: f, cropRect: null, aspectRatio: defaultRatio }).catch(() => {});
      }
    };

    animIn.onchange = async () => {
      const f = animIn.files?.[0];
      animIn.value = '';
      if (!f) return;
      await runAnimUpload(f);
    };

    const row = mk('div', null, 'p4controls');
    row.style.marginTop = '.3rem';
    row.append(btn('Tải & Cắt WebP (< 280KB)', () => staticIn.click(), 'action soft'), staticIn);
    if (allowAnim) {
      row.append(btn('Tải GIF/WebP động (<= 1.5MB)', () => animIn.click(), 'action soft'), animIn);
    }
    box.append(l, row, statusLine, errBox);
    return box;
  };

  const switchBlockFormat = (nextType) => {
    if (!nextType || nextType === block.type) return;
    const fresh = createDefaultMediaBlock(nextType, {
      widthPct: block.widthPct || 100,
      aspectRatio: block.aspectRatio || ''
    });
    const preserved = {
      id: block.id,
      hidden: Boolean(block.hidden),
      widthPct: block.widthPct || fresh.widthPct,
      widthPx: block.widthPx ?? null,
      heightPx: block.heightPx ?? null,
      lockRatio: block.lockRatio !== false,
      anchorSlot: block.anchorSlot ? structuredClone(block.anchorSlot) : null,
      aspectRatio: block.aspectRatio || fresh.aspectRatio,
      badge: block.badge ?? fresh.badge,
      title: block.title ?? fresh.title,
      subtitle: block.subtitle ?? fresh.subtitle,
      ctaText: block.ctaText ?? fresh.ctaText,
      actionType: block.actionType ?? fresh.actionType,
      target: block.target ?? fresh.target,
      imageUrl: block.imageUrl || fresh.imageUrl,
      posterUrl: block.posterUrl || block.imageUrl || fresh.posterUrl,
      videoUrl: block.videoUrl || '',
      items: Array.isArray(block.items) && block.items.length ? block.items : fresh.items
    };
    for (const k of Object.keys(block)) delete block[k];
    Object.assign(block, fresh, preserved, { type: nextType });
    saveBlock(`Đã chuyển sang dạng: ${MEDIA_BLOCK_TEMPLATES.find((t) => t.type === nextType)?.name || nextType}`);
    renderBody();
  };

  const renderBody = () => {
    body.replaceChildren();
    const tplInfo = MEDIA_BLOCK_TEMPLATES.find((t) => t.type === block.type);
    titleEl.textContent = `Chỉnh sửa: ${tplInfo?.name || block.type}`;

    // 1. 8-Format Switcher Strip
    const typeRow = mk('div', null, 'tt-ve-fmt-strip');
    for (const tpl of MEDIA_BLOCK_TEMPLATES) {
      const b = btn(tpl.name, () => switchBlockFormat(tpl.type), `tt-ve-fmt-chip${tpl.type === block.type ? ' active' : ''}`);
      b.setAttribute('data-media-fmt', tpl.type);
      typeRow.append(b);
    }
    body.append(typeRow);

    // 2. Host Anchor/Zone & Free Slot Position (data-tt-slot before/after — Mục 8)
    const layoutGrid = mk('div', null, 'tt-ve-grid-2');
    const parsedSlotHost = parseSlotAnchorKey(hostId);
    if (Array.isArray(hostOptions) && hostOptions.length && typeof onMoveHost === 'function') {
      const lHost = mk('label', hostKind === 'anchor' ? 'Khe chèn cố định' : 'Vùng neo');
      const sHost = mk('select');
      if (parsedSlotHost) {
        const curOpt = mk('option', `Đang neo: ${parsedSlotHost.position === 'before' ? 'Trước' : 'Sau'} ${parsedSlotHost.scope}:${parsedSlotHost.slot}`);
        curOpt.value = hostId;
        sHost.append(curOpt);
      }
      for (const h of hostOptions) {
        const o = mk('option', h.label || h.id);
        o.value = h.id;
        sHost.append(o);
      }
      sHost.value = hostId;
      sHost.onchange = () => {
        if (sHost.value && sHost.value !== hostId) {
          hostId = sHost.value;
          block.anchorSlot = parseSlotAnchorKey(hostId);
          onMoveHost(sHost.value);
          renderBody();
        }
      };
      lHost.append(sHost);
      layoutGrid.append(lHost);
    }

    const lW = mk('label', 'Độ rộng trên Máy tính (Mobile tự 100%)');
    const sW = mk('select');
    for (const [v, lbl] of [['100', '100% (Toàn khung)'], ['75', '75% (Cân đối)'], ['50', '50% (Gọn nửa trang)']]) {
      const o = mk('option', lbl);
      o.value = v;
      sW.append(o);
    }
    sW.value = String([50, 75, 100].includes(Number(block.widthPct)) ? block.widthPct : 100);
    sW.onchange = () => { block.widthPct = Number(sW.value); saveBlock(); };
    lW.append(sW);
    layoutGrid.append(lW);

    if (!['media_slider', 'infinite_marquee'].includes(block.type)) {
      const lRatio = mk('label', 'Tỷ lệ khung hình');
      const sRatio = mk('select');
      for (const [v, lbl] of [
        ['21/9', '21:9 (Banner điện ảnh)'],
        ['16/9', '16:9 (Chuẩn ngang)'],
        ['16/10', '16:10 (Cân đối)'],
        ['4/3', '4:3 (Thẻ cổ điển)'],
        ['1/1', '1:1 (Vuông)'],
        ['9/16', '9:16 (Dọc / Shorts)'],
        ['auto', 'Tự động theo ảnh gốc']
      ]) {
        const o = mk('option', lbl);
        o.value = v;
        sRatio.append(o);
      }
      const curR = String(block.aspectRatio || '16/9').replace(':', '/');
      sRatio.value = curR;
      sRatio.onchange = () => { block.aspectRatio = sRatio.value; saveBlock(); };
      lRatio.append(sRatio);
      layoutGrid.append(lRatio);
    }
    body.append(layoutGrid);

    // 2b. Free Slot Placement (data-tt-slot + Chèn trước / Chèn sau, 0 drag required on Mobile — Mục 8)
    if (typeof onMoveHost === 'function') {
      const slotOpts = collectVisibleSlotOptions(doc);
      if (slotOpts.length > 0 || parsedSlotHost || typeof onPickSlotVisual === 'function') {
        const posBox = mk('div', null, 'tt-ve-pos-box');
        posBox.setAttribute('data-ve-media-pos-box', '1');
        posBox.append(mk('span', 'Điểm neo tự do theo phần tử (Chèn trước / Chèn sau)', 'tt-ve-li-sublabel'));
        const posRow = mk('div', null, 'tt-ve-pos-row');
        const selSlot = mk('select');
        selSlot.setAttribute('data-media-slot-select', '1');
        const emptyOpt = mk('option', '— Chọn phần tử trên trang để neo —');
        emptyOpt.value = '';
        selSlot.append(emptyOpt);
        const curPair = parsedSlotHost ? `${parsedSlotHost.scope}::${parsedSlotHost.slot}` : '';
        if (parsedSlotHost && !slotOpts.some((s) => s.pairKey === curPair)) {
          const curO = mk('option', `${parsedSlotHost.scope} · ${parsedSlotHost.slot}`);
          curO.value = curPair;
          selSlot.append(curO);
        }
        for (const so of slotOpts) {
          const o = mk('option', so.label);
          o.value = so.pairKey;
          selSlot.append(o);
        }
        selSlot.value = curPair;

        let chosenPos = parsedSlotHost?.position || 'after';
        const applySlotMove = (nextPos) => {
          chosenPos = nextPos === 'before' ? 'before' : 'after';
          const pair = selSlot.value;
          if (!pair) return;
          const [sc, sl] = pair.split('::');
          const nextKey = makeSlotAnchorKey(sc, sl, chosenPos);
          if (nextKey && nextKey !== hostId) {
            hostId = nextKey;
            block.anchorSlot = { scope: sc, slot: sl, position: chosenPos };
            onMoveHost(nextKey);
            renderBody();
          }
        };
        selSlot.onchange = () => {
          if (selSlot.value) applySlotMove(chosenPos);
        };

        const posBtns = mk('div', null, 'tt-ve-seg-row');
        const bBefore = btn('Chèn trước', () => applySlotMove('before'), `tt-ve-seg-btn${parsedSlotHost?.position === 'before' ? ' active' : ''}`);
        bBefore.setAttribute('data-media-slot-pos', 'before');
        const bAfter = btn('Chèn sau', () => applySlotMove('after'), `tt-ve-seg-btn${parsedSlotHost?.position === 'after' ? ' active' : ''}`);
        bAfter.setAttribute('data-media-slot-pos', 'after');
        posBtns.append(bBefore, bAfter);
        if (typeof onPickSlotVisual === 'function') {
          const bVis = btn('Chọn trực quan trên trang', () => {
            closeModal();
            onPickSlotVisual();
          }, 'tt-ve-seg-btn');
          bVis.setAttribute('data-media-slot-pick-visual', '1');
          posBtns.append(bVis);
        }
        posRow.append(selSlot, posBtns);
        posBox.append(posRow);
        body.append(posBox);
      }
    }

    // 2c. Custom Width / Height + Lock Aspect Ratio (default ON, auto max-width:100% mobile safe — Mục 8)
    const sizeBox = mk('div', null, 'tt-ve-size-box');
    sizeBox.setAttribute('data-ve-media-size-box', '1');
    const sizeHead = mk('div', null, 'tt-ve-inline-pop-head');
    sizeHead.append(mk('span', 'Kích thước khung (px · tự giới hạn 100% bề ngang Mobile)', 'tt-ve-li-sublabel'));
    const lockBtn = btn(
      block.lockRatio !== false ? 'Khóa tỷ lệ: Bật' : 'Khóa tỷ lệ: Tắt',
      () => {
        block.lockRatio = block.lockRatio === false;
        lockBtn.textContent = block.lockRatio !== false ? 'Khóa tỷ lệ: Bật' : 'Khóa tỷ lệ: Tắt';
        lockBtn.classList.toggle('active', block.lockRatio !== false);
        lockBtn.setAttribute('aria-pressed', String(block.lockRatio !== false));
        saveBlock(block.lockRatio !== false ? 'Đã bật khóa tỷ lệ khung' : 'Đã tắt khóa tỷ lệ khung');
      },
      `tt-ve-mini-clear tt-ve-lock-btn${block.lockRatio !== false ? ' active' : ''}`
    );
    lockBtn.setAttribute('data-media-size', 'lockRatio');
    lockBtn.setAttribute('aria-pressed', String(block.lockRatio !== false));
    const resetSizeBtn = btn('Tự động', () => {
      block.widthPx = null;
      block.heightPx = null;
      iWidthPx.value = '';
      iHeightPx.value = '';
      saveBlock('Đã đặt kích thước khung về tự động');
    }, 'tt-ve-mini-clear');
    resetSizeBtn.setAttribute('data-media-size', 'reset');
    const sizeHeadActs = mk('div', null, 'tt-ve-q1c-inline');
    sizeHeadActs.append(lockBtn, resetSizeBtn);
    sizeHead.append(sizeHeadActs);

    const sizeGrid = mk('div', null, 'tt-ve-grid-2');
    const lWpx = mk('label', 'Chiều rộng (px)');
    const iWidthPx = mk('input');
    iWidthPx.type = 'number';
    iWidthPx.min = '80';
    iWidthPx.max = '1600';
    iWidthPx.step = '10';
    iWidthPx.placeholder = 'Tự động theo %';
    iWidthPx.value = Number(block.widthPx) > 0 ? String(Math.round(Number(block.widthPx))) : '';
    iWidthPx.setAttribute('data-media-size', 'width');
    lWpx.append(iWidthPx);

    const lHpx = mk('label', 'Chiều cao (px)');
    const iHeightPx = mk('input');
    iHeightPx.type = 'number';
    iHeightPx.min = '60';
    iHeightPx.max = '1200';
    iHeightPx.step = '10';
    iHeightPx.placeholder = 'Tự động theo tỷ lệ';
    iHeightPx.value = Number(block.heightPx) > 0 ? String(Math.round(Number(block.heightPx))) : '';
    iHeightPx.setAttribute('data-media-size', 'height');
    lHpx.append(iHeightPx);

    const onDimChange = (changed) => {
      const nextRaw = changed === 'width' ? iWidthPx.value : iHeightPx.value;
      const res = computeLockedDimensions({
        changed,
        nextVal: nextRaw === '' ? null : Number(nextRaw),
        curWidth: block.widthPx,
        curHeight: block.heightPx,
        aspectRatio: block.aspectRatio || '16/9',
        lockRatio: block.lockRatio !== false
      });
      block.widthPx = res.widthPx;
      block.heightPx = res.heightPx;
      iWidthPx.value = res.widthPx ? String(res.widthPx) : '';
      iHeightPx.value = res.heightPx ? String(res.heightPx) : '';
      saveBlock('Đã cập nhật kích thước khung Media');
    };
    iWidthPx.onchange = () => onDimChange('width');
    iHeightPx.onchange = () => onDimChange('height');

    sizeGrid.append(lWpx, lHpx);
    sizeBox.append(sizeHead, sizeGrid);
    body.append(sizeBox);

    const mkTextInput = (lbl, key, ph = '', type = 'text') => {
      const l = mk('label', lbl);
      const inp = mk('input');
      inp.type = type;
      inp.value = block[key] ?? '';
      inp.placeholder = ph;
      inp.onchange = () => { block[key] = inp.value; saveBlock(); };
      l.append(inp);
      return l;
    };

    // 3. Type-specific controls
    if (block.type === 'static_image' || block.type === 'anim_image') {
      const isAnim = block.type === 'anim_image';
      body.append(
        makeUploadControl(
          isAnim ? 'Tệp Ảnh động (GIF / Animated WebP)' : 'Ảnh hiển thị chính (Desktop & chung)',
          block.imageUrl,
          {
            allowAnim: true,
            defaultRatio: 16 / 9,
            preset: 'block',
            onUrl: (u) => { block.imageUrl = u; saveBlock(); }
          }
        )
      );
      if (!isAnim) {
        body.append(
          makeUploadControl('Ảnh riêng cho Điện thoại (tùy chọn)', block.mobileImageUrl, {
            allowAnim: false,
            defaultRatio: 4 / 3,
            preset: 'block',
            onUrl: (u) => { block.mobileImageUrl = u; saveBlock(); }
          }),
          mkTextInput('Chú thích dưới ảnh (tùy chọn)', 'caption', 'Nhập chú thích ngắn…')
        );
      }
      body.append(
        mkTextInput('Nhãn góc trái (tùy chọn)', 'badge', 'VD: MỚI / HOT'),
        mkTextInput('Mô tả ảnh (Alt)', 'alt', 'Ảnh chương trình Times Travel'),
        buildActionPickerControl({
          doc,
          actionType: block.actionType || '',
          target: block.target || '',
          ctx,
          onChange: ({ actionType, target }) => {
            block.actionType = actionType;
            block.target = target;
            saveBlock();
          }
        })
      );
    } else if (block.type === 'promo_banner') {
      body.append(
        makeUploadControl('Ảnh nền hoặc GIF nền Banner', block.imageUrl, {
          allowAnim: true,
          defaultRatio: 21 / 9,
          preset: 'banner',
          onUrl: (u) => { block.imageUrl = u; saveBlock(); }
        }),
        mkTextInput('Nhãn nổi bật', 'badge', 'CHIẾN DỊCH MỚI'),
        mkTextInput('Tiêu đề Banner', 'title', 'Nhập tiêu đề chiến dịch…'),
        mkTextInput('Mô tả ngắn', 'subtitle', 'Nhập dòng mô tả…')
      );
      const row2 = mk('div', null, 'tt-ve-grid-2');
      const lAlign = mk('label', 'Căn lề chữ');
      const sAlign = mk('select');
      for (const [v, lbl] of [['left', 'Căn trái'], ['center', 'Căn giữa']]) {
        const o = mk('option', lbl); o.value = v; sAlign.append(o);
      }
      sAlign.value = block.align || 'left';
      sAlign.onchange = () => { block.align = sAlign.value; saveBlock(); };
      lAlign.append(sAlign);
      row2.append(lAlign, mkTextInput('Tự ẩn sau ngày (tùy chọn)', 'expiresAt', '', 'date'));
      body.append(
        row2,
        mkTextInput('Chữ trên nút CTA', 'ctaText', 'Xem ngay'),
        buildActionPickerControl({
          doc,
          actionType: block.actionType || 'tab',
          target: block.target || 'hotels',
          ctx,
          onChange: ({ actionType, target }) => {
            block.actionType = actionType;
            block.target = target;
            saveBlock();
          }
        })
      );
    } else if (block.type === 'ambient_video' || block.type === 'embed_video' || block.type === 'video_slider_combo') {
      const lVid = mk('label', block.type === 'embed_video'
        ? 'Link Video (YouTube, Shorts, Vimeo, Google Drive, hoặc .mp4/.webm)'
        : 'Link Video nền trực tiếp (.mp4 / .webm lặp mượt không tiếng)');
      const iVid = mk('input');
      iVid.type = 'url';
      iVid.value = block.videoUrl || '';
      iVid.placeholder = block.type === 'embed_video'
        ? 'https://www.youtube.com/watch?v=... hoặc link Google Drive / .mp4'
        : 'https://.../video.mp4 (hoặc dán YouTube/Drive để chuyển sang khung nhúng)';
      lVid.append(iVid);

      const probeBox = mk('div', null, 'tt-ve-video-probe');
      const upgradeBox = mk('div', null, 'tt-ve-video-upgrade');
      upgradeBox.hidden = true;

      const runProbe = async (rawUrl) => {
        const mySeq = ++probeSeq;
        const clean = String(rawUrl || '').trim();
        upgradeBox.hidden = true;
        upgradeBox.replaceChildren();
        if (!clean) {
          probeBox.className = 'tt-ve-video-probe';
          probeBox.textContent = 'Chưa nhập link video — trang sẽ hiển thị Ảnh bìa dự phòng bên dưới.';
          return;
        }
        const parsed = parseVideoEmbedInfo(clean);
        if ((block.type === 'ambient_video' || block.type === 'video_slider_combo') && ['youtube', 'youtube_shorts', 'vimeo', 'gdrive_preview'].includes(parsed.kind)) {
          upgradeBox.hidden = false;
          upgradeBox.append(
            mk('span', 'Nguồn YouTube / Vimeo / Google Drive phát mượt nhất ở chế độ Video Nhúng Lite-Facade.'),
            btn('Chuyển sang Video Nhúng (1 chạm)', () => {
              if (parsed.thumbUrl && !block.posterUrl) block.posterUrl = parsed.thumbUrl;
              block.aspectRatio = parsed.aspectRatio || '16/9';
              switchBlockFormat('embed_video');
            }, 'action p4primary')
          );
        }
        probeBox.className = 'tt-ve-video-probe';
        probeBox.textContent = 'Đang kiểm tra nguồn video…';
        const res = await probeVideoSource(clean, { timeoutMs: 3200, doc });
        if (mySeq !== probeSeq) return;
        const isGood = res.ok && (block.type === 'embed_video' || res.mode === 'direct');
        probeBox.className = `tt-ve-video-probe ${isGood ? 'ok' : 'warn'}`;
        probeBox.textContent = res.reason || (res.ok ? 'Nguồn video sẵn sàng.' : 'Nguồn video cần ảnh bìa dự phòng.');
        if (res.thumbUrl && !block.posterUrl) {
          block.posterUrl = res.thumbUrl;
        }
      };

      let debTimer = null;
      iVid.oninput = () => {
        block.videoUrl = iVid.value.trim();
        clearTimeout(debTimer);
        debTimer = setTimeout(() => {
          saveBlock('Đã cập nhật nguồn Video');
          runProbe(block.videoUrl);
        }, 320);
      };
      body.append(lVid, probeBox, upgradeBox);
      runProbe(block.videoUrl);

      body.append(
        makeUploadControl('Ảnh bìa dự phòng (Poster — hiện tức thì khi mạng yếu / Tiết kiệm dữ liệu)', block.posterUrl, {
          allowAnim: false,
          defaultRatio: 16 / 9,
          preset: 'banner',
          onUrl: (u) => { block.posterUrl = u; saveBlock(); }
        })
      );

      if (block.type === 'embed_video') {
        body.append(mkTextInput('Tiêu đề hiển thị trên khung Video', 'title', 'Video giới thiệu sản phẩm'));
      } else {
        body.append(
          mkTextInput('Nhãn góc', 'badge', 'TRẢI NGHIỆM'),
          mkTextInput('Tiêu đề nổi trên Video', 'title', 'Khám phá hành trình mới'),
          mkTextInput('Mô tả ngắn', 'subtitle', 'Mô tả ngắn gọn…'),
          mkTextInput('Chữ nút CTA (để trống nếu ẩn nút)', 'ctaText', 'Khám phá ngay'),
          buildActionPickerControl({
            doc,
            actionType: block.actionType || '',
            target: block.target || '',
            ctx,
            onChange: ({ actionType, target }) => {
              block.actionType = actionType;
              block.target = target;
              saveBlock();
            }
          })
        );
      }

      if (block.type === 'video_slider_combo') {
        const lOv = mk('label', `Độ lồng tầng Slider lên Video (${block.overlapPx ?? -18}px)`);
        const rOv = mk('input');
        rOv.type = 'range';
        rOv.min = '-36';
        rOv.max = '24';
        rOv.step = '2';
        rOv.value = String(block.overlapPx ?? -18);
        rOv.onchange = () => {
          block.overlapPx = Number(rOv.value);
          lOv.firstChild.nodeValue = `Độ lồng tầng Slider lên Video (${block.overlapPx}px)`;
          saveBlock();
        };
        lOv.append(rOv);
        body.append(lOv);
      }
    }

    // 4. Child Slide / Marquee Cards Manager
    if (['media_slider', 'infinite_marquee', 'video_slider_combo'].includes(block.type)) {
      if (block.type === 'media_slider') {
        body.append(mkTextInput('Tiêu đề dải Slider', 'title', 'Điểm đến & Dịch vụ nổi bật'));
      }
      const cfgGrid = mk('div', null, 'tt-ve-grid-2');
      if (block.type === 'infinite_marquee') {
        const lSpd = mk('label', `Chu kỳ trôi 1 vòng (${block.speedSec || 26} giây)`);
        const rSpd = mk('input');
        rSpd.type = 'range';
        rSpd.min = '10';
        rSpd.max = '80';
        rSpd.step = '2';
        rSpd.value = String(block.speedSec || 26);
        rSpd.onchange = () => {
          block.speedSec = Number(rSpd.value);
          lSpd.firstChild.nodeValue = `Chu kỳ trôi 1 vòng (${block.speedSec} giây)`;
          saveBlock();
        };
        lSpd.append(rSpd);
        cfgGrid.append(lSpd);
      } else {
        const lCols = mk('label', 'Số cột trên Máy tính');
        const sCols = mk('select');
        for (const [v, lbl] of [['2', '2 thẻ / khung'], ['3', '3 thẻ / khung'], ['4', '4 thẻ / khung']]) {
          const o = mk('option', lbl); o.value = v; sCols.append(o);
        }
        sCols.value = String(block.columns || 3);
        sCols.onchange = () => { block.columns = Number(sCols.value); saveBlock(); };
        lCols.append(sCols);

        const lAuto = mk('label', 'Tự động trượt');
        const sAuto = mk('select');
        for (const [v, lbl] of [['0', 'Tắt (chỉ vuốt tay)'], ['3500', '3.5 giây'], ['4500', '4.5 giây'], ['6000', '6 giây']]) {
          const o = mk('option', lbl); o.value = v; sAuto.append(o);
        }
        sAuto.value = String(block.autoplayMs ?? 4500);
        sAuto.onchange = () => { block.autoplayMs = Number(sAuto.value); saveBlock(); };
        lAuto.append(sAuto);
        cfgGrid.append(lCols, lAuto);
      }
      body.append(cfgGrid);

      block.items = Array.isArray(block.items) ? block.items : [];
      const itemsWrap = mk('div', null, 'tt-ve-slide-items-wrap');
      const itemsHeader = mk('div', null, 'p4controls');
      itemsHeader.append(
        mk('strong', `Danh sách thẻ ảnh / GIF (${block.items.length}/20)`),
        btn('+ Thêm thẻ mới', () => {
          if (block.items.length >= 20) return;
          block.items.push({
            id: 'sl_' + Date.now().toString(36),
            badge: 'NỔI BẬT',
            title: 'Điểm đến mới',
            subtitle: 'Bấm để xem chi tiết',
            imageUrl: FALLBACK_BANNER_IMAGES.island,
            actionType: 'tab',
            target: 'tickets'
          });
          saveBlock('Đã thêm thẻ mới vào Slider');
          drawItems();
        }, 'action p4primary')
      );

      const listBox = mk('div', null, 'tt-ve-card-list');
      const drawItems = () => {
        listBox.replaceChildren();
        itemsHeader.firstChild.textContent = `Danh sách thẻ ảnh / GIF (${block.items.length}/20)`;
        block.items.forEach((item, idx) => {
          const card = mk('div', null, 'p4block tt-ve-slide-item-ed');
          const topBar = mk('div', null, 'p4controls');
          topBar.append(mk('strong', `Thẻ #${idx + 1}`));
          if (idx > 0) {
            topBar.append(btn('↑', () => {
              [block.items[idx - 1], block.items[idx]] = [item, block.items[idx - 1]];
              saveBlock();
              drawItems();
            }, 'action soft'));
          }
          if (idx < block.items.length - 1) {
            topBar.append(btn('↓', () => {
              [block.items[idx + 1], block.items[idx]] = [item, block.items[idx + 1]];
              saveBlock();
              drawItems();
            }, 'action soft'));
          }
          topBar.append(btn('Xóa', () => {
            block.items.splice(idx, 1);
            saveBlock('Đã xóa 1 thẻ trong Slider');
            drawItems();
          }, 'action soft'));

          const mkItemIn = (lbl, k, ph = '') => {
            const l = mk('label', lbl);
            const inp = mk('input');
            inp.type = 'text';
            inp.value = item[k] || '';
            inp.placeholder = ph;
            inp.onchange = () => { item[k] = inp.value; saveBlock(); };
            l.append(inp);
            return l;
          };

          card.append(
            topBar,
            makeUploadControl('Ảnh tĩnh hoặc GIF của thẻ', item.imageUrl, {
              allowAnim: true,
              defaultRatio: 16 / 10,
              preset: 'block',
              onUrl: (u) => { item.imageUrl = u; saveBlock(); }
            }),
            mkItemIn('Nhãn góc', 'badge', 'VD: HOT'),
            mkItemIn('Tiêu đề thẻ', 'title', 'Nhập tên điểm đến / dịch vụ'),
            mkItemIn('Mô tả ngắn', 'subtitle', 'Nhập dòng phụ…'),
            buildActionPickerControl({
              doc,
              actionType: item.actionType || '',
              target: item.target || '',
              ctx,
              onChange: ({ actionType, target }) => {
                item.actionType = actionType;
                item.target = target;
                saveBlock();
              }
            })
          );
          listBox.append(card);
        });
      };

      drawItems();
      itemsWrap.append(itemsHeader, listBox);
      body.append(itemsWrap);
    }
  };

  renderBody();
  doc.body.appendChild(backdrop);

  return {
    el: backdrop,
    close: closeModal,
    refresh: renderBody
  };
}
