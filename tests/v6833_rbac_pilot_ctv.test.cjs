'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const readText = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const importEsm = (...parts) => import(pathToFileURL(path.join(ROOT, ...parts)).href);

const { Window } = loadHappyDom();

const ALL_11_CAN_FNS = [
  'canAccessDesign',
  'canEditVisual',
  'canAccessAiMail',
  'canWriteContent',
  'canEditHotel',
  'canEditDirectory',
  'canCtvOrders',
  'canDeals',
  'canIncentives',
  'canLoyaltyAdmin',
  'canManagePhotos',
  'canOpenOpsWorkspace'
];

function extractCanEvaluatorsFromPrompt4() {
  const src = readText('assets', 'prompt4.js');
  const startIdx = src.indexOf('const isRoleplaySessionActive=');
  const endIdx = src.indexOf('const isAdminFloatingModalOpen=');
  assert.ok(startIdx > 0 && endIdx > startIdx, 'Must locate RBAC block in assets/prompt4.js');
  const rawBlock = src.slice(startIdx, endIdx);
  // Filter out DOM/client declarations inside that region so we evaluate the pure RBAC functions verbatim
  const fnLines = rawBlock
    .replace(/\r\n/g, '\n')
    .replace(/^const \$=.*$/m, '')
    .replace(/^const fsClient=.*$/m, '')
    .replace(/^const ctvStore=.*$/m, '')
    .replace(/^let ctvLoyaltyState=.*$/m, '')
    .replace(/^let opsNotiState=.*$/m, '')
    .replace(/^let klvFlowSeq=.*$/m, '')
    .replace(/^let siteContent=.*$/m, '')
    .replace(/^let fbUserState=.*$/m, '')
    .replace(/^fsClient\.setAuthTokenProvider.*$/m, '')
    .replace(/^let benchmarkHub=.*$/m, '')
    .replace(/^let visualEditorInst=.*$/m, '');

  return (state, { sessionStorageMap = {}, search = '', hash = '', globalEnv = '' } = {}) => {
    const prevEnv = globalThis.__TT_ACTIVE_OPS_DATA_ENV__;
    if (globalEnv) globalThis.__TT_ACTIVE_OPS_DATA_ENV__ = globalEnv;
    else delete globalThis.__TT_ACTIVE_OPS_DATA_ENV__;
    const mockStorage = {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(sessionStorageMap, k) ? sessionStorageMap[k] : null)
    };
    const mockLocation = { search, hash };
    try {
      const factory = new Function(
        'fbUserState',
        'sessionStorage',
        'location',
        `${fnLines}
        return {
          isRoleplaySessionActive,
          isPilotCtvPersonaActive,
          isEffectiveAdminSession,
          canAccessDesign,
          canEditVisual,
          canAccessAiMail,
          canWriteContent,
          canEditHotel,
          canEditDirectory,
          canCtvOrders,
          canDeals,
          canIncentives,
          canLoyaltyAdmin,
          canManagePhotos,
          canOpenOpsWorkspace
        };`
      );
      const api = factory(state, mockStorage, mockLocation);
      const out = {
        isRoleplaySessionActive: api.isRoleplaySessionActive(),
        isPilotCtvPersonaActive: api.isPilotCtvPersonaActive(),
        isEffectiveAdminSession: api.isEffectiveAdminSession()
      };
      for (const fnName of ALL_11_CAN_FNS) {
        out[fnName] = api[fnName]();
      }
      return out;
    } finally {
      if (prevEnv === undefined) delete globalThis.__TT_ACTIVE_OPS_DATA_ENV__;
      else globalThis.__TT_ACTIVE_OPS_DATA_ENV__ = prevEnv;
    }
  };
}

test('v6.8.33 [#8 & #14 P0.1]: isEffectiveAdminSession locks ALL 11 can*() + canOpenOpsWorkspace on CTV Pilot & Roleplay, revokes Sales photo edit', () => {
  const evalRbac = extractCanEvaluatorsFromPrompt4();

  const founderBase = {
    logged: true,
    isSuperAdmin: true,
    isAdmin: true,
    isStaff: true,
    staffRole: 'super_admin',
    permissions: {
      design_media: true,
      deals_stopsales: true,
      inventory_flights: true,
      ai_email_connect: true,
      write_content: true,
      edit_hotel_sync: true,
      approve_ctv: true,
      manage_requests: true,
      manage_ctv_vouchers: true,
      ops_access: true,
      ops_orders: true
    },
    email: 'book.timestravel@gmail.com'
  };

  // 1. Real Founder session -> all privileges enabled
  const realFounder = evalRbac(founderBase);
  assert.equal(realFounder.isEffectiveAdminSession, true);
  for (const fn of ALL_11_CAN_FNS) {
    assert.equal(realFounder[fn], true, `Real Founder should have ${fn}=true`);
  }

  // 2. Founder in CTV Pilot persona (sessionStorage) -> 100% locked out
  const pilotCtv = evalRbac(founderBase, {
    sessionStorageMap: { tt_ops_pilot_env: 'pilot', tt_ops_pilot_persona: 'ctv' }
  });
  assert.equal(pilotCtv.isPilotCtvPersonaActive, true);
  assert.equal(pilotCtv.isEffectiveAdminSession, false);
  for (const fn of ALL_11_CAN_FNS) {
    assert.equal(pilotCtv[fn], false, `CTV Pilot must have ${fn}=false`);
  }

  // 3. Founder in CTV Pilot persona (via fbUserState.isPilotCtvPersona) -> 100% locked out
  const pilotCtvFromState = evalRbac({ ...founderBase, isPilotCtvPersona: true, pilotPersonaActive: 'ctv' });
  assert.equal(pilotCtvFromState.isEffectiveAdminSession, false);
  for (const fn of ALL_11_CAN_FNS) {
    assert.equal(pilotCtvFromState[fn], false, `CTV Pilot via state must have ${fn}=false`);
  }

  // 4. Roleplay session (isRoleplay=true or tt_roleplay_active=1) -> 100% locked out
  const roleplayState = evalRbac({ ...founderBase, isRoleplay: true });
  assert.equal(roleplayState.isEffectiveAdminSession, false);
  for (const fn of ALL_11_CAN_FNS) {
    assert.equal(roleplayState[fn], false, `Roleplay must have ${fn}=false`);
  }

  // 5. Regular Sales (even if isAdmin=true or permissions set) -> canManagePhotos MUST be false!
  const regularSales = evalRbac({
    logged: true,
    isSuperAdmin: false,
    isAdmin: true,
    isStaff: true,
    staffRole: 'sales',
    permissions: { manage_requests: true, approve_ctv: true, design_media: true, edit_hotel_sync: true },
    email: 'sales06@timestravel.vn'
  });
  assert.equal(regularSales.canManagePhotos, false, 'Sales must NOT have canManagePhotos');
  assert.equal(regularSales.canOpenOpsWorkspace, true, 'Real Sales can still open Ops Workspace');

  // 6. product_staff WITHOUT design_media/edit_hotel_sync -> canManagePhotos=false
  const prodStaffNoPerm = evalRbac({
    logged: true,
    isSuperAdmin: false,
    isAdmin: false,
    isStaff: true,
    staffRole: 'product_staff',
    permissions: { write_content: true },
    email: 'product@timestravel.vn'
  });
  assert.equal(prodStaffNoPerm.canManagePhotos, false, 'product_staff without design_media/edit_hotel_sync must NOT manage photos');

  // 7. product_staff WITH design_media or edit_hotel_sync -> canManagePhotos=true
  const prodStaffWithDesign = evalRbac({
    logged: true,
    isSuperAdmin: false,
    isAdmin: true,
    isStaff: true,
    staffRole: 'product_staff',
    permissions: { design_media: true },
    email: 'product@timestravel.vn'
  });
  assert.equal(prodStaffWithDesign.canManagePhotos, true);

  const prodStaffWithSync = evalRbac({
    logged: true,
    isSuperAdmin: false,
    isAdmin: false,
    isStaff: true,
    staffRole: 'product_staff',
    permissions: { edit_hotel_sync: true },
    email: 'product2@timestravel.vn'
  });
  assert.equal(prodStaffWithSync.canManagePhotos, true);

  // 8. Admin staff -> canManagePhotos=true
  const realAdmin = evalRbac({
    logged: true,
    isSuperAdmin: false,
    isAdmin: true,
    isStaff: true,
    staffRole: 'admin',
    permissions: {},
    email: 'admin@timestravel.vn'
  });
  assert.equal(realAdmin.canManagePhotos, true);
});

test('v6.8.33 [#8 & #14 P0.1]: prompt4.js guards syncAdminNavButtons, renderCtvHeaderBar bell, openDesignStudio & persona-changed cleanup', () => {
  const p4 = readText('assets', 'prompt4.js');
  // No raw fbUserState.isSuperAdmin leaks in syncAdminNavButtons or renderCtvHeaderBar
  assert.match(p4, /const effectiveAdmin=isEffectiveAdminSession\(\);/);
  assert.match(p4, /if\(\$\('tt-admins-open'\)\)\$\('tt-admins-open'\)\.hidden=!effSuperAdmin;/);
  assert.match(p4, /const anyAdm=effectiveAdmin&&\(/);
  assert.match(p4, /const opsAllowed=isEffectiveAdminSession\(\)&&canOpenOpsWorkspace\(\);/);
  assert.match(p4, /window\.addEventListener\('tt-ops-pilot-persona-changed',\(\)=>\{[\s\S]*?opsNotiState=\{items:\[\],unreadCount:0\}/);
  assert.match(p4, /canManageVoucherCatalog:\(\)=>isEffectiveAdminSession\(\)&&canManageVoucherCatalog\(fbUserState\)/);
  assert.match(p4, /function openDesignStudio\([\s\S]{0,120}if\(!isEffectiveAdminSession\(\)\)return;/);
  // Zero static OpsClient import in entry points (must stay dynamic import)
  assert.doesNotMatch(p4, /^\s*import\s+[^;]*from\s+['"][^'"]*OpsClient\.js['"]/m);
  assert.doesNotMatch(readText('assets', 'pilot5.js'), /^\s*import\s+[^;]*from\s+['"][^'"]*OpsClient\.js['"]/m);
});

test('v6.8.33 [#13.1]: createPilotSampleRequest calls real OpsClient API (assigned & unassigned), fails closed if no requestId, and Góc CTV reads listMyPilotRequests', async () => {
  const pilot5 = await importEsm('assets', 'pilot5.js');
  const calls = [];
  const makeMockClient = (responder) => ({
    async createPilotSampleRequest(payload) {
      calls.push(payload);
      return responder(payload);
    }
  });

  // 1. Live environment -> strictly blocked without calling API
  const liveRes = await pilot5.createPilotSampleRequest({
    dataEnv: 'live',
    persona: 'ctv',
    isSuperAdmin: true,
    opsClient: makeMockClient(() => ({ ok: true, requestId: 'should_not_run' }))
  });
  assert.equal(liveRes.ok, false);
  assert.equal(liveRes.blocked, true);
  assert.equal(liveRes.error, 'PILOT_ONLY_BLOCKED');
  assert.equal(calls.length, 0);

  // 2. Pilot assigned Sales -> sends assignedSalesEmail + isPilotTest=true, returns real requestId
  const assignedRes = await pilot5.createPilotSampleRequest({
    dataEnv: 'pilot',
    persona: 'ctv',
    isSuperAdmin: true,
    assignedSalesEmail: 'sales06@timestravel.vn',
    opsClient: makeMockClient((p) => ({
      ok: true,
      requestId: 'pilot_req_assigned_101',
      requestCode: 'PILOT-101',
      assignedSalesEmail: p.assignedSalesEmail,
      assignedSalesName: 'Phùng Đức Toàn',
      assignmentStatus: 'ASSIGNED',
      status: 'Mới nhận',
      bellNotified: true
    }))
  });
  assert.equal(assignedRes.ok, true);
  assert.equal(assignedRes.requestId, 'pilot_req_assigned_101');
  assert.equal(assignedRes.record.assignedSalesEmail, 'sales06@timestravel.vn');
  assert.equal(assignedRes.record.assignmentStatus, 'ASSIGNED');
  assert.equal(calls[0].isPilotTest, true);
  assert.equal(calls[0].assignedSalesEmail, 'sales06@timestravel.vn');

  // 3. Pilot unassigned (Management queue) -> sends empty assignedSalesEmail + UNASSIGNED
  const unassignedRes = await pilot5.createPilotSampleRequest({
    dataEnv: 'pilot',
    persona: 'ctv',
    isSuperAdmin: true,
    assignedSalesEmail: '',
    opsClient: makeMockClient(() => ({
      ok: true,
      requestId: 'pilot_req_unassigned_102',
      requestCode: 'PILOT-102',
      assignedSalesEmail: '',
      assignedSalesName: 'Chờ phân công',
      assignmentStatus: 'UNASSIGNED',
      status: 'Mới nhận',
      bellNotified: true
    }))
  });
  assert.equal(unassignedRes.ok, true);
  assert.equal(unassignedRes.requestId, 'pilot_req_unassigned_102');
  assert.equal(unassignedRes.record.assignmentStatus, 'UNASSIGNED');
  assert.equal(calls[1].assignedSalesEmail, '');

  // 4. Server omits requestId -> MUST NOT report success!
  const missingIdRes = await pilot5.createPilotSampleRequest({
    dataEnv: 'pilot',
    persona: 'ctv',
    isSuperAdmin: true,
    opsClient: makeMockClient(() => ({ ok: true }))
  });
  assert.equal(missingIdRes.ok, false);
  assert.equal(missingIdRes.error, 'MISSING_REQUEST_ID');

  // 5. Server returns error (e.g. 500 or 403) -> MUST report failure honestly
  const errRes = await pilot5.createPilotSampleRequest({
    dataEnv: 'pilot',
    persona: 'ctv',
    isSuperAdmin: true,
    opsClient: makeMockClient(() => {
      throw Object.assign(new Error('PILOT_WRITE_FAILED'), { status: 500, code: 'FIRESTORE_WRITE_FAILED' });
    })
  });
  assert.equal(errRes.ok, false);
  assert.equal(errRes.error, 'FIRESTORE_WRITE_FAILED');

  // 6. Verify pilot5.js no longer writes fake sessionStorage sample requests, and prompt4.js / FirestoreCatalog.js wire listMyPilotRequests
  const pilot5Src = readText('assets', 'pilot5.js');
  assert.doesNotMatch(pilot5Src, /sessionStorage\?\.setItem\(PILOT_SAMPLE_REQUESTS_KEY/);
  const p4Src = readText('assets', 'prompt4.js');
  assert.match(p4Src, /opsCli\.listMyPilotRequests\(\)/);
  const fsSrc = readText('src', 'FirestoreCatalog.js');
  assert.match(fsSrc, /async listMyPilotRequests\(/);
});

test('v6.8.33 [#15 #ci]: #form has novalidate, #ci/#co have no required attr, jobFrom() prioritizes stayDatePicker.getRange() & shows inline Vietnamese error', async () => {
  const html = readText('index.html');
  assert.match(html, /<form id="form"[^>]*\bnovalidate\b/i, '#form must declare novalidate');
  assert.doesNotMatch(html, /<input id="ci"[^>]*\brequired\b/i, '#ci fallback input must not have required');
  assert.doesNotMatch(html, /<input id="co"[^>]*\brequired\b/i, '#co fallback input must not have required');
  assert.match(html, /id="tt-stay-drp-err"/, 'Inline Vietnamese date error slot must exist beside date picker');

  const p4 = readText('assets', 'prompt4.js');
  assert.doesNotMatch(p4, /fromInputAttrs:\{id:'ci',required:'required'\}/);
  assert.doesNotMatch(p4, /toInputAttrs:\{id:'co',required:'required'\}/);
  assert.match(p4, /stayDatePicker&&typeof stayDatePicker\.getRange==='function'\?stayDatePicker\.getRange\(\):null/);
  assert.match(p4, /setStayDateInlineError\(msg\)/);
  assert.match(p4, /Vui lòng chọn ngày nhận và trả phòng trước khi tính giá\./);

  // Verify live DateRangePicker strips `required` even if passed and returns range cleanly
  const { mountDateRangePicker } = await importEsm('src', 'utils', 'DateRangePicker.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/#stay' });
  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const drp = mountDateRangePicker(host, {
      doc: win.document,
      fromDate: '2026-12-24',
      toDate: '2026-12-26',
      fromInputAttrs: { id: 'ci' },
      toInputAttrs: { id: 'co' }
    });
    assert.equal(drp.fromInput.hasAttribute('required'), false);
    assert.equal(drp.toInput.hasAttribute('required'), false);
    assert.deepEqual(drp.getRange(), { fromDate: '2026-12-24', toDate: '2026-12-26', nights: 2 });
    drp.destroy();
  } finally {
    try { win.close(); } catch (_) {}
  }
});

test('v6.8.33 [#11]: 0 occurrences of www.timestravel.vn in owned CTV portal files & Zero-Wipe on-read sanitize of portal_public/design', async () => {
  const ownedToCheck = [
    'index.html',
    'assets/prompt4.js',
    'assets/pilot5.js',
    'assets/prompt4.css',
    'src/FirestoreCatalog.js',
    'src/views/VisualEditor.js',
    'src/views/ve/MediaBlockModal.js'
  ];
  for (const rel of ownedToCheck) {
    const txt = readText(...rel.split('/'));
    assert.equal(/https?:\/\/www\.timestravel\.vn/i.test(txt), false, `Must not contain www.timestravel.vn in ${rel}`);
  }
  assert.match(readText('index.html'), /id="tt-cs-web"[^>]*href="https:\/\/timestravel\.vn"/);

  const fsMod = await importEsm('src', 'FirestoreCatalog.js');
  assert.equal(fsMod.DEFAULT_COMPANY_DIRECTORY.website, 'https://timestravel.vn');

  // sanitizeCompanyDirectory upgrades legacy www.timestravel.vn -> https://timestravel.vn
  const cleanDir = fsMod.sanitizeCompanyDirectory({ website: 'https://www.timestravel.vn', offices: [] });
  assert.equal(cleanDir.website, 'https://timestravel.vn');

  // sanitizeDesignOnRead cleans nested button/banner URLs without mutating or writing back to Firestore (Zero-Wipe)
  const rawDesign = {
    heroSlides: [{ title: 'Hero 1', imageUrl: 'https://lh3.googleusercontent.com/abc', ctaUrl: 'https://www.timestravel.vn/tour' }],
    homeBanners: [{ id: 'b1', actionUrl: 'http://www.timestravel.vn' }],
    zones: { footer_top: { blocks: [{ type: 'cta', buttons: [{ label: 'Web', value: 'https://www.timestravel.vn' }] }] } },
    hotelMedia: { h1: { orderedUrls: ['https://ctv.timestravel.vn/api/media-img?k=1'] } }
  };
  let writeCalls = 0;
  const mockClient = new fsMod.FirestoreCatalog({
    projectId: 'timestravelctv',
    fetcher: async (url, init = {}) => {
      if (init.method && init.method !== 'GET') writeCalls++;
      if (String(url).includes('type=public_bundle')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            design: rawDesign,
            deals: [],
            inventory: [],
            landtours: [],
            tickets: [],
            incentives: {},
            directory: { website: 'https://www.timestravel.vn', staff: fsMod.DEFAULT_COMPANY_DIRECTORY.staff, offices: fsMod.DEFAULT_COMPANY_DIRECTORY.offices }
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }
  });
  mockClient.edgeBase = 'https://ctv.timestravel.vn';
  const bundle = await mockClient.fetchPublicContent({ force: true });
  assert.equal(writeCalls, 0, 'On-read sanitize must be Zero-Wipe (0 writes to Firestore)');
  assert.equal(bundle.directory.website, 'https://timestravel.vn');
  assert.equal(bundle.design.heroSlides[0].ctaUrl, 'https://timestravel.vn/tour');
  assert.equal(bundle.design.homeBanners[0].actionUrl, 'https://timestravel.vn');
  assert.equal(bundle.design.zones.footer_top.blocks[0].buttons[0].value, 'https://timestravel.vn');
  assert.deepEqual(bundle.design.hotelMedia.h1.orderedUrls, ['https://ctv.timestravel.vn/api/media-img?k=1']);
});

test('v6.8.33 [#16 banner]: --tt-pilot-banner-h + safe-area-inset-top CSS & syncPilotBannerCssOffset prevent Pilot banner from covering bell', async () => {
  const css = readText('assets', 'prompt4.css');
  assert.match(css, /--tt-pilot-banner-h:\s*0px/);
  assert.match(css, /body\.tt-has-pilot-banner\s+\.mast[\s\S]{0,160}top:\s*calc\(var\(--tt-pilot-banner-h,\s*0px\)\s*\+\s*env\(safe-area-inset-top,\s*0px\)\)/);
  assert.match(css, /body\.tt-has-pilot-banner\s+\.tt-hdr-noti-pop[\s\S]{0,200}--tt-pilot-banner-h[\s\S]{0,80}safe-area-inset-top/);

  const pilot5 = await importEsm('assets', 'pilot5.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub' });
  try {
    const doc = win.document;
    const banner = doc.createElement('div');
    banner.id = 'tt-pilot-ctv-banner';
    banner.getBoundingClientRect = () => ({ height: 52 });
    doc.body.appendChild(banner);

    const h1 = pilot5.syncPilotBannerCssOffset(doc);
    assert.equal(h1, 52);
    assert.equal(doc.documentElement.style.getPropertyValue('--tt-pilot-banner-h'), '52px');
    assert.equal(doc.body.classList.contains('tt-has-pilot-banner'), true);

    banner.hidden = true;
    const h2 = pilot5.syncPilotBannerCssOffset(doc);
    assert.equal(h2, 0);
    assert.equal(doc.documentElement.style.getPropertyValue('--tt-pilot-banner-h'), '0px');
    assert.equal(doc.body.classList.contains('tt-has-pilot-banner'), false);
  } finally {
    try { win.close(); } catch (_) {}
  }
});

test('v6.8.33 Hygiene: Zero Emoji Unicode across all modified owned files', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}]/u;
  for (const rel of [
    'assets/prompt4.js',
    'assets/pilot5.js',
    'assets/prompt4.css',
    'index.html',
    'src/FirestoreCatalog.js',
    'src/views/VisualEditor.js',
    'src/views/ve/MediaBlockModal.js'
  ]) {
    const txt = readText(...rel.split('/'));
    assert.equal(strictEmojiRe.test(txt), false, `Zero-Emoji violation in ${rel}`);
  }
});
