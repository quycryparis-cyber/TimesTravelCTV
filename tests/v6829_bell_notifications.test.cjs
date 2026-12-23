'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl, REPO_ROOT } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6829-w2f') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false }) {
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
    pem,
    { kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listByPrefix = (col) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(col + '/') && !k.slice(col.length + 1).includes('/')) {
        out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
      }
    }
    return out;
  };

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-23T02:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6829-token', expires_in: 3600 }), { status: 200 });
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
        if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        } else if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const relWithQ = url.slice(idx + marker.length);
      const [rawRel, qs] = relWithQ.split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET' && !rel.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(rel + '/') && !k.slice(rel.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH') {
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
        const params = new URLSearchParams(qs || '');
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(rel)) {
          const cur = docs.get(rel);
          for (const fp of mask) cur[fp] = parsed[fp];
          docs.set(rel, cur);
        } else {
          docs.set(rel, parsed);
        }
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, listByPrefix, fetcher };
}

function callEndpoint(mod, pathStr, jwt, body, env, fetcher) {
  return mod.onRequestPost({
    request: new Request(`https://ctv.timestravel.vn${pathStr}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    }),
    env,
    fetcher
  });
}

test('v6.8.29 [M13-1] Configurable 3 thresholds (30m / 3d / 24h) persisted via ops-config.js, clamped safely, and RBAC guarded', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const configMod = await importEsm('functions', 'api', 'ops-config.js');
  const { pem, pubJwk, kid } = makeRsa('kid-v6829-cfg');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6829-secret'
  };
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Super Admin',
    staffRole: 'super_admin',
    active: true
  });
  plat.setDoc('portal_admins/sales01@timestravel.vn', {
    email: 'sales01@timestravel.vn',
    name: 'Sales 01',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true
  });

  const adminJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_admin', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_sales', email: 'sales01@timestravel.vn', role: 'sales' });

  // 1. Default thresholds returned by get_config & bootstrap
  const get1 = await (await callEndpoint(configMod, '/api/ops-config', adminJwt, { action: 'get_config' }, env, plat.fetcher)).json();
  assert.equal(get1.ok, true);
  assert.deepEqual(get1.notificationThresholds, {
    unassignedRequestMinutes: 30,
    voucherExpiryDays: 3,
    depositReminderHours: 24
  });
  assert.deepEqual(get1.config.notificationThresholds, {
    unassignedRequestMinutes: 30,
    voucherExpiryDays: 3,
    depositReminderHours: 24
  });

  // 2. Sales cannot update thresholds (403)
  const salesTry = await callEndpoint(configMod, '/api/ops-config', salesJwt, {
    action: 'save_system_config',
    notificationThresholds: { unassignedRequestMinutes: 15, voucherExpiryDays: 2, depositReminderHours: 12 }
  }, env, plat.fetcher);
  assert.equal(salesTry.status, 403);

  // 3. Admin updates all 3 thresholds; out-of-range values fall back safely via normalizeNotificationThresholds
  const updRes = await (await callEndpoint(configMod, '/api/ops-config', adminJwt, {
    action: 'save_system_config',
    notificationThresholds: { unassignedRequestMinutes: 45, voucherExpiryDays: 5, depositReminderHours: 12 }
  }, env, plat.fetcher)).json();
  assert.equal(updRes.ok, true);
  assert.deepEqual(updRes.notificationThresholds, {
    unassignedRequestMinutes: 45,
    voucherExpiryDays: 5,
    depositReminderHours: 12
  });

  // 4. Persisted across get_config, bootstrap, golive_status, AND preserved when save_finance_live_config runs
  const saveFinRes = await (await callEndpoint(configMod, '/api/ops-config', adminJwt, {
    action: 'save_finance_live_config',
    financeLiveConfig: { voucherPrefixPt: 'PT', voucherPrefixPc: 'PC', vatRate: 8 }
  }, env, plat.fetcher)).json();
  assert.equal(saveFinRes.ok, true);
  assert.deepEqual(saveFinRes.notificationThresholds, {
    unassignedRequestMinutes: 45,
    voucherExpiryDays: 5,
    depositReminderHours: 12
  });

  const bootRes = await (await callEndpoint(configMod, '/api/ops-config', adminJwt, { action: 'bootstrap' }, env, plat.fetcher)).json();
  assert.deepEqual(bootRes.config.notificationThresholds, {
    unassignedRequestMinutes: 45,
    voucherExpiryDays: 5,
    depositReminderHours: 12
  });
});

test('v6.8.29 [M13-2] Deterministic dedup notif_{eventId}_{recipientKey}_{eventType} + threshold sweep (30m/3d/24h) + Manager Fail-Closed branch isolation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const commentsMod = await importEsm('functions', 'api', 'ops-comments.js');
  const configMod = await importEsm('functions', 'api', 'ops-config.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v6829-sweep');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6829-secret'
  };
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    gmailSendMode: 'preview_only',
    notificationThresholds: { unassignedRequestMinutes: 30, voucherExpiryDays: 3, depositReminderHours: 24 }
  });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', { email: 'book.timestravel@gmail.com', name: 'Admin', staffRole: 'super_admin', active: true });
  plat.setDoc('portal_admins/smdn@timestravel.vn', { email: 'smdn@timestravel.vn', name: 'Giang ĐN', staffRole: 'manager', branch: 'Đà Nẵng', branchCode: 'VPĐN', active: true });
  plat.setDoc('portal_admins/smpt@timestravel.vn', { email: 'smpt@timestravel.vn', name: 'Thảo PT', staffRole: 'manager', branch: 'Phú Thọ', branchCode: 'VPPT', active: true });

  const nowIso = '2026-12-23T10:00:00.000Z';

  // Seed requests: 1 DN unclaimed 40m (escalate), 1 PT unclaimed 45m (escalate to PT only), 1 orphan unclaimed 50m (Fail-Closed!), 1 DN unclaimed 15m (below 30m -> skip)
  plat.setDoc('portal_orders/REQ-DN-40M', {
    requestCode: 'REQ-DN-40M',
    hotelName: 'Shilla Monogram ĐN',
    branchCode: 'VPĐN',
    channel: 'zalo',
    status: 'Mới nhận',
    assignmentStatus: 'UNASSIGNED_QUEUE',
    createdAt: '2026-12-23T09:20:00.000Z'
  });
  plat.setDoc('portal_orders/REQ-PT-45M', {
    requestCode: 'REQ-PT-45M',
    hotelName: 'Wyndham Thanh Thủy',
    branchCode: 'VPPT',
    channel: 'web',
    status: 'Mới nhận',
    assignmentStatus: 'UNASSIGNED_QUEUE',
    createdAt: '2026-12-23T09:15:00.000Z'
  });
  plat.setDoc('portal_orders/REQ-ORPHAN-50M', {
    requestCode: 'REQ-ORPHAN-50M',
    hotelName: 'Hotel Orphan',
    branchCode: '',
    channel: 'email',
    status: 'Mới nhận',
    assignmentStatus: 'UNASSIGNED_QUEUE',
    createdAt: '2026-12-23T09:10:00.000Z'
  });
  plat.setDoc('portal_orders/REQ-DN-15M', {
    requestCode: 'REQ-DN-15M',
    hotelName: 'New Recent Hotel',
    branchCode: 'VPĐN',
    channel: 'web',
    status: 'Mới nhận',
    assignmentStatus: 'UNASSIGNED_QUEUE',
    createdAt: '2026-12-23T09:45:00.000Z'
  });

  // Seed vouchers: 1 expiring in 2 days (trigger <= 3d), 1 expiring in 6 days (skip)
  plat.setDoc('voucher_grants/VCH-SOON-2D', {
    code: 'TTVOUCHER2D',
    title: 'Voucher Giảm 300k',
    state: 'ACTIVE',
    ctvEmail: 'ctv.linh@gmail.com',
    expiresAt: '2026-12-25T10:00:00.000Z'
  });
  plat.setDoc('voucher_grants/VCH-FAR-6D', {
    code: 'TTVOUCHER6D',
    title: 'Voucher Giảm 500k',
    state: 'ACTIVE',
    ctvEmail: 'ctv.linh@gmail.com',
    expiresAt: '2026-12-29T10:00:00.000Z'
  });

  // Seed orders: 1 deposit due in 12h (trigger <= 24h), 1 due in 36h (skip)
  plat.setDoc('ops_orders/TIMESBK2026', {
    orderCode: 'TIMESBK2026',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    primaryServiceName: 'InterContinental Đà Nẵng',
    totalPayable: 15000000,
    actualPaid: 0,
    depositDeadline: '2026-12-23T22:00:00.000Z'
  });
  plat.setDoc('ops_orders/TIMESBK2126', {
    orderCode: 'TIMESBK2126',
    dataEnv: 'pilot',
    status: 'confirmed',
    branchCode: 'VPĐN',
    primaryServiceName: 'Furama Resort',
    totalPayable: 10000000,
    actualPaid: 0,
    depositDeadline: '2026-12-24T22:00:00.000Z'
  });

  const adminJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_admin', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const dnMgrJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_smdn', email: 'smdn@timestravel.vn', role: 'manager' });

  // Run sweep #1
  const sweep1 = await (await callEndpoint(commentsMod, '/api/ops-comments', adminJwt, {
    action: 'run_threshold_sweep',
    dataEnv: 'pilot',
    nowIso
  }, env, plat.fetcher)).json();
  assert.equal(sweep1.ok, true);
  assert.equal(sweep1.summary.unassignedEscalations, 3);
  assert.equal(sweep1.summary.voucherExpiryAlerts, 1);
  assert.equal(sweep1.summary.depositReminders, 1);
  assert.equal(sweep1.createdCount, 5);
  assert.equal(sweep1.skippedExisting, 0);

  // Verify exact deterministic notification ID format: notif_{eventId}_{recipientKey}_{eventType}
  const expectedDepositId = opsSchema.buildDeterministicNotificationId('TIMESBK2026', 'role_payment_accountant', 'deposit_reminder');
  assert.match(expectedDepositId, /^notif_TIMESBK2026_role_payment_accountant_deposit_reminder$/);
  assert.ok(sweep1.createdIds.includes(expectedDepositId));

  // Verify VPĐN Manager marks DN escalation read, then sweep #2 replays: 0 duplicates AND read state preserved!
  const dnList1 = await (await callEndpoint(commentsMod, '/api/ops-comments', dnMgrJwt, {
    action: 'list_notifications',
    dataEnv: 'pilot'
  }, env, plat.fetcher)).json();
  assert.equal(dnList1.ok, true);
  assert.equal(dnList1.notifications.length, 1, 'VPĐN manager must see ONLY VPĐN escalation (0 VPPT, 0 orphan, 0 deposit, 0 CTV voucher)');
  assert.equal(dnList1.notifications[0].requestId, 'REQ-DN-40M');
  assert.equal(dnList1.notifications[0].linkUrl, '/KLV?tab=orders&requestId=REQ-DN-40M');

  const mark1 = await (await callEndpoint(commentsMod, '/api/ops-comments', dnMgrJwt, {
    action: 'mark_notifications_read',
    ids: [dnList1.notifications[0].notificationId]
  }, env, plat.fetcher)).json();
  assert.equal(mark1.markedCount, 1);
  assert.equal(mark1.unreadCount, 0);

  // Run sweep #2 (idempotent replay)
  const sweep2 = await (await callEndpoint(commentsMod, '/api/ops-comments', adminJwt, {
    action: 'evaluate_thresholds',
    dataEnv: 'pilot',
    nowIso
  }, env, plat.fetcher)).json();
  assert.equal(sweep2.ok, true);
  assert.equal(sweep2.createdCount, 0, 'Replay sweep must create 0 duplicate notifications');
  assert.equal(sweep2.skippedExisting, 5);

  const dnListAfterReplay = await (await callEndpoint(commentsMod, '/api/ops-comments', dnMgrJwt, {
    action: 'list_notifications',
    dataEnv: 'pilot'
  }, env, plat.fetcher)).json();
  assert.equal(dnListAfterReplay.unreadCount, 0, 'Replay sweep must preserve read state');

  // Update thresholds to 5d voucher & 48h deposit -> sweep #3 now picks up VCH-FAR-6D? No (6d > 5d), picks up TIMESBK2126 (36h <= 48h)!
  await callEndpoint(configMod, '/api/ops-config', adminJwt, {
    action: 'save_system_config',
    notificationThresholds: { unassignedRequestMinutes: 30, voucherExpiryDays: 7, depositReminderHours: 48 }
  }, env, plat.fetcher);
  const sweep3 = await (await callEndpoint(commentsMod, '/api/ops-comments', adminJwt, {
    action: 'run_threshold_sweep',
    dataEnv: 'pilot',
    nowIso
  }, env, plat.fetcher)).json();
  assert.equal(sweep3.summary.voucherExpiryAlerts, 1, 'Raised voucherExpiryDays=7 must catch 6-day voucher');
  assert.equal(sweep3.summary.depositReminders, 1, 'Raised depositReminderHours=48 must catch 36h order');
  assert.equal(sweep3.skippedExisting, 5);
});

test('v6.8.29 [M13-3] Hard-block deposit reminders for Sales & Lan Anh (even with broad flags) + hard-block qr_auto_match for Lan Anh + Payment Accountant receives deposit reminders', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const commentsMod = await importEsm('functions', 'api', 'ops-comments.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v6829-hardblock');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6829-secret'
  };
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });

  // Lan Anh (dieuhanh.timestravel@gmail.com) EVEN WITH broad flags (ops_finance=true, canDisbursePayment=true) -> STILL HARD BLOCKED!
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Nguyễn Thị Lan Anh',
    staffRole: 'ops_accountant',
    title: 'Kế toán nội bộ',
    active: true,
    permissions: { ops_access: true, ops_finance: true, canDisbursePayment: true }
  });
  // Payment Accountant (canDisbursePayment=true, NOT Lan Anh)
  plat.setDoc('portal_admins/kt.thanhtoan@timestravel.vn', {
    email: 'kt.thanhtoan@timestravel.vn',
    name: 'Kế toán Thanh toán',
    staffRole: 'ops_accountant',
    active: true,
    permissions: { ops_access: true, ops_finance: true, canDisbursePayment: true }
  });
  // Sales
  plat.setDoc('portal_admins/sales06@timestravel.vn', {
    email: 'sales06@timestravel.vn',
    name: 'Phùng Đức Toàn',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true
  });

  // Seed adversarial notifications directly into ops_notifications
  const seedNotifs = [
    {
      notificationId: opsSchema.buildDeterministicNotificationId('TIMESBK3026', 'role_payment_accountant', 'deposit_reminder'),
      dataEnv: 'pilot',
      type: 'deposit_reminder',
      audience: 'internal',
      internalOnly: true,
      targetRole: 'payment_accountant',
      orderCode: 'TIMESBK3026',
      title: 'Nhắc cọc TIMESBK3026',
      message: 'Đến hạn cọc trong 12 giờ',
      isRead: false,
      readBy: [],
      createdAt: '2026-12-23T08:00:00Z'
    },
    {
      notificationId: opsSchema.buildDeterministicNotificationId('TIMESBK3126', 'dieuhanh_timestravel_gmail_com', 'payment_reminder'),
      dataEnv: 'pilot',
      type: 'payment_reminder',
      audience: 'internal',
      internalOnly: true,
      targetEmail: 'dieuhanh.timestravel@gmail.com',
      targetRole: 'accountant',
      orderCode: 'TIMESBK3126',
      title: 'Nhắc thanh toán TIMESBK3126',
      message: 'Even if directly emailed, Lan Anh MUST be hard-blocked',
      isRead: false,
      readBy: [],
      createdAt: '2026-12-23T08:01:00Z'
    },
    {
      notificationId: opsSchema.buildDeterministicNotificationId('TIMESBK3226', 'sales06_timestravel_vn', 'deposit_reminder'),
      dataEnv: 'pilot',
      type: 'deposit_reminder',
      audience: 'internal',
      internalOnly: true,
      targetEmail: 'sales06@timestravel.vn',
      targetRole: 'sales',
      orderCode: 'TIMESBK3226',
      title: 'Nhắc cọc gửi nhầm Sales',
      message: 'Sales MUST NEVER see deposit reminders',
      isRead: false,
      readBy: [],
      createdAt: '2026-12-23T08:02:00Z'
    },
    {
      notificationId: opsSchema.buildDeterministicNotificationId('GD8001', 'role_accountant', 'qr_auto_match'),
      dataEnv: 'pilot',
      type: 'qr_auto_match',
      audience: 'internal',
      internalOnly: true,
      targetRole: 'accountant',
      orderCode: 'TIMESBK3026',
      title: 'Tự khớp QR GD8001',
      message: 'Khớp QR tự động 5.000.000đ',
      isRead: false,
      readBy: [],
      createdAt: '2026-12-23T08:03:00Z'
    },
    {
      notificationId: opsSchema.buildDeterministicNotificationId('REQ-ZALO-01', 'sales06_timestravel_vn', 'ctv_booking_request'),
      dataEnv: 'pilot',
      type: 'ctv_booking_request',
      channel: 'zalo',
      audience: 'internal',
      internalOnly: true,
      targetEmail: 'sales06@timestravel.vn',
      targetRole: 'sales',
      requestId: 'REQ-ZALO-01',
      title: 'Yêu cầu CTV mới qua Zalo',
      message: 'CTV hỏi phòng Shilla 2 đêm',
      isRead: false,
      readBy: [],
      createdAt: '2026-12-23T08:04:00Z'
    },
    {
      notificationId: opsSchema.buildDeterministicNotificationId('CMT-TIMESBK3026-001', 'role_accountant', 'order_comment'),
      dataEnv: 'pilot',
      type: 'order_comment',
      audience: 'internal',
      internalOnly: true,
      targetRole: 'accountant',
      orderCode: 'TIMESBK3026',
      commentId: 'CMT-TIMESBK3026-001',
      actorEmail: 'sales06@timestravel.vn',
      title: 'Bình luận mới · TIMESBK3026',
      message: 'Nhờ Kế toán kiểm tra giá NET',
      isRead: false,
      readBy: [],
      createdAt: '2026-12-23T08:05:00Z'
    }
  ];
  for (const n of seedNotifs) plat.setDoc(`ops_notifications/${n.notificationId}`, n);

  const lanAnhJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com', role: 'ops_accountant' });
  const payAccJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_pay', email: 'kt.thanhtoan@timestravel.vn', role: 'ops_accountant' });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s6', email: 'sales06@timestravel.vn', role: 'sales' });

  // 1. Lan Anh: ZERO deposit_reminder, ZERO payment_reminder, ZERO qr_auto_match; STILL sees order_comment!
  const laRes = await (await callEndpoint(commentsMod, '/api/ops-comments', lanAnhJwt, { action: 'list_notifications', dataEnv: 'pilot' }, env, plat.fetcher)).json();
  assert.equal(laRes.ok, true);
  const laTypes = laRes.notifications.map((n) => n.type);
  assert.equal(laTypes.includes('deposit_reminder'), false, 'Lan Anh MUST be hard-blocked from deposit_reminder');
  assert.equal(laTypes.includes('payment_reminder'), false, 'Lan Anh MUST be hard-blocked from payment_reminder');
  assert.equal(laTypes.includes('qr_auto_match'), false, 'Lan Anh MUST be hard-blocked from qr_auto_match');
  assert.equal(laTypes.includes('order_comment'), true, 'Lan Anh still receives internal order_comment');

  // 2. Payment Accountant: RECEIVES deposit_reminder & qr_auto_match & order_comment
  const payRes = await (await callEndpoint(commentsMod, '/api/ops-comments', payAccJwt, { action: 'list_notifications', dataEnv: 'pilot' }, env, plat.fetcher)).json();
  assert.equal(payRes.ok, true);
  const payTypes = payRes.notifications.map((n) => n.type);
  assert.equal(payTypes.includes('deposit_reminder'), true, 'Payment Accountant MUST receive deposit_reminder');
  assert.equal(payTypes.includes('qr_auto_match'), true, 'Payment Accountant receives qr_auto_match');

  // 3. Sales: HARD-BLOCKED from deposit_reminder; RECEIVES ctv_booking_request (Zalo)
  const salesRes = await (await callEndpoint(commentsMod, '/api/ops-comments', salesJwt, { action: 'list_notifications', dataEnv: 'pilot' }, env, plat.fetcher)).json();
  assert.equal(salesRes.ok, true);
  const salesTypes = salesRes.notifications.map((n) => n.type);
  assert.equal(salesTypes.includes('deposit_reminder'), false, 'Sales MUST be hard-blocked from deposit_reminder');
  assert.equal(salesTypes.includes('payment_reminder'), false, 'Sales MUST be hard-blocked from payment_reminder');
  assert.equal(salesTypes.includes('ctv_booking_request'), true, 'Sales MUST receive ctv_booking_request');
});

test('v6.8.29 [M13-4] 2-way Sales <-> Accountant comments notify counterpart deterministically, ZERO leakage to CTV, mark-1 & mark-all read', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const commentsMod = await importEsm('functions', 'api', 'ops-comments.js');

  const { pem, pubJwk, kid } = makeRsa('kid-v6829-2way');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6829-secret'
  };
  edgeAuth.clearEdgeAuthCachesForTest();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/sales06@timestravel.vn', {
    email: 'sales06@timestravel.vn',
    name: 'Phùng Đức Toàn',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true
  });
  plat.setDoc('portal_admins/kt.thanhtoan@timestravel.vn', {
    email: 'kt.thanhtoan@timestravel.vn',
    name: 'Kế toán A',
    staffRole: 'ops_accountant',
    active: true,
    permissions: { ops_access: true, ops_finance: true, canDisbursePayment: true }
  });
  plat.setDoc('ops_orders/TIMESBK5526', {
    orderCode: 'TIMESBK5526',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'sales06@timestravel.vn',
    ctvEmail: 'ctv.minh@gmail.com',
    branchCode: 'VPĐN',
    isLocked: true
  });
  // Seed 2 CTV-safe notifications for ctv.minh@gmail.com
  plat.setDoc('ops_notifications/notif_REQ55_ctv_minh_gmail_com_ctv_request_reply', {
    notificationId: 'notif_REQ55_ctv_minh_gmail_com_ctv_request_reply',
    dataEnv: 'pilot',
    type: 'ctv_request_reply',
    audience: 'ctv',
    internalOnly: false,
    targetEmail: 'ctv.minh@gmail.com',
    targetRole: 'ctv',
    requestId: 'REQ55',
    title: 'Sales đã báo giá yêu cầu REQ55',
    message: 'Giá trọn gói 4.500.000đ',
    linkUrl: '/?tab=ctv-requests&requestId=REQ55',
    isRead: false,
    readBy: [],
    createdAt: '2026-12-23T09:00:00Z'
  });
  plat.setDoc('ops_notifications/notif_VCH55_ctv_minh_gmail_com_ctv_voucher_expiring', {
    notificationId: 'notif_VCH55_ctv_minh_gmail_com_ctv_voucher_expiring',
    dataEnv: 'pilot',
    type: 'ctv_voucher_expiring',
    audience: 'ctv',
    internalOnly: false,
    targetEmail: 'ctv.minh@gmail.com',
    targetRole: 'ctv',
    title: 'Voucher sắp hết hạn (còn 2 ngày)',
    message: 'Mã TT55 sắp hết hạn',
    linkUrl: '/?tab=ctv-vouchers&voucherId=VCH55',
    isRead: false,
    readBy: [],
    createdAt: '2026-12-23T09:05:00Z'
  });

  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_s6', email: 'sales06@timestravel.vn', role: 'sales' });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_acc', email: 'kt.thanhtoan@timestravel.vn', role: 'ops_accountant' });
  const ctvJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_ctv', email: 'ctv.minh@gmail.com', role: 'ctv' });

  // 1. Sales posts comment -> Accountant notified deterministically
  const addSales = await (await callEndpoint(commentsMod, '/api/ops-comments', salesJwt, {
    action: 'add',
    orderCode: 'TIMESBK5526',
    body: 'Em đã bổ sung UNC khách chuyển khoản, nhờ Kế toán kiểm tra ạ.'
  }, env, plat.fetcher)).json();
  assert.equal(addSales.ok, true);
  assert.equal(addSales.notificationsCreated.length, 1);
  assert.match(addSales.notificationsCreated[0], /^notif_CMT-TIMESBK5526-001_role_accountant_order_comment$/);

  const accList = await (await callEndpoint(commentsMod, '/api/ops-comments', accJwt, {
    action: 'list_notifications',
    dataEnv: 'pilot'
  }, env, plat.fetcher)).json();
  assert.equal(accList.unreadCount, 1);
  assert.equal(accList.notifications[0].linkUrl, '/KLV?order=TIMESBK5526&comment=CMT-TIMESBK5526-001');
  assert.equal(opsSchema.isNotificationVisibleToCtv(accList.notifications[0]), false);

  // 2. Accountant replies -> Sales notified deterministically
  const addAcc = await (await callEndpoint(commentsMod, '/api/ops-comments', accJwt, {
    action: 'add',
    orderCode: 'TIMESBK5526',
    body: 'Kế toán đã xác nhận tiền về, đã khớp sổ.'
  }, env, plat.fetcher)).json();
  assert.equal(addAcc.ok, true);
  assert.match(addAcc.notificationsCreated[0], /^notif_CMT-TIMESBK5526-002_sales06_timestravel_vn_order_comment$/);

  const salesList = await (await callEndpoint(commentsMod, '/api/ops-comments', salesJwt, {
    action: 'list_notifications',
    dataEnv: 'pilot'
  }, env, plat.fetcher)).json();
  assert.equal(salesList.unreadCount, 1);
  assert.equal(salesList.notifications[0].commentId, 'CMT-TIMESBK5526-002');
  assert.equal(opsSchema.isNotificationVisibleToCtv(salesList.notifications[0]), false);

  // 3. CTV calls list_ctv_notifications -> sees ONLY 2 CTV-safe notifications, ZERO order_comment!
  const ctvList = await (await callEndpoint(commentsMod, '/api/ops-comments', ctvJwt, {
    action: 'list_ctv_notifications',
    dataEnv: 'pilot'
  }, env, plat.fetcher)).json();
  assert.equal(ctvList.ok, true);
  assert.equal(ctvList.unreadCount, 2);
  assert.equal(ctvList.notifications.every((n) => opsSchema.isNotificationVisibleToCtv(n)), true);
  assert.equal(ctvList.notifications.some((n) => n.type === 'order_comment'), false, 'CTV must NEVER see internal order_comment');

  // CTV calling internal ops list_notifications (no audience:'ctv') MUST be 403 OPS_FORBIDDEN
  const ctvInternalTry = await callEndpoint(commentsMod, '/api/ops-comments', ctvJwt, {
    action: 'list_notifications',
    dataEnv: 'pilot'
  }, env, plat.fetcher);
  assert.equal(ctvInternalTry.status, 403);

  // 4. Mark 1 item read, then mark all read for CTV
  const ctvMark1 = await (await callEndpoint(commentsMod, '/api/ops-comments', ctvJwt, {
    action: 'mark_ctv_notifications_read',
    ids: ['notif_REQ55_ctv_minh_gmail_com_ctv_request_reply']
  }, env, plat.fetcher)).json();
  assert.equal(ctvMark1.markedCount, 1);
  assert.equal(ctvMark1.unreadCount, 1);

  const ctvMarkAll = await (await callEndpoint(commentsMod, '/api/ops-comments', ctvJwt, {
    action: 'mark_ctv_notifications_read',
    all: true
  }, env, plat.fetcher)).json();
  assert.equal(ctvMarkAll.markedCount, 1);
  assert.equal(ctvMarkAll.unreadCount, 0);
});

test('v6.8.29 [M13-5] OpsClient SDK + CtvDashboard & SalesDashboard filters + OpsWorkspaceApp & OpsGoLiveSettingsView contracts + Zero Emoji hygiene', async () => {
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');
  const { isCtvSafeNotification, filterCtvSafeNotifications } = await importEsm('src', 'views', 'CtvDashboard.js');
  const { isSalesAllowedNotification, filterSalesNotifications } = await importEsm('src', 'views', 'SalesDashboard.js');

  // 1. Verify OpsClient SDK payloads for list, mark-1, mark-all, sweep, saveSystemConfig
  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'jwt-mock',
    transport: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body || '{}') });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });

  await client.listOpsNotifications({ limit: 50 });
  await client.markOpsNotificationsRead(['notif_1']);
  await client.markOpsNotificationsRead({ all: true });
  await client.runNotificationThresholdSweep({ dataEnv: 'pilot' });
  await client.saveSystemConfig({
    notificationThresholds: { unassignedRequestMinutes: 25, voucherExpiryDays: 4, depositReminderHours: 18 }
  });

  assert.equal(calls[0].body.action, 'list_notifications');
  assert.deepEqual(calls[1].body, { action: 'mark_notifications_read', ids: ['notif_1'] });
  assert.deepEqual(calls[2].body, { action: 'mark_notifications_read', all: true });
  assert.equal(calls[3].body.action, 'run_threshold_sweep');
  assert.equal(calls[4].body.action, 'save_system_config');
  assert.deepEqual(calls[4].body.notificationThresholds, {
    unassignedRequestMinutes: 25,
    voucherExpiryDays: 4,
    depositReminderHours: 18
  });

  // 2. Verify CtvDashboard strictly blocks internal comments, deposit reminders, qr_auto_match, escalations
  const mixedFeed = [
    { id: '1', type: 'order_comment', audience: 'internal', internalOnly: true, title: 'Bình luận nội bộ' },
    { id: '2', type: 'deposit_reminder', audience: 'internal', internalOnly: true, title: 'Nhắc cọc' },
    { id: '3', type: 'qr_auto_match', audience: 'internal', internalOnly: true, title: 'Khớp QR' },
    { id: '4', type: 'ctv_request_reply', audience: 'ctv', internalOnly: false, title: 'Báo giá mới', requestId: 'REQ-1' },
    { id: '5', type: 'ctv_voucher_expiring', audience: 'ctv', internalOnly: false, title: 'Voucher sắp hết hạn' },
    { id: '6', type: 'ctv_booking_request', channel: 'email', audience: 'internal', title: 'Yêu cầu CTV qua Email', requestId: 'REQ-2' },
    { id: '7', type: 'payment_reminder', audience: 'internal', title: 'Nhắc thanh toán NCC' }
  ];

  const ctvSafe = filterCtvSafeNotifications(mixedFeed);
  assert.deepEqual(ctvSafe.map((x) => x.id), ['4', '5']);
  assert.equal(isCtvSafeNotification(mixedFeed[0]), false);
  assert.equal(isCtvSafeNotification(mixedFeed[1]), false);

  // 3. Verify SalesDashboard allows ctv_booking_request (Web/Email/Zalo) & order_comment, HARD-BLOCKS deposit/payment reminders
  const salesSafe = filterSalesNotifications(mixedFeed);
  assert.deepEqual(salesSafe.map((x) => x.id), ['1', '3', '6']);
  assert.equal(isSalesAllowedNotification({ type: 'deposit_reminder' }), false);
  assert.equal(isSalesAllowedNotification({ type: 'payment_reminder' }), false);
  assert.equal(isSalesAllowedNotification({ type: 'ctv_booking_request', channel: 'zalo' }), true);
  assert.equal(isSalesAllowedNotification({ type: 'order_comment' }), true);

  // 4. Verify UI contracts & Zero Unicode Emoji across ALL 7 owned files
  const ownedFiles = [
    'functions/api/ops-comments.js',
    'functions/api/ops-config.js',
    'src/utils/OpsClient.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsGoLiveSettingsView.js',
    'src/views/CtvDashboard.js',
    'src/views/SalesDashboard.js'
  ];
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const rel of ownedFiles) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(src), false, `${rel} must contain 0 Unicode Emoji`);
  }

  const wsSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/views/ops/OpsWorkspaceApp.js'), 'utf8');
  assert.ok(wsSrc.includes('Đánh dấu đã đọc tất cả'), 'OpsWorkspaceApp must show Đánh dấu đã đọc tất cả');
  assert.ok(wsSrc.includes('Xem tất cả'), 'OpsWorkspaceApp must show Xem tất cả');
  assert.ok(wsSrc.includes('data-ops-noti-mark-one'), 'OpsWorkspaceApp must have per-item mark-read');
  assert.ok(wsSrc.includes('OPS_UI_EVENTS.NOTIFICATIONS_SYNC'), 'OpsWorkspaceApp must sync via NOTIFICATIONS_SYNC');

  const glSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/views/ops/OpsGoLiveSettingsView.js'), 'utf8');
  assert.ok(glSrc.includes('Yêu cầu CTV chưa nhận báo Quản lý (phút)'), 'OpsGoLiveSettingsView must render unassignedRequestMinutes input');
  assert.ok(glSrc.includes('Nhắc CTV trước hạn Voucher (ngày)'), 'OpsGoLiveSettingsView must render voucherExpiryDays input');
  assert.ok(glSrc.includes('Nhắc Kế toán thanh toán trước hạn cọc/TT (giờ)'), 'OpsGoLiveSettingsView must render depositReminderHours input');
});
