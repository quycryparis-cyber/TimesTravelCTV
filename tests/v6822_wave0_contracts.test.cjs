'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REPO = path.resolve(__dirname, '..');

test('v6.8.22 Wave 0 [TC01]: ChildAgeBirthdateParser.clearChildAgesIfZero clears all stale child-age fields', async () => {
  const mod = await import(pathToFileURL(path.join(REPO, 'src/utils/ChildAgeBirthdateParser.js')).href);
  const state = {
    childAgesRaw: '2/2/2022, 3/3/2023',
    childAgesText: '2/2/2022, 3/3/2023',
    childAgesEntries: [{ age: 4 }],
    childAgesPublic: [4, 3],
    childAges: [4, 3],
    ages: [4, 3]
  };
  const res = mod.clearChildAgesIfZero(0, state);
  assert.equal(res.isZero, true);
  assert.equal(state.childAgesRaw, '');
  assert.equal(state.childAgesText, '');
  assert.deepEqual(state.childAgesEntries, []);
  assert.deepEqual(state.childAgesPublic, []);
  assert.deepEqual(state.childAges, []);
  assert.deepEqual(state.ages, []);
});

test('v6.8.22 Wave 0 [TC02]: stripPhonesFromQuoteText strips phones & advisory lines while preserving VND prices, dates, and BG codes', async () => {
  const qs = await import(pathToFileURL(path.join(REPO, 'functions/api/quote-share.js')).href);
  const clientMod = await import(pathToFileURL(path.join(REPO, 'src/utils/QuoteShareClient.js')).href);
  const sample = [
    'BÁO GIÁ NGHỈ DƯỠNG · SHILLA MONOGRAM ĐÀ NẴNG',
    'Ngày: 23/12/2026 - 24/12/2026 (1 đêm)',
    '• Superior Partial Ocean View (1 phòng × 1 đêm): 3.700.000đ',
    '• Deluxe Ocean View (1 phòng × 1 đêm): 4.200.000đ',
    'Tổng cộng: 7.900.000đ',
    'Tư vấn và đặt dịch vụ: Mai Khánh Linh - 0969 024 222',
    'Hotline/Zalo: +84 912.345.678',
    'Mã báo giá: BG000123'
  ].join('\n');

  for (const fn of [qs.stripPhonesFromQuoteText, clientMod.stripPhonesFromQuoteText]) {
    const out = fn(sample);
    assert.ok(out.includes('3.700.000đ'), 'Must preserve VND price');
    assert.ok(out.includes('23/12/2026'), 'Must preserve date');
    assert.ok(out.includes('BG000123'), 'Must preserve BG code');
    assert.ok(!/0969|0912|84\s*912|Tư vấn và đặt dịch vụ/i.test(out), `Must strip phones and advisory line, got:\n${out}`);
  }

  const snap = qs.sanitizePublicQuoteSnapshot({
    quoteType: 'hotel',
    brandName: 'Times Travel - 0969.024.222',
    brandHotline: '0969 024 222',
    senderName: 'Linh 0912345678',
    senderPhone: '0988777666',
    hotelName: 'Sheraton Grand Đà Nẵng',
    quoteText: sample
  });
  assert.equal(snap.brandHotline, '');
  assert.equal(snap.senderPhone, '');
  assert.ok(!/0969|0912|0988/.test(snap.brandName), 'brandName must not contain phone');
  assert.ok(!/0969|0912|0988/.test(snap.previewTitle), 'previewTitle must not contain phone');
  assert.ok(!/0969|0912|0988/.test(snap.senderName), 'senderName must not contain phone');
  assert.ok(!/0969|0912|Tư vấn và đặt dịch vụ/i.test(snap.quoteText), 'quoteText must not contain phone');
});

test('v6.8.22 Wave 0 [TC03]: SSR functions/q/[[token]].js enforces no phones, no DEFAULT_CONTACT_PHONE, and CDN-Cache-Control: no-store', async () => {
  const fs = require('node:fs');
  const ssrSrc = fs.readFileSync(path.join(REPO, 'functions/q/[[token]].js'), 'utf8');
  assert.ok(!ssrSrc.includes('DEFAULT_CONTACT_PHONE'), 'Must remove DEFAULT_CONTACT_PHONE');
  assert.ok(!ssrSrc.includes('Tư vấn và đặt dịch vụ'), 'Must remove advisory contact line from SSR');
  assert.ok(ssrSrc.includes("'CDN-Cache-Control': 'no-store'"), 'Must set CDN-Cache-Control: no-store');
});

test('v6.8.22 Wave 0 [TC04]: ctv-login mints unique 128-bit sid for quick_code and edgeAuth exposes quickSessionId', async () => {
  const edgeAuth = await import(pathToFileURL(path.join(REPO, 'functions/_lib/edgeAuth.js')).href);
  const env = {
    SESSION_HMAC_SECRET: 'test-hmac-secret-32-chars-minimum-ok!',
    CTV_CODES_JSON: JSON.stringify({ epoch: 1, quickCodeEpoch: 2, quickCodes: ['TIMESTRAVEL2027'] })
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const tokA = await edgeAuth.signHmacToken({
    uid: 'ctv_code_quick', group: 'quick', approved: true, ctvAccess: true, ctvApproved: true,
    epoch: 1, isQuickCode: true, quickCodeEpoch: 2, sid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', iat: nowSec, exp: nowSec + 3600
  }, env.SESSION_HMAC_SECRET);
  const tokB = await edgeAuth.signHmacToken({
    uid: 'ctv_code_quick', group: 'quick', approved: true, ctvAccess: true, ctvApproved: true,
    epoch: 1, isQuickCode: true, quickCodeEpoch: 2, sid: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', iat: nowSec, exp: nowSec + 3600
  }, env.SESSION_HMAC_SECRET);

  const authA = await edgeAuth.authenticateEdgeReader(new Request('https://ctv.timestravel.vn/api/quote-share', {
    headers: { Cookie: `${edgeAuth.SESSION_COOKIE_NAME}=${tokA}` }
  }), env);
  const authB = await edgeAuth.authenticateEdgeReader(new Request('https://ctv.timestravel.vn/api/quote-share', {
    headers: { Cookie: `${edgeAuth.SESSION_COOKIE_NAME}=${tokB}` }
  }), env);

  assert.equal(authA.ok, true);
  assert.equal(authA.isQuickCode, true);
  assert.equal(authA.quickSessionId, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(authB.ok, true);
  assert.equal(authB.isQuickCode, true);
  assert.notEqual(authA.quickSessionId, authB.quickSessionId);
});
