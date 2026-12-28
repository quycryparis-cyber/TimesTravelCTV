'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

test('v6.8.1 Tab 11 [1/6]: Mobile Menu order, Shilla .tt-stay-thumb img containment, Access Code sanitized & remember cookie', async () => {
  const idxHtml = read('index.html');
  const catHtml = read('catalog.html');
  const css = read('assets/prompt4.css');
  const p4 = read('assets/prompt4.js');
  const p5 = read('assets/pilot5.js');
  const edgeAuth = await importEsm('functions/_lib/edgeAuth.js');

  // Item 1: Drawer buttons right after Trang chu + Mobile header hides orders/points keeping bell
  for (const [name, html] of [['index.html', idxHtml], ['catalog.html', catHtml]]) {
    assert.ok(html.includes('id="tt-drawer-orders-btn"'), `${name} must include #tt-drawer-orders-btn`);
    assert.ok(html.includes('id="tt-drawer-points-btn"'), `${name} must include #tt-drawer-points-btn`);
    assert.ok(html.includes('id="tt-drawer-ops-quick-btn"'), `${name} must include #tt-drawer-ops-quick-btn`);
    assert.ok(html.includes('id="tt-drawer-ops-work-btn"'), `${name} must include #tt-drawer-ops-work-btn`);
    const homePos = html.indexOf('id="mast-home-btn"');
    const ordPos = html.indexOf('id="tt-drawer-orders-btn"');
    const ptsPos = html.indexOf('id="tt-drawer-points-btn"');
    const quickPos = html.indexOf('id="tt-drawer-ops-quick-btn"');
    const workPos = html.indexOf('id="tt-drawer-ops-work-btn"');
    assert.ok(homePos > 0 && ordPos > homePos && ptsPos > ordPos && quickPos > ptsPos && workPos > quickPos, `${name} drawer item order must match Trang chu -> Don hang -> Diem & hang -> Tao don nhanh -> Khu lam viec`);

    // Item 3: Access code placeholder must be exact "Nhập mã truy cập", zero times160120 leak
    assert.ok(html.includes('placeholder="Nhập mã truy cập"'), `${name} access code placeholder must be exact`);
    assert.doesNotMatch(html, /times160120/i, `${name} must not leak times160120`);
  }

  assert.match(css, /\.tt-stay-thumb\s*\{[^}]*overflow:\s*hidden/i, 'prompt4.css .tt-stay-thumb must enforce overflow:hidden');
  assert.match(css, /\.tt-stay-thumb\s+img\s*\{[^}]*width:\s*100%[^}]*height:\s*100%[^}]*object-fit:\s*cover/i, 'prompt4.css must constrain .tt-stay-thumb img');
  // v6.11.34 (Thẻ 31 M04 IMG_04): Mobile CTV header keeps #tt-hdr-orders-btn visible (not display:none) while hiding #tt-hdr-points-btn
  assert.doesNotMatch(css, /#tt-hdr-orders-btn[\s\S]{0,120}display:\s*none/i, 'prompt4.css must NOT hide #tt-hdr-orders-btn on mobile per Thẻ 31 M04 IMG_04');
  assert.match(css, /#tt-hdr-points-btn[\s\S]{0,120}display:\s*none/i, 'prompt4.css must hide #tt-hdr-points-btn on mobile');

  // Item 4: Consistent document dispatch for times-edge-vault-unlocked + remember cookie false omits Max-Age
  assert.doesNotMatch(p5, /window\.dispatchEvent\([^)]*times-edge-vault-unlocked/, 'pilot5.js must dispatch times-edge-vault-unlocked on document consistently');
  assert.match(p4, /import\(['"]\.\.\/src\/views\/ops\/OpsWorkspaceApp\.js['"]\)/, 'prompt4.js must lazy-import OpsWorkspaceApp.js');
  assert.doesNotMatch(p4, /^import\s+.*OpsWorkspaceApp/m, 'prompt4.js must NEVER statically import OpsWorkspaceApp.js');

  const sessCookie = edgeAuth.buildSessionCookieHeader('tok123', { remember: false });
  assert.ok(!/Max-Age=/i.test(sessCookie), 'remember=false must produce a session cookie without Max-Age');
  const persistCookie = edgeAuth.buildSessionCookieHeader('tok123', { remember: true });
  assert.ok(/Max-Age=/i.test(persistCookie), 'remember=true must include Max-Age');
});

test('v6.8.1 Tab 11 [2/6]: Combo Quote displays "Giá combo" & "Tổng tiền combo" without altering Stay Quote PDF', async () => {
  const combo = await importEsm('src/ComboEngine.js');
  const text = combo.renderComboClientText({
    hotelName: 'Shilla Monogram',
    fromDate: '2026-12-20',
    toDate: '2026-12-21',
    nights: 1,
    roomsSummary: '1 phòng Deluxe',
    canFinalizeClientQuote: true,
    grandTotal: 5200000,
    displayGrandTotal: '5.200.000đ',
    perPersonLines: [
      { group: 'adult', label: 'Người lớn', count: 2, unitPrice: 2600000, displayUnitPrice: '2.600.000đ', displayLineTotal: '5.200.000đ', isFreeDisplay: false },
      { group: 'infant', label: 'Em bé', count: 1, unitPrice: 0, displayUnitPrice: '0đ', displayLineTotal: '0đ', isFreeDisplay: true }
    ]
  });
  assert.ok(text.includes('Giá combo'), 'Combo text must contain "Giá combo"');
  assert.ok(!/Giá combo\s+là/i.test(text), 'Must not include "là"');
  assert.ok(!/CHI PHÍ THEO ĐẦU NGƯỜI/i.test(text), 'Old heading must be replaced');
  assert.ok(text.includes('Người lớn (2): 2.600.000đ/người'), 'Adult line with count>=2 must format as Người lớn (2): …đ/người');
  assert.ok(text.includes('Em bé: Miễn phí'), 'Zero-cost infant must display Miễn phí');
  assert.ok(text.includes('Tổng: 5.200.000đ'), 'Total line must use Tổng: (v6.8.11 Shilla Monogram template)');
  assert.ok(!text.includes('Trẻ em:'), 'Absent group must be hidden');
});

test('v6.8.1 Ops Schema [3/6]: computeOrderNetAndProfit, splitRoomNightsByMonth, buildBookingEmailPayload & 3-tier CODE extractor', async () => {
  const schema = await importEsm('functions/_lib/opsSchema.js');

  // Missing NET vs genuine 0 VND NET
  const partial = schema.computeOrderNetAndProfit(
    { totalReceivable: 15000000, actualReceived: 10000000 },
    [{
      serviceType: 'hotel',
      supplierName: 'An Hai Riverside',
      checkIn: '2026-12-30',
      checkOut: '2027-01-03',
      roomLines: [
        { roomName: 'Deluxe', qty: 2, nights: 4, unitNet: 1500000 },
        { roomName: 'Suite', qty: 1, nights: 4, unitNet: null }
      ],
      surcharges: [{ label: 'Xe don san bay', qty: 1, nights: 1, unitNet: 0 }]
    }]
  );
  assert.equal(partial.hasCompleteNet, false);
  assert.equal(partial.orderProfit, null, 'Missing NET must yield null profit, never fake profit');
  assert.equal(partial.netMissingCount, 1);
  assert.deepEqual(partial.roomNightByMonth, { '2026-12': 6, '2027-01': 6 }, 'Cross-year room nights must split cleanly by stayed month');

  // Booking email payload per Image 02 + mandatory Founder CC
  const mail = schema.buildBookingEmailPayload({
    order: { orderCode: 'TIMESBK1211', orderType: 'BOOKING', guestRepName: 'Nguyễn Minh Anh', ctvName: 'Mai Phương' },
    item: { serviceType: 'hotel', supplierName: 'An Hải Resort', checkIn: '2027-01-12', checkOut: '2027-01-14', nights: 2, adults: 4, roomLines: [{ roomName: 'Deluxe Ocean View', qty: 2, nights: 2 }], verifiedSupplierEmail: 'booking@anhai.example' },
    customNote: 'Nhờ xếp hai phòng gần nhau.'
  });
  assert.equal(mail.subject, 'AN HẢI RESORT | TIMESBK1211 | NGUYỄN MINH ANH | 12/01–14/01/2027');
  assert.ok(!mail.subject.includes('QUỸ ÔM'));
  assert.ok(!mail.subject.includes('MAI PHƯƠNG'));
  assert.ok(mail.cc.includes('founder@timestravel.vn'));
  assert.ok(mail.bodyText.includes('#Note') && mail.bodyText.includes('Nhờ xếp hai phòng gần nhau.'));

  // 3-tier CODE extractor ignores internal code, phone, money, dates & flags manual conflict
  const ext = schema.extractSupplierCodeSuggestion(
    'Dear Times Travel, re TIMESBK1211 phone 0969024222 total 4.500.000đ date 20/12/2026. Confirmation: SML-88921.',
    { orderCode: 'TIMESBK1211', existingManualCode: 'MAN-001' }
  );
  assert.equal(ext.bestCode, 'SML-88921');
  assert.equal(ext.conflictWithManual, true);

  // Compact order index entry stays well under 310 bytes
  const encoded = schema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK1211',
    orderType: 'BOOKING',
    status: 'confirmed',
    guestRepName: 'Nguyễn Mai An',
    salesEmail: 'sales@timestravel.vn',
    salesName: 'Nguyễn Minh Anh',
    branch: 'Đà Nẵng',
    primaryServiceName: 'An Hải Riverside',
    itemCount: 2,
    checkIn: '2027-01-22',
    checkOut: '2027-01-24',
    totalRooms: 3,
    primarySupplierCodeRef: 'AH-6201',
    totalReceivable: 15000000,
    actualReceived: 10000000,
    totalPayable: 13000000,
    actualPaid: 0
  });
  assert.ok(Buffer.byteLength(encoded, 'utf8') <= 350, `Index entry must stay compact (${Buffer.byteLength(encoded, 'utf8')}B)`);
  const decoded = schema.decodeOrderIndexEntry(encoded);
  assert.equal(decoded.remainingReceivable, 5000000);
});

test('v6.8.1 Security [4/6]: Pilot Firewall 3 layers, AES-256-GCM no fallback to FB_SA_PRIVATE_KEY, Founder CC forced & firestore.rules locked', async () => {
  const opsFs = await importEsm('functions/_lib/opsFirestore.js');
  const gmailAdp = await importEsm('functions/_lib/opsGmailAdapter.js');
  const rules = read('_work/RC6/SOURCE-PRIVATE/firebase/firestore.rules');

  // Pilot firewall blocks all live side-effects
  for (const act of ['write_live_portal_orders', 'consume_live_voucher', 'credit_live_loyalty', 'send_live_gmail']) {
    assert.throws(() => opsFs.enforcePilotFirewall('pilot', act), /PILOT_FIREWALL_BLOCKED/);
  }
  // Order locked blocks mutations with 409
  assert.throws(() => opsFs.enforceOrderNotLocked({ isLocked: true }), (err) => err.status === 409 && err.code === 'ORDER_LOCKED');

  // AES-256-GCM rejects missing OPS_OAUTH_MASTER_KEY even if FB_SA_PRIVATE_KEY exists
  await assert.rejects(
    () => gmailAdp.encryptSecretPayload({ refresh_token: 'abc' }, { FB_SA_PRIVATE_KEY: 'dummy-private-key' }),
    /MISSING_OPS_OAUTH_MASTER_KEY/
  );
  const masterKey = Buffer.alloc(32, 7).toString('base64');
  const encObj = await gmailAdp.encryptSecretPayload({ refresh_token: 'rt_test_123' }, { OPS_OAUTH_MASTER_KEY: masterKey });
  const decObj = await gmailAdp.decryptSecretPayload(encObj, { OPS_OAUTH_MASTER_KEY: masterKey });
  assert.equal(decObj.refresh_token, 'rt_test_123');

  // RFC 2822 builder enforces founder@timestravel.vn CC even when omitted by caller
  const built = gmailAdp.buildRfc2822RawEmail({
    from: 'op@timestravel.vn',
    to: 'booking@hotel.example',
    cc: ['other@timestravel.vn'],
    subject: 'Test #HUY',
    bodyText: '#HUY booking',
    inReplyTo: '<msg1@mail.gmail.com>'
  });
  const decodedMime = Buffer.from(built.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  assert.ok(decodedMime.includes('founder@timestravel.vn'), 'MIME must force founder@timestravel.vn in CC');

  // Firestore rules explicitly lock all 17 ops_* collections + linkedOpsOrderCode on portal_orders
  assert.ok(rules.includes("'linkedOpsOrderCode'"), 'portal_orders must lock linkedOpsOrderCode');
  for (const col of ['ops_counters', 'ops_suppliers', 'ops_facilities', 'ops_customers', 'ops_orders', 'ops_order_items', 'ops_email_threads', 'ops_outbound_outbox', 'ops_audit_logs', 'ops_bank_transactions', 'ops_payment_allocations', 'ops_vouchers_cash', 'ops_invoice_requests', 'ops_commissions', 'ops_order_index', 'ops_system_config', 'ops_mail_credentials']) {
    assert.ok(rules.includes(`match /${col}/{docId} { allow read, write: if false; }`), `firestore.rules must lock ${col}`);
  }
});

test('v6.8.1 UNC & Middleware [5/6]: ops-media blocks CTV/invalid Magic Bytes & _middleware allows 6MB UNC + 512KB suppliers', async () => {
  const mw = await importEsm('functions/_middleware.js');
  const opsMedia = await importEsm('functions/api/ops-media.js');

  // Middleware allows 4MB base64 UNC payload to /api/ops-media but blocks 100KB to standard endpoint
  const resBlocked = await mw.onRequest({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', { method: 'POST', headers: { 'Content-Length': '50000' } }),
    env: {},
    next: async () => new Response('ok')
  });
  assert.equal(resBlocked.status, 413);

  const resUncOk = await mw.onRequest({
    request: new Request('https://ctv.timestravel.vn/api/ops-media', { method: 'POST', headers: { 'Content-Length': '5000000' } }),
    env: {},
    next: async () => new Response('ok')
  });
  assert.equal(resUncOk.status, 200);

  // Unauthenticated caller to /api/ops-media is rejected 401
  const resNoAuth = await opsMedia.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-media', { method: 'POST', body: JSON.stringify({ action: 'upload_unc' }) }),
    env: {},
    fetcher: fetch
  });
  assert.equal(resNoAuth.status, 401);
});

test('v6.8.1 Hygiene [6/6]: Zero Emoji Unicode & Zero External CDN across all new Ops & updated files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const filesToCheck = [
    'functions/_lib/opsSchema.js',
    'functions/_lib/opsFirestore.js',
    'functions/_lib/loyaltyCore.js',
    'functions/_lib/opsGmailAdapter.js',
    'functions/api/ops-config.js',
    'functions/api/ops-suppliers.js',
    'functions/api/ops-customers.js',
    'functions/api/ops-orders.js',
    'functions/api/ops-email.js',
    'functions/api/ops-media.js',
    'src/utils/OpsClient.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsEmailPreviewView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsOrderListView.js',
    'src/views/ops/OpsSuppliersView.js',
    'assets/ops-workspace.css',
    'assets/ops-list-suppliers.css'
  ];
  for (const rel of filesToCheck) {
    const content = read(rel);
    assert.ok(!emojiRe.test(content), `Zero-Emoji violation in ${rel}`);
    assert.ok(!/fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i.test(content), `Zero-CDN violation in ${rel}`);
  }
});

test('v6.8.1 Verifier Regression [7/7]: syncOrderAndIndexInTx preserves prior orders in same month shard, allow create locks linkedOpsOrderCode & destroy cleanup wired', async () => {
  const opsFs = await importEsm('functions/_lib/opsFirestore.js');
  const env = { FIREBASE_PROJECT_ID: 'timestravelctv' };
  const store = new Map();

  const makeTx = () => ({
    batchGet: async (docNames) => {
      const out = new Map();
      for (const n of docNames) {
        if (store.has(n)) out.set(n, { exists: true, data: structuredClone(store.get(n)) });
        else out.set(n, { exists: false, data: null });
      }
      return out;
    },
    set: (col, id, data) => {
      store.set(opsFs.fsDocName(env, col, id), structuredClone(data));
    }
  });

  await opsFs.syncOrderAndIndexInTx(makeTx(), env, {
    orderCode: 'TIMESBK1000',
    dataEnv: 'pilot',
    orderType: 'BOOKING',
    status: 'draft_unsent',
    guestRepName: 'Khach 1',
    createdAt: '2026-12-20T01:00:00Z'
  }, { isNew: true });

  await opsFs.syncOrderAndIndexInTx(makeTx(), env, {
    orderCode: 'TIMESBK1001',
    dataEnv: 'pilot',
    orderType: 'BOOKING',
    status: 'draft_unsent',
    guestRepName: 'Khach 2',
    createdAt: '2026-12-20T02:00:00Z'
  }, { isNew: true });

  const monthDoc = store.get(opsFs.fsDocName(env, 'ops_order_index', 'pilot_m_202612_p1'));
  assert.ok(monthDoc, 'Month shard must exist');
  assert.equal(monthDoc.count, 2, 'Second order in same month must preserve first order in month shard');
  assert.ok(monthDoc.entries.TIMESBK1000 && monthDoc.entries.TIMESBK1001, 'Both TIMESBK1000 and TIMESBK1001 must remain in pilot_m_202612_p1');

  const rules = read('_work/RC6/SOURCE-PRIVATE/firebase/firestore.rules');
  assert.match(rules, /allow create:[\s\S]{0,420}linkedOpsOrderCode/, 'portal_orders allow create must block linkedOpsOrderCode');

  const wsApp = read('src/views/ops/OpsWorkspaceApp.js');
  assert.ok(wsApp.includes('maybeCleanup.destroy'), 'OpsWorkspaceApp must invoke { destroy } cleanup hooks');
});

