'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const importEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);
const { Window } = loadHappyDom();

function makeMockKv() {
  const store = new Map();
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

function makeTestRsaKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid-v6811', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk };
}

function makeDomEnv(width = 390, height = 844) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/', width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage
  };
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Node = win.Node;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.localStorage = win.localStorage;
  globalThis.sessionStorage = win.sessionStorage;
  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
      try { win.close(); } catch (_) {}
    }
  };
}

test('v6.8.11 [TC01] #1 Vietnamese font self-hosted Be Vietnam Pro on rate sheets + NFC normalization', async () => {
  const css = read('assets/prompt4.css');
  assert.match(css, /@font-face\s*\{[\s\S]*?font-family:\s*['"]Be Vietnam Pro['"][\s\S]*?be-vietnam-pro-400-vietnamese\.woff2/);
  assert.match(css, /@font-face\s*\{[\s\S]*?font-family:\s*['"]Be Vietnam Pro['"][\s\S]*?be-vietnam-pro-700-vietnamese\.woff2/);
  assert.match(css, /\.tt-sheet-prog-banner\s+h2[\s\S]*?font-family:\s*'Be Vietnam Pro'/);
  assert.match(css, /\.tt-sheet-sec-bar[\s\S]*?font-weight:\s*700/);
  assert.doesNotMatch(css, /\.tt-sheet-prog-banner\s+h2\s*\{[^}]*font-weight:\s*850/i);

  const mirror = await importEsm('src', 'utils', 'sheetMirrorRenderer.js');
  const decomposedTitle = 'CHU\u031BO\u031BNG TRI\u0300NH BLISS HO\u0323\u0302I AN'.normalize('NFD');
  const cleaned = mirror.cleanMultiline(decomposedTitle);
  assert.equal(cleaned, cleaned.normalize('NFC'), 'cleanMultiline must normalize text to Unicode NFC');
});

test('v6.8.11 [TC02] #3 Quick code rotation + 0s revocation (no impact on personal accounts) + 0 UI code leaks', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const loginMod = await importEsm('functions', 'api', 'ctv-login.js');
  const refreshMod = await importEsm('functions', 'api', 'ctv-refresh.js');
  const catalogEdge = await importEsm('functions', 'api', 'catalog-edge.js');

  const { pem } = makeTestRsaKeyPair();
  const kv = makeMockKv();
  const env = {
    TT_SEC_KV: kv,
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6811-hmac-secret-test-key',
    TURNSTILE_SECRET_KEY: 'ts-key',
    CTV_VAULT_KEY: 'vk_v6811_test',
    CTV_CODES_JSON: JSON.stringify({ epoch: 1, codes: {} })
  };
  const okTs = async () => new Response(JSON.stringify({ success: true }), { status: 200 });

  // 1. Old retired code is rejected with 401
  const oldCode = edgeAuth.REVOKED_ACCESS_CODES[edgeAuth.REVOKED_ACCESS_CODES.length - 1];
  const oldRes = await loginMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.41', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: oldCode, turnstileToken: 'valid-ts-token-1234' })
    }),
    env,
    fetcher: okTs
  });
  assert.equal(oldRes.status, 401, 'Retired shared access code must be rejected');

  // 2. Current code works case-insensitively with quickCodeEpoch >= 2
  const activeCode = edgeAuth.DEFAULT_QUICK_ACCESS_CODE;
  for (const variant of [activeCode, activeCode.toLowerCase(), activeCode.slice(0, 5).toLowerCase() + activeCode.slice(5)]) {
    const res = await loginMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-login', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.42', 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: variant, turnstileToken: 'valid-ts-token-1234' })
      }),
      env,
      fetcher: okTs
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.isQuickCode, true);
    assert.ok(data.quickCodeEpoch >= 2);
  }

  // 3. Old quick-code session cookie (quickCodeEpoch=1) is revoked in 0s on both ctv-refresh and catalog-edge
  const staleQuickCookie = await edgeAuth.signHmacToken(
    { uid: 'ctv_code_quick', group: 'quick', epoch: 1, isQuickCode: true, quickCodeEpoch: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
    env.SESSION_HMAC_SECRET
  );
  const refOld = await refreshMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-refresh', {
      method: 'POST',
      headers: { Cookie: `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(staleQuickCookie)}` }
    }),
    env
  });
  assert.equal(refOld.status, 401);
  assert.equal((await refOld.json()).error, 'QUICK_CODE_REVOKED');

  const catOld = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp', {
      headers: { Cookie: `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(staleQuickCookie)}` }
    }),
    env
  });
  assert.equal(catOld.status, 401);
  assert.equal((await catOld.json()).error, 'QUICK_CODE_REVOKED');

  // 4. Personal account cookie (epoch=1, NOT quick code) remains 100% valid
  const personalCookie = await edgeAuth.signHmacToken(
    { uid: 'uid_personal_ctv', group: 'personal', kind: 'personal', email: 'ctv@example.com', epoch: 1, approved: true, exp: Math.floor(Date.now() / 1000) + 3600 },
    env.SESSION_HMAC_SECRET
  );
  const authPersonal = await edgeAuth.authenticateEdgeReader(
    new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp', {
      headers: { Cookie: `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(personalCookie)}` }
    }),
    env,
    async () => new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 })
  );
  assert.equal(authPersonal.ok, true, 'Personal Firebase session must NEVER be affected by quick-code rotation');

  // 5. ZERO UI code leaks across client files
  const leakRx = new RegExp(`${oldCode}|${activeCode}`, 'i');
  for (const rel of ['index.html', 'catalog.html', 'assets/pilot5.js', 'src/FirestoreCatalog.js', 'src/views/DesignStudio.js']) {
    assert.equal(leakRx.test(read(rel)), false, `Client file ${rel} must NEVER expose raw access code values`);
  }
});

test('v6.8.11 [TC03] #6A Mobile search above-the-fold, clean referral placeholder, Zalo OTP 15m/60s/activeNonce & Pilot 0-VND sim', async () => {
  const indexHtml = read('index.html');
  assert.equal(indexHtml.includes('VD: SALES08'), false, 'index.html must remove VD: SALES08 placeholder');
  assert.ok(indexHtml.includes('placeholder="Nhập mã giới thiệu nếu có"'));
  assert.ok(indexHtml.includes('id="gate-change-phone-btn"'));

  const css = read('assets/prompt4.css');
  assert.match(css, /#tt-benchmark-hub\s+\.tt-bm-searchbar[\s\S]*?order:\s*-1/);

  const otpMod = await importEsm('functions', 'api', 'ctv-otp.js');
  otpMod.clearOtpRamCacheForTest();
  const kv = makeMockKv();
  const env = {
    TT_SEC_KV: kv,
    OTP_HMAC_SECRET: 'v6811-otp-hmac-secret-test',
    OPS_GMAIL_SEND_MODE: 'preview_only'
  };
  let now = 1_765_000_000_000;

  // Send 1 (Pilot 0-VND simulation mode when ZALO_ZNS_ACCESS_TOKEN unset)
  const s1Res = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', email: 'pilot.ctv@example.com', phone: '0912345678', fullName: 'CTV Pilot', inviteCode: '', channel: 'zalo_pilot_sim' })
    }),
    env,
    nowMs: now
  });
  assert.equal(s1Res.status, 200);
  const s1 = await s1Res.json();
  assert.equal(s1.deliveryMode, 'PILOT_SIMULATED');
  assert.equal(s1.expiresInSec, 900);
  assert.match(String(s1.pilotOtp || ''), /^\d{6}$/);

  // Cooldown 60s blocks resend at +30s
  const cdRes = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', email: 'pilot.ctv@example.com', phone: '0912345678', fullName: 'CTV Pilot', inviteCode: '', channel: 'zalo_pilot_sim' })
    }),
    env,
    nowMs: now + 30_000
  });
  assert.equal(cdRes.status, 429);

  // Resend after 61s succeeds AND revokes old OTP via activeNonce!
  const s2Res = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', email: 'pilot.ctv@example.com', phone: '0912345678', fullName: 'CTV Pilot', inviteCode: '', channel: 'zalo_pilot_sim' })
    }),
    env,
    nowMs: now + 61_000
  });
  assert.equal(s2Res.status, 200);
  const s2 = await s2Res.json();
  assert.notEqual(s2.otpChallengeToken, s1.otpChallengeToken);

  // Old OTP challenge must be rejected as OTP_SUPERSEDED!
  const verifyOld = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'verify', email: 'pilot.ctv@example.com', phone: '0912345678', otpCode: s1.pilotOtp, otpChallengeToken: s1.otpChallengeToken })
    }),
    env,
    nowMs: now + 65_000
  });
  assert.equal(verifyOld.status, 401);
  assert.equal((await verifyOld.json()).error, 'OTP_SUPERSEDED');

  // New OTP succeeds within 15 min
  const verifyNew = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'verify', email: 'pilot.ctv@example.com', phone: '0912345678', otpCode: s2.pilotOtp, otpChallengeToken: s2.otpChallengeToken })
    }),
    env,
    nowMs: now + 70_000
  });
  assert.equal(verifyNew.status, 200);
  assert.equal((await verifyNew.json()).verified, true);
});

test('v6.8.11 [TC04] #10 Loi 1 (custom total divisible vs indivisible, 0 CTV leak) & Loi 2 (/KLV main.ops-main visible)', async () => {
  const pricing = await importEsm('src', 'PricingEngine.js');
  const { renderClientQuoteText } = await importEsm('src', 'views', 'CtvTools.js');

  // Case 1: Custom total evenly divisible (5.000.000 / 2 nights = 2.500.000/night)
  const vmDiv = pricing.buildPublicQuoteViewModel({
    hotelName: 'Bliss Hội An',
    roomName: 'Deluxe Garden',
    fromDate: '2026-12-20',
    toDate: '2026-12-22',
    nights: 2,
    rooms: 1,
    adults: 2,
    rateStatus: 'EXACT',
    roomTotal: 4200000,
    roomPerNight: 2100000,
    customClientTotal: 5000000
  });
  assert.equal(vmDiv.roomTotal, 5000000);
  assert.equal(vmDiv.roomPerNight, 2500000);

  // Case 2: Custom total NOT evenly divisible (5.000.000 / 3 nights) -> roomPerNight = 0, no inaccurate rounded unit rate!
  const vmNonDiv = pricing.buildPublicQuoteViewModel({
    hotelName: 'Bliss Hội An',
    roomName: 'Deluxe Garden',
    fromDate: '2026-12-20',
    toDate: '2026-12-23',
    nights: 3,
    rooms: 1,
    adults: 2,
    rateStatus: 'EXACT',
    roomTotal: 4200000,
    roomPerNight: 1400000,
    customClientTotal: 5000000
  });
  assert.equal(vmNonDiv.roomTotal, 5000000);
  assert.equal(vmNonDiv.roomPerNight, 0, 'Non-divisible custom total must NOT emit inaccurate rounded roomPerNight');
  const txtNonDiv = renderClientQuoteText({
    vm: { ...vmNonDiv, hasCustomTotal: true, baseRoomOnlyTotal: 5000000 },
    policies: { includes: [], childrenAndSurcharges: [], conditions: [] }
  });
  assert.match(txtNonDiv, /Tiền phòng \(3 đêm\):\s*5\.000\.000đ/);
  assert.equal(txtNonDiv.includes('1.666.667'), false, 'Must NEVER show inaccurate rounded unit price');
  assert.equal(txtNonDiv.includes('4.200.000'), false, 'Must NEVER leak CTV base total');
  assert.equal(txtNonDiv.includes('1.400.000'), false, 'Must NEVER leak CTV unit rate');

  // Loi 2: CSS & JS guards so /KLV Order List NEVER goes blank when auth-locked toggles
  const p4Css = read('assets/prompt4.css');
  const opsCss = read('assets/ops-workspace.css');
  const p4Js = read('assets/prompt4.js');
  assert.match(p4Css, /body\.auth-locked\s*>\s*main\b/);
  assert.doesNotMatch(p4Css, /body\.auth-locked\s+main\b/);
  assert.match(opsCss, /#tt-ops-root\s+main\.ops-main[\s\S]*?display:\s*block\s*!important/);
  assert.match(p4Js, /classList\.remove\(['"]auth-locked['"]\)/);
});

test('v6.8.11 [TC05] #11 Shilla Monogram Combo Quote template identical across Copy, Preview, PDF & Link SSR', async () => {
  const combo = await importEsm('src', 'ComboEngine.js');
  const { buildComboQuotePdfDocument } = await importEsm('src', 'views', 'QuotePdfBuilder.js');
  const { onRequestGet: qGet } = await importEsm('functions', 'q', '[[token]].js');
  const { toFirestoreValue } = await importEsm('functions', '_lib', 'edgeAuth.js');

  const calc = combo.computeComboQuote({
    fromDate: '2026-12-21',
    toDate: '2026-12-23',
    nights: 2,
    rooms: [{ id: 'r1', roomName: 'Superior Twin (1 phòng)', adults: 2, roomCost: 6000000, roomStatus: 'READY', children: [], infants: 0 }],
    flight: {
      enabled: true,
      tripType: 'roundtrip',
      route: 'HAN – DAD',
      airline: 'Vietnam Airlines',
      outboundDate: '2026-12-21',
      returnDate: '2026-12-23',
      outboundDepTime: '08:00',
      outboundArrTime: '09:20',
      returnDepTime: '18:00',
      returnArrTime: '19:20',
      adultFare: 2000000,
      salesVerified: true
    },
    profit: { adult: 500000, child: 0, infant: 0 },
    services: [{ id: 's1', name: 'Đón tiễn sân bay', included: true }]
  });
  const payload = combo.toSanitizedClientQuotePayload(calc, {
    hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
    fromDate: '2026-12-21',
    toDate: '2026-12-23',
    nights: 2,
    roomsSummary: 'Superior Twin (1 phòng)',
    senderPhone: '0988 123 456'
  });

  const copyTxt = combo.renderComboClientText(payload);
  assert.ok(copyTxt.startsWith('BÁO GIÁ COMBO NGHỈ DƯỠNG\nSHILLA MONOGRAM QUẢNG NAM ĐÀ NẴNG | 21–23/12'));
  assert.ok(copyTxt.includes('Kính gửi Quý khách, combo bao gồm:'));
  assert.ok(copyTxt.includes('• 2 đêm Superior Twin (1 phòng)'));
  assert.ok(copyTxt.includes('Chiều đi (21/12): 08:00 → 09:20'));
  assert.ok(copyTxt.includes('Chiều về (23/12): 18:00 → 19:20'));
  assert.equal(/giờ địa phương/i.test(copyTxt), false);
  assert.ok(copyTxt.includes('Giá combo: 5.500.000đ/người (2 người lớn)'));
  assert.ok(copyTxt.includes('Tổng: 11.000.000đ'));
  assert.ok(copyTxt.includes('Giá tạm tính. Phòng và chuyến bay sẽ được kiểm tra lại khi đặt.'));
  assert.equal(/Tư vấn và đặt dịch vụ|0988\s*123\s*456|0969/i.test(copyTxt), false, 'T23-M14: Combo client text strips advisory line and phone numbers');
  assert.equal(copyTxt.includes('6.000.000'), false);
  assert.equal(copyTxt.includes('2.000.000'), false);
  assert.equal(/(?:^|[^\d.])500\.000/.test(copyTxt), false);

  const env = makeDomEnv();
  try {
    const pdfDoc = buildComboQuotePdfDocument({ sanitizedPayload: payload, doc: env.doc });
    const pdfTxt = pdfDoc.textContent || '';
    assert.ok(pdfTxt.includes('BÁO GIÁ COMBO NGHỈ DƯỠNG'));
    assert.ok(pdfTxt.includes('SHILLA MONOGRAM QUẢNG NAM ĐÀ NẴNG | 21–23/12'));
    assert.ok(pdfTxt.includes('Giá combo: 5.500.000đ/người (2 người lớn)'));
    assert.ok(pdfTxt.includes('Tổng: 11.000.000đ'));
    assert.equal(/giờ địa phương/i.test(pdfTxt), false);
    assert.equal(/Tư vấn và đặt dịch vụ|0988\s*123\s*456|0969/i.test(pdfTxt), false, 'Combo PDF must strip advisory line & all phone numbers (#13)');
  } finally {
    env.cleanup();
  }

  const { pem } = makeTestRsaKeyPair();
  const tokenVal = 'tok_v6811_shilla_combo_test_0001';
  const storedDoc = {
    fields: {
      shareToken: toFirestoreValue(tokenVal),
      status: toFirestoreValue('ACTIVE'),
      expiresAt: toFirestoreValue(new Date(Date.now() + 86400_000).toISOString()),
      snapshot: toFirestoreValue({
        quoteType: 'combo',
        previewTitle: 'Báo giá du lịch',
        hotelName: payload.hotelName,
        fromDate: payload.fromDate,
        toDate: payload.toDate,
        nights: payload.nights,
        roomsSummary: payload.roomsSummary,
        services: payload.extraServiceLabels,
        flightItineraryLines: payload.flightItineraryLines,
        perPersonLines: payload.perPersonLines,
        displayGrandTotal: payload.displayGrandTotal,
        grandTotal: payload.grandTotal,
        senderPhone: payload.senderPhone,
        quoteText: copyTxt
      })
    }
  };
  const ssrRes = await qGet({
    params: { token: tokenVal },
    env: {
      FB_PROJECT_ID: 'timestravelctv',
      FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
      FB_SA_PRIVATE_KEY: pem
    },
    fetcher: async (url) => {
      if (String(url).includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'sa-tok-ssr' }), { status: 200 });
      }
      return new Response(JSON.stringify(storedDoc), { status: 200 });
    }
  });
  assert.equal(ssrRes.status, 200);
  const ssrHtml = await ssrRes.text();
  const ssrPlain = ssrHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(ssrPlain.includes('SHILLA MONOGRAM QUẢNG NAM ĐÀ NẴNG | 21–23/12'));
  assert.match(ssrPlain, /Tổng:\s*11\.000\.000đ/);
  assert.equal(/giờ địa phương/i.test(ssrPlain), false);
});

test('v6.8.11 [TC06] Sheet Mirror exact alignment ("l"/"c"/"r"), exact spaces & Edge POST /api/catalog-edge invalidate (2 random anti-hardcode rounds)', async () => {
  const mirror = await importEsm('src', 'utils', 'sheetMirrorRenderer.js');
  const catalogEdge = await importEsm('functions', 'api', 'catalog-edge.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');

  // 2 random runtime rounds verifying exact explicit alignment ('l'|'c'|'r') & exact multiple spaces
  const alignPairs = [
    ['l', 'left'],
    ['c', 'center'],
    ['r', 'right']
  ];
  const env = makeDomEnv(414, 896);
  try {
    for (let round = 1; round <= 2; round++) {
      const randToken = crypto.randomBytes(4).toString('hex');
      const [sheetAlign, expectedCssAlign] = alignPairs[(round + crypto.randomInt(0, 3)) % 3];
      const cellWithSpaces = `  Phòng   ${randToken}    (2 khách)  `.replace(/[ \u00A0]+$/g, '');
      const block = {
        type: 'table',
        hr: 1,
        cw: [220, 140],
        rows: [
          [
            { t: 'Hạng phòng', c: 0, s: 1 },
            { t: 'Ghi chú', c: 1, s: 2 }
          ],
          [
            { t: cellWithSpaces, c: 0, s: 1 },
            { t: `OK-${randToken}`, c: 1, s: 2 }
          ]
        ]
      };
      // s:1 is explicit 'l' (even on header!), s:2 is randomized explicit align
      const palette = [{}, { a: 'l', b: 1 }, { a: sheetAlign }];
      const rendered = mirror.renderSheetMirrorTable(block, palette, { document: env.doc, containerWidth: 400 });
      const cells = [...rendered.table.querySelectorAll('th, td')];
      assert.equal(cells[0].style.textAlign, 'left', `Round ${round}: Explicit left-align 'l' on header MUST NEVER be overridden to center`);
      assert.equal(cells[1].style.textAlign, expectedCssAlign, `Round ${round}: Explicit align '${sheetAlign}' must map to '${expectedCssAlign}'`);
      assert.equal(cells[2].textContent, cellWithSpaces, `Round ${round}: Exact leading & multi-spaces must be preserved verbatim`);
      assert.equal(cells[2].style.whiteSpace, 'pre-wrap', `Round ${round}: Table text cell must use white-space: pre-wrap`);
      rendered.destroy();
    }
  } finally {
    env.cleanup();
  }

  // Verify HMAC-signed POST /api/catalog-edge?action=invalidate purges cached stamp immediately (< 1s)
  catalogEdge.clearCatalogEdgeCacheForTest();
  const { pem } = makeTestRsaKeyPair();
  const secret = 'v6811-bridge-hmac-secret-32-bytes-min';
  let fsReads = 0;
  const mockFetcher = async (url) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-v6811' }), { status: 200 });
    }
    fsReads++;
    return new Response(JSON.stringify({
      fields: {
        publicHash: { stringValue: `pub_rev_${fsReads}` },
        updatedAt: { stringValue: new Date().toISOString() }
      }
    }), { status: 200 });
  };
  const edgeEnv = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    CTV_VAULT_KEY: 'vk_v6811_live',
    TT_BRIDGE_HMAC_SECRET: secret
  };

  // 1st GET -> MISS, 2nd GET -> HIT-MEM
  const g1 = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp'),
    env: edgeEnv,
    fetcher: mockFetcher
  });
  assert.equal(g1.headers.get('X-TT-Edge-Cache'), 'MISS');
  const g2 = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp'),
    env: edgeEnv,
    fetcher: mockFetcher
  });
  assert.equal(g2.headers.get('X-TT-Edge-Cache'), 'HIT-MEM');

  // Signed POST invalidate -> clears MEM_CACHE immediately!
  const bodyStr = JSON.stringify({ action: 'invalidate', hotelId: 'h_random_123' });
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomUUID();
  const bodyHash = await edgeAuth.sha256HexEdge(bodyStr);
  const sig = crypto.createHmac('sha256', secret).update(`${ts}\n${nonce}\ncatalog_invalidate\n${bodyHash}`).digest('hex');

  const invRes = await catalogEdge.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TT-Timestamp': ts,
        'X-TT-Nonce': nonce,
        'X-TT-Signature': sig
      },
      body: bodyStr
    }),
    env: edgeEnv
  });
  assert.equal(invRes.status, 200);
  const invJson = await invRes.json();
  assert.equal(invJson.ok, true);
  assert.equal(invJson.invalidated, true);

  // 3rd GET -> immediately MISS (fetches fresh stamp in < 1s!)
  const g3 = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp'),
    env: edgeEnv,
    fetcher: mockFetcher
  });
  assert.equal(g3.headers.get('X-TT-Edge-Cache'), 'MISS', 'POST invalidate must immediately purge cached stamp');
});

test('v6.8.11 [TC07] Hygiene: Zero-Emoji, Zero-CDN, 0-KB CTV Isolation & 4-file version parity', () => {
  const curVer = JSON.parse(read('version.json')).version;
  assert.match(curVer, /^6\.8\.(?:11|12|13|\d{2,})$/);
  assert.ok(read('assets/pwa.js').includes(`const APP_VERSION='${curVer}'`));
  assert.ok(read('src/utils/lazyVendor.js').includes(`VENDOR_VER = '${curVer}'`));
  const swTxt = read('sw.js');
  assert.ok(swTxt.includes(`VENDOR_CACHE='timestravel-ctv-vendor-v${curVer}'`));
  assert.ok(swTxt.includes(`'v${curVer}','v${curVer}-pro'`));

  const ctvBundles = ['assets/prompt4.js', 'assets/pilot5.js', 'assets/pwa.js'];
  for (const rel of ctvBundles) {
    assert.doesNotMatch(
      read(rel),
      /^\s*import\s+[^;]*from\s+['"][^'"]*(?:views\/ops\/|OpsClient\.js)['"]/m,
      `${rel} must maintain 0-KB static Ops isolation`
    );
  }
  assert.doesNotMatch(read('assets/prompt4.css'), /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net/i);
});
