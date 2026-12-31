// Device registration is opt-in and never admits a user to private data.
// Zero-KB CTV Isolation: NEVER statically import OpsClient.js or src/views/ops/* here;
// call /api/ops-push and /api/ops-config directly via fetch() with Bearer ID token.
const DEFAULT_SDK = 'https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging.js';
const DEFAULT_APP_SDK = 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
export const PUSH_TOKEN_STORAGE_KEY = 'tt_ops_push_token_v1';
export const PUSH_BOUND_UID_STORAGE_KEY = 'tt_push_bound_uid_v1';
const iosMessage = 'Trên iPhone/iPad (bắt buộc iOS 16.4+), KHÔNG bật trực tiếp trong Zalo hay tab Safari. Mở ctv.timestravel.vn bằng Safari -> bấm Chia sẻ -> Thêm vào MH chính -> mở App Times CTV từ màn hình chính rồi vào Quản lý -> Thông báo điện thoại để bật.';
const isIosDevice = (n) => /iPhone|iPad|iPod/.test(n?.userAgent ?? '')
  || (/Mac/.test(n?.platform ?? '') && Number(n?.maxTouchPoints || 0) > 1);

export function detectInAppBrowser(n) {
  const ua = String(n?.userAgent ?? '');
  if (!ua) return '';
  if (/Zalo/i.test(ua)) return 'Zalo';
  if (/Messenger/i.test(ua)) return 'Messenger';
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return 'Facebook';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/Line\//i.test(ua)) return 'LINE';
  return '';
}

export function parseIosVersion(n) {
  const ua = String(n?.userAgent ?? '');
  const m = ua.match(/OS\s+(\d+)[_.](\d+)/i);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return null;
  return { major, minor, label: `${major}.${minor}` };
}

function safeStorageGet(storage, key) {
  try { return String(storage?.getItem?.(key) || '').trim(); } catch (_) { return ''; }
}
function safeStorageSet(storage, key, value) {
  try {
    if (value) storage?.setItem?.(key, String(value));
    else storage?.removeItem?.(key);
  } catch (_) {}
}

export function supportPush({ nav = globalThis.navigator, win = globalThis.window, notifications = globalThis.Notification } = {}) {
  const ios = isIosDevice(nav);
  const platform = ios ? 'ios' : (/Android/i.test(nav?.userAgent ?? '') ? 'android' : 'web');
  const inAppName = detectInAppBrowser(nav);
  if (inAppName) {
    const targetBrowser = ios ? 'Safari' : 'Chrome';
    return {
      ok: false,
      reason: 'IN_APP_BROWSER_BLOCKED',
      platform,
      inAppName,
      message: `Bạn đang mở link trực tiếp trong ${inAppName}. Không bấm bật tại đây — hãy mở ctv.timestravel.vn bằng ${targetBrowser}, cài App Times CTV ra màn hình chính rồi mở từ icon ngoài màn hình chính để bật thông báo.`
    };
  }
  if (ios) {
    const iosVer = parseIosVersion(nav);
    if (iosVer && (iosVer.major < 16 || (iosVer.major === 16 && iosVer.minor < 4))) {
      return {
        ok: false,
        reason: 'IOS_VERSION_TOO_OLD',
        platform: 'ios',
        iosVersion: iosVer.label,
        message: `Thiết bị đang dùng iOS ${iosVer.label}. Apple chỉ hỗ trợ thông báo đẩy Web App từ iOS 16.4 trở lên — vui lòng cập nhật iOS rồi thêm App ra màn hình chính.`
      };
    }
    if (!nav?.standalone && !win?.matchMedia?.('(display-mode: standalone)')?.matches) {
      return { ok: false, reason: 'IOS_HOME_SCREEN_REQUIRED', platform: 'ios', message: iosMessage };
    }
  }
  if (!win?.isSecureContext || !nav?.serviceWorker || !notifications?.requestPermission || !win.PushManager) {
    return { ok: false, reason: 'UNSUPPORTED', platform, message: 'Thiết bị hoặc trình duyệt chưa hỗ trợ thông báo web.' };
  }
  if (notifications.permission === 'denied') {
    return { ok: false, reason: 'PERMISSION_DENIED', platform, message: 'Thông báo đang bị chặn. Mở cài đặt thiết bị để cấp lại.' };
  }
  return {
    ok: true,
    platform,
    permission: String(notifications.permission || 'default')
  };
}

export async function fetchWebPushConfig({
  idToken = '',
  fetcher = globalThis.fetch,
  endpoint = '/api/ops-config'
} = {}) {
  const fallback = { enabled: false, vapidPublicKey: '', mode: 'not_configured', reachable: false };
  if (!idToken || typeof fetcher !== 'function') return fallback;
  try {
    const res = await fetcher(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json'
      },
      credentials: 'omit',
      cache: 'no-store',
      body: JSON.stringify({ action: 'get_config' })
    });
    if (!res?.ok) return fallback;
    const data = await res.json().catch(() => null);
    const wp = data?.webPush || data?.config?.webPush || null;
    const key = typeof wp?.vapidPublicKey === 'string' ? wp.vapidPublicKey.trim() : '';
    if (!key) {
      return {
        enabled: false,
        vapidPublicKey: '',
        mode: wp?.mode || 'not_configured',
        reachable: true
      };
    }
    return {
      enabled: Boolean(wp?.enabled && key),
      vapidPublicKey: key,
      mode: wp?.mode || 'configured',
      reachable: true
    };
  } catch (_) {
    return fallback;
  }
}

export async function fetchOpsPushDeviceStatus({
  idToken = '',
  fetcher = globalThis.fetch,
  endpoint = '/api/ops-push'
} = {}) {
  const fallback = {
    ok: false,
    reachable: false,
    webPushConfigured: false,
    activeDeviceCount: 0,
    maxDevicesPerUid: 0,
    devices: []
  };
  if (!idToken || typeof fetcher !== 'function') return fallback;
  try {
    const res = await fetcher(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json'
      },
      credentials: 'omit',
      cache: 'no-store',
      body: JSON.stringify({ action: 'device_status' })
    });
    if (!res?.ok) return fallback;
    const data = await res.json().catch(() => null);
    if (!data || data.ok !== true) return { ...fallback, reachable: true };
    return {
      ok: true,
      reachable: true,
      webPushConfigured: data.webPushConfigured === true,
      activeDeviceCount: Math.max(0, Number(data.activeDeviceCount) || 0),
      maxDevicesPerUid: Math.max(0, Number(data.maxDevicesPerUid) || 0),
      devices: Array.isArray(data.devices) ? data.devices : []
    };
  } catch (_) {
    return fallback;
  }
}

export function getLocalPushDeviceSnapshot({
  nav = globalThis.navigator,
  win = globalThis.window,
  notifications = globalThis.Notification,
  storage = globalThis.localStorage,
  expectedUid = ''
} = {}) {
  const support = supportPush({ nav, win, notifications });
  const storedToken = safeStorageGet(storage, PUSH_TOKEN_STORAGE_KEY);
  const storedBoundUid = safeStorageGet(storage, PUSH_BOUND_UID_STORAGE_KEY);
  const cleanExpectedUid = String(expectedUid || '').trim();
  const uidMatches = !cleanExpectedUid || !storedBoundUid || storedBoundUid === cleanExpectedUid;
  const enabledOnThisDevice = Boolean(
    support.ok
    && support.permission === 'granted'
    && storedToken
    && uidMatches
  );
  return {
    support,
    hasStoredToken: Boolean(storedToken),
    boundUid: storedBoundUid,
    enabledOnThisDevice,
    statusLabel: enabledOnThisDevice ? 'Đã bật' : 'Chưa bật'
  };
}

export async function registerOpsPushDevice({
  token = '',
  platform = 'web',
  deviceName = 'Times Travel App',
  idToken = '',
  fetcher = globalThis.fetch,
  endpoint = '/api/ops-push',
  storage = globalThis.localStorage
} = {}) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken || !idToken || typeof fetcher !== 'function') {
    return { ok: false, error: 'MISSING_TOKEN_OR_AUTH' };
  }
  const res = await fetcher(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json'
    },
    credentials: 'omit',
    cache: 'no-store',
    body: JSON.stringify({
      action: 'register_device',
      token: cleanToken,
      platform,
      deviceName
    })
  });
  const data = await res.json().catch(() => null);
  if (res.ok && data?.ok === true) {
    safeStorageSet(storage, PUSH_TOKEN_STORAGE_KEY, cleanToken);
    return data;
  }
  return { ok: false, status: res.status, error: data?.error || 'PUSH_REGISTER_FAILED', message: data?.message || '' };
}

export async function unregisterOpsPushDevice({
  token = '',
  idToken = '',
  firebaseApp = null,
  messagingSdk = null,
  fetcher = globalThis.fetch,
  endpoint = '/api/ops-push',
  storage = globalThis.localStorage
} = {}) {
  const storedToken = safeStorageGet(storage, PUSH_TOKEN_STORAGE_KEY);
  const effectiveToken = String(token || storedToken || '').trim();
  let unregistered = false;
  try {
    if (effectiveToken && idToken && typeof fetcher === 'function') {
      const res = await fetcher(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json'
        },
        credentials: 'omit',
        cache: 'no-store',
        keepalive: true,
        body: JSON.stringify({
          action: 'unregister_device',
          token: effectiveToken
        })
      }).catch(() => null);
      if (res?.ok) {
        const data = await res.json().catch(() => null);
        unregistered = Boolean(data?.ok);
      }
    }
  } catch (_) {}
  if (firebaseApp) {
    await disablePush({ firebaseApp, messagingSdk }).catch(() => false);
  }
  safeStorageSet(storage, PUSH_TOKEN_STORAGE_KEY, '');
  safeStorageSet(storage, PUSH_BOUND_UID_STORAGE_KEY, '');
  return { ok: true, unregistered, hadToken: Boolean(effectiveToken) };
}

async function resolveFirebaseAppForPush({ firebaseApp = null, messagingSdk = null, fetcher = globalThis.fetch } = {}) {
  // When a unit test injects a mock messagingSdk, reuse the caller's firebaseApp directly.
  if (messagingSdk && firebaseApp) return firebaseApp;
  // In real browsers, RequestClient's firebaseApp comes from the self-hosted firebase-auth.esm.js bundle
  // which has a separate component registry from gstatic firebase-messaging.js.
  // Always initialize/reuse a dedicated app from the SAME gstatic firebase-app.js module!
  if (globalThis.__TT_FCM_GSTATIC_APP__) return globalThis.__TT_FCM_GSTATIC_APP__;
  if (typeof fetcher === 'function') {
    try {
      const res = await fetcher('/firebase-client-config.json', { cache: 'default' });
      if (res?.ok) {
        const cfg = await res.json().catch(() => null);
        if (cfg?.app?.apiKey && cfg?.app?.projectId) {
          const core = await import(DEFAULT_APP_SDK);
          const existing = typeof core.getApps === 'function' ? core.getApps() : [];
          const found = Array.isArray(existing)
            ? (existing.find((a) => a && a.name === 'TimesTravelCTV-FCM') || existing[0] || null)
            : null;
          const app = found || core.initializeApp(cfg.app, 'TimesTravelCTV-FCM');
          try { globalThis.__TT_FCM_GSTATIC_APP__ = app; } catch (_) {}
          return app;
        }
      }
    } catch (_) {
      // fall back below
    }
  }
  return firebaseApp || globalThis.__TT_FIREBASE_APP__ || null;
}

async function enableAfterPermission({
  firebaseApp,
  vapidKey,
  register,
  deviceName,
  boundUid,
  nav,
  win,
  notifications,
  messagingSdk,
  fetcher,
  storage
}) {
  const supported = supportPush({ nav, win, notifications });
  if (!supported.ok) return supported;
  // Request permission before awaiting any SDK/network work, within the button's user activation.
  const permission = await notifications.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: 'PERMISSION_NOT_GRANTED', message: 'Chưa bật thông báo trên thiết bị.' };
  const resolvedApp = await resolveFirebaseAppForPush({ firebaseApp, messagingSdk, fetcher });
  if (!resolvedApp) {
    return { ok: false, reason: 'FIREBASE_APP_UNAVAILABLE', message: 'Chưa khởi tạo được kết nối Firebase trên trình duyệt. Vui lòng tải lại trang rồi thử lại.' };
  }
  const sdk = messagingSdk ?? await import(DEFAULT_SDK);
  if (!await sdk.isSupported()) return { ok: false, reason: 'FCM_UNSUPPORTED', message: 'Thiết bị chưa hỗ trợ Firebase Messaging.' };
  if (typeof nav.serviceWorker.getRegistration === 'function' && typeof nav.serviceWorker.register === 'function') {
    const existingReg = await nav.serviceWorker.getRegistration('/').catch(() => null);
    if (!existingReg) {
      await nav.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null);
    }
  }
  const serviceWorkerRegistration = await nav.serviceWorker.ready;
  const scope = new URL(serviceWorkerRegistration.scope);
  if (scope.origin !== win.location.origin || !win.location.pathname.startsWith(scope.pathname)) {
    throw Error('WRONG_PUSH_WORKER');
  }
  const messaging = sdk.getMessaging(resolvedApp);
  const token = await sdk.getToken(messaging, { vapidKey, serviceWorkerRegistration });
  if (typeof token !== 'string' || !token) throw Error('MISSING_PUSH_TOKEN');
  const result = await register({ token, platform: supported.platform, deviceName });
  if (result?.ok !== true) throw Error(result?.error || 'PUSH_REGISTER_FAILED');
  safeStorageSet(storage, PUSH_TOKEN_STORAGE_KEY, token);
  if (boundUid) safeStorageSet(storage, PUSH_BOUND_UID_STORAGE_KEY, boundUid);
  return { ok: true, platform: supported.platform, message: 'Đã bật thông báo trên thiết bị này.', token };
}

export function enablePush({
  firebaseApp,
  vapidKey,
  register,
  idToken = '',
  boundUid = '',
  deviceName = 'Times Travel App',
  nav = globalThis.navigator,
  win = globalThis.window,
  notifications = globalThis.Notification,
  messagingSdk,
  fetcher = globalThis.fetch,
  endpoint = '/api/ops-push',
  storage = globalThis.localStorage
} = {}) {
  const effectiveRegister = typeof register === 'function'
    ? register
    : (idToken ? (dev) => registerOpsPushDevice({ ...dev, idToken, fetcher, endpoint, storage }) : null);
  if (typeof effectiveRegister !== 'function' || typeof vapidKey !== 'string' || !/^[a-zA-Z0-9_=-]{20,256}$/.test(vapidKey)) {
    return Promise.resolve({
      ok: false,
      reason: 'PUSH_NOT_CONFIGURED',
      message: 'Máy chủ chưa cấu hình khóa thông báo đẩy (FCM_WEB_PUSH_VAPID_KEY). Chuông Web và email vẫn hoạt động độc lập.'
    });
  }
  return enableAfterPermission({
    firebaseApp: firebaseApp || globalThis.__TT_FIREBASE_APP__ || null,
    vapidKey,
    register: effectiveRegister,
    deviceName,
    boundUid: String(boundUid || '').trim(),
    nav,
    win,
    notifications,
    messagingSdk,
    fetcher,
    storage
  }).catch((err) => {
    const code = String(err?.code || err?.name || '').trim();
    const detail = String(err?.message || '').trim().slice(0, 120);
    try { console.error('[PushManager] enablePush failed:', code, detail, err); } catch (_) {}
    const hint = code || detail;
    return {
      ok: false,
      reason: 'PUSH_REGISTER_FAILED',
      errorCode: code,
      message: hint
        ? `Chưa đăng ký được thiết bị (${hint}). Vui lòng tải lại trang và thử lại.`
        : 'Chưa đăng ký được thiết bị. Thử lại sau.'
    };
  });
}

export async function verifyLivePushSubscription({ nav = globalThis.navigator } = {}) {
  try {
    if (!nav?.serviceWorker) return { checked: false, hasLiveSubscription: true };
    const reg = typeof nav.serviceWorker.getRegistration === 'function'
      ? await nav.serviceWorker.getRegistration('/').catch(() => null)
      : null;
    if (!reg || typeof reg.pushManager?.getSubscription !== 'function') {
      return { checked: false, hasLiveSubscription: true };
    }
    const sub = await reg.pushManager.getSubscription().catch(() => null);
    return { checked: true, hasLiveSubscription: Boolean(sub) };
  } catch (_) {
    return { checked: false, hasLiveSubscription: true };
  }
}

export async function disablePush({ firebaseApp, messagingSdk } = {}) {
  try {
    if (!firebaseApp) return false;
    const sdk = messagingSdk ?? await import(DEFAULT_SDK);
    if (!await sdk.isSupported()) return false;
    return await sdk.deleteToken(sdk.getMessaging(firebaseApp));
  } catch (_) {
    return false;
  }
}

export async function sendSelfTestPush({
  idToken = '',
  token = '',
  fetcher = globalThis.fetch,
  endpoint = '/api/ops-push',
  storage = globalThis.localStorage
} = {}) {
  if (!idToken || typeof fetcher !== 'function') {
    return { ok: false, error: 'MISSING_AUTH', message: 'Vui lòng đăng nhập lại trước khi gửi thử thông báo.' };
  }
  const effectiveToken = String(token || safeStorageGet(storage, PUSH_TOKEN_STORAGE_KEY) || '').trim();
  try {
    const res = await fetcher(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json'
      },
      credentials: 'omit',
      cache: 'no-store',
      body: JSON.stringify({
        action: 'self_test_push',
        ...(effectiveToken ? { token: effectiveToken } : {})
      })
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok === true) return data;
    return {
      ok: false,
      status: res.status,
      error: data?.error || 'SELF_TEST_PUSH_FAILED',
      message: data?.message || 'Chưa gửi được thông báo thử. Vui lòng thử lại.'
    };
  } catch (_) {
    return { ok: false, error: 'SELF_TEST_PUSH_NETWORK_ERROR', message: 'Lỗi mạng khi gửi thử thông báo.' };
  }
}
