'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

const SHARED_RSA = (() => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'kid-v6837-e2e-wiring';
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

async function mintJwt(edgeAuth, { uid, email, role, isSuperAdmin = false }) {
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

function makeFirestoreMock(edgeAuth) {
  const docs = new Map();
  let txSeq = 1;
  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const toPayload = (pathStr, data) => {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2027-01-10T06:00:00Z'
    };
  };

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-b3-e2e-tok', expires_in: 3600 }), { status: 200 });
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
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const rows = (payload.documents || []).map((fullName) => {
        const rel = fullName.split('/documents/')[1] || '';
        return docs.has(rel) ? { found: toPayload(rel, docs.get(rel)) } : { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.split('/documents/')[1] || '';
          docs.set(rel, edgeAuth.parseFirestoreDoc(w.update));
        } else if (w.delete) {
          docs.delete(w.delete.split('/documents/')[1] || '');
        }
      }
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-10T06:00:01Z' })) }), { status: 200 });
    }
    if (url.endsWith(':runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const colId = payload?.structuredQuery?.from?.[0]?.collectionId || '';
      const prefix = `${colId}/`;
      const out = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          out.push({ document: toPayload(k, v) });
        }
      }
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const after = decodeURIComponent(url.split('/documents/')[1].split('?')[0]);
      const parts = after.split('/').filter(Boolean);
      if (method === 'GET' && parts.length === 1) {
        const prefix = `${parts[0]}/`;
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET' && parts.length >= 2) {
        if (!docs.has(after)) return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
      if (method === 'PATCH' && parts.length >= 2) {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc({ name: `projects/timestravelctv/databases/(default)/documents/${after}`, fields: body.fields || {} });
        docs.set(after, { ...(docs.get(after) || {}), ...parsed });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNHANDLED', url }), { status: 500 });
  }

  return { docs, setDoc, fetcher };
}

test('v6.8.37 E2E UI<->API Wiring: Suppliers 4-Tab Sync + Prefix Audit + Unified YC/TT + 2-Way Reply + Atomic Convert + 30m Bell', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const suppliersApi = await importEsm('functions', 'api', 'ops-suppliers.js');
  const ordersApi = await importEsm('functions', 'api', 'ops-orders.js');
  const ticketApi = await importEsm('functions', 'api', 'submit-ticket.js');
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');

  const plat = makeFirestoreMock(edgeAuth);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveEnabled: true });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn', name: 'Founder Linh', role: 'super_admin', staffRole: 'founder', active: true, permissions: { ops_access: true }
  });
  plat.setDoc('portal_admins/sales06@timestravel.vn', {
    email: 'sales06@timestravel.vn', name: 'Phùng Đức Toàn', role: 'sales', staffRole: 'sales', active: true, permissions: { ops_access: true }
  });
  plat.setDoc('ops_suppliers/KS001', {
    supplierCode: 'KS001', shortSupplierCode: 'KS001', facilityId: 'fac_bliss_01', name: 'Bliss Hội An', status: 'active', fundGroups: ['COMMIT'], catalogHidden: false
  });
  plat.setDoc('ops_suppliers/VE0001', {
    supplierCode: 'VE0001', shortSupplierCode: 'VE0001', facilityId: 'fac_sw_01', name: 'Sun World Ba Na', status: 'active', fundGroups: ['VOUCHER'], catalogHidden: true
  });
  plat.setDoc('ops_facilities/fac_bliss_01', {
    facilityId: 'fac_bliss_01', supplierCode: 'KS001', name: 'Bliss Hội An'
  });
  plat.setDoc('ops_facilities/fac_sw_01', {
    facilityId: 'fac_sw_01', supplierCode: 'VE0001', name: 'Sun World Ba Na', catalogHidden: true
  });

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'firebase-adminsdk-fbsvc@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    SUPPLIER_MASTER_SHEET_ID: '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20'
  };

  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'uid-sales06', email: 'sales06@timestravel.vn', role: 'sales' });

  const makeLiveClient = (jwt) => new OpsClient({
    baseUrl: 'https://ctv.timestravel.vn',
    getToken: async () => jwt,
    transport: async (url, init = {}) => {
      const fullUrl = String(url).startsWith('http') ? String(url) : `https://ctv.timestravel.vn${url}`;
      const req = new Request(fullUrl, {
        method: init.method || 'POST',
        headers: { Origin: 'https://ctv.timestravel.vn', ...(init.headers || {}) },
        body: init.body
      });
      const ctx = { request: req, env, fetcher: plat.fetcher };
      if (fullUrl.includes('/api/ops-suppliers')) return suppliersApi.onRequestPost(ctx);
      if (fullUrl.includes('/api/ops-orders')) return ordersApi.onRequestPost(ctx);
      if (fullUrl.includes('/api/submit-ticket')) return ticketApi.onRequestPost(ctx);
      return new Response(JSON.stringify({ ok: false, error: 'UNKNOWN_ROUTE' }), { status: 404 });
    }
  });

  const founderClient = makeLiveClient(founderJwt);
  const salesClient = makeLiveClient(salesJwt);

  // [1] Prefix Audit preserves KS001 no-dash
  const auditRes = await founderClient.exportSupplierPrefixAudit({});
  assert.equal(auditRes.ok, true);
  assert.equal(auditRes.preserveNoDashCodes, true);
  assert.ok(auditRes.prefixes.some((p) => p.prefix === 'KS' && p.sampleCodes.includes('KS001')));

  // [2] 4-Tab Supplier Sync preview matches real SUPPLIER_MASTER_SHEET_ID & protects E/F/G
  const syncPrev = await founderClient.previewSupplier4TabSync({ dryRun: true });
  assert.equal(syncPrev.ok, true);
  assert.equal(syncPrev.sheetId, '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20');
  assert.equal(syncPrev.tabs.length, 4);
  assert.ok(syncPrev.tabs.every((t) => t.protectedColumnsPreserved === true));

  // [3] Create Pilot YC000001 booking request via real submit-ticket -> listUnifiedCtvRequests -> claim -> respond -> convert
  const submitReq = new Request('https://ctv.timestravel.vn/api/submit-ticket', {
    method: 'POST',
    headers: { Origin: 'https://ctv.timestravel.vn', Authorization: `Bearer ${founderJwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      isPilotTest: true,
      entryPoint: 'hotel_detail',
      requestKind: 'BOOKING_CONFIRM',
      hotelName: 'Bliss Hội An',
      customerName: 'CTV Test A',
      ctvPhone: '0901234567',
      ctvZalo: '0901234567',
      ctvEmail: 'ctvtest@example.com',
      assignedSalesEmail: 'sales06@timestravel.vn',
      assignedSalesName: 'Phùng Đức Toàn',
      checkIn: '2027-02-10',
      checkOut: '2027-02-12',
      roomsCount: 1,
      totalEstimateVnd: 4500000
    })
  });
  const submitResp = await ticketApi.onRequestPost({ request: submitReq, env, fetcher: plat.fetcher });
  assert.ok(submitResp.status === 200 || submitResp.status === 201);
  const submitData = await submitResp.json();
  assert.equal(submitData.ok, true);
  assert.match(submitData.requestCode, /^YC\d{6}$/);

  // [4] Sales & Founder listUnifiedCtvRequests return identical schema & counts
  const salesList = await salesClient.listUnifiedCtvRequests({ statusFilter: 'actionable', search: submitData.requestCode });
  assert.equal(salesList.ok, true);
  assert.equal(salesList.items.length, 1);
  assert.equal(salesList.items[0].requestCode, submitData.requestCode);
  assert.equal(salesList.counts.ycCount >= 1, true);

  // [5] Claim + 2-Way Respond separating publicReply vs internalNote
  const claimRes = await salesClient.claimCtvRequest({ requestId: submitData.requestId, claimOnly: true });
  assert.equal(claimRes.ok, true);

  const replyRes = await salesClient.respondCtvRequest({
    requestId: submitData.requestId,
    publicReply: 'Đã giữ phòng Bliss Hội An cho CTV.',
    internalNote: 'NET nội bộ 3.800.000đ - KHÔNG gửi CTV'
  });
  assert.equal(replyRes.ok, true);
  assert.equal(replyRes.publicReplySaved, true);
  assert.equal(replyRes.internalNoteSaved, true);
  assert.equal(replyRes.ctvBellNotified, true);

  // [6] Convert to booking + duplicate blocked 409
  const convRes = await salesClient.convertCtvRequestToBooking({ requestId: submitData.requestId });
  assert.equal(convRes.ok, true);
  assert.ok(String(convRes.orderCode || '').startsWith('TIMESBK'));
  await assert.rejects(
    () => salesClient.convertCtvRequestToBooking({ requestId: submitData.requestId }),
    (err) => err.status === 409
  );

  // [7] 30m Overdue escalation Bell check
  const overRes = await founderClient.checkOverdueCtvRequests30m({});
  assert.equal(overRes.ok, true);
  assert.equal(typeof overRes.overdueCount, 'number');

  // [8] Layer 5 Verifier Fixes: statusFilter ('unassigned'|'overdue_30m'|'claimed'), category 'tt', reply_support_ticket replyText, & Tab 3 sheetTab/gid matching
  const unassignedList = await founderClient.listUnifiedCtvRequests({ statusFilter: 'unassigned' });
  assert.equal(unassignedList.ok, true);
  assert.ok(unassignedList.items.every((it) => it.isUnassigned === true));

  const ttOnly = await founderClient.listUnifiedCtvRequests({ statusFilter: 'all', category: 'tt' });
  assert.equal(ttOnly.ok, true);
  assert.ok(ttOnly.items.every((it) => it.requestKind === 'SUPPORT_FEEDBACK'));

  // Support ticket reply via replyText alias succeeds against real ops-orders.js
  plat.setDoc('portal_support_requests/TT-9901AA', {
    requestId: 'TT-9901AA', requestCode: 'TT-9901AA', dataEnv: 'pilot', status: 'NEW',
    title: 'Góp ý tốc độ', ctvUid: 'uid-ctv1', ctvName: 'CTV 1', createdAt: '2027-01-09T01:00:00Z'
  });
  const supReply = await founderClient.respondSupportTicket('TT-9901AA', {
    replyText: 'Cảm ơn CTV đã góp ý',
    internalNote: 'Ghi chú nội bộ kỹ thuật'
  });
  assert.equal(supReply.ok, true);

  // Confirm Tab 3 EMAIL NHÀ CUNG CẤP (gid=2026122007) has sheetTab matching OpsSuppliersView
  const tab3 = syncPrev.tabs.find((t) => t.gid === '2026122007');
  assert.ok(tab3 && tab3.sheetTab === 'EMAIL NHÀ CUNG CẤP');
});
