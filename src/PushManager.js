// Device registration is opt-in and never admits a user to private data.
// Zero-KB CTV Isolation: NEVER statically import OpsClient.js or src/views/ops/* here;
// call /api/ops-push and /api/ops-config directly via fetch() with Bearer ID token.
const DEFAULT_SDK = 'https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging.js';
export const PUSH_TOKEN_STORAGE_KEY = 'tt_ops_push_token_v1';
const iosMessage = 'Trên iPhone/iPad (iOS 16.4+), bấm Chia sẻ → Thêm vào MH chính, mở App Times Travel từ màn hình chính rồi bấm Bật thông báo.';
const isIosDevice = (n) => /iPhone|iPad|iPod/.test(n?.userAgent ?? '')
  || (/Mac/.test(n?.platform ?? '') && Number(n?.maxTouchPoints || 0) > 1);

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
  if (ios && !nav?.standalone && !win?.matchMedia?.('(display-mode: standalone)')?.matches) {
    return { ok: false, reason: 'IOS_HOME_SCREEN_REQUIRED', platform: 'ios', message: iosMessage };
  }
  if (!win?.isSecureContext || !nav?.serviceWorker || !notifications?.requestPermission || !win.PushManager) {
    return { ok: false, reason: 'UNSUPPORTED', platform: ios ? 'ios' : 'web', message: 'Thiết bị hoặc trình duyệt chưa hỗ trợ thông báo web.' };
  }
  if (notifications.permission === 'denied') {
    return { ok: false, reason: 'PERMISSION_DENIED', platform: ios ? 'ios' : (/Android/i.test(nav?.userAgent ?? '') ? 'android' : 'web'), message: 'Thông báo đang bị chặn. Mở cài đặt thiết bị để cấp lại.' };
  }
  return {
    ok: true,
    platform: ios ? 'ios' : (/Android/i.test(nav?.userAgent ?? '') ? 'android' : 'web'),
    permission: String(notifications.permission || 'default')
  };
}

export async function fetchWebPushConfig({
  idToken = '',
  fetcher = globalThis.fetch,
  endpoint = '/api/ops-config'
} = {}) {
  const fallback = { enabled: false, vapidPublicKey: '', mode: 'not_configured' };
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
    if (!key) return fallback;
    return {
      enabled: Boolean(wp?.enabled && key),
      vapidPublicKey: key,
      mode: wp?.mode || 'configured'
    };
  } catch (_) {
    return fallback;
  }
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
  return { ok: true, unregistered, hadToken: Boolean(effectiveToken) };
}

async function enableAfterPermission({
  firebaseApp,
  vapidKey,
  register,
  deviceName,
  nav,
  win,
  notifications,
  messagingSdk,
  storage
}) {
  const supported = supportPush({ nav, win, notifications });
  if (!supported.ok) return supported;
  // Request permission before awaiting any SDK/network work, within the button's user activation.
  const permission = await notifications.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: 'PERMISSION_NOT_GRANTED', message: 'Chưa bật thông báo trên thiết bị.' };
  const sdk = messagingSdk ?? await import(DEFAULT_SDK);
  if (!await sdk.isSupported()) return { ok: false, reason: 'FCM_UNSUPPORTED', message: 'Thiết bị chưa hỗ trợ Firebase Messaging.' };
  const serviceWorkerRegistration = await nav.serviceWorker.ready;
  const scope = new URL(serviceWorkerRegistration.scope);
  if (scope.origin !== win.location.origin || !win.location.pathname.startsWith(scope.pathname)) {
    throw Error('WRONG_PUSH_WORKER');
  }
  const messaging = sdk.getMessaging(firebaseApp);
  const token = await sdk.getToken(messaging, { vapidKey, serviceWorkerRegistration });
  if (typeof token !== 'string' || !token) throw Error('MISSING_PUSH_TOKEN');
  const result = await register({ token, platform: supported.platform, deviceName });
  if (result?.ok !== true) throw Error('PUSH_REGISTER_FAILED');
  safeStorageSet(storage, PUSH_TOKEN_STORAGE_KEY, token);
  return { ok: true, platform: supported.platform, message: 'Đã bật thông báo trên thiết bị này.', token };
}

export function enablePush({
  firebaseApp,
  vapidKey,
  register,
  idToken = '',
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
  if (!firebaseApp || typeof effectiveRegister !== 'function' || typeof vapidKey !== 'string' || !/^[a-zA-Z0-9_=-]{20,256}$/.test(vapidKey)) {
    return Promise.resolve({
      ok: false,
      reason: 'PUSH_NOT_CONFIGURED',
      message: 'Thông báo đẩy đang chờ cấu hình VAPID Key trên máy chủ.'
    });
  }
  return enableAfterPermission({
    firebaseApp,
    vapidKey,
    register: effectiveRegister,
    deviceName,
    nav,
    win,
    notifications,
    messagingSdk,
    storage
  }).catch(() => ({ ok: false, reason: 'PUSH_REGISTER_FAILED', message: 'Chưa đăng ký được thiết bị. Thử lại sau.' }));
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
