'use strict';

/**
 * Times Travel CTV v6.11.77 (Thẻ 36 Đợt 4 — b4-kpi-comm: M10, M11, M12)
 * Comprehensive Verification Suite:
 *   TC01: M10 UI Period Lock (${ym}::${compositeKey}) — 01/2027 NEVER leaks 12/2026 numbers;
 *         explicit "Sao chép kỳ cũ" button only; "Chưa giao KPI" when null.
 *   TC02: M10 RBAC — Lan Anh (NV005 / accountant_general) can edit/copy/save KPI targets via
 *         KPI tab inline editor while keeping Commission Policy Thiết lập tab strictly Founder-only.
 *   TC03: M11 Backend — 3-tier hasActiveVoucherLedger verified bank PT rule (rejects UNC/PTC/missing PT
 *         on Live 2027, deletes actualReceived=totalReceivable fallback), LN dự kiến & LN thực tế,
 *         Đã thu đủ / chờ dịch vụ (counts KPI immediately without waiting check-out), Chờ NET,
 *         and Truy lĩnh kỳ cũ separation.
 *   TC04: M11 UI & Excel Export — 2 columns LN dự kiến & LN thực tế on Desktop table, Mobile cards,
 *         Personal KPI, and 3-sheet Excel workbook (KPI + ChiTietDon_KPI + HoaHong).
 *   TC05: M12 Backend — Restores +5% exceed-KPI bonus (PENALTY_95, REWARD_ONLY_NO_PENALTY, HARD_GATE_100),
 *         wires NV013 +2% VP Đà Nẵng bonus against sum KPI of 6 official Sales/OP (excluding managers),
 *         retroactive catch-up delta without recomputing closed-period KPI penalties,
 *         and 2027 ingestion/projection vs Fail-Closed 409 Live lock.
 *   TC06: M12 Identity & Hygiene — resolveVerifiedStaffIdentity unblocks active composite-split NV024
 *         (Nguyễn Thị Thu Hiền) while keeping HIST:NV024:29 & unauthorized NV024 hard-denied;
 *         Zero Unicode Emoji & Zero External CDN across all 5 owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

function makeRsa(kid = 'kid-v61177-b4-kpi-comm') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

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

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    TT_BRIDGE_HMAC_SECRET: 'bridge-secret-t36-b4',
    ...extra
  };
}

function makeReq(jwt, body, extraHeaders = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Origin: 'https://ctv.timestravel.vn',
    ...extraHeaders
  };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  return new Request('https://ctv.timestravel.vn/api/ops-commissions', {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
}

function makeDomEnv(width = 1280) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 900 });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

function makeMockPlatform(edgeAuth, { sheetRows = null } = {}) {
  const docs = new Map();
  let txSeq = 1;
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docBase}${pathStr}`, fields, updateTime: '2027-01-15T10:00:00Z' };
  }

  function relPath(fullName) {
    const idx = fullName.indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa_tok_v61177_b4', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      return new Response(JSON.stringify({ values: sheetRows || [] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const rows = (payload.documents || []).map((dn) => {
        const rel = relPath(dn);
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: dn };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.delete) {
          docs.delete(relPath(w.delete));
        } else if (w.update?.name) {
          const rel = relPath(w.update.name);
          const parsed = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} });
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
    if (url.includes('/documents/')) {
      const cleanUrl = url.split('?')[0];
      const after = decodeURIComponent(cleanUrl.slice(cleanUrl.indexOf('/documents/') + '/documents/'.length));
      if (method === 'GET' && !after.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${after}/`) && !k.slice(after.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(after)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
      if (method === 'PATCH') {
        const payload = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc({ fields: payload.fields || {} });
        docs.set(after, { ...(docs.get(after) || {}), ...parsed });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNHANDLED ${method} ${url}` }), { status: 500 });
  };

  return {
    fetcher,
    docs,
    setDoc(rel, data) { docs.set(rel, JSON.parse(JSON.stringify(data))); },
    getDoc(rel) { return docs.has(rel) ? JSON.parse(JSON.stringify(docs.get(rel))) : null; }
  };
}

function buildDanangAndCompanySheetRows() {
  const header = [
    'staffId', 'fullName', 'role', 'effectiveFrom', 'kpiGroup',
    'noPenaltyException', 'tierJson', 'mentorStartDate', 'exceptionType', 'retentionPct', 'approvedByAccountant'
  ];
  const tier20 = JSON.stringify([{ label: '20%', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }]);
  const tier100m = JSON.stringify([
    { label: '<100tr 20%', minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20 },
    { label: '>=100tr 25%', minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25 }
  ]);
  return [
    header,
    ['NV005', 'Nguyễn Thị Lan Anh', 'accountant_general', '2027-01-01', 'NO_KPI', 'TRUE', '', '', 'COMPANY_NET_PROFIT_1PCT', '0', 'Founder & Lan Anh'],
    ['NV011', 'Lê Ngọc Trúc Quỳnh', 'tour_operator', '2027-01-01', 'REWARD_ONLY_NO_PENALTY', 'TRUE', tier20, '', 'NONE', '0', 'Founder & Lan Anh'],
    ['NV012', 'Nguyễn Minh Thắng', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '5', 'Founder & Lan Anh'],
    // Note: Live Sheet col I has 'NONE' for NV013 — engine must STILL enable +2% VPĐN manager bonus!
    ['NV013', 'Nguyễn Thị Kiều Giang', 'manager', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh'],
    ['NV014', 'Nguyễn Thị Lệ Trinh', 'sales', '2027-01-01', 'REWARD_ONLY_NO_PENALTY', 'TRUE', tier20, '2027-01-01', 'NONE', '0', 'Founder & Lan Anh'],
    ['NV016', 'Võ Tấn Hà Tiên', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '5', 'Founder & Lan Anh'],
    ['NV017', 'Vũ Thị Minh Anh', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh'],
    ['NV018', 'Ngô Thị Minh', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh'],
    ['NV019', 'Bùi Thị Thúy Chinh', 'sales', '2027-01-01', 'REWARD_ONLY_NO_PENALTY', 'TRUE', tier100m, '', 'NONE', '0', 'Founder & Lan Anh'],
    ['NV021', 'Hoa Hồng Trang', 'sales', '2027-01-01', 'HARD_GATE_100', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh'],
    ['NV024', 'Nguyễn Thị Thu Hiền', 'sales', '2027-01-01', 'NO_KPI', 'TRUE', tier20, '', 'NONE', '0', 'Founder & Lan Anh']
  ];
}

test('v6.11.77 [TC01] M10 UI Period-Scoped kpiTargetDrafts (${ym}::${compositeKey}): 01/2027 NEVER leaks 12/2026 numbers; explicit Sao chép kỳ cũ only', async () => {
  const { renderOpsCommissionView, buildPeriodKpiDraftKey } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  assert.equal(buildPeriodKpiDraftKey('2027-01', 'NV016__VPĐN'), '2027-01::NV016__VPĐN');

  const kpiByMonth = {
    '2026-12': [
      { staffId: 'NV019', staffName: 'Bùi Thị Thúy Chinh', branchCode: 'VPHN', branchLabel: 'Hà Nội', compositeKey: 'NV019__VPHN', kpiTargetVnd: 70_000_000, eligibleProfitVnd: 55_000_000, expectedProfitVnd: 65_000_000, actualProfitVnd: 55_000_000 },
      { staffId: 'NV016', staffName: 'Võ Tấn Hà Tiên', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng', compositeKey: 'NV016__VPĐN', kpiTargetVnd: 25_000_000, eligibleProfitVnd: 20_000_000, expectedProfitVnd: 24_000_000, actualProfitVnd: 20_000_000 }
    ],
    '2027-01': [
      { staffId: 'NV019', staffName: 'Bùi Thị Thúy Chinh', branchCode: 'VPHN', branchLabel: 'Hà Nội', compositeKey: 'NV019__VPHN', kpiTargetVnd: null, eligibleProfitVnd: 0, expectedProfitVnd: 0, actualProfitVnd: 0 },
      { staffId: 'NV016', staffName: 'Võ Tấn Hà Tiên', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng', compositeKey: 'NV016__VPĐN', kpiTargetVnd: null, eligibleProfitVnd: 0, expectedProfitVnd: 0, actualProfitVnd: 0 }
    ]
  };

  const savedPayloads = [];
  const env = makeDomEnv(1280);
  const cleanup = await renderOpsCommissionView(env.host, {
    doc: env.doc,
    rootEl: env.root,
    actor: { email: 'book.timestravel@gmail.com', staffId: 'NV001', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true },
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: { commission2027LiveEnabled: false } } },
    client: {
      _request: async (url, opts) => {
        if (url === '/api/ops-reports' && (opts.body.action === 'kpi' || opts.body.action === 'list_kpi_targets')) {
          const ym = opts.body.ym || opts.body.month || '2026-12';
          return { ok: true, ym, salesKpiRows: kpiByMonth[ym] || [], managerKpiRows: [] };
        }
        return { ok: true };
      },
      getMonthlyCommissionBoard: async (f) => ({ ok: true, ym: f.ym, rows: [], summary: {} }),
      getCommissionPolicies: async () => ({ ok: true, policies: [] }),
      saveKpiTargets: async (payload) => {
        savedPayloads.push(payload);
        return { ok: true };
      }
    },
    onToast: () => {}
  }, { ym: '2026-12' });
  await settle(60);

  // 1. Switch month from 2026-12 to 2027-01 directly on the KPI tab (exact repro of M10-BUG-01!)
  const monthInp = env.host.querySelector('[data-kpi-filter="month"]');
  assert.ok(monthInp);
  monthInp.value = '2027-01';
  monthInp.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  await settle(60);

  // 2. Open Hoa hồng -> Thiết lập -> Chỉ tiêu KPI: 01/2027 inputs MUST BE EMPTY (ZERO leak of 70 / 25 from 12/2026!)
  env.host.querySelector('[data-comm-main-tab="commission"]').click();
  await settle(60);
  env.host.querySelector('[data-comm-subview="setup"]').click();
  await settle(60);

  const inp19 = env.host.querySelector('[data-kpi-target-input="NV019"]');
  const inp16 = env.host.querySelector('[data-kpi-target-input="NV016"]');
  assert.ok(inp19 && inp16);
  assert.equal(inp19.value, '', '01/2027 NV019 input MUST NOT leak 70 from 12/2026');
  assert.equal(inp16.value, '', '01/2027 NV016 input MUST NOT leak 25 from 12/2026');
  assert.equal(inp19.getAttribute('data-kpi-period-draft-key'), '2027-01::NV019__VPHN');
  assert.ok(env.host.textContent.includes('Chưa giao KPI'));

  // 3. Explicit "Sao chép kỳ cũ" button copies 2026-12 into 2027-01 drafts only on click!
  env.host.querySelector('[data-action="copy-prev-kpi-targets"]').click();
  await settle(60);
  assert.equal(env.host.querySelector('[data-kpi-target-input="NV019"]').value, '70');
  assert.equal(env.host.querySelector('[data-kpi-target-input="NV016"]').value, '25');

  // 4. Save persists explicitly for 2027-01
  env.host.querySelector('[data-action="save-kpi-targets"]').click();
  await settle(60);
  assert.equal(savedPayloads.length, 1);
  assert.equal(savedPayloads[0].ym, '2027-01');
  assert.equal(savedPayloads[0].targets.find((t) => t.staffId === 'NV019')?.kpiTargetVnd, 70_000_000);
  assert.equal(savedPayloads[0].targets.find((t) => t.staffId === 'NV016')?.kpiTargetVnd, 25_000_000);

  cleanup();
  await env.win.happyDOM.close();
});

test('v6.11.77 [TC02] M10 RBAC: Lan Anh (NV005) can edit/copy/save KPI targets while Commission Policy Setup stays strictly Founder-only', async () => {
  const { canActorSaveKpiTargets } = await importEsm('functions', '_lib', 'opsSchema.js');
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');

  assert.equal(canActorSaveKpiTargets({ staffId: 'NV001', staffRole: 'super_admin', isFounder: true }), true);
  assert.equal(canActorSaveKpiTargets({ staffId: 'NV005', staffRole: 'accountant_general', isGeneralAccountant: true }), true);
  assert.equal(canActorSaveKpiTargets({ staffId: 'NV016', staffRole: 'sales', isSales: true }), false);
  assert.equal(canActorSaveKpiTargets({ staffId: 'NV013', staffRole: 'manager', isManager: true }), false);
  assert.equal(canActorSaveKpiTargets({ staffId: 'NV006', staffRole: 'accountant_tax', isTaxAccountant: true }), false);
  assert.equal(canActorSaveKpiTargets({ staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true }), false);

  const savedPayloads = [];
  const env = makeDomEnv(1280);
  const cleanup = await renderOpsCommissionView(env.host, {
    doc: env.doc,
    rootEl: env.root,
    actor: { email: 'ketoan@timestravel.vn', staffId: 'NV005', staffRole: 'accountant_general', isGeneralAccountant: true, isAccountant: true },
    client: {
      _request: async (url, opts) => {
        if (url === '/api/ops-reports' && (opts.body.action === 'kpi' || opts.body.action === 'list_kpi_targets')) {
          return {
            ok: true,
            ym: opts.body.ym || '2027-01',
            salesKpiRows: [
              { staffId: 'NV016', staffName: 'Võ Tấn Hà Tiên', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng', compositeKey: 'NV016__VPĐN', kpiTargetVnd: null, eligibleProfitVnd: 0 }
            ],
            managerKpiRows: []
          };
        }
        return { ok: true };
      },
      getMonthlyCommissionBoard: async () => ({ ok: true, ym: '2027-01', rows: [], summary: {} }),
      saveKpiTargets: async (payload) => {
        savedPayloads.push(payload);
        return { ok: true };
      }
    },
    onToast: () => {}
  }, { ym: '2027-01' });
  await settle(60);

  // 1. NV005 keeps strictly 3 main tabs [KPI | Lương & Bảo hiểm | Hoa hồng] — NO Founder-only Thiết lập top-level tab!
  const tabs = Array.from(env.host.querySelectorAll('[data-comm-main-tab]')).map((b) => b.textContent.trim());
  assert.deepEqual(tabs, ['KPI', 'Lương & Bảo hiểm', 'Hoa hồng']);
  assert.equal(env.host.querySelector('[data-comm-main-tab="setup"]'), null);

  // 2. NV005 opens inline KPI target editor on KPI tab, types 30 (trđ), and saves!
  const toggleBtn = env.host.querySelector('[data-action="toggle-kpi-target-editor"]');
  assert.ok(toggleBtn, 'Lan Anh NV005 must see KPI target editor toggle on KPI tab');
  toggleBtn.click();
  await settle(30);

  const editor = env.host.querySelector('[data-kpi-accountant-editor="true"]');
  assert.ok(editor);
  const inp = editor.querySelector('[data-kpi-target-input="NV016"]');
  assert.ok(inp && inp.disabled === false, 'Lan Anh NV005 KPI input must be enabled for 2027-01');
  inp.value = '30';
  inp.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  const saveBtn = editor.querySelector('[data-action="save-kpi-targets"]');
  assert.ok(saveBtn && saveBtn.disabled === false);
  saveBtn.click();
  await settle(60);

  assert.equal(savedPayloads.length, 1);
  assert.equal(savedPayloads[0].ym, '2027-01');
  assert.equal(savedPayloads[0].targets[0].kpiTargetVnd, 30_000_000);
  assert.equal(savedPayloads[0].targets[0].source, 'accountant_general_web_row68');

  cleanup();
  await env.win.happyDOM.close();
});

test('v6.11.77 [TC03] M11 Backend: 3-tier hasActiveVoucherLedger verified PT rule, LN dự kiến / LN thực tế, Đã thu đủ / chờ dịch vụ, Chờ NET & Truy lĩnh separation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth);
  const env = makeEnv();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', financeLiveConfig: { commission2027LiveEnabled: false } });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', branchCode: 'HQ', active: true
  });
  plat.setDoc('ops_staff_profiles/NV016', {
    staffId: 'NV016', fullName: 'Võ Tấn Hà Tiên', email: 'nv016@timestravel.vn', branchCode: 'VPĐN', staffRole: 'sales'
  });
  plat.setDoc('ops_commission_policies_private/live__NV016__t27_20270101', {
    docType: 'policy', policyId: 'live__NV016__t27_20270101', dataEnv: 'live',
    staffId: 'NV016', staffName: 'Võ Tấn Hà Tiên', role: 'sales', branchCode: 'VPĐN',
    effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', kpiBonusPct: 5,
    profitTiers: [{ minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }],
    retentionEnabled: false, retentionPct: 0
  });
  plat.setDoc('ops_kpi_targets/live_2027-01', {
    dataEnv: 'live', ym: '2027-01',
    targets: { NV016: { staffId: 'NV016', kpiTargetVnd: 25_000_000, branchCode: 'VPĐN' } }
  });

  // Order A: Paid 100% via verified bank PT, checkOut far in future (2099-05-15) -> counts KPI immediately + tagged Đã thu đủ / chờ dịch vụ!
  plat.setDoc('ops_orders/TIMESBK_A_PT', {
    orderCode: 'TIMESBK_A_PT', dataEnv: 'live', status: 'confirmed',
    bookedDate: '2027-01-05', checkIn: '2099-05-12', checkOut: '2099-05-15',
    staffId: 'NV016', salesEmail: 'nv016@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 50_000_000, totalPayable: 30_000_000, totalNet: 30_000_000, orderProfit: 20_000_000, netMissingCount: 0
  });
  // Order B: ONLY PTC / waitingBankStatement + spoofed order.actualReceived -> MUST BE REJECTED from LN thực tế!
  plat.setDoc('ops_orders/TIMESBK_B_PTC', {
    orderCode: 'TIMESBK_B_PTC', dataEnv: 'live', status: 'confirmed',
    bookedDate: '2027-01-08', checkIn: '2027-01-10', checkOut: '2027-01-12',
    staffId: 'NV016', salesEmail: 'nv016@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 40_000_000, actualReceived: 40_000_000, isFullyPaid: true,
    totalPayable: 25_000_000, totalNet: 25_000_000, orderProfit: 15_000_000, netMissingCount: 0
  });
  // Order C: Missing NET -> Chờ NET (0 fake profit)
  plat.setDoc('ops_orders/TIMESBK_C_NONET', {
    orderCode: 'TIMESBK_C_NONET', dataEnv: 'live', status: 'confirmed',
    bookedDate: '2027-01-10', staffId: 'NV016', salesEmail: 'nv016@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 30_000_000, totalPayable: null, totalNet: null, orderProfit: null, netMissingCount: 1
  });
  // Order D: Cancelled -> excluded from both LN dự kiến and LN thực tế
  plat.setDoc('ops_orders/TIMESBK_D_CANCEL', {
    orderCode: 'TIMESBK_D_CANCEL', dataEnv: 'live', status: 'cancelled',
    bookedDate: '2027-01-11', staffId: 'NV016', salesEmail: 'nv016@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 20_000_000, totalPayable: 10_000_000, totalNet: 10_000_000, orderProfit: 10_000_000, netMissingCount: 0
  });
  // Order E: Prior booking month 2026-12 collected via verified PT in 2027-01 -> Truy lĩnh kỳ cũ (NOT counted into 2027-01 KPI!)
  plat.setDoc('ops_orders/TIMESBK_E_RETRO', {
    orderCode: 'TIMESBK_E_RETRO', dataEnv: 'live', status: 'confirmed',
    bookedDate: '2026-12-20', checkOut: '2026-12-24',
    staffId: 'NV016', salesEmail: 'nv016@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 35_000_000, totalPayable: 25_000_000, totalNet: 25_000_000, orderProfit: 10_000_000, netMissingCount: 0
  });

  // Seed ops_vouchers_cash (activates Tier 1: hasActiveVoucherLedger === true)
  plat.setDoc('ops_vouchers_cash/PT2701_001', {
    dataEnv: 'live', voucherNo: 'PT2701-001', voucherType: 'receipt',
    orderCode: 'TIMESBK_A_PT', amountVnd: 50_000_000,
    status: 'verified', isVerified: true, bankStatementDate: '2027-01-06'
  });
  plat.setDoc('ops_vouchers_cash/PTC2701_002', {
    dataEnv: 'live', voucherNo: 'PTC2701-002', voucherType: 'receipt',
    orderCode: 'TIMESBK_B_PTC', amountVnd: 40_000_000,
    status: 'waiting_statement', waitingBankStatement: true, bankStatementDate: '2027-01-09'
  });
  plat.setDoc('ops_vouchers_cash/PT2701_003', {
    dataEnv: 'live', voucherNo: 'PT2701-003', voucherType: 'receipt',
    orderCode: 'TIMESBK_E_RETRO', amountVnd: 35_000_000,
    status: 'verified', isVerified: true, bankStatementDate: '2027-01-14'
  });

  const tokFounder = await mintJwt(edgeAuth, { uid: 'u1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const res = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'monthly_board', dataEnv: 'live', ym: '2027-01', skipAutoSync: true }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.hasActiveVoucherLedger, true);

  const row16 = j.rows.find((r) => r.staffId === 'NV016');
  assert.ok(row16);
  // LN dự kiến = Order A (20M) + Order B (15M) = 35M (excludes C missing NET, D cancelled, E prior month!)
  assert.equal(row16.expectedProfitVnd, 35_000_000, 'LN dự kiến must sum non-cancelled booking-month orders with NET');
  // LN thực tế & LN đủ ĐK = ONLY Order A (20M) because Order B only had PTC!
  assert.equal(row16.actualProfitVnd, 20_000_000, 'LN thực tế must accept ONLY verified bank PT (rejects PTC/spoofed actualReceived)');
  assert.equal(row16.eligibleProfitVnd, 20_000_000, 'LN đủ ĐK counts immediately on 3 conditions without waiting for check-out');
  assert.equal(row16.paidWaitingServiceCount, 1, 'Order A collected before check-out must be tagged Đã thu đủ / chờ dịch vụ');
  assert.equal(row16.paidWaitingServiceProfitVnd, 20_000_000);
  assert.equal(row16.missingNetCount, 1, 'Order C missing NET counted cleanly');
  assert.equal(row16.priorPeriodRetroProfitVnd, 10_000_000, 'Order E prior-month retro separated from 2027-01 KPI');
  assert.ok(Array.isArray(row16.priorAdjustments) && row16.priorAdjustments.length >= 1);

  const ordA = row16.orders.find((o) => o.orderCode === 'TIMESBK_A_PT');
  const ordB = row16.orders.find((o) => o.orderCode === 'TIMESBK_B_PTC');
  assert.equal(ordA.paidWaitingService, true);
  assert.equal(ordA.collectionServiceTag, 'Đã thu đủ / chờ dịch vụ');
  assert.equal(ordB.isFullyCollected, false);
  assert.equal(ordB.actualReceived, 0);

  // Tier 3 check (isolated empty ops_vouchers_cash): missing actualReceived MUST NOT fallback to totalReceivable!
  const platIso = makeMockPlatform(edgeAuth);
  platIso.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: false } });
  platIso.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', branchCode: 'HQ', active: true
  });
  platIso.setDoc('ops_staff_profiles/NV016', {
    staffId: 'NV016', fullName: 'Võ Tấn Hà Tiên', email: 'nv016@timestravel.vn', branchCode: 'VPĐN', staffRole: 'sales'
  });
  platIso.setDoc('ops_commission_policies_private/pilot__NV016__t27_20270101', {
    docType: 'policy', policyId: 'pilot__NV016__t27_20270101', dataEnv: 'pilot',
    staffId: 'NV016', staffName: 'Võ Tấn Hà Tiên', role: 'sales', branchCode: 'VPĐN',
    effectiveFrom: '2027-01-01', profitTiers: [{ minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }],
    retentionEnabled: false, retentionPct: 0
  });
  platIso.setDoc('ops_orders/ORD_NO_RECEIVED_FIELD', {
    orderCode: 'ORD_NO_RECEIVED_FIELD', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-05',
    staffId: 'NV016', salesEmail: 'nv016@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 50_000_000, totalPayable: 30_000_000, totalNet: 30_000_000, orderProfit: 20_000_000, netMissingCount: 0
  });
  const resIso = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'monthly_board', dataEnv: 'pilot', ym: '2027-01', skipAutoSync: true }),
    env,
    fetcher: platIso.fetcher
  });
  const jIso = await resIso.json();
  const rowIso = jIso.rows.find((r) => r.staffId === 'NV016');
  assert.equal(jIso.hasActiveVoucherLedger, false);
  assert.equal(rowIso.expectedProfitVnd, 20_000_000);
  assert.equal(rowIso.actualProfitVnd, 0, 'Missing actualReceived MUST NEVER fallback to totalReceivable!');
});

test('v6.11.77 [TC04] M11 UI & Excel Export: Desktop table, Mobile cards, Personal KPI & 3-sheet XLSX (KPI + ChiTietDon_KPI + HoaHong)', async () => {
  const { renderOpsCommissionView, buildCommissionKpiExportSheets } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const xlsxMod = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');

  const kpiRows = [
    {
      staffId: 'NV016', staffName: 'Võ Tấn Hà Tiên', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng',
      kpiTargetVnd: 25_000_000, expectedProfitVnd: 35_000_000, actualProfitVnd: 20_000_000, eligibleProfitVnd: 20_000_000,
      missingNetCount: 1, paidWaitingServiceCount: 1, paidWaitingServiceProfitVnd: 20_000_000, priorPeriodRetroProfitVnd: 8_000_000,
      kpiPct: 80,
      orders: [
        { orderCode: 'TIMESBK_A_PT', bookedDate: '2027-01-05', bookingMonth: '2027-01', checkOut: '2099-05-15', totalReceivable: 50_000_000, totalPayable: 30_000_000, baseProfit: 20_000_000, verifiedPtReceivedVnd: 50_000_000, isFullyCollected: true, paidWaitingService: true, eligibilityStatus: 'eligible' },
        { orderCode: 'TIMESBK_C_NONET', bookedDate: '2027-01-10', bookingMonth: '2027-01', checkOut: '2027-01-15', totalReceivable: 30_000_000, totalPayable: null, baseProfit: null, missingNet: true, eligibilityStatus: 'missing_net' }
      ]
    }
  ];

  const env = makeDomEnv(1280);
  const cleanup = await renderOpsCommissionView(env.host, {
    doc: env.doc,
    rootEl: env.root,
    actor: { email: 'book.timestravel@gmail.com', staffId: 'NV001', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true },
    client: {
      _request: async (url, opts) => (opts.body.action === 'kpi' ? { ok: true, ym: '2027-01', salesKpiRows: kpiRows, managerKpiRows: [] } : { ok: true }),
      getMonthlyCommissionBoard: async () => ({ ok: true, ym: '2027-01', rows: kpiRows, summary: {} })
    },
    onToast: () => {}
  }, { ym: '2027-01' });
  await settle(60);

  // Desktop KPI table headers & cells include LN dự kiến & LN thực tế + status pills
  const headers = Array.from(env.host.querySelectorAll('[data-kpi-staff-table="true"] thead th')).map((th) => th.textContent.trim());
  assert.ok(headers.includes('LN dự kiến (trđ)'), `Missing LN dự kiến header in ${JSON.stringify(headers)}`);
  assert.ok(headers.includes('LN thực tế (trđ)'), `Missing LN thực tế header in ${JSON.stringify(headers)}`);
  assert.ok(env.host.querySelector('[data-kpi-summary-card="expected"]').textContent.includes('35 trđ'));
  assert.ok(env.host.querySelector('[data-kpi-summary-card="actual"]').textContent.includes('20 trđ'));
  assert.ok(env.host.querySelector('[data-kpi-missing-net-badge="true"]').textContent.includes('Chờ NET (1)'));
  assert.ok(env.host.querySelector('[data-kpi-waiting-service-badge="true"]').textContent.includes('Đã thu đủ / chờ dịch vụ (1)'));
  assert.ok(env.host.querySelector('[data-kpi-prior-retro="true"]').textContent.includes('Truy lĩnh kỳ cũ'));

  // Mobile compact row includes staff name, LN dự kiến & LN thực tế (per Rev2 TaiChinh-Mobile-KPI-BaMuc.png)
  const mobCard = env.host.querySelector('[data-kpi-mobile-staff="NV016"]');
  assert.ok(mobCard);
  assert.ok(mobCard.textContent.includes('Võ Tấn Hà Tiên'));
  assert.ok(mobCard.querySelector('[data-kpi-mobile-col="expectedProfit"]').textContent.includes('35'));
  assert.ok(mobCard.querySelector('[data-kpi-mobile-col="actualProfit"]').textContent.includes('20'));

  // Excel 3-sheet export builder + OpsXlsxBuilder verification
  const sheets = buildCommissionKpiExportSheets({ periodYm: '2027-01', kpiRows, monthlyRows: kpiRows });
  assert.equal(sheets.length, 3);
  assert.equal(sheets[0].name, 'KPI_2027-01');
  assert.equal(sheets[1].name, 'ChiTietDon_KPI_2027-01');
  assert.equal(sheets[2].name, 'HoaHong_2027-01');

  const kpiCols = sheets[0].columns.map((c) => c.header);
  for (const reqHeader of ['Kỳ', 'Mã NV', 'Chỉ tiêu KPI', 'LN dự kiến', 'LN thực tế', 'LN đủ điều kiện', '% Đạt KPI', 'Trạng thái']) {
    assert.ok(kpiCols.includes(reqHeader), `KPI Excel missing column: ${reqHeader}`);
  }
  assert.equal(sheets[0].rows[0].expectedProfitVnd, 35_000_000);
  assert.equal(sheets[0].rows[0].actualProfitVnd, 20_000_000);
  assert.ok(sheets[0].rows[0].kpiTrackingStatus.includes('Đã thu đủ / chờ dịch vụ'));
  assert.ok(sheets[0].rows[0].kpiTrackingStatus.includes('Chờ NET'));
  assert.equal(sheets[1].rows.length, 2, 'Order detail sheet contains both orders with status/exclusion notes');

  const xlsxBytes = xlsxMod.buildOpsWorkbookXlsx({
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    sheets
  });
  const xmlText = Buffer.from(xlsxBytes).toString('utf8');
  assert.ok(xmlText.includes('ChiTietDon_KPI_2027-01'));
  assert.ok(xmlText.includes('TIMESBK_A_PT'));
  assert.ok(xmlText.includes('TIMESBK_C_NONET'));

  cleanup();
  await env.win.happyDOM.close();
});

test('v6.11.77 [TC05] M12 Backend: +5% exceed-KPI bonus, NV013 +2% VPĐN bonus (6 official Sales/OP excluding manager), retro delta only & 2027 live lock', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  assert.equal(kpiSync.resolveDefaultKpiBonusPct('PENALTY_95'), 5);
  assert.equal(kpiSync.resolveDefaultKpiBonusPct('REWARD_ONLY_NO_PENALTY'), 5);
  assert.equal(kpiSync.resolveDefaultKpiBonusPct('HARD_GATE_100'), 5);
  assert.equal(kpiSync.resolveDefaultKpiBonusPct('NO_KPI'), 0);

  const sheetRows = buildDanangAndCompanySheetRows();
  const plat = makeMockPlatform(edgeAuth, { sheetRows });
  const env = makeEnv();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', financeLiveConfig: { commission2027LiveEnabled: false } });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', branchCode: 'HQ', active: true
  });

  // Seed 6 official Đà Nẵng Sales/OP (excluding manager NV013!) + Manager NV013
  const dnTeam = [
    { staffId: 'NV011', fullName: 'Lê Ngọc Trúc Quỳnh', role: 'tour_operator', kpi: 30_000_000, profit: 30_000_000 },
    { staffId: 'NV012', fullName: 'Nguyễn Minh Thắng', role: 'sales', kpi: 35_000_000, profit: 40_000_000 },
    { staffId: 'NV014', fullName: 'Nguyễn Thị Lệ Trinh', role: 'sales', kpi: 30_000_000, profit: 50_000_000 },
    { staffId: 'NV016', fullName: 'Võ Tấn Hà Tiên', role: 'sales', kpi: 25_000_000, profit: 45_000_000 },
    { staffId: 'NV017', fullName: 'Vũ Thị Minh Anh', role: 'sales', kpi: 25_000_000, profit: 20_000_000 },
    { staffId: 'NV018', fullName: 'Ngô Thị Minh', role: 'sales', kpi: 20_000_000, profit: 15_000_000 }
  ];
  // Sum KPI of 6 official Sales/OP = 30+35+30+25+25+20 = 165,000,000 VND (excluding NV013 40M!)
  // Sum Profit of VPĐN = 30+40+50+45+20+15 = 200,000,000 VND (> 165M -> NV013 earns +2% * 200M = 4,000,000 VND!)
  const targetsMap = {
    NV013: { staffId: 'NV013', kpiTargetVnd: 40_000_000, branchCode: 'VPĐN' }
  };
  plat.setDoc('ops_staff_profiles/NV013', {
    staffId: 'NV013', fullName: 'Nguyễn Thị Kiều Giang', email: 'nv013@timestravel.vn', branchCode: 'VPĐN', staffRole: 'manager'
  });

  for (const m of dnTeam) {
    plat.setDoc(`ops_staff_profiles/${m.staffId}`, {
      staffId: m.staffId, fullName: m.fullName, email: `${m.staffId.toLowerCase()}@timestravel.vn`, branchCode: 'VPĐN', staffRole: m.role
    });
    targetsMap[m.staffId] = { staffId: m.staffId, kpiTargetVnd: m.kpi, branchCode: 'VPĐN' };
    const oc = `TIMESBK_DN_${m.staffId}`;
    plat.setDoc(`ops_orders/${oc}`, {
      orderCode: oc, dataEnv: 'live', status: 'confirmed', bookedDate: '2027-01-10',
      staffId: m.staffId, salesEmail: `${m.staffId.toLowerCase()}@timestravel.vn`, branchCode: 'VPĐN',
      totalReceivable: m.profit + 20_000_000, totalPayable: 20_000_000, totalNet: 20_000_000,
      orderProfit: m.profit, netMissingCount: 0
    });
    plat.setDoc(`ops_vouchers_cash/PT_${oc}`, {
      dataEnv: 'live', voucherNo: `PT-${oc}`, voucherType: 'receipt',
      orderCode: oc, amountVnd: m.profit + 20_000_000,
      status: 'verified', isVerified: true, bankStatementDate: '2027-01-12'
    });
  }
  plat.setDoc('ops_kpi_targets/live_2027-01', { dataEnv: 'live', ym: '2027-01', targets: targetsMap });

  const tokFounder = await mintJwt(edgeAuth, { uid: 'u1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });

  // 1. Sync policies from THONG_SO_HOA_HONG_2027 (allowed from 01/01/2027 even while commission2027LiveEnabled === false!)
  const rSync = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'sync_commission_policies_2027', dataEnv: 'live', force: true }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSync.status, 200);
  const jSync = await rSync.json();
  assert.equal(jSync.ok, true);
  assert.equal(jSync.committedCount, 11);

  // Verify persisted kpiBonusPct = 5 on KPI-bearing groups & 0 on NO_KPI + mentorStartDate col H + retention col J
  assert.equal(plat.getDoc('ops_commission_policies_private/live__NV014__t27_20270101').kpiBonusPct, 5);
  assert.equal(plat.getDoc('ops_commission_policies_private/live__NV014__t27_20270101').mentorStartDate, '2027-01-01');
  assert.equal(plat.getDoc('ops_commission_policies_private/live__NV016__t27_20270101').kpiBonusPct, 5);
  assert.equal(plat.getDoc('ops_commission_policies_private/live__NV016__t27_20270101').retentionPct, 5);
  assert.equal(plat.getDoc('ops_commission_policies_private/live__NV024__t27_20270101').kpiBonusPct, 0);

  // 2. Compute monthly_board 2027-01 (projected calculation allowed on Live while payout lock stays closed)
  const rBoard = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'monthly_board', dataEnv: 'live', ym: '2027-01', skipAutoSync: true }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBoard.status, 200);
  const jBoard = await rBoard.json();
  assert.equal(jBoard.configReadiness.ingestionAllowedFrom2027, true);
  assert.equal(jBoard.configReadiness.payoutFinalizationLocked, true);
  assert.equal(jBoard.configReadiness.mentorConfigured, true);
  assert.equal(jBoard.configReadiness.retentionConfigured, true);

  // +5% exceed-KPI bonus on REWARD_ONLY_NO_PENALTY (NV014: 50M vs 30M KPI -> +5% * 20M = +1,000,000)
  const r14 = jBoard.rows.find((r) => r.staffId === 'NV014');
  assert.equal(r14.kpiBonusVnd, 1_000_000, 'REWARD_ONLY_NO_PENALTY must earn +5% exceed-KPI bonus');
  assert.equal(r14.kpiPenaltyVnd, 0);

  // +5% exceed-KPI bonus on PENALTY_95 (NV016: 45M vs 25M KPI -> +5% * 20M = +1,000,000)
  const r16 = jBoard.rows.find((r) => r.staffId === 'NV016');
  assert.equal(r16.kpiBonusVnd, 1_000_000, 'PENALTY_95 must earn +5% exceed-KPI bonus');
  assert.equal(r16.retentionPct, 5);

  // NV013 +2% VPĐN branch bonus against sum KPI of 6 official Sales/OP ONLY (165M, NOT 205M!)
  const r13 = jBoard.rows.find((r) => r.staffId === 'NV013');
  assert.ok(r13);
  assert.equal(r13.branchKpiTargetVnd, 165_000_000, 'VPĐN KPI target MUST sum 6 official Sales/OP only (excluding manager NV013)');
  assert.equal(r13.branchOfficialKpiHeadcount, 6);
  assert.equal(r13.branchManagerEligible, true);
  assert.equal(r13.branchManagerBonusVnd, 4_000_000, 'NV013 must earn +2% * 200M VPĐN profit = 4,000,000 VND');

  // 3. Actual payout / lock_period on Live stays Fail-Closed 409 when commission2027LiveEnabled === false
  const rLock = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'lock_period', dataEnv: 'live', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rLock.status, 409);
  const jLock = await rLock.json();
  assert.equal(jLock.error, 'COMMISSION_2027_LIVE_LOCKED');

  // 4. Retroactive late collection in 2027-02 adjusts ONLY late order's commission/tier delta, never recomputing closed-period KPI penalties!
  plat.setDoc('ops_staff_profiles/NV019', {
    staffId: 'NV019', fullName: 'Bùi Thị Thúy Chinh', email: 'nv019@timestravel.vn', branchCode: 'VPHN', staffRole: 'sales'
  });
  plat.setDoc('ops_commission_closures/live__2027-01', {
    closureId: 'live__2027-01', dataEnv: 'live', periodKey: '2027-01', periodStatus: 'LOCKED',
    bookingMonthLedger: {
      NV019: { '2027-01': { bookingMonth: '2027-01', cumulativeProfitVnd: 80_000_000, cumulativeCreditedVnd: 16_000_000, appliedRatePct: 20 } }
    },
    staffSnapshots: []
  });
  plat.setDoc('ops_orders/TIMESBK_NV019_LATE', {
    orderCode: 'TIMESBK_NV019_LATE', dataEnv: 'live', status: 'confirmed',
    bookedDate: '2027-01-25', staffId: 'NV019', salesEmail: 'nv019@timestravel.vn', branchCode: 'VPHN',
    totalReceivable: 35_000_000, totalPayable: 10_000_000, totalNet: 10_000_000, orderProfit: 25_000_000, netMissingCount: 0
  });
  plat.setDoc('ops_vouchers_cash/PT_NV019_LATE', {
    dataEnv: 'live', voucherNo: 'PT-NV019-LATE', voucherType: 'receipt',
    orderCode: 'TIMESBK_NV019_LATE', amountVnd: 35_000_000,
    status: 'verified', isVerified: true, bankStatementDate: '2027-02-06'
  });

  const rFeb = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'monthly_board', dataEnv: 'live', ym: '2027-02', skipAutoSync: true }),
    env,
    fetcher: plat.fetcher
  });
  const jFeb = await rFeb.json();
  const r19Feb = jFeb.rows.find((r) => r.staffId === 'NV019');
  assert.ok(r19Feb);
  // 80M @ 20% = 16M previously credited; +25M -> 105M @ 25% = 26.25M -> delta = +10,250,000 VND!
  assert.equal(r19Feb.retroactiveAdjustmentVnd, 10_250_000);
  assert.equal(r19Feb.kpiPenaltyVnd, 0, 'Retroactive adjustment must NOT recompute closed-period KPI penalties');
  assert.equal(r19Feb.priorPeriodRetroProfitVnd, 25_000_000);
  assert.equal(r19Feb.actualProfitVnd, 0, 'Prior-month late order must NOT double-count into 2027-02 KPI actualProfitVnd');
});

test('v6.11.77 [TC06] M12 Identity & Hygiene: resolveVerifiedStaffIdentity unblocks active NV024 Thu Hien, keeps HIST:NV024:29 & stranger NV024 blocked, 0 Emoji & 0 CDN', async () => {
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');

  const histBichMai = {
    staffId: 'NV024',
    stableKey: 'HIST:NV024:29',
    webStaffUid: 'uid_hist_nv024_row29',
    staffName: 'Lê Thị Bích Mai',
    status: sim.MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED,
    readOnlyHistory: true,
    allowReassign: false,
    canGrantPermission: false
  };
  const activeThuHien = {
    staffId: 'NV024',
    stableKey: 'NV024',
    webStaffUid: 'staff_uid_nv024_active',
    staffName: 'Nguyễn Thị Thu Hiền',
    email: 'thuhien@timestravel.vn',
    emailVerified: true,
    status: sim.MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
    readOnlyHistory: false,
    canGrantPermission: true
  };
  const strangerNv024 = {
    staffId: 'NV024',
    stableKey: 'NV024',
    webStaffUid: 'staff_uid_stranger_24',
    staffName: 'Trần Văn Người Lạ',
    email: 'stranger@timestravel.vn',
    emailVerified: true,
    status: sim.MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
    readOnlyHistory: false,
    canGrantPermission: true
  };

  // 1. Active Founder-approved composite-split NV024 (Nguyễn Thị Thu Hiền) resolves cleanly!
  const okById = sim.resolveVerifiedStaffIdentity('NV024', [histBichMai, activeThuHien]);
  assert.equal(okById.ok, true);
  assert.equal(okById.allowed, true);
  assert.equal(okById.canGrantPermission, true);
  assert.equal(okById.staffId, 'NV024');
  assert.equal(okById.webStaffUid, 'staff_uid_nv024_active');

  const okByObj = sim.resolveVerifiedStaffIdentity({ staffId: 'NV024', email: 'thuhien@timestravel.vn' }, [histBichMai, activeThuHien]);
  assert.equal(okByObj.ok, true);
  assert.equal(okByObj.allowed, true);

  // 2. Explicit query for departed HIST:NV024:29 or uid_hist_nv024_row29 remains hard-denied!
  const denyHistKey = sim.resolveVerifiedStaffIdentity({ staffId: 'NV024', stableKey: 'HIST:NV024:29' }, [histBichMai, activeThuHien]);
  assert.equal(denyHistKey.allowed, false);
  assert.equal(denyHistKey.reasonCode, sim.MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED);

  const denyHistUid = sim.resolveVerifiedStaffIdentity('uid_hist_nv024_row29', [histBichMai, activeThuHien]);
  assert.equal(denyHistUid.allowed, false);
  assert.equal(denyHistUid.reasonCode, sim.MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED);

  // 3. Empty mappings, departed-only mappings, or unauthorized stranger NV024 remain hard-denied!
  assert.equal(sim.resolveVerifiedStaffIdentity('NV024', []).allowed, false);
  assert.equal(sim.resolveVerifiedStaffIdentity('NV024', [histBichMai]).allowed, false);
  assert.equal(sim.resolveVerifiedStaffIdentity('NV024', [strangerNv024]).allowed, false);
  assert.equal(sim.resolveVerifiedStaffIdentity({ staffId: 'NV024', email: 'wrong@timestravel.vn' }, [histBichMai, activeThuHien]).allowed, false);

  // 4. Hygiene guard across all 5 owned files
  for (const rel of [
    'functions/_lib/kpiSheetSync.js',
    'functions/_lib/staffIdentityMapping.js',
    'functions/api/ops-commissions.js',
    'src/views/ops/OpsCommissionView.js',
    'tests/v61177_t36_b4_kpi_comm.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
