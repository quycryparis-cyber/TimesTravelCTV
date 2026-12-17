/**
 * Same-Origin Firebase Auth Init Endpoint (functions/__/firebase/init.json.js)
 * Required by Firebase /__/auth/handler.js when authDomain is proxied on custom domain ctv.timestravel.vn.
 */
export async function onRequestGet(context) {
  const { env } = context;
  const cfg = {
    apiKey: env?.FB_WEB_API_KEY || 'AIzaSyDyUkXoHue9bEw_HV6vJGfCaiHhQVnFemg',
    authDomain: 'ctv.timestravel.vn',
    projectId: env?.FB_PROJECT_ID || env?.FIREBASE_PROJECT_ID || 'timestravelctv',
    storageBucket: 'timestravelctv.firebasestorage.app',
    messagingSenderId: '288201427748',
    appId: '1:288201427748:web:8c1d1f392ce6ec8ff941b1',
    measurementId: 'G-GKLE2FE5KZ'
  };
  return new Response(JSON.stringify(cfg), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=300'
    }
  });
}
