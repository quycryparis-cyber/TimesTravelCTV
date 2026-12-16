/**
 * (4) Admin & Staff 10-Permission Custom Claims Sync (functions/api/sync-claims.js)
 * - Verifies caller's Firebase ID Token via IdentityToolkit accounts:lookup
 * - Reads portal_admins/{email} from Firestore via Service Account
 * - Writes exact 10 ADMIN_PERMISSIONS into Firebase Custom Claims (0 extra Firestore rule reads!)
 */
import {
  ADMIN_PERMISSION_KEYS,
  getGoogleSaAccessToken,
  parseFirestoreDoc,
  jsonResponse
} from '../_lib/edgeAuth.js';

const SUPER_ADMINS = new Set(['book.timestravel@gmail.com']);

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const authHdr = request.headers.get('Authorization') || '';
  const idToken = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
  if (!idToken) return jsonResponse({ ok: false, error: 'AUTH_REQUIRED' }, 401);

  const projectId = env.FB_PROJECT_ID || env.FIREBASE_PROJECT_ID || 'timestravelctv';
  const apiKey = env.FB_WEB_API_KEY || '';
  if (!apiKey) return jsonResponse({ ok: false, error: 'MISSING_FB_API_KEY' }, 500);

  // 1. Verify caller ID Token securely against Google IdentityToolkit
  const lookupRes = await fetcher(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken })
  });
  const lookupData = await lookupRes.json().catch(() => null);
  const user = lookupData?.users?.[0];
  if (!lookupRes.ok || !user?.localId || !user?.email) {
    return jsonResponse({ ok: false, error: 'INVALID_ID_TOKEN' }, 401);
  }
  const email = String(user.email).trim().toLowerCase();
  const isSuper = SUPER_ADMINS.has(email);

  // 2. Fetch Service Account token for Firestore + IdentityToolkit Admin
  const saToken = await getGoogleSaAccessToken(
    env,
    'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
    fetcher
  );

  // 3. Read portal_admins/{email}
  let adminRec = null;
  if (!isSuper) {
    const fsRes = await fetcher(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/portal_admins/${encodeURIComponent(email)}`,
      { headers: { Authorization: `Bearer ${saToken}` } }
    );
    if (fsRes.ok) {
      adminRec = parseFirestoreDoc(await fsRes.json().catch(() => null));
    }
  }

  const activeAdmin = isSuper || Boolean(adminRec && adminRec.active !== false);
  const staffRole = isSuper ? 'super_admin' : (activeAdmin ? String(adminRec?.staffRole || adminRec?.role || 'admin') : 'ctv');
  const claims = {
    role: staffRole,
    ctvAccess: true,
    isSuperAdmin: isSuper,
    isAdmin: activeAdmin,
    isStaff: activeAdmin || staffRole === 'sales' || staffRole === 'product_staff'
  };

  for (const key of ADMIN_PERMISSION_KEYS) {
    const granted = isSuper || Boolean(activeAdmin && adminRec?.permissions?.[key] === true);
    claims[`perm_${key}`] = granted;
  }

  // 4. Write Custom Claims onto Firebase Auth user record
  const updRes = await fetcher(
    `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/accounts:update`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${saToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        localId: user.localId,
        customAttributes: JSON.stringify(claims)
      })
    }
  );
  if (!updRes.ok) {
    return jsonResponse({ ok: false, error: 'CLAIMS_UPDATE_FAILED' }, 502);
  }

  return jsonResponse({ ok: true, updated: true, email, role: staffRole, claims });
}
