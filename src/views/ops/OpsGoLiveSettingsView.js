/**
 * Times Travel CTV v6.8.2 — Dynamic Finance Live Config, Counter Seeds & 7-Gate Go-Live Checklist View
 * Export: renderOpsGoLiveSettingsView(hostEl, ctx, params = {})
 * - Manages OPS_FINANCE_LIVE_CONFIG (PT/PC prefixes & template approval, bank accounts,
 *   VAT & commission rules, lock approver emails, expense categories, MST lookup URL)
 * - Counter seed locking (TIMESBK, TIMESDVL, TIMESTD, PT, PC) via updateCounterSeed
 * - 7-Gate Go-Live checklist (getGoLiveStatus) showing ĐẠT / CHƯA ĐẠT + owner department,
 *   "Chuyển sang Chạy Thật (Go-Live)" (promotePilotToLive) with 100% preservation of 328 NCC.
 * Zero Emoji Unicode, Zero external CDN, strictly safe DOM construction.
 */

const COUNTER_SPECS = [
  { prefix: 'TIMESBK', label: 'Booking Khách sạn (TIMESBK)', requiredForGate1: true },
  { prefix: 'TIMESDVL', label: 'Dịch vụ lẻ (TIMESDVL)', requiredForGate1: true },
  { prefix: 'TIMESTD', label: 'Tour đoàn (TIMESTD)', requiredForGate1: true },
  { prefix: 'PT', label: 'Phiếu thu (PT)', requiredForGate1: false },
  { prefix: 'PC', label: 'Phiếu chi (PC)', requiredForGate1: false }
];

const DEFAULT_NOTIFICATION_THRESHOLDS = Object.freeze({
  unassignedRequestMinutes: 30,
  voucherExpiryDays: 3,
  depositReminderHours: 24
});

const BATCH4_ROLE_CHECKLIST_SPECS = Object.freeze([
  {
    key: 'ctv_real',
    roleLabel: 'CTV thật',
    scope: 'Đăng nhập bằng tài khoản/mã CTV thật, tra giá công khai, gửi yêu cầu đặt phòng, theo dõi điểm/hạng CTV và xác nhận 0 rò rỉ giá NET hay bình luận nội bộ.'
  },
  {
    key: 'sales',
    roleLabel: 'Sales',
    scope: 'Tạo đơn nhanh/chi tiết, xem trước & gửi email đặt phòng, thao tác Quỹ Ôm & Rooming List sạch (0 NET, 0 TIMESBK, 0 SĐT CTV), nhận chuông yêu cầu CTV và bị chặn nhắc hạn cọc.'
  },
  {
    key: 'payment_accountant_lan_anh',
    roleLabel: 'Kế toán thanh toán + Lan Anh',
    scope: 'Kế toán thanh toán duyệt thu/chi, đối soát 4 nhóm tài khoản, nhận nhắc hạn cọc & tự khớp QR; Lan Anh (Kế toán nội bộ) kiểm tra sổ sách/bình luận và bị chặn cứng nhắc hạn cọc & tự khớp QR.'
  },
  {
    key: 'branch_manager',
    roleLabel: 'Quản lý chi nhánh',
    scope: 'Xem đơn hàng & KPI đúng chi nhánh phụ trách (Fail-Closed chi nhánh), nhận cảnh báo yêu cầu CTV quá 30 phút chưa có người nhận và duyệt mốc thưởng Sales.'
  }
]);

const TECH_TOOLS_ALLOWED_ROLES = Object.freeze([
  'super_admin',
  'founder',
  'it',
  'tech',
  'it_admin',
  'developer'
]);

const COMMISSION_2027_SEVEN_STEPS = Object.freeze([
  'Bước 1 (KPI 95% — NV016/017/018): Đạt dưới 95% KPI phạt 5% phần thiếu; đạt từ 95% không phạt.',
  'Bước 2 (Cổng KPI 100% — NV021): Chưa đạt 100% KPI mất hoa hồng đơn kỳ này, vẫn giữ truy lĩnh, thưởng hướng dẫn và QR Tingee.',
  'Bước 3 (Lũy tiến toàn phần — NV019): Từ 100 triệu áp 25% toàn phần (<100 triệu áp 20%), chống cộng trùng theo sổ tháng đặt.',
  'Bước 4 (Hướng dẫn Mentor -> Mentee): Chỉ tính khi lợi nhuận Mentee vượt 6.000.000 đ (năm 1: 10%, năm 2: 5%, từ tháng 24: 0%).',
  'Bước 5 (Kế toán tổng hợp — NV005 Lan Anh): +1% lợi nhuận ròng công ty tháng trước đã xác nhận (0% giữ lại).',
  'Bước 6 (Quản lý VP Đà Nẵng — NV013 Kiều Giang): +2% tổng LN VPĐN khi vượt KPI chi nhánh và đủ >= 6 nhân sự chính thức có KPI.',
  'Bước 7 (Giữ lại 5% cuối năm & Khóa Live): Giữ 5% nhóm Sales cấu hình (không áp lên QR Tingee), thiếu quy tắc hiển thị "Chờ công thức".'
]);

const PILOT_SANDBOX_CASES = Object.freeze([
  { key: 'ctv_created', label: '1. Yêu cầu mới từ CTV', shortLabel: 'Yêu cầu CTV mới' },
  { key: 'customer_confirmed', label: '2. Khách chốt đơn', shortLabel: 'Khách chốt đơn' },
  { key: 'customer_replied', label: '3. Phản hồi mới', shortLabel: 'Phản hồi mới' },
  { key: 'receipt_qr_verified', label: '4. Thu tiền QR (+1 điểm)', shortLabel: 'Thu tiền QR' },
  { key: 'receipt_bank_reconciled', label: '5. Thu CK đã đối soát (0 điểm)', shortLabel: 'Thu CK đối soát' },
  { key: 'replaced_qr_late_payment', label: '6. QR cũ bị thay thế -> PTC (0 Push)', shortLabel: 'QR cũ -> PTC' }
]);

function canAccessTechTools(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pilotPersonaActive || actor.isPersonaReadOnly === true) return false;
  if (
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
    || actor.isIt === true
    || actor.isTech === true
  ) {
    return true;
  }
  const roleCandidates = [actor.staffRole, actor.role]
    .map((r) => String(r || '').trim().toLowerCase())
    .filter(Boolean);
  return roleCandidates.some((r) => TECH_TOOLS_ALLOWED_ROLES.includes(r));
}

function formatVndVi(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return `${Math.round(n).toLocaleString('vi-VN')} đ`;
}

function normalizeThresholdInputs(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const clamp = (v, min, max, fallback) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  };
  return {
    unassignedRequestMinutes: clamp(src.unassignedRequestMinutes, 5, 1440, DEFAULT_NOTIFICATION_THRESHOLDS.unassignedRequestMinutes),
    voucherExpiryDays: clamp(src.voucherExpiryDays, 1, 60, DEFAULT_NOTIFICATION_THRESHOLDS.voucherExpiryDays),
    depositReminderHours: clamp(src.depositReminderHours, 1, 168, DEFAULT_NOTIFICATION_THRESHOLDS.depositReminderHours)
  };
}

function parseLinesOrComma(raw) {
  return String(raw || '')
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeEmailList(raw) {
  const seen = new Set();
  const out = [];
  for (const item of parseLinesOrComma(raw)) {
    const email = item.toLowerCase();
    if (!email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

function formatDateTimeVi(raw) {
  if (!raw) return '—';
  const d = new Date(raw);
  if (!Number.isFinite(d.getTime())) return String(raw);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

function extractCounterMap(goLiveRes) {
  const list = Array.isArray(goLiveRes?.counters)
    ? goLiveRes.counters
    : (Array.isArray(goLiveRes?.details?.counters) ? goLiveRes.details.counters : []);
  const map = new Map();
  for (const c of list) {
    if (!c) continue;
    const key = String(c.prefix || c.id || '').replace(/^live_/i, '').toUpperCase();
    if (key) map.set(key, c);
  }
  return map;
}

const BRAND_LOGO_MAX_SIDE_PX = 400;
const BRAND_LOGO_MAX_BYTES = 200 * 1024;
const BRAND_LOGO_SAFE_MIME_RE = /^data:image\/(png|webp|jpeg|jpg|svg\+xml);(base64|utf8|charset=utf-8),([\s\S]+)$/i;
const BRAND_LOGO_SVG_UNSAFE_RE = /<script\b|<iframe\b|<object\b|<embed\b|<foreignObject\b|\bon[a-z]+\s*=|javascript\s*:/i;

function estimateDataUrlBytes(dataUrl) {
  const m = BRAND_LOGO_SAFE_MIME_RE.exec(String(dataUrl || '').trim());
  if (!m) return -1;
  const enc = m[2].toLowerCase();
  const payload = m[3];
  if (enc === 'base64') {
    const clean = payload.replace(/\s+/g, '');
    const pad = clean.endsWith('==') ? 2 : (clean.endsWith('=') ? 1 : 0);
    return Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
  }
  try {
    return new TextEncoder().encode(decodeURIComponent(payload)).length;
  } catch {
    return new TextEncoder().encode(payload).length;
  }
}

async function compressCompanyBrandLogoFile(file, doc = globalThis.document) {
  if (!file) return '';
  const dataUrl = await new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('FILE_READER_UNAVAILABLE'));
      return;
    }
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('LOGO_READ_FAILED'));
    fr.readAsDataURL(file);
  });

  const cleanRaw = String(dataUrl || '').trim();
  const m = BRAND_LOGO_SAFE_MIME_RE.exec(cleanRaw);
  if (!m) throw new Error('Chỉ hỗ trợ ảnh PNG, SVG hoặc WebP.');
  const subtype = m[1].toLowerCase();

  if (subtype === 'svg+xml') {
    const bytes = estimateDataUrlBytes(cleanRaw);
    if (bytes <= 0 || bytes > BRAND_LOGO_MAX_BYTES) {
      throw new Error('Logo SVG vượt quá giới hạn tối đa 200KB.');
    }
    let decoded = '';
    try {
      decoded = m[2].toLowerCase() === 'base64' ? atob(m[3].replace(/\s+/g, '')) : decodeURIComponent(m[3]);
    } catch {
      throw new Error('Logo SVG không hợp lệ.');
    }
    if (!/<svg[\s>]/i.test(decoded) || BRAND_LOGO_SVG_UNSAFE_RE.test(decoded)) {
      throw new Error('Logo SVG chứa mã không an toàn.');
    }
    return cleanRaw;
  }

  const rawBytes = estimateDataUrlBytes(cleanRaw);
  if (!doc || typeof Image === 'undefined') {
    if (rawBytes <= 0 || rawBytes > BRAND_LOGO_MAX_BYTES) {
      throw new Error('Logo vượt quá giới hạn tối đa 200KB.');
    }
    return cleanRaw;
  }

  try {
    const img = await new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('Không thể đọc tệp ảnh logo.'));
      im.src = cleanRaw;
    });
    const natW = Math.max(1, Number(img.naturalWidth || img.width || BRAND_LOGO_MAX_SIDE_PX));
    const natH = Math.max(1, Number(img.naturalHeight || img.height || BRAND_LOGO_MAX_SIDE_PX));
    const ratio = Math.min(1, BRAND_LOGO_MAX_SIDE_PX / Math.max(natW, natH));
    const outW = Math.max(1, Math.round(natW * ratio));
    const outH = Math.max(1, Math.round(natH * ratio));

    const canvas = doc.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx2d = canvas.getContext?.('2d');
    if (!ctx2d) {
      if (rawBytes > BRAND_LOGO_MAX_BYTES) throw new Error('Logo vượt quá giới hạn tối đa 200KB.');
      return cleanRaw;
    }
    ctx2d.clearRect(0, 0, outW, outH);
    ctx2d.drawImage(img, 0, 0, outW, outH);

    // Prefer compact crisp PNG/WebP (keeps well within 200KB limit and Edge 64KB payload ceiling)
    const targetBytes = Math.min(BRAND_LOGO_MAX_BYTES, 44 * 1024);
    let candidate = subtype === 'png' ? canvas.toDataURL('image/png') : canvas.toDataURL('image/webp', 0.88);
    if (estimateDataUrlBytes(candidate) > targetBytes) {
      for (const q of [0.85, 0.76, 0.65, 0.52]) {
        const webp = canvas.toDataURL('image/webp', q);
        if (webp.startsWith('data:image/webp;') && estimateDataUrlBytes(webp) <= targetBytes) {
          candidate = webp;
          break;
        }
        const jpg = canvas.toDataURL('image/jpeg', q);
        if (estimateDataUrlBytes(jpg) <= targetBytes) {
          candidate = jpg;
          break;
        }
        candidate = jpg;
      }
    }
    canvas.width = 0;
    canvas.height = 0;
    if (estimateDataUrlBytes(candidate) > BRAND_LOGO_MAX_BYTES) {
      throw new Error('Logo sau nén vẫn vượt quá 200KB. Vui lòng chọn ảnh gọn hơn.');
    }
    return candidate;
  } catch (err) {
    if (rawBytes > 0 && rawBytes <= BRAND_LOGO_MAX_BYTES && !/vượt quá|không an toàn/i.test(String(err?.message || ''))) {
      return cleanRaw;
    }
    throw err;
  }
}

export async function renderOpsGoLiveSettingsView(hostEl, ctx) {
  const doc = ctx.doc || document;
  const actor = ctx.actor || {};
  const isPersonaReadOnly = Boolean(actor.pilotPersonaActive || actor.isPersonaReadOnly === true);
  const canEdit = !isPersonaReadOnly && Boolean(actor.isSuperAdmin === true || actor.isStrictAccountant === true || actor.isAccountant === true);
  const staffRoleLower = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const canToggleKillSwitches = !isPersonaReadOnly && Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || staffRoleLower === 'founder'
  );
  const canManageBrandLogo = !isPersonaReadOnly && Boolean(
    actor.isSuperAdmin === true
    || actor.isAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
    || staffRoleLower === 'super_admin'
    || staffRoleLower === 'admin'
    || staffRoleLower === 'founder'
  );
  const canUsePilotSandbox = canManageBrandLogo;
  const canSeeTechTools = canAccessTechTools(actor);

  let destroyed = false;
  let goLiveRes = null;
  let allowPreviewOnlyOnGoLive = false;
  let savingConfig = false;
  let savingBrandLogo = false;
  let savedBrandLogoUrl = '';
  let savedBrandLogoUpdatedAt = '';
  let savedBrandLogoUpdatedBy = '';
  let draftBrandLogoUrl = '';
  let brandLogoDirty = false;
  let brandLogoMessage = '';
  let brandLogoError = '';
  let savingThresholds = false;
  let savingKillSwitch = false;
  let savingBatch4Switch = false;
  let cleanupDryRunBusy = false;
  let cleanupDryRunResult = null;
  let cleanupBackupBusy = false;
  let cleanupBackupResult = null;
  let cleanupExecBusy = false;
  let cleanupExecResult = null;
  let cleanupConfirmPhrase = '';
  let backfillCodesBusy = false;
  let backfillCodesResult = null;
  let backfillCodesError = '';
  let sim2027Busy = false;
  let sim2027Result = null;
  let sim2027Error = '';
  let sandboxStatus = null;
  let sandboxStatusLoading = false;
  let sandboxSelectedKey = '';
  let sandboxSendEmail = true;
  let sandboxUnnamedFallback = false;
  let sandboxAmountStr = '5000000';
  let sandboxRunningCase = '';
  let sandboxCleanupBusy = false;
  let sandboxResults = [];
  let sandboxMessage = '';
  let sandboxError = '';
  const roleChecklistState = {
    ctv_real: false,
    sales: false,
    payment_accountant_lan_anh: false,
    branch_manager: false
  };
  let savingRoleSignoffKey = '';
  let killSwitchReasonDraft = '';
  let promoting = false;
  let seedingThe14 = false;
  let lastSeedResultText = '';
  let busyCounterPrefix = '';
  let activeModalBackdrop = null;

  // Editable form state synced from server config
  let formState = null;

  hostEl.innerHTML = '';
  const root = doc.createElement('div');
  root.className = 'ops-gl-page';
  hostEl.appendChild(root);

  function closeModal() {
    if (activeModalBackdrop && activeModalBackdrop.parentNode) {
      activeModalBackdrop.parentNode.removeChild(activeModalBackdrop);
    }
    activeModalBackdrop = null;
  }

  function onKeyDown(ev) {
    if (ev.key === 'Escape' && activeModalBackdrop) closeModal();
  }
  doc.addEventListener('keydown', onKeyDown);

  function hydrateFormState(cfg) {
    const fin = cfg?.financeLiveConfig && typeof cfg.financeLiveConfig === 'object'
      ? cfg.financeLiveConfig
      : {};
    const bankAccounts = Array.isArray(fin.bankAccounts)
      ? fin.bankAccounts.map((b) => ({
          id: b?.id || '',
          bankName: String(b?.bankName || b?.name || ''),
          accountNo: String(b?.accountNumber || b?.accountNo || ''),
          accountName: String(b?.accountHolder || b?.accountName || b?.holderName || ''),
          type: String(b?.type || 'bank')
        }))
      : [];
    const vatRateDec = Number(fin.vatRate);
    const vatRatePctStr = Number.isFinite(vatRateDec) && fin.vatRate !== '' && fin.vatRate !== null && fin.vatRate !== undefined
      ? String(vatRateDec <= 1 ? Math.round(vatRateDec * 1000) / 10 : vatRateDec)
      : '';
    const salesRateVal = fin.salesCommissionRatePct !== undefined && fin.salesCommissionRatePct !== null && fin.salesCommissionRatePct !== ''
      ? String(fin.salesCommissionRatePct)
      : '';
    const retainVal = fin.companyRetainPct !== undefined && fin.companyRetainPct !== null && fin.companyRetainPct !== ''
      ? String(fin.companyRetainPct)
      : '';

    const rawThresholds = cfg?.notificationThresholds
      || goLiveRes?.notificationThresholds
      || fin?.notificationThresholds
      || DEFAULT_NOTIFICATION_THRESHOLDS;
    const normThresholds = normalizeThresholdInputs(rawThresholds);

    formState = {
      voucherPrefixPt: String(fin.voucherPrefixPt || 'PT'),
      voucherPrefixPc: String(fin.voucherPrefixPc || 'PC'),
      voucherTemplateApproved: fin.voucherTemplateApproved === true,
      bankAccounts,
      vatRuleConfigured: fin.vatRuleConfigured === true,
      vatMethod: String(fin.vatMethod || 'margin_included'),
      vatRatePct: vatRatePctStr,
      lockApproverEmailsText: Array.isArray(fin.lockApproverEmails) ? fin.lockApproverEmails.join('\n') : '',
      commissionRuleConfigured: fin.commissionRuleConfigured === true,
      salesCommissionRatePct: salesRateVal,
      companyRetainPct: retainVal,
      expenseCategoriesText: Array.isArray(fin.expenseCategories) ? fin.expenseCategories.join('\n') : '',
      mstLookupUrl: String(fin.mstLookupUrl || ''),
      unassignedRequestMinutes: String(normThresholds.unassignedRequestMinutes),
      voucherExpiryDays: String(normThresholds.voucherExpiryDays),
      depositReminderHours: String(normThresholds.depositReminderHours)
    };
  }

  async function loadAll({ preserveForm = false } = {}) {
    if (destroyed) return;
    if (!goLiveRes) {
      root.innerHTML = '<div class="ops-loading-box">Đang kiểm tra 7 cổng Go-Live & cấu hình tài chính...</div>';
    }
    try {
      const [statusData, boot, sbStatus] = await Promise.all([
        ctx.client.getGoLiveStatus({ allowPreviewOnlyOnGoLive }),
        ctx.onRefreshBootstrap ? ctx.onRefreshBootstrap() : ctx.client.getBootstrap(),
        canUsePilotSandbox && typeof ctx.client?.pilotSandboxStatus === 'function'
          ? ctx.client.pilotSandboxStatus().catch(() => null)
          : Promise.resolve(null)
      ]);
      if (destroyed) return;
      goLiveRes = statusData || {};
      if (sbStatus && sbStatus.ok) {
        sandboxStatus = sbStatus;
        if (!sandboxSelectedKey && Array.isArray(sbStatus.staffDevices) && sbStatus.staffDevices.length > 0) {
          const first = sbStatus.staffDevices[0];
          sandboxSelectedKey = String(first.email || first.uid || '');
        }
      }
      const cfg = boot?.config || ctx.bootstrap?.config || statusData?.config || {};
      const brandLogoObj = cfg?.companyBrandLogo || boot?.companyBrandLogo || statusData?.companyBrandLogo || {};
      const serverLogoUrl = String(
        brandLogoObj?.logoDataUrl
        ?? cfg?.companyBrandLogoDataUrl
        ?? boot?.companyBrandLogoDataUrl
        ?? ''
      ).trim();
      savedBrandLogoUrl = serverLogoUrl;
      savedBrandLogoUpdatedAt = String(brandLogoObj?.updatedAt || cfg?.companyBrandLogoUpdatedAt || '');
      savedBrandLogoUpdatedBy = String(brandLogoObj?.updatedBy || cfg?.companyBrandLogoUpdatedBy || '');
      if (!brandLogoDirty) {
        draftBrandLogoUrl = serverLogoUrl;
      }
      try {
        if (globalThis.window) globalThis.window.__ttCompanyBrandLogoDataUrl = serverLogoUrl;
      } catch (_) {}
      const ksFromServer = statusData?.killSwitches || cfg?.killSwitches || {};
      if (!preserveForm || !killSwitchReasonDraft) {
        killSwitchReasonDraft = String(ksFromServer.killSwitchReason || cfg.killSwitchReason || '');
      }
      const serverRoleSignoffs = statusData?.roleSignoffs || cfg?.roleSignoffs || boot?.roleSignoffs || null;
      if (serverRoleSignoffs && typeof serverRoleSignoffs === 'object') {
        for (const rSpec of BATCH4_ROLE_CHECKLIST_SPECS) {
          const rawVal = serverRoleSignoffs[rSpec.key];
          roleChecklistState[rSpec.key] = typeof rawVal === 'object' && rawVal !== null
            ? rawVal.checked === true
            : rawVal === true;
        }
      }
      if (!preserveForm || !formState) {
        hydrateFormState(cfg);
      }
      render();
    } catch (err) {
      if (destroyed) return;
      root.innerHTML = '';
      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.textContent = `Không thể tải Cài đặt & Go-Live: ${err?.message || 'Lỗi kết nối máy chủ'}`;
      const retry = doc.createElement('button');
      retry.type = 'button';
      retry.className = 'ops-btn ops-btn-outline ops-btn-sm';
      retry.textContent = 'Thử lại';
      retry.addEventListener('click', () => loadAll());
      root.append(errBox, retry);
    }
  }

  async function handleToggleKillSwitch(field, nextValue) {
    if (!canToggleKillSwitches || savingKillSwitch) return;
    const payload = {
      [field]: Boolean(nextValue),
      killSwitchReason: String(killSwitchReasonDraft || '').trim()
    };
    savingKillSwitch = true;
    render();
    try {
      let res;
      if (typeof ctx.client?.setKillSwitches === 'function') {
        res = await ctx.client.setKillSwitches(payload);
      } else if (typeof ctx.client?._request === 'function') {
        res = await ctx.client._request('/api/ops-config', {
          method: 'POST',
          body: { action: 'set_kill_switches', ...payload }
        });
      } else {
        throw new Error('KILL_SWITCH_CLIENT_UNAVAILABLE');
      }
      if (res?.killSwitches) {
        goLiveRes = {
          ...(goLiveRes || {}),
          killSwitches: res.killSwitches,
          liveAccessPolicy: res.liveAccessPolicy || goLiveRes?.liveAccessPolicy
        };
      }
      const label = field === 'killSwitchFinanceWrite' ? 'Tạm khóa ghi thu/chi' : 'Tạm khóa gửi thư thật';
      ctx.onToast?.(`Đã ${nextValue ? 'BẬT' : 'TẮT'} phanh khẩn cấp "${label}".`, 'success');
      savingKillSwitch = false;
      await loadAll({ preserveForm: true });
    } catch (err) {
      savingKillSwitch = false;
      ctx.onToast?.(`Không thể cập nhật phanh khẩn cấp: ${err?.message || 'Lỗi máy chủ'}`, 'error');
      render();
    }
  }

  async function callOpsConfigAction(action, payload = {}) {
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-config', {
        method: 'POST',
        body: { action, ...payload }
      });
    }
    throw new Error('OPS_CONFIG_CLIENT_UNAVAILABLE');
  }

  async function handleToggleRoleSignoff(roleKey, nextChecked) {
    if (!canEdit || savingRoleSignoffKey) return;
    const prevVal = roleChecklistState[roleKey] === true;
    const nextVal = Boolean(nextChecked);
    roleChecklistState[roleKey] = nextVal;
    const hasRemoteClient = typeof ctx.client?.saveGoLiveRoleSignoff === 'function'
      || typeof ctx.client?._request === 'function';
    if (!hasRemoteClient) {
      render();
      return;
    }
    savingRoleSignoffKey = roleKey;
    render();
    try {
      const payload = {
        roleKey,
        checked: nextVal,
        roleSignoffs: { ...roleChecklistState }
      };
      const res = typeof ctx.client?.saveGoLiveRoleSignoff === 'function'
        ? await ctx.client.saveGoLiveRoleSignoff(payload)
        : await callOpsConfigAction('save_golive_role_signoff', payload);
      if (destroyed) return;
      if (res?.roleSignoffs && typeof res.roleSignoffs === 'object') {
        for (const rSpec of BATCH4_ROLE_CHECKLIST_SPECS) {
          const rawVal = res.roleSignoffs[rSpec.key];
          roleChecklistState[rSpec.key] = typeof rawVal === 'object' && rawVal !== null
            ? rawVal.checked === true
            : rawVal === true;
        }
        goLiveRes = {
          ...(goLiveRes || {}),
          roleSignoffs: { ...roleChecklistState }
        };
      }
      ctx.onToast?.('Đã lưu trạng thái nghiệm thu 4 vai trò Go-Live.', 'success');
    } catch (err) {
      if (destroyed) return;
      roleChecklistState[roleKey] = prevVal;
      ctx.onToast?.(`Không thể lưu nghiệm thu Go-Live: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      savingRoleSignoffKey = '';
      if (!destroyed) render();
    }
  }

  function getSelectedSandboxStaff() {
    const list = Array.isArray(sandboxStatus?.staffDevices) ? sandboxStatus.staffDevices : [];
    const found = list.find((s) => String(s.email || s.uid || '') === sandboxSelectedKey) || list[0] || null;
    if (found) return found;
    return {
      uid: String(actor.uid || '').trim(),
      email: String(actor.email || '').trim().toLowerCase(),
      staffId: String(actor.staffId || '').trim(),
      name: String(actor.name || actor.email || 'Founder').trim(),
      deviceCount: 0,
      platforms: []
    };
  }

  async function refreshPilotSandboxStatus({ silent = false } = {}) {
    if (!canUsePilotSandbox || sandboxStatusLoading) return;
    if (typeof ctx.client?.pilotSandboxStatus !== 'function') return;
    sandboxStatusLoading = true;
    if (!silent) render();
    try {
      const res = await ctx.client.pilotSandboxStatus();
      if (destroyed) return;
      if (res && res.ok) {
        sandboxStatus = res;
        const list = Array.isArray(res.staffDevices) ? res.staffDevices : [];
        if (list.length > 0 && !list.some((s) => String(s.email || s.uid || '') === sandboxSelectedKey)) {
          sandboxSelectedKey = String(list[0].email || list[0].uid || '');
        }
      }
    } catch (err) {
      if (!silent) {
        sandboxError = err?.message || 'Không tải được danh sách thiết bị Push.';
      }
    } finally {
      sandboxStatusLoading = false;
      if (!destroyed) render();
    }
  }

  async function executeSingleSandboxCase(caseKey) {
    const target = getSelectedSandboxStaff();
    const amountVal = Math.max(10000, Math.round(Number(sandboxAmountStr) || 5000000));
    const payload = {
      testCase: caseKey,
      targetUid: target.uid || '',
      targetEmail: target.email || '',
      targetStaffId: target.staffId || '',
      targetName: target.name || '',
      unnamedFallback: Boolean(sandboxUnnamedFallback),
      amount: amountVal,
      sendTestEmail: Boolean(sandboxSendEmail)
    };
    if (typeof ctx.client?.pilotSandboxRunCase === 'function') {
      return ctx.client.pilotSandboxRunCase(payload);
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-push', {
        method: 'POST',
        body: { action: 'pilot_sandbox_run_case', ...payload }
      });
    }
    throw new Error('PILOT_SANDBOX_CLIENT_UNAVAILABLE');
  }

  async function handleRunPilotSandboxCase(caseKey) {
    if (!canUsePilotSandbox || sandboxRunningCase || sandboxCleanupBusy) return;
    sandboxRunningCase = caseKey;
    sandboxError = '';
    sandboxMessage = '';
    render();
    try {
      const res = await executeSingleSandboxCase(caseKey);
      if (destroyed) return;
      const spec = PILOT_SANDBOX_CASES.find((c) => c.key === caseKey);
      sandboxResults = [
        { ...res, caseLabel: spec?.label || caseKey, executedAt: new Date().toISOString() },
        ...sandboxResults.filter((r) => r.testCase !== caseKey)
      ];
      sandboxMessage = `Đã chạy ca "${spec?.shortLabel || caseKey}" thành công trong môi trường Pilot cô lập.`;
      ctx.onToast?.(sandboxMessage, 'success');
      await refreshPilotSandboxStatus({ silent: true });
    } catch (err) {
      if (destroyed) return;
      sandboxError = err?.message || `Chạy ca ${caseKey} thất bại.`;
      ctx.onToast?.(sandboxError, 'error');
    } finally {
      sandboxRunningCase = '';
      if (!destroyed) render();
    }
  }

  async function handleRunAllPilotSandboxCases() {
    if (!canUsePilotSandbox || sandboxRunningCase || sandboxCleanupBusy) return;
    sandboxRunningCase = '__all__';
    sandboxError = '';
    sandboxMessage = '';
    const batchResults = [];
    render();
    try {
      for (const spec of PILOT_SANDBOX_CASES) {
        if (destroyed) return;
        const res = await executeSingleSandboxCase(spec.key);
        batchResults.push({ ...res, caseLabel: spec.label, executedAt: new Date().toISOString() });
      }
      if (destroyed) return;
      sandboxResults = batchResults;
      sandboxMessage = `Đã chạy trọn bộ ${batchResults.length}/6 ca TEST trong Pilot cô lập (0 giao dịch thật, 0 email khách thật).`;
      ctx.onToast?.(sandboxMessage, 'success');
      await refreshPilotSandboxStatus({ silent: true });
    } catch (err) {
      if (destroyed) return;
      if (batchResults.length > 0) sandboxResults = batchResults;
      sandboxError = err?.message || 'Chạy trọn bộ 6 ca TEST thất bại giữa chừng.';
      ctx.onToast?.(sandboxError, 'error');
    } finally {
      sandboxRunningCase = '';
      if (!destroyed) render();
    }
  }

  async function handlePilotSandboxCleanup() {
    if (!canUsePilotSandbox || sandboxRunningCase || sandboxCleanupBusy) return;
    sandboxCleanupBusy = true;
    sandboxError = '';
    sandboxMessage = '';
    render();
    try {
      let res;
      if (typeof ctx.client?.pilotSandboxCleanup === 'function') {
        res = await ctx.client.pilotSandboxCleanup();
      } else if (typeof ctx.client?._request === 'function') {
        res = await ctx.client._request('/api/ops-push', {
          method: 'POST',
          body: { action: 'pilot_sandbox_cleanup' }
        });
      } else {
        throw new Error('PILOT_SANDBOX_CLIENT_UNAVAILABLE');
      }
      if (destroyed) return;
      sandboxResults = [];
      const totalDel = Number(res?.totalDeleted || 0);
      sandboxMessage = `Đã dọn sạch ${totalDel} bản ghi TEST trong Pilot (0 chạm bất kỳ bản ghi Live nào).`;
      ctx.onToast?.(sandboxMessage, 'success');
      await refreshPilotSandboxStatus({ silent: true });
    } catch (err) {
      if (destroyed) return;
      sandboxError = err?.message || 'Dọn dữ liệu TEST Pilot thất bại.';
      ctx.onToast?.(sandboxError, 'error');
    } finally {
      sandboxCleanupBusy = false;
      if (!destroyed) render();
    }
  }

  async function handleSaveCompanyBrandLogo({ reset = false } = {}) {
    if (!canManageBrandLogo || savingBrandLogo) return;
    savingBrandLogo = true;
    brandLogoError = '';
    brandLogoMessage = '';
    render();
    try {
      const nextUrl = reset ? '' : String(draftBrandLogoUrl || '').trim();
      let res;
      if (typeof ctx.client?.saveCompanyBrandLogo === 'function') {
        res = await ctx.client.saveCompanyBrandLogo({ logoDataUrl: nextUrl, reset: Boolean(reset) });
      } else {
        res = await callOpsConfigAction('save_company_brand_logo', { logoDataUrl: nextUrl, reset: Boolean(reset) });
      }
      const persistedUrl = String(res?.companyBrandLogoDataUrl ?? res?.companyBrandLogo?.logoDataUrl ?? nextUrl);
      savedBrandLogoUrl = persistedUrl;
      draftBrandLogoUrl = persistedUrl;
      savedBrandLogoUpdatedAt = String(res?.companyBrandLogo?.updatedAt || new Date().toISOString());
      savedBrandLogoUpdatedBy = String(res?.companyBrandLogo?.updatedBy || actor.email || '');
      brandLogoDirty = false;
      brandLogoMessage = reset
        ? 'Đã khôi phục Logo Times Travel mặc định cho báo giá gửi khách.'
        : 'Đã lưu Logo Times Travel mới và đồng bộ ra Xem trước, PDF và Link báo giá.';
      try {
        if (globalThis.window) globalThis.window.__ttCompanyBrandLogoDataUrl = persistedUrl;
      } catch (_) {}
      ctx.onToast?.(brandLogoMessage, 'success');
      savingBrandLogo = false;
      await loadAll({ preserveForm: true });
    } catch (err) {
      savingBrandLogo = false;
      brandLogoError = err?.message || 'Không thể lưu Logo Times Travel.';
      ctx.onToast?.(brandLogoError, 'error');
      render();
    }
  }

  async function handleToggleBatch4SafetySwitch(field, nextValue) {
    if (!canToggleKillSwitches || savingBatch4Switch) return;
    savingBatch4Switch = true;
    render();
    try {
      const res = await callOpsConfigAction('set_batch4_safety_switches', { [field]: Boolean(nextValue) });
      if (res?.ok) {
        goLiveRes = {
          ...(goLiveRes || {}),
          quyOmMailWatcherEnabled: res.quyOmMailWatcherEnabled === true,
          mbAutoReceiptLiveEnabled: res.mbAutoReceiptLiveEnabled === true,
          batch4SafetySwitches: res.batch4SafetySwitches || {
            quyOmMailWatcherEnabled: res.quyOmMailWatcherEnabled === true,
            mbAutoReceiptLiveEnabled: res.mbAutoReceiptLiveEnabled === true
          }
        };
      }
      const label = field === 'quyOmMailWatcherEnabled' ? 'Quét mail Quỹ Ôm' : 'Ghi thu tự động MB VietQR';
      ctx.onToast?.(`Đã ${nextValue ? 'BẬT' : 'TẮT'} công tắc "${label}".`, 'success');
      savingBatch4Switch = false;
      await loadAll({ preserveForm: true });
    } catch (err) {
      savingBatch4Switch = false;
      ctx.onToast?.(`Không thể cập nhật công tắc an toàn: ${err?.message || 'Lỗi máy chủ'}`, 'error');
      render();
    }
  }

  async function handleCleanupDryRun() {
    if (!canToggleKillSwitches || cleanupDryRunBusy) return;
    cleanupDryRunBusy = true;
    render();
    try {
      const res = await callOpsConfigAction('inventory_test_data_dry_run', {});
      cleanupDryRunResult = res || null;
      ctx.onToast?.(
        `Đã kiểm kê Dry-Run: ${Number(res?.deletableCount) || 0} bản ghi TEST (bảo vệ ${Number(res?.realDataProtectedCount) || 0} dữ liệu thật, ${Number(res?.commitVoucherProtectedCount) || 0} quỹ Commit/Voucher).`,
        'success'
      );
    } catch (err) {
      ctx.onToast?.(`Kiểm kê Dry-Run thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      cleanupDryRunBusy = false;
      if (!destroyed) render();
    }
  }

  async function handleCleanupBackupSha256() {
    if (!canToggleKillSwitches || cleanupBackupBusy) return;
    cleanupBackupBusy = true;
    render();
    try {
      const res = await callOpsConfigAction('backup_test_data_sha256', {});
      cleanupBackupResult = res || null;
      cleanupExecResult = null;
      ctx.onToast?.(
        `Đã sao lưu snapshot ${res?.backupId || ''} (${Number(res?.recordCount) || 0} bản ghi TEST) kèm checksum SHA-256.`,
        'success'
      );
    } catch (err) {
      ctx.onToast?.(`Sao lưu SHA-256 thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      cleanupBackupBusy = false;
      if (!destroyed) render();
    }
  }

  async function handleCleanupExecute() {
    if (!canToggleKillSwitches || cleanupExecBusy) return;
    const backupId = String(cleanupBackupResult?.backupId || '').trim();
    const backupSha256 = String(cleanupBackupResult?.backupSha256 || '').trim();
    const confirmPhrase = String(cleanupConfirmPhrase || '').trim();
    if (!backupId || !/^[a-f0-9]{64}$/i.test(backupSha256)) {
      ctx.onToast?.('Vui lòng hoàn tất Bước 2 (Sao lưu snapshot SHA-256) trước khi dọn dữ liệu TEST.', 'error');
      return;
    }
    if (confirmPhrase !== 'XOA DU LIEU TEST') {
      ctx.onToast?.('Vui lòng nhập chính xác cụm từ xác nhận: XOA DU LIEU TEST', 'error');
      return;
    }
    cleanupExecBusy = true;
    render();
    try {
      const res = await callOpsConfigAction('execute_test_data_cleanup', {
        backupId,
        backupSha256,
        confirmPhrase
      });
      cleanupExecResult = res || null;
      cleanupConfirmPhrase = '';
      ctx.onToast?.(
        `Đã dọn sạch ${Number(res?.deletedCount) || 0} bản ghi TEST (còn lại ${Number(res?.remainingTestRecords) || 0}). Dữ liệu thật, Quỹ Commit/Voucher và mẫu cấu hình còn nguyên 100%.`,
        'success'
      );
    } catch (err) {
      ctx.onToast?.(`Dọn dữ liệu TEST thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
    } finally {
      cleanupExecBusy = false;
      if (!destroyed) render();
    }
  }

  async function handleBackfillCustomerDisplayCodes() {
    if (!canSeeTechTools || backfillCodesBusy) return;
    backfillCodesBusy = true;
    backfillCodesError = '';
    render();
    try {
      let res = null;
      if (typeof ctx.client?.backfillDisplayCodes === 'function') {
        res = await ctx.client.backfillDisplayCodes({ chunkSize: 100 });
      } else if (typeof ctx.client?._request === 'function') {
        res = await ctx.client._request('/api/ops-customers', {
          method: 'POST',
          body: { action: 'backfill_display_codes', chunkSize: 100 }
        });
      } else {
        throw new Error('BACKFILL_DISPLAY_CODES_CLIENT_UNAVAILABLE');
      }
      if (destroyed) return;
      backfillCodesResult = res || {};
      const msg = `Chuẩn hóa mã hoàn tất: +${Number(res?.updatedCustomers) || 0} mã KH, +${Number(res?.updatedCtvs) || 0} mã CTV${res?.hasMore ? ' (còn dữ liệu, bấm chạy tiếp).' : '.'}`;
      ctx.onToast?.(msg, 'success');
    } catch (err) {
      if (destroyed) return;
      backfillCodesError = err?.message || 'Lỗi máy chủ khi chuẩn hóa mã KH/CTV.';
      ctx.onToast?.(`Chuẩn hóa mã thất bại: ${backfillCodesError}`, 'error');
    } finally {
      backfillCodesBusy = false;
      if (!destroyed) render();
    }
  }

  async function handleSimulateCommission2027() {
    if (!canSeeTechTools || sim2027Busy) return;
    sim2027Busy = true;
    sim2027Error = '';
    render();
    try {
      let res = null;
      if (typeof ctx.client?.simulateCommission2027 === 'function') {
        res = await ctx.client.simulateCommission2027({ dataEnv: 'pilot', mode: 'simulation' });
      } else if (typeof ctx.client?._request === 'function') {
        res = await ctx.client._request('/api/ops-commissions', {
          method: 'POST',
          body: { action: 'simulate_commission_2027', dataEnv: 'pilot', mode: 'simulation' }
        });
      } else {
        throw new Error('SIMULATE_COMMISSION_2027_CLIENT_UNAVAILABLE');
      }
      if (destroyed) return;
      sim2027Result = res || {};
      const rowCount = Array.isArray(res?.rows) ? res.rows.length : (Number(res?.summary?.staffRowsCount) || 0);
      ctx.onToast?.(`Đã chạy mô phỏng Hoa hồng 2027 (Pilot — 7 bước Mục I): ${rowCount} dòng đối soát.`, 'success');
    } catch (err) {
      if (destroyed) return;
      sim2027Error = err?.message || 'Lỗi máy chủ khi chạy mô phỏng Hoa hồng 2027.';
      ctx.onToast?.(`Mô phỏng Hoa hồng 2027 thất bại: ${sim2027Error}`, 'error');
    } finally {
      sim2027Busy = false;
      if (!destroyed) render();
    }
  }

  async function handleSaveCounter(prefix, startNumVal, lockChecked) {
    if (!canEdit || busyCounterPrefix) return;
    const startNumber = Math.floor(Number(startNumVal));
    if (!Number.isFinite(startNumber) || startNumber < 1) {
      ctx.onToast?.(`Số bắt đầu của ${prefix} phải là số nguyên >= 1.`, 'error');
      return;
    }
    busyCounterPrefix = prefix;
    render();
    try {
      await ctx.client.updateCounterSeed({
        prefix,
        startNumber,
        lockByAccountant: Boolean(lockChecked)
      });
      ctx.onToast?.(`Đã cập nhật bộ đếm ${prefix} (bắt đầu từ ${startNumber}${lockChecked ? ', đã khóa' : ''}).`, 'success');
      busyCounterPrefix = '';
      await loadAll({ preserveForm: true });
    } catch (err) {
      busyCounterPrefix = '';
      ctx.onToast?.(`Không thể lưu bộ đếm ${prefix}: ${err?.message || 'Lỗi máy chủ'}`, 'error');
      render();
    }
  }

  async function handleSaveFinanceConfig() {
    if (!canEdit || savingConfig || !formState) return;
    const vatPctNum = formState.vatRatePct.trim() === '' ? 0 : Number(formState.vatRatePct);
    if (!Number.isFinite(vatPctNum) || vatPctNum < 0 || vatPctNum > 30) {
      ctx.onToast?.('Thuế suất VAT phải nằm trong khoảng 0% đến 30%.', 'error');
      return;
    }
    let salesRate = null;
    let retainRate = null;
    if (formState.salesCommissionRatePct.trim() !== '') {
      salesRate = Number(formState.salesCommissionRatePct);
      if (!Number.isFinite(salesRate) || salesRate < 0 || salesRate > 100) {
        ctx.onToast?.('Tỷ lệ hoa hồng Sales phải nằm trong khoảng 0% đến 100%.', 'error');
        return;
      }
      retainRate = formState.companyRetainPct.trim() !== ''
        ? Number(formState.companyRetainPct)
        : Math.max(0, 100 - salesRate);
    }
    if (formState.commissionRuleConfigured && salesRate === null) {
      ctx.onToast?.('Khi đánh dấu đã chốt công thức Hoa hồng, vui lòng nhập tỷ lệ hoa hồng Sales (%).', 'error');
      return;
    }

    const cleanBanks = formState.bankAccounts
      .map((b, idx) => ({
        id: b.id || `bank_${idx + 1}`,
        bankName: String(b.bankName || '').trim(),
        accountNumber: String(b.accountNo || '').trim(),
        accountNo: String(b.accountNo || '').trim(),
        accountHolder: String(b.accountName || '').trim(),
        accountName: String(b.accountName || '').trim(),
        type: b.type === 'cash' ? 'cash' : 'bank'
      }))
      .filter((b) => b.bankName || b.accountNo);

    const payload = {
      voucherPrefixPt: String(formState.voucherPrefixPt || 'PT').trim().toUpperCase() || 'PT',
      voucherPrefixPc: String(formState.voucherPrefixPc || 'PC').trim().toUpperCase() || 'PC',
      voucherTemplateApproved: Boolean(formState.voucherTemplateApproved),
      bankAccounts: cleanBanks,
      vatRuleConfigured: Boolean(formState.vatRuleConfigured),
      vatMethod: formState.vatMethod || 'margin_included',
      vatRate: Math.round((vatPctNum / 100) * 10000) / 10000,
      lockApproverEmails: normalizeEmailList(formState.lockApproverEmailsText),
      commissionRuleConfigured: Boolean(formState.commissionRuleConfigured),
      salesCommissionRatePct: salesRate,
      companyRetainPct: retainRate,
      expenseCategories: parseLinesOrComma(formState.expenseCategoriesText),
      mstLookupUrl: String(formState.mstLookupUrl || '').trim()
    };

    const notificationThresholds = normalizeThresholdInputs({
      unassignedRequestMinutes: formState.unassignedRequestMinutes,
      voucherExpiryDays: formState.voucherExpiryDays,
      depositReminderHours: formState.depositReminderHours
    });

    savingConfig = true;
    render();
    try {
      await ctx.client.saveFinanceLiveConfig(payload, { notificationThresholds });
      ctx.onToast?.('Đã lưu cấu hình Tài chính Live (OPS_FINANCE_LIVE_CONFIG) và kiểm tra lại 7 cổng Go-Live.', 'success');
      savingConfig = false;
      await loadAll({ preserveForm: false });
    } catch (err) {
      savingConfig = false;
      ctx.onToast?.(`Lưu cấu hình thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
      render();
    }
  }

  async function handleSaveNotificationThresholds() {
    if (!canEdit || savingThresholds || !formState) return;
    const minVal = Math.floor(Number(formState.unassignedRequestMinutes));
    const dayVal = Math.floor(Number(formState.voucherExpiryDays));
    const hrVal = Math.floor(Number(formState.depositReminderHours));
    if (!Number.isFinite(minVal) || minVal < 5 || minVal > 1440) {
      ctx.onToast?.('Ngưỡng yêu cầu CTV chưa nhận báo Quản lý phải từ 5 đến 1440 phút.', 'error');
      return;
    }
    if (!Number.isFinite(dayVal) || dayVal < 1 || dayVal > 60) {
      ctx.onToast?.('Ngưỡng nhắc CTV trước hạn Voucher phải từ 1 đến 60 ngày.', 'error');
      return;
    }
    if (!Number.isFinite(hrVal) || hrVal < 1 || hrVal > 168) {
      ctx.onToast?.('Ngưỡng nhắc Kế toán thanh toán trước hạn cọc/TT phải từ 1 đến 168 giờ.', 'error');
      return;
    }
    const notificationThresholds = {
      unassignedRequestMinutes: minVal,
      voucherExpiryDays: dayVal,
      depositReminderHours: hrVal
    };
    savingThresholds = true;
    render();
    try {
      if (typeof ctx.client?.saveSystemConfig === 'function') {
        await ctx.client.saveSystemConfig({ notificationThresholds });
      } else if (typeof ctx.client?._request === 'function') {
        await ctx.client._request('/api/ops-config', {
          method: 'POST',
          body: { action: 'save_system_config', notificationThresholds }
        });
      } else {
        throw new Error('SAVE_SYSTEM_CONFIG_UNAVAILABLE');
      }
      ctx.onToast?.('Đã lưu 3 ngưỡng chuông thông báo hệ thống.', 'success');
      savingThresholds = false;
      await loadAll({ preserveForm: false });
    } catch (err) {
      savingThresholds = false;
      ctx.onToast?.(`Lưu ngưỡng thông báo thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
      render();
    }
  }

  function openPromoteConfirmModal(evalResult, suppliersCount) {
    closeModal();
    const mountTarget = ctx.rootEl || hostEl;
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-modal-backdrop';
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });

    const modal = doc.createElement('div');
    modal.className = 'ops-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Xác nhận chuyển sang Chạy Thật Go-Live');

    const head = doc.createElement('div');
    head.className = 'ops-modal-head';
    const title = doc.createElement('h3');
    title.className = 'ops-modal-title';
    title.textContent = 'Xác nhận Chuyển sang Chạy Thật (Go-Live)';
    const xBtn = doc.createElement('button');
    xBtn.type = 'button';
    xBtn.className = 'ops-modal-close';
    xBtn.textContent = '×';
    xBtn.addEventListener('click', closeModal);
    head.append(title, xBtn);

    const summary = doc.createElement('div');
    summary.className = 'ops-alert ops-alert-blue';
    summary.textContent = `Đã đạt ${evalResult.passedCount}/${evalResult.totalGates} cổng Go-Live. Hệ thống sẽ chuyển activeDataEnv từ pilot sang live, khóa counterMode = live_locked và bảo toàn nguyên vẹn 100% ${suppliersCount || 328} Nhà cung cấp cùng email đã xác minh.`;

    const modeNote = doc.createElement('p');
    modeNote.className = 'ops-help';
    modeNote.textContent = allowPreviewOnlyOnGoLive
      ? 'Chế độ Email khi Go-Live: Giữ nguyên Xem trước (preview_only) cho tới khi hoàn tất OAuth @timestravel.vn.'
      : 'Chế độ Email khi Go-Live: Sử dụng kết nối OAuth @timestravel.vn đã kích hoạt.';

    const actions = doc.createElement('div');
    actions.className = 'ops-fin-modal-actions';
    const cancelBtn = doc.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ops-btn ops-btn-neutral';
    cancelBtn.textContent = 'Hủy';
    cancelBtn.addEventListener('click', closeModal);

    const goBtn = doc.createElement('button');
    goBtn.type = 'button';
    goBtn.className = 'ops-btn ops-btn-primary';
    goBtn.textContent = 'Xác nhận Chạy Thật (Go-Live)';
    goBtn.addEventListener('click', async () => {
      goBtn.disabled = true;
      cancelBtn.disabled = true;
      promoting = true;
      goBtn.textContent = 'Đang chuyển sang Live...';
      try {
        await ctx.client.promotePilotToLive({
          allowPreviewOnlyOnGoLive,
          confirmPreserveSuppliers: true
        });
        closeModal();
        promoting = false;
        ctx.onToast?.('Chuyển sang Chạy Thật (Go-Live) thành công. Đã bảo toàn 100% danh mục NCC.', 'success');
        await loadAll({ preserveForm: false });
      } catch (err) {
        promoting = false;
        goBtn.disabled = false;
        cancelBtn.disabled = false;
        goBtn.textContent = 'Xác nhận Chạy Thật (Go-Live)';
        ctx.onToast?.(`Chưa thể Go-Live: ${err?.message || 'Còn cổng chưa đạt'}`, 'error');
      }
    });

    actions.append(cancelBtn, goBtn);
    modal.append(head, summary, modeNote, actions);
    backdrop.appendChild(modal);
    mountTarget.appendChild(backdrop);
    activeModalBackdrop = backdrop;
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';

    const cfg = ctx.bootstrap?.config || goLiveRes?.config || {};
    const activeEnv = String(cfg.activeDataEnv || goLiveRes?.activeDataEnv || 'pilot').toLowerCase();
    const isLive = activeEnv === 'live';

    const evalResult = goLiveRes?.evaluation || goLiveRes?.gateResult || goLiveRes || {};
    const gates = Array.isArray(evalResult.gates) ? evalResult.gates : [];
    const totalGates = Number(evalResult.totalGates) || gates.length || 7;
    const passedCount = Number(evalResult.passedCount) || gates.filter((g) => g.passed === true).length;
    const allPassed = evalResult.allPassed === true || (gates.length > 0 && passedCount >= totalGates);

    const metrics = goLiveRes?.metrics || goLiveRes?.stats || goLiveRes || {};
    const suppliersCount = Number(metrics.suppliersCount) || 0;
    const verifiedEmailsCount = Number(metrics.verifiedSupplierEmailsCount) || 0;
    const activeMailboxesCount = Number(metrics.activeCompanyMailboxesCount) || 0;
    const hasOauthMasterKey = Boolean(metrics.hasOauthMasterKey ?? cfg.hasOauthMasterKey);
    const counterMap = extractCounterMap(goLiveRes);

    // Header
    const header = doc.createElement('div');
    header.className = 'ops-fin-page-head';
    const hLeft = doc.createElement('div');
    const eyebrow = doc.createElement('p');
    eyebrow.className = 'ops-eyebrow';
    eyebrow.textContent = 'CÀI ĐẶT & GO-LIVE 7 CỔNG';
    const h1 = doc.createElement('h1');
    h1.className = 'ops-page-title';
    h1.textContent = 'Cấu hình Tài chính & Chuyển sang Chạy Thật';
    const sub = doc.createElement('p');
    sub.className = 'ops-page-sub';
    sub.textContent = 'Quản lý cấu hình động OPS_FINANCE_LIVE_CONFIG, khóa bộ đếm đầu kỳ và thẩm định 7 cổng Go-Live trước khi rời chế độ Pilot.';
    hLeft.append(eyebrow, h1, sub);

    const hRight = doc.createElement('div');
    hRight.className = 'ops-fin-head-actions';
    const envBadge = doc.createElement('span');
    envBadge.className = `ops-fin-badge ${isLive ? 'is-green' : 'is-amber'}`;
    envBadge.setAttribute('data-env-badge', activeEnv);
    envBadge.textContent = isLive ? 'ĐANG CHẠY THẬT (LIVE)' : 'CHẾ ĐỘ THỬ NGHIỆM (PILOT)';
    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
    refreshBtn.textContent = 'Kiểm tra lại 7 cổng';
    refreshBtn.addEventListener('click', () => loadAll({ preserveForm: true }));
    hRight.append(envBadge, refreshBtn);
    header.append(hLeft, hRight);
    root.appendChild(header);

    if (!canEdit) {
      const ro = doc.createElement('div');
      ro.className = 'ops-alert ops-alert-blue';
      ro.setAttribute('data-readonly-settings', 'true');
      ro.textContent = isPersonaReadOnly
        ? 'Đang bật chế độ Xem thử vai (Persona) — chỉ xem, toàn bộ thao tác lưu cấu hình, khóa bộ đếm và Go-Live đã được ẩn.'
        : 'Bạn đang xem ở chế độ chỉ đọc. Chỉ Kế toán hoặc Quản trị hệ thống mới có quyền lưu cấu hình, khóa bộ đếm và kích hoạt Go-Live.';
      root.appendChild(ro);
    }

    // ==================== SECTION 0A: COMPANY BRAND LOGO (TIMES TRAVEL — FOUNDER/ADMIN ONLY) ====================
    const brandSec = doc.createElement('section');
    brandSec.className = 'ops-card ops-gl-section';
    brandSec.setAttribute('data-section', 'company-brand-logo');

    const brandHead = doc.createElement('div');
    brandHead.className = 'ops-gl-sec-head';
    const brandTitleWrap = doc.createElement('div');
    const brandTitle = doc.createElement('h2');
    brandTitle.className = 'ops-section-title';
    brandTitle.textContent = 'Logo thương hiệu Times Travel (Báo giá gửi khách)';
    const brandSub = doc.createElement('p');
    brandSub.className = 'ops-help';
    brandSub.textContent = canManageBrandLogo
      ? 'Chọn ảnh PNG, SVG hoặc WebP (tự nén <= 400px & <= 200KB). Logo lưu tại đây sẽ tự động đồng bộ ra Xem trước, file PDF A4 và link /q/<token> khi dùng thương hiệu mặc định Times Travel.'
      : 'Chỉ Founder / Admin mới có quyền cập nhật hoặc khôi phục Logo Times Travel. Dưới đây là bản xem trước logo hiện hành.';
    brandTitleWrap.append(brandTitle, brandSub);

    const brandBadge = doc.createElement('span');
    brandBadge.className = `ops-fin-badge ${savedBrandLogoUrl ? 'is-green' : 'is-amber'}`;
    brandBadge.setAttribute('data-company-brand-logo-status', savedBrandLogoUrl ? 'custom' : 'default');
    brandBadge.textContent = savedBrandLogoUrl ? 'ĐANG DÙNG LOGO TÙY CHỈNH' : 'MẶC ĐỊNH (TIMES TRAVEL)';
    brandHead.append(brandTitleWrap, brandBadge);

    const brandPreviewWrap = doc.createElement('div');
    brandPreviewWrap.setAttribute('data-company-brand-logo-preview', '1');
    brandPreviewWrap.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:16px 20px;margin:12px 0;background:#FFFFFF;border:1px solid #D4E1DB;border-radius:10px;';

    const brandPreviewLeft = doc.createElement('div');
    brandPreviewLeft.style.cssText = 'display:flex;align-items:center;gap:12px;min-height:46px;';
    const activePreviewLogo = draftBrandLogoUrl || savedBrandLogoUrl;
    if (activePreviewLogo) {
      const logoImg = doc.createElement('img');
      logoImg.src = activePreviewLogo;
      logoImg.alt = 'Logo Times Travel xem trước';
      logoImg.setAttribute('data-company-brand-logo-img', '1');
      logoImg.style.cssText = 'display:block;max-height:48px;max-width:200px;width:auto;height:auto;object-fit:contain;';
      brandPreviewLeft.appendChild(logoImg);
    } else {
      const wordmark = doc.createElement('span');
      wordmark.setAttribute('data-company-brand-logo-wordmark', '1');
      wordmark.style.cssText = 'font-size:20px;font-weight:800;letter-spacing:0.06em;color:#133C31;';
      wordmark.textContent = 'TIMES TRAVEL';
      brandPreviewLeft.appendChild(wordmark);
    }

    const brandPreviewRight = doc.createElement('div');
    brandPreviewRight.style.cssText = 'text-align:right;font-size:12px;color:#556960;';
    const previewRightKind = doc.createElement('div');
    previewRightKind.style.cssText = 'font-weight:700;color:#133C31;letter-spacing:0.05em;';
    previewRightKind.textContent = 'BÁO GIÁ NGHỈ DƯỠNG';
    const previewRightHint = doc.createElement('div');
    previewRightHint.textContent = savedBrandLogoUpdatedAt
      ? `Cập nhật: ${formatDateTimeVi(savedBrandLogoUpdatedAt)}${savedBrandLogoUpdatedBy ? ` · ${savedBrandLogoUpdatedBy}` : ''}`
      : 'Xem trước trực tiếp trên nền trắng A4 (#FFFFFF)';
    brandPreviewRight.append(previewRightKind, previewRightHint);
    brandPreviewWrap.append(brandPreviewLeft, brandPreviewRight);

    brandSec.append(brandHead, brandPreviewWrap);

    if (canManageBrandLogo) {
      const brandControls = doc.createElement('div');
      brandControls.style.cssText = 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;';

      const fileLbl = doc.createElement('label');
      fileLbl.className = 'ops-btn ops-btn-outline ops-btn-sm';
      fileLbl.style.cursor = 'pointer';
      fileLbl.textContent = 'Chọn ảnh Logo (PNG / SVG / WebP)';
      const fileInp = doc.createElement('input');
      fileInp.type = 'file';
      fileInp.accept = 'image/png,image/svg+xml,image/webp,image/jpeg';
      fileInp.style.display = 'none';
      fileInp.disabled = savingBrandLogo;
      fileInp.setAttribute('data-field', 'company-brand-logo-file');
      fileInp.addEventListener('change', async () => {
        const file = fileInp.files?.[0];
        if (!file) return;
        brandLogoError = '';
        brandLogoMessage = '';
        try {
          draftBrandLogoUrl = await compressCompanyBrandLogoFile(file, doc);
          brandLogoDirty = true;
          brandLogoMessage = 'Đã tải ảnh xem trước. Bấm "Lưu Logo" để áp dụng cho toàn bộ báo giá.';
        } catch (err) {
          brandLogoError = err?.message || 'Logo không hợp lệ hoặc vượt quá 200KB.';
        }
        render();
      });
      fileLbl.appendChild(fileInp);

      const saveLogoBtn = doc.createElement('button');
      saveLogoBtn.type = 'button';
      saveLogoBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      saveLogoBtn.setAttribute('data-action', 'save-company-brand-logo');
      saveLogoBtn.disabled = savingBrandLogo || !draftBrandLogoUrl;
      saveLogoBtn.textContent = savingBrandLogo ? 'Đang lưu Logo...' : 'Lưu Logo';
      saveLogoBtn.addEventListener('click', () => handleSaveCompanyBrandLogo({ reset: false }));

      const resetLogoBtn = doc.createElement('button');
      resetLogoBtn.type = 'button';
      resetLogoBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      resetLogoBtn.setAttribute('data-action', 'reset-company-brand-logo');
      resetLogoBtn.disabled = savingBrandLogo || (!savedBrandLogoUrl && !draftBrandLogoUrl);
      resetLogoBtn.textContent = 'Khôi phục mặc định';
      resetLogoBtn.addEventListener('click', () => handleSaveCompanyBrandLogo({ reset: true }));

      brandControls.append(fileLbl, saveLogoBtn, resetLogoBtn);
      brandSec.appendChild(brandControls);
    }

    if (brandLogoError) {
      const errNote = doc.createElement('div');
      errNote.className = 'ops-alert ops-alert-red';
      errNote.style.marginTop = '10px';
      errNote.setAttribute('data-company-brand-logo-error', '1');
      errNote.textContent = brandLogoError;
      brandSec.appendChild(errNote);
    } else if (brandLogoMessage) {
      const okNote = doc.createElement('div');
      okNote.className = 'ops-alert ops-alert-blue';
      okNote.style.marginTop = '10px';
      okNote.setAttribute('data-company-brand-logo-message', '1');
      okNote.textContent = brandLogoMessage;
      brandSec.appendChild(okNote);
    }

    root.appendChild(brandSec);

    // ==================== SECTION 0B: ISOLATED PILOT SANDBOX TEST LAB (FOUNDER / ADMIN ONLY) ====================
    if (canUsePilotSandbox) {
      const sbSec = doc.createElement('section');
      sbSec.className = 'ops-card ops-gl-section';
      sbSec.setAttribute('data-section', 'pilot-sandbox-lab');
      sbSec.setAttribute('data-pilot-sandbox-lab', '1');

      const sbHead = doc.createElement('div');
      sbHead.className = 'ops-gl-sec-head';
      const sbTitleWrap = doc.createElement('div');
      const sbTitle = doc.createElement('h2');
      sbTitle.className = 'ops-section-title';
      sbTitle.textContent = 'Phòng thử nghiệm TEST cô lập (Pilot Sandbox)';
      const sbSub = doc.createElement('p');
      sbSub.className = 'ops-help';
      sbSub.textContent = 'Kiểm thử thực tế thông báo đẩy điện thoại (FCM), chuông web, email nội bộ, phiếu thu QR/CK, điểm QR (+1) và QR cũ bị thay thế -> PTC mà không cần tắt chế độ Live của toàn công ty.';
      sbTitleWrap.append(sbTitle, sbSub);

      const sbBadgeWrap = doc.createElement('div');
      sbBadgeWrap.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;';
      const sbEnvBadge = doc.createElement('span');
      sbEnvBadge.className = 'ops-fin-badge is-green';
      sbEnvBadge.textContent = 'GHI CÔ LẬP: PILOT';
      const sbDocTotal = Number(sandboxStatus?.sandboxDocCounts?.total || 0);
      const sbCountBadge = doc.createElement('span');
      sbCountBadge.className = `ops-fin-badge ${sbDocTotal > 0 ? 'is-amber' : 'is-green'}`;
      sbCountBadge.setAttribute('data-sandbox-doc-count', String(sbDocTotal));
      sbCountBadge.textContent = sbDocTotal > 0 ? `${sbDocTotal} bản ghi TEST Pilot` : '0 bản ghi rác TEST';
      const sbRefreshBtn = doc.createElement('button');
      sbRefreshBtn.type = 'button';
      sbRefreshBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      sbRefreshBtn.setAttribute('data-action', 'sandbox-refresh-status');
      sbRefreshBtn.disabled = sandboxStatusLoading || Boolean(sandboxRunningCase) || sandboxCleanupBusy;
      sbRefreshBtn.textContent = sandboxStatusLoading ? 'Đang tải...' : 'Làm mới thiết bị';
      sbRefreshBtn.addEventListener('click', () => refreshPilotSandboxStatus());
      sbBadgeWrap.append(sbEnvBadge, sbCountBadge, sbRefreshBtn);
      sbHead.append(sbTitleWrap, sbBadgeWrap);

      const sbGreenBanner = doc.createElement('div');
      sbGreenBanner.setAttribute('data-sandbox-safety-banner', '1');
      sbGreenBanner.style.cssText = 'padding:12px 14px;margin:12px 0;border-radius:8px;background:#ECFDF5;border:1px solid #10B981;color:#065F46;font-size:13px;font-weight:600;line-height:1.5;';
      sbGreenBanner.textContent = 'An toàn tuyệt đối: 0 giao dịch thật · 0 email khách thật · 100% dữ liệu cô lập trong Pilot · Dọn sạch 1 chạm.';

      const sbControlsGrid = doc.createElement('div');
      sbControlsGrid.className = 'ops-grid-2';
      sbControlsGrid.style.marginBottom = '12px';

      // Staff target dropdown
      const fTarget = doc.createElement('div');
      fTarget.className = 'ops-field';
      const lTarget = doc.createElement('label');
      lTarget.className = 'ops-label';
      lTarget.textContent = 'Sales / Tài khoản nhận thử nghiệm (ưu tiên tài khoản đã bật Push điện thoại)';
      const sTarget = doc.createElement('select');
      sTarget.className = 'ops-select';
      sTarget.setAttribute('data-field', 'sandbox-target-staff');
      sTarget.disabled = Boolean(sandboxRunningCase) || sandboxCleanupBusy;

      const staffList = Array.isArray(sandboxStatus?.staffDevices) && sandboxStatus.staffDevices.length > 0
        ? sandboxStatus.staffDevices
        : [{
            uid: String(actor.uid || ''),
            email: String(actor.email || ''),
            staffId: String(actor.staffId || ''),
            name: String(actor.name || actor.email || 'Founder'),
            deviceCount: 0,
            platforms: []
          }];

      for (const st of staffList) {
        const opt = doc.createElement('option');
        const keyVal = String(st.email || st.uid || '');
        opt.value = keyVal;
        const devCount = Number(st.deviceCount || 0);
        const platLabel = Array.isArray(st.platforms) && st.platforms.length ? ` · ${st.platforms.join('/')}` : '';
        const pushHint = devCount > 0
          ? `(${devCount} thiết bị Push${platLabel})`
          : '(Chưa bật Push — hãy mở Web trên điện thoại và bấm Bật thông báo đẩy)';
        const identityText = st.name && st.email && st.name !== st.email
          ? `${st.name} (${st.email})`
          : (st.email || st.name || st.uid);
        opt.textContent = `${identityText} ${pushHint}`;
        if (keyVal === sandboxSelectedKey) opt.selected = true;
        sTarget.appendChild(opt);
      }
      if (!sandboxSelectedKey && staffList.length > 0) {
        sandboxSelectedKey = String(staffList[0].email || staffList[0].uid || '');
      }
      sTarget.addEventListener('change', () => {
        sandboxSelectedKey = sTarget.value;
      });
      fTarget.append(lTarget, sTarget);

      // Amount input
      const fAmt = doc.createElement('div');
      fAmt.className = 'ops-field';
      const lAmt = doc.createElement('label');
      lAmt.className = 'ops-label';
      lAmt.textContent = 'Số tiền thử nghiệm cho ca Phiếu thu (VND)';
      const iAmt = doc.createElement('input');
      iAmt.type = 'number';
      iAmt.min = '10000';
      iAmt.step = '100000';
      iAmt.className = 'ops-input';
      iAmt.setAttribute('data-field', 'sandbox-amount');
      iAmt.value = sandboxAmountStr;
      iAmt.disabled = Boolean(sandboxRunningCase) || sandboxCleanupBusy;
      iAmt.addEventListener('input', () => {
        sandboxAmountStr = iAmt.value;
      });
      fAmt.append(lAmt, iAmt);
      sbControlsGrid.append(fTarget, fAmt);

      // Checkboxes
      const sbCheckRow = doc.createElement('div');
      sbCheckRow.style.cssText = 'display:flex;gap:18px;flex-wrap:wrap;margin-bottom:14px;';

      const emailChkLbl = doc.createElement('label');
      emailChkLbl.className = 'ops-gl-checkbox-row';
      const emailChk = doc.createElement('input');
      emailChk.type = 'checkbox';
      emailChk.checked = sandboxSendEmail;
      emailChk.disabled = Boolean(sandboxRunningCase) || sandboxCleanupBusy;
      emailChk.setAttribute('data-field', 'sandbox-send-email');
      emailChk.addEventListener('change', () => {
        sandboxSendEmail = emailChk.checked;
      });
      const emailChkTxt = doc.createElement('span');
      emailChkTxt.textContent = 'Gửi kèm email nội bộ [TEST] (chỉ gửi hộp thư nội bộ công ty)';
      emailChkLbl.append(emailChk, emailChkTxt);

      const unnamedChkLbl = doc.createElement('label');
      unnamedChkLbl.className = 'ops-gl-checkbox-row';
      const unnamedChk = doc.createElement('input');
      unnamedChk.type = 'checkbox';
      unnamedChk.checked = sandboxUnnamedFallback;
      unnamedChk.disabled = Boolean(sandboxRunningCase) || sandboxCleanupBusy;
      unnamedChk.setAttribute('data-field', 'sandbox-unnamed-fallback');
      unnamedChk.addEventListener('change', () => {
        sandboxUnnamedFallback = unnamedChk.checked;
      });
      const unnamedChkTxt = doc.createElement('span');
      unnamedChkTxt.textContent = 'Thử ca không xác định tên CTV';
      unnamedChkLbl.append(unnamedChk, unnamedChkTxt);

      sbCheckRow.append(emailChkLbl, unnamedChkLbl);

      // 6 Case Buttons Grid
      const sbCasesGrid = doc.createElement('div');
      sbCasesGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-bottom:14px;';
      sbCasesGrid.setAttribute('data-sandbox-cases-grid', '1');

      for (const spec of PILOT_SANDBOX_CASES) {
        const cBtn = doc.createElement('button');
        cBtn.type = 'button';
        cBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
        cBtn.setAttribute('data-action', `sandbox-run-${spec.key}`);
        cBtn.disabled = Boolean(sandboxRunningCase) || sandboxCleanupBusy;
        cBtn.textContent = sandboxRunningCase === spec.key ? `Đang chạy: ${spec.shortLabel}...` : spec.label;
        cBtn.addEventListener('click', () => handleRunPilotSandboxCase(spec.key));
        sbCasesGrid.appendChild(cBtn);
      }

      // Main Action Bar: Run All 6 + Cleanup 1-Click
      const sbActionBar = doc.createElement('div');
      sbActionBar.style.cssText = 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;';

      const runAllBtn = doc.createElement('button');
      runAllBtn.type = 'button';
      runAllBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      runAllBtn.setAttribute('data-action', 'sandbox-run-all-6');
      runAllBtn.disabled = Boolean(sandboxRunningCase) || sandboxCleanupBusy;
      runAllBtn.textContent = sandboxRunningCase === '__all__' ? 'Đang chạy trọn bộ 6 ca TEST...' : 'Chạy trọn bộ 6 ca TEST';
      runAllBtn.addEventListener('click', () => handleRunAllPilotSandboxCases());

      const cleanBtn = doc.createElement('button');
      cleanBtn.type = 'button';
      cleanBtn.className = 'ops-btn ops-btn-danger ops-btn-sm';
      cleanBtn.setAttribute('data-action', 'sandbox-cleanup');
      cleanBtn.disabled = Boolean(sandboxRunningCase) || sandboxCleanupBusy;
      cleanBtn.textContent = sandboxCleanupBusy ? 'Đang dọn dữ liệu TEST Pilot...' : 'Dọn sạch dữ liệu TEST Pilot';
      cleanBtn.addEventListener('click', () => handlePilotSandboxCleanup());

      sbActionBar.append(runAllBtn, cleanBtn);

      sbSec.append(sbHead, sbGreenBanner, sbControlsGrid, sbCheckRow, sbCasesGrid, sbActionBar);

      if (sandboxError) {
        const sbErrBox = doc.createElement('div');
        sbErrBox.className = 'ops-alert ops-alert-red';
        sbErrBox.style.marginBottom = '10px';
        sbErrBox.setAttribute('data-sandbox-error', '1');
        sbErrBox.textContent = sandboxError;
        sbSec.appendChild(sbErrBox);
      } else if (sandboxMessage) {
        const sbMsgBox = doc.createElement('div');
        sbMsgBox.className = 'ops-alert ops-alert-blue';
        sbMsgBox.style.marginBottom = '10px';
        sbMsgBox.setAttribute('data-sandbox-message', '1');
        sbMsgBox.textContent = sandboxMessage;
        sbSec.appendChild(sbMsgBox);
      }

      // Evidence Results Table
      if (sandboxResults.length > 0) {
        const tblWrap = doc.createElement('div');
        tblWrap.className = 'ops-table-wrap';
        const tbl = doc.createElement('table');
        tbl.className = 'ops-table';
        tbl.style.width = '100%';
        tbl.setAttribute('data-sandbox-results-table', '1');

        const thead = doc.createElement('thead');
        const htr = doc.createElement('tr');
        for (const hCol of [
          'Ca kiểm thử',
          'Tiêu đề & Nội dung Push',
          'Email / Chuông / Đẩy ĐT',
          'Phiếu thu / Điểm QR / Đối soát'
        ]) {
          const th = doc.createElement('th');
          th.textContent = hCol;
          htr.appendChild(th);
        }
        thead.appendChild(htr);
        tbl.appendChild(thead);

        const tbody = doc.createElement('tbody');
        for (const r of sandboxResults) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-sandbox-result-row', String(r.testCase || ''));

          const tdCase = doc.createElement('td');
          const strongC = doc.createElement('strong');
          strongC.textContent = r.caseLabel || r.testCase || '—';
          const envSub = doc.createElement('div');
          envSub.className = 'ops-help';
          envSub.textContent = `dataEnv: ${r.dataEnv || 'pilot'} · ${r.target?.email || r.target?.uid || ''}`;
          tdCase.append(strongC, envSub);

          const tdCopy = doc.createElement('td');
          const copyTitle = doc.createElement('div');
          copyTitle.style.fontWeight = '600';
          copyTitle.textContent = r.pushCopy?.title || '—';
          const copyBody = doc.createElement('div');
          copyBody.className = 'ops-help';
          copyBody.textContent = r.pushCopy?.body || '—';
          const privLine = doc.createElement('div');
          privLine.className = 'ops-help';
          privLine.textContent = r.privacyCheck?.ok === false
            ? 'Cảnh báo: Phát hiện dữ liệu nhạy cảm'
            : 'Bảo mật Push: 0 SĐT · 0 NET · 0 lợi nhuận · 0 số dư';
          tdCopy.append(copyTitle, copyBody, privLine);

          const tdChan = doc.createElement('td');
          const emailSt = r.emailResult?.sent
            ? `Email: Đã gửi (${r.emailResult.to || ''})`
            : `Email: ${r.emailResult?.status || 'Không áp dụng'}`;
          const bellSt = r.bellResult?.written || r.bellResult?.ok
            ? 'Chuông: Đã ghi Pilot'
            : `Chuông: ${r.bellResult?.reason || r.bellResult?.status || 'Bỏ qua'}`;
          const pushSent = Number(r.webPushResult?.sentCount || 0);
          const pushSt = pushSent > 0
            ? `Đẩy ĐT: Đã bắn ${pushSent} thiết bị`
            : `Đẩy ĐT: 0 (${r.webPushResult?.reason || r.webPushResult?.status || 'Chưa có thiết bị'})`;
          tdChan.textContent = `${emailSt} | ${bellSt} | ${pushSt}`;

          const tdFin = doc.createElement('td');
          const finParts = [];
          if (r.voucherNo) finParts.push(`${r.voucherType || 'PT'}: ${r.voucherNo}`);
          if (r.amountVnd) finParts.push(formatVndVi(r.amountVnd));
          if (r.testCase === 'receipt_qr_verified') {
            finParts.push(r.qrPointIdempotent
              ? 'Điểm QR: +0 (đã cộng trước đó · tối đa 1/đơn)'
              : `Điểm QR: +${Number(r.qrPointDelta || 0)}`);
          } else if (r.testCase === 'receipt_bank_reconciled') {
            finParts.push('Điểm QR: 0 (CK đã đối soát)');
          } else if (r.testCase === 'replaced_qr_late_payment') {
            finParts.push(`Định tuyến: ${r.route || 'PTC'} (${r.reasonCode || ''}) · QR cũ: ${r.legacyBillId || ''}`);
          } else {
            finParts.push(`Hồ sơ: ${r.shortCode || r.requestId || '—'}`);
          }
          tdFin.textContent = finParts.join(' · ');

          tr.append(tdCase, tdCopy, tdChan, tdFin);
          tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        tblWrap.appendChild(tbl);
        sbSec.appendChild(tblWrap);
      }

      root.appendChild(sbSec);
    }

    // ==================== SECTION 0: FOUNDER EMERGENCY KILL-SWITCHES ====================
    const ks = goLiveRes?.killSwitches || cfg?.killSwitches || {
      killSwitchFinanceWrite: Boolean(cfg.killSwitchFinanceWrite),
      killSwitchRealEmailSend: Boolean(cfg.killSwitchRealEmailSend),
      killSwitchReason: String(cfg.killSwitchReason || ''),
      killSwitchUpdatedAt: String(cfg.killSwitchUpdatedAt || ''),
      killSwitchUpdatedBy: String(cfg.killSwitchUpdatedBy || '')
    };

    const ksSec = doc.createElement('section');
    ksSec.className = 'ops-card ops-gl-section';
    ksSec.setAttribute('data-section', 'founder-kill-switches');

    const ksHead = doc.createElement('div');
    ksHead.className = 'ops-gl-sec-head';
    const ksTitleWrap = doc.createElement('div');
    const ksTitle = doc.createElement('h2');
    ksTitle.className = 'ops-section-title';
    ksTitle.textContent = 'Phanh khẩn cấp Founder (Kill-Switch)';
    const ksSub = doc.createElement('p');
    ksSub.className = 'ops-help';
    ksSub.textContent = canToggleKillSwitches
      ? 'Duy nhất Founder / SuperAdmin được bật hoặc tắt 2 phanh độc lập dưới đây. Khi bật phanh, hệ thống vẫn cho phép xem dữ liệu, xem trước và lưu nháp.'
      : 'Chỉ Founder / SuperAdmin mới có quyền bật hoặc tắt phanh khẩn cấp. Bạn đang xem trạng thái hiện hành.';
    ksTitleWrap.append(ksTitle, ksSub);
    ksHead.appendChild(ksTitleWrap);

    const ksReasonRow = doc.createElement('div');
    ksReasonRow.className = 'ops-gl-field-row';
    ksReasonRow.style.marginBottom = '12px';
    const ksReasonLbl = doc.createElement('label');
    ksReasonLbl.className = 'ops-label';
    ksReasonLbl.textContent = 'Lý do bật/tắt phanh (tùy chọn)';
    const ksReasonInp = doc.createElement('input');
    ksReasonInp.type = 'text';
    ksReasonInp.className = 'ops-input';
    ksReasonInp.maxLength = 240;
    ksReasonInp.placeholder = 'VD: Đang đối soát cuối tháng hoặc kiểm tra hộp thư NCC...';
    ksReasonInp.value = killSwitchReasonDraft;
    ksReasonInp.disabled = !canToggleKillSwitches || savingKillSwitch;
    ksReasonInp.setAttribute('data-field', 'kill-switch-reason');
    ksReasonInp.addEventListener('input', () => {
      killSwitchReasonDraft = ksReasonInp.value;
    });
    ksReasonRow.append(ksReasonLbl, ksReasonInp);

    const ksGrid = doc.createElement('div');
    ksGrid.className = 'ops-gl-gates-list';

    const ksItems = [
      {
        key: 'finance_write',
        field: 'killSwitchFinanceWrite',
        label: 'Tạm khóa ghi thu/chi',
        desc: 'Chặn mọi thao tác lập/duyệt/điều chỉnh phiếu thu/chi/PTC/CQ và phân bổ sao kê (HTTP 423). Vẫn cho phép xem sổ sách và lưu nháp.',
        active: Boolean(ks.killSwitchFinanceWrite)
      },
      {
        key: 'real_email_send',
        field: 'killSwitchRealEmailSend',
        label: 'Tạm khóa gửi thư thật',
        desc: 'Chặn mọi lệnh gửi email thật ra ngoài qua Gmail API (HTTP 423). Vẫn cho phép xem trước (preview) và lưu bản nháp bình thường.',
        active: Boolean(ks.killSwitchRealEmailSend)
      }
    ];

    for (const item of ksItems) {
      const row = doc.createElement('div');
      row.className = `ops-gl-gate-row ${item.active ? 'is-fail' : 'is-pass'}`;
      row.setAttribute('data-kill-switch-row', item.key);
      row.setAttribute('data-kill-switch-active', item.active ? 'true' : 'false');

      const left = doc.createElement('div');
      left.className = 'ops-gl-gate-main';
      const nameEl = doc.createElement('div');
      nameEl.className = 'ops-gl-gate-label';
      nameEl.textContent = item.label;
      const descEl = doc.createElement('div');
      descEl.className = 'ops-help';
      descEl.textContent = item.desc;
      left.append(nameEl, descEl);

      const right = doc.createElement('div');
      right.className = 'ops-gl-gate-meta';
      const stateBadge = doc.createElement('span');
      stateBadge.className = `ops-fin-badge ${item.active ? 'is-red' : 'is-green'}`;
      stateBadge.textContent = item.active ? 'ĐANG BẬT PHANH' : 'ĐANG MỞ BÌNH THƯỜNG';
      right.appendChild(stateBadge);

      const toggleBtn = doc.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = `ops-btn ops-btn-sm ${item.active ? 'ops-btn-outline' : 'ops-btn-danger'}`;
      toggleBtn.setAttribute('data-kill-switch', item.key);
      toggleBtn.disabled = !canToggleKillSwitches || savingKillSwitch;
      toggleBtn.textContent = savingKillSwitch
        ? 'Đang lưu...'
        : (item.active ? `Tắt "${item.label}"` : `Bật "${item.label}"`);
      toggleBtn.addEventListener('click', () => handleToggleKillSwitch(item.field, !item.active));
      right.appendChild(toggleBtn);

      row.append(left, right);
      ksGrid.appendChild(row);
    }

    const ksMeta = doc.createElement('p');
    ksMeta.className = 'ops-help';
    ksMeta.style.marginTop = '8px';
    ksMeta.textContent = ks.killSwitchUpdatedAt
      ? `Cập nhật gần nhất: ${formatDateTimeVi(ks.killSwitchUpdatedAt)} bởi ${ks.killSwitchUpdatedBy || 'Founder'}${ks.killSwitchReason ? ` · Lý do: ${ks.killSwitchReason}` : ''}.`
      : 'Chưa có lịch sử bật/tắt phanh khẩn cấp.';

    ksSec.append(ksHead, ksReasonRow, ksGrid, ksMeta);
    root.appendChild(ksSec);

    // ==================== SECTION 1: 7-GATE GO-LIVE CHECKLIST ====================
    const gateSec = doc.createElement('section');
    gateSec.className = 'ops-card ops-gl-section';
    gateSec.setAttribute('data-section', 'golive-7-gates');

    const gateHead = doc.createElement('div');
    gateHead.className = 'ops-gl-sec-head';
    const gTitleWrap = doc.createElement('div');
    const gTitle = doc.createElement('h2');
    gTitle.className = 'ops-section-title';
    gTitle.textContent = `Bảng Kiểm 7 Cổng Go-Live (${passedCount}/${totalGates} ĐẠT)`;
    const gSub = doc.createElement('p');
    gSub.className = 'ops-help';
    gSub.textContent = cfg.goLiveVerifiedAt
      ? `Đã xác thực Go-Live lúc ${formatDateTimeVi(cfg.goLiveVerifiedAt)}.`
      : 'Phải đạt đủ 7/7 cổng để mở nút Chuyển sang Chạy Thật (Go-Live).';
    gTitleWrap.append(gTitle, gSub);
    gateHead.appendChild(gTitleWrap);

    const progressTrack = doc.createElement('div');
    progressTrack.className = 'ops-gl-progress-track';
    const progressFill = doc.createElement('div');
    progressFill.className = `ops-gl-progress-fill${allPassed ? ' is-full' : ''}`;
    progressFill.style.width = `${Math.min(100, Math.round((passedCount / Math.max(1, totalGates)) * 100))}%`;
    progressTrack.appendChild(progressFill);

    // Zero-Wipe 328 NCC preservation callout
    const preserveBox = doc.createElement('div');
    preserveBox.className = 'ops-gl-preserve-box';
    preserveBox.textContent = `Bảo toàn dữ liệu 100%: Chuyển sang Chạy Thật (Go-Live) giữ nguyên toàn bộ ${suppliersCount > 0 ? suppliersCount : 328} Nhà cung cấp (${verifiedEmailsCount} email NCC đã xác minh), ${activeMailboxesCount} hộp thư @timestravel.vn hoạt động, OPS_OAUTH_MASTER_KEY: ${hasOauthMasterKey ? 'Đã cấu hình' : 'Chưa cấu hình'}. Không xóa 328 NCC, điểm thưởng hay tài khoản CTV.`;

    // Go-Live Policy Notes (signed off by Ms. Linh)
    const policyNotesBox = doc.createElement('div');
    policyNotesBox.className = 'ops-alert ops-alert-blue';
    policyNotesBox.setAttribute('data-section', 'golive-policy-notes');
    policyNotesBox.style.marginTop = '10px';
    const pnTitle = doc.createElement('strong');
    pnTitle.textContent = 'Quy chuẩn Go-Live đã chốt:';
    const pnList = doc.createElement('ul');
    pnList.style.margin = '6px 0 0 18px';
    pnList.style.padding = '0';
    const policyLines = [
      'Mở toàn bộ Sales đang có quyền khi bật Live (không giới hạn 1 Sales; mỗi Sales dùng tài khoản thật của mình).',
      '2 mẫu A4 Phiếu thu / Phiếu chi đang chờ đối chiếu bản mẫu riêng từ chị Linh trước khi chốt mẫu in chính thức.',
      'VAT đã bao gồm trong giá bán (không cộng thêm vào giá bán, QR thanh toán hay phiếu thu) và không thêm nút tắt hoa hồng riêng.'
    ];
    for (const line of policyLines) {
      const li = doc.createElement('li');
      li.textContent = line;
      pnList.appendChild(li);
    }
    policyNotesBox.append(pnTitle, pnList);

    // 7 Gates Table/List
    const gatesList = doc.createElement('div');
    gatesList.className = 'ops-gl-gates-list';
    for (const gate of gates) {
      const row = doc.createElement('div');
      row.className = `ops-gl-gate-row ${gate.passed ? 'is-pass' : 'is-fail'}`;
      row.setAttribute('data-gate-id', gate.id || '');
      row.setAttribute('data-gate-passed', gate.passed ? 'true' : 'false');

      const left = doc.createElement('div');
      left.className = 'ops-gl-gate-main';
      const idEl = doc.createElement('span');
      idEl.className = 'ops-gl-gate-code';
      idEl.textContent = gate.id || 'GATE';
      const lblEl = doc.createElement('div');
      lblEl.className = 'ops-gl-gate-label';
      lblEl.textContent = gate.label || '';
      left.append(idEl, lblEl);

      const right = doc.createElement('div');
      right.className = 'ops-gl-gate-meta';
      const ownerBadge = doc.createElement('span');
      ownerBadge.className = 'ops-fin-badge is-neutral';
      ownerBadge.textContent = gate.owner || 'Hệ thống';
      const statusBadge = doc.createElement('span');
      statusBadge.className = `ops-fin-badge ${gate.passed ? 'is-green' : 'is-red'}`;
      statusBadge.textContent = gate.passed ? 'ĐẠT' : 'CHƯA ĐẠT';
      right.append(ownerBadge, statusBadge);

      row.append(left, right);
      gatesList.appendChild(row);
    }

    // Go-Live promote footer
    const promoteBar = doc.createElement('div');
    promoteBar.className = 'ops-gl-promote-bar';

    const previewAckLabel = doc.createElement('label');
    previewAckLabel.className = 'ops-gl-checkbox-row';
    const previewAckInput = doc.createElement('input');
    previewAckInput.type = 'checkbox';
    previewAckInput.checked = allowPreviewOnlyOnGoLive;
    previewAckInput.disabled = isLive || !canEdit;
    previewAckInput.addEventListener('change', () => {
      allowPreviewOnlyOnGoLive = previewAckInput.checked;
      loadAll({ preserveForm: true });
    });
    const previewAckText = doc.createElement('span');
    previewAckText.textContent = 'Xác nhận giữ chế độ Xem trước Email (preview_only) khi Go-Live (đáp ứng Cổng G7 nếu IT chưa nối OAuth Gmail)';
    previewAckLabel.append(previewAckInput, previewAckText);

    promoteBar.appendChild(previewAckLabel);
    if (!isPersonaReadOnly) {
      const promoteBtn = doc.createElement('button');
      promoteBtn.type = 'button';
      promoteBtn.className = 'ops-btn ops-btn-primary';
      promoteBtn.setAttribute('data-action', 'promote-golive');
      if (isLive) {
        promoteBtn.disabled = true;
        promoteBtn.textContent = 'Đã chuyển sang Chạy Thật (LIVE)';
      } else {
        promoteBtn.disabled = !canEdit || !allPassed || promoting;
        promoteBtn.textContent = promoting ? 'Đang chuyển sang Live...' : 'Chuyển sang Chạy Thật (Go-Live)';
        promoteBtn.addEventListener('click', () => openPromoteConfirmModal(
          { passedCount, totalGates, allPassed },
          suppliersCount || 328
        ));
      }
      promoteBar.appendChild(promoteBtn);
    }
    gateSec.append(gateHead, progressTrack, preserveBox, policyNotesBox, gatesList, promoteBar);
    root.appendChild(gateSec);

    // ==================== SECTION 1B: ZERO-TRUST SHEET BRIDGE & PILOT THẺ 14 SEED ====================
    const bridgeSec = doc.createElement('section');
    bridgeSec.className = 'ops-card ops-gl-section';
    bridgeSec.setAttribute('data-section', 'zero-trust-sheet-bridge');

    const brHead = doc.createElement('div');
    brHead.className = 'ops-gl-sec-head';
    const brTitleWrap = doc.createElement('div');
    const brTitle = doc.createElement('h2');
    brTitle.className = 'ops-section-title';
    brTitle.textContent = 'Đồng bộ CSDL Zero-Trust Sheet Bridge (31/31 bảng ops_* khóa kín)';
    const brSub = doc.createElement('p');
    brSub.className = 'ops-help';
    brSub.textContent = 'Google Sheets ⇄ Apps Script ký số HMAC-SHA256 (Timestamp <= 300s + Nonce + Workbook Allowlist) ⇄ Cloudflare Edge /api/ops-sheet-bridge ⇄ Firestore Private Vault.';
    brTitleWrap.append(brTitle, brSub);

    const brBadge = doc.createElement('span');
    brBadge.className = 'ops-fin-badge is-green';
    brBadge.textContent = '31/31 BẢNG KHÓA KÍN';
    brHead.append(brTitleWrap, brBadge);

    const brGrid = doc.createElement('div');
    brGrid.className = 'ops-fin-m-kpi-2';
    const bridgeStats = [
      {
        lbl: 'FIRESTORE PRIVATE VAULT',
        val: '31/31 bảng ops_* khóa kín',
        meta: 'allow read, write: if false (0 truy cập trực tiếp từ trình duyệt)'
      },
      {
        lbl: 'CỔNG /api/ops-sheet-bridge',
        val: cfg.hasSheetBridgeSecret ? 'HMAC-SHA256 Sẵn sàng' : (isLive ? 'Chờ cấu hình HMAC Secret' : 'Sẵn sàng kiểm thử Pilot'),
        meta: 'Chặn Zero-Wipe > 50% · Chặn FORBIDDEN_PRICE_SHEET_ID · Chia lô <= 180 writes/tx'
      }
    ];
    for (const st of bridgeStats) {
      const box = doc.createElement('div');
      box.className = 'ops-fin-stat-card';
      const l = doc.createElement('div');
      l.className = 'ops-fin-stat-lbl';
      l.textContent = st.lbl;
      const v = doc.createElement('div');
      v.className = 'ops-fin-stat-val';
      v.style.fontSize = '15px';
      v.textContent = st.val;
      const m = doc.createElement('div');
      m.className = 'ops-fin-stat-meta';
      m.textContent = st.meta;
      box.append(l, v, m);
      brGrid.appendChild(box);
    }

    bridgeSec.append(brHead, brGrid);

    const canSeedPilot = !isLive && !isPersonaReadOnly && Boolean(actor.isSuperAdmin || actor.isStrictAccountant || actor.isAccountant);
    if (canSeedPilot) {
      const seedBar = doc.createElement('div');
      seedBar.className = 'ops-gl-promote-bar';

      const seedInfo = doc.createElement('div');
      const seedTitle = doc.createElement('div');
      seedTitle.className = 'ops-gl-counter-name';
      seedTitle.textContent = 'Dữ liệu nghiệm thu Pilot Thẻ 14 (14 kịch bản lũy đẳng, dải mã 9xxx)';
      const seedDesc = doc.createElement('p');
      seedDesc.className = 'ops-help';
      seedDesc.textContent = lastSeedResultText || 'Nạp sẵn 4 kịch bản tài chính bắt buộc (UNC lặp, chia 2 đơn, hoàn ứng CQ, hủy 1 KS hoàn tiền khách), 5 ca lọc Nhóm quỹ NCC và luồng Bình luận Cần sửa mà không làm bẩn bộ đếm Live.';
      seedInfo.append(seedTitle, seedDesc);

      const seedBtn = doc.createElement('button');
      seedBtn.type = 'button';
      seedBtn.className = 'ops-btn ops-fin-btn-terracotta ops-btn-sm';
      seedBtn.setAttribute('data-action', 'seed-pilot-the14');
      seedBtn.disabled = seedingThe14;
      seedBtn.textContent = seedingThe14 ? 'Đang nạp 14 kịch bản...' : 'Nạp Seed Pilot Thẻ 14';
      seedBtn.addEventListener('click', async () => {
        if (seedingThe14) return;
        if (!ctx.client || typeof ctx.client.seedPilotThe14 !== 'function') {
          ctx.onToast?.('Chưa kết nối API nạp Seed Pilot Thẻ 14.', 'error');
          return;
        }
        seedingThe14 = true;
        render();
        try {
          const res = await ctx.client.seedPilotThe14({});
          const cnt = res?.seededScenariosCount || res?.scenariosCount || 14;
          lastSeedResultText = `Đã nạp thành công ${cnt} kịch bản nghiệm thu Thẻ 14 trên Pilot (0 ảnh hưởng Live).`;
          ctx.onToast?.(lastSeedResultText, 'success');
        } catch (err) {
          ctx.onToast?.(`Nạp Seed Pilot Thẻ 14 thất bại: ${err?.message || 'Lỗi máy chủ'}`, 'error');
        } finally {
          seedingThe14 = false;
          if (!destroyed) render();
        }
      });

      seedBar.append(seedInfo, seedBtn);
      bridgeSec.appendChild(seedBar);
    }

    root.appendChild(bridgeSec);

    // ==================== SECTION 2: COUNTER SEEDS ====================
    const counterSec = doc.createElement('section');
    counterSec.className = 'ops-card ops-gl-section';
    counterSec.setAttribute('data-section', 'counter-seeds');

    const cTitle = doc.createElement('h2');
    cTitle.className = 'ops-section-title';
    cTitle.textContent = 'Khóa Bộ đếm đầu kỳ (Cổng G1 & Đánh số phiếu)';
    const cSub = doc.createElement('p');
    cSub.className = 'ops-help';
    cSub.textContent = 'Kế toán chốt số thứ tự bắt đầu cho 3 dãy mã đơn (TIMESBK, TIMESDVL, TIMESTD) và phiếu thu/chi (PT, PC) trên môi trường Live.';

    const counterGrid = doc.createElement('div');
    counterGrid.className = 'ops-gl-counter-list';

    for (const spec of COUNTER_SPECS) {
      const existing = counterMap.get(spec.prefix) || {};
      const row = doc.createElement('div');
      row.className = 'ops-gl-counter-row';
      row.setAttribute('data-counter-prefix', spec.prefix);

      const info = doc.createElement('div');
      info.className = 'ops-gl-counter-info';
      const titleEl = doc.createElement('div');
      titleEl.className = 'ops-gl-counter-name';
      titleEl.textContent = spec.label;
      const badgeEl = doc.createElement('span');
      badgeEl.className = `ops-fin-badge ${existing.isLockedByAccountant ? 'is-green' : 'is-amber'}`;
      badgeEl.textContent = existing.isLockedByAccountant ? 'Đã khóa (Kế toán)' : 'Chưa khóa';
      info.append(titleEl, badgeEl);

      const controls = doc.createElement('div');
      controls.className = 'ops-gl-counter-controls';

      const numInput = doc.createElement('input');
      numInput.type = 'number';
      numInput.min = '1';
      numInput.step = '1';
      numInput.className = 'ops-input ops-gl-counter-num';
      numInput.placeholder = 'Số bắt đầu';
      numInput.value = existing.startNumber !== undefined && existing.startNumber !== null ? String(existing.startNumber) : '1';
      numInput.disabled = !canEdit;

      const lockLbl = doc.createElement('label');
      lockLbl.className = 'ops-gl-inline-check';
      const lockCb = doc.createElement('input');
      lockCb.type = 'checkbox';
      lockCb.checked = existing.isLockedByAccountant === true;
      lockCb.disabled = !canEdit;
      const lockTxt = doc.createElement('span');
      lockTxt.textContent = 'Khóa bộ đếm';
      lockLbl.append(lockCb, lockTxt);

      controls.append(numInput, lockLbl);
      if (!isPersonaReadOnly) {
        const saveBtn = doc.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
        saveBtn.disabled = !canEdit || busyCounterPrefix === spec.prefix;
        saveBtn.textContent = busyCounterPrefix === spec.prefix ? 'Đang lưu...' : 'Lưu bộ đếm';
        saveBtn.addEventListener('click', () => handleSaveCounter(spec.prefix, numInput.value, lockCb.checked));
        controls.appendChild(saveBtn);
      }
      row.append(info, controls);
      counterGrid.appendChild(row);
    }

    counterSec.append(cTitle, cSub, counterGrid);
    root.appendChild(counterSec);

    // ==================== SECTION 3: OPS_FINANCE_LIVE_CONFIG ====================
    if (!formState) hydrateFormState(cfg);

    const cfgSec = doc.createElement('section');
    cfgSec.className = 'ops-card ops-gl-section';
    cfgSec.setAttribute('data-section', 'finance-live-config');

    const cfgHead = doc.createElement('div');
    cfgHead.className = 'ops-gl-sec-head';
    const cfgTitleWrap = doc.createElement('div');
    const cfgTitle = doc.createElement('h2');
    cfgTitle.className = 'ops-section-title';
    cfgTitle.textContent = 'Cấu hình động Tài chính (OPS_FINANCE_LIVE_CONFIG)';
    const cfgSub = doc.createElement('p');
    cfgSub.className = 'ops-help';
    cfgSub.textContent = 'Không hardcode tỷ lệ hoa hồng, thuế VAT hay mẫu phiếu. Mọi thay đổi được ghi nhật ký kiểm toán.';
    cfgTitleWrap.append(cfgTitle, cfgSub);
    cfgHead.appendChild(cfgTitleWrap);
    cfgSec.appendChild(cfgHead);

    const cfgBody = doc.createElement('div');
    cfgBody.className = 'ops-gl-config-grid';

    // Subsection A: PT / PC Vouchers (Gate 2)
    const blockA = doc.createElement('div');
    blockA.className = 'ops-gl-subblock';
    const aTitle = doc.createElement('h3');
    aTitle.className = 'ops-gl-sub-title';
    aTitle.textContent = 'Cổng G2 · Tiền tố & Mẫu Phiếu thu (PT) / Phiếu chi (PC)';
    const aRow = doc.createElement('div');
    aRow.className = 'ops-grid-2';

    const fPt = doc.createElement('div');
    fPt.className = 'ops-field';
    const lPt = doc.createElement('label');
    lPt.className = 'ops-label';
    lPt.textContent = 'Tiền tố Phiếu thu';
    const iPt = doc.createElement('input');
    iPt.type = 'text';
    iPt.className = 'ops-input';
    iPt.value = formState.voucherPrefixPt;
    iPt.disabled = !canEdit;
    iPt.addEventListener('input', () => { formState.voucherPrefixPt = iPt.value; });
    fPt.append(lPt, iPt);

    const fPc = doc.createElement('div');
    fPc.className = 'ops-field';
    const lPc = doc.createElement('label');
    lPc.className = 'ops-label';
    lPc.textContent = 'Tiền tố Phiếu chi';
    const iPc = doc.createElement('input');
    iPc.type = 'text';
    iPc.className = 'ops-input';
    iPc.value = formState.voucherPrefixPc;
    iPc.disabled = !canEdit;
    iPc.addEventListener('input', () => { formState.voucherPrefixPc = iPc.value; });
    fPc.append(lPc, iPc);
    aRow.append(fPt, fPc);

    const aChkLbl = doc.createElement('label');
    aChkLbl.className = 'ops-gl-checkbox-row';
    const aChk = doc.createElement('input');
    aChk.type = 'checkbox';
    aChk.checked = formState.voucherTemplateApproved;
    aChk.disabled = !canEdit;
    aChk.addEventListener('change', () => { formState.voucherTemplateApproved = aChk.checked; });
    const aChkTxt = doc.createElement('span');
    aChkTxt.textContent = 'Kế toán xác nhận đã chốt mẫu in PT / PC và quy tắc đánh số phiếu';
    aChkLbl.append(aChk, aChkTxt);
    blockA.append(aTitle, aRow, aChkLbl);

    // Subsection B: Bank Accounts (Gate 3)
    const blockB = doc.createElement('div');
    blockB.className = 'ops-gl-subblock';
    const bHead = doc.createElement('div');
    bHead.className = 'ops-gl-sub-head';
    const bTitle = doc.createElement('h3');
    bTitle.className = 'ops-gl-sub-title';
    bTitle.textContent = 'Cổng G3 · Danh sách Tài khoản ngân hàng & Quỹ đối soát';
    bHead.appendChild(bTitle);
    if (!isPersonaReadOnly) {
      const addBankBtn = doc.createElement('button');
      addBankBtn.type = 'button';
      addBankBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      addBankBtn.disabled = !canEdit;
      addBankBtn.textContent = '+ Thêm tài khoản';
      addBankBtn.addEventListener('click', () => {
        formState.bankAccounts.push({ id: '', bankName: '', accountNo: '', accountName: '', type: 'bank' });
        render();
      });
      bHead.appendChild(addBankBtn);
    }
    blockB.appendChild(bHead);

    const bankList = doc.createElement('div');
    bankList.className = 'ops-gl-bank-list';
    if (formState.bankAccounts.length === 0) {
      const emptyBank = doc.createElement('p');
      emptyBank.className = 'ops-help';
      emptyBank.textContent = 'Chưa có tài khoản ngân hàng nào. Bấm "+ Thêm tài khoản" để cấu hình cho Cổng G3.';
      bankList.appendChild(emptyBank);
    } else {
      formState.bankAccounts.forEach((bk, idx) => {
        const bRow = doc.createElement('div');
        bRow.className = 'ops-gl-bank-row';

        const iBank = doc.createElement('input');
        iBank.type = 'text';
        iBank.className = 'ops-input';
        iBank.placeholder = 'Ngân hàng / Quỹ (VD: Vietcombank)';
        iBank.value = bk.bankName;
        iBank.disabled = !canEdit;
        iBank.addEventListener('input', () => { bk.bankName = iBank.value; });

        const iAccNo = doc.createElement('input');
        iAccNo.type = 'text';
        iAccNo.className = 'ops-input';
        iAccNo.placeholder = 'Số tài khoản';
        iAccNo.value = bk.accountNo;
        iAccNo.disabled = !canEdit;
        iAccNo.addEventListener('input', () => { bk.accountNo = iAccNo.value; });

        const iAccName = doc.createElement('input');
        iAccName.type = 'text';
        iAccName.className = 'ops-input';
        iAccName.placeholder = 'Chủ tài khoản';
        iAccName.value = bk.accountName;
        iAccName.disabled = !canEdit;
        iAccName.addEventListener('input', () => { bk.accountName = iAccName.value; });

        bRow.append(iBank, iAccNo, iAccName);
        if (!isPersonaReadOnly) {
          const delBtn = doc.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'ops-btn ops-btn-danger-soft ops-btn-sm';
          delBtn.disabled = !canEdit;
          delBtn.textContent = 'Xóa';
          delBtn.addEventListener('click', () => {
            formState.bankAccounts.splice(idx, 1);
            render();
          });
          bRow.appendChild(delBtn);
        }
        bankList.appendChild(bRow);
      });
    }
    blockB.appendChild(bankList);

    // Subsection C: VAT Rule & Lock Approvers (Gate 4)
    const blockC = doc.createElement('div');
    blockC.className = 'ops-gl-subblock';
    const cTitleSub = doc.createElement('h3');
    cTitleSub.className = 'ops-gl-sub-title';
    cTitleSub.textContent = 'Cổng G4 · Quy tắc VAT / Lãi gộp & Tài khoản được quyền Khóa/Mở đơn';

    const vatChkLbl = doc.createElement('label');
    vatChkLbl.className = 'ops-gl-checkbox-row';
    const vatChk = doc.createElement('input');
    vatChk.type = 'checkbox';
    vatChk.checked = formState.vatRuleConfigured;
    vatChk.disabled = !canEdit;
    vatChk.addEventListener('change', () => { formState.vatRuleConfigured = vatChk.checked; });
    const vatChkTxt = doc.createElement('span');
    vatChkTxt.textContent = 'Kế toán đã xác nhận quy tắc VAT & Lãi gộp kế toán';
    vatChkLbl.append(vatChk, vatChkTxt);

    const vatRow = doc.createElement('div');
    vatRow.className = 'ops-grid-2';

    const fVatMethod = doc.createElement('div');
    fVatMethod.className = 'ops-field';
    const lVatMethod = doc.createElement('label');
    lVatMethod.className = 'ops-label';
    lVatMethod.textContent = 'Phương pháp tính VAT';
    const sVatMethod = doc.createElement('select');
    sVatMethod.className = 'ops-select';
    sVatMethod.disabled = !canEdit;
    [
      { v: 'margin_included', t: 'VAT theo chênh lệch (Lữ hành)' },
      { v: 'gross_included', t: 'Giá đã gồm VAT' },
      { v: 'excluded', t: 'Chưa gồm / Không chịu VAT' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.v;
      o.textContent = opt.t;
      if (formState.vatMethod === opt.v) o.selected = true;
      sVatMethod.appendChild(o);
    });
    sVatMethod.addEventListener('change', () => { formState.vatMethod = sVatMethod.value; });
    fVatMethod.append(lVatMethod, sVatMethod);

    const fVatRate = doc.createElement('div');
    fVatRate.className = 'ops-field';
    const lVatRate = doc.createElement('label');
    lVatRate.className = 'ops-label';
    lVatRate.textContent = 'Thuế suất VAT (%)';
    const iVatRate = doc.createElement('input');
    iVatRate.type = 'number';
    iVatRate.min = '0';
    iVatRate.max = '30';
    iVatRate.step = '0.5';
    iVatRate.className = 'ops-input';
    iVatRate.placeholder = 'VD: 8 hoặc 10';
    iVatRate.value = formState.vatRatePct;
    iVatRate.disabled = !canEdit;
    iVatRate.addEventListener('input', () => { formState.vatRatePct = iVatRate.value; });
    fVatRate.append(lVatRate, iVatRate);
    vatRow.append(fVatMethod, fVatRate);

    const fApprovers = doc.createElement('div');
    fApprovers.className = 'ops-field';
    const lApprovers = doc.createElement('label');
    lApprovers.className = 'ops-label';
    lApprovers.textContent = 'Email được quyền Chốt hoa hồng / Khóa & Mở khóa đơn (mỗi dòng hoặc dấu phẩy)';
    const taApprovers = doc.createElement('textarea');
    taApprovers.className = 'ops-textarea';
    taApprovers.rows = 3;
    taApprovers.placeholder = 'ketoan@timestravel.vn';
    taApprovers.value = formState.lockApproverEmailsText;
    taApprovers.disabled = !canEdit;
    taApprovers.addEventListener('input', () => { formState.lockApproverEmailsText = taApprovers.value; });
    fApprovers.append(lApprovers, taApprovers);

    blockC.append(cTitleSub, vatChkLbl, vatRow, fApprovers);

    // Subsection D: Commission Rule (Gate 5)
    const blockD = doc.createElement('div');
    blockD.className = 'ops-gl-subblock';
    const dTitle = doc.createElement('h3');
    dTitle.className = 'ops-gl-sub-title';
    dTitle.textContent = 'Cổng G5 · Công thức & Tỷ lệ Hoa hồng (không hardcode)';

    const commChkLbl = doc.createElement('label');
    commChkLbl.className = 'ops-gl-checkbox-row';
    const commChk = doc.createElement('input');
    commChk.type = 'checkbox';
    commChk.checked = formState.commissionRuleConfigured;
    commChk.disabled = !canEdit;
    commChk.addEventListener('change', () => { formState.commissionRuleConfigured = commChk.checked; });
    const commChkTxt = doc.createElement('span');
    commChkTxt.textContent = 'Kế toán đã chốt công thức & tỷ lệ chia Hoa hồng';
    commChkLbl.append(commChk, commChkTxt);

    const commRow = doc.createElement('div');
    commRow.className = 'ops-grid-2';

    const fSalesPct = doc.createElement('div');
    fSalesPct.className = 'ops-field';
    const lSalesPct = doc.createElement('label');
    lSalesPct.className = 'ops-label';
    lSalesPct.textContent = 'Tỷ lệ hoa hồng Sales (%)';
    const iSalesPct = doc.createElement('input');
    iSalesPct.type = 'number';
    iSalesPct.min = '0';
    iSalesPct.max = '100';
    iSalesPct.step = '0.5';
    iSalesPct.className = 'ops-input';
    iSalesPct.placeholder = 'Chưa chốt';
    iSalesPct.value = formState.salesCommissionRatePct;
    iSalesPct.disabled = !canEdit;
    iSalesPct.addEventListener('input', () => { formState.salesCommissionRatePct = iSalesPct.value; });
    fSalesPct.append(lSalesPct, iSalesPct);

    const fRetainPct = doc.createElement('div');
    fRetainPct.className = 'ops-field';
    const lRetainPct = doc.createElement('label');
    lRetainPct.className = 'ops-label';
    lRetainPct.textContent = 'Tỷ lệ công ty giữ lại (%)';
    const iRetainPct = doc.createElement('input');
    iRetainPct.type = 'number';
    iRetainPct.min = '0';
    iRetainPct.max = '100';
    iRetainPct.step = '0.5';
    iRetainPct.className = 'ops-input';
    iRetainPct.placeholder = 'Tự tính = 100 - Sales %';
    iRetainPct.value = formState.companyRetainPct;
    iRetainPct.disabled = !canEdit;
    iRetainPct.addEventListener('input', () => { formState.companyRetainPct = iRetainPct.value; });
    fRetainPct.append(lRetainPct, iRetainPct);
    commRow.append(fSalesPct, fRetainPct);
    blockD.append(dTitle, commChkLbl, commRow);

    // Subsection E: Expense Categories & MST Lookup URL
    const blockE = doc.createElement('div');
    blockE.className = 'ops-gl-subblock';
    const eTitle = doc.createElement('h3');
    eTitle.className = 'ops-gl-sub-title';
    eTitle.textContent = 'Danh mục Chi phí & Nguồn Tra cứu Mã số thuế (MST)';

    const fExp = doc.createElement('div');
    fExp.className = 'ops-field';
    const lExp = doc.createElement('label');
    lExp.className = 'ops-label';
    lExp.textContent = 'Danh mục chi phí (mỗi dòng 1 danh mục)';
    const taExp = doc.createElement('textarea');
    taExp.className = 'ops-textarea';
    taExp.rows = 3;
    taExp.placeholder = 'Chi phí NCC\nHoàn hủy khách\nChi phí vận hành\nKhác';
    taExp.value = formState.expenseCategoriesText;
    taExp.disabled = !canEdit;
    taExp.addEventListener('input', () => { formState.expenseCategoriesText = taExp.value; });
    fExp.append(lExp, taExp);

    const fMst = doc.createElement('div');
    fMst.className = 'ops-field';
    const lMst = doc.createElement('label');
    lMst.className = 'ops-label';
    lMst.textContent = 'URL Tra cứu MST doanh nghiệp (tùy chọn)';
    const iMst = doc.createElement('input');
    iMst.type = 'url';
    iMst.className = 'ops-input';
    iMst.placeholder = 'https://api.vietqr.io/v2/business/{taxCode}';
    iMst.value = formState.mstLookupUrl;
    iMst.disabled = !canEdit;
    iMst.addEventListener('input', () => { formState.mstLookupUrl = iMst.value; });
    fMst.append(lMst, iMst);
    blockE.append(fExp, fMst);

    cfgBody.append(blockA, blockB, blockC, blockD, blockE);
    cfgSec.appendChild(cfgBody);

    if (!isPersonaReadOnly) {
      const cfgFooter = doc.createElement('div');
      cfgFooter.className = 'ops-gl-save-bar';
      const saveCfgBtn = doc.createElement('button');
      saveCfgBtn.type = 'button';
      saveCfgBtn.className = 'ops-btn ops-btn-primary';
      saveCfgBtn.setAttribute('data-action', 'save-finance-config');
      saveCfgBtn.disabled = !canEdit || savingConfig;
      saveCfgBtn.textContent = savingConfig ? 'Đang lưu cấu hình...' : 'Lưu cấu hình Tài chính Live';
      saveCfgBtn.addEventListener('click', () => handleSaveFinanceConfig());
      cfgFooter.appendChild(saveCfgBtn);
      cfgSec.appendChild(cfgFooter);
    }

    root.appendChild(cfgSec);

    // ==================== SECTION 4: NOTIFICATION THRESHOLDS (30m / 3d / 24h) ====================
    const thSec = doc.createElement('section');
    thSec.className = 'ops-card ops-gl-section';
    thSec.setAttribute('data-section', 'notification-thresholds');

    const thHead = doc.createElement('div');
    thHead.className = 'ops-gl-sec-head';
    const thTitleWrap = doc.createElement('div');
    const thTitle = doc.createElement('h2');
    thTitle.className = 'ops-section-title';
    thTitle.textContent = 'Cấu hình Ngưỡng Chuông Thông báo (3 mốc tự động)';
    const thSub = doc.createElement('p');
    thSub.className = 'ops-help';
    thSub.textContent = 'Quản trị tùy chỉnh 3 mốc nhắc tự động không cần sửa mã nguồn. Mặc định: 30 phút (Quản lý), 3 ngày (Voucher CTV), 24 giờ (Kế toán thanh toán; chặn cứng với Sales và Kế toán nội bộ).';
    thTitleWrap.append(thTitle, thSub);
    thHead.appendChild(thTitleWrap);

    const thGrid = doc.createElement('div');
    thGrid.className = 'ops-grid-2';

    const thSpecs = [
      {
        field: 'unassignedRequestMinutes',
        dataField: 'threshold-unassigned-minutes',
        label: 'Yêu cầu CTV chưa nhận báo Quản lý (phút)',
        min: '5',
        max: '1440',
        placeholder: '30'
      },
      {
        field: 'voucherExpiryDays',
        dataField: 'threshold-voucher-days',
        label: 'Nhắc CTV trước hạn Voucher (ngày)',
        min: '1',
        max: '60',
        placeholder: '3'
      },
      {
        field: 'depositReminderHours',
        dataField: 'threshold-deposit-hours',
        label: 'Nhắc Kế toán thanh toán trước hạn cọc/TT (giờ)',
        min: '1',
        max: '168',
        placeholder: '24'
      }
    ];

    for (const spec of thSpecs) {
      const fWrap = doc.createElement('div');
      fWrap.className = 'ops-field';
      const lbl = doc.createElement('label');
      lbl.className = 'ops-label';
      lbl.textContent = spec.label;
      const inp = doc.createElement('input');
      inp.type = 'number';
      inp.min = spec.min;
      inp.max = spec.max;
      inp.step = '1';
      inp.className = 'ops-input';
      inp.placeholder = spec.placeholder;
      inp.value = String(formState[spec.field] ?? spec.placeholder);
      inp.disabled = !canEdit || savingThresholds;
      inp.setAttribute('data-field', spec.dataField);
      inp.addEventListener('input', () => {
        formState[spec.field] = inp.value;
      });
      fWrap.append(lbl, inp);
      thGrid.appendChild(fWrap);
    }

    thSec.append(thHead, thGrid);
    if (!isPersonaReadOnly) {
      const thFoot = doc.createElement('div');
      thFoot.className = 'ops-gl-save-bar';
      const saveThBtn = doc.createElement('button');
      saveThBtn.type = 'button';
      saveThBtn.className = 'ops-btn ops-btn-primary';
      saveThBtn.setAttribute('data-action', 'save-notification-thresholds');
      saveThBtn.disabled = !canEdit || savingThresholds;
      saveThBtn.textContent = savingThresholds ? 'Đang lưu ngưỡng...' : 'Lưu ngưỡng thông báo';
      saveThBtn.addEventListener('click', () => handleSaveNotificationThresholds());
      thFoot.appendChild(saveThBtn);
      thSec.appendChild(thFoot);
    }
    root.appendChild(thSec);

    // ==================== SECTION 5: BATCH 4 GO-LIVE SAFETY SWITCHES, SHA-256 CLEANUP & 4-ROLE CHECKLIST ====================
    const b4Panel = doc.createElement('section');
    b4Panel.className = 'ops-card ops-gl-section';
    b4Panel.setAttribute('data-section', 'golive-batch4-safety-cleanup');
    b4Panel.setAttribute('data-golive-batch4-panel', '1');

    const b4Head = doc.createElement('div');
    b4Head.className = 'ops-gl-sec-head';
    const b4TitleWrap = doc.createElement('div');
    const b4Title = doc.createElement('h2');
    b4Title.className = 'ops-section-title';
    b4Title.textContent = 'An toàn Go-Live Batch 4, Dọn sạch 100% Dữ liệu TEST & Nghiệm thu 4 Vai trò';
    const b4Sub = doc.createElement('p');
    b4Sub.className = 'ops-help';
    b4Sub.textContent = 'Kiểm soát 2 công tắc mặc định TẮT (Quét mail Quỹ Ôm & Ghi thu tự động MB VietQR), dọn sạch 100% dữ liệu TEST theo 3 bước có khóa SHA-256 và bảng nghiệm thu 4 vai trò trước Go-Live.';
    b4TitleWrap.append(b4Title, b4Sub);
    b4Head.appendChild(b4TitleWrap);
    b4Panel.appendChild(b4Head);

    // 5A: 2 Batch 4 Default-OFF Safety Switches
    const b4SwitchesWrap = doc.createElement('div');
    b4SwitchesWrap.className = 'ops-gl-gates-list';
    b4SwitchesWrap.setAttribute('data-batch4-safety-switches', '1');

    const quyOmEnabled = Boolean(
      goLiveRes?.quyOmMailWatcherEnabled
      ?? goLiveRes?.batch4SafetySwitches?.quyOmMailWatcherEnabled
      ?? cfg?.quyOmMailWatcherEnabled
      ?? false
    );
    const mbAutoEnabled = Boolean(
      goLiveRes?.mbAutoReceiptLiveEnabled
      ?? goLiveRes?.batch4SafetySwitches?.mbAutoReceiptLiveEnabled
      ?? cfg?.mbAutoReceiptLiveEnabled
      ?? false
    );

    const b4SwitchSpecs = [
      {
        field: 'quyOmMailWatcherEnabled',
        label: 'Quét mail Quỹ Ôm',
        desc: 'Mặc định TẮT. Chỉ bật sau khi nghiệm thu xong 20 ca Quỹ Ôm & Rooming List và hoàn tất hộp thư riêng.',
        enabled: quyOmEnabled
      },
      {
        field: 'mbAutoReceiptLiveEnabled',
        label: 'Ghi thu tự động MB VietQR',
        desc: 'Mặc định TẮT. Chặn tự lập phiếu thu trên Live cho tới khi hoàn tất ký số MB Paygate và nghiệm thu đối soát.',
        enabled: mbAutoEnabled
      }
    ];

    for (const sw of b4SwitchSpecs) {
      const row = doc.createElement('div');
      row.className = `ops-gl-gate-row ${sw.enabled ? 'is-fail' : 'is-pass'}`;
      row.setAttribute('data-batch4-switch', sw.field);
      row.setAttribute('data-batch4-switch-enabled', sw.enabled ? 'true' : 'false');

      const left = doc.createElement('div');
      left.className = 'ops-gl-gate-main';
      const lblEl = doc.createElement('div');
      lblEl.className = 'ops-gl-gate-label';
      lblEl.textContent = sw.label;
      const descEl = doc.createElement('div');
      descEl.className = 'ops-help';
      descEl.textContent = sw.desc;
      left.append(lblEl, descEl);

      const right = doc.createElement('div');
      right.className = 'ops-gl-gate-meta';
      const stBadge = doc.createElement('span');
      stBadge.className = `ops-fin-badge ${sw.enabled ? 'is-amber' : 'is-green'}`;
      stBadge.textContent = sw.enabled ? 'ĐANG BẬT' : 'TẮT (Mặc định)';
      right.appendChild(stBadge);

      if (!isPersonaReadOnly) {
        const swBtn = doc.createElement('button');
        swBtn.type = 'button';
        swBtn.className = `ops-btn ops-btn-sm ${sw.enabled ? 'ops-btn-danger' : 'ops-btn-outline'}`;
        swBtn.setAttribute('data-action', `toggle-${sw.field}`);
        swBtn.disabled = !canToggleKillSwitches || savingBatch4Switch;
        swBtn.textContent = savingBatch4Switch
          ? 'Đang lưu...'
          : (sw.enabled ? `Tắt "${sw.label}"` : `Bật "${sw.label}"`);
        swBtn.addEventListener('click', () => handleToggleBatch4SafetySwitch(sw.field, !sw.enabled));
        right.appendChild(swBtn);
      }

      row.append(left, right);
      b4SwitchesWrap.appendChild(row);
    }
    b4Panel.appendChild(b4SwitchesWrap);

    // 5B: 3-Step Guided TEST Data Cleanup Flow
    const cleanupBox = doc.createElement('div');
    cleanupBox.className = 'ops-gl-subblock';
    cleanupBox.style.marginTop = '16px';
    cleanupBox.setAttribute('data-test-cleanup-flow', '1');

    const cleanupTitle = doc.createElement('h3');
    cleanupTitle.className = 'ops-gl-sub-title';
    cleanupTitle.textContent = 'Quy trình 3 bước Sao lưu SHA-256 & Dọn sạch 100% Dữ liệu TEST';

    const protectBanner = doc.createElement('div');
    protectBanner.className = 'ops-alert ops-alert-blue';
    protectBanner.setAttribute('data-cleanup-protection-note', '1');
    protectBanner.textContent = 'Cam kết bảo vệ 100%: Toàn bộ dữ liệu thật (Live), Quỹ Commit/Voucher (ops_supplier_commits, ops_fund_ledgers, portal_public/voucher*) và mẫu cấu hình chương trình (ops_system_config, ops_voucher_campaigns, ops_deal_programs) được bảo vệ 100%, tuyệt đối không bao giờ bị xóa.';

    const stepRow = doc.createElement('div');
    stepRow.className = 'ops-gl-gates-list';

    // Step 1: Dry-Run
    const step1Card = doc.createElement('div');
    step1Card.className = 'ops-gl-gate-row';
    step1Card.setAttribute('data-cleanup-step', '1');
    const step1Main = doc.createElement('div');
    step1Main.className = 'ops-gl-gate-main';
    const step1Lbl = doc.createElement('div');
    step1Lbl.className = 'ops-gl-gate-label';
    step1Lbl.textContent = 'Bước 1: Kiểm kê Dry-Run TEST';
    const step1Desc = doc.createElement('div');
    step1Desc.className = 'ops-help';
    step1Desc.textContent = cleanupDryRunResult
      ? `Phát hiện ${Number(cleanupDryRunResult.deletableCount) || 0} bản ghi TEST sẽ dọn · Đã khóa bảo vệ ${Number(cleanupDryRunResult.realDataProtectedCount) || 0} dữ liệu thật, ${Number(cleanupDryRunResult.commitVoucherProtectedCount) || 0} quỹ Commit/Voucher và ${Number(cleanupDryRunResult.templatesProtectedCount) || 0} mẫu cấu hình (0 bản ghi bị sửa/xóa).`
      : 'Quét chỉ đọc toàn bộ bảng tác nghiệp để phân tách bản ghi TEST và danh sách dữ liệu thật được bảo vệ (0 ghi/xóa).';
    step1Main.append(step1Lbl, step1Desc);

    const step1Meta = doc.createElement('div');
    step1Meta.className = 'ops-gl-gate-meta';
    const step1Btn = doc.createElement('button');
    step1Btn.type = 'button';
    step1Btn.className = 'ops-btn ops-btn-outline ops-btn-sm';
    step1Btn.setAttribute('data-action', 'cleanup-step1-dry-run');
    step1Btn.disabled = !canToggleKillSwitches || cleanupDryRunBusy;
    step1Btn.textContent = cleanupDryRunBusy ? 'Đang kiểm kê...' : 'Bước 1: Kiểm kê Dry-Run TEST';
    step1Btn.addEventListener('click', () => handleCleanupDryRun());
    step1Meta.appendChild(step1Btn);
    step1Card.append(step1Main, step1Meta);

    // Step 2: SHA-256 Backup
    const step2Card = doc.createElement('div');
    step2Card.className = 'ops-gl-gate-row';
    step2Card.setAttribute('data-cleanup-step', '2');
    const step2Main = doc.createElement('div');
    step2Main.className = 'ops-gl-gate-main';
    const step2Lbl = doc.createElement('div');
    step2Lbl.className = 'ops-gl-gate-label';
    step2Lbl.textContent = 'Bước 2: Sao lưu snapshot SHA-256';
    const step2Desc = doc.createElement('div');
    step2Desc.className = 'ops-help';
    step2Desc.textContent = cleanupBackupResult?.backupSha256
      ? `Mã sao lưu: ${cleanupBackupResult.backupId} (${Number(cleanupBackupResult.recordCount) || 0} bản ghi TEST) · SHA-256: `
      : 'Tạo bản chụp JSON chuẩn hóa của dữ liệu TEST, tính mã kiểm định SHA-256 và lưu biên nhận bất biến vào ops_test_cleanup_backups.';
    if (cleanupBackupResult?.backupSha256) {
      const shaCode = doc.createElement('code');
      shaCode.setAttribute('data-cleanup-backup-sha256', '1');
      shaCode.textContent = String(cleanupBackupResult.backupSha256);
      step2Desc.appendChild(shaCode);
    }
    step2Main.append(step2Lbl, step2Desc);

    const step2Meta = doc.createElement('div');
    step2Meta.className = 'ops-gl-gate-meta';
    const step2Btn = doc.createElement('button');
    step2Btn.type = 'button';
    step2Btn.className = 'ops-btn ops-btn-outline ops-btn-sm';
    step2Btn.setAttribute('data-action', 'cleanup-step2-backup');
    step2Btn.disabled = !canToggleKillSwitches || cleanupBackupBusy;
    step2Btn.textContent = cleanupBackupBusy ? 'Đang sao lưu SHA-256...' : 'Bước 2: Sao lưu snapshot SHA-256';
    step2Btn.addEventListener('click', () => handleCleanupBackupSha256());
    step2Meta.appendChild(step2Btn);
    step2Card.append(step2Main, step2Meta);

    // Step 3: Execute Cleanup (Fail-Closed 3-Factor Guard)
    const hasValidBackupSha = Boolean(
      cleanupBackupResult?.backupId
      && /^[a-f0-9]{64}$/i.test(String(cleanupBackupResult?.backupSha256 || ''))
    );
    const hasValidConfirmPhrase = String(cleanupConfirmPhrase || '').trim() === 'XOA DU LIEU TEST';
    const canExecuteCleanup = canToggleKillSwitches && hasValidBackupSha && hasValidConfirmPhrase && !cleanupExecBusy;

    const step3Card = doc.createElement('div');
    step3Card.className = 'ops-gl-gate-row';
    step3Card.setAttribute('data-cleanup-step', '3');
    const step3Main = doc.createElement('div');
    step3Main.className = 'ops-gl-gate-main';
    const step3Lbl = doc.createElement('div');
    step3Lbl.className = 'ops-gl-gate-label';
    step3Lbl.textContent = 'Bước 3: Dọn sạch 100% dữ liệu TEST';
    const step3Desc = doc.createElement('div');
    step3Desc.className = 'ops-help';
    step3Desc.textContent = cleanupExecResult?.ok
      ? `Hoàn tất: đã xóa ${Number(cleanupExecResult.deletedCount) || 0} bản ghi TEST · Còn lại: ${Number(cleanupExecResult.remainingTestRecords) || 0} · Dữ liệu thật, Quỹ Commit/Voucher và mẫu cấu hình được bảo vệ 100%.`
      : 'Khóa 3 lớp: chỉ mở khi đã có checksum SHA-256 từ Bước 2 và Founder/SuperAdmin gõ chính xác "XOA DU LIEU TEST".';

    const phraseInput = doc.createElement('input');
    phraseInput.type = 'text';
    phraseInput.className = 'ops-input';
    phraseInput.style.marginTop = '8px';
    phraseInput.style.maxWidth = '320px';
    phraseInput.placeholder = 'Gõ chính xác: XOA DU LIEU TEST';
    phraseInput.value = cleanupConfirmPhrase;
    phraseInput.disabled = !canToggleKillSwitches || !hasValidBackupSha || cleanupExecBusy;
    phraseInput.setAttribute('data-field', 'cleanup-confirm-phrase');
    phraseInput.addEventListener('input', () => {
      cleanupConfirmPhrase = phraseInput.value;
      const nowReady = canToggleKillSwitches
        && hasValidBackupSha
        && String(cleanupConfirmPhrase || '').trim() === 'XOA DU LIEU TEST'
        && !cleanupExecBusy;
      step3Btn.disabled = !nowReady;
    });
    step3Main.append(step3Lbl, step3Desc, phraseInput);

    const step3Meta = doc.createElement('div');
    step3Meta.className = 'ops-gl-gate-meta';
    const step3Btn = doc.createElement('button');
    step3Btn.type = 'button';
    step3Btn.className = 'ops-btn ops-btn-danger ops-btn-sm';
    step3Btn.setAttribute('data-action', 'cleanup-step3-execute');
    step3Btn.disabled = !canExecuteCleanup;
    step3Btn.textContent = cleanupExecBusy ? 'Đang dọn dữ liệu TEST...' : 'Bước 3: Dọn sạch 100% dữ liệu TEST';
    step3Btn.addEventListener('click', () => handleCleanupExecute());
    step3Meta.appendChild(step3Btn);
    step3Card.append(step3Main, step3Meta);

    stepRow.append(step1Card, step2Card, step3Card);
    cleanupBox.append(cleanupTitle, protectBanner, stepRow);
    b4Panel.appendChild(cleanupBox);

    // 5C: 4-Role Go-Live Acceptance Checklist Table
    const roleBox = doc.createElement('div');
    roleBox.className = 'ops-gl-subblock';
    roleBox.style.marginTop = '16px';
    roleBox.setAttribute('data-golive-4role-checklist', '1');

    const checkedRolesCount = BATCH4_ROLE_CHECKLIST_SPECS.filter((r) => roleChecklistState[r.key] === true).length;
    const roleTitle = doc.createElement('h3');
    roleTitle.className = 'ops-gl-sub-title';
    roleTitle.textContent = `Bảng Nghiệm thu 4 Vai Trò Go-Live (${checkedRolesCount}/${BATCH4_ROLE_CHECKLIST_SPECS.length} đã xác nhận)`;

    const roleTable = doc.createElement('table');
    roleTable.className = 'ops-table';
    roleTable.style.width = '100%';
    roleTable.style.marginTop = '8px';

    const thead = doc.createElement('thead');
    const hRow = doc.createElement('tr');
    for (const hText of ['Vai trò nghiệm thu', 'Hạng mục kiểm thử bắt buộc', 'Trạng thái']) {
      const th = doc.createElement('th');
      th.textContent = hText;
      hRow.appendChild(th);
    }
    thead.appendChild(hRow);

    const tbody = doc.createElement('tbody');
    for (const rSpec of BATCH4_ROLE_CHECKLIST_SPECS) {
      const tr = doc.createElement('tr');
      tr.setAttribute('data-golive-role-row', rSpec.key);

      const tdRole = doc.createElement('td');
      const strongRole = doc.createElement('strong');
      strongRole.textContent = rSpec.roleLabel;
      tdRole.appendChild(strongRole);

      const tdScope = doc.createElement('td');
      tdScope.textContent = rSpec.scope;

      const tdState = doc.createElement('td');
      const chkLbl = doc.createElement('label');
      chkLbl.className = 'ops-gl-inline-check';
      const chk = doc.createElement('input');
      chk.type = 'checkbox';
      chk.checked = roleChecklistState[rSpec.key] === true;
      chk.disabled = !canEdit || savingRoleSignoffKey === rSpec.key;
      chk.setAttribute('data-golive-role-check', rSpec.key);
      chk.addEventListener('change', () => {
        handleToggleRoleSignoff(rSpec.key, chk.checked);
      });
      const chkTxt = doc.createElement('span');
      chkTxt.textContent = roleChecklistState[rSpec.key] ? 'Đã nghiệm thu' : 'Chờ nghiệm thu';
      chkLbl.append(chk, chkTxt);
      tdState.appendChild(chkLbl);

      tr.append(tdRole, tdScope, tdState);
      tbody.appendChild(tr);
    }
    roleTable.append(thead, tbody);
    roleBox.append(roleTitle, roleTable);
    b4Panel.appendChild(roleBox);

    root.appendChild(b4Panel);

    // ==================== SECTION 6: TECHNICAL TOOLS & PILOT SIMULATION (FOUNDER / IT ONLY) ====================
    if (canSeeTechTools) {
      const techSec = doc.createElement('section');
      techSec.className = 'ops-card ops-gl-section';
      techSec.setAttribute('data-section', 'tech-tools-panel');
      techSec.setAttribute('data-tech-tools-panel', 'true');

      const techHead = doc.createElement('div');
      techHead.className = 'ops-gl-sec-head';
      const techTitleWrap = doc.createElement('div');
      const techTitle = doc.createElement('h2');
      techTitle.className = 'ops-section-title';
      techTitle.textContent = 'Công cụ kỹ thuật & Dữ liệu mẫu (Chỉ Founder / IT)';
      const techSub = doc.createElement('p');
      techSub.className = 'ops-help';
      techSub.textContent = 'Khu vực tách riêng cho Founder / SuperAdmin và IT / Tech. Ẩn hoàn toàn với Sales, Quản lý, Kế toán, Sản phẩm và CTV.';
      techTitleWrap.append(techTitle, techSub);
      const techBadge = doc.createElement('span');
      techBadge.className = 'ops-fin-badge is-amber';
      techBadge.textContent = 'CHỈ FOUNDER / IT';
      techHead.append(techTitleWrap, techBadge);

      const techList = doc.createElement('div');
      techList.className = 'ops-gl-gates-list';

      // Tool 1: Backfill Customer / CTV display codes
      const bfRow = doc.createElement('div');
      bfRow.className = 'ops-gl-gate-row';
      bfRow.setAttribute('data-tech-tool', 'backfill-customer-display-codes');

      const bfMain = doc.createElement('div');
      bfMain.className = 'ops-gl-gate-main';
      const bfLbl = doc.createElement('div');
      bfLbl.className = 'ops-gl-gate-label';
      bfLbl.textContent = 'Chuẩn hóa mã hiển thị Khách lẻ (KH0001) & CTV (CTV0001)';
      const bfDesc = doc.createElement('div');
      bfDesc.className = 'ops-help';
      bfDesc.textContent = 'Cấp bổ sung mã hiển thị theo lô 100 hồ sơ qua /api/ops-customers, giữ nguyên tuyệt đối khóa kỹ thuật CUS_... và uid lịch sử.';
      bfMain.append(bfLbl, bfDesc);

      const bfMeta = doc.createElement('div');
      bfMeta.className = 'ops-gl-gate-meta';
      const bfBtn = doc.createElement('button');
      bfBtn.type = 'button';
      bfBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      bfBtn.setAttribute('data-action', 'backfill-customer-display-codes');
      bfBtn.disabled = backfillCodesBusy;
      bfBtn.textContent = backfillCodesBusy ? 'Đang chuẩn hóa...' : 'Chạy chuẩn hóa mã KH/CTV';
      bfBtn.addEventListener('click', () => handleBackfillCustomerDisplayCodes());
      bfMeta.appendChild(bfBtn);
      bfRow.append(bfMain, bfMeta);
      techList.appendChild(bfRow);

      if (backfillCodesError) {
        const bfErrBox = doc.createElement('div');
        bfErrBox.className = 'ops-alert ops-alert-red';
        bfErrBox.setAttribute('data-tech-error', 'backfill-customer-display-codes');
        bfErrBox.textContent = `Chuẩn hóa mã thất bại: ${backfillCodesError}`;
        techList.appendChild(bfErrBox);
      } else if (backfillCodesResult) {
        const bfResBox = doc.createElement('div');
        bfResBox.className = 'ops-alert ops-alert-blue';
        bfResBox.setAttribute('data-tech-result', 'backfill-customer-display-codes');
        const updKh = Number(backfillCodesResult.updatedCustomers) || 0;
        const updCtv = Number(backfillCodesResult.updatedCtvs) || 0;
        const remKh = Number(backfillCodesResult.remainingCustomers) || 0;
        const remCtv = Number(backfillCodesResult.remainingCtvs) || 0;
        const moreNote = backfillCodesResult.hasMore
          ? ` Còn lại ${remKh} KH và ${remCtv} CTV — bấm chạy tiếp để xử lý lô kế tiếp.`
          : ' Đã hoàn tất 100% mã hiển thị hiện có.';
        bfResBox.textContent = `Kết quả chuẩn hóa mã KH/CTV: +${updKh} mã KH, +${updCtv} mã CTV.${moreNote}`;
        techList.appendChild(bfResBox);
      }

      // Tool 2: Simulate Commission 2027 (Pilot — 7 steps Mục I)
      const simRow = doc.createElement('div');
      simRow.className = 'ops-gl-gate-row';
      simRow.setAttribute('data-tech-tool', 'simulate-commission-2027');

      const simMain = doc.createElement('div');
      simMain.className = 'ops-gl-gate-main';
      const simLbl = doc.createElement('div');
      simLbl.className = 'ops-gl-gate-label';
      simLbl.textContent = 'Mô phỏng Hoa hồng 2027 (Pilot — 7 bước Mục I)';
      const simDesc = doc.createElement('div');
      simDesc.className = 'ops-help';
      simDesc.textContent = 'Gọi /api/ops-commissions (action simulate_commission_2027, dataEnv: pilot) để đối soát toàn bộ 7 bước Mục I mà không ghi đè dữ liệu Live.';
      simMain.append(simLbl, simDesc);

      const simMeta = doc.createElement('div');
      simMeta.className = 'ops-gl-gate-meta';
      const simBtn = doc.createElement('button');
      simBtn.type = 'button';
      simBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      simBtn.setAttribute('data-action', 'simulate-commission-2027');
      simBtn.disabled = sim2027Busy;
      simBtn.textContent = sim2027Busy ? 'Đang chạy mô phỏng 2027...' : 'Chạy mô phỏng Hoa hồng 2027 (Pilot)';
      simBtn.addEventListener('click', () => handleSimulateCommission2027());
      simMeta.appendChild(simBtn);
      simRow.append(simMain, simMeta);
      techList.appendChild(simRow);

      if (sim2027Error) {
        const simErrBox = doc.createElement('div');
        simErrBox.className = 'ops-alert ops-alert-red';
        simErrBox.setAttribute('data-tech-error', 'simulate-commission-2027');
        simErrBox.textContent = `Mô phỏng Hoa hồng 2027 thất bại: ${sim2027Error}`;
        techList.appendChild(simErrBox);
      } else if (sim2027Result) {
        const simResWrap = doc.createElement('div');
        simResWrap.className = 'ops-gl-subblock';
        simResWrap.setAttribute('data-tech-result', 'simulate-commission-2027');

        const simRows = Array.isArray(sim2027Result.rows) ? sim2027Result.rows : [];
        const simSummary = sim2027Result.summary && typeof sim2027Result.summary === 'object'
          ? sim2027Result.summary
          : {};
        const simAdjustments = Array.isArray(sim2027Result.adjustments) ? sim2027Result.adjustments : [];

        const resHead = doc.createElement('h3');
        resHead.className = 'ops-gl-sub-title';
        resHead.textContent = `Kết quả mô phỏng Hoa hồng 2027 (Pilot · Kỳ chi: ${sim2027Result.payoutPeriod || '2027-02'})`;
        simResWrap.appendChild(resHead);

        const summaryLine = doc.createElement('div');
        summaryLine.className = 'ops-alert ops-alert-blue';
        summaryLine.setAttribute('data-sim-2027-summary', 'true');
        const rowsCnt = Number(simSummary.staffRowsCount) || simRows.length;
        const grossTotal = simSummary.totalGrossCommissionVnd ?? simRows.reduce((s, r) => s + (Number(r.grossCommissionVnd) || 0), 0);
        const retainTotal = simSummary.totalRetained5PctVnd ?? simRows.reduce((s, r) => s + (Number(r.retained5PctVnd) || 0), 0);
        const netTotal = simSummary.totalNetPayableVnd ?? simRows.reduce((s, r) => s + (Number(r.netPayableThisPeriodVnd) || 0), 0);
        summaryLine.textContent = `Tổng quan 7 bước Mục I: ${rowsCnt} dòng nhân sự · Tổng hoa hồng gộp: ${formatVndVi(grossTotal)} · Giữ lại 5%: ${formatVndVi(retainTotal)} · Thực chi kỳ này: ${formatVndVi(netTotal)}.`;
        simResWrap.appendChild(summaryLine);

        const stepsList = doc.createElement('ol');
        stepsList.className = 'ops-help';
        stepsList.setAttribute('data-sim-2027-steps', 'true');
        stepsList.style.margin = '8px 0 12px 18px';
        stepsList.style.padding = '0';
        for (const stepText of COMMISSION_2027_SEVEN_STEPS) {
          const li = doc.createElement('li');
          li.textContent = stepText;
          stepsList.appendChild(li);
        }
        simResWrap.appendChild(stepsList);

        if (simRows.length > 0) {
          const tableWrap = doc.createElement('div');
          tableWrap.className = 'ops-table-wrap';
          const tbl = doc.createElement('table');
          tbl.className = 'ops-table';
          tbl.setAttribute('data-sim-2027-table', 'true');
          const theadSim = doc.createElement('thead');
          const htrSim = doc.createElement('tr');
          for (const colLbl of [
            'Mã NV',
            'Quy chế / Tháng đặt',
            'Lợi nhuận đơn',
            'Nhóm KPI / Bậc',
            'Thưởng / Phạt',
            'Giữ lại 5%',
            'Thực chi kỳ này',
            'Trạng thái'
          ]) {
            const th = doc.createElement('th');
            th.textContent = colLbl;
            htrSim.appendChild(th);
          }
          theadSim.appendChild(htrSim);
          tbl.appendChild(theadSim);

          const tbodySim = doc.createElement('tbody');
          for (const r of simRows) {
            const tr = doc.createElement('tr');
            tr.setAttribute('data-sim-staff-id', String(r.staffId || ''));

            const cells = [
              `${r.staffId || '—'}${r.staffName ? ` · ${r.staffName}` : ''}`,
              `${r.regimeLabel || (r.regime === 'LEGACY_2026' ? '2026 cũ' : '2027 mới')} · ${r.bookingMonth || '—'}`,
              formatVndVi(r.orderProfitVnd),
              [r.kpiGroup || 'NO_KPI', r.tierLabel || (r.tierRatePct !== null && r.tierRatePct !== undefined ? `${r.tierRatePct}%` : '—')].join(' · '),
              `Vượt: ${formatVndVi(r.kpiBonusVnd || 0)} · Phạt: ${formatVndVi(r.kpiPenaltyVnd || 0)} · HD: ${formatVndVi(r.mentorBonusVnd || 0)} · QLVP: ${formatVndVi(r.branchManagerBonusVnd || 0)}`,
              formatVndVi(r.retained5PctVnd),
              formatVndVi(r.netPayableThisPeriodVnd),
              String(r.statusLabel || r.statusCode || '—')
            ];
            for (const cText of cells) {
              const td = doc.createElement('td');
              td.textContent = cText;
              tr.appendChild(td);
            }
            tbodySim.appendChild(tr);
          }
          tbl.appendChild(tbodySim);
          tableWrap.appendChild(tbl);
          simResWrap.appendChild(tableWrap);
        }

        if (simAdjustments.length > 0) {
          const adjBox = doc.createElement('div');
          adjBox.className = 'ops-alert ops-alert-amber';
          adjBox.style.marginTop = '8px';
          adjBox.textContent = `Điều chỉnh kỳ sau: ${simAdjustments.map((a) => `${a.orderCode || '—'} (${a.staffId || '—'}): ${formatVndVi(a.deltaCommissionVnd)}`).join(' · ')}`;
          simResWrap.appendChild(adjBox);
        }

        techList.appendChild(simResWrap);
      }

      techSec.append(techHead, techList);
      root.appendChild(techSec);
    }
  }

  await loadAll();

  return () => {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', onKeyDown);
  };
}
