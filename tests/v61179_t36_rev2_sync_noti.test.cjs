'use strict';

/**
 * Times Travel CTV v6.11.79 (Thẻ 36 Rev 2 — rev2-w1-sync-noti)
 * Comprehensive Isolated Verification Suite (ZERO live writes!):
 *   TC01 (Section I.1): role_dashboard_v696 reconciles stale zero-NET index order TIMESBK4326
 *                       (tr=1,200,000, tp=0, nm=0 -> NET=1,200,000, LN=0, CODE=586887) across all non-tax roles
 *                       (totalNet=32,948,000, remainingPayable=32,948,000, projectedProfit=3,880,000),
 *                       keeps accountant_tax strict 2-collection read, and keeps genuine missing-NET as hasMissingNet=true (0 fake profit).
 *   TC02 (Section I.2a): export_my_orders_monthly (23-col kieu_giang_23 & 14-col sales_14) reconciles TIMESBK4326
 *                        (K=586887, Q=1,200,000, S=1,200,000, T=0; Q1=32,948,000, T1=3,880,000),
 *                        excludes cancelled orders from totals, and keeps genuine missing-NET as 'Chờ NET' / blank.
 *   TC03 (Section I.2b/c): excel_export_data Sheet 1 DonHang, report_2027_seven_groups, & unified_summary_report
 *                          (32,948,000 NET / 6,000 pending disbursement / 0 actualPaid / 3,880,000 projectedProfit).
 *   TC04 (Section V GAP 1 & 4): Email atomic ops_idempotency lock (ctv_email_<eventId>) prevents concurrent/retried duplicates
 *                               (status: 'deduped_already_sent'), unidentified CTV name uses "Yêu cầu mới – CTV gửi yêu cầu"
 *                               consistently with Web Push, and unconfigured push/email return honest skipped statuses.
 *   TC05 (Section V GAP 2): Sales company email resolution prefers verified @timestravel.vn (workEmail/companyEmail/linkedEmails/
 *                           ops_staff_identity_mapping) with clean fallback to klvEmail/loginEmail/email; unassigned routes to Founder queue.
 *   TC06 (Section V GAP 3): ops-email.js inbound NCC reply writes ops_notifications + bumps notif_stamp_live for Sales & Founder
 *                           with ZERO duplicate notification email (Web + Bell ONLY).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REPO_ROOT = path.resolve(__dirname, '..');

function importEsm(...segments) {
  return import(pathToFileURL(path.join(REPO_ROOT, ...segments)).href);
}

const SHARED_RSA = (() => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid_v61179_rev2', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid: 'kid_v61179_rev2' };
})();

function mintJwt({ uid = 'u-founder', email = 'founder@timestravel.vn', role = 'super_admin', isSuperAdmin = false } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravel-rev2',
    aud: 'timestravel-rev2',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    role,
    isSuperAdmin,
    iat: now - 10,
    exp: now + 3600
  })).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  const sig = signer.sign(SHARED_RSA.pem).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravel-rev2',
    FB_PROJECT_ID: 'timestravel-rev2',
    FB_SA_CLIENT_EMAIL: 'sa@timestravel-rev2.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OPS_OAUTH_MASTER_KEY: 'rev2_oauth_master_key_32bytes_ok1234',
    GOOGLE_OAUTH_CLIENT_ID: 'mock-oauth-cid-rev2',
    GOOGLE_OAUTH_CLIENT_SECRET: 'mock-oauth-sec-rev2',
    FCM_WEB_PUSH_VAPID_KEY: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    ...extra
  };
}

function makeReq(url, jwt, body, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
      ...extraHeaders
    },
    body: JSON.stringify(body || {})
  });
}

function encodeFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(encodeFsValue) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = encodeFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map(decodeFsValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, fv] of Object.entries(v.mapValue?.fields || {})) out[k] = decodeFsValue(fv);
    return out;
  }
  return null;
}

function makeMockPlatform({ gmailThreads = {} } = {}) {
  const docs = new Map();
  const gmailThreadsById = new Map(Object.entries(gmailThreads));
  const gmailSent = [];
  const fcmSent = [];
  const readCollections = new Set();
  let txSeq = 1;
  const basePath = 'projects/timestravel-rev2/databases/(default)/documents/';

  const toFsDoc = (relPath, data) => ({
    name: `${basePath}${relPath}`,
    fields: encodeFsValue(data).mapValue.fields,
    updateTime: '2027-01-15T10:00:00Z'
  });

  const parseRel = (fullName) => {
    const idx = String(fullName || '').indexOf('/documents/');
    const raw = idx >= 0 ? String(fullName).slice(idx + '/documents/'.length) : String(fullName || '');
    return raw.split('/').map((seg) => decodeURIComponent(seg)).join('/');
  };

  function matchFieldFilter(data, filter) {
    if (!filter || !filter.field || !filter.field.fieldPath) return true;
    const fp = filter.field.fieldPath;
    const op = String(filter.op || 'EQUAL').toUpperCase();
    const actual = data?.[fp];
    if (op === 'EQUAL') {
      const target = decodeFsValue(filter.value);
      return actual === target;
    }
    if (op === 'IN') {
      const arr = (filter.value?.arrayValue?.values || []).map(decodeFsValue);
      return arr.includes(actual);
    }
    return true;
  }

  async function fetcher(urlInput, init = {}) {
    const u = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-rev2-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (u.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const body = JSON.parse(init.body || '{}');
      const raw = String(body.raw || '');
      const mimeText = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      gmailSent.push({ raw, mimeText });
      return new Response(JSON.stringify({ id: `gmsg_sent_${gmailSent.length}`, threadId: `gthr_sent_${gmailSent.length}` }), { status: 200 });
    }
    const threadMatch = /gmail\.googleapis\.com\/gmail\/v1\/users\/me\/threads\/([^?]+)/.exec(u);
    if (threadMatch) {
      const tid = decodeURIComponent(threadMatch[1]);
      return new Response(JSON.stringify(gmailThreadsById.get(tid) || { id: tid, messages: [] }), { status: 200 });
    }
    if (u.includes('fcm.googleapis.com/v1/projects/')) {
      const body = JSON.parse(init.body || '{}');
      fcmSent.push(body);
      return new Response(JSON.stringify({ name: `projects/timestravel-rev2/messages/fcm_${fcmSent.length}` }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (u.endsWith(':rollback')) return new Response('{}', { status: 200 });
    if (u.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const rows = (payload.documents || []).map((dn) => {
        const rel = parseRel(dn);
        const col = rel.split('/')[0];
        if (col) readCollections.add(col);
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
        return { missing: dn };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (u.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.delete) {
          docs.delete(parseRel(w.delete));
        } else if (w.update?.name) {
          const rel = parseRel(w.update.name);
          const parsed = decodeFsValue({ mapValue: { fields: w.update.fields || {} } }) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            docs.set(rel, { ...docs.get(rel), ...parsed });
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(
        JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-15T10:00:00Z' })) }),
        { status: 200 }
      );
    }
    if (u.endsWith(':runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const sq = payload.structuredQuery || {};
      const col = sq.from?.[0]?.collectionId || '';
      if (col) readCollections.add(col);
      const ff = sq.where?.fieldFilter || null;
      const limit = Math.max(1, Number(sq.limit) || 500);
      const out = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(`${col}/`)) continue;
        if (k.slice(col.length + 1).includes('/')) continue;
        if (ff && !matchFieldFilter(v, ff)) continue;
        out.push({ document: toFsDoc(k, v) });
        if (out.length >= limit) break;
      }
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (u.includes('/documents/')) {
      const cleanUrl = u.split('?')[0];
      const rel = parseRel(cleanUrl);
      const col = rel.split('/')[0];
      if (method === 'GET') {
        if (col) readCollections.add(col);
        if (!rel.includes('/')) {
          const documents = [];
          for (const [k, v] of docs.entries()) {
            if (k.startsWith(`${rel}/`) && !k.slice(rel.length + 1).includes('/')) {
              documents.push(toFsDoc(k, v));
            }
          }
          return new Response(JSON.stringify({ documents }), { status: 200 });
        }
        if (docs.has(rel)) return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      }
      if (method === 'PATCH') {
        const bodyObj = JSON.parse(init.body || '{}');
        const parsed = decodeFsValue({ mapValue: { fields: bodyObj.fields || {} } }) || {};
        const prev = docs.get(rel) || {};
        docs.set(rel, { ...prev, ...parsed });
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'DELETE') {
        docs.delete(rel);
        return new Response('{}', { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED_URL_${u}` }), { status: 404 });
  }

  return {
    docs,
    gmailThreadsById,
    gmailSent,
    fcmSent,
    readCollections,
    resetReads: () => readCollections.clear(),
    fetcher,
    setDoc: (rel, data) => docs.set(rel, structuredClone(data)),
    getDoc: (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null),
    listCol: (col) => {
      const arr = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')) {
          arr.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
        }
      }
      return arr;
    }
  };
}

function seedRolesAndConfig(plat) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'live',
    gmailSendMode: 'live',
    financeLiveConfig: { commissionRuleConfigured: true, salesCommissionRatePct: 25, companyRetainPct: 75 }
  });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Times Travel',
    staffId: 'NV001',
    role: 'super_admin',
    staffRole: 'super_admin',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true,
    isSuperAdmin: true
  });
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Nguyễn Thị Lan Anh',
    staffId: 'NV005',
    role: 'accountant_general',
    staffRole: 'accountant_general',
    accountingSubrole: 'accountant_general',
    isAccountant: true,
    isGeneralAccountant: true,
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true
  });
  plat.setDoc('portal_admins/nv006@timestravel.vn', {
    email: 'nv006@timestravel.vn',
    name: 'Kế toán Thuế',
    staffId: 'NV006',
    role: 'accountant_tax',
    staffRole: 'accountant_tax',
    accountingSubrole: 'accountant_tax',
    isAccountant: true,
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true
  });
  plat.setDoc('portal_admins/agm.timestravel@gmail.com', {
    email: 'agm.timestravel@gmail.com',
    name: 'Kế toán Thanh toán',
    staffId: 'NV007',
    role: 'accountant_payment',
    staffRole: 'accountant_payment',
    accountingSubrole: 'accountant_payment',
    isAccountant: true,
    isPaymentAccountant: true,
    branch: 'Trụ sở',
    branchCode: 'HQ',
    active: true
  });
  plat.setDoc('portal_admins/sales12@timestravel.vn', {
    email: 'sales12@timestravel.vn',
    name: 'Nguyễn Thị Lệ Trinh',
    staffId: 'NV014',
    role: 'sales',
    staffRole: 'sales',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    active: true
  });
  plat.setDoc('ops_staff_profiles/NV014', {
    staffId: 'NV014',
    uid: 'u-sales12',
    fullName: 'Nguyễn Thị Lệ Trinh',
    email: 'sales12@timestravel.vn',
    workEmail: 'sales12@timestravel.vn',
    role: 'sales',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    status: 'active'
  });
}

function seedRev2SyncOrdersDataset(plat, { includeMissingNetOrder = false } = {}) {
  // Healthy active order: Receivable = 35,628,000, NET = 31,748,000, Profit = 3,880,000, ActualPaid = 0
  plat.setDoc('ops_orders/TIMESBK4301', {
    orderCode: 'TIMESBK4301',
    dataEnv: 'live',
    status: 'confirmed',
    bookedDate: '2027-01-10',
    checkIn: '2027-01-20',
    checkOut: '2027-01-22',
    guestRepName: 'Khách Chuẩn 4301',
    guestPhone: '0901112233',
    salesEmail: 'sales12@timestravel.vn',
    salesName: 'Nguyễn Thị Lệ Trinh',
    salesStaffId: 'NV014',
    branchCode: 'VPĐN',
    primaryServiceName: 'Furama Resort Đà Nẵng',
    primarySupplierCodeRef: 'FRM-4301',
    totalRooms: 2,
    totalReceivable: 35628000,
    actualReceived: 35628000,
    remainingReceivable: 0,
    totalNet: 31748000,
    totalPayable: 31748000,
    actualPaid: 0,
    remainingPayable: 31748000,
    orderProfit: 3880000,
    hasCompleteNet: true,
    netMissingCount: 0,
    itemCount: 1,
    itemIds: ['TIMESBK4301_i1']
  });
  plat.setDoc('ops_order_items/TIMESBK4301_i1', {
    itemId: 'TIMESBK4301_i1',
    orderCode: 'TIMESBK4301',
    serviceType: 'hotel',
    supplierCode: 'KS_FURAMA_DN',
    supplierName: 'Furama Resort Đà Nẵng',
    supplierCodeRef: 'FRM-4301',
    checkIn: '2027-01-20',
    checkOut: '2027-01-22',
    roomsCount: 2,
    nights: 2,
    netAmount: 31748000,
    itemStatus: 'confirmed'
  });

  // Stale TIMESBK4326: header & index still have tp=0 / totalNet=0 / remainingPayable=0 / orderProfit=1,200,000 / primarySupplierCodeRef=''
  // while canonical ops_order_items/TIMESBK4326_i1 has netAmount=1,200,000 & supplierCodeRef='586887' (true LN = 0)!
  plat.setDoc('ops_orders/TIMESBK4326', {
    orderCode: 'TIMESBK4326',
    dataEnv: 'live',
    status: 'confirmed',
    bookedDate: '2027-01-12',
    checkIn: '2027-01-25',
    checkOut: '2027-01-26',
    guestRepName: 'Khách Stale 4326',
    guestPhone: '0904326432',
    salesEmail: 'sales12@timestravel.vn',
    salesName: 'Nguyễn Thị Lệ Trinh',
    salesStaffId: 'NV014',
    branchCode: 'VPĐN',
    primaryServiceName: 'KOI Resort & Residence Đà Nẵng',
    primarySupplierCodeRef: '',
    totalRooms: 1,
    totalReceivable: 1200000,
    actualReceived: 1200000,
    remainingReceivable: 0,
    totalNet: 0,
    totalPayable: 0,
    actualPaid: 0,
    remainingPayable: 0,
    orderProfit: 1200000,
    hasCompleteNet: true,
    netMissingCount: 0,
    itemCount: 1,
    itemIds: ['TIMESBK4326_i1']
  });
  plat.setDoc('ops_order_items/TIMESBK4326_i1', {
    itemId: 'TIMESBK4326_i1',
    orderCode: 'TIMESBK4326',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI Resort & Residence Đà Nẵng',
    supplierCodeRef: '586887',
    checkIn: '2027-01-25',
    checkOut: '2027-01-26',
    roomsCount: 1,
    nights: 1,
    netAmount: 1200000,
    itemStatus: 'confirmed'
  });

  // Cancelled order (must be excluded from all totals!)
  plat.setDoc('ops_orders/TIMESBK4390', {
    orderCode: 'TIMESBK4390',
    dataEnv: 'live',
    status: 'cancelled',
    isCancelled: true,
    bookedDate: '2027-01-13',
    checkIn: '2027-01-28',
    checkOut: '2027-01-29',
    guestRepName: 'Khách Đã Hủy',
    salesEmail: 'sales12@timestravel.vn',
    salesName: 'Nguyễn Thị Lệ Trinh',
    salesStaffId: 'NV014',
    branchCode: 'VPĐN',
    primaryServiceName: 'Bliss Hội An',
    totalReceivable: 5000000,
    actualReceived: 0,
    totalNet: 4000000,
    totalPayable: 4000000,
    actualPaid: 0,
    orderProfit: 1000000,
    netMissingCount: 0,
    itemCount: 1,
    itemIds: ['TIMESBK4390_i1']
  });
  plat.setDoc('ops_order_items/TIMESBK4390_i1', {
    itemId: 'TIMESBK4390_i1',
    orderCode: 'TIMESBK4390',
    serviceType: 'hotel',
    supplierName: 'Bliss Hội An',
    netAmount: 4000000,
    itemStatus: 'cancelled'
  });

  const indexEntries = {
    TIMESBK4301: JSON.stringify({
      c: 'TIMESBK4301',
      st: 'confirmed',
      bd: '270110',
      ci: '270120',
      co: '270122',
      g: 'Khách Chuẩn 4301',
      s: 'sales12@timestravel.vn',
      sn: 'Nguyễn Thị Lệ Trinh',
      sid: 'NV014',
      bc: 'VPĐN',
      svc: 'Furama Resort Đà Nẵng',
      cd: 'FRM-4301',
      ic: 1,
      rm: 2,
      tr: 35628000,
      ar: 35628000,
      tp: 31748000,
      ap: 0,
      nm: 0
    }),
    TIMESBK4326: JSON.stringify({
      c: 'TIMESBK4326',
      st: 'confirmed',
      bd: '270112',
      ci: '270125',
      co: '270126',
      g: 'Khách Stale 4326',
      s: 'sales12@timestravel.vn',
      sn: 'Nguyễn Thị Lệ Trinh',
      sid: 'NV014',
      bc: 'VPĐN',
      svc: 'KOI Resort & Residence Đà Nẵng',
      cd: '',
      ic: 1,
      rm: 1,
      tr: 1200000,
      ar: 1200000,
      tp: 0,
      ap: 0,
      nm: 0
    }),
    TIMESBK4390: JSON.stringify({
      c: 'TIMESBK4390',
      st: 'cancelled',
      bd: '270113',
      ci: '270128',
      co: '270129',
      g: 'Khách Đã Hủy',
      s: 'sales12@timestravel.vn',
      sn: 'Nguyễn Thị Lệ Trinh',
      sid: 'NV014',
      bc: 'VPĐN',
      svc: 'Bliss Hội An',
      ic: 1,
      tr: 5000000,
      ar: 0,
      tp: 4000000,
      ap: 0,
      nm: 0
    })
  };

  if (includeMissingNetOrder) {
    plat.setDoc('ops_orders/TIMESBK4395', {
      orderCode: 'TIMESBK4395',
      dataEnv: 'live',
      status: 'waiting_supplier',
      bookedDate: '2027-01-14',
      checkIn: '2027-01-29',
      checkOut: '2027-01-30',
      guestRepName: 'Khách Thiếu NET',
      salesEmail: 'sales12@timestravel.vn',
      salesName: 'Nguyễn Thị Lệ Trinh',
      salesStaffId: 'NV014',
      branchCode: 'VPĐN',
      primaryServiceName: 'Garrya Mù Cang Chải',
      totalReceivable: 2000000,
      actualReceived: 0,
      totalNet: 0,
      totalPayable: 0,
      actualPaid: 0,
      netMissingCount: 0,
      itemCount: 1,
      itemIds: ['TIMESBK4395_i1']
    });
    plat.setDoc('ops_order_items/TIMESBK4395_i1', {
      itemId: 'TIMESBK4395_i1',
      orderCode: 'TIMESBK4395',
      serviceType: 'hotel',
      supplierName: 'Garrya Mù Cang Chải',
      unitNet: null,
      netStatus: 'missing',
      itemStatus: 'waiting_supplier'
    });
    indexEntries.TIMESBK4395 = JSON.stringify({
      c: 'TIMESBK4395',
      st: 'waiting_supplier',
      bd: '270114',
      ci: '270129',
      co: '270130',
      g: 'Khách Thiếu NET',
      s: 'sales12@timestravel.vn',
      sn: 'Nguyễn Thị Lệ Trinh',
      sid: 'NV014',
      bc: 'VPĐN',
      svc: 'Garrya Mù Cang Chải',
      ic: 1,
      tr: 2000000,
      ar: 0,
      tp: 0,
      ap: 0,
      nm: 0
    });
  }

  plat.setDoc('ops_order_index/live_manifest', {
    dataEnv: 'live',
    monthParts: { '202701': { totalParts: 1, activePart: 1 } }
  });
  plat.setDoc('ops_order_index/live_m_202701_p1', {
    dataEnv: 'live',
    entries: indexEntries
  });
}

// ============================================================================
// TC01 (Section I.1): Dashboard role_dashboard_v696 reconciles TIMESBK4326
// ============================================================================
test('TC01 (Section I.1): role_dashboard_v696 reconciles TIMESBK4326 (totalNet=32,948,000, remainingPayable=32,948,000, projectedProfit=3,880,000) & preserves missing-NET guard + tax 2-collection limit', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform();
  seedRolesAndConfig(plat);
  seedRev2SyncOrdersDataset(plat, { includeMissingNetOrder: false });

  const env = makeEnv();
  const nowMs = Date.parse('2027-01-15T10:00:00Z');
  const tokFounder = mintJwt({ uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const tokKtth = mintJwt({ uid: 'u-nv005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general' });
  const tokKttt = mintJwt({ uid: 'u-nv007', email: 'agm.timestravel@gmail.com', role: 'accountant_payment' });
  const tokSales = mintJwt({ uid: 'u-sales12', email: 'sales12@timestravel.vn', role: 'sales' });
  const tokTax = mintJwt({ uid: 'u-nv006', email: 'nv006@timestravel.vn', role: 'accountant_tax' });

  // 1) Founder Dashboard
  const fdRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokFounder, {
      action: 'role_dashboard_v696',
      dataEnv: 'live',
      ym: '2027-01',
      period: 'this_month',
      nowMs
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(fdRes.status, 200);
  const fd = await fdRes.json();
  assert.equal(fd.financialSummary.totalNet, 32948000, 'Founder totalNet MUST reconcile 31,748,000 -> 32,948,000');
  assert.equal(fd.financialSummary.remainingPayable, 32948000, 'Founder remainingPayable MUST reconcile 31,748,000 -> 32,948,000');
  assert.equal(fd.profitSummary.projectedProfit, 3880000, 'Founder projectedProfit MUST equal 3,880,000 (TIMESBK4326 LN=0)');
  assert.equal(fd.financialSummary.missingNetOrdersCount, 0);

  // 2) General Accountant Dashboard (NV005)
  const ktthRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokKtth, {
      action: 'role_dashboard_v696',
      dataEnv: 'live',
      ym: '2027-01',
      period: 'this_month',
      nowMs
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(ktthRes.status, 200);
  const ktth = await ktthRes.json();
  assert.equal(ktth.financialOverview.remainingPayable, 32948000, 'NV005 remainingPayable MUST equal 32,948,000');
  assert.equal(ktth.debts.supplierPayable, 32948000, 'NV005 supplierPayable MUST equal 32,948,000');
  assert.equal(ktth.financialOverview.projectedProfit, 3880000, 'NV005 projectedProfit MUST equal 3,880,000');

  // 3) Payment Accountant Dashboard (NV007)
  const ktttRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokKttt, {
      action: 'role_dashboard_v696',
      dataEnv: 'live',
      ym: '2027-01',
      period: 'this_month',
      nowMs
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(ktttRes.status, 200);
  const kttt = await ktttRes.json();
  assert.equal(kttt.supplierPayments.remainingPayable, 32948000, 'NV007 supplierPayments.remainingPayable MUST equal 32,948,000');

  // 4) Sales Dashboard (NV014)
  const slRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokSales, {
      action: 'role_dashboard_v696',
      dataEnv: 'live',
      ym: '2027-01',
      period: 'this_month',
      nowMs
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(slRes.status, 200);
  const sl = await slRes.json();
  assert.equal(sl.selfResults.projectedProfit, 3880000, 'Sales projectedProfit MUST NOT include fake 1.2M profit from TIMESBK4326');
  assert.equal(sl.actionQueue.missingNetOrders, 0);

  // 5) Tax Accountant Dashboard (NV006): STRICT 2-collection read (0 ops_order_items read!)
  plat.resetReads();
  const taxRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokTax, {
      action: 'role_dashboard_v696',
      dataEnv: 'live',
      ym: '2027-01',
      period: 'this_month',
      nowMs
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(taxRes.status, 200);
  assert.equal(plat.readCollections.has('ops_order_items'), false, 'Tax accountant MUST NOT read ops_order_items');

  // 6) Genuine missing-NET order (TIMESBK4395) keeps hasMissingNet=true & 0 fake profit!
  seedRev2SyncOrdersDataset(plat, { includeMissingNetOrder: true });
  const fdMissingRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokFounder, {
      action: 'role_dashboard_v696',
      dataEnv: 'live',
      ym: '2027-01',
      period: 'this_month',
      nowMs
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(fdMissingRes.status, 200);
  const fdMissing = await fdMissingRes.json();
  assert.equal(fdMissing.financialSummary.totalNet, 32948000, 'Missing-NET order must NOT turn into fake NET');
  assert.equal(fdMissing.profitSummary.projectedProfit, 3880000, 'Missing-NET order must NOT fabricate 2M profit');
  assert.equal(fdMissing.financialSummary.missingNetOrdersCount, 1, 'Missing-NET order counted cleanly as missingNetOrdersCount=1');
});

// ============================================================================
// TC02 (Section I.2a): 23-col & 14-col Excel (export_my_orders_monthly)
// ============================================================================
test('TC02 (Section I.2a): export_my_orders_monthly 23-col & 14-col reconcile TIMESBK4326 (K=586887, Q=1.2M, S=1.2M, T=0; Q1=32.948M, T1=3.88M), exclude cancelled orders & flag genuine missing NET', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform();
  seedRolesAndConfig(plat);
  seedRev2SyncOrdersDataset(plat, { includeMissingNetOrder: true });

  const env = makeEnv();
  const tokFounder = mintJwt({ uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const tokSales = mintJwt({ uid: 'u-sales12', email: 'sales12@timestravel.vn', role: 'sales' });

  // 1) 23-col Excel (kieu_giang_23) as Founder (canSeeActualPaid = true)
  const res23 = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokFounder, {
      action: 'export_my_orders_monthly',
      mode: 'xlsx_data',
      format: 'kieu_giang_23',
      dataEnv: 'live',
      ym: '2027-01'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res23.status, 200);
  const body23 = await res23.json();
  assert.equal(body23.ok, true);
  assert.equal(body23.spec.columnCount, 23, 'ALL 23 columns must be preserved');

  const row4326 = body23.spec.rows.find((r) => r.orderCode === 'TIMESBK4326');
  assert.ok(row4326, 'TIMESBK4326 present in 23-col Excel');
  assert.equal(row4326.supplierCodeRef, '586887', 'Col K (CODE NCC) MUST equal 586887');
  assert.equal(row4326.totalNet, 1200000, 'Col Q (Giá NET) MUST equal 1,200,000');
  assert.equal(row4326.remainingPayable, 1200000, 'Col S (Còn phải trả NCC) MUST equal 1,200,000');
  assert.equal(row4326.orderProfit, 0, 'Col T (Lợi nhuận) MUST equal 0');

  const rowCancelled = body23.spec.rows.find((r) => r.orderCode === 'TIMESBK4390');
  assert.ok(rowCancelled, 'Cancelled order listed with [ĐÃ HỦY] tag');
  assert.match(rowCancelled.note, /\[ĐÃ HỦY\]/);

  const rowMissingNet = body23.spec.rows.find((r) => r.orderCode === 'TIMESBK4395');
  assert.ok(rowMissingNet, 'Missing-NET order present in 23-col Excel');
  assert.strictEqual(rowMissingNet.totalNet, '', 'Missing-NET order Col Q must stay blank (not 0)');
  assert.strictEqual(rowMissingNet.orderProfit, '', 'Missing-NET order Col T must stay blank (0 fake profit)');

  assert.equal(body23.spec.summaryTopRow.totalNet.value, 32948000, 'Q1 totalNet MUST equal 32,948,000 (excluding cancelled)');
  assert.equal(body23.spec.summaryTopRow.remainingPayable.value, 32948000, 'S1 remainingPayable MUST equal 32,948,000');
  assert.equal(body23.spec.summaryTopRow.orderProfit.value, 3880000, 'T1 orderProfit MUST equal 3,880,000 (excluding cancelled & missing NET)');
  assert.equal(body23.spec.totals.totalNet, 32948000);
  assert.equal(body23.spec.totals.orderProfit, 3880000);
  assert.equal(body23.spec.missingNetOrdersCount, 1);

  // 2) 14-col Excel (sales_14) as Sales
  const res14 = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokSales, {
      action: 'export_my_orders_monthly',
      mode: 'xlsx_data',
      format: 'sales_14',
      dataEnv: 'live',
      ym: '2027-01'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res14.status, 200);
  const body14 = await res14.json();
  assert.equal(body14.ok, true);
  assert.equal(body14.spec.columnCount, 14);

  const sRow4326 = body14.spec.rows.find((r) => r.orderCode === 'TIMESBK4326');
  assert.ok(sRow4326);
  assert.equal(sRow4326.supplierCodeRef, '586887');
  assert.equal(sRow4326.totalPayableVnd, 1200000);
  assert.equal(sRow4326.profitVnd, 0);

  const sRowMissing = body14.spec.rows.find((r) => r.orderCode === 'TIMESBK4395');
  assert.equal(sRowMissing.totalPayableVnd, 'Chờ NET');
  assert.equal(sRowMissing.profitVnd, 'Chờ NET');
  assert.equal(sRowMissing.estimatedCommissionDisplay, 'Chờ NET');

  assert.equal(body14.spec.totals.totalPayableVnd, 32948000, '14-col totals.totalPayableVnd MUST equal 32,948,000');
  assert.equal(body14.spec.totals.profitVnd, 3880000, '14-col totals.profitVnd MUST equal 3,880,000');
});

// ============================================================================
// TC03 (Section I.2b/c): excel_export_data, report_2027_seven_groups & unified_summary_report
// ============================================================================
test('TC03 (Section I.2b/c): excel_export_data Sheet 1, report_2027_seven_groups & unified_summary_report reconcile TIMESBK4326 & separate pending disbursement 6,000d', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform();
  seedRolesAndConfig(plat);
  seedRev2SyncOrdersDataset(plat, { includeMissingNetOrder: false });

  // Pending disbursement PC0001..03 totaling 6,000d (chờ chuyển, actualPaid = 0)
  for (const [id, amt, cat] of [
    ['PC0001', 2000, 'OPEX_OFFICE'],
    ['PC0002', 2000, 'OPEX_MARKETING'],
    ['PC0003', 2000, 'OPEX_OTHER']
  ]) {
    plat.setDoc(`ops_vouchers_cash/${id}`, {
      voucherId: id,
      voucherNo: id,
      dataEnv: 'live',
      voucherType: 'payment',
      voucherScope: 'operating_expense',
      businessCategory: cat,
      branchCode: 'HQ',
      voucherDate: '2027-01-15',
      amount: amt,
      status: 'pending_transfer',
      workflowStatus: 'pending_transfer',
      waitingBankStatement: true,
      isReconciled: false,
      reconcileStatus: 'pending',
      isPaid: false,
      paymentStatus: 'unpaid',
      isVerified: false,
      accountGroup: 'COMPANY_BANK'
    });
  }

  const env = makeEnv();
  const tokFounder = mintJwt({ uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });

  // 1) excel_export_data Sheet 1 DonHang
  const excelRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokFounder, {
      action: 'excel_export_data',
      dataEnv: 'live',
      periodType: 'month',
      year: 2027,
      month: 1
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(excelRes.status, 200);
  const excelBody = await excelRes.json();
  const sheet1 = excelBody.sheets.find((s) => s.key === 'orders' || s.name === 'DonHang') || excelBody.sheets[0];
  const exRow4326 = sheet1.rows.find((r) => r.orderCode === 'TIMESBK4326');
  assert.ok(exRow4326, 'TIMESBK4326 present in excel_export_data Sheet 1');
  assert.equal(exRow4326.primarySupplierCodeRef, '586887');
  assert.equal(exRow4326.totalNet, 1200000);
  assert.equal(exRow4326.totalPayable, 1200000);
  assert.equal(exRow4326.orderProfit, 0);
  assert.equal(exRow4326.netMissingCount, 0);

  // 2) report_2027_seven_groups
  const rep2027Res = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokFounder, {
      action: 'report_2027_seven_groups',
      dataEnv: 'live',
      periodType: 'month',
      year: 2027,
      month: 1
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rep2027Res.status, 200);
  const rep2027 = await rep2027Res.json();
  const gpGroup = rep2027.groups.find((g) => g.id === 'REVENUE_AND_GROSS_PROFIT');
  assert.equal(gpGroup.actual.TOTAL, 3880000, 'report_2027_seven_groups gross profit MUST reconcile TIMESBK4326 -> 3,880,000');

  // 3) unified_summary_report keeps booking NET (32,948,000), pendingDisbursement (6,000) & actualPaid (0) cleanly separated
  const uniRes = await reportsMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', tokFounder, {
      action: 'unified_summary_report',
      dataEnv: 'live',
      periodType: 'month',
      periodKey: '2027-01',
      office: 'ALL',
      mode: 'compare'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(uniRes.status, 200);
  const uni = await uniRes.json();
  const g2 = uni.groups.find((g) => g.id === 'GROUP_II_COSTS');
  assert.equal(uni.pendingDisbursementVnd, 6000, 'Pending disbursement PC0001-03 MUST be disclosed separately as 6,000d');
  assert.equal(uni.pendingDisbursement.deductedFromProfit, false);
  assert.equal(uni.kpi.projected.costProjectedVnd - uni.pendingDisbursementVnd, 32948000, 'Booking NET portion MUST equal 32,948,000d');
  assert.equal(g2.projected.TOTAL, 32954000, 'GROUP_II_COSTS projected = 32,948,000 booking NET + 6,000 pending disbursement');
  assert.equal(uni.kpi.actual.paidVnd, 0, 'Actual paid MUST remain 0d for unreconciled pending disbursement');
  assert.equal(uni.kpi.projected.companyNetProfitLossVnd, 3880000);
});

// ============================================================================
// TC04 (Section V GAP 1 & 4): Email Dedup by eventId + Unidentified CTV Fallback + Honest Skipped Status
// ============================================================================
test('TC04 (Section V GAP 1 & 4): Email atomic ops_idempotency dedup (concurrent & retry), unidentified CTV uses "Yêu cầu mới – CTV gửi yêu cầu", honest skipped status', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const bridge = await importEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const env = makeEnv();
  const encTokens = await gmailAdapter.encryptSecretPayload({ refreshToken: 'mock-rt-rev2' }, env);
  const plat = makeMockPlatform();
  plat.setDoc('ops_mail_credentials/booking@timestravel.vn', {
    companyEmail: 'booking@timestravel.vn',
    mailboxScope: 'shared_desk',
    active: true,
    verified: true,
    encryptedTokens: encTokens
  });
  plat.setDoc('ops_push_devices/dev_sales12', {
    token: 'fcm_tok_sales12_rev2',
    uid: 'u-sales12',
    email: 'sales12@timestravel.vn',
    staffId: 'NV014',
    active: true
  });

  const payload = {
    dataEnv: 'live',
    config: { activeDataEnv: 'live', killSwitchRealEmailSend: false },
    eventKind: 'created',
    eventId: 'evt_rev2_dedup_001',
    requestId: 'req_rev2_001',
    shortCode: 'GIA0901',
    sourceType: 'ctv',
    actorName: '',
    ctvName: '',
    serviceTitle: 'KOI Resort & Residence Đà Nẵng',
    summaryText: 'Xin giá 2 phòng Deluxe',
    recipient: { uid: 'u-sales12', email: 'sales12@timestravel.vn', staffId: 'NV014' }
  };

  // 1) Concurrent calls with SAME eventId -> strictly 1 email sent, second returns deduped_already_sent!
  const [r1, r2] = await Promise.all([
    bridge.dispatchCtvRequest3ChannelNotification(env, 'sa-tok', payload, { fetcher: plat.fetcher }),
    bridge.dispatchCtvRequest3ChannelNotification(env, 'sa-tok', payload, { fetcher: plat.fetcher })
  ]);
  const statuses = [r1.deliveryLog.email.status, r2.deliveryLog.email.status].sort();
  assert.deepEqual(statuses, ['deduped_already_sent', 'sent'], 'Concurrent dispatch MUST send once and dedup the second');
  assert.equal(plat.gmailSent.length, 1, 'Exactly 1 Gmail send for concurrent calls');

  // Verify ops_idempotency/ctv_email_evt_rev2_dedup_001 persisted with status='sent'
  const idemDoc = plat.getDoc('ops_idempotency/ctv_email_evt_rev2_dedup_001');
  assert.ok(idemDoc, 'ops_idempotency/ctv_email_<eventId> lock doc MUST exist');
  assert.equal(idemDoc.status, 'sent');

  // 2) Sequential retry with SAME eventId -> deduped_already_sent, still 1 total email!
  const r3 = await bridge.dispatchCtvRequest3ChannelNotification(env, 'sa-tok', payload, { fetcher: plat.fetcher });
  assert.equal(r3.deliveryLog.email.status, 'deduped_already_sent');
  assert.equal(r3.deliveryLog.email.sent, false);
  assert.equal(plat.gmailSent.length, 1, 'Retry with same eventId MUST NOT send duplicate email');

  // 3) GAP 4: Unidentified CTV name uses "Yêu cầu mới – CTV gửi yêu cầu" in Email subject & heading consistently with Web Push!
  const sentEmailLog = r1.deliveryLog.email.sent ? r1.deliveryLog.email : r2.deliveryLog.email;
  assert.equal(
    sentEmailLog.subject,
    'Yêu cầu mới – CTV gửi yêu cầu | [GIA0901]',
    'Email subject MUST match Web Push fallback "Yêu cầu mới – CTV gửi yêu cầu"'
  );
  assert.equal(plat.fcmSent[0].message.data.title, 'Yêu cầu mới – CTV gửi yêu cầu');
  // Decode HTML part from MIME to confirm heading consistency
  const b64Blocks = plat.gmailSent[0].mimeText.match(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/g) || [];
  const decodedBodies = b64Blocks.map((blk) => {
    const b64 = blk.split('\r\n\r\n')[1].replace(/\s+/g, '');
    return Buffer.from(b64, 'base64').toString('utf8');
  }).join('\n');
  assert.ok(
    decodedBodies.includes('Yêu cầu mới – CTV gửi yêu cầu'),
    'Email heading/body MUST contain "Yêu cầu mới – CTV gửi yêu cầu"'
  );

  // 4) Unconfigured Email & Push return honest skipped statuses (NEVER fake "sent"!)
  const platEmpty = makeMockPlatform();
  const envNoPush = makeEnv({ FCM_WEB_PUSH_VAPID_KEY: '' });
  const rUnconf = await bridge.dispatchCtvRequest3ChannelNotification(
    envNoPush,
    'sa-tok',
    {
      ...payload,
      eventId: 'evt_rev2_unconf_002',
      requestId: 'req_rev2_002',
      shortCode: 'GIA0902'
    },
    { fetcher: platEmpty.fetcher }
  );
  assert.equal(rUnconf.deliveryLog.email.sent, false);
  assert.equal(rUnconf.deliveryLog.email.status, 'skipped_no_mailbox');
  assert.equal(rUnconf.deliveryLog.webPush.skipped, true);
  assert.equal(rUnconf.deliveryLog.webPush.status, 'PUSH_NOT_CONFIGURED');
  assert.equal(rUnconf.deliveryLog.webPush.sentCount, 0);
});

// ============================================================================
// TC05 (Section V GAP 2): Company Email (@timestravel.vn) Priority + Fallback + Unassigned Founder Queue
// ============================================================================
test('TC05 (Section V GAP 2): Sales email prefers verified @timestravel.vn (workEmail/linkedEmails/identity_mapping), falls back cleanly to klvEmail/gmail, and unassigned routes to Founder queue', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fcm = await importEsm('functions', '_lib', 'fcmEdgePush.js');
  const submitMod = await importEsm('functions', 'api', 'submit-ticket.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const env = makeEnv();
  const encTokens = await gmailAdapter.encryptSecretPayload({ refreshToken: 'mock-rt-gap2' }, env);
  const plat = makeMockPlatform();
  seedRolesAndConfig(plat);
  plat.setDoc('ops_mail_credentials/booking@timestravel.vn', {
    companyEmail: 'booking@timestravel.vn',
    mailboxScope: 'shared_desk',
    active: true,
    verified: true,
    encryptedTokens: encTokens
  });

  // Case A: workEmail @timestravel.vn preferred over personal klvEmail/loginEmail
  plat.setDoc('ops_staff_profiles/NV015', {
    staffId: 'NV015',
    uid: 'u-nv015',
    fullName: 'Sales 15',
    klvEmail: 'sales15.personal@gmail.com',
    loginEmail: 'sales15.personal@gmail.com',
    workEmail: 'sales15@timestravel.vn',
    role: 'sales',
    branchCode: 'VPĐN',
    status: 'active'
  });

  // Case B: @timestravel.vn inside linkedEmails
  plat.setDoc('ops_staff_profiles/NV016', {
    staffId: 'NV016',
    uid: 'u-nv016',
    fullName: 'Sales 16',
    email: 'sales16.personal@gmail.com',
    linkedEmails: ['sales16.personal@gmail.com', 'sales16@timestravel.vn'],
    role: 'sales',
    branchCode: 'VPĐN',
    status: 'active'
  });

  // Case C: @timestravel.vn only inside ops_staff_identity_mapping/{NV017}
  plat.setDoc('ops_staff_profiles/NV017', {
    staffId: 'NV017',
    uid: 'u-nv017',
    fullName: 'Sales 17',
    klvEmail: 'sales17.personal@gmail.com',
    role: 'sales',
    branchCode: 'VPHN',
    status: 'active'
  });
  plat.setDoc('ops_staff_identity_mapping/NV017', {
    staffId: 'NV017',
    email: 'sales17@timestravel.vn',
    emailVerified: true,
    status: 'ACTIVE_VERIFIED'
  });

  // Case D: No @timestravel.vn anywhere -> falls back cleanly to klvEmail
  plat.setDoc('ops_staff_profiles/NV018', {
    staffId: 'NV018',
    uid: 'u-nv018',
    fullName: 'Sales 18',
    klvEmail: 'sales18.only@gmail.com',
    role: 'sales',
    branchCode: 'VPHN',
    status: 'active'
  });

  const r15 = await fcm.resolveSalesOwnerIdentity(env, 'sa-tok', { ownerUid: 'u-nv015', ownerEmail: 'sales15.personal@gmail.com', ownerStaffId: 'NV015' }, plat.fetcher);
  assert.equal(r15.ownerEmail, 'sales15@timestravel.vn', 'workEmail @timestravel.vn MUST win over personal klvEmail');

  const r16 = await fcm.resolveSalesOwnerIdentity(env, 'sa-tok', { ownerStaffId: 'NV016' }, plat.fetcher);
  assert.equal(r16.ownerEmail, 'sales16@timestravel.vn', 'linkedEmails @timestravel.vn MUST win over personal email');

  const r17 = await fcm.resolveSalesOwnerIdentity(env, 'sa-tok', { ownerStaffId: 'NV017' }, plat.fetcher);
  assert.equal(r17.ownerEmail, 'sales17@timestravel.vn', 'ops_staff_identity_mapping verified @timestravel.vn MUST win over personal klvEmail');

  const r18 = await fcm.resolveSalesOwnerIdentity(env, 'sa-tok', { ownerStaffId: 'NV018' }, plat.fetcher);
  assert.equal(r18.ownerEmail, 'sales18.only@gmail.com', 'Falls back cleanly to klvEmail when no @timestravel.vn exists');

  // End-to-end submit-ticket with referral staffId NV017 (profile has gmail, identity_mapping has sales17@timestravel.vn)
  const subAssigned = await submitMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/submit-ticket', '', {
      entryPoint: 'inquiry',
      intent: 'ROOM_INQUIRY',
      channel: 'web',
      referralStaffCode: 'NV017',
      hotelName: 'KOI Resort Đà Nẵng',
      checkIn: '2027-02-10',
      checkOut: '2027-02-12',
      roomsCount: 1,
      phone: '0911223344',
      summary: 'Hỏi phòng 2 đêm',
      clientRequestId: 'gap2_nv017_req_01'
    }, { 'CF-Connecting-IP': '198.51.100.77' }),
    env,
    fetcher: plat.fetcher
  });
  assert.ok(subAssigned.status === 200 || subAssigned.status === 201, `Expected 200/201, got ${subAssigned.status}`);
  const subAssignedJson = await subAssigned.json();
  assert.equal(subAssignedJson.ok, true);
  assert.equal(subAssignedJson.assignedSalesEmail, 'sales17@timestravel.vn', 'submit-ticket MUST route to verified @timestravel.vn company email');
  assert.equal(plat.gmailSent.length, 1);
  assert.match(plat.gmailSent[0].mimeText, /To: sales17@timestravel\.vn/);

  // Unassigned request -> routes strictly to Founder queue (SUPER_ADMIN_EMAIL, 0 broadcast to Sales)
  const opsFs = await importEsm('functions', '_lib', 'opsFirestore.js');
  const subUnassigned = await submitMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/submit-ticket', '', {
      entryPoint: 'inquiry',
      intent: 'ROOM_INQUIRY',
      channel: 'web',
      hotelName: 'Furama Resort Đà Nẵng',
      checkIn: '2027-02-15',
      checkOut: '2027-02-17',
      roomsCount: 2,
      phone: '0988776655',
      summary: 'Khách chưa gán Sales hỏi giá',
      clientRequestId: 'gap2_unassigned_req_02'
    }, { 'CF-Connecting-IP': '198.51.100.78' }),
    env,
    fetcher: plat.fetcher
  });
  assert.ok(subUnassigned.status === 200 || subUnassigned.status === 201, `Expected 200/201, got ${subUnassigned.status}`);
  const subUnassignedJson = await subUnassigned.json();
  assert.equal(subUnassignedJson.ok, true);
  assert.equal(subUnassignedJson.assignedSalesEmail, '', 'Unassigned request keeps assignedSalesEmail empty');
  assert.equal(subUnassignedJson.routedToFounder, true, 'Unassigned request routes to Founder queue');
  assert.equal(plat.gmailSent.length, 2, 'Only Founder receives 1 single-recipient email (0 broadcast)');
  assert.ok(plat.gmailSent[1].mimeText.includes(`To: ${opsFs.SUPER_ADMIN_EMAIL}`), 'Unassigned email MUST go strictly to Founder queue');
  assert.doesNotMatch(plat.gmailSent[1].mimeText, /^Cc:/im);
});

// ============================================================================
// TC06 (Section V GAP 3): ops-email.js inbound NCC reply bumps notif_stamp + 0 duplicate email
// ============================================================================
test('TC06 (Section V GAP 3): ops-email.js inbound NCC confirmation writes ops_notifications + bumps notif_stamp_live with ZERO duplicate notification email', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const bridge = await importEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const env = makeEnv();
  const encCred = await gmailAdapter.encryptSecretPayload(
    { refreshToken: 'mock_refresh_tok_ncc', accessToken: 'at_ncc', expiresAt: Date.now() + 3600_000 },
    env
  );
  const plat = makeMockPlatform();
  seedRolesAndConfig(plat);
  plat.setDoc('ops_suppliers/KS_KOI_DN', {
    supplierCode: 'KS_KOI_DN',
    name: 'KOI RESORT & RESIDENCE DA NANG',
    serviceType: 'hotel',
    active: true
  });
  plat.setDoc('ops_mail_credentials/sales12@timestravel.vn', {
    companyEmail: 'sales12@timestravel.vn',
    mailboxEmail: 'sales12@timestravel.vn',
    mailboxScope: 'personal',
    ownerLoginEmail: 'sales12@timestravel.vn',
    allowedLoginEmails: ['sales12@timestravel.vn', 'founder@timestravel.vn'],
    status: 'connected',
    active: true,
    verified: true,
    connected: true,
    encryptedTokens: encCred
  });
  plat.setDoc('ops_orders/TIMESBK4399', {
    orderCode: 'TIMESBK4399',
    dataEnv: 'live',
    status: 'waiting_supplier',
    guestRepName: 'Khách NCC Reply 4399',
    salesEmail: 'sales12@timestravel.vn',
    branchCode: 'VPĐN',
    bookedDate: '2027-01-12',
    totalReceivable: 3000000,
    totalNet: 2500000,
    primarySupplierCodeRef: '',
    supplierCodes: [],
    supplierCodeStatus: 'pending',
    missingCodeCount: 1,
    itemCount: 1,
    itemIds: ['TIMESBK4399_i1']
  });
  plat.setDoc('ops_order_items/TIMESBK4399_i1', {
    itemId: 'TIMESBK4399_i1',
    orderCode: 'TIMESBK4399',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    checkIn: '2027-01-20',
    checkOut: '2027-01-22',
    itemStatus: 'waiting_supplier',
    supplierCodeRef: '',
    emailThreadDocId: 'thr_4399',
    gmailThreadId: 'gthr_4399'
  });
  plat.setDoc('ops_email_threads/thr_4399', {
    threadDocId: 'thr_4399',
    gmailThreadId: 'gthr_4399',
    dataEnv: 'live',
    orderCode: 'TIMESBK4399',
    itemId: 'TIMESBK4399_i1',
    serviceItemId: 'TIMESBK4399_i1',
    supplierCode: 'KS_KOI_DN',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    supplierEmail: 'res@koiresort.vn',
    to: 'res@koiresort.vn',
    senderCompanyEmail: 'sales12@timestravel.vn',
    salesEmail: 'sales12@timestravel.vn',
    actualActorLoginEmail: 'sales12@timestravel.vn',
    branchCode: 'VPĐN',
    checkIn: '2027-01-20',
    checkOut: '2027-01-22',
    processedMessageIds: []
  });
  plat.gmailThreadsById.set('gthr_4399', {
    id: 'gthr_4399',
    messages: [{
      id: 'gmsg_ncc_4399_1',
      threadId: 'gthr_4399',
      internalDate: String(Date.parse('2027-01-12T11:00:00Z')),
      snippet: 'Confirmation Number: 00586887',
      payload: {
        mimeType: 'text/plain',
        headers: [
          { name: 'From', value: 'Reservation KOI <res@koiresort.vn>' },
          { name: 'To', value: 'sales12@timestravel.vn' },
          { name: 'Subject', value: 'Re: KOI RESORT | TIMESBK4399 | KHACH NCC REPLY 4399' }
        ],
        body: {
          data: Buffer.from(
            'Dear Times Travel,\nBooking confirmed.\nConfirmation Number: 00586887\nBest regards, KOI Resort',
            'utf8'
          ).toString('base64url')
        }
      }
    }]
  });

  const tokFounder = mintJwt({ uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const syncRes = await emailMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-email', tokFounder, {
      action: 'sync_supplier_replies',
      orderCode: 'TIMESBK4399'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(syncRes.status, 200);
  const syncBody = await syncRes.json();
  assert.equal(syncBody.ok, true);
  assert.ok(syncBody.results[0].bellNotificationId, 'Inbound NCC reply MUST write ops_notifications bell doc');

  // Verify notif_stamp_live bumped for sales12@timestravel.vn AND r_founder!
  const stampDoc = plat.getDoc('ops_system_config/notif_stamp_live');
  assert.ok(stampDoc, 'ops_system_config/notif_stamp_live MUST be bumped after inbound NCC bell write');
  assert.ok(stampDoc.rev > 0);
  assert.equal(stampDoc.lastEventType, 'supplier_reply_bell');

  const salesStamp = await bridge.readActorNotifStamp(
    env,
    'sa-tok',
    { dataEnv: 'live', actor: { email: 'sales12@timestravel.vn' }, bypassCache: true },
    plat.fetcher
  );
  assert.equal(salesStamp.ok, true);
  assert.equal(salesStamp.actorRev, stampDoc.rev, 'Sales actorRev MUST advance on inbound NCC reply');

  // CRITICAL: ZERO duplicate notification email sent on inbound NCC replies (Web + Bell ONLY!)
  assert.equal(plat.gmailSent.length, 0, 'Inbound NCC reply MUST send 0 notification emails (Web + Bell ONLY)');
});
