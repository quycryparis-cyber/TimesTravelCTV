'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const { Window } = __pHappyDom();

function mountDom(url = 'https://ctv.timestravel.vn/#ops', width = 1280) {
  const win = new Window({ url, width, height: 900 });
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'requestAnimationFrame'];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  setG('window', win);
  setG('document', win.document);
  setG('navigator', win.navigator);
  setG('HTMLElement', win.HTMLElement);
  setG('Node', win.Node);
  setG('Event', win.Event);
  setG('CustomEvent', win.CustomEvent);
  setG('requestAnimationFrame', (cb) => setTimeout(cb, 0));
  const cleanup = () => {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  };
  return { win, doc: win.document, cleanup };
}

function makeFsField(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(makeFsField) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = makeFsField(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function makeFsDoc(name, obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = makeFsField(v);
  }
  return { name, fields, updateTime: new Date().toISOString() };
}

function parseFsField(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(parseFsField);
  if ('mapValue' in v) {
    const o = {};
    for (const [k, val] of Object.entries(v.mapValue.fields || {})) o[k] = parseFsField(val);
    return o;
  }
  return null;
}

function parseFsDoc(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc?.fields || {})) out[k] = parseFsField(v);
  return out;
}

/**
 * In-memory ACID Firestore REST mock supporting GET, :list, :beginTransaction, :batchGet, :commit, :rollback,
 * RS256 Firebase ID token verification (JWKS mock), and signed CTV cookie verification.
 */
async function createInMemoryOpsTestHarness() {
  const { privateKey: saPriv } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const saPem = saPriv.export({ type: 'pkcs8', format: 'pem' });
  const { privateKey: fbPriv, publicKey: fbPub } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const fbPubJwk = { ...fbPub.export({ format: 'jwk' }), kid: 'test-fb-kid', alg: 'RS256', use: 'sig' };
  const fbPrivPem = fbPriv.export({ type: 'pkcs8', format: 'pem' });

  const projectId = 'timestravelctv';
  const env = {
    FIREBASE_PROJECT_ID: projectId,
    SESSION_HMAC_SECRET: 'test-quyom-hmac-secret-32bytes-min!!',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: saPem
  };

  const baseDocPrefix = `projects/${projectId}/databases/(default)/documents/`;
  const store = new Map(); // "collection/docId" -> plain JS obj
  store.set('ops_system_config/default', { activeDataEnv: 'pilot', quyOmMailWatcherEnabled: false });
  store.set('portal_admins/sales01@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales 01', branchCode: 'VPĐN' });
  store.set('portal_admins/sales02@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales 02', branchCode: 'VPĐN' });
  store.set('portal_admins/manager@timestravel.vn', { active: true, staffRole: 'manager', name: 'Manager', branchCode: 'VPĐN' });

  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  let txSeq = 0;
  const fetcher = async (url, init = {}) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (s.includes('securetoken@system.gserviceaccount.com') || s.includes('jwk')) {
      return new Response(JSON.stringify({ keys: [fbPubJwk] }), { status: 200 });
    }
    if (s.endsWith(':beginTransaction')) {
      txSeq += 1;
      return new Response(JSON.stringify({ transaction: `tx_${txSeq}` }), { status: 200 });
    }
    if (s.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (s.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const rows = (body.documents || []).map((docName) => {
        const rel = docName.startsWith(baseDocPrefix) ? docName.slice(baseDocPrefix.length) : docName;
        if (store.has(rel)) {
          return { found: makeFsDoc(docName, store.get(rel)) };
        }
        return { missing: docName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (s.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const docName = w.update.name;
          const rel = docName.startsWith(baseDocPrefix) ? docName.slice(baseDocPrefix.length) : docName;
          store.set(rel, parseFsDoc(w.update));
        } else if (w.delete) {
          const rel = w.delete.startsWith(baseDocPrefix) ? w.delete.slice(baseDocPrefix.length) : w.delete;
          store.delete(rel);
        }
      }
      return new Response(JSON.stringify({ commitTime: new Date().toISOString() }), { status: 200 });
    }

    // Collection list or single doc GET
    const idx = s.indexOf('/documents/');
    if (idx >= 0) {
      const after = s.slice(idx + '/documents/'.length).split('?')[0];
      const parts = after.split('/').map((p) => decodeURIComponent(p));
      if (parts.length === 1) {
        const col = parts[0];
        const docs = [];
        for (const [k, v] of store.entries()) {
          if (k.startsWith(`${col}/`)) {
            docs.push(makeFsDoc(`${baseDocPrefix}${k}`, v));
          }
        }
        return new Response(JSON.stringify({ documents: docs }), { status: 200 });
      }
      if (parts.length === 2) {
        const rel = `${parts[0]}/${parts[1]}`;
        if (!store.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(makeFsDoc(`${baseDocPrefix}${rel}`, store.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  };

  async function makeStaffBearer(email = 'sales01@timestravel.vn') {
    const now = Math.floor(Date.now() / 1000);
    const jwt = await edgeAuth.signRs256Jwt({
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: `uid_${email.split('@')[0]}`,
      user_id: `uid_${email.split('@')[0]}`,
      email,
      email_verified: true,
      iat: now,
      exp: now + 3600
    }, fbPrivPem, { kid: 'test-fb-kid' });
    return `Bearer ${jwt}`;
  }

  async function makeCtvCookie(uid = 'ctv-test-1') {
    const now = Math.floor(Date.now() / 1000);
    const tok = await edgeAuth.signHmacToken({ uid, group: 'ctv', iat: now, exp: now + 3600 }, env.SESSION_HMAC_SECRET);
    return `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(tok)}`;
  }

  return { env, store, fetcher, makeStaffBearer, makeCtvCookie };
}

/* ============================================================================
 * PART A: Đọc hiểu email thực tế (Cases 01 - 08)
 * ============================================================================ */

test('Case 01 (Dream Dragon 10/12/2026): TACH CODE email missing qty & roomType keeps null/CHỜ and blocks inventory deduction', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));

  const parsed = eng.parseQuyOmEmailEvidence({
    supplierCode: 'KS_DDRAGON',
    batchId: 'DEC2026',
    subject: 'Xac nhan TACH CODE 145411 - Tach tu CODE: DD_GOC_01 (QUY OM)',
    body: 'NCC Dream Dragon xac nhan ma con 145411, ky o 12-13/12/2026, tong 1.900.000 VND. Khong ghi ro so phong va hang phong.',
    childCode: '145411',
    checkIn: '2026-12-12',
    checkOut: '2026-12-13',
    totalAmountVnd: 1900000,
    roomType: null,
    roomsCount: null
  });

  assert.equal(parsed.childCode, '145411');
  assert.equal(parsed.parentCode, 'DD_GOC_01');
  assert.deepEqual(parsed.relation, { parentCode: 'DD_GOC_01', childCode: '145411' });
  assert.equal(parsed.trigger.hasTachCodePhrase, true);
  assert.equal(parsed.trigger.hasTriggerKeyword, true);
  assert.equal(parsed.roomType, null, 'Missing roomType must stay null');
  assert.equal(parsed.roomsCount, null, 'Missing roomsCount must stay null (NEVER 0)');
  assert.equal(eng.displayQuyOmValue(parsed.roomType), 'CHỜ');
  assert.equal(eng.displayQuyOmValue(parsed.roomsCount), 'CHỜ');
  assert.deepEqual(parsed.missingFields, ['roomType', 'roomsCount']);
  assert.equal(parsed.canComputeInventory, false, 'Insufficient data -> MUST NOT compute/deduct inventory');
  assert.match(parsed.dedupKey, /^qoe_KS_DDRAGON_/);

  // Applying to ledger leaves parent inventory untouched
  const state = eng.createQuyOmLedgerState();
  eng.applyQuyOmEvent(state, {
    eventType: 'PARENT_FUND_INIT',
    supplierCode: 'KS_DDRAGON',
    batchId: 'DEC2026',
    parentCode: 'DD_GOC_01',
    roomType: 'Deluxe Ocean',
    totalQuota: 5,
    dates: ['2026-12-12']
  });
  const nk = eng.buildQuyOmNightKey({ supplierCode: 'KS_DDRAGON', batchId: 'DEC2026', parentCode: 'DD_GOC_01', roomKey: 'Deluxe Ocean', isoDate: '2026-12-12' });
  const beforeAvail = state.nights.get(nk).available;
  const res = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: '145411',
    supplierCode: 'KS_DDRAGON',
    batchId: 'DEC2026',
    parentCode: 'DD_GOC_01',
    childCode: '145411',
    checkIn: '2026-12-12',
    checkOut: '2026-12-13',
    totalAmountVnd: 1900000,
    roomType: null,
    roomsCount: null
  });
  assert.equal(res.inventoryDeducted, false);
  assert.equal(res.split.status, 'PENDING_INCOMPLETE');
  assert.equal(state.nights.get(nk).available, beforeAvail, 'Parent stock must remain 5 before/after');
});

test('Case 02 (Dream Dragon): Internal code + UNC 1.9M + repeated "Em gui UNC, bk co VAT" email deduplicates cleanly with 0 double payment', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const state = eng.createQuyOmLedgerState();

  eng.applyQuyOmEvent(state, {
    eventType: 'PARENT_FUND_INIT',
    supplierCode: 'KS_DDRAGON',
    batchId: 'DEC2026',
    parentCode: 'DD_GOC_01',
    roomType: 'Deluxe Ocean',
    totalQuota: 5,
    dates: ['2026-12-12']
  });
  eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: '145411',
    supplierCode: 'KS_DDRAGON',
    batchId: 'DEC2026',
    parentCode: 'DD_GOC_01',
    childCode: '145411',
    checkIn: '2026-12-12',
    checkOut: '2026-12-13',
    totalAmountVnd: 1900000,
    roomType: null,
    roomsCount: null
  });
  // Event 2: Accountant sends internal TIMESBK code
  const rCode = eng.applyQuyOmEvent(state, {
    eventType: 'INTERNAL_CODE_LINKED',
    splitId: '145411',
    supplierCode: 'KS_DDRAGON',
    internalOrderCode: 'TIMESBK0126'
  });
  // Event 3: Accountant sends UNC 1.9M
  const rUnc = eng.applyQuyOmEvent(state, {
    eventType: 'UNC_PAYMENT_SENT',
    splitId: '145411',
    supplierCode: 'KS_DDRAGON',
    uncRef: 'UNC_DD_1900K',
    amountVnd: 1900000
  });
  // Event 4: Forwarded email "Em gui UNC, bk co VAT" containing quoted original body
  const stripped = eng.stripQuotedEmailBody('Em gui UNC, bk co VAT\n--- Original Message ---\nUNC 1.900.000 VND');
  assert.equal(stripped, 'Em gui UNC, bk co VAT');
  const rVat = eng.applyQuyOmEvent(state, {
    eventType: 'VAT_NOTE_FORWARD',
    splitId: '145411',
    supplierCode: 'KS_DDRAGON',
    uncRef: 'UNC_DD_1900K',
    hasVat: true
  });
  // Replay UNC email -> must be ignored as duplicate!
  const rUncDup = eng.applyQuyOmEvent(state, {
    eventType: 'UNC_PAYMENT_SENT',
    splitId: '145411',
    supplierCode: 'KS_DDRAGON',
    uncRef: 'UNC_DD_1900K',
    amountVnd: 1900000,
    dedupKey: rUnc.dedupKey
  });

  const sp = state.splits.get('145411');
  assert.equal(rCode.applied, true);
  assert.equal(rUnc.applied, true);
  assert.equal(rVat.applied, true);
  assert.equal(rUncDup.duplicate, true);
  assert.equal(sp.childCode, '145411', 'Layer 1: NCC code');
  assert.equal(sp.internalOrderCode, 'TIMESBK0126', 'Layer 2: Internal TIMESBK code');
  assert.equal(sp.financialTxCode, 'UNC_DD_1900K', 'Layer 3: Financial UNC code');
  assert.equal(sp.payment.paidAmountVnd, 1900000, 'Payment must be 1,900,000 VND (NOT 3,800,000)');
  assert.equal(sp.payment.hasVat, true);
  assert.equal(sp.payment.uncRefs.length, 1);
  assert.equal(state.duplicateEventsIgnored, 1);
});

test('Case 03 (Dream Dragon 11-13/12/2026 CODE 145450): Guest swap A -> B + NCC re-confirm bumps version without extra inventory deduction or double debt', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const state = eng.createQuyOmLedgerState();

  eng.applyQuyOmEvent(state, {
    eventType: 'PARENT_FUND_INIT',
    supplierCode: 'KS_DDRAGON',
    batchId: 'DEC2026',
    parentCode: 'DD_PARENT',
    roomType: 'Deluxe',
    totalQuota: 5,
    dates: ['2026-12-11', '2026-12-12']
  });
  eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: '145450',
    supplierCode: 'KS_DDRAGON',
    batchId: 'DEC2026',
    parentCode: 'DD_PARENT',
    childCode: '145450',
    roomType: 'Deluxe',
    roomsCount: 1,
    adults: 2,
    checkIn: '2026-12-11',
    checkOut: '2026-12-13',
    totalAmountVnd: 3650000,
    guests: [{ guestSlotId: 'G1', fullName: 'Nguyen Van A' }]
  });

  const k11 = eng.buildQuyOmNightKey({ supplierCode: 'KS_DDRAGON', batchId: 'DEC2026', parentCode: 'DD_PARENT', roomKey: 'Deluxe', isoDate: '2026-12-11' });
  const k12 = eng.buildQuyOmNightKey({ supplierCode: 'KS_DDRAGON', batchId: 'DEC2026', parentCode: 'DD_PARENT', roomKey: 'Deluxe', isoDate: '2026-12-12' });
  assert.equal(state.nights.get(k11).available, 4);
  assert.equal(state.nights.get(k12).available, 4);
  const hashBefore = eng.computeRoomingVersionHash([state.splits.get('145450')]);

  // Sales swaps guest A -> B
  const upd = eng.applyQuyOmEvent(state, {
    eventType: 'GUEST_NAMES_UPDATED',
    splitId: '145450',
    expectedVersion: 1,
    actorEmail: 'sales01@timestravel.vn',
    guests: [{ guestSlotId: 'G1', fullName: 'Tran Thi B' }]
  });
  assert.equal(upd.applied, true);
  assert.equal(upd.split.roomingVersion, 2);

  // NCC sends re-confirmation with same CODE 145450 and same total 3,650,000
  const reconf = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: '145450',
    supplierCode: 'KS_DDRAGON',
    batchId: 'DEC2026',
    parentCode: 'DD_PARENT',
    childCode: '145450',
    roomType: 'Deluxe',
    roomsCount: 1,
    checkIn: '2026-12-11',
    checkOut: '2026-12-13',
    totalAmountVnd: 3650000,
    fingerprint: 'reconfirm_145450_b'
  });
  assert.equal(reconf.reconfirmation, true);
  assert.equal(state.nights.get(k11).available, 4, 'Night 11 stock must NOT deduct again');
  assert.equal(state.nights.get(k12).available, 4, 'Night 12 stock must NOT deduct again');
  assert.equal(state.splits.get('145450').payment.totalAmountVnd, 3650000, 'Debt stays 3,650,000 VND');
  assert.notEqual(eng.computeRoomingVersionHash([state.splits.get('145450')]), hashBefore);
});

test('Case 04 (Melia Vinpearl Hue CODE 5775138, 22-24/11/2026): Commercial (2 units x 2n = 4) vs Physical Connecting (3 rooms x 2n = 6) blocks stock change until basis resolved', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));

  const layout = eng.evaluateCommercialVsPhysicalRooms({
    commercialRoomLines: [
      { lineId: 'C1', roomType: 'Two-bedroom Deluxe', qty: 1 },
      { lineId: 'C2', roomType: 'Deluxe Twin', qty: 1 }
    ],
    physicalRooms: [
      { physicalRoomId: 'PR1', roomType: 'Deluxe King', connectingGroupId: 'CONN-1', isConnecting: true, guests: ['Khach A', 'Khach B'] },
      { physicalRoomId: 'PR2', roomType: 'Deluxe Twin', connectingGroupId: 'CONN-1', isConnecting: true, guests: ['Khach C'] },
      { physicalRoomId: 'PR3', roomType: 'Deluxe Twin', connectingGroupId: null, isConnecting: false, guests: ['Khach D', 'Khach E'] }
    ],
    nightsCount: 2,
    deductionBasis: null,
    hasParentFundLink: false
  });

  assert.equal(layout.commercialUnits, 2);
  assert.equal(layout.commercialUnitNights, 4);
  assert.equal(layout.physicalCount, 3);
  assert.equal(layout.physicalRoomNights, 6);
  assert.equal(layout.hasConnecting, true);
  assert.equal(layout.connectingGroups.length, 1);
  assert.equal(layout.connectingGroups[0].rooms.length, 2);
  assert.equal(layout.separateRooms.length, 1);
  assert.equal(layout.unitMismatch, true);
  assert.equal(layout.inventoryChangeBlocked, true);
  assert.equal(layout.requiredBeforeInventoryUpdate.length, 2);
});

test('Case 05 (Melia Vinpearl Hue): Separates 3 code layers & 4 independent milestones (LIST_SENT, LIST_RECEIVED, ROOM_CONFIRMED, PAYMENT_CONFIRMED)', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const state = eng.createQuyOmLedgerState();

  eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: '5775138',
    supplierCode: 'KS_MELIA_HUE',
    batchId: 'NOV2026',
    childCode: '5775138',
    checkIn: '2026-11-22',
    checkOut: '2026-11-24',
    commercialRoomLines: [{ roomType: 'Two-bedroom Deluxe', qty: 1 }, { roomType: 'Deluxe Twin', qty: 1 }],
    physicalRooms: [
      { physicalRoomId: 'PR1', roomType: 'Deluxe King', connectingGroupId: 'CONN-1', isConnecting: true, guests: [{ fullName: 'Khach A', dob: '1988-05-10' }] },
      { physicalRoomId: 'PR2', roomType: 'Deluxe Twin', connectingGroupId: 'CONN-1', isConnecting: true, guests: [{ fullName: 'Khach B', dob: '1990-01-15' }, { fullName: 'Khach C', dob: '2018-08-20' }] },
      { physicalRoomId: 'PR3', roomType: 'Deluxe Twin', connectingGroupId: null, isConnecting: false, guests: [{ fullName: 'Khach D', dob: '1985-03-01' }, { fullName: 'Khach E', dob: '1987-07-07' }] }
    ]
  });

  // Milestone 1: LIST_SENT
  eng.applyQuyOmEvent(state, { eventType: 'GUEST_LIST_SENT', splitId: '5775138', supplierCode: 'KS_MELIA_HUE' });
  assert.equal(state.splits.get('5775138').milestones.LIST_SENT.status, 'DONE');
  assert.equal(state.splits.get('5775138').milestones.LIST_RECEIVED.status, 'PENDING');

  // Milestone 2: LIST_RECEIVED
  eng.applyQuyOmEvent(state, { eventType: 'GUEST_LIST_RECEIVED', splitId: '5775138', supplierCode: 'KS_MELIA_HUE' });
  assert.equal(state.splits.get('5775138').milestones.LIST_RECEIVED.status, 'DONE');

  // Internal TIMESBK + UNC sent, hotel initially reports NOT_RECEIVED
  eng.applyQuyOmEvent(state, { eventType: 'INTERNAL_CODE_LINKED', splitId: '5775138', supplierCode: 'KS_MELIA_HUE', internalOrderCode: 'TIMESBK0526' });
  eng.applyQuyOmEvent(state, { eventType: 'UNC_PAYMENT_SENT', splitId: '5775138', supplierCode: 'KS_MELIA_HUE', uncRef: 'UNC_MELIA_01', amountVnd: 9200000 });
  eng.applyQuyOmEvent(state, { eventType: 'PAYMENT_NOT_RECEIVED', splitId: '5775138', supplierCode: 'KS_MELIA_HUE' });
  assert.equal(state.splits.get('5775138').milestones.PAYMENT_CONFIRMED.status, 'NOT_RECEIVED');

  // Hotel finally confirms payment receipt
  eng.applyQuyOmEvent(state, { eventType: 'PAYMENT_CONFIRMED', splitId: '5775138', supplierCode: 'KS_MELIA_HUE' });
  const sp = state.splits.get('5775138');
  assert.equal(sp.milestones.LIST_SENT.status, 'DONE');
  assert.equal(sp.milestones.LIST_RECEIVED.status, 'DONE');
  assert.equal(sp.milestones.ROOM_CONFIRMED.status, 'DONE');
  assert.equal(sp.milestones.PAYMENT_CONFIRMED.status, 'DONE');
  assert.equal(sp.childCode, '5775138');
  assert.equal(sp.internalOrderCode, 'TIMESBK0526');
  assert.equal(sp.financialTxCode, 'UNC_MELIA_01');
});

test('Case 06 (The Anam Mui Ne 10-11/10/2026): Blocks confirm while TBA/incomplete guest names, confirms once A & B provided, checks Quy Om eligibility', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const anamPolicy = { requireFullGuestNamesBeforeConfirm: true };
  const state = eng.createQuyOmLedgerState({ policiesBySupplier: { KS_ANAM: anamPolicy } });

  // Attempt 1: Only guest A (1 of 2 adults) -> BLOCKED by The Anam policy
  const blocked = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: 'ANAM_CODE_01',
    supplierCode: 'KS_ANAM',
    batchId: 'OCT2026',
    childCode: 'ANAM_CODE_01',
    roomType: 'Deluxe King',
    roomsCount: 1,
    adults: 2,
    checkIn: '2026-10-10',
    checkOut: '2026-10-11',
    guests: [{ fullName: 'Khach A' }]
  });
  assert.equal(blocked.applied, false);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.error, 'CONFIRM_BLOCKED_TBA_PRESENT');

  // Evidence check: no parent Quỹ Ôm CODE / trigger -> eligibleForQuyOmLedger=false
  const evCheck = eng.parseQuyOmEmailEvidence({
    supplierCode: 'KS_ANAM',
    childCode: 'ANAM_CODE_01',
    subject: 'Booking confirmation 1 Deluxe King 10-11/10/2026',
    body: 'Confirmed 1 Deluxe King, 2 adults, 1 night for Khach A and Khach B.',
    roomType: 'Deluxe King',
    roomsCount: 1,
    checkIn: '2026-10-10',
    checkOut: '2026-10-11'
  });
  assert.equal(evCheck.eligibleForQuyOmLedger, false, 'Without parent CODE or Quy Om trigger, must NOT blindly deduct Quy Om');

  // Attempt 2: Sales supplies both A and B + parent fund -> allowed & confirmed
  eng.applyQuyOmEvent(state, {
    eventType: 'PARENT_FUND_INIT',
    supplierCode: 'KS_ANAM',
    batchId: 'OCT2026',
    parentCode: 'ANAM_PARENT',
    roomType: 'Deluxe King',
    totalQuota: 4,
    dates: ['2026-10-10']
  });
  const ok = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: 'ANAM_CODE_01',
    supplierCode: 'KS_ANAM',
    batchId: 'OCT2026',
    parentCode: 'ANAM_PARENT',
    childCode: 'ANAM_CODE_01',
    roomType: 'Deluxe King',
    roomsCount: 1,
    adults: 2,
    checkIn: '2026-10-10',
    checkOut: '2026-10-11',
    guests: [{ fullName: 'Khach A' }, { fullName: 'Khach B' }]
  });
  assert.equal(ok.applied, true);
  assert.equal(ok.inventoryDeducted, true);
  const nk = eng.buildQuyOmNightKey({ supplierCode: 'KS_ANAM', batchId: 'OCT2026', parentCode: 'ANAM_PARENT', roomKey: 'Deluxe King', isoDate: '2026-10-10' });
  assert.equal(state.nights.get(nk).available, 3);
});

test('Case 07 (The Anam Mui Ne): Full event ledger & forwarded rooming list mail into new confirmation thread produces 0 duplicates', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const state = eng.createQuyOmLedgerState({ policiesBySupplier: { KS_ANAM: { requireFullGuestNamesBeforeConfirm: true } } });

  eng.applyQuyOmEvent(state, {
    eventType: 'PARENT_FUND_INIT',
    supplierCode: 'KS_ANAM',
    batchId: 'OCT2026',
    parentCode: 'ANAM_PARENT',
    roomType: 'Deluxe King',
    totalQuota: 4,
    dates: ['2026-10-10']
  });
  eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: 'ANAM_CODE_01',
    supplierCode: 'KS_ANAM',
    batchId: 'OCT2026',
    parentCode: 'ANAM_PARENT',
    childCode: 'ANAM_CODE_01',
    roomType: 'Deluxe King',
    roomsCount: 1,
    adults: 2,
    checkIn: '2026-10-10',
    checkOut: '2026-10-11',
    guests: [{ fullName: 'Khach A' }, { fullName: 'Khach B' }]
  });
  const listEvt = eng.applyQuyOmEvent(state, {
    eventType: 'GUEST_LIST_SENT',
    splitId: 'ANAM_CODE_01',
    supplierCode: 'KS_ANAM',
    fingerprint: 'anam_guest_list_ab'
  });
  eng.applyQuyOmEvent(state, { eventType: 'INTERNAL_CODE_LINKED', splitId: 'ANAM_CODE_01', supplierCode: 'KS_ANAM', internalOrderCode: 'TIMESBK0726' });
  eng.applyQuyOmEvent(state, { eventType: 'UNC_PAYMENT_SENT', splitId: 'ANAM_CODE_01', supplierCode: 'KS_ANAM', uncRef: 'UNC_ANAM_01', amountVnd: 4500000 });
  eng.applyQuyOmEvent(state, { eventType: 'PAYMENT_CONFIRMED', splitId: 'ANAM_CODE_01', supplierCode: 'KS_ANAM' });

  // Forwarded guest list mail arrives in new confirmation thread with same content fingerprint
  const fwdDup = eng.applyQuyOmEvent(state, {
    eventType: 'GUEST_LIST_SENT',
    splitId: 'ANAM_CODE_01',
    supplierCode: 'KS_ANAM',
    fingerprint: 'anam_guest_list_ab',
    dedupKey: listEvt.dedupKey
  });
  assert.equal(fwdDup.duplicate, true);
  assert.equal(state.duplicateEventsIgnored, 1);
  assert.equal(state.events.length, 6);
  const clean = eng.formatCleanRoomingListForSupplier([state.splits.get('ANAM_CODE_01')]);
  assert.equal(clean.plainText.includes('TIMESBK0726'), false);
  assert.equal(clean.plainText.includes('UNC_ANAM_01'), false);
  assert.match(clean.plainText, /ANAM_CODE_01/);
  assert.match(clean.plainText, /Khach A, Khach B/);
});

test('Case 08 (Angel Beach Da Nang 10-12/07/2027): Distinguishes FUND_HOLD (3 Deluxe King, 50% deposit, balance 01/06/2027) from customer booking, keeps missing terms null/CHỜ', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const state = eng.createQuyOmLedgerState();

  const holdRes = eng.applyQuyOmEvent(state, {
    eventType: 'FUND_HOLD_CONFIRMED',
    supplierCode: 'KS_ANGEL',
    hotelName: 'Angel Beach Da Nang',
    batchId: 'JUL2027',
    batchLabel: 'Pháo hoa 07/2027',
    parentCode: 'ANGEL_HOLD_01',
    roomType: 'Deluxe King',
    totalQuota: 3,
    checkIn: '2027-07-10',
    checkOut: '2027-07-12',
    depositRequirementPct: 50,
    balanceDueDate: '2027-06-01',
    depositDueDate: null,
    releaseDeadline: null,
    unitNetVnd: null
  });

  assert.equal(holdRes.applied, true);
  assert.equal(holdRes.holdMeta.recordKind, 'FUND_HOLD');
  assert.equal(holdRes.holdMeta.soldToCustomer, 0);
  assert.equal(holdRes.holdMeta.depositRequirementPct, 50);
  assert.equal(holdRes.holdMeta.balanceDueDate, '2027-06-01');
  assert.equal(holdRes.holdMeta.depositDueDate, null);
  assert.equal(holdRes.holdMeta.releaseDeadline, null);
  assert.equal(holdRes.holdMeta.unitNetVnd, null);
  assert.deepEqual(holdRes.holdMeta.missingFields, ['unitNetVnd', 'depositDueDate', 'releaseDeadline']);
  assert.equal(state.splits.size, 0, 'Fund hold must NOT fabricate a customer split booking');

  const k10 = eng.buildQuyOmNightKey({ supplierCode: 'KS_ANGEL', batchId: 'JUL2027', parentCode: 'ANGEL_HOLD_01', roomKey: 'Deluxe King', isoDate: '2027-07-10' });
  const k11 = eng.buildQuyOmNightKey({ supplierCode: 'KS_ANGEL', batchId: 'JUL2027', parentCode: 'ANGEL_HOLD_01', roomKey: 'Deluxe King', isoDate: '2027-07-11' });
  assert.equal(state.nights.get(k10).available, 3);
  assert.equal(state.nights.get(k11).available, 3);

  // Clean supplier text strips deposit/PC accounting notes
  const scrubbed = eng.scrubSupplierRoomingText('Khách đoàn; Phiếu chi cọc quỹ PC001 50% NET 2.400.000đ');
  assert.equal(/PC001|NET|2\.400\.000|phiếu chi|cọc quỹ/i.test(scrubbed), false);
});

/* ============================================================================
 * PART B: Ghép cha-con và kiểm tra tồn theo từng đêm (Cases 09 - 14)
 * ============================================================================ */

test('Case 09 (Marriott Ocean 3PN): 1 child CODE C pulls Night 07->A, Night 08->B, Night 09->unverified CHỜ + detects 2026 vs 2027 year typo', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const state = eng.createQuyOmLedgerState();

  eng.applyQuyOmEvent(state, { eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_MNN', batchId: 'TET2027', parentCode: 'A', roomType: 'Ocean 3PN', totalQuota: 2, dates: ['2027-02-07'] });
  eng.applyQuyOmEvent(state, { eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_MNN', batchId: 'TET2027', parentCode: 'B', roomType: 'Ocean 3PN', totalQuota: 2, dates: ['2027-02-08'] });

  const parsed = eng.parseQuyOmEmailEvidence({
    supplierCode: 'KS_MNN',
    batchId: 'TET2027',
    childCode: 'C',
    roomType: 'Ocean 3PN',
    roomsCount: 1,
    checkIn: '2027-02-07',
    checkOut: '2027-02-10',
    mentionedYearInEmail: 2026
  });
  assert.ok(parsed.yearMismatchWarning);
  assert.equal(parsed.yearMismatchWarning.code, 'YEAR_MISMATCH_WARNING');
  assert.equal(parsed.yearMismatchWarning.mentionedYear, 2026);
  assert.equal(parsed.yearMismatchWarning.confirmedStayYear, 2027);

  const res = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: 'C',
    supplierCode: 'KS_MNN',
    batchId: 'TET2027',
    childCode: 'C',
    roomType: 'Ocean 3PN',
    roomsCount: 1,
    adults: 6,
    checkIn: '2027-02-07',
    checkOut: '2027-02-10',
    yearMismatchWarning: parsed.yearMismatchWarning,
    nightSources: [
      { isoDate: '2027-02-07', parentCode: 'A', roomType: 'Ocean 3PN', roomsCount: 1, verified: true },
      { isoDate: '2027-02-08', parentCode: 'B', roomType: 'Ocean 3PN', roomsCount: 1, verified: true },
      { isoDate: '2027-02-09', parentCode: null, roomType: 'Ocean 3PN', roomsCount: 1, verified: false }
    ]
  });

  assert.equal(res.applied, true);
  assert.equal(res.split.verifiedNightsCount, 2);
  assert.equal(res.split.unverifiedNightsCount, 1);
  assert.equal(res.split.linkStatus, 'PARTIAL_UNVERIFIED_SOURCE');

  const k07A = eng.buildQuyOmNightKey({ supplierCode: 'KS_MNN', batchId: 'TET2027', parentCode: 'A', roomKey: 'Ocean 3PN', isoDate: '2027-02-07' });
  const k08B = eng.buildQuyOmNightKey({ supplierCode: 'KS_MNN', batchId: 'TET2027', parentCode: 'B', roomKey: 'Ocean 3PN', isoDate: '2027-02-08' });
  assert.equal(state.nights.get(k07A).available, 1, 'Night 07 deducted 1 from parent A');
  assert.equal(state.nights.get(k08B).available, 1, 'Night 08 deducted 1 from parent B');

  const rl = eng.formatCleanRoomingListForSupplier([res.split]);
  assert.equal(rl.hasUnverifiedSource, true);
  assert.match(rl.rows[0].codeConCha, /07\/02:A, 08\/02:B, 09\/02:CHỜ/);
});

test('Case 10 (Marriott Ocean 3PN): Pending cancel flags Rooming List without releasing stock; Confirmed cancel updates parent A night 06 & returns child stock', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const state = eng.createQuyOmLedgerState();

  eng.applyQuyOmEvent(state, { eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_MNN', batchId: 'TET2027', parentCode: 'A', roomType: 'Ocean 3PN', totalQuota: 1, dates: ['2027-02-06'] });
  eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: 'A_CHILD_06',
    supplierCode: 'KS_MNN',
    batchId: 'TET2027',
    parentCode: 'A',
    childCode: 'A_CHILD_06',
    roomType: 'Ocean 3PN',
    roomsCount: 1,
    adults: 4,
    checkIn: '2027-02-06',
    checkOut: '2027-02-07',
    guests: [{ fullName: 'Khach M' }]
  });
  const k06 = eng.buildQuyOmNightKey({ supplierCode: 'KS_MNN', batchId: 'TET2027', parentCode: 'A', roomKey: 'Ocean 3PN', isoDate: '2027-02-06' });
  assert.equal(state.nights.get(k06).available, 0);

  // Step 1: Pending cancel -> Rooming list warns, stock STILL 0 (NOT prematurely released!)
  const pend = eng.applyQuyOmEvent(state, { eventType: 'CANCEL_REQUESTED', splitId: 'A_CHILD_06', supplierCode: 'KS_MNN' });
  assert.equal(pend.stockReleased, false);
  assert.equal(state.nights.get(k06).available, 0, 'Pending cancel must NOT prematurely release stock');
  const rlPending = eng.formatCleanRoomingListForSupplier([state.splits.get('A_CHILD_06')]);
  assert.equal(rlPending.hasPendingCancel, true);
  assert.match(rlPending.rows[0].note, /Đang chờ NCC xác nhận hủy/);

  // Step 2: Confirmed cancel of child -> returns 1 to parent A night 06
  const conf = eng.applyQuyOmEvent(state, { eventType: 'CANCEL_CONFIRMED', splitId: 'A_CHILD_06', supplierCode: 'KS_MNN' });
  assert.equal(conf.returnedNights.length, 1);
  assert.equal(state.nights.get(k06).available, 1, 'Stock returned strictly to parent A night 06');
  assert.equal(eng.formatCleanRoomingListForSupplier([state.splits.get('A_CHILD_06')]).rows.length, 0);

  // Step 3: NCC cancels parent A hold on night 06 -> parent A night 06 becomes parentCancelled=true, available=0
  eng.applyQuyOmEvent(state, { eventType: 'PARENT_NIGHT_CANCEL_CONFIRMED', supplierCode: 'KS_MNN', batchId: 'TET2027', parentCode: 'A', roomType: 'Ocean 3PN', isoDate: '2027-02-06' });
  assert.equal(state.nights.get(k06).parentCancelled, true);
  assert.equal(state.nights.get(k06).available, 0);
});

test('Case 11 (Empyrean A05): Child B (2 Deluxe King City 30/07-02/08) cancelled & returned strictly to A; Twin Ocean Balcony without dates stays CHỜ', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const state = eng.createQuyOmLedgerState();
  const dates3 = ['2026-07-30', '2026-07-31', '2026-08-01'];

  // Parent A: 4 Deluxe King City on 30/07-02/08 + 2 Twin Ocean Balcony with NO dates
  eng.applyQuyOmEvent(state, { eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_EMP', batchId: 'A05', parentCode: 'A', roomType: 'Deluxe King City', totalQuota: 4, dates: dates3 });
  const twinRes = eng.applyQuyOmEvent(state, { eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_EMP', batchId: 'A05', parentCode: 'A', roomType: 'Twin Ocean Balcony', totalQuota: 2, dates: [] });
  assert.equal(twinRes.unscheduled, true);
  const unschedTwin = state.unscheduledPools.get(twinRes.key);
  assert.equal(unschedTwin.dates, null);
  assert.equal(unschedTwin.status, 'CHỜ');
  assert.equal(unschedTwin.totalQuota, 2);

  // Child B splits 2 Deluxe King City for 3 nights
  eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: 'B',
    supplierCode: 'KS_EMP',
    batchId: 'A05',
    parentCode: 'A',
    childCode: 'B',
    roomType: 'Deluxe King City',
    roomsCount: 2,
    adults: 4,
    checkIn: '2026-07-30',
    checkOut: '2026-08-02',
    guests: [{ fullName: 'Khach Emp 1' }, { fullName: 'Khach Emp 2' }]
  });
  for (const dt of dates3) {
    const k = eng.buildQuyOmNightKey({ supplierCode: 'KS_EMP', batchId: 'A05', parentCode: 'A', roomKey: 'Deluxe King City', isoDate: dt });
    assert.equal(state.nights.get(k).available, 2, `After split, ${dt} must be 4 - 2 = 2`);
  }

  // NCC cancels B -> returns 2 Deluxe King City strictly to exact original parent A nights
  eng.applyQuyOmEvent(state, { eventType: 'CANCEL_CONFIRMED', splitId: 'B', supplierCode: 'KS_EMP' });
  for (const dt of dates3) {
    const k = eng.buildQuyOmNightKey({ supplierCode: 'KS_EMP', batchId: 'A05', parentCode: 'A', roomKey: 'Deluxe King City', isoDate: dt });
    assert.equal(state.nights.get(k).available, 4, `After confirmed cancel, ${dt} must return to 4`);
  }
  // Twin Ocean Balcony remains untouched in unscheduledPools with CHỜ
  assert.equal(state.unscheduledPools.get(twinRes.key).status, 'CHỜ');
});

test('Case 12 (Dream Dragon A07): Two concurrent Sales create incomplete splits B & C on same parent A night 2026-08-29; missing stays null/CHỜ and 0 stock deducted', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const state = eng.createQuyOmLedgerState();

  eng.applyQuyOmEvent(state, { eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_DDRAGON', batchId: 'A07', parentCode: 'A', roomType: 'Deluxe', totalQuota: 6, dates: ['2026-08-29'] });
  const k29 = eng.buildQuyOmNightKey({ supplierCode: 'KS_DDRAGON', batchId: 'A07', parentCode: 'A', roomKey: 'Deluxe', isoDate: '2026-08-29' });

  const rB = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_PROPOSED',
    splitId: 'B',
    supplierCode: 'KS_DDRAGON',
    batchId: 'A07',
    parentCode: 'A',
    childCode: 'B',
    isoDate: '2026-08-29',
    roomType: null,
    roomsCount: null,
    salesEmail: 'sales01@timestravel.vn'
  });
  const rC = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_PROPOSED',
    splitId: 'C',
    supplierCode: 'KS_DDRAGON',
    batchId: 'A07',
    parentCode: 'A',
    childCode: 'C',
    isoDate: '2026-08-29',
    roomType: 'Deluxe',
    roomsCount: null,
    salesEmail: 'sales02@timestravel.vn'
  });

  assert.equal(rB.split.status, 'PENDING_INCOMPLETE');
  assert.equal(rB.split.roomsCount, null);
  assert.equal(rB.split.roomType, null);
  assert.equal(rB.split.inventoryDeducted, false);
  assert.equal(rC.split.status, 'PENDING_INCOMPLETE');
  assert.equal(rC.split.roomsCount, null);
  assert.equal(rC.split.inventoryDeducted, false);
  assert.equal(state.nights.get(k29).available, 6, 'Incomplete proposals must NOT deduct stock');
  assert.equal(state.splits.size, 2, 'Both Sales records coexist without overwriting');
});

test('Case 13 (Kieu Giang simulation): Pool 5 rooms x 2n; Order 1 CONFIRMED 2 rooms x 2n (avail=3); Order 2 PROPOSED 4 rooms n1 (no deduct + oversell guard on confirm)', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const state = eng.createQuyOmLedgerState();
  const n1 = '2027-04-30';
  const n2 = '2027-05-01';

  eng.applyQuyOmEvent(state, { eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_KG', batchId: 'LE30_4', parentCode: 'KG_P1', roomType: 'Deluxe', totalQuota: 5, dates: [n1, n2] });
  const k1 = eng.buildQuyOmNightKey({ supplierCode: 'KS_KG', batchId: 'LE30_4', parentCode: 'KG_P1', roomKey: 'Deluxe', isoDate: n1 });
  const k2 = eng.buildQuyOmNightKey({ supplierCode: 'KS_KG', batchId: 'LE30_4', parentCode: 'KG_P1', roomKey: 'Deluxe', isoDate: n2 });

  // Order 1 CONFIRMED: 2 rooms x 2 nights -> remaining 3 on both nights
  const o1 = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: 'KG_ORD1',
    supplierCode: 'KS_KG',
    batchId: 'LE30_4',
    parentCode: 'KG_P1',
    childCode: 'KG_ORD1',
    roomType: 'Deluxe',
    roomsCount: 2,
    checkIn: n1,
    checkOut: '2027-05-02'
  });
  assert.equal(o1.applied, true);
  assert.equal(state.nights.get(k1).available, 3);
  assert.equal(state.nights.get(k2).available, 3);

  // Order 2 PROPOSED: 4 rooms on night 1 (NCC has NOT replied) -> does NOT deduct confirmed stock, flags wouldExceedAvailable
  const o2Prop = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_PROPOSED',
    splitId: 'KG_ORD2',
    supplierCode: 'KS_KG',
    batchId: 'LE30_4',
    parentCode: 'KG_P1',
    childCode: 'KG_ORD2',
    roomType: 'Deluxe',
    roomsCount: 4,
    checkIn: n1,
    checkOut: n2
  });
  assert.equal(o2Prop.applied, true);
  assert.equal(o2Prop.wouldExceedAvailable, true);
  assert.equal(state.nights.get(k1).available, 3, 'PROPOSED must NEVER deduct confirmed available stock');
  assert.equal(state.nights.get(k1).proposedPending, 4);

  // If Order 2 tries to confirm 4 rooms when only 3 remain -> OVERSELL_PREVENTED (409)
  const o2Conf = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: 'KG_ORD2',
    supplierCode: 'KS_KG',
    batchId: 'LE30_4',
    parentCode: 'KG_P1',
    childCode: 'KG_ORD2',
    roomType: 'Deluxe',
    roomsCount: 4,
    checkIn: n1,
    checkOut: n2
  });
  assert.equal(o2Conf.applied, false);
  assert.equal(o2Conf.error, 'OVERSELL_PREVENTED');
  assert.equal(state.nights.get(k1).available, 3);

  // Concurrent 2 Sales trying 2 rooms each when 3 remain -> 1st succeeds (avail=1), 2nd blocked (OVERSELL_PREVENTED)
  const c1 = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED', splitId: 'KG_CONC_1', supplierCode: 'KS_KG', batchId: 'LE30_4', parentCode: 'KG_P1', childCode: 'KG_CONC_1', roomType: 'Deluxe', roomsCount: 2, checkIn: n1, checkOut: n2
  });
  const c2 = eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED', splitId: 'KG_CONC_2', supplierCode: 'KS_KG', batchId: 'LE30_4', parentCode: 'KG_P1', childCode: 'KG_CONC_2', roomType: 'Deluxe', roomsCount: 2, checkIn: n1, checkOut: n2
  });
  assert.equal(c1.applied, true);
  assert.equal(c2.applied, false);
  assert.equal(c2.error, 'OVERSELL_PREVENTED');
  assert.equal(state.nights.get(k1).available, 1);
});

test('Case 14 (Out-of-order & Replay Idempotency): Child confirm arriving BEFORE parent email & manual entry converges to 100% identical balances, keys & ledger count', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));

  const evChild = {
    dedupKey: 'qoe_KS_OO_SPLIT_CONFIRMED_C1_2027-03-10_fp1',
    eventType: 'SPLIT_CONFIRMED',
    splitId: 'C1',
    supplierCode: 'KS_OO',
    batchId: 'B1',
    parentCode: 'P1',
    childCode: 'C1',
    roomType: 'Deluxe',
    roomsCount: 2,
    checkIn: '2027-03-10',
    checkOut: '2027-03-12'
  };
  const evParentEmail = {
    dedupKey: 'qoe_KS_OO_PARENT_FUND_INIT_P1_2027-03-10_fp2',
    eventType: 'PARENT_FUND_INIT',
    supplierCode: 'KS_OO',
    batchId: 'B1',
    parentCode: 'P1',
    roomType: 'Deluxe',
    totalQuota: 5,
    dates: ['2027-03-10', '2027-03-11']
  };
  const evParentManual = {
    dedupKey: 'qoe_KS_OO_PARENT_FUND_MANUAL_P1_2027-03-10_fp3',
    eventType: 'PARENT_FUND_MANUAL',
    supplierCode: 'KS_OO',
    batchId: 'B1',
    parentCode: 'P1',
    roomType: 'Deluxe',
    totalQuota: 5,
    dates: ['2027-03-10', '2027-03-11']
  };

  // Run 1: Child BEFORE Parent email BEFORE Manual entry
  const runOutOfOrder = eng.replayQuyOmEvents([evChild, evParentEmail, evParentManual]);
  // Run 2: Normal order (Parent email -> Manual -> Child)
  const runNormal = eng.replayQuyOmEvents([evParentEmail, evParentManual, evChild]);
  // Run 3: Shuffled + full 2x replay of ALL events
  const runReplayed = eng.replayQuyOmEvents([evChild, evParentManual, evParentEmail, evChild, evParentEmail, evParentManual]);

  assert.deepEqual(runOutOfOrder.nightSummary, runNormal.nightSummary);
  assert.deepEqual(runReplayed.nightSummary, runNormal.nightSummary);
  assert.equal(runOutOfOrder.appliedEventCount, 3);
  assert.equal(runNormal.appliedEventCount, 3);
  assert.equal(runReplayed.appliedEventCount, 3, 'Replay must yield identical applied event count (0 duplicates)');
  assert.equal(runReplayed.duplicateEventsIgnored, 3);
  assert.equal(runOutOfOrder.orphanCount, 0);

  const k10 = eng.buildQuyOmNightKey({ supplierCode: 'KS_OO', batchId: 'B1', parentCode: 'P1', roomKey: 'Deluxe', isoDate: '2027-03-10' });
  assert.equal(runOutOfOrder.nightSummary[k10].totalQuota, 5);
  assert.equal(runOutOfOrder.nightSummary[k10].confirmedDeducted, 2);
  assert.equal(runOutOfOrder.nightSummary[k10].available, 3);
});

/* ============================================================================
 * PART C: Rooming list & giao diện quản lý quỹ (Cases 15 - 20)
 * ============================================================================ */

test('Case 15 (Melia Connecting Rooming List): Changing 1 guest inside Connecting preserves stable IDs, bumps version & formats clean 7-column supplier table', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const state = eng.createQuyOmLedgerState();

  eng.applyQuyOmEvent(state, {
    eventType: 'SPLIT_CONFIRMED',
    splitId: '5775138',
    supplierCode: 'KS_MELIA_HUE',
    batchId: 'NOV2026',
    parentCode: 'MELIA_P1',
    childCode: '5775138',
    internalOrderCode: 'TIMESBK1526',
    roomsCount: 3,
    adults: 5,
    checkIn: '2026-11-22',
    checkOut: '2026-11-24',
    deductionBasis: 'physical',
    commercialRoomLines: [{ roomType: 'Two-bedroom Deluxe', qty: 1 }, { roomType: 'Deluxe Twin', qty: 1 }],
    physicalRooms: [
      { physicalRoomId: 'PR1', roomType: 'Deluxe King', connectingGroupId: 'CONN-1', isConnecting: true, guests: [{ guestSlotId: 'G1', fullName: 'Khach A' }, { guestSlotId: 'G2', fullName: 'Khach B' }] },
      { physicalRoomId: 'PR2', roomType: 'Deluxe Twin', connectingGroupId: 'CONN-1', isConnecting: true, guests: [{ guestSlotId: 'G3', fullName: 'Khach C' }] },
      { physicalRoomId: 'PR3', roomType: 'Deluxe Twin', connectingGroupId: null, isConnecting: false, guests: [{ guestSlotId: 'G4', fullName: 'Khach D' }, { guestSlotId: 'G5', fullName: 'Khach E' }] }
    ],
    hotelNote: 'Yeu cau cua thong nhau | NET 2.500.000đ | TIMESBK1526 | CTV: Minh 0905123456'
  });

  // Update 1 guest inside Connecting room PR1 (Khach B -> Khach B Moi)
  const upd = eng.applyQuyOmEvent(state, {
    eventType: 'GUEST_NAMES_UPDATED',
    splitId: '5775138',
    expectedVersion: 1,
    actorEmail: 'sales01@timestravel.vn',
    physicalRooms: [
      { physicalRoomId: 'PR1', roomType: 'Deluxe King', connectingGroupId: 'CONN-1', isConnecting: true, guests: [{ guestSlotId: 'G1', fullName: 'Khach A' }, { guestSlotId: 'G2', fullName: 'Khach B Moi' }] },
      { physicalRoomId: 'PR2', roomType: 'Deluxe Twin', connectingGroupId: 'CONN-1', isConnecting: true, guests: [{ guestSlotId: 'G3', fullName: 'Khach C' }] },
      { physicalRoomId: 'PR3', roomType: 'Deluxe Twin', connectingGroupId: null, isConnecting: false, guests: [{ guestSlotId: 'G4', fullName: 'Khach D' }, { guestSlotId: 'G5', fullName: 'Khach E' }] }
    ]
  });

  assert.equal(upd.applied, true);
  assert.equal(upd.split.roomingVersion, 2);
  assert.equal(upd.split.physicalRooms[0].physicalRoomId, 'PR1');
  assert.equal(upd.split.physicalRooms[0].connectingGroupId, 'CONN-1');
  assert.equal(upd.auditEntry.beforePhysical[0].guests[1].fullName, 'Khach B');
  assert.equal(upd.auditEntry.afterPhysical[0].guests[1].fullName, 'Khach B Moi');

  const rl = eng.formatCleanRoomingListForSupplier([upd.split]);
  assert.deepEqual(rl.columns, [
    'STT',
    'CODE con/cha',
    'Tên khách / TBA',
    'Hạng phòng & Connecting',
    'Check-in/out & số đêm',
    'Số phòng, NL/TE',
    'Ghi chú'
  ]);
  assert.match(rl.rows[0].roomAndConnecting, /Connecting \(CONN-1\): Deluxe King \+ Deluxe Twin/);
  assert.match(rl.rows[0].roomAndConnecting, /Phòng riêng: Deluxe Twin/);
  assert.match(rl.rows[0].guestNames, /Khach B Moi/);
  // Strict PII & NET firewall verification
  assert.equal(/TIMESBK|NET|2\.500\.000|0905123456|CTV/i.test(rl.plainText), false, 'Supplier Rooming List MUST strip 100% NET, TIMESBK & CTV PII');
});

test('Case 16 (The Anam Policy vs Permissive Hotel): Per-NCC requireFullGuestNamesBeforeConfirm blocks TBA for The Anam while allowing TBA for other NCC', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));

  const tbaSplit = {
    splitId: 'ANAM_TBA',
    supplierCode: 'KS_ANAM',
    childCode: 'ANAM_TBA',
    roomType: 'Deluxe King',
    roomsCount: 1,
    adults: 2,
    checkIn: '2026-10-10',
    checkOut: '2026-10-11',
    guests: [{ fullName: 'Khach A' }, { fullName: 'TBA' }]
  };
  const completeSplit = {
    ...tbaSplit,
    guests: [{ fullName: 'Khach A' }, { fullName: 'Khach B' }]
  };

  // The Anam: strict policy -> blocked on TBA, passes when A & B complete
  const anamTba = eng.validateQuyOmGuestPolicy(tbaSplit, { requireFullGuestNamesBeforeConfirm: true });
  assert.equal(anamTba.allowed, false);
  assert.equal(anamTba.code, 'CONFIRM_BLOCKED_TBA_PRESENT');
  const anamOk = eng.validateQuyOmGuestPolicy(completeSplit, { requireFullGuestNamesBeforeConfirm: true });
  assert.equal(anamOk.allowed, true);
  assert.equal(anamOk.hasTba, false);

  // Other hotel: permissive policy -> allows TBA
  const otherTba = eng.validateQuyOmGuestPolicy({ ...tbaSplit, supplierCode: 'KS_OTHER' }, { requireFullGuestNamesBeforeConfirm: false });
  assert.equal(otherTba.allowed, true);
  assert.equal(otherTba.code, 'ALLOWED_WITH_TBA');

  const rlTba = eng.formatCleanRoomingListForSupplier([tbaSplit], { policyBySupplier: { KS_ANAM: { requireFullGuestNamesBeforeConfirm: true } } });
  assert.equal(rlTba.hasTba, true);
  assert.equal(rlTba.warnings.some((w) => w.code === 'CONFIRM_BLOCKED_TBA_PRESENT'), true);
});

test('Case 17 (Kieu Giang Multi-Fund Overlap): Same hotel overlapping dates (Ngay thuong / 30/4 / Phao hoa) isolated by composite nightKey & UI filters', async (t) => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const dom = mountDom('https://ctv.timestravel.vn/#ops', 1280);
  t.after(dom.cleanup);

  const overlapDate = '2027-04-30';
  const kWeekday = eng.buildQuyOmNightKey({ supplierCode: 'KS0010', batchId: 'NGAY_THUONG', parentCode: 'P_WD', roomKey: 'Deluxe Ocean', isoDate: overlapDate });
  const kHoliday = eng.buildQuyOmNightKey({ supplierCode: 'KS0010', batchId: 'LE_30_4', parentCode: 'P_304', roomKey: 'Deluxe Ocean', isoDate: overlapDate });
  const kFireworks = eng.buildQuyOmNightKey({ supplierCode: 'KS0010', batchId: 'PHAO_HOA', parentCode: 'P_FW', roomKey: 'Deluxe Ocean', isoDate: overlapDate });

  assert.equal(new Set([kWeekday, kHoliday, kFireworks]).size, 3, 'All 3 overlapping funds on same hotel & date MUST have distinct composite keys');

  // Verify UI distinguishes batches by composite key and filters cleanly
  const { renderOpsAllotmentRoomingView } = await import(__pUrl('src', 'views', 'ops', 'OpsAllotmentRoomingView.js'));
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const apiCalls = [];
  const allSplits = [
    { splitId: 'S_WD', supplierCode: 'KS0010', hotelName: 'Marriott Da Nang', batchId: 'NGAY_THUONG', batchLabel: 'Ngày thường', parentCode: 'P_WD', childCode: 'C_WD', roomType: 'Deluxe Ocean', roomsCount: 1, adults: 2, checkIn: '2027-04-30', checkOut: '2027-05-01', status: 'CONFIRMED', roomingVersion: 1, guests: [{ fullName: 'Khach WD' }] },
    { splitId: 'S_304', supplierCode: 'KS0010', hotelName: 'Marriott Da Nang', batchId: 'LE_30_4', batchLabel: '30/4', parentCode: 'P_304', childCode: 'C_304', roomType: 'Deluxe Ocean', roomsCount: 2, adults: 4, checkIn: '2027-04-30', checkOut: '2027-05-01', status: 'CONFIRMED', roomingVersion: 1, guests: [{ fullName: 'Khach 30/4' }] },
    { splitId: 'S_FW', supplierCode: 'KS0010', hotelName: 'Marriott Da Nang', batchId: 'PHAO_HOA', batchLabel: 'Pháo hoa', parentCode: 'P_FW', childCode: 'C_FW', roomType: 'Deluxe Ocean', roomsCount: 1, adults: 2, checkIn: '2027-04-30', checkOut: '2027-05-01', status: 'PENDING_CANCEL_CONFIRMATION', roomingVersion: 1, guests: [{ fullName: 'TBA' }] }
  ];

  const view = await renderOpsAllotmentRoomingView(host, {
    doc: dom.doc,
    allotmentApi: {
      request: async (payload) => {
        apiCalls.push(payload);
        const filtered = allSplits.filter((s) => (!payload.supplierCode || s.supplierCode === payload.supplierCode) && (!payload.batchId || s.batchId === payload.batchId));
        return {
          ok: true,
          roleScope: 'staff',
          hotels: [{ supplierCode: 'KS0010', hotelName: 'Marriott Da Nang' }],
          batches: [
            { compositeBatchKey: 'KS0010__NGAY_THUONG__P_WD', supplierCode: 'KS0010', batchId: 'NGAY_THUONG', batchLabel: 'Ngày thường', parentCode: 'P_WD' },
            { compositeBatchKey: 'KS0010__LE_30_4__P_304', supplierCode: 'KS0010', batchId: 'LE_30_4', batchLabel: '30/4', parentCode: 'P_304' },
            { compositeBatchKey: 'KS0010__PHAO_HOA__P_FW', supplierCode: 'KS0010', batchId: 'PHAO_HOA', batchLabel: 'Pháo hoa', parentCode: 'P_FW' }
          ],
          roomTypes: ['Deluxe Ocean'],
          splits: filtered,
          cleanRoomingList: eng.formatCleanRoomingListForSupplier(filtered)
        };
      }
    }
  });

  const batchSel = host.querySelector('[data-quyom-filter="batch"]');
  assert.ok(batchSel);
  assert.equal(batchSel.querySelectorAll('option').length, 4, 'All + 3 distinct batches (Ngay thuong, 30/4, Phao hoa)');
  assert.match(host.textContent, /Đang chờ NCC xác nhận hủy/);

  // Filter strictly to LE_30_4 -> shows ONLY C_304
  batchSel.value = 'LE_30_4';
  batchSel.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(host.querySelectorAll('[data-quyom-split-row]').length, 1);
  assert.ok(host.querySelector('[data-quyom-split-row="S_304"]'));
  view.destroy();
});

test('Case 18 (Copy Version Skew & Honest No-Email-Proof Status): Stale version blocked with diff preview; fresh copy sets COPIED_NO_EMAIL_PROOF (NEVER EMAIL_SENT)', async (t) => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));
  const dom = mountDom('https://ctv.timestravel.vn/#ops', 1280);
  t.after(dom.cleanup);

  const v1Split = { splitId: 'C18', supplierCode: 'KS18', childCode: 'C18', parentCode: 'P18', roomType: 'Deluxe', roomsCount: 1, adults: 1, checkIn: '2027-06-01', checkOut: '2027-06-03', status: 'CONFIRMED', roomingVersion: 1, guests: [{ guestSlotId: 'G1', fullName: 'Nguyen Van A' }] };
  const v2Split = { ...v1Split, roomingVersion: 2, guests: [{ guestSlotId: 'G1', fullName: 'Tran Thi B' }] };

  const rl1 = eng.formatCleanRoomingListForSupplier([v1Split]);
  const rl2 = eng.formatCleanRoomingListForSupplier([v2Split]);
  assert.notEqual(rl1.versionHash, rl2.versionHash);

  // Manager tries to copy stale v1 after Sales updated to v2
  const staleEval = eng.evaluateRoomingCopyAttempt({
    currentVersionHash: rl2.versionHash,
    clientVersionHash: rl1.versionHash,
    hasRealEmailProof: false,
    previousSnapshotRows: rl1.rows,
    currentSnapshotRows: rl2.rows
  });
  assert.equal(staleEval.ok, false);
  assert.equal(staleEval.stale, true);
  assert.equal(staleEval.status, 'STALE_VERSION_BLOCKED');
  assert.equal(staleEval.emailSent, false);
  assert.equal(staleEval.diff.length, 1);
  assert.equal(staleEval.diff[0].before.guestNames, 'Nguyen Van A');
  assert.equal(staleEval.diff[0].after.guestNames, 'Tran Thi B');

  // UI preview modal test: verifies live versionHash, shows clean text, records COPIED_NO_EMAIL_PROOF
  const { renderOpsAllotmentRoomingView } = await import(__pUrl('src', 'views', 'ops', 'OpsAllotmentRoomingView.js'));
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  let serverSplit = v1Split;
  const copiedTexts = [];
  const recordedCopies = [];
  const view = await renderOpsAllotmentRoomingView(host, {
    doc: dom.doc,
    clipboard: { writeText: async (txt) => { copiedTexts.push(txt); } },
    allotmentApi: {
      request: async (payload) => {
        if (payload.action === 'get_rooming_list') {
          const clean = eng.formatCleanRoomingListForSupplier([serverSplit]);
          return { ok: true, roleScope: 'staff', versionHash: clean.versionHash, roomingVersionMax: serverSplit.roomingVersion, hotels: [], batches: [], roomTypes: [], splits: [serverSplit], cleanRoomingList: clean };
        }
        if (payload.action === 'record_rooming_copy') {
          recordedCopies.push(payload);
          return { ok: true, copyStatus: 'COPIED_NO_EMAIL_PROOF', emailSent: false, message: 'Đã sao chép danh sách sạch (chưa có bằng chứng email gửi NCC).' };
        }
        return { ok: true };
      }
    }
  });

  // Sales updates guest name on server while Manager still holds v1!
  serverSplit = v2Split;
  host.querySelector('[data-quyom-copy-btn="1"]').click();
  await new Promise((r) => setTimeout(r, 30));

  assert.ok(host.querySelector('[data-quyom-preview-modal="1"]'));
  assert.ok(host.querySelector('[data-quyom-stale-warning="1"]'), 'Must display stale version warning when server updated to v2');
  assert.match(host.querySelector('[data-quyom-clean-text="1"]').textContent, /Tran Thi B/);

  // Confirm copy of refreshed v2 -> honest COPIED_NO_EMAIL_PROOF status
  host.querySelector('[data-quyom-confirm-copy="1"]').click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(copiedTexts.length, 1);
  assert.equal(recordedCopies.length, 1);
  assert.ok(host.querySelector('[data-quyom-copy-status="COPIED_NO_EMAIL_PROOF"]'));
  view.destroy();
});

test('Case 19 (Multi-Sales Concurrent Edit Conflict, Guest Transfer & CTV vs Staff RBAC via Edge API): 409 VERSION_CONFLICT, atomic transfer, CTV sees 0 internal/NET/guests', async () => {
  const harness = await createInMemoryOpsTestHarness();
  const api = await import(__pUrl('functions', 'api', 'ops-allotment-splits.js'));
  const sales1Auth = await harness.makeStaffBearer('sales01@timestravel.vn');
  const sales2Auth = await harness.makeStaffBearer('sales02@timestravel.vn');
  const ctvCookie = await harness.makeCtvCookie('ctv-case19');

  const postStaff = (auth, body) => api.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-allotment-splits', {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    env: harness.env,
    fetcher: harness.fetcher
  });

  // 1. Mail watcher OFF by default -> blocked with 403!
  const watchRes = await postStaff(sales1Auth, { action: 'ingest_event', sourceType: 'mail_watcher', supplierCode: 'KS19', subject: 'QUỸ ÔM test' });
  assert.equal(watchRes.status, 403);
  assert.equal((await watchRes.json()).error, 'QUY_OM_MAIL_WATCHER_DISABLED');

  // 2. Commit / Voucher fund strictly rejected (400)
  const commitRes = await postStaff(sales1Auth, { action: 'ingest_event', fundType: 'commit', supplierCode: 'KS19' });
  assert.equal(commitRes.status, 400);
  assert.equal((await commitRes.json()).error, 'NON_QUY_OM_FUND_FORBIDDEN');

  // 3. Seed parent pool (4 rooms on 2027-08-10) & confirm 2 splits (S1 and S2)
  const seedRes = await postStaff(sales1Auth, {
    action: 'ingest_event',
    sourceType: 'manual',
    eventType: 'PARENT_FUND_INIT',
    supplierCode: 'KS19',
    hotelName: 'Hotel 19',
    batchId: 'AUG27',
    batchLabel: 'Tháng 8/2027',
    parentCode: 'P19',
    roomType: 'Deluxe',
    totalQuota: 4,
    dates: ['2027-08-10']
  });
  assert.equal(seedRes.status, 200);

  const c1 = await postStaff(sales1Auth, {
    action: 'confirm_split',
    splitId: 'S19_A',
    supplierCode: 'KS19',
    hotelName: 'Hotel 19',
    batchId: 'AUG27',
    parentCode: 'P19',
    childCode: 'C19_A',
    internalOrderCode: 'TIMESBK1901',
    roomType: 'Deluxe',
    roomsCount: 1,
    adults: 2,
    checkIn: '2027-08-10',
    checkOut: '2027-08-11',
    guests: [{ guestSlotId: 'G1', fullName: 'Khach 1' }, { guestSlotId: 'G2', fullName: 'Khach 2' }]
  });
  assert.equal(c1.status, 200);

  const c2 = await postStaff(sales2Auth, {
    action: 'confirm_split',
    splitId: 'S19_B',
    supplierCode: 'KS19',
    hotelName: 'Hotel 19',
    batchId: 'AUG27',
    parentCode: 'P19',
    childCode: 'C19_B',
    internalOrderCode: 'TIMESBK1902',
    roomType: 'Deluxe',
    roomsCount: 1,
    adults: 1,
    checkIn: '2027-08-10',
    checkOut: '2027-08-11',
    guests: [{ guestSlotId: 'G1', fullName: 'Khach 3' }]
  });
  assert.equal(c2.status, 200);

  // 4. Multi-Sales concurrent edit conflict: Sales 1 edits v1 -> v2; Sales 2 submits stale v1 -> 409 VERSION_CONFLICT!
  const edit1 = await postStaff(sales1Auth, {
    action: 'update_guest_names',
    splitId: 'S19_A',
    expectedVersion: 1,
    guests: [{ guestSlotId: 'G1', fullName: 'Khach 1 Updated' }, { guestSlotId: 'G2', fullName: 'Khach 2' }]
  });
  assert.equal(edit1.status, 200);
  const edit1Json = await edit1.json();
  assert.equal(edit1Json.split.roomingVersion, 2);
  assert.equal(edit1Json.inventoryChanged, false);

  const edit2Stale = await postStaff(sales2Auth, {
    action: 'update_guest_names',
    splitId: 'S19_A',
    expectedVersion: 1,
    guests: [{ guestSlotId: 'G1', fullName: 'Overwrite Attempt' }]
  });
  assert.equal(edit2Stale.status, 409);
  const edit2Json = await edit2Stale.json();
  assert.equal(edit2Json.error, 'VERSION_CONFLICT');
  assert.equal(edit2Json.currentVersion, 2);

  // 5. Transfer 1 guest (Khach 2) from S19_A (at v2) -> S19_B atomically without double-counting nights!
  const transferRes = await postStaff(sales1Auth, {
    action: 'update_guest_names',
    splitId: 'S19_A',
    expectedVersion: 2,
    transferToSplitId: 'S19_B',
    transferGuestSlotId: 'G2'
  });
  assert.equal(transferRes.status, 200);
  const transferJson = await transferRes.json();
  assert.equal(transferJson.split.guests.length, 1);
  assert.equal(transferJson.targetSplit.guests.length, 2);
  assert.equal(transferJson.targetSplit.guests[1].fullName, 'Khach 2');

  // 6. RBAC Check: CTV calling write action -> 403 STAFF_ONLY_ACTION
  const ctvWrite = await api.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-allotment-splits', {
      method: 'POST',
      headers: { Cookie: ctvCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'propose_split', supplierCode: 'KS19' })
    }),
    env: harness.env,
    fetcher: harness.fetcher
  });
  assert.equal(ctvWrite.status, 403);
  assert.equal((await ctvWrite.json()).error, 'STAFF_ONLY_ACTION');

  // 7. RBAC Check: CTV calling get_rooming_list -> ONLY public available summary (0 TIMESBK / 0 NET / 0 guests / 0 auditLog!)
  const ctvRead = await api.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ops-allotment-splits?supplierCode=KS19', {
      headers: { Cookie: ctvCookie }
    }),
    env: harness.env,
    fetcher: harness.fetcher
  });
  assert.equal(ctvRead.status, 200);
  const ctvJson = await ctvRead.json();
  const ctvRawStr = JSON.stringify(ctvJson);
  assert.equal(ctvJson.roleScope, 'ctv');
  assert.equal(ctvJson.summary.length, 1);
  assert.equal(ctvJson.summary[0].available, 2, '4 total - 1 (S19_A) - 1 (S19_B) = 2');
  assert.equal('splits' in ctvJson, false);
  assert.equal('auditLog' in ctvJson, false);
  assert.equal(/TIMESBK|P19|C19_A|Khach 1|Khach 2|sales01/i.test(ctvRawStr), false, 'CTV payload must leak ZERO internal codes, parent/child codes, or guest names');

  // 8. Staff sees full rooming list + audit log
  const staffRead = await postStaff(sales1Auth, { action: 'get_rooming_list', supplierCode: 'KS19' });
  const staffJson = await staffRead.json();
  assert.equal(staffJson.roleScope, 'staff');
  assert.equal(staffJson.splits.length, 2);
  assert.ok(staffJson.auditLog.length >= 2);
  assert.equal(staffJson.cleanRoomingList.plainText.includes('TIMESBK'), false);
});

test('Case 20 (Full 4-Dossier E2E Integration Regression: Dream Dragon, Melia, The Anam, Empyrean): Out-of-order + duplicate replay + guest edit + cancel/return + clean Rooming List', async () => {
  const eng = await import(__pUrl('src', 'AllotmentEngine.js'));

  const allEvents = [
    // Out-of-order: Empyrean child B arrives BEFORE parent A!
    { dedupKey: 'e20_emp_b', eventType: 'SPLIT_CONFIRMED', splitId: 'EMP_B', supplierCode: 'KS_EMP', batchId: 'A05', parentCode: 'EMP_A', childCode: 'EMP_B', roomType: 'Deluxe King City', roomsCount: 2, adults: 4, checkIn: '2026-07-30', checkOut: '2026-08-02', guests: [{ fullName: 'Khach Emp A' }, { fullName: 'Khach Emp B' }] },
    { dedupKey: 'e20_emp_a', eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_EMP', batchId: 'A05', parentCode: 'EMP_A', roomType: 'Deluxe King City', totalQuota: 4, dates: ['2026-07-30', '2026-07-31', '2026-08-01'] },
    { dedupKey: 'e20_emp_twin', eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_EMP', batchId: 'A05', parentCode: 'EMP_A', roomType: 'Twin Ocean Balcony', totalQuota: 2, dates: [] },

    // Dream Dragon: parent + 145450 confirmed + guest swap A -> B + duplicate UNC forward
    { dedupKey: 'e20_dd_p', eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_DD', batchId: 'DEC26', parentCode: 'DD_P', roomType: 'Deluxe', totalQuota: 5, dates: ['2026-12-11', '2026-12-12'] },
    { dedupKey: 'e20_dd_c', eventType: 'SPLIT_CONFIRMED', splitId: '145450', supplierCode: 'KS_DD', batchId: 'DEC26', parentCode: 'DD_P', childCode: '145450', internalOrderCode: 'TIMESBK2001', roomType: 'Deluxe', roomsCount: 1, adults: 2, checkIn: '2026-12-11', checkOut: '2026-12-13', totalAmountVnd: 3650000, guests: [{ guestSlotId: 'G1', fullName: 'Khach A' }] },
    { dedupKey: 'e20_dd_unc', eventType: 'UNC_PAYMENT_SENT', splitId: '145450', supplierCode: 'KS_DD', uncRef: 'UNC_DD_20', amountVnd: 3650000 },
    { dedupKey: 'e20_dd_swap', eventType: 'GUEST_NAMES_UPDATED', splitId: '145450', expectedVersion: 1, guests: [{ guestSlotId: 'G1', fullName: 'Khach B' }] },

    // Melia Vinpearl Hue: Connecting + 4 milestones
    { dedupKey: 'e20_mel_p', eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_MEL', batchId: 'NOV26', parentCode: 'MEL_P', roomType: 'Deluxe', totalQuota: 6, dates: ['2026-11-22', '2026-11-23'] },
    {
      dedupKey: 'e20_mel_c', eventType: 'SPLIT_CONFIRMED', splitId: '5775138', supplierCode: 'KS_MEL', batchId: 'NOV26', parentCode: 'MEL_P', childCode: '5775138', internalOrderCode: 'TIMESBK2002',
      roomType: 'Deluxe', roomsCount: 3, adults: 5, checkIn: '2026-11-22', checkOut: '2026-11-24', deductionBasis: 'physical',
      commercialRoomLines: [{ roomType: 'Two-bedroom Deluxe', qty: 1 }, { roomType: 'Deluxe Twin', qty: 1 }],
      physicalRooms: [
        { physicalRoomId: 'PR1', roomType: 'Deluxe King', connectingGroupId: 'CONN-1', isConnecting: true, guests: ['M1', 'M2'] },
        { physicalRoomId: 'PR2', roomType: 'Deluxe Twin', connectingGroupId: 'CONN-1', isConnecting: true, guests: ['M3'] },
        { physicalRoomId: 'PR3', roomType: 'Deluxe Twin', connectingGroupId: null, isConnecting: false, guests: ['M4', 'M5'] }
      ]
    },
    { dedupKey: 'e20_mel_ls', eventType: 'GUEST_LIST_SENT', splitId: '5775138', supplierCode: 'KS_MEL' },
    { dedupKey: 'e20_mel_lr', eventType: 'GUEST_LIST_RECEIVED', splitId: '5775138', supplierCode: 'KS_MEL' },
    { dedupKey: 'e20_mel_pay', eventType: 'PAYMENT_CONFIRMED', splitId: '5775138', supplierCode: 'KS_MEL' },

    // The Anam: strict full-name policy satisfied with A & B
    { dedupKey: 'e20_anam_p', eventType: 'PARENT_FUND_INIT', supplierCode: 'KS_ANAM', batchId: 'OCT26', parentCode: 'ANAM_P', roomType: 'Deluxe King', totalQuota: 3, dates: ['2026-10-10'] },
    { dedupKey: 'e20_anam_c', eventType: 'SPLIT_CONFIRMED', splitId: 'ANAM_01', supplierCode: 'KS_ANAM', batchId: 'OCT26', parentCode: 'ANAM_P', childCode: 'ANAM_01', internalOrderCode: 'TIMESBK2003', roomType: 'Deluxe King', roomsCount: 1, adults: 2, checkIn: '2026-10-10', checkOut: '2026-10-11', guests: [{ fullName: 'Anam A' }, { fullName: 'Anam B' }] },

    // Duplicate replay of earlier events (must be ignored!)
    { dedupKey: 'e20_dd_unc', eventType: 'UNC_PAYMENT_SENT', splitId: '145450', supplierCode: 'KS_DD', uncRef: 'UNC_DD_20', amountVnd: 3650000 },
    { dedupKey: 'e20_emp_b', eventType: 'SPLIT_CONFIRMED', splitId: 'EMP_B', supplierCode: 'KS_EMP', batchId: 'A05', parentCode: 'EMP_A', childCode: 'EMP_B', roomType: 'Deluxe King City', roomsCount: 2, checkIn: '2026-07-30', checkOut: '2026-08-02' },

    // Cancel & return Empyrean B back to A
    { dedupKey: 'e20_emp_can_req', eventType: 'CANCEL_REQUESTED', splitId: 'EMP_B', supplierCode: 'KS_EMP' },
    { dedupKey: 'e20_emp_can_ok', eventType: 'CANCEL_CONFIRMED', splitId: 'EMP_B', supplierCode: 'KS_EMP' }
  ];

  const run = eng.replayQuyOmEvents(allEvents, {
    policiesBySupplier: { KS_ANAM: { requireFullGuestNamesBeforeConfirm: true } }
  });

  // Verify exact final balances across all 4 dossiers
  assert.equal(run.duplicateEventsIgnored, 2, '2 replayed events strictly ignored (0 duplicates applied)');
  assert.equal(run.orphanCount, 0, '0 unmatched orphan splits remaining');
  assert.equal(run.appliedEventCount, allEvents.length - 2);

  // Empyrean returned to 4/4 on all 3 nights + Twin Ocean Balcony stays CHỜ
  for (const dt of ['2026-07-30', '2026-07-31', '2026-08-01']) {
    const k = eng.buildQuyOmNightKey({ supplierCode: 'KS_EMP', batchId: 'A05', parentCode: 'EMP_A', roomKey: 'Deluxe King City', isoDate: dt });
    assert.equal(run.nightSummary[k].available, 4);
  }
  assert.equal(run.state.unscheduledPools.size, 1);

  // Dream Dragon: 5 - 1 = 4 on both nights, payment 3,650,000 once, guest = Khach B at v2
  const kDd11 = eng.buildQuyOmNightKey({ supplierCode: 'KS_DD', batchId: 'DEC26', parentCode: 'DD_P', roomKey: 'Deluxe', isoDate: '2026-12-11' });
  assert.equal(run.nightSummary[kDd11].available, 4);
  assert.equal(run.state.splits.get('145450').payment.paidAmountVnd, 3650000);
  assert.equal(run.state.splits.get('145450').roomingVersion, 2);
  assert.equal(run.state.splits.get('145450').guests[0].fullName, 'Khach B');

  // Melia: 6 - 3 = 3 physical rooms on both nights (6 physical room-nights)
  const kMel22 = eng.buildQuyOmNightKey({ supplierCode: 'KS_MEL', batchId: 'NOV26', parentCode: 'MEL_P', roomKey: 'Deluxe', isoDate: '2026-11-22' });
  assert.equal(run.nightSummary[kMel22].available, 3);
  assert.equal(run.state.splits.get('5775138').milestones.PAYMENT_CONFIRMED.status, 'DONE');

  // The Anam: 3 - 1 = 2
  const kAnam10 = eng.buildQuyOmNightKey({ supplierCode: 'KS_ANAM', batchId: 'OCT26', parentCode: 'ANAM_P', roomKey: 'Deluxe King', isoDate: '2026-10-10' });
  assert.equal(run.nightSummary[kAnam10].available, 2);

  // Export final clean Rooming List (excludes cancelled EMP_B, strips 100% TIMESBK/NET/CTV PII)
  const activeSplits = Array.from(run.state.splits.values());
  const rl = eng.formatCleanRoomingListForSupplier(activeSplits, {
    policyBySupplier: { KS_ANAM: { requireFullGuestNamesBeforeConfirm: true } }
  });
  assert.equal(rl.rows.length, 3, '3 active bookings (Dream Dragon, Melia, The Anam); cancelled Empyrean B excluded');
  assert.equal(rl.plainText.includes('TIMESBK'), false);
  assert.equal(rl.plainText.includes('UNC_DD_20'), false);
  assert.equal(rl.plainText.includes('3.650.000'), false);
  assert.match(rl.versionHash, /^rlv_[0-9a-f]{8}$/);
});

test('Edge API full lifecycle: propose_split -> confirm_split (anti-oversell 409) -> cancel_split (pending vs confirmed) -> record_rooming_copy (stale 409 & honest COPIED_NO_EMAIL_PROOF)', async () => {
  const harness = await createInMemoryOpsTestHarness();
  const api = await import(__pUrl('functions', 'api', 'ops-allotment-splits.js'));
  const auth = await harness.makeStaffBearer('manager@timestravel.vn');

  const post = (body) => api.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-allotment-splits', {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }),
    env: harness.env,
    fetcher: harness.fetcher
  });

  // Seed 3 rooms on 2027-09-01..09-02
  await post({
    action: 'ingest_event',
    sourceType: 'email',
    eventType: 'PARENT_FUND_INIT',
    supplierCode: 'KS_API',
    hotelName: 'API Test Hotel',
    batchId: 'SEP27',
    batchLabel: 'Quốc khánh 2/9',
    parentCode: 'P_API',
    roomType: 'Suite',
    totalQuota: 3,
    dates: ['2027-09-01', '2027-09-02'],
    subject: 'QUỸ ÔM 3 Suite 01-03/09/2027'
  });

  // Propose 2 rooms -> does NOT deduct confirmed available
  const propRes = await post({
    action: 'propose_split',
    splitId: 'SP_1',
    supplierCode: 'KS_API',
    batchId: 'SEP27',
    parentCode: 'P_API',
    childCode: 'C_1',
    roomType: 'Suite',
    roomsCount: 2,
    adults: 4,
    checkIn: '2027-09-01',
    checkOut: '2027-09-03',
    guests: [{ fullName: 'Khach API 1' }, { fullName: 'Khach API 2' }]
  });
  assert.equal(propRes.status, 200);
  const nk1 = 'KS_API__SEP27__P_API__suite__2027-09-01';
  assert.equal(harness.store.get(`ops_allotment_nights/${nk1}`).available, 3, 'propose_split must NOT deduct available');

  // Confirm SP_1 (2 rooms) -> available drops to 1
  const conf1 = await post({ action: 'confirm_split', splitId: 'SP_1' });
  assert.equal(conf1.status, 200);
  assert.equal(harness.store.get(`ops_allotment_nights/${nk1}`).available, 1);

  // Confirm SP_2 (2 rooms when only 1 left) -> 409 OVERSELL_PREVENTED
  const conf2 = await post({
    action: 'confirm_split',
    splitId: 'SP_2',
    supplierCode: 'KS_API',
    batchId: 'SEP27',
    parentCode: 'P_API',
    childCode: 'C_2',
    roomType: 'Suite',
    roomsCount: 2,
    checkIn: '2027-09-01',
    checkOut: '2027-09-03'
  });
  assert.equal(conf2.status, 409);
  assert.equal((await conf2.json()).error, 'OVERSELL_PREVENTED');

  // Record copy with stale hash -> 409 STALE_VERSION_WARNING; with fresh hash -> COPIED_NO_EMAIL_PROOF
  const listRes = await post({ action: 'get_rooming_list', supplierCode: 'KS_API' });
  const listJson = await listRes.json();
  const staleCopy = await post({ action: 'record_rooming_copy', supplierCode: 'KS_API', clientVersionHash: 'rlv_stale000' });
  assert.equal(staleCopy.status, 409);
  const freshCopy = await post({ action: 'record_rooming_copy', supplierCode: 'KS_API', clientVersionHash: listJson.versionHash });
  assert.equal(freshCopy.status, 200);
  const freshJson = await freshCopy.json();
  assert.equal(freshJson.copyStatus, 'COPIED_NO_EMAIL_PROOF');
  assert.equal(freshJson.emailSent, false);

  // Cancel SP_1: pending keeps avail=1, confirmed returns exact 2 rooms -> avail=3
  const canPend = await post({ action: 'cancel_split', splitId: 'SP_1', cancelStage: 'pending' });
  assert.equal(canPend.status, 200);
  assert.equal(harness.store.get(`ops_allotment_nights/${nk1}`).available, 1);

  const canConf = await post({ action: 'cancel_split', splitId: 'SP_1', cancelStage: 'confirmed' });
  assert.equal(canConf.status, 200);
  assert.equal(harness.store.get(`ops_allotment_nights/${nk1}`).available, 3);
});

test('Hygiene Guard: Zero Unicode Emoji & Zero External CDN across all 4 owned Batch 4 Quy Om files', () => {
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;
  const owned = [
    ['src', 'AllotmentEngine.js'],
    ['functions', 'api', 'ops-allotment-splits.js'],
    ['src', 'views', 'ops', 'OpsAllotmentRoomingView.js'],
    ['tests', 'v6831_quyom_20cases.test.cjs']
  ];
  for (const rel of owned) {
    const src = fs.readFileSync(__pRepo(...rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Disallowed Unicode Emoji found in ${rel.join('/')}`);
    assert.equal(cdnRx.test(src), false, `Disallowed external CDN URL found in ${rel.join('/')}`);
  }
});
