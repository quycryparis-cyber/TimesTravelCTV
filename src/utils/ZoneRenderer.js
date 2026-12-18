/* TimesTravelCTV v6.2 | 7-Zone Safe Block Renderer (data-tt-zone) + 7 Responsive Templates + XSS Sanitizer.
 * Keeps CTV bundle lightweight (<7 KB); VisualEditor mounts into these exact zone hosts on demand.
 */
import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import { FALLBACK_BANNER_IMAGES } from '../views/HomeBannerGrid.js';
import { MEDIA_TYPE_SET, createDefaultMediaBlock, renderMediaBlockElement, preDisposeMediaInPane } from './MediaZoneRuntime.js';

export const VISUAL_ZONES = Object.freeze([
  { id: 'home_top', label: 'Đầu Trang chủ', page: 'home', desc: 'Thông báo sự kiện, lịch nghỉ lễ hoặc banner chiến dịch trên cùng' },
  { id: 'home_after_hero', label: 'Ngay dưới Hero Slider', page: 'home', desc: 'Chèn khối nổi bật dưới thanh ảnh trượt đầu trang' },
  { id: 'home_after_banners', label: 'Ngay dưới 6 Banner Hybrid', page: 'home', desc: 'Chèn nút hành động hoặc lưới thẻ dịch vụ dưới 6 banner' },
  { id: 'home_bottom', label: 'Cuối Trang chủ', page: 'home', desc: 'Ghi chú, hướng dẫn CTV trước chân trang' },
  { id: 'hotel_top', label: 'Đầu trang Chi tiết KS', page: 'hotel', desc: 'Dải thông báo chung hiện đầu mọi bảng giá khách sạn' },
  { id: 'hotel_after_tables', label: 'Sau Bảng giá KS', page: 'hotel', desc: 'Lưu ý quy trình giữ phòng / chính sách chung cho CTV' },
  { id: 'footer_top', label: 'Ngay trên Chân trang công ty', page: 'global', desc: 'Thanh nút liên hệ hoặc thông điệp thương hiệu cuối trang' }
]);

export const BLOCK_TEMPLATES = Object.freeze([
  { type: 'rich_text', name: 'Khối Chữ & Thông báo', desc: 'Soạn tiêu đề, đoạn chữ, danh sách, link sạch rác Word/Zalo' },
  { type: 'image', name: 'Khối Ảnh / Poster', desc: 'Tải & cắt ảnh tỉ lệ chuẩn 16:10, 4:3, 1:1, nén WebP < 280 KB' },
  { type: 'banner', name: 'Khối Banner Ưu đãi', desc: 'Ảnh nền + Tiêu đề + Mô tả + Nút bấm dẫn thẳng tới khách sạn' },
  { type: 'cta_bar', name: 'Khối Thanh Nút bấm', desc: '1–3 nút lớn: Gọi Hotline, Chat Zalo, Mở bảng giá KS hoặc Tab' },
  { type: 'card_grid', name: 'Khối Lưới Thẻ nổi bật', desc: '2–3 thẻ ảnh ngang trên máy tính, tự xếp gọn trên điện thoại' },
  { type: 'callout', name: 'Khối Hộp Lưu ý', desc: 'Hộp nhấn màu Xanh / Đồng / Vàng / Đỏ Stop Sales nổi bật' },
  { type: 'divider', name: 'Phân cách / Khoảng trống', desc: 'Đường kẻ tinh tế có chữ giữa hoặc khoảng thở giữa các mục' }
]);

const SAFE_URL_RE = /^(?:https?:\/\/|tel:|mailto:|#|\/|\.\/)/i;

export function safeHref(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^(?:javascript|vbscript|data):/i.test(s)) return '';
  return SAFE_URL_RE.test(s) ? s : '';
}

/**
 * Dual-layer XSS sanitizer: uses DOMPurify when available, plus strict deterministic regex/DOM fallback
 * so untrusted HTML (<script>, onerror=, javascript:) is NEVER injected even before DOMPurify loads.
 */
export function sanitizeZoneHtml(rawHtml, domPurify = null) {
  const input = String(rawHtml || '');
  if (!input.trim()) return '';
  const pur = domPurify || globalThis.DOMPurify || null;
  if (pur && typeof pur.sanitize === 'function') {
    return pur.sanitize(input, {
      ALLOWED_TAGS: ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'a', 'span', 'blockquote', 'div'],
      ALLOWED_ATTR: ['href', 'target', 'rel', 'class', 'style'],
      ALLOW_DATA_ATTR: false,
      FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'svg', 'math'],
      FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'srcdoc']
    });
  }
  // Strict zero-dependency fallback sanitizer
  let s = input
    .replace(/<(script|style|iframe|object|embed|svg|math|form)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|svg|math|form|input|meta|link)[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript|data):[^"']*\2/gi, '$1="#"')
    .replace(/(href|src)\s*=\s*(?:javascript|vbscript|data):[^\s>]+/gi, '$1="#"');
  // Strip any tags not in allowlist
  const allowed = new Set(['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'a', 'span', 'blockquote', 'div']);
  s = s.replace(/<\/?([a-z0-9]+)(\s[^>]*)?>/gi, (m, tag, attrs = '') => {
    const t = String(tag).toLowerCase();
    if (!allowed.has(t)) return '';
    if (m.startsWith('</')) return `</${t}>`;
    if (t === 'a') {
      const hm = attrs.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const href = safeHref(hm?.[1] || hm?.[2] || '');
      return href ? `<a href="${href.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer">` : '<a>';
    }
    if (t === 'span' || t === 'p' || t === 'div' || t === 'h2' || t === 'h3' || t === 'h4') {
      const sm = attrs.match(/style\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const rawStyle = sm?.[1] || sm?.[2] || '';
      const safeCss = rawStyle
        .split(';')
        .map((x) => x.trim())
        .filter((x) => /^(?:color\s*:\s*#[0-9a-f]{3,6}|text-align\s*:\s*(?:left|center|right))$/i.test(x))
        .join(';');
      return safeCss ? `<${t} style="${safeCss}">` : `<${t}>`;
    }
    return `<${t}>`;
  });
  return s;
}

export function createDefaultBlock(type = 'rich_text', extraOpts = {}) {
  if (MEDIA_TYPE_SET.has(type)) {
    return createDefaultMediaBlock(type, extraOpts);
  }
  const id = 'blk_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  switch (type) {
    case 'image':
      return {
        id, type: 'image', hidden: false,
        imageUrl: FALLBACK_BANNER_IMAGES.luxury,
        caption: 'Ảnh giới thiệu chương trình ưu đãi Times Travel',
        aspectRatio: '16/10',
        rounded: true,
        hotelId: '',
        linkUrl: ''
      };
    case 'banner':
      return {
        id, type: 'banner', hidden: false,
        badge: 'ƯU ĐÃI MỚI',
        title: 'Chương trình khuyến mãi nổi bật cho CTV',
        subtitle: 'Áp dụng đặt phòng nhanh, giữ quỹ trực tiếp cùng Sales Times Travel.',
        ctaText: 'Xem bảng giá',
        ctaActionType: 'hotel',
        hotelId: '',
        targetTab: 'hotels',
        linkUrl: '',
        imageUrl: FALLBACK_BANNER_IMAGES.island,
        overlayDarkness: 0.48
      };
    case 'cta_bar':
      return {
        id, type: 'cta_bar', hidden: false,
        align: 'left',
        buttons: [
          { label: 'Chat Zalo Sales', style: 'primary', actionType: 'url', value: 'https://zalo.me/g/hhqzzj354' },
          { label: 'Gọi Hotline 0969.024.222', style: 'soft', actionType: 'phone', value: '0969024222' }
        ]
      };
    case 'card_grid':
      return {
        id, type: 'card_grid', hidden: false,
        title: 'Gợi ý nổi bật cho CTV',
        columns: 2,
        cards: [
          { badge: 'BIỂN ĐẢO', title: 'Combo Phú Quốc / Nha Trang', subtitle: 'Quỹ phòng đẹp, hỗ trợ chốt đơn nhanh', imageUrl: FALLBACK_BANNER_IMAGES.island, hotelId: '', linkUrl: '' },
          { badge: 'NGHỈ DƯỠNG', title: 'Sa Pa / Đà Lạt săn mây', subtitle: 'Nhiều hạng phòng giá CTV cạnh tranh', imageUrl: FALLBACK_BANNER_IMAGES.mountain, hotelId: '', linkUrl: '' }
        ]
      };
    case 'callout':
      return {
        id, type: 'callout', hidden: false,
        tone: 'emerald',
        title: 'Thông báo dành cho Cộng tác viên',
        body: 'Vui lòng kiểm tra kỹ chính sách trẻ em và phụ thu cuối tuần trước khi chốt đơn với khách.'
      };
    case 'divider':
      return {
        id, type: 'divider', hidden: false,
        variant: 'line',
        label: 'ƯU ĐÃI TIMES TRAVEL',
        heightPx: 20
      };
    case 'rich_text':
    default:
      return {
        id, type: 'rich_text', hidden: false,
        align: 'left',
        html: '<h3>Tiêu đề thông báo mới</h3><p>Nhập nội dung hướng dẫn, chính sách hoặc ưu đãi nổi bật dành cho Cộng tác viên tại đây.</p>'
      };
  }
}

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};

function triggerBlockAction(actionType, value, opts = {}) {
  if (actionType === 'hotel' && value) {
    opts.onSelectHotel?.(value);
  } else if (actionType === 'tab' && value) {
    opts.onSelectTab?.(value);
  } else if (actionType === 'phone' && value) {
    const clean = String(value).replace(/[^\d+]/g, '');
    if (clean) window.location.href = 'tel:' + clean;
  } else if (actionType === 'url' && value) {
    const u = safeHref(value);
    if (u) window.open(u, '_blank', 'noopener,noreferrer');
  }
}

export function renderBlockElement(block, opts = {}) {
  if (!block || typeof block !== 'object') return null;
  if (MEDIA_TYPE_SET.has(block.type)) {
    return renderMediaBlockElement(block, opts);
  }
  const editMode = Boolean(opts.editMode);
  if (block.hidden && !editMode) return null;

  const wrap = el('div', undefined, `tt-zb tt-zb-${block.type || 'rich_text'}${block.hidden ? ' tt-zb-hidden-preview' : ''}`);
  wrap.setAttribute('data-tt-block-id', String(block.id || ''));
  wrap.setAttribute('data-tt-block-type', String(block.type || 'rich_text'));

  if (block.type === 'rich_text') {
    const box = el('div', undefined, `tt-zb-richtext align-${block.align || 'left'}`);
    box.innerHTML = sanitizeZoneHtml(block.html || '', opts.domPurify);
    wrap.append(box);
  } else if (block.type === 'image') {
    const fig = el('figure', undefined, `tt-zb-figure${block.rounded === false ? ' no-radius' : ''}`);
    const frame = el('div', undefined, 'tt-zb-img-frame');
    if (block.aspectRatio && block.aspectRatio !== 'auto') frame.style.aspectRatio = String(block.aspectRatio);
    const img = el('img');
    img.src = normalizeMediaUrl(block.imageUrl) || FALLBACK_BANNER_IMAGES.luxury;
    img.alt = block.caption || 'Ảnh Times Travel';
    img.loading = 'lazy';
    img.onerror = () => {
      if (img.dataset.fb) return;
      img.dataset.fb = '1';
      img.src = FALLBACK_BANNER_IMAGES.luxury;
    };
    frame.append(img);
    if (block.hotelId || block.linkUrl) {
      frame.style.cursor = 'pointer';
      frame.onclick = () => {
        if (editMode) return;
        if (block.hotelId) opts.onSelectHotel?.(block.hotelId);
        else triggerBlockAction('url', block.linkUrl, opts);
      };
    }
    fig.append(frame);
    if (block.caption) fig.append(el('figcaption', block.caption, 'tt-zb-caption'));
    wrap.append(fig);
  } else if (block.type === 'banner') {
    const ban = el('article', undefined, 'tt-zb-banner');
    const bg = el('img', undefined, 'tt-zb-banner-bg');
    bg.src = normalizeMediaUrl(block.imageUrl) || FALLBACK_BANNER_IMAGES.island;
    bg.alt = block.title || 'Banner Times Travel';
    bg.loading = 'lazy';
    bg.onerror = () => {
      if (bg.dataset.fb) return;
      bg.dataset.fb = '1';
      bg.src = FALLBACK_BANNER_IMAGES.luxury;
    };
    const dark = Math.min(0.85, Math.max(0.15, Number(block.overlayDarkness ?? 0.48)));
    const scrim = el('div', undefined, 'tt-zb-banner-scrim');
    scrim.style.background = `linear-gradient(100deg, rgba(13,44,36,${Math.min(0.92, dark + 0.25)}) 0%, rgba(13,44,36,${dark}) 55%, rgba(13,44,36,${Math.max(0.1, dark - 0.2)}) 100%)`;
    const copy = el('div', undefined, 'tt-zb-banner-copy');
    if (block.badge) copy.append(el('span', block.badge, 'tt-zb-banner-badge'));
    if (block.title) copy.append(el('h3', block.title));
    if (block.subtitle) copy.append(el('p', block.subtitle));
    if (block.ctaText) {
      const ctaBtn = el('button', `${block.ctaText} →`, 'action p4primary tt-zb-banner-cta');
      ctaBtn.type = 'button';
      ctaBtn.onclick = () => {
        if (editMode) return;
        const kind = block.ctaActionType || (block.hotelId ? 'hotel' : (block.linkUrl ? 'url' : 'tab'));
        const val = kind === 'hotel' ? block.hotelId : (kind === 'tab' ? (block.targetTab || 'hotels') : block.linkUrl);
        triggerBlockAction(kind, val, opts);
      };
      copy.append(ctaBtn);
    }
    ban.append(bg, scrim, copy);
    wrap.append(ban);
  } else if (block.type === 'cta_bar') {
    const bar = el('div', undefined, `tt-zb-cta-bar align-${block.align || 'left'}`);
    for (const item of (Array.isArray(block.buttons) ? block.buttons : []).slice(0, 4)) {
      if (!item || !item.label) continue;
      const cls = item.style === 'primary'
        ? 'action p4primary'
        : item.style === 'zalo'
          ? 'action p4primary tt-zalo-btn'
          : item.style === 'phone'
            ? 'action soft tt-call-btn'
            : 'action soft';
      const b = el('button', item.label, cls);
      b.type = 'button';
      b.onclick = () => {
        if (editMode) return;
        triggerBlockAction(item.actionType || 'url', item.value || '', opts);
      };
      bar.append(b);
    }
    wrap.append(bar);
  } else if (block.type === 'card_grid') {
    if (block.title) wrap.append(el('h3', block.title, 'tt-zb-grid-title'));
    const cols = Number(block.columns) === 3 ? 3 : 2;
    const grid = el('div', undefined, `tt-zb-cards cols-${cols}`);
    for (const c of (Array.isArray(block.cards) ? block.cards : []).slice(0, 6)) {
      const card = el('article', undefined, 'tt-zb-card');
      const med = el('div', undefined, 'tt-zb-card-media');
      const im = el('img');
      im.src = normalizeMediaUrl(c.imageUrl) || FALLBACK_BANNER_IMAGES.luxury;
      im.alt = c.title || 'Times Travel';
      im.loading = 'lazy';
      im.onerror = () => {
        if (im.dataset.fb) return;
        im.dataset.fb = '1';
        im.src = FALLBACK_BANNER_IMAGES.luxury;
      };
      med.append(im);
      if (c.badge) med.append(el('span', c.badge, 'tt-hb-badge'));
      const bd = el('div', undefined, 'tt-zb-card-body');
      bd.append(el('h4', c.title || 'Tiêu đề thẻ'));
      if (c.subtitle) bd.append(el('p', c.subtitle));
      card.append(med, bd);
      if (c.hotelId || c.linkUrl) {
        card.style.cursor = 'pointer';
        card.onclick = () => {
          if (editMode) return;
          if (c.hotelId) opts.onSelectHotel?.(c.hotelId);
          else triggerBlockAction('url', c.linkUrl, opts);
        };
      }
      grid.append(card);
    }
    wrap.append(grid);
  } else if (block.type === 'callout') {
    const tone = ['emerald', 'copper', 'amber', 'danger'].includes(block.tone) ? block.tone : 'emerald';
    const box = el('aside', undefined, `tt-zb-callout tone-${tone}`);
    if (block.title) box.append(el('strong', block.title));
    if (block.body) box.append(el('p', block.body));
    wrap.append(box);
  } else if (block.type === 'divider') {
    const h = Math.max(8, Math.min(80, Number(block.heightPx || 20)));
    if (block.variant === 'space') {
      const sp = el('div', undefined, 'tt-zb-spacer');
      sp.style.height = `${h}px`;
      wrap.append(sp);
    } else {
      const div = el('div', undefined, 'tt-zb-divider');
      div.style.marginBlock = `${Math.round(h / 2)}px`;
      if (block.label) div.append(el('span', block.label));
      wrap.append(div);
    }
  }
  return wrap;
}

export function renderZoneInto(containerEl, zoneId, zonesData = {}, opts = {}) {
  if (!containerEl) return containerEl;
  containerEl.setAttribute('data-tt-zone', zoneId);
  preDisposeMediaInPane(containerEl);
  containerEl.replaceChildren();
  const blocks = Array.isArray(zonesData?.[zoneId]) ? zonesData[zoneId] : [];
  let visibleCount = 0;
  for (const blk of blocks) {
    const node = renderBlockElement(blk, opts);
    if (node) {
      containerEl.append(node);
      visibleCount++;
    }
  }
  containerEl.classList.toggle('is-empty', visibleCount === 0);
  return containerEl;
}

export function createZoneContainer(zoneId, zonesData = {}, opts = {}) {
  const host = el('div', undefined, 'tt-zone-host');
  return renderZoneInto(host, zoneId, zonesData, opts);
}
