/**
 * Times Travel CTV v6.8.33 (Wave 0 — Server-Only Policy & Security Guards)
 * Single source of truth shared across Cloudflare Pages Functions:
 *   - Strict RS256 Firebase Bearer verification (blocks forged tokens like "Bearer x" -> 401)
 *   - Real-time Media Write RBAC + X-TT-Pilot-Persona guard (blocks CTV/Sales/Persona -> 403, missing SA -> 503)
 *   - SSRF-safe public HTTPS image fetcher with hop-by-hop redirect validation (allows Google Drive -> *.googleusercontent.com)
 *   - CTV request visibility policy for Sales vs Manager/Admin
 *   - 4-condition AND Accountant Pilot Persona comment guard
 *   - Unified unreturned-CODE detector, public Sales title normalizer, VN UTC+7 due classifier & Support SLA router
 */
import {
  verifyFirebaseIdTokenEdge,
  assertNotLoginLockedEdge,
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  readPilotPersonaHeader
} from './edgeAuth.js';
import {
  ACCOUNTING_SUBROLES,
  resolveAccountingSubrole,
  stripRestrictedFieldsForAccountingSubrole
} from './opsFinanceSchema.js';
import {
  formatCanonicalBranchCode,
  isOrderHasCodeUnreturned,
  formatPublicStaffTitle,
  classifyDueStatusVn,
  computeDebtDueStatusVn,
  SUPPORT_ROUTING_SLA_MINUTES,
  resolveSupportSlaAndOwner,
  stampImmutableBookingDate,
  computeOrderCodeReturnState,
  formatPaymentMethodVi,
  sanitizeEmailSignatureHtml,
  validateImageMagicBytes,
  isLanAnhGeneralAccountant,
  canActorActAsFounder,
  canActorCreateOutsideVoucher,
  canActorApproveOutsidePaymentVoucher,
  canActorDisburseApprovedPc,
  canActorLockCtvOrderLoyalty,
  isCheckboxRbacSource,
  normalizeCanonicalStaffId
} from './opsSchema.js';

const CTV_PERM_TO_78COL_SPEC = Object.freeze({
  design_media: Object.freeze({ effKey: 'canEditVisualMedia', col: 'AT', groupCol: 'J' }),
  deals_stopsales: Object.freeze({ effKey: 'canManagePromoStopSales', col: 'AU', groupCol: 'K' }),
  inventory_flights: Object.freeze({ effKey: 'canManageRoomFundLandtour', col: 'AV', groupCol: 'L' }),
  write_content: Object.freeze({ effKey: 'canWriteEditTour', col: 'AW', groupCol: 'J' }),
  edit_hotel_sync: Object.freeze({ effKey: 'canEditPriceMapping', col: 'AX', groupCol: 'K' }),
  approve_ctv: Object.freeze({ effKey: 'canApproveCtvAssignSales', col: 'AY', groupCol: 'M' }),
  ai_email_connect: Object.freeze({ effKey: 'canUseBusinessAiGmail', col: 'AZ', groupCol: 'R' }),
  manage_requests: Object.freeze({ effKey: 'canReceiveCtvRequestsCskh', col: 'BA', groupCol: 'M' }),
  manage_sales_duty: Object.freeze({ effKey: 'canViewDutySchedule', col: 'BB', groupCol: 'M' }),
  manage_ctv_vouchers: Object.freeze({ effKey: 'canViewCtvVoucherReport', col: 'BC', groupCol: 'M' }),
  manage_voucher_catalog: Object.freeze({ effKey: 'canManageCommitCatalog', col: 'BD', groupCol: 'L' })
});

export function hasCheckboxPermission78(adminDoc, permKey) {
  if (!adminDoc || typeof adminDoc !== 'object') return false;
  const p = (adminDoc.permissions && typeof adminDoc.permissions === 'object') ? adminDoc.permissions : {};
  const spec = CTV_PERM_TO_78COL_SPEC[permKey];
  if (spec) {
    if (p[`grp_${spec.groupCol}`] === false) return false;
    if (p[spec.effKey] === true || p[`col_${spec.col}`] === true) return true;
    if (p[spec.effKey] === false || p[`col_${spec.col}`] === false) return false;
  }
  return p[permKey] === true;
}

export const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
const DEFAULT_IMAGE_MIMES = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/gif']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MEDIA_ADMIN_CACHE_TTL_MS = 10_000;
const MEDIA_ADMIN_CACHE = new Map();

export function clearMediaAdminCacheForTest() {
  MEDIA_ADMIN_CACHE.clear();
}

function resolveProjectId(env = {}) {
  return String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv').trim() || 'timestravelctv';
}

/**
 * 1. Strict RS256 Firebase Bearer verification (zero bypass for unsigned/fake JWTs).
 * Accepts either options object `{ verifyFn, fetcher, bypassLockCache, dataEnv }` or a bare `fetcher` function.
 */
export async function verifyStrictFirebaseBearer(request, env = {}, optsOrFetcher = {}) {
  const opts = typeof optsOrFetcher === 'function' ? { fetcher: optsOrFetcher } : (optsOrFetcher || {});
  const fetcher = typeof opts.fetcher === 'function' ? opts.fetcher : fetch;
  const verifyFn = typeof opts.verifyFn === 'function' ? opts.verifyFn : null;
  const bypassLockCache = opts.bypassLockCache !== false;
  const dataEnv = opts.dataEnv === 'live' ? 'live' : 'pilot';

  const authHdr = request?.headers?.get?.('Authorization') || '';
  if (!authHdr.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      error: 'AUTH_REQUIRED',
      message: 'Vui lòng đăng nhập để tiếp tục.'
    };
  }
  const token = authHdr.slice(7).trim();
  if (!token || token.split('.').length !== 3) {
    return {
      ok: false,
      status: 401,
      error: 'INVALID_AUTH_TOKEN',
      message: 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.'
    };
  }

  const projectId = resolveProjectId(env);
  let verified = null;
  try {
    verified = verifyFn
      ? await verifyFn(token, projectId, fetcher)
      : await verifyFirebaseIdTokenEdge(token, projectId, fetcher);
  } catch {
    verified = null;
  }
  if (!verified || typeof verified !== 'object' || (!verified.uid && !verified.sub)) {
    return {
      ok: false,
      status: 401,
      error: 'INVALID_AUTH_TOKEN',
      message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.'
    };
  }

  const uid = String(verified.uid || verified.sub || '').trim();
  const email = String(verified.email || '').trim().toLowerCase();
  const iatSec = Number(verified.iat || 0);

  if (env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY) {
    const lockCheck = await assertNotLoginLockedEdge(
      env,
      { email, uid, iatSec, dataEnv, bypassCache: bypassLockCache },
      fetcher
    );
    if (lockCheck.locked) {
      return {
        ok: false,
        status: 403,
        error: 'ACCOUNT_LOGIN_LOCKED',
        message: lockCheck.reason,
        clearCookieHeader: lockCheck.clearCookieHeader
      };
    }
  }

  return {
    ok: true,
    status: 200,
    token,
    uid,
    email,
    verified: {
      ...verified,
      uid,
      email,
      isSuperAdmin: verified.isSuperAdmin === true || email === SUPER_ADMIN_EMAIL
    }
  };
}

/**
 * 2. Media & Web Write RBAC Guard:
 * - Real RS256 Firebase ID Token via verifyStrictFirebaseBearer
 * - Blocks X-TT-Pilot-Persona (ctv / sales / preview personas -> 403 FORBIDDEN)
 * - Missing Service Account without explicit test bypass -> 503 EDGE_SA_NOT_CONFIGURED
 * - Allows ONLY: isSuperAdmin, role === 'admin', or product_staff with design_media / edit_hotel_sync
 * - HARD BLOCKS sales, ctv, inactive admins -> 403 FORBIDDEN
 */
export async function assertMediaWriteAuthorized(request, env = {}, optsOrFetcher = {}) {
  const opts = typeof optsOrFetcher === 'function' ? { fetcher: optsOrFetcher } : (optsOrFetcher || {});
  const fetcher = typeof opts.fetcher === 'function' ? opts.fetcher : fetch;
  const loadAdminFn = typeof opts.loadAdminFn === 'function' ? opts.loadAdminFn : null;
  const verifyFn = typeof opts.verifyFn === 'function' ? opts.verifyFn : null;
  const allowTestBypass = opts.allowTestBypass === true || env?.TT_ALLOW_MEDIA_NO_SA_TEST === '1';
  const useFastCache = opts.useFastCache === true;
  const requiredPermissions = Array.isArray(opts.requiredPermissions) && opts.requiredPermissions.length
    ? opts.requiredPermissions
    : ['design_media', 'edit_hotel_sync'];

  // Step 1: Strict RS256 Firebase Bearer verification
  const auth = await verifyStrictFirebaseBearer(request, env, {
    verifyFn,
    fetcher,
    bypassLockCache: !useFastCache
  });
  if (!auth.ok) return auth;

  // Step 2: Block Pilot Persona preview headers (ctv, sales, or any active preview persona -> 403)
  const pilotPersona = readPilotPersonaHeader(request);
  if (pilotPersona) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      reason: 'PILOT_PERSONA_MEDIA_BLOCKED',
      pilotPersonaActive: pilotPersona,
      message: 'Vai trò xem thử hiện tại không có quyền tải lên hoặc chỉnh sửa ảnh/nội dung web.'
    };
  }

  // Step 3: Fail-closed 503 if Service Account credentials are missing and no test hook/flag is present
  const hasSa = Boolean(env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY);
  if (!loadAdminFn && !hasSa && !allowTestBypass) {
    return {
      ok: false,
      status: 503,
      error: 'EDGE_SA_NOT_CONFIGURED',
      message: 'Dịch vụ xác thực quản trị chưa được cấu hình trên máy chủ.'
    };
  }

  const email = auth.email;
  const isSuperAdmin = auth.verified.isSuperAdmin === true
    || email === SUPER_ADMIN_EMAIL
    || email === 'founder@timestravel.vn';
  if (isSuperAdmin) {
    return {
      ok: true,
      status: 200,
      actor: {
        uid: auth.uid,
        email,
        role: 'super_admin',
        staffRole: 'super_admin',
        isSuperAdmin: true,
        permissions: { design_media: true, edit_hotel_sync: true }
      }
    };
  }

  if (!email) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message: 'Tài khoản không có quyền tải lên hoặc chỉnh sửa ảnh sản phẩm.'
    };
  }

  // Step 4: Load portal_admins/{email}
  let adminDoc = null;
  if (loadAdminFn) {
    try {
      adminDoc = await loadAdminFn(email, env);
    } catch {
      return {
        ok: false,
        status: 503,
        error: 'UPSTREAM_READ_FAILED',
        message: 'Không thể kiểm tra quyền quản trị lúc này. Vui lòng thử lại.'
      };
    }
  } else if (hasSa) {
    const projectId = resolveProjectId(env);
    const cacheKey = `${projectId}|${email}`;
    const cachedAdmin = useFastCache ? MEDIA_ADMIN_CACHE.get(cacheKey) : null;
    if (cachedAdmin && cachedAdmin.expMs > Date.now()) {
      adminDoc = cachedAdmin.doc;
    } else {
      let saToken;
      try {
        saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
      } catch {
        return {
          ok: false,
          status: 503,
          error: 'UPSTREAM_READ_FAILED',
          message: 'Không thể kết nối dịch vụ xác thực quyền quản trị.'
        };
      }
      let adminRes;
      try {
        const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/portal_admins/${encodeURIComponent(email)}`;
        adminRes = await fetcher(url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${saToken}` }
        });
      } catch {
        return {
          ok: false,
          status: 503,
          error: 'UPSTREAM_READ_FAILED',
          message: 'Không thể kiểm tra quyền quản trị lúc này.'
        };
      }
      if (adminRes.status === 404) {
        adminDoc = null;
      } else if (!adminRes.ok) {
        return {
          ok: false,
          status: 503,
          error: 'UPSTREAM_READ_FAILED',
          upstreamStatus: adminRes.status,
          message: 'Không thể kiểm tra quyền quản trị lúc này.'
        };
      } else {
        const raw = await adminRes.json().catch(() => null);
        adminDoc = raw && raw.fields ? parseFirestoreDoc(raw) : raw;
        if (useFastCache && adminDoc && typeof adminDoc === 'object') {
          if (MEDIA_ADMIN_CACHE.size > 500) MEDIA_ADMIN_CACHE.clear();
          MEDIA_ADMIN_CACHE.set(cacheKey, {
            doc: adminDoc,
            expMs: Date.now() + MEDIA_ADMIN_CACHE_TTL_MS
          });
        }
      }
    }
  }

  if (!adminDoc || typeof adminDoc !== 'object' || adminDoc.active === false || adminDoc.loginLocked === true) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message: 'Tài khoản không có quyền tải lên hoặc chỉnh sửa ảnh sản phẩm.'
    };
  }

  const role = String(adminDoc.staffRole || adminDoc.role || '').trim().toLowerCase();
  const useCheckbox1to1 = isCheckboxRbacSource(adminDoc.rbacSource);
  let isAuthorized = false;
  if (role === 'super_admin' || role === 'founder') {
    isAuthorized = true;
  } else if (useCheckbox1to1) {
    // 1:1 PHÂN QUYỀN (A:BZ) checkbox authority: J=TRUE && AT=TRUE grants design_media for ANY active role
    // (including NV024 Thu Hiền Sales, NV009 Ngọc Bích OP, NV011 Trúc Quỳnh OP) without auto-granting AW/AX!
    isAuthorized = requiredPermissions.some((k) => hasCheckboxPermission78(adminDoc, k));
  } else {
    const hasExplicitPerm = requiredPermissions.some((k) => Boolean(
      adminDoc.permissions?.[k] === true
      || adminDoc[`perm_${k}`] === true
      || adminDoc[k] === true
    ));
    isAuthorized = role === 'admin'
      || ((role === 'product_staff' || role === 'ops_product' || role === 'product') && hasExplicitPerm);
  }

  if (!isAuthorized) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      message: 'Tài khoản chưa được cấp quyền sửa/tải ảnh trên bảng Phân quyền (J + AT).'
    };
  }

  return {
    ok: true,
    status: 200,
    actor: {
      uid: auth.uid,
      email,
      role,
      staffRole: role,
      isSuperAdmin: role === 'super_admin',
      permissions: adminDoc.permissions && typeof adminDoc.permissions === 'object' ? adminDoc.permissions : {},
      adminDoc
    }
  };
}

function isPrivateOrReservedIpv4(host) {
  // Reject dotted-quad IPv4 in private/loopback/link-local/CGNAT/reserved ranges
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return true;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true; // Multicast & reserved/broadcast
  return false;
}

function isObfuscatedNumericIp(host) {
  if (/^\d+$/.test(host)) return true; // decimal integer IP e.g. 2130706433
  if (/^0x[0-9a-f]+$/i.test(host)) return true; // hex IP
  // Octal/hex dotted notation e.g. 0177.0.0.1 or 0x7f.0.0.1
  const parts = host.split('.');
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => /^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(p))) {
    if (parts.length < 4 || parts.some((p) => /^0x/i.test(p) || (p.length > 1 && p.startsWith('0')))) {
      return true;
    }
  }
  return false;
}

/**
 * Pure SSRF validator for public HTTPS image URLs.
 */
export function isSafePublicHttpsUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return { ok: false, reason: 'EMPTY_URL' };
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    return { ok: false, reason: 'MALFORMED_URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'HTTPS_REQUIRED' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'CREDENTIALS_FORBIDDEN' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, reason: 'NON_STANDARD_PORT_FORBIDDEN' };
  }
  const host = String(parsed.hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return { ok: false, reason: 'EMPTY_HOST' };
  // Block raw IPv6 literals ([::1], [fe80::1], [::ffff:127.0.0.1], etc.)
  if (host.startsWith('[') || host.endsWith(']') || host.includes(':')) {
    return { ok: false, reason: 'IPV6_LITERAL_BLOCKED' };
  }
  if (
    host === 'localhost'
    || host.endsWith('.localhost')
    || host.endsWith('.local')
    || host.endsWith('.internal')
    || host === 'metadata.google.internal'
    || host === 'metadata.goog'
    || !host.includes('.')
  ) {
    return { ok: false, reason: 'INTERNAL_HOST_BLOCKED' };
  }
  if (isObfuscatedNumericIp(host) || isPrivateOrReservedIpv4(host)) {
    return { ok: false, reason: 'PRIVATE_IP_BLOCKED' };
  }
  return { ok: true, url: parsed.toString(), hostname: host };
}

/**
 * 3. SSRF-safe public image fetcher with manual hop-by-hop redirect validation.
 * Allows legitimate public redirects such as drive.google.com -> *.googleusercontent.com.
 */
export async function fetchSafePublicImage(
  rawUrl,
  { fetchFn = fetch, maxRedirects = 3, maxBytes = 12 * 1024 * 1024, allowedMimes = DEFAULT_IMAGE_MIMES } = {}
) {
  const initialCheck = isSafePublicHttpsUrl(rawUrl);
  if (!initialCheck.ok) {
    return {
      ok: false,
      status: 400,
      error: 'SSRF_URL_BLOCKED',
      reason: initialCheck.reason,
      message: 'Liên kết ảnh không hợp lệ hoặc bị chặn vì lý do bảo mật (chỉ chấp nhận HTTPS công khai).'
    };
  }

  let currentUrl = initialCheck.url;
  const maxHops = Math.max(0, Math.min(10, Math.floor(Number(maxRedirects) || 0)));
  const byteCap = Math.max(1024, Math.floor(Number(maxBytes) || 12 * 1024 * 1024));
  let hops = 0;

  while (true) {
    let res;
    try {
      res = await fetchFn(currentUrl, { method: 'GET', redirect: 'manual' });
    } catch {
      return {
        ok: false,
        status: 502,
        error: 'UPSTREAM_IMAGE_FETCH_FAILED',
        message: 'Không thể tải ảnh từ đường dẫn đã cung cấp.'
      };
    }

    if (REDIRECT_STATUSES.has(Number(res?.status))) {
      const loc = String(res.headers?.get?.('location') || res.headers?.get?.('Location') || '').trim();
      if (!loc) {
        return {
          ok: false,
          status: 502,
          error: 'INVALID_REDIRECT',
          message: 'Đường dẫn ảnh chuyển hướng thiếu địa chỉ đích.'
        };
      }
      if (hops >= maxHops) {
        return {
          ok: false,
          status: 400,
          error: 'TOO_MANY_REDIRECTS',
          message: 'Đường dẫn ảnh chuyển hướng quá nhiều lần.'
        };
      }
      let nextUrl = '';
      try {
        nextUrl = new URL(loc, currentUrl).toString();
      } catch {
        return {
          ok: false,
          status: 400,
          error: 'SSRF_URL_BLOCKED',
          reason: 'MALFORMED_REDIRECT_URL',
          message: 'Địa chỉ chuyển hướng không hợp lệ.'
        };
      }
      const nextCheck = isSafePublicHttpsUrl(nextUrl);
      if (!nextCheck.ok) {
        return {
          ok: false,
          status: 400,
          error: 'SSRF_URL_BLOCKED',
          reason: nextCheck.reason,
          message: 'Đường dẫn chuyển hướng trỏ về địa chỉ không an toàn nên đã bị chặn.'
        };
      }
      currentUrl = nextCheck.url;
      hops += 1;
      continue;
    }

    if (!res || !res.ok) {
      return {
        ok: false,
        status: 502,
        error: 'UPSTREAM_IMAGE_FETCH_FAILED',
        upstreamStatus: Number(res?.status || 0),
        message: 'Không tải được ảnh từ nguồn ngoài (kiểm tra quyền chia sẻ công khai).'
      };
    }

    const ctRaw = String(res.headers?.get?.('content-type') || '').toLowerCase().split(';')[0].trim();
    const mime = ctRaw === 'image/jpg' ? 'image/jpeg' : ctRaw;
    if (!allowedMimes.has(mime)) {
      return {
        ok: false,
        status: 400,
        error: 'UNSUPPORTED_IMAGE_FORMAT',
        contentType: ctRaw,
        message: 'Định dạng tệp tải về không phải ảnh hợp lệ (chỉ hỗ trợ WebP, JPEG, PNG, GIF).'
      };
    }

    const clHeader = Number(res.headers?.get?.('content-length') || 0);
    if (Number.isFinite(clHeader) && clHeader > byteCap) {
      return {
        ok: false,
        status: 413,
        error: 'IMAGE_TOO_LARGE',
        maxBytes: byteCap,
        message: 'Dung lượng ảnh vượt quá giới hạn cho phép.'
      };
    }

    let buf;
    try {
      buf = await res.arrayBuffer();
    } catch {
      return {
        ok: false,
        status: 502,
        error: 'UPSTREAM_IMAGE_FETCH_FAILED',
        message: 'Không thể đọc dữ liệu ảnh từ nguồn ngoài.'
      };
    }
    const bytes = new Uint8Array(buf || new ArrayBuffer(0));
    if (bytes.byteLength < 32) {
      return {
        ok: false,
        status: 400,
        error: 'EMPTY_IMAGE_BODY',
        message: 'Tệp ảnh tải về bị trống hoặc không hợp lệ.'
      };
    }
    if (bytes.byteLength > byteCap) {
      return {
        ok: false,
        status: 413,
        error: 'IMAGE_TOO_LARGE',
        maxBytes: byteCap,
        message: 'Dung lượng ảnh vượt quá giới hạn cho phép.'
      };
    }

    return {
      ok: true,
      status: 200,
      bytes,
      mime,
      contentType: mime,
      byteLength: bytes.byteLength,
      finalUrl: currentUrl,
      redirectCount: hops
    };
  }
}

/**
 * 4. CTV Request visibility guard for Sales vs Manager/Admin/Founder:
 * - Normal Sales sees ONLY requests explicitly assigned to (or claimed by) their own email.
 *   Unassigned requests and requests claimed/assigned to another Sales are strictly hidden.
 * - SuperAdmin / Founder / All-branch viewer / Operator see all.
 * - Branch Manager sees requests matching their branch (and unassigned requests without branchCode yet).
 */
export function isCtvRequestVisibleToSales(reqDoc, actor) {
  if (!reqDoc || typeof reqDoc !== 'object' || !actor || typeof actor !== 'object') return false;
  if (reqDoc.isDeleted === true || String(reqDoc.status || '').toLowerCase() === 'deleted') return false;

  if (actor.isSuperAdmin || actor.isFounderViewer || actor.canViewAllBranches || actor.isOperator) {
    return true;
  }

  if (actor.isManager) {
    const reqBranch = formatCanonicalBranchCode(reqDoc.branchCode || reqDoc.branch || '');
    const actorBranch = formatCanonicalBranchCode(actor.branchCode || actor.branch || '');
    if (!reqBranch) return true; // Unassigned / branchless incoming request stays visible to Manager queue
    if (!actorBranch) return false;
    return reqBranch === actorBranch;
  }

  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const actorStaffId = normalizeCanonicalStaffId(actor.staffId || '');
  if (!actorEmail && !actorStaffId) return false;

  const claimedEmail = String(reqDoc.claimedBySalesEmail || '').trim().toLowerCase();
  const claimedStaffId = normalizeCanonicalStaffId(reqDoc.claimedBySalesStaffId || '');
  if (claimedEmail || claimedStaffId) {
    if (claimedStaffId && actorStaffId) {
      return claimedStaffId === actorStaffId;
    }
    if (claimedEmail && actorEmail && claimedEmail === actorEmail) {
      return true;
    }
    return false;
  }

  const assignedStaffId = normalizeCanonicalStaffId(
    reqDoc.assignedSalesStaffId || reqDoc.ownerStaffId || ''
  );
  const assignedEmail = String(reqDoc.assignedSalesEmail || '').trim().toLowerCase();
  if (!assignedStaffId && !assignedEmail) return false;

  if (assignedStaffId && actorStaffId && assignedStaffId === actorStaffId) {
    return true;
  }
  if (assignedEmail && actorEmail && assignedEmail === actorEmail) {
    return true;
  }
  return false;
}

/**
 * 5. 4-condition AND guard allowing Accountant Pilot Persona to post isolated 2-way comments
 * on Pilot orders ONLY (NEVER touches Live orders, NEVER fires emails).
 */
export function canAccountantPersonaCommentOnPilotOrder({ actor, activeDataEnv, order } = {}) {
  if (!actor || typeof actor !== 'object' || !order || typeof order !== 'object') return false;
  const isPersonaPreview = actor.isPersonaPreview !== undefined
    ? actor.isPersonaPreview === true
    : actor.isPersonaReadOnly === true;
  const persona = String(actor.pilotPersonaActive || actor.persona || '').trim().toLowerCase();
  const envNorm = String(activeDataEnv || '').trim().toLowerCase();
  const orderEnv = String(order.dataEnv || '').trim().toLowerCase();

  return Boolean(
    isPersonaPreview === true
    && persona === 'accountant'
    && envNorm === 'pilot'
    && orderEnv === 'pilot'
  );
}

/**
 * Convenience HTTP guard for ops-comments.js combining canAccountantPersonaCommentOnPilotOrder
 * with read-only persona enforcement.
 */
export function assertPilotCommentPersonaMutationAllowed({ actor, activeDataEnv, order, corsHeaders = {} } = {}) {
  if (!actor || typeof actor !== 'object') {
    return {
      allowed: false,
      isPilotPersonaComment: false,
      status: 401,
      error: 'AUTH_REQUIRED',
      response: new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
      })
    };
  }
  const isReadOnlyPersona = Boolean(
    actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'founder'
  );
  if (!isReadOnlyPersona) {
    return { allowed: true, isPilotPersonaComment: false, suppressEmail: false, response: null };
  }
  if (canAccountantPersonaCommentOnPilotOrder({ actor, activeDataEnv, order })) {
    return { allowed: true, isPilotPersonaComment: true, suppressEmail: true, response: null };
  }
  return {
    allowed: false,
    isPilotPersonaComment: false,
    status: 403,
    error: 'PERSONA_PREVIEW_READ_ONLY',
    response: new Response(
      JSON.stringify({
        ok: false,
        error: 'PERSONA_PREVIEW_READ_ONLY',
        reason: 'PERSONA_PREVIEW_READ_ONLY',
        message: 'Chế độ xem thử vai trò chỉ cho phép bình luận trên đơn hàng thuộc môi trường Pilot.'
      }),
      {
        status: 403,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
      }
    )
  };
}

const SIGNATURE_ALLOWED_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
const SIGNATURE_INTERNAL_STAFF_ROLES = new Set([
  'super_admin',
  'admin',
  'founder',
  'director',
  'manager',
  'ops_manager',
  'sales',
  'ops_sales',
  'sale',
  'accountant',
  'ops_accountant',
  'ke_toan',
  'product',
  'product_staff',
  'ops_product',
  'operator',
  'ops_operator',
  'ops',
  'staff',
  'marketing',
  'hr',
  'it'
]);
const SIGNATURE_INACTIVE_STATUSES = new Set([
  'inactive',
  'departed',
  'resigned',
  'locked',
  'deleted',
  'disabled',
  'nghi viec',
  'nghỉ việc',
  'da nghi',
  'đã nghỉ'
]);

/**
 * Build locked R2 key for Sales/Staff email signature image: signatures/<staffId>/slot_{1|2}.<ext>
 */
export function buildSignatureImageR2Key(targetStaffId, slotIndex, ext) {
  const cleanStaffId = String(targetStaffId || '').trim();
  if (!/^[A-Za-z0-9._@-]{2,64}$/.test(cleanStaffId) || cleanStaffId.includes('..')) {
    return '';
  }
  const slotNum = Number(slotIndex);
  if (slotNum !== 1 && slotNum !== 2) return '';
  const rawExt = String(ext || '').trim().toLowerCase().replace(/^\./, '');
  if (!SIGNATURE_ALLOWED_EXTS.has(rawExt)) return '';
  const normExt = rawExt === 'jpeg' ? 'jpg' : rawExt;
  return `signatures/${cleanStaffId}/slot_${slotNum}.${normExt}`;
}

/**
 * 6. v6.8.41: Staff Email Signature Image Write Guard (Anti-IDOR + CTV Hard Block + R2 Slot Prefix Lock).
 * - Allows active internal staff (Sales, Accountant, Manager, Founder, Product, Operator) to write
 *   ONLY into their own signatures/<staffId>/slot_{1|2}.<ext>.
 * - Allows Founder / Admin to manage company branding or another staff member's signature.
 * - HARD BLOCKS CTV, CTV Pilot Persona, inactive/departed staff, path traversal, and cross-staff IDOR.
 */
export function assertSignatureImageWriteAuthorized(actor, targetStaffId, opts = {}) {
  if (!actor || typeof actor !== 'object') {
    return {
      ok: false,
      status: 401,
      error: 'AUTH_REQUIRED',
      message: 'Vui lòng đăng nhập để tải ảnh chữ ký email.'
    };
  }

  const pilotPersona = String(actor.pilotPersonaActive || actor.persona || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (
    pilotPersona === 'ctv'
    || actor.isCtv === true
    || role === 'ctv'
    || role === 'quick_code'
    || role === 'access_code'
    || role === 'guest'
  ) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      reason: 'CTV_SIGNATURE_WRITE_FORBIDDEN',
      message: 'Tài khoản CTV không được phép tải ảnh chữ ký email nhân sự.'
    };
  }

  const actorStatus = String(actor.status || actor.trangThai || '').trim().toLowerCase();
  if (
    actor.active === false
    || actor.departed === true
    || actor.isDeleted === true
    || actor.loginLocked === true
    || (actorStatus && SIGNATURE_INACTIVE_STATUSES.has(actorStatus))
  ) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      reason: 'INACTIVE_STAFF',
      message: 'Tài khoản nhân sự không còn hoạt động nên không thể cập nhật chữ ký email.'
    };
  }

  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const isInternalStaff = Boolean(
    SIGNATURE_INTERNAL_STAFF_ROLES.has(role)
    || actor.isSuperAdmin === true
    || actor.isAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
    || actor.isManager === true
    || actor.isAccountant === true
    || actor.isStrictAccountant === true
    || actor.isProduct === true
    || actor.isOperator === true
    || actor.isSales === true
    || actorEmail === SUPER_ADMIN_EMAIL
  );
  if (!isInternalStaff) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      reason: 'NOT_INTERNAL_STAFF',
      message: 'Chỉ nhân sự nội bộ đang hoạt động mới được tải ảnh chữ ký email.'
    };
  }

  const cleanTargetId = String(targetStaffId || '').trim();
  if (
    !cleanTargetId
    || cleanTargetId.includes('..')
    || cleanTargetId.includes('/')
    || cleanTargetId.includes('\\')
    || !/^[A-Za-z0-9._@-]{2,64}$/.test(cleanTargetId)
  ) {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_TARGET_STAFF_ID',
      message: 'Mã nhân sự đích không hợp lệ.'
    };
  }

  const isFounderOrAdmin = Boolean(
    !(actor.isPersonaReadOnly === true && pilotPersona)
    && (
      actor.isSuperAdmin === true
      || actor.isAdmin === true
      || actor.isFounder === true
      || actorEmail === SUPER_ADMIN_EMAIL
      || role === 'super_admin'
      || role === 'admin'
      || role === 'founder'
    )
  );

  const actorStaffId = String(actor.staffId || actor.maNv || actor.uid || '').trim();
  const targetUpper = cleanTargetId.toUpperCase();
  const isCompanyTarget = targetUpper === 'COMPANY' || targetUpper === 'COMPANY_DEFAULT';
  const ownsTarget = Boolean(
    !isCompanyTarget
    && (
      (actorStaffId && actorStaffId.toUpperCase() === targetUpper)
      || (actorEmail && actorEmail === cleanTargetId.toLowerCase())
    )
  );

  if (isCompanyTarget && !isFounderOrAdmin) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      reason: 'COMPANY_BRANDING_ADMIN_ONLY',
      message: 'Chỉ Founder hoặc Quản trị viên mới được cập nhật ảnh nhận diện chữ ký công ty.'
    };
  }

  if (!ownsTarget && !isFounderOrAdmin) {
    return {
      ok: false,
      status: 403,
      error: 'FORBIDDEN',
      reason: 'SIGNATURE_IDOR_BLOCKED',
      message: 'Nhân sự chỉ được phép cập nhật ảnh chữ ký cho đúng mã nhân sự của chính mình.'
    };
  }

  const allowedPrefix = `signatures/${cleanTargetId}/`;
  let r2Key = '';
  if (opts && (opts.slot !== undefined || opts.ext !== undefined)) {
    const slotNum = Number(opts.slot);
    if (slotNum !== 1 && slotNum !== 2) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_SIGNATURE_SLOT',
        message: 'Chỉ hỗ trợ tối đa 2 vị trí ảnh chữ ký (slot 1 hoặc slot 2).'
      };
    }
    const rawExt = String(opts.ext || '').trim().toLowerCase().replace(/^\./, '');
    if (!SIGNATURE_ALLOWED_EXTS.has(rawExt)) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_IMAGE_SIGNATURE',
        message: 'Chỉ hỗ trợ định dạng ảnh PNG, JPG, WebP hoặc GIF cho chữ ký email.'
      };
    }
    r2Key = buildSignatureImageR2Key(cleanTargetId, slotNum, rawExt);
  }

  if (opts?.r2Key !== undefined && opts.r2Key !== '') {
    const candidateKey = String(opts.r2Key || '').trim();
    const escapedTarget = cleanTargetId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const strictKeyRe = new RegExp(`^signatures/${escapedTarget}/slot_[12]\\.(?:png|jpg|webp|gif)$`);
    if (!strictKeyRe.test(candidateKey)) {
      return {
        ok: false,
        status: 403,
        error: 'INVALID_SIGNATURE_R2_KEY',
        reason: 'SIGNATURE_R2_PREFIX_MISMATCH',
        message: 'Đường dẫn lưu ảnh chữ ký không đúng chuẩn thư mục nhân sự.'
      };
    }
    r2Key = candidateKey;
  }

  return {
    ok: true,
    status: 200,
    targetStaffId: cleanTargetId,
    allowedPrefix,
    ...(r2Key ? { r2Key } : {}),
    isCompanyAdminOverride: !ownsTarget && isFounderOrAdmin
  };
}

/**
 * 7. v6.8.43 (Wave 0): 3-Role Accounting Isolation Guards (NV005 General / NV006 Tax VAT / NV007 Payment UNC)
 */
export function assertAccountingSubroleAllowed(actor, allowedSubroles = [], corsHeaders = {}) {
  if (!actor || typeof actor !== 'object') {
    return new Response(
      JSON.stringify({ ok: false, error: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' }),
      { status: 401, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) } }
    );
  }
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return null;
  const subrole = resolveAccountingSubrole(actor);
  if (!subrole) return null; // Non-accounting role handled by endpoint's existing RBAC
  const allowed = Array.isArray(allowedSubroles) ? allowedSubroles : [];
  if (allowed.includes(subrole)) return null;
  const roleLabel = subrole === ACCOUNTING_SUBROLES.TAX
    ? 'Kế toán Thuế / Hóa đơn VAT (NV006)'
    : (subrole === ACCOUNTING_SUBROLES.PAYMENT ? 'Kế toán Thanh toán / UNC (NV007)' : 'Kế toán Tổng hợp (NV005)');
  return new Response(
    JSON.stringify({
      ok: false,
      error: 'ACCOUNTING_SUBROLE_FORBIDDEN',
      accountingSubrole: subrole,
      message: `Vai trò ${roleLabel} không có quyền truy cập chức năng hoặc dữ liệu này.`
    }),
    { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) } }
  );
}

export function sanitizeOrderPayloadForActor(record, actor) {
  return stripRestrictedFieldsForAccountingSubrole(record, actor);
}

/**
 * 8. v6.10.7 (Thẻ 25 #4 & #7 — Wave 0 HTTP RBAC Guards for Outside Vouchers & Order CTV Loyalty Lock)
 */
export function assertOutsideVoucherCreator(actor, corsHeaders = {}, opts = {}) {
  if (!actor || typeof actor !== 'object') {
    return new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    });
  }
  if (canActorCreateOutsideVoucher(actor, opts)) return null;
  return new Response(
    JSON.stringify({
      ok: false,
      error: 'OUTSIDE_VOUCHER_CREATOR_FORBIDDEN',
      message: 'Chỉ Kế toán tổng hợp Lan Anh (NV005) mới có quyền lập phiếu thu/chi ngoài đơn.'
    }),
    { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) } }
  );
}

export function assertFounderPaymentApprover(actor, corsHeaders = {}) {
  if (!actor || typeof actor !== 'object') {
    return new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    });
  }
  if (canActorApproveOutsidePaymentVoucher(actor)) return null;
  return new Response(
    JSON.stringify({
      ok: false,
      error: 'PAYMENT_VOUCHER_APPROVAL_FOUNDER_ONLY',
      message: 'Chỉ Founder mới có quyền duyệt hoặc từ chối phiếu chi ngoài đơn.'
    }),
    { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) } }
  );
}

export function assertApprovedPcDisburser(actor, corsHeaders = {}) {
  if (!actor || typeof actor !== 'object') {
    return new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    });
  }
  if (canActorDisburseApprovedPc(actor)) return null;
  return new Response(
    JSON.stringify({
      ok: false,
      error: 'PAYMENT_DISBURSEMENT_NV007_ONLY',
      message: 'Chỉ Kế toán thanh toán Phương Linh (NV007) mới có quyền thực hiện chuyển tiền và tải UNC cho phiếu chi đã duyệt.'
    }),
    { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) } }
  );
}

export function assertOrderLoyaltyLocker(actor, corsHeaders = {}, opts = {}) {
  if (!actor || typeof actor !== 'object') {
    return new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    });
  }
  if (canActorLockCtvOrderLoyalty(actor, opts)) return null;
  return new Response(
    JSON.stringify({
      ok: false,
      error: 'ORDER_LOYALTY_LOCK_FORBIDDEN',
      message: 'Chỉ Founder hoặc Kế toán tổng hợp Lan Anh (NV005) được cấp quyền mới được khóa, mở khóa hoặc thu hồi điểm tích lũy đơn hàng.'
    }),
    { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) } }
  );
}

/**
 * 9. v6.11.46 (Thẻ 32 — Prompt 1/3 Wave 0 Explicit 78-col M07 & M05 Guards)
 */
function isReadOnlyPilotActorGuard(actor) {
  if (!actor || typeof actor !== 'object') return true;
  if (actor.isPilotInteractiveTest === true && actor.isPersonaReadOnly === false) {
    return false;
  }
  return Boolean(
    actor.isPersonaReadOnly === true
    || actor.isPersonaPreview === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'accountant_general'
    || actor.pilotPersonaActive === 'accountant_tax'
    || actor.pilotPersonaActive === 'accountant_payment'
    || actor.pilotPersonaActive === 'founder'
    || actor.pilotPersonaActive === 'ceo'
  );
}

function isRealFounderOrSuperAdminGuard(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isReadOnlyPilotActorGuard(actor)) return false;
  if (actor.pilotPersonaActive) return false;
  const email = String(actor.email || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || role === 'super_admin'
    || role === 'founder'
    || email === SUPER_ADMIN_EMAIL
    || email === 'founder@timestravel.vn'
  );
}

/**
 * M07 BY guard: ONLY real Founder/SuperAdmin OR explicit BY === true (canCreateDisbursementProposal).
 */
export function canCreateDisbursementProposalActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isReadOnlyPilotActorGuard(actor)) return false;
  if (isRealFounderOrSuperAdminGuard(actor)) return true;
  return Boolean(
    actor.canCreateDisbursementProposal === true
    || actor.permissions?.canCreateDisbursementProposal === true
    || actor.permissions?.col_BY === true
  );
}

/**
 * M07 BT guard: ONLY real Founder/SuperAdmin OR explicit BT === true (canApproveDisbursement).
 */
export function canApproveDisbursementActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isReadOnlyPilotActorGuard(actor)) return false;
  if (isRealFounderOrSuperAdminGuard(actor)) return true;
  return Boolean(
    actor.canApproveDisbursement === true
    || actor.permissions?.canApproveDisbursement === true
    || actor.permissions?.col_BT === true
  );
}

/**
 * M07 AO guard: ONLY real Founder/SuperAdmin OR explicit AO === true (canCreatePaymentVoucher).
 * HARD-BLOCKS NV007 / Payment Accountant from issuing or exporting PC vouchers even if misconfigured!
 */
export function canIssuePaymentVoucherActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isReadOnlyPilotActorGuard(actor)) return false;
  if (isRealFounderOrSuperAdminGuard(actor)) return true;
  const sid = String(actor.staffId || '').trim().toUpperCase();
  const subrole = resolveAccountingSubrole(actor);
  if (
    sid === 'NV007'
    || actor.isPaymentAccountant === true
    || subrole === ACCOUNTING_SUBROLES.PAYMENT
  ) {
    return false;
  }
  return Boolean(
    actor.canCreatePaymentVoucher === true
    || actor.permissions?.canCreatePaymentVoucher === true
    || actor.permissions?.col_AO === true
  );
}

/**
 * M07 BZ guard: ONLY real Founder/SuperAdmin OR explicit BZ === true (canClassifyCashflow).
 */
export function canClassifyCashflowActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isReadOnlyPilotActorGuard(actor)) return false;
  if (isRealFounderOrSuperAdminGuard(actor)) return true;
  return Boolean(
    actor.canClassifyCashflow === true
    || actor.permissions?.canClassifyCashflow === true
    || actor.permissions?.col_BZ === true
  );
}

/**
 * M05 Test-data flag guard: EXCLUSIVELY real Founder/SuperAdmin (NEVER Pilot Read-Only or Persona).
 */
export function canManageTestDataFlagActor(actor) {
  return isRealFounderOrSuperAdminGuard(actor);
}

export function assertCanCreateDisbursementProposal(actor, corsHeaders = {}) {
  if (!actor || typeof actor !== 'object') {
    return new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    });
  }
  if (canCreateDisbursementProposalActor(actor)) return null;
  return new Response(
    JSON.stringify({
      ok: false,
      error: 'DISBURSEMENT_PROPOSAL_CREATE_FORBIDDEN',
      message: 'Tài khoản không có quyền tạo đề nghị chi (cột BY).'
    }),
    { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) } }
  );
}

export function assertCanApproveDisbursement(actor, corsHeaders = {}) {
  if (!actor || typeof actor !== 'object') {
    return new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    });
  }
  if (canApproveDisbursementActor(actor)) return null;
  return new Response(
    JSON.stringify({
      ok: false,
      error: 'DISBURSEMENT_APPROVAL_FORBIDDEN',
      message: 'Chỉ Founder hoặc nhân sự có quyền Duyệt chi (cột BT) mới được duyệt hoặc trả lại đề nghị chi.'
    }),
    { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) } }
  );
}

export function assertCanIssuePaymentVoucher(actor, corsHeaders = {}) {
  if (!actor || typeof actor !== 'object') {
    return new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    });
  }
  if (canIssuePaymentVoucherActor(actor)) return null;
  return new Response(
    JSON.stringify({
      ok: false,
      error: 'PAYMENT_VOUCHER_ISSUE_FORBIDDEN',
      message: 'Tài khoản không có quyền lập hoặc xuất phiếu chi (cột AO).'
    }),
    { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) } }
  );
}

export function assertCanClassifyCashflow(actor, corsHeaders = {}) {
  if (!actor || typeof actor !== 'object') {
    return new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    });
  }
  if (canClassifyCashflowActor(actor)) return null;
  return new Response(
    JSON.stringify({
      ok: false,
      error: 'CASHFLOW_CLASSIFY_FORBIDDEN',
      message: 'Tài khoản không có quyền phân loại thu/chi (cột BZ).'
    }),
    { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) } }
  );
}

export function assertCanManageTestDataFlag(actor, corsHeaders = {}) {
  if (!actor || typeof actor !== 'object') {
    return new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED', message: 'Vui lòng đăng nhập để tiếp tục.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    });
  }
  if (canManageTestDataFlagActor(actor)) return null;
  return new Response(
    JSON.stringify({
      ok: false,
      error: 'TEST_DATA_FLAG_FOUNDER_ONLY',
      message: 'Chỉ Founder hoặc SuperAdmin thực mới được gắn hoặc gỡ cờ dữ liệu TEST.'
    }),
    { status: 403, headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) } }
  );
}

export {
  ACCOUNTING_SUBROLES,
  resolveAccountingSubrole,
  stripRestrictedFieldsForAccountingSubrole,
  isOrderHasCodeUnreturned,
  formatPublicStaffTitle,
  classifyDueStatusVn,
  computeDebtDueStatusVn,
  SUPPORT_ROUTING_SLA_MINUTES,
  resolveSupportSlaAndOwner,
  stampImmutableBookingDate,
  computeOrderCodeReturnState,
  formatPaymentMethodVi,
  sanitizeEmailSignatureHtml,
  validateImageMagicBytes,
  isLanAnhGeneralAccountant,
  canActorActAsFounder,
  canActorCreateOutsideVoucher,
  canActorApproveOutsidePaymentVoucher,
  canActorDisburseApprovedPc,
  canActorLockCtvOrderLoyalty
};
