'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, resolveWork, repoFileUrl } = require('./_portable.cjs');

const { Window } = require(resolveWork('tools', 'node_modules', 'happy-dom'));
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v689-shared') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v689-shared');

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'ctv', isSuperAdmin = false, iat = Math.floor(Date.now() / 1000) - 5 }) {
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    pem,
    { kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-21T00:10:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v689-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const merged = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) merged[fp] = parsed[fp];
            docs.set(rel, merged);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-21T00:10:00Z' })) }), { status: 200 });
    }
    const prefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(prefix)) {
      const relWithQuery = url.slice(prefix.length);
      const [rawRelPath] = relWithQuery.split('?');
      const relPath = decodeURIComponent(rawRelPath);
      const segs = relPath.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) documents.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segs.length === 2) {
        if (docs.has(relPath)) return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
        return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED ${method} ${url}` }), { status: 500 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

function makeDomEnv(url = 'https://ctv.timestravel.vn/') {
  const win = new Window({ url });
  const prev = {
    window: global.window,
    document: global.document,
    HTMLElement: global.HTMLElement,
    Node: global.Node,
    Event: global.Event,
    CustomEvent: global.CustomEvent,
    localStorage: global.localStorage
  };
  global.window = win;
  global.document = win.document;
  global.HTMLElement = win.HTMLElement;
  global.Node = win.Node;
  global.Event = win.Event;
  global.CustomEvent = win.CustomEvent;
  global.localStorage = win.localStorage;
  return {
    win,
    doc: win.document,
    cleanup: async () => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete global[k];
        else global[k] = v;
      }
      await win.happyDOM.close();
    }
  };
}

test('v6.8.9 [TC01] #9 Single-hotel quote: uniform rate hides daily breakdown; multi-rate merges consecutive nights, strips program names & (1 đêm) across text + PDF', async () => {
  const { renderClientQuoteText } = await importEsm('src', 'views', 'CtvTools.js');
  const { buildStayQuotePdfDocument } = await importEsm('src', 'views', 'QuotePdfBuilder.js');
  const env = makeDomEnv();
  try {
    // 1. Uniform rate across 3 nights -> hides "Chi tiết đơn giá theo ngày:" & daily rows; shows 1 clean calculation line
    const uniformVm = {
      hotelName: 'Meliá Vinpearl Phú Quốc',
      roomName: '2-Bedroom Villa',
      fromDate: '2026-12-21',
      toDate: '2026-12-24',
      nights: 3,
      rooms: 2,
      unit: 'căn/đêm',
      unitNoun: 'căn',
      unitType: 'villa',
      unitLabel: 'căn',
      adults: 4,
      declaredChildren: 0,
      children: 0,
      showRoomTotal: true,
      showGrandTotal: true,
      roomTotal: 30000000,
      grandTotal: 30000000,
      surcharges: [],
      nightBreakdown: [
        { from: '2026-12-21', to: '2026-12-21', nights: 1, sellingPerNight: 5000000, programTitle: 'COMMIT 2027 - FREE BIRD' },
        { from: '2026-12-22', to: '2026-12-22', nights: 1, sellingPerNight: 5000000, programTitle: 'COMMIT 2027 - FREE BIRD' },
        { from: '2026-12-23', to: '2026-12-23', nights: 1, sellingPerNight: 5000000, programTitle: 'COMMIT 2027 - FREE BIRD' }
      ]
    };
    const uniformTxt = renderClientQuoteText({ vm: uniformVm, policies: { includes: ['Ăn sáng buffet mỗi ngày'], childrenAndSurcharges: [], conditions: [] } });
    assert.equal(uniformTxt.includes('Chi tiết đơn giá theo ngày:'), false, 'Uniform stay must hide daily breakdown header');
    assert.equal(uniformTxt.includes('COMMIT 2027'), false, 'Program name must never appear in customer quote');
    assert.match(uniformTxt, /Tiền phòng:\s*5\.000\.000đ\/căn\/đêm\s*×\s*2 căn\s*×\s*3 đêm\s*=\s*30\.000\.000đ/);

    const uniformPdfNode = buildStayQuotePdfDocument({
      vm: uniformVm,
      policies: { includes: ['Ăn sáng buffet mỗi ngày'], childrenAndSurcharges: [], conditions: [] },
      doc: env.doc
    });
    const uniformPdfText = uniformPdfNode.textContent || '';
    assert.equal(uniformPdfText.includes('Chi tiết đơn giá theo ngày'), false, 'Uniform PDF must hide daily breakdown');
    assert.equal(uniformPdfText.includes('COMMIT 2027'), false, 'Uniform PDF must strip program names');

    // 2. Multi-rate stay: 2 consecutive equal nights + 1 single different night -> merges consecutive nights, strips program names & drops (1 đêm)
    const multiVm = {
      ...uniformVm,
      rooms: 1,
      unit: 'phòng/đêm',
      unitNoun: 'phòng',
      unitType: 'room',
      unitLabel: 'phòng',
      roomTotal: 9000000,
      grandTotal: 9000000,
      nightBreakdown: [
        { from: '2026-12-21', to: '2026-12-21', nights: 1, sellingPerNight: 2800000, programTitle: 'COMMIT 2027 - LOW SEASON' },
        { from: '2026-12-22', to: '2026-12-22', nights: 1, sellingPerNight: 2800000, programTitle: 'COMMIT 2027 - LOW SEASON' },
        { from: '2026-12-23', to: '2026-12-23', nights: 1, sellingPerNight: 3400000, programTitle: 'PEAK PROMO 2027' }
      ]
    };
    const multiTxt = renderClientQuoteText({ vm: multiVm, policies: { includes: [], childrenAndSurcharges: [], conditions: [] } });
    assert.ok(multiTxt.includes('Chi tiết đơn giá theo ngày:'), 'Multi-rate stay should keep daily breakdown header');
    assert.ok(multiTxt.includes('21/12 – 22/12/2026 (2 đêm)') || multiTxt.includes('21/12 - 22/12/2026 (2 đêm)'), 'Consecutive equal-rate nights must be merged');
    assert.ok(multiTxt.includes('23/12/2026:'), 'Single night must appear cleanly');
    assert.equal(multiTxt.includes('(1 đêm)'), false, 'Must NOT repeat (1 đêm) on single-night rows');
    assert.equal(multiTxt.includes('COMMIT 2027'), false, 'Must strip COMMIT 2027 program name');
    assert.equal(multiTxt.includes('PEAK PROMO 2027'), false, 'Must strip PEAK PROMO 2027 program name');

    const multiPdfNode = buildStayQuotePdfDocument({
      vm: multiVm,
      policies: { includes: [], childrenAndSurcharges: [], conditions: [] },
      doc: env.doc
    });
    const multiPdfText = multiPdfNode.textContent || '';
    assert.equal(multiPdfText.includes('(1 đêm)'), false, 'Multi-rate PDF must drop (1 đêm)');
    assert.equal(multiPdfText.includes('COMMIT 2027'), false, 'Multi-rate PDF must strip program names');
    assert.equal(multiPdfText.includes('PEAK PROMO'), false, 'Multi-rate PDF must strip promo names');
  } finally {
    await env.cleanup();
  }
});

test('v6.8.9 [TC02] #15 Combo customer quote template: dd/mm dates, HH:mm times, single "Giờ địa phương" in flight header, no duplicate room names, 0 cost/NET leakage', async () => {
  const combo = await importEsm('src', 'ComboEngine.js');

  const flightCfg = {
    enabled: true,
    tripType: 'roundtrip',
    route: 'HAN – CXR',
    airline: 'Vietnam Airlines',
    outboundDate: '2026-12-20',
    returnDate: '2026-12-23',
    outboundDepTime: '08:58',
    outboundArrTime: '14:58',
    returnDepTime: '16:10',
    returnArrTime: '18:25',
    adultFare: 2500000,
    salesVerified: true
  };
  const flightLines = combo.formatFlightItineraryLines(flightCfg, '2026-12-20', '2026-12-23');
  assert.ok(flightLines.length >= 2, 'Must emit flight itinerary lines');
  const joinedFlight = flightLines.join('\n');
  assert.ok(joinedFlight.includes('20/12') && !joinedFlight.includes('2026'), 'Outbound date must be dd/mm');
  assert.ok(joinedFlight.includes('08:58') && joinedFlight.includes('14:58'), 'Outbound times must be HH:mm');
  assert.equal(/giờ địa phương/i.test(joinedFlight), false, 'Individual flight lines must NOT repeat (giờ địa phương)');

  const calc = combo.computeComboQuote({
    fromDate: '2026-12-20',
    toDate: '2026-12-23',
    nights: 3,
    rooms: [
      { id: 'r1', roomName: 'Premier Deluxe Ocean View', adults: 2, roomCost: 4200000, roomStatus: 'READY', children: [], infants: 0 }
    ],
    flight: flightCfg,
    profit: { adult: 1300000, child: 0, infant: 0 },
    services: [
      { id: 's1', name: 'Premier Deluxe Ocean View', included: true },
      { id: 's2', name: 'Ăn sáng buffet', included: true }
    ]
  });
  const payload = combo.toSanitizedClientQuotePayload(calc, {
    hotelName: 'Selectum Noa Resort Cam Ranh',
    fromDate: '2026-12-20',
    toDate: '2026-12-23',
    nights: 3,
    roomsSummary: '1 x Premier Deluxe Ocean View',
    roomSummary: 'Phòng nghỉ 3 đêm (Premier Deluxe Ocean View)'
  });
  const text = combo.renderComboClientText(payload);

  assert.match(text, /20–23\/12/);
  const tzMatches = text.match(/giờ địa phương/gi) || [];
  assert.equal(tzMatches.length, 0, 'Shilla Monogram v6.8.11 template removes "Giờ địa phương" cleanly');
  const roomMatches = text.match(/Premier Deluxe Ocean View/g) || [];
  assert.equal(roomMatches.length, 1, 'Room name must not be duplicated in Dịch vụ bao gồm');
  // Zero cost/NET/profit leakage (base room 4.200.000, flight 2.500.000, profit 1.300.000)
  assert.equal(text.includes('4.200.000'), false);
  assert.equal(text.includes('2.500.000'), false);
  assert.equal(text.includes('1.300.000'), false);
  assert.doesNotMatch(text, /giá\s*ctv|giá\s*net|tiền\s*lãi/i);
});

test('v6.8.9 [TC03] #14 & #16 Multi-room selection from Tra kỳ nghỉ -> ComboQuoteView + 3 equal buttons (NO "Thêm" button/drawer)', async () => {
  // 1. Verify prompt4.js multi-room checkbox & session persistence contract
  const prompt4Src = read('assets/prompt4.js');
  assert.ok(prompt4Src.includes('data-stay-room-check'), 'prompt4.js must render per-option checkbox in Xem chi tiết');
  assert.ok(prompt4Src.includes('staySelectedRoomMap'), 'prompt4.js must persist selected rooms within session');
  assert.ok(prompt4Src.includes('hạng đã chọn'), 'Tính combo button must show selected option count');
  assert.ok(prompt4Src.includes('selectedRoomOptions'), 'prompt4.js must pass selectedRoomOptions[] into Combo');
  assert.ok(prompt4Src.includes('searchedRoomsCount'), 'prompt4.js must pass searchedRoomsCount into Combo');

  // 2. Mount ComboQuoteView in Happy-DOM with 2 options sharing SAME room name across DIFFERENT programs/prices & searchedRoomsCount = 3
  const { mountComboQuoteView } = await importEsm('src', 'views', 'ComboQuoteView.js');
  const env = makeDomEnv();
  try {
    const host = env.doc.createElement('div');
    env.doc.body.appendChild(host);
    const sampleHotel = {
      id: 'ht-multi',
      name: 'JW Marriott Phú Quốc',
      rooms: [
        { name: 'Emerald Bay View', programId: 'p1', programTitle: 'Gói Ăn Sáng', price: 6500000, maxAdults: 2 },
        { name: 'Emerald Bay View', programId: 'p2', programTitle: 'Gói Full Board', price: 8900000, maxAdults: 2 }
      ]
    };

    const view = mountComboQuoteView(host, {
      hotels: [sampleHotel],
      initial: {
        hotelId: 'ht-multi',
        fromDate: '2026-12-20',
        toDate: '2026-12-22',
        adults: 4,
        children: 0,
        searchedRoomsCount: 3,
        selectedRoomOptions: [
          {
            optionKey: 'ht-multi::p1::Emerald Bay View::13000000',
            roomName: 'Emerald Bay View',
            programId: 'p1',
            programTitle: 'Gói Ăn Sáng',
            totalPrice: 13000000,
            nightlyPrice: 6500000,
            roomsCount: 1
          },
          {
            optionKey: 'ht-multi::p2::Emerald Bay View::17800000',
            roomName: 'Emerald Bay View',
            programId: 'p2',
            programTitle: 'Gói Full Board',
            totalPrice: 17800000,
            nightlyPrice: 8900000,
            roomsCount: 1
          }
        ]
      }
    });

    const st = view.getState();
    assert.ok(Array.isArray(st.additionalRooms) && st.additionalRooms.length >= 1, 'Second checked room option must populate additionalRooms');
    // Sum = 1 + 1 = 2 != searchedRoomsCount (3) -> must show room allocation warning (never auto-dump!)
    const allocWarn = host.querySelector('[data-combo-room-allocation-warning="1"]');
    assert.ok(allocWarn && !allocWarn.hidden, 'Must show room allocation mismatch warning when sum(2) != searchedRoomsCount(3)');

    // Superseded by T27-M05: 4 compact buttons on Desktop Panel right + Gửi link / Hỏi Sales consolidated in Xem trước báo giá (still NO "Thêm" drawer)
    const actionsRow = host.querySelector('[data-combo-actions-row="1"]');
    assert.ok(actionsRow, 'Must render [data-combo-actions-row="1"]');
    assert.equal(host.querySelector('[data-combo-more-toggle="1"]'), null, 'Must remove "Thêm" toggle completely');
    assert.equal(host.querySelector('[data-combo-more-menu="1"]'), null, 'Must remove expandable drawer completely');
    const btns = Array.from(actionsRow.querySelectorAll('button')).map((b) => b.textContent.trim());
    assert.deepEqual(btns, ['Xem trước báo giá', 'Sao chép báo giá', 'Lưu báo giá', 'Chốt & gửi Sales']);
    assert.ok(host.querySelector('[data-combo-preview-modal="1"] [data-combo-share-link="1"]'), 'Gửi link báo giá consolidated inside Xem trước báo giá');
    assert.ok(host.querySelector('[data-combo-preview-modal="1"] [data-combo-ask-sales="1"]'), 'Hỏi Sales consolidated inside Xem trước báo giá');

    view.destroy();
  } finally {
    await env.cleanup();
  }

  // Verify CSS enforces 3-column grid & >= 44px height
  const css = read('assets/portal.css');
  assert.ok(css.includes('.tt-combo-actions-3'), 'portal.css must style .tt-combo-actions-3');
  assert.ok(css.includes('min-height: 44px') || css.includes('min-height:44px'), 'portal.css must enforce >= 44px touch targets');
});

test('v6.8.9 [TC04] #17 Backend /api/quote-share & SSR /q/<token>: BG000001, random token, idempotency, sanitizer, Pilot-only guard, orderLocked 409, expiry/disable 410 & no auto-extend', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const quoteApi = await importEsm('functions', 'api', 'quote-share.js');
  const viewerMod = await importEsm('functions', 'q', '[[token]].js');

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', allowLiveQuoteShare: false });

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    PUBLIC_ORIGIN: 'https://ctv.timestravel.vn'
  };
  platform.setDoc('portal_users/uid-ctv-01', { uid: 'uid-ctv-01', email: 'ctv01@timestravel.vn', approved: true, ctvApproved: true, approvalStatus: 'APPROVED' });

  const ctvJwt = await mintJwt(edgeAuth, SHARED_RSA.pem, SHARED_RSA.kid, {
    uid: 'uid-ctv-01',
    email: 'ctv01@timestravel.vn',
    role: 'ctv'
  });
  const founderJwt = await mintJwt(edgeAuth, SHARED_RSA.pem, SHARED_RSA.kid, {
    uid: 'uid-founder',
    email: 'founder@timestravel.vn',
    role: 'admin',
    isSuperAdmin: true
  });

  const postApi = async (payload, token = ctvJwt, extraHeaders = {}) => {
    const req = new Request('https://ctv.timestravel.vn/api/quote-share', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://ctv.timestravel.vn',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...extraHeaders
      },
      body: JSON.stringify(payload)
    });
    return quoteApi.onRequestPost({ request: req, env, fetcher: platform.fetcher });
  };

  // 1. Persona Read-Only guard blocks create
  const personaRes = await postApi(
    { action: 'create_or_publish', snapshot: { hotelName: 'Resort A', quoteText: 'Báo giá test' } },
    founderJwt,
    { 'X-TT-Pilot-Persona': 'sales' }
  );
  assert.equal(personaRes.status, 403);
  assert.equal((await personaRes.json()).error, 'PERSONA_PREVIEW_READ_ONLY');

  // 2. Create quote link on Pilot -> BG000001 + random token + recursive sensitive stripping + idempotency
  const dirtySnapshot = {
    kind: 'single_hotel',
    brandName: 'Times Travel',
    hotelName: 'InterContinental Đà Nẵng',
    quoteText: [
      'Báo giá nghỉ dưỡng 2N1Đ',
      'Tổng cộng: 15.000.000đ',
      'Giá CTV: 12.000.000đ',
      'Giá NET: 11.500.000đ',
      'Ghi chú nội bộ: chiết khấu 10%',
      'Markup: 500.000đ',
      'ActualPaid: 4.500.000đ',
      'Commission: 500.000đ'
    ].join('\n'),
    grandTotal: 15000000,
    ctvPrice: 12000000,
    roomCtvPrice: 12000000,
    roomNet: 11500000,
    totalNet: 11500000,
    totalProfit: 3000000,
    profitAmount: 3000000,
    extraMarkup: 1500000,
    markupPerNight: 1500000,
    actualPaid: 11500000,
    roomsSummary: 'Ghi chú nội bộ: giá gốc 11tr',
    disclaimer: 'Ghi chú nội bộ không gửi khách',
    rooms: [{ roomName: 'Classic Ocean', roomsCount: 1, sellTotal: 15000000, unitNet: 11500000, commission: 500000, summary: 'Ghi chú nội bộ: giá gốc' }]
  };
  const createRes1 = await postApi({ action: 'create_or_publish', clientRequestId: 'req-v689-001', snapshot: dirtySnapshot });
  const created1 = await createRes1.json();
  assert.equal(createRes1.status, 201, `Expected 201, got ${createRes1.status}: ${JSON.stringify(created1)}`);
  assert.equal(created1.ok, true);
  assert.equal(created1.quoteCode, 'BG000001', 'Internal code must start at BG000001 (separate from TIMESBK)');
  assert.ok(created1.shareToken && created1.shareToken.length >= 24 && !created1.shareToken.includes('BG000001'), 'shareToken must be random unguessable');
  assert.equal(created1.shareUrl, `https://ctv.timestravel.vn/q/${created1.shareToken}`);
  // Sanitizer check: 0 CTV/NET/profit/markup/actualPaid/commission/internal Vietnamese text or camelCase keys
  const serialized1 = JSON.stringify(created1.snapshot);
  assert.equal(serialized1.includes('12000000'), false);
  assert.equal(serialized1.includes('11500000'), false);
  assert.equal(serialized1.includes('Giá CTV'), false);
  assert.equal(serialized1.includes('Giá NET'), false);
  assert.equal(serialized1.includes('nội bộ'), false, 'Must strip Vietnamese "nội bộ" lines');
  assert.equal(serialized1.includes('Markup'), false, 'Must strip Markup lines');
  assert.equal(serialized1.includes('ActualPaid'), false, 'Must strip ActualPaid lines');
  assert.equal(serialized1.includes('Commission'), false, 'Must strip Commission lines');
  assert.equal(serialized1.includes('roomCtvPrice'), false);
  assert.equal(serialized1.includes('roomNet'), false);
  assert.equal(serialized1.includes('totalProfit'), false);
  assert.equal(serialized1.includes('extraMarkup'), false);
  assert.equal(serialized1.includes('unitNet'), false);
  assert.equal(serialized1.includes('actualPaid'), false);

  // Double-click idempotency replay returns same token/code without allocating BG000002
  const createResReplay = await postApi({ action: 'create_or_publish', clientRequestId: 'req-v689-001', snapshot: dirtySnapshot });
  assert.equal(createResReplay.status, 200);
  const replayBody = await createResReplay.json();
  assert.equal(replayBody.idempotentReplay, true);
  assert.equal(replayBody.quoteCode, 'BG000001');
  assert.equal(replayBody.shareToken, created1.shareToken);

  // 3. Public viewer SSR (/q/<token>) returns 200, noindex, neutral OG, PDF button, and NEVER auto-extends expiresAt
  const origExpiresAt = created1.expiresAt;
  const ssrRes1 = await viewerMod.onRequestGet({
    request: new Request(`https://ctv.timestravel.vn/q/${created1.shareToken}`),
    params: { token: [created1.shareToken] },
    env,
    fetcher: platform.fetcher
  });
  assert.equal(ssrRes1.status, 200);
  assert.match(ssrRes1.headers.get('X-Robots-Tag') || '', /noindex/i);
  const ssrHtml1 = await ssrRes1.text();
  assert.ok(ssrHtml1.includes('name="robots" content="noindex, nofollow, noarchive"'));
  assert.ok(ssrHtml1.includes('property="og:title"'));
  assert.ok(ssrHtml1.includes('Tải PDF'));
  assert.equal(ssrHtml1.includes('BG000001'), false, 'Neutral OG / public page must not leak internal code BG000001');
  assert.equal(platform.getDoc(`portal_shared_quotes/${created1.shareToken}`).expiresAt, origExpiresAt, 'Opening link must NEVER auto-extend expiry');

  // 4. Explicit update_published bumps version to 2; orderLocked === true blocks update with 409 QUOTE_LOCKED_BY_ORDER
  const updRes = await postApi({
    action: 'update_published',
    shareToken: created1.shareToken,
    snapshot: { ...dirtySnapshot, grandTotal: 15500000, quoteText: 'Báo giá bản 2: 15.500.000đ' }
  });
  assert.equal(updRes.status, 200);
  assert.equal((await updRes.json()).version, 2);

  const storedDoc = platform.getDoc(`portal_shared_quotes/${created1.shareToken}`);
  platform.setDoc(`portal_shared_quotes/${created1.shareToken}`, { ...storedDoc, orderLocked: true, linkedOrderCode: 'TIMESBK000010' });
  const lockedRes = await postApi({
    action: 'update_published',
    shareToken: created1.shareToken,
    snapshot: { ...dirtySnapshot, grandTotal: 16000000 }
  });
  assert.equal(lockedRes.status, 409);
  assert.equal((await lockedRes.json()).error, 'QUOTE_LOCKED_BY_ORDER');

  // 5. Disable early -> BOTH API & SSR return 410 Gone with exact message & block PDF
  const disRes = await postApi({ action: 'extend_or_disable', shareToken: created1.shareToken, mode: 'disable' });
  assert.equal(disRes.status, 200);
  assert.equal((await disRes.json()).status, 'disabled');

  const getDisabledApi = await quoteApi.onRequestGet({
    request: new Request(`https://ctv.timestravel.vn/api/quote-share?token=${created1.shareToken}`),
    env,
    fetcher: platform.fetcher
  });
  assert.equal(getDisabledApi.status, 410);
  const disApiJson = await getDisabledApi.json();
  assert.equal(disApiJson.message, 'Báo giá không còn khả dụng. Vui lòng liên hệ người gửi.');
  assert.equal(disApiJson.allowPdf, false);

  const getDisabledSsr = await viewerMod.onRequestGet({
    request: new Request(`https://ctv.timestravel.vn/q/${created1.shareToken}`),
    params: { token: [created1.shareToken] },
    env,
    fetcher: platform.fetcher
  });
  assert.equal(getDisabledSsr.status, 410);
  const disSsrHtml = await getDisabledSsr.text();
  assert.ok(disSsrHtml.includes('Báo giá không còn khả dụng. Vui lòng liên hệ người gửi.'));
  assert.equal(disSsrHtml.includes('Tải PDF'), false, 'Disabled/expired quote page must block PDF button');

  // 6. Live environment with allowLiveQuoteShare=false -> 403 QUOTE_SHARE_PILOT_ONLY (never auto-enable on Live)
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live', allowLiveQuoteShare: false });
  const liveBlockedRes = await postApi({
    action: 'create_or_publish',
    clientRequestId: 'req-live-block',
    snapshot: { hotelName: 'Hotel Live', quoteText: 'Test live guard' }
  });
  assert.equal(liveBlockedRes.status, 403);
  assert.equal((await liveBlockedRes.json()).error, 'QUOTE_SHARE_PILOT_ONLY');
});

test('v6.8.9 [TC05] Hygiene: Zero-Emoji, Zero-CDN, 0-KB CTV Isolation, portal_shared_quotes Firestore lock, sw.js pre-cache & 4-file v6.8.9 version parity', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/quote-share.js',
    'functions/q/[[token]].js',
    'src/utils/QuoteShareClient.js',
    'src/ComboEngine.js',
    'src/views/ComboQuoteView.js',
    'src/views/CtvTools.js',
    'src/views/QuotePdfBuilder.js',
    'assets/portal.css'
  ]) {
    const txt = read(rel);
    assert.equal(strictEmojiRe.test(txt), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(txt), false, `Zero-CDN violation in ${rel}`);
  }
  assert.equal(cdnRe.test(read('assets/prompt4.js')), false, 'Zero-CDN violation in assets/prompt4.js');

  const staticOpsRe = /^\s*import\s+[^;]*from\s+['"][^'"]*(?:views\/ops\/|OpsClient\.js)['"]/m;
  for (const entry of ['assets/prompt4.js', 'assets/pilot5.js', 'assets/pwa.js', 'src/utils/QuoteShareClient.js']) {
    assert.doesNotMatch(read(entry), staticOpsRe);
  }

  // Middleware allows 65_536 body for /api/quote-share
  assert.ok(read('functions/_middleware.js').includes('/api/quote-share'));

  // Firestore rules locks portal_shared_quotes (if private ops file exists on machine)
  const rulesPath = resolveRepo('_work/RC6/SOURCE-PRIVATE/firebase/firestore.rules');
  if (fs.existsSync(rulesPath)) {
    const rulesTxt = fs.readFileSync(rulesPath, 'utf8');
    assert.ok(rulesTxt.includes('match /portal_shared_quotes/{docId}'), 'firestore.rules must lock portal_shared_quotes');
  }

  // Superseded by T27-M05: 4-file 6.x parity (supports 6.8.x..6.11.x+) + sw.js pre-cache includes QuoteShareClient.js
  const ver = JSON.parse(read('version.json')).version;
  assert.match(ver, /^6\.\d+\.\d+$/);
  assert.ok(read('assets/pwa.js').includes(`const APP_VERSION='${ver}'`));
  assert.ok(read('src/utils/lazyVendor.js').includes(`VENDOR_VER = '${ver}'`));
  const swTxt = read('sw.js');
  assert.ok(swTxt.includes(`VENDOR_CACHE='timestravel-ctv-vendor-v${ver}'`));
  assert.ok(swTxt.includes(`'v${ver}','v${ver}-pro'`));
  assert.ok(swTxt.includes("'./src/utils/QuoteShareClient.js'"));
});
