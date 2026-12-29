'use strict';

/**
 * Times Travel CTV v6.11.53 (Thẻ 33 — Worker w-v53-cust-email — Điểm #6):
 *   1. ops-orders.js: Angsana Lăng Cô 50.000.000đ × 1 × 2 + Thiếu NET -> totalReceivable=100000000, pricingStatus='COMPLETE'
 *      (NEVER 'PENDING_PRICE' / Chờ giá bán just because NET is missing), preserves manual override, keeps PENDING_PRICE (null, 0 fake 0đ) when sell price is truly missing.
 *   2. OpsEmailPreviewView.js:
 *      - Single service (Angsana Lăng Cô 100.000.000đ) 1:1 customer template
 *      - Multi-service (2 services + surcharge + children + actualReceived > 0) with single TỔNG TIỀN ĐƠN
 *      - Missing sell price -> clear "(Chưa có giá bán — vui lòng cập nhật giá bán trước khi gửi khách)" and ZERO fake 0đ
 *      - Fresh getOrderDetail(orderCode) on reopen after price edit & Order A -> Order B isolation (never overwritten by sparse server preview)
 *      - Security: 0 leak of NET, profit, accountingNote, internalNote, supplier emails, disbursement/chi NCC, or group_commission
 *   3. Hygiene: 0 Unicode Emoji & 0 external CDN across all owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const loadEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const sleep = (ms = 35) => new Promise((r) => setTimeout(r, ms));

const EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

function makeRsa(kid = 'kid-v61153-cust-email') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid, email, role = 'super_admin', isSuperAdmin = true }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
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
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };
}

function makeReq(url, jwt, body) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(edgeAuth) {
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
      updateTime: '2027-01-01T06:00:00Z'
    };
  }

  function matchesFilter(docData, filter) {
    if (!filter) return true;
    if (filter.fieldFilter) {
      const fp = filter.fieldFilter.field?.fieldPath || '';
      const op = filter.fieldFilter.op || '';
      const targetVal = edgeAuth.fromFirestoreValue(filter.fieldFilter.value);
      const actualVal = docData?.[fp];
      if (op === 'EQUAL') return actualVal === targetVal;
      if (op === 'IN' && Array.isArray(targetVal)) return targetVal.includes(actualVal);
      return true;
    }
    if (filter.compositeFilter?.filters) {
      return filter.compositeFilter.filters.every((sub) => matchesFilter(docData, sub));
    }
    return true;
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61153-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (url.endsWith(':runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const colId = payload?.structuredQuery?.from?.[0]?.collectionId || '';
      const where = payload?.structuredQuery?.where || null;
      const prefix = `${colId}/`;
      const results = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(prefix) || k.slice(prefix.length).includes('/')) continue;
        if (matchesFilter(v, where)) results.push({ document: toPayload(k, v) });
      }
      return new Response(JSON.stringify(results.length ? results : [{ readTime: '2027-01-01T06:00:00Z' }]), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const names = Array.isArray(payload.documents) ? payload.documents : [];
      const rows = names.map((fullName) => {
        const rel = fullName.split('/documents/')[1] || '';
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.split('/documents/')[1] || '';
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.split('/documents/')[1] || '';
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-01T06:00:01Z' })) }), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const after = decodeURIComponent(url.split('/documents/')[1].split('?')[0]);
      const parts = after.split('/').filter(Boolean);
      if (method === 'GET' && parts.length === 1) {
        const prefix = `${parts[0]}/`;
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) list.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET' && parts.length === 2) {
        const key = `${parts[0]}/${parts[1]}`;
        if (!docs.has(key)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(key, docs.get(key))), { status: 200 });
      }
      if (method === 'PATCH' && parts.length === 2) {
        const key = `${parts[0]}/${parts[1]}`;
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}'));
        const cur = docs.get(key) || {};
        docs.set(key, { ...cur, ...parsed });
        return new Response(JSON.stringify(toPayload(key, docs.get(key))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNMOCKED_URL', url }), { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

test('v6.11.53 [1/6] ops-orders.js pure recalculation: Angsana Lăng Cô 50.000.000đ × 1 × 2 with missing NET -> totalReceivable=100000000 & pricingStatus=COMPLETE (never PENDING_PRICE)', async () => {
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');

  // Case A: roomLines[].unitSell = 50.000.000 × 1 × 2, unitNet = null (Thiếu NET), header totalReceivable = null
  const r1 = ordersMod.recalculateOrderTotals(
    { orderCode: 'TIMESBK3226', guestRepName: 'Linh founder', totalReceivable: null, pricingStatus: 'PENDING_PRICE' },
    [{
      itemId: 'TIMESBK3226_i1',
      serviceType: 'hotel',
      supplierName: 'ANGSANA LĂNG CÔ 5*',
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      nights: 2,
      adults: 2,
      children: 0,
      infants: 0,
      roomLines: [{
        roomName: 'Hạng phòng tiêu chuẩn',
        qty: 1,
        nights: 2,
        bedType: 'Double',
        unitSell: 50000000,
        unitNet: null,
        netStatus: 'missing'
      }]
    }]
  );
  assert.equal(r1.order.totalReceivable, 100000000);
  assert.equal(r1.order.pricingStatus, 'COMPLETE', 'Must NEVER stay PENDING_PRICE just because NET is missing');
  assert.equal(r1.order.remainingReceivable, 100000000);
  assert.equal(r1.order.hasCompleteNet, false, 'Missing NET still tracked independently');
  assert.equal(r1.order.orderProfit, null, 'Profit remains null while NET is missing');

  // Case B: sellPricePerNight / totalSellVnd support
  const r2 = ordersMod.recalculateOrderTotals(
    { orderCode: 'TIMESBK3227', totalReceivable: 0, pricingStatus: 'PENDING_PRICE' },
    [{
      itemId: 'TIMESBK3227_i1',
      serviceType: 'hotel',
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      roomsCount: 1,
      sellPricePerNight: 50000000,
      unitNet: null,
      netStatus: 'missing'
    }]
  );
  assert.equal(r2.order.totalReceivable, 100000000);
  assert.equal(r2.order.pricingStatus, 'COMPLETE');

  // Case C: Truly missing sell price -> stays PENDING_PRICE with null (ZERO fake 0đ)
  const r3 = ordersMod.recalculateOrderTotals(
    { orderCode: 'TIMESBK3228', totalReceivable: null },
    [{
      itemId: 'TIMESBK3228_i1',
      serviceType: 'hotel',
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: null, netStatus: 'missing' }]
    }]
  );
  assert.equal(r3.order.totalReceivable, null, 'Missing sell price must remain null, never fake 0đ');
  assert.equal(r3.order.pricingStatus, 'PENDING_PRICE');
});

test('v6.11.53 [2/6] ops-orders.js API E2E: create_quick (no price) -> upsert_item (50M × 1 × 2, missing NET) -> COMPLETE 100M; edit price -> 120M; override preserved; detail heals legacy stale PENDING_PRICE', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth);
  const env = makeEnv();
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    active: true,
    email: 'founder@timestravel.vn',
    name: 'Linh founder',
    role: 'super_admin',
    isSuperAdmin: true
  });
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  plat.setDoc('ops_suppliers/KS0100', {
    supplierCode: 'KS0100',
    name: 'ANGSANA LĂNG CÔ 5*',
    serviceType: 'hotel',
    bookingEmail: 'reservations-langco@angsana.com',
    emailVerified: true
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u-founder', email: 'founder@timestravel.vn' });
  const callApi = async (body) => {
    const res = await ordersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-orders', jwt, body),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, body: await res.json() };
  };

  // Step 1: Create order initially WITHOUT sell price -> PENDING_PRICE, totalReceivable: null
  const cRes = await callApi({
    action: 'create_quick',
    orderCode: 'TIMESBK3226',
    guestRepName: 'Linh founder',
    totalReceivable: null,
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS0100',
      supplierName: 'ANGSANA LĂNG CÔ 5*',
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      adults: 2,
      children: 0,
      infants: 0,
      roomLines: [{ roomName: 'Hạng phòng tiêu chuẩn', qty: 1, bedType: 'Double', unitNet: null, netStatus: 'missing' }]
    }]
  });
  assert.equal(cRes.status, 201);
  assert.equal(cRes.body.order.totalReceivable, null);
  assert.equal(cRes.body.order.pricingStatus, 'PENDING_PRICE');

  // Step 2: Update service item with Đơn giá bán = 50.000.000 × 1 × 2 (still missing NET!)
  const itemId = cRes.body.items[0].itemId;
  const uRes = await callApi({
    action: 'upsert_item',
    orderCode: 'TIMESBK3226',
    item: {
      itemId,
      serviceType: 'hotel',
      supplierCode: 'KS0100',
      supplierName: 'ANGSANA LĂNG CÔ 5*',
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      nights: 2,
      adults: 2,
      children: 0,
      infants: 0,
      roomLines: [{
        roomName: 'Hạng phòng tiêu chuẩn',
        qty: 1,
        nights: 2,
        bedType: 'Double',
        unitSell: 50000000,
        unitNet: null,
        netStatus: 'missing'
      }]
    }
  });
  assert.equal(uRes.status, 200);
  assert.equal(uRes.body.order.totalReceivable, 100000000, 'Server MUST auto-calculate 50.000.000 × 1 × 2 = 100.000.000');
  assert.equal(uRes.body.order.pricingStatus, 'COMPLETE', 'Server MUST update pricingStatus to COMPLETE even when NET is missing');
  assert.equal(uRes.body.order.remainingReceivable, 100000000);
  assert.equal(uRes.body.order.hasCompleteNet, false);
  assert.equal(uRes.body.order.orderProfit, null);

  // Step 3: Edit sell price to 60.000.000 on non-overridden order -> auto-recalculates 120.000.000
  const u2Res = await callApi({
    action: 'upsert_item',
    orderCode: 'TIMESBK3226',
    item: {
      itemId,
      serviceType: 'hotel',
      supplierCode: 'KS0100',
      supplierName: 'ANGSANA LĂNG CÔ 5*',
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      nights: 2,
      adults: 2,
      roomLines: [{
        roomName: 'Hạng phòng tiêu chuẩn',
        qty: 1,
        nights: 2,
        bedType: 'Double',
        unitSell: 60000000,
        unitNet: null,
        netStatus: 'missing'
      }]
    }
  });
  assert.equal(u2Res.status, 200);
  assert.equal(u2Res.body.order.totalReceivable, 120000000);
  assert.equal(u2Res.body.order.pricingStatus, 'COMPLETE');

  // Step 4: Manual override totalReceivable = 115.000.000 via update_header -> preserved when editing non-price fields!
  const ovRes = await callApi({
    action: 'update_header',
    orderCode: 'TIMESBK3226',
    patch: { totalReceivable: 115000000, discountAmount: 5000000 }
  });
  assert.equal(ovRes.status, 200);
  assert.equal(ovRes.body.order.totalReceivable, 115000000);
  assert.equal(ovRes.body.order.pricingStatus, 'COMPLETE');

  const u3Res = await callApi({
    action: 'upsert_item',
    orderCode: 'TIMESBK3226',
    item: {
      itemId,
      serviceType: 'hotel',
      supplierCode: 'KS0100',
      supplierName: 'ANGSANA LĂNG CÔ 5*',
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      nights: 2,
      adults: 3,
      roomLines: [{
        roomName: 'Hạng phòng tiêu chuẩn',
        qty: 1,
        nights: 2,
        bedType: 'Double',
        unitSell: 60000000,
        unitNet: null,
        netStatus: 'missing'
      }]
    }
  });
  assert.equal(u3Res.status, 200);
  assert.equal(u3Res.body.order.totalReceivable, 115000000, 'Must preserve valid manual override totalReceivable');
  assert.equal(u3Res.body.order.pricingStatus, 'COMPLETE');

  // Step 5: Simulate legacy already-saved Firestore doc with stale PENDING_PRICE & totalReceivable: null despite item unitSell=50M
  plat.setDoc('ops_orders/TIMESBK3226_LEGACY', {
    orderCode: 'TIMESBK3226_LEGACY',
    dataEnv: 'live',
    guestRepName: 'Linh founder',
    totalReceivable: null,
    pricingStatus: 'PENDING_PRICE',
    actualReceived: 0,
    hasCompleteNet: false,
    netMissingCount: 1,
    itemIds: ['TIMESBK3226_LEGACY_i1']
  });
  plat.setDoc('ops_order_items/TIMESBK3226_LEGACY_i1', {
    itemId: 'TIMESBK3226_LEGACY_i1',
    orderCode: 'TIMESBK3226_LEGACY',
    serviceType: 'hotel',
    supplierName: 'ANGSANA LĂNG CÔ 5*',
    checkIn: '2027-01-01',
    checkOut: '2027-01-03',
    nights: 2,
    adults: 2,
    roomLines: [{ roomName: 'Hạng phòng tiêu chuẩn', qty: 1, nights: 2, bedType: 'Double', unitSell: 50000000, unitNet: null, netStatus: 'missing' }]
  });
  const detRes = await callApi({ action: 'detail', orderCode: 'TIMESBK3226_LEGACY' });
  assert.equal(detRes.status, 200);
  assert.equal(detRes.body.order.totalReceivable, 100000000, 'Detail read must heal stale null totalReceivable from item sell prices');
  assert.equal(detRes.body.order.pricingStatus, 'COMPLETE');
  assert.equal(detRes.body.order.remainingReceivable, 100000000);
});

test('v6.11.53 [3/6] buildCustomerEmailContent: 1:1 single service (Angsana 100M), multi-service (+surcharge +children +actualReceived), and PENDING_PRICE (no fake 0đ)', async () => {
  const emailMod = await loadEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');

  // 1) Single service exact 1:1 match (Angsana Lăng Cô 50.000.000đ × 1 × 2 = 100.000.000đ)
  const single = emailMod.buildCustomerEmailContent({
    order: {
      orderCode: 'TIMESBK3226',
      guestRepName: 'Linh founder',
      totalReceivable: 100000000,
      pricingStatus: 'COMPLETE',
      actualReceived: 0
    },
    items: [{
      itemId: 'TIMESBK3226_i1',
      serviceType: 'hotel',
      supplierName: 'ANGSANA LĂNG CÔ 5*',
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      nights: 2,
      adults: 2,
      children: 0,
      infants: 0,
      roomLines: [{
        roomName: 'Hạng phòng tiêu chuẩn',
        qty: 1,
        nights: 2,
        bedType: 'Double',
        unitSell: 50000000,
        unitNet: null,
        netStatus: 'missing'
      }]
    }]
  });

  assert.equal(single.subject, 'TIMES TRAVEL | TIMESBK3226 | ANGSANA LĂNG CÔ 5*');
  assert.equal(single.totalReceivable, 100000000);
  assert.equal(single.isPendingPrice, false);
  assert.equal(
    single.bodyText,
    [
      'Kính gửi Anh/Chị Linh founder,',
      '',
      'Times Travel gửi Anh/Chị thông tin đơn dịch vụ như sau:',
      '',
      '1. THÔNG TIN DỊCH VỤ',
      'Mã đơn: TIMESBK3226',
      'Khách sạn: ANGSANA LĂNG CÔ 5*',
      'Nhận phòng: 01/01/2027',
      'Trả phòng: 03/01/2027 (2 đêm)',
      'Hạng phòng: Hạng phòng tiêu chuẩn',
      'Số phòng: 1 phòng · Double',
      'Số khách: 2 người lớn',
      '',
      '2. CHI PHÍ',
      'Đơn giá bán: 50.000.000đ/phòng/đêm',
      'Thành tiền: 50.000.000đ × 1 phòng × 2 đêm = 100.000.000đ',
      'TỔNG TIỀN ĐƠN: 100.000.000đ',
      '',
      'Quý khách vui lòng kiểm tra thông tin và phản hồi nếu cần điều chỉnh.',
      'Trân trọng cảm ơn!',
      'Times Travel'
    ].join('\n')
  );
  assert.equal(/trẻ em|em bé|Phụ thu|Đã thu|Còn phải thu/i.test(single.bodyText), false, 'Must omit 0 children/infants/surcharges/actualReceived');

  // 2) Multi-service order: 2 services + surcharge + children + partial actualReceived
  const multi = emailMod.buildCustomerEmailContent({
    order: {
      orderCode: 'TIMESBK4001',
      guestRepName: 'Nguyễn Minh An',
      totalReceivable: 26100000,
      pricingStatus: 'COMPLETE',
      actualReceived: 10000000
    },
    items: [
      {
        itemId: 'TIMESBK4001_i1',
        serviceType: 'hotel',
        supplierName: 'ANGSANA LĂNG CÔ 5*',
        checkIn: '2027-01-01',
        checkOut: '2027-01-03',
        nights: 2,
        adults: 4,
        children: 1,
        infants: 0,
        childAgesText: '6',
        roomLines: [{
          roomName: 'Deluxe Ocean View',
          qty: 2,
          nights: 2,
          bedType: 'Double',
          unitSell: 5000000
        }],
        surcharges: [{
          label: 'Giường phụ',
          qty: 1,
          nights: 2,
          unitLabel: 'đêm',
          unitSell: 800000
        }]
      },
      {
        itemId: 'TIMESBK4001_i2',
        serviceType: 'ticket',
        supplierName: 'Sun World Bà Nà Hills',
        serviceDate: '2027-01-02',
        ticketQty: 5,
        adults: 4,
        children: 1,
        sellingAmount: 4500000
      }
    ]
  });

  assert.equal(multi.subject, 'TIMES TRAVEL | TIMESBK4001 | ANGSANA LĂNG CÔ 5* (+1 dịch vụ)');
  assert.ok(multi.bodyText.includes('Dịch vụ 1: ANGSANA LĂNG CÔ 5*'));
  assert.ok(multi.bodyText.includes('Dịch vụ 2: Sun World Bà Nà Hills'));
  assert.ok(multi.bodyText.includes('4 người lớn, 1 trẻ em (6 tuổi)'));
  assert.equal(multi.bodyText.includes('em bé'), false, 'infants=0 must not be shown');
  assert.ok(multi.bodyText.includes('Phụ thu (Giường phụ): 800.000đ × 1 × 2 đêm = 1.600.000đ'));
  assert.ok(multi.bodyText.includes('TỔNG TIỀN ĐƠN: 26.100.000đ'));
  assert.equal(multi.bodyText.match(/TỔNG TIỀN ĐƠN:/g)?.length, 1, 'TỔNG TIỀN ĐƠN must appear exactly once');
  assert.ok(multi.bodyText.includes('Đã thu: 10.000.000đ'));
  assert.ok(multi.bodyText.includes('Còn phải thu: 16.100.000đ'));

  // 3) Pending price order -> NEVER outputs fake 0đ
  const pending = emailMod.buildCustomerEmailContent({
    order: {
      orderCode: 'TIMESBK5001',
      guestRepName: 'Khách Chờ Giá',
      totalReceivable: null,
      pricingStatus: 'PENDING_PRICE',
      actualReceived: 0
    },
    items: [{
      itemId: 'TIMESBK5001_i1',
      serviceType: 'hotel',
      supplierName: 'ANGSANA LĂNG CÔ 5*',
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      nights: 2,
      adults: 2,
      roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, bedType: 'Double' }]
    }]
  });
  assert.equal(pending.isPendingPrice, true);
  assert.ok(pending.bodyText.includes('(Chưa có giá bán — vui lòng cập nhật giá bán trước khi gửi khách)'));
  assert.equal(/\b0đ\b/.test(pending.bodyText), false, 'Pending price email must NEVER contain fake 0đ');
});

test('v6.11.53 [4/6] OpsEmailPreviewView DOM: edit price -> reopen Gửi khách loads latest price, ignores legacy sparse preview & isolates Order A vs Order B', async () => {
  const emailMod = await loadEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  let currentPrice = 50000000;
  let detailFetchCalls = 0;

  const mockClient = {
    previewBookingEmail: async ({ orderCode }) => ({
      preview: {
        subject: `KS | ${orderCode}`,
        bodyText: `Dear Team,\n- Mã nội bộ: ${orderCode}`,
        to: 'reservations-langco@angsana.com',
        itemStatus: 'draft_unsent',
        dataEnv: 'live',
        cc: []
      }
    }),
    previewCustomerEmail: async ({ orderCode }) => ({
      ok: true,
      orderCode,
      to: 'khach@example.com',
      // Deliberately sparse legacy response from server — MUST NOT overwrite rich structured customer email!
      subject: `TIMES TRAVEL | ${orderCode}`,
      bodyText: `Kính gửi Anh/Chị,\n- Mã đơn nội bộ: ${orderCode}`
    }),
    getOrderDetail: async (code) => {
      detailFetchCalls += 1;
      if (code === 'TIMESBK3226') {
        const total = currentPrice * 2;
        return {
          order: {
            orderCode: 'TIMESBK3226',
            guestRepName: 'Linh founder',
            customerEmail: 'khach@example.com',
            totalReceivable: total,
            pricingStatus: 'COMPLETE',
            actualReceived: 0,
            remainingReceivable: total
          },
          items: [{
            itemId: 'i1',
            serviceType: 'hotel',
            supplierName: 'ANGSANA LĂNG CÔ 5*',
            checkIn: '2027-01-01',
            checkOut: '2027-01-03',
            nights: 2,
            adults: 2,
            roomLines: [{ roomName: 'Hạng phòng tiêu chuẩn', qty: 1, nights: 2, bedType: 'Double', unitSell: currentPrice, unitNet: null, netStatus: 'missing' }]
          }]
        };
      }
      return {
        order: {
          orderCode: 'TIMESBK9999',
          guestRepName: 'Khách Đơn B',
          customerEmail: 'orderb@example.com',
          totalReceivable: 15000000,
          pricingStatus: 'COMPLETE',
          actualReceived: 0,
          remainingReceivable: 15000000
        },
        items: [{
          itemId: 'b1',
          serviceType: 'hotel',
          supplierName: 'INTERCONTINENTAL DANANG',
          checkIn: '2027-02-10',
          checkOut: '2027-02-11',
          nights: 1,
          adults: 2,
          roomLines: [{ roomName: 'Resort Classic', qty: 1, nights: 1, bedType: 'Twin', unitSell: 15000000 }]
        }]
      };
    }
  };

  try {
    // 1) Open Gửi khách for TIMESBK3226 at 50M × 2 = 100M
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const d1 = emailMod.renderOpsEmailPreviewView(host, {
      doc,
      actor: { staffRole: 'sales', email: 'sales@timestravel.vn' },
      bootstrap: { config: { activeDataEnv: 'live', gmailSendMode: 'live' } },
      client: mockClient,
      onToast: () => {},
      onOpenOrderDetail: () => {},
      navigate: () => {}
    }, {
      orderCode: 'TIMESBK3226',
      itemId: 'i1',
      initialTab: 'customer',
      // Stale params from before edit — MUST be superseded by getOrderDetail
      totalReceivable: null,
      pricingStatus: 'PENDING_PRICE'
    });
    await sleep(80);

    assert.ok(detailFetchCalls >= 1, 'Must fetch latest getOrderDetail');
    const subj1 = host.querySelector('[data-customer-field="subject"]').value;
    const body1 = host.querySelector('[data-customer-field="bodyText"]').value;
    assert.equal(subj1, 'TIMES TRAVEL | TIMESBK3226 | ANGSANA LĂNG CÔ 5*');
    assert.ok(body1.includes('1. THÔNG TIN DỊCH VỤ'));
    assert.ok(body1.includes('2. CHI PHÍ'));
    assert.ok(body1.includes('TỔNG TIỀN ĐƠN: 100.000.000đ'));
    assert.equal(body1.includes('Mã đơn nội bộ:'), false, 'Legacy sparse server preview must NOT overwrite rich customer email');
    d1();

    // 2) Edit price -> Save (60M × 2 = 120M) -> Reopen Gửi khách -> immediately shows 120.000.000đ
    currentPrice = 60000000;
    const d2 = emailMod.renderOpsEmailPreviewView(host, {
      doc,
      actor: { staffRole: 'sales', email: 'sales@timestravel.vn' },
      bootstrap: { config: { activeDataEnv: 'live', gmailSendMode: 'live' } },
      client: mockClient,
      onToast: () => {},
      onOpenOrderDetail: () => {},
      navigate: () => {}
    }, {
      orderCode: 'TIMESBK3226',
      itemId: 'i1',
      initialTab: 'customer',
      totalReceivable: 100000000
    });
    await sleep(80);

    const body2 = host.querySelector('[data-customer-field="bodyText"]').value;
    assert.ok(body2.includes('Đơn giá bán: 60.000.000đ/phòng/đêm'));
    assert.ok(body2.includes('TỔNG TIỀN ĐƠN: 120.000.000đ'));
    assert.equal(body2.includes('100.000.000đ'), false, 'Must NOT stick to old 100M price');
    d2();

    // 3) Open Order B -> zero bleed from Order A (TIMESBK3226 / ANGSANA)
    const d3 = emailMod.renderOpsEmailPreviewView(host, {
      doc,
      actor: { staffRole: 'sales', email: 'sales@timestravel.vn' },
      bootstrap: { config: { activeDataEnv: 'live', gmailSendMode: 'live' } },
      client: mockClient,
      onToast: () => {},
      onOpenOrderDetail: () => {},
      navigate: () => {}
    }, {
      orderCode: 'TIMESBK9999',
      itemId: 'b1',
      initialTab: 'customer'
    });
    await sleep(80);

    const subj3 = host.querySelector('[data-customer-field="subject"]').value;
    const body3 = host.querySelector('[data-customer-field="bodyText"]').value;
    assert.equal(subj3, 'TIMES TRAVEL | TIMESBK9999 | INTERCONTINENTAL DANANG');
    assert.ok(body3.includes('TỔNG TIỀN ĐƠN: 15.000.000đ'));
    assert.equal(body3.includes('TIMESBK3226'), false);
    assert.equal(body3.includes('ANGSANA'), false);
    d3();
  } finally {
    await win.happyDOM.close();
  }
});

test('v6.11.53 [5/6] Security hardening: 0 leakage of NET, profit, accountingNote, internalNote, supplier emails, disbursement, or group_commission', async () => {
  const emailMod = await loadEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');

  const built = emailMod.buildCustomerEmailContent({
    order: {
      orderCode: 'TIMESBK7777',
      guestRepName: 'Trần Bảo An',
      totalReceivable: 100000000,
      totalNet: 72000000,
      totalPayable: 72000000,
      actualPaid: 50000000,
      orderProfit: 28000000,
      accountingNote: 'SECRET_KE_TOAN_DO_NOT_LEAK_777',
      internalNote: 'SECRET_NOI_BO_888',
      supplierNote: 'SECRET_NCC_NOTE_999',
      pricingStatus: 'COMPLETE'
    },
    items: [
      {
        itemId: 'TIMESBK7777_i1',
        serviceType: 'hotel',
        supplierName: 'ANGSANA LĂNG CÔ 5*',
        checkIn: '2027-01-01',
        checkOut: '2027-01-03',
        nights: 2,
        adults: 2,
        verifiedSupplierEmail: 'reservations-langco@angsana.com',
        bookingEmailOverride: 'secret-rsvn@angsana.com',
        bookingCcOverride: ['ops-secret@angsana.com'],
        roomLines: [{
          roomName: 'Hạng phòng tiêu chuẩn',
          qty: 1,
          nights: 2,
          bedType: 'Double',
          unitSell: 50000000,
          unitNet: 36000000
        }]
      },
      {
        itemId: 'TIMESBK7777_i2',
        serviceType: 'group_commission',
        supplierName: 'Hoa hồng cho đoàn bí mật',
        netAmount: 5000000
      }
    ]
  });

  const combined = `${built.subject}\n${built.bodyText}`;
  const forbiddenTokens = [
    '72.000.000',
    '36.000.000',
    '28.000.000',
    'SECRET_KE_TOAN_DO_NOT_LEAK_777',
    'SECRET_NOI_BO_888',
    'SECRET_NCC_NOTE_999',
    'reservations-langco@angsana.com',
    'secret-rsvn@angsana.com',
    'ops-secret@angsana.com',
    'Hoa hồng cho đoàn',
    'Lợi nhuận',
    'Giá vốn',
    'Phiếu chi',
    'Chi NCC',
    'Tổng NET'
  ];
  for (const tok of forbiddenTokens) {
    assert.equal(combined.includes(tok), false, `Customer email MUST NEVER leak "${tok}"`);
  }
  assert.equal(/\bNET\b/.test(combined), false, 'Customer email MUST NEVER mention NET');
  assert.ok(built.bodyText.includes('TỔNG TIỀN ĐƠN: 100.000.000đ'));
});

test('v6.11.53 [6/6] Hygiene Gate: 0 Unicode Emoji & 0 external CDN across owned files', () => {
  for (const rel of [
    'src/views/ops/OpsEmailPreviewView.js',
    'functions/api/ops-orders.js',
    'tests/v61153_customer_email_pricing.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(EMOJI_RE.test(src), false, `${rel} must have 0 Unicode Emoji`);
    assert.equal(CDN_RE.test(src), false, `${rel} must have 0 external CDN`);
  }
});
