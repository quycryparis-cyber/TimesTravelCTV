/* TimesTravelCTV v6.8.30 — Lazy-Loaded Loyalty, Kho Ưu Đãi Dynamic Config, Deal Hot 3 Templates, Sales Milestones & CTVAdmin Panel
 * Zero-KB CTV Isolation: NEVER statically imported by CTV bundle (only dynamic import() from DesignStudio.js).
 * Zero-Emoji, Zero-CDN, ESLint clean.
 */
import { DEFAULT_LOYALTY_CONFIG, computeRoomNights } from '../FirestoreCatalog.js';
import { formatVndDot } from '../utils/CurrencyMarkupInput.js';

export const DEFAULT_LOYALTY_EFFECTIVE_FROM = '2027-01-01';

export const DEFAULT_ADMIN_TIERS_V6107 = Object.freeze([
  Object.freeze({ key: 'SILVER', label: 'Hạng Bạc', minPoints: 0, webRatePerNight: 5, birthdayVoucherVnd: 50000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'GOLD', label: 'Hạng Vàng', minPoints: 200, webRatePerNight: 6, birthdayVoucherVnd: 100000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 1000, webRatePerNight: 7, birthdayVoucherVnd: 200000, configured: true, locked: false, comingSoon: false }),
  Object.freeze({ key: 'PLATINUM', label: 'Hạng Platinum', minPoints: null, webRatePerNight: null, birthdayVoucherVnd: null, configured: false, locked: true, comingSoon: true })
]);

function buildDefaultAdminLoyaltyConfig() {
  return {
    ...structuredClone(DEFAULT_LOYALTY_CONFIG),
    webPointsPerRoomNight: 5,
    outsideWebPointsPerRoomNight: 1,
    webPointsEffectiveFrom: DEFAULT_LOYALTY_EFFECTIVE_FROM,
    tierWebRates: { SILVER: 5, GOLD: 6, DIAMOND: 7, PLATINUM: 8 },
    platinumEnabled: false,
    platinumMinPoints: null,
    tiers: DEFAULT_ADMIN_TIERS_V6107.map((t) => ({ ...t }))
  };
}

function normalizeAdminLoyaltyConfig(rawCfg) {
  const base = buildDefaultAdminLoyaltyConfig();
  if (!rawCfg || typeof rawCfg !== 'object') return base;
  const merged = {
    ...base,
    ...structuredClone(rawCfg),
    webPointsEffectiveFrom: /^\d{4}-\d{2}-\d{2}/.test(String(rawCfg.webPointsEffectiveFrom || rawCfg.effectiveFrom || ''))
      ? String(rawCfg.webPointsEffectiveFrom || rawCfg.effectiveFrom).slice(0, 10)
      : base.webPointsEffectiveFrom,
    salesMilestones: {
      ...base.salesMilestones,
      ...(rawCfg.salesMilestones || {})
    }
  };
  const incoming = Array.isArray(rawCfg.tiers) ? rawCfg.tiers : [];
  const byKey = new Map(incoming.filter((t) => t && t.key).map((t) => [String(t.key).toUpperCase(), t]));
  merged.tiers = DEFAULT_ADMIN_TIERS_V6107.map((defTier) => {
    const inc = byKey.get(defTier.key);
    if (defTier.key === 'PLATINUM') {
      const unlocked = Boolean(
        merged.platinumEnabled === true
        || (inc && inc.locked === false && inc.comingSoon === false && Number(inc.minPoints) > 1000)
      );
      const minPts = unlocked
        ? Math.max(1001, Math.round(Number(inc?.minPoints ?? merged.platinumMinPoints ?? 2000) || 2000))
        : null;
      merged.platinumEnabled = unlocked;
      merged.platinumMinPoints = minPts;
      return {
        ...defTier,
        ...(inc || {}),
        key: 'PLATINUM',
        label: inc?.label || defTier.label,
        minPoints: minPts,
        configured: unlocked,
        locked: !unlocked,
        comingSoon: !unlocked
      };
    }
    return {
      ...defTier,
      ...(inc || {}),
      key: defTier.key,
      label: inc?.label || defTier.label,
      minPoints: inc?.minPoints !== undefined && inc?.minPoints !== null
        ? Math.max(0, Math.round(Number(inc.minPoints) || 0))
        : defTier.minPoints
    };
  });
  return merged;
}

export const DEFAULT_VOUCHER_CAMPAIGNS = Object.freeze({
  WELCOME: Object.freeze({
    id: 'voucher_welcome_200k',
    sourceType: 'WELCOME',
    title: 'Voucher Chào mừng CTV mới 200.000đ',
    valueVnd: 200000,
    expiryDays: 60,
    maxRedemptions: 100,
    budgetVnd: 20000000,
    productScope: 'COMMIT_VOUCHER_ONLY',
    firstWebOrderOnly: true,
    conditions: 'Áp dụng đơn Web hợp lệ đầu tiên của CTV mới trong Quỹ Commit / Voucher; không cộng dồn; không hồi tố voucher thật đã phát.',
    bannerDesktopUrl: '',
    bannerMobileUrl: '',
    enabled: false,
    expenseGroup: 'MARKETING_EXPENSE',
    policyVersion: 1
  }),
  POINT_REDEEM: Object.freeze({
    id: 'voucher_point_redeem',
    sourceType: 'POINT_REDEEM',
    title: 'Đổi điểm lấy Voucher Times Travel',
    tiers: Object.freeze([
      Object.freeze({ points: 50, valueVnd: 50000 }),
      Object.freeze({ points: 100, valueVnd: 100000 }),
      Object.freeze({ points: 150, valueVnd: 150000 }),
      Object.freeze({ points: 200, valueVnd: 200000 })
    ]),
    expiryDays: 180,
    productScope: 'ALL_SYSTEM',
    holdHours: 24,
    budgetVnd: 0,
    conditions: 'Đổi theo 4 mức 50/100/150/200 điểm = 50k/100k/150k/200k; dùng toàn hệ thống; giữ mã tối đa 24 giờ; khóa đổi khi CTV đang nợ điểm (Q7).',
    bannerDesktopUrl: '',
    bannerMobileUrl: '',
    enabled: false,
    expenseGroup: 'MARKETING_EXPENSE',
    policyVersion: 1
  })
});

export const DEFAULT_DEAL_HOT_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'deal_hot_weekly',
    templateKey: 'WEEKLY_DEAL_HOT',
    title: 'Deal Hot tuần này',
    subtitle: 'Ưu đãi chọn lọc mở bán trong tuần',
    enabled: false,
    scheduleType: 'weekly',
    startDayOfWeekVn: 1,
    startHourVn: 9,
    endDayOfWeekVn: 0,
    endHourVn: 23,
    startIsoVn: '',
    endIsoVn: '',
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  }),
  Object.freeze({
    id: 'deal_hot_weekend',
    templateKey: 'WEEKEND_DEAL',
    title: 'Deal cuối tuần T6 09:00–CN giờ VN',
    subtitle: 'Thứ 6 09:00 đến Chủ nhật (giờ Việt Nam)',
    enabled: false,
    scheduleType: 'weekend_fri9_sun',
    startDayOfWeekVn: 5,
    startHourVn: 9,
    endDayOfWeekVn: 0,
    endHourVn: 23,
    startIsoVn: '',
    endIsoVn: '',
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  }),
  Object.freeze({
    id: 'deal_hot_flash',
    templateKey: 'FLASH_DEAL',
    title: 'Flash Deal',
    subtitle: 'Mở bán khung giờ ngắn — số lượng có hạn',
    enabled: false,
    scheduleType: 'fixed_window',
    startDayOfWeekVn: 0,
    startHourVn: 0,
    endDayOfWeekVn: 0,
    endHourVn: 23,
    startIsoVn: '',
    endIsoVn: '',
    timezone: 'Asia/Ho_Chi_Minh',
    products: Object.freeze([]),
    maxQuota: 0,
    budgetVnd: 0,
    bannerDesktopUrl: '',
    bannerMobileUrl: ''
  })
]);

export function getVnTodayIsoClient(nowMs = Date.now()) {
  const vnMs = Number(nowMs) + 7 * 3600 * 1000;
  const d = new Date(vnMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function validateDealHotPrePublishClient(program = {}, nowMs = Date.now()) {
  const todayVn = getVnTodayIsoClient(nowMs);
  const warnings = [];
  const products = Array.isArray(program?.products) ? program.products : [];
  for (const p of products) {
    if (!p || typeof p !== 'object') continue;
    const exp = String(p.rateValidTo || p.validTo || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(exp) && exp < todayVn) {
      warnings.push({
        code: 'EXPIRED_PRODUCT_PRICE',
        productId: String(p.hotelId || p.id || ''),
        productName: String(p.title || p.hotelName || p.id || 'Sản phẩm'),
        rateValidTo: exp,
        message: `Sản phẩm "${p.title || p.hotelName || p.id || 'Sản phẩm'}" đã hết hạn giá (${exp}) — không tự dùng lại cho lịch lặp.`
      });
    }
  }
  return {
    ok: warnings.length === 0,
    todayVn,
    warnings
  };
}

function cloneDefaultCampaigns() {
  return {
    WELCOME: { ...DEFAULT_VOUCHER_CAMPAIGNS.WELCOME },
    POINT_REDEEM: {
      ...DEFAULT_VOUCHER_CAMPAIGNS.POINT_REDEEM,
      tiers: DEFAULT_VOUCHER_CAMPAIGNS.POINT_REDEEM.tiers.map((t) => ({ ...t }))
    }
  };
}

function cloneDefaultDeals() {
  return DEFAULT_DEAL_HOT_TEMPLATES.map((tpl) => ({
    ...tpl,
    products: Array.isArray(tpl.products) ? tpl.products.map((p) => ({ ...p })) : []
  }));
}

function mergeCampaigns(raw) {
  const base = cloneDefaultCampaigns();
  if (!raw) return base;
  const list = Array.isArray(raw) ? raw : Object.values(raw);
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const st = String(item.sourceType || '').toUpperCase();
    if (st === 'WELCOME' || item.id === 'voucher_welcome_200k') {
      base.WELCOME = {
        ...base.WELCOME,
        ...item,
        enabled: item.enabled === true
      };
    } else if (st === 'POINT_REDEEM' || item.id === 'voucher_point_redeem') {
      base.POINT_REDEEM = {
        ...base.POINT_REDEEM,
        ...item,
        enabled: item.enabled === true,
        tiers: Array.isArray(item.tiers) && item.tiers.length
          ? item.tiers.map((t) => ({ points: Math.max(1, Number(t.points) || 50), valueVnd: Math.max(0, Number(t.valueVnd) || 0) }))
          : base.POINT_REDEEM.tiers
      };
    }
  }
  return base;
}

function mergeDeals(raw) {
  const base = cloneDefaultDeals();
  if (!Array.isArray(raw) || !raw.length) return base;
  const byId = new Map(base.map((d) => [d.id, d]));
  const byKey = new Map(base.map((d) => [d.templateKey, d]));
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const target = byId.get(item.id) || byKey.get(item.templateKey);
    if (target) {
      Object.assign(target, item, {
        enabled: item.enabled === true,
        products: Array.isArray(item.products) ? item.products.map((p) => ({ ...p })) : []
      });
    }
  }
  return base;
}

function createAdminIconSvg(kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const paths = kind === 'warn'
    ? ['M10 3L2.5 16.5h15L10 3z', 'M10 8v4', 'M10 14.5h.01']
    : ['M3 7h14v9H3z', 'M3 7l2-3h10l2 3', 'M10 7v9'];
  for (const d of paths) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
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

export function isOrderTestCtvAdmin(ord) {
  if (!ord || typeof ord !== 'object') return false;
  if (ord.isTestCtvAdmin === true || ord.isTestOrder === true) return true;
  if (String(ord.ctvUid || '').trim() === 'ctv_roleplay_admin') return true;
  if (String(ord.ctvEmail || '').trim().toLowerCase() === 'ctvadmin@timestravel.vn') return true;
  return false;
}

export function filterOrdersForLoyaltyPanel(orders = [], { includeCtvAdmin = false } = {}) {
  const arr = Array.isArray(orders) ? orders : [];
  if (includeCtvAdmin) return arr;
  return arr.filter((o) => !isOrderTestCtvAdmin(o));
}

function downloadCsvFile(csvText, fileName = 'danh-sach-ctv-timestravel.csv') {
  try {
    const raw = String(csvText || '');
    const payload = raw.startsWith('\uFEFF') ? raw : ('\uFEFF' + raw);
    const blob = new Blob([payload], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 1500);
    return true;
  } catch (_) {
    return false;
  }
}

export function renderLoyaltyAdminPanel(host, ctx = {}) {
  if (!host) return;
  const isSuper = Boolean(ctx.isSuperAdmin);
  const canReconcile = isSuper || Boolean(ctx.canReconcileOrders || ctx.permissions?.manage_ctv_vouchers);

  const state = {
    loading: false,
    loaded: false,
    includeCtvAdmin: false,
    statusMsg: '',
    config: buildDefaultAdminLoyaltyConfig(),
    orders: [],
    salesRewards: [],
    ctvSummaries: [],
    impactReport: ctx.initialImpactReport || null,
    impactLoading: false,
    impactError: '',
    voucherCampaigns: mergeCampaigns(ctx.voucherCampaigns),
    dealPrograms: mergeDeals(ctx.dealPrograms)
  };

  const setStatus = (msg) => {
    state.statusMsg = String(msg || '');
    const stNode = host.querySelector('.tt-la-status');
    if (stNode) stNode.textContent = state.statusMsg;
  };

  const loadOverview = async () => {
    if (state.loading) return;
    state.loading = true;
    draw();
    try {
      const tok = typeof ctx.getAdminToken === 'function' ? await ctx.getAdminToken() : null;
      if (tok && typeof ctx.firestore?.fetchLoyaltyAdminOverview === 'function') {
        const res = await ctx.firestore.fetchLoyaltyAdminOverview(tok, {
          includeRoleplayTest: Boolean(state.includeCtvAdmin)
        });
        if (res?.config && typeof res.config === 'object') {
          state.config = normalizeAdminLoyaltyConfig(res.config);
        }
        state.orders = Array.isArray(res?.orders) ? res.orders : [];
        state.salesRewards = Array.isArray(res?.salesRewards) ? res.salesRewards : [];
        state.ctvSummaries = Array.isArray(res?.ctvSummaries) ? res.ctvSummaries : [];
        if (res?.voucherCampaigns) {
          state.voucherCampaigns = mergeCampaigns(res.voucherCampaigns);
        } else if (typeof ctx.firestore?.getVoucherCampaignsEdge === 'function') {
          const campRes = await ctx.firestore.getVoucherCampaignsEdge(tok).catch(() => null);
          if (campRes?.campaigns || campRes?.voucherCampaigns) {
            state.voucherCampaigns = mergeCampaigns(campRes.campaigns || campRes.voucherCampaigns);
          }
        }
        if (Array.isArray(res?.dealPrograms)) {
          state.dealPrograms = mergeDeals(res.dealPrograms);
        } else if (typeof ctx.firestore?.getDealProgramsEdge === 'function') {
          const dealRes = await ctx.firestore.getDealProgramsEdge(tok).catch(() => null);
          if (Array.isArray(dealRes?.dealPrograms || dealRes?.programs)) {
            state.dealPrograms = mergeDeals(dealRes.dealPrograms || dealRes.programs);
          }
        }
      } else if (tok && typeof ctx.firestore?.listPortalOrders === 'function') {
        state.orders = await ctx.firestore.listPortalOrders(tok).catch(() => []);
      }
      state.loaded = true;
    } catch (err) {
      state.statusMsg = 'Chưa tải được dữ liệu điểm thưởng: ' + (err?.message || 'Kiểm tra kết nối hoặc quyền quản trị.');
      state.loaded = true;
    } finally {
      state.loading = false;
      draw();
    }
  };

  const draw = () => {
    host.replaceChildren();
    const root = el('div', undefined, 'p4input ds-section tt-loyalty-admin-panel');
    root.setAttribute('data-loyalty-admin-panel', '1');

    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', 'Quản trị Điểm thưởng CTV (1 điểm/đêm phòng), Thưởng Sales & CTVAdmin'),
      (() => {
        const g = el('div', undefined, 'p4controls');
        g.append(btn('Tải lại dữ liệu', () => { state.loaded = false; loadOverview(); }, 'action soft'));
        return g;
      })()
    );
    root.append(head);

    const statusEl = el('p', state.statusMsg, 'p4note tt-la-status');
    statusEl.setAttribute('role', 'status');
    root.append(statusEl);

    if (state.loading && !state.loaded) {
      root.append(el('p', 'Đang tải cấu hình điểm thưởng, đơn hàng và sổ cái…', 'p4note'));
      host.append(root);
      return;
    }

    // 1. Roleplay CTVAdmin & Internal SuperAdmin Sheet / CSV Export Action Bar
    if (isSuper) {
      const toolsCard = el('article', undefined, 'tt-admin-card tt-la-tools-card');
      toolsCard.append(
        el('h3', 'Công cụ SuperAdmin: Đóng vai CTVAdmin & Đồng bộ Sheet CTV nội bộ'),
        el('p', 'Chế độ đóng vai CTVAdmin mở ở tab riêng hoàn toàn tách biệt (0 ghi đè cookie hay cache Tab Quản trị viên). Xuất Sheet CTV nội bộ chỉ ghi 1 chiều sang Sheet riêng của SuperAdmin, tuyệt đối khóa ghi vào BÁO GIÁ TOÀN QUỐC.', 'p4note')
      );
      const actRow = el('div', undefined, 'p4controls');

      const rpBtn = btn('Đóng vai CTVAdmin (Tab riêng)', async () => {
        rpBtn.disabled = true;
        setStatus('Đang cấp phiên đóng vai CTVAdmin tách biệt…');
        try {
          const tok = await ctx.getAdminToken?.();
          const res = await ctx.firestore.provisionRoleplayCtvAdminEdge({}, tok);
          const customToken = String(res?.customToken || '');
          const rpNonce = String(res?.rpNonce || '');
          const staffCode = String(res?.staffCode || '');
          if (typeof document !== 'undefined') {
            document.dispatchEvent(new CustomEvent('times-open-roleplay-ctvadmin', {
              detail: { customToken, rpNonce, staffCode }
            }));
          }
          const qs = new URLSearchParams();
          qs.set('roleplay', '1');
          if (rpNonce) qs.set('rpNonce', rpNonce);
          else if (customToken) {
            try {
              localStorage.setItem('tt_roleplay_handoff_v1', JSON.stringify({ customToken, staffCode, ts: Date.now() }));
            } catch (_) {}
          }
          const targetUrl = `./?${qs.toString()}#hub`;
          if (typeof window !== 'undefined' && typeof window.open === 'function') {
            window.open(targetUrl, '_blank', 'noopener');
          }
          setStatus('Đã mở Tab riêng ở chế độ đóng vai CTVAdmin.');
        } catch (err) {
          setStatus('Chưa mở được CTVAdmin: ' + (err?.message || 'Kiểm tra quyền SuperAdmin.'));
        } finally {
          rpBtn.disabled = false;
        }
      }, 'action p4primary');
      rpBtn.setAttribute('data-loyalty-roleplay-btn', '1');

      const syncSheetBtn = btn('Đồng bộ Google Sheet CTV nội bộ', async () => {
        syncSheetBtn.disabled = true;
        setStatus('Đang đồng bộ danh sách CTV sang Google Sheet nội bộ riêng…');
        try {
          const tok = await ctx.getAdminToken?.();
          const res = await ctx.firestore.exportCtvDirectoryEdge({ format: 'sheet' }, tok);
          const cnt = res?.exportedCount ?? res?.exported ?? 0;
          setStatus(`Đã đồng bộ ${cnt} CTV sang Google Sheet nội bộ riêng.`);
        } catch (err) {
          setStatus('Chưa đồng bộ được Sheet CTV: ' + (err?.message || 'Kiểm tra biến CTV_INTERNAL_SHEET_ID.'));
        } finally {
          syncSheetBtn.disabled = false;
        }
      }, 'action soft');
      syncSheetBtn.setAttribute('data-loyalty-sync-sheet', '1');

      const csvBtn = btn('Tải CSV danh sách CTV an toàn', async () => {
        csvBtn.disabled = true;
        setStatus('Đang xuất tệp CSV an toàn (đã lọc OWASP formula & loại CTVAdmin)…');
        try {
          const tok = await ctx.getAdminToken?.();
          const res = await ctx.firestore.exportCtvDirectoryEdge({ format: 'csv' }, tok);
          if (res?.csv) {
            downloadCsvFile(res.csv, res.fileName || 'danh-sach-ctv-timestravel.csv');
            const cnt = res?.exportedCount ?? res?.exported ?? 0;
            setStatus(`Đã tải CSV an toàn (${cnt} CTV).`);
          } else {
            setStatus('API không trả dữ liệu CSV.');
          }
        } catch (err) {
          setStatus('Chưa xuất được CSV: ' + (err?.message || 'Lỗi kết nối.'));
        } finally {
          csvBtn.disabled = false;
        }
      }, 'action soft');
      csvBtn.setAttribute('data-loyalty-export-csv', '1');

      actRow.append(rpBtn, syncSheetBtn, csvBtn);
      toolsCard.append(actRow);
      root.append(toolsCard);
    }

    // 2. Loyalty Tiers (0/200/1.000, Platinum locked "Sắp ra mắt", effective 01/01/2027) & 3 Sales Milestones Config Form
    if (isSuper) {
      const cfgCard = el('form', undefined, 'tt-admin-card tt-la-config-card');
      cfgCard.setAttribute('data-loyalty-config-form', '1');
      const effIso = String(state.config.webPointsEffectiveFrom || DEFAULT_LOYALTY_EFFECTIVE_FROM).slice(0, 10);
      const effParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(effIso);
      const effVi = effParts ? `${effParts[3]}/${effParts[2]}/${effParts[1]}` : '01/01/2027';
      cfgCard.append(
        el('h3', 'Cấu hình Hạng CTV (0 / 200 / 1.000 · Platinum khóa) & 3 Mốc thưởng Sales'),
        el('p', `Quy chế hiệu lực từ ${effVi}: Đặt Web Bạc 5đ · Vàng 6đ · Kim cương 7đ / đêm phòng · Đặt ngoài Web 1đ / đêm phòng (mọi hạng) · 1 điểm = 1.000đ. Platinum mặc định khóa "Sắp ra mắt".`, 'p4note')
      );

      const effRow = el('div', undefined, 'p4grid');
      const effLbl = el('label', 'Ngày hiệu lực quy chế (mặc định 01/01/2027)');
      const effInp = el('input');
      effInp.type = 'date';
      effInp.value = effIso;
      effInp.setAttribute('data-loyalty-effective-from', '1');
      effInp.onchange = () => {
        state.config.webPointsEffectiveFrom = effInp.value || DEFAULT_LOYALTY_EFFECTIVE_FROM;
      };
      effLbl.append(effInp);
      effRow.append(effLbl);
      cfgCard.append(effRow);

      const tierGrid = el('div', undefined, 'p4grid');
      const tiers = state.config.tiers || [];
      for (const tier of tiers) {
        const tierKey = String(tier.key || '').toUpperCase();
        if (tierKey === 'PLATINUM') {
          const platBox = el('div', undefined, 'tt-la-ms-box');
          platBox.setAttribute('data-tier-config-card', 'PLATINUM');
          platBox.setAttribute('data-tier-locked', state.config.platinumEnabled ? 'false' : 'true');
          const platHead = el('div', undefined, 'ds-sec-head');
          platHead.append(
            el('strong', `${tier.label || 'Hạng Platinum'}`),
            el('span', state.config.platinumEnabled ? 'Đang mở nội bộ' : 'Sắp ra mắt', 'tt-status-chip')
          );
          platBox.append(platHead);

          const platToggleLbl = el('label', undefined, 'tt-check-row');
          const platToggle = el('input');
          platToggle.type = 'checkbox';
          platToggle.checked = state.config.platinumEnabled === true;
          platToggle.setAttribute('data-platinum-unlock-toggle', '1');
          platToggle.onchange = () => {
            state.config.platinumEnabled = platToggle.checked;
            tier.locked = !platToggle.checked;
            tier.comingSoon = !platToggle.checked;
            tier.configured = platToggle.checked;
            if (!platToggle.checked) {
              tier.minPoints = null;
              state.config.platinumMinPoints = null;
            } else if (!(Number(tier.minPoints) > 1000)) {
              tier.minPoints = 2000;
              state.config.platinumMinPoints = 2000;
            }
            draw();
          };
          platToggleLbl.append(platToggle, el('span', 'Mở khóa nội bộ Platinum (chỉ Founder, ngưỡng > 1.000 điểm)'));
          platBox.append(platToggleLbl);

          const platLbl = el('label', 'Ngưỡng điểm nội bộ Platinum (> 1.000)');
          const platInp = el('input');
          platInp.type = 'number';
          platInp.min = '1001';
          platInp.disabled = state.config.platinumEnabled !== true;
          platInp.placeholder = 'Sắp ra mắt (mặc định khóa)';
          platInp.value = state.config.platinumEnabled && Number(tier.minPoints) > 1000 ? String(tier.minPoints) : '';
          platInp.setAttribute('data-tier-min', 'PLATINUM');
          platInp.oninput = () => {
            const v = Math.round(Number(platInp.value || 0));
            tier.minPoints = v > 1000 ? v : null;
            state.config.platinumMinPoints = tier.minPoints;
          };
          platLbl.append(platInp);
          platBox.append(platLbl);
          tierGrid.append(platBox);
          continue;
        }
        const tCard = el('div', undefined, 'tt-la-ms-box');
        tCard.setAttribute('data-tier-config-card', tierKey);
        const rateHint = tier.webRatePerNight ? ` · Web ${tier.webRatePerNight}đ/đêm` : '';
        const bdayHint = tier.birthdayVoucherVnd ? ` · SN ${formatVndDot(tier.birthdayVoucherVnd)}` : '';
        const lbl = el('label', `${tier.label || tierKey} — Điểm tối thiểu${rateHint}${bdayHint}`);
        const inp = el('input');
        inp.type = 'number';
        inp.min = '0';
        inp.value = String(tier.minPoints ?? 0);
        inp.setAttribute('data-tier-min', tierKey);
        inp.oninput = () => { tier.minPoints = Math.max(0, Math.round(Number(inp.value || 0))); };
        lbl.append(inp);
        tCard.append(lbl);
        tierGrid.append(tCard);
      }
      cfgCard.append(tierGrid);

      const msDefs = [
        ['ctv_activated', 'Mốc 1: Kích hoạt CTV mới (VNĐ)'],
        ['first_completed_order', 'Mốc 2: Đơn hoàn tất đầu tiên của CTV (VNĐ)'],
        ['subsequent_completed_order', 'Mốc 3: Mỗi đơn hoàn tất tiếp theo (VNĐ)']
      ];
      const msGrid = el('div', undefined, 'p4grid');
      for (const [msKey, msLabel] of msDefs) {
        state.config.salesMilestones ||= {};
        state.config.salesMilestones[msKey] ||= { amountVnd: 0, configured: false };
        const msObj = state.config.salesMilestones[msKey];
        const wrap = el('div', undefined, 'tt-la-ms-box');
        const lbl = el('label', msLabel);
        const inp = el('input');
        inp.type = 'number';
        inp.min = '0';
        inp.step = '1000';
        inp.value = String(msObj.amountVnd ?? 0);
        inp.setAttribute('data-milestone-amount', msKey);
        inp.oninput = () => {
          msObj.amountVnd = Math.max(0, Math.round(Number(inp.value || 0)));
          if (msObj.amountVnd > 0) msObj.configured = true;
        };
        lbl.append(inp);

        const chkLbl = el('label', undefined, 'tt-check-row');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = Boolean(msObj.configured);
        cb.setAttribute('data-milestone-configured', msKey);
        cb.onchange = () => { msObj.configured = cb.checked; };
        chkLbl.append(cb, el('span', 'Đã chốt mức chi'));
        wrap.append(lbl, chkLbl);
        msGrid.append(wrap);
      }
      cfgCard.append(msGrid);

      const saveCfgBtn = el('button', 'Lưu cấu hình hạng & mốc thưởng Sales', 'action p4primary');
      saveCfgBtn.type = 'submit';
      cfgCard.append(el('div', undefined, 'p4controls'));
      cfgCard.lastChild.append(saveCfgBtn);
      cfgCard.onsubmit = async (ev) => {
        ev.preventDefault();
        if (state.config.platinumEnabled && !(Number(state.config.platinumMinPoints) > 1000)) {
          setStatus('Ngưỡng điểm nội bộ Platinum phải lớn hơn 1.000 điểm khi mở khóa.');
          return;
        }
        saveCfgBtn.disabled = true;
        setStatus('Đang lưu cấu hình điểm thưởng & mốc Sales…');
        try {
          const tok = await ctx.getAdminToken?.();
          await ctx.firestore.saveLoyaltyConfigEdge(state.config, tok);
          setStatus('Đã lưu cấu hình hạng CTV và 3 mốc thưởng Sales.');
        } catch (err) {
          setStatus('Chưa lưu được cấu hình: ' + (err?.message || 'Lỗi kết nối.'));
        } finally {
          saveCfgBtn.disabled = false;
        }
      };
      root.append(cfgCard);

      // 2B. Founder/Admin-only Báo cáo CTV ảnh hưởng chuyển ngưỡng (100→200 / 500→1.000)
      const impactCard = el('section', undefined, 'tt-admin-card tt-la-impact-card');
      impactCard.setAttribute('data-loyalty-threshold-impact', '1');
      const impactHead = el('div', undefined, 'ds-sec-head');
      impactHead.append(el('h3', 'Báo cáo CTV ảnh hưởng chuyển ngưỡng (100→200 / 500→1.000)'));
      const loadImpactBtn = btn(
        state.impactLoading ? 'Đang tải báo cáo…' : 'Báo cáo CTV ảnh hưởng chuyển ngưỡng (100→200 / 500→1.000)',
        async () => {
          if (state.impactLoading) return;
          state.impactLoading = true;
          state.impactError = '';
          draw();
          try {
            let res = null;
            if (typeof ctx.client?.getLoyaltyThresholdImpactReport === 'function') {
              res = await ctx.client.getLoyaltyThresholdImpactReport({});
            } else if (typeof ctx.onLoadThresholdImpactReport === 'function') {
              res = await ctx.onLoadThresholdImpactReport({});
            } else if (typeof ctx.firestore?.getLoyaltyThresholdImpactReport === 'function') {
              const tok = await ctx.getAdminToken?.();
              res = await ctx.firestore.getLoyaltyThresholdImpactReport(tok);
            } else {
              const tok = await ctx.getAdminToken?.();
              const transport = typeof ctx.fetchFn === 'function' ? ctx.fetchFn : globalThis.fetch;
              if (typeof transport !== 'function') throw new Error('Không tìm thấy kết nối mạng.');
              const headers = { 'Content-Type': 'application/json' };
              if (tok) headers.Authorization = `Bearer ${tok}`;
              const resp = await transport('/api/loyalty-ledger', {
                method: 'POST',
                headers,
                body: JSON.stringify({ action: 'threshold_impact_report' })
              });
              res = await resp.json().catch(() => null);
              if (!resp.ok || res?.ok === false) throw new Error(res?.message || res?.error || `HTTP ${resp.status}`);
            }
            state.impactReport = res?.report || res || { totalChecked: 0, affectedCount: 0, downgradedCount: 0, zeroRetroactiveDowngrade: true, affected: [] };
          } catch (err) {
            state.impactError = err?.message || 'Chưa tải được báo cáo ảnh hưởng chuyển ngưỡng.';
          } finally {
            state.impactLoading = false;
            draw();
          }
        },
        'action p4primary'
      );
      loadImpactBtn.disabled = state.impactLoading;
      loadImpactBtn.setAttribute('data-action', 'load-threshold-impact-report');
      impactHead.append(loadImpactBtn);
      impactCard.append(
        impactHead,
        el('p', 'Kiểm tra danh sách CTV nằm trong vùng chuyển ngưỡng mới (Vàng 100→200, Kim cương 500→1.000) và cơ chế bảo lưu hạng cũ qua recognizedMinTierKey.', 'p4note')
      );

      if (state.impactError) {
        impactCard.append(el('p', state.impactError, 'quote-alert'));
      } else if (state.impactReport) {
        const rep = state.impactReport;
        const downgraded = Math.max(0, Number(rep.downgradedCount) || 0);
        const totalChecked = Math.max(0, Number(rep.totalChecked) || 0);
        const affectedList = Array.isArray(rep.affected) ? rep.affected : [];
        const zeroBanner = el(
          'div',
          downgraded === 0
            ? `Đã kiểm tra ${totalChecked} CTV · ${affectedList.length} CTV nằm trong vùng chuyển ngưỡng được bảo lưu hạng · 0 CTV bị hạ hạng cũ.`
            : `Đã kiểm tra ${totalChecked} CTV · ${affectedList.length} CTV ảnh hưởng · ${downgraded} CTV cần rà soát hạng.`,
          'tt-impact-summary-banner'
        );
        zeroBanner.setAttribute('data-impact-zero-downgrade', downgraded === 0 ? '1' : '0');
        zeroBanner.style.cssText = 'padding:10px 12px;border-radius:10px;border:1px solid #A7F3D0;background:#ECFDF5;color:#065F46;font-weight:700;margin:8px 0';
        impactCard.append(zeroBanner);

        if (!affectedList.length) {
          impactCard.append(el('p', 'Không có CTV nào nằm trong vùng chuyển ngưỡng — 0 CTV bị hạ hạng cũ.', 'p4note'));
        } else {
          const iWrap = el('div', undefined, 'p4scroll');
          const iTbl = el('table', undefined, 'p4table tt-la-impact-tbl');
          iTbl.setAttribute('data-impact-report-table', '1');
          const iTh = el('thead');
          const iHr = el('tr');
          for (const hTxt of ['Mã CTV / Tên', 'Điểm xếp hạng', 'Hạng cũ (100/500)', 'Hạng bảo lưu (recognizedMinTierKey)', 'Điểm cần thêm']) {
            iHr.append(el('th', hTxt));
          }
          iTh.append(iHr);
          iTbl.append(iTh);
          const iTb = el('tbody');
          for (const row of affectedList) {
            const tr = el('tr');
            tr.setAttribute('data-impact-ctv-uid', String(row.ctvUid || ''));
            const floorKey = String(row.recognizedMinTierKey || row.preservedTierKey || '').toUpperCase();
            const floorLabel = row.preservedTierLabel || row.oldTierLabel || floorKey;
            tr.append(
              el('td', [row.ctvShortCode, row.ctvName].filter(Boolean).join(' · ') || row.ctvUid || 'CTV'),
              el('td', String(row.tierPoints ?? 0)),
              el('td', row.oldTierLabel || row.oldTierKey || '—'),
              el('td', `${floorLabel} (${floorKey})`),
              el('td', `+${Math.max(0, Number(row.pointsNeededForNewThreshold) || 0)} điểm`)
            );
            iTb.append(tr);
          }
          iTbl.append(iTb);
          iWrap.append(iTbl);
          impactCard.append(iWrap);
        }
      }
      root.append(impactCard);
    }

    // 3. Order Reconciliation & Atomic Point Credit / Reversal Table (hides CTVAdmin by default)
    const ordSec = el('article', undefined, 'tt-admin-card tt-la-orders-card');
    const ordHead = el('div', undefined, 'ds-sec-head');
    const visibleOrders = filterOrdersForLoyaltyPanel(state.orders, { includeCtvAdmin: state.includeCtvAdmin });
    ordHead.append(el('h3', `Đối soát đơn hàng & Cộng / Hoàn điểm (${visibleOrders.length})`));

    const incChkLbl = el('label', undefined, 'tt-check-row');
    const incCb = el('input');
    incCb.type = 'checkbox';
    incCb.checked = state.includeCtvAdmin;
    incCb.setAttribute('data-loyalty-include-ctvadmin', '1');
    incCb.onchange = () => {
      state.includeCtvAdmin = incCb.checked;
      draw();
      if (state.loaded && typeof ctx.firestore?.fetchLoyaltyAdminOverview === 'function') {
        loadOverview();
      }
    };
    incChkLbl.append(incCb, el('span', 'Bao gồm CTVAdmin'));
    ordHead.append(incChkLbl);
    ordSec.append(ordHead);

    if (!visibleOrders.length) {
      ordSec.append(el('p', 'Không có đơn hàng nào khớp bộ lọc hiện tại.', 'p4note'));
    } else {
      const wrap = el('div', undefined, 'p4scroll');
      const tbl = el('table', undefined, 'p4table tt-la-orders-tbl');
      const th = el('thead'), hr = el('tr');
      for (const hTxt of ['Mã đơn / KS', 'CTV', 'Số đêm phòng', 'Trạng thái / Điểm', 'Thao tác đối soát']) {
        hr.append(el('th', hTxt));
      }
      th.append(hr);
      tbl.append(th);
      const tb = el('tbody');
      for (const ord of visibleOrders) {
        const tr = el('tr');
        tr.setAttribute('data-loyalty-order-id', String(ord.orderId || ''));
        if (isOrderTestCtvAdmin(ord)) tr.setAttribute('data-is-ctvadmin-order', '1');
        const rn = Number(ord.verifiedRoomNights || ord.quotedRoomNights || computeRoomNights(ord.checkIn, ord.checkOut, ord.roomsCount || 1) || 1);
        const tdOrd = el('td');
        tdOrd.append(
          el('strong', `${ord.orderCode || ord.orderId || 'Đơn'}${isOrderTestCtvAdmin(ord) ? ' [CTVAdmin]' : ''}`),
          el('div', ord.hotelName || '', 'p4note')
        );
        const tdCtv = el('td', [ord.ctvName, ord.ctvEmail].filter(Boolean).join(' · ') || 'CTV');
        const tdRn = el('td', `${rn} đêm phòng`);
        const credited = Boolean(ord.loyaltyCredited === true || ord.paymentReconciled === true || ord.loyaltyLedgerId);
        const reversed = ord.loyaltyReversed === true;
        const statusText = reversed
          ? 'Đã hoàn điểm (REVERSAL)'
          : (credited ? `Đã cộng +${rn} điểm` : `${ord.status || 'Mới nhận'} · Chưa cộng điểm`);
        const tdSt = el('td', statusText);
        const tdAct = el('td');
        const acts = el('div', undefined, 'p4controls');
        if (canReconcile && !credited) {
          const creditBtn = btn('Đối soát & Cộng điểm', async () => {
            creditBtn.disabled = true;
            setStatus(`Đang đối soát & cộng ${rn} điểm cho đơn ${ord.orderCode || ord.orderId}…`);
            try {
              const tok = await ctx.getAdminToken?.();
              const res = await ctx.firestore.reconcileAndCreditOrderEdge({
                orderId: ord.orderId,
                verifiedRoomNights: rn
              }, tok);
              ord.status = 'Hoàn tất';
              ord.paymentReconciled = true;
              ord.loyaltyCredited = true;
              ord.loyaltyReversed = false;
              setStatus(`Đã đối soát & cộng điểm cho đơn ${ord.orderCode || ord.orderId}.`);
              if (typeof document !== 'undefined') {
                document.dispatchEvent(new CustomEvent('times-loyalty-updated', { detail: { summary: res?.summary || null, source: 'admin_reconcile' } }));
              }
              draw();
            } catch (err) {
              setStatus('Chưa đối soát được: ' + (err?.message || 'Kiểm tra quyền đối soát.'));
              creditBtn.disabled = false;
            }
          }, 'action p4primary');
          creditBtn.setAttribute('data-loyalty-action', 'reconcile');
          acts.append(creditBtn);
        }
        if (isSuper && credited && !reversed) {
          const revBtn = btn('Đảo điểm (Hủy/Hoàn)', async () => {
            revBtn.disabled = true;
            setStatus(`Đang đảo điểm đơn ${ord.orderCode || ord.orderId}…`);
            try {
              const tok = await ctx.getAdminToken?.();
              await ctx.firestore.reverseOrderLoyaltyEdge({
                orderId: ord.orderId,
                reason: 'Điều chỉnh sau đối soát'
              }, tok);
              ord.loyaltyReversed = true;
              setStatus(`Đã đảo điểm đơn ${ord.orderCode || ord.orderId}.`);
              draw();
            } catch (err) {
              setStatus('Chưa đảo được điểm: ' + (err?.message || 'Lỗi kết nối.'));
              revBtn.disabled = false;
            }
          }, 'action soft');
          revBtn.setAttribute('data-loyalty-action', 'reverse');
          acts.append(revBtn);
        }
        tdAct.append(acts);
        tr.append(tdOrd, tdCtv, tdRn, tdSt, tdAct);
        tb.append(tr);
      }
      tbl.append(tb);
      wrap.append(tbl);
      ordSec.append(wrap);
    }
    root.append(ordSec);

    // 4. Sales Rewards Approval List (SuperAdmin)
    if (isSuper && state.salesRewards.length) {
      const rwCard = el('article', undefined, 'tt-admin-card tt-la-sales-rewards');
      rwCard.append(el('h3', `Khoản thưởng Sales theo 3 mốc (${state.salesRewards.length})`));
      for (const rw of state.salesRewards) {
        const row = el('div', undefined, 'tt-la-rw-row');
        row.append(
          el('strong', `${rw.milestone || rw.rewardId || rw.id} · Sales: ${rw.beneficiarySalesEmail || rw.salesEmail || rw.assignedSalesEmail || rw.referredBySalesEmail || ''}`),
          el('span', `${formatVndDot(rw.amountVnd || 0)} · ${rw.status || 'PENDING_CONFIG'}`, 'p4note')
        );
        if (rw.status !== 'APPROVED') {
          const rewardKey = rw.rewardId || rw.id;
          const appBtn = btn('Duyệt chi thưởng', async () => {
            appBtn.disabled = true;
            setStatus(`Đang duyệt thưởng ${rewardKey}…`);
            try {
              const tok = await ctx.getAdminToken?.();
              await ctx.firestore.approveSalesRewardEdge({ rewardId: rewardKey }, tok);
              rw.status = 'APPROVED';
              setStatus(`Đã duyệt chi thưởng ${rewardKey}.`);
              draw();
            } catch (err) {
              setStatus('Chưa duyệt được thưởng: ' + (err?.message || 'Mốc thưởng chưa cấu hình số tiền > 0.'));
              appBtn.disabled = false;
            }
          }, 'action soft');
          row.append(appBtn);
        }
        rwCard.append(row);
      }
      root.append(rwCard);
    }

    // 5. Kho ưu đãi Dynamic Program & 3 Deal Hot Templates Editor (#16.2, #17 — ALL OFF by default)
    if (isSuper || Boolean(ctx.canEditOffers || ctx.permissions?.manage_ctv_vouchers)) {
      const nowMs = typeof ctx.nowMs === 'number' ? ctx.nowMs : Date.now();
      const offersCard = el('section', undefined, 'tt-admin-card tt-la-offers-editor');
      offersCard.setAttribute('data-kho-uu-dai-editor', '1');
      const offersHead = el('h3');
      offersHead.append(createAdminIconSvg('offer'), el('span', ' Kho ưu đãi — Cấu hình Chương trình Voucher & 3 Mẫu Deal Hot'));
      offersCard.append(
        offersHead,
        el('p', 'Mặc định TẮT 100% cho tới khi Quản trị viên chủ động bật. Chỉnh sửa tiêu đề, banner, giá trị, điều kiện, phạm vi, hạn dùng, quỹ suất, ngân sách trực tiếp không cần sửa code. Lưu ý bắt buộc: Không hồi tố voucher thật đã phát. Chi phí hạch toán vào Chi phí Marketing (không trừ hoa hồng Sales).', 'p4note')
      );

      // 5A. Voucher Chào mừng 200.000đ (60 ngày, 100 suất, 20.000.000đ, COMMIT_VOUCHER_ONLY, default OFF)
      const wCamp = state.voucherCampaigns.WELCOME;
      const wForm = el('form', undefined, 'tt-admin-card tt-la-campaign-card');
      wForm.setAttribute('data-campaign-editor', 'WELCOME');
      const wTitleRow = el('div', undefined, 'ds-sec-head');
      wTitleRow.append(el('h4', '1. Voucher Chào mừng 200.000đ (Quỹ Commit / Voucher)'));
      const wToggleLbl = el('label', undefined, 'tt-check-row');
      const wToggle = el('input');
      wToggle.type = 'checkbox';
      wToggle.checked = wCamp.enabled === true;
      wToggle.setAttribute('data-campaign-enabled', 'WELCOME');
      wToggle.onchange = () => { wCamp.enabled = wToggle.checked; };
      wToggleLbl.append(wToggle, el('span', 'Bật chương trình Voucher Chào mừng (mặc định Tắt)'));
      wTitleRow.append(wToggleLbl);
      wForm.append(
        wTitleRow,
        el('p', 'Không hồi tố voucher thật đã phát — sửa đổi chỉ áp dụng cho voucher phát mới từ phiên bản kế tiếp. Áp dụng đơn Web hợp lệ đầu tiên của CTV mới.', 'p4note')
      );

      const wGrid = el('div', undefined, 'p4grid');
      const addTextField = (grid, labelTxt, val, attrName, attrVal, onChange, type = 'text') => {
        const l = el('label', labelTxt);
        const inp = el('input');
        inp.type = type;
        if (type === 'number') inp.min = '0';
        inp.value = val !== undefined && val !== null ? String(val) : '';
        if (attrName) inp.setAttribute(attrName, attrVal);
        inp.oninput = () => onChange(type === 'number' ? Math.max(0, Math.round(Number(inp.value || 0))) : inp.value);
        l.append(inp);
        grid.append(l);
        return inp;
      };
      addTextField(wGrid, 'Tiêu đề chương trình', wCamp.title, 'data-campaign-title', 'WELCOME', (v) => { wCamp.title = v; });
      addTextField(wGrid, 'Giá trị voucher (VNĐ)', wCamp.valueVnd, 'data-campaign-value', 'WELCOME', (v) => { wCamp.valueVnd = v; }, 'number');
      addTextField(wGrid, 'Hạn dùng (ngày)', wCamp.expiryDays, 'data-campaign-expiry', 'WELCOME', (v) => { wCamp.expiryDays = v; }, 'number');
      addTextField(wGrid, 'Số suất tối đa', wCamp.maxRedemptions, 'data-campaign-quota', 'WELCOME', (v) => { wCamp.maxRedemptions = v; }, 'number');
      addTextField(wGrid, 'Ngân sách tối đa (VNĐ)', wCamp.budgetVnd, 'data-campaign-budget', 'WELCOME', (v) => { wCamp.budgetVnd = v; }, 'number');

      const wScopeLbl = el('label', 'Phạm vi sản phẩm');
      const wScopeSel = el('select');
      wScopeSel.setAttribute('data-campaign-scope', 'WELCOME');
      for (const [sVal, sText] of [['COMMIT_VOUCHER_ONLY', 'Chỉ Quỹ Commit / Voucher (COMMIT_VOUCHER_ONLY)'], ['ALL_SYSTEM', 'Toàn hệ thống (ALL_SYSTEM)']]) {
        const opt = el('option', sText);
        opt.value = sVal;
        wScopeSel.append(opt);
      }
      wScopeSel.value = wCamp.productScope || 'COMMIT_VOUCHER_ONLY';
      wScopeSel.onchange = () => { wCamp.productScope = wScopeSel.value; };
      wScopeLbl.append(wScopeSel);
      wGrid.append(wScopeLbl);

      addTextField(wGrid, 'Banner Desktop URL', wCamp.bannerDesktopUrl || '', 'data-campaign-banner-desktop', 'WELCOME', (v) => { wCamp.bannerDesktopUrl = v; });
      addTextField(wGrid, 'Banner Mobile URL', wCamp.bannerMobileUrl || '', 'data-campaign-banner-mobile', 'WELCOME', (v) => { wCamp.bannerMobileUrl = v; });
      wForm.append(wGrid);

      const wCondLbl = el('label', 'Điều kiện áp dụng');
      const wCondArea = el('textarea');
      wCondArea.rows = 2;
      wCondArea.value = String(wCamp.conditions || '');
      wCondArea.setAttribute('data-campaign-conditions', 'WELCOME');
      wCondArea.oninput = () => { wCamp.conditions = wCondArea.value; };
      wCondLbl.append(wCondArea);
      wForm.append(wCondLbl);

      const wSaveBtn = el('button', 'Lưu Voucher Chào mừng (không hồi tố)', 'action p4primary');
      wSaveBtn.type = 'submit';
      wSaveBtn.setAttribute('data-campaign-save', 'WELCOME');
      const wActBar = el('div', undefined, 'p4controls');
      wActBar.append(wSaveBtn, el('span', `Ngân sách hiện tại: ${formatVndDot(wCamp.budgetVnd || 0)} · Chi phí Marketing`, 'p4note'));
      wForm.append(wActBar);
      wForm.onsubmit = async (ev) => {
        ev.preventDefault();
        wSaveBtn.disabled = true;
        setStatus('Đang lưu cấu hình Voucher Chào mừng 200.000đ…');
        try {
          const tok = await ctx.getAdminToken?.();
          const payload = { ...wCamp, sourceType: 'WELCOME', expenseGroup: 'MARKETING_EXPENSE', noRetroactiveExistingVouchers: true };
          if (typeof ctx.onSaveVoucherCampaign === 'function') await ctx.onSaveVoucherCampaign(payload, tok);
          else if (typeof ctx.firestore?.saveVoucherCampaignEdge === 'function') await ctx.firestore.saveVoucherCampaignEdge(payload, tok);
          else {
            const transport = typeof ctx.fetchFn === 'function' ? ctx.fetchFn : globalThis.fetch;
            if (typeof transport !== 'function') throw new Error('Không tìm thấy kết nối mạng.');
            const headers = { 'Content-Type': 'application/json' };
            if (tok) headers.Authorization = `Bearer ${tok}`;
            const resp = await transport('/api/loyalty-ledger', {
              method: 'POST',
              headers,
              body: JSON.stringify({ action: 'save_voucher_campaign', sourceType: 'WELCOME', campaign: payload })
            });
            const j = await resp.json().catch(() => null);
            if (!resp.ok || j?.ok === false) throw new Error(j?.message || j?.error || `HTTP ${resp.status}`);
          }
          setStatus('Đã lưu cấu hình Voucher Chào mừng (không hồi tố voucher thật đã phát).');
        } catch (err) {
          setStatus('Chưa lưu được Voucher Chào mừng: ' + (err?.message || 'Lỗi kết nối.'));
        } finally {
          wSaveBtn.disabled = false;
        }
      };
      offersCard.append(wForm);

      // 5B. Voucher Đổi điểm (180 ngày, 50/100/150/200 điểm = 50k/100k/150k/200k, ALL_SYSTEM, hold 24h, default OFF)
      const rCamp = state.voucherCampaigns.POINT_REDEEM;
      const rForm = el('form', undefined, 'tt-admin-card tt-la-campaign-card');
      rForm.setAttribute('data-campaign-editor', 'POINT_REDEEM');
      const rTitleRow = el('div', undefined, 'ds-sec-head');
      rTitleRow.append(el('h4', '2. Voucher Đổi điểm (50/100/150/200 điểm = 50k/100k/150k/200k)'));
      const rToggleLbl = el('label', undefined, 'tt-check-row');
      const rToggle = el('input');
      rToggle.type = 'checkbox';
      rToggle.checked = rCamp.enabled === true;
      rToggle.setAttribute('data-campaign-enabled', 'POINT_REDEEM');
      rToggle.onchange = () => { rCamp.enabled = rToggle.checked; };
      rToggleLbl.append(rToggle, el('span', 'Bật chương trình Voucher Đổi điểm (mặc định Tắt)'));
      rTitleRow.append(rToggleLbl);
      rForm.append(
        rTitleRow,
        el('p', 'Hạn dùng 180 ngày · Phạm vi toàn hệ thống · Giữ mã 24 giờ khi chưa tạo đơn/cọc · Ngân sách riêng · Không hồi tố voucher thật đã phát.', 'p4note')
      );

      const rGrid = el('div', undefined, 'p4grid');
      addTextField(rGrid, 'Tiêu đề chương trình', rCamp.title, 'data-campaign-title', 'POINT_REDEEM', (v) => { rCamp.title = v; });
      addTextField(rGrid, 'Hạn dùng (ngày)', rCamp.expiryDays, 'data-campaign-expiry', 'POINT_REDEEM', (v) => { rCamp.expiryDays = v; }, 'number');
      addTextField(rGrid, 'Thời gian giữ mã (giờ)', rCamp.holdHours ?? 24, 'data-campaign-hold-hours', 'POINT_REDEEM', (v) => { rCamp.holdHours = v; }, 'number');
      addTextField(rGrid, 'Ngân sách riêng (VNĐ)', rCamp.budgetVnd ?? 0, 'data-campaign-budget', 'POINT_REDEEM', (v) => { rCamp.budgetVnd = v; }, 'number');

      const rScopeLbl = el('label', 'Phạm vi sản phẩm');
      const rScopeSel = el('select');
      rScopeSel.setAttribute('data-campaign-scope', 'POINT_REDEEM');
      for (const [sVal, sText] of [['ALL_SYSTEM', 'Toàn hệ thống (ALL_SYSTEM)'], ['COMMIT_VOUCHER_ONLY', 'Chỉ Quỹ Commit / Voucher (COMMIT_VOUCHER_ONLY)']]) {
        const opt = el('option', sText);
        opt.value = sVal;
        rScopeSel.append(opt);
      }
      rScopeSel.value = rCamp.productScope || 'ALL_SYSTEM';
      rScopeSel.onchange = () => { rCamp.productScope = rScopeSel.value; };
      rScopeLbl.append(rScopeSel);
      rGrid.append(rScopeLbl);
      addTextField(rGrid, 'Banner Desktop URL', rCamp.bannerDesktopUrl || '', 'data-campaign-banner-desktop', 'POINT_REDEEM', (v) => { rCamp.bannerDesktopUrl = v; });
      addTextField(rGrid, 'Banner Mobile URL', rCamp.bannerMobileUrl || '', 'data-campaign-banner-mobile', 'POINT_REDEEM', (v) => { rCamp.bannerMobileUrl = v; });
      rForm.append(rGrid);

      const rTierWrap = el('div', undefined, 'p4grid');
      rTierWrap.setAttribute('data-redeem-tiers-grid', '1');
      for (let idx = 0; idx < (rCamp.tiers || []).length; idx++) {
        const tierObj = rCamp.tiers[idx];
        const tBox = el('div', undefined, 'tt-la-ms-box');
        tBox.setAttribute('data-redeem-tier-row', String(idx));
        const pLbl = el('label', `Mốc ${idx + 1}: Điểm đổi`);
        const pInp = el('input');
        pInp.type = 'number';
        pInp.min = '1';
        pInp.value = String(tierObj.points ?? 50);
        pInp.setAttribute('data-redeem-tier-points', String(idx));
        pInp.oninput = () => { tierObj.points = Math.max(1, Math.round(Number(pInp.value || 0))); };
        pLbl.append(pInp);

        const vLbl = el('label', `Giá trị quy đổi (VNĐ)`);
        const vInp = el('input');
        vInp.type = 'number';
        vInp.min = '0';
        vInp.step = '10000';
        vInp.value = String(tierObj.valueVnd ?? 50000);
        vInp.setAttribute('data-redeem-tier-vnd', String(idx));
        vInp.oninput = () => { tierObj.valueVnd = Math.max(0, Math.round(Number(vInp.value || 0))); };
        vLbl.append(vInp);
        tBox.append(pLbl, vLbl);
        rTierWrap.append(tBox);
      }
      rForm.append(rTierWrap);

      const rCondLbl = el('label', 'Điều kiện áp dụng');
      const rCondArea = el('textarea');
      rCondArea.rows = 2;
      rCondArea.value = String(rCamp.conditions || '');
      rCondArea.setAttribute('data-campaign-conditions', 'POINT_REDEEM');
      rCondArea.oninput = () => { rCamp.conditions = rCondArea.value; };
      rCondLbl.append(rCondArea);
      rForm.append(rCondLbl);

      const rSaveBtn = el('button', 'Lưu Voucher Đổi điểm (không hồi tố)', 'action p4primary');
      rSaveBtn.type = 'submit';
      rSaveBtn.setAttribute('data-campaign-save', 'POINT_REDEEM');
      const rActBar = el('div', undefined, 'p4controls');
      rActBar.append(rSaveBtn, el('span', 'Ngân sách riêng biệt · Chi phí Marketing', 'p4note'));
      rForm.append(rActBar);
      rForm.onsubmit = async (ev) => {
        ev.preventDefault();
        rSaveBtn.disabled = true;
        setStatus('Đang lưu cấu hình Voucher Đổi điểm…');
        try {
          const tok = await ctx.getAdminToken?.();
          const payload = { ...rCamp, sourceType: 'POINT_REDEEM', expenseGroup: 'MARKETING_EXPENSE', noRetroactiveExistingVouchers: true };
          if (typeof ctx.onSaveVoucherCampaign === 'function') await ctx.onSaveVoucherCampaign(payload, tok);
          else if (typeof ctx.firestore?.saveVoucherCampaignEdge === 'function') await ctx.firestore.saveVoucherCampaignEdge(payload, tok);
          else {
            const transport = typeof ctx.fetchFn === 'function' ? ctx.fetchFn : globalThis.fetch;
            if (typeof transport !== 'function') throw new Error('Không tìm thấy kết nối mạng.');
            const headers = { 'Content-Type': 'application/json' };
            if (tok) headers.Authorization = `Bearer ${tok}`;
            const resp = await transport('/api/loyalty-ledger', {
              method: 'POST',
              headers,
              body: JSON.stringify({ action: 'save_voucher_campaign', sourceType: 'POINT_REDEEM', campaign: payload })
            });
            const j = await resp.json().catch(() => null);
            if (!resp.ok || j?.ok === false) throw new Error(j?.message || j?.error || `HTTP ${resp.status}`);
          }
          setStatus('Đã lưu cấu hình Voucher Đổi điểm (không hồi tố voucher thật đã phát).');
        } catch (err) {
          setStatus('Chưa lưu được Voucher Đổi điểm: ' + (err?.message || 'Lỗi kết nối.'));
        } finally {
          rSaveBtn.disabled = false;
        }
      };
      offersCard.append(rForm);

      // 5C. 3 Mẫu Deal Hot (Tất cả mặc định TẮT + Cảnh báo Pre-Publish Validator khi sản phẩm hết hạn giá)
      const dealWrap = el('div', undefined, 'tt-admin-card tt-la-deal-hot-section');
      dealWrap.setAttribute('data-deal-hot-editor', '1');
      dealWrap.append(
        el('h4', '3. Ba mẫu Deal Hot (Tất cả mặc định TẮT — kiểm tra hạn giá trước khi bật)'),
        el('p', 'Deal Hot hiển thị dưới Stop Sales và trên Khuyến mãi nổi bật trên Trang chủ. Hệ thống tự kiểm tra hạn giá sản phẩm (Pre-Publish Validator) trước khi cho phép bật chạy.', 'p4note')
      );

      for (const prog of state.dealPrograms) {
        const dForm = el('form', undefined, 'tt-admin-card tt-la-deal-card');
        dForm.setAttribute('data-deal-hot-card', prog.id);
        const validation = validateDealHotPrePublishClient(prog, nowMs);

        const dHead = el('div', undefined, 'ds-sec-head');
        dHead.append(el('strong', `${prog.title} (${prog.templateKey})`));
        const dToggleLbl = el('label', undefined, 'tt-check-row');
        const dToggle = el('input');
        dToggle.type = 'checkbox';
        dToggle.checked = prog.enabled === true;
        dToggle.setAttribute('data-deal-enabled', prog.id);
        dToggle.onchange = () => {
          const check = validateDealHotPrePublishClient(prog, nowMs);
          if (dToggle.checked && !check.ok) {
            prog.enabled = false;
            dToggle.checked = false;
            setStatus(`Không thể bật "${prog.title}": có ${check.warnings.length} sản phẩm đã hết hạn giá — vui lòng cập nhật trước khi bật.`);
            draw();
            return;
          }
          prog.enabled = dToggle.checked;
        };
        dToggleLbl.append(dToggle, el('span', 'Bật mẫu Deal Hot (mặc định Tắt)'));
        dHead.append(dToggleLbl);
        dForm.append(dHead);

        // Pre-Publish Validator Warning Box
        if (!validation.ok) {
          const warnBox = el('div', undefined, 'quote-alert tt-deal-prepublish-warn');
          warnBox.setAttribute('data-deal-prepublish-warning', prog.id);
          warnBox.setAttribute('role', 'alert');
          const warnHead = el('strong');
          warnHead.append(createAdminIconSvg('warn'), el('span', ` Cảnh báo trước khi bật (${validation.warnings.length} sản phẩm hết hạn giá tính đến ${validation.todayVn}):`));
          warnBox.append(warnHead);
          const ul = el('ul');
          for (const w of validation.warnings) {
            ul.append(el('li', w.message));
          }
          warnBox.append(ul);
          dForm.append(warnBox);
        }

        const dGrid = el('div', undefined, 'p4grid');
        addTextField(dGrid, 'Tiêu đề Deal Hot', prog.title, 'data-deal-title', prog.id, (v) => { prog.title = v; });
        addTextField(dGrid, 'Mô tả ngắn', prog.subtitle || '', 'data-deal-subtitle', prog.id, (v) => { prog.subtitle = v; });
        addTextField(dGrid, 'Banner Desktop URL', prog.bannerDesktopUrl || '', 'data-deal-banner-desktop', prog.id, (v) => { prog.bannerDesktopUrl = v; });
        addTextField(dGrid, 'Banner Mobile URL', prog.bannerMobileUrl || '', 'data-deal-banner-mobile', prog.id, (v) => { prog.bannerMobileUrl = v; });
        addTextField(dGrid, 'Quỹ suất tối đa', prog.maxQuota ?? 0, 'data-deal-quota', prog.id, (v) => { prog.maxQuota = v; }, 'number');
        addTextField(dGrid, 'Ngân sách (VNĐ)', prog.budgetVnd ?? 0, 'data-deal-budget', prog.id, (v) => { prog.budgetVnd = v; }, 'number');

        const schedLbl = el('label', 'Lịch chạy (giờ VN)');
        const schedSel = el('select');
        schedSel.setAttribute('data-deal-schedule', prog.id);
        for (const [sv, st] of [
          ['weekly', 'Hàng tuần (Deal Hot tuần này)'],
          ['weekend_fri9_sun', 'Cuối tuần T6 09:00–CN giờ VN'],
          ['fixed_window', 'Khung giờ cố định (Flash Deal)']
        ]) {
          const opt = el('option', st);
          opt.value = sv;
          schedSel.append(opt);
        }
        schedSel.value = prog.scheduleType || 'weekly';
        schedSel.onchange = () => { prog.scheduleType = schedSel.value; };
        schedLbl.append(schedSel);
        dGrid.append(schedLbl);
        if (prog.scheduleType === 'fixed_window') {
          addTextField(dGrid, 'Bắt đầu (ISO giờ VN)', prog.startIsoVn || '', 'data-deal-start-iso', prog.id, (v) => { prog.startIsoVn = v; });
          addTextField(dGrid, 'Kết thúc (ISO giờ VN)', prog.endIsoVn || '', 'data-deal-end-iso', prog.id, (v) => { prog.endIsoVn = v; });
        }
        dForm.append(dGrid);

        // Products sub-list with rateValidTo & remainingQuota
        const prodSec = el('div', undefined, 'tt-la-deal-products');
        prodSec.setAttribute('data-deal-products', prog.id);
        const prodList = Array.isArray(prog.products) ? prog.products : [];
        if (prodList.length) {
          for (let pi = 0; pi < prodList.length; pi++) {
            const pr = prodList[pi];
            const pRow = el('div', undefined, 'p4controls');
            pRow.setAttribute('data-deal-product-row', String(pi));
            const exp = String(pr.rateValidTo || pr.validTo || '').slice(0, 10);
            const isExp = /^\d{4}-\d{2}-\d{2}$/.test(exp) && exp < validation.todayVn;
            pRow.append(
              el('span', `${pr.title || pr.hotelName || pr.id || 'Sản phẩm'} · Hạn giá: ${exp || 'Chưa đặt'} · Còn: ${pr.remainingQuota ?? 0} suất${isExp ? ' [HẾT HẠN GIÁ]' : ''}`, isExp ? 'quote-alert' : 'p4note'),
              btn('Xóa', () => { prog.products.splice(pi, 1); draw(); }, 'action soft')
            );
            prodSec.append(pRow);
          }
        } else {
          prodSec.append(el('p', 'Chưa gắn sản phẩm nào cho mẫu Deal Hot này.', 'p4note'));
        }
        const addProdBtn = btn('Thêm sản phẩm mẫu', () => {
          prog.products ||= [];
          prog.products.push({
            id: `prod_${Date.now()}`,
            title: 'Khách sạn ưu đãi mới',
            rateValidTo: validation.todayVn,
            remainingQuota: 10
          });
          draw();
        }, 'action soft');
        prodSec.append(addProdBtn);
        dForm.append(prodSec);

        const dSaveBtn = el('button', `Lưu ${prog.title}`, 'action p4primary');
        dSaveBtn.type = 'submit';
        dSaveBtn.setAttribute('data-deal-save', prog.id);
        const dAct = el('div', undefined, 'p4controls');
        dAct.append(dSaveBtn);
        dForm.append(dAct);
        dForm.onsubmit = async (ev) => {
          ev.preventDefault();
          const preCheck = validateDealHotPrePublishClient(prog, nowMs);
          if (prog.enabled && !preCheck.ok) {
            setStatus(`Chặn bật "${prog.title}": ${preCheck.warnings[0].message}`);
            draw();
            return;
          }
          dSaveBtn.disabled = true;
          setStatus(`Đang lưu mẫu Deal Hot "${prog.title}"…`);
          try {
            const tok = await ctx.getAdminToken?.();
            if (typeof ctx.onSaveDealProgram === 'function') await ctx.onSaveDealProgram({ ...prog }, tok);
            else if (typeof ctx.firestore?.saveDealProgramsEdge === 'function') await ctx.firestore.saveDealProgramsEdge(state.dealPrograms, tok);
            else {
              const transport = typeof ctx.fetchFn === 'function' ? ctx.fetchFn : globalThis.fetch;
              if (typeof transport !== 'function') throw new Error('Không tìm thấy kết nối mạng.');
              const headers = { 'Content-Type': 'application/json' };
              if (tok) headers.Authorization = `Bearer ${tok}`;
              const resp = await transport('/api/voucher-catalog', {
                method: 'POST',
                headers,
                body: JSON.stringify({ dealPrograms: state.dealPrograms })
              });
              const j = await resp.json().catch(() => null);
              if (!resp.ok || j?.ok === false) throw new Error(j?.message || j?.error || `HTTP ${resp.status}`);
            }
            setStatus(`Đã lưu mẫu Deal Hot "${prog.title}".`);
          } catch (err) {
            setStatus('Chưa lưu được Deal Hot: ' + (err?.message || 'Lỗi kết nối.'));
          } finally {
            dSaveBtn.disabled = false;
          }
        };
        dealWrap.append(dForm);
      }
      offersCard.append(dealWrap);
      root.append(offersCard);
    }

    host.append(root);
  };

  if (!state.loaded) {
    loadOverview();
  } else {
    draw();
  }
}
