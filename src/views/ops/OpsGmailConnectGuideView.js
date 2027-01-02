/**
 * Times Travel CTV v6.8.42 — Gmail OAuth Connection Status & Step-by-Step Guide View
 * Lazy-loaded from Menu -> Quan ly -> Cai dat ca nhan -> Ket noi Gmail & Huong dan (0 KB in CTV portal).
 * STRICT RULES: ZERO Unicode Emoji, ZERO external CDN, mobile (390px) + desktop responsive.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function createGuideIconSvg(doc, kind) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ops-gmail-guide-icon');

  const addPath = (d) => {
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };

  if (kind === 'mail') {
    addPath('M3 5.5A1.5 1.5 0 0 1 4.5 4h11A1.5 1.5 0 0 1 17 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5v-9z');
    addPath('M3.5 5.5L10 10.5l6.5-5');
  } else if (kind === 'check') {
    addPath('M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z');
    addPath('M6.8 10.2l2.2 2.2 4.3-4.6');
  } else if (kind === 'warn') {
    addPath('M10 3.2L17.2 16H2.8L10 3.2z');
    addPath('M10 8v3.6M10 14.1h.01');
  } else if (kind === 'shield') {
    addPath('M10 2.8l6 2.5v4.5c0 3.8-2.6 6.8-6 7.7-3.4-.9-6-3.9-6-7.7V5.3l6-2.5z');
    addPath('M7.5 10.2l1.8 1.8 3.4-3.6');
  } else if (kind === 'refresh') {
    addPath('M16 10a6 6 0 1 1-1.8-4.3');
    addPath('M16 4v3.2h-3.2');
  } else if (kind === 'link') {
    addPath('M8.5 11.5l3-3');
    addPath('M7 13.5l-1.5 1.5a2.5 2.5 0 0 1-3.5-3.5L3.5 10');
    addPath('M13 6.5l1.5-1.5a2.5 2.5 0 0 1 3.5 3.5L16.5 10');
  } else if (kind === 'pen') {
    addPath('M13.8 3.6l2.6 2.6-8.9 8.9-3.3.7.7-3.3 8.9-8.9z');
  } else if (kind === 'radio-checked') {
    const outer = doc.createElementNS(SVG_NS, 'circle');
    outer.setAttribute('cx', '10');
    outer.setAttribute('cy', '10');
    outer.setAttribute('r', '8');
    outer.setAttribute('fill', '#0F5132');
    outer.setAttribute('stroke', '#0F5132');
    svg.appendChild(outer);
    const tick = doc.createElementNS(SVG_NS, 'path');
    tick.setAttribute('d', 'M6.8 10.2l2.1 2.1 4.4-4.5');
    tick.setAttribute('stroke', '#FFFFFF');
    tick.setAttribute('stroke-width', '2');
    svg.appendChild(tick);
  } else if (kind === 'radio-empty') {
    const outer = doc.createElementNS(SVG_NS, 'circle');
    outer.setAttribute('cx', '10');
    outer.setAttribute('cy', '10');
    outer.setAttribute('r', '7.5');
    outer.setAttribute('fill', '#FFFFFF');
    outer.setAttribute('stroke', 'currentColor');
    svg.appendChild(outer);
  }
  return svg;
}

function buildGuideStepsForMode(isTestingModeWarning = false) {
  return [
    {
      num: 1,
      title: 'Đăng nhập Khu làm việc (/KLV)',
      desc: 'Đăng nhập Khu làm việc (/KLV) bằng tài khoản nhân sự đã được cấp quyền.'
    },
    {
      num: 2,
      title: 'Chọn đúng hộp thư @timestravel.vn',
      desc: 'Bấm nút "Kết nối Gmail công ty ngay" và chọn đúng tài khoản hộp thư công ty @timestravel.vn (ví dụ hộp thư điều hành op@timestravel.vn).'
    },
    isTestingModeWarning
      ? {
          num: 3,
          title: 'Cấp đủ 3 quyền Gmail (chế độ External – Testing)',
          desc: 'Tích chọn đủ 3 quyền (gửi email, đọc phản hồi NCC và đọc Tên hiển thị SendAs). Nếu màn hình Google hiện cảnh báo "Google chưa xác minh ứng dụng này" ở chế độ Testing -> bấm "Nâng cao" -> chọn "Đi tới ctv.timestravel.vn (không an toàn)" -> bấm "Tiếp tục".'
        }
      : {
          num: 3,
          title: 'Cấp đủ 3 quyền Gmail trên Google Workspace Internal',
          desc: 'Tích chọn đủ 3 quyền (gửi email, đọc phản hồi NCC và đọc Tên hiển thị SendAs) rồi bấm "Tiếp tục" — chế độ Google Workspace Internal hoạt động vĩnh viễn, không hiện cảnh báo chưa xác minh và không hết hạn sau 7 ngày.'
        },
    {
      num: 4,
      title: 'Kiểm tra lại trạng thái & bắt đầu gửi',
      desc: 'Quay lại trang này bấm "Kiểm tra lại trạng thái" — từ lúc này mọi email đặt phòng & trả lời NCC sẽ gửi trực tiếp bằng chính hộp thư của bạn kèm chữ ký riêng (lưu trong mục Đã gửi Gmail, tự động CC 3 địa chỉ nội bộ theo quy định).'
    }
  ];
}

const SECURITY_TIER = Object.freeze({
  key: 'security',
  badge: 'An toàn & Minh bạch',
  title: 'Bảo mật dữ liệu hộp thư',
  recommended: false,
  points: [
    'Token OAuth được mã hóa AES-256-GCM phía máy chủ Cloudflare — tuyệt đối không lưu mật khẩu Gmail.',
    'Hệ thống không bao giờ tự ý gửi thư khi nhân viên chưa bấm xác nhận gửi.',
    'Mọi thư gửi đi đều lưu trong mục Đã gửi Gmail và tự động CC 3 địa chỉ nội bộ theo quy định.'
  ]
});

const WORKSPACE_INTERNAL_TIER = Object.freeze({
  key: 'workspace_internal',
  badge: 'Đang áp dụng · 0đ phí & VĨNH VIỄN',
  title: 'Google Workspace Internal',
  recommended: true,
  points: [
    'Ứng dụng Google OAuth vận hành ở chế độ Internal trong tổ chức Google Workspace timestravel.vn.',
    'Nhân viên @timestravel.vn kết nối 1 lần dùng vĩnh viễn — không hết hạn sau 7 ngày.',
    'Không xuất hiện cảnh báo đỏ chưa xác minh ứng dụng, 0đ phí duy trì.'
  ]
});

const EXTERNAL_TESTING_TIER = Object.freeze({
  key: 'external_testing',
  badge: 'Đang chạy · Gia hạn 1 chạm mỗi 7 ngày',
  title: 'External – Testing',
  recommended: false,
  points: [
    'Hiện ứng dụng đang ở chế độ External – Testing (hết hạn sau 7 ngày, bấm gia hạn 1 chạm).',
    'Khi hết hạn, nhân viên chỉ cần bấm "Gia hạn kết nối Gmail ngay" ở mục 1 mất khoảng 10 giây.',
    'Quản trị viên nên chuyển OAuth Consent Screen sang chế độ Google Workspace Internal trong tổ chức timestravel.vn để dùng vĩnh viễn 0đ phí.'
  ]
});

const BASE_FAQ_ITEMS = Object.freeze([
  {
    id: 'popup_blocked',
    q: 'Trình duyệt chặn cửa sổ bật lên (Popup Blocked)',
    a: 'Nếu trình duyệt chặn cửa sổ đăng nhập Google, hãy cho phép bật cửa sổ cho ctv.timestravel.vn ở thanh địa chỉ hoặc bấm vào liên kết "Mở trang đăng nhập Google trong tab mới" hiện ngay bên dưới nút kết nối.'
  },
  {
    id: 'wrong_domain',
    q: 'Chọn nhầm tài khoản @gmail.com thay vì @timestravel.vn',
    a: 'Hệ thống chỉ chấp nhận hộp thư công ty đuôi @timestravel.vn để đảm bảo nhận diện thương hiệu và chống giả mạo (lỗi INVALID_COMPANY_MAILBOX). Hãy bấm kết nối lại và chọn đúng tài khoản @timestravel.vn của bạn.'
  },
  {
    id: 'missing_refresh_token',
    q: 'Gặp lỗi MISSING_REFRESH_TOKEN khi kết nối lại',
    a: 'Lỗi xảy ra khi Google không cấp lại mã làm mới trong lần ủy quyền lại. Hãy mở myaccount.google.com/permissions, thu hồi quyền ứng dụng Times Travel cũ rồi quay lại bấm "Kết nối Gmail công ty ngay (1 chạm)" để cấp quyền sạch.'
  }
]);

function buildFaqItemsForMode(isTestingModeWarning = false) {
  const modeSpecificItem = isTestingModeWarning
    ? {
        id: 'expired_7_days',
        q: 'Kết nối hết hạn sau 7 ngày (chế độ External – Testing)',
        a: 'Hiện ứng dụng đang ở chế độ External – Testing nên token tự hết hạn sau 7 ngày. Nhân viên chỉ cần bấm "Gia hạn kết nối Gmail ngay" (1 chạm, mất 10 giây), hoặc Quản trị viên chuyển OAuth Consent Screen sang Google Workspace Internal trong tổ chức timestravel.vn để dùng vĩnh viễn 0đ phí.'
      }
    : {
        id: 'op_desk_send_as',
        q: 'Hiển thị đúng tên "Op Timestravel" khi gửi từ hộp thư op@timestravel.vn',
        a: 'Khi kết nối hộp thư op@timestravel.vn (Ngọc Bích / Bộ phận Điều hành), hãy tích chọn đủ cả 3 quyền (Gửi email, Đọc phản hồi NCC và Đọc tên hiển thị SendAs). Trong Gmail -> Cài đặt -> Tài khoản -> Gửi thư bằng địa chỉ, đặt Tên hiển thị Gmail là "Op Timestravel" để người nhận luôn thấy "Op Timestravel <op@timestravel.vn>".'
      };
  return [...BASE_FAQ_ITEMS, modeSpecificItem];
}

function resolveGuideModeFlags(status = {}) {
  const connected = Boolean(status?.connected);
  const mailboxes = Array.isArray(status?.mailboxes) ? status.mailboxes : [];
  const activeMailbox = status?.primaryMailbox || mailboxes[0] || null;
  const isTestingModeWarning = Boolean(
    status?.tokenHealth?.isTestingModeWarning === true
    || activeMailbox?.tokenHealthWarning === true
  );
  const workspaceInternalConfigured = Boolean(
    !isTestingModeWarning
    && (
      status?.emailReadiness?.workspaceInternalConfigured === true
      || status?.tokenHealth?.workspaceInternalConfigured === true
      || connected
    )
  );
  return {
    connected,
    isTestingModeWarning,
    workspaceInternalConfigured
  };
}

function formatDateTimeShort(iso) {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(raw);
  if (m) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
  return raw;
}

const STEP_STATUS_META = Object.freeze({
  PASS: { text: 'ĐẠT', bg: '#ECFDF5', color: '#065F46', border: '#A7F3D0' },
  BLOCKED: { text: 'CHẶN', bg: '#FEF2F2', color: '#991B1B', border: '#FECACA' },
  PENDING: { text: 'CHỜ', bg: '#FFFBEB', color: '#92400E', border: '#FCD34D' }
});

function buildFallbackEmailReadiness(status = {}) {
  const oauthConfigured = status?.oauthConfigured !== false;
  const mailboxes = Array.isArray(status?.mailboxes) ? status.mailboxes : [];
  const gmailSendMode = String(status?.gmailSendMode || 'preview_only');
  const { connected, isTestingModeWarning, workspaceInternalConfigured } = resolveGuideModeFlags(status);
  const audienceDetail = workspaceInternalConfigured
    ? 'Đã kích hoạt Google Workspace Internal (0đ, vĩnh viễn không hết hạn 7 ngày).'
    : (isTestingModeWarning
      ? 'Hiện ứng dụng đang ở chế độ External – Testing (hết hạn sau 7 ngày, bấm gia hạn 1 chạm) — Quản trị viên chuyển sang Google Workspace Internal trong tổ chức timestravel.vn để dùng vĩnh viễn 0đ.'
      : 'Chưa xác nhận cấu hình Google Workspace Internal — Quản trị viên kiểm tra OAuth Client trong tổ chức timestravel.vn để dùng vĩnh viễn 0đ.');
  const steps = [
    {
      id: 'OAUTH_MASTER_KEY',
      label: 'Khóa mã hóa AES-256-GCM bảo mật',
      status: oauthConfigured ? 'PASS' : 'BLOCKED',
      detail: oauthConfigured ? 'Đã cấu hình khóa mã hóa OAuth.' : 'Chưa cấu hình khóa mã hóa OAuth phía máy chủ.'
    },
    {
      id: 'OAUTH_CLIENT_CONFIG',
      label: 'Thông số Google OAuth Client',
      status: oauthConfigured ? 'PASS' : 'BLOCKED',
      detail: oauthConfigured ? 'Đã cấu hình Client ID / Secret.' : 'Chưa cấu hình đầy đủ thông số Google OAuth phía máy chủ.'
    },
    {
      id: 'WORKSPACE_INTERNAL_AUDIENCE',
      label: 'Chế độ Google Workspace Internal (0đ, vĩnh viễn)',
      status: workspaceInternalConfigured ? 'PASS' : 'PENDING',
      detail: audienceDetail
    },
    {
      id: 'STAFF_MAILBOX_CONNECTED',
      label: 'Hộp thư nhân viên @timestravel.vn đã kết nối',
      status: connected ? 'PASS' : 'PENDING',
      detail: connected ? `Đã kết nối ${mailboxes.length} hộp thư công ty @timestravel.vn.` : 'Nhân viên @timestravel.vn chưa bấm kết nối hộp thư'
    },
    {
      id: 'GMAIL_LIVE_SEND_MODE',
      label: 'Chế độ gửi email thật (Live)',
      status: gmailSendMode === 'live' ? 'PASS' : 'PENDING',
      detail: gmailSendMode === 'live'
        ? 'Đã bật gửi thật (gmailSendMode = live).'
        : `Đang tắt gửi thật (gmailSendMode = ${gmailSendMode})`
    }
  ];
  const firstPending = steps.find((s) => s.status !== 'PASS');
  const blockedAtStep = firstPending ? firstPending.id : 'NONE_READY';
  return {
    hasMasterKey: oauthConfigured,
    hasOauthClient: oauthConfigured,
    gmailSendMode,
    requiredDomain: String(status?.requiredDomain || '@timestravel.vn'),
    workspaceInternalConfigured,
    isTestingModeWarning,
    connectedMailboxCount: mailboxes.length,
    steps,
    blockedAtStep,
    nextActionVi: blockedAtStep === 'NONE_READY'
      ? 'Cổng Gmail Internal @timestravel.vn đã sẵn sàng gửi thật.'
      : 'Hoàn tất các bước còn chờ để kích hoạt gửi email thật vĩnh viễn 0đ.'
  };
}

function createStepStatusBadge(doc, statusKey) {
  const key = String(statusKey || 'PENDING').toUpperCase();
  const meta = STEP_STATUS_META[key] || STEP_STATUS_META.PENDING;
  const pill = doc.createElement('span');
  pill.className = 'ops-gmail-guide-pill';
  pill.setAttribute('data-step-status', key);
  pill.style.background = meta.bg;
  pill.style.color = meta.color;
  pill.style.border = `1px solid ${meta.border}`;
  pill.style.flexShrink = '0';
  pill.textContent = meta.text;
  return pill;
}

function createBlockedSummaryBadge(doc, blockedAtStep) {
  const isReady = blockedAtStep === 'NONE_READY';
  const badge = doc.createElement('span');
  badge.className = `ops-gmail-guide-pill ${isReady ? 'is-ok' : 'is-warn'}`;
  badge.setAttribute('data-blocked-at-step', String(blockedAtStep || 'UNKNOWN'));
  badge.style.whiteSpace = 'normal';
  badge.style.overflowWrap = 'anywhere';
  badge.textContent = isReady ? 'Sẵn sàng Live (0 điểm chặn)' : `Đang dừng ở bước: ${blockedAtStep}`;
  return badge;
}

function createAcceptanceStepsList(doc, steps = []) {
  const list = doc.createElement('ul');
  list.style.listStyle = 'none';
  list.style.margin = '0';
  list.style.padding = '0';
  list.style.display = 'flex';
  list.style.flexDirection = 'column';
  list.style.gap = '7px';

  for (const st of steps) {
    const li = doc.createElement('li');
    li.setAttribute('data-acceptance-step', String(st.id || ''));
    li.style.display = 'flex';
    li.style.alignItems = 'flex-start';
    li.style.gap = '8px';
    li.style.padding = '7px 8px';
    li.style.borderRadius = '8px';
    li.style.background = '#FAFAFB';
    li.style.border = '1px solid var(--ops-border, #E8E2DA)';
    li.style.minWidth = '0';

    const statusKey = st.status || (st.done ? 'PASS' : 'PENDING');
    li.appendChild(createStepStatusBadge(doc, statusKey));

    const content = doc.createElement('div');
    content.style.display = 'flex';
    content.style.flexDirection = 'column';
    content.style.gap = '2px';
    content.style.minWidth = '0';
    content.style.flex = '1';

    const labelEl = doc.createElement('div');
    labelEl.style.fontSize = '12.5px';
    labelEl.style.fontWeight = '700';
    labelEl.style.color = 'var(--ops-ink, #111827)';
    labelEl.style.lineHeight = '1.4';
    labelEl.style.overflowWrap = 'anywhere';
    labelEl.textContent = String(st.label || st.title || st.id || '');

    const detailEl = doc.createElement('div');
    detailEl.style.fontSize = '12px';
    detailEl.style.color = 'var(--ops-muted, #6B7280)';
    detailEl.style.lineHeight = '1.45';
    detailEl.style.overflowWrap = 'anywhere';
    detailEl.textContent = String(st.detail || '');

    content.append(labelEl, detailEl);
    li.appendChild(content);
    list.appendChild(li);
  }
  return list;
}

export function mountOpsGmailConnectGuideView(container, ctx = {}, _params = {}) {
  const doc = ctx?.doc || container?.ownerDocument || document;
  const win = ctx?.window || doc.defaultView || globalThis.window;
  if (!container) return () => {};
  container.innerHTML = '';

  const actor = ctx?.actor || ctx?.bootstrap?.actor || {};
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const isPersonaReadOnly = Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'founder'
  );
  const isCtvSession = Boolean(
    actor.isCtv === true
    || String(actor.staffRole || actor.role || '').toLowerCase() === 'ctv'
    || String(actor.pilotPersonaActive || '').toLowerCase() === 'ctv'
  );
  // T23-M16 + [16.1]: Strictly real Founder/SuperAdmin ONLY (NEVER Persona, NEVER Accountant/Sales/Manager)
  const canViewTechnicalAdmin = Boolean(
    !isPersonaReadOnly
    && actor.isPersonaPreview !== true
    && !String(actor.pilotPersonaActive || '').trim()
    && actor.canViewTechnicalAdmin === true
  );

  let destroyed = false;
  let loadSeq = 0;
  let acceptanceSeq = 0;
  let activeAbortCtrl = null;
  let latestStatus = null;
  let selectedMailboxEmail = '';
  let oauthPopupOpenedAt = 0;
  let lastFocusRefreshAt = 0;
  const preferredStorageKey = actorEmail
    ? `tt_ops_preferred_mailbox_${actorEmail}`
    : 'tt_ops_preferred_mailbox_default';
  const quickSendDraft = {
    to: 'book.timestravel@gmail.com',
    subject: '[Times Travel Web] Kiểm tra gửi email thật từ web',
    bodyText: 'Mail này được gửi từ chính web'
  };

  function readCachedPreferredMailbox() {
    try {
      const storage = win && win.localStorage;
      if (!storage || typeof storage.getItem !== 'function') return '';
      return String(storage.getItem(preferredStorageKey) || '').trim().toLowerCase();
    } catch (_) {
      return '';
    }
  }

  function writeCachedPreferredMailbox(email) {
    try {
      const storage = win && win.localStorage;
      if (!storage || typeof storage.setItem !== 'function') return;
      if (email) storage.setItem(preferredStorageKey, email);
    } catch (_) {
      // Ignore storage quota or private-mode restrictions
    }
  }

  function normalizeMailboxEmail(mb) {
    if (!mb) return '';
    if (typeof mb === 'string') return mb.trim().toLowerCase();
    return String(mb.companyEmail || mb.email || '').trim().toLowerCase();
  }

  function resolveInitialSelectedMailbox(status) {
    const mailboxes = Array.isArray(status?.mailboxes) ? status.mailboxes : [];
    const available = mailboxes.map(normalizeMailboxEmail).filter(Boolean);
    const has = (addr) => Boolean(addr && available.includes(addr));

    const serverPreferred = String(status?.preferredMailboxEmail || '').trim().toLowerCase();
    if (has(serverPreferred)) return serverPreferred;

    const primaryAddr = normalizeMailboxEmail(status?.primaryMailbox);
    if (has(primaryAddr)) return primaryAddr;

    const cached = readCachedPreferredMailbox();
    if (has(cached)) return cached;

    const selectedEntry = mailboxes.find((m) => m && typeof m === 'object' && m.isSelected === true);
    const selectedEntryAddr = normalizeMailboxEmail(selectedEntry);
    if (has(selectedEntryAddr)) return selectedEntryAddr;

    return available[0] || primaryAddr || serverPreferred || '';
  }

  function resolveSelected(status) {
    const mailboxes = Array.isArray(status?.mailboxes) ? status.mailboxes : [];
    const available = mailboxes.map(normalizeMailboxEmail).filter(Boolean);
    if (selectedMailboxEmail && available.includes(selectedMailboxEmail)) {
      return selectedMailboxEmail;
    }
    return resolveInitialSelectedMailbox(status);
  }

  async function selectMailboxOneTap(companyEmail) {
    const cleanEmail = String(companyEmail || '').trim().toLowerCase();
    if (!cleanEmail || destroyed) return;

    selectedMailboxEmail = cleanEmail;
    writeCachedPreferredMailbox(cleanEmail);

    if (latestStatus && typeof latestStatus === 'object') {
      const nextMailboxes = Array.isArray(latestStatus.mailboxes)
        ? latestStatus.mailboxes.map((mb) => {
          const addr = normalizeMailboxEmail(mb);
          if (typeof mb === 'string') return { companyEmail: addr, isSelected: addr === cleanEmail };
          return { ...mb, isSelected: addr === cleanEmail };
        })
        : [];
      const nextPrimary = nextMailboxes.find((mb) => normalizeMailboxEmail(mb) === cleanEmail)
        || latestStatus.primaryMailbox
        || nextMailboxes[0]
        || null;
      latestStatus = {
        ...latestStatus,
        preferredMailboxEmail: cleanEmail,
        primaryMailbox: nextPrimary,
        mailboxes: nextMailboxes
      };
      renderStatusSection(latestStatus);
    }

    if (!isPersonaReadOnly && typeof ctx?.client?.setPreferredMailbox === 'function') {
      try {
        await ctx.client.setPreferredMailbox(cleanEmail);
        if (destroyed) return;
        if (selectedMailboxEmail === cleanEmail) {
          ctx.onToast?.(`Đã chọn hộp thư gửi mặc định: ${cleanEmail}`, 'success');
        }
      } catch (err) {
        if (destroyed) return;
        showFeedback('amber', err?.message || `Không thể lưu lựa chọn hộp thư ${cleanEmail} lên máy chủ.`);
      }
    }
  }

  const wrap = doc.createElement('div');
  wrap.className = 'ops-gmail-guide-shell';
  wrap.setAttribute('data-gmail-connect-guide-view', 'true');

  // Header
  const header = doc.createElement('div');
  header.className = 'ops-gmail-guide-head';
  const eyebrow = doc.createElement('p');
  eyebrow.className = 'ops-eyebrow';
  eyebrow.textContent = 'CÀI ĐẶT CÁ NHÂN / KẾT NỐI GMAIL';
  const title = doc.createElement('h1');
  title.className = 'ops-page-title';
  title.textContent = 'Kết nối Gmail công ty & Hướng dẫn';
  const subtitle = doc.createElement('p');
  subtitle.className = 'ops-page-sub';
  subtitle.textContent = 'Kết nối trực tiếp hộp thư @timestravel.vn để gửi booking và đồng bộ phản hồi nhà cung cấp ngay trong Khu làm việc.';
  header.append(eyebrow, title, subtitle);

  if (isCtvSession) {
    const blocked = doc.createElement('div');
    blocked.className = 'ops-alert ops-alert-red';
    blocked.textContent = 'Tài khoản CTV không có quyền kết nối hộp thư công ty @timestravel.vn.';
    wrap.append(header, blocked);
    container.appendChild(wrap);
    return () => { destroyed = true; };
  }

  // Feedback banner
  const feedbackBox = doc.createElement('div');
  feedbackBox.hidden = true;

  function showFeedback(kind, msg, fallbackAuthUrl = '') {
    feedbackBox.hidden = !msg;
    feedbackBox.className = `ops-alert ops-alert-${kind}`;
    feedbackBox.innerHTML = '';
    if (!msg) return;
    const txt = doc.createElement('div');
    txt.textContent = msg;
    feedbackBox.appendChild(txt);
    if (fallbackAuthUrl) {
      const linkRow = doc.createElement('div');
      linkRow.style.marginTop = '8px';
      const anchor = doc.createElement('a');
      anchor.href = fallbackAuthUrl;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.className = 'ops-btn ops-btn-primary ops-btn-sm';
      anchor.setAttribute('data-gmail-fallback-link', 'true');
      anchor.textContent = 'Mở trang đăng nhập Google trong tab mới';
      linkRow.appendChild(anchor);
      feedbackBox.appendChild(linkRow);
    }
  }

  // ==================== SECTION 1: LIVE CONNECTION STATUS ====================
  const statusCard = doc.createElement('section');
  statusCard.className = 'ops-gmail-guide-card';
  statusCard.setAttribute('data-gmail-section', 'status');

  const statusHead = doc.createElement('div');
  statusHead.className = 'ops-gmail-guide-section-head';
  const statusTitleWrap = doc.createElement('div');
  statusTitleWrap.className = 'ops-gmail-guide-title-row';
  statusTitleWrap.appendChild(createGuideIconSvg(doc, 'mail'));
  const statusTitle = doc.createElement('h2');
  statusTitle.className = 'ops-gmail-guide-section-title';
  statusTitle.textContent = '1. Trạng thái hộp thư hiện tại';
  statusTitleWrap.appendChild(statusTitle);
  statusHead.appendChild(statusTitleWrap);

  const statusBody = doc.createElement('div');
  statusBody.className = 'ops-gmail-guide-status-body';
  statusBody.setAttribute('data-gmail-status-body', 'true');
  statusBody.innerHTML = '<div class="ops-loading-box">Đang kiểm tra trạng thái kết nối Gmail...</div>';

  statusCard.append(statusHead, statusBody);

  async function triggerOAuthConnect(btnEl, { clearHint = false } = {}) {
    if (isPersonaReadOnly) {
      showFeedback('amber', 'Chế độ xem thử vai trò (chỉ đọc) không thể thực hiện kết nối OAuth.');
      return;
    }
    if (!ctx?.client || typeof ctx.client.startGmailOAuth !== 'function') {
      showFeedback('red', 'Trình khách chưa hỗ trợ khởi tạo kết nối Gmail OAuth.');
      return;
    }
    feedbackBox.hidden = true;
    const prevLabel = btnEl.textContent;
    btnEl.disabled = true;
    btnEl.textContent = 'Đang mở trang đăng nhập Google...';
    try {
      const shouldUseLoginHint = !clearHint && !Boolean(latestStatus?.connected) && actorEmail.endsWith('@timestravel.vn');
      const res = await ctx.client.startGmailOAuth({
        mailboxScope: 'personal',
        loginHint: shouldUseLoginHint ? actorEmail : ''
      });
      if (destroyed) return;
      const authUrl = String(res?.authorizeUrl || '').trim();
      if (!authUrl) {
        throw new Error('Máy chủ không trả về đường dẫn ủy quyền Google OAuth.');
      }
      oauthPopupOpenedAt = Date.now();
      let opened = null;
      try {
        if (win && typeof win.open === 'function') {
          opened = win.open(authUrl, 'tt_gmail_oauth', 'width=560,height=720,noopener,noreferrer');
        }
      } catch (_) {
        opened = null;
      }
      if (opened) {
        const { isTestingModeWarning } = resolveGuideModeFlags(latestStatus || {});
        showFeedback(
          'blue',
          isTestingModeWarning
            ? 'Đã mở cửa sổ chọn tài khoản Google (chế độ External – Testing). Chọn đúng hộp thư công ty @timestravel.vn (ví dụ op@timestravel.vn), tích đủ 3 quyền (gửi, đọc phản hồi NCC, đọc Tên hiển thị SendAs). Nếu hiện cảnh báo chưa xác minh, bấm "Nâng cao" -> "Đi tới ctv.timestravel.vn" -> "Tiếp tục".'
            : 'Đã mở cửa sổ chọn tài khoản Google. Chọn đúng hộp thư công ty @timestravel.vn (ví dụ op@timestravel.vn, founder@timestravel.vn — không chọn @gmail.com) và tích đủ 3 quyền (gửi, đọc phản hồi NCC, đọc Tên hiển thị SendAs). Sau khi bấm Tiếp tục, trang này sẽ tự cập nhật hoặc bạn bấm "Kiểm tra lại trạng thái".',
          authUrl
        );
      } else {
        showFeedback(
          'amber',
          'Trình duyệt vừa chặn cửa sổ bật lên. Vui lòng bấm nút bên dưới để mở trang chọn tài khoản Google và chọn đúng hộp thư công ty @timestravel.vn.',
          authUrl
        );
      }
      ctx.onToast?.('Đã tạo phiên kết nối Gmail công ty.', 'info');
    } catch (err) {
      if (destroyed) return;
      const code = String(err?.code || '');
      if (code === 'GOOGLE_OAUTH_NOT_CONFIGURED' || code.endsWith('_MASTER_KEY')) {
        showFeedback('amber', 'Máy chủ chưa hoàn tất cấu hình thông số Google OAuth. Vui lòng báo Quản trị viên hệ thống.');
      } else if (code === 'OAUTH_CONNECT_FORBIDDEN') {
        showFeedback('red', 'Tài khoản hiện tại chưa được cấp quyền kết nối hộp thư công ty.');
      } else {
        showFeedback('red', err?.message || 'Không thể khởi tạo kết nối Gmail OAuth.');
      }
    } finally {
      if (!destroyed) {
        btnEl.disabled = false;
        btnEl.textContent = prevLabel;
      }
    }
  }

  async function triggerSendTestEmail(btnEl, customPayload = {}) {
    if (isPersonaReadOnly) {
      showFeedback('amber', 'Chế độ xem thử vai trò (chỉ đọc) không thể gửi thử email.');
      return;
    }
    if (!ctx?.client || typeof ctx.client.sendTestSignatureEmail !== 'function') {
      showFeedback('amber', 'Chức năng gửi thử email kiểm tra hiện chưa sẵn sàng.');
      return;
    }
    feedbackBox.hidden = true;
    const prevLabel = btnEl.textContent;
    btnEl.disabled = true;
    btnEl.textContent = 'Đang gửi email thật qua Gmail...';
    try {
      const res = await ctx.client.sendTestSignatureEmail(customPayload || {});
      if (destroyed) return;
      showFeedback('blue', res?.message || 'Đã gửi thử email kiểm tra thành công.');
      ctx.onToast?.('Đã gửi email thật từ web thành công.', 'success');
    } catch (err) {
      if (!destroyed) {
        showFeedback('red', err?.message || 'Không thể gửi thử email kiểm tra.');
      }
    } finally {
      if (!destroyed) {
        btnEl.disabled = false;
        btnEl.textContent = prevLabel;
      }
    }
  }

  function renderStatusSection(status) {
    statusBody.innerHTML = '';
    const connected = Boolean(status?.connected);
    const mailboxes = Array.isArray(status?.mailboxes) ? status.mailboxes : [];
    const selectedEmail = resolveSelected(status);
    selectedMailboxEmail = selectedEmail;
    const activeMailbox = mailboxes.find((mb) => normalizeMailboxEmail(mb) === selectedEmail)
      || status?.primaryMailbox
      || mailboxes[0]
      || null;
    const displayEmail = selectedEmail || normalizeMailboxEmail(activeMailbox);
    const isTestingWarning = Boolean(status?.tokenHealth?.isTestingModeWarning || activeMailbox?.tokenHealthWarning);
    const warningMsg = String(status?.tokenHealth?.warningMessage || activeMailbox?.tokenHealthMessage || '').trim();
    const permanentRec = String(
      status?.tokenHealth?.permanentModeRecommended
      || 'Google Workspace Internal (0đ phí, vĩnh viễn không hết hạn 7 ngày)'
    );
    const oauthConfigured = status?.oauthConfigured !== false;
    const canConnect = !isPersonaReadOnly && status?.canConnect !== false;

    const stateKey = !connected
      ? 'not_connected'
      : (isTestingWarning ? 'connected_testing' : 'connected_permanent');
    statusBody.setAttribute('data-gmail-connection-state', stateKey);

    const statusRow = doc.createElement('div');
    statusRow.className = 'ops-gmail-guide-status-row';

    const badge = doc.createElement('div');
    badge.className = `ops-gmail-guide-badge ${
      stateKey === 'connected_permanent'
        ? 'is-connected'
        : (stateKey === 'connected_testing' ? 'is-warning' : 'is-disconnected')
    }`;
    badge.setAttribute('data-gmail-status-badge', stateKey);

    if (stateKey === 'connected_permanent') {
      badge.appendChild(createGuideIconSvg(doc, 'check'));
      const txt = doc.createElement('span');
      txt.textContent = `Đã kết nối · Đang chọn gửi: ${displayEmail} (Ổn định lâu dài)`;
      badge.appendChild(txt);
    } else if (stateKey === 'connected_testing') {
      badge.appendChild(createGuideIconSvg(doc, 'warn'));
      const txt = doc.createElement('span');
      txt.textContent = `Đã kết nối · Đang chọn gửi: ${displayEmail} — Cảnh báo chế độ Testing (cần gia hạn mỗi 7 ngày)`;
      badge.appendChild(txt);
    } else {
      badge.appendChild(createGuideIconSvg(doc, 'mail'));
      const txt = doc.createElement('span');
      txt.textContent = `Chưa kết nối hộp thư ${status?.requiredDomain || '@timestravel.vn'}`;
      badge.appendChild(txt);
    }
    statusRow.appendChild(badge);
    statusBody.appendChild(statusRow);

    if (isPersonaReadOnly) {
      const roNote = doc.createElement('div');
      roNote.className = 'ops-alert ops-alert-amber';
      roNote.textContent = 'Đang ở chế độ xem thử vai trò (chỉ đọc): bạn xem được trạng thái hộp thư và hướng dẫn, các nút kết nối OAuth và gửi thử được khóa an toàn.';
      statusBody.appendChild(roNote);
    }

    if (!oauthConfigured) {
      const cfgWarn = doc.createElement('div');
      cfgWarn.className = 'ops-alert ops-alert-amber';
      cfgWarn.textContent = 'Máy chủ chưa cấu hình đủ thông số Google OAuth (Client ID / Secret / Master Key). Hãy liên hệ Quản trị viên để kích hoạt.';
      statusBody.appendChild(cfgWarn);
    } else if (!canConnect && !isPersonaReadOnly) {
      const permWarn = doc.createElement('div');
      permWarn.className = 'ops-alert ops-alert-amber';
      permWarn.textContent = 'Tài khoản đăng nhập hiện tại chưa có quyền kết nối hộp thư công ty @timestravel.vn (liên hệ Quản trị viên cấp quyền nhân sự nội bộ).';
      statusBody.appendChild(permWarn);
    }

    if (stateKey === 'connected_testing') {
      const warnBox = doc.createElement('div');
      warnBox.className = 'ops-alert ops-alert-amber';
      warnBox.textContent = warningMsg
        ? `${warningMsg} Khuyến nghị: ${permanentRec}.`
        : `Ứng dụng Google OAuth đang ở chế độ Testing (tự thu hồi sau 7 ngày). Khuyến nghị chuyển sang ${permanentRec}.`;
      statusBody.appendChild(warnBox);
    } else if (stateKey === 'not_connected') {
      const infoNote = doc.createElement('p');
      infoNote.className = 'ops-gmail-guide-muted';
      infoNote.textContent = `Kết nối hộp thư công ty ${status?.requiredDomain || '@timestravel.vn'} để gửi booking trực tiếp bằng chính email của bạn (tự động gắn chữ ký riêng và CC 3 địa chỉ nội bộ).`;
      statusBody.appendChild(infoNote);
    }

    // Action Buttons
    const actionsRow = doc.createElement('div');
    actionsRow.className = 'ops-gmail-guide-actions';

    if (stateKey === 'not_connected') {
      const connectBtn = doc.createElement('button');
      connectBtn.type = 'button';
      connectBtn.className = 'ops-btn ops-btn-primary';
      connectBtn.setAttribute('data-gmail-action', 'connect');
      connectBtn.disabled = !canConnect || !oauthConfigured;
      connectBtn.appendChild(createGuideIconSvg(doc, 'link'));
      connectBtn.appendChild(doc.createTextNode('Kết nối Gmail công ty ngay (1 chạm)'));
      connectBtn.addEventListener('click', () => triggerOAuthConnect(connectBtn, { clearHint: false }));
      actionsRow.appendChild(connectBtn);
    } else if (stateKey === 'connected_testing') {
      const renewBtn = doc.createElement('button');
      renewBtn.type = 'button';
      renewBtn.className = 'ops-btn ops-btn-primary';
      renewBtn.setAttribute('data-gmail-action', 'renew');
      renewBtn.disabled = !canConnect || !oauthConfigured;
      renewBtn.appendChild(createGuideIconSvg(doc, 'refresh'));
      renewBtn.appendChild(doc.createTextNode('Gia hạn kết nối Gmail ngay'));
      renewBtn.addEventListener('click', () => triggerOAuthConnect(renewBtn, { clearHint: true }));
      actionsRow.appendChild(renewBtn);
    } else {
      const reconnectBtn = doc.createElement('button');
      reconnectBtn.type = 'button';
      reconnectBtn.className = 'ops-btn ops-btn-outline';
      reconnectBtn.setAttribute('data-gmail-action', 'connect');
      reconnectBtn.disabled = !canConnect || !oauthConfigured;
      reconnectBtn.appendChild(createGuideIconSvg(doc, 'link'));
      reconnectBtn.appendChild(doc.createTextNode('Kết nối thêm hộp thư @timestravel.vn'));
      reconnectBtn.addEventListener('click', () => triggerOAuthConnect(reconnectBtn, { clearHint: true }));
      actionsRow.appendChild(reconnectBtn);
    }

    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'ops-btn ops-btn-outline';
    refreshBtn.setAttribute('data-gmail-action', 'refresh');
    refreshBtn.appendChild(createGuideIconSvg(doc, 'refresh'));
    refreshBtn.appendChild(doc.createTextNode('Kiểm tra lại trạng thái'));
    refreshBtn.addEventListener('click', () => loadStatus(true));
    actionsRow.appendChild(refreshBtn);

    if (connected) {
      const testBtn = doc.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'ops-btn ops-btn-outline';
      testBtn.setAttribute('data-gmail-action', 'send-test');
      testBtn.disabled = isPersonaReadOnly;
      testBtn.appendChild(createGuideIconSvg(doc, 'mail'));
      testBtn.appendChild(doc.createTextNode('Gửi thử email kiểm tra'));
      testBtn.addEventListener('click', () => triggerSendTestEmail(testBtn, { senderCompanyEmail: displayEmail }));
      actionsRow.appendChild(testBtn);
    }

    const sigLinkBtn = doc.createElement('button');
    sigLinkBtn.type = 'button';
    sigLinkBtn.className = 'ops-btn ops-btn-outline';
    sigLinkBtn.setAttribute('data-gmail-action', 'open-signature');
    sigLinkBtn.appendChild(createGuideIconSvg(doc, 'pen'));
    sigLinkBtn.appendChild(doc.createTextNode('Mở cài đặt Chữ ký email'));
    sigLinkBtn.addEventListener('click', () => {
      if (typeof ctx.navigate === 'function') ctx.navigate('email-signature', {});
    });
    actionsRow.appendChild(sigLinkBtn);

    statusBody.appendChild(actionsRow);

    // Authorized mailboxes 1-tap selectable list when connected
    if (mailboxes.length > 0) {
      const listEl = doc.createElement('div');
      listEl.className = 'ops-gmail-guide-mailbox-list';
      listEl.setAttribute('data-gmail-mailbox-list', 'true');
      listEl.setAttribute('role', 'radiogroup');
      listEl.setAttribute('aria-label', 'Chọn hộp thư muốn liên kết gửi đi');

      const listHead = doc.createElement('div');
      listHead.className = 'ops-gmail-guide-mailbox-head';
      const listHeading = doc.createElement('div');
      listHeading.className = 'ops-gmail-guide-mailbox-heading';
      listHeading.textContent = 'Chọn hộp thư muốn liên kết gửi đi (1 chạm):';
      const listSub = doc.createElement('p');
      listSub.className = 'ops-gmail-guide-muted';
      listSub.textContent = 'Chạm trực tiếp vào hộp thư bất kỳ để đặt làm email gửi mặc định cho cả Gửi NCC & Gửi khách.';
      listHead.append(listHeading, listSub);
      listEl.appendChild(listHead);

      for (const mb of mailboxes) {
        const mbEmail = normalizeMailboxEmail(mb);
        if (!mbEmail) continue;
        const isSelected = mbEmail === displayEmail;

        const row = doc.createElement('button');
        row.type = 'button';
        row.className = `ops-gmail-guide-mailbox-item is-selectable${isSelected ? ' is-selected' : ''}`;
        row.setAttribute('role', 'radio');
        row.setAttribute('aria-checked', isSelected ? 'true' : 'false');
        row.setAttribute('data-gmail-mailbox-option', mbEmail);
        row.setAttribute('data-selected', isSelected ? 'true' : 'false');
        row.disabled = isPersonaReadOnly;

        const leftWrap = doc.createElement('div');
        leftWrap.className = 'ops-gmail-guide-mailbox-left';

        const radioWrap = doc.createElement('span');
        radioWrap.className = 'ops-gmail-guide-mailbox-radio';
        radioWrap.appendChild(createGuideIconSvg(doc, isSelected ? 'radio-checked' : 'radio-empty'));

        const info = doc.createElement('div');
        info.className = 'ops-gmail-guide-mailbox-info';
        const addr = doc.createElement('strong');
        addr.textContent = mbEmail;
        const meta = doc.createElement('span');
        meta.className = 'ops-gmail-guide-muted';
        const scopeText = mb.mailboxScope === 'shared_desk' ? 'Hộp thư dùng chung' : 'Hộp thư cá nhân';
        const timePart = mb.updatedAt ? ` · Cập nhật ${formatDateTimeShort(mb.updatedAt)}` : '';
        meta.textContent = `${scopeText}${timePart}`;
        info.append(addr, meta);
        leftWrap.append(radioWrap, info);

        const rightWrap = doc.createElement('div');
        rightWrap.className = 'ops-gmail-guide-mailbox-actions';

        const healthTag = doc.createElement('span');
        healthTag.className = `ops-gmail-guide-pill ${mb.tokenHealthWarning ? 'is-warn' : 'is-ok'}`;
        healthTag.textContent = mb.tokenHealthWarning ? 'Testing (7 ngày)' : 'Ổn định';

        const stateTag = doc.createElement('span');
        stateTag.className = `ops-gmail-guide-pill ${isSelected ? 'is-active-sender' : 'is-pick-cta'}`;
        stateTag.textContent = isSelected ? 'Đang chọn gửi' : 'Chọn 1 chạm';

        rightWrap.append(healthTag, stateTag);
        row.append(leftWrap, rightWrap);
        row.addEventListener('click', () => {
          if (isPersonaReadOnly) return;
          selectMailboxOneTap(mbEmail);
        });
        listEl.appendChild(row);
      }
      statusBody.appendChild(listEl);

      // Quick Real-Email Test Composer directly inside KLV web (v6.9.0 / v6.11.57 1-Tap Sender Picker)
      if (!isPersonaReadOnly) {
        const composeBox = doc.createElement('div');
        composeBox.setAttribute('data-gmail-quick-send-box', 'true');
        composeBox.style.cssText = 'margin-top:12px;padding:12px;border-radius:10px;background:#F8FAFC;border:1px solid #CBD5E1;display:flex;flex-direction:column;gap:8px;';
        const composeTitle = doc.createElement('div');
        composeTitle.setAttribute('data-gmail-quick-send-title', 'true');
        composeTitle.style.cssText = 'font-size:13px;font-weight:700;color:#0F172A;';
        composeTitle.textContent = `Gửi thử email thật ngay từ hộp thư ${displayEmail || '@timestravel.vn'}`;
        composeBox.appendChild(composeTitle);

        if (mailboxes.length > 1) {
          const quickSenderBar = doc.createElement('div');
          quickSenderBar.className = 'ops-gmail-sender-pill-bar';
          quickSenderBar.setAttribute('data-gmail-quick-sender-bar', 'true');
          for (const mb of mailboxes) {
            const mbEmail = normalizeMailboxEmail(mb);
            if (!mbEmail) continue;
            const isActivePill = mbEmail === displayEmail;
            const pillBtn = doc.createElement('button');
            pillBtn.type = 'button';
            pillBtn.className = `ops-gmail-sender-pill${isActivePill ? ' is-active' : ''}`;
            pillBtn.setAttribute('data-quick-sender-pill', mbEmail);
            pillBtn.setAttribute('aria-pressed', isActivePill ? 'true' : 'false');
            if (isActivePill) {
              pillBtn.appendChild(createGuideIconSvg(doc, 'check'));
            }
            pillBtn.appendChild(doc.createTextNode(mbEmail));
            pillBtn.addEventListener('click', () => selectMailboxOneTap(mbEmail));
            quickSenderBar.appendChild(pillBtn);
          }
          composeBox.appendChild(quickSenderBar);
        }

        const row1 = doc.createElement('div');
        row1.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;';
        const toInp = doc.createElement('input');
        toInp.type = 'email';
        toInp.className = 'ops-input';
        toInp.setAttribute('data-gmail-quick-to', 'true');
        toInp.placeholder = 'Email người nhận (VD: book.timestravel@gmail.com)';
        toInp.value = quickSendDraft.to;
        toInp.addEventListener('input', () => { quickSendDraft.to = toInp.value; });
        const subjInp = doc.createElement('input');
        subjInp.type = 'text';
        subjInp.className = 'ops-input';
        subjInp.setAttribute('data-gmail-quick-subject', 'true');
        subjInp.placeholder = 'Tiêu đề email';
        subjInp.value = quickSendDraft.subject;
        subjInp.addEventListener('input', () => { quickSendDraft.subject = subjInp.value; });
        row1.append(toInp, subjInp);
        const bodyInp = doc.createElement('textarea');
        bodyInp.className = 'ops-input';
        bodyInp.rows = 2;
        bodyInp.setAttribute('data-gmail-quick-body', 'true');
        bodyInp.placeholder = 'Nhập nội dung email muốn gửi thử từ web...';
        bodyInp.value = quickSendDraft.bodyText;
        bodyInp.addEventListener('input', () => { quickSendDraft.bodyText = bodyInp.value; });
        const sendRow = doc.createElement('div');
        sendRow.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;';
        const quickSendBtn = doc.createElement('button');
        quickSendBtn.type = 'button';
        quickSendBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
        quickSendBtn.setAttribute('data-gmail-action', 'quick-send-real');
        quickSendBtn.appendChild(createGuideIconSvg(doc, 'mail'));
        quickSendBtn.appendChild(doc.createTextNode('Gửi email thật từ web'));
        quickSendBtn.addEventListener('click', () => {
          triggerSendTestEmail(quickSendBtn, {
            to: String(toInp.value || '').trim(),
            subject: String(subjInp.value || '').trim(),
            bodyText: String(bodyInp.value || '').trim(),
            senderCompanyEmail: displayEmail
          });
        });
        const sendHint = doc.createElement('span');
        sendHint.className = 'ops-gmail-guide-muted';
        sendHint.textContent = 'Gửi trực tiếp qua Gmail API bằng hộp thư @timestravel.vn đang chọn (lưu ngay trong mục Đã gửi Gmail).';
        sendRow.append(quickSendBtn, sendHint);
        composeBox.append(row1, bodyInp, sendRow);
        statusBody.appendChild(composeBox);
      }
    }

    // Soft-Launch LIVE & Pre-01/01/2027 Cleanup Control (Strictly real Founder / Technical Admin ONLY — NEVER Accountant/Sales/Manager/Persona)
    const canToggleLive = canViewTechnicalAdmin;
    if (canToggleLive && ctx?.client) {
      const liveCfg = ctx?.bootstrap?.config || {};
      const curEnv = String(liveCfg.activeDataEnv || 'pilot').toLowerCase();
      const curGmailMode = String(status?.gmailSendMode || liveCfg.gmailSendMode || 'preview_only').toLowerCase();
      const liveCtrl = doc.createElement('div');
      liveCtrl.setAttribute('data-ops-soft-launch-live-box', 'true');
      liveCtrl.style.cssText = 'margin-top:12px;padding:12px;border-radius:10px;background:#FFFBEB;border:1px solid #FCD34D;display:flex;flex-direction:column;gap:8px;';
      const liveTitle = doc.createElement('div');
      liveTitle.style.cssText = 'font-size:13px;font-weight:700;color:#92400E;';
      liveTitle.textContent = curEnv === 'live' && curGmailMode === 'live'
        ? 'Chế độ LIVE đang BẬT (Kỳ kế toán thật bắt đầu từ 01/01/2027 — đơn test trước 01/01/2027 xóa được)'
        : 'Chuyển sang chế độ LIVE chạy thử trước kỳ kế toán 01/01/2027';
      const liveDesc = doc.createElement('div');
      liveDesc.className = 'ops-gmail-guide-muted';
      liveDesc.textContent = 'Tắt Pilot để chạy thật toàn bộ (Gmail gửi thật, Tingee QR, Đồng bộ Sheet); mọi đơn & dữ liệu test trước 01/01/2027 đều xóa được và dọn sạch 1 chạm vào ngày 01/01/2027 (giữ nguyên 100% NCC, Bảng giá & Kết nối).';
      const liveBtnRow = doc.createElement('div');
      liveBtnRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
      if ((curEnv !== 'live' || curGmailMode !== 'live') && typeof ctx.client.enableSoftLaunchLive === 'function') {
        const goLiveBtn = doc.createElement('button');
        goLiveBtn.type = 'button';
        goLiveBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
        goLiveBtn.setAttribute('data-action', 'enable-soft-launch-live');
        goLiveBtn.textContent = 'Bật chế độ LIVE ngay (tắt Pilot)';
        goLiveBtn.addEventListener('click', async () => {
          goLiveBtn.disabled = true;
          goLiveBtn.textContent = 'Đang chuyển sang LIVE...';
          try {
            const res = await ctx.client.enableSoftLaunchLive({ liveAccountingStartDate: '2027-01-01', gmailSendMode: 'live' });
            showFeedback('blue', res?.message || 'Đã bật chế độ LIVE thành công.');
            ctx.onToast?.('Đã bật chế độ LIVE (Gmail gửi thật).', 'success');
            const refreshFn = ctx.onRefreshBootstrap || ctx.refreshBootstrap;
            if (typeof refreshFn === 'function') await refreshFn();
            await loadAcceptanceCenter(true);
          } catch (err) {
            showFeedback('red', err?.message || 'Không thể chuyển sang chế độ LIVE.');
            goLiveBtn.disabled = false;
            goLiveBtn.textContent = 'Bật chế độ LIVE ngay (tắt Pilot)';
          }
        });
        liveBtnRow.appendChild(goLiveBtn);
      }
      if (typeof ctx.client.resetPre2027TestData === 'function') {
        const resetBtn = doc.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
        resetBtn.setAttribute('data-action', 'reset-pre2027-test-data');
        resetBtn.textContent = 'Dọn sạch dữ liệu test trước 01/01/2027';
        resetBtn.addEventListener('click', async () => {
          const phrase = win?.prompt?.('Nhập chính xác "RESET 2027" để dọn sạch toàn bộ đơn/phiếu test tạo trước 01/01/2027 và đưa bộ đếm Live về số 1 (giữ nguyên 100% NCC, Bảng giá & Kết nối):', '');
          if (String(phrase || '').trim().toUpperCase() !== 'RESET 2027') return;
          resetBtn.disabled = true;
          resetBtn.textContent = 'Đang dọn dữ liệu test...';
          try {
            const res = await ctx.client.resetPre2027TestData({ cutoffDate: '2027-01-01', confirmPhrase: 'RESET 2027' });
            showFeedback('blue', res?.message || 'Đã dọn sạch dữ liệu test trước 01/01/2027.');
            ctx.onToast?.(res?.message || 'Đã dọn sạch dữ liệu test.', 'success');
          } catch (err) {
            showFeedback('red', err?.message || 'Không thể dọn dữ liệu test.');
          } finally {
            resetBtn.disabled = false;
            resetBtn.textContent = 'Dọn sạch dữ liệu test trước 01/01/2027';
          }
        });
        liveBtnRow.appendChild(resetBtn);
      }
      liveCtrl.append(liveTitle, liveDesc, liveBtnRow);
      statusBody.appendChild(liveCtrl);
    }
  }

  // ==================== SECTION 1B: LIVE ACCEPTANCE READINESS CENTER (v6.8.44) ====================
  const acceptanceSection = doc.createElement('section');
  acceptanceSection.className = 'ops-gmail-guide-card';
  acceptanceSection.setAttribute('data-ops-live-acceptance-center', 'v6844');

  const acceptanceHead = doc.createElement('div');
  acceptanceHead.className = 'ops-gmail-guide-section-head';
  acceptanceHead.style.justifyContent = 'space-between';
  acceptanceHead.style.flexWrap = 'wrap';

  const acceptanceTitleWrap = doc.createElement('div');
  acceptanceTitleWrap.className = 'ops-gmail-guide-title-row';
  acceptanceTitleWrap.appendChild(createGuideIconSvg(doc, 'shield'));
  const acceptanceTitle = doc.createElement('h2');
  acceptanceTitle.className = 'ops-gmail-guide-section-title';
  acceptanceTitle.textContent = 'Nghiệm thu Trạng thái Kết nối Live (Email · Zalo OTP · Tingee M24)';
  acceptanceTitleWrap.appendChild(acceptanceTitle);

  const acceptanceRefreshBtn = doc.createElement('button');
  acceptanceRefreshBtn.type = 'button';
  acceptanceRefreshBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
  acceptanceRefreshBtn.setAttribute('data-ops-acceptance-refresh', 'true');
  acceptanceRefreshBtn.appendChild(createGuideIconSvg(doc, 'refresh'));
  acceptanceRefreshBtn.appendChild(doc.createTextNode('Làm mới nghiệm thu 3 cổng'));

  acceptanceHead.append(acceptanceTitleWrap, acceptanceRefreshBtn);

  const acceptanceIntro = doc.createElement('p');
  acceptanceIntro.className = 'ops-gmail-guide-muted';
  acceptanceIntro.textContent = 'Bảng theo dõi tức thời các điều kiện mở cổng Live không rò rỉ khóa bí mật. Sau khi Quản trị viên cấp quyền trên Hub/Cloudflare, bấm làm mới để đối chiếu ngay.';

  const acceptanceGrid = doc.createElement('div');
  acceptanceGrid.className = 'ops-gmail-guide-compare';
  acceptanceGrid.setAttribute('data-ops-acceptance-grid', 'true');

  const gmailAcceptCard = doc.createElement('article');
  gmailAcceptCard.className = 'ops-gmail-guide-tier';
  gmailAcceptCard.setAttribute('data-acceptance-card', 'gmail');
  gmailAcceptCard.innerHTML = '<div class="ops-gmail-guide-muted">Đang tải nghiệm thu Gmail Internal...</div>';

  const zaloAcceptCard = doc.createElement('article');
  zaloAcceptCard.className = 'ops-gmail-guide-tier';
  zaloAcceptCard.setAttribute('data-acceptance-card', 'zalo');
  zaloAcceptCard.innerHTML = '<div class="ops-gmail-guide-muted">Đang tải nghiệm thu Zalo OA / ZNS OTP...</div>';

  const tingeeAcceptCard = doc.createElement('article');
  tingeeAcceptCard.className = 'ops-gmail-guide-tier';
  tingeeAcceptCard.setAttribute('data-acceptance-card', 'tingee');
  tingeeAcceptCard.innerHTML = '<div class="ops-gmail-guide-muted">Đang tải nghiệm thu Tingee VietQR M24...</div>';

  acceptanceGrid.append(gmailAcceptCard, zaloAcceptCard, tingeeAcceptCard);
  acceptanceSection.append(acceptanceHead, acceptanceIntro, acceptanceGrid);

  function appendNextActionBox(cardEl, text) {
    if (!text) return;
    const box = doc.createElement('div');
    box.style.marginTop = '4px';
    box.style.padding = '8px 10px';
    box.style.borderRadius = '8px';
    box.style.background = '#F8FAFC';
    box.style.border = '1px solid #CBD5E1';
    box.style.fontSize = '12.5px';
    box.style.lineHeight = '1.45';
    box.style.color = '#1E293B';
    box.style.overflowWrap = 'anywhere';
    const strong = doc.createElement('strong');
    strong.textContent = 'Bước kế tiếp: ';
    box.append(strong, doc.createTextNode(String(text)));
    cardEl.appendChild(box);
  }

  function renderGmailAcceptanceCard(status, errorObj = null) {
    gmailAcceptCard.innerHTML = '';
    const titleEl = doc.createElement('h3');
    titleEl.className = 'ops-gmail-guide-tier-title';
    titleEl.textContent = 'Thẻ 1: Gmail Internal @timestravel.vn';
    gmailAcceptCard.appendChild(titleEl);

    if (errorObj) {
      const errNote = doc.createElement('div');
      errNote.className = 'ops-alert ops-alert-amber';
      errNote.textContent = errorObj.status === 403
        ? 'Không đủ quyền xem chi tiết cấu hình Gmail Internal (403).'
        : `Chưa thể tải trạng thái Gmail Internal (${errorObj.message || 'ngoại tuyến'}).`;
      gmailAcceptCard.appendChild(errNote);
      return;
    }

    const readiness = status?.emailReadiness || buildFallbackEmailReadiness(status || {});
    gmailAcceptCard.className = `ops-gmail-guide-tier${readiness.blockedAtStep === 'NONE_READY' ? ' is-recommended' : ''}`;

    const badgeRow = doc.createElement('div');
    badgeRow.style.display = 'flex';
    badgeRow.style.flexWrap = 'wrap';
    badgeRow.style.gap = '6px';
    badgeRow.appendChild(createBlockedSummaryBadge(doc, readiness.blockedAtStep));
    gmailAcceptCard.appendChild(badgeRow);

    const meta = doc.createElement('p');
    meta.className = 'ops-gmail-guide-muted';
    meta.textContent = `Chế độ gửi: ${readiness.gmailSendMode || 'preview_only'} · Workspace Internal: ${readiness.workspaceInternalConfigured ? 'Đã bật' : 'Chưa bật'} · Hộp thư đã nối: ${Number(readiness.connectedMailboxCount || 0)}`;
    gmailAcceptCard.appendChild(meta);

    gmailAcceptCard.appendChild(createAcceptanceStepsList(doc, Array.isArray(readiness.steps) ? readiness.steps : []));
    appendNextActionBox(gmailAcceptCard, readiness.nextActionVi);
  }

  function renderZaloAcceptanceCard(capData, errorObj = null) {
    zaloAcceptCard.innerHTML = '';
    const titleEl = doc.createElement('h3');
    titleEl.className = 'ops-gmail-guide-tier-title';
    titleEl.textContent = 'Thẻ 2: Zalo OA / ZNS OTP';
    zaloAcceptCard.appendChild(titleEl);

    if (errorObj || !capData) {
      const errNote = doc.createElement('div');
      errNote.className = 'ops-alert ops-alert-amber';
      errNote.textContent = errorObj?.status === 403
        ? 'Không đủ quyền truy vấn trạng thái Zalo OTP (403).'
        : `Chưa thể tải trạng thái Zalo OA / ZNS OTP (${errorObj?.message || 'ngoại tuyến'}).`;
      zaloAcceptCard.appendChild(errNote);
      return;
    }

    const zr = capData.zaloReadiness || {};
    zaloAcceptCard.className = `ops-gmail-guide-tier${zr.blockedAtStep === 'NONE_READY' ? ' is-recommended' : ''}`;

    const pkgBadge = doc.createElement('div');
    pkgBadge.className = 'ops-gmail-guide-pill is-ok';
    pkgBadge.setAttribute('data-zalo-oa-package', 'true');
    pkgBadge.style.whiteSpace = 'normal';
    pkgBadge.style.overflowWrap = 'anywhere';
    pkgBadge.textContent = String(zr.oaPackageLabel || 'Zalo OA Gói Tăng trưởng (25/12/2026 – 24/12/2027)');
    zaloAcceptCard.appendChild(pkgBadge);

    const badgeRow = doc.createElement('div');
    badgeRow.style.display = 'flex';
    badgeRow.style.flexWrap = 'wrap';
    badgeRow.style.gap = '6px';
    badgeRow.appendChild(createBlockedSummaryBadge(doc, zr.blockedAtStep || (capData.zalo ? 'NONE_READY' : 'PENDING_CONFIG')));
    zaloAcceptCard.appendChild(badgeRow);

    const otpEnvLabel = String(capData.dataEnv || (zr.liveDeliveryReady ? 'live' : 'pilot')).trim().toUpperCase();
    const meta = doc.createElement('p');
    meta.className = 'ops-gmail-guide-muted';
    meta.setAttribute('data-zalo-otp-meta', 'true');
    meta.textContent = `Môi trường OTP: ${otpEnvLabel} · Pilot Mode: ${zr.zaloPilotMode || 'off'} · Gửi ZNS thật: ${zr.liveDeliveryReady ? 'Sẵn sàng' : 'Đang tắt'}`;
    zaloAcceptCard.appendChild(meta);

    zaloAcceptCard.appendChild(createAcceptanceStepsList(doc, Array.isArray(zr.steps) ? zr.steps : []));
    appendNextActionBox(zaloAcceptCard, zr.nextActionVi);
  }

  function renderTingeeAcceptanceCard(tingeeData, errorObj = null) {
    tingeeAcceptCard.innerHTML = '';
    const titleEl = doc.createElement('h3');
    titleEl.className = 'ops-gmail-guide-tier-title';
    titleEl.textContent = 'Thẻ 3: Tingee VietQR M24';
    tingeeAcceptCard.appendChild(titleEl);

    if (errorObj || !tingeeData) {
      const errNote = doc.createElement('div');
      errNote.className = 'ops-alert ops-alert-amber';
      errNote.textContent = errorObj?.status === 403 || errorObj?.code === 'TINGEE_QR_CTV_FORBIDDEN'
        ? 'Tài khoản hiện tại không có quyền xem cấu hình Tingee M24 (403).'
        : `Chưa thể tải cấu hình Tingee VietQR M24 (${errorObj?.message || 'ngoại tuyến'}).`;
      tingeeAcceptCard.appendChild(errNote);
      return;
    }

    const checklist = Array.isArray(tingeeData.uatChecklist) ? tingeeData.uatChecklist : [];
    const doneCount = checklist.filter((item) => item && item.done === true).length;
    const allDone = checklist.length > 0 && doneCount === checklist.length;
    tingeeAcceptCard.className = `ops-gmail-guide-tier${allDone ? ' is-recommended' : ''}`;

    const badgeRow = doc.createElement('div');
    badgeRow.style.display = 'flex';
    badgeRow.style.flexWrap = 'wrap';
    badgeRow.style.gap = '6px';

    const envPill = doc.createElement('span');
    envPill.className = `ops-gmail-guide-pill ${tingeeData.tingeeEnv === 'live' ? 'is-ok' : 'is-warn'}`;
    envPill.setAttribute('data-tingee-env', String(tingeeData.tingeeEnv || 'uat'));
    envPill.textContent = `Môi trường: ${String(tingeeData.tingeeEnv || 'uat').toUpperCase()}`;

    const progPill = doc.createElement('span');
    progPill.className = `ops-gmail-guide-pill ${allDone ? 'is-ok' : 'is-warn'}`;
    progPill.setAttribute('data-tingee-checklist-progress', `${doneCount}/${checklist.length}`);
    progPill.textContent = `Checklist UAT: ${doneCount}/${checklist.length} đạt`;

    badgeRow.append(envPill, progPill);
    tingeeAcceptCard.appendChild(badgeRow);

    const metaList = doc.createElement('div');
    metaList.className = 'ops-gmail-guide-muted';
    metaList.style.display = 'flex';
    metaList.style.flexDirection = 'column';
    metaList.style.gap = '3px';

    const credLine = doc.createElement('div');
    credLine.textContent = `Credentials Tingee: ${tingeeData.hasCredentials ? 'Đã nạp' : 'Chưa nạp'} · Tự lập PT Live: ${tingeeData.tingeeAutoReceiptLiveEnabled ? 'Đang BẬT' : 'Đang TẮT an toàn'}`;
    const whLine = doc.createElement('div');
    whLine.style.overflowWrap = 'anywhere';
    whLine.textContent = `Webhook URL: ${String(tingeeData.webhookUrl || 'https://ctv.timestravel.vn/api/tingee-webhook')}`;
    metaList.append(credLine, whLine);
    tingeeAcceptCard.appendChild(metaList);

    const mappedSteps = checklist.map((item, idx) => ({
      id: item.id || `CHK_${idx + 1}`,
      label: item.title || item.id || `Tiêu chí ${idx + 1}`,
      status: item.done ? 'PASS' : 'PENDING',
      detail: item.detail || ''
    }));
    tingeeAcceptCard.appendChild(createAcceptanceStepsList(doc, mappedSteps));
  }

  function resolveAcceptanceFetcher() {
    if (typeof ctx?.fetcher === 'function') return ctx.fetcher;
    if (typeof ctx?.fetch === 'function') return ctx.fetch;
    if (win && typeof win.fetch === 'function') return win.fetch.bind(win);
    if (typeof fetch === 'function') return fetch;
    return null;
  }

  async function fetchZaloAdminReadiness(signal) {
    if (ctx?.client && typeof ctx.client.getZaloAdminReadiness === 'function') {
      return await ctx.client.getZaloAdminReadiness();
    }
    if (ctx?.client && typeof ctx.client.getZaloOtpCapabilities === 'function') {
      return await ctx.client.getZaloOtpCapabilities();
    }
    if (ctx?.client && typeof ctx.client._request === 'function' && typeof ctx?.fetcher !== 'function') {
      return await ctx.client._request('/api/ctv-otp', {
        method: 'GET',
        query: { action: 'admin_readiness' }
      });
    }
    const fetchFn = resolveAcceptanceFetcher();
    if (!fetchFn) {
      throw new Error('Trình duyệt không hỗ trợ fetch');
    }
    const headers = { Accept: 'application/json' };
    if (ctx?.client && typeof ctx.client.getToken === 'function') {
      const tok = await ctx.client.getToken().catch(() => '');
      if (tok) headers.Authorization = `Bearer ${tok}`;
    }
    const res = await fetchFn('/api/ctv-otp?action=admin_readiness', {
      method: 'GET',
      headers,
      ...(signal ? { signal } : {})
    });
    if (!res || !res.ok) {
      const err = new Error(`HTTP ${res?.status || 0}`);
      err.status = Number(res?.status || 0);
      throw err;
    }
    return await res.json();
  }

  async function fetchTingeeConfigStatus(signal) {
    if (ctx?.client && typeof ctx.client.getTingeeConfigStatus === 'function') {
      return await ctx.client.getTingeeConfigStatus();
    }
    const fetchFn = resolveAcceptanceFetcher();
    if (!fetchFn) {
      throw new Error('Trình duyệt không hỗ trợ fetch');
    }
    const res = await fetchFn('/api/tingee-payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ action: 'config_status' }),
      ...(signal ? { signal } : {})
    });
    const data = await res.json().catch(() => null);
    if (!res || !res.ok) {
      const err = new Error(data?.message || `HTTP ${res?.status || 0}`);
      err.status = Number(res?.status || 0);
      err.code = data?.error || '';
      throw err;
    }
    return data;
  }

  async function loadStatus(isManualRefresh = false) {
    const seq = ++loadSeq;
    if (isManualRefresh) feedbackBox.hidden = true;
    try {
      let res = null;
      if (ctx?.client && typeof ctx.client.getMailConnectionStatus === 'function') {
        res = await ctx.client.getMailConnectionStatus();
      } else {
        const bootBoxes = Array.isArray(ctx?.bootstrap?.allowedMailboxes) ? ctx.bootstrap.allowedMailboxes : [];
        res = {
          ok: true,
          connected: bootBoxes.length > 0,
          mailboxes: bootBoxes,
          primaryMailbox: bootBoxes[0] || null,
          oauthConfigured: true,
          requiredDomain: '@timestravel.vn',
          gmailSendMode: String(ctx?.bootstrap?.config?.gmailSendMode || 'preview_only'),
          tokenHealth: {
            isTestingModeWarning: Boolean(bootBoxes[0]?.tokenHealthWarning),
            warningMessage: String(bootBoxes[0]?.tokenHealthMessage || ''),
            permanentModeRecommended: 'Google Workspace Internal (0đ phí, vĩnh viễn không hết hạn 7 ngày)'
          },
          canConnect: !isPersonaReadOnly
        };
      }
      if (destroyed || seq !== loadSeq) return null;
      latestStatus = res;
      selectedMailboxEmail = resolveInitialSelectedMailbox(latestStatus);
      if (selectedMailboxEmail) writeCachedPreferredMailbox(selectedMailboxEmail);
      renderStatusSection(latestStatus);
      renderConsistentGuideSections(latestStatus);
      if (canViewTechnicalAdmin) {
        renderGmailAcceptanceCard(latestStatus, null);
      }
      if (isManualRefresh) {
        ctx.onToast?.('Đã cập nhật trạng thái hộp thư Gmail.', 'success');
      }
      return latestStatus;
    } catch (err) {
      if (destroyed || seq !== loadSeq) return null;
      statusBody.innerHTML = '';
      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.textContent = `Không thể kiểm tra trạng thái Gmail: ${err?.message || 'Lỗi kết nối máy chủ'}`;
      const retryBtn = doc.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      retryBtn.textContent = 'Thử lại';
      retryBtn.addEventListener('click', () => loadStatus(true));
      statusBody.append(errBox, retryBtn);
      if (canViewTechnicalAdmin) {
        renderGmailAcceptanceCard(null, err);
      }
      return null;
    }
  }

  async function loadAcceptanceCenter(isManualRefresh = false) {
    if (!canViewTechnicalAdmin) {
      await loadStatus(isManualRefresh);
      return;
    }
    const seq = ++acceptanceSeq;
    if (activeAbortCtrl) {
      try { activeAbortCtrl.abort(); } catch (_) { /* ignore */ }
    }
    const AbortCtor = win?.AbortController || globalThis.AbortController;
    activeAbortCtrl = typeof AbortCtor === 'function' ? new AbortCtor() : null;
    const signal = activeAbortCtrl ? activeAbortCtrl.signal : undefined;

    acceptanceRefreshBtn.disabled = true;
    try {
      const [, zaloSettled, tingeeSettled] = await Promise.allSettled([
        loadStatus(false),
        fetchZaloAdminReadiness(signal),
        fetchTingeeConfigStatus(signal)
      ]);
      if (destroyed || seq !== acceptanceSeq) return;

      if (zaloSettled.status === 'fulfilled') {
        renderZaloAcceptanceCard(zaloSettled.value, null);
      } else {
        renderZaloAcceptanceCard(null, zaloSettled.reason || new Error('Lỗi tải Zalo OTP'));
      }

      if (tingeeSettled.status === 'fulfilled') {
        renderTingeeAcceptanceCard(tingeeSettled.value, null);
      } else {
        renderTingeeAcceptanceCard(null, tingeeSettled.reason || new Error('Lỗi tải Tingee M24'));
      }

      if (isManualRefresh) {
        ctx.onToast?.('Đã làm mới trạng thái nghiệm thu 3 cổng (Email · Zalo OTP · Tingee M24).', 'success');
      }
    } finally {
      if (!destroyed && seq === acceptanceSeq) {
        acceptanceRefreshBtn.disabled = false;
      }
    }
  }

  acceptanceRefreshBtn.addEventListener('click', () => loadAcceptanceCenter(true));

  // ==================== SECTION 2: 4-STEP GUIDE ====================
  const stepsCard = doc.createElement('section');
  stepsCard.className = 'ops-gmail-guide-card';
  stepsCard.setAttribute('data-gmail-section', 'steps');

  const stepsHead = doc.createElement('div');
  stepsHead.className = 'ops-gmail-guide-title-row';
  stepsHead.appendChild(createGuideIconSvg(doc, 'link'));
  const stepsTitle = doc.createElement('h2');
  stepsTitle.className = 'ops-gmail-guide-section-title';
  stepsTitle.textContent = '2. Hướng dẫn 4 bước kết nối API Gmail trực tiếp trên Web';
  stepsHead.appendChild(stepsTitle);

  const stepsGrid = doc.createElement('ol');
  stepsGrid.className = 'ops-gmail-guide-steps';

  const opDeskNote = doc.createElement('div');
  opDeskNote.className = 'ops-alert ops-alert-blue';
  opDeskNote.setAttribute('data-gmail-op-desk-note', 'true');
  opDeskNote.style.marginTop = '10px';
  const opDeskStrong = doc.createElement('strong');
  opDeskStrong.textContent = 'Hỗ trợ kết nối hộp thư điều hành op@timestravel.vn (Ngọc Bích / Bộ phận Điều hành): ';
  opDeskNote.append(
    opDeskStrong,
    doc.createTextNode(
      'Khi bấm kết nối hộp thư op@timestravel.vn, vui lòng tích chọn đủ 3 quyền (Gửi email, Đọc phản hồi NCC và Đọc tên hiển thị SendAs). Đồng thời trong Gmail công ty (Cài đặt -> Tài khoản -> Gửi thư bằng địa chỉ), đặt Tên hiển thị Gmail là "Op Timestravel" để email gửi ra luôn hiển thị "Op Timestravel <op@timestravel.vn>".'
    )
  );
  stepsCard.append(stepsHead, stepsGrid, opDeskNote);

  // ==================== SECTION 3: 0đ FEE & PERMANENT EXPLANATION ====================
  const modeCard = doc.createElement('section');
  modeCard.className = 'ops-gmail-guide-card';
  modeCard.setAttribute('data-gmail-section', 'permanent-mode');

  const modeHead = doc.createElement('div');
  modeHead.className = 'ops-gmail-guide-title-row';
  modeHead.appendChild(createGuideIconSvg(doc, 'shield'));
  const modeTitle = doc.createElement('h2');
  modeTitle.className = 'ops-gmail-guide-section-title';
  modeTitle.textContent = '3. Chế độ kết nối Gmail đang áp dụng & Bảo mật hộp thư';
  modeHead.appendChild(modeTitle);

  const modeBannerSlot = doc.createElement('div');
  modeBannerSlot.setAttribute('data-gmail-mode-banner-slot', 'true');

  const modeGrid = doc.createElement('div');
  modeGrid.className = 'ops-gmail-guide-compare';
  modeCard.append(modeHead, modeBannerSlot, modeGrid);

  // ==================== SECTION 4: EASY OPERATIONS PLAYBOOK (ZALO OTP & TINGEE VIETQR) ====================
  const opsGuideCard = doc.createElement('section');
  opsGuideCard.className = 'ops-gmail-guide-card';
  opsGuideCard.setAttribute('data-gmail-section', 'zalo-tingee-playbook');

  const opsGuideHead = doc.createElement('div');
  opsGuideHead.className = 'ops-gmail-guide-title-row';
  opsGuideHead.appendChild(createGuideIconSvg(doc, 'check'));
  const opsGuideTitle = doc.createElement('h2');
  opsGuideTitle.className = 'ops-gmail-guide-section-title';
  opsGuideTitle.textContent = '4. Sổ tay Vận hành Nhanh Zalo OTP & Tingee VietQR (Admin & Founder)';
  opsGuideHead.appendChild(opsGuideTitle);

  const opsGuideGrid = doc.createElement('div');
  opsGuideGrid.className = 'ops-gmail-guide-compare';
  opsGuideCard.append(opsGuideHead, opsGuideGrid);

  // ==================== SECTION 5: TROUBLESHOOTING FAQ ACCORDION ====================
  const faqCard = doc.createElement('section');
  faqCard.className = 'ops-gmail-guide-card';
  faqCard.setAttribute('data-gmail-section', 'faq');

  const faqHead = doc.createElement('div');
  faqHead.className = 'ops-gmail-guide-title-row';
  faqHead.appendChild(createGuideIconSvg(doc, 'warn'));
  const faqTitle = doc.createElement('h2');
  faqTitle.className = 'ops-gmail-guide-section-title';
  faqTitle.textContent = '5. Xử lý lỗi thường gặp';
  faqHead.appendChild(faqTitle);

  const faqWrap = doc.createElement('div');
  faqWrap.className = 'ops-gmail-guide-faq';
  faqCard.append(faqHead, faqWrap);

  function renderConsistentGuideSections(status = {}) {
    const { isTestingModeWarning, workspaceInternalConfigured } = resolveGuideModeFlags(status);
    const activeModeKey = isTestingModeWarning ? 'external_testing' : 'workspace_internal';
    wrap.setAttribute('data-gmail-guide-mode', activeModeKey);

    // 2. Render 4 steps consistently (default clean Workspace Internal; red warning instructions ONLY when isTestingModeWarning === true)
    stepsGrid.innerHTML = '';
    for (const st of buildGuideStepsForMode(isTestingModeWarning)) {
      const li = doc.createElement('li');
      li.className = 'ops-gmail-guide-step';
      li.setAttribute('data-guide-step', String(st.num));

      const numBadge = doc.createElement('span');
      numBadge.className = 'ops-gmail-guide-step-num';
      numBadge.textContent = `Bước ${st.num}`;

      const stTitle = doc.createElement('h3');
      stTitle.className = 'ops-gmail-guide-step-title';
      stTitle.textContent = st.title;

      const stDesc = doc.createElement('p');
      stDesc.className = 'ops-gmail-guide-step-desc';
      stDesc.textContent = st.desc;

      li.append(numBadge, stTitle, stDesc);
      stepsGrid.appendChild(li);
    }

    // 3. Render Mode & Security WITHOUT parallel contradictory Workspace Internal vs Testing 7-day statements
    modeBannerSlot.innerHTML = '';
    modeGrid.innerHTML = '';
    if (isTestingModeWarning) {
      const testingBanner = doc.createElement('div');
      testingBanner.className = 'ops-alert ops-alert-amber';
      testingBanner.setAttribute('data-gmail-testing-mode-banner', 'true');
      testingBanner.style.marginBottom = '10px';
      testingBanner.textContent = 'Hiện ứng dụng đang ở chế độ External – Testing (hết hạn sau 7 ngày, bấm gia hạn 1 chạm). Quản trị viên có thể chuyển OAuth Consent Screen sang Google Workspace Internal trong tổ chức timestravel.vn để dùng vĩnh viễn 0đ phí.';
      modeBannerSlot.appendChild(testingBanner);
    } else if (workspaceInternalConfigured) {
      const internalBanner = doc.createElement('div');
      internalBanner.className = 'ops-alert ops-alert-blue';
      internalBanner.setAttribute('data-gmail-internal-mode-banner', 'true');
      internalBanner.style.marginBottom = '10px';
      internalBanner.textContent = 'Hệ thống đang hoạt động ở chế độ Google Workspace Internal (vĩnh viễn, không hết hạn 7 ngày, không hiện cảnh báo chưa xác minh).';
      modeBannerSlot.appendChild(internalBanner);
    }

    const activeTiers = isTestingModeWarning
      ? [EXTERNAL_TESTING_TIER, SECURITY_TIER]
      : [WORKSPACE_INTERNAL_TIER, SECURITY_TIER];
    for (const tier of activeTiers) {
      const card = doc.createElement('article');
      card.className = `ops-gmail-guide-tier${tier.recommended ? ' is-recommended' : ''}`;
      card.setAttribute('data-gmail-tier', tier.key);

      const badge = doc.createElement('span');
      badge.className = `ops-gmail-guide-pill${tier.recommended ? ' is-ok' : (tier.key === 'external_testing' ? ' is-warn' : '')}`;
      badge.textContent = tier.badge;

      const h3 = doc.createElement('h3');
      h3.className = 'ops-gmail-guide-tier-title';
      h3.textContent = tier.title;

      const ul = doc.createElement('ul');
      ul.className = 'ops-gmail-guide-tier-list';
      for (const pt of tier.points) {
        const li = doc.createElement('li');
        li.textContent = pt;
        ul.appendChild(li);
      }

      card.append(badge, h3, ul);
      modeGrid.appendChild(card);
    }

    // 4. Admin Playbook (consistent with actual mode)
    opsGuideGrid.innerHTML = '';
    const PLAYBOOK_CARDS = [
      {
        key: 'send-email-from-web',
        badge: 'GỬI MAIL TỪ WEB',
        title: 'Hướng dẫn 3 cách gửi email trực tiếp từ trang web bằng @timestravel.vn',
        points: [
          isTestingModeWarning
            ? 'Điều kiện kết nối: Đã kết nối hộp thư công ty @timestravel.vn ở mục 1 phía trên (hiện ứng dụng đang ở chế độ External – Testing, gia hạn 1 chạm sau 7 ngày cho tới khi chuyển sang Google Workspace Internal) và hệ thống đang bật LIVE (gmailSendMode = live).'
            : 'Điều kiện 1 lần duy nhất: Đã kết nối hộp thư công ty @timestravel.vn ở mục 1 phía trên (chế độ Google Workspace Internal 0đ, dùng vĩnh viễn — riêng op@timestravel.vn chọn đủ 3 quyền và đặt Tên hiển thị Gmail là "Op Timestravel") và hệ thống đang bật LIVE (gmailSendMode = live).',
          'Cách 1 — Gửi booking cho Nhà cung cấp (NCC): Vào Tạo nhanh hoặc Chi tiết đơn hàng -> bấm "Gửi email" -> chọn Tab "Gửi NCC" -> kiểm tra email To (tự điền từ 328 NCC đã xác minh), hệ thống tự động CC 3 địa chỉ nội bộ + gắn chữ ký riêng -> bấm "Gửi email".',
          'Cách 2 — Gửi xác nhận & VietQR cho Khách hàng: Trong màn xem trước email của đơn hàng -> chuyển sang Tab "Gửi khách" -> tích bật đính kèm VietQR (nếu cần) -> nhập email khách -> bấm "Gửi cho khách" (chỉ CC Founder, không CC NCC).',
          'Cách 3 — Gửi thử nhanh kiểm tra hộp thư: Dùng ngay ô "Gửi thử email thật ngay từ hộp thư @timestravel.vn" ở mục 1 phía trên -> nhập email nhận & nội dung -> bấm "Gửi email thật từ web". Mọi thư gửi đi đều lưu trong mục Đã gửi của Gmail công ty.'
        ]
      },
      {
        key: 'zalo-otp',
        badge: 'ZALO OA · ZNS OTP',
        title: 'Quản lý Zalo OA & Mã OTP CTV (App ID 3056119660362701399)',
        points: [
          'Hàng ngày KHÔNG cần thao tác tay: Web tự làm mới Access Token OA v4 định kỳ và tự chặn spam OTP (tối đa 3 lần/15 phút/SĐT, 5 lần/IP).',
          'Khi cần nạp tiền tin ZNS hoặc tạo/sửa mẫu OTP: mở account.zalo.cloud (Zalo Cloud Account — ZCA) chọn OA TIMES TRAVEL (1876348467505639140).',
          'Khi đổi Mẫu ZNS hoặc gia hạn App: cập nhật thông số Mẫu ZNS / ứng dụng Zalo trong mục cấu hình hệ thống -> bấm Làm mới nghiệm thu 3 cổng ở trên để kiểm xanh.',
          'Founder (Chị Linh) chỉ cần theo dõi số dư gói ZCA trên Zalo Cloud; không cần đụng kỹ thuật hay cấp lại quyền hàng tháng.'
        ]
      },
      {
        key: 'tingee-qr',
        badge: 'TINGEE VIETQR M24',
        title: 'Quản lý Tingee QR động & Tự động lập Phiếu thu (MB 9991995119999)',
        points: [
          'Luồng Sales hàng ngày (1 chạm): Ở Báo giá / Đơn hàng, bật nút "Tạo mã VietQR động" -> gửi khách. Đổi số tiền cọc thì Web tự hủy QR cũ, sinh QR mới không đổi Tổng phải thu.',
          'Luồng Kế toán & Tự động lập Phiếu thu: Khách quét đúng số tiền & nội dung -> Tingee bắn Webhook về Web -> tự lập Phiếu thu (PT), tự cộng +1 điểm QR/đơn gốc khi đủ 100%. Chuyển thiếu/thừa/sai nội dung tự về hàng chờ Chờ đối soát (PTC), 0 trùng phiếu.',
          'Founder (Chị Linh) toàn quyền bật/tắt công tắc "Tự động lập Phiếu thu Live" tại mục Kế toán -> Cài đặt Tài chính (mặc định TẮT an toàn cho tới khi test giao dịch thật 10.000đ).',
          'Kiểm tra số dư Token Tingee & lịch sử Webhook tại baas.tingee.vn (Merchant CÔNG TY TNHH TIMES TRAVEL VIỆT NAM · Cơ sở 350433).'
        ]
      }
    ];
    for (const cardDef of PLAYBOOK_CARDS) {
      const card = doc.createElement('article');
      card.className = 'ops-gmail-guide-tier is-recommended';
      card.setAttribute('data-ops-playbook', cardDef.key);

      const badge = doc.createElement('span');
      badge.className = 'ops-gmail-guide-pill is-ok';
      badge.textContent = cardDef.badge;

      const h3 = doc.createElement('h3');
      h3.className = 'ops-gmail-guide-tier-title';
      h3.textContent = cardDef.title;

      const ul = doc.createElement('ul');
      ul.className = 'ops-gmail-guide-tier-list';
      for (const pt of cardDef.points) {
        const li = doc.createElement('li');
        li.textContent = pt;
        ul.appendChild(li);
      }

      card.append(badge, h3, ul);
      opsGuideGrid.appendChild(card);
    }

    // 5. Render FAQ consistently with active mode
    faqWrap.innerHTML = '';
    for (const item of buildFaqItemsForMode(isTestingModeWarning)) {
      const details = doc.createElement('details');
      details.className = 'ops-gmail-guide-faq-item';
      details.setAttribute('data-gmail-faq', item.id);

      const summary = doc.createElement('summary');
      summary.textContent = item.q;

      const body = doc.createElement('p');
      body.className = 'ops-gmail-guide-faq-body';
      body.textContent = item.a;

      details.append(summary, body);
      faqWrap.appendChild(details);
    }
  }

  renderConsistentGuideSections({});

  if (canViewTechnicalAdmin) {
    wrap.append(header, feedbackBox, statusCard, acceptanceSection, opsGuideCard, stepsCard, modeCard, faqCard);
  } else {
    wrap.append(header, feedbackBox, statusCard, stepsCard, modeCard, faqCard);
  }
  container.appendChild(wrap);

  const handleOAuthStorageEvent = (ev) => {
    if (destroyed) return;
    if (ev && ev.key === 'tt_gmail_oauth_connected') {
      oauthPopupOpenedAt = 0;
      loadStatus(false);
    }
  };
  const handleWindowFocusRefresh = () => {
    if (destroyed || !oauthPopupOpenedAt) return;
    const now = Date.now();
    if (now - oauthPopupOpenedAt > 10 * 60 * 1000) {
      oauthPopupOpenedAt = 0;
      return;
    }
    if (now - lastFocusRefreshAt < 2000) return;
    lastFocusRefreshAt = now;
    loadStatus(false);
  };
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('storage', handleOAuthStorageEvent);
    win.addEventListener('focus', handleWindowFocusRefresh);
  }

  if (canViewTechnicalAdmin) {
    loadAcceptanceCenter(false);
  } else {
    loadStatus(false);
  }

  return () => {
    destroyed = true;
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('storage', handleOAuthStorageEvent);
      win.removeEventListener('focus', handleWindowFocusRefresh);
    }
    if (activeAbortCtrl) {
      try { activeAbortCtrl.abort(); } catch (_) { /* ignore */ }
      activeAbortCtrl = null;
    }
  };
}

export const renderOpsGmailConnectGuideView = mountOpsGmailConnectGuideView;
export default mountOpsGmailConnectGuideView;
