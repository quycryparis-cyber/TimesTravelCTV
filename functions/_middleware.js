/**
 * (1) Global Cloudflare Edge Firewall Middleware (functions/_middleware.js)
 * - 301 canonical redirect from main *.pages.dev host to https://ctv.timestravel.vn (allows preview hash subdomains)
 * - Strict CORS origin whitelist for /api/*
 * - Request size ceiling guard (<= 16 KB standard API, <= 256 KB /api/hotel-media, <= 2.2 MB /api/media-upload)
 */
import { PROD_ORIGIN, isAllowedOrigin, jsonResponse } from './_lib/edgeAuth.js';

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  // 1. Canonical 301 redirect from bare pages.dev production host -> ctv.timestravel.vn
  if (url.hostname === 'timestravelctv-app.pages.dev' || url.hostname === 'timestravel-ctv.pages.dev') {
    const prodBase = String(env?.PUBLIC_ORIGIN || PROD_ORIGIN).replace(/\/$/, '');
    return Response.redirect(`${prodBase}${url.pathname}${url.search}`, 301);
  }

  // 1b. Canonical /KLV route normalization (301 redirect /klv, /KLV/, /klv/ -> /KLV; normalize ?orderCode/?order_code -> ?order & allowlist order, comment, tab, requestId)
  if (/^\/klv\/?$/i.test(url.pathname)) {
    const cleanParams = new URLSearchParams();
    const orderParam = String(
      url.searchParams.get('order')
      || url.searchParams.get('orderCode')
      || url.searchParams.get('order_code')
      || ''
    ).trim();
    const commentParam = String(
      url.searchParams.get('comment')
      || url.searchParams.get('commentId')
      || ''
    ).trim();
    const tabParam = String(url.searchParams.get('tab') || '').trim();
    const requestIdParam = String(url.searchParams.get('requestId') || '').trim();
    if (orderParam) cleanParams.set('order', orderParam);
    if (commentParam) cleanParams.set('comment', commentParam);
    if (tabParam) cleanParams.set('tab', tabParam);
    if (requestIdParam) cleanParams.set('requestId', requestIdParam);
    const allowedKeys = new Set(['order', 'comment', 'tab', 'requestId']);
    const hasExtraParams = [...url.searchParams.keys()].some((k) => !allowedKeys.has(k));
    if (url.pathname !== '/KLV' || hasExtraParams) {
      const qs = cleanParams.toString();
      return Response.redirect(`${url.origin}/KLV${qs ? `?${qs}` : ''}`, 301);
    }
  }

  // 2. Skip CORS/API checks for static assets
  if (!url.pathname.startsWith('/api/')) {
    return next();
  }

  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }

  const corsHeaders = origin
    ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona, X-TT-Signature, X-TT-Timestamp, X-TT-Nonce, X-TT-Domain, X-TT-Workbook-Id',
        Vary: 'Origin'
      }
    : {};

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  // 3. Enforce hard Content-Length ceiling before handler parses body
  const cl = Number(request.headers.get('Content-Length') || 0);
  let maxBytes = 16_384;
  if (url.pathname === '/api/media-upload') maxBytes = 2_200_000;
  else if (url.pathname === '/api/ops-media') maxBytes = 6_000_000;
  else if (
    url.pathname === '/api/ops-suppliers'
    || url.pathname === '/api/ops-reconcile'
    || url.pathname === '/api/ops-staff'
    || url.pathname === '/api/ops-sheet-bridge'
  ) maxBytes = 512_000;
  else if (url.pathname === '/api/hotel-media') maxBytes = 262_144;
  else if (url.pathname === '/api/ops-orders' || url.pathname === '/api/ops-email' || url.pathname === '/api/ops-reports') maxBytes = 131_072;
  else if (
    url.pathname === '/api/ops-vouchers'
    || url.pathname === '/api/ops-invoices'
    || url.pathname === '/api/ops-commissions'
    || url.pathname === '/api/ops-customers'
    || url.pathname === '/api/ops-config'
    || url.pathname === '/api/ops-comments'
    || url.pathname === '/api/quote-share'
    || url.pathname === '/api/catalog-writeback'
  ) maxBytes = 65_536;
  if (cl > maxBytes) {
    return jsonResponse({ ok: false, error: 'PAYLOAD_TOO_LARGE', maxBytes }, 413, corsHeaders);
  }

  const response = await next();
  if (!origin) return response;

  const patched = new Response(response.body, response);
  for (const [k, v] of Object.entries(corsHeaders)) patched.headers.set(k, v);
  return patched;
}
