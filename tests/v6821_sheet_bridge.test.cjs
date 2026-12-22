'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6821-bridge') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-21T12:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6821-token', expires_in: 3600 }), { status: 200 });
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
      const [rawRel] = relWithQ.split('?');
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
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

function createGasSandbox({ workbookId = '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0', sheets = {}, activeSheetName = 'THÔNG TIN' } = {}) {
  const propsStore = new Map([
    ['TT_EDGE_BRIDGE_URL', 'https://ctv.timestravel.vn/api/ops-sheet-bridge'],
    ['TT_BRIDGE_HMAC_SECRET', 'super-secret-hmac-key-minimum-32-bytes-long']
  ]);
  const fetchCalls = [];
  const accessedTabs = [];
  const createdTriggers = [];

  const makeSheet = (name, grid) => ({
    getName: () => name,
    getLastRow: () => grid.length,
    getRange: (row, col, numRows, numCols) => {
      accessedTabs.push({ name, row, col, numRows, numCols });
      return {
        getDisplayValues: () => {
          const out = [];
          for (let r = 0; r < numRows; r++) {
            const src = grid[row - 1 + r] || [];
            const line = [];
            for (let c = 0; c < numCols; c++) {
              line.push(src[col - 1 + c] ?? '');
            }
            out.push(line);
          }
          return out;
        }
      };
    }
  });

  const sheetObjs = {};
  for (const [k, grid] of Object.entries(sheets)) {
    sheetObjs[k] = makeSheet(k, grid);
  }

  const ss = {
    getId: () => workbookId,
    getSheetByName: (name) => {
      accessedTabs.push({ lookup: name });
      return sheetObjs[name] || null;
    }
  };

  const sandbox = {
    propsStore,
    fetchCalls,
    accessedTabs,
    createdTriggers,
    Logger: { log: () => {} },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock: () => {}
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (propsStore.has(k) ? propsStore.get(k) : null),
        setProperty: (k, v) => propsStore.set(k, String(v))
      })
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (_alg, str) => Array.from(crypto.createHash('sha256').update(String(str), 'utf8').digest()),
      computeHmacSha256Signature: (msg, key) => Array.from(crypto.createHmac('sha256', String(key)).update(String(msg), 'utf8').digest()),
      newBlob: (str) => ({ getBytes: () => Array.from(Buffer.from(String(str), 'utf8')) }),
      getUuid: () => `uuid-${fetchCalls.length + 1}-${Date.now()}`
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchCalls.push({ url, opts, body: JSON.parse(opts.payload) });
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true })
        };
      }
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      getActiveSheet: () => sheetObjs[activeSheetName] || { getName: () => activeSheetName }
    },
    ScriptApp: {
      getProjectTriggers: () => [],
      deleteTrigger: () => {},
      newTrigger: (fnName) => {
        const rec = { fnName, kind: '', minutes: null };
        const builder = {
          forSpreadsheet: () => builder,
          onEdit: () => { rec.kind = 'onEdit'; return builder; },
          onChange: () => { rec.kind = 'onChange'; return builder; },
          timeBased: () => { rec.kind = 'timeBased'; return builder; },
          everyMinutes: (m) => { rec.minutes = m; return builder; },
          create: () => { createdTriggers.push(rec); return rec; }
        };
        return builder;
      }
    }
  };

  const gasSrc = read('_work/RC6/SOURCE-PRIVATE/gas/OpsEdgeSheetBridge.gs');
  vm.createContext(sandbox);
  new vm.Script(gasSrc, { filename: 'OpsEdgeSheetBridge.gs' }).runInContext(sandbox);
  return sandbox;
}

test('v6.8.21 [TC01] GAS OpsEdgeSheetBridge.gs: vm.Script syntax, WB1 Formula Delta SHA-256 (0 HTTP when unchanged), no getActiveSheet filter, hard-lock THÔNG TIN & Col F', () => {
  const gasSrc = read('_work/RC6/SOURCE-PRIVATE/gas/OpsEdgeSheetBridge.gs');
  new vm.Script(gasSrc, { filename: 'OpsEdgeSheetBridge.gs' });
  assert.ok(gasSrc.includes('7d4eb14915a5a1eb9c1d5cb932ca838c5b98a93ab17d8f73ac3c3cf560c7921a'));
  assert.ok(gasSrc.includes('computeHmacSha256Signature'));

  const staffGrid = [
    ['Title'],
    ['Sub'],
    ['MÃ NV', 'HỌ TÊN', 'VĂN PHÒNG', 'CHỨC VỤ', 'EMAIL CÔNG TY', 'EMAIL HỖ TRỢ', 'LINK', 'VAI TRÒ', 'I', 'J', 'K', 'L', 'M', 'TRẠNG THÁI'],
    ['NV001', 'Nguyễn Văn A', 'VPĐN', 'Sales', 'a@timestravel.vn', 'sup@tt.vn', '', 'sales', '', '', '', '', '', 'ĐANG LÀM'],
    ['NV002', 'Trần Thị B', 'VPHN', 'Sales', 'b@timestravel.vn', 'sup@tt.vn', '', 'sales', '', '', '', '', '', 'ĐANG LÀM']
  ];
  const sb = createGasSandbox({
    workbookId: '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0',
    sheets: {
      'NHÂN SỰ & PHÂN QUYỀN': staffGrid,
      'THÔNG TIN': [['PII', 'CCCD 0123456789']],
      'Cách tính hoa hồng': [['A', 'B', 'C', 'D', 'E', 'SECRET_COL_F_COMMISSION']]
    },
    activeSheetName: 'THÔNG TIN' // Even when active sheet is PII tab, onBridgeChange MUST still check NHÂN SỰ & PHÂN QUYỀN!
  });

  // 1. setupBridgeTriggers installs version-stamped Edit + Change + 15-min Formula Delta Check (SwarmPro Rule #9)
  const trigRes = sb.setupBridgeTriggers();
  assert.equal(trigRes.ok, true);
  assert.match(String(trigRes.version || ''), /^v\d+\.\d+\.\d+$/);
  const verSuffix = String(trigRes.version).replace(/\./g, '_');
  assert.deepEqual(Array.from(trigRes.installed), [`onBridgeEdit_${verSuffix}`, `onBridgeChange_${verSuffix}`, `onBridgeFormulaDeltaCheck_${verSuffix}`]);
  assert.ok(sb.createdTriggers.some((t) => t.fnName === `onBridgeFormulaDeltaCheck_${verSuffix}` && t.kind === 'timeBased' && t.minutes >= 15 && t.minutes <= 30));

  // 2. onBridgeChange with EDIT / INSERT_ROW / OTHER works even when active sheet is 'THÔNG TIN'
  const ch1 = sb.onBridgeChange({ changeType: 'INSERT_ROW' });
  assert.equal(ch1.status, 200);
  assert.equal(ch1.skipped, false);
  assert.equal(sb.fetchCalls.length, 1);
  assert.ok(sb.propsStore.get('TT_BRIDGE_LAST_STAFF_SHA256'), 'Must persist TT_BRIDGE_LAST_STAFF_SHA256');
  assert.equal(sb.accessedTabs.some((x) => x.name === 'THÔNG TIN' || x.name === 'Cách tính hoa hồng'), false, 'Must NEVER read PII or Col F tabs');

  // 3. onBridgeFormulaDeltaCheck with UNCHANGED data -> 0 HTTP calls!
  const d1 = sb.onBridgeFormulaDeltaCheck();
  assert.equal(d1.skipped, true);
  assert.equal(d1.body.reason, 'UNCHANGED_STAFF_SHA256');
  assert.equal(sb.fetchCalls.length, 1, 'Unchanged SHA-256 MUST make 0 HTTP calls');

  // 4. Formula / IMPORTRANGE updates a cell -> onBridgeFormulaDeltaCheck detects new SHA-256 and pushes!
  staffGrid[4][1] = 'Trần Thị B (IMPORTRANGE Updated)';
  const d2 = sb.onBridgeFormulaDeltaCheck();
  assert.equal(d2.skipped, false);
  assert.equal(sb.fetchCalls.length, 2);
  assert.equal(sb.fetchCalls[1].body.meta.triggerSource, 'formula_delta_check');

  // 5. Manual syncStaffRosterNow always forces push
  const man = sb.syncStaffRosterNow();
  assert.equal(man.skipped, false);
  assert.equal(sb.fetchCalls.length, 3);
  assert.equal(sb.fetchCalls[2].body.meta.triggerSource, 'manual_sync_now');

  // 6. Calling syncStaffRosterStaging on forbidden tabs throws immediately
  assert.throws(() => sb.syncStaffRosterStaging('THÔNG TIN'), /FORBIDDEN_STAFF_TAB_BLOCKED/);
  assert.throws(() => sb.syncStaffRosterStaging('Cách tính hoa hồng'), /FORBIDDEN_STAFF_TAB_BLOCKED/);
});

test('v6.8.21 [TC02] GAS WB3 detectCommit2027Category_ returns unclassified (0 fake commit) & supports 4 independent fund groups', () => {
  const sb = createGasSandbox({
    workbookId: '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ',
    sheets: {
      'Tổng hợp': [
        ['Title'], ['Sub'], ['Info'],
        ['Mã SP', 'Tên KS', 'Mã NCC', 'Commit', 'Đã bán', 'Còn lại', '%', 'HĐ 2027', 'Nguồn', 'Ghi chú', 'Đơn vị'],
        ['SP01', 'Hotel Ambiguous', 'KS0001', '100', '10', '90', '10%', 'Đã ký', 'Sheet', '', 'Đêm'],
        ['SP02', 'Hotel Commit', 'KS0002', '200', '50', '150', '25%', 'HĐ Commit 2027', '', '', 'Đêm'],
        ['SP03', 'Hotel Voucher', 'KS0003', '50', '10', '40', '20%', '', '', 'Gói Voucher', 'Voucher'],
        ['SP04', 'Hotel Top Acc', 'KS0004', '', '45', '', '', 'Top Account', '', '', 'Đêm'],
        ['SP05', 'Hotel Quy Om', 'KS0005', '30', '5', '25', '', '', '', 'Quỹ Ôm Lock', 'Đêm']
      ]
    },
    activeSheetName: 'Tổng hợp'
  });

  assert.equal(sb.detectCommit2027Category_(100, '', 'Đã ký', '', 'Đêm'), 'unclassified', 'Ambiguous row must return unclassified, NEVER fake commit');
  assert.equal(sb.detectCommit2027Category_(100, 'Hợp đồng Commit', '', '', 'Đêm'), 'commit');
  assert.equal(sb.detectCommit2027Category_(50, 'Gói voucher', '', '', 'Voucher'), 'voucher');
  assert.equal(sb.detectCommit2027Category_(null, 'Top Account', '', '', 'Đêm'), 'top_account');
  assert.equal(sb.detectCommit2027Category_(30, 'Quỹ Ôm', '', '', 'Đêm'), 'quy_om');

  const res = sb.syncSupplierFunds('Tổng hợp');
  assert.equal(res.status, 200);
  const rows = sb.fetchCalls[0].body.rows;
  assert.equal(rows.length, 5);
  assert.equal(rows[0].category, 'unclassified');
  assert.equal(rows[0].fundGroup, 'unclassified');
  assert.deepEqual(Array.from(rows[0].fundGroups), []);
  assert.equal(rows[1].category, 'commit');
  assert.deepEqual(Array.from(rows[1].fundGroups), ['commit']);
  assert.equal(rows[2].category, 'voucher');
  assert.deepEqual(Array.from(rows[2].fundGroups), ['voucher']);
  assert.equal(rows[3].category, 'top_account');
  assert.equal(rows[3].commitAmount, null, 'Top Account commitAmount must remain null');
  assert.equal(rows[4].category, 'quy_om');
  assert.deepEqual(Array.from(rows[4].fundGroups), ['quy_om']);
});

test('v6.8.21 [TC03] Edge ops-sheet-bridge.js staff_roster_staging: 1000 cap Fail-Closed 413, PII/Col F 403 block, strict NV\\d{3,} reporting & Zero-Wipe', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');

  const { pem, pubJwk } = makeRsa('kid-v6821-staff');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const secret = 'test-zero-trust-bridge-secret-32bytes-minimum-key';
  const wb1Id = '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TT_BRIDGE_HMAC_SECRET: secret,
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ staff_roster_staging: [wb1Id] })
  };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });

  let nonceSeq = 1;
  const postBridge = async (payload) => {
    const ts = Math.floor(Date.now() / 1000);
    const nonce = `v6821_nonce_${Date.now()}_${nonceSeq++}`;
    const rawBody = JSON.stringify(payload);
    const bodyHash = await edgeAuth.sha256HexEdge(rawBody);
    const canonical = bridgeMod.buildBridgeCanonicalString({
      timestamp: ts, nonce, domain: 'staff_roster_staging', workbookId: wb1Id, bodySha256: bodyHash
    });
    const sig = await edgeAuth.hmacSha256HexEdge(canonical, secret);
    return bridgeMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TT-Timestamp': String(ts),
          'X-TT-Nonce': nonce,
          'X-TT-Domain': 'staff_roster_staging',
          'X-TT-Workbook-Id': wb1Id,
          'X-TT-Signature': sig
        },
        body: rawBody
      }),
      env,
      fetcher: plat.fetcher
    });
  };

  // 1. Block PII tab "THÔNG TIN" -> 403
  const piiTabRes = await postBridge({
    domain: 'staff_roster_staging',
    workbookId: wb1Id,
    meta: { sheetName: 'THÔNG TIN' },
    rows: [{ staffId: 'NV001', fullName: 'A', email: 'a@timestravel.vn' }]
  });
  assert.equal(piiTabRes.status, 403);
  assert.equal((await piiTabRes.json()).error, 'FORBIDDEN_STAFF_PII_OR_COMMISSION_PAYLOAD');

  // 2. Block Col F commission fields -> 403
  const colFRes = await postBridge({
    domain: 'staff_roster_staging',
    workbookId: wb1Id,
    rows: [{ staffId: 'NV001', fullName: 'A', email: 'a@timestravel.vn', commissionRuleColF: '15%' }]
  });
  assert.equal(colFRes.status, 403);
  assert.equal((await colFRes.json()).error, 'FORBIDDEN_STAFF_PII_OR_COMMISSION_PAYLOAD');

  const cachTinhRes = await postBridge({
    domain: 'staff_roster_staging',
    workbookId: wb1Id,
    rows: [{ staffId: 'NV001', fullName: 'A', email: 'a@timestravel.vn', cachTinhHoaHong: 'bac thang' }]
  });
  assert.equal(cachTinhRes.status, 403);

  // 3. Over 1000 rows -> Fail-Closed HTTP 413 STAFF_ROSTER_TOO_LARGE (no silent slicing!)
  const rows1001 = Array.from({ length: 1001 }, (_, i) => ({
    staffId: `NV${String(i + 1).padStart(4, '0')}`,
    fullName: `Staff ${i + 1}`,
    email: `s${i + 1}@t.vn`
  }));
  const overRes = await postBridge({
    domain: 'staff_roster_staging',
    workbookId: wb1Id,
    rows: rows1001
  });
  assert.equal(overRes.status, 413);
  const overJson = await overRes.json();
  assert.equal(overJson.error, 'STAFF_ROSTER_TOO_LARGE');
  assert.equal(overJson.maxRows, 1000);

  // 4. Valid batch with 500 rows (> old 400 cap, <= 1000) succeeds without truncation!
  const rows500 = Array.from({ length: 500 }, (_, i) => ({
    rowNumber: i + 4,
    staffId: `NV${String(i + 1).padStart(3, '0')}`,
    fullName: `NV ${i + 1}`,
    email: `nv${i + 1}@timestravel.vn`,
    branchCode: 'VPĐN',
    role: 'sales',
    status: 'ĐANG LÀM'
  }));
  const ok500Res = await postBridge({
    domain: 'staff_roster_staging',
    workbookId: wb1Id,
    rows: rows500
  });
  assert.equal(ok500Res.status, 200);
  const ok500Json = await ok500Res.json();
  assert.equal(ok500Json.stagedCount, 500);
  assert.equal(ok500Json.strictRequireStaffId, true);
  assert.equal(plat.getDoc('ops_system_config/staff_roster_staging').rows.length, 500, 'Must NOT silently slice at 400');

  // 5. Reset cursor to 4 and test strictRequireStaffId anomaly reporting (missing, invalid, duplicate)
  plat.setDoc('ops_system_config/bridge_cursor_staff_roster_staging', { domain: 'staff_roster_staging', previousRowCount: 3 });
  const mixedRes = await postBridge({
    domain: 'staff_roster_staging',
    workbookId: wb1Id,
    rows: [
      { rowNumber: 4, staffId: 'NV001', fullName: 'Good 1', email: 'g1@timestravel.vn' },
      { rowNumber: 5, staffId: 'NV1000', fullName: 'Good 2', email: 'g2@timestravel.vn' },
      { rowNumber: 6, staffId: '', fullName: 'Missing ID', email: 'm@timestravel.vn' },
      { rowNumber: 7, staffId: 'NV12', fullName: 'Bad Short ID', email: 'b@timestravel.vn' },
      { rowNumber: 8, staffId: 'NV009', fullName: 'Dup A', email: 'd1@timestravel.vn' },
      { rowNumber: 9, staffId: 'NV009', fullName: 'Dup B', email: 'd2@timestravel.vn' }
    ]
  });
  assert.equal(mixedRes.status, 200);
  const mixedJson = await mixedRes.json();
  assert.equal(mixedJson.strictRequireStaffId, true);
  assert.equal(mixedJson.validStaffIdCount, 2);
  assert.equal(mixedJson.missingStaffIdRows.length, 1);
  assert.equal(mixedJson.missingStaffIdRows[0].rowNumber, 6);
  assert.equal(mixedJson.invalidStaffIdRows.length, 1);
  assert.equal(mixedJson.invalidStaffIdRows[0].rowNumber, 7);
  assert.equal(mixedJson.duplicateStaffIdRows.length, 2);
  assert.deepEqual(mixedJson.duplicateStaffIdRows.map((x) => x.rowNumber), [8, 9]);

  // 6. Zero-Wipe: empty or all-invalid payload preserves last good snapshot with 409!
  const beforeWipeDoc = plat.getDoc('ops_system_config/staff_roster_staging');
  const emptyWipeRes = await postBridge({
    domain: 'staff_roster_staging',
    workbookId: wb1Id,
    rows: []
  });
  assert.equal(emptyWipeRes.status, 409);
  assert.equal((await emptyWipeRes.json()).error, 'ABORT_SUSPECTED_WIPE');
  assert.deepEqual(plat.getDoc('ops_system_config/staff_roster_staging'), beforeWipeDoc, 'Zero-Wipe must preserve last good staging snapshot');
});

test('v6.8.21 [TC04] Edge ops-sheet-bridge.js supplier_funds / commitSnapshot: accepts unclassified & 4 independent fund groups with 0 fake labels', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');

  const { pem, pubJwk } = makeRsa('kid-v6821-funds');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const secret = 'test-zero-trust-bridge-secret-32bytes-minimum-key';
  const wb3Id = '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TT_BRIDGE_HMAC_SECRET: secret,
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ supplier_funds: [wb3Id] })
  };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('ops_suppliers/KS0001', { supplierCode: 'KS0001', name: 'KS Unclassified', fundGroups: [] });
  plat.setDoc('ops_suppliers/KS0002', { supplierCode: 'KS0002', name: 'KS Commit Quy Om', fundGroups: ['quy_om'], hasQuyOm: true });
  plat.setDoc('ops_suppliers/NCC-000070', { supplierCode: 'NCC-000070', name: 'Legacy NCC Top Account', fundGroups: [] });
  plat.setDoc('ops_suppliers/KS0004', { supplierCode: 'KS0004', name: 'KS Voucher', fundGroups: [] });

  const ts = Math.floor(Date.now() / 1000);
  const nonce = `v6821_wb3_${Date.now()}`;
  const payload = {
    domain: 'supplier_funds',
    workbookId: wb3Id,
    rows: [
      { productCode: 'SP01', supplierCode: 'KS0001', hotelName: 'KS Unclassified', category: 'unclassified', fundGroups: [], unit: 'Đêm', commitAmount: 100, soldAmount: 10, remainingAmount: 90 },
      { productCode: 'SP02', supplierCode: 'KS0002', hotelName: 'KS Commit Quy Om', category: 'commit', fundGroups: ['commit'], unit: 'Đêm', commitAmount: 200, soldAmount: 50, remainingAmount: 150 },
      { productCode: 'SP03', supplierCode: 'NCC-000070', hotelName: 'Legacy NCC Top Account', category: 'top_account', fundGroups: ['top_account'], unit: 'Đêm', commitAmount: null, soldAmount: 30, remainingAmount: null },
      { productCode: 'SP04', supplierCode: 'KS0004', hotelName: 'KS Voucher', category: 'voucher', fundGroups: ['voucher'], unit: 'Voucher', commitAmount: 40, soldAmount: 5, remainingAmount: 35 }
    ],
    meta: {
      commitSnapshot: {
        sourceSheetId: wb3Id,
        summaryRows: [
          { productCode: 'SP01', supplierCode: 'KS0001', hotelName: 'KS Unclassified', category: 'unclassified', fundGroups: [], unit: 'Đêm', commitAmount: 100, soldAmount: 10, remainingAmount: 90 },
          { productCode: 'SP02', supplierCode: 'KS0002', hotelName: 'KS Commit Quy Om', category: 'commit', fundGroups: ['commit'], unit: 'Đêm', commitAmount: 200, soldAmount: 50, remainingAmount: 150 },
          { productCode: 'SP03', supplierCode: 'NCC-000070', hotelName: 'Legacy NCC Top Account', category: 'top_account', fundGroups: ['top_account'], unit: 'Đêm', commitAmount: null, soldAmount: 30, remainingAmount: null },
          { productCode: 'SP04', supplierCode: 'KS0004', hotelName: 'KS Voucher', category: 'voucher', fundGroups: ['voucher'], unit: 'Voucher', commitAmount: 40, soldAmount: 5, remainingAmount: 35 }
        ],
        monthlyRows: [],
        milestones: []
      }
    }
  };
  const rawBody = JSON.stringify(payload);
  const bodyHash = await edgeAuth.sha256HexEdge(rawBody);
  const canonical = bridgeMod.buildBridgeCanonicalString({
    timestamp: ts, nonce, domain: 'supplier_funds', workbookId: wb3Id, bodySha256: bodyHash
  });
  const sig = await edgeAuth.hmacSha256HexEdge(canonical, secret);

  const res = await bridgeMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TT-Timestamp': String(ts),
        'X-TT-Nonce': nonce,
        'X-TT-Domain': 'supplier_funds',
        'X-TT-Workbook-Id': wb3Id,
        'X-TT-Signature': sig
      },
      body: rawBody
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.unclassifiedCount, 1);

  const snap = plat.getDoc('ops_system_config/commit_2027_snapshot');
  assert.equal(snap.summaryRows[0].category, 'unclassified');
  assert.deepEqual(snap.summaryRows[0].fundGroups, []);

  // KS0001 (unclassified) MUST NOT be fake-labeled Commit/Voucher/Top Account!
  const ks1 = plat.getDoc('ops_suppliers/KS0001');
  assert.deepEqual(ks1.fundGroups, []);
  assert.equal(ks1.hasCommit, false);
  assert.equal(ks1.hasVoucher, false);
  assert.equal(ks1.hasTopAccount, false);
  assert.equal(ks1.hasCommitVoucher, false);
  assert.equal(ks1.unclassifiedFundPending, true);

  // KS0002 preserves existing quy_om AND adds commit independently
  const ks2 = plat.getDoc('ops_suppliers/KS0002');
  assert.deepEqual(ks2.fundGroups, ['commit', 'quy_om']);
  assert.equal(ks2.hasCommit, true);
  assert.equal(ks2.hasQuyOm, true);
  assert.equal(ks2.hasCommitVoucher, true);

  // Legacy NCC-000070 gets top_account cleanly
  const ncc70 = plat.getDoc('ops_suppliers/NCC-000070');
  assert.deepEqual(ncc70.fundGroups, ['top_account']);
  assert.equal(ncc70.hasTopAccount, true);
  assert.equal(ncc70.hasCommit, false);

  // KS0004 gets voucher independently
  const ks4 = plat.getDoc('ops_suppliers/KS0004');
  assert.deepEqual(ks4.fundGroups, ['voucher']);
  assert.equal(ks4.hasVoucher, true);
  assert.equal(ks4.hasCommit, false);
});

test('v6.8.21 [TC05] Edge ops-sheet-bridge.js generic supplier_funds: 4 independent groups + unclassified + legacy commit_voucher preservation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');

  const { pem, pubJwk } = makeRsa('kid-v6821-funds-gen');
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const secret = 'test-zero-trust-bridge-secret-32bytes-minimum-key';
  const wbGenId = 'WB_GENERIC_FUNDS_001';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TT_BRIDGE_HMAC_SECRET: secret,
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ supplier_funds: [wbGenId] })
  };
  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('ops_suppliers/KS1001', { supplierCode: 'KS1001', name: 'Multi Group' });
  plat.setDoc('ops_suppliers/KS1002', { supplierCode: 'KS1002', name: 'Ambiguous Row' });
  plat.setDoc('ops_suppliers/KS1003', { supplierCode: 'KS1003', name: 'Legacy Alias Row' });

  const ts = Math.floor(Date.now() / 1000);
  const nonce = `v6821_gen_${Date.now()}`;
  const payload = {
    domain: 'supplier_funds',
    workbookId: wbGenId,
    rows: [
      { supplierCode: 'KS1001', fundGroups: ['commit', 'top_account', 'quy_om'] },
      { supplierCode: 'KS1002', category: 'unclassified', fundGroup: 'unclassified' },
      { supplierCode: 'KS1003', fundGroup: 'commit_voucher', hasCommitVoucher: true }
    ]
  };
  const rawBody = JSON.stringify(payload);
  const bodyHash = await edgeAuth.sha256HexEdge(rawBody);
  const canonical = bridgeMod.buildBridgeCanonicalString({
    timestamp: ts, nonce, domain: 'supplier_funds', workbookId: wbGenId, bodySha256: bodyHash
  });
  const sig = await edgeAuth.hmacSha256HexEdge(canonical, secret);

  const res = await bridgeMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TT-Timestamp': String(ts),
        'X-TT-Nonce': nonce,
        'X-TT-Domain': 'supplier_funds',
        'X-TT-Workbook-Id': wbGenId,
        'X-TT-Signature': sig
      },
      body: rawBody
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);

  const s1 = plat.getDoc('ops_suppliers/KS1001');
  assert.deepEqual(s1.fundGroups, ['commit', 'top_account', 'quy_om']);
  assert.equal(s1.hasCommit, true);
  assert.equal(s1.hasTopAccount, true);
  assert.equal(s1.hasQuyOm, true);
  assert.equal(s1.hasVoucher, false);

  const s2 = plat.getDoc('ops_suppliers/KS1002');
  assert.deepEqual(s2.fundGroups, []);
  assert.equal(s2.hasCommit, false);
  assert.equal(s2.hasCommitVoucher, false);
  assert.equal(s2.unclassifiedFundPending, true);

  const s3 = plat.getDoc('ops_suppliers/KS1003');
  assert.deepEqual(s3.fundGroups, []);
  assert.equal(s3.hasCommit, false);
  assert.equal(s3.hasVoucher, false);
  assert.equal(s3.hasTopAccount, false);
  assert.equal(s3.hasCommitVoucher, true);
  assert.equal(s3.legacyCommitVoucherPending, true);
});
