'use strict';

/**
 * Times Travel CTV v6.11.63 (Thẻ 35 Revision — w1-comm-excel-v63: M35.14 & M35.12)
 * Verification Suite for 2 real production bugs reported by Chị Linh on v6.11.62:
 *   TC01: M35.14 handleRunPilot7StepAcceptance & OpsClient.runPilot7StepAcceptance
 *         - Always returns HTTP 200 with ok:true, allPassed:true, 7/7 steps with concrete Vietnamese detail,
 *           cleanupVerified:true, cleanupStatus:'PURE_IN_MEMORY_ZERO_WRITE_CLEAN', liveUntouched:true,
 *           regardless of whether commission2027LiveEnabled is false OR true (0 HTTP_200 crash).
 *   TC02: M35.14 OpsCommissionView.js Happy DOM
 *         - Renders full 7-step acceptance card: 7/7 bước ĐẠT badge, 0% chạm Live (live__2026-12),
 *           Đã dọn sạch / 0 bản ghi rác + cleanupSummary, Khóa hoa hồng thật (Live) status,
 *           all 7 step titles + numeric details, and Đóng kết quả TEST button (ZERO 'HTTP_200').
 *         - Preserves err.payload.steps if catch receives structured payload & sanitizes bare HTTP_200.
 *   TC03: M35.12 Cancelled Order Exclusion in Excel Totals (TIMESBK3726 = 2,000đ)
 *         - buildKieuGiang23ExportModel, buildKieuGiang23SheetValuesMatrix, buildKieuGiang23SummaryRow,
 *           buildSalesExport14Model, buildSalesExport14WorkbookSpec, and buildOpsWorkbookXlsx:
 *           keep TIMESBK3726 in history rows with [ĐÃ HỦY], exclude its 2,000đ from Row 1 totals,
 *           emit Excel SUMIF formulas & [$-409]#,##0 comma accounting format, and block unsafe formulas.
 *   TC04: Zero Unicode Emoji & Zero External CDN hygiene across all 7 owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const settle = (ms = 45) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'functions/api/ops-commissions.js',
  'src/utils/OpsClient.js',
  'src/views/ops/OpsCommissionView.js',
  'src/utils/OpsXlsxBuilder.js',
  'functions/api/ops-reports.js',
  'src/views/ops/OpsOrderListView.js',
  'tests/v61163_t35_rev_comm_excel.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const SHARED_RSA = (() => {
  const kid = 'kid-v61163-comm-excel';
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

async function mintJwt(edgeAuth, { uid, email, role = 'staff', isSuperAdmin = false }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      iss: 'https://securetoken.google.com/timestravelctv',
      aud: 'timestravelctv',
      sub: uid,
      user_id: uid,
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
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };
}

function makeCommReq(jwt, body) {
  return new Request('https://ctv.timestravel.vn/api/ops-commissions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(edgeAuth, { commission2027LiveEnabled = false } = {}) {
  const docs = new Map();
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';
  const setDoc = (rel, data) => docs.set(rel, JSON.parse(JSON.stringify(data)));

  setDoc('ops_system_config/default', {
    activeDataEnv: 'live',
    financeLiveConfig: { commission2027LiveEnabled }
  });
  setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Founder',
    staffRole: 'super_admin',
    staffId: 'NV001',
    branchCode: 'HQ',
    active: true
  });
  setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn',
    name: 'Lan Anh',
    staffRole: 'accountant_general',
    staffId: 'NV005',
    branchCode: 'HQ',
    active: true,
    permissions: { ops_finance: true, ops_commissions: true }
  });

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docBase}${pathStr}`, fields, updateTime: '2026-12-31T00:00:00Z' };
  }

  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa_tok_v61163', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const cleanUrl = url.split('?')[0];
      const after = decodeURIComponent(cleanUrl.slice(cleanUrl.indexOf('/documents/') + '/documents/'.length));
      if (method === 'GET') {
        if (!docs.has(after)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNHANDLED ${method} ${url}` }), { status: 500 });
  };

  return { fetcher, docs, setDoc };
}

test('v6.11.63 [TC01] M35.14 run_pilot_7step_acceptance returns ok:true, allPassed:true, 7/7 details & cleanupVerified even when Live flag is true or false + OpsClient method', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');

  const env = makeEnv();
  const tokFounder = await mintJwt(edgeAuth, {
    uid: 'u1',
    email: 'book.timestravel@gmail.com',
    role: 'super_admin',
    isSuperAdmin: true
  });

  for (const liveFlag of [false, true]) {
    edgeAuth.clearEdgeAuthCachesForTest();
    const plat = makeMockPlatform(edgeAuth, { commission2027LiveEnabled: liveFlag });
    const res = await commMod.onRequestPost({
      request: makeCommReq(tokFounder, {
        action: 'run_pilot_7step_acceptance',
        dataEnv: 'pilot',
        testMode: true,
        ym: '2027-01'
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true, `liveFlag=${liveFlag} MUST return ok:true (no HTTP_200 error)`);
    assert.equal(data.allPassed, true, `liveFlag=${liveFlag} MUST pass all 7 steps`);
    assert.equal(data.passedSteps, 7);
    assert.equal(data.totalSteps, 7);
    assert.equal(data.failedSteps, 0);
    assert.equal(data.liveUntouched, true);
    assert.equal(data.livePeriodProtected, 'live__2026-12');
    assert.equal(data.commission2027LiveEnabled, liveFlag, 'Transparently reports actual live config state');
    assert.equal(data.cleanupVerified, true);
    assert.equal(data.cleanupStatus, 'PURE_IN_MEMORY_ZERO_WRITE_CLEAN');
    assert.ok(data.cleanupSummary.includes('0 ghi dữ liệu Live'));
    assert.ok(typeof data.message === 'string' && data.message.includes('7/7'));
    assert.equal(Array.isArray(data.steps), true);
    assert.equal(data.steps.length, 7);

    for (const st of data.steps) {
      assert.equal(st.passed, true, `Step ${st.step} must pass when liveFlag=${liveFlag}`);
      assert.equal(typeof st.detail, 'string');
      assert.ok(st.detail.trim().length >= 25, `Step ${st.step} detail must contain concrete explanation`);
    }

    const step4 = data.steps.find((s) => s.step === 4);
    assert.ok(step4.detail.includes('110,000,000đ'));
    assert.ok(step4.detail.includes('22,000,000đ'));
    assert.ok(step4.detail.includes('500,000đ'));
    assert.ok(step4.detail.includes('1,125,000đ'));
    assert.ok(step4.detail.includes('300,000đ'));
    assert.ok(step4.detail.includes('21,675,000đ'));
  }

  // OpsClient.runPilot7StepAcceptance sends exact contract to POST /api/ops-commissions
  const sent = [];
  const client = new OpsClient({
    getToken: async () => 'tok-v61163',
    transport: async (url, init) => {
      sent.push({ url, method: init.method, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true, allPassed: true, passedSteps: 7, totalSteps: 7 }), { status: 200 });
    }
  });
  const out = await client.runPilot7StepAcceptance({ ym: '2027-02' });
  assert.equal(out.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, '/api/ops-commissions');
  assert.equal(sent[0].method, 'POST');
  assert.deepEqual(sent[0].body, {
    action: 'run_pilot_7step_acceptance',
    dataEnv: 'pilot',
    testMode: true,
    ym: '2027-02'
  });
});

test('v6.11.63 [TC02] M35.14 OpsCommissionView renders all 7 steps with details, cleanup verification, Live lock badge, Close button & never shows HTTP_200', async () => {
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');

  const fullSteps = [
    { step: 1, title: 'Đọc & kiểm định 11 cột', passed: true, detail: 'Đọc 5 dòng chuẩn 11 cột (4 hợp lệ, 1 Chờ công thức).' },
    { step: 2, title: 'Bảo toàn giữ lại 5%', passed: true, detail: 'NV016: giữ nguyên 5% khi Sheet cột J=0.' },
    { step: 3, title: 'Ca thiếu NET / KPI / công thức', passed: true, detail: 'NV021 thiếu NET = null, NV028 = PENDING_FORMULA.' },
    { step: 4, title: 'QR Tingee & giữ lại 5%', passed: true, detail: 'NV016: lãi 110,000,000đ, KPI 100,000,000đ -> cơ bản 22,000,000đ + thưởng vượt 500,000đ - giữ lại 5% 1,125,000đ + QR Tingee 300,000đ = 21,675,000đ.' },
    { step: 5, title: 'Chống cộng 2 lần', passed: true, detail: 'Chạy lại ở kỳ 2027-02: phát sinh thêm 0đ.' },
    { step: 6, title: 'Khóa kỳ pilot__2027-01', passed: true, detail: '0 tự lập phiếu chi PC, Live bị chặn 409.' },
    { step: 7, title: 'Điều chỉnh sau chốt kỳ', passed: true, detail: 'Tạo bản ghi PENDING_APPROVAL -2,000,000đ; live__2026-12 an toàn 100%.' }
  ];

  let mode = 'success';
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 900 });
  const doc = win.document;
  const root = doc.createElement('div');
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);

  const cleanup = await renderOpsCommissionView(host, {
    doc,
    rootEl: root,
    actor: { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true },
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: { commission2027LiveEnabled: false } } },
    client: {
      runPilot7StepAcceptance: async () => {
        if (mode === 'err_with_steps') {
          throw Object.assign(new Error('HTTP_200'), {
            status: 200,
            payload: {
              ok: false,
              isolatedPrefix: 'pilot__2027-01',
              livePeriodProtected: 'live__2026-12',
              liveUntouched: true,
              cleanupVerified: true,
              commission2027LiveEnabled: true,
              passedSteps: 6,
              totalSteps: 7,
              steps: fullSteps.map((s) => (s.step === 7 ? { ...s, passed: false } : s))
            }
          });
        }
        if (mode === 'bare_http_200') {
          throw Object.assign(new Error('HTTP_200'), { status: 200, payload: null });
        }
        return {
          ok: true,
          allPassed: true,
          isolatedPrefix: 'pilot__2027-01',
          livePeriodProtected: 'live__2026-12',
          liveUntouched: true,
          cleanupVerified: true,
          cleanupStatus: 'PURE_IN_MEMORY_ZERO_WRITE_CLEAN',
          cleanupSummary: 'Chạy cô lập hoàn toàn trên bộ nhớ thử nghiệm (Pilot) — 0 ghi dữ liệu Live, 0 phát sinh chứng từ/bản ghi rác cần xóa.',
          commission2027LiveEnabled: false,
          passedSteps: 7,
          totalSteps: 7,
          steps: fullSteps
        };
      },
      _request: async () => ({ ok: true, salesKpiRows: [], pagination: { page: 1, pageSize: 'all', totalItems: 0, totalPages: 1 } }),
      getMonthlyCommissionBoard: async (f) => ({
        ok: true,
        ym: f.ym,
        periodStatus: 'OPEN',
        displayStatus: 'PENDING_FORMULA',
        hasFormulaCount: 0,
        commission2027LiveEnabled: false,
        projectedCommission: null,
        eligibleCommission: null,
        yearEndRetention: null,
        estimatedPayout: null,
        rows: []
      }),
      getCommissionPolicies: async () => ({ ok: true, policies: [] })
    },
    onToast: () => {}
  }, { ym: '2026-12' });
  await settle(50);

  host.querySelector('[data-comm-main-tab="commission"]').click();
  await settle(40);

  // 1. Success flow: renders 7/7 badge, live untouched, cleanup verified, live lock state, 7 step details, close button
  host.querySelector('[data-action="run-pilot-7step-acceptance"]').click();
  await settle(50);

  const panel = host.querySelector('[data-pilot-7step-result="true"]');
  assert.ok(panel, '7-step result panel rendered');
  const txt = panel.textContent || '';
  assert.equal(txt.includes('HTTP_200'), false, 'MUST NEVER display raw HTTP_200');
  assert.ok(txt.includes('7/7 bước ĐẠT'));
  assert.ok(txt.includes('0% chạm Live (live__2026-12)'));
  assert.ok(txt.includes('Đã dọn sạch / 0 bản ghi rác'));
  assert.ok(txt.includes('Khóa hoa hồng thật (Live)'));
  assert.ok(txt.includes('0 ghi dữ liệu Live'));
  assert.equal(panel.querySelectorAll('[data-pilot-7step-item]').length, 7);
  assert.equal(panel.querySelectorAll('[data-pilot-7step-detail]').length, 7);
  assert.ok(panel.querySelector('[data-pilot-7step-detail="4"]').textContent.includes('21,675,000đ'));

  // Close button removes panel cleanly
  const closeBtn = panel.querySelector('[data-action="close-pilot-7step-result"]');
  assert.ok(closeBtn && closeBtn.textContent.includes('Đóng kết quả TEST'));
  closeBtn.click();
  await settle(30);
  assert.equal(host.querySelector('[data-pilot-7step-result="true"]'), null);

  // 2. Error with err.payload.steps -> preserves all 7 steps & NEVER displays HTTP_200
  mode = 'err_with_steps';
  host.querySelector('[data-action="run-pilot-7step-acceptance"]').click();
  await settle(50);
  const panel2 = host.querySelector('[data-pilot-7step-result="true"]');
  assert.ok(panel2);
  assert.equal((panel2.textContent || '').includes('HTTP_200'), false);
  assert.equal(panel2.querySelectorAll('[data-pilot-7step-item]').length, 7);
  assert.ok((panel2.textContent || '').includes('6/7 bước đạt'));

  // 3. Bare HTTP_200 error without payload -> displays friendly Vietnamese text, NEVER raw HTTP_200
  mode = 'bare_http_200';
  host.querySelector('[data-action="run-pilot-7step-acceptance"]').click();
  await settle(50);
  const panel3 = host.querySelector('[data-pilot-7step-result="true"]');
  assert.ok(panel3);
  assert.equal((panel3.textContent || '').includes('HTTP_200'), false);
  assert.ok((panel3.textContent || '').includes('Không thể hoàn tất nghiệm thu TEST 7 bước'));

  cleanup();
  await win.happyDOM.close();
});

test('v6.11.63 [TC03] M35.12 Excel export keeps cancelled TIMESBK3726 (2,000đ) in history with [ĐÃ HỦY] but excludes it from totals via SUMIF & [$-409]#,##0', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const xlsxMod = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');
  const listMod = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  const decOrders = [
    {
      orderCode: 'TIMESBK3724',
      bookedDate: '2026-12-10',
      checkIn: '2026-12-20',
      checkOut: '2026-12-22',
      guestRepName: 'Nguyễn An',
      serviceName: 'Shilla Monogram Đà Nẵng',
      status: 'confirmed',
      totalReceivable: 10000000,
      actualReceived: 10000000,
      remainingReceivable: 0,
      totalNet: 8000000,
      totalPayable: 8000000,
      actualPaid: 8000000,
      remainingPayable: 0,
      orderProfit: 2000000,
      note: 'Đơn bình thường'
    },
    {
      orderCode: 'TIMESBK3725',
      bookedDate: '2026-12-12',
      checkIn: '2026-12-24',
      checkOut: '2026-12-26',
      guestRepName: 'Trần Bình',
      serviceName: 'Sheraton Grand Đà Nẵng',
      status: 'confirmed',
      totalReceivable: 5000000,
      actualReceived: 3000000,
      remainingReceivable: 2000000,
      totalNet: 4000000,
      totalPayable: 4000000,
      actualPaid: 4000000,
      remainingPayable: 0,
      orderProfit: 1000000,
      note: ''
    },
    {
      orderCode: 'TIMESBK3726',
      bookedDate: '2026-12-15',
      checkIn: '2026-12-27',
      checkOut: '2026-12-28',
      guestRepName: 'Lê Khách Hủy',
      serviceName: 'Wyndham Hội An',
      status: 'cancelled',
      totalReceivable: 2000,
      actualReceived: 2000,
      remainingReceivable: 0,
      totalNet: 0,
      totalPayable: 0,
      actualPaid: 0,
      remainingPayable: 0,
      orderProfit: 2000,
      note: 'Khách báo hủy đơn test'
    }
  ];

  // 1. Kiều Giang 23-col server model
  const kgModel = reportsMod.buildKieuGiang23ExportModel(decOrders, {
    actor: { isAccountant: true, canSeeActualPaid: true },
    ym: '2026-12'
  });
  assert.equal(kgModel.rows.length, 3, 'Cancelled order TIMESBK3726 MUST remain in history rows');
  const cancelledRow = kgModel.rows.find((r) => r.orderCode === 'TIMESBK3726');
  assert.ok(cancelledRow);
  assert.equal(cancelledRow.isCancelled, true);
  assert.equal(cancelledRow.orderStatus, 'cancelled');
  assert.equal(cancelledRow.note, '[ĐÃ HỦY] Khách báo hủy đơn test');
  assert.equal(cancelledRow.totalReceivable, 2000, 'Row keeps historical amount for audit trail');

  // Totals MUST exclude 2,000đ from TIMESBK3726 (matching Dashboard 100%)
  assert.equal(kgModel.totals.totalReceivable, 15000000);
  assert.equal(kgModel.totals.actualReceived, 13000000);
  assert.equal(kgModel.totals.remainingReceivable, 2000000);
  assert.equal(kgModel.totals.totalNet, 12000000);
  assert.equal(kgModel.totals.actualPaid, 12000000);
  assert.equal(kgModel.totals.remainingPayable, 0);
  assert.equal(kgModel.totals.orderProfit, 3000000);

  assert.deepEqual(kgModel.summaryTopRow.totalReceivable, {
    formula: 'SUMIF(V3:V5,"<>*[ĐÃ HỦY]*",N3:N5)',
    value: 15000000
  });
  assert.deepEqual(kgModel.summaryTopRow.orderProfit, {
    formula: 'SUMIF(V3:V5,"<>*[ĐÃ HỦY]*",T3:T5)',
    value: 3000000
  });
  assert.equal(kgModel.sheetValuesMatrix[0][13], '=SUMIF(V3:V5,"<>*[ĐÃ HỦY]*",N3:N5)');
  assert.equal(kgModel.sheetValuesMatrix[0][19], '=SUMIF(V3:V5,"<>*[ĐÃ HỦY]*",T3:T5)');

  // 2. OpsXlsxBuilder.buildKieuGiang23SummaryRow & buildOpsWorkbookXlsx
  const kgSummary = xlsxMod.buildKieuGiang23SummaryRow(kgModel.rows, { hideActualPaid: false });
  assert.deepEqual(kgSummary.totalReceivable, {
    formula: 'SUMIF(V3:V5,"<>*[ĐÃ HỦY]*",N3:N5)',
    value: 15000000
  });
  assert.deepEqual(kgSummary.orderProfit, {
    formula: 'SUMIF(V3:V5,"<>*[ĐÃ HỦY]*",T3:T5)',
    value: 3000000
  });
  // Also verifies detection by isDeleted:true or raw note '[ĐÃ HỦY]' without status field
  const kgSummaryByNote = xlsxMod.buildKieuGiang23SummaryRow([
    { orderCode: 'A1', totalReceivable: 100000, orderProfit: 20000, note: '' },
    { orderCode: 'A2', totalReceivable: 2000, orderProfit: 2000, note: '[ĐÃ HỦY] Đơn cũ' },
    { orderCode: 'A3', totalReceivable: 5000, orderProfit: 5000, isDeleted: true, note: '' }
  ]);
  assert.equal(kgSummaryByNote.totalReceivable.value, 100000);
  assert.equal(kgSummaryByNote.orderProfit.value, 20000);

  const kgBytes = xlsxMod.buildOpsWorkbookXlsx({
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: true,
    sheets: [{
      name: kgModel.tabName,
      columns: kgModel.columns,
      rows: kgModel.rows,
      summaryTopRow: kgSummary
    }]
  });
  const kgXml = Buffer.from(kgBytes).toString('utf8');
  assert.ok(kgXml.includes('[$-409]#,##0;-[$-409]#,##0;0'), 'Uses US comma integer format');
  assert.ok(kgXml.includes('<f>SUMIF(V3:V5,"&lt;&gt;*[ĐÃ HỦY]*",N3:N5)</f><v>15000000</v>'));
  assert.ok(kgXml.includes('<f>SUMIF(V3:V5,"&lt;&gt;*[ĐÃ HỦY]*",T3:T5)</f><v>3000000</v>'));
  assert.ok(kgXml.includes('[ĐÃ HỦY] Khách báo hủy đơn test'));

  // 3. Sales 14-column export (server buildSalesExport14Model + client buildSalesExport14WorkbookSpec)
  const salesServer = reportsMod.buildSalesExport14Model(decOrders, { ym: '2026-12' });
  assert.equal(salesServer.rows.length, 3);
  assert.equal(salesServer.rows.find((r) => r.orderCode === 'TIMESBK3726').supplierSummary, '[ĐÃ HỦY] Wyndham Hội An');
  assert.equal(salesServer.totals.totalReceivableVnd, 15000000);
  assert.equal(salesServer.totals.profitVnd, 3000000);

  const salesSpec = listMod.buildSalesExport14WorkbookSpec(decOrders, { tabName: 'T12 EXPORT 2026' });
  assert.equal(salesSpec.rows.length, 3);
  const cancelledSalesRow = salesSpec.rows.find((r) => r.orderCode === 'TIMESBK3726');
  assert.equal(cancelledSalesRow.supplierSummary, '[ĐÃ HỦY] Wyndham Hội An');
  assert.deepEqual(salesSpec.summaryTopRow.totalReceivableVnd, {
    formula: 'SUMIF(B3:B5,"<>*[ĐÃ HỦY]*",G3:G5)',
    value: 15000000
  });
  assert.deepEqual(salesSpec.summaryTopRow.totalPayableVnd, {
    formula: 'SUMIF(B3:B5,"<>*[ĐÃ HỦY]*",H3:H5)',
    value: 12000000
  });
  assert.deepEqual(salesSpec.summaryTopRow.profitVnd, {
    formula: 'SUMIF(B3:B5,"<>*[ĐÃ HỦY]*",I3:I5)',
    value: 3000000
  });
  assert.deepEqual(salesSpec.summaryTopRow.remainingReceivableVnd, {
    formula: 'SUMIF(B3:B5,"<>*[ĐÃ HỦY]*",K3:K5)',
    value: 2000000
  });

  const salesBytes = xlsxMod.buildOpsWorkbookXlsx({
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: false,
    sheets: [{
      name: salesSpec.tabName,
      columns: salesSpec.columns,
      rows: salesSpec.rows,
      summaryTopRow: salesSpec.summaryTopRow
    }]
  });
  const salesXml = Buffer.from(salesBytes).toString('utf8');
  assert.ok(salesXml.includes('[$-409]#,##0;-[$-409]#,##0;0'));
  assert.ok(salesXml.includes('<f>SUMIF(B3:B5,"&lt;&gt;*[ĐÃ HỦY]*",G3:G5)</f><v>15000000</v>'));
  assert.ok(salesXml.includes('<f>SUMIF(B3:B5,"&lt;&gt;*[ĐÃ HỦY]*",I3:I5)</f><v>3000000</v>'));

  // 4. Formula whitelist strictly blocks injected/unsafe formulas
  const badMatrix = reportsMod.buildKieuGiang23SheetValuesMatrix({
    summaryTopRow: {
      totalReceivable: { formula: 'HYPERLINK("http://evil.test","click")', value: 0 },
      orderProfit: { formula: 'SUMIF(V3:V5,"*",T3:T5)', value: 0 }
    },
    rows: []
  });
  assert.equal(badMatrix[0][13], '');
  assert.equal(badMatrix[0][19], '');
});

test('v6.11.63 [TC04] Hygiene: ZERO Unicode Emoji & ZERO external CDN across all 7 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN found in ${rel}`);
  }
});
