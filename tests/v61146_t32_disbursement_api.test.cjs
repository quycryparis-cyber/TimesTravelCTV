'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v61146-t32-w1-disb') {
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
    ...extra
  };
}

function makeReq(jwt, body, extraHeaders = {}) {
  return new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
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

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const writtenCollections = new Set();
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
      updateTime: '2027-01-02T03:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-t32-w1-token', expires_in: 3600 }), { status: 200 });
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
          const col = rel.split('/')[0];
          writtenCollections.add(col);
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

  return { docs, writtenCollections, setDoc, getDoc, listCol, fetcher };
}

async function seed78ColActors(edgeAuth, plat, pem, kid, { activeDataEnv = 'live' } = {}) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv,
    financeLiveConfig: { voucherPrefixPt: 'PT', voucherPrefixPc: 'PC' }
  });

  // NV001 Founder: BY=true, BT=true, AO=true, BZ=true
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Mai Khánh Linh',
    staffId: 'NV001',
    staffRole: 'founder',
    branch: 'Hà Nội',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      ops_access: true,
      canViewAllBranches: true,
      canCreateDisbursementProposal: true,
      canApproveDisbursement: true,
      canCreatePaymentVoucher: true,
      canClassifyCashflow: true,
      col_BY: true,
      col_BT: true,
      col_AO: true,
      col_BZ: true
    }
  });

  // NV005 Lan Anh (General Accountant): AO=true, BT=true, BZ=true, BY=false
  plat.setDoc('portal_admins/nv005@timestravel.vn', {
    email: 'nv005@timestravel.vn',
    name: 'Lan Anh',
    staffId: 'NV005',
    staffRole: 'ops_accountant',
    branch: 'Phan Thiết',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      ops_access: true,
      ops_finance: true,
      canCreatePaymentVoucher: true,
      canApproveDisbursement: true,
      canClassifyCashflow: true,
      canCreateDisbursementProposal: false,
      col_AO: true,
      col_BT: true,
      col_BZ: true,
      col_BY: false
    }
  });

  // NV005_AO_ONLY (Lan Anh with AO=true, BT=false to test insufficientCustomerReceipt BT-only enforcement)
  plat.setDoc('portal_admins/nv005_ao@timestravel.vn', {
    email: 'nv005_ao@timestravel.vn',
    name: 'Lan Anh AO Only',
    staffId: 'NV005',
    staffRole: 'ops_accountant',
    branch: 'Phan Thiết',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      ops_access: true,
      ops_finance: true,
      canCreatePaymentVoucher: true,
      canApproveDisbursement: false,
      canCreateDisbursementProposal: false,
      col_AO: true,
      col_BT: false,
      col_BY: false
    }
  });

  // NV007 Phuong Linh (Payment Accountant): BY=true, BL=true, AO=false, BT=false, BZ=false
  plat.setDoc('portal_admins/nv007@timestravel.vn', {
    email: 'nv007@timestravel.vn',
    name: 'Phương Linh',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    branch: 'Đà Nẵng',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      ops_access: true,
      ops_payment_only: true,
      canCreateDisbursementProposal: true,
      canManagePaymentUnc: true,
      canCreatePaymentVoucher: false,
      canApproveDisbursement: false,
      canClassifyCashflow: false,
      col_BY: true,
      col_BL: true,
      col_AO: false,
      col_BT: false,
      col_BZ: false
    }
  });

  // NV006 Tax Accountant: BY=false, BT=false, AO=false, BL=false, BZ=false
  plat.setDoc('portal_admins/nv006@timestravel.vn', {
    email: 'nv006@timestravel.vn',
    name: 'Kế toán Thuế',
    staffId: 'NV006',
    staffRole: 'accountant_tax',
    branch: 'Đà Nẵng',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      ops_access: true,
      ops_vat_only: true,
      canManageVatInvoice: true,
      col_BK: true,
      col_BY: false,
      col_BT: false,
      col_AO: false,
      col_BL: false,
      col_BZ: false
    }
  });

  // Sales: all disbursement flags false
  plat.setDoc('portal_admins/sales@timestravel.vn', {
    email: 'sales@timestravel.vn',
    name: 'Sales A',
    staffId: 'NV012',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: {
      ops_access: true,
      col_BY: false,
      col_BT: false,
      col_AO: false,
      col_BL: false,
      col_BZ: false
    }
  });

  return {
    founderJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv001', email: 'founder@timestravel.vn' }),
    superAdminJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true }),
    nv005Jwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv005', email: 'nv005@timestravel.vn' }),
    nv005AoOnlyJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv005_ao', email: 'nv005_ao@timestravel.vn' }),
    nv007Jwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv007', email: 'nv007@timestravel.vn' }),
    nv006Jwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv006', email: 'nv006@timestravel.vn' }),
    salesJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_sales', email: 'sales@timestravel.vn' })
  };
}

test('T32 W1 [TC01] 78-col RBAC matrix across all 6 M07 actions + M05 set_test_data_flag (including Pilot Read-Only hard block)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const actors = await seed78ColActors(edgeAuth, plat, pem, kid, { activeDataEnv: 'live' });

  const call = (jwt, body, headers = {}) => vouchersMod.onRequestPost({
    request: makeReq(jwt, body, headers),
    env,
    fetcher: plat.fetcher
  });

  // 1) Sales & NV006 Tax Accountant are HARD-BLOCKED 403 on ALL 6 M07 actions + set_test_data_flag
  for (const [roleLabel, jwt] of [['Sales', actors.salesJwt], ['NV006', actors.nv006Jwt]]) {
    for (const action of [
      'list_disbursement_proposals',
      'save_disbursement_proposal',
      'submit_disbursement_proposal',
      'return_disbursement_proposal',
      'approve_disbursement_proposal',
      'issue_pc_from_disbursement_proposal',
      'set_test_data_flag'
    ]) {
      const res = await call(jwt, { action, proposalNo: 'DNC0001', isTestData: true, orderCodes: ['TIMESBK1'] });
      assert.equal(res.status, 403, `${roleLabel} MUST get 403 on ${action}`);
    }
  }

  // 2) NV007 (BY=true, BL=true, AO=false, BT=false): allowed list; hard-blocked 403 on return, approve, issue_pc (AO), set_test_data_flag
  assert.equal((await call(actors.nv007Jwt, { action: 'list_disbursement_proposals' })).status, 200);
  const nv007IssueRes = await call(actors.nv007Jwt, { action: 'issue_pc_from_disbursement_proposal', proposalNo: 'DNC0001' });
  assert.equal(nv007IssueRes.status, 403, 'NV007 MUST be hard-blocked 403 on issue_pc_from_disbursement_proposal (no AO)');
  assert.equal((await nv007IssueRes.json()).error, 'PAYMENT_VOUCHER_ISSUE_FORBIDDEN');
  assert.equal((await call(actors.nv007Jwt, { action: 'approve_disbursement_proposal', proposalNo: 'DNC0001' })).status, 403);
  assert.equal((await call(actors.nv007Jwt, { action: 'return_disbursement_proposal', proposalNo: 'DNC0001', returnReason: 'Test' })).status, 403);
  const nv007FlagRes = await call(actors.nv007Jwt, { action: 'set_test_data_flag', isTestData: true, orderCodes: ['TIMESBK1'] });
  assert.equal(nv007FlagRes.status, 403);
  assert.equal((await nv007FlagRes.json()).error, 'TEST_DATA_FLAG_FOUNDER_ONLY');

  // 3) NV005 Lan Anh (AO=true, BT=true, BY=false): blocked 403 on save/submit DNC & set_test_data_flag
  assert.equal((await call(actors.nv005Jwt, { action: 'list_disbursement_proposals' })).status, 200);
  assert.equal((await call(actors.nv005Jwt, { action: 'save_disbursement_proposal', disbursementKind: 'outside_order', supplierName: 'ABC', amountVnd: 100000 })).status, 403);
  assert.equal((await call(actors.nv005Jwt, { action: 'submit_disbursement_proposal', disbursementKind: 'outside_order', supplierName: 'ABC', amountVnd: 100000 })).status, 403);
  assert.equal((await call(actors.nv005Jwt, { action: 'set_test_data_flag', isTestData: true, orderCodes: ['TIMESBK1'] })).status, 403);

  // 4) Pilot Read-Only Persona (on Pilot env) is allowed list_disbursement_proposals, HARD-BLOCKED 403 on all writes & set_test_data_flag
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: { voucherPrefixPt: 'PT', voucherPrefixPc: 'PC' } });
  assert.equal((await call(actors.superAdminJwt, { action: 'list_disbursement_proposals' }, { 'X-TT-Pilot-Persona': 'founder' })).status, 200);
  const pilotFlagRes = await call(actors.superAdminJwt, { action: 'set_test_data_flag', isTestData: true, orderCodes: ['TIMESBK1'] }, { 'X-TT-Pilot-Persona': 'founder' });
  assert.equal(pilotFlagRes.status, 403);
  assert.equal((await pilotFlagRes.json()).error, 'TEST_DATA_FLAG_FOUNDER_ONLY');
  assert.equal((await call(actors.superAdminJwt, { action: 'approve_disbursement_proposal', proposalNo: 'DNC0001' }, { 'X-TT-Pilot-Persona': 'founder' })).status, 403);
  assert.equal((await call(actors.superAdminJwt, { action: 'save_disbursement_proposal', disbursementKind: 'outside_order', supplierName: 'ABC', amountVnd: 100000 }, { 'X-TT-Pilot-Persona': 'accountant_payment' })).status, 403);
});

test('T32 W1 [TC02] Full M07 lifecycle on ops_disbursement_proposals (0 DNC in ops_vouchers_cash, multi-supplier remainingToPayVnd, red warning, return, Founder approve -> PC0001 approved_pending_transfer)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const finSchema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const actors = await seed78ColActors(edgeAuth, plat, pem, kid, { activeDataEnv: 'live' });

  // Multi-supplier order where customer paid only 4,000,000 / 15,000,000 (shortfall 11,000,000)
  // Supplier KS001 has payable 10,000,000 (already paid 3,000,000 -> remaining 7,000,000)
  // Supplier XE001 has payable 2,000,000 (already paid 0 -> remaining 2,000,000)
  plat.setDoc('ops_orders/TIMESBK2626', {
    orderCode: 'TIMESBK2626',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Nguyễn Văn A',
    branch: 'Đà Nẵng',
    totalReceivable: 15000000,
    actualReceived: 4000000,
    totalPayable: 12000000,
    totalNet: 12000000,
    actualPaid: 3000000,
    orderProfit: 3000000,
    items: [
      { itemId: 'it1', supplierCode: 'KS001', supplierName: 'Wyndham Royal Hội An', totalPayable: 10000000, status: 'confirmed' },
      { itemId: 'it2', supplierCode: 'XE001', supplierName: 'Xe Du Lịch Miền Trung', totalPayable: 2000000, status: 'confirmed' }
    ]
  });
  plat.setDoc('ops_vouchers_cash/PC9900', {
    voucherNo: 'PC9900',
    voucherType: 'PC',
    dataEnv: 'live',
    orderCode: 'TIMESBK2626',
    supplierCode: 'KS001',
    supplierName: 'Wyndham Royal Hội An',
    amount: 3000000,
    actualPaidVnd: 3000000,
    status: 'paid',
    disbursementStatus: 'matched_paid',
    waitingBankStatement: false,
    appliedToOrderCash: true
  });

  const call = (jwt, body) => vouchersMod.onRequestPost({
    request: makeReq(jwt, body),
    env,
    fetcher: plat.fetcher
  });

  // 1) list_disbursement_proposals with orderCode returns exact per-supplier remainingToPayVnd
  const listOrderRes = await (await call(actors.nv007Jwt, {
    action: 'list_disbursement_proposals',
    orderCode: 'TIMESBK2626',
    supplierCode: 'KS001'
  })).json();
  assert.equal(listOrderRes.ok, true);
  assert.equal(listOrderRes.orderDisbursementInfo.supplierCode, 'KS001');
  assert.equal(listOrderRes.orderDisbursementInfo.remainingToPayVnd, 7000000);
  assert.equal(listOrderRes.orderDisbursementInfo.customerPaidVnd, 4000000);
  assert.equal(listOrderRes.orderDisbursementInfo.customerShortfallVnd, 11000000);
  assert.equal(listOrderRes.orderDisbursementInfo.insufficientCustomerReceipt, true);
  assert.equal(listOrderRes.orderDisbursementInfo.supplierOptions.length, 2);
  assert.equal(listOrderRes.orderDisbursementInfo.supplierOptions.find((s) => s.supplierCode === 'XE001').remainingToPayVnd, 2000000);

  // 2) NV007 saves draft DNC0001 -> stored ONLY in ops_disbursement_proposals, 0 PC, 0 ops_notifications, 0 ops_vouchers_cash write!
  const vouchersBeforeDraft = plat.listCol('ops_vouchers_cash').length;
  const saveDraftRes = await (await call(actors.nv007Jwt, {
    action: 'save_disbursement_proposal',
    disbursementKind: 'order',
    orderCode: 'TIMESBK2626',
    supplierCode: 'KS001',
    supplierName: 'Wyndham Royal Hội An',
    amountVnd: 3200000,
    dueDate: '2027-01-02',
    dueTime: '12:00',
    fundAccountGroup: 'COMPANY_BANK',
    content: 'Tiền phòng đợt 2',
    attachments: [{ fileId: 'att_1', fileName: 'invoice.pdf' }]
  })).json();
  assert.equal(saveDraftRes.ok, true);
  assert.equal(saveDraftRes.proposalNo, 'DNC0001');
  assert.equal(saveDraftRes.proposal.status, 'draft');
  assert.equal(saveDraftRes.linkedPcVoucherNo, '');
  assert.equal(saveDraftRes.notificationSent, false);
  assert.equal(saveDraftRes.proposal.remainingToPayVnd, 7000000);
  assert.equal(saveDraftRes.proposal.customerPaidVnd, 4000000);
  assert.equal(saveDraftRes.proposal.customerShortfallVnd, 11000000);
  assert.equal(saveDraftRes.proposal.insufficientCustomerReceipt, true);
  assert.ok(plat.getDoc('ops_disbursement_proposals/DNC0001'), 'DNC0001 MUST live in ops_disbursement_proposals');
  assert.equal(plat.getDoc('ops_vouchers_cash/DNC0001'), null, 'DNC MUST NEVER be written to ops_vouchers_cash');
  assert.equal(plat.listCol('ops_vouchers_cash').length, vouchersBeforeDraft, 'Draft MUST NOT create any voucher');
  assert.equal(plat.listCol('ops_notifications').length, 0, 'Draft MUST NOT notify Founder');

  // 3) Outside-order draft allows manual supplier name & NEVER auto-creates ops_suppliers
  const saveOutRes = await (await call(actors.nv007Jwt, {
    action: 'save_disbursement_proposal',
    disbursementKind: 'outside_order',
    supplierName: 'Xưởng In Ấn Biển Xanh (Gõ tay)',
    amountVnd: 1200000,
    dueDate: '2027-01-03',
    fundAccountGroup: 'COMPANY_BANK',
    content: 'Phí thiết kế banner'
  })).json();
  assert.equal(saveOutRes.ok, true);
  assert.equal(saveOutRes.proposalNo, 'DNC0002');
  assert.equal(saveOutRes.supplierCreated, false);
  assert.equal(saveOutRes.proposal.isManualSupplierName, true);
  assert.equal(saveOutRes.proposal.orderCode, '');
  assert.equal(plat.listCol('ops_suppliers').length, 0, 'Outside-order manual supplier MUST NOT create ops_suppliers doc');

  // 4) NV007 submits DNC0001 even though customer hasn't paid enough -> ALLOWED with red warning + notifies Founder NV001
  const subRes = await (await call(actors.nv007Jwt, {
    action: 'submit_disbursement_proposal',
    proposalNo: 'DNC0001'
  })).json();
  assert.equal(subRes.ok, true);
  assert.equal(subRes.status, 'pending_approval');
  assert.equal(subRes.insufficientCustomerReceipt, true);
  assert.equal(subRes.customerPaidVnd, 4000000);
  assert.equal(subRes.customerShortfallVnd, 11000000);
  assert.equal(subRes.linkedPcVoucherNo, '');
  assert.ok(subRes.notificationId);
  const submitNotif = plat.getDoc(`ops_notifications/${subRes.notificationId}`);
  assert.equal(submitNotif.targetStaffId, 'NV001');
  assert.equal(submitNotif.insufficientCustomerReceipt, true);

  // Content is LOCKED while pending_approval
  const editLockedRes = await call(actors.nv007Jwt, {
    action: 'save_disbursement_proposal',
    proposalNo: 'DNC0001',
    disbursementKind: 'order',
    orderCode: 'TIMESBK2626',
    amountVnd: 3500000
  });
  assert.equal(editLockedRes.status, 409);
  assert.equal((await editLockedRes.json()).error, 'PROPOSAL_LOCKED_FOR_EDIT');

  // 5) Founder returns DNC0001: empty returnReason -> 400; valid returnReason -> returned + notifies NV007
  const retEmpty = await call(actors.founderJwt, {
    action: 'return_disbursement_proposal',
    proposalNo: 'DNC0001',
    returnReason: ''
  });
  assert.equal(retEmpty.status, 400);
  assert.equal((await retEmpty.json()).error, 'RETURN_REASON_REQUIRED');

  const retOk = await (await call(actors.founderJwt, {
    action: 'return_disbursement_proposal',
    proposalNo: 'DNC0001',
    returnReason: 'Bổ sung ảnh xác nhận phòng từ Wyndham'
  })).json();
  assert.equal(retOk.ok, true);
  assert.equal(retOk.status, 'returned');
  assert.equal(retOk.proposal.contentLocked, false);
  const retNotif = plat.getDoc(`ops_notifications/${retOk.notificationId}`);
  assert.equal(retNotif.targetStaffId, 'NV007');

  // 6) NV007 edits returned proposal and re-submits -> pending_approval
  const editRetOk = await (await call(actors.nv007Jwt, {
    action: 'save_disbursement_proposal',
    proposalNo: 'DNC0001',
    disbursementKind: 'order',
    orderCode: 'TIMESBK2626',
    supplierCode: 'KS001',
    supplierName: 'Wyndham Royal Hội An',
    amountVnd: 3200000,
    dueDate: '2027-01-02',
    dueTime: '12:00',
    fundAccountGroup: 'COMPANY_BANK',
    content: 'Tiền phòng đợt 2 (đã bổ sung xác nhận)'
  })).json();
  assert.equal(editRetOk.ok, true);
  assert.equal(editRetOk.proposal.status, 'returned');

  const resubRes = await (await call(actors.nv007Jwt, {
    action: 'submit_disbursement_proposal',
    proposalNo: 'DNC0001'
  })).json();
  assert.equal(resubRes.ok, true);
  assert.equal(resubRes.status, 'pending_approval');

  // AO-only actor (without BT) CANNOT bypass BT requirement for insufficientCustomerReceipt order
  const aoOnlyBlock = await call(actors.nv005AoOnlyJwt, {
    action: 'issue_pc_from_disbursement_proposal',
    proposalNo: 'DNC0001'
  });
  assert.equal(aoOnlyBlock.status, 403);
  assert.equal((await aoOnlyBlock.json()).error, 'INSUFFICIENT_RECEIPT_REQUIRES_BT_APPROVAL');

  // 7) Founder approves DNC0001 -> issues canonical PC0001 with status='approved_pending_transfer', waitingBankStatement=true (NOT paid!)
  const appRes = await (await call(actors.founderJwt, {
    action: 'approve_disbursement_proposal',
    proposalNo: 'DNC0001',
    approvalNote: 'Đồng ý ứng chi giữ phòng'
  })).json();
  assert.equal(appRes.ok, true);
  assert.equal(appRes.voucherNo, 'PC0001');
  assert.equal(appRes.status, 'approved_pending_transfer');
  assert.equal(appRes.transferCopyText, 'PC0001 TIMESBK2626');
  assert.equal(appRes.waitingBankStatement, true);
  assert.equal(appRes.paidRecorded, false);

  const pcDoc = plat.getDoc('ops_vouchers_cash/PC0001');
  assert.ok(pcDoc, 'PC0001 MUST be created in ops_vouchers_cash');
  assert.equal(pcDoc.status, 'approved_pending_transfer');
  assert.equal(pcDoc.waitingBankStatement, true);
  assert.equal(pcDoc.appliedToOrderCash, false);
  assert.equal(pcDoc.actualPaidVnd, 0);
  assert.equal(pcDoc.remainingToPayVnd, 3200000);
  assert.equal(pcDoc.linkedDncNo, 'DNC0001');
  assert.equal(finSchema.isVerifiedBankCashVoucher(pcDoc), false, 'Unreconciled PC MUST NOT count as paid cashflow');
  assert.equal(plat.getDoc('ops_orders/TIMESBK2626').actualPaid, 3000000, 'Approval MUST NOT mutate order.actualPaid before bank statement');

  const dncAfter = plat.getDoc('ops_disbursement_proposals/DNC0001');
  assert.equal(dncAfter.status, 'approved_pending_transfer');
  assert.equal(dncAfter.linkedPcVoucherNo, 'PC0001');
  assert.equal(dncAfter.advanceApprovedByFounder, true);

  const appNotif = plat.getDoc(`ops_notifications/${appRes.notificationId}`);
  assert.equal(appNotif.targetStaffId, 'NV007');
  assert.equal(appNotif.voucherNo, 'PC0001');
});

test('T32 W1 [TC03] Double-lock anti-race (Founder approve vs Lan Anh AO issue) + unified canonical PC counter across M07 & legacy create', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const actors = await seed78ColActors(edgeAuth, plat, pem, kid, { activeDataEnv: 'live' });

  const call = (jwt, body) => vouchersMod.onRequestPost({
    request: makeReq(jwt, body),
    env,
    fetcher: plat.fetcher
  });

  // Direct submit outside-order DNC0001
  const sub = await (await call(actors.nv007Jwt, {
    action: 'submit_disbursement_proposal',
    disbursementKind: 'outside_order',
    supplierName: 'Đối tác Quảng Cáo',
    amountVnd: 2500000,
    dueDate: '2027-01-05',
    fundAccountGroup: 'COMPANY_BANK',
    content: 'Chạy ads tháng 1'
  })).json();
  assert.equal(sub.ok, true);
  assert.equal(sub.proposalNo, 'DNC0001');

  // Lan Anh (AO) issues PC from pending_approval DNC0001 -> gets PC0001, clears pending Founder queue
  const issueRes = await (await call(actors.nv005Jwt, {
    action: 'issue_pc_from_disbursement_proposal',
    proposalNo: 'DNC0001',
    clientRequestId: 'ao_issue_001'
  })).json();
  assert.equal(issueRes.ok, true);
  assert.equal(issueRes.voucherNo, 'PC0001');
  assert.equal(issueRes.transferCopyText, 'PC0001');
  assert.equal(issueRes.proposal.issuedBy, 'nv005@timestravel.vn');
  assert.equal(issueRes.proposal.resolvedPendingFounderApproval, true);
  assert.equal(issueRes.proposal.visibleToFounder, true);
  assert.equal(issueRes.proposal.status, 'approved_pending_transfer');
  assert.ok(plat.getDoc('ops_idempotency/dnc_issue_pc_live_DNC0001'), 'Idempotency double-lock doc MUST exist');

  // Founder tries to approve the SAME DNC0001 afterwards (simulated race) -> 409 DNC_ALREADY_ISSUED_PC, ZERO 2nd PC allocated!
  const raceApproveRes = await call(actors.founderJwt, {
    action: 'approve_disbursement_proposal',
    proposalNo: 'DNC0001',
    clientRequestId: 'founder_race_001'
  });
  assert.equal(raceApproveRes.status, 409);
  const raceApproveBody = await raceApproveRes.json();
  assert.equal(raceApproveBody.error, 'DNC_ALREADY_ISSUED_PC');
  assert.equal(raceApproveBody.linkedPcVoucherNo, 'PC0001');
  assert.equal(plat.getDoc('ops_counters/live_PC').currentSeq, 1, 'PC counter MUST remain at 1 after blocked race');

  // Legacy `create` PC (ops-vouchers.js:1744) shares the EXACT same canonical counter -> allocates PC0002 (NOT PC1001!)
  const legacyPcRes = await (await call(actors.nv005Jwt, {
    action: 'create',
    voucher: {
      voucherType: 'PC',
      amount: 500000,
      partyName: 'Văn phòng phẩm',
      reason: 'Mua giấy in',
      fundAccountGroup: 'COMPANY_BANK'
    }
  })).json();
  assert.equal(legacyPcRes.ok, true);
  assert.equal(legacyPcRes.voucher.voucherNo, 'PC0002', 'Legacy PC create MUST share canonical PC0001.. counter');

  // Legacy `create` with voucherType='DNC' is HARD-BLOCKED 400 (NEVER enters ops_vouchers_cash)
  const dncLegacyBlock = await call(actors.nv005Jwt, {
    action: 'create',
    voucher: { voucherType: 'DNC', amount: 100000, partyName: 'Test' }
  });
  assert.equal(dncLegacyBlock.status, 400);
  assert.equal((await dncLegacyBlock.json()).error, 'INVALID_VOUCHER_TYPE');
});

test('T32 W1 [TC04] 4 tabs, draft/returned sub-filters, and 4 sorting modes (due_asc, amount_desc, newest, priority)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const actors = await seed78ColActors(edgeAuth, plat, pem, kid, { activeDataEnv: 'live' });

  plat.setDoc('ops_disbursement_proposals/DNC0001', {
    proposalNo: 'DNC0001', dataEnv: 'live', status: 'pending_approval',
    supplierName: 'KS A', amountVnd: 3200000, dueDate: '2027-01-05', dueTime: '12:00', dueAtIso: '2027-01-05T12:00',
    isPriority: false, submittedAt: '2027-01-01T08:00:00Z', createdBy: 'nv007@timestravel.vn', createdByStaffId: 'NV007'
  });
  plat.setDoc('ops_disbursement_proposals/DNC0002', {
    proposalNo: 'DNC0002', dataEnv: 'live', status: 'pending_approval',
    supplierName: 'KS B', amountVnd: 9450000, dueDate: '2027-01-02', dueTime: '17:00', dueAtIso: '2027-01-02T17:00',
    isPriority: false, submittedAt: '2027-01-01T10:00:00Z', createdBy: 'nv007@timestravel.vn', createdByStaffId: 'NV007'
  });
  plat.setDoc('ops_disbursement_proposals/DNC0003', {
    proposalNo: 'DNC0003', dataEnv: 'live', status: 'pending_approval',
    supplierName: 'KS C', amountVnd: 1500000, dueDate: '2027-01-08', dueTime: '09:00', dueAtIso: '2027-01-08T09:00',
    isPriority: true, priorityOrder: 1, submittedAt: '2027-01-01T12:00:00Z', createdBy: 'nv007@timestravel.vn', createdByStaffId: 'NV007'
  });
  plat.setDoc('ops_disbursement_proposals/DNC0004', {
    proposalNo: 'DNC0004', dataEnv: 'live', status: 'approved_pending_transfer', linkedPcVoucherNo: 'PC0001',
    supplierName: 'KS D', amountVnd: 4000000, createdBy: 'nv007@timestravel.vn', createdByStaffId: 'NV007'
  });
  plat.setDoc('ops_disbursement_proposals/DNC0005', {
    proposalNo: 'DNC0005', dataEnv: 'live', status: 'partial_paid', linkedPcVoucherNo: 'PC0002',
    supplierName: 'KS E', amountVnd: 5000000, actualPaidVnd: 2000000, remainingToPayVnd: 3000000, createdBy: 'nv007@timestravel.vn', createdByStaffId: 'NV007'
  });
  plat.setDoc('ops_disbursement_proposals/DNC0006', {
    proposalNo: 'DNC0006', dataEnv: 'live', status: 'paid', linkedPcVoucherNo: 'PC0003',
    supplierName: 'KS F', amountVnd: 6000000, actualPaidVnd: 6000000, remainingToPayVnd: 0, createdBy: 'nv007@timestravel.vn', createdByStaffId: 'NV007'
  });
  plat.setDoc('ops_disbursement_proposals/DNC0007', {
    proposalNo: 'DNC0007', dataEnv: 'live', status: 'draft',
    supplierName: 'Nháp', amountVnd: 1000000, createdBy: 'nv007@timestravel.vn', createdByStaffId: 'NV007'
  });
  plat.setDoc('ops_disbursement_proposals/DNC0008', {
    proposalNo: 'DNC0008', dataEnv: 'live', status: 'returned', returnReason: 'Thiếu hóa đơn',
    supplierName: 'Trả lại', amountVnd: 2000000, createdBy: 'nv007@timestravel.vn', createdByStaffId: 'NV007'
  });

  const call = (jwt, body) => vouchersMod.onRequestPost({
    request: makeReq(jwt, body),
    env,
    fetcher: plat.fetcher
  });

  // Sort 1: due_asc -> DNC0002 (01-02), DNC0001 (01-05), DNC0003 (01-08)
  const rDue = await (await call(actors.founderJwt, { action: 'list_disbursement_proposals', tab: 'pending_approval', sortBy: 'due_asc' })).json();
  assert.deepEqual(rDue.proposals.map((p) => p.proposalNo), ['DNC0002', 'DNC0001', 'DNC0003']);
  assert.equal(rDue.counts.pending_approval, 3);
  assert.equal(rDue.counts.approved_pending_transfer, 1);
  assert.equal(rDue.counts.waiting_reconcile, 1);
  assert.equal(rDue.counts.paid, 1);

  // Sort 2: amount_desc -> DNC0002 (9.45M), DNC0001 (3.2M), DNC0003 (1.5M)
  const rAmt = await (await call(actors.founderJwt, { action: 'list_disbursement_proposals', tab: 'pending_approval', sortBy: 'amount_desc' })).json();
  assert.deepEqual(rAmt.proposals.map((p) => p.proposalNo), ['DNC0002', 'DNC0001', 'DNC0003']);

  // Sort 3: newest -> DNC0003 (12:00), DNC0002 (10:00), DNC0001 (08:00)
  const rNew = await (await call(actors.founderJwt, { action: 'list_disbursement_proposals', tab: 'pending_approval', sortBy: 'newest' })).json();
  assert.deepEqual(rNew.proposals.map((p) => p.proposalNo), ['DNC0003', 'DNC0002', 'DNC0001']);

  // Sort 4: priority -> DNC0003 (starred) first, then due_asc (DNC0002, DNC0001)
  const rPri = await (await call(actors.founderJwt, { action: 'list_disbursement_proposals', tab: 'pending_approval', sortBy: 'priority' })).json();
  assert.deepEqual(rPri.proposals.map((p) => p.proposalNo), ['DNC0003', 'DNC0002', 'DNC0001']);

  // Tabs: approved_pending_transfer, waiting_reconcile, paid + sub-filters draft / returned for NV007
  assert.deepEqual((await (await call(actors.nv007Jwt, { action: 'list_disbursement_proposals', tab: 'approved_pending_transfer' })).json()).proposals.map((p) => p.proposalNo), ['DNC0004']);
  assert.deepEqual((await (await call(actors.nv007Jwt, { action: 'list_disbursement_proposals', tab: 'waiting_reconcile' })).json()).proposals.map((p) => p.proposalNo), ['DNC0005']);
  assert.deepEqual((await (await call(actors.nv007Jwt, { action: 'list_disbursement_proposals', tab: 'paid' })).json()).proposals.map((p) => p.proposalNo), ['DNC0006']);
  assert.deepEqual((await (await call(actors.nv007Jwt, { action: 'list_disbursement_proposals', subFilter: 'draft' })).json()).proposals.map((p) => p.proposalNo), ['DNC0007']);
  assert.deepEqual((await (await call(actors.nv007Jwt, { action: 'list_disbursement_proposals', subFilter: 'returned' })).json()).proposals.map((p) => p.proposalNo), ['DNC0008']);
});

test('T32 W1 [TC05] M05 set_test_data_flag: atomic flag/unflag across order/voucher/bankTx/allocation/sales_points_ledger + summary qrPaidPoints vs testQrPaidPoints + 0 deletions', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const actors = await seed78ColActors(edgeAuth, plat, pem, kid, { activeDataEnv: 'live' });

  // Seed 1 TEST bundle (2,000d) + 1 REAL bundle (5,000,000d) for staff NV012
  plat.setDoc('ops_orders/TIMESBK_TEST', { orderCode: 'TIMESBK_TEST', dataEnv: 'live', totalReceivable: 2000, actualReceived: 2000, isAcceptanceTest: false });
  plat.setDoc('ops_vouchers_cash/PT1001', { voucherNo: 'PT1001', voucherType: 'PT', dataEnv: 'live', orderCode: 'TIMESBK_TEST', amount: 2000, isVerifiedDynamicQr: true, status: 'active' });
  plat.setDoc('ops_bank_transactions/GD0001', { txId: 'GD0001', dataEnv: 'live', orderCode: 'TIMESBK_TEST', amount: 2000, direction: 'IN' });
  plat.setDoc('ops_payment_allocations/ALLOC_1', { allocationId: 'ALLOC_1', dataEnv: 'live', orderCode: 'TIMESBK_TEST', voucherNo: 'PT1001', amount: 2000 });
  plat.setDoc('ops_sales_points_ledger/QR_PAID__TIMESBK_TEST', {
    entryId: 'QR_PAID__TIMESBK_TEST', dataEnv: 'live', eventType: 'QR_PAID', staffId: 'NV012', salesEmail: 'sales@timestravel.vn',
    orderCode: 'TIMESBK_TEST', rootOrderCode: 'TIMESBK_TEST', voucherNo: 'PT1001', pointsDelta: 1, type: 'CREDIT'
  });

  plat.setDoc('ops_orders/TIMESBK_REAL', { orderCode: 'TIMESBK_REAL', dataEnv: 'live', totalReceivable: 5000000, actualReceived: 5000000 });
  plat.setDoc('ops_vouchers_cash/PT1002', { voucherNo: 'PT1002', voucherType: 'PT', dataEnv: 'live', orderCode: 'TIMESBK_REAL', amount: 5000000, isVerifiedDynamicQr: true, status: 'active' });
  plat.setDoc('ops_sales_points_ledger/QR_PAID__TIMESBK_REAL', {
    entryId: 'QR_PAID__TIMESBK_REAL', dataEnv: 'live', eventType: 'QR_PAID', staffId: 'NV012', salesEmail: 'sales@timestravel.vn',
    orderCode: 'TIMESBK_REAL', rootOrderCode: 'TIMESBK_REAL', voucherNo: 'PT1002', pointsDelta: 1, type: 'CREDIT'
  });

  plat.setDoc('ops_sales_points_summary/NV012', {
    staffId: 'NV012', salesEmail: 'sales@timestravel.vn',
    availablePoints: 2, lifetimeEarnedPoints: 2, qrPaidPoints: 2, qrPaidOrdersCount: 2, testQrPaidPoints: 0, testQrPaidOrdersCount: 0
  });

  const call = (jwt, body) => vouchersMod.onRequestPost({
    request: makeReq(jwt, body),
    env,
    fetcher: plat.fetcher
  });

  // 1) Founder flags TIMESBK_TEST as isTestData: true (cascades to linked voucher, bankTx, allocation, ledger & recomputes summary)
  const flagRes = await (await call(actors.founderJwt, {
    action: 'set_test_data_flag',
    isTestData: true,
    orderCodes: ['TIMESBK_TEST'],
    reason: 'Đánh dấu giao dịch test 2.000đ trước Go-Live'
  })).json();
  assert.equal(flagRes.ok, true);
  assert.equal(flagRes.deletedCount, 0, 'MUST NEVER delete history records');
  assert.equal(flagRes.updatedCounts.orders, 1);
  assert.equal(flagRes.updatedCounts.vouchers, 1);
  assert.equal(flagRes.updatedCounts.bankTxs, 1);
  assert.equal(flagRes.updatedCounts.allocations, 1);
  assert.equal(flagRes.updatedCounts.salesPointsLedger, 1);
  assert.equal(flagRes.updatedCounts.salesPointsSummary, 1);

  assert.equal(plat.getDoc('ops_orders/TIMESBK_TEST').isTestData, true);
  assert.equal(plat.getDoc('ops_vouchers_cash/PT1001').isTestData, true);
  assert.equal(plat.getDoc('ops_bank_transactions/GD0001').isTestData, true);
  assert.equal(plat.getDoc('ops_payment_allocations/ALLOC_1').isTestData, true);
  assert.equal(plat.getDoc('ops_sales_points_ledger/QR_PAID__TIMESBK_TEST').isTestData, true);
  assert.equal(plat.getDoc('ops_orders/TIMESBK_REAL').isTestData, undefined, 'Unrelated real order MUST stay untouched');

  const sumAfterFlag = plat.getDoc('ops_sales_points_summary/NV012');
  assert.equal(sumAfterFlag.qrPaidPoints, 1, 'Real qrPaidPoints MUST drop from 2 to 1');
  assert.equal(sumAfterFlag.qrPaidOrdersCount, 1);
  assert.equal(sumAfterFlag.testQrPaidPoints, 1, 'testQrPaidPoints MUST become 1');
  assert.equal(sumAfterFlag.testQrPaidOrdersCount, 1);
  assert.equal(sumAfterFlag.availablePoints, 1);

  // qr_staff_points_summary excludes TEST by default, includes when Founder passes includeTestData=true
  const qrRealOnly = await (await call(actors.founderJwt, { action: 'qr_staff_points_summary' })).json();
  assert.equal(qrRealOnly.totals.qrPointsTotal, 1);
  const qrWithTest = await (await call(actors.founderJwt, { action: 'qr_staff_points_summary', includeTestData: true })).json();
  assert.equal(qrWithTest.totals.qrPointsTotal, 2);

  // Audit log recorded
  const audits = plat.listCol('ops_audit_logs').filter((a) => a.data.action === 'set_test_data_flag');
  assert.equal(audits.length, 1);

  // 2) Founder unflags TIMESBK_TEST back to false -> restores exact real points with ZERO drift
  const unflagRes = await (await call(actors.founderJwt, {
    action: 'set_test_data_flag',
    isTestData: false,
    orderCodes: ['TIMESBK_TEST'],
    reason: 'Gỡ cờ TEST để kiểm chứng đối xứng'
  })).json();
  assert.equal(unflagRes.ok, true);
  const sumAfterUnflag = plat.getDoc('ops_sales_points_summary/NV012');
  assert.equal(sumAfterUnflag.qrPaidPoints, 2);
  assert.equal(sumAfterUnflag.testQrPaidPoints, 0);
  assert.equal(sumAfterUnflag.availablePoints, 2);
});

test('T32 W1 [TC06] debitAutoPcEngine.js Match-First by PCxxxx (full paid, partial_paid, source/amount mismatch, txdebit_use lock & reversal release, Rollback FIFO)', async () => {
  const debitMod = await importEsm('functions', '_lib', 'debitAutoPcEngine.js');

  // 1) Regex extraction
  const ex1 = debitMod.extractPcVoucherCodeFromRow({ description: 'CK thanh toan pc0001 TIMESBK2626' });
  assert.equal(ex1.pcNo, 'PC0001');
  assert.equal(ex1.ambiguous, false);

  const exAmb = debitMod.extractPcVoucherCodeFromRow({ description: 'Gop PC0001 va PC0002' });
  assert.equal(exAmb.ambiguous, true);

  const existingPcMap = new Map([
    ['PC0001', {
      voucherNo: 'PC0001',
      linkedDncNo: 'DNC0001',
      dataEnv: 'live',
      orderCode: 'TIMESBK2626',
      fundAccountGroup: 'COMPANY_BANK',
      amount: 3200000,
      actualPaidVnd: 0,
      remainingToPayVnd: 3200000,
      status: 'approved_pending_transfer',
      waitingBankStatement: true
    }],
    ['PC0002', {
      voucherNo: 'PC0002',
      linkedDncNo: 'DNC0002',
      dataEnv: 'live',
      orderCode: '',
      fundAccountGroup: 'PL_ACCOUNT',
      amount: 5000000,
      actualPaidVnd: 0,
      remainingToPayVnd: 5000000,
      status: 'approved_pending_transfer',
      waitingBankStatement: true
    }]
  ]);

  const orderMap = new Map([
    ['TIMESBK2626', {
      orderCode: 'TIMESBK2626',
      dataEnv: 'live',
      totalPayable: 10000000,
      actualPaid: 0,
      paymentSchedules: [
        { dueDate: '2027-01-02', amountVnd: 3200000, status: 'pending' },
        { dueDate: '2027-01-10', amountVnd: 6800000, status: 'pending' }
      ]
    }]
  ]);

  // 2) Full match -> paid (NEVER creates 2nd PC!)
  const fullMatch = debitMod.evaluateDebitStatementRowMatchFirst({
    direction: 'OUT',
    amount: 3200000,
    fundAccountGroup: 'COMPANY_BANK',
    txDate: '2027-01-02',
    txFingerprint: 'FP_FULL_1',
    description: 'PC0001 TIMESBK2626'
  }, { existingPcMap, orderMap, dataEnv: 'live' });
  assert.equal(fullMatch.matched, true);
  assert.equal(fullMatch.matchedExistingPc, true);
  assert.equal(fullMatch.shouldCreateNewPc, false, 'Match-First MUST NOT spawn a 2nd PC');
  assert.equal(fullMatch.matchMode, 'MATCH_EXISTING_PC_FULL');
  assert.equal(fullMatch.nextPcStatus, 'paid');
  assert.equal(fullMatch.nextDncStatus, 'paid');
  assert.equal(fullMatch.waitingBankStatement, false);
  assert.equal(fullMatch.actualPaidVndAfter, 3200000);
  assert.equal(fullMatch.remainingToPayVndAfter, 0);

  const appliedFull = debitMod.applyMatchedDebitToExistingPcDoc({
    pcDoc: existingPcMap.get('PC0001'),
    dncDoc: { proposalNo: 'DNC0001', status: 'approved_pending_transfer', dataEnv: 'live' },
    gdCode: 'GD0001',
    txFingerprint: 'FP_FULL_1',
    row: { txDate: '2027-01-02', description: 'PC0001 TIMESBK2626' },
    matchResult: fullMatch,
    actor: { email: 'nv005@timestravel.vn' }
  });
  assert.equal(appliedFull.updatedPcDoc.status, 'paid');
  assert.equal(appliedFull.updatedDncDoc.status, 'paid');
  assert.equal(appliedFull.txUseLockDoc.status, 'active');
  assert.equal(debitMod.isDebitTxUseLockActive(appliedFull.txUseLockDoc), true);

  // Active lock blocks reusing same debit row for another PC
  const activeLocks = new Map([[appliedFull.txUseIdemKey, appliedFull.txUseLockDoc]]);
  const reuseBlocked = debitMod.evaluateDebitStatementRowMatchFirst({
    direction: 'OUT',
    amount: 3200000,
    fundAccountGroup: 'COMPANY_BANK',
    txFingerprint: 'FP_FULL_1',
    description: 'PC0001 TIMESBK2626'
  }, { existingPcMap, orderMap, activeTxUseLocks: activeLocks, dataEnv: 'live' });
  assert.equal(reuseBlocked.matched, false);
  assert.equal(reuseBlocked.reviewReason, 'BANK_TX_ALREADY_CONSUMED_BY_PC');

  // Released lock (`released_by_reversal`) allows re-matching cleanly
  const releasedLocks = new Map([[appliedFull.txUseIdemKey, { ...appliedFull.txUseLockDoc, status: 'released_by_reversal' }]]);
  assert.equal(debitMod.isDebitTxUseLockActive(releasedLocks.get(appliedFull.txUseIdemKey)), false);
  const rematchAfterRev = debitMod.evaluateDebitStatementRowMatchFirst({
    direction: 'OUT',
    amount: 3200000,
    fundAccountGroup: 'COMPANY_BANK',
    txFingerprint: 'FP_FULL_1',
    description: 'PC0001 TIMESBK2626'
  }, { existingPcMap, orderMap, activeTxUseLocks: releasedLocks, dataEnv: 'live' });
  assert.equal(rematchAfterRev.matched, true);

  // 3) Partial match (`amount < remainingToPayVnd`) -> partial_paid recording actualPaid & remaining
  const partial1 = debitMod.evaluateDebitStatementRowMatchFirst({
    direction: 'OUT',
    amount: 2000000,
    fundAccountGroup: 'PL_ACCOUNT',
    txFingerprint: 'FP_PART_1',
    description: 'Chi dot 1 PC0002'
  }, { existingPcMap, orderMap, dataEnv: 'live' });
  assert.equal(partial1.matched, true);
  assert.equal(partial1.shouldCreateNewPc, false);
  assert.equal(partial1.matchMode, 'MATCH_EXISTING_PC_PARTIAL');
  assert.equal(partial1.nextPcStatus, 'partial_paid');
  assert.equal(partial1.actualPaidVndAfter, 2000000);
  assert.equal(partial1.remainingToPayVndAfter, 3000000);

  // 4) Source mismatch -> held for Lan Anh (0 auto-paid, 0 2nd PC)
  const srcMismatch = debitMod.evaluateDebitStatementRowMatchFirst({
    direction: 'OUT',
    amount: 3200000,
    fundAccountGroup: 'NTS_ACCOUNT',
    txFingerprint: 'FP_SRC_BAD',
    description: 'PC0001 TIMESBK2626'
  }, { existingPcMap, orderMap, dataEnv: 'live' });
  assert.equal(srcMismatch.matched, false);
  assert.equal(srcMismatch.shouldCreateNewPc, false);
  assert.equal(srcMismatch.holdInReviewQueue, true);
  assert.equal(srcMismatch.reviewReason, 'SOURCE_ACCOUNT_MISMATCH');

  // 5) Overpayment (`amount > remainingToPayVnd`) -> held for Lan Anh
  const overPay = debitMod.evaluateDebitStatementRowMatchFirst({
    direction: 'OUT',
    amount: 4000000,
    fundAccountGroup: 'COMPANY_BANK',
    txFingerprint: 'FP_OVER',
    description: 'PC0001 TIMESBK2626'
  }, { existingPcMap, orderMap, dataEnv: 'live' });
  assert.equal(overPay.matched, false);
  assert.equal(overPay.shouldCreateNewPc, false);
  assert.equal(overPay.holdInReviewQueue, true);
  assert.equal(overPay.reviewReason, 'EXCEEDS_PC_REMAINING_AMOUNT');

  // 6) recomputeOrderPaymentSchedulesFifo works cleanly on both forward payment AND 5-step Rollback decrease
  const ord = orderMap.get('TIMESBK2626');
  const fwd = debitMod.recomputeOrderPaymentSchedulesFifo(ord, 3200000);
  assert.equal(fwd.paymentSchedules[0].status, 'paid');
  assert.equal(fwd.paymentSchedules[1].status, 'pending');
  assert.equal(fwd.nextPaymentDueDate, '2027-01-10');

  const rev = debitMod.recomputeOrderPaymentSchedulesFifo({ ...ord, paymentSchedules: fwd.paymentSchedules }, 0);
  assert.equal(rev.paymentSchedules[0].status, 'pending');
  assert.equal(rev.paymentSchedules[0].paidAmountVnd, 0);
  assert.equal(rev.paymentSchedules[0].remainingAmountVnd, 3200000);
  assert.equal(rev.nextPaymentDueDate, '2027-01-02');
});

test('T32 W1 [TC07] Hygiene check: Zero Unicode Emoji & Zero External CDN across all owned files', () => {
  const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;
  const owned = [
    'functions/api/ops-vouchers.js',
    'functions/_lib/debitAutoPcEngine.js',
    'tests/v61146_t32_disbursement_api.test.cjs'
  ];
  for (const rel of owned) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
  }
});
