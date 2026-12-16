/**
 * (7) Same-Origin Firebase Auth Reverse Proxy (functions/__/auth/[[path]].js)
 * - Proxies https://ctv.timestravel.vn/__/auth/* -> https://timestravelctv.firebaseapp.com/__/auth/*
 * - Eliminates Safari ITP 3rd-party cookie blocking for Google Sign-In on custom domain!
 */
export async function onRequest(context) {
  const { request, env } = context;
  const projectId = env.FB_PROJECT_ID || env.FIREBASE_PROJECT_ID || 'timestravelctv';
  const incoming = new URL(request.url);
  const target = new URL(`https://${projectId}.firebaseapp.com${incoming.pathname}${incoming.search}`);

  const fwdHeaders = new Headers(request.headers);
  fwdHeaders.set('Host', `${projectId}.firebaseapp.com`);
  fwdHeaders.delete('CF-Connecting-IP');

  const init = {
    method: request.method,
    headers: fwdHeaders,
    redirect: 'manual'
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body;
  }

  const upstream = await fetch(target.toString(), init);
  const resHeaders = new Headers(upstream.headers);
  // Ensure auth handler never gets blocked by stale cache
  resHeaders.set('Cache-Control', 'no-store');
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: resHeaders
  });
}
