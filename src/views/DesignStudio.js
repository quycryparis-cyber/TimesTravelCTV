/* TimesTravelCTV v2.0 | Màn hình Design Studio trực quan cho Quản trị viên (Founder/Admin).
 * Chèn 1 ảnh / nhiều ảnh / video, chọn hiệu ứng chuyển động (Slide / Fade / Ken Burns), quản lý Khuyến mãi hot,
 * Cảnh báo Stop Sales, Ảnh từng Khách sạn, Quỹ phòng, Vé đoàn và Duyệt Hộp thư Gmail (Thủ công 0đ hoặc API AI). */
import { normalizeMediaUrl } from '../FirestoreCatalog.js';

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

async function compressImageFile(file, maxW = 1100, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error('Không đọc được ảnh.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(Error('Định dạng ảnh không hợp lệ.'));
      img.onload = () => {
        const scale = Math.min(1, maxW / Math.max(img.width || 1, 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        const out = canvas.toDataURL('image/jpeg', quality);
        resolve(out);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function makeMediaPicker(labelText, initialUrl, onChange) {
  const wrap = el('div', undefined, 'ds-media-picker');
  const lbl = el('label', labelText);
  const row = el('div', undefined, 'ds-media-row');
  const urlInput = el('input');
  urlInput.type = 'text';
  urlInput.placeholder = 'Dán link ảnh / link Google Drive / link video MP4 hoặc YouTube…';
  urlInput.value = initialUrl || '';
  urlInput.oninput = () => onChange(normalizeMediaUrl(urlInput.value) || urlInput.value.trim());

  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.hidden = true;
  const pickBtn = btn('📤 Tải ảnh từ máy', () => fileInput.click(), 'action soft ds-upload-btn');
  fileInput.onchange = async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    pickBtn.disabled = true; pickBtn.textContent = 'Đang nén ảnh…';
    try {
      const dataUrl = await compressImageFile(f, 960, 0.74);
      urlInput.value = dataUrl;
      onChange(dataUrl);
    } catch (e) {
      alert(e.message || 'Không xử lý được ảnh.');
    } finally {
      pickBtn.disabled = false; pickBtn.textContent = '📤 Tải ảnh từ máy';
      fileInput.value = '';
    }
  };
  row.append(urlInput, pickBtn, fileInput);
  lbl.append(row);
  wrap.append(lbl);
  return { wrap, urlInput };
}

export function renderDesignStudio(container, ctx) {
  container.replaceChildren();
  const state = {
    tab: ctx.initialTab || 'banners',
    design: structuredClone(ctx.siteContent.design || { heroEnabled: true, heroEffect: 'slide', heroAutoplayMs: 5000, heroSlides: [], hotelMedia: {}, aiMailConfig: { enabled: false, provider: 'manual' } }),
    deals: structuredClone(ctx.siteContent.deals || []),
    inventory: structuredClone(ctx.siteContent.inventory || []),
    flights: structuredClone(ctx.siteContent.flights || []),
    mailInbox: [],
    selectedHotelId: ctx.hotels?.[0]?.id || '',
    hotelQuery: '',
    status: ''
  };
  state.design.heroSlides ||= [];
  state.design.hotelMedia ||= {};
  state.design.aiMailConfig ||= { enabled: false, provider: 'manual' };

  const statusBar = el('p', '', 'p4note ds-status');
  statusBar.setAttribute('role', 'status');
  const setStatus = (msg) => { state.status = msg; statusBar.textContent = msg; };

  const persistAll = async (which) => {
    setStatus('Đang lưu thay đổi lên máy chủ Firestore (cập nhật ngay cho toàn bộ CTV)…');
    try {
      const token = await ctx.getAdminToken();
      if (!token) {
        setStatus('Cần đăng nhập bằng tài khoản Founder Admin (book.timestravel@gmail.com) để lưu trực tiếp lên Firestore.');
        return false;
      }
      if (which === 'design' || which === 'all') await ctx.firestore.saveDesign(state.design, token);
      if (which === 'deals' || which === 'all') await ctx.firestore.saveDeals(state.deals, token);
      if (which === 'inventory' || which === 'all') await ctx.firestore.saveInventory(state.inventory, token);
      if (which === 'flights' || which === 'all') await ctx.firestore.saveFlights(state.flights, token);
      ctx.onUpdated({ design: state.design, deals: state.deals, inventory: state.inventory, flights: state.flights });
      setStatus('✅ Đã lưu thành công! Giao diện mới đã có hiệu lực tức thì với toàn bộ CTV.');
      return true;
    } catch (e) {
      setStatus('❌ Chưa lưu được: ' + (e?.status === 403 ? 'Tài khoản hiện tại không phải Founder Admin (book.timestravel@gmail.com).' : (e?.message || 'Lỗi kết nối.')));
      return false;
    }
  };

  const tabs = [
    ['banners', '🖼️ Khung Banner & Slider'],
    ['deals', '🔥 Khuyến mãi Hot & Stop Sales'],
    ['hotels', '🏨 Ảnh & Video Khách sạn'],
    ['supply', '🔑 Quỹ phòng & ✈️ Vé đoàn'],
    ['mail', '📬 Quét Gmail & Tùy chọn AI']
  ];

  const tabBar = el('div', undefined, 'p4controls ds-tabs');
  const body = el('div', undefined, 'ds-body');

  const drawTabs = () => {
    tabBar.replaceChildren();
    for (const [k, label] of tabs) {
      tabBar.append(btn(label, () => { state.tab = k; draw(); }, state.tab === k ? 'action p4primary' : 'action soft'));
    }
  };

  const hotelSelect = (selectedId, onChange) => {
    const sel = el('select');
    const empty = el('option', '— Không gắn khách sạn cụ thể —'); empty.value = '';
    sel.append(empty);
    for (const h of (ctx.hotels || [])) {
      const o = el('option', `${h.hotelName}${h.province ? ' · ' + h.province : ''}`);
      o.value = h.id;
      sel.append(o);
    }
    sel.value = selectedId || '';
    sel.onchange = () => onChange(sel.value);
    return sel;
  };

  /* TAB 1: HERO BANNER & SLIDER */
  function renderBannersTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', 'Khung Banner / Slider đầu trang (Chèn ảnh, nhiều ảnh, video & hiệu ứng)'),
      btn('💾 Lưu cấu hình Banner lên web', () => persistAll('design'), 'action p4primary')
    );
    box.append(head);

    const cfgGrid = el('div', undefined, 'p4grid');
    const lTitle = el('label', 'Tiêu đề thanh trên (Header)');
    const iTitle = el('input'); iTitle.value = state.design.brandTitle || 'BẢNG GIÁ CTV TIMES TRAVEL';
    iTitle.oninput = () => { state.design.brandTitle = iTitle.value; };
    lTitle.append(iTitle);

    const lHot = el('label', 'Hotline hỗ trợ nhanh');
    const iHot = el('input'); iHot.value = state.design.hotline || '0969.024.222';
    iHot.oninput = () => { state.design.hotline = iHot.value; };
    lHot.append(iHot);

    const lEff = el('label', 'Hiệu ứng chuyển động khung Slider');
    const sEff = el('select');
    for (const [v, t] of [['slide', 'Trượt ngang mượt (Slide)'], ['fade', 'Chuyển cảnh mờ dần (Fade)'], ['kenburns', 'Phóng nhẹ điện ảnh (Ken Burns Zoom)']]) {
      const o = el('option', t); o.value = v; sEff.append(o);
    }
    sEff.value = state.design.heroEffect || 'slide';
    sEff.onchange = () => { state.design.heroEffect = sEff.value; };
    lEff.append(sEff);

    const lAuto = el('label', 'Tốc độ tự chạy Slide');
    const sAuto = el('select');
    for (const [v, t] of [[3500, 'Nhanh (3,5 giây)'], [5000, 'Tiêu chuẩn (5 giây)'], [8000, 'Chậm (8 giây)'], [0, 'Tắt tự chạy']]) {
      const o = el('option', t); o.value = String(v); sAuto.append(o);
    }
    sAuto.value = String(state.design.heroAutoplayMs ?? 5000);
    sAuto.onchange = () => { state.design.heroAutoplayMs = Number(sAuto.value); };
    lAuto.append(sAuto);

    cfgGrid.append(lTitle, lHot, lEff, lAuto);
    box.append(cfgGrid);

    const chk = el('label', undefined, 'tt-check-row');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = state.design.heroEnabled !== false;
    cb.onchange = () => { state.design.heroEnabled = cb.checked; };
    chk.append(cb, el('span', 'Hiển thị khung Banner / Slider đầu trang chủ'));
    box.append(chk);

    const addBar = el('div', undefined, 'p4controls');
    addBar.append(
      btn('➕ Thêm khung Ảnh mới', () => {
        state.design.heroSlides.push({
          id: 'slide-' + Date.now(), badge: 'ƯU ĐÃI TIMES TRAVEL', title: 'Tiêu đề chương trình mới',
          subtitle: 'Mô tả ngắn gọn ưu đãi nổi bật…', mediaType: 'image', mediaUrl: '', ctaText: 'Xem bảng giá', hotelId: '',
          accent: 'linear-gradient(125deg,#7D1643 0%,#B82463 52%,#EB669B 100%)'
        });
        draw();
      }, 'action soft'),
      btn('🎬 Thêm khung Video (MP4 / YouTube)', () => {
        state.design.heroSlides.push({
          id: 'slide-' + Date.now(), badge: 'VIDEO GIỚI THIỆU', title: 'Video trải nghiệm Resort nổi bật',
          subtitle: 'Dán link YouTube hoặc link file MP4 bên dưới.', mediaType: 'video', mediaUrl: '', ctaText: 'Xem chi tiết', hotelId: ''
        });
        draw();
      }, 'action soft')
    );
    box.append(addBar);

    for (const [idx, sl] of state.design.heroSlides.entries()) {
      const card = el('article', undefined, 'p4block ds-slide-card');
      const top = el('div', undefined, 'ds-sec-head');
      top.append(
        el('h3', `Khung #${idx + 1} (${sl.mediaType === 'video' ? '🎬 Video' : '🖼️ Ảnh / Banner'})`),
        (() => {
          const g = el('div', undefined, 'p4controls');
          if (idx > 0) g.append(btn('↑ Lên', () => { [state.design.heroSlides[idx - 1], state.design.heroSlides[idx]] = [sl, state.design.heroSlides[idx - 1]]; draw(); }));
          if (idx < state.design.heroSlides.length - 1) g.append(btn('↓ Xuống', () => { [state.design.heroSlides[idx + 1], state.design.heroSlides[idx]] = [sl, state.design.heroSlides[idx + 1]]; draw(); }));
          g.append(btn('🗑️ Xóa khung', () => { state.design.heroSlides.splice(idx, 1); draw(); }));
          return g;
        })()
      );
      card.append(top);

      const g = el('div', undefined, 'p4grid');
      const fBadge = el('label', 'Nhãn nhỏ (Badge)'); const iB = el('input'); iB.value = sl.badge || ''; iB.oninput = () => { sl.badge = iB.value; }; fBadge.append(iB);
      const fTitle = el('label', 'Tiêu đề lớn'); const iT = el('input'); iT.value = sl.title || ''; iT.oninput = () => { sl.title = iT.value; }; fTitle.append(iT);
      const fSub = el('label', 'Mô tả ngắn'); const iS = el('input'); iS.value = sl.subtitle || ''; iS.oninput = () => { sl.subtitle = iS.value; }; fSub.append(iS);
      const fType = el('label', 'Loại nội dung');
      const sType = el('select');
      for (const [v, t] of [['image', 'Ảnh / Poster'], ['video', 'Video (YouTube / MP4)']]) { const o = el('option', t); o.value = v; sType.append(o); }
      sType.value = sl.mediaType || 'image'; sType.onchange = () => { sl.mediaType = sType.value; };
      fType.append(sType);
      const fHotel = el('label', 'Bấm vào mở khách sạn'); fHotel.append(hotelSelect(sl.hotelId, v => { sl.hotelId = v; }));
      const fCta = el('label', 'Chữ trên nút bấm'); const iC = el('input'); iC.value = sl.ctaText || 'Xem bảng giá'; iC.oninput = () => { sl.ctaText = iC.value; }; fCta.append(iC);
      g.append(fBadge, fTitle, fSub, fType, fHotel, fCta);
      card.append(g);

      const picker = makeMediaPicker(sl.mediaType === 'video' ? 'Link Video (YouTube / MP4)' : 'Ảnh Banner (Tải từ máy hoặc dán link ảnh / Google Drive)', sl.mediaUrl, val => { sl.mediaUrl = val; });
      card.append(picker.wrap);
      if (sl.mediaUrl && sl.mediaType !== 'video') {
        const prev = el('img', undefined, 'ds-thumb-preview');
        prev.src = normalizeMediaUrl(sl.mediaUrl) || sl.mediaUrl;
        prev.alt = sl.title || 'Preview';
        card.append(prev);
      }
      box.append(card);
    }
    return box;
  }

  /* TAB 2: HOT DEALS & STOP SALES */
  function renderDealsTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', 'Khuyến mãi Hot · Ưu đãi đang bán · Cảnh báo Stop Sales'),
      btn('💾 Lưu danh sách Ưu đãi lên web', () => persistAll('deals'), 'action p4primary')
    );
    box.append(head);
    const bar = el('div', undefined, 'p4controls');
    bar.append(
      btn('➕ Thêm thẻ Khuyến mãi Hot', () => {
        state.deals.unshift({ id: 'deal-' + Date.now(), badge: 'GIÁ HOT', kind: 'HOT_DEAL', title: 'Tên chương trình ưu đãi mới', summary: 'Mô tả ngắn điều kiện & mức giá…', validUntil: '31/12/2026', hotelId: '', imageUrl: '', active: true, createdAt: new Date().toISOString() });
        draw();
      }, 'action soft'),
      btn('🚫 Thêm cảnh báo Stop Sales', () => {
        state.deals.unshift({ id: 'stop-' + Date.now(), badge: 'STOP SALES', kind: 'STOP_SALES', title: 'Thông báo dừng bán phòng', summary: 'Khách sạn thông báo Stop Sales các ngày lễ/cuối tuần…', validUntil: '', stopDates: '', hotelId: '', imageUrl: '', active: true, createdAt: new Date().toISOString() });
        draw();
      }, 'action soft')
    );
    box.append(bar);

    for (const [idx, d] of state.deals.entries()) {
      const card = el('article', undefined, 'p4block ds-slide-card');
      const top = el('div', undefined, 'ds-sec-head');
      top.append(
        el('h3', `${d.kind === 'STOP_SALES' ? '🚫 STOP SALES' : '🔥 ƯU ĐÃI'} · ${d.title || 'Chưa đặt tên'}`),
        btn('🗑️ Xóa', () => { state.deals.splice(idx, 1); draw(); })
      );
      card.append(top);
      const g = el('div', undefined, 'p4grid');
      const fKind = el('label', 'Phân loại');
      const sK = el('select');
      for (const [v, t] of [['HOT_DEAL', 'Khuyến mãi hot / Ưu đãi'], ['STOP_SALES', 'Cảnh báo Stop Sales (gắn nhãn đỏ lên KS)']]) { const o = el('option', t); o.value = v; sK.append(o); }
      sK.value = d.kind || 'HOT_DEAL'; sK.onchange = () => { d.kind = sK.value; if (d.kind === 'STOP_SALES') d.badge = 'STOP SALES'; draw(); };
      fKind.append(sK);

      const fBadge = el('label', 'Huy hiệu (Badge)');
      const sB = el('select');
      for (const b of ['GIÁ HOT', 'QUỸ LỄ TẾT', 'QUỸ TẾT', 'SPECIAL DEAL', 'FLASH SALE', 'STOP SALES', 'MỚI']) { const o = el('option', b); o.value = b; sB.append(o); }
      sB.value = d.badge || 'GIÁ HOT'; sB.onchange = () => { d.badge = sB.value; };
      fBadge.append(sB);

      const fTitle = el('label', 'Tiêu đề thẻ'); const iT = el('input'); iT.value = d.title || ''; iT.oninput = () => { d.title = iT.value; }; fTitle.append(iT);
      const fValid = el('label', d.kind === 'STOP_SALES' ? 'Các ngày Stop Sales' : 'Hạn đặt / lưu trú');
      const iV = el('input'); iV.value = d.kind === 'STOP_SALES' ? (d.stopDates || d.validUntil || '') : (d.validUntil || '');
      iV.oninput = () => { if (d.kind === 'STOP_SALES') d.stopDates = iV.value; else d.validUntil = iV.value; };
      fValid.append(iV);

      const fHotel = el('label', 'Gắn với Khách sạn'); fHotel.append(hotelSelect(d.hotelId, v => { d.hotelId = v; }));
      g.append(fKind, fBadge, fTitle, fValid, fHotel);
      card.append(g);

      const fSum = el('label', 'Nội dung hiển thị (tuyệt đối không ghi giá NET)');
      const tSum = el('textarea'); tSum.rows = 2; tSum.value = d.summary || ''; tSum.oninput = () => { d.summary = tSum.value; };
      fSum.append(tSum); card.append(fSum);

      const picker = makeMediaPicker('Ảnh minh họa thẻ (Tải từ máy hoặc dán link ảnh)', d.imageUrl, val => { d.imageUrl = val; });
      card.append(picker.wrap);
      box.append(card);
    }
    return box;
  }

  /* TAB 3: HOTEL MEDIA GALLERY (302 KS) */
  function renderHotelMediaTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', 'Gắn Ảnh đại diện, Thư viện nhiều ảnh & Video cho từng Khách sạn'),
      btn('💾 Lưu Thư viện Ảnh KS lên web', () => persistAll('design'), 'action p4primary')
    );
    box.append(head);

    const fSearch = el('label', 'Tìm nhanh khách sạn trong 302 KS');
    const iQ = el('input'); iQ.placeholder = 'Gõ tên khách sạn (vd: Citadines, Shilla, Dusit)…'; iQ.value = state.hotelQuery;
    fSearch.append(iQ);

    const sel = el('select');
    const fillSelect = () => {
      sel.replaceChildren();
      const q = (state.hotelQuery || '').toLowerCase();
      const matched = (ctx.hotels || []).filter(h => !q || `${h.hotelName} ${h.province}`.toLowerCase().includes(q)).slice(0, 80);
      for (const h of matched) {
        const hasM = Boolean(state.design.hotelMedia[h.id]?.thumbnail || state.design.hotelMedia[h.id]?.gallery?.length);
        const o = el('option', `${hasM ? '🖼️ ' : ''}${h.hotelName} · ${h.province || ''}`);
        o.value = h.id; sel.append(o);
      }
      if (matched.length && !matched.some(x => x.id === state.selectedHotelId)) state.selectedHotelId = matched[0].id;
      sel.value = state.selectedHotelId;
    };
    fillSelect();
    iQ.oninput = () => { state.hotelQuery = iQ.value; fillSelect(); drawEditor(); };
    sel.onchange = () => { state.selectedHotelId = sel.value; drawEditor(); };

    const fSel = el('label', 'Chọn khách sạn cần thiết kế ảnh/video'); fSel.append(sel);
    const grid = el('div', undefined, 'p4grid'); grid.append(fSearch, fSel);
    box.append(grid);

    const editorHost = el('div');
    box.append(editorHost);

    function drawEditor() {
      editorHost.replaceChildren();
      const hid = state.selectedHotelId;
      const hotel = (ctx.hotels || []).find(h => h.id === hid);
      if (!hotel) return;
      state.design.hotelMedia[hid] ||= { thumbnail: '', gallery: [], videoUrl: '', bestSeller: false, isNew: false, stopNote: '' };
      const hm = state.design.hotelMedia[hid];
      hm.gallery ||= [];

      const card = el('article', undefined, 'p4block');
      card.append(el('h3', `${hotel.hotelName} (${hotel.province || hotel.area || ''})`));

      const badgesRow = el('div', undefined, 'p4controls');
      const mkCheck = (label, key) => {
        const l = el('label', undefined, 'tt-check-row');
        const c = el('input'); c.type = 'checkbox'; c.checked = Boolean(hm[key]);
        c.onchange = () => { hm[key] = c.checked; };
        l.append(c, el('span', label)); return l;
      };
      badgesRow.append(mkCheck('Gắn nhãn ⭐ BEST SELLER', 'bestSeller'), mkCheck('Gắn nhãn ✨ Mới cập nhật', 'isNew'));
      card.append(badgesRow);

      const fStop = el('label', 'Dải cảnh báo Stop Sales riêng cho KS này (để trống nếu bình thường)');
      const iStop = el('input'); iStop.placeholder = 'VD: Stop Sales 24/12 – 02/01 hạng Deluxe Ocean'; iStop.value = hm.stopNote || '';
      iStop.oninput = () => { hm.stopNote = iStop.value; };
      fStop.append(iStop); card.append(fStop);

      const thumbPicker = makeMediaPicker('Ảnh đại diện (hiện ở cột trái & ảnh chính)', hm.thumbnail, val => { hm.thumbnail = val; drawEditor(); });
      card.append(thumbPicker.wrap);
      if (hm.thumbnail) {
        const img = el('img', undefined, 'ds-thumb-preview'); img.src = normalizeMediaUrl(hm.thumbnail) || hm.thumbnail; card.append(img);
      }

      const fVid = el('label', 'Link Video giới thiệu khách sạn (YouTube / MP4 — tùy chọn)');
      const iVid = el('input'); iVid.placeholder = 'https://www.youtube.com/watch?v=...'; iVid.value = hm.videoUrl || '';
      iVid.oninput = () => { hm.videoUrl = iVid.value.trim(); };
      fVid.append(iVid); card.append(fVid);

      card.append(el('h4', `Thư viện nhiều ảnh khách sạn (${hm.gallery.length} ảnh — hiển thị lưới đẹp như Bảo An Travel)`));
      const multiInput = el('input'); multiInput.type = 'file'; multiInput.accept = 'image/*'; multiInput.multiple = true; multiInput.hidden = true;
      const addMultiBtn = btn('📤 Tải nhiều ảnh cùng lúc từ máy', () => multiInput.click(), 'action soft');
      multiInput.onchange = async () => {
        const files = [...(multiInput.files || [])].slice(0, 8);
        if (!files.length) return;
        addMultiBtn.disabled = true; addMultiBtn.textContent = 'Đang nén ' + files.length + ' ảnh…';
        for (const f of files) {
          try {
            const url = await compressImageFile(f, 840, 0.72);
            hm.gallery.push(url);
            if (!hm.thumbnail) hm.thumbnail = url;
          } catch (_) {}
        }
        addMultiBtn.disabled = false; addMultiBtn.textContent = '📤 Tải nhiều ảnh cùng lúc từ máy';
        multiInput.value = '';
        drawEditor();
      };
      const addLinkRow = el('div', undefined, 'p4controls');
      const linkIn = el('input'); linkIn.placeholder = 'Hoặc dán link ảnh / Google Drive rồi bấm Thêm…';
      addLinkRow.append(linkIn, btn('➕ Thêm link ảnh', () => {
        const u = normalizeMediaUrl(linkIn.value);
        if (u) { hm.gallery.push(u); if (!hm.thumbnail) hm.thumbnail = u; linkIn.value = ''; drawEditor(); }
      }), addMultiBtn, multiInput);
      card.append(addLinkRow);

      const galGrid = el('div', undefined, 'ds-gallery-grid');
      hm.gallery.forEach((src, i) => {
        const item = el('div', undefined, 'ds-gal-item');
        const im = el('img'); im.src = src; im.alt = 'Ảnh ' + (i + 1);
        item.append(im, btn('✕', () => { hm.gallery.splice(i, 1); drawEditor(); }, 'action soft ds-gal-del'));
        galGrid.append(item);
      });
      card.append(galGrid);
      editorHost.append(card);
    }
    drawEditor();
    return box;
  }

  /* TAB 4: QUỸ PHÒNG SẴN & VÉ ĐOÀN */
  function renderSupplyTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', 'Quản lý bảng Quỹ phòng sẵn & Vé máy bay đoàn'),
      btn('💾 Lưu Quỹ phòng & Vé đoàn', async () => { await persistAll('inventory'); await persistAll('flights'); }, 'action p4primary')
    );
    box.append(head);

    box.append(el('h3', `🔑 Quỹ phòng sẵn (${state.inventory.length} quỹ)`));
    box.append(btn('➕ Thêm quỹ phòng sẵn mới', () => {
      state.inventory.unshift({
        id: 'inv-' + Date.now(),
        title: 'Quỹ Phòng Sẵn — Đà Nẵng Tết 2027',
        province: 'Đà Nẵng',
        roomType: 'Deluxe Ocean',
        perks: 'Bao gồm ăn sáng buffet & đón tiễn sân bay từ 2 đêm',
        updatedAt: new Date().toISOString(),
        rowsText: '24/12/2026 | 5 | 2900000\n25/12/2026 | 4 | 2900000\n26/12/2026 | 3 | 3500000'
      });
      draw();
    }));
    state.inventory.forEach((inv, idx) => {
      const c = el('article', undefined, 'p4block');
      c.append(el('div', undefined, 'ds-sec-head'));
      const g = el('div', undefined, 'p4grid');
      const mk = (l, k) => { const lb = el('label', l); const ip = el('input'); ip.value = inv[k] || ''; ip.oninput = () => { inv[k] = ip.value; }; lb.append(ip); return lb; };
      g.append(mk('Tên quỹ phòng', 'title'), mk('Điểm đến / Tỉnh', 'province'), mk('Hạng phòng', 'roomType'), mk('Quyền lợi kèm theo', 'perks'));
      c.append(g);
      const lr = el('label', 'Danh sách đêm (mỗi dòng: Ngày | Số phòng | Giá bán VNĐ)');
      const ta = el('textarea'); ta.rows = 3; ta.value = inv.rowsText || ''; ta.oninput = () => { inv.rowsText = ta.value; };
      lr.append(ta); c.append(lr, btn('🗑️ Xóa quỹ này', () => { state.inventory.splice(idx, 1); draw(); }));
      box.append(c);
    });

    box.append(el('h3', `✈️ Vé máy bay đoàn khứ hồi (${state.flights.length} chặng)`));
    box.append(btn('➕ Thêm chặng vé đoàn mới', () => {
      state.flights.unshift({
        id: 'flt-' + Date.now(),
        route: 'Hà Nội ⇄ Đà Nẵng',
        airline: 'Vietnam Airlines / Bamboo',
        updatedAt: new Date().toISOString(),
        rowsText: 'T6 18/12 | VN163 07:15 | T2 21/12 | VN164 14:05 | 10 | 2850000\nT5 24/12 | VN163 07:15 | CN 27/12 | VN164 14:05 | 15 | 2950000'
      });
      draw();
    }));
    state.flights.forEach((fl, idx) => {
      const c = el('article', undefined, 'p4block');
      const g = el('div', undefined, 'p4grid');
      const mk = (l, k) => { const lb = el('label', l); const ip = el('input'); ip.value = fl[k] || ''; ip.oninput = () => { fl[k] = ip.value; }; lb.append(ip); return lb; };
      g.append(mk('Chặng bay (VD: Hà Nội ⇄ Phú Quốc)', 'route'), mk('Hãng hàng không', 'airline'));
      c.append(g);
      const lr = el('label', 'Lịch bay (mỗi dòng: Ngày đi | Chuyến đi | Ngày về | Chuyến về | Số chỗ | Giá/khách VNĐ)');
      const ta = el('textarea'); ta.rows = 3; ta.value = fl.rowsText || ''; ta.oninput = () => { fl.rowsText = ta.value; };
      lr.append(ta); c.append(lr, btn('🗑️ Xóa chặng bay', () => { state.flights.splice(idx, 1); draw(); }));
      box.append(c);
    });
    return box;
  }

  /* TAB 5: GMAIL INBOX WATCHER + OPTIONAL AI TOGGLE + CHATGPT QUICK PASTE */
  function renderMailTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', '📬 Tự quét Gmail Ưu đãi & Stop Sales (Thủ công 0đ hoặc Nối API AI)'),
      btn('🔄 Tải hộp thư chờ duyệt', async () => {
        setStatus('Đang tải danh sách thư quét từ Gmail…');
        try {
          const tok = await ctx.getAdminToken();
          state.mailInbox = tok ? await ctx.firestore.listMailInbox(tok) : [];
          setStatus(`Đã tải ${state.mailInbox.length} thư trong hàng chờ duyệt.`);
          draw();
        } catch (e) { setStatus('Chưa tải được hộp thư: ' + (e?.message || 'cần đăng nhập Founder Admin')); }
      }, 'action soft')
    );
    box.append(head);

    // Optional AI toggle card
    const aiCard = el('article', undefined, 'p4block');
    aiCard.append(el('h3', '⚙️ Tùy chọn chế độ lọc Email (Thủ công 0đ vs Nối API AI)'));
    const aiChk = el('label', undefined, 'tt-check-row');
    const aiCb = el('input'); aiCb.type = 'checkbox'; aiCb.checked = state.design.aiMailConfig.enabled === true;
    aiCb.onchange = () => {
      state.design.aiMailConfig.enabled = aiCb.checked;
      state.design.aiMailConfig.provider = aiCb.checked ? (state.design.aiMailConfig.provider === 'manual' ? 'openai' : state.design.aiMailConfig.provider) : 'manual';
      draw();
    };
    aiChk.append(aiCb, el('span', 'Bật chế độ Nối API AI (OpenAI ChatGPT / Gemini) — Tắt để chạy Thủ công 0đ hoàn toàn miễn phí'));
    aiCard.append(aiChk);
    if (state.design.aiMailConfig.enabled) {
      const lProv = el('label', 'Nhà cung cấp API AI (API Key lưu bảo mật trong Sheet 3 → Menu "Cài đặt Quét Gmail", không lưu trên trình duyệt)');
      const sProv = el('select');
      for (const [v, t] of [['openai', 'OpenAI ChatGPT (gpt-4o-mini)'], ['gemini', 'Google Gemini (gemini-2.0-flash)']]) { const o = el('option', t); o.value = v; sProv.append(o); }
      sProv.value = state.design.aiMailConfig.provider || 'openai';
      sProv.onchange = () => { state.design.aiMailConfig.provider = sProv.value; };
      lProv.append(sProv); aiCard.append(lProv);
    } else {
      aiCard.append(el('p', 'Đang chạy Chế độ Thủ công (0đ): Apps Script tự quét Gmail mỗi 15 phút theo từ khóa Promotion / Flash Sale / Stop Sales, lọc bỏ mail rác và đưa vào danh sách bên dưới để chị bấm duyệt 1 chạm lên web.', 'p4note'));
    }
    aiCard.append(btn('💾 Lưu tùy chọn chế độ quét', () => persistAll('design'), 'action soft'));
    box.append(aiCard);

    // Quick Paste from Sister Linh's own ChatGPT Pro / Email
    const quickCard = el('article', undefined, 'p4block');
    quickCard.append(
      el('h3', '📋 Dán nhanh từ Email hoặc Trợ lý ChatGPT Pro của chị Linh (Đẩy lên web 1 chạm)'),
      el('p', 'Dán nội dung khuyến mãi hoặc thông báo Stop Sales vào đây — hệ thống tự nhận diện loại (Ưu đãi hot / Stop Sales), tự khớp khách sạn và đẩy ngay lên web.', 'p4note')
    );
    const qTa = el('textarea'); qTa.rows = 3; qTa.placeholder = 'Ví dụ: STOP SALES Citadines Marina Hạ Long ngày 24/12 - 02/01 hạng Deluxe Ocean… HOẶC Promotion Shilla Monogram giảm 15% đặt đến 31/01/2027…';
    quickCard.append(qTa, btn('⚡ Bóc tách & Đẩy ngay lên Khuyến mãi Hot / Stop Sales', async () => {
      const raw = qTa.value.trim();
      if (!raw) return;
      const isStop = /stop\s*sal|dừng\s*bán|hết\s*phòng|full\s*phòng|blackout/i.test(raw);
      const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
      const matched = (ctx.hotels || []).find(h => {
        const key = norm(h.hotelName).replace(/\b(hotel|resort|spa|5\*|4\*|3\*)\b/g, '').trim();
        return key.length >= 6 && norm(raw).includes(key.slice(0, 14));
      });
      const firstLine = raw.split(/\r?\n/)[0].slice(0, 110);
      state.deals.unshift({
        id: (isStop ? 'stop-' : 'deal-') + Date.now(),
        badge: isStop ? 'STOP SALES' : 'GIÁ HOT',
        kind: isStop ? 'STOP_SALES' : 'HOT_DEAL',
        title: firstLine,
        summary: raw.slice(0, 260),
        stopDates: isStop ? (raw.match(/\d{1,2}[\/.-]\d{1,2}(?:[\/.-]20\d{2})?/g) || []).join(', ') : '',
        validUntil: !isStop ? (raw.match(/\d{1,2}[\/.-]\d{1,2}[\/.-]20\d{2}/)?.[0] || '') : '',
        hotelId: matched?.id || '',
        imageUrl: matched?.id ? (state.design.hotelMedia[matched.id]?.thumbnail || '') : '',
        active: true,
        createdAt: new Date().toISOString()
      });
      qTa.value = '';
      await persistAll('deals');
      draw();
    }, 'action p4primary'));
    box.append(quickCard);

    // Pending Mail Inbox list
    const listWrap = el('div');
    const pending = state.mailInbox.filter(m => m.status !== 'DISMISSED');
    if (!pending.length) {
      listWrap.append(el('p', 'Chưa có thư mới trong hàng chờ (bấm "Tải hộp thư chờ duyệt" hoặc chạy "Quét Gmail ngay" trên Sheet 3).', 'p4note'));
    } else {
      for (const m of pending) {
        const mc = el('article', undefined, 'p4block');
        mc.append(
          el('span', `${m.badge || m.kind} · ${m.sourceMode || 'manual'} · ${m.status}`, m.kind === 'STOP_SALES' ? 'tt-contact-badge' : 'tt-ref-badge'),
          el('h3', m.title || 'Thư ưu đãi'),
          el('p', m.summary || '', 'p4text')
        );
        if (m.hotelName) mc.append(el('p', 'Khách sạn khớp: ' + m.hotelName, 'p4note'));
        if (m.stopDates) mc.append(el('p', 'Ngày Stop Sales: ' + m.stopDates, 'p4note'));
        const actions = el('div', undefined, 'p4controls');
        if (m.status !== 'APPROVED') {
          actions.append(btn('✅ Duyệt & Đẩy lên Web (1 chạm)', async () => {
            state.deals.unshift({
              id: 'from-' + m.id,
              badge: m.badge || (m.kind === 'STOP_SALES' ? 'STOP SALES' : 'GIÁ HOT'),
              kind: m.kind === 'STOP_SALES' ? 'STOP_SALES' : 'HOT_DEAL',
              title: m.title || 'Ưu đãi mới từ Gmail',
              summary: m.summary || '',
              stopDates: m.stopDates || '',
              validUntil: m.validUntil || '',
              hotelId: m.hotelId || '',
              imageUrl: m.hotelId ? (state.design.hotelMedia[m.hotelId]?.thumbnail || '') : '',
              active: true,
              createdAt: new Date().toISOString()
            });
            const ok = await persistAll('deals');
            if (ok) {
              const tok = await ctx.getAdminToken();
              if (tok) await ctx.firestore.updateMailStatus(m.id, 'APPROVED', tok).catch(() => {});
              m.status = 'APPROVED';
              draw();
            }
          }, 'action p4primary'));
        }
        actions.append(btn('🗑️ Bỏ qua (Mail rác)', async () => {
          const tok = await ctx.getAdminToken();
          if (tok) await ctx.firestore.updateMailStatus(m.id, 'DISMISSED', tok).catch(() => {});
          m.status = 'DISMISSED';
          draw();
        }));
        mc.append(actions);
        listWrap.append(mc);
      }
    }
    box.append(listWrap);
    return box;
  }

  function draw() {
    drawTabs();
    body.replaceChildren(
      state.tab === 'banners' ? renderBannersTab()
        : state.tab === 'deals' ? renderDealsTab()
        : state.tab === 'hotels' ? renderHotelMediaTab()
        : state.tab === 'supply' ? renderSupplyTab()
        : renderMailTab()
    );
  }

  container.append(tabBar, statusBar, body);
  draw();
}
