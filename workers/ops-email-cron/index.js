/**
 * Times Travel CTV v6.11.99 — Standalone Cloudflare Cron Worker
 * Calls HMAC-SHA256 signed endpoints on https://ctv.timestravel.vn:
 *   - Every 5 min  (cron every-5-min) -> POST /api/ops-email { action: "gas_poll_active_threads" }
 *   - Daily 00:30 VN (cron 17:30 UTC) -> POST /api/loyalty-ledger { action: "gas_drain_matured_loyalty" }
 * Zero secrets hardcoded — configure OPS_GAS_WEBHOOK_SECRET as a Cloudflare Worker secret matching Pages.
 */

function toHex(buf) {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return toHex(sig);
}

async function signedPost(env, path, payload) {
  const secret = String(env?.OPS_GAS_WEBHOOK_SECRET || '').trim();
  const baseUrl = String(env?.OPS_API_BASE_URL || 'https://ctv.timestravel.vn').trim().replace(/\/+$/, '');
  if (!secret) {
    return { ok: false, skipped: true, error: 'MISSING_OPS_GAS_WEBHOOK_SECRET' };
  }
  const rawBody = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  const resp = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TT-Gas-Timestamp': timestamp,
      'X-TT-Gas-Signature': signature
    },
    body: rawBody
  });
  let body = null;
  try {
    body = await resp.json();
  } catch {
    body = { ok: false, error: 'NON_JSON_RESPONSE' };
  }
  return { ok: resp.ok && body?.ok !== false, status: resp.status, body };
}

export default {
  async scheduled(controller, env, ctx) {
    const cron = String(controller?.cron || '').trim();
    const run = async () => {
      if (cron === '30 17 * * *') {
        const res = await signedPost(env, '/api/loyalty-ledger', { action: 'gas_drain_matured_loyalty' });
        console.log('loyalty_drain:', JSON.stringify({
          status: Number(res.status || 0),
          error: String(res.error || res.body?.error || ''),
          scannedCount: Number(res.body?.scannedCount || 0),
          updatedCount: Number(res.body?.updatedCount || 0),
          skipped: Boolean(res.skipped || res.body?.skipped),
          reason: String(res.body?.reason || '')
        }));
        return;
      }
      const res = await signedPost(env, '/api/ops-email', { action: 'gas_poll_active_threads' });
      console.log('poll_active_threads:', JSON.stringify({
        status: Number(res.status || 0),
        error: String(res.error || res.body?.error || ''),
        scannedCount: Number(res.body?.scannedCount || 0),
        updatedCount: Number(res.body?.updatedCount || 0),
        skipped: Boolean(res.skipped || res.body?.skipped),
        reason: String(res.body?.reason || '')
      }));
    };
    ctx.waitUntil(run());
  },

  async fetch() {
    return new Response(
      JSON.stringify({ ok: true, worker: 'timestravel-email-cron', version: 'v6.11.99' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
};
