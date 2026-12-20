/* TimesTravelCTV v6.5 | Lightweight Responsive Media & Dynamic Anchor Runtime (< 5 KB gzip for CTVs)
 * Renders all 8 responsive media formats inserted via Marquee Draw-to-Insert & Touch Drop-Rail:
 *   1. static_image      - Sharp WebP/JPG/PNG with quantized width (50%/75%/100%) + mobile <picture>
 *   2. anim_image        - Native Animated GIF / VP8X WebP preserving frames + async decoding
 *   3. promo_banner      - Multi-layer banner (media + gradient scrim + expiresAt + 1-2 deep-link CTAs)
 *   4. ambient_video     - Looping silent background video ("rừng phong" style) + SafeAutoplayController (3.5s watchdog + Save-Data poster fallback)
 *   5. embed_video       - Zero-JS Lite-Facade for YouTube (16:9), Shorts (9:16), Vimeo, MP4 controls & Google Drive /preview
 *   6. media_slider      - Clickable horizontal card/image carousel (drag >= 6px click-guard, mobile scroll-snap)
 *   7. infinite_marquee  - Smooth continuous horizontal ticker (hover/touch pause, prefers-reduced-motion aware)
 *   8. video_slider_combo- 2-tier cinematic combo: top ambient_video + bottom clickable media_slider
 */
import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import { FALLBACK_BANNER_IMAGES } from '../views/HomeBannerGrid.js';

export const MEDIA_BLOCK_TEMPLATES = Object.freeze([
  { type: 'static_image', name: 'Ảnh Tĩnh Sắc nét', desc: 'Ảnh WebP/PNG căn khung tự động, hỗ trợ ảnh riêng Mobile' },
  { type: 'anim_image', name: 'Ảnh Động (GIF / WebP)', desc: 'Giữ nguyên chuyển động frame, gắn link bấm trực tiếp' },
  { type: 'promo_banner', name: 'Banner Đồ họa Đa lớp', desc: 'Ảnh nền + lớp phủ + tiêu đề + hạn tự ẩn + nút hành động' },
  { type: 'ambient_video', name: 'Video Nền Động', desc: 'Video lặp không tiếng kiểu rừng phong + chữ nổi + bìa dự phòng' },
  { type: 'embed_video', name: 'Video Nhúng / Shorts', desc: 'YouTube 16:9, Shorts 9:16, Vimeo, Google Drive, MP4 có tiếng' },
  { type: 'media_slider', name: 'Slider Ảnh Chạy Ngang', desc: 'Trượt ngang 2–20 ảnh/thẻ, bấm thẳng vào từng mục' },
  { type: 'infinite_marquee', name: 'Băng Chuyền Trôi Đều', desc: 'Dải ảnh trôi ngang liên tục, rê chuột tự dừng để bấm' },
  { type: 'video_slider_combo', name: 'Video Nền + Slider Ngang', desc: 'Tầng trên video động, tầng dưới dải ảnh chạy ngang bấm được' }
]);

export const MEDIA_TYPE_SET = new Set(MEDIA_BLOCK_TEMPLATES.map((t) => t.type));

export const DYNAMIC_ANCHORS = Object.freeze([
  { id: 'home:top', label: 'Đầu Trang chủ', scope: 'home' },
  { id: 'home:after-hero', label: 'Dưới Hero Slider', scope: 'home' },
  { id: 'home:after-banners', label: 'Dưới 6 Banner Nổi bật', scope: 'home' },
  { id: 'home:bottom', label: 'Cuối Trang chủ', scope: 'home' },
  { id: 'tickets:top', label: 'Đầu mục Vé vui chơi', scope: 'tickets' },
  { id: 'tickets:after-callout', label: 'Dưới thanh Đầu mối Vé vui chơi', scope: 'tickets' },
  { id: 'tickets:bottom', label: 'Cuối mục Vé vui chơi', scope: 'tickets' },
  { id: 'landtours:top', label: 'Đầu mục Landtour & Tour', scope: 'landtours' },
  { id: 'landtours:bottom', label: 'Cuối mục Landtour & Tour', scope: 'landtours' },
  { id: 'inventory:top', label: 'Đầu mục Quỹ phòng sẵn', scope: 'inventory' },
  { id: 'inventory:bottom', label: 'Cuối mục Quỹ phòng sẵn', scope: 'inventory' },
  { id: 'voucher:top', label: 'Đầu mục Commit / Voucher', scope: 'voucher' },
  { id: 'voucher:bottom', label: 'Cuối mục Commit / Voucher', scope: 'voucher' },
  { id: 'flights:top', label: 'Đầu mục Vé máy bay', scope: 'flights' },
  { id: 'hotel:top', label: 'Đầu Chi tiết Khách sạn', scope: 'hotel-detail' },
  { id: 'hotel:after-tables', label: 'Sau Bảng giá Khách sạn', scope: 'hotel-detail' },
  { id: 'stay:top', label: 'Đầu trang Tra kỳ nghỉ', scope: 'stay' },
  { id: 'footer:top', label: 'Trên Chân trang công ty', scope: 'footer' }
]);

const MEDIA_RUNTIME_CSS = `
.tt-dyn-anchor{display:flex;flex-direction:column;gap:.85rem;margin-block:.55rem}
.tt-slot-anchor-host{width:100%;max-width:100%;box-sizing:border-box}
.tt-dyn-anchor.is-empty:not(.is-editing){display:none;margin:0}
.tt-mzb{position:relative;box-sizing:border-box;max-width:100%;margin-inline:auto;border-radius:14px}
.tt-mzb-w-50{width:50%}
.tt-mzb-w-75{width:75%}
.tt-mzb-w-100{width:100%}
.tt-mzb-media-box{position:relative;width:100%;overflow:hidden;border-radius:14px;background:#0F2A22}
.tt-mzb-media-box img,.tt-mzb-media-box video,.tt-mzb-media-box iframe{width:100%;height:100%;display:block;object-fit:cover;border:0}
.tt-mzb-badge{position:absolute;top:10px;left:10px;z-index:3;background:rgba(19,60,49,.9);color:#F8F7F3;font-size:.7rem;font-weight:800;padding:.22rem .58rem;border-radius:999px;letter-spacing:.02em}
.tt-mzb-overlay{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;justify-content:flex-end;align-items:flex-start;gap:.35rem;padding:1.1rem 1.25rem;color:#FFFFFF;background:linear-gradient(180deg,rgba(13,44,36,.08) 0%,rgba(13,44,36,.72) 100%)}
.tt-mzb-overlay.align-center{align-items:center;text-align:center}
.tt-mzb-overlay h3{margin:0;font-size:clamp(1.02rem,2.1vw,1.38rem);font-weight:800;line-height:1.25;color:#FFFFFF}
.tt-mzb-overlay p{margin:0;font-size:clamp(.8rem,1.4vw,.92rem);line-height:1.45;color:rgba(248,247,243,.92);max-width:62ch}
.tt-mzb-ctas{display:flex;flex-wrap:wrap;gap:.45rem;margin-top:.25rem}
.tt-mzb-facade{position:relative;cursor:pointer;display:flex;align-items:center;justify-content:center}
.tt-mzb-facade.is-shorts{max-width:340px;margin-inline:auto}
.tt-mzb-play-btn{position:absolute;z-index:3;width:58px;height:58px;border-radius:50%;border:2px solid rgba(255,255,255,.85);background:rgba(19,60,49,.86);color:#FFFFFF;display:flex;align-items:center;justify-content:center;box-shadow:0 10px 26px rgba(0,0,0,.35);transition:transform .16s ease}
.tt-mzb-facade:hover .tt-mzb-play-btn{transform:scale(1.07)}
.tt-mzb-slider-wrap{position:relative;width:100%}
.tt-mzb-slider-head{display:flex;align-items:center;justify-content:space-between;gap:.5rem;margin-bottom:.45rem}
.tt-mzb-slider-head h3{margin:0;font-size:1rem;font-weight:800;color:var(--tt-banner-bg,#133C31)}
.tt-mzb-slider-nav{display:flex;gap:.3rem}
.tt-mzb-nav-btn{appearance:none;border:1px solid #CBD5E1;background:#FFFFFF;color:#133C31;width:32px;height:32px;border-radius:50%;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.tt-mzb-slider-track{display:grid;grid-auto-flow:column;grid-auto-columns:calc((100% - 1.5rem) / 3);gap:.75rem;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;padding-bottom:4px;scroll-behavior:smooth}
.tt-mzb-slider-track::-webkit-scrollbar{display:none}
.tt-mzb-slider-track.cols-2{grid-auto-columns:calc((100% - .75rem) / 2)}
.tt-mzb-slider-track.cols-4{grid-auto-columns:calc((100% - 2.25rem) / 4)}
.tt-mzb-slide-card{scroll-snap-align:start;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;display:flex;flex-direction:column;cursor:pointer;user-select:none;transition:transform .16s ease,box-shadow .16s ease}
.tt-mzb-slide-card:hover{transform:translate3d(0,-2px,0);box-shadow:0 8px 20px rgba(15,23,42,.1)}
.tt-mzb-slide-thumb{position:relative;aspect-ratio:16/10;background:#133C31;overflow:hidden}
.tt-mzb-slide-thumb img{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none}
.tt-mzb-slide-body{padding:.58rem .72rem;display:flex;flex-direction:column;gap:.18rem}
.tt-mzb-slide-body strong{font-size:.86rem;color:#0F172A;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.tt-mzb-slide-body small{font-size:.76rem;color:#64748B;line-height:1.35}
.tt-mzb-marquee{overflow:hidden;width:100%;border-radius:12px;position:relative}
.tt-mzb-marquee-track{display:flex;gap:.7rem;width:max-content;animation:ttMzbMarquee var(--tt-mq-dur,26s) linear infinite}
.tt-mzb-marquee:hover .tt-mzb-marquee-track,.tt-mzb-marquee:focus-within .tt-mzb-marquee-track,.tt-mzb-marquee.is-paused .tt-mzb-marquee-track{animation-play-state:paused}
.tt-mzb-marquee-item{width:230px;flex-shrink:0}
@keyframes ttMzbMarquee{from{transform:translate3d(0,0,0)}to{transform:translate3d(-50%,0,0)}}
.tt-mzb-combo{display:flex;flex-direction:column;gap:0}
.tt-mzb-combo-bottom{position:relative;z-index:4;padding-inline:.75rem;margin-top:var(--tt-combo-overlap,-18px)}
@media (max-width:1023px){
  .tt-mzb-w-50,.tt-mzb-w-75{width:100%}
  .tt-mzb-slider-track,.tt-mzb-slider-track.cols-4{grid-auto-columns:calc((100% - .75rem) / 2.15)}
}
@media (max-width:639px){
  .tt-mzb-media-box{border-radius:11px}
  .tt-mzb-overlay{padding:.85rem .9rem}
  .tt-mzb-slider-track,.tt-mzb-slider-track.cols-2,.tt-mzb-slider-track.cols-4{grid-auto-columns:78%}
  .tt-mzb-marquee-item{width:185px}
  .tt-mzb-combo-bottom{padding-inline:.35rem;margin-top:min(0px,max(-8px,var(--tt-combo-overlap,0px)))}
}
@media (prefers-reduced-motion:reduce){
  .tt-mzb-marquee{overflow-x:auto}
  .tt-mzb-marquee-track{animation:none !important}
}
`;

export function ensureMediaRuntimeCss(doc = globalThis.document) {
  if (!doc || !doc.head) return null;
  let st = doc.getElementById('tt-media-runtime-css');
  if (!st) {
    st = doc.createElement('style');
    st.id = 'tt-media-runtime-css';
    st.textContent = MEDIA_RUNTIME_CSS;
    doc.head.appendChild(st);
  }
  return st;
}

const el = (tag, text, cls, doc = globalThis.document) => {
  const n = doc.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};

function safeActionUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || /^(?:javascript|vbscript|data):/i.test(s)) return '';
  return /^(?:https?:\/\/|tel:|mailto:|#|\/|\.\/)/i.test(s) ? s : '';
}

export function parseVideoEmbedInfo(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return { kind: 'unknown', embedUrl: '', directUrl: '', aspectRatio: '16/9', thumbUrl: '' };

  const ytShorts = /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/i.exec(s);
  if (ytShorts) {
    const id = ytShorts[1];
    return {
      kind: 'youtube_shorts',
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`,
      directUrl: '',
      aspectRatio: '9/16',
      thumbUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
    };
  }

  const yt = /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube(?:-nocookie)?\.com\/embed\/)([a-zA-Z0-9_-]{11})/i.exec(s);
  if (yt) {
    const id = yt[1];
    return {
      kind: 'youtube',
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`,
      directUrl: '',
      aspectRatio: '16/9',
      thumbUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
    };
  }

  const vimeo = /vimeo\.com\/(?:video\/)?(\d{6,12})/i.exec(s);
  if (vimeo) {
    return {
      kind: 'vimeo',
      embedUrl: `https://player.vimeo.com/video/${vimeo[1]}?autoplay=1`,
      directUrl: '',
      aspectRatio: '16/9',
      thumbUrl: ''
    };
  }

  const gd = /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i.exec(s)
    || /drive\.google\.com\/(?:open|uc)\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i.exec(s);
  if (gd) {
    return {
      kind: 'gdrive_preview',
      embedUrl: `https://drive.google.com/file/d/${gd[1]}/preview`,
      directUrl: '',
      aspectRatio: '16/9',
      thumbUrl: `https://lh3.googleusercontent.com/d/${gd[1]}=w1200`
    };
  }

  if (/^https?:\/\/.+\.(?:mp4|webm|m4v)(?:[?#].*)?$/i.test(s) || /^https:\/\/media\.timestravel\.vn\//i.test(s)) {
    return {
      kind: 'direct_video',
      embedUrl: '',
      directUrl: s,
      aspectRatio: '16/9',
      thumbUrl: ''
    };
  }

  if (/^https?:\/\//i.test(s)) {
    return { kind: 'direct_video', embedUrl: '', directUrl: s, aspectRatio: '16/9', thumbUrl: '' };
  }

  return { kind: 'unknown', embedUrl: '', directUrl: '', aspectRatio: '16/9', thumbUrl: '' };
}

export async function probeVideoSource(rawUrl, { timeoutMs = 3800, doc = globalThis.document } = {}) {
  const parsed = parseVideoEmbedInfo(rawUrl);
  if (parsed.kind === 'unknown') {
    return { ok: false, mode: 'invalid', normalizedUrl: '', reason: 'Đường dẫn video không hợp lệ (hãy dán link .mp4/.webm, YouTube, Vimeo hoặc Google Drive).' };
  }
  if (parsed.kind !== 'direct_video') {
    return {
      ok: true,
      mode: 'embed',
      embedKind: parsed.kind,
      normalizedUrl: parsed.embedUrl,
      aspectRatio: parsed.aspectRatio,
      thumbUrl: parsed.thumbUrl,
      reason: 'Đã nhận diện nguồn video nhúng tương thích Lite-Facade.'
    };
  }
  if (!doc || typeof doc.createElement !== 'function') {
    return { ok: true, mode: 'direct', normalizedUrl: parsed.directUrl, reason: 'URL hợp lệ.' };
  }
  return new Promise((resolve) => {
    const v = doc.createElement('video');
    v.muted = true;
    v.preload = 'metadata';
    let settled = false;
    const done = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        v.pause();
        v.removeAttribute('src');
        v.load?.();
      } catch (_) {}
      resolve(res);
    };
    const timer = setTimeout(() => {
      done({ ok: true, mode: 'direct_unverified', normalizedUrl: parsed.directUrl, reason: 'Nguồn phản hồi chậm (>3.8s) — sẽ dùng ảnh bìa dự phòng nếu mạng yếu.' });
    }, timeoutMs);
    v.onloadedmetadata = () => done({
      ok: true,
      mode: 'direct',
      normalizedUrl: parsed.directUrl,
      width: v.videoWidth || 0,
      height: v.videoHeight || 0,
      reason: 'Video MP4/WebM sẵn sàng phát mượt.'
    });
    v.onerror = () => done({
      ok: false,
      mode: 'error',
      normalizedUrl: parsed.directUrl,
      reason: 'Không phát trực tiếp được tệp video này (CORS hoặc định dạng). Hệ thống sẽ hiển thị ảnh bìa dự phòng.'
    });
    v.src = parsed.directUrl;
  });
}

function quantizeWidthPct(w) {
  const n = Number(w);
  if (!Number.isFinite(n) || n >= 85) return 100;
  if (n <= 58) return 50;
  return 75;
}

export function createDefaultMediaBlock(type = 'static_image', { widthPct = 100, aspectRatio = '' } = {}) {
  const id = 'mzb_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  const qW = quantizeWidthPct(widthPct);
  const sampleSlides = [
    { id: 'sl_1', badge: 'NỔI BẬT', title: 'Sun World Fansipan Legend', subtitle: 'Vé cáp treo QR xuất nhanh', imageUrl: FALLBACK_BANNER_IMAGES.mountain, actionType: 'tab', target: 'tickets' },
    { id: 'sl_2', badge: 'ƯU ĐÃI', title: 'Bà Nà Hills Đà Nẵng', subtitle: 'Giá đại lý cập nhật 1:1', imageUrl: FALLBACK_BANNER_IMAGES.central, actionType: 'tab', target: 'tickets' },
    { id: 'sl_3', badge: 'BIỂN ĐẢO', title: 'Hòn Thơm Phú Quốc', subtitle: 'Bao gồm Cầu Hôn Kiss Bridge', imageUrl: FALLBACK_BANNER_IMAGES.island, actionType: 'tab', target: 'tickets' }
  ];

  switch (type) {
    case 'anim_image':
      return {
        id, type: 'anim_image', hidden: false, widthPct: qW,
        imageUrl: FALLBACK_BANNER_IMAGES.island,
        alt: 'Ảnh động ưu đãi Times Travel',
        badge: 'ĐANG HOT',
        aspectRatio: aspectRatio || '16/9',
        actionType: '', target: ''
      };
    case 'promo_banner':
      return {
        id, type: 'promo_banner', hidden: false, widthPct: 100,
        imageUrl: FALLBACK_BANNER_IMAGES.central,
        badge: 'CHIẾN DỊCH MỚI',
        title: 'Ưu đãi đặc quyền dành cho Cộng tác viên Times Travel',
        subtitle: 'Giữ quỹ nhanh, báo giá chuẩn 1 chạm cùng đội ngũ Sales.',
        align: 'left',
        aspectRatio: aspectRatio || '21/9',
        expiresAt: '',
        ctaText: 'Xem ngay',
        actionType: 'tab',
        target: 'hotels'
      };
    case 'ambient_video':
      return {
        id, type: 'ambient_video', hidden: false, widthPct: 100,
        videoUrl: '',
        posterUrl: FALLBACK_BANNER_IMAGES.mountain,
        badge: 'TRẢI NGHIỆM',
        title: 'Khám phá mùa đẹp nhất cùng Times Travel',
        subtitle: 'Video nền chuyển động mượt, tự tối ưu cho điện thoại & máy tính.',
        ctaText: 'Khám phá ngay',
        actionType: 'tab',
        target: 'landtours',
        aspectRatio: aspectRatio || '21/9'
      };
    case 'embed_video':
      return {
        id, type: 'embed_video', hidden: false, widthPct: qW,
        videoUrl: '',
        posterUrl: FALLBACK_BANNER_IMAGES.luxury,
        title: 'Video giới thiệu sản phẩm Times Travel',
        aspectRatio: aspectRatio || '16/9'
      };
    case 'media_slider':
      return {
        id, type: 'media_slider', hidden: false, widthPct: 100,
        title: 'Điểm đến & Dịch vụ nổi bật',
        columns: 3,
        autoplayMs: 4500,
        items: structuredClone(sampleSlides)
      };
    case 'infinite_marquee':
      return {
        id, type: 'infinite_marquee', hidden: false, widthPct: 100,
        speedSec: 26,
        items: structuredClone(sampleSlides)
      };
    case 'video_slider_combo':
      return {
        id, type: 'video_slider_combo', hidden: false, widthPct: 100,
        videoUrl: '',
        posterUrl: FALLBACK_BANNER_IMAGES.mountain,
        badge: 'TIÊU ĐIỂM MÙA LỄ',
        title: 'Hành trình nâng tầm trải nghiệm',
        subtitle: 'Bấm trực tiếp vào các thẻ chạy ngang bên dưới để mở nhanh sản phẩm.',
        ctaText: '',
        actionType: '',
        target: '',
        overlapPx: -18,
        columns: 3,
        autoplayMs: 4500,
        items: structuredClone(sampleSlides)
      };
    case 'static_image':
    default:
      return {
        id, type: 'static_image', hidden: false, widthPct: qW,
        imageUrl: FALLBACK_BANNER_IMAGES.luxury,
        mobileImageUrl: '',
        caption: '',
        alt: 'Ảnh Times Travel',
        aspectRatio: aspectRatio || '16/9',
        actionType: '', target: ''
      };
  }
}

/* ===== Shared Video Decoder Cleanup & SafeAutoplayController ===== */
const activeVideoCleanupMap = new WeakMap();

export function preDisposeMediaInPane(containerEl) {
  if (!containerEl || typeof containerEl.querySelectorAll !== 'function') return;
  for (const v of containerEl.querySelectorAll('video')) {
    const cleanFn = activeVideoCleanupMap.get(v);
    if (typeof cleanFn === 'function') {
      try { cleanFn(); } catch (_) {}
      activeVideoCleanupMap.delete(v);
    }
    try {
      v.pause?.();
      v.removeAttribute('src');
      v.load?.();
    } catch (_) {}
  }
  for (const sl of containerEl.querySelectorAll('[data-tt-slider-timer]')) {
    const tid = Number(sl.getAttribute('data-tt-slider-timer'));
    if (tid) clearInterval(tid);
  }
}

function triggerMediaItemAction(item, opts = {}) {
  if (opts.editMode) return;
  const actionType = String(item?.actionType || (item?.hotelId ? 'hotel' : (item?.linkUrl ? 'url' : ''))).trim();
  const target = String(item?.target || item?.hotelId || item?.linkUrl || '').trim();
  if (!actionType || !target) return;

  if (typeof opts.onNavigateAction === 'function') {
    opts.onNavigateAction({ type: actionType, target });
    return;
  }
  if (actionType === 'hotel') opts.onSelectHotel?.(target);
  else if (actionType === 'tab') opts.onSelectTab?.(target);
  else if (actionType === 'ticket') opts.onSelectTicket?.(target);
  else if (actionType === 'landtour') opts.onSelectLandtour?.(target);
  else if (actionType === 'tel' || actionType === 'phone') {
    const clean = target.replace(/[^\d+]/g, '');
    if (clean) globalThis.location.href = 'tel:' + clean;
  } else if (actionType === 'zalo') {
    const u = /^https:\/\/zalo\.me\//i.test(target) ? target : `https://zalo.me/${target.replace(/\D/g, '')}`;
    globalThis.open?.(u, '_blank', 'noopener,noreferrer');
  } else if (actionType === 'url') {
    const u = safeActionUrl(target);
    if (u) globalThis.open?.(u, '_blank', 'noopener,noreferrer');
  }
}

function attachAmbientVideoNode(box, videoUrl, posterUrl, doc) {
  const parsed = parseVideoEmbedInfo(videoUrl);
  const poster = normalizeMediaUrl(posterUrl) || FALLBACK_BANNER_IMAGES.mountain;
  const saveData = Boolean(globalThis.navigator?.connection?.saveData);

  // Fallback to poster image immediately if Save-Data is enabled or no direct video URL
  if (saveData || !videoUrl || parsed.kind !== 'direct_video' || !parsed.directUrl) {
    const img = el('img', undefined, 'tt-mzb-poster-fb', doc);
    img.src = parsed.thumbUrl || poster;
    img.alt = 'Times Travel';
    img.loading = 'lazy';
    box.append(img);
    return;
  }

  const vid = doc.createElement('video');
  vid.className = 'tt-mzb-ambient-vid';
  vid.muted = true;
  vid.defaultMuted = true;
  vid.loop = true;
  vid.playsInline = true;
  vid.setAttribute('muted', '');
  vid.setAttribute('playsinline', '');
  vid.setAttribute('preload', 'none');
  vid.poster = poster;

  let started = false;
  let disposed = false;
  let watchdog = null;
  let io = null;

  const fallbackToPoster = () => {
    if (disposed || started) return;
    disposed = true;
    if (watchdog) clearTimeout(watchdog);
    if (io) { try { io.disconnect(); } catch (_) {} }
    try {
      vid.pause?.();
      vid.removeAttribute('src');
      vid.load?.();
    } catch (_) {}
    const img = el('img', undefined, 'tt-mzb-poster-fb', doc);
    img.src = poster;
    img.alt = 'Times Travel';
    if (vid.parentNode) vid.replaceWith(img);
  };

  vid.addEventListener('playing', () => {
    started = true;
    if (watchdog) clearTimeout(watchdog);
  }, { once: true });
  vid.addEventListener('error', fallbackToPoster, { once: true });

  const tryPlay = () => {
    if (disposed) return;
    if (!vid.getAttribute('src')) vid.src = parsed.directUrl;
    if (!started && !watchdog) {
      watchdog = setTimeout(() => {
        if (!started) fallbackToPoster();
      }, 3500);
    }
    try {
      const p = vid.play?.();
      if (p && typeof p.catch === 'function') p.catch(() => fallbackToPoster());
    } catch (_) {
      fallbackToPoster();
    }
  };

  if (typeof globalThis.IntersectionObserver === 'function') {
    io = new globalThis.IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) tryPlay();
        else { try { vid.pause?.(); } catch (_) {} }
      }
    }, { threshold: 0.15 });
    io.observe(vid);
  } else {
    tryPlay();
  }

  activeVideoCleanupMap.set(vid, () => {
    disposed = true;
    if (watchdog) clearTimeout(watchdog);
    if (io) { try { io.disconnect(); } catch (_) {} }
  });

  box.append(vid);
}

function buildOverlayNode(block, opts, doc) {
  if (!block.badge && !block.title && !block.subtitle && !block.ctaText) return null;
  const ov = el('div', undefined, `tt-mzb-overlay${block.align === 'center' ? ' align-center' : ''}`, doc);
  if (block.badge) {
    const b = el('span', block.badge, 'tt-mzb-badge', doc);
    ov.append(b);
  }
  if (block.title) ov.append(el('h3', block.title, '', doc));
  if (block.subtitle) ov.append(el('p', block.subtitle, '', doc));
  if (block.ctaText) {
    const ctas = el('div', undefined, 'tt-mzb-ctas', doc);
    const b1 = el('button', `${block.ctaText} →`, 'action p4primary', doc);
    b1.type = 'button';
    b1.onclick = (e) => {
      e.stopPropagation();
      triggerMediaItemAction(block, opts);
    };
    ctas.append(b1);
    ov.append(ctas);
  }
  return ov;
}

function buildSliderSection(block, opts, doc) {
  const wrap = el('div', undefined, 'tt-mzb-slider-wrap', doc);
  const cols = [2, 3, 4].includes(Number(block.columns)) ? Number(block.columns) : 3;
  const items = (Array.isArray(block.items) ? block.items : []).slice(0, 20);

  const track = el('div', undefined, `tt-mzb-slider-track cols-${cols}`, doc);

  if (block.title || items.length > cols) {
    const head = el('div', undefined, 'tt-mzb-slider-head', doc);
    head.append(el('h3', block.title || '', '', doc));
    if (items.length > 1) {
      const nav = el('div', undefined, 'tt-mzb-slider-nav', doc);
      const scrollByStep = (dir) => {
        const step = Math.max(220, Math.round((track.clientWidth || 600) * 0.75));
        track.scrollBy?.({ left: dir * step, behavior: 'smooth' });
      };
      const prevB = el('button', '‹', 'tt-mzb-nav-btn', doc); prevB.type = 'button'; prevB.setAttribute('aria-label', 'Trước'); prevB.onclick = () => scrollByStep(-1);
      const nextB = el('button', '›', 'tt-mzb-nav-btn', doc); nextB.type = 'button'; nextB.setAttribute('aria-label', 'Tiếp'); nextB.onclick = () => scrollByStep(1);
      nav.append(prevB, nextB);
      head.append(nav);
    }
    wrap.append(head);
  }

  // Pointer drag >= 6px click-guard prevents accidental navigation while swiping/dragging on Desktop
  let dragDownX = null;
  let movedOver6Px = false;
  track.addEventListener('pointerdown', (ev) => {
    dragDownX = ev.clientX;
    movedOver6Px = false;
  });
  track.addEventListener('pointermove', (ev) => {
    if (dragDownX !== null && Math.abs(ev.clientX - dragDownX) >= 6) {
      movedOver6Px = true;
    }
  });
  const clearDrag = () => { dragDownX = null; };
  track.addEventListener('pointerup', clearDrag);
  track.addEventListener('pointercancel', clearDrag);

  for (const item of items) {
    if (!item) continue;
    const card = el('article', undefined, 'tt-mzb-slide-card', doc);
    const thumb = el('div', undefined, 'tt-mzb-slide-thumb', doc);
    const img = el('img', undefined, '', doc);
    img.src = normalizeMediaUrl(item.imageUrl) || FALLBACK_BANNER_IMAGES.luxury;
    img.alt = item.title || 'Times Travel';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.onerror = () => {
      if (img.dataset.fb) return;
      img.dataset.fb = '1';
      img.src = FALLBACK_BANNER_IMAGES.luxury;
    };
    thumb.append(img);
    if (item.badge) thumb.append(el('span', item.badge, 'tt-mzb-badge', doc));

    const bd = el('div', undefined, 'tt-mzb-slide-body', doc);
    if (item.title) bd.append(el('strong', item.title, '', doc));
    if (item.subtitle) bd.append(el('small', item.subtitle, '', doc));
    card.append(thumb, bd);

    card.onclick = (ev) => {
      if (movedOver6Px) {
        ev.preventDefault();
        ev.stopPropagation();
        movedOver6Px = false;
        return;
      }
      triggerMediaItemAction(item, opts);
    };
    track.append(card);
  }

  const autoMs = Number(block.autoplayMs || 0);
  if (autoMs >= 2500 && items.length > cols && !opts.editMode && typeof setInterval === 'function') {
    const tid = setInterval(() => {
      if (!track.isConnected || doc.visibilityState === 'hidden') return;
      const maxScroll = Math.max(0, (track.scrollWidth || 0) - (track.clientWidth || 0));
      if (maxScroll <= 10) return;
      const nextLeft = (track.scrollLeft || 0) + Math.max(200, Math.round((track.clientWidth || 600) * 0.5));
      track.scrollTo?.({ left: nextLeft >= maxScroll - 8 ? 0 : nextLeft, behavior: 'smooth' });
    }, autoMs);
    track.setAttribute('data-tt-slider-timer', String(tid));
  }

  wrap.append(track);
  return wrap;
}

export function isPromoBlockExpired(block, todayIso = '') {
  const exp = String(block?.expiresAt || '').trim();
  if (!exp || !/^\d{4}-\d{2}-\d{2}/.test(exp)) return false;
  const nowIso = todayIso || new Date().toISOString().slice(0, 10);
  return nowIso > exp.slice(0, 10);
}

export function renderMediaBlockElement(block, opts = {}) {
  if (!block || typeof block !== 'object') return null;
  const doc = opts.doc || globalThis.document;
  ensureMediaRuntimeCss(doc);

  const editMode = Boolean(opts.editMode);
  if ((block.hidden || isPromoBlockExpired(block, opts.todayIso)) && !editMode) {
    return null;
  }

  const wPct = quantizeWidthPct(block.widthPct ?? 100);
  const wrap = el('div', undefined, `tt-zb tt-mzb tt-mzb-${block.type} tt-mzb-w-${wPct}${block.hidden ? ' tt-zb-hidden-preview' : ''}`, doc);
  wrap.setAttribute('data-tt-block-id', String(block.id || ''));
  wrap.setAttribute('data-tt-block-type', String(block.type || 'static_image'));

  const ratioStyle = (r, fallback = '16/9') => {
    const v = String(r || fallback).trim();
    return v && v !== 'auto' ? v.replace(':', '/') : '';
  };

  if (block.type === 'static_image' || block.type === 'anim_image') {
    const box = el('div', undefined, 'tt-mzb-media-box', doc);
    const asp = ratioStyle(block.aspectRatio, '16/9');
    if (asp) box.style.aspectRatio = asp;

    if (block.type === 'static_image' && block.mobileImageUrl) {
      const pic = doc.createElement('picture');
      const srcMob = doc.createElement('source');
      srcMob.media = '(max-width: 639px)';
      srcMob.srcset = normalizeMediaUrl(block.mobileImageUrl) || block.mobileImageUrl;
      pic.append(srcMob);
      const img = el('img', undefined, '', doc);
      img.src = normalizeMediaUrl(block.imageUrl) || FALLBACK_BANNER_IMAGES.luxury;
      img.alt = block.alt || block.caption || 'Times Travel';
      img.loading = 'lazy';
      img.decoding = 'async';
      pic.append(img);
      box.append(pic);
    } else {
      const img = el('img', undefined, '', doc);
      img.src = normalizeMediaUrl(block.imageUrl) || FALLBACK_BANNER_IMAGES.island;
      img.alt = block.alt || block.caption || 'Times Travel';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.onerror = () => {
        if (img.dataset.fb) return;
        img.dataset.fb = '1';
        img.src = FALLBACK_BANNER_IMAGES.luxury;
      };
      box.append(img);
    }

    if (block.badge) box.append(el('span', block.badge, 'tt-mzb-badge', doc));
    if (block.actionType && block.target) {
      box.style.cursor = 'pointer';
      box.onclick = () => triggerMediaItemAction(block, opts);
    }
    wrap.append(box);
    if (block.caption) wrap.append(el('p', block.caption, 'tt-zb-caption', doc));
  } else if (block.type === 'promo_banner') {
    const box = el('div', undefined, 'tt-mzb-media-box tt-mzb-promo-box', doc);
    box.style.aspectRatio = ratioStyle(block.aspectRatio, '21/9') || '21/9';
    const img = el('img', undefined, '', doc);
    img.src = normalizeMediaUrl(block.imageUrl) || FALLBACK_BANNER_IMAGES.central;
    img.alt = block.title || 'Banner Times Travel';
    img.loading = 'lazy';
    img.decoding = 'async';
    box.append(img);
    const ov = buildOverlayNode(block, opts, doc);
    if (ov) box.append(ov);
    wrap.append(box);
  } else if (block.type === 'ambient_video') {
    const box = el('div', undefined, 'tt-mzb-media-box tt-mzb-ambient-box', doc);
    box.style.aspectRatio = ratioStyle(block.aspectRatio, '21/9') || '21/9';
    attachAmbientVideoNode(box, block.videoUrl, block.posterUrl, doc);
    const ov = buildOverlayNode(block, opts, doc);
    if (ov) box.append(ov);
    wrap.append(box);
  } else if (block.type === 'embed_video') {
    const info = parseVideoEmbedInfo(block.videoUrl);
    const isShorts = info.kind === 'youtube_shorts' || String(block.aspectRatio) === '9/16' || String(block.aspectRatio) === '9:16';
    const box = el('div', undefined, `tt-mzb-media-box tt-mzb-facade${isShorts ? ' is-shorts' : ''}`, doc);
    box.style.aspectRatio = isShorts ? '9/16' : (ratioStyle(block.aspectRatio, '16/9') || '16/9');

    const posterImg = el('img', undefined, '', doc);
    posterImg.src = normalizeMediaUrl(block.posterUrl) || info.thumbUrl || FALLBACK_BANNER_IMAGES.luxury;
    posterImg.alt = block.title || 'Video Times Travel';
    posterImg.loading = 'lazy';

    const playBtn = el('button', undefined, 'tt-mzb-play-btn', doc);
    playBtn.type = 'button';
    playBtn.setAttribute('aria-label', 'Phát video');
    playBtn.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="8,5 19,12 8,19"></polygon></svg>';

    const activateVideo = () => {
      if (editMode) return;
      box.replaceChildren();
      if (info.kind === 'direct_video' && info.directUrl) {
        const v = doc.createElement('video');
        v.src = info.directUrl;
        v.controls = true;
        v.autoplay = true;
        v.playsInline = true;
        box.append(v);
      } else if (info.embedUrl) {
        const ifr = doc.createElement('iframe');
        ifr.src = info.embedUrl;
        ifr.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
        ifr.allowFullscreen = true;
        ifr.referrerPolicy = 'strict-origin-when-cross-origin';
        box.append(ifr);
      }
    };

    box.onclick = activateVideo;
    box.append(posterImg, playBtn);
    if (block.title) {
      const ov = el('div', undefined, 'tt-mzb-overlay', doc);
      ov.style.pointerEvents = 'none';
      ov.append(el('h3', block.title, '', doc));
      box.append(ov);
    }
    wrap.append(box);
  } else if (block.type === 'media_slider') {
    wrap.append(buildSliderSection(block, opts, doc));
  } else if (block.type === 'infinite_marquee') {
    const mq = el('div', undefined, 'tt-mzb-marquee', doc);
    const speed = Math.max(10, Math.min(80, Number(block.speedSec || 26)));
    mq.style.setProperty('--tt-mq-dur', `${speed}s`);
    const track = el('div', undefined, 'tt-mzb-marquee-track', doc);
    const baseItems = (Array.isArray(block.items) ? block.items : []).slice(0, 16);
    const prefersReduced = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    const loopItems = (!prefersReduced && baseItems.length >= 2) ? [...baseItems, ...baseItems] : baseItems;

    mq.addEventListener('touchstart', () => mq.classList.add('is-paused'), { passive: true });
    mq.addEventListener('touchend', () => setTimeout(() => mq.classList.remove('is-paused'), 1200), { passive: true });

    loopItems.forEach((item, idx) => {
      if (!item) return;
      const card = el('article', undefined, 'tt-mzb-slide-card tt-mzb-marquee-item', doc);
      if (idx >= baseItems.length) card.setAttribute('aria-hidden', 'true');
      const thumb = el('div', undefined, 'tt-mzb-slide-thumb', doc);
      const img = el('img', undefined, '', doc);
      img.src = normalizeMediaUrl(item.imageUrl) || FALLBACK_BANNER_IMAGES.island;
      img.alt = item.title || 'Times Travel';
      img.loading = 'lazy';
      thumb.append(img);
      if (item.badge) thumb.append(el('span', item.badge, 'tt-mzb-badge', doc));
      const bd = el('div', undefined, 'tt-mzb-slide-body', doc);
      if (item.title) bd.append(el('strong', item.title, '', doc));
      if (item.subtitle) bd.append(el('small', item.subtitle, '', doc));
      card.append(thumb, bd);
      card.onclick = () => triggerMediaItemAction(item, opts);
      track.append(card);
    });
    mq.append(track);
    wrap.append(mq);
  } else if (block.type === 'video_slider_combo') {
    const combo = el('div', undefined, 'tt-mzb-combo', doc);
    const topBox = el('div', undefined, 'tt-mzb-media-box tt-mzb-ambient-box', doc);
    topBox.style.aspectRatio = ratioStyle(block.aspectRatio, '21/9') || '21/9';
    attachAmbientVideoNode(topBox, block.videoUrl, block.posterUrl, doc);
    const ov = buildOverlayNode(block, opts, doc);
    if (ov) topBox.append(ov);

    const bottomWrap = el('div', undefined, 'tt-mzb-combo-bottom', doc);
    const overlap = Math.max(-36, Math.min(24, Number(block.overlapPx ?? -18)));
    bottomWrap.style.setProperty('--tt-combo-overlap', `${overlap}px`);
    bottomWrap.append(buildSliderSection({ ...block, title: '' }, opts, doc));

    combo.append(topBox, bottomWrap);
    wrap.append(combo);
  }

  const customW = Number(block.widthPx), customH = Number(block.heightPx);
  wrap.style.maxWidth = '100%';
  wrap.style.boxSizing = 'border-box';
  if (Number.isFinite(customW) && customW >= 80) wrap.style.width = `${Math.round(Math.min(1600, customW))}px`;
  if (Number.isFinite(customH) && customH >= 60) {
    const h = Math.round(Math.min(1200, customH));
    const mb = wrap.querySelector?.('.tt-mzb-media-box');
    if (mb && Number.isFinite(customW) && customW >= 80 && block.lockRatio !== false) {
      mb.style.aspectRatio = `${Math.round(customW)}/${h}`;
      mb.style.maxHeight = `${h}px`;
    } else if (mb) {
      mb.style.aspectRatio = 'auto';
      mb.style.height = `${h}px`;
    } else {
      wrap.style.minHeight = `${h}px`;
    }
  }
  return wrap;
}

export const SLOT_ANCHOR_PREFIX = 'slot::';
export function makeSlotAnchorKey(scope, slot, position = 'after') {
  const sl = String(slot || '').trim();
  return sl ? `${SLOT_ANCHOR_PREFIX}${String(scope || 'global').trim()}::${sl}::${position === 'before' ? 'before' : 'after'}` : '';
}
export function parseSlotAnchorKey(key) {
  const s = String(key || '');
  if (!s.startsWith(SLOT_ANCHOR_PREFIX)) return null;
  const p = s.slice(SLOT_ANCHOR_PREFIX.length).split('::');
  return p.length >= 3 && p[1] ? { scope: p[0] || 'global', slot: p[1], position: p[2] === 'before' ? 'before' : 'after' } : null;
}

export function syncSlotAnchoredMediaBlocks(doc = globalThis.document, dynamicZones = {}, opts = {}) {
  if (!doc || typeof doc.querySelectorAll !== 'function') return;
  const dz = (dynamicZones && typeof dynamicZones === 'object') ? dynamicZones : {};
  const esc = (v) => String(v).replace(/[^a-zA-Z0-9_.-]/g, (c) => `\\${c.codePointAt(0).toString(16)} `);
  const activeKeys = new Set();
  for (const [key, blocks] of Object.entries(dz)) {
    const info = parseSlotAnchorKey(key);
    if (!info || !Array.isArray(blocks) || !blocks.length) continue;
    const sc = esc(info.scope), sl = esc(info.slot);
    const target = doc.querySelector(`[data-tt-scope="${sc}"] [data-tt-slot="${sl}"],[data-tt-scope="${sc}"][data-tt-slot="${sl}"]`) || doc.querySelector(`[data-tt-slot="${sl}"]`);
    if (!target || !target.parentNode || target.closest?.('[data-tt-ve-chrome]')) continue;
    activeKeys.add(key);
    let host = doc.querySelector(`[data-tt-slot-anchor-host="${esc(key)}"]`);
    if (!host) {
      host = el('div', undefined, 'tt-dyn-anchor tt-slot-anchor-host', doc);
      host.setAttribute('data-tt-slot-anchor-host', key);
      host.setAttribute('data-tt-anchor-pos', info.position);
    }
    const ref = info.position === 'before' ? target : target.nextSibling;
    if (host.parentNode !== target.parentNode || host.nextSibling !== ref) target.parentNode.insertBefore(host, ref);
    renderDynamicAnchorInto(host, key, dz, { ...opts, doc, _skipSlotSync: true });
  }
  for (const stale of doc.querySelectorAll('[data-tt-slot-anchor-host]')) {
    if (!activeKeys.has(stale.getAttribute('data-tt-slot-anchor-host'))) { preDisposeMediaInPane(stale); stale.remove(); }
  }
}

export function renderDynamicAnchorInto(anchorEl, anchorId, dynamicZones = {}, opts = {}) {
  if (!anchorEl) return anchorEl;
  const doc = opts.doc || anchorEl.ownerDocument || globalThis.document;
  ensureMediaRuntimeCss(doc);
  anchorEl.setAttribute('data-tt-anchor', anchorId);
  anchorEl.classList.add('tt-dyn-anchor');
  preDisposeMediaInPane(anchorEl);
  anchorEl.replaceChildren();

  const blocks = Array.isArray(dynamicZones?.[anchorId]) ? dynamicZones[anchorId] : [];
  let visibleCount = 0;
  for (const blk of blocks) {
    const node = renderMediaBlockElement(blk, { ...opts, doc });
    if (node) {
      anchorEl.append(node);
      visibleCount++;
    }
  }
  anchorEl.classList.toggle('is-empty', visibleCount === 0);
  anchorEl.classList.toggle('is-editing', Boolean(opts.editMode));
  if (!opts._skipSlotSync) syncSlotAnchoredMediaBlocks(doc, dynamicZones, opts);
  return anchorEl;
}

export function createDynamicAnchor(anchorId, dynamicZones = {}, opts = {}) {
  const doc = opts.doc || globalThis.document;
  const host = el('div', undefined, 'tt-dyn-anchor', doc);
  return renderDynamicAnchorInto(host, anchorId, dynamicZones, { ...opts, doc });
}
