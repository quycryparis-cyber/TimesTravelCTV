'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

const LIVE_RECONCILE_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';

function makeRsa(kid = 'kid-v6107-fin-rbac') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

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

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    RECONCILE_2027_SHEET_ID: LIVE_RECONCILE_SHEET_ID,
    ...extra
  };
}

function makeReq(url, jwt, body, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(edgeAuth, pubJwk, { sheetHeaderValues = null, sheetFormulaValues = null } = {}) {
  const docs = new Map();
  const sheetsBatchUpdates = [];
  const sheetsBatchGets = [];
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listCol = (col) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${col}/`)) out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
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
      updateTime: '2027-03-10T03:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6107-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchGet')) {
      sheetsBatchGets.push({ url, method });
      return new Response(
        JSON.stringify({
          spreadsheetId: LIVE_RECONCILE_SHEET_ID,
          valueRanges: [
            { range: 'headers', values: sheetHeaderValues || [] },
            { range: 'samples', values: sheetFormulaValues || [] }
          ]
        }),
        { status: 200 }
      );
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchUpdate')) {
      const payload = JSON.parse(init.body || '{}');
      sheetsBatchUpdates.push({ url, payload });
      return new Response(
        JSON.stringify({
          spreadsheetId: LIVE_RECONCILE_SHEET_ID,
          totalUpdatedCells: Array.isArray(payload.data) ? payload.data.length : 0,
          totalUpdatedRows: 1
        }),
        { status: 200 }
      );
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
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const docPrefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(docPrefix)) {
      const rest = url.slice(docPrefix.length);
      const [pathPart] = rest.split('?');
      const segs = pathPart.split('/').map((s) => decodeURIComponent(s));
      if (segs.length === 1 && method === 'GET') {
        const col = segs[0];
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) list.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (segs.length === 2 && method === 'GET') {
        const rel = `${segs[0]}/${segs[1]}`;
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${url}` }), { status: 404 });
  }

  return { docs, sheetsBatchUpdates, sheetsBatchGets, setDoc, getDoc, listCol, fetcher };
}

async function seedActors(edgeAuth, plat, pem, kid, { activeDataEnv = 'pilot', killSwitchFinanceWrite = false } = {}) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv,
    killSwitchFinanceWrite,
    financeLiveConfig: { killSwitchFinanceWrite }
  });
  plat.setDoc('portal_admins/nv005@timestravel.vn', {
    email: 'nv005@timestravel.vn',
    name: 'Kế toán Lan Anh',
    staffId: 'NV005',
    staffRole: 'ops_accountant',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, ops_finance: true }
  });
  plat.setDoc('portal_admins/nv006@timestravel.vn', {
    email: 'nv006@timestravel.vn',
    name: 'Kế toán Thuế NV006',
    staffId: 'NV006',
    staffRole: 'accountant_tax',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, col_BK: true, ops_vat_only: true }
  });
  plat.setDoc('portal_admins/nv007@timestravel.vn', {
    email: 'nv007@timestravel.vn',
    name: 'Phương Linh NV007',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, col_BL: true, ops_payment_only: true }
  });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Mai Khánh Linh',
    staffRole: 'founder',
    branch: 'Hà Nội',
    active: true,
    permissions: { ops_access: true }
  });
  plat.setDoc('portal_admins/manager@timestravel.vn', {
    email: 'manager@timestravel.vn',
    name: 'Quản lý Chi nhánh',
    staffRole: 'manager',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, ops_finance: true }
  });
  plat.setDoc('portal_admins/sales@timestravel.vn', {
    email: 'sales@timestravel.vn',
    name: 'Sales A',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true }
  });

  return {
    nv005Jwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv005', email: 'nv005@timestravel.vn' }),
    pilotLanAnhJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_pilot_la', email: 'dieuhanh.timestravel@gmail.com' }),
    nv006Jwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv006', email: 'nv006@timestravel.vn' }),
    nv007Jwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv007', email: 'nv007@timestravel.vn' }),
    founderJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_founder', email: 'founder@timestravel.vn' }),
    superAdminJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true }),
    managerJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_mgr', email: 'manager@timestravel.vn' }),
    salesJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_sales', email: 'sales@timestravel.vn' })
  };
}

function makeStandardCompanyHeaderRow() {
  const row = new Array(24).fill('');
  row[8] = 'NỘI DUNG'; // I
  row[9] = 'BÚT TOÁN'; // J
  row[11] = 'Mã xác nhận'; // L
  row[12] = 'Gợi ý'; // M
  row[13] = 'Mục thu chi'; // N
  row[14] = 'Ghi chú'; // O
  row[20] = 'Mã phiếu Web'; // U
  row[21] = 'Trạng thái đồng bộ'; // V
  return row;
}

function makePlTwoRowMergedHeaders() {
  const r1 = new Array(32).fill('');
  const r2 = new Array(32).fill('');
  r1[8] = 'NỘI DUNG'; // I
  r1[9] = 'BÚT TOÁN'; // J
  r1[22] = 'ĐỐI SOÁT'; // W group header
  r2[22] = 'Mã xác nhận'; // W
  r2[23] = 'Gợi ý'; // X
  r2[24] = 'Mục thu chi'; // Y
  r2[25] = 'Ghi chú'; // Z
  r1[28] = 'WEB SYNC'; // AC group header
  r2[28] = 'Mã phiếu Web'; // AC
  r2[29] = 'Trạng thái đồng bộ'; // AD
  return [r1, r2];
}

test('v6.10.7 [TC01]: Strict 3-set RBAC matrix (NV005 / Founder / NV007 / NV006 / Sales / Manager / Pilot Persona) + 403 before 423 kill-switch', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const actors = await seedActors(edgeAuth, plat, pem, kid);

  const callVouchers = (jwt, body, extraHeaders = {}) => vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, body, extraHeaders),
    env,
    fetcher: plat.fetcher
  });

  // 1) Set 1 (LAN_ANH_OUTSIDE_VOUCHER_ACTIONS): ONLY NV005 (and pilot Lan Anh on pilot) allowed; ALL others -> 403
  const createPcPayload = {
    action: 'create',
    voucher: {
      voucherType: 'PC',
      amount: 5000000,
      category30: 'Thuê văn phòng',
      accountGroup: 'COMPANY_BANK',
      voucherDate: '2027-02-01',
      reason: 'Thuê văn phòng tháng 2'
    }
  };
  const createPtPayload = {
    action: 'create_receipt',
    voucher: {
      voucherType: 'PT',
      amount: 2000000,
      category30: 'Thu khác',
      accountGroup: 'COMPANY_BANK',
      voucherDate: '2027-02-01',
      reason: 'Thu hoàn cọc điện nước'
    }
  };

  for (const [label, jwt, hdrs] of [
    ['NV007', actors.nv007Jwt, {}],
    ['NV006', actors.nv006Jwt, {}],
    ['Founder', actors.founderJwt, {}],
    ['SuperAdmin', actors.superAdminJwt, {}],
    ['Manager', actors.managerJwt, {}],
    ['Sales', actors.salesJwt, {}],
    ['PilotPersonaAccountant', actors.superAdminJwt, { 'X-TT-Pilot-Persona': 'accountant' }],
    ['PilotPersonaFounder', actors.superAdminJwt, { 'X-TT-Pilot-Persona': 'founder' }]
  ]) {
    const rPc = await callVouchers(jwt, createPcPayload, hdrs);
    assert.equal(rPc.status, 403, `${label} must receive 403 on outside PC create`);
    const rPt = await callVouchers(jwt, createPtPayload, hdrs);
    assert.equal(rPt.status, 403, `${label} must receive 403 on outside PT create_receipt`);
  }

  // NV005 succeeds creating outside PC & PT; Pilot Lan Anh succeeds on pilot
  const nv005PcRes = await callVouchers(actors.nv005Jwt, createPcPayload);
  assert.equal(nv005PcRes.status, 200);
  const nv005Pc = await nv005PcRes.json();
  const pcNo = nv005Pc.voucherNo;
  assert.ok(pcNo.startsWith('PC'));

  const pilotLaPtRes = await callVouchers(actors.pilotLanAnhJwt, createPtPayload);
  assert.equal(pilotLaPtRes.status, 200);

  // 2) Set 2 (FOUNDER_PAYMENT_APPROVAL_ACTIONS): ONLY Founder/SuperAdmin allowed; ALL others -> 403
  for (const [label, jwt, hdrs] of [
    ['NV005', actors.nv005Jwt, {}],
    ['NV007', actors.nv007Jwt, {}],
    ['NV006', actors.nv006Jwt, {}],
    ['Manager', actors.managerJwt, {}],
    ['Sales', actors.salesJwt, {}],
    ['PilotPersonaFounder', actors.superAdminJwt, { 'X-TT-Pilot-Persona': 'founder' }]
  ]) {
    const rApp = await callVouchers(jwt, { action: 'approve_payment_voucher', voucherNo: pcNo, decision: 'approve' }, hdrs);
    assert.equal(rApp.status, 403, `${label} must receive 403 on approve_payment_voucher`);
    const body = await rApp.json();
    assert.equal(body.error, 'PAYMENT_VOUCHER_APPROVAL_FOUNDER_ONLY');
  }

  // Founder approves -> 200
  const founderApproveRes = await callVouchers(actors.founderJwt, {
    action: 'approve_payment_voucher',
    voucherNo: pcNo,
    decision: 'approve',
    approvalNote: 'Founder duyệt chi văn phòng'
  });
  assert.equal(founderApproveRes.status, 200);

  // 3) Set 3 (NV007_DISBURSEMENT_ACTIONS): ONLY NV007 Phuong Linh allowed; ALL others -> 403
  for (const [label, jwt, hdrs] of [
    ['NV005', actors.nv005Jwt, {}],
    ['NV006', actors.nv006Jwt, {}],
    ['Founder', actors.founderJwt, {}],
    ['SuperAdmin', actors.superAdminJwt, {}],
    ['Manager', actors.managerJwt, {}],
    ['Sales', actors.salesJwt, {}],
    ['PilotPersonaPayment', actors.superAdminJwt, { 'X-TT-Pilot-Persona': 'accountant_payment' }]
  ]) {
    const rDisb = await callVouchers(jwt, {
      action: 'mark_pc_transferred',
      voucherNo: pcNo,
      uncRef: 'UNC-20270201-01'
    }, hdrs);
    assert.equal(rDisb.status, 403, `${label} must receive 403 on mark_pc_transferred`);
    const body = await rDisb.json();
    assert.equal(body.error, 'PAYMENT_DISBURSEMENT_NV007_ONLY');
  }

  // 4) Kill-Switch 423: RBAC 403 MUST execute BEFORE killSwitchFinanceWrite 423 across all 3 sets
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'pilot',
    killSwitchFinanceWrite: true,
    financeLiveConfig: { killSwitchFinanceWrite: true }
  });

  // Authorized actors get 423
  assert.equal((await callVouchers(actors.nv005Jwt, createPcPayload)).status, 423);
  assert.equal((await callVouchers(actors.founderJwt, { action: 'approve_payment_voucher', voucherNo: pcNo, decision: 'approve' })).status, 423);
  assert.equal((await callVouchers(actors.nv007Jwt, { action: 'mark_pc_transferred', voucherNo: pcNo, uncRef: 'UNC-KS' })).status, 423);

  // Unauthorized actors STILL get 403 (NEVER 423!)
  assert.equal((await callVouchers(actors.nv007Jwt, createPcPayload)).status, 403);
  assert.equal((await callVouchers(actors.nv005Jwt, { action: 'approve_payment_voucher', voucherNo: pcNo, decision: 'approve' })).status, 403);
  assert.equal((await callVouchers(actors.founderJwt, { action: 'mark_pc_transferred', voucherNo: pcNo, uncRef: 'UNC-KS' })).status, 403);
});

test('v6.10.7 [TC02]: Server forces pending_approval on outside PC, blocks unapproved NV007 disburse (409), keeps actualPaid untouched until bank debit matches statementDate, and marks SUPPLIER_FUND_OFFSET non-cash', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const actors = await seedActors(edgeAuth, plat, pem, kid);

  plat.setDoc('ops_orders/TIMESBK7701', {
    orderCode: 'TIMESBK7701',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 10000000,
    actualReceived: 10000000,
    totalPayable: 8000000,
    actualPaid: 0
  });

  const callVouchers = (jwt, body) => vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, body),
    env,
    fetcher: plat.fetcher
  });
  const callReconcile = (jwt, body) => reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, body),
    env,
    fetcher: plat.fetcher
  });

  // 1) Client attempts to spoof approvalStatus='approved', disbursementStatus='matched_paid', statementDate='2027-02-01'
  const createRes = await callVouchers(actors.nv005Jwt, {
    action: 'create',
    voucher: {
      voucherType: 'PC',
      amount: 6500000,
      category30: 'Thuê văn phòng',
      accountGroup: 'COMPANY_BANK',
      voucherDate: '2027-02-05',
      statementDate: '2027-02-01',
      approvalStatus: 'approved',
      disbursementStatus: 'matched_paid',
      reason: 'Chi tiền điện văn phòng'
    }
  });
  assert.equal(createRes.status, 200);
  const pc1 = (await createRes.json()).voucher;
  assert.equal(pc1.approvalStatus, 'pending_approval', 'Server must ignore client approvalStatus and force pending_approval');
  assert.equal(pc1.disbursementStatus, 'unpaid', 'Server must force disbursementStatus=unpaid');
  assert.equal(pc1.voucherDate, '2027-02-05', 'Editable voucherDate preserved');
  assert.equal(pc1.statementDate, '', 'Read-only statementDate must start empty (Chờ sao kê)');
  assert.equal(pc1.statementDateLabel, 'Chờ sao kê');

  // 2) NV007 cannot disburse PC before Founder approval -> 409 PC_NOT_APPROVED_BY_FOUNDER
  const unapprovedRes = await callVouchers(actors.nv007Jwt, {
    action: 'mark_pc_transferred',
    voucherNo: pc1.voucherNo,
    uncRef: 'UNC-EARLY-01'
  });
  assert.equal(unapprovedRes.status, 409);
  assert.equal((await unapprovedRes.json()).error, 'PC_NOT_APPROVED_BY_FOUNDER');

  // 3) Founder rejects a second PC -> NV007 still gets 409 PC_NOT_APPROVED_BY_FOUNDER & Founder cannot re-approve
  const pc2 = (await (await callVouchers(actors.nv005Jwt, {
    action: 'create',
    voucher: { voucherType: 'PC', amount: 1500000, category30: 'Văn phòng & dịch vụ', accountGroup: 'COMPANY_BANK', voucherDate: '2027-02-06' }
  })).json()).voucher;
  const rejRes = await callVouchers(actors.founderJwt, {
    action: 'approve_payment_voucher',
    voucherNo: pc2.voucherNo,
    decision: 'reject',
    approvalNote: 'Chưa đủ chứng từ kèm theo'
  });
  assert.equal(rejRes.status, 200);
  const rejJson = await rejRes.json();
  assert.equal(rejJson.approvalStatus, 'rejected');
  assert.equal(rejJson.voucher.approvedBy, 'founder@timestravel.vn');
  assert.equal((await callVouchers(actors.nv007Jwt, { action: 'mark_pc_transferred', voucherNo: pc2.voucherNo, uncRef: 'UNC-REJ' })).status, 409);
  assert.equal((await callVouchers(actors.founderJwt, { action: 'approve_payment_voucher', voucherNo: pc2.voucherNo, decision: 'approve' })).status, 409);

  // 4) Founder approves PC1 -> approved_waiting_payment + audit log
  const appRes = await callVouchers(actors.founderJwt, {
    action: 'approve_payment_voucher',
    voucherNo: pc1.voucherNo,
    decision: 'approve',
    approvalNote: 'Duyệt chi tiền điện'
  });
  assert.equal(appRes.status, 200);
  const appJson = await appRes.json();
  assert.equal(appJson.approvalStatus, 'approved_waiting_payment');
  assert.equal(appJson.voucher.approvedBy, 'founder@timestravel.vn');
  assert.ok(appJson.voucher.approvedAt);
  assert.equal(appJson.voucher.approvalNote, 'Duyệt chi tiền điện');

  // 5) NV007 disburses approved PC1 -> transferred_waiting_statement (NEVER matched_paid, NEVER increments actualPaid!)
  const disbRes = await callVouchers(actors.nv007Jwt, {
    action: 'mark_pc_transferred',
    voucherNo: pc1.voucherNo,
    uncRef: 'UNC-20270206-999',
    uncFileId: 'drive_unc_file_001',
    transferredAt: '2027-02-06T09:15:00Z'
  });
  assert.equal(disbRes.status, 200);
  const disbJson = await disbRes.json();
  assert.equal(disbJson.disbursementStatus, 'transferred_waiting_statement');
  assert.equal(disbJson.disbursementStatusLabel, 'Đã chuyển – chờ sao kê');
  assert.equal(disbJson.waitingBankStatement, true);
  assert.equal(disbJson.actualPaidUpdated, false);
  assert.equal(disbJson.voucher.uncRef, 'UNC-20270206-999');
  assert.equal(disbJson.voucher.uncFileId, 'drive_unc_file_001');
  assert.equal(disbJson.voucher.transferredBy, 'nv007@timestravel.vn');
  assert.equal(disbJson.voucher.statementDate, '');
  assert.equal(plat.getDoc('ops_orders/TIMESBK7701').actualPaid, 0);

  // 6) Bank statement debit (OUT) matches PC1 via import_transactions -> upgrades to matched_paid + writes statementDate
  const stmtRes = await callReconcile(actors.nv005Jwt, {
    action: 'import_transactions',
    transactions: [{
      direction: 'OUT',
      amount: 6500000,
      txDate: '2027-02-07',
      txRef: 'UNC-20270206-999',
      bankAccount: 'TCB-CTY',
      accountGroup: 'COMPANY_BANK',
      description: `UNC-20270206-999 thanh toan ${pc1.voucherNo}`
    }]
  });
  assert.equal(stmtRes.status, 200);
  const stmtJson = await stmtRes.json();
  assert.equal(stmtJson.matchedOutsidePaymentVouchers.length, 1);
  const matchedPc = plat.getDoc(`ops_vouchers_cash/${pc1.voucherNo}`);
  assert.equal(matchedPc.disbursementStatus, 'matched_paid');
  assert.equal(matchedPc.statementDate, '2027-02-07');
  assert.equal(matchedPc.waitingBankStatement, false);
  assert.ok(matchedPc.linkedBankTxId);

  // 7) Explicit allocate match path on a second approved+transferred outside PC
  const pc3 = (await (await callVouchers(actors.nv005Jwt, {
    action: 'create',
    voucher: { voucherType: 'PC', amount: 2200000, category30: 'Văn phòng & dịch vụ', accountGroup: 'COMPANY_BANK', voucherDate: '2027-02-08' }
  })).json()).voucher;
  assert.equal((await callVouchers(actors.founderJwt, { action: 'approve_payment_voucher', voucherNo: pc3.voucherNo, decision: 'approve' })).status, 200);
  assert.equal((await callVouchers(actors.nv007Jwt, { action: 'mark_pc_transferred', voucherNo: pc3.voucherNo, uncRef: 'UNC-MANUAL-3' })).status, 200);
  plat.setDoc('ops_bank_transactions/tx_pilot_OUT_MANUAL_3', {
    txId: 'tx_pilot_OUT_MANUAL_3',
    dataEnv: 'pilot',
    direction: 'OUT',
    amount: 2200000,
    allocatedAmount: 0,
    remainingAmount: 2200000,
    status: 'unallocated',
    txDate: '2027-02-09',
    txRef: 'FT270209M3'
  });
  const allocMatchRes = await callReconcile(actors.nv005Jwt, {
    action: 'allocate',
    txId: 'tx_pilot_OUT_MANUAL_3',
    voucherNo: pc3.voucherNo
  });
  assert.equal(allocMatchRes.status, 200);
  const pc3After = plat.getDoc(`ops_vouchers_cash/${pc3.voucherNo}`);
  assert.equal(pc3After.disbursementStatus, 'matched_paid');
  assert.equal(pc3After.statementDate, '2027-02-09');

  // 8) SUPPLIER_FUND_OFFSET marks isCostAllocationOnly: true, createsBankCashflow: false
  const offsetRes = await callVouchers(actors.nv005Jwt, {
    action: 'create',
    voucher: {
      voucherType: 'PC',
      amount: 3000000,
      category30: 'Bù trừ công nợ/quỹ',
      accountGroup: 'SUPPLIER_FUND_OFFSET',
      voucherDate: '2027-02-10'
    }
  });
  assert.equal(offsetRes.status, 200);
  const offsetV = (await offsetRes.json()).voucher;
  assert.equal(offsetV.isCostAllocationOnly, true);
  assert.equal(offsetV.createsBankCashflow, false);
  assert.equal(offsetV.createsBankStatement, false);
});

test('v6.10.7 [TC03]: NV007 blocked 403 OUTSIDE_ADVANCE_FORBIDDEN_FOR_NV007 on outside staff_advance while order-linked Payment Hub flows stay green', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const actors = await seedActors(edgeAuth, plat, pem, kid);

  plat.setDoc('ops_orders/TIMESBK9901', {
    orderCode: 'TIMESBK9901',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 10000000,
    actualReceived: 10000000,
    totalPayable: 8000000,
    actualPaid: 0
  });

  const callVouchers = (jwt, body) => vouchersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, body),
    env,
    fetcher: plat.fetcher
  });

  // 1) NV007 calls staff_advance WITHOUT orderCode -> 403 OUTSIDE_ADVANCE_FORBIDDEN_FOR_NV007
  const blockedNoOrder = await callVouchers(actors.nv007Jwt, {
    action: 'create_advance_request',
    advanceType: 'staff_advance',
    staffId: 'NV012',
    staffName: 'Nguyễn Minh',
    amountVnd: 2500000,
    dueDate: '2027-03-15',
    reason: 'Tạm ứng ngoài đơn'
  });
  assert.equal(blockedNoOrder.status, 403);
  assert.equal((await blockedNoOrder.json()).error, 'OUTSIDE_ADVANCE_FORBIDDEN_FOR_NV007');

  // 2) NV007 calls staff_advance with bogus non-order code -> 403 OUTSIDE_ADVANCE_FORBIDDEN_FOR_NV007
  const blockedBadOrder = await callVouchers(actors.nv007Jwt, {
    action: 'create_advance_request',
    advanceType: 'staff_advance',
    orderCode: 'NOT_AN_ORDER',
    amountVnd: 2500000,
    dueDate: '2027-03-15',
    reason: 'Tạm ứng mã đơn giả'
  });
  assert.equal(blockedBadOrder.status, 403);
  assert.equal((await blockedBadOrder.json()).error, 'OUTSIDE_ADVANCE_FORBIDDEN_FOR_NV007');

  // 3) NV007 order-linked booking_advance & create_payment_request STILL succeed
  const okBookingAdv = await callVouchers(actors.nv007Jwt, {
    action: 'create_advance_request',
    advanceType: 'booking_advance',
    orderCode: 'TIMESBK9901',
    amountVnd: 3000000,
    dueDate: '2027-03-15',
    reason: 'Ứng giữ phòng theo đơn TIMESBK9901'
  });
  assert.equal(okBookingAdv.status, 200);

  const okPayReq = await callVouchers(actors.nv007Jwt, {
    action: 'create_payment_request',
    orderCode: 'TIMESBK9901',
    supplierCode: 'SUP_01',
    amountVnd: 5000000
  });
  assert.equal(okPayReq.status, 200);

  // 4) NV005 CAN create staff_advance outside order
  const okNv005Adv = await callVouchers(actors.nv005Jwt, {
    action: 'create_advance_request',
    advanceType: 'staff_advance',
    staffId: 'NV012',
    staffName: 'Nguyễn Minh',
    amountVnd: 2500000,
    dueDate: '2027-03-15',
    reason: 'Lan Anh lập tạm ứng công tác'
  });
  assert.equal(okNv005Adv.status, 200);
});

test('v6.10.7 [TC04]: 3-Step Fail-Closed Header Handshake & Formula-Cell Guard on TK công ty (I/J/L/M/N/O/U) & 2-row merged TK PL (W/X/Y/Z/AC/AD)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const companyHeader = makeStandardCompanyHeaderRow();
  const plHeaders = makePlTwoRowMergedHeaders();
  const cleanSamples = [new Array(32).fill('')];

  const plat = makeMockPlatform(edgeAuth, pubJwk, {
    sheetHeaderValues: [companyHeader],
    sheetFormulaValues: cleanSamples
  });
  const env = makeEnv(pem);
  const actors = await seedActors(edgeAuth, plat, pem, kid);

  const callReconcile = (jwt, body, extraHeaders = {}) => reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, body, extraHeaders),
    env,
    fetcher: plat.fetcher
  });

  // 1) probe_reconcile_2027_headers RBAC: Founder / NV005 / NV007 -> 200; NV006 / Sales / Manager / Pilot Persona -> 403
  for (const [label, jwt] of [
    ['Founder', actors.founderJwt],
    ['NV005', actors.nv005Jwt],
    ['NV007', actors.nv007Jwt]
  ]) {
    const r = await callReconcile(jwt, {
      action: 'probe_reconcile_2027_headers',
      sourceGroup: 'COMPANY_BANK',
      headerRows: [companyHeader],
      formulaSampleRows: cleanSamples
    });
    assert.equal(r.status, 200, `${label} must be allowed to probe headers`);
    const j = await r.json();
    assert.equal(j.ok, true);
    assert.equal(j.safeToWrite, true);
    assert.equal(j.columns.descriptionCol, 'I');
    assert.equal(j.columns.journalCol, 'J');
    assert.equal(j.columns.confirmCol, 'L');
    assert.equal(j.columns.suggestCol, 'M');
    assert.equal(j.columns.categoryCol, 'N');
    assert.equal(j.columns.noteCol, 'O');
    assert.equal(j.columns.webVoucherCodeCol, 'U');
  }

  for (const [label, jwt, hdrs] of [
    ['NV006', actors.nv006Jwt, {}],
    ['Sales', actors.salesJwt, {}],
    ['Manager', actors.managerJwt, {}],
    ['PilotPersona', actors.superAdminJwt, { 'X-TT-Pilot-Persona': 'accountant' }]
  ]) {
    const r = await callReconcile(jwt, {
      action: 'probe_reconcile_2027_headers',
      sourceGroup: 'COMPANY_BANK',
      headerRows: [companyHeader],
      formulaSampleRows: cleanSamples
    }, hdrs);
    assert.equal(r.status, 403, `${label} must be blocked 403 on probe_reconcile_2027_headers`);
  }

  // 2) 2-row merged header on TK PL (W/X/Y/Z, AC/AD) resolves cleanly
  const rPlProbe = await callReconcile(actors.nv005Jwt, {
    action: 'probe_reconcile_2027_headers',
    sourceGroup: 'PL_ACCOUNT',
    headerRows: plHeaders,
    formulaSampleRows: cleanSamples
  });
  assert.equal(rPlProbe.status, 200);
  const jPl = await rPlProbe.json();
  assert.equal(jPl.columns.confirmCol, 'W');
  assert.equal(jPl.columns.suggestCol, 'X');
  assert.equal(jPl.columns.categoryCol, 'Y');
  assert.equal(jPl.columns.noteCol, 'Z');
  assert.equal(jPl.columns.webVoucherCodeCol, 'AC');
  assert.equal(jPl.columns.webSyncStatusCol, 'AD');

  // 3) Missing required header -> 409 SHEET_HEADER_DRIFT_BLOCKED (0 writes!)
  const missingHeader = [...companyHeader];
  missingHeader[14] = ''; // Remove 'Ghi chú'
  const rMissing = await callReconcile(actors.nv005Jwt, {
    action: 'sync_reconcile_2027_sheet_row',
    sourceGroup: 'COMPANY_BANK',
    rowIndex: 10,
    confirmedCode: 'TIMESBK2701',
    category30: 'Thu khác',
    note: 'OK',
    headerRows: [missingHeader],
    formulaSampleRows: cleanSamples,
    dryRun: false
  });
  assert.equal(rMissing.status, 409);
  const jMissing = await rMissing.json();
  assert.equal(jMissing.error, 'SHEET_HEADER_DRIFT_BLOCKED');
  assert.ok(jMissing.missingHeaders.includes('noteCol'));
  assert.equal(plat.sheetsBatchUpdates.length, 0);

  // 4) Duplicate header -> 409 SHEET_HEADER_DRIFT_BLOCKED (0 writes!)
  const dupHeader = [...companyHeader];
  dupHeader[16] = 'Mã xác nhận'; // Duplicate confirmCol at Q
  const rDup = await callReconcile(actors.nv005Jwt, {
    action: 'sync_reconcile_2027_sheet_row',
    sourceGroup: 'COMPANY_BANK',
    rowIndex: 10,
    confirmedCode: 'TIMESBK2701',
    headerRows: [dupHeader],
    formulaSampleRows: cleanSamples,
    dryRun: false
  });
  assert.equal(rDup.status, 409);
  const jDup = await rDup.json();
  assert.equal(jDup.error, 'SHEET_HEADER_DRIFT_BLOCKED');
  assert.equal(jDup.duplicateHeaders[0].key, 'confirmCol');
  assert.equal(plat.sheetsBatchUpdates.length, 0);

  // 5) Formula-Cell Guard: sample cell has '=SUM(...)' in target write col N -> 409 SHEET_FORMULA_CELL_PROTECTED (0 writes!)
  const formulaRow = new Array(24).fill('');
  formulaRow[13] = '=SUM(A2:A10)'; // Column N contains a formula!
  const rFormula = await callReconcile(actors.nv005Jwt, {
    action: 'sync_reconcile_2027_sheet_row',
    sourceGroup: 'COMPANY_BANK',
    rowIndex: 10,
    confirmedCode: 'TIMESBK2701',
    category30: 'Thu khác',
    headerRows: [companyHeader],
    formulaSampleRows: [formulaRow],
    dryRun: false
  });
  assert.equal(rFormula.status, 409);
  const jFormula = await rFormula.json();
  assert.equal(jFormula.error, 'SHEET_FORMULA_CELL_PROTECTED');
  assert.equal(jFormula.blockedColumns[0].col, 'N');
  assert.equal(plat.sheetsBatchUpdates.length, 0);

  // 6) Live handshake fetch via verifyLiveHeaders: true succeeds and writes to dynamically resolved U (webVoucherCodeCol)
  const rLiveOk = await callReconcile(actors.nv005Jwt, {
    action: 'sync_reconcile_2027_sheet_row',
    sourceGroup: 'COMPANY_BANK',
    rowIndex: 12,
    confirmedCode: 'TIMESBK2701: 3,000,000',
    category30: 'Thu khác',
    note: 'Khớp động',
    webVoucherCode: 'PT1009',
    verifyLiveHeaders: true,
    dryRun: false
  });
  assert.equal(rLiveOk.status, 200);
  const jLiveOk = await rLiveOk.json();
  assert.equal(jLiveOk.pushed, true);
  assert.equal(plat.sheetsBatchGets.length, 1);
  assert.equal(plat.sheetsBatchUpdates.length, 1);
  const writtenRanges = new Map(plat.sheetsBatchUpdates[0].payload.data.map((d) => [d.range, d.values[0][0]]));
  assert.equal(writtenRanges.get("'TK công ty'!L12"), 'TIMESBK2701: 3,000,000');
  assert.equal(writtenRanges.get("'TK công ty'!U12"), 'PT1009');
});

test('v6.10.7 [TC05]: Multi-order re-import safety (idempotent same split skip + 409 REIMPORT_OVER_ALLOCATION_BLOCKED + incremental allowed)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const actors = await seedActors(edgeAuth, plat, pem, kid);

  plat.setDoc('ops_orders/TIMESBK101', {
    orderCode: 'TIMESBK101',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 10000000,
    actualReceived: 0,
    remainingReceivable: 10000000
  });
  plat.setDoc('ops_orders/TIMESBK102', {
    orderCode: 'TIMESBK102',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 10000000,
    actualReceived: 0,
    remainingReceivable: 10000000
  });

  const callReconcile = (body) => reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', actors.nv005Jwt, body),
    env,
    fetcher: plat.fetcher
  });

  // 1) Initial import of 10,000,000 split across 2 orders (6M + 4M)
  const firstImport = await callReconcile({
    action: 'import_reconcile_sheet',
    rows: [{
      direction: 'IN',
      amount: 10000000,
      txDate: '2027-02-15',
      bankTxRef: 'FT27SPLIT10M',
      accountGroup: 'COMPANY_BANK',
      allocationCell: 'TIMESBK101: 6000000\nTIMESBK102: 4000000'
    }]
  });
  assert.equal(firstImport.status, 200);
  const firstJson = await firstImport.json();
  assert.equal(firstJson.importedCount, 1);
  assert.equal(plat.getDoc('ops_orders/TIMESBK101').actualReceived, 6000000);
  assert.equal(plat.getDoc('ops_orders/TIMESBK102').actualReceived, 4000000);
  const txId = firstJson.transactions[0].txId;

  // 2) Re-importing EXACT SAME multi-order split -> idempotent skip, ZERO double credit!
  const sameSplitReimport = await callReconcile({
    action: 'import_reconcile_sheet',
    rows: [{
      direction: 'IN',
      amount: 10000000,
      txDate: '2027-02-15',
      bankTxRef: 'FT27SPLIT10M',
      accountGroup: 'COMPANY_BANK',
      allocationCell: 'TIMESBK101: 6000000\nTIMESBK102: 4000000'
    }]
  });
  assert.equal(sameSplitReimport.status, 200);
  const sameJson = await sameSplitReimport.json();
  assert.equal(sameJson.importedCount, 0);
  assert.equal(sameJson.skippedDuplicates[0].reason, 'SKIP_IDEMPOTENT_SAME_SPLIT');
  assert.equal(plat.getDoc('ops_orders/TIMESBK101').actualReceived, 6000000);
  assert.equal(plat.getDoc('ops_orders/TIMESBK102').actualReceived, 4000000);

  // 3) Re-importing altered split exceeding tx.amount -> 409 REIMPORT_OVER_ALLOCATION_BLOCKED!
  const overReimport = await callReconcile({
    action: 'import_reconcile_sheet',
    rows: [{
      direction: 'IN',
      amount: 10000000,
      txDate: '2027-02-15',
      bankTxRef: 'FT27SPLIT10M',
      accountGroup: 'COMPANY_BANK',
      allocations: [
        { orderCode: 'TIMESBK101', amount: 7000000 },
        { orderCode: 'TIMESBK102', amount: 4000000 }
      ]
    }]
  });
  assert.equal(overReimport.status, 409);
  assert.equal((await overReimport.json()).error, 'REIMPORT_OVER_ALLOCATION_BLOCKED');

  // 4) Direct allocate idempotent skip on exact same split & 409 over-allocation guard
  const allocSame = await callReconcile({
    action: 'allocate',
    txId,
    allocations: [
      { orderCode: 'TIMESBK101', amount: 6000000 },
      { orderCode: 'TIMESBK102', amount: 4000000 }
    ]
  });
  assert.equal(allocSame.status, 200);
  assert.equal((await allocSame.json()).idempotentSkip, true);

  const allocOver = await callReconcile({
    action: 'allocate',
    txId,
    allocations: [{ orderCode: 'TIMESBK101', amount: 1000000 }]
  });
  assert.equal(allocOver.status, 409);
  assert.equal((await allocOver.json()).error, 'REIMPORT_OVER_ALLOCATION_BLOCKED');
});

test('v6.10.7 [TC06]: Hygiene check - Zero Unicode Emoji & Zero External CDN across owned finance API & test files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/ops-vouchers.js',
    'functions/api/ops-reconcile.js',
    'tests/v6107_finance_rbac.test.cjs'
  ]) {
    const src = read(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
