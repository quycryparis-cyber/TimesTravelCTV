/* TimesTravelCTV v3.0 | Thiết kế giao diện, Soạn bài Landtour/Tour, Duyệt CTV & Đơn hàng, Kết nối mọi AI & Email, và Phân quyền Nhân sự (5 vai trò / 10 quyền).
 * Chuẩn giao diện chữ thuần — 0 icon emoji. */
import { normalizeMediaUrl, SUPER_ADMIN_EMAIL, STAFF_ROLES, STAFF_ROLE_LABELS, ADMIN_PERMISSIONS, DEFAULT_THEME, DEFAULT_INCENTIVES, defaultAdminPermissions, defaultPermsForRole, DEFAULT_COMPANY_DIRECTORY, getPortalStaffDirectoryV68 } from '../FirestoreCatalog.js';
import { renderLandtourEditor } from './LandtourEditor.js';
import { compressAndUploadMedia } from '../utils/MediaUploader.js';
import { mountHotelSearchPicker } from '../utils/HotelSearchPicker.js';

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

function makeMediaPicker(labelText, initialUrl, onChange, uploadCtx = {}) {
  const wrap = el('div', undefined, 'ds-media-picker');
  const lbl = el('label', labelText);
  const row = el('div', undefined, 'ds-media-row');
  const urlInput = el('input');
  urlInput.type = 'text';
  urlInput.placeholder = 'Dán đường dẫn ảnh, Google Drive hoặc video MP4 / YouTube…';
  urlInput.value = initialUrl || '';
  urlInput.oninput = () => onChange(normalizeMediaUrl(urlInput.value) || urlInput.value.trim());

  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.hidden = true;
  const pickBtn = btn('Tải ảnh WebP từ máy', () => fileInput.click(), 'action soft ds-upload-btn');
  fileInput.onchange = async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    pickBtn.disabled = true; pickBtn.textContent = 'Đang nén WebP…';
    try {
      const uploaded = await compressAndUploadMedia(f, {
        preset: uploadCtx.preset || 'banner',
        getAdminToken: uploadCtx.getAdminToken,
        webhookUrl: uploadCtx.webhookUrl || '',
        firestore: uploadCtx.firestore || null,
        allowTinyInlineFallback: false,
        onProgress: (m) => { pickBtn.textContent = m; }
      });
      urlInput.value = uploaded.url;
      onChange(uploaded.url);
    } catch (e) {
      alert(e.message || 'Không xử lý được ảnh.');
    } finally {
      pickBtn.disabled = false; pickBtn.textContent = 'Tải ảnh WebP từ máy';
      fileInput.value = '';
    }
  };
  row.append(urlInput, pickBtn, fileInput);
  lbl.append(row);
  wrap.append(lbl);
  return { wrap, urlInput };
}

export function buildUniversalOpenApiSchema(webhookUrl) {
  const url = webhookUrl || 'https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec';
  return JSON.stringify({
    openapi: '3.1.0',
    info: {
      title: 'Times Travel CTV - AI Content & Stop Sales Bridge',
      version: '2.1.0',
      description: 'Cho phép mọi trợ lý AI (ChatGPT Pro Custom GPT, Gemini, Claude, n8n, Make) gửi chương trình ưu đãi mới hoặc cảnh báo Stop Sales từ email trực tiếp lên Cổng CTV Times Travel.'
    },
    servers: [{ url }],
    paths: {
      '/': {
        post: {
          operationId: 'publishDealOrStopSales',
          summary: 'Đẩy chương trình ưu đãi nổi bật hoặc cảnh báo Stop Sales lên web Times Travel',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['action', 'webhookKey', 'kind', 'title', 'summary'],
                  properties: {
                    action: { type: 'string', enum: ['aiPublishDeal'] },
                    webhookKey: { type: 'string', description: 'Khóa xác thực tạo từ menu Sheet 3' },
                    kind: { type: 'string', enum: ['HOT_DEAL', 'STOP_SALES'] },
                    badge: { type: 'string', example: 'GIÁ HOT' },
                    hotelName: { type: 'string', example: 'SHILLA MONOGRAM ĐÀ NẴNG 5*' },
                    title: { type: 'string', example: 'Shilla Monogram giảm 15% đặt sớm' },
                    summary: { type: 'string', description: 'Tóm tắt công khai cho CTV, tuyệt đối không chứa giá vốn/NET/email' },
                    stopDates: { type: 'string', example: '24/12/2026 - 02/01/2027' },
                    validUntil: { type: 'string', example: '31/01/2027' },
                    source: { type: 'string', example: 'chatgpt-pro' },
                    autoPublish: { type: 'boolean', default: false }
                  }
                }
              }
            }
          },
          responses: { '200': { description: 'Đã ghi nhận thành công' } }
        }
      }
    }
  }, null, 2);
}

export function renderDesignStudio(container, ctx) {
  container.replaceChildren();
  const isSuper = Boolean(ctx.isSuperAdmin);
  const perms = isSuper ? defaultAdminPermissions() : (ctx.permissions || {});
  const can = (k) => isSuper || Boolean(perms[k]);

  const allTabs = [
    ['landtours', 'Viết bài Landtour / Tour', can('write_content')],
    ['tickets', 'Vé vui chơi', can('write_content') || can('inventory_flights')],
    ['incentives', 'Thưởng CTV & Mốc đêm', can('deals_stopsales') || can('manage_ctv_vouchers')],
    ['loyalty', 'Điểm thưởng, Sales & CTVAdmin', isSuper || can('manage_ctv_vouchers')],
    ['ctv_orders', 'Duyệt CTV & Đơn hàng', can('approve_ctv') || can('manage_requests') || ctx.staffRole === 'sales'],
    ['deals', 'Khuyến mãi & Stop Sales', can('deals_stopsales')],
    ['hotels', 'Ảnh & Video Khách sạn', can('design_media')],
    ['supply', 'Quỹ phòng sẵn', can('inventory_flights')],
    ['mail', 'Kết nối AI & Email', can('ai_email_connect')],
    ['admins', 'Phân quyền Nhân sự', isSuper]
  ];
  const tabs = allTabs.filter(t => t[2]).map(([k, label]) => [k, label]);
  const singleTab = Boolean(ctx.singleTabMode);
  const state = {
    tab: tabs.some(t => t[0] === ctx.initialTab) ? ctx.initialTab : (tabs[0]?.[0] || 'landtours'),
    design: structuredClone(ctx.siteContent.design || { heroEnabled: true, heroEffect: 'slide', heroAutoplayMs: 5000, heroSlides: [], hotelMedia: {}, aiMailConfig: { enabled: false, provider: 'manual', endpoint: '', model: '' }, theme: { ...DEFAULT_THEME } }),
    deals: structuredClone(ctx.siteContent.deals || []),
    inventory: structuredClone(ctx.siteContent.inventory || []),
    landtours: structuredClone(ctx.siteContent.landtours || []),
    tickets: structuredClone(ctx.siteContent.tickets || []),
    incentives: structuredClone(ctx.siteContent.incentives || DEFAULT_INCENTIVES),
    flights: structuredClone(ctx.siteContent.landtours || []),
    mailInbox: [],
    adminsList: null,
    adminsLoading: false,
    ctvAccounts: null,
    ctvInviteCodes: null,
    ctvStatusFilter: 'ALL',
    portalOrders: null,
    ctvOrdersLoading: false,
    selectedHotelId: ctx.hotels?.[0]?.id || '',
    hotelQuery: '',
    status: ''
  };
  state.design.heroSlides ||= [];
  state.design.hotelMedia ||= {};
  state.design.aiMailConfig ||= { enabled: false, provider: 'manual', endpoint: '', model: '' };
  state.design.theme = { ...DEFAULT_THEME, ...(state.design.theme || {}) };
  state.incentives.pushBonuses ||= [];
  state.incentives.milestone ||= { ...DEFAULT_INCENTIVES.milestone };
  state.incentives.milestone.tiers ||= [...DEFAULT_INCENTIVES.milestone.tiers];

  const statusBar = el('p', '', 'p4note ds-status');
  statusBar.setAttribute('role', 'status');
  const setStatus = (msg) => { state.status = msg; statusBar.textContent = msg; };

  const persistAll = async (which) => {
    setStatus('Đang lưu thay đổi…');
    try {
      const token = await ctx.getAdminToken();
      if (!token) throw Error('Vui lòng đăng nhập bằng Email Quản trị viên đã xác minh để lưu thay đổi.');
      if (which === 'design' || which === 'all') await ctx.firestore.saveDesign(state.design, token);
      if (which === 'deals' || which === 'all') await ctx.firestore.saveDeals(state.deals, token);
      if (which === 'inventory' || which === 'all') await ctx.firestore.saveInventory(state.inventory, token);
      if (which === 'landtours' || which === 'flights' || which === 'all') await ctx.firestore.saveLandtours(state.landtours, token);
      if (which === 'tickets' || which === 'all') await ctx.firestore.saveTickets(state.tickets, token);
      if (which === 'incentives' || which === 'all') await ctx.firestore.saveIncentives(state.incentives, token);
      ctx.onUpdated({
        ...ctx.siteContent,
        design: state.design, deals: state.deals, inventory: state.inventory,
        landtours: state.landtours, tickets: state.tickets, incentives: state.incentives, flights: state.landtours
      });
      setStatus('Đã lưu thành công.');
      return true;
    } catch (e) {
      setStatus('Chưa lưu được: ' + (e?.status === 403 ? 'Tài khoản chưa được cấp quyền cho mục này hoặc chưa xác minh email.' : (e?.message || 'Lỗi kết nối.')));
      return false;
    }
  };

  const tabBar = el('div', undefined, 'p4controls ds-tabs');
  const mobileTabWrap = el('label', 'Mục quản trị', 'ds-tabs-mobile-wrap');
  const mobileTabSel = el('select', undefined, 'ds-tabs-mobile-select');
  tabBar.hidden = singleTab;
  mobileTabWrap.hidden = singleTab;
  const body = el('div', undefined, 'ds-body');

  const drawTabs = () => {
    tabBar.hidden = singleTab;
    mobileTabWrap.hidden = singleTab;
    tabBar.replaceChildren();
    mobileTabSel.replaceChildren();
    if (singleTab) return;
    for (const [k, label] of tabs) {
      tabBar.append(btn(label, () => { state.tab = k; draw(); }, state.tab === k ? 'action p4primary' : 'action soft'));
      const opt = el('option', label);
      opt.value = k;
      if (state.tab === k) opt.selected = true;
      mobileTabSel.append(opt);
    }
  };
  mobileTabSel.onchange = () => { state.tab = mobileTabSel.value; draw(); };
  mobileTabWrap.append(mobileTabSel);

  const hotelSelect = (selectedId, onChange, labelText = '') => {
    const wrap = el('div', undefined, 'ds-field-block');
    if (labelText) wrap.append(el('span', labelText, 'ds-field-label'));
    const pickerHost = el('div', undefined, 'ds-hsp-host');
    mountHotelSearchPicker(pickerHost, {
      hotels: ctx.hotels || [],
      value: selectedId || '',
      emptyLabel: 'Không gắn khách sạn',
      ariaLabel: labelText || 'Chọn khách sạn',
      onChange: (nextId) => onChange(String(nextId || ''))
    });
    wrap.append(pickerHost);
    return wrap;
  };

  const uploadCtxFor = (preset = 'banner') => ({
    preset,
    getAdminToken: ctx.getAdminToken,
    webhookUrl: ctx.webhookUrl || '',
    firestore: ctx.firestore || null
  });

  /* TAB 1: HERO BANNER & ANIMATED SLIDER */
  function renderBannersTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    const headActs = el('div', undefined, 'p4controls');
    if (typeof ctx.onOpenVisualEditor === 'function') {
      headActs.append(btn('Mở Trình chỉnh sửa trực quan (kéo-thả)', () => ctx.onOpenVisualEditor(), 'action soft'));
    }
    headActs.append(btn('Lưu giao diện & Banner', () => persistAll('design'), 'action p4primary'));
    head.append(
      el('h2', 'Màu sắc Thương hiệu, Logo & Banner đầu trang'),
      headActs
    );
    box.append(head);

    // Quiet Luxury Brand Theme & Banner Color Customizer (QTV can change banner color & logo without IT!)
    const th = state.design.theme ||= { ...DEFAULT_THEME };
    const themeCard = el('article', undefined, 'p4block ds-theme-card');
    themeCard.append(el('h3', 'Tùy chỉnh màu Banner, Nút chính & Logo thương hiệu'));
    const presetRow = el('div', undefined, 'p4controls');
    const presets = [
      ['Xanh Lục Bảo (Mặc định)', { bannerBg: '#133C31', copperAccent: '#C47B5B', ctaBg: '#A65E42' }],
      ['Xanh Navy Sang Trọng', { bannerBg: '#14284B', copperAccent: '#C89B5B', ctaBg: '#9B5A3A' }],
      ['Rêu Trầm Cổ Điển', { bannerBg: '#1F3A32', copperAccent: '#C48A5A', ctaBg: '#8E4B32' }],
      ['Đỏ Đô Thượng Lưu', { bannerBg: '#5C1B2E', copperAccent: '#D2A16E', ctaBg: '#9B3D47' }]
    ];
    for (const [label, colors] of presets) {
      presetRow.append(btn(label, () => { Object.assign(th, colors); draw(); }, 'action soft'));
    }
    themeCard.append(presetRow);

    const tGrid = el('div', undefined, 'p4grid');
    const mkColor = (label, key) => {
      const l = el('label', label);
      const i = el('input'); i.type = 'color'; i.value = th[key] || DEFAULT_THEME[key];
      i.oninput = () => { th[key] = i.value; };
      l.append(i); return l;
    };
    const lWord = el('label', 'Tên thương hiệu (chữ Serif)');
    const iWord = el('input'); iWord.value = th.brandWordmark || 'times travel.';
    iWord.oninput = () => { th.brandWordmark = iWord.value; };
    lWord.append(iWord);

    const lSlo = el('label', 'Khẩu hiệu thương hiệu');
    const iSlo = el('input'); iSlo.value = th.brandSlogan || 'DU LỊCH NÂNG TẦM TRẢI NGHIỆM';
    iSlo.oninput = () => { th.brandSlogan = iSlo.value; };
    lSlo.append(iSlo);

    tGrid.append(
      mkColor('Màu nền Banner đầu trang', 'bannerBg'),
      mkColor('Màu điểm nhấn (Đồng ánh kim)', 'copperAccent'),
      mkColor('Màu nút hành động chính (Đất nung)', 'ctaBg'),
      lWord, lSlo
    );
    themeCard.append(tGrid);

    const showLogoChk = el('label', undefined, 'tt-check-row');
    const cbLogo = el('input'); cbLogo.type = 'checkbox'; cbLogo.checked = Boolean(th.showLogoImage);
    cbLogo.onchange = () => { th.showLogoImage = cbLogo.checked; };
    showLogoChk.append(cbLogo, el('span', 'Hiển thị ảnh Logo mới thay cho chữ thương hiệu'));
    themeCard.append(showLogoChk);

    const logoPicker = makeMediaPicker('Logo mới của Times Travel (tải ảnh từ máy hoặc dán link PNG/WebP nền trong suốt)', th.customLogoUrl || '', val => { th.customLogoUrl = val; }, uploadCtxFor('logo'));
    themeCard.append(logoPicker.wrap);
    box.append(themeCard);

    const cfgGrid = el('div', undefined, 'p4grid');
    const lTitle = el('label', 'Tiêu đề thanh trên');
    const iTitle = el('input'); iTitle.value = state.design.brandTitle || 'BẢNG GIÁ CTV TIMES TRAVEL';
    iTitle.oninput = () => { state.design.brandTitle = iTitle.value; };
    lTitle.append(iTitle);

    const lHot = el('label', 'Hotline hỗ trợ');
    const iHot = el('input'); iHot.value = state.design.hotline || '0969.024.222';
    iHot.oninput = () => { state.design.hotline = iHot.value; };
    lHot.append(iHot);

    const lEff = el('label', 'Hiệu ứng chuyển động khung ảnh');
    const sEff = el('select');
    for (const [v, t] of [['slide', 'Trượt ngang (Slide)'], ['fade', 'Mờ dần (Fade)'], ['kenburns', 'Phóng chậm điện ảnh (Ken Burns)']]) {
      const o = el('option', t); o.value = v; sEff.append(o);
    }
    sEff.value = state.design.heroEffect || 'slide';
    sEff.onchange = () => { state.design.heroEffect = sEff.value; };
    lEff.append(sEff);

    const lAuto = el('label', 'Tốc độ tự chuyển khung');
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
    chk.append(cb, el('span', 'Hiển thị khung ảnh động / banner đầu trang'));
    box.append(chk);

    const addBar = el('div', undefined, 'p4controls');
    addBar.append(
      btn('Thêm khung ảnh mới', () => {
        state.design.heroSlides.push({
          id: 'slide-' + Date.now(), badge: 'ƯU ĐÃI TIMES TRAVEL', title: 'Tiêu đề chương trình mới',
          subtitle: 'Mô tả ngắn gọn ưu đãi nổi bật…', mediaType: 'image', mediaUrl: '', ctaText: 'Xem bảng giá', hotelId: '',
          accent: 'linear-gradient(125deg,#7D1643 0%,#B82463 52%,#EB669B 100%)'
        });
        draw();
      }, 'action soft'),
      btn('Thêm khung video (MP4 / YouTube)', () => {
        state.design.heroSlides.push({
          id: 'slide-' + Date.now(), badge: 'VIDEO GIỚI THIỆU', title: 'Video giới thiệu khách sạn',
          subtitle: 'Dán đường dẫn YouTube hoặc MP4 bên dưới.', mediaType: 'video', mediaUrl: '', ctaText: 'Xem chi tiết', hotelId: ''
        });
        draw();
      }, 'action soft')
    );
    box.append(addBar);

    for (const [idx, sl] of state.design.heroSlides.entries()) {
      const card = el('article', undefined, 'p4block ds-slide-card');
      const top = el('div', undefined, 'ds-sec-head');
      top.append(
        el('h3', `Khung #${idx + 1} (${sl.mediaType === 'video' ? 'Video' : 'Ảnh / Banner'})`),
        (() => {
          const g = el('div', undefined, 'p4controls');
          if (idx > 0) g.append(btn('Lên trên', () => { [state.design.heroSlides[idx - 1], state.design.heroSlides[idx]] = [sl, state.design.heroSlides[idx - 1]]; draw(); }));
          if (idx < state.design.heroSlides.length - 1) g.append(btn('Xuống dưới', () => { [state.design.heroSlides[idx + 1], state.design.heroSlides[idx]] = [sl, state.design.heroSlides[idx + 1]]; draw(); }));
          g.append(btn('Xóa khung', () => { state.design.heroSlides.splice(idx, 1); draw(); }));
          return g;
        })()
      );
      card.append(top);

      const g = el('div', undefined, 'p4grid');
      const fBadge = el('label', 'Nhãn nhỏ'); const iB = el('input'); iB.value = sl.badge || ''; iB.oninput = () => { sl.badge = iB.value; }; fBadge.append(iB);
      const fTitle = el('label', 'Tiêu đề'); const iT = el('input'); iT.value = sl.title || ''; iT.oninput = () => { sl.title = iT.value; }; fTitle.append(iT);
      const fSub = el('label', 'Mô tả ngắn'); const iS = el('input'); iS.value = sl.subtitle || ''; iS.oninput = () => { sl.subtitle = iS.value; }; fSub.append(iS);
      const fType = el('label', 'Loại nội dung');
      const sType = el('select');
      for (const [v, t] of [['image', 'Ảnh / Poster'], ['video', 'Video (YouTube / MP4)']]) { const o = el('option', t); o.value = v; sType.append(o); }
      sType.value = sl.mediaType || 'image'; sType.onchange = () => { sl.mediaType = sType.value; };
      fType.append(sType);
      const fHotel = hotelSelect(sl.hotelId, v => { sl.hotelId = v; }, 'Liên kết tới khách sạn');
      const fCta = el('label', 'Chữ nút bấm'); const iC = el('input'); iC.value = sl.ctaText || 'Xem bảng giá'; iC.oninput = () => { sl.ctaText = iC.value; }; fCta.append(iC);
      g.append(fBadge, fTitle, fSub, fType, fHotel, fCta);
      card.append(g);

      const picker = makeMediaPicker(sl.mediaType === 'video' ? 'Đường dẫn Video (YouTube / MP4)' : 'Ảnh minh họa (Tải từ máy hoặc dán link ảnh / Google Drive)', sl.mediaUrl, val => { sl.mediaUrl = val; }, uploadCtxFor('banner'));
      card.append(picker.wrap);
      if (sl.mediaUrl && sl.mediaType !== 'video') {
        const prev = el('img', undefined, 'ds-thumb-preview');
        prev.src = normalizeMediaUrl(sl.mediaUrl) || sl.mediaUrl;
        prev.alt = sl.title || 'Xem trước';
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
      el('h2', 'Khuyến mãi nổi bật & Cảnh báo Stop Sales'),
      btn('Lưu danh sách ưu đãi', () => persistAll('deals'), 'action p4primary')
    );
    box.append(head);
    const bar = el('div', undefined, 'p4controls');
    bar.append(
      btn('Thêm thẻ khuyến mãi', () => {
        state.deals.unshift({ id: 'deal-' + Date.now(), badge: 'GIÁ HOT', kind: 'HOT_DEAL', title: 'Tên chương trình ưu đãi mới', summary: 'Mô tả ngắn điều kiện & mức giá…', validUntil: '31/12/2026', hotelId: '', imageUrl: '', active: true, createdAt: new Date().toISOString() });
        draw();
      }, 'action soft'),
      btn('Thêm cảnh báo Stop Sales', () => {
        state.deals.unshift({ id: 'stop-' + Date.now(), badge: 'STOP SALES', kind: 'STOP_SALES', title: 'Thông báo dừng bán phòng', summary: 'Khách sạn thông báo Stop Sales các ngày lễ/cuối tuần…', validUntil: '', stopDates: '', hotelId: '', imageUrl: '', active: true, createdAt: new Date().toISOString() });
        draw();
      }, 'action soft')
    );
    box.append(bar);

    for (const [idx, d] of state.deals.entries()) {
      const card = el('article', undefined, 'p4block ds-slide-card');
      const top = el('div', undefined, 'ds-sec-head');
      top.append(
        el('h3', `${d.kind === 'STOP_SALES' ? 'STOP SALES' : 'ƯU ĐÃI'} · ${d.title || 'Chưa đặt tên'}`),
        btn('Xóa thẻ', () => { state.deals.splice(idx, 1); draw(); })
      );
      card.append(top);
      const g = el('div', undefined, 'p4grid');
      const fKind = el('label', 'Phân loại');
      const sK = el('select');
      for (const [v, t] of [['HOT_DEAL', 'Khuyến mãi / Ưu đãi'], ['STOP_SALES', 'Cảnh báo Stop Sales']]) { const o = el('option', t); o.value = v; sK.append(o); }
      sK.value = d.kind || 'HOT_DEAL'; sK.onchange = () => { d.kind = sK.value; if (d.kind === 'STOP_SALES') d.badge = 'STOP SALES'; draw(); };
      fKind.append(sK);

      const fBadge = el('label', 'Nhãn hiển thị');
      const sB = el('select');
      for (const b of ['GIÁ HOT', 'QUỸ LỄ TẾT', 'QUỸ TẾT', 'SPECIAL DEAL', 'FLASH SALE', 'STOP SALES', 'MỚI']) { const o = el('option', b); o.value = b; sB.append(o); }
      sB.value = d.badge || 'GIÁ HOT'; sB.onchange = () => { d.badge = sB.value; };
      fBadge.append(sB);

      const fTitle = el('label', 'Tiêu đề'); const iT = el('input'); iT.value = d.title || ''; iT.oninput = () => { d.title = iT.value; }; fTitle.append(iT);
      const fValid = el('label', d.kind === 'STOP_SALES' ? 'Ngày Stop Sales' : 'Hạn áp dụng');
      const iV = el('input'); iV.value = d.kind === 'STOP_SALES' ? (d.stopDates || d.validUntil || '') : (d.validUntil || '');
      iV.oninput = () => { if (d.kind === 'STOP_SALES') d.stopDates = iV.value; else d.validUntil = iV.value; };
      fValid.append(iV);

      const fHotel = hotelSelect(d.hotelId, v => { d.hotelId = v; }, 'Gắn khách sạn');
      g.append(fKind, fBadge, fTitle, fValid, fHotel);
      card.append(g);

      const fSum = el('label', 'Nội dung công khai');
      const tSum = el('textarea'); tSum.rows = 2; tSum.value = d.summary || ''; tSum.oninput = () => { d.summary = tSum.value; };
      fSum.append(tSum); card.append(fSum);

      const picker = makeMediaPicker('Ảnh minh họa thẻ', d.imageUrl, val => { d.imageUrl = val; }, uploadCtxFor('banner'));
      card.append(picker.wrap);
      box.append(card);
    }
    return box;
  }

  /* TAB 3: HOTEL MEDIA GALLERY */
  function renderHotelMediaTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', `Thư viện ảnh & video cho từng khách sạn (${(ctx.hotels || []).length} khách sạn)`),
      btn('Lưu thư viện ảnh', () => persistAll('design'), 'action p4primary')
    );
    box.append(head);

    // v6.8.33: 1-Click Bulk Google Drive -> Cloudflare R2 Migration Panel (Flow 1 + Flow 2 Unified)
    const r2Box = el('article', undefined, 'p4block');
    r2Box.setAttribute('data-tt-r2-migration-box', '1');
    const r2Head = el('div', undefined, 'ds-sec-head');
    r2Head.append(el('h3', 'Đồng bộ toàn bộ ảnh Google Drive → Cloudflare R2 (Tốc độ cao, 0 vỡ ảnh)'));
    const r2Status = el('p', 'Bấm "Kiểm tra ảnh chưa lên R2" hoặc "Quét & Đưa hết ảnh Drive lên R2 ngay" để tự động chuyển toàn bộ ảnh từ Sheet/Drive sang kho Cloudflare R2 (không trùng lặp, giữ nguyên thứ tự ảnh).', 'p4note');
    r2Status.setAttribute('role', 'status');
    r2Status.setAttribute('data-tt-r2-migrate-status', '1');
    const callMigrateApi = async (payload) => {
      const tok = await ctx.getAdminToken();
      if (!tok) throw new Error('Vui lòng đăng nhập Quản trị viên để chạy đồng bộ R2.');
      const res = await fetch('/api/media-migrate-r2', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
        body: JSON.stringify(payload)
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      return json;
    };
    const r2ScanBtn = btn('Kiểm tra ảnh chưa lên R2', async () => {
      r2ScanBtn.disabled = true; r2RunBtn.disabled = true;
      r2Status.textContent = 'Đang quét toàn bộ 330+ khách sạn & danh mục công khai…';
      try {
        const sc = await callMigrateApi({ action: 'scan' });
        r2Status.textContent = `Kết quả quét: ${sc.totalHotelsInIndex || sc.totalMediaDocs} KS · Còn ${sc.hotelsPendingCount} KS (${sc.totalDriveUrlsPending} ảnh album + ${sc.indexDriveThumbPending} ảnh bìa + ${sc.publicCatalogDrivePending} ảnh công khai) chưa chuyển lên R2 · Đã có trên R2: ${sc.totalAlreadyOnR2} ảnh.`;
      } catch (e) {
        r2Status.textContent = 'Lỗi quét R2: ' + (e?.message || 'Không kết nối được /api/media-migrate-r2.');
      } finally {
        r2ScanBtn.disabled = false; r2RunBtn.disabled = false;
      }
    }, 'action soft');
    r2ScanBtn.setAttribute('data-tt-r2-scan-btn', '1');

    const r2RunBtn = btn('Quét & Đưa hết ảnh Drive lên R2 ngay', async () => {
      r2ScanBtn.disabled = true; r2RunBtn.disabled = true;
      let totalMigrated = 0, totalReused = 0, totalFailed = 0, totalBytes = 0, doneHotels = 0;
      try {
        r2Status.textContent = 'Bước 1/3: Đang quét danh sách khách sạn có ảnh Drive chưa lên R2…';
        const sc = await callMigrateApi({ action: 'scan' });
        const pendingList = Array.isArray(sc.hotelsPending) ? sc.hotelsPending : [];
        const totalHotels = pendingList.length;
        r2Status.textContent = `Bước 2/3: Tìm thấy ${totalHotels} KS (${sc.totalDriveUrlsPending} ảnh) cần đưa lên R2. Đang chạy theo lô an toàn…`;
        const queue = pendingList.map(x => x.hotelId);
        let round = 0;
        while (queue.length > 0 && round < 200) {
          round++;
          const batchIds = queue.splice(0, 4);
          const br = await callMigrateApi({ action: 'migrate_batch', hotelIds: batchIds, maxPhotos: 35 });
          totalMigrated += Number(br.migratedPhotos || 0);
          totalReused += Number(br.reusedR2Photos || 0);
          totalBytes += Number(br.bytesUploaded || 0);
          totalFailed += Array.isArray(br.failedPhotos) ? br.failedPhotos.length : 0;
          const retryIds = [];
          for (const d of (br.details || [])) {
            if (d.deferred || Number(d.remaining || 0) > 0) retryIds.push(d.hotelId);
            else doneHotels++;
          }
          if (retryIds.length) queue.unshift(...retryIds);
          r2Status.textContent = `Bước 2/3 [Lô #${round}]: Đã xong ${doneHotels}/${totalHotels} KS · Đẩy mới ${totalMigrated} ảnh (${(totalBytes / 1048576).toFixed(1)} MB) · Tái dùng R2: ${totalReused} · Lỗi quyền Drive: ${totalFailed}…`;
        }
        r2Status.textContent = 'Bước 3/3: Đang cập nhật danh mục khách sạn, trang chủ, vé, landtour & làm mới Edge Cache…';
        let finMore = true, finRounds = 0;
        while (finMore && finRounds < 25) {
          finRounds++;
          const fr = await callMigrateApi({ action: 'finalize_indexes', maxPhotos: 45 });
          totalMigrated += Number(fr.migrated || 0);
          totalReused += Number(fr.reused || 0);
          totalFailed += Array.isArray(fr.failed) ? fr.failed.length : 0;
          finMore = Boolean(fr.hasMore);
        }
        r2Status.textContent = `HOÀN TẤT 100% ĐƯA ẢNH LÊN R2: Đã xử lý ${doneHotels}/${totalHotels} KS · Đẩy mới lên R2: ${totalMigrated} ảnh (${(totalBytes / 1048576).toFixed(1)} MB) · Đã có sẵn trên R2: ${totalReused} ảnh · Lỗi Drive Private/404: ${totalFailed} ảnh. Toàn bộ web đã chuyển sang phát ảnh từ Cloudflare R2!`;
      } catch (e) {
        r2Status.textContent = `Tạm dừng ở ${doneHotels} KS (đã đẩy ${totalMigrated} ảnh lên R2) do lỗi: ${e?.message || 'Kết nối gián đoạn'}. Bấm lại nút để chạy tiếp (tự bỏ qua ảnh đã lên R2).`;
      } finally {
        r2ScanBtn.disabled = false; r2RunBtn.disabled = false;
      }
    }, 'action p4primary');
    r2RunBtn.setAttribute('data-tt-r2-migrate-btn', '1');
    const r2Acts = el('div', undefined, 'p4controls');
    r2Acts.append(r2ScanBtn, r2RunBtn);
    r2Head.append(r2Acts);
    r2Box.append(r2Head, r2Status);
    box.append(r2Box);

    const missingCount = (ctx.hotels || []).filter(h => {
      const hm = state.design.hotelMedia[h.id] || {};
      const cnt = (Number(h.albumCount) || 0) + (Array.isArray(hm.gallery) ? hm.gallery.length : 0);
      return cnt < 3;
    }).length;
    const fMissWrap = el('label', undefined, 'tt-check-row');
    const cbMiss = el('input'); cbMiss.type = 'checkbox'; cbMiss.checked = Boolean(state.onlyMissingPhotos);
    fMissWrap.append(cbMiss, el('span', `Chỉ hiện KS thiếu ảnh (<3 ảnh · ${missingCount} KS)`));
    box.append(fMissWrap);

    const computeMediaHotelsPool = () => {
      const all = ctx.hotels || [];
      if (!state.onlyMissingPhotos) return all;
      return all.filter(h => {
        const hm = state.design.hotelMedia[h.id] || {};
        const cnt = (Number(h.albumCount) || 0) + (Array.isArray(hm.gallery) ? hm.gallery.length : 0);
        return cnt < 3;
      });
    };

    const fSel = el('div', undefined, 'ds-field-block');
    fSel.append(el('span', 'Tìm & Chọn khách sạn (có dấu / không dấu)', 'ds-field-label'));
    const mediaPickerHost = el('div', undefined, 'ds-hsp-host');
    const initialPool = computeMediaHotelsPool();
    if (initialPool.length && !initialPool.some(x => x.id === state.selectedHotelId)) {
      state.selectedHotelId = initialPool[0].id;
    }
    const mediaHotelPicker = mountHotelSearchPicker(mediaPickerHost, {
      hotels: initialPool,
      value: state.selectedHotelId || '',
      emptyLabel: 'Không gắn khách sạn',
      ariaLabel: 'Chọn khách sạn cần cập nhật ảnh và video',
      onChange: (nextId) => {
        state.selectedHotelId = String(nextId || '');
        drawEditor();
      }
    });
    cbMiss.onchange = () => {
      state.onlyMissingPhotos = cbMiss.checked;
      const nextPool = computeMediaHotelsPool();
      if (nextPool.length && !nextPool.some(x => x.id === state.selectedHotelId)) {
        state.selectedHotelId = nextPool[0].id;
      }
      mediaHotelPicker.setHotels(nextPool);
      mediaHotelPicker.setValue(state.selectedHotelId || '', { silent: true });
      drawEditor();
    };
    fSel.append(mediaPickerHost);
    box.append(fSel);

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
      const cardHead = el('div', undefined, 'ds-sec-head');
      cardHead.append(el('h3', `${hotel.hotelName} (${hotel.province || hotel.area || ''})`));
      if (typeof ctx.onOpenAiPhotoHelper === 'function') {
        const curCnt = (Number(hotel.albumCount) || 0) + (Array.isArray(hm.gallery) ? hm.gallery.length : 0);
        cardHead.append(btn('Tìm ảnh bằng AI (0đ)', () => ctx.onOpenAiPhotoHelper({ hotel, currentCount: curCnt, existingAlbumUrl: '' }), 'action p4primary'));
      }
      card.append(cardHead);

      const badgesRow = el('div', undefined, 'p4controls');
      const mkCheck = (label, key) => {
        const l = el('label', undefined, 'tt-check-row');
        const c = el('input'); c.type = 'checkbox'; c.checked = Boolean(hm[key]);
        c.onchange = () => { hm[key] = c.checked; };
        l.append(c, el('span', label)); return l;
      };
      badgesRow.append(mkCheck('Gắn nhãn BEST SELLER', 'bestSeller'), mkCheck('Gắn nhãn Mới cập nhật', 'isNew'));
      card.append(badgesRow);

      const fStop = el('label', 'Ghi chú cảnh báo Stop Sales riêng cho khách sạn này');
      const iStop = el('input'); iStop.placeholder = 'VD: Stop Sales 24/12 – 02/01 hạng Deluxe Ocean'; iStop.value = hm.stopNote || '';
      iStop.oninput = () => { hm.stopNote = iStop.value; };
      fStop.append(iStop); card.append(fStop);

      const thumbPicker = makeMediaPicker('Ảnh đại diện (hiển thị trên danh sách)', hm.thumbnail, val => { hm.thumbnail = val; drawEditor(); }, uploadCtxFor('hotel'));
      card.append(thumbPicker.wrap);
      if (hm.thumbnail) {
        const img = el('img', undefined, 'ds-thumb-preview'); img.src = normalizeMediaUrl(hm.thumbnail) || hm.thumbnail; card.append(img);
      }

      const fVid = el('label', 'Đường dẫn Video giới thiệu khách sạn (YouTube / MP4)');
      const iVid = el('input'); iVid.placeholder = 'https://www.youtube.com/watch?v=...'; iVid.value = hm.videoUrl || '';
      iVid.oninput = () => { hm.videoUrl = iVid.value.trim(); };
      fVid.append(iVid); card.append(fVid);

      card.append(el('h4', `Thư viện nhiều ảnh khách sạn (${hm.gallery.length} ảnh)`));
      const multiInput = el('input'); multiInput.type = 'file'; multiInput.accept = 'image/*'; multiInput.multiple = true; multiInput.hidden = true;
      const addMultiBtn = btn('Tải nhiều ảnh từ máy', () => multiInput.click(), 'action soft');
      multiInput.onchange = async () => {
        const files = [...(multiInput.files || [])].slice(0, 8);
        if (!files.length) return;
        addMultiBtn.disabled = true; addMultiBtn.textContent = 'Đang xử lý ' + files.length + ' ảnh…';
        const uploadErrs = [];
        for (const f of files) {
          try {
            const up = await compressAndUploadMedia(f, { ...uploadCtxFor('hotel'), allowTinyInlineFallback: false });
            if (!up?.url || /^data:/i.test(String(up.url))) {
              throw new Error('Không cho phép nhúng ảnh Base64 vào dữ liệu hiển thị.');
            }
            hm.gallery.push(up.url);
            if (!hm.thumbnail) hm.thumbnail = up.url;
          } catch (err) {
            uploadErrs.push(`${f.name || 'Ảnh'}: ${err?.message || 'Lỗi tải ảnh lên máy chủ'}`);
          }
        }
        addMultiBtn.disabled = false; addMultiBtn.textContent = 'Tải nhiều ảnh từ máy';
        multiInput.value = '';
        if (uploadErrs.length) {
          alert('Một số ảnh chưa tải lên được máy chủ (không nhúng Base64):\n' + uploadErrs.join('\n'));
        }
        drawEditor();
      };
      const addLinkRow = el('div', undefined, 'p4controls');
      const linkIn = el('input'); linkIn.placeholder = 'Hoặc dán đường dẫn ảnh / Google Drive rồi bấm Thêm…';
      addLinkRow.append(linkIn, btn('Thêm đường dẫn ảnh', () => {
        const u = normalizeMediaUrl(linkIn.value);
        if (u) { hm.gallery.push(u); if (!hm.thumbnail) hm.thumbnail = u; linkIn.value = ''; drawEditor(); }
      }), addMultiBtn, multiInput);
      card.append(addLinkRow);

      const galGrid = el('div', undefined, 'ds-gallery-grid');
      hm.gallery.forEach((src, i) => {
        const item = el('div', undefined, 'ds-gal-item');
        const im = el('img'); im.src = src; im.alt = 'Ảnh ' + (i + 1);
        item.append(im, btn('Xóa', () => { hm.gallery.splice(i, 1); drawEditor(); }, 'action soft ds-gal-del'));
        galGrid.append(item);
      });
      card.append(galGrid);
      editorHost.append(card);
    }
    drawEditor();
    return box;
  }

  /* TAB 4: QUỸ PHÒNG & VÉ ĐOÀN */
  function renderSupplyTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', 'Quản lý bảng Quỹ phòng sẵn & Vé đoàn'),
      btn('Lưu Quỹ phòng & Vé đoàn', async () => { await persistAll('inventory'); await persistAll('flights'); }, 'action p4primary')
    );
    box.append(head);

    box.append(el('h3', `Quỹ phòng sẵn (${state.inventory.length})`));
    box.append(btn('Thêm quỹ phòng sẵn', () => {
      state.inventory.unshift({
        id: 'inv-' + Date.now(), title: 'Quỹ Phòng Sẵn — Đà Nẵng Tết 2027', province: 'Đà Nẵng',
        roomType: 'Deluxe Ocean', perks: 'Bao gồm ăn sáng buffet & đón tiễn sân bay từ 2 đêm',
        updatedAt: new Date().toISOString(), rowsText: '24/12/2026 | 5 | 2900000\n25/12/2026 | 4 | 2900000'
      });
      draw();
    }));
    state.inventory.forEach((inv, idx) => {
      const c = el('article', undefined, 'p4block');
      const g = el('div', undefined, 'p4grid');
      const mk = (l, k) => { const lb = el('label', l); const ip = el('input'); ip.value = inv[k] || ''; ip.oninput = () => { inv[k] = ip.value; }; lb.append(ip); return lb; };
      g.append(mk('Tên quỹ phòng', 'title'), mk('Điểm đến', 'province'), mk('Hạng phòng', 'roomType'), mk('Quyền lợi', 'perks'));
      c.append(g);
      const lr = el('label', 'Danh sách đêm (mỗi dòng: Ngày | Số phòng | Giá bán VNĐ)');
      const ta = el('textarea'); ta.rows = 3; ta.value = inv.rowsText || ''; ta.oninput = () => { inv.rowsText = ta.value; };
      lr.append(ta); c.append(lr, btn('Xóa quỹ này', () => { state.inventory.splice(idx, 1); draw(); }));
      box.append(c);
    });

    box.append(el('h3', `Vé máy bay đoàn khứ hồi (${state.flights.length})`));
    box.append(btn('Thêm chặng vé đoàn', () => {
      state.flights.unshift({
        id: 'flt-' + Date.now(), route: 'Hà Nội - Đà Nẵng', airline: 'Vietnam Airlines',
        updatedAt: new Date().toISOString(), rowsText: 'T6 18/12 | VN163 07:15 | T2 21/12 | VN164 14:05 | 10 | 2850000'
      });
      draw();
    }));
    state.flights.forEach((fl, idx) => {
      const c = el('article', undefined, 'p4block');
      const g = el('div', undefined, 'p4grid');
      const mk = (l, k) => { const lb = el('label', l); const ip = el('input'); ip.value = fl[k] || ''; ip.oninput = () => { fl[k] = ip.value; }; lb.append(ip); return lb; };
      g.append(mk('Chặng bay', 'route'), mk('Hãng hàng không', 'airline'));
      c.append(g);
      const lr = el('label', 'Lịch bay (mỗi dòng: Ngày đi | Chuyến đi | Ngày về | Chuyến về | Số chỗ | Giá/khách VNĐ)');
      const ta = el('textarea'); ta.rows = 3; ta.value = fl.rowsText || ''; ta.oninput = () => { fl.rowsText = ta.value; };
      lr.append(ta); c.append(lr, btn('Xóa chặng bay', () => { state.flights.splice(idx, 1); draw(); }));
      box.append(c);
    });
    return box;
  }

  /* TAB 5: UNIVERSAL AI API + CUSTOM GPT / ANY AI WEBHOOK + GMAIL INBOX */
  function renderMailTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', 'Kết nối mọi AI (ChatGPT, Gemini, Claude, DeepSeek, OpenRouter) & Quét Email'),
      btn('Tải hộp thư chờ duyệt', async () => {
        setStatus('Đang tải danh sách thư ưu đãi & Stop Sales…');
        try {
          const tok = await ctx.getAdminToken();
          state.mailInbox = tok ? await ctx.firestore.listMailInbox(tok) : [];
          setStatus(`Đã tải ${state.mailInbox.length} mục trong hàng chờ duyệt.`);
          draw();
        } catch (e) { setStatus('Chưa tải được hộp thư: ' + (e?.message || 'cần đăng nhập Quản trị viên')); }
      }, 'action soft')
    );
    box.append(head);

    // 1. Multi-AI API Configuration Card
    const aiCard = el('article', undefined, 'p4block');
    aiCard.append(el('h3', 'Kênh 1 — Tự quét Gmail & Tùy chọn nối API mọi nền tảng AI'));
    const aiChk = el('label', undefined, 'tt-check-row');
    const aiCb = el('input'); aiCb.type = 'checkbox'; aiCb.checked = state.design.aiMailConfig.enabled === true;
    aiCb.onchange = () => {
      state.design.aiMailConfig.enabled = aiCb.checked;
      state.design.aiMailConfig.provider = aiCb.checked ? (state.design.aiMailConfig.provider === 'manual' ? 'openai' : state.design.aiMailConfig.provider) : 'manual';
      draw();
    };
    aiChk.append(aiCb, el('span', 'Bật phân loại tự động bằng API AI (tắt để chạy chế độ Thủ công 0đ miễn phí)'));
    aiCard.append(aiChk);
    if (state.design.aiMailConfig.enabled) {
      const g = el('div', undefined, 'p4grid');
      const lProv = el('label', 'Chọn nền tảng AI');
      const sProv = el('select');
      for (const [v, t] of [
        ['openai', 'OpenAI (ChatGPT · gpt-4o-mini)'],
        ['gemini', 'Google Gemini (gemini-2.0-flash)'],
        ['claude', 'Anthropic Claude (claude-3-5-haiku)'],
        ['openrouter', 'OpenRouter (mọi model AI)'],
        ['deepseek', 'DeepSeek API (deepseek-chat)'],
        ['custom', 'API AI tùy chỉnh (chuẩn OpenAI)']
      ]) { const o = el('option', t); o.value = v; sProv.append(o); }
      sProv.value = state.design.aiMailConfig.provider || 'openai';
      sProv.onchange = () => { state.design.aiMailConfig.provider = sProv.value; draw(); };
      lProv.append(sProv);

      const lMod = el('label', 'Tên Model (để trống dùng mặc định)');
      const iMod = el('input'); iMod.value = state.design.aiMailConfig.model || ''; iMod.placeholder = 'VD: gpt-4o-mini, gemini-2.0-flash, claude-3-5-haiku-latest';
      iMod.oninput = () => { state.design.aiMailConfig.model = iMod.value.trim(); };
      lMod.append(iMod);
      g.append(lProv, lMod);
      aiCard.append(g);

      if (state.design.aiMailConfig.provider === 'custom') {
        const lEp = el('label', 'Endpoint URL chuẩn OpenAI');
        const iEp = el('input'); iEp.value = state.design.aiMailConfig.endpoint || ''; iEp.placeholder = 'https://api.your-ai.com/v1/chat/completions';
        iEp.oninput = () => { state.design.aiMailConfig.endpoint = iEp.value.trim(); };
        lEp.append(iEp); aiCard.append(lEp);
      }
      aiCard.append(el('p', 'Cài API Key tại Sheet 3 → Menu "Times Travel • Cổng CTV" → "Cài đặt Quét Gmail".', 'p4note'));
    } else {
      aiCard.append(el('p', 'Quét Gmail tự động mỗi 15 phút.', 'p4note'));
    }
    aiCard.append(btn('Lưu cài đặt chế độ AI', () => persistAll('design'), 'action soft'));
    box.append(aiCard);

    // 2. Universal Webhook + OpenAPI Schema for ChatGPT Pro / Claude / Gemini / n8n / Make / Any AI
    const hookCard = el('article', undefined, 'p4block');
    const webhookUrl = ctx.webhookUrl || 'https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec';
    const openApiStr = buildUniversalOpenApiSchema(webhookUrl);
    const curlSample = `curl -X POST "${webhookUrl}" \\\n  -H "Content-Type: text/plain;charset=UTF-8" \\\n  -d '{"action":"aiPublishDeal","webhookKey":"KHOA_WEBHOOK_CUA_BAN","kind":"HOT_DEAL","badge":"GIÁ HOT","hotelName":"SHILLA MONOGRAM ĐÀ NẴNG 5*","title":"Ưu đãi đặt sớm giảm 15%","summary":"Áp dụng khách nội địa FIT đến 31/01/2027","validUntil":"31/01/2027","source":"my-ai"}'`;

    hookCard.append(
      el('h3', 'Kênh 2 — Kết nối trực tiếp từ Trợ lý AI (ChatGPT, Gemini, Claude, n8n, Make)'),
      (() => {
        const ol = el('ol', undefined, 'tt-guide-steps');
        for (const step of [
          'Bước 1: Mở Sheet 3 → Menu "Times Travel • Cổng CTV" → bấm "Tạo khóa Webhook kết nối mọi AI" để lấy khóa xác thực bảo mật (webhookKey).',
          'Bước 2: Với ChatGPT Pro (Custom GPT) → vào Configure → Actions → Create new action → dán toàn bộ OpenAPI Schema bên dưới. Với Claude / Gemini / n8n / Make / Script → gọi HTTP POST tới Endpoint URL kèm JSON mẫu.',
          'Bước 3: Khi con AI của bạn đọc được email khuyến mãi hoặc Stop Sales mới, nó gọi hành động publishDealOrStopSales — bài lập tức xuất hiện trong hàng chờ duyệt (hoặc tự đăng ngay nếu đặt autoPublish: true).'
        ]) ol.append(el('li', step));
        return ol;
      })(),
      el('p', 'Webhook Endpoint URL:', 'p4note'),
      el('pre', webhookUrl, 'tt-code-box'),
      (() => {
        const c = el('div', undefined, 'p4controls');
        c.append(
          btn('Sao chép Endpoint URL', () => ctx.onCopy(webhookUrl), 'action soft'),
          btn('Sao chép OpenAPI Schema (ChatGPT / Gemini / Claude)', () => ctx.onCopy(openApiStr), 'action p4primary'),
          btn('Sao chép lệnh cURL / JSON mẫu', () => ctx.onCopy(curlSample), 'action soft')
        );
        return c;
      })(),
      (() => {
        const d = el('details');
        d.append(el('summary', 'Xem chi tiết OpenAPI Schema & JSON mẫu'), el('pre', openApiStr, 'tt-code-box'), el('pre', curlSample, 'tt-code-box'));
        return d;
      })()
    );
    box.append(hookCard);

    // 3. Quick Paste from any AI or Email
    const quickCard = el('article', undefined, 'p4block');
    quickCard.append(
      el('h3', 'Kênh 3 — Dán nhanh ưu đãi / Stop Sales')
    );
    const qTa = el('textarea'); qTa.rows = 3; qTa.placeholder = 'Ví dụ: STOP SALES Citadines Marina Hạ Long ngày 24/12 - 02/01 hạng Deluxe Ocean…';
    quickCard.append(qTa, btn('Bóc tách & Đăng ngay lên web', async () => {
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

    // 4. Pending Mail / Webhook Inbox
    const listWrap = el('div');
    const pending = state.mailInbox.filter(m => m.status !== 'DISMISSED');
    if (!pending.length) {
      listWrap.append(el('p', 'Chưa có thư mới trong hàng chờ duyệt.', 'p4note'));
    } else {
      for (const m of pending) {
        const mc = el('article', undefined, 'p4block');
        mc.append(
          el('span', `${m.badge || m.kind} · ${m.status}`, m.kind === 'STOP_SALES' ? 'tt-contact-badge' : 'tt-ref-badge'),
          el('h3', m.title || 'Thông báo ưu đãi'),
          el('p', m.summary || '', 'p4text')
        );
        if (m.hotelName) mc.append(el('p', 'Khách sạn khớp: ' + m.hotelName, 'p4note'));
        if (m.stopDates) mc.append(el('p', 'Ngày Stop Sales: ' + m.stopDates, 'p4note'));
        const actions = el('div', undefined, 'p4controls');
        if (m.status !== 'APPROVED') {
          actions.append(btn('Duyệt & Đăng lên web', async () => {
            state.deals.unshift({
              id: 'from-' + m.id,
              badge: m.badge || (m.kind === 'STOP_SALES' ? 'STOP SALES' : 'GIÁ HOT'),
              kind: m.kind === 'STOP_SALES' ? 'STOP_SALES' : 'HOT_DEAL',
              title: m.title || 'Ưu đãi mới',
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
        actions.append(btn('Bỏ qua (Thư rác)', async () => {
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

  /* TAB 6: PHÂN QUYỀN QUẢN TRỊ VIÊN (DUY NHẤT QUẢN TRỊ VIÊN TỔNG book.timestravel@gmail.com) */
  function renderAdminsTab() {
    const box = el('div', undefined, 'p4input ds-section');
    if (!isSuper) {
      box.append(el('p', 'Chỉ Quản trị viên tổng mới có quyền thêm hoặc xóa Quản trị viên.', 'p4note'));
      return box;
    }
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', 'Phân quyền Quản trị viên'),
      btn('Tải lại danh sách', async () => {
        state.adminsList = null;
        draw();
      })
    );
    box.append(head);

    // Pinned Super Admin card (immutable)
    const superCard = el('div', undefined, 'tt-admin-card super');
    superCard.append(
      el('strong', `Quản trị viên tối cao (duy nhất): ${SUPER_ADMIN_EMAIL}`),
      el('p', 'Toàn quyền hệ thống · Quản lý phân quyền 5 vai trò & 11 quyền · Nhận đơn từ CTV chưa có Sales phụ trách · Không thể bị xóa.', 'p4note')
    );
    box.append(superCard);

    // Add New Staff / Admin form (Role selector + all 10 tickable permissions)
    const addBox = el('form', undefined, 'tt-admin-card');
    addBox.append(el('h3', 'Thêm Quản trị viên / Nhân viên bằng Email'));
    const g = el('div', undefined, 'p4grid');
    const lMail = el('label', 'Email được cấp quyền');
    const iMail = el('input'); iMail.type = 'email'; iMail.required = true; iMail.placeholder = 'nhanvien@gmail.com';
    lMail.append(iMail);
    const lName = el('label', 'Tên hiển thị');
    const iName = el('input'); iName.type = 'text'; iName.placeholder = 'Ví dụ: Sale Minh Anh';
    lName.append(iName);
    const lRole = el('label', 'Vai trò nhân sự');
    const sRole = el('select');
    for (const r of STAFF_ROLES) { const o = el('option', r.label); o.value = r.key; sRole.append(o); }
    sRole.value = 'admin';
    lRole.append(sRole);
    g.append(lMail, lName, lRole);
    addBox.append(g);

    addBox.append(el('strong', 'Danh sách 11 quyền (tự chọn theo vai trò, chị có thể tick/bỏ tick tùy ý):'));
    const permGrid = el('div', undefined, 'tt-admin-perm-grid');
    const newPerms = defaultPermsForRole('admin');
    const permCheckboxes = new Map();
    for (const p of ADMIN_PERMISSIONS) {
      const row = el('label', undefined, 'tt-check-row');
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = Boolean(newPerms[p.key]);
      cb.onchange = () => { newPerms[p.key] = cb.checked; };
      permCheckboxes.set(p.key, cb);
      row.append(cb, el('span', p.label));
      permGrid.append(row);
    }
    sRole.onchange = () => {
      const preset = defaultPermsForRole(sRole.value);
      for (const [k, cb] of permCheckboxes.entries()) {
        newPerms[k] = Boolean(preset[k]);
        cb.checked = newPerms[k];
      }
    };
    addBox.append(permGrid);

    const addControls = el('div', undefined, 'p4controls');
    const addBtn = el('button', 'Thêm Nhân sự / Quản trị viên', 'action p4primary');
    addBtn.type = 'submit';
    addControls.append(addBtn);
    addBox.append(addControls);

    addBox.onsubmit = async (e) => {
      e.preventDefault();
      const targetEmail = iMail.value.trim().toLowerCase();
      if (!targetEmail || targetEmail === SUPER_ADMIN_EMAIL) {
        setStatus('Email không hợp lệ hoặc trùng Quản trị viên tối cao.');
        return;
      }
      addBtn.disabled = true;
      setStatus('Đang lưu tài khoản ' + targetEmail + '…');
      try {
        const tok = await ctx.getAdminToken();
        const saved = await ctx.firestore.saveAdminRecord({
          email: targetEmail,
          name: iName.value.trim(),
          staffRole: sRole.value,
          active: true,
          permissions: { ...newPerms }
        }, tok);
        state.adminsList = [...(state.adminsList || []).filter(x => x.email !== saved.email), saved].sort((a, b) => a.email.localeCompare(b.email));
        iMail.value = ''; iName.value = '';
        setStatus('Đã cấp quyền ' + (STAFF_ROLE_LABELS[saved.staffRole] || saved.staffRole) + ' cho ' + saved.email + '. Người này đăng nhập bằng đúng email trên và xác minh hộp thư Firebase.');
        draw();
      } catch (err) {
        setStatus('Chưa thêm được: ' + (err?.message || 'Lỗi kết nối.'));
      } finally {
        addBtn.disabled = false;
      }
    };
    box.append(addBox);

    // List existing staff/admins
    const listWrap = el('div');
    if (state.adminsList === null && !state.adminsLoading) {
      state.adminsLoading = true;
      listWrap.append(el('p', 'Đang tải danh sách nhân sự…', 'p4note'));
      (async () => {
        try {
          const tok = await ctx.getAdminToken();
          state.adminsList = await ctx.firestore.listAdmins(tok);
        } catch (err) {
          state.adminsList = [];
          setStatus('Chưa tải được danh sách nhân sự: ' + (err?.message || ''));
        } finally {
          state.adminsLoading = false;
          if (state.tab === 'admins') draw();
        }
      })();
    } else if (!state.adminsList || !state.adminsList.length) {
      listWrap.append(el('p', 'Chưa có nhân sự / quản trị viên cấp dưới nào.', 'p4note'));
    } else {
      listWrap.append(el('h3', `Nhân sự & Quản trị viên đã cấp quyền (${state.adminsList.length})`));
      for (const adm of state.adminsList) {
        const card = el('div', undefined, 'tt-admin-card');
        const cHead = el('div', undefined, 'ds-sec-head');
        const titleBox = el('div');
        titleBox.append(
          el('span', STAFF_ROLE_LABELS[adm.staffRole] || 'Quản trị viên', 'tt-role-pill'),
          el('strong', ` ${adm.name || adm.email} (${adm.email})`)
        );
        const act = el('div', undefined, 'p4controls');
        const portalUrl = location.origin + location.pathname;
        const inviteText = `Bạn đã được cấp quyền ${STAFF_ROLE_LABELS[adm.staffRole] || 'Nhân sự'} trên Cổng CTV Times Travel (${portalUrl}). Hãy mở link bằng Chrome/Safari, chọn tab "Quản trị viên" rồi bấm "Đăng nhập bằng tài khoản Google (Gmail)" bằng đúng email ${adm.email} để vào làm việc ngay.`;
        act.append(
          btn('Gửi email mời', () => {
            const sub = encodeURIComponent('Mời kích hoạt tài khoản Times Travel CTV');
            const bd = encodeURIComponent(inviteText);
            window.open(`mailto:${encodeURIComponent(adm.email)}?subject=${sub}&body=${bd}`, '_blank');
          }),
          btn('Sao chép lời mời', () => { ctx.onCopy?.(inviteText); setStatus('Đã sao chép hướng dẫn gửi cho ' + adm.email + '.'); })
        );
        cHead.append(titleBox, act);
        card.append(cHead);

        let editRole = adm.staffRole || 'admin';
        const editPerms = { ...adm.permissions };
        const roleRow = el('label', 'Vai trò nhân sự');
        const roleSel = el('select');
        for (const r of STAFF_ROLES) { const o = el('option', r.label); o.value = r.key; roleSel.append(o); }
        roleSel.value = editRole;
        roleRow.append(roleSel);
        card.append(roleRow);

        const pg = el('div', undefined, 'tt-admin-perm-grid');
        const cardCbs = new Map();
        for (const p of ADMIN_PERMISSIONS) {
          const row = el('label', undefined, 'tt-check-row');
          const cb = el('input'); cb.type = 'checkbox'; cb.checked = Boolean(editPerms[p.key]);
          cb.onchange = () => { editPerms[p.key] = cb.checked; };
          cardCbs.set(p.key, cb);
          row.append(cb, el('span', p.label));
          pg.append(row);
        }
        roleSel.onchange = () => {
          editRole = roleSel.value;
          const preset = defaultPermsForRole(editRole);
          for (const [k, cb] of cardCbs.entries()) { editPerms[k] = Boolean(preset[k]); cb.checked = editPerms[k]; }
        };
        card.append(pg);

        const rowAct = el('div', undefined, 'p4controls');
        rowAct.append(
          btn('Lưu quyền', async () => {
            setStatus('Đang cập nhật quyền cho ' + adm.email + '…');
            try {
              const tok = await ctx.getAdminToken();
              const updated = await ctx.firestore.saveAdminRecord({ email: adm.email, name: adm.name, staffRole: editRole, active: true, permissions: editPerms }, tok);
              adm.staffRole = updated.staffRole;
              adm.permissions = updated.permissions;
              setStatus('Đã cập nhật quyền cho ' + adm.email + '.');
              draw();
            } catch (err) { setStatus('Lỗi cập nhật: ' + (err?.message || '')); }
          }, 'action p4primary'),
          btn('Xóa nhân sự', async () => {
            setStatus('Đang xóa quyền của ' + adm.email + '…');
            try {
              const tok = await ctx.getAdminToken();
              await ctx.firestore.deleteAdminRecord(adm.email, tok);
              state.adminsList = state.adminsList.filter(x => x.email !== adm.email);
              setStatus('Đã thu hồi quyền của ' + adm.email + '.');
              draw();
            } catch (err) { setStatus('Lỗi xóa: ' + (err?.message || '')); }
          })
        );
        card.append(rowAct);
        listWrap.append(card);
      }
    }
    box.append(listWrap);
    return box;
  }

  /* TAB: LANDTOUR & TOUR TRỌN GÓI WORD EDITOR */
  function renderLandtoursTab() {
    const wrap = el('div');
    renderLandtourEditor(wrap, {
      landtours: state.landtours,
      editTourId: ctx.editTourId || null,
      firestore: ctx.firestore,
      webhookUrl: ctx.webhookUrl,
      getAdminToken: ctx.getAdminToken,
      onUpdatedLandtours: (nextList) => {
        state.landtours = nextList;
        state.flights = nextList;
        ctx.onUpdated({ ...ctx.siteContent, design: state.design, deals: state.deals, inventory: state.inventory, landtours: nextList, tickets: state.tickets, incentives: state.incentives, flights: nextList });
      }
    });
    return wrap;
  }

  /* TAB: DUYỆT CTV LOẠI 2, QUẢN LÝ MÃ MỜI & ĐƠN HÀNG ĐỊNH TUYẾN THEO SALES / QUẢN TRỊ TỐI CAO */
  function renderCtvOrdersTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', 'Duyệt tài khoản CTV, Mã mời & Đơn hàng kiểm tra phòng'),
      btn('Tải lại danh sách', () => {
        state.ctvAccounts = null;
        state.ctvInviteCodes = null;
        state.portalOrders = null;
        draw();
      })
    );
    box.append(head);

    const needsInvites = can('approve_ctv') && state.ctvInviteCodes === null;
    if ((state.ctvAccounts === null || state.portalOrders === null || needsInvites) && !state.ctvOrdersLoading) {
      state.ctvOrdersLoading = true;
      box.append(el('p', 'Đang tải danh sách CTV, mã mời & đơn hàng…', 'p4note'));
      (async () => {
        try {
          const tok = await ctx.getAdminToken();
          const [ctvs, invites, ords, staff] = await Promise.all([
            can('approve_ctv') && typeof ctx.firestore?.listCtvAccounts === 'function'
              ? ctx.firestore.listCtvAccounts(tok).catch(() => [])
              : Promise.resolve([]),
            can('approve_ctv') && typeof ctx.firestore?.listCtvInviteCodes === 'function'
              ? ctx.firestore.listCtvInviteCodes(tok).catch(() => [])
              : Promise.resolve([]),
            typeof ctx.firestore?.listPortalOrders === 'function'
              ? ctx.firestore.listPortalOrders(tok).catch(() => [])
              : Promise.resolve([]),
            state.adminsList === null && isSuper && typeof ctx.firestore?.listAdmins === 'function'
              ? ctx.firestore.listAdmins(tok).catch(() => [])
              : Promise.resolve(state.adminsList || [])
          ]);
          state.ctvAccounts = ctvs;
          state.ctvInviteCodes = invites;
          state.portalOrders = ords;
          if (state.adminsList === null && isSuper) state.adminsList = staff;
        } finally {
          state.ctvOrdersLoading = false;
          if (state.tab === 'ctv_orders') draw();
        }
      })();
      return box;
    }

    // Section 1: CTV Invite Codes & CTV Account Approval (for approve_ctv / isSuperAdmin — Mục 1 Thẻ 8)
    if (can('approve_ctv')) {
      const dir7 = getPortalStaffDirectoryV68(ctx.siteContent?.directory?.staff || DEFAULT_COMPANY_DIRECTORY.staff);
      const salesChoicesMap = new Map();
      salesChoicesMap.set(SUPER_ADMIN_EMAIL, { email: SUPER_ADMIN_EMAIL, name: 'Quản trị viên tối cao (' + SUPER_ADMIN_EMAIL + ')' });
      for (const s of dir7) {
        if (s.email && s.portalGroupKey === 'sales' && !salesChoicesMap.has(s.email)) {
          salesChoicesMap.set(s.email, { email: s.email, name: `${s.name}${s.staffCode ? ' [' + s.staffCode + ']' : ''} · ${s.role || 'Sales'}` });
        }
      }
      for (const a of (state.adminsList || [])) {
        if (a.email && !salesChoicesMap.has(a.email)) {
          salesChoicesMap.set(a.email, { email: a.email, name: `${a.name || a.email} · ${STAFF_ROLE_LABELS[a.staffRole] || 'Sales'}` });
        }
      }
      const salesChoices = Array.from(salesChoicesMap.values());

      // 1A. Personal CTV Invite Code Manager (catalog.saveCtvInviteCode / catalog.listCtvInviteCodes)
      const inviteBox = el('article', undefined, 'tt-admin-card ds-ctv-invite-box');
      inviteBox.setAttribute('data-ds-section', 'ctv-invites');
      const invHead = el('div', undefined, 'ds-sec-head');
      invHead.append(
        el('h3', 'Quản lý Mã mời CTV riêng & Mã giới thiệu nhân viên')
      );
      inviteBox.append(
        invHead,
        el('p', 'CTV đăng ký bằng Mã giới thiệu nhân viên hợp lệ hoặc tạo hồ sơ chờ Quản trị viên duyệt mở quyền. Chị có thể tạo hoặc thu hồi Mã mời CTV riêng bên dưới:', 'p4note')
      );

      const invForm = el('form', undefined, 'p4grid');
      invForm.setAttribute('data-ds-form', 'create-invite');
      const lCode = el('label', 'Mã mời CTV riêng (4-32 ký tự chữ/số)');
      const codeRow = el('div', undefined, 'p4controls');
      const iCode = el('input');
      iCode.type = 'text';
      iCode.required = true;
      iCode.placeholder = 'VD: LINHVIP2027';
      iCode.setAttribute('data-invite-field', 'code');
      const genBtn = btn('Tạo ngẫu nhiên', () => {
        iCode.value = 'CTV' + Math.random().toString(36).slice(2, 7).toUpperCase();
      }, 'action soft');
      codeRow.append(iCode, genBtn);
      lCode.append(codeRow);

      const lInvSales = el('label', 'Sales phụ trách gắn sẵn (tùy chọn)');
      const sInvSales = el('select');
      sInvSales.setAttribute('data-invite-field', 'assignedSalesEmail');
      const invEmptyOpt = el('option', '— Để Quản trị viên phân công sau —');
      invEmptyOpt.value = '';
      sInvSales.append(invEmptyOpt);
      for (const sc of salesChoices) {
        const o = el('option', sc.name);
        o.value = sc.email;
        sInvSales.append(o);
      }
      lInvSales.append(sInvSales);

      const lMax = el('label', 'Giới hạn lượt dùng (0 = không giới hạn)');
      const iMax = el('input');
      iMax.type = 'number';
      iMax.min = '0';
      iMax.value = '0';
      iMax.setAttribute('data-invite-field', 'maxUses');
      lMax.append(iMax);

      const lExp = el('label', 'Hạn sử dụng (tùy chọn)');
      const iExp = el('input');
      iExp.type = 'date';
      iExp.setAttribute('data-invite-field', 'expiresAt');
      lExp.append(iExp);

      const lNote = el('label', 'Ghi chú mã mời');
      const iNote = el('input');
      iNote.type = 'text';
      iNote.placeholder = 'VD: CTV đối tác miền Trung';
      iNote.setAttribute('data-invite-field', 'note');
      lNote.append(iNote);

      const submitInvWrap = el('div', undefined, 'p4controls');
      submitInvWrap.style.alignSelf = 'end';
      const submitInvBtn = el('button', 'Tạo mã mời CTV riêng', 'action p4primary');
      submitInvBtn.type = 'submit';
      submitInvBtn.setAttribute('data-invite-action', 'create');
      submitInvWrap.append(submitInvBtn);

      invForm.append(lCode, lInvSales, lMax, lExp, lNote, submitInvWrap);
      invForm.onsubmit = async (ev) => {
        ev.preventDefault();
        const cleanCode = iCode.value.trim().toUpperCase();
        if (!cleanCode) return;
        submitInvBtn.disabled = true;
        setStatus(`Đang lưu mã mời ${cleanCode}…`);
        try {
          const tok = await ctx.getAdminToken();
          const matchedSale = salesChoices.find(x => x.email === sInvSales.value);
          const saved = await ctx.firestore.saveCtvInviteCode({
            code: cleanCode,
            note: iNote.value.trim(),
            assignedSalesEmail: sInvSales.value,
            assignedSalesName: matchedSale ? matchedSale.name : sInvSales.value,
            maxUses: Math.max(0, Number(iMax.value || 0)),
            expiresAt: iExp.value || '',
            active: true
          }, tok);
          state.ctvInviteCodes = [
            saved,
            ...(state.ctvInviteCodes || []).filter(x => x.code !== saved.code)
          ];
          iCode.value = '';
          iNote.value = '';
          setStatus(`Đã tạo mã mời CTV riêng: ${saved.code}`);
          draw();
        } catch (err) {
          setStatus('Lỗi lưu mã mời: ' + (err?.message || 'Kiểm tra quyền approve_ctv'));
        } finally {
          submitInvBtn.disabled = false;
        }
      };
      inviteBox.append(invForm);

      const invites = state.ctvInviteCodes || [];
      if (invites.length) {
        const invWrap = el('div', undefined, 'p4scroll');
        const invTbl = el('table', undefined, 'p4table ds-invite-table');
        const invThead = el('thead'), invHr = el('tr');
        for (const hTxt of ['Mã mời riêng', 'Trạng thái', 'Lượt dùng', 'Sales gắn sẵn', 'Hạn / Ghi chú', 'Thao tác']) {
          invHr.append(el('th', hTxt));
        }
        invThead.append(invHr);
        invTbl.append(invThead);
        const invTb = el('tbody');
        for (const inv of invites) {
          const isAct = inv.active !== false && String(inv.status || 'ACTIVE').toUpperCase() !== 'REVOKED';
          const tr = el('tr');
          tr.setAttribute('data-invite-code', String(inv.code || ''));
          const tdCode = el('td');
          tdCode.append(el('span', inv.code || '', 'ds-code-pill'));
          const tdSt = el('td');
          tdSt.append(el('span', isAct ? 'Đang hiệu lực' : 'Đã thu hồi', 'tt-role-pill ' + (isAct ? 'tt-status-approved' : 'tt-status-rejected')));
          const maxU = Number(inv.maxUses || 0);
          const usedU = Number(inv.usedCount || 0);
          const tdUses = el('td', maxU > 0 ? `${usedU} / ${maxU}` : `${usedU} (Không giới hạn)`);
          const tdSale = el('td', inv.assignedSalesEmail || 'Chưa gắn');
          const tdMeta = el('td', [inv.expiresAt ? 'Hạn: ' + inv.expiresAt : '', inv.note || ''].filter(Boolean).join(' · ') || '—');
          const tdAct = el('td');
          const actBtns = el('div', undefined, 'p4controls');
          actBtns.append(
            btn('Sao chép', () => {
              ctx.onCopy?.(inv.code);
              setStatus('Đã sao chép mã mời ' + inv.code);
            }, 'action soft'),
            btn(isAct ? 'Thu hồi mã' : 'Mở lại mã', async () => {
              setStatus(`Đang cập nhật mã mời ${inv.code}…`);
              try {
                const tok = await ctx.getAdminToken();
                const updated = await ctx.firestore.saveCtvInviteCode({
                  ...inv,
                  active: !isAct
                }, tok);
                Object.assign(inv, updated);
                setStatus(isAct ? `Đã thu hồi mã mời ${inv.code}.` : `Đã kích hoạt lại mã mời ${inv.code}.`);
                draw();
              } catch (err) {
                setStatus('Lỗi cập nhật mã mời: ' + (err?.message || ''));
              }
            }, isAct ? 'action soft' : 'action p4primary')
          );
          tdAct.append(actBtns);
          tr.append(tdCode, tdSt, tdUses, tdSale, tdMeta, tdAct);
          invTb.append(tr);
        }
        invTbl.append(invTb);
        invWrap.append(invTbl);
        inviteBox.append(invWrap);
      }
      box.append(inviteBox);

      // 1B. CTV Account Approval Table with Registration Code, Phone & OTP Status
      const ctvList = state.ctvAccounts || [];
      const pendingCnt = ctvList.filter(c => (c.approvalStatus || 'PENDING_APPROVAL') === 'PENDING_APPROVAL').length;
      const appHead = el('div', undefined, 'ds-sec-head');
      appHead.append(el('h3', `Tài khoản CTV đăng ký (${ctvList.length}${pendingCnt ? ` · ${pendingCnt} chờ duyệt` : ''})`));
      const filterBar = el('div', undefined, 'p4controls');
      for (const [fKey, fLbl] of [
        ['ALL', `Tất cả (${ctvList.length})`],
        ['PENDING_APPROVAL', `Chờ duyệt (${pendingCnt})`],
        ['APPROVED', 'Đã duyệt'],
        ['REJECTED', 'Từ chối']
      ]) {
        filterBar.append(btn(fLbl, () => { state.ctvStatusFilter = fKey; draw(); }, state.ctvStatusFilter === fKey ? 'action p4primary' : 'action soft'));
      }
      appHead.append(filterBar);
      box.append(appHead);

      const filteredCtvs = state.ctvStatusFilter === 'ALL'
        ? ctvList
        : ctvList.filter(c => (c.approvalStatus || 'PENDING_APPROVAL') === state.ctvStatusFilter);

      if (!filteredCtvs.length) {
        box.append(el('p', ctvList.length ? 'Không có tài khoản CTV ở trạng thái đang lọc.' : 'Chưa có CTV đăng ký tài khoản mới.', 'p4note'));
      } else {
        const tblWrap = el('div', undefined, 'p4scroll ds-ctv-approval-wrap');
        tblWrap.setAttribute('data-ds-section', 'ctv-approvals');
        const tbl = el('table', undefined, 'p4table ds-ctv-approval-table');
        const thead = el('thead'), hr = el('tr');
        for (const colTitle of ['Họ tên & Email', 'SĐT', 'Mã đăng ký', 'OTP', 'Trạng thái', 'Phân Sales & Phê duyệt']) {
          hr.append(el('th', colTitle));
        }
        thead.append(hr);
        tbl.append(thead);
        const tbody = el('tbody');

        for (const ctv of filteredCtvs) {
          const tr = el('tr');
          tr.setAttribute('data-ctv-uid', String(ctv.uid || ''));
          const stClass = ctv.approvalStatus === 'APPROVED'
            ? 'tt-status-approved'
            : ctv.approvalStatus === 'REJECTED'
              ? 'tt-status-rejected'
              : 'tt-status-pending';
          const stLabel = ctv.approvalStatus === 'APPROVED'
            ? 'Đã duyệt'
            : ctv.approvalStatus === 'REJECTED'
              ? 'Từ chối'
              : 'Chờ duyệt';

          // Col 1: Name & Email
          const tdUser = el('td');
          tdUser.append(
            el('strong', ctv.fullName || ctv.email || 'CTV'),
            el('div', ctv.email || '—', 'p4note')
          );
          if (ctv.area) tdUser.append(el('div', 'Khu vực: ' + ctv.area, 'p4note'));

          // Col 2: SĐT
          const tdPhone = el('td', ctv.phone || 'Chưa cập nhật');
          tdPhone.setAttribute('data-col', 'phone');

          // Col 3: Mã giới thiệu nhân viên / Mã mời CTV riêng
          const tdCode = el('td');
          tdCode.setAttribute('data-col', 'inviteCode');
          tdCode.append(el('span', ctv.inviteCode || 'Không có mã', 'ds-code-pill'));

          // Col 4: OTP status ("Đã xác thực Zalo" vs "Chờ xác thực số điện thoại")
          const tdOtp = el('td');
          tdOtp.setAttribute('data-col', 'otp');
          const isPendingPhone = ctv.phoneVerificationStatus === 'PENDING_PHONE_VERIFY' || Boolean(ctv.otpFallbackManual);
          const isOtpOk = (ctv.phoneVerificationStatus === 'VERIFIED' || Boolean(ctv.otpVerified)) && !isPendingPhone;
          const rawCh = String(ctv.otpChannel || '').toLowerCase();
          const chSuffix = isOtpOk && rawCh
            ? ` (${rawCh.startsWith('zalo') ? 'Zalo' : 'Email'})`
            : '';
          const otpBadge = el(
            'span',
            isOtpOk ? `Đã xác thực SĐT${chSuffix}` : 'Chờ xác thực số điện thoại',
            'ds-otp-badge ' + (isOtpOk ? 'ok' : 'manual')
          );
          tdOtp.append(otpBadge);

          // Col 5: Approval status
          const tdStatus = el('td');
          tdStatus.append(el('span', stLabel, 'tt-role-pill ' + stClass));
          if (ctv.assignedSalesEmail) {
            tdStatus.append(el('div', 'Sales: ' + ctv.assignedSalesEmail, 'p4note'));
          }

          // Col 6: Sales assignment & Approve / Reject actions
          const tdAct = el('td');
          const stack = el('div', undefined, 'ds-ctv-sales-stack');
          const sSales = el('select');
          sSales.setAttribute('aria-label', 'Phân Sales phụ trách');
          const emptyOpt = el('option', '— Chưa phân (về Quản trị tối cao) —');
          emptyOpt.value = '';
          sSales.append(emptyOpt);
          for (const sc of salesChoices) {
            const o = el('option', sc.name);
            o.value = sc.email;
            sSales.append(o);
          }
          sSales.value = ctv.assignedSalesEmail || '';

          const iCustom = el('input');
          iCustom.type = 'email';
          iCustom.placeholder = 'Hoặc nhập Email Sales khác';

          const acts = el('div', undefined, 'p4controls');
          const approveBtn = btn('Duyệt mở quyền xem giá', async () => {
            const targetEmail = (iCustom.value.trim() || sSales.value || '').toLowerCase();
            const match = salesChoices.find(x => x.email === targetEmail);
            setStatus('Đang duyệt mở quyền xem giá cho ' + ctv.email + '…');
            try {
              const tok = await ctx.getAdminToken();
              const updated = await ctx.firestore.updateCtvAccount(ctv.uid, {
                approvalStatus: 'APPROVED',
                approvedBy: ctx.adminEmail || SUPER_ADMIN_EMAIL,
                approvedAt: new Date().toISOString(),
                assignedSalesEmail: targetEmail,
                assignedSalesName: match ? match.name : targetEmail
              }, tok);
              Object.assign(ctv, updated);
              setStatus('Đã duyệt mở quyền xem giá cho CTV ' + ctv.email + (targetEmail ? ' (Sales: ' + targetEmail + ')' : '') + '.');
              draw();
            } catch (err) {
              setStatus('Lỗi duyệt CTV: ' + (err?.message || ''));
            }
          }, 'action p4primary');
          approveBtn.setAttribute('data-ctv-action', 'approve');

          const rejectBtn = btn('Từ chối', async () => {
            setStatus('Đang cập nhật từ chối cho ' + ctv.email + '…');
            try {
              const tok = await ctx.getAdminToken();
              const updated = await ctx.firestore.updateCtvAccount(ctv.uid, {
                approvalStatus: 'REJECTED',
                approvedBy: ctx.adminEmail || SUPER_ADMIN_EMAIL
              }, tok);
              Object.assign(ctv, updated);
              setStatus('Đã từ chối tài khoản ' + ctv.email + '.');
              draw();
            } catch (err) {
              setStatus('Lỗi cập nhật: ' + (err?.message || ''));
            }
          }, 'action soft');
          rejectBtn.setAttribute('data-ctv-action', 'reject');

          acts.append(approveBtn, rejectBtn);
          stack.append(sSales, iCustom, acts);
          tdAct.append(stack);

          tr.append(tdUser, tdPhone, tdCode, tdOtp, tdStatus, tdAct);
          tbody.append(tr);
        }
        tbl.append(tbody);
        tblWrap.append(tbl);
        box.append(tblWrap);
      }
    }

    // Section 2: Routed Orders Inbox
    const myEmail = String(ctx.adminEmail || '').toLowerCase();
    const allOrders = state.portalOrders || [];
    const myOrders = (isSuper || can('approve_ctv')) ? allOrders : allOrders.filter(o => String(o.assignedSalesEmail || '').toLowerCase() === myEmail);
    box.append(el('h3', `Đơn hàng & Yêu cầu kiểm tra phòng (${myOrders.length})`));
    if (!myOrders.length) {
      box.append(el('p', 'Chưa có đơn hàng nào gửi vào hộp thư phụ trách.', 'p4note'));
    } else {
      for (const ord of myOrders) {
        const card = el('div', undefined, 'tt-admin-card');
        const h = el('div', undefined, 'ds-sec-head');
        const t = el('div');
        const isUnassigned = ord.assignmentStatus === 'UNASSIGNED' || !ord.assignedSalesEmail;
        t.append(el('span', ord.status || 'Mới nhận', 'tt-role-pill'));
        if (isUnassigned) {
          t.append(' ', el('span', 'Chờ phân công', 'tt-unassigned-pill'));
        }
        t.append(el('strong', ` ${ord.orderCode || ord.orderId} · ${ord.hotelName || 'Yêu cầu báo giá'}`));
        h.append(t, el('span', ord.ctvType === 'ACCESS_CODE' ? 'CTV Mã truy cập' : 'CTV Tài khoản', 'p4note'));
        card.append(h);
        card.append(el('p', [
          ord.ctvName ? 'CTV: ' + ord.ctvName : '',
          ord.ctvPhone ? 'SĐT/Zalo: ' + ord.ctvPhone : '',
          'Phụ trách: ' + (isUnassigned ? 'Chờ phân công' : ord.assignedSalesEmail)
        ].filter(Boolean).join(' · '), 'p4note'));
        if (ord.summary) card.append(el('p', ord.summary, 'p4text'));
        const acts = el('div', undefined, 'p4controls');
        for (const st of ['Đang xử lý', 'Đã báo giá', 'Đã xác nhận', 'Hoàn tất', 'Hủy']) {
          acts.append(btn(st, async () => {
            try {
              const tok = await ctx.getAdminToken();
              await ctx.firestore.updatePortalOrder(ord.orderId, { status: st }, tok);
              ord.status = st;
              setStatus('Đã cập nhật đơn ' + (ord.orderCode || ord.orderId) + ' -> ' + st + '.');
              draw();
            } catch (err) { setStatus('Lỗi cập nhật đơn: ' + (err?.message || '')); }
          }, ord.status === st ? 'action p4primary' : 'action soft'));
        }
        card.append(acts);
        box.append(card);
      }
    }
    return box;
  }

  /* TAB: VÉ VUI CHƠI (Mr. Toàn) */
  function renderTicketsTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', `Quản lý Vé vui chơi & Cáp treo (${state.tickets.length} dịch vụ)`),
      (() => {
        const g = el('div', undefined, 'p4controls');
        g.append(
          btn('Thêm vé vui chơi mới', () => {
            state.tickets.unshift({
              id: 'tk-' + Date.now(),
              title: 'Vé khu vui chơi / Cáp treo mới',
              destination: 'Đà Nẵng',
              contactName: 'Mr. Phùng Đức Toàn',
              contactPhone: '0348.191.188',
              shortDesc: '',
              prices: [{ label: 'Vé người lớn', retailPrice: 0, agencyPrice: 0, unit: 'vé' }],
              active: true
            });
            draw();
          }, 'action soft'),
          btn('Lưu Vé vui chơi', () => persistAll('tickets'), 'action p4primary')
        );
        return g;
      })()
    );
    box.append(head);
    for (const [idx, tk] of state.tickets.entries()) {
      const card = el('article', undefined, 'p4block');
      const top = el('div', undefined, 'ds-sec-head');
      top.append(el('h3', `#${idx + 1} · ${tk.title || 'Vé vui chơi'}`), btn('Xóa', () => { state.tickets.splice(idx, 1); draw(); }));
      card.append(top);
      const g = el('div', undefined, 'p4grid');
      const fT = el('label', 'Tên vé / dịch vụ'); const iT = el('input'); iT.value = tk.title || ''; iT.oninput = () => { tk.title = iT.value; }; fT.append(iT);
      const fD = el('label', 'Điểm đến'); const iD = el('input'); iD.value = tk.destination || ''; iD.oninput = () => { tk.destination = iD.value; }; fD.append(iD);
      const p0 = (tk.prices ||= [{ label: 'Vé người lớn', retailPrice: 0, agencyPrice: 0, unit: 'vé' }])[0];
      const fR = el('label', 'Giá khách lẻ (VNĐ)'); const iR = el('input'); iR.type = 'number'; iR.value = String(p0.retailPrice || 0); iR.oninput = () => { p0.retailPrice = Number(iR.value || 0); }; fR.append(iR);
      const fA = el('label', 'Giá Đại lý / CTV (VNĐ)'); const iA = el('input'); iA.type = 'number'; iA.value = String(p0.agencyPrice || 0); iA.oninput = () => { p0.agencyPrice = Number(iA.value || 0); }; fA.append(iA);
      g.append(fT, fD, fR, fA);
      card.append(g);
      const tkThumb = makeMediaPicker('Ảnh bìa vé vui chơi (Thumbnail)', tk.thumbnail || '', val => { tk.thumbnail = val; draw(); }, uploadCtxFor('ticket'));
      card.append(tkThumb.wrap);
      if (tk.thumbnail) {
        const tim = el('img', undefined, 'ds-thumb-preview');
        tim.src = normalizeMediaUrl(tk.thumbnail) || tk.thumbnail;
        card.append(tim);
      }
      const fS = el('label', 'Mô tả ngắn / Quyền lợi'); const tS = el('textarea'); tS.rows = 2; tS.value = tk.shortDesc || ''; tS.oninput = () => { tk.shortDesc = tS.value; }; fS.append(tS);
      card.append(fS);
      box.append(card);
    }
    return box;
  }

  /* TAB: THƯỞNG CTV & MỐC ĐÊM PHÒNG */
  function renderIncentivesTab() {
    const box = el('div', undefined, 'p4input ds-section');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', 'Chương trình Thưởng thêm sản phẩm đẩy bán & Mốc đêm phòng'),
      btn('Lưu chương trình Thưởng', () => persistAll('incentives'), 'action p4primary')
    );
    box.append(head);

    const pbHead = el('div', undefined, 'ds-sec-head');
    pbHead.append(
      el('h3', `Sản phẩm đẩy bán gắn nhãn "Có thưởng thêm" (${state.incentives.pushBonuses.length})`),
      btn('Thêm đợt đẩy bán', () => {
        state.incentives.pushBonuses.unshift({
          id: 'pb-' + Date.now(),
          hotelId: '',
          title: 'Đợt đẩy bán tuần này',
          roomScope: 'Tất cả hạng phòng trong quỹ',
          stayDates: 'Trong tuần (CN – T5)',
          minNights: 1,
          reward: 'Thưởng thêm 100.000đ / đêm phòng hoàn tất',
          conditions: 'Áp dụng cho booking thanh toán và hoàn tất lưu trú theo quy định.',
          active: true
        });
        draw();
      }, 'action soft')
    );
    box.append(pbHead);

    for (const [idx, pb] of state.incentives.pushBonuses.entries()) {
      const card = el('article', undefined, 'p4block');
      const top = el('div', undefined, 'ds-sec-head');
      top.append(el('h4', `#${idx + 1} · ${pb.title || 'Đợt thưởng thêm'}`), btn('Xóa', () => { state.incentives.pushBonuses.splice(idx, 1); draw(); }));
      card.append(top);
      const g = el('div', undefined, 'p4grid');
      const fH = hotelSelect(pb.hotelId, v => { pb.hotelId = v; }, 'Chọn khách sạn áp dụng');
      const fT = el('label', 'Tên đợt thưởng'); const iT = el('input'); iT.value = pb.title || ''; iT.oninput = () => { pb.title = iT.value; }; fT.append(iT);
      const fR = el('label', 'Hạng phòng áp dụng'); const iR = el('input'); iR.value = pb.roomScope || ''; iR.oninput = () => { pb.roomScope = iR.value; }; fR.append(iR);
      const fD = el('label', 'Ngày ở cần tăng bán'); const iD = el('input'); iD.value = pb.stayDates || ''; iD.oninput = () => { pb.stayDates = iD.value; }; fD.append(iD);
      const fW = el('label', 'Mức thưởng / Quyền lợi CTV'); const iW = el('input'); iW.value = pb.reward || ''; iW.oninput = () => { pb.reward = iW.value; }; fW.append(iW);
      const fN = el('label', 'Số đêm tối thiểu'); const iN = el('input'); iN.type = 'number'; iN.min = '1'; iN.value = String(pb.minNights || 1); iN.oninput = () => { pb.minNights = Math.max(1, Number(iN.value || 1)); }; fN.append(iN);
      g.append(fH, fT, fR, fD, fW, fN);
      card.append(g);
      const fC = el('label', 'Điều kiện áp dụng'); const tC = el('textarea'); tC.rows = 2; tC.value = pb.conditions || ''; tC.oninput = () => { pb.conditions = tC.value; }; fC.append(tC);
      card.append(fC);
      box.append(card);
    }

    const ms = state.incentives.milestone;
    const msCard = el('article', undefined, 'p4block');
    msCard.append(el('h3', 'Chương trình thưởng theo Mốc đêm phòng (cộng dồn theo tài khoản CTV)'));
    const fMt = el('label', 'Tên chương trình mốc đêm'); const iMt = el('input'); iMt.value = ms.title || ''; iMt.oninput = () => { ms.title = iMt.value; }; fMt.append(iMt);
    msCard.append(fMt);
    for (const [idx, tier] of ms.tiers.entries()) {
      const g = el('div', undefined, 'p4grid');
      const lN = el('label', `Mốc #${idx + 1} (số đêm phòng)`); const iN = el('input'); iN.type = 'number'; iN.min = '1'; iN.value = String(tier.nights || 10); iN.oninput = () => { tier.nights = Math.max(1, Number(iN.value || 1)); }; lN.append(iN);
      const lRw = el('label', `Quyền lợi mốc #${idx + 1}`); const iRw = el('input'); iRw.value = tier.reward || ''; iRw.oninput = () => { tier.reward = iRw.value; }; lRw.append(iRw);
      g.append(lN, lRw);
      msCard.append(g);
    }
    msCard.append(btn('Thêm mốc đêm mới', () => { ms.tiers.push({ nights: 30, reward: 'Mức thưởng mới' }); draw(); }, 'action soft'));
    box.append(msCard);
    return box;
  }

  /* TAB: ĐIỂM THƯỞNG CTV, MỐC SALES & CTVADMIN (LAZY-LOADED 0 KB CHO CTV!) */
  function renderLoyaltyTab() {
    const host = el('div', undefined, 'ds-loyalty-host');
    host.append(el('p', 'Đang tải bảng quản trị Điểm thưởng, Mốc Sales & CTVAdmin…', 'p4note'));
    (async () => {
      try {
        const mod = await import('./LoyaltyAdminPanel.js');
        if (state.tab !== 'loyalty') return;
        if (typeof mod?.renderLoyaltyAdminPanel === 'function') {
          mod.renderLoyaltyAdminPanel(host, {
            ...ctx,
            isSuperAdmin: isSuper,
            permissions: perms
          });
        } else {
          host.replaceChildren(el('p', 'Không tìm thấy mô-đun quản trị điểm thưởng.', 'p4note'));
        }
      } catch (err) {
        if (state.tab === 'loyalty') {
          host.replaceChildren(el('p', 'Chưa tải được bảng Điểm thưởng: ' + (err?.message || 'Lỗi kết nối.'), 'p4note'));
        }
      }
    })();
    return host;
  }

  function draw() {
    drawTabs();
    body.replaceChildren(
      state.tab === 'landtours' ? renderLandtoursTab()
        : state.tab === 'tickets' ? renderTicketsTab()
        : state.tab === 'incentives' ? renderIncentivesTab()
        : state.tab === 'loyalty' ? renderLoyaltyTab()
        : state.tab === 'ctv_orders' ? renderCtvOrdersTab()
        : state.tab === 'deals' ? renderDealsTab()
        : state.tab === 'hotels' ? renderHotelMediaTab()
        : state.tab === 'supply' ? renderSupplyTab()
        : state.tab === 'admins' ? renderAdminsTab()
        : renderMailTab()
    );
  }

  container.append(mobileTabWrap, tabBar, statusBar, body);
  draw();
}
