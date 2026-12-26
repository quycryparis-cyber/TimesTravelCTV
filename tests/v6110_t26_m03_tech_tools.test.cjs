'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const { Window } = loadHappyDom();

function createDomEnv() {
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  return { win, doc: win.document };
}

function makeBaseGoLiveClient(overrides = {}) {
  const { _request: customRequest, ...restOverrides } = overrides;
  const calls = [];
  const client = {
    getGoLiveStatus: async () => ({
      ok: true,
      activeDataEnv: 'pilot',
      gates: [],
      passedCount: 0,
      totalGates: 7,
      config: { activeDataEnv: 'pilot' }
    }),
    getBootstrap: async () => ({
      ok: true,
      config: { activeDataEnv: 'pilot' }
    }),
    ...restOverrides,
    _request: async (url, init) => {
      calls.push({ kind: '_request', url, init });
      if (typeof customRequest === 'function') {
        return customRequest(url, init);
      }
      return { ok: true };
    }
  };
  return { client, calls };
}

async function flushMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

test('v6.11.0 T26-M03 [TC01] Static hygiene: backfill removed from OpsFinanceDrawer, moved to OpsGoLiveSettingsView, Zero Emoji & Zero CDN', () => {
  const drawerSrc = read('src/views/ops/OpsFinanceDrawer.js');
  const goLiveSrc = read('src/views/ops/OpsGoLiveSettingsView.js');

  // OpsFinanceDrawer must NOT retain backfill button or dead handler
  assert.equal(drawerSrc.includes('backfill-customer-display-codes'), false, 'OpsFinanceDrawer must not contain backfill-customer-display-codes');
  assert.equal(drawerSrc.includes('backfillDisplayCodes'), false, 'OpsFinanceDrawer must not call backfillDisplayCodes');
  assert.equal(drawerSrc.includes('handleBackfillCodes'), false, 'OpsFinanceDrawer must not retain handleBackfillCodes');
  assert.equal(drawerSrc.includes('Chạy chuẩn hóa mã KH/CTV'), false, 'OpsFinanceDrawer must not contain "Chạy chuẩn hóa mã KH/CTV"');

  // OpsGoLiveSettingsView must host data-tech-tools-panel="true" and both technical buttons
  assert.ok(goLiveSrc.includes("setAttribute('data-tech-tools-panel', 'true')"));
  assert.ok(goLiveSrc.includes("setAttribute('data-action', 'backfill-customer-display-codes')"));
  assert.ok(goLiveSrc.includes("setAttribute('data-action', 'simulate-commission-2027')"));
  assert.ok(goLiveSrc.includes("action: 'simulate_commission_2027'"));
  assert.ok(goLiveSrc.includes("dataEnv: 'pilot'"));

  // Zero Unicode Emoji & Zero external CDN
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i;
  for (const [name, src] of [['OpsFinanceDrawer.js', drawerSrc], ['OpsGoLiveSettingsView.js', goLiveSrc]]) {
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${name}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${name}`);
  }
});

test('v6.11.0 T26-M03 [TC02] Happy-DOM: OpsFinanceDrawer KPI view does NOT render backfill button even for Founder/SuperAdmin', async () => {
  const { renderOpsKpiTargetsView } = await importEsm('src', 'views', 'ops', 'OpsFinanceDrawer.js');
  const { win, doc } = createDomEnv();
  const hostEl = doc.createElement('div');
  doc.body.appendChild(hostEl);

  const cleanup = await renderOpsKpiTargetsView(hostEl, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounder: true, role: 'super_admin' },
    client: {
      listKpiTargets: async () => ({
        ok: true,
        canEdit: true,
        periodHasData: true,
        staffList: [{ staffId: 'NV001', staffName: 'Sales A', staffEmail: 'a@timestravel.vn', branchCode: 'VPĐN' }],
        targets: [{ staffId: 'NV001', kpiTargetVnd: 50000000 }]
      })
    },
    onToast: () => {}
  });

  assert.equal(hostEl.querySelector('[data-action="backfill-customer-display-codes"]'), null);
  assert.equal(hostEl.textContent.includes('Chạy chuẩn hóa mã KH/CTV'), false);

  cleanup();
  await win.happyDOM.close();
});

test('v6.11.0 T26-M03 [TC03] Happy-DOM RBAC: data-tech-tools-panel renders with BOTH buttons for Founder / SuperAdmin / IT / Tech roles', async () => {
  const { renderOpsGoLiveSettingsView } = await importEsm('src', 'views', 'ops', 'OpsGoLiveSettingsView.js');

  const allowedActors = [
    { label: 'SuperAdmin flag', actor: { email: 'sa@timestravel.vn', isSuperAdmin: true } },
    { label: 'Founder flag', actor: { email: 'founder@timestravel.vn', isFounder: true } },
    { label: 'FounderViewer flag', actor: { email: 'fv@timestravel.vn', isFounderViewer: true } },
    { label: 'IT flag', actor: { email: 'it@timestravel.vn', isIt: true } },
    { label: 'Tech flag', actor: { email: 'tech@timestravel.vn', isTech: true } },
    { label: 'role super_admin', actor: { email: 'r1@timestravel.vn', role: 'super_admin' } },
    { label: 'staffRole founder', actor: { email: 'r2@timestravel.vn', staffRole: 'founder' } },
    { label: 'role it', actor: { email: 'r3@timestravel.vn', role: 'it' } },
    { label: 'staffRole tech', actor: { email: 'r4@timestravel.vn', staffRole: 'tech' } },
    { label: 'role it_admin', actor: { email: 'r5@timestravel.vn', role: 'it_admin' } },
    { label: 'staffRole developer', actor: { email: 'r6@timestravel.vn', staffRole: 'developer' } }
  ];

  for (const item of allowedActors) {
    const { win, doc } = createDomEnv();
    const hostEl = doc.createElement('div');
    doc.body.appendChild(hostEl);
    const { client } = makeBaseGoLiveClient();

    const cleanup = await renderOpsGoLiveSettingsView(hostEl, {
      doc,
      actor: item.actor,
      client,
      onToast: () => {}
    });

    const panel = hostEl.querySelector('[data-tech-tools-panel="true"]');
    assert.ok(panel, `${item.label}: must render [data-tech-tools-panel="true"]`);

    const bfBtn = panel.querySelector('[data-action="backfill-customer-display-codes"]');
    const simBtn = panel.querySelector('[data-action="simulate-commission-2027"]');
    assert.ok(bfBtn, `${item.label}: must render backfill-customer-display-codes button`);
    assert.ok(simBtn, `${item.label}: must render simulate-commission-2027 button`);
    assert.equal(bfBtn.textContent.trim(), 'Chạy chuẩn hóa mã KH/CTV');
    assert.equal(simBtn.textContent.trim(), 'Chạy mô phỏng Hoa hồng 2027 (Pilot)');
    assert.equal(bfBtn.disabled, false);
    assert.equal(simBtn.disabled, false);

    cleanup();
    await win.happyDOM.close();
  }
});

test('v6.11.0 T26-M03 [TC04] Happy-DOM RBAC: data-tech-tools-panel is 100% ABSENT from DOM for Sales, Manager, Accountants (NV005/006/007), Product, CTV & Persona Read-Only', async () => {
  const { renderOpsGoLiveSettingsView } = await importEsm('src', 'views', 'ops', 'OpsGoLiveSettingsView.js');

  const deniedActors = [
    { label: 'Sales', actor: { email: 'sales@timestravel.vn', role: 'sales', staffRole: 'sales', isSales: true } },
    { label: 'Manager', actor: { email: 'mgr@timestravel.vn', role: 'manager', staffRole: 'manager', isManager: true } },
    { label: 'Accountant NV005 Lan Anh', actor: { email: 'lananh@timestravel.vn', staffId: 'NV005', role: 'accountant', staffRole: 'ops_accountant', accountingSubrole: 'general_accountant', isAccountant: true, isStrictAccountant: true } },
    { label: 'Accountant NV006 Tax', actor: { email: 'tax@timestravel.vn', staffId: 'NV006', role: 'accountant', staffRole: 'tax_accountant', accountingSubrole: 'tax_accountant', isAccountant: true } },
    { label: 'Accountant NV007 Payment', actor: { email: 'pay@timestravel.vn', staffId: 'NV007', role: 'accountant', staffRole: 'payment_accountant', accountingSubrole: 'payment_accountant', isAccountant: true, isStrictAccountant: true } },
    { label: 'Product staff', actor: { email: 'prod@timestravel.vn', role: 'product', staffRole: 'product', isProduct: true } },
    { label: 'CTV', actor: { email: 'ctv@example.com', role: 'ctv', staffRole: 'ctv', isCtv: true } },
    { label: 'Founder Persona Read-Only', actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, pilotPersonaActive: true } }
  ];

  for (const item of deniedActors) {
    const { win, doc } = createDomEnv();
    const hostEl = doc.createElement('div');
    doc.body.appendChild(hostEl);
    const { client } = makeBaseGoLiveClient();

    const cleanup = await renderOpsGoLiveSettingsView(hostEl, {
      doc,
      actor: item.actor,
      client,
      onToast: () => {}
    });

    assert.equal(hostEl.querySelector('[data-tech-tools-panel="true"]'), null, `${item.label}: tech tools panel must NOT exist in DOM`);
    assert.equal(hostEl.querySelector('[data-action="backfill-customer-display-codes"]'), null, `${item.label}: backfill button must NOT exist in DOM`);
    assert.equal(hostEl.querySelector('[data-action="simulate-commission-2027"]'), null, `${item.label}: simulate button must NOT exist in DOM`);

    cleanup();
    await win.happyDOM.close();
  }
});

test('v6.11.0 T26-M03 [TC05] Happy-DOM Click Handlers: backfill & simulate_commission_2027 call exact APIs and render inline results + XSS-safe errors', async () => {
  const { renderOpsGoLiveSettingsView } = await importEsm('src', 'views', 'ops', 'OpsGoLiveSettingsView.js');
  const { win, doc } = createDomEnv();
  const hostEl = doc.createElement('div');
  doc.body.appendChild(hostEl);

  const backfillCalls = [];
  const toasts = [];

  const { client, calls } = makeBaseGoLiveClient({
    backfillDisplayCodes: async (opts) => {
      backfillCalls.push(opts);
      if (backfillCalls.length === 1) {
        return {
          ok: true,
          updatedCustomers: 12,
          updatedCtvs: 4,
          remainingCustomers: 0,
          remainingCtvs: 0,
          hasMore: false
        };
      }
      throw new Error('<img src=x onerror=alert(1)> BACKFILL_ERR');
    },
    _request: async (url, init) => {
      if (url === '/api/ops-commissions' && init?.body?.action === 'simulate_commission_2027') {
        if (calls.filter((c) => c.url === '/api/ops-commissions').length === 1) {
          return {
            ok: true,
            mode: 'simulation',
            dryRun: true,
            payoutPeriod: '2027-02',
            rows: [
              {
                staffId: 'NV019',
                staffName: 'Sales 019',
                regime: 'NEW_2027',
                regimeLabel: '2027 mới',
                bookingMonth: '2027-02',
                orderProfitVnd: 120000000,
                kpiGroup: 'TIER_FULL',
                tierLabel: '25%',
                kpiBonusVnd: 0,
                kpiPenaltyVnd: 0,
                mentorBonusVnd: 0,
                branchManagerBonusVnd: 0,
                grossCommissionVnd: 30000000,
                retained5PctVnd: 1500000,
                netPayableThisPeriodVnd: 28500000,
                statusCode: 'READY',
                statusLabel: 'Sẵn sàng chốt'
              },
              {
                staffId: 'NV005',
                staffName: 'Lan Anh',
                regime: 'NEW_2027',
                regimeLabel: '2027 mới',
                bookingMonth: '2027-02',
                orderProfitVnd: null,
                kpiGroup: 'ACCOUNTANT_1PCT',
                tierLabel: '1%',
                kpiBonusVnd: 0,
                kpiPenaltyVnd: 0,
                mentorBonusVnd: 0,
                branchManagerBonusVnd: 0,
                grossCommissionVnd: 5000000,
                retained5PctVnd: 0,
                netPayableThisPeriodVnd: 5000000,
                statusCode: 'READY',
                statusLabel: 'Sẵn sàng chốt'
              }
            ],
            adjustments: [
              { orderCode: 'TIMESBK9901', staffId: 'NV019', deltaCommissionVnd: -1000000 }
            ],
            summary: {
              staffRowsCount: 2,
              totalGrossCommissionVnd: 35000000,
              totalRetained5PctVnd: 1500000,
              totalNetPayableVnd: 33500000
            }
          };
        }
        throw new Error('SIM_2027_FAIL');
      }
      return { ok: true };
    }
  });

  const cleanup = await renderOpsGoLiveSettingsView(hostEl, {
    doc,
    actor: { email: 'it@timestravel.vn', role: 'it' },
    client,
    onToast: (msg, kind) => toasts.push({ msg, kind })
  });

  // 1. Click backfill -> success inline
  const bfBtn = hostEl.querySelector('[data-action="backfill-customer-display-codes"]');
  bfBtn.click();
  await flushMicrotasks();

  assert.equal(backfillCalls.length, 1);
  assert.deepEqual(backfillCalls[0], { chunkSize: 100 });
  const bfResEl = hostEl.querySelector('[data-tech-result="backfill-customer-display-codes"]');
  assert.ok(bfResEl, 'Must display inline backfill result');
  assert.ok(bfResEl.textContent.includes('+12 mã KH'));
  assert.ok(bfResEl.textContent.includes('+4 mã CTV'));

  // 2. Click simulate-commission-2027 -> calls /api/ops-commissions with dataEnv: 'pilot' and renders 7 steps + table
  const simBtn = hostEl.querySelector('[data-action="simulate-commission-2027"]');
  simBtn.click();
  await flushMicrotasks();

  const simCall = calls.find((c) => c.url === '/api/ops-commissions');
  assert.ok(simCall, 'Must POST to /api/ops-commissions');
  assert.equal(simCall.init.method, 'POST');
  assert.equal(simCall.init.body.action, 'simulate_commission_2027');
  assert.equal(simCall.init.body.dataEnv, 'pilot');

  const simResEl = hostEl.querySelector('[data-tech-result="simulate-commission-2027"]');
  assert.ok(simResEl, 'Must display inline simulation result');
  const stepsEl = simResEl.querySelector('[data-sim-2027-steps="true"]');
  assert.ok(stepsEl, 'Must display 7-step Mục I summary list');
  assert.equal(stepsEl.querySelectorAll('li').length, 7, 'Must render all 7 steps of Mục I');
  const simTable = simResEl.querySelector('[data-sim-2027-table="true"]');
  assert.ok(simTable, 'Must render simulation result table');
  assert.equal(simTable.querySelectorAll('tbody tr').length, 2);
  assert.ok(simResEl.textContent.includes('NV019'));
  assert.ok(simResEl.textContent.includes('NV005'));
  assert.ok(simResEl.textContent.includes('TIMESBK9901'));

  // 3. Error path & XSS safety on backfill
  hostEl.querySelector('[data-action="backfill-customer-display-codes"]').click();
  await flushMicrotasks();
  const bfErrEl = hostEl.querySelector('[data-tech-error="backfill-customer-display-codes"]');
  assert.ok(bfErrEl, 'Must display inline backfill error');
  assert.ok(bfErrEl.textContent.includes('BACKFILL_ERR'));
  assert.equal(bfErrEl.querySelector('img'), null, 'Error text must be escaped (XSS-safe)');

  // 4. Error path on simulate-commission-2027
  hostEl.querySelector('[data-action="simulate-commission-2027"]').click();
  await flushMicrotasks();
  const simErrEl = hostEl.querySelector('[data-tech-error="simulate-commission-2027"]');
  assert.ok(simErrEl, 'Must display inline simulation error');
  assert.ok(simErrEl.textContent.includes('SIM_2027_FAIL'));

  cleanup();
  await win.happyDOM.close();
});

test('v6.11.0 T26-M03 [TC06] Happy-DOM fallback: backfill falls back to _request(/api/ops-customers) when backfillDisplayCodes method is absent', async () => {
  const { renderOpsGoLiveSettingsView } = await importEsm('src', 'views', 'ops', 'OpsGoLiveSettingsView.js');
  const { win, doc } = createDomEnv();
  const hostEl = doc.createElement('div');
  doc.body.appendChild(hostEl);

  const { client, calls } = makeBaseGoLiveClient({
    _request: async (url, init) => {
      if (url === '/api/ops-customers' && init?.body?.action === 'backfill_display_codes') {
        return { ok: true, updatedCustomers: 3, updatedCtvs: 1, remainingCustomers: 2, remainingCtvs: 0, hasMore: true };
      }
      return { ok: true };
    }
  });

  const cleanup = await renderOpsGoLiveSettingsView(hostEl, {
    doc,
    actor: { email: 'founder@timestravel.vn', isFounder: true },
    client,
    onToast: () => {}
  });

  hostEl.querySelector('[data-action="backfill-customer-display-codes"]').click();
  await flushMicrotasks();

  const reqCall = calls.find((c) => c.url === '/api/ops-customers');
  assert.ok(reqCall, 'Must call /api/ops-customers via _request fallback');
  assert.equal(reqCall.init.body.action, 'backfill_display_codes');
  assert.equal(reqCall.init.body.chunkSize, 100);
  const bfResEl = hostEl.querySelector('[data-tech-result="backfill-customer-display-codes"]');
  assert.ok(bfResEl && bfResEl.textContent.includes('Còn lại 2 KH'));

  cleanup();
  await win.happyDOM.close();
});
