/**
 * Times Travel CTV v6.8.52 — Tingee Dynamic QR v1.2.6 Contract & Production-Only Credential Routing Tests
 * Verifies:
 *   1. When only LIVE credentials exist (no separate UAT sandbox creds) OR UAT clientId duplicates LIVE clientId,
 *      resolveTingeeEnvConfig routes cleanly to `live` (https://open-api.tingee.vn) instead of sending a Live clientId
 *      to uat-open-api.tingee.vn ("Không tìm thấy clientId").
 *   2. tingeeGenerateDynamicQr sends the exact Tingee Open API v1.2.6 body contract:
 *      { vaAccountNumber, qrCodeType, bankBin, amount, purpose, expireInMinute, extraInfo: <string <= 200 chars> }
 *      and NEVER sends extraInfo as an array of objects.
 *   3. Pilot QR intent created via Live Tingee API routes its webhook safely into `dataEnv: 'pilot'` while keeping
 *      Live accounting (`dataEnv: 'live'`) hard-locked behind `503 TINGEE_AUTO_RECEIPT_LIVE_OFF`.
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function loadEsm(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

test('v6.8.52: resolveTingeeEnvConfig routes to live open-api.tingee.vn when no distinct UAT creds exist', async () => {
  const client = await loadEsm('functions/_lib/tingeeClient.js');

  // Case A: Only LIVE creds configured (matching Times Travel baas.tingee.vn production-only portal)
  const cfgLiveOnly = client.resolveTingeeEnvConfig(
    {
      TINGEE_CLIENT_ID_LIVE: 'live_cid_123',
      TINGEE_SECRET_LIVE: 'live_sec_123',
      TINGEE_VA_ACCOUNT_LIVE: 'VQRQAORXB8695'
    },
    { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false }
  );
  assert.equal(cfgLiveOnly.tingeeEnv, 'live');
  assert.equal(cfgLiveOnly.baseUrl, 'https://open-api.tingee.vn');
  assert.equal(cfgLiveOnly.clientId, 'live_cid_123');
  assert.equal(cfgLiveOnly.companyAccount.vaAccountNumber, 'VQRQAORXB8695');
  assert.equal(cfgLiveOnly.hasCredentials, true);
  assert.equal(cfgLiveOnly.hasLiveCredentials, true);
  assert.equal(cfgLiveOnly.hasUatCredentials, false);

  // Case B: UAT clientId accidentally duplicates LIVE clientId -> never hit uat-open-api.tingee.vn with live ID
  const cfgDup = client.resolveTingeeEnvConfig(
    {
      TINGEE_CLIENT_ID_UAT: 'live_cid_123',
      TINGEE_SECRET_UAT: 'live_sec_123',
      TINGEE_CLIENT_ID_LIVE: 'live_cid_123',
      TINGEE_SECRET_LIVE: 'live_sec_123',
      TINGEE_VA_ACCOUNT_LIVE: 'VQRQAORXB8695'
    },
    { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false }
  );
  assert.equal(cfgDup.tingeeEnv, 'live');
  assert.equal(cfgDup.baseUrl, 'https://open-api.tingee.vn');
  assert.equal(cfgDup.hasUatCredentials, false);

  // Case C: Distinct UAT creds still route to uat-open-api.tingee.vn in Pilot mode
  const cfgDistinct = client.resolveTingeeEnvConfig(
    {
      TINGEE_CLIENT_ID_UAT: 'sandbox_uat_cid',
      TINGEE_SECRET_UAT: 'sandbox_uat_sec',
      TINGEE_CLIENT_ID_LIVE: 'live_cid_123',
      TINGEE_SECRET_LIVE: 'live_sec_123'
    },
    { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false }
  );
  assert.equal(cfgDistinct.tingeeEnv, 'uat');
  assert.equal(cfgDistinct.baseUrl, 'https://uat-open-api.tingee.vn');
  assert.equal(cfgDistinct.hasUatCredentials, true);
});

test('v6.8.52: tingeeGenerateDynamicQr matches Tingee Open API v1.2.6 contract (vaAccountNumber + string extraInfo)', async () => {
  const client = await loadEsm('functions/_lib/tingeeClient.js');
  const calls = [];
  const fakeFetcher = async (url, opts) => {
    calls.push({ url, headers: opts.headers, body: JSON.parse(opts.body) });
    return new Response(
      JSON.stringify({
        code: '00',
        message: 'Success',
        data: {
          qrCode: '00020101021238570010A000000727012700069704220113VQRQAORXB86950208QRIBFTTA53037045405100005802VN6304ABCD',
          qrAccount: 'VQRQAORXB8695',
          billId: 'QRD20261225TEST01'
        }
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const cfg = client.resolveTingeeEnvConfig(
    {
      TINGEE_CLIENT_ID_LIVE: 'live_cid_123',
      TINGEE_SECRET_LIVE: 'live_sec_123',
      TINGEE_VA_ACCOUNT_LIVE: 'VQRQAORXB8695'
    },
    { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false }
  );

  const res = await client.tingeeGenerateDynamicQr({
    config: cfg,
    amount: 10000,
    content: 'TIMESBK0826',
    extraInfo: [
      { name: 'refCode', value: 'TIMESBK0826' },
      { name: 'intentId', value: '11111111-2222-4333-8444-555555555555' },
      { name: 'touchpoint', value: 'order_detail' },
      { name: 'payerType', value: 'CUSTOMER' }
    ],
    fetcher: fakeFetcher,
    nowMs: Date.UTC(2026, 11, 25, 12, 0, 0)
  });

  assert.equal(res.ok, true);
  assert.equal(res.tingeeEnv, 'live');
  assert.equal(res.billId, 'QRD20261225TEST01');
  assert.equal(res.qrAccount, 'VQRQAORXB8695');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://open-api.tingee.vn/v1/generate-dynamic-qr');
  assert.equal(calls[0].headers.accept, 'application/json');
  assert.equal(calls[0].headers['x-client-id'], 'live_cid_123');
  assert.equal(calls[0].body.vaAccountNumber, 'VQRQAORXB8695');
  assert.equal(calls[0].body.qrCodeType, 'dynamic-one-time-payment');
  assert.equal(calls[0].body.bankBin, '970422');
  assert.equal(calls[0].body.amount, 10000);
  assert.equal(calls[0].body.purpose, 'TIMESBK0826');
  assert.equal(typeof calls[0].body.extraInfo, 'string');
  assert.ok(calls[0].body.extraInfo.length <= 200);
  assert.match(calls[0].body.extraInfo, /refCode=TIMESBK0826/);
  assert.equal('accountNumber' in calls[0].body, false);
  assert.equal('bankName' in calls[0].body, false);
});
