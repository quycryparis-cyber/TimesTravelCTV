/* TimesTravelCTV v6.5 | Draggable Floating Left Toolbox (#tt-ve-toolbox)
 * - Default dock: left: 16px; top: 68px; free drag via grip bar with viewport clamping & localStorage persistence.
 * - Minimal wording: crisp inline 16x16 SVG icons + 1-2 word labels (Zero Emoji).
 * - Mode tools: Chọn (1-Click Layer) | Vẽ khung (MARQUEE_MODE) | Chép kiểu (Format Painter)
 * - Quick insert into nearest visible anchor: + Ảnh/GIF | + Video | + Slider | + Banner
 * - Quick control: Tạm tắt (switches to PAUSED_BROWSE while keeping 50-step Undo & draft)
 * - Responsive (< 640px or body.tt-ve-preview-mobile): auto-transforms into horizontal bottom pill bar.
 */

export const TOOLBOX_POS_KEY = 'tt_ve_toolbox_pos_v65';

const SVG_ICONS = Object.freeze({
  grip: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/></svg>',
  select: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 4 7.07 17 2.51-7.39L21 11.07z"/><path d="m13.5 13.5 6 6"/></svg>',
  marquee: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V6a2 2 0 0 1 2-2h2"/><path d="M4 16v2a2 2 0 0 0 2 2h2"/><path d="M16 4h2a2 2 0 0 1 2 2v2"/><path d="M16 20h2a2 2 0 0 0 2-2v-2"/><line x1="12" y1="9" x2="12" y2="15"/><line x1="9" y1="12" x2="15" y2="12"/></svg>',
  painter: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="14" height="6" rx="2"/><path d="M17 6h2a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-7v3"/><rect x="10" y="16" width="4" height="5" rx="1"/></svg>',
  image: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>',
  video: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="14" height="14" rx="2"/><path d="m16 10 6-3v10l-6-3z"/></svg>',
  slider: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="12" height="16" rx="2"/><path d="M2 7v10"/><path d="M22 7v10"/></svg>',
  banner: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h6"/><path d="M7 13h10"/></svg>',
  pause: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
  resume: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  collapse: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>',
  expand: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>'
});

function readSavedPos() {
  try {
    const raw = globalThis.localStorage?.getItem(TOOLBOX_POS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Number.isFinite(parsed?.left) && Number.isFinite(parsed?.top)) {
      return { left: Number(parsed.left), top: Number(parsed.top) };
    }
  } catch (_) {}
  return null;
}

function writeSavedPos(left, top) {
  try {
    globalThis.localStorage?.setItem(TOOLBOX_POS_KEY, JSON.stringify({ left: Math.round(left), top: Math.round(top) }));
  } catch (_) {}
}

export function mountFloatingToolbox({
  doc = globalThis.document,
  win = globalThis.window,
  activeTool = 'select',
  editMode = true,
  painterArmed = false,
  onSelectTool = null,
  onQuickInsert = null,
  onTogglePause = null,
  initialCollapsed = undefined
} = {}) {
  const mk = (tag, cls) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    return n;
  };

  const isNarrowScreen = () => Number(win?.innerWidth || 1280) <= 768 || Boolean(doc.body?.classList?.contains('tt-ve-preview-mobile'));
  let isCollapsed = initialCollapsed !== undefined ? Boolean(initialCollapsed) : isNarrowScreen();
  let userToggledCollapse = initialCollapsed !== undefined;

  const box = mk('aside', 'tt-ve-toolbox');
  box.id = 'tt-ve-toolbox';
  box.setAttribute('data-tt-ve-chrome', '1');
  box.setAttribute('role', 'toolbar');
  box.setAttribute('aria-label', 'Công cụ sửa nhanh');

  // Header row: Grip handle + Collapse/Expand Pill Toggle
  const topRow = mk('div', 'tt-ve-tb-head');
  const grip = mk('div', 'tt-ve-tb-grip');
  grip.title = 'Kéo để di chuyển hộp công cụ';
  const gripIcon = mk('span', 'tt-ve-tb-ico');
  gripIcon.innerHTML = SVG_ICONS.grip;
  const gripTxt = mk('span', 'tt-ve-tb-grip-lbl');
  gripTxt.textContent = 'Công cụ';
  grip.append(gripIcon, gripTxt);

  const btnToggleCollapse = mk('button', 'tt-ve-tb-collapse-btn');
  btnToggleCollapse.type = 'button';
  btnToggleCollapse.setAttribute('data-ve-action', 'toggle-toolbox-collapse');
  const colIco = mk('span', 'tt-ve-tb-ico');
  const colLbl = mk('span', 'tt-ve-tb-collapse-lbl');
  btnToggleCollapse.append(colIco, colLbl);
  topRow.append(grip, btnToggleCollapse);

  const makeToolBtn = ({ icon, label, attrName, attrVal, title, onClick, extraCls = '' }) => {
    const b = mk('button', `tt-ve-tb-btn${extraCls ? ' ' + extraCls : ''}`);
    b.type = 'button';
    if (attrName) b.setAttribute(attrName, attrVal);
    if (title) b.title = title;
    const ic = mk('span', 'tt-ve-tb-ico');
    ic.innerHTML = icon;
    const lb = mk('span', 'tt-ve-tb-lbl');
    lb.textContent = label;
    b.append(ic, lb);
    b.onclick = (ev) => {
      ev.stopPropagation();
      onClick?.(ev);
    };
    return { btn: b, ic, lb };
  };

  // Section 1: Mode tools
  const secModes = mk('div', 'tt-ve-tb-sec');
  const btnSelect = makeToolBtn({
    icon: SVG_ICONS.select,
    label: 'Chọn',
    attrName: 'data-ve-tool',
    attrVal: 'select',
    title: 'Chọn nút, chữ, ảnh 1 chạm để sửa ngay',
    onClick: () => onSelectTool?.('select')
  });
  const btnMarquee = makeToolBtn({
    icon: SVG_ICONS.marquee,
    label: 'Vẽ khung',
    attrName: 'data-ve-tool',
    attrVal: 'marquee',
    title: 'Kéo vẽ khung nét đứt để chèn Ảnh / Video / Slider (hoặc giữ Alt + kéo chuột)',
    onClick: () => onSelectTool?.('marquee')
  });
  const btnPainter = makeToolBtn({
    icon: SVG_ICONS.painter,
    label: 'Chép kiểu',
    attrName: 'data-ve-tool',
    attrVal: 'painter',
    title: 'Sao chép màu, font, bo góc từ mục đang chọn sang mục khác',
    onClick: () => onSelectTool?.('painter')
  });
  secModes.append(btnSelect.btn, btnMarquee.btn, btnPainter.btn);

  const sep1 = mk('div', 'tt-ve-tb-sep');

  // Section 2: Quick media inserts into nearest anchor
  const secInsert = mk('div', 'tt-ve-tb-sec');
  const btnQImg = makeToolBtn({
    icon: SVG_ICONS.image,
    label: '+ Ảnh/GIF',
    attrName: 'data-ve-quick',
    attrVal: 'static_image',
    title: 'Chèn nhanh Ảnh WebP hoặc Ảnh động GIF vào khe gần nhất',
    onClick: () => onQuickInsert?.('static_image')
  });
  const btnQVid = makeToolBtn({
    icon: SVG_ICONS.video,
    label: '+ Video',
    attrName: 'data-ve-quick',
    attrVal: 'ambient_video',
    title: 'Chèn nhanh Video nền động hoặc YouTube/Drive vào khe gần nhất',
    onClick: () => onQuickInsert?.('ambient_video')
  });
  const btnQSlider = makeToolBtn({
    icon: SVG_ICONS.slider,
    label: '+ Slider',
    attrName: 'data-ve-quick',
    attrVal: 'media_slider',
    title: 'Chèn nhanh Slider ảnh trượt ngang vào khe gần nhất',
    onClick: () => onQuickInsert?.('media_slider')
  });
  const btnQBanner = makeToolBtn({
    icon: SVG_ICONS.banner,
    label: '+ Banner',
    attrName: 'data-ve-quick',
    attrVal: 'promo_banner',
    title: 'Chèn nhanh Banner đồ họa đa lớp vào khe gần nhất',
    onClick: () => onQuickInsert?.('promo_banner')
  });
  secInsert.append(btnQImg.btn, btnQVid.btn, btnQSlider.btn, btnQBanner.btn);

  const sep2 = mk('div', 'tt-ve-tb-sep');

  // Section 3: Quick Pause / Browse toggle
  const secCtrl = mk('div', 'tt-ve-tb-sec');
  const btnPause = makeToolBtn({
    icon: SVG_ICONS.pause,
    label: 'Tạm tắt',
    attrName: 'data-ve-action',
    attrVal: 'pause',
    title: 'Tạm tắt bắt chuột để chuyển tab / xem thử (giữ nguyên bản nháp & Hoàn tác)',
    onClick: () => onTogglePause?.(),
    extraCls: 'tt-ve-tb-pause'
  });
  secCtrl.append(btnPause.btn);

  const collapsibleBody = mk('div', 'tt-ve-tb-collapsible');
  collapsibleBody.append(secModes, sep1, secInsert, sep2, secCtrl);
  box.append(topRow, collapsibleBody);

  const syncCollapseUi = () => {
    box.classList.toggle('is-collapsed', isCollapsed);
    btnToggleCollapse.setAttribute('aria-expanded', String(!isCollapsed));
    btnToggleCollapse.title = isCollapsed ? 'Mở rộng hộp công cụ sửa nhanh' : 'Thu gọn hộp công cụ thành viên thuốc';
    colIco.innerHTML = isCollapsed ? SVG_ICONS.expand : SVG_ICONS.collapse;
    colLbl.textContent = isCollapsed ? 'Công cụ' : 'Thu gọn';
  };

  btnToggleCollapse.onclick = (ev) => {
    ev.stopPropagation();
    userToggledCollapse = true;
    isCollapsed = !isCollapsed;
    syncCollapseUi();
    applyPos(false);
  };

  // Position & Viewport Clamping
  const saved = readSavedPos();
  let curLeft = saved ? saved.left : 16;
  let curTop = saved ? saved.top : 68;

  const isCompactBottomMode = () => {
    const vw = Number(win?.innerWidth || 1280);
    return vw < 640 || Boolean(doc.body?.classList?.contains('tt-ve-preview-mobile'));
  };

  const applyPos = (save = false) => {
    if (isCompactBottomMode()) {
      box.classList.add('is-bottom-pill');
      box.style.left = '';
      box.style.top = '';
      return;
    }
    box.classList.remove('is-bottom-pill');
    const vw = Math.max(320, Number(win?.innerWidth || 1280));
    const vh = Math.max(240, Number(win?.innerHeight || 800));
    const rect = box.getBoundingClientRect?.() || { width: 96, height: 340 };
    const bw = Math.max(76, Number(rect.width) || 96);
    const bh = Math.max(120, Number(rect.height) || 340);
    curLeft = Math.max(8, Math.min(vw - bw - 8, curLeft));
    curTop = Math.max(54, Math.min(vh - Math.min(bh, vh - 62) - 8, curTop));
    box.style.left = `${Math.round(curLeft)}px`;
    box.style.top = `${Math.round(curTop)}px`;
    if (save) writeSavedPos(curLeft, curTop);
  };

  // Pointer drag on grip
  let dragState = null;
  const onPointerDown = (ev) => {
    if (isCompactBottomMode()) return;
    if (ev.button !== undefined && ev.button !== 0) return;
    ev.preventDefault();
    dragState = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      origLeft: curLeft,
      origTop: curTop
    };
    box.classList.add('is-dragging');
    try { grip.setPointerCapture?.(ev.pointerId); } catch (_) {}
  };
  const onPointerMove = (ev) => {
    if (!dragState) return;
    curLeft = dragState.origLeft + (ev.clientX - dragState.startX);
    curTop = dragState.origTop + (ev.clientY - dragState.startY);
    applyPos(false);
  };
  const onPointerUp = (ev) => {
    if (!dragState) return;
    try { grip.releasePointerCapture?.(dragState.pointerId ?? ev.pointerId); } catch (_) {}
    dragState = null;
    box.classList.remove('is-dragging');
    applyPos(true);
  };

  grip.addEventListener('pointerdown', onPointerDown);
  grip.addEventListener('pointermove', onPointerMove);
  grip.addEventListener('pointerup', onPointerUp);
  grip.addEventListener('pointercancel', onPointerUp);

  const onResize = () => {
    if (!userToggledCollapse && isNarrowScreen() && !isCollapsed) {
      isCollapsed = true;
      syncCollapseUi();
    }
    applyPos(false);
  };
  win?.addEventListener?.('resize', onResize);

  const syncState = (next = {}) => {
    if (next.collapsed !== undefined) {
      isCollapsed = Boolean(next.collapsed);
      userToggledCollapse = true;
    }
    syncCollapseUi();
    const tool = next.activeTool ?? activeTool;
    const editing = next.editMode ?? editMode;
    const armed = Boolean(next.painterArmed ?? painterArmed);
    activeTool = tool;
    editMode = editing;
    painterArmed = armed;

    box.classList.toggle('is-paused', !editing);
    btnSelect.btn.classList.toggle('active', editing && tool === 'select' && !armed);
    btnMarquee.btn.classList.toggle('active', editing && tool === 'marquee');
    btnPainter.btn.classList.toggle('active', editing && (tool === 'painter' || armed));

    for (const b of [btnSelect.btn, btnMarquee.btn, btnPainter.btn, btnQImg.btn, btnQVid.btn, btnQSlider.btn, btnQBanner.btn]) {
      b.disabled = !editing;
    }

    if (editing) {
      btnPause.ic.innerHTML = SVG_ICONS.pause;
      btnPause.lb.textContent = 'Tạm tắt';
      btnPause.btn.classList.remove('active');
    } else {
      btnPause.ic.innerHTML = SVG_ICONS.resume;
      btnPause.lb.textContent = 'Sửa tiếp';
      btnPause.btn.classList.add('active');
    }
    applyPos(false);
  };

  doc.body.appendChild(box);
  syncState({ activeTool, editMode, painterArmed });

  return {
    el: box,
    syncState,
    isCollapsed: () => isCollapsed,
    setCollapsed: (nextBool) => {
      userToggledCollapse = true;
      isCollapsed = Boolean(nextBool);
      syncCollapseUi();
      applyPos(false);
    },
    toggleCollapse: () => {
      userToggledCollapse = true;
      isCollapsed = !isCollapsed;
      syncCollapseUi();
      applyPos(false);
      return isCollapsed;
    },
    clampToViewport: () => applyPos(false),
    destroy() {
      win?.removeEventListener?.('resize', onResize);
      box.remove();
    }
  };
}
