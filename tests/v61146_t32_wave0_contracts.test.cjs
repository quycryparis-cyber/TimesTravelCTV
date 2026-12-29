'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

function createMockTx(initialDocs = {}) {
  const store = new Map(Object.entries(initialDocs));
  const writes = [];
  const tx = {
    async batchGet(docNames) {
      const map = new Map();
      for (const name of docNames) {
        if (store.has(name)) {
          map.set(name, { exists: true, data: structuredClone(store.get(name)) });
        } else {
          map.set(name, { exists: false, data: null });
        }
      }
      return map;
    },
    set(collection, docId, dataObj) {
      const name = `projects/timestravelctv/databases/(default)/documents/${collection}/${docId}`;
      store.set(name, structuredClone(dataObj));
      writes.push({ collection, docId, dataObj: structuredClone(dataObj) });
    }
  };
  return { tx, store, writes };
}

test('T32 W0 [1/7] opsSchema.js: DISBURSEMENT_PROPOSALS, 78-col PHAN_QUYEN_78, statuses/prefixes, 4-tab RECONCILE_2027_4TAB_COLS & isRecordTestData', async () => {
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');

  assert.equal(schema.OPS_COLLECTIONS.DISBURSEMENT_PROPOSALS, 'ops_disbursement_proposals');

  // 78-col constants + full backward compatibility with 75/76 aliases
  assert.equal(schema.PHAN_QUYEN_78_RANGE, 'A:BZ');
  assert.equal(schema.PHAN_QUYEN_78_COL_COUNT, 78);
  assert.equal(schema.PHAN_QUYEN_75_RANGE, 'A:BZ');
  assert.equal(schema.PHAN_QUYEN_75_COL_COUNT, 78);
  assert.equal(schema.PHAN_QUYEN_76_RANGE, 'A:BX');
  assert.equal(schema.PHAN_QUYEN_76_COL_COUNT, 76);
  assert.equal(schema.PHAN_QUYEN_78_COLUMNS.length, 78);
  assert.equal(schema.PHAN_QUYEN_78_COLUMNS[76].col, 'BY');
  assert.equal(schema.PHAN_QUYEN_78_COLUMNS[76].key, 'canCreateDisbursementProposal');
  assert.equal(schema.PHAN_QUYEN_78_COLUMNS[77].col, 'BZ');
  assert.equal(schema.PHAN_QUYEN_78_COLUMNS[77].key, 'canClassifyCashflow');

  // isCheckboxRbacSource accepts all phan_quyen_* checkbox sources without hardcoding 75col only
  assert.equal(schema.isCheckboxRbacSource('phan_quyen_75col_a_bw'), true);
  assert.equal(schema.isCheckboxRbacSource('phan_quyen_76col_a_bx'), true);
  assert.equal(schema.isCheckboxRbacSource('phan_quyen_78col_a_bz'), true);
  assert.equal(schema.isCheckboxRbacSource('phan_quyen_80col_a_cb'), true);
  assert.equal(schema.isCheckboxRbacSource('phan_quyen_66col_a_bn'), false);
  assert.equal(schema.isCheckboxRbacSource('legacy_11roles'), false);
  assert.equal(schema.isCheckboxRbacSource(''), false);

  // Disbursement proposal constants & formatters
  assert.deepEqual(schema.DISBURSEMENT_PROPOSAL_STATUSES, {
    DRAFT: 'draft',
    PENDING_APPROVAL: 'pending_approval',
    RETURNED: 'returned',
    APPROVED_PENDING_TRANSFER: 'approved_pending_transfer',
    PARTIAL_PAID: 'partial_paid',
    PAID: 'paid',
    CANCELLED: 'cancelled'
  });
  assert.deepEqual(schema.DISBURSEMENT_KINDS, {
    ORDER: 'order',
    OUTSIDE_ORDER: 'outside_order'
  });
  assert.equal(schema.DISBURSEMENT_CODE_COUNTER_SPECS.DNC.defaultStart, 1);
  assert.equal(schema.DISBURSEMENT_CODE_COUNTER_SPECS.DNC.padWidth, 4);
  assert.equal(schema.DISBURSEMENT_CODE_COUNTER_SPECS.PC.defaultStart, 1);
  assert.equal(schema.DISBURSEMENT_CODE_COUNTER_SPECS.PC.padWidth, 4);
  assert.equal(schema.formatDisbursementProposalCode(1), 'DNC0001');
  assert.equal(schema.formatDisbursementProposalCode(10000), 'DNC10000');
  assert.equal(schema.formatCanonicalPaymentVoucherCode(1), 'PC0001');
  assert.equal(schema.formatCanonicalPaymentVoucherCode(10000), 'PC10000');
  assert.equal(schema.formatDisbursementTransferCopyText('PC0001', 'TIMESBK2626'), 'PC0001 TIMESBK2626');
  assert.equal(schema.formatDisbursementTransferCopyText('PC0001', ''), 'PC0001');

  // 4-tab RECONCILE_2027_4TAB_COLS exact coordinates
  const tabs = schema.RECONCILE_2027_4TAB_COLS;
  assert.equal(tabs.COMPANY_BANK.gid, 1503);
  assert.equal(tabs.COMPANY_BANK.sheetTab, 'TK công ty');
  assert.equal(tabs.COMPANY_BANK.voucherCodeCol, 'U');
  assert.equal(tabs.COMPANY_BANK.voucherStatusCol, 'V');
  assert.equal(tabs.COMPANY_BANK.categoryCol, 'N');
  assert.equal(tabs.COMPANY_BANK.noteCol, 'O');
  assert.equal(tabs.COMPANY_BANK.txDateCol, 'C');
  assert.equal(tabs.COMPANY_BANK.debitCol, 'E');
  assert.equal(tabs.COMPANY_BANK.creditCol, 'F');
  assert.equal(tabs.COMPANY_BANK.contentCol, 'I');
  assert.equal(tabs.COMPANY_BANK.txCodeCol, 'J');
  assert.equal(tabs.COMPANY_BANK.confirmedOrderCol, 'L');
  assert.equal(tabs.COMPANY_BANK.suggestedOrderCol, 'M');
  assert.equal(tabs.COMPANY_BANK.rowIdCol, 'AC');

  assert.equal(tabs.NTS_ACCOUNT.gid, 2026122301);
  assert.equal(tabs.NTS_ACCOUNT.voucherCodeCol, 'U');
  assert.equal(tabs.NTS_ACCOUNT.voucherStatusCol, 'V');
  assert.equal(tabs.NTS_ACCOUNT.categoryCol, 'N');
  assert.equal(tabs.NTS_ACCOUNT.rowIdCol, 'AC');

  assert.equal(tabs.OTHER_SOURCE.gid, 2026122302);
  assert.equal(tabs.OTHER_SOURCE.voucherCodeCol, 'U');
  assert.equal(tabs.OTHER_SOURCE.voucherStatusCol, 'V');
  assert.equal(tabs.OTHER_SOURCE.categoryCol, 'N');
  assert.equal(tabs.OTHER_SOURCE.rowIdCol, 'AC');

  assert.equal(tabs.PL_ACCOUNT.gid, 1504);
  assert.equal(tabs.PL_ACCOUNT.sheetTab, 'TK PL');
  assert.equal(tabs.PL_ACCOUNT.voucherCodeCol, 'AC');
  assert.equal(tabs.PL_ACCOUNT.voucherStatusCol, 'AD');
  assert.equal(tabs.PL_ACCOUNT.categoryCol, 'Y');
  assert.equal(tabs.PL_ACCOUNT.noteCol, 'Z');
  assert.equal(tabs.PL_ACCOUNT.txDateCol, 'D');
  assert.equal(tabs.PL_ACCOUNT.txCodeCol, 'F');
  assert.equal(tabs.PL_ACCOUNT.debitCol, 'I');
  assert.equal(tabs.PL_ACCOUNT.creditCol, 'J');
  assert.equal(tabs.PL_ACCOUNT.contentCol, 'K');
  assert.equal(tabs.PL_ACCOUNT.partnerCol, 'O');
  assert.equal(tabs.PL_ACCOUNT.confirmedOrderCol, 'W');
  assert.equal(tabs.PL_ACCOUNT.suggestedOrderCol, 'X');
  assert.deepEqual(tabs.PL_ACCOUNT.protectedBankCols, ['U', 'V', 'W', 'X']);

  assert.equal(schema.resolveReconcile2027TabCols('TK PL').gid, 1504);
  assert.equal(schema.resolveReconcile2027TabCols(1503).fundAccountGroup, 'COMPANY_BANK');
  assert.equal(schema.isProtectedReconcile2027BankCol('TK PL', 'U'), true);
  assert.equal(schema.isProtectedReconcile2027BankCol('TK PL', 'W'), true);
  assert.equal(schema.isProtectedReconcile2027BankCol('TK PL', 'AC'), false);
  assert.equal(schema.isProtectedReconcile2027BankCol('TK công ty', 'U'), false);

  // isRecordTestData: explicit flag only (NEVER date-based!)
  assert.equal(schema.isRecordTestData({ isTestData: true }), true);
  assert.equal(schema.isRecordTestData({ isAcceptanceTest: true }), true);
  assert.equal(schema.isRecordTestData({ bookedDate: '2026-12-20', isTestData: false }), false);
  assert.equal(schema.isRecordTestData({ bookedDate: '2026-12-20' }), false);
  assert.equal(schema.isRecordTestData(null), false);
});

test('T32 W0 [2/7] opsFinanceSchema.js: normalizeVoucherType safe against DNC/unknown, fund filter, statement date & isVerifiedBankCashVoucher', async () => {
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  // Nuclear trap fix: DNC and unknown tokens MUST NEVER coerce to 'PT'
  assert.equal(fin.normalizeVoucherType('DNC'), 'DNC');
  assert.notEqual(fin.normalizeVoucherType('DNC'), 'PT');
  assert.equal(fin.normalizeVoucherType('DISBURSEMENT_PROPOSAL'), 'DNC');
  assert.equal(fin.normalizeVoucherType('UNKNOWN_TYPE'), '');
  assert.equal(fin.normalizeVoucherType(''), '');
  assert.equal(fin.normalizeVoucherType(null), '');
  assert.equal(fin.normalizeVoucherType('PT'), 'PT');
  assert.equal(fin.normalizeVoucherType('RECEIPT'), 'PT');
  assert.equal(fin.normalizeVoucherType('PC'), 'PC');
  assert.equal(fin.normalizeVoucherType('PAYMENT'), 'PC');
  assert.equal(fin.normalizeVoucherType('PTC'), 'PTC');
  assert.equal(fin.normalizeVoucherType('CQ'), 'CQ');
  assert.equal(fin.normalizeVoucherType('ADJ'), 'ADJ');

  // Re-exported isRecordTestData
  assert.equal(fin.isRecordTestData({ isTestData: true }), true);
  assert.equal(fin.isRecordTestData({ isAcceptanceTest: true }), true);
  assert.equal(fin.isRecordTestData({ voucherDate: '2026-12-25' }), false);

  // normalizeFundAccountGroupFilter
  assert.equal(fin.normalizeFundAccountGroupFilter(''), 'ALL');
  assert.equal(fin.normalizeFundAccountGroupFilter('Tất cả'), 'ALL');
  assert.equal(fin.normalizeFundAccountGroupFilter('TK công ty'), 'COMPANY_BANK');
  assert.equal(fin.normalizeFundAccountGroupFilter('COMPANY_BANK'), 'COMPANY_BANK');
  assert.equal(fin.normalizeFundAccountGroupFilter('TK PL'), 'PL_ACCOUNT');
  assert.equal(fin.normalizeFundAccountGroupFilter('TK NTS'), 'NTS_ACCOUNT');
  assert.equal(fin.normalizeFundAccountGroupFilter('Nguồn khác'), 'OTHER_SOURCE');
  assert.equal(fin.normalizeFundAccountGroupFilter('SUPPLIER_FUND_OFFSET'), 'ALL');

  // resolveStatementTxDateIso: statementDate || bankTxDate || txDate || reconciledAt; NEVER checkIn / bookedDate
  assert.equal(
    fin.resolveStatementTxDateIso({
      statementDate: '2027-01-15',
      bankTxDate: '2027-01-16',
      txDate: '2027-01-17',
      reconciledAt: '2027-01-18T02:00:00Z',
      checkIn: '2027-02-01',
      bookedDate: '2026-12-28'
    }),
    '2027-01-15'
  );
  assert.equal(fin.resolveStatementTxDateIso({ bankTxDate: '18/01/2027', txDate: '2027-01-19' }), '2027-01-18');
  assert.equal(fin.resolveStatementTxDateIso({ txDate: '2027-01-20', reconciledAt: '2027-01-21T02:00:00Z' }), '2027-01-20');
  // 2027-01-21T18:30:00Z == 2027-01-22 01:30 GMT+7
  assert.equal(fin.resolveStatementTxDateIso({ reconciledAt: '2027-01-21T18:30:00Z' }), '2027-01-22');
  assert.equal(fin.resolveStatementTxDateIso({ checkIn: '2027-02-10', bookedDate: '2027-01-01' }), '');

  // isVerifiedBankCashVoucher
  assert.equal(
    fin.isVerifiedBankCashVoucher({
      voucherNo: 'PT1005',
      voucherType: 'PT',
      status: 'confirmed',
      bankTxId: 'TX_LIVE_1',
      fundAccountGroup: 'COMPANY_BANK',
      isVerified: true
    }),
    true
  );
  assert.equal(
    fin.isVerifiedBankCashVoucher({
      voucherNo: 'PC0001',
      voucherType: 'PC',
      status: 'paid',
      disbursementStatus: 'matched_paid',
      linkedBankTxId: 'TX_DEBIT_1',
      fundAccountGroup: 'PL_ACCOUNT',
      waitingBankStatement: false
    }),
    true
  );
  // Blocked cases
  for (const blocked of [
    { voucherNo: 'PTC0001', voucherType: 'PTC', status: 'pending', bankTxId: 'TX1' },
    { voucherNo: 'CQ0001', voucherType: 'CQ', status: 'confirmed', bankTxId: 'TX1' },
    { voucherNo: 'DNC0001', voucherType: 'DNC', status: 'approved_pending_transfer' },
    { voucherNo: 'PC0002', voucherType: 'PC', status: 'paid', fundAccountGroup: 'SUPPLIER_FUND_OFFSET', bankTxId: 'TX1' },
    { voucherNo: 'PC0003', voucherType: 'PC', recordKind: 'payment_request', status: 'confirmed', bankTxId: 'TX1' },
    { voucherNo: 'PC0004', voucherType: 'PC', recordKind: 'advance_request', status: 'confirmed', bankTxId: 'TX1' },
    { voucherNo: 'PT1006', voucherType: 'PT', status: 'voided', bankTxId: 'TX1' },
    { voucherNo: 'PT1007', voucherType: 'PT', status: 'cancelled', bankTxId: 'TX1' },
    { voucherNo: 'PT1008', voucherType: 'PT', status: 'pending', bankTxId: 'TX1' },
    { voucherNo: 'PC0005', voucherType: 'PC', status: 'approved_pending_transfer', waitingBankStatement: true, isVerified: true },
    { voucherNo: 'PT1001', voucherType: 'PT', status: 'confirmed', bankTxId: 'TX1', isTestData: true },
    { voucherNo: 'PT1002', voucherType: 'PT', status: 'confirmed', bankTxId: 'TX2', isAcceptanceTest: true }
  ]) {
    assert.equal(fin.isVerifiedBankCashVoucher(blocked), false, `Must reject ${JSON.stringify(blocked)}`);
  }
});

test('T32 W0 [3/7] opsFirestore.js: allocateCanonicalPcBatchInTx, allocateCanonicalDncInTx, fsRunQuery(dataEnv, limit:2000) & resolveOpsActor BY/BZ source guards', async () => {
  const fsMod = await importEsm('functions', '_lib', 'opsFirestore.js');
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv' };

  // 1. Fresh PC counter starts at PC0001 and allocates monotonic batch (0 year reset)
  const mock1 = createMockTx();
  const pc1 = await fsMod.allocateCanonicalPcBatchInTx(mock1.tx, env, 'live', 'PC', 1);
  assert.deepEqual(pc1, ['PC0001']);
  const pcBatch = await fsMod.allocateCanonicalPcBatchInTx(mock1.tx, env, 'live', 'PC', 3);
  assert.deepEqual(pcBatch, ['PC0002', 'PC0003', 'PC0004']);
  const counterDoc = mock1.store.get('projects/timestravelctv/databases/(default)/documents/ops_counters/live_PC');
  assert.equal(counterDoc.currentSeq, 4);
  assert.equal(counterDoc.startNumber, 1);

  // 2. Rollover past 9999 -> PC10000 (never truncates!)
  const mockRoll = createMockTx({
    'projects/timestravelctv/databases/(default)/documents/ops_counters/live_PC': {
      counterId: 'live_PC',
      dataEnv: 'live',
      prefix: 'PC',
      startNumber: 1,
      currentSeq: 9999
    }
  });
  const pcRoll = await fsMod.allocateCanonicalPcBatchInTx(mockRoll.tx, env, 'live', 'PC', 2);
  assert.deepEqual(pcRoll, ['PC10000', 'PC10001']);

  // 3. DNC counter starts at DNC0001 -> DNC0002 and rolls past 9999 -> DNC10000
  const mockDnc = createMockTx();
  assert.equal(await fsMod.allocateCanonicalDncInTx(mockDnc.tx, env, 'pilot'), 'DNC0001');
  assert.equal(await fsMod.allocateCanonicalDncInTx(mockDnc.tx, env, 'pilot'), 'DNC0002');
  const mockDncRoll = createMockTx({
    'projects/timestravelctv/databases/(default)/documents/ops_counters/live_DNC': {
      counterId: 'live_DNC',
      dataEnv: 'live',
      prefix: 'DNC',
      startNumber: 1,
      currentSeq: 9999
    }
  });
  assert.equal(await fsMod.allocateCanonicalDncInTx(mockDncRoll.tx, env, 'live'), 'DNC10000');

  // 4. fsRunQuery supports dataEnv EQUAL + limit: 2000 + clean fallback_bounded when mock lacks :runQuery
  let runQueryPayload = null;
  const resRunQuery = await fsMod.fsRunQuery(
    env,
    'sa_tok',
    'ops_vouchers_cash',
    { fieldPath: 'dataEnv', op: 'EQUAL', value: 'live', limit: 2000 },
    async (url, init) => {
      assert.ok(url.endsWith(':runQuery'));
      runQueryPayload = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        async json() {
          return [
            {
              document: {
                name: 'projects/timestravelctv/databases/(default)/documents/ops_vouchers_cash/PC0001',
                fields: { dataEnv: { stringValue: 'live' }, voucherNo: { stringValue: 'PC0001' } }
              }
            }
          ];
        }
      };
    }
  );
  assert.equal(resRunQuery.driver, 'run_query');
  assert.equal(resRunQuery.truncated, false);
  assert.equal(runQueryPayload.structuredQuery.limit, 2000);
  assert.equal(runQueryPayload.structuredQuery.where.fieldFilter.field.fieldPath, 'dataEnv');
  assert.equal(resRunQuery.docs.length, 1);

  const resFallback = await fsMod.fsRunQuery(
    env,
    'sa_tok',
    'ops_vouchers_cash',
    { fieldPath: 'dataEnv', op: 'EQUAL', value: 'live', limit: 2000 },
    async (url) => {
      if (url.endsWith(':runQuery')) return { ok: false, status: 404, async json() { return {}; } };
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            documents: [
              { name: 'projects/timestravelctv/databases/(default)/documents/ops_vouchers_cash/PC0001', fields: { dataEnv: { stringValue: 'live' } } },
              { name: 'projects/timestravelctv/databases/(default)/documents/ops_vouchers_cash/PC9999', fields: { dataEnv: { stringValue: 'pilot' } } }
            ]
          };
        }
      };
    }
  );
  assert.equal(resFallback.driver, 'fallback_bounded');
  assert.equal(resFallback.docs.length, 1);
  assert.equal(resFallback.docs[0].id, 'PC0001');

  // 5. Verify resolveOpsActor initializes BY/BZ in BOTH legacy and checkbox branches (never auto-grants NV005 BY or NV007 BZ)
  const fsSrc = readRepo('functions/_lib/opsFirestore.js');
  const byMatches = fsSrc.match(/canCreateDisbursementProposal:/g) || [];
  const bzMatches = fsSrc.match(/canClassifyCashflow:/g) || [];
  assert.ok(byMatches.length >= 3, 'resolveOpsActor must initialize canCreateDisbursementProposal in pilot, legacy & checkbox branches');
  assert.ok(bzMatches.length >= 3, 'resolveOpsActor must initialize canClassifyCashflow in pilot, legacy & checkbox branches');
  assert.match(fsSrc, /canCreateDisbursementProposal:\s*Boolean\(\s*isSuperAdmin75[\s\S]*p75\.canCreateDisbursementProposal === true/);
  assert.match(fsSrc, /canClassifyCashflow:\s*Boolean\(\s*isSuperAdmin75[\s\S]*p75\.canClassifyCashflow === true/);
});

test('T32 W0 [4/7] opsPolicyGuards.js: 6-role RBAC matrix for BY, BT, AO (hard-locks NV007), BZ & M05 real Founder-only isTestData guard', async () => {
  const guards = await importEsm('functions', '_lib', 'opsPolicyGuards.js');

  const nv001Founder = {
    email: 'founder@timestravel.vn',
    staffId: 'NV001',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    isFounderViewer: true
  };
  const nv002Ceo = {
    email: 'ceo@timestravel.vn',
    staffId: 'NV002',
    staffRole: 'ceo',
    isCeo: true,
    permissions: {}
  };
  const nv005LanAnh = {
    email: 'dieuhanh.timestravel@gmail.com',
    staffId: 'NV005',
    staffRole: 'accountant_general',
    accountingSubrole: 'accountant_general',
    isGeneralAccountant: true,
    canCreatePaymentVoucher: true,
    canApproveDisbursement: true,
    canClassifyCashflow: true,
    canCreateDisbursementProposal: false,
    permissions: { col_AO: true, col_AP: true, col_BT: true, col_BZ: true, col_BY: false }
  };
  const nv006Tax = {
    email: 'thue@timestravel.vn',
    staffId: 'NV006',
    staffRole: 'accountant_tax',
    accountingSubrole: 'accountant_tax',
    isTaxAccountant: true,
    permissions: {}
  };
  const nv007PhuongLinh = {
    email: 'thanhtoan@timestravel.vn',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    accountingSubrole: 'accountant_payment',
    isPaymentAccountant: true,
    canCreateDisbursementProposal: true,
    canClassifyCashflow: false,
    canApproveDisbursement: false,
    // Even if poisoned with AO flags, NV007 MUST remain hard-blocked from issuing PC vouchers!
    canCreatePaymentVoucher: true,
    permissions: { col_BY: true, col_BL: true, col_AO: true, col_BT: false, col_BZ: false }
  };
  const salesActor = {
    email: 'sales@timestravel.vn',
    staffId: 'NV016',
    staffRole: 'sales',
    permissions: {}
  };
  const pilotReadOnlyFounder = {
    email: 'book.timestravel@gmail.com',
    staffId: 'NV001',
    staffRole: 'founder',
    isSuperAdmin: true,
    isPersonaReadOnly: true,
    pilotPersonaActive: 'founder'
  };
  const pilotInteractiveFounder = {
    email: 'book.timestravel@gmail.com',
    staffId: 'NV001',
    staffRole: 'founder',
    isSuperAdmin: true,
    isPersonaReadOnly: false,
    isPilotInteractiveTest: true,
    pilotPersonaActive: 'founder'
  };

  // BY: Create disbursement proposal
  assert.equal(guards.canCreateDisbursementProposalActor(nv001Founder), true);
  assert.equal(guards.canCreateDisbursementProposalActor(nv007PhuongLinh), true);
  assert.equal(guards.canCreateDisbursementProposalActor(nv005LanAnh), false);
  assert.equal(guards.canCreateDisbursementProposalActor(nv006Tax), false);
  assert.equal(guards.canCreateDisbursementProposalActor(nv002Ceo), false);
  assert.equal(guards.canCreateDisbursementProposalActor(salesActor), false);
  assert.equal(guards.canCreateDisbursementProposalActor(pilotReadOnlyFounder), false);

  // BT: Approve disbursement proposal
  assert.equal(guards.canApproveDisbursementActor(nv001Founder), true);
  assert.equal(guards.canApproveDisbursementActor(nv005LanAnh), true);
  assert.equal(guards.canApproveDisbursementActor(nv007PhuongLinh), false);
  assert.equal(guards.canApproveDisbursementActor(nv006Tax), false);
  assert.equal(guards.canApproveDisbursementActor(nv002Ceo), false);
  assert.equal(guards.canApproveDisbursementActor(salesActor), false);

  // AO: Issue payment voucher PC (NV007 HARD-BLOCKED even if AO poisoned!)
  assert.equal(guards.canIssuePaymentVoucherActor(nv001Founder), true);
  assert.equal(guards.canIssuePaymentVoucherActor(nv005LanAnh), true);
  assert.equal(guards.canIssuePaymentVoucherActor(nv007PhuongLinh), false);
  assert.equal(guards.canIssuePaymentVoucherActor(nv006Tax), false);
  assert.equal(guards.canIssuePaymentVoucherActor(nv002Ceo), false);
  assert.equal(guards.canIssuePaymentVoucherActor(salesActor), false);

  // BZ: Classify cashflow
  assert.equal(guards.canClassifyCashflowActor(nv001Founder), true);
  assert.equal(guards.canClassifyCashflowActor(nv005LanAnh), true);
  assert.equal(guards.canClassifyCashflowActor(nv007PhuongLinh), false);
  assert.equal(guards.canClassifyCashflowActor(nv006Tax), false);
  assert.equal(guards.canClassifyCashflowActor(nv002Ceo), false);
  assert.equal(guards.canClassifyCashflowActor(salesActor), false);

  // M05: Manage isTestData flag (ONLY real Founder/SuperAdmin, NEVER Pilot Read-Only or Persona!)
  assert.equal(guards.canManageTestDataFlagActor(nv001Founder), true);
  assert.equal(guards.canManageTestDataFlagActor(pilotReadOnlyFounder), false);
  assert.equal(guards.canManageTestDataFlagActor(pilotInteractiveFounder), false);
  assert.equal(guards.canManageTestDataFlagActor(nv002Ceo), false);
  assert.equal(guards.canManageTestDataFlagActor(nv005LanAnh), false);
  assert.equal(guards.canManageTestDataFlagActor(nv006Tax), false);
  assert.equal(guards.canManageTestDataFlagActor(nv007PhuongLinh), false);
  assert.equal(guards.canManageTestDataFlagActor(salesActor), false);

  // HTTP assert helpers return 401/403/null properly
  assert.equal(guards.assertCanCreateDisbursementProposal(nv007PhuongLinh), null);
  assert.equal(guards.assertCanCreateDisbursementProposal(nv005LanAnh).status, 403);
  assert.equal(guards.assertCanIssuePaymentVoucher(nv007PhuongLinh).status, 403);
  assert.equal(guards.assertCanClassifyCashflow(nv007PhuongLinh).status, 403);
  assert.equal(guards.assertCanManageTestDataFlag(pilotReadOnlyFounder).status, 403);
  assert.equal(guards.assertCanManageTestDataFlag(null).status, 401);
});

test('T32 W0 [5/7] kpiSheetSync.js: FORBIDDEN F..Z (21 cols), vertical Row-68 parser, 4-gate dynamic filter (0% hardcode)', async () => {
  const kpi = await importEsm('functions', '_lib', 'kpiSheetSync.js');

  // 1. FORBIDDEN_CASHFLOW_MUTATION_COLS locks all 21 columns F..Z
  assert.equal(kpi.FORBIDDEN_CASHFLOW_MUTATION_COLS.length, 21);
  assert.equal(kpi.FORBIDDEN_CASHFLOW_MUTATION_COLS[0], 'F');
  assert.equal(kpi.FORBIDDEN_CASHFLOW_MUTATION_COLS[20], 'Z');

  // 2. Vertical Row-68 parser (Priority 1) with startRowNumber=68, blank col E, pre-2027 skip, formula guard & duplicate detection
  const row68Grid = [
    ['Kỳ (YYYY-MM)', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'],
    ['2026-12', 'VPĐN', 'NV016', 'Sales 16', '50.000.000'],
    ['2027-01', 'VPĐN', 'NV016', 'Sales 16', '80.000.000'],
    ['2027-01', 'VPĐN', 'NV017', 'Sales 17', ''],
    ['2027-01', 'VPĐN', 'NV018', 'Sales 18', '=SUM(E69:E70)'],
    ['2027-03', 'VPĐN', 'NV016', 'Sales 16', '40.000.000'],
    ['2027-03', 'VPHN', 'NV016', 'Sales 16', '60.000.000']
  ];
  const parsed = kpi.parseCashflowKpiSheetRows(row68Grid, { targetYear: 2027, startRowNumber: 68 });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.tableFormat, 'vertical_row68');
  assert.equal(parsed.headerRowNumber, 68);
  assert.equal(parsed.skippedPre2027Rows.length, 1);
  assert.equal(parsed.monthsByYm['2026-12'], undefined);
  assert.equal(parsed.monthsByCompositeKey['2027-01'].NV016__VPĐN.kpiTargetVnd, 80000000);
  assert.equal(parsed.monthsByCompositeKey['2027-01'].NV016__VPĐN.sourceRowNumber, 70);
  assert.equal(parsed.monthsByCompositeKey['2027-01'].NV017__VPĐN.rowExistsOnSheet, true);
  assert.equal(parsed.monthsByCompositeKey['2027-01'].NV017__VPĐN.kpiTargetVnd, null);
  assert.equal(parsed.monthsByCompositeKey['2027-01'].NV018__VPĐN.hasFormulaOnCellE, true);
  // Dual-Key mid-month transfer preserved without overwriting
  assert.equal(parsed.monthsByCompositeKey['2027-03'].NV016__VPĐN.kpiTargetVnd, 40000000);
  assert.equal(parsed.monthsByCompositeKey['2027-03'].NV016__VPHN.kpiTargetVnd, 60000000);
  assert.equal(parsed.multiBranchSamePeriodStaff.length, 1);
  assert.equal(parsed.duplicateCompositeKeys.length, 0);

  // Duplicate exact (ym, staffId, branchCode) detected
  const dupParsed = kpi.parseCashflowKpiSheetRows([
    ['Kỳ', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'],
    ['2027-01', 'VPĐN', 'NV016', 'Sales 16', '80.000.000'],
    ['2027-01', 'VPĐN', 'NV016', 'Sales 16', '90.000.000']
  ], { startRowNumber: 68 });
  assert.equal(dupParsed.duplicateCompositeKeys.length, 1);
  assert.deepEqual(dupParsed.duplicateCompositeKeys[0].rowNumbers, [69, 70]);

  // 3. 4-gate dynamic filter (0% hardcode): 01/2027 VPĐN yields exact 6 Sales, separates manager, isolates conflicts
  const roster = [
    { staffId: 'NV001', fullName: 'Founder', role: 'founder', branchCode: 'HQ', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV002', fullName: 'CEO', role: 'ceo', branchCode: 'HQ', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV005', fullName: 'KT Tong Hop', role: 'accountant_general', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV006', fullName: 'KT Thue', role: 'accountant_tax', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV007', fullName: 'KT Thanh Toan', role: 'accountant_payment', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV011', fullName: 'Operator 11', role: 'tour_operator', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV012', fullName: 'Sales 12', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV013', fullName: 'Manager 13', role: 'manager', isBranchManager: true, branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV014', fullName: 'Sales 14', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV015', fullName: 'Sales 15 No KPI', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV016', fullName: 'Sales 16', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV017', fullName: 'Sales 17', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV018', fullName: 'Sales 18', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV021', fullName: 'Conflict 21', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, crossTabStatusConflict: true },
    { staffId: 'NV028', fullName: 'Paused 28', role: 'sales', branchCode: 'VPĐN', status: 'TẠM NGHỈ', isPaused: true, isWorking: false },
    { staffId: 'NV024', stableKey: 'HIST:NV024:29', fullName: 'Hist 24', role: 'sales', branchCode: 'VPĐN', isFrozenHist: true },
    { staffId: 'NV090', fullName: 'Probation 90', role: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, isProbation: true }
  ];
  const policies = [
    { staffId: 'NV005', role: 'accountant_general', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'NO_KPI', ruleStatus: 'READY' },
    { staffId: 'NV011', role: 'tour_operator', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'REWARD_ONLY_NO_PENALTY', ruleStatus: 'READY' },
    { staffId: 'NV012', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY' },
    { staffId: 'NV013', role: 'manager', isBranchManager: true, branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'KPI_ELIGIBILITY_GATE', ruleStatus: 'READY' },
    { staffId: 'NV014', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY' },
    { staffId: 'NV015', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'NO_KPI', ruleStatus: 'READY' },
    { staffId: 'NV016', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY' },
    { staffId: 'NV017', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY' },
    { staffId: 'NV018', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY' },
    { staffId: 'NV021', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', exceptionCode: 'PENDING_APPROVAL' },
    { staffId: 'NV090', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', isProbation: true, ruleStatus: 'READY' }
  ];
  const eligible = kpi.resolveEligibleKpiStaffForPeriod({
    periodYm: '2027-01',
    branchCode: 'VPĐN',
    staffProfiles: roster,
    commissionPolicies: policies,
    kpiTargetsByCompositeKey: {
      NV016__VPĐN: { kpiTargetVnd: 80000000, sheetSyncState: 'synced' }
    }
  });
  assert.deepEqual(
    eligible.salesKpiRows.map((r) => r.staffId),
    ['NV011', 'NV012', 'NV014', 'NV016', 'NV017', 'NV018']
  );
  assert.deepEqual(eligible.managerKpiRows.map((r) => r.staffId), ['NV013']);
  assert.equal(eligible.managerKpiRows[0].kpiTargetVnd, null);
  assert.equal(eligible.managerKpiRows[0].kpiStatusLabel, 'Chưa giao KPI');
  assert.deepEqual(eligible.excludedConflictStaff.map((r) => r.staffId), ['NV021']);
  assert.equal(eligible.salesKpiRows.find((r) => r.staffId === 'NV016').kpiTargetVnd, 80000000);
  assert.equal(eligible.salesKpiRows.find((r) => r.staffId === 'NV017').kpiTargetVnd, null);
  assert.equal(eligible.salesKpiRows.find((r) => r.staffId === 'NV017').kpiStatusLabel, 'Chưa giao KPI');

  // Verify ZERO hardcoding of the 6 VPĐN staff IDs inside resolveEligibleKpiStaffForPeriod
  const fnBody = kpi.resolveEligibleKpiStaffForPeriod.toString();
  for (const forbiddenId of ['NV011', 'NV012', 'NV013', 'NV014', 'NV015', 'NV016', 'NV017', 'NV018', 'NV021', 'NV028']) {
    assert.equal(fnBody.includes(forbiddenId), false, `resolveEligibleKpiStaffForPeriod must NEVER hardcode ${forbiddenId}`);
  }
});

test('T32 W0 [6/7] kpiSheetSync.js: reconcileCashflowRow68TwoWay (blank-clear, 409 conflict, Dual-Key) & surgical col-E / A69:E writeback payloads', async () => {
  const kpi = await importEsm('functions', '_lib', 'kpiSheetSync.js');

  // 1. Sheet clears cell E (50M -> "") while Web is 'synced' -> Web auto-clears to null ('Chưa giao KPI')
  const localSynced = {
    targetsByCompositeKey: {
      NV016__VPĐN: {
        ym: '2027-01',
        staffId: 'NV016',
        staffName: 'Sales 16',
        branchCode: 'VPĐN',
        kpiTargetVnd: 50000000,
        lastSyncedSheetTargetVnd: 50000000,
        sheetSyncState: 'synced'
      },
      NV017__VPĐN: {
        ym: '2027-01',
        staffId: 'NV017',
        staffName: 'Sales 17',
        branchCode: 'VPĐN',
        kpiTargetVnd: 60000000,
        lastSyncedSheetTargetVnd: 60000000,
        sheetSyncState: 'synced'
      }
    }
  };
  const sheetParsed = kpi.parseCashflowKpiSheetRows([
    ['Kỳ', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'],
    ['2027-01', 'VPĐN', 'NV016', 'Sales 16', ''],
    ['2027-01', 'VPĐN', 'NV017', 'Sales 17', '75.000.000']
  ], { startRowNumber: 68 });
  const rec1 = kpi.reconcileCashflowRow68TwoWay(localSynced, sheetParsed, '2027-01');
  assert.equal(rec1.ok, true);
  assert.equal(rec1.conflicts.length, 0);
  assert.equal(rec1.targetsByCompositeKey.NV016__VPĐN.kpiTargetVnd, null);
  assert.equal(rec1.targetsByCompositeKey.NV016__VPĐN.kpiStatusLabel, 'Chưa giao KPI');
  assert.equal(rec1.targetsByCompositeKey.NV017__VPĐN.kpiTargetVnd, 75000000);
  assert.equal(rec1.updatedFromSheet.find((u) => u.staffId === 'NV016').clearedToNull, true);

  // 2. Concurrent conflict (both Web & Sheet modified since lastSyncedSheetTargetVnd) -> 409 KPI_SHEET_CONFLICT
  const localDirty = {
    targetsByCompositeKey: {
      NV016__VPĐN: {
        ym: '2027-01',
        staffId: 'NV016',
        staffName: 'Sales 16',
        branchCode: 'VPĐN',
        kpiTargetVnd: 65000000,
        lastSyncedSheetTargetVnd: 50000000,
        sheetSyncState: 'web_dirty'
      }
    }
  };
  const recConflict = kpi.reconcileCashflowRow68TwoWay(localDirty, sheetParsed, '2027-01');
  assert.equal(recConflict.ok, false);
  assert.equal(recConflict.status, 409);
  assert.equal(recConflict.errorCode, 'KPI_SHEET_CONFLICT');
  assert.equal(recConflict.conflicts.length, 1);
  assert.equal(recConflict.conflicts[0].webValue, 65000000);
  assert.equal(recConflict.conflicts[0].sheetValue, null);
  assert.equal(recConflict.targetsByCompositeKey.NV016__VPĐN.kpiTargetVnd, 65000000); // Zero-Wipe

  // 3. buildCashflowRow68WritebackPayloads: ONLY col E on row >= 69 + append A69:E for new rows
  const liveSheetForWrite = kpi.parseCashflowKpiSheetRows([
    ['Kỳ', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'],
    ['2027-01', 'VPĐN', 'NV016', 'Sales 16', '50.000.000'],
    ['2027-01', 'VPĐN', 'NV018', 'Sales 18', '=SUM(E69:E69)']
  ], { startRowNumber: 68 });

  const writeOk = kpi.buildCashflowRow68WritebackPayloads({
    periodYm: '2027-01',
    existingSheetParsed: liveSheetForWrite,
    entries: [
      { staffId: 'NV016', staffName: 'Sales 16', branchCode: 'VPĐN', kpiTargetVnd: 85000000, expectedLastSyncedSheetTargetVnd: 50000000 },
      { staffId: 'NV017', staffName: 'Sales 17', branchCode: 'VPĐN', kpiTargetVnd: null }
    ]
  });
  assert.equal(writeOk.ok, true);
  assert.equal(writeOk.batchUpdateData.length, 1);
  assert.equal(writeOk.batchUpdateData[0].range, "'KPI và hoa hồng'!E69");
  assert.deepEqual(writeOk.batchUpdateData[0].values, [[85000000]]);
  assert.equal(writeOk.appendRange, "'KPI và hoa hồng'!A69:E");
  assert.equal(writeOk.appendValues.length, 1);
  assert.deepEqual(writeOk.appendValues[0], ['2027-01', 'VP Đà Nẵng', 'NV017', 'Sales 17', '']);

  // Formula cell protection on col E
  const writeFormulaBlocked = kpi.buildCashflowRow68WritebackPayloads({
    periodYm: '2027-01',
    existingSheetParsed: liveSheetForWrite,
    entries: [{ staffId: 'NV018', staffName: 'Sales 18', branchCode: 'VPĐN', kpiTargetVnd: 90000000 }]
  });
  assert.equal(writeFormulaBlocked.ok, false);
  assert.equal(writeFormulaBlocked.status, 409);
  assert.ok(writeFormulaBlocked.blockedReasons.some((r) => r.startsWith('FORMULA_CELL_PROTECTED')));

  // Pre-2027 protection
  const writePre2027 = kpi.buildCashflowRow68WritebackPayloads({
    periodYm: '2026-12',
    existingSheetParsed: liveSheetForWrite,
    entries: [{ staffId: 'NV016', branchCode: 'VPĐN', kpiTargetVnd: 50000000 }]
  });
  assert.equal(writePre2027.ok, false);
  assert.equal(writePre2027.errorCode, 'PRE_2027_PERIOD_PROTECTED');
});

test('T32 W0 [7/7] OpsClient.js frozen Wave 0 API methods + Zero-Emoji / Zero-CDN hygiene across all Wave 0 owned files', async () => {
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');
  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'fake_token',
    transport: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    }
  });

  await client.listDisbursementProposals({ status: 'pending_approval' });
  await client.saveDisbursementProposal({ amount: 3200000, kind: 'order' });
  await client.submitDisbursementProposal({ dncNo: 'DNC0001' });
  await client.returnDisbursementProposal({ dncNo: 'DNC0001', returnReason: 'Thiếu chứng từ' });
  await client.approveDisbursementProposal({ dncNo: 'DNC0001' });
  await client.issuePcFromDisbursementProposal({ dncNo: 'DNC0001' });
  await client.setTestDataFlag({ targetType: 'bundle', ids: ['PT1001'], isTestData: true });
  await client.listCashflowClassify({ fundAccountGroup: 'PL_ACCOUNT' });
  await client.saveCashflowClassify({ txId: 'TX1', category30: 'MARKETING' });

  const expected = [
    ['/api/ops-vouchers', 'list_disbursement_proposals'],
    ['/api/ops-vouchers', 'save_disbursement_proposal'],
    ['/api/ops-vouchers', 'submit_disbursement_proposal'],
    ['/api/ops-vouchers', 'return_disbursement_proposal'],
    ['/api/ops-vouchers', 'approve_disbursement_proposal'],
    ['/api/ops-vouchers', 'issue_pc_from_disbursement_proposal'],
    ['/api/ops-vouchers', 'set_test_data_flag'],
    ['/api/ops-reconcile', 'list_cashflow_classify'],
    ['/api/ops-reconcile', 'save_cashflow_classify']
  ];
  assert.equal(calls.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.equal(calls[i].url, expected[i][0]);
    assert.equal(calls[i].body.action, expected[i][1]);
  }

  // Zero Unicode Emoji & Zero External CDN hygiene across all 6 owned files + this test file
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(?:cdn\.|fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com)/i;

  for (const rel of [
    'functions/_lib/opsSchema.js',
    'functions/_lib/opsFinanceSchema.js',
    'functions/_lib/opsFirestore.js',
    'functions/_lib/opsPolicyGuards.js',
    'functions/_lib/kpiSheetSync.js',
    'src/utils/OpsClient.js',
    'tests/v61146_t32_wave0_contracts.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
