'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v687-shared') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v687-shared');

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false, iat = Math.floor(Date.now() / 1000) - 5 }) {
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
  const calls = [];
  const gsheetValues = new Map();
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
      updateTime: '2026-12-20T15:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v687-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      const m = url.match(/\/spreadsheets\/([^/?:]+)/);
      const sid = m ? m[1] : '';
      if (url.includes('/values:batchGet')) {
        const parsed = new URL(url);
        const ranges = parsed.searchParams.getAll('ranges');
        const valueRanges = ranges.map((r) => ({
          range: r,
          values: gsheetValues.get(`${sid}::${r}`) || []
        }));
        return new Response(JSON.stringify({ spreadsheetId: sid, valueRanges }), { status: 200 });
      }
      if (url.includes('/values/')) {
        const rawRange = decodeURIComponent(url.split('/values/')[1].split('?')[0]);
        const vals = gsheetValues.get(`${sid}::${rawRange}`) || [];
        return new Response(JSON.stringify({ range: rawRange, values: vals }), { status: 200 });
      }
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
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-20T15:00:00Z' })) }), { status: 200 });
    }
    const prefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(prefix)) {
      const relWithQuery = url.slice(prefix.length);
      const [rawRelPath, queryStr = ''] = relWithQuery.split('?');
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
      if (method === 'PATCH' && segs.length === 2) {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc(body);
        const params = new URLSearchParams(queryStr);
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(relPath)) {
          const merged = { ...docs.get(relPath) };
          for (const fp of mask) merged[fp] = parsed[fp];
          docs.set(relPath, merged);
        } else {
          docs.set(relPath, parsed);
        }
        return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ ok: false, error: 'UNMOCKED_URL', url }), { status: 404 });
  }

  return { docs, calls, gsheetValues, setDoc, getDoc, fetcher };
}

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TT_BRIDGE_HMAC_SECRET: 'hmac-v687-test-secret',
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ',
    ...extra
  };
}

function makeReq(url, jwt, bodyObj, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(bodyObj)
  });
}

test('v6.8.7 [TC01] #1 Room Types dedup (Sheraton/Shilla), hotel_full extraction, bedType Twin/Double & extraBedQty', async () => {
  const clientMod = await importEsm('src', 'utils', 'OpsClient.js');
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');

  const catalogIndex = [
    { id: 'sheraton-grand-danang', name: 'Sheraton Grand Danang Resort', province: 'Đà Nẵng' },
    { id: 'shilla-monogram', name: 'Shilla Monogram Quangnam Danang', province: 'Đà Nẵng' }
  ];
  const sheratonSup = { supplierCode: 'KS0012', facilityId: 'sheraton-grand-danang', name: 'SHERATON GRAND ĐÀ NẴNG' };
  const idxRes = clientMod.resolveHotelRoomTypeOptions(sheratonSup, catalogIndex);
  assert.equal(idxRes.matchedHotelId, 'sheraton-grand-danang');
  assert.equal(idxRes.needsFullDetailFetch, true, 'Index without room list must signal hotel_full fetch');

  const sheratonFull = {
    id: 'sheraton-grand-danang',
    name: 'Sheraton Grand Danang Resort',
    programs: [
      { rooms: [{ roomName: 'Deluxe Room' }, { roomName: 'Deluxe   Room' }, { roomName: 'Deluxe Ocean View' }] },
      { roomRates: [{ name: 'Deluxe Room' }, { name: 'Executive Suite' }] }
    ]
  };
  const fullRes = clientMod.resolveHotelRoomTypeOptions(sheratonSup, catalogIndex, sheratonFull);
  assert.equal(fullRes.hasCatalogRooms, true);
  assert.deepEqual(fullRes.options, ['Deluxe Room', 'Deluxe Ocean View', 'Executive Suite']);

  // Multi-room lines with same roomName but different bedType + extraBedQty
  const fin = schema.computeItemFinancials({
    serviceType: 'hotel',
    checkIn: '2027-02-10',
    checkOut: '2027-02-12',
    roomLines: [
      { roomName: 'Deluxe Ocean View', qty: 1, nights: 2, bedType: 'twin', hasExtraBed: false, unitNet: 3200000 },
      { roomName: 'Deluxe Ocean View', qty: 1, nights: 2, bedType: 'double', hasExtraBed: true, extraBedQty: 1, unitNet: 3500000 }
    ]
  });
  assert.equal(fin.roomLines.length, 2);
  assert.equal(fin.roomLines[0].bedType, 'twin');
  assert.equal(fin.roomLines[0].extraBedQty, 0);
  assert.equal(fin.roomLines[1].bedType, 'double');
  assert.equal(fin.roomLines[1].hasExtraBed, true);
  assert.equal(fin.roomLines[1].extraBedQty, 1);
  assert.equal(fin.totalRooms, 2);
  assert.equal(fin.totalRoomNights, 4);
});

test('v6.8.7 [TC02] #2 Single childAgesText box ("0,4" -> "Dưới 1 tuổi, 4 tuổi", empty stays "" never "0") & email placement (#26)', async () => {
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const clientMod = await importEsm('src', 'utils', 'OpsClient.js');

  assert.equal(schema.normalizeChildAgesText(''), '');
  assert.equal(schema.formatChildAgesForEmail(''), '');
  assert.equal(schema.normalizeChildAgesText(' 0, 4 '), '0,4');
  assert.equal(schema.formatChildAgesForEmail('0,4'), 'Dưới 1 tuổi, 4 tuổi');
  assert.equal(clientMod.formatChildAgesForEmail('0,4'), 'Dưới 1 tuổi, 4 tuổi');

  const mail = schema.buildBookingEmailPayload({
    order: { orderCode: 'TIMESBK5527', orderType: 'BOOKING', guestRepName: 'Phạm Hoàng Nam' },
    item: {
      serviceType: 'hotel',
      supplierName: 'Shilla Monogram Quangnam Danang',
      checkIn: '2027-03-01',
      checkOut: '2027-03-03',
      nights: 2,
      adults: 2,
      children: 2,
      infants: 1,
      childAgesText: '0,4',
      roomLines: [
        { roomName: 'Superior Garden View', qty: 1, nights: 2, bedType: 'twin', hasExtraBed: false },
        { roomName: 'Superior Garden View', qty: 1, nights: 2, bedType: 'double', hasExtraBed: true, extraBedQty: 1 }
      ],
      verifiedSupplierEmail: 'rsvn@shillamonogram.example'
    }
  });

  // Subject stays approved format
  assert.equal(mail.subject, 'SHILLA MONOGRAM QUANGNAM DANANG | TIMESBK5527 | PHẠM HOÀNG NAM | 01/03–03/03/2027');

  // #26: "Mã nội bộ: TIMESBK5527" IMMEDIATELY after "Times Travel gửi booking như sau:", NO orphan code line at bottom
  const lines = mail.bodyText.split('\n');
  const introIdx = lines.indexOf('Times Travel gửi booking như sau:');
  assert.ok(introIdx >= 0);
  assert.equal(lines[introIdx + 1], '- Mã nội bộ: TIMESBK5527');
  assert.equal(lines.some((l) => l.trim() === 'TIMESBK5527'), false, 'Orphan trailing orderCode line must be removed');

  // #1 & #2 in email body
  assert.ok(mail.bodyText.includes('giường Twin'));
  assert.ok(mail.bodyText.includes('giường Double · +1 giường phụ'));
  assert.ok(mail.bodyText.includes('- Tuổi trẻ em: Dưới 1 tuổi, 4 tuổi'));

  // Empty childAgesText must NOT render child ages line or "0 tuổi"
  const mailBlankAge = schema.buildBookingEmailPayload({
    order: { orderCode: 'TIMESBK5528', guestRepName: 'Khách B' },
    item: { serviceType: 'hotel', supplierName: 'Sheraton', checkIn: '2027-03-01', checkOut: '2027-03-02', adults: 2, children: 1, childAgesText: '' }
  });
  assert.equal(mailBlankAge.bodyText.includes('Tuổi trẻ em'), false);
});

test('v6.8.7 [TC03] #5 create_detailed atomic multi-service order, 0 auto-email, Mẫu A/B UI & nav labels', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Kiều Giang', branch: 'VPĐN', staffId: 'NV009' });

  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s1', email: 'sales1@timestravel.vn' });

  const res = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', salesJwt, {
      action: 'create_detailed',
      idempotencyKey: 'det_idem_001',
      order: {
        orderType: 'BOOKING',
        guestRepName: 'Khách Minh Họa',
        customerType: 'RETAIL',
        orderName: 'Combo Đà Nẵng 3N2Đ',
        orderNameLocked: true,
        discountAmount: 0,
        totalReceivable: 8000000
      },
      items: [
        {
          serviceType: 'hotel',
          supplierCode: 'KS0012',
          supplierName: 'Khách sạn Biển',
          checkIn: '2027-01-05',
          checkOut: '2027-01-07',
          adults: 2,
          children: 2,
          childAgesText: '1,4',
          sellingAmount: 6000000,
          roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, bedType: 'double', hasExtraBed: true, extraBedQty: 1, unitNet: 2400000 }]
        },
        {
          serviceType: 'hotel',
          supplierCode: 'KS0015',
          supplierName: 'Khách sạn Phố',
          checkIn: '2027-01-07',
          checkOut: '2027-01-08',
          adults: 2,
          children: 0,
          childAgesText: '',
          sellingAmount: 2000000,
          roomLines: [{ roomName: 'Superior', qty: 1, nights: 1, bedType: 'twin', unitNet: 1400000 }]
        }
      ]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.emailAutoSent, false);
  assert.ok(/^TIMESBK/.test(body.order.orderCode));
  assert.equal(body.items.length, 2);
  assert.equal(body.order.totalReceivable, 8000000);
  assert.equal(body.order.totalNet, 6200000);
  assert.equal(body.order.orderProfit, 1800000);
  assert.equal(body.items[0].childAgesText, '1,4');
  assert.equal(body.items[1].childAgesText, '');

  // Static verification of Mẫu A/B labels & routing
  const detailedSrc = read('src/views/ops/OpsDetailedOrderView.js');
  assert.ok(detailedSrc.includes("'Tạo đơn'"));
  assert.ok(detailedSrc.includes('Lưu đơn không tự gửi email.'));
  assert.ok(detailedSrc.includes('Lợi nhuận đơn'));
  assert.ok(detailedSrc.includes('Tạo đơn nhanh'));
  assert.ok(read('src/views/ops/OpsWorkspaceApp.js').includes("label: 'Tạo nhanh'"));
  assert.ok(read('src/views/ops/OpsWorkspaceApp.js').includes("'create-order'"));
});

test('v6.8.7 [TC04] #26 Fuzzy typo-tolerant Supplier Search ("marriot" -> Marriott) & verified To/CC priority over history', async () => {
  const clientMod = await importEsm('src', 'utils', 'OpsClient.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');

  const suppliers = [
    { supplierCode: 'KS0001', name: 'JW Marriott Phu Quoc Emerald Bay', region: 'Phú Quốc', serviceType: 'hotel' },
    { supplierCode: 'KS0012', name: 'Sheraton Grand Đà Nẵng Resort', region: 'Đà Nẵng', serviceType: 'hotel' }
  ];
  const typoHit = clientMod.searchSuppliersFuzzy(suppliers, 'marriot');
  assert.equal(typoHit.length, 1);
  assert.equal(typoHit[0].supplierCode, 'KS0001');

  const noAccentHit = clientMod.searchSuppliersFuzzy(suppliers, 'da nang');
  assert.equal(noAccentHit.length, 1);
  assert.equal(noAccentHit[0].supplierCode, 'KS0012');

  const codeHit = clientMod.searchSuppliersFuzzy(suppliers, 'KS0012');
  assert.equal(codeHit[0].supplierCode, 'KS0012');

  // Preview email prioritizes fresh verified supplier To + multiple CC over old history
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Kiều Giang' });
  plat.setDoc('ops_suppliers/KS0012', {
    supplierCode: 'KS0012', name: 'Sheraton Grand Đà Nẵng',
    bookingEmail: 'new.rsvn@sheraton.example',
    bookingCcEmails: ['dosm@sheraton.example', 'sales@sheraton.example'],
    emailVerifiedStatus: 'Đã xác minh',
    emailVerified: true
  });
  plat.setDoc('ops_sender_recipient_history/pilot__sales1_timestravel_vn__KS0012', {
    to: 'old.history@sheraton.example',
    supplierCc: ['oldcc@sheraton.example'],
    lastSentAt: '2026-12-01T10:00:00Z'
  });
  plat.setDoc('ops_orders/TIMESBK6627', {
    orderCode: 'TIMESBK6627', dataEnv: 'pilot', salesEmail: 'sales1@timestravel.vn', guestRepName: 'Chị Hương', itemIds: ['TIMESBK6627_i1']
  });
  plat.setDoc('ops_order_items/TIMESBK6627_i1', {
    itemId: 'TIMESBK6627_i1', orderCode: 'TIMESBK6627', serviceType: 'hotel', supplierCode: 'KS0012', supplierName: 'Sheraton Grand Đà Nẵng',
    checkIn: '2027-02-01', checkOut: '2027-02-03', adults: 2, children: 1, childAgesText: '0',
    roomLines: [{ roomName: 'Deluxe Ocean View', qty: 1, nights: 2, bedType: 'twin' }]
  });

  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s1', email: 'sales1@timestravel.vn' });
  const prev = await (await emailMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-email', salesJwt, {
      action: 'preview_booking_email',
      orderCode: 'TIMESBK6627',
      itemId: 'TIMESBK6627_i1'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(prev.ok, true);
  assert.equal(prev.to, 'new.rsvn@sheraton.example', 'Must prioritize latest verified company config over stale history');
  assert.deepEqual(prev.supplierCc, ['dosm@sheraton.example', 'sales@sheraton.example']);
  assert.equal(prev.lastSenderRecipient?.to, 'old.history@sheraton.example');
  assert.ok(prev.bodyText.includes('- Mã nội bộ: TIMESBK6627'));
  assert.ok(prev.bodyText.includes('- Tuổi trẻ em: Dưới 1 tuổi'));
});

test('v6.8.7 [TC05] #21 Commit 2027 3-tab sync (Prince/KOI/ANYA/Meliá Top ACC + 1 unmapped), CODE-only deduction & RBAC', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales A' });
  plat.setDoc('portal_admins/prod1@timestravel.vn', { active: true, staffRole: 'product', name: 'Sản phẩm A' });

  plat.setDoc('ops_suppliers/KS0101', { supplierCode: 'KS0101', facilityId: 'fac-prince', name: 'Prince Hotel', serviceType: 'hotel', hasQuyOm: true, fundGroups: ['quy_om'] });
  plat.setDoc('ops_suppliers/KS0102', { supplierCode: 'KS0102', facilityId: 'fac-koi', name: 'KOI Resort', serviceType: 'hotel' });
  plat.setDoc('ops_suppliers/KS0103', { supplierCode: 'KS0103', facilityId: 'fac-anya', name: 'ANYA Premier', serviceType: 'hotel' });
  plat.setDoc('ops_suppliers/KS0104', { supplierCode: 'KS0104', facilityId: 'fac-melia', name: 'Meliá Ba Vì', serviceType: 'hotel' });
  plat.setDoc('ops_suppliers/KS0105', { supplierCode: 'KS0105', facilityId: 'fac-unmapped-target', name: 'InterContinental', serviceType: 'hotel' });

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_f', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s', email: 'sales1@timestravel.vn' });
  const prodJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_p', email: 'prod1@timestravel.vn' });

  // 1. Before any sync and with empty sheet -> syncStatus === 'not_synced' (distinguished from empty!)
  const notSynced = await (await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', founderJwt, { action: 'get_commit_2027_board' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(notSynced.ok, true);
  assert.equal(notSynced.syncStatus, 'not_synced');

  // 2. Seed real 3-tab snapshot (Prince Đêm, KOI VND, ANYA Voucher, Meliá Top ACC, SP_UNMAP unmapped) + explicit mappings for 4/5
  plat.setDoc('ops_system_config/commit_2027_snapshot', {
    sourceSheetId: '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ',
    syncedAt: '2026-12-20T14:00:00Z',
    summaryRows: [
      { productCode: 'SP_PRINCE', hotelName: 'Prince Hotel', category: 'commit', unit: 'Đêm', commitAmount: 300, soldAmount: 120, remainingAmount: 180 },
      { productCode: 'SP_KOI', hotelName: 'KOI Resort', category: 'commit', unit: 'VND', commitAmount: 2000000000, soldAmount: 800000000, remainingAmount: 1200000000 },
      { productCode: 'SP_ANYA', hotelName: 'ANYA Premier', category: 'voucher', unit: 'Voucher', commitAmount: 50, soldAmount: 20, remainingAmount: 30 },
      { productCode: 'SP_MELIA', hotelName: 'Meliá Ba Vì', category: 'top_acc', unit: 'Đêm', commitAmount: null, soldAmount: 45, remainingAmount: null },
      { productCode: 'SP_UNMAP', hotelName: 'InterContinental Test', category: 'commit', unit: 'Đêm', commitAmount: 100, soldAmount: 10, remainingAmount: 90 }
    ],
    monthlyRows: [
      { productCode: 'SP_PRINCE', hotelName: 'Prince Hotel', unit: 'Đêm', monthsByStayDate: { T1: 40, T2: 80 } }
    ],
    milestones: [
      { hotelName: 'KOI Resort', period: 'Q1/2027', effectiveTargetMillion: 500, soldMillion: 350, projectedGapMillion: 150 }
    ]
  });
  plat.setDoc('ops_system_config/commit_2027_mappings', {
    mappings: {
      SP_PRINCE: { supplierCode: 'KS0101', facilityId: 'fac-prince' },
      SP_KOI: { supplierCode: 'KS0102', facilityId: 'fac-koi' },
      SP_ANYA: { supplierCode: 'KS0103', facilityId: 'fac-anya' },
      SP_MELIA: { supplierCode: 'KS0104', facilityId: 'fac-melia' }
    }
  });
  // Live items: 1 confirmed CODE (6 nights -> counted), 1 unconfirmed (empty supplierCodeRef -> MUST NOT count!)
  plat.setDoc('ops_order_items/ORD1_i1', { itemId: 'ORD1_i1', dataEnv: 'pilot', supplierCode: 'KS0101', supplierCodeRef: 'PR-991', itemStatus: 'confirmed', totalRoomNights: 6 });
  plat.setDoc('ops_order_items/ORD2_i1', { itemId: 'ORD2_i1', dataEnv: 'pilot', supplierCode: 'KS0101', supplierCodeRef: '', itemStatus: 'waiting_supplier', totalRoomNights: 10 });

  // Founder view: sees % đạt + Mốc HĐ + 4 mapped + 1 unmapped
  const fBoard = await (await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', founderJwt, { action: 'get_commit_2027_board' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(fBoard.syncStatus, 'synced');
  assert.equal(fBoard.canViewPerformanceAndMilestones, true);
  assert.equal(fBoard.mappedItems.length, 4);
  assert.equal(fBoard.unmappedCount, 1);
  assert.equal(fBoard.unmappedItems[0].productCode, 'SP_UNMAP');
  assert.equal(fBoard.unmappedItems[0].commitAmount, 100);
  const prince = fBoard.mappedItems.find((x) => x.productCode === 'SP_PRINCE');
  assert.equal(prince.unit, 'Đêm');
  assert.equal(prince.percentAchieved, 40);
  assert.equal(prince.liveConfirmedCodeNights, 6, 'Unconfirmed 10 nights without CODE must NOT deduct Commit');
  const melia = fBoard.mappedItems.find((x) => x.productCode === 'SP_MELIA');
  assert.equal(melia.categoryLabel, 'Top ACC');
  assert.equal(melia.commitAmount, null);
  assert.equal(melia.soldAmount, 45);
  assert.equal(fBoard.milestones.length, 1);

  // Sales view: NO % đạt, NO Mốc HĐ
  const sBoard = await (await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', salesJwt, { action: 'get_commit_2027_board' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(sBoard.canViewPerformanceAndMilestones, false);
  assert.equal(sBoard.milestones.length, 0);
  assert.equal(sBoard.mappedItems.every((x) => x.percentAchieved === null), true);

  // Explicit mapping by Product preserves original numbers & preserves existing quy_om
  const mapDeniedSales = await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', salesJwt, { action: 'map_commit_2027_product', productCode: 'SP_UNMAP', supplierCode: 'KS0105' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(mapDeniedSales.status, 403);

  const mapOk = await (await supMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', prodJwt, { action: 'map_commit_2027_product', productCode: 'SP_UNMAP', supplierCode: 'KS0105' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(mapOk.ok, true);
  assert.equal(plat.getDoc('ops_suppliers/KS0105').hasCommitVoucher, true);
});

test('v6.8.7 [TC06] Persona Read-Only 403 across newly hardened APIs (ops-email, ops-comments, ops-media, ops-suppliers, ops-orders create_detailed)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const commentsMod = await importEsm('functions', 'api', 'ops-comments.js');
  const mediaMod = await importEsm('functions', 'api', 'ops-media.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_f', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const hdrs = { 'X-TT-Pilot-Persona': 'accountant' };

  const checks = [
    [ordersMod, 'https://ctv.timestravel.vn/api/ops-orders', { action: 'create_detailed', order: { guestRepName: 'X' }, items: [] }],
    [emailMod, 'https://ctv.timestravel.vn/api/ops-email', { action: 'simulate_pilot_send', orderCode: 'TIMESBK01', itemId: 'i1' }],
    [commentsMod, 'https://ctv.timestravel.vn/api/ops-comments', { action: 'add', orderCode: 'TIMESBK01', content: 'hi' }],
    [mediaMod, 'https://ctv.timestravel.vn/api/ops-media', { action: 'upload_unc', orderCode: 'TIMESBK01' }],
    [supMod, 'https://ctv.timestravel.vn/api/ops-suppliers', { action: 'map_commit_2027_product', productCode: 'SP_1', supplierCode: 'KS0001' }]
  ];
  for (const [mod, url, payload] of checks) {
    const res = await mod.onRequestPost({ request: makeReq(url, founderJwt, payload, hdrs), env, fetcher: plat.fetcher });
    assert.equal(res.status, 403, `Expected 403 for ${url} action=${payload.action}`);
    const body = await res.json();
    assert.equal(body.reason, 'PERSONA_PREVIEW_READ_ONLY');
  }
});

test('v6.8.7 [TC07] Hygiene: Zero-Emoji Ops, Zero-CDN, Zero-KB CTV Isolation & 4-file v6.8.7 version parity', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'src/utils/OpsSupplierPicker.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsSuppliersView.js',
    'functions/_lib/opsSchema.js'
  ]) {
    const txt = read(rel);
    assert.equal(strictEmojiRe.test(txt), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(txt), false, `Zero-CDN violation in ${rel}`);
  }
  const staticOpsRe = /^\s*import\s+[^;]*from\s+['"][^'"]*(?:OpsSupplierPicker\.js|OpsDetailedOrderView\.js|OpsVietQr\.js|views\/ops\/|OpsClient\.js)['"]/m;
  for (const entry of ['assets/prompt4.js', 'assets/pilot5.js', 'assets/pwa.js']) {
    assert.doesNotMatch(read(entry), staticOpsRe);
  }
  const curVer = JSON.parse(read('version.json')).version;
  assert.ok(/^6\.8\.\d+$/.test(curVer));
  assert.ok(read('assets/pwa.js').includes(`const APP_VERSION='${curVer}'`));
  assert.ok(read('src/utils/lazyVendor.js').includes(`VENDOR_VER = '${curVer}'`));
  assert.ok(read('sw.js').includes(`VENDOR_CACHE='timestravel-ctv-vendor-v${curVer}'`));
});
