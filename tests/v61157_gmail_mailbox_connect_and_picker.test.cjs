'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;

test('v6.11.57 [1/5] OpsWorkspaceApp RBAC: gmail-connect visible for authorized Sales/Order staff, blocked for CTV & isolated Tax Accountant', async () => {
  const wsMod = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  // 1. NV008 Sales with @timestravel.vn email, 78-col checkbox RBAC, canSendSupplierEmail=true, canUseAiGmail=false
  const sales08Actor = {
    staffId: 'NV008',
    email: 'sales08@timestravel.vn',
    staffRole: 'sales',
    isSales: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    canSendSupplierEmail: true,
    canUseAiGmail: false,
    canCreateEditOrder: false
  };
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', sales08Actor), true);
  assert.equal(wsMod.canAccessOpsRoute('gmail-connect', sales08Actor), true);

  // 2. Sales logged in with @gmail.com under 78-col checkbox RBAC with canSendSupplierEmail=true
  const gmailSalesActor = {
    staffId: 'NV012',
    email: 'nv12.sales@gmail.com',
    staffRole: 'sales',
    isSales: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    canSendSupplierEmail: true,
    canUseAiGmail: false,
    canCreateEditOrder: false
  };
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', gmailSalesActor), true);

  // 3. Staff with canCreateEditOrder=true under checkbox RBAC
  const orderStaffActor = {
    staffId: 'NV015',
    email: 'operator15@timestravel.vn',
    staffRole: 'operator',
    rbacSource: 'phan_quyen_78col_a_bz',
    canSendSupplierEmail: false,
    canUseAiGmail: false,
    canCreateEditOrder: true
  };
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', orderStaffActor), true);

  // 4. Pilot persona CTV must be blocked
  const ctvPersonaActor = {
    email: 'founder@timestravel.vn',
    isSuperAdmin: true,
    canSendSupplierEmail: true,
    canUseAiGmail: true,
    pilotPersonaActive: 'ctv'
  };
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', ctvPersonaActor), false);

  // 5. Isolated Tax Accountant under checkbox RBAC (all email/order flags false) -> false
  const isolatedTaxCheckboxActor = {
    staffId: 'NV006',
    email: 'nv006@timestravel.vn',
    staffRole: 'accountant_tax',
    isAccountant: true,
    isTaxAccountant: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    canManageVatInvoice: true,
    canSendSupplierEmail: false,
    canUseAiGmail: false,
    canCreateEditOrder: false
  };
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', isolatedTaxCheckboxActor), false);

  // 6. Legacy 3-role accountants without explicit email grant remain blocked
  const legacyTax = { staffId: 'NV006', staffRole: 'accountant_tax', isAccountant: true, isTaxAccountant: true, email: 'nv006@timestravel.vn' };
  const legacyPay = { staffId: 'NV007', staffRole: 'accountant_payment', isAccountant: true, isPaymentAccountant: true, email: 'nv007@timestravel.vn' };
  const legacyGen = { staffId: 'NV005', staffRole: 'ops_accountant', isAccountant: true, isGeneralAccountant: true, email: 'nv005@timestravel.vn' };
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', legacyTax), false);
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', legacyPay), false);
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', legacyGen), false);

  // 7. Payment accountant with explicit canSendSupplierEmail=true is allowed
  const payWithEmailGrant = { ...legacyPay, canSendSupplierEmail: true };
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', payWithEmailGrant), true);
  assert.equal(wsMod.canAccessOpsRoute('gmail-connect', payWithEmailGrant), true);
});

test('v6.11.57 [2/5] OpsGmailConnectGuideView: 1-tap mailbox selection updates badge, quick-send, persistence, and sends selected senderCompanyEmail', async () => {
  const { mountOpsGmailConnectGuideView } = await importEsm('src', 'views', 'ops', 'OpsGmailConnectGuideView.js');

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const preferredCalls = [];
  const sentTestPayloads = [];
  const toasts = [];
  let statusCallCount = 0;

  const cleanup = mountOpsGmailConnectGuideView(host, {
    doc,
    window: win,
    actor: { email: 'founder@timestravel.vn', staffRole: 'founder', isSuperAdmin: true, name: 'Founder' },
    navigate: () => {},
    onToast: (msg, kind) => toasts.push({ msg, kind }),
    client: {
      getMailConnectionStatus: async () => {
        statusCallCount += 1;
        return {
          ok: true,
          connected: true,
          preferredMailboxEmail: 'founder@timestravel.vn',
          primaryMailbox: { companyEmail: 'founder@timestravel.vn', mailboxScope: 'personal', tokenHealthWarning: false, isSelected: true },
          mailboxes: [
            { companyEmail: 'founder@timestravel.vn', mailboxScope: 'personal', tokenHealthWarning: false, updatedAt: '2026-12-30T03:00:00Z', isSelected: true },
            { companyEmail: 'sales08@timestravel.vn', mailboxScope: 'personal', tokenHealthWarning: false, updatedAt: '2026-12-30T04:00:00Z', isSelected: false }
          ],
          oauthConfigured: true,
          requiredDomain: '@timestravel.vn',
          canConnect: true
        };
      },
      setPreferredMailbox: async (companyEmail) => {
        preferredCalls.push(companyEmail);
        return { ok: true, preferredMailboxEmail: companyEmail };
      },
      sendTestSignatureEmail: async (payload) => {
        sentTestPayloads.push(payload);
        return { ok: true, message: `Sent from ${payload.senderCompanyEmail}` };
      }
    }
  });
  await sleep(30);

  // Renders both mailboxes as 1-tap selectable rows
  const founderRow = host.querySelector('[data-gmail-mailbox-option="founder@timestravel.vn"]');
  const sales08Row = host.querySelector('[data-gmail-mailbox-option="sales08@timestravel.vn"]');
  assert.ok(founderRow, 'Must render selectable row for founder@timestravel.vn');
  assert.ok(sales08Row, 'Must render selectable row for sales08@timestravel.vn');
  assert.equal(founderRow.getAttribute('data-selected'), 'true');
  assert.equal(founderRow.getAttribute('aria-checked'), 'true');
  assert.equal(sales08Row.getAttribute('data-selected'), 'false');
  assert.ok(host.querySelector('[data-gmail-status-badge="connected_permanent"]').textContent.includes('founder@timestravel.vn'));

  // 1-tap click on sales08@timestravel.vn
  sales08Row.click();
  // Immediate optimistic UI update (< 16ms) before awaiting network
  assert.ok(
    host.querySelector('[data-gmail-status-badge="connected_permanent"]').textContent.includes('sales08@timestravel.vn'),
    'Top status badge must immediately show sales08@timestravel.vn'
  );
  assert.ok(
    host.querySelector('[data-gmail-quick-send-title="true"]').textContent.includes('sales08@timestravel.vn'),
    'Quick-send title must immediately show sales08@timestravel.vn'
  );
  const updatedSales08Row = host.querySelector('[data-gmail-mailbox-option="sales08@timestravel.vn"]');
  assert.equal(updatedSales08Row.getAttribute('data-selected'), 'true');
  assert.equal(updatedSales08Row.getAttribute('aria-checked'), 'true');
  assert.ok(updatedSales08Row.textContent.includes('Đang chọn gửi'));
  assert.equal(win.localStorage.getItem('tt_ops_preferred_mailbox_founder@timestravel.vn'), 'sales08@timestravel.vn');

  await sleep(25);
  assert.deepEqual(preferredCalls, ['sales08@timestravel.vn']);
  assert.ok(toasts.some((t) => t.msg.includes('sales08@timestravel.vn') && t.kind === 'success'));

  // Quick-Send button sends senderCompanyEmail: 'sales08@timestravel.vn'
  const quickSendBtn = host.querySelector('[data-gmail-action="quick-send-real"]');
  assert.ok(quickSendBtn);
  quickSendBtn.click();
  await sleep(20);
  assert.equal(sentTestPayloads.length, 1);
  assert.equal(sentTestPayloads[0].senderCompanyEmail, 'sales08@timestravel.vn');

  // Top "Gửi thử email kiểm tra" also sends senderCompanyEmail: 'sales08@timestravel.vn'
  const sendTestBtn = host.querySelector('[data-gmail-action="send-test"]');
  assert.ok(sendTestBtn);
  sendTestBtn.click();
  await sleep(20);
  assert.equal(sentTestPayloads.length, 2);
  assert.equal(sentTestPayloads[1].senderCompanyEmail, 'sales08@timestravel.vn');

  // Quick-sender pill switcher inside Quick-Send composer switches back to founder@timestravel.vn in 1 tap
  const quickBar = host.querySelector('[data-gmail-quick-sender-bar="true"]');
  assert.ok(quickBar, 'Must render 1-tap quick-sender pill bar when > 1 mailbox');
  const founderPill = quickBar.querySelector('[data-quick-sender-pill="founder@timestravel.vn"]');
  assert.ok(founderPill);
  founderPill.click();
  await sleep(20);
  assert.deepEqual(preferredCalls, ['sales08@timestravel.vn', 'founder@timestravel.vn']);
  assert.ok(host.querySelector('[data-gmail-quick-send-title="true"]').textContent.includes('founder@timestravel.vn'));

  // Auto-refresh on OAuth callback storage event
  const countBeforeStorage = statusCallCount;
  const ev = new win.Event('storage');
  Object.defineProperty(ev, 'key', { value: 'tt_gmail_oauth_connected' });
  win.dispatchEvent(ev);
  await sleep(20);
  assert.equal(statusCallCount, countBeforeStorage + 1, 'Must refresh status on tt_gmail_oauth_connected storage event');

  // Cleanup removes listeners cleanly
  cleanup();
  const countAfterCleanup = statusCallCount;
  win.dispatchEvent(ev);
  await sleep(20);
  assert.equal(statusCallCount, countAfterCleanup, 'Cleanup must remove storage listener with zero memory leaks');
  win.close();
});

test('v6.11.57 [3/5] OpsGmailConnectGuideView: clicking "Kết nối thêm hộp thư @timestravel.vn" passes loginHint: "" (no sticky founder hint)', async () => {
  const { mountOpsGmailConnectGuideView } = await importEsm('src', 'views', 'ops', 'OpsGmailConnectGuideView.js');

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const oauthCalls = [];
  win.open = () => ({ closed: false });

  const cleanup = mountOpsGmailConnectGuideView(host, {
    doc,
    window: win,
    actor: { email: 'founder@timestravel.vn', staffRole: 'founder', isSuperAdmin: true },
    navigate: () => {},
    onToast: () => {},
    client: {
      getMailConnectionStatus: async () => ({
        ok: true,
        connected: true,
        preferredMailboxEmail: 'founder@timestravel.vn',
        primaryMailbox: { companyEmail: 'founder@timestravel.vn', mailboxScope: 'personal', tokenHealthWarning: false },
        mailboxes: [
          { companyEmail: 'founder@timestravel.vn', mailboxScope: 'personal', tokenHealthWarning: false }
        ],
        oauthConfigured: true,
        requiredDomain: '@timestravel.vn',
        canConnect: true
      }),
      startGmailOAuth: async (payload) => {
        oauthCalls.push(payload);
        return { ok: true, authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth?prompt=select_account' };
      }
    }
  });
  await sleep(30);

  const addMailboxBtn = host.querySelector('[data-gmail-action="connect"]');
  assert.ok(addMailboxBtn, 'Must keep data-gmail-action="connect" when connected');
  assert.ok(
    addMailboxBtn.textContent.includes('Kết nối thêm hộp thư @timestravel.vn'),
    `Expected button text "Kết nối thêm hộp thư @timestravel.vn", got: ${addMailboxBtn.textContent}`
  );
  addMailboxBtn.click();
  await sleep(20);

  assert.equal(oauthCalls.length, 1);
  assert.equal(oauthCalls[0].mailboxScope, 'personal');
  assert.equal(oauthCalls[0].loginHint, '', 'Must NOT pass sticky founder@timestravel.vn as loginHint when connecting another mailbox');

  cleanup();
  win.close();
});

test('v6.11.57 [4/5] OpsEmailPreviewView & OpsClient: pre-selects preferredMailboxEmail, syncs 1-tap pills across Supplier & Customer tabs, and sends chosen sender', async () => {
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');
  const { renderOpsEmailPreviewView } = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');

  // A. Verify OpsClient.setPreferredMailbox request contract
  const reqCalls = [];
  const fakeClient = Object.create(OpsClient.prototype);
  fakeClient._request = async (path, opts) => {
    reqCalls.push({ path, opts });
    return { ok: true };
  };
  await fakeClient.setPreferredMailbox('  Sales08@TimesTravel.VN ');
  assert.equal(reqCalls.length, 1);
  assert.equal(reqCalls[0].path, '/api/ops-email');
  assert.equal(reqCalls[0].opts.method, 'POST');
  assert.deepEqual(reqCalls[0].opts.body, {
    action: 'set_preferred_mailbox',
    companyEmail: 'sales08@timestravel.vn'
  });

  // B. OpsEmailPreviewView 1-tap sender pills on both Supplier & Customer tabs
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const preferredSaves = [];
  const supplierSends = [];
  const customerSends = [];

  const cleanup = renderOpsEmailPreviewView(host, {
    doc,
    window: win,
    actor: { email: 'founder@timestravel.vn', staffRole: 'founder', isSuperAdmin: true },
    bootstrap: { config: { activeDataEnv: 'live', gmailSendMode: 'live' } },
    navigate: () => {},
    onOpenOrderDetail: () => {},
    onToast: () => {},
    client: {
      getOrderDetail: async () => ({
        ok: true,
        order: {
          orderCode: 'TIMESBK5701',
          guestRepName: 'Nguyen Van A',
          customerEmail: 'khach@example.com',
          totalReceivable: 5000000,
          actualReceived: 0,
          remainingReceivable: 5000000
        },
        items: [{ itemId: 'it_1', supplierName: 'Sheraton Grand', itemStatus: 'draft_unsent' }]
      }),
      previewBookingEmail: async () => ({
        ok: true,
        orderCode: 'TIMESBK5701',
        itemId: 'it_1',
        dataEnv: 'live',
        gmailSendMode: 'live',
        to: 'res@sheraton.vn',
        supplierEmailVerified: true,
        preferredMailboxEmail: 'sales08@timestravel.vn',
        senderMailboxes: [
          { companyEmail: 'founder@timestravel.vn', mailboxScope: 'personal', isSelected: false },
          { companyEmail: 'sales08@timestravel.vn', mailboxScope: 'personal', isSelected: true }
        ],
        subject: 'TIMES TRAVEL | TIMESBK5701 | Sheraton Grand',
        bodyText: 'Dear Team,\n- Mã nội bộ: TIMESBK5701'
      }),
      previewCustomerEmail: async () => ({
        ok: true,
        orderCode: 'TIMESBK5701',
        to: 'khach@example.com',
        preferredMailboxEmail: 'sales08@timestravel.vn'
      }),
      setPreferredMailbox: async (email) => {
        preferredSaves.push(email);
        return { ok: true, preferredMailboxEmail: email };
      },
      sendItemEmail: async (payload) => {
        supplierSends.push(payload);
        return { ok: true, sendStatus: 'sent' };
      },
      sendCustomerEmail: async (payload) => {
        customerSends.push(payload);
        return { ok: true, sendStatus: 'sent' };
      }
    }
  }, { orderCode: 'TIMESBK5701', itemId: 'it_1' });
  await sleep(40);

  // Pre-selected preferredMailboxEmail === 'sales08@timestravel.vn'
  const senderSelect = host.querySelector('select.ops-select');
  assert.ok(senderSelect, 'Must render senderSelect');
  assert.equal(senderSelect.value, 'sales08@timestravel.vn');

  const supplierPillsBar = host.querySelector('[data-email-sender-pills="true"]');
  assert.ok(supplierPillsBar, 'Must render 1-tap sender pills on Supplier tab');
  const supSales08Pill = supplierPillsBar.querySelector('[data-supplier-sender-pill="sales08@timestravel.vn"]');
  const supFounderPill = supplierPillsBar.querySelector('[data-supplier-sender-pill="founder@timestravel.vn"]');
  assert.equal(supSales08Pill.classList.contains('is-active'), true);
  assert.equal(supFounderPill.classList.contains('is-active'), false);

  // Customer tab ALSO has 1-tap sender pills pre-selected to sales08@timestravel.vn
  const custPillsBar = host.querySelector('[data-customer-sender-pills="true"]');
  assert.ok(custPillsBar, 'Must render 1-tap sender pills on Customer tab');
  const custSales08Pill = custPillsBar.querySelector('[data-customer-sender-pill="sales08@timestravel.vn"]');
  const custFounderPill = custPillsBar.querySelector('[data-customer-sender-pill="founder@timestravel.vn"]');
  assert.equal(custSales08Pill.classList.contains('is-active'), true);
  assert.equal(custFounderPill.classList.contains('is-active'), false);

  // Click founder@timestravel.vn pill -> syncs dropdown + both tabs + persists
  supFounderPill.click();
  await sleep(20);
  assert.equal(senderSelect.value, 'founder@timestravel.vn');
  assert.equal(supFounderPill.classList.contains('is-active'), true);
  assert.equal(custFounderPill.classList.contains('is-active'), true);
  assert.equal(supSales08Pill.classList.contains('is-active'), false);
  assert.equal(custSales08Pill.classList.contains('is-active'), false);
  assert.deepEqual(preferredSaves, ['founder@timestravel.vn']);
  assert.equal(win.localStorage.getItem('tt_ops_preferred_mailbox_founder@timestravel.vn'), 'founder@timestravel.vn');

  // Send Supplier email -> uses senderCompanyEmail: 'founder@timestravel.vn'
  const sendSupplierBtn = host.querySelector('[data-email-action="send"]');
  sendSupplierBtn.click();
  await sleep(20);
  assert.equal(supplierSends.length, 1);
  assert.equal(supplierSends[0].senderCompanyEmail, 'founder@timestravel.vn');

  // Switch to Customer tab and send Customer email -> uses senderCompanyEmail: 'founder@timestravel.vn'
  const custTabBtn = host.querySelector('[data-email-tab="customer"]');
  custTabBtn.click();
  await sleep(25);
  const sendCustBtn = host.querySelector('[data-customer-action="send-customer"]');
  sendCustBtn.click();
  await sleep(20);
  assert.equal(customerSends.length, 1);
  assert.equal(customerSends[0].senderCompanyEmail, 'founder@timestravel.vn');

  // Switch back via Customer tab 1-tap pill to sales08@timestravel.vn -> updates Supplier & Customer send
  custSales08Pill.click();
  await sleep(20);
  assert.equal(senderSelect.value, 'sales08@timestravel.vn');
  assert.equal(supSales08Pill.classList.contains('is-active'), true);
  assert.equal(custSales08Pill.classList.contains('is-active'), true);
  sendCustBtn.click();
  await sleep(20);
  assert.equal(customerSends.length, 2);
  assert.equal(customerSends[1].senderCompanyEmail, 'sales08@timestravel.vn');

  cleanup();
  win.close();
});

test('v6.11.57 [5/6] Static Hygiene: ZERO Unicode Emoji and ZERO external CDN across all 8 modified files', () => {
  const ownedFiles = [
    'functions/_lib/opsFirestore.js',
    'functions/api/ops-email.js',
    'src/utils/OpsClient.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsGmailConnectGuideView.js',
    'src/views/ops/OpsEmailPreviewView.js',
    'assets/ops-workspace.css',
    'tests/v61157_gmail_mailbox_connect_and_picker.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `Zero Unicode Emoji violated in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero external CDN violated in ${rel}`);
  }
});

test('v6.11.57 [6/6] Backend API: set_preferred_mailbox (Zero-Wipe patch + 403 guard), non-Founder oauth_start & get_mail_connection_status', async () => {
  const emailApi = await importEsm('functions', 'api', 'ops-email.js');
  const crypto = require('node:crypto');

  // Generate ephemeral RS256 keypair for mock Firebase Auth + SA Token
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const kid = 'v57-test-kid';
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };

  function signJwt(payload, header = { alg: 'RS256', typ: 'JWT', kid }) {
    const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const data = `${b64(header)}.${b64(payload)}`;
    const sig = crypto.sign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url');
    return `${data}.${sig}`;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const makeIdToken = (email) => signJwt({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: `uid_${email}`,
    email,
    email_verified: true,
    iat: nowSec - 10,
    exp: nowSec + 3600
  });

  const store = new Map([
    ['portal_admins/founder@timestravel.vn', {
      email: 'founder@timestravel.vn',
      name: 'Founder Linh',
      staffId: 'NV001',
      staffRole: 'founder',
      rbacSource: 'phan_quyen_78col_a_bz',
      active: true,
      permissions: { canLoginKlv: true, canCreateEditOrder: true, canSendSupplierEmail: true, canUseBusinessAiGmail: true }
    }],
    ['portal_admins/sales08@timestravel.vn', {
      email: 'sales08@timestravel.vn',
      name: 'Sales 08',
      staffId: 'NV008',
      staffRole: 'sales',
      rbacSource: 'phan_quyen_78col_a_bz',
      active: true,
      permissions: { canLoginKlv: true, canCreateEditOrder: true, canSendSupplierEmail: true, canUseBusinessAiGmail: false, ops_email_send: false }
    }],
    ['ops_system_config/default', {
      activeDataEnv: 'live',
      gmailSendMode: 'live',
      gmailOauthAudience: 'internal'
    }],
    ['ops_mail_credentials/founder@timestravel.vn', {
      companyEmail: 'founder@timestravel.vn',
      displayName: 'founder@timestravel.vn',
      mailboxScope: 'personal',
      ownerLoginEmail: 'founder@timestravel.vn',
      allowedLoginEmails: ['founder@timestravel.vn'],
      active: true,
      verified: true
    }],
    ['ops_mail_credentials/sales08@timestravel.vn', {
      companyEmail: 'sales08@timestravel.vn',
      displayName: 'sales08@timestravel.vn',
      mailboxScope: 'personal',
      ownerLoginEmail: 'sales08@timestravel.vn',
      allowedLoginEmails: ['founder@timestravel.vn', 'sales08@timestravel.vn'],
      active: true,
      verified: true
    }],
    ['ops_mail_credentials/secret@timestravel.vn', {
      companyEmail: 'secret@timestravel.vn',
      displayName: 'secret@timestravel.vn',
      mailboxScope: 'personal',
      ownerLoginEmail: 'other@timestravel.vn',
      allowedLoginEmails: ['other@timestravel.vn'],
      active: true,
      verified: true
    }]
  ]);

  function toFsFields(obj) {
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v === null || v === undefined) out[k] = { nullValue: null };
      else if (typeof v === 'boolean') out[k] = { booleanValue: v };
      else if (typeof v === 'number') out[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
      else if (typeof v === 'string') out[k] = { stringValue: v };
      else if (Array.isArray(v)) out[k] = { arrayValue: { values: v.map((x) => toFsFields({ x }).x) } };
      else if (typeof v === 'object') out[k] = { mapValue: { fields: toFsFields(v) } };
    }
    return out;
  }

  function fromFsValue(v) {
    if (!v || typeof v !== 'object') return null;
    if ('stringValue' in v) return v.stringValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('nullValue' in v) return null;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFsValue);
    if ('mapValue' in v) {
      const o = {};
      for (const [k, fv] of Object.entries(v.mapValue.fields || {})) o[k] = fromFsValue(fv);
      return o;
    }
    return null;
  }

  const patchMasks = [];
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privPem,
    OPS_OAUTH_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    GOOGLE_OAUTH_CLIENT_ID: 'test-client.apps.googleusercontent.com',
    GOOGLE_OAUTH_CLIENT_SECRET: 'test-secret'
  };

  async function mockFetch(url, init = {}) {
    const u = String(url);
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200, headers: { 'Cache-Control': 'max-age=300' } });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    const parsed = new URL(u);
    const m = parsed.pathname.match(/\/documents\/([^/]+)(?:\/(.+))?$/);
    if (!m) return new Response(JSON.stringify({ error: 'NOT_FOUND' }), { status: 404 });
    const col = decodeURIComponent(m[1]);
    const docId = m[2] ? decodeURIComponent(m[2]) : '';
    const method = String(init.method || 'GET').toUpperCase();

    if (method === 'GET' && !docId) {
      const docs = [];
      for (const [k, val] of store.entries()) {
        if (k.startsWith(`${col}/`)) {
          const id = k.slice(col.length + 1);
          docs.push({ name: `projects/timestravel-demo/databases/(default)/documents/${col}/${id}`, fields: toFsFields(val) });
        }
      }
      return new Response(JSON.stringify({ documents: docs }), { status: 200 });
    }
    const key = `${col}/${docId}`;
    if (method === 'GET') {
      const found = store.get(key);
      if (!found) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      return new Response(JSON.stringify({
        name: `projects/timestravel-demo/databases/(default)/documents/${key}`,
        fields: toFsFields(found)
      }), { status: 200 });
    }
    if (method === 'PATCH') {
      const mask = parsed.searchParams.getAll('updateMask.fieldPaths');
      patchMasks.push({ key, mask });
      const bodyJson = JSON.parse(String(init.body || '{}'));
      const incoming = {};
      for (const [fk, fv] of Object.entries(bodyJson.fields || {})) incoming[fk] = fromFsValue(fv);
      const prev = store.get(key) || {};
      const next = { ...prev };
      if (mask.length > 0) {
        for (const f of mask) next[f] = incoming[f];
      } else {
        Object.assign(next, incoming);
      }
      store.set(key, next);
      return new Response(JSON.stringify({ name: key, fields: toFsFields(next) }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }

  async function callPost(email, body) {
    const req = new Request('https://ctv.timestravel.vn/api/ops-email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${makeIdToken(email)}`
      },
      body: JSON.stringify(body)
    });
    const res = await emailApi.onRequestPost({ request: req, env, fetcher: mockFetch });
    return { status: res.status, json: await res.json() };
  }

  // 1. Non-Founder Sales (canSendSupplierEmail=true, canUseBusinessAiGmail=false, stale ops_email_send=false) CAN start OAuth!
  const salesOauth = await callPost('sales08@timestravel.vn', { action: 'oauth_start', mailboxScope: 'personal', loginHint: '' });
  assert.equal(salesOauth.status, 200);
  assert.equal(salesOauth.json.ok, true);
  assert.match(salesOauth.json.authorizeUrl, /prompt=select_account\+consent/);
  assert.equal(salesOauth.json.authorizeUrl.includes('login_hint='), false);

  // 2. Founder initially sees primaryMailbox = founder@timestravel.vn; 1-tap set_preferred_mailbox -> sales08@timestravel.vn
  const beforeStatus = await callPost('founder@timestravel.vn', { action: 'get_mail_connection_status' });
  assert.equal(beforeStatus.status, 200);
  assert.equal(beforeStatus.json.primaryMailbox.companyEmail, 'founder@timestravel.vn');

  const setRes = await callPost('founder@timestravel.vn', { action: 'set_preferred_mailbox', companyEmail: 'sales08@timestravel.vn' });
  assert.equal(setRes.status, 200);
  assert.equal(setRes.json.ok, true);
  assert.equal(setRes.json.preferredMailboxEmail, 'sales08@timestravel.vn');

  // Verify Zero-Wipe: ONLY preferredSenderMailbox & preferredSenderMailboxUpdatedAt were patched!
  assert.equal(patchMasks.length, 1);
  assert.equal(patchMasks[0].key, 'portal_admins/founder@timestravel.vn');
  assert.deepEqual(patchMasks[0].mask, ['preferredSenderMailbox', 'preferredSenderMailboxUpdatedAt']);
  assert.equal(store.get('portal_admins/founder@timestravel.vn').staffId, 'NV001');

  // Subsequent get_mail_connection_status returns sales08@timestravel.vn as primaryMailbox & isSelected=true!
  const afterStatus = await callPost('founder@timestravel.vn', { action: 'get_mail_connection_status' });
  assert.equal(afterStatus.status, 200);
  assert.equal(afterStatus.json.preferredMailboxEmail, 'sales08@timestravel.vn');
  assert.equal(afterStatus.json.primaryMailbox.companyEmail, 'sales08@timestravel.vn');
  const selRow = afterStatus.json.mailboxes.find((m) => m.companyEmail === 'sales08@timestravel.vn');
  const unSelRow = afterStatus.json.mailboxes.find((m) => m.companyEmail === 'founder@timestravel.vn');
  assert.equal(selRow.isSelected, true);
  assert.equal(unSelRow.isSelected, false);

  // 3. Unauthorized mailbox MUST be rejected with 403 MAILBOX_NOT_AUTHORIZED
  const unauthRes = await callPost('founder@timestravel.vn', { action: 'set_preferred_mailbox', companyEmail: 'secret@timestravel.vn' });
  assert.equal(unauthRes.status, 403);
  assert.equal(unauthRes.json.error, 'MAILBOX_NOT_AUTHORIZED');
});
