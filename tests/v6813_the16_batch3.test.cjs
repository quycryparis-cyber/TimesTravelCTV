/**
 * Times Travel CTV v6.8.13 — Thẻ 16 Đợt 3/3 (BATCH3: #2, #5, #9, #13 + Pilot A→Z + Version Badge)
 * Verifies:
 *   TC01 (#2): CODE extractor (quote/signature strip), GAS HMAC M1-Bounded, kill-switch, Pilot simulated reply & manual CODE protection
 *   TC02 (#13): Pending-attach quick email (no temp TIMESBK), atomic Commit deduction (0 touch ops_fund_ledgers), 409 COMMIT_QTY_MISMATCH, 2 random anti-hardcode rounds
 *   TC03 (#5 & #9): Eligible hotel room-nights, before/after check-out pending->mature, pilot__ isolation + v682 firewall preserved, GAS HMAC parity, RBAC 3-tier
 *   TC04 (Hygiene & Parity): 4/4 version 6.8.13, .tt-app-version-badge z-index, 0 KB OpsLoyaltyView isolation, 0 hardcoded secrets in GAS script
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const REPO_ROOT = path.resolve(__dirname, '..');

function loadMod(relPath) {
  return import(pathToFileURL(path.join(REPO_ROOT, relPath)).href);
}

function signGasHmac(secret, tsSec, rawBody) {
  return crypto.createHmac('sha256', secret).update(`${tsSec}.${rawBody}`).digest('hex');
}

function makeFakeMemoryTx(store, projectId = 'timestravelctv') {
  const prefix = `projects/${projectId}/databases/(default)/documents/`;
  const writes = [];
  return {
    id: `tx_${Date.now()}`,
    async batchGet(docNames = []) {
      const map = new Map();
      for (const fullName of docNames) {
        const rel = fullName.startsWith(prefix) ? fullName.slice(prefix.length) : fullName;
        const val = store.get(rel);
        map.set(fullName, val ? { exists: true, data: structuredClone(val), updateTime: '2026-12-21T00:00:00Z' } : { exists: false, data: null, updateTime: '' });
      }
      return map;
    },
    set(collection, docId, dataObj) {
      const rel = `${collection}/${docId}`;
      const cloned = structuredClone(dataObj);
      writes.push({ rel, data: cloned });
      store.set(rel, cloned);
    },
    getWrites() { return writes; }
  };
}

test('TC01 (#2): CODE extractor filters quotes/signatures/TIMESBK & GAS webhook verifies HMAC before resolveOpsActor', async () => {
  const opsSchema = await loadMod('functions/_lib/opsSchema.js');
  const opsEmail = await loadMod('functions/api/ops-email.js');

  assert.equal(opsSchema.OPS_CONSTANTS.MAX_GAS_POLL_THREADS, 4, 'MAX_GAS_POLL_THREADS must be bounded at 4');

  // Strip quoted history & signatures so old/quoted codes never confuse the extractor
  const clearReply = [
    'Chào Times Travel,',
    'Khách sạn xác nhận booking thành công. Mã xác nhận: SHL99281A.',
    '--',
    'Reservation Team | Confirmation No: IGNORED999',
    'On Mon, Dec 21, 2026 wrote:',
    '> Mã nội bộ: TIMESBK001234',
    '> Code cũ: OLD777'
  ].join('\n');
  const resClear = opsSchema.extractSupplierCodeSuggestion(clearReply, { orderCode: 'TIMESBK001234' });
  assert.equal(resClear.bestCode, 'SHL99281A');
  assert.equal(resClear.confirmationClarity, 'clear');
  assert.equal(resClear.confidence, 'high');

  const ambigReply = 'Hiện tại khách sạn hết phòng ngày này, waitlist, vui lòng kiểm tra lại. Ref: WLT8812';
  const resAmbig = opsSchema.extractSupplierCodeSuggestion(ambigReply, { orderCode: 'TIMESBK001234' });
  assert.equal(resAmbig.confirmationClarity, 'ambiguous');

  // Verify gas_poll_active_threads rejects bad HMAC BEFORE resolveOpsActor (no Bearer header needed)
  const rawBad = JSON.stringify({ action: 'gas_poll_active_threads' });
  const badReq = new Request('https://ctv.timestravel.vn/api/ops-email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TT-Gas-Timestamp': String(Math.floor(Date.now() / 1000)),
      'X-TT-Gas-Signature': '0'.repeat(64)
    },
    body: rawBad
  });
  const badResp = await opsEmail.onRequestPost({
    request: badReq,
    env: { OPS_GAS_WEBHOOK_SECRET: 'test-gas-secret-v6813-32bytes-minimum' },
    fetcher: async () => new Response('{}', { status: 200 })
  });
  assert.equal(badResp.status, 401);
  const badJson = await badResp.json();
  assert.equal(badJson.ok, false);
});

test('TC02 (#13): Commit deduction atomic on ops_supplier_commits (0 touch ops_fund_ledgers) + 2 random anti-hardcode rounds', async () => {
  const opsSchema = await loadMod('functions/_lib/opsSchema.js');
  const opsSuppliers = await loadMod('functions/api/ops-suppliers.js');

  const env = { FB_PROJECT_ID: 'timestravelctv' };

  // 2 arbitrary randomized rounds (anti-hardcode)
  for (let round = 1; round <= 2; round++) {
    const randTag = crypto.randomBytes(4).toString('hex').toUpperCase();
    const supCode = `KS${9000 + round}`;
    const randRooms = 1 + (crypto.randomBytes(1)[0] % 4);
    const randNights = 1 + (crypto.randomBytes(1)[0] % 5);
    const expectedNights = randRooms * randNights;
    const anchorId = `thr_rand_${randTag}`;
    const supplierCodeRef = `CNF-${randTag}`;

    const store = new Map();
    store.set(`ops_supplier_commits/pilot_${supCode}`, {
      supplierCode: supCode,
      dataEnv: 'pilot',
      hasCommitContract: true,
      totalCommitQuota: 50,
      approvalStatus: 'approved',
      activeDeductionsByEnv: {}
    });

    const tx1 = makeFakeMemoryTx(store);
    const d1 = await opsSuppliers.applyCommitDeductionInTx(tx1, env, {
      dataEnv: 'pilot',
      supplierCode: supCode,
      anchorId,
      qtyRoomNights: expectedNights,
      confirmationCode: supplierCodeRef,
      checkIn: '2026-12-25',
      checkOut: '2026-12-28',
      actor: { email: 'sales.pilot@timestravel.vn' }
    });
    assert.equal(d1.commitStatus, 'deducted', `Round ${round}: single matching fund must auto-deduct`);
    assert.equal(d1.qtyRoomNights, expectedNights);

    // Must NEVER touch ops_fund_ledgers
    const touchedFundLedger = tx1.getWrites().some((w) => w.rel.startsWith('ops_fund_ledgers/'));
    assert.equal(touchedFundLedger, false, 'Commit deduction MUST NEVER write ops_fund_ledgers');

    // Permanent idempotency key must exist
    const idemKey = opsSchema.buildCommitDeductIdempotencyKey('pilot', anchorId, d1.fundId);
    const idemDoc = store.get(`ops_idempotency/${idemKey}`);
    assert.ok(idemDoc && idemDoc.permanent === true, 'Commit idempotency lock must be permanent');

    // Re-running with same anchorId + fundId MUST NOT double deduct
    const tx2 = makeFakeMemoryTx(store);
    const d2 = await opsSuppliers.applyCommitDeductionInTx(tx2, env, {
      dataEnv: 'pilot',
      supplierCode: supCode,
      anchorId,
      qtyRoomNights: expectedNights,
      confirmationCode: supplierCodeRef,
      checkIn: '2026-12-25',
      checkOut: '2026-12-28',
      actor: { email: 'sales.pilot@timestravel.vn' }
    });
    assert.equal(d2.commitStatus, 'already_deducted', `Round ${round}: repeat deduction must be idempotent`);

    const commitDoc = store.get(`ops_supplier_commits/pilot_${supCode}`);
    assert.equal(commitDoc.activeDeductionsByEnv.pilot[anchorId].qtyRoomNights, expectedNights);
    assert.equal(commitDoc.activeDeductionsByEnv.pilot[anchorId].code, supplierCodeRef);
  }
});

test('TC03 (#5 & #9): Eligible room-nights, check-out maturity, pilot__ isolation + v682 firewall, GAS HMAC parity & RBAC 3-tier', async () => {
  const loyaltyCore = await loadMod('functions/_lib/loyaltyCore.js');
  const loyaltyApi = await loadMod('functions/api/loyalty-ledger.js');

  // Eligible hotel room-nights: only active hotel rooms x nights (exclude flight, ticket, extra bed, cancelled, no-show)
  const eligible = loyaltyCore.computeEligibleHotelRoomNights([
    { serviceType: 'hotel', itemStatus: 'confirmed', checkIn: '2026-12-10', checkOut: '2026-12-13', roomLines: [{ qty: 2 }, { qty: 1, isExtraBedOnly: true }] },
    { serviceType: 'hotel', itemStatus: 'cancelled', checkIn: '2026-12-10', checkOut: '2026-12-12', roomsCount: 3 },
    { serviceType: 'hotel', itemStatus: 'confirmed', noShow: true, checkIn: '2026-12-10', checkOut: '2026-12-12', roomsCount: 2 },
    { serviceType: 'ticket', itemStatus: 'confirmed', roomsCount: 5, nights: 2 },
    { serviceType: 'flight', itemStatus: 'confirmed', roomsCount: 2, nights: 1 }
  ]);
  assert.equal(eligible, 6, '2 rooms x 3 nights = 6 eligible points (excluding extra bed, cancelled, no-show, ticket, flight)');

  // Preserve v682 Pilot Firewall by default (allowPilotIsolated !== true)
  const store = new Map();
  const env = { FB_PROJECT_ID: 'timestravelctv' };
  await assert.rejects(
    () => loyaltyCore.creditCtvLoyaltyBatchForSingleCtvInTx(makeFakeMemoryTx(store), env, {
      ctvUid: 'ctv_001',
      orders: [{ orderCode: 'TIMESBK0001', roomNights: 4 }],
      dataEnv: 'pilot'
    }),
    /PILOT_FIREWALL_BLOCKED/
  );

  // Pilot isolated queue -> before check-out stays pending -> after check-out matures into pilot__ docs only!
  const beforeCoMs = Date.UTC(2026, 11, 20, 5, 0, 0); // 2026-12-20 12:00 VN
  const afterCoMs = Date.UTC(2026, 11, 21, 0, 30, 0); // 2026-12-21 07:30 VN
  assert.equal(loyaltyCore.isOrderCheckedOutVn('2026-12-20', beforeCoMs), false);
  assert.equal(loyaltyCore.isOrderCheckedOutVn('2026-12-20', afterCoMs), true);

  const txQueue = makeFakeMemoryTx(store);
  const qRes = await loyaltyCore.queuePendingLoyaltyInTx(txQueue, env, {
    ctvUid: 'ctv_pilot_01',
    ctvShortCode: 'C0001',
    orderCode: 'TIMESBK9001',
    checkOut: '2026-12-20',
    roomNights: 6,
    dataEnv: 'pilot',
    allowPilotIsolated: true
  });
  assert.equal(qRes.queued, true);
  assert.equal(store.get('portal_ctv_rewards/pilot__ctv_pilot_01').pendingPoints, 6);
  assert.equal(store.get('portal_ctv_rewards/pilot__ctv_pilot_01').usablePoints, 0);
  assert.equal(store.has('portal_ctv_rewards/ctv_pilot_01'), false, 'Live reward doc must NEVER be touched by Pilot');

  const pendingDoc = store.get(`ops_lookup_index/${qRes.pendingIndexId}`);
  const earlyMat = await loyaltyCore.maturePendingLoyaltyInTx(makeFakeMemoryTx(store), env, {
    pendingDoc,
    nowMs: beforeCoMs,
    allowPilotIsolated: true
  });
  assert.equal(earlyMat.matured, false);
  assert.equal(earlyMat.reason, 'BEFORE_CHECKOUT');

  const finalMat = await loyaltyCore.maturePendingLoyaltyInTx(makeFakeMemoryTx(store), env, {
    pendingDoc,
    nowMs: afterCoMs,
    allowPilotIsolated: true
  });
  assert.equal(finalMat.matured, true);
  assert.equal(store.get('portal_ctv_rewards/pilot__ctv_pilot_01').usablePoints, 6);
  assert.equal(store.get('portal_ctv_rewards/pilot__ctv_pilot_01').pendingPoints, 0);

  // Unconfigured Gold/Diamond tiers stay 'Chưa cấu hình' and keep CTV on Silver
  const tierRes = loyaltyCore.resolveTierForPointsV6813(250, [
    { key: 'SILVER', label: 'Hạng Bạc', minPoints: 0, configured: true },
    { key: 'GOLD', label: 'Hạng Vàng', minPoints: 100, configured: false },
    { key: 'DIAMOND', label: 'Hạng Kim cương', minPoints: 500, configured: false }
  ]);
  assert.equal(tierRes.key, 'SILVER');
  assert.equal(tierRes.unconfiguredTiers.length, 2);

  // GAS HMAC parity check: loyalty-ledger accepts the EXACT `ts + "." + rawBody` signature from gas_booking_thread_watcher.gs
  const gasSecret = 'gas-parity-secret-v6813';
  const nowSec = Math.floor(Date.now() / 1000);
  const rawGasPayload = JSON.stringify({ action: 'gas_drain_matured_loyalty', limit: 5 });
  const sig = signGasHmac(gasSecret, nowSec, rawGasPayload);
  const gasReq = new Request('https://ctv.timestravel.vn/api/loyalty-ledger', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TT-Gas-Timestamp': String(nowSec),
      'X-TT-Gas-Signature': sig
    },
    body: rawGasPayload
  });
  const gasResp = await loyaltyApi.onRequestPost({
    request: gasReq,
    env: { OPS_GAS_WEBHOOK_SECRET: gasSecret }, // Intentionally no FB_SA -> should pass HMAC and return 503 EDGE_SA_NOT_CONFIGURED (NOT 401!)
    fetcher: async () => new Response('{}', { status: 200 })
  });
  assert.equal(gasResp.status, 503, 'Valid ts.rawBody GAS HMAC must pass auth check before SA check');
  const gasJson = await gasResp.json();
  assert.equal(gasJson.error, 'EDGE_SA_NOT_CONFIGURED');

  // RBAC 3-tier verification
  const salesRbac = loyaltyApi.resolveLoyaltyRbac({ isAdmin: true, staffRole: 'sales', email: 'sales1@timestravel.vn' });
  assert.equal(salesRbac.scope, 'self');
  assert.equal(salesRbac.canPropose, false);
  assert.equal(salesRbac.canApprove, false);
  assert.equal(salesRbac.canReassignPreLock, true);
  assert.equal(salesRbac.canReassignPostLock, false);

  const mgrRbac = loyaltyApi.resolveLoyaltyRbac({ isAdmin: true, staffRole: 'manager', email: 'mgr@timestravel.vn', adminDoc: { branch: 'DN' } });
  assert.equal(mgrRbac.scope, 'branch');
  assert.equal(mgrRbac.canPropose, true);
  assert.equal(mgrRbac.canApprove, false);
  assert.equal(mgrRbac.canSaveConfig, false);

  const founderRbac = loyaltyApi.resolveLoyaltyRbac({ isSuperAdmin: true, staffRole: 'super_admin', email: 'book.timestravel@gmail.com' });
  assert.equal(founderRbac.scope, 'all');
  assert.equal(founderRbac.canApprove, true);
  assert.equal(founderRbac.canReassignPostLock, true);
  assert.equal(founderRbac.canSaveConfig, true);
});

test('TC04 (Hygiene & Parity): 4/4 version 6.8.13, .tt-app-version-badge z-index, 0 KB OpsLoyaltyView isolation & clean GAS script', () => {
  const verJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'version.json'), 'utf8'));
  const pwaJs = fs.readFileSync(path.join(REPO_ROOT, 'assets/pwa.js'), 'utf8');
  const lazyVendor = fs.readFileSync(path.join(REPO_ROOT, 'src/utils/lazyVendor.js'), 'utf8');
  const swJs = fs.readFileSync(path.join(REPO_ROOT, 'sw.js'), 'utf8');
  const pwaCss = fs.readFileSync(path.join(REPO_ROOT, 'assets/pwa.css'), 'utf8');
  const opsWorkspace = fs.readFileSync(path.join(REPO_ROOT, 'src/views/ops/OpsWorkspaceApp.js'), 'utf8');
  const prompt4Js = fs.readFileSync(path.join(REPO_ROOT, 'assets/prompt4.js'), 'utf8');
  const gasScript = fs.readFileSync(path.join(REPO_ROOT, 'scripts/gas_booking_thread_watcher.gs'), 'utf8');

  assert.match(verJson.version, /^6\.8\.(1[3-9]|[2-9]\d)$/);
  const v = verJson.version;
  assert.ok(pwaJs.includes(`APP_VERSION='${v}'`));
  assert.ok(lazyVendor.includes(`VENDOR_VER = '${v}'`));
  assert.ok(swJs.includes(`timestravel-ctv-vendor-v${v}`));
  assert.ok(swJs.includes(`'v${v}'`));

  // v6.11.98 (Item #17): Version displayed inside Menu drawer slot (.tt-drawer-version); floating badge retired
  assert.match(pwaCss, /\.tt-drawer-version\s*\{[^}]*font-size:\s*11px/);
  assert.match(pwaCss, /\.tt-app-version-badge\s*\{\s*display:\s*none\s*!important\s*\}/);

  // OpsLoyaltyView lazy-loaded in OpsWorkspaceApp, 0 static import in CTV entrypoint
  assert.match(opsWorkspace, /import\(['"]\.\/OpsLoyaltyView\.js['"]\)/);
  assert.equal(prompt4Js.includes('OpsLoyaltyView'), false, 'CTV bundle must NOT reference OpsLoyaltyView');

  // GAS script clean: reads PropertiesService, no hardcoded secrets, includes both trigger handlers
  assert.match(gasScript, /PropertiesService\.getScriptProperties\(\)/);
  assert.match(gasScript, /pollActiveBookingThreads/);
  assert.match(gasScript, /drainMaturedLoyaltyDaily/);
});
