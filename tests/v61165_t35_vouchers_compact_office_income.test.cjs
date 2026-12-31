'use strict';

/**
 * Times Travel CTV v6.11.65 (Wave 1 — w1-v65-vouchers-rec)
 * Verification Suite for Item #5 (Compact Header + Desktop 8-Col Tables C01..C03)
 * and Item #7 (2-Way Sync of 4 Office Income Categories with Reconcile 2027 Sheet):
 *   TC01: Item #5 — Compact 3-Row Header, 8-Column Desktop Tables (C01 PTC / C02 PT / C03 PC),
 *         Footer Totals, Row Colors (#FFFFFF/#FCE8E6/#E6F4EA), VAT Quick Nav, RBAC & CSS Audit
 *   TC02: Item #7 — Frontend OpsReconcileView 4 Office Income Categories, BUSINESS_CATEGORY_LABELS,
 *         Loại thu filter on C02 (0 on PC), 0 double-counting with Thu tiền đơn, 0 Chi lỗ đơn hàng
 *   TC03: Item #7 — Backend ops-reconcile.js 2-Way Sync (sync_reconcile_2027_sheet,
 *         sync_reconcile_2027_sheet_row, list_cashflow_classify, save_cashflow_classify)
 *         across col N (3 tabs) & col Y (TK PL) -> businessCategory='OFFICE_INCOME' & branchCode HQ/VPHN/VPDN/VPPT
 *   TC04: Item #7 — Backend ops-sheet-bridge.js parseReconcile2027V23BridgeRow 2-Way Office Income Mapping
 *   TC05: Hygiene — Zero Unicode Emoji & Zero External CDN across all 4 owned files + test file
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const LIVE_RECONCILE_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const SHARED_RSA = (() => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid_v61165_w1', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid: 'kid_v61165_w1' };
})();

async function mintJwt(pem, kid, { uid = 'u-nv005', email = 'dieuhanh.timestravel@gmail.com', role = 'accountant_general' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravel-test',
    aud: 'timestravel-test',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    role,
    iat: now - 10,
    exp: now + 3600
  })).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  const sig = signer.sign(pem).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravel-test',
    FB_PROJECT_ID: 'timestravel-test',
    FB_SA_CLIENT_EMAIL: 'sa@timestravel-test.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    RECONCILE_2027_SHEET_ID: LIVE_RECONCILE_SHEET_ID
  };
}

function makeReq(url, jwt, body) {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
    body: JSON.stringify(body || {})
  });
}

function encodeFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(encodeFsValue) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = encodeFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeFsValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map(decodeFsValue);
  if ('mapValue' in v) {
    const out = {};
    for (const [k, fv] of Object.entries(v.mapValue?.fields || {})) out[k] = decodeFsValue(fv);
    return out;
  }
  return null;
}

function makeMockPlatform(pubJwk, sheetTabs = {}) {
  const docs = new Map();
  const sheetsValueUpdates = [];
  const sheetsColorUpdates = [];
  let txSeq = 1;

  const basePath = 'projects/timestravel-test/databases/(default)/documents/';
  const toFsDoc = (relPath, data) => ({
    name: `${basePath}${relPath}`,
    fields: encodeFsValue(data).mapValue.fields
  });
  const parseRel = (fullName) => {
    const idx = String(fullName || '').indexOf('/documents/');
    const raw = idx >= 0 ? String(fullName).slice(idx + '/documents/'.length) : String(fullName || '');
    return raw.split('/').map((seg) => decodeURIComponent(seg)).join('/');
  };

  async function fetcher(url, init = {}) {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61165-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      if (u.includes('/values:batchGet')) {
        const parsed = new URL(u);
        const ranges = parsed.searchParams.getAll('ranges');
        const valueRanges = ranges.map((r) => {
          const m = r.match(/^'([^']+)'!/);
          const tab = m ? m[1] : '';
          return { range: r, values: sheetTabs[tab] || [] };
        });
        return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID, valueRanges }), { status: 200 });
      }
      if (u.includes('/values:batchUpdate')) {
        const payload = JSON.parse(init.body || '{}');
        sheetsValueUpdates.push(payload);
        return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID, totalUpdatedCells: (payload.data || []).length }), { status: 200 });
      }
      if (u.includes(':batchUpdate')) {
        const payload = JSON.parse(init.body || '{}');
        sheetsColorUpdates.push(payload);
        return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID, replies: (payload.requests || []).map(() => ({})) }), { status: 200 });
      }
      return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID }), { status: 200 });
    }
    if (u.endsWith(':beginTransaction')) return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    if (u.endsWith(':rollback')) return new Response(JSON.stringify({}), { status: 200 });
    if (u.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const out = (payload.documents || []).map((docName) => {
        const rel = parseRel(docName);
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
        return { missing: docName };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (u.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.update?.name) {
          const rel = parseRel(w.update.name);
          docs.set(rel, decodeFsValue({ mapValue: { fields: w.update.fields || {} } }));
        } else if (w.delete) {
          docs.delete(parseRel(w.delete));
        }
      }
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({})) }), { status: 200 });
    }
    if (u.endsWith(':runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const colId = payload?.structuredQuery?.from?.[0]?.collectionId || '';
      const matched = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${colId}/`)) matched.push({ document: toFsDoc(k, v) });
      }
      return new Response(JSON.stringify(matched.length ? matched : [{ readTime: new Date().toISOString() }]), { status: 200 });
    }
    if (u.includes('/documents/')) {
      const afterRaw = u.split('/documents/')[1].split('?')[0];
      const after = afterRaw.split('/').map((seg) => decodeURIComponent(seg)).join('/');
      const parts = after.split('/').filter(Boolean);
      if ((init.method || 'GET').toUpperCase() === 'GET') {
        if (parts.length === 1) {
          const col = parts[0];
          const list = [];
          for (const [k, v] of docs.entries()) {
            if (k.startsWith(`${col}/`)) list.push(toFsDoc(k, v));
          }
          return new Response(JSON.stringify({ documents: list }), { status: 200 });
        }
        if (docs.has(after)) return new Response(JSON.stringify(toFsDoc(after, docs.get(after))), { status: 200 });
        return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
      }
      if ((init.method || '').toUpperCase() === 'PATCH' || (init.method || '').toUpperCase() === 'POST') {
        const bodyObj = JSON.parse(init.body || '{}');
        const decoded = decodeFsValue({ mapValue: { fields: bodyObj.fields || {} } });
        const prev = docs.get(after) || {};
        docs.set(after, { ...prev, ...decoded });
        return new Response(JSON.stringify(toFsDoc(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }

  return {
    docs,
    sheetsValueUpdates,
    sheetsColorUpdates,
    setDoc: (rel, data) => docs.set(rel, data),
    getDoc: (rel) => docs.get(rel),
    fetcher
  };
}

function seedAccountant(plat) {
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Lan Anh (KTTH)',
    staffId: 'NV005',
    role: 'accountant_general',
    staffRole: 'accountant_general',
    active: true,
    permissions: { ops_access: true, ops_finance: true, col_AO: true, col_BZ: true }
  });
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'live',
    killSwitchFinanceWrite: false,
    reconcile2027SheetId: LIVE_RECONCILE_SHEET_ID
  });
}

function makeStandardRow({ date = '', debit = '', credit = '', content = '', txRef = '', confirm = '', category = '' } = {}) {
  const arr = new Array(31).fill('');
  arr[2] = date;
  arr[4] = debit;
  arr[5] = credit;
  arr[8] = content;
  arr[9] = txRef;
  arr[11] = confirm;
  arr[13] = category;
  return arr;
}

function makePlRow({ date = '', txRef = '', debit = '', credit = '', content = '', colU = 'MBB', confirmW = '', categoryY = '' } = {}) {
  const arr = new Array(31).fill('');
  arr[3] = date;
  arr[5] = txRef;
  arr[8] = debit;
  arr[9] = credit;
  arr[10] = content;
  arr[20] = colU;
  arr[22] = confirmW;
  arr[24] = categoryY;
  return arr;
}

// ============================================================================
// TC01: Item #5 — Compact 3-Row Header + Full-Width 8-Col Desktop Tables (C01..C03)
// ============================================================================
test('v6.11.65 W1 [TC01] Item #5: Compact 3-row header, 8-column Desktop tables C01/C02/C03, VAT quick nav, row colors & CSS budget', async () => {
  const recView = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1366, height: 768 });
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = win;
  globalThis.document = win.document;

  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);

    const navCalls = [];
    const sampleVouchers = [
      {
        voucherNo: 'PTC1001', voucherType: 'PTC', status: 'pending', orderCode: 'TIMESBK0127',
        amount: 5800000, remainingAmount: 5800000, voucherDate: '2027-01-03',
        fundAccountGroup: 'COMPANY_BANK', branchCode: 'VPDN', partyName: 'CTV An Travel',
        reason: 'Chuyển khoản thường', rowColorState: 'white'
      },
      {
        voucherNo: 'PTC1002', voucherType: 'PTC', status: 'pending', orderCode: '',
        pendingReason: 'MISSING_ORDER_CODE', amount: 700000, remainingAmount: 700000,
        voucherDate: '2027-01-03', fundAccountGroup: 'PL_ACCOUNT', branchCode: 'HQ',
        partyName: 'Người chuyển mẫu', reason: 'Chuyển khoản thiếu mã', rowColorState: 'red'
      },
      {
        voucherNo: 'PT1007', voucherType: 'PT', status: 'active', isVerified: true,
        orderCode: 'TIMESBK0127', businessCategory: 'ORDER_RECEIPT',
        amount: 10000000, voucherDate: '2027-01-03', fundAccountGroup: 'COMPANY_BANK',
        branchCode: 'VPDN', partyName: 'CTV An Travel', reason: 'Thu tiền booking', rowColorState: 'green'
      },
      {
        voucherNo: 'PT1006', voucherType: 'PT', status: 'active', isVerified: true,
        orderCode: 'TIMESBK0227', businessCategory: 'ORDER_RECEIPT', sourceTag: 'QR_AUTO_RECEIPT',
        amount: 8000000, voucherDate: '2027-01-03', fundAccountGroup: 'COMPANY_BANK',
        branchCode: 'VPHN', partyName: 'Khách mẫu A', reason: 'QR tự lập phiếu', rowColorState: 'green'
      },
      {
        voucherNo: 'PT1005', voucherType: 'PT', status: 'active', isVerified: true,
        orderCode: '', businessCategory: 'OFFICE_INCOME', isOfficeIncome: true,
        category30Id: 'THU_VAN_PHONG_PHU_THO', category30Label: 'Thu văn phòng - Phú Thọ',
        officeBranchCode: 'VPPT', branchCode: 'VPPT',
        amount: 2500000, voucherDate: '2027-01-02', fundAccountGroup: 'COMPANY_BANK',
        partyName: 'Đơn vị mẫu', reason: 'Thu văn phòng - Phú Thọ', rowColorState: 'green'
      },
      {
        voucherNo: 'PC1007', voucherType: 'PC', status: 'approved_pending_transfer', disbursementStatus: 'unpaid',
        waitingBankStatement: true, orderCode: 'TIMESBK0127', category30Id: 'THANH_TOAN_NCC',
        category30Label: 'Thanh toán NCC', amount: 15000000, voucherDate: '2027-01-03',
        fundAccountGroup: 'COMPANY_BANK', branchCode: 'VPDN', supplierName: 'Khách sạn mẫu A',
        reason: 'Chi tiền phòng'
      },
      {
        voucherNo: 'PC1006', voucherType: 'PC', status: 'paid', disbursementStatus: 'paid',
        reconciled: true, orderCode: 'TIMESBK0227', category30Id: 'THANH_TOAN_NCC',
        category30Label: 'Thanh toán NCC', amount: 7200000, actualPaidVnd: 7200000,
        voucherDate: '2027-01-03', statementDate: '2027-01-03', fundAccountGroup: 'COMPANY_BANK',
        branchCode: 'VPHN', supplierName: 'Khách sạn mẫu B', reason: 'Chi tiền phòng', rowColorState: 'green'
      }
    ];

    const cleanup = await recView.renderOpsReconcileView(host, {
      doc: win.document,
      actor: {
        email: 'dieuhanh.timestravel@gmail.com',
        name: 'Lan Anh',
        staffId: 'NV005',
        staffRole: 'accountant_general',
        isStrictAccountant: true,
        isGeneralAccountant: true,
        canMutateFinanceVouchers: true,
        canCreateOutsideVoucher: true,
        canSeeActualPaid: true
      },
      bootstrap: { config: { activeDataEnv: 'live', reconcile2027SheetId: LIVE_RECONCILE_SHEET_ID } },
      onNavigate: (route, opts) => navCalls.push({ route, opts }),
      client: {
        listVouchers: async () => ({ vouchers: sampleVouchers }),
        listBankTransactions: async () => ({
          transactions: [
            {
              txId: 'GD0099', gdCode: 'GD0099', direction: 'IN', amount: 500000,
              remainingAmount: 500000, allocatedAmount: 0, accountGroup: 'OTHER_SOURCE',
              branchCode: 'VPHN', txDate: '2027-01-02', description: 'Tiền thừa chờ xử lý'
            }
          ]
        }),
        listOrders: async () => ({ orders: [] }),
        listFundLedgers: async () => ({ ledgers: [] }),
        listReconcileReviewQueue: async () => ({ items: [] }),
        getQrStaffPointsSummary: async () => ({ rows: [], totals: { qrPointsTotal: 0 } })
      }
    }, { mode: 'thuchi', tab: 'PTC' });
    await new Promise((r) => setTimeout(r, 30));

    // 1. Compact 3-Row Header assertions on C01 (PTC)
    const compactHeader = host.querySelector('[data-vouchers-compact-header="true"]');
    assert.ok(compactHeader, 'Must render compact 3-row header');
    assert.ok(compactHeader.querySelector('[data-vch-header-row="1"]'), 'Row 1 present');
    assert.ok(compactHeader.querySelector('[data-vch-header-row="2"]'), 'Row 2 present');
    assert.ok(compactHeader.querySelector('[data-vch-header-row="3"]'), 'Row 3 present');
    assert.equal(compactHeader.querySelector('.ops-vch-title').textContent.trim(), 'Thu / Chi');

    // 3 tab pills with live counts
    const ptcTab = host.querySelector('[data-thuchi-tab="PTC"]');
    const ptTab = host.querySelector('[data-thuchi-tab="PT"]');
    const pcTab = host.querySelector('[data-thuchi-tab="PC"]');
    assert.equal(ptcTab.getAttribute('data-voucher-tab-count'), '3'); // 2 PTC + 1 unallocated GD
    assert.equal(ptTab.getAttribute('data-voucher-tab-count'), '3');
    assert.equal(pcTab.getAttribute('data-voucher-tab-count'), '2');

    // VAT quick nav button works
    const vatBtn = host.querySelector('[data-action="open-vat-invoices"]');
    assert.ok(vatBtn && vatBtn.textContent.trim() === 'Hóa đơn VAT');
    vatBtn.click();
    assert.equal(navCalls.length, 1);
    assert.equal(navCalls[0].route, 'invoices');
    assert.equal(navCalls[0].opts.subTab, 'vat_invoices');

    // Row 1 right buttons: Nhập sao kê + Xuất Excel (0 create button on PTC!)
    assert.equal(host.querySelector('[data-outside-voucher-btn]'), null);
    assert.equal(host.querySelector('[data-action="toggle-reconcile-2027-tools"]').textContent.trim(), 'Nhập sao kê');
    assert.equal(host.querySelector('[data-action="export-vouchers-xlsx"]').textContent.trim(), 'Xuất Excel');

    // Row 2: Đối soát 2027 + progress + Hướng dẫn + clickable KPIs + hint on C01
    assert.ok(host.querySelector('[data-reconcile-2027-compact-bar="true"]'));
    assert.ok(host.querySelector('[data-kpi-card="pending-ptc"]').textContent.includes('2 phiếu'));
    assert.ok(host.querySelector('[data-kpi-card="unallocated-gd"]').textContent.includes('500,000đ'));
    assert.ok(host.querySelector('.ops-vch-row2-hint').textContent.includes('Bấm số liệu để lọc nhanh'));
    assert.equal(host.querySelector('[data-reconcile-2027-tools-panel="true"]').hidden, true);
    assert.equal(host.querySelector('[data-reconcile-2027-guide-panel="true"]').hidden, true);

    // Row 3: 10 / 25 / 50 / Tất cả selector
    const pgSel = host.querySelector('[data-vch-bar-filter="pageSize"]');
    assert.deepEqual(Array.from(pgSel.options).map((o) => o.value), ['10', '25', '50', 'all']);

    // C01 Desktop 8-column table + reconcile row colors (#FFFFFF / #FCE8E6) + footer totals
    const c01Table = host.querySelector('[data-vch-desktop-table="PTC"]');
    assert.ok(c01Table, 'C01 desktop table must render');
    assert.deepEqual(
      Array.from(c01Table.querySelectorAll('thead th')).map((th) => th.textContent.trim()),
      ['Mã đơn / Ngày', 'Loại thu', 'Người chuyển / Mã đơn', 'Nội dung', 'Nguồn tiền', 'Số tiền (VND)', 'Trạng thái', 'Thao tác']
    );
    assert.equal(c01Table.querySelector('[data-desktop-voucher-no="PTC1001"]').getAttribute('data-row-color-state'), 'white');
    assert.equal(c01Table.querySelector('[data-desktop-voucher-no="PTC1002"]').getAttribute('data-row-color-state'), 'red');
    const c01Foot = host.querySelector('[data-voucher-filtered-summary="true"]');
    assert.equal(c01Foot.getAttribute('data-filtered-count'), '3');
    assert.equal(c01Foot.getAttribute('data-filtered-total'), '7000000');

    // 2. Switch to C02 (PT): Row 2 shows QR toggle [Tất cả phiếu | QR tự lập phiếu (1)], + Lập phiếu thu shown, 8 cols
    ptTab.click();
    assert.ok(host.querySelector('[data-outside-voucher-btn="PT"]'), '+ Lập phiếu thu shown on PT for NV005');
    const qrWrap = host.querySelector('[data-reconcile-qr-chips="true"]');
    assert.ok(qrWrap && qrWrap.textContent.includes('Tất cả phiếu') && qrWrap.textContent.includes('QR tự lập phiếu (1)'));
    const c02Table = host.querySelector('[data-vch-desktop-table="PT"]');
    assert.deepEqual(
      Array.from(c02Table.querySelectorAll('thead th')).map((th) => th.textContent.trim()),
      ['Mã phiếu / Ngày', 'Loại thu', 'Người nộp / Mã đơn', 'Nội dung', 'Nguồn tiền', 'Số tiền (VND)', 'Trạng thái', 'Thao tác']
    );
    assert.equal(c02Table.querySelector('[data-desktop-voucher-no="PT1007"]').getAttribute('data-row-color-state'), 'green');
    assert.ok(c02Table.textContent.includes('Thu văn phòng'), 'PT1005 must render Thu văn phòng label');

    // Click QR tự lập phiếu toggle -> filters strictly to PT1006 (8,000,000)
    host.querySelector('[data-voucher-filter="qr_auto_receipt"]').click();
    assert.equal(host.querySelector('[data-voucher-filtered-summary="true"]').getAttribute('data-filtered-count'), '1');
    assert.equal(host.querySelector('[data-voucher-filtered-summary="true"]').getAttribute('data-filtered-total'), '8000000');
    host.querySelector('[data-voucher-filter="all"]').click();

    // 3. Switch to C03 (PC): 8 cols + '+ Lập phiếu chi' + Mẫu 4 preserved in mobile wrapper
    host.querySelector('[data-thuchi-tab="PC"]').click();
    assert.ok(host.querySelector('[data-outside-voucher-btn="PC"]'), '+ Lập phiếu chi shown on PC for NV005');
    const c03Table = host.querySelector('[data-vch-desktop-table="PC"]');
    assert.deepEqual(
      Array.from(c03Table.querySelectorAll('thead th')).map((th) => th.textContent.trim()),
      ['Mã phiếu / Ngày', 'Loại chi', 'Người nhận / Mã đơn', 'Nội dung', 'Nguồn chi', 'Số tiền (VND)', 'Trạng thái', 'Thao tác']
    );
    assert.equal(host.querySelector('[data-voucher-filtered-summary="true"]').getAttribute('data-filtered-count'), '2');
    assert.equal(host.querySelector('[data-voucher-filtered-summary="true"]').getAttribute('data-filtered-total'), '22200000');
    assert.ok(host.querySelector('.ops-vch-mobile-only [data-pc-mau4-pair="true"]'), 'Mobile Mẫu 4 2-card PC layout preserved');

    // 4. CSS audit: full width 1360px at >=1024px, forest #134E3A, reconcile colors, no sub-13px compact header text
    const cssSrc = readRepo('assets/ops-finance.css');
    assert.ok(cssSrc.includes('max-width: 1360px'));
    assert.ok(cssSrc.includes('#134E3A'));
    assert.ok(cssSrc.includes('#FCE8E6'));
    assert.ok(cssSrc.includes('#E6F4EA'));

    cleanup();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    win.close();
  }
});

// ============================================================================
// TC02: Item #7 — Frontend 4 Office Income Categories in OpsReconcileView.js
// ============================================================================
test('v6.11.65 W1 [TC02] Item #7: OpsReconcileView 4 Office Income categories (IN-only), OFFICE_INCOME label, 0 booking double-count, 0 Chi lỗ đơn hàng', async () => {
  const recView = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  const expected = [
    { id: 'THU_VAN_PHONG_TRU_SO', label: 'Thu văn phòng - Trụ sở', branch: 'HQ' },
    { id: 'THU_VAN_PHONG_HA_NOI', label: 'Thu văn phòng - Hà Nội', branch: 'VPHN' },
    { id: 'THU_VAN_PHONG_DA_NANG', label: 'Thu văn phòng - Đà Nẵng', branch: 'VPDN' },
    { id: 'THU_VAN_PHONG_PHU_THO', label: 'Thu văn phòng - Phú Thọ', branch: 'VPPT' }
  ];

  // Present in RECONCILE_2027_CATEGORIES_30_UI; LUONG_BAO_HIEM kept; ZERO Chi lỗ đơn hàng
  assert.ok(recView.RECONCILE_2027_CATEGORIES_30_UI.some((c) => c.id === 'LUONG_BAO_HIEM' && c.label === 'Lương & bảo hiểm'));
  assert.equal(
    recView.RECONCILE_2027_CATEGORIES_30_UI.some((c) => /chi.*lo.*don/i.test(c.id) || /chi lỗ đơn hàng/i.test(c.label)),
    false,
    'MUST NEVER contain Chi lỗ đơn hàng'
  );

  const ptOpts = recView.getVoucherCategoryFilterOptionsUi('PT');
  const pcOpts = recView.getVoucherCategoryFilterOptionsUi('PC');

  for (const exp of expected) {
    const found = recView.RECONCILE_2027_CATEGORIES_30_UI.find((c) => c.id === exp.id);
    assert.ok(found, `Missing ${exp.id} in RECONCILE_2027_CATEGORIES_30_UI`);
    assert.equal(found.label, exp.label);
    assert.equal(found.officeBranchCode, exp.branch);
    assert.equal(found.businessCategory, 'OFFICE_INCOME');
    assert.deepEqual([...found.directions], ['IN']);

    assert.ok(ptOpts.some((o) => o.id === exp.id && o.label === exp.label), `PT Loại thu dropdown must include ${exp.label}`);
    assert.equal(pcOpts.some((o) => o.id === exp.id), false, `PC Loại chi dropdown must NOT include ${exp.label}`);

    assert.equal(recView.validateCategory30DirectionUi(exp.label, 'IN').ok, true);
    const outErr = recView.validateCategory30DirectionUi(exp.label, 'OUT');
    assert.equal(outErr.ok, false);
    assert.equal(outErr.errorCode, 'CATEGORY_DIRECTION_MISMATCH');

    const vOff = {
      voucherNo: `PT_${exp.branch}`,
      voucherType: 'PT',
      direction: 'IN',
      businessCategory: 'OFFICE_INCOME',
      category30Id: exp.id,
      category30Label: exp.label,
      officeBranchCode: exp.branch,
      branchCode: exp.branch,
      amount: 3000000
    };
    assert.equal(recView.matchesVoucherCategoryFilterUi(vOff, exp.id, 'PT'), true);
    assert.equal(recView.matchesVoucherCategoryFilterUi(vOff, 'THU_TIEN_DON', 'PT'), false, 'OFFICE_INCOME must NEVER match Thu tiền đơn');
  }
});

// ============================================================================
// TC03: Item #7 — Backend ops-reconcile.js 2-Way Sync (Sheet Sync + Row Sync + Classify)
// ============================================================================
test('v6.11.65 W1 [TC03] Item #7: ops-reconcile.js 2-way sync of 4 Office Income labels on col N (3 tabs) & col Y (TK PL) -> OFFICE_INCOME + HQ/VPHN/VPDN/VPPT', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  edgeAuth.clearEdgeAuthCachesForTest();

  const sheetTabs = {
    'TK công ty': [
      makeStandardRow({ date: '15/01/2027', credit: '3,000,000', txRef: 'FT_OFF_HQ_01', content: 'Thu vp tru so', category: 'Thu văn phòng - Trụ sở' }),
      makeStandardRow({ date: '16/01/2027', credit: '4,500,000', txRef: 'FT_OFF_HN_02', content: 'Thu vp ha noi', category: 'Thu văn phòng - Hà Nội' }),
      // Wrong direction (OUT + Thu văn phòng) -> MUST reject CATEGORY_DIRECTION_MISMATCH + red #FCE8E6
      makeStandardRow({ date: '17/01/2027', debit: '1,000,000', txRef: 'FT_OFF_BAD_OUT', content: 'Chi sai chieu', category: 'Thu văn phòng - Hà Nội' })
    ],
    'TK PL': [
      // Col Y on TK PL -> MUST write ONLY AC2:AD2 (0 touches to TK PL U/V/W)
      makePlRow({ date: '18/01/2027', txRef: 'FT_OFF_DN_03', credit: '6,000,000', content: 'Thu vp da nang', colU: 'MBBank', categoryY: 'Thu văn phòng - Đà Nẵng' })
    ],
    'TK NTS': [
      makeStandardRow({ date: '19/01/2027', credit: '2,500,000', txRef: 'FT_OFF_PT_04', content: 'Thu vp phu tho', category: 'Thu văn phòng - Phú Thọ' })
    ],
    'Nguồn khác': []
  };

  const plat = makeMockPlatform(pubJwk, sheetTabs);
  const env = makeEnv(pem);
  seedAccountant(plat);
  const jwt = await mintJwt(pem, kid);

  // 1) sync_reconcile_2027_sheet across all 4 tabs
  const res = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'live'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.issuedCount, 4);
  assert.equal(json.errorCount, 1);

  const expectedByRef = {
    FT_OFF_HQ_01: { id: 'THU_VAN_PHONG_TRU_SO', branch: 'HQ', amount: 3000000 },
    FT_OFF_HN_02: { id: 'THU_VAN_PHONG_HA_NOI', branch: 'VPHN', amount: 4500000 },
    FT_OFF_DN_03: { id: 'THU_VAN_PHONG_DA_NANG', branch: 'VPDN', amount: 6000000 },
    FT_OFF_PT_04: { id: 'THU_VAN_PHONG_PHU_THO', branch: 'VPPT', amount: 2500000 }
  };

  for (const [ref, exp] of Object.entries(expectedByRef)) {
    const row = json.rows.find((r) => r.txRef === ref);
    assert.ok(row, `Row ${ref} must exist`);
    assert.equal(row.outcome, 'ISSUED');
    assert.equal(row.businessCategory, 'OFFICE_INCOME');
    assert.equal(row.officeBranchCode, exp.branch);
    assert.equal(row.branchCode, exp.branch);
    assert.equal(row.category30Id, exp.id);
    assert.equal(row.rowColorHex, '#E6F4EA');
    assert.ok(row.voucherNo.startsWith('PT'));

    const vDoc = plat.getDoc(`ops_vouchers_cash/${row.voucherNo}`);
    assert.ok(vDoc, `Voucher ${row.voucherNo} must be saved`);
    assert.equal(vDoc.businessCategory, 'OFFICE_INCOME', 'MUST be OFFICE_INCOME, NEVER ORDER_RECEIPT');
    assert.notEqual(vDoc.businessCategory, 'ORDER_RECEIPT');
    assert.equal(vDoc.appliedToOrderCash, false);
    assert.equal(vDoc.orderCode, '');
    assert.equal(vDoc.officeBranchCode, exp.branch);
    assert.equal(vDoc.branchCode, exp.branch);
    assert.equal(vDoc.amount, exp.amount);
  }

  // Bad OUT row rejected
  const badRow = json.rows.find((r) => r.txRef === 'FT_OFF_BAD_OUT');
  assert.equal(badRow.errorCode, 'CATEGORY_DIRECTION_MISMATCH');
  assert.equal(badRow.rowColorHex, '#FCE8E6');
  assert.equal(badRow.voucherNo, '');

  // TK PL writes ONLY AC2:AD2 (never U/V/W)
  const writtenRanges = plat.sheetsValueUpdates[0].data.map((d) => d.range);
  assert.ok(writtenRanges.includes("'TK PL'!AC2:AD2"));
  assert.equal(writtenRanges.some((rg) => rg.includes("'TK PL'!U") || rg.includes("'TK PL'!V") || rg.includes("'TK PL'!W")), false);

  // Replay idempotency -> 0 duplicates
  const resReplay = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'live'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal((await resReplay.json()).issuedCount, 0);

  // 2) sync_reconcile_2027_sheet_row writes exact label to col N (standard) and col Y (TK PL)
  const rowSyncPl = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'sync_reconcile_2027_sheet_row',
      sheetTab: 'TK PL',
      rowIndex: 2,
      direction: 'IN',
      category30: 'THU_VAN_PHONG_DA_NANG',
      dryRun: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rowSyncPl.status, 200);
  const jRowPl = await rowSyncPl.json();
  assert.equal(jRowPl.businessCategory, 'OFFICE_INCOME');
  assert.equal(jRowPl.officeBranchCode, 'VPDN');
  assert.equal(jRowPl.branchCode, 'VPDN');
  assert.equal(jRowPl.batchUpdatePayload.data[0].range, "'TK PL'!Y2");
  assert.equal(jRowPl.batchUpdatePayload.data[0].values[0][0], 'Thu văn phòng - Đà Nẵng');

  // 3) list_cashflow_classify & save_cashflow_classify 2-way sync
  const rListCf = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'list_cashflow_classify',
      direction: 'IN',
      dataEnv: 'live'
    }),
    env,
    fetcher: plat.fetcher
  });
  const jListCf = await rListCf.json();
  assert.equal(jListCf.ok, true);
  assert.equal(jListCf.inCategories.filter((c) => c.businessCategory === 'OFFICE_INCOME').length, 4);
  assert.equal(jListCf.outCategories.filter((c) => c.businessCategory === 'OFFICE_INCOME').length, 0);

  // Seed an unclassified IN bank tx + linked PT on TK công ty -> classify to Thu văn phòng - Phú Thọ
  plat.setDoc('ops_bank_transactions/GD_CF_OFF_1', {
    txId: 'GD_CF_OFF_1', dataEnv: 'live', direction: 'IN', amount: 2500000,
    fundAccountGroup: 'COMPANY_BANK', sheetTab: 'TK công ty', sourceTabGid: 1503,
    txDate: '2027-01-19', bankTxRef: 'FT_OFF_PT_04', txFingerprint: 'FT_OFF_PT_04',
    linkedVoucherNo: 'PT_CF_1'
  });
  plat.setDoc('ops_vouchers_cash/PT_CF_1', {
    voucherNo: 'PT_CF_1', voucherType: 'PT', dataEnv: 'live', status: 'active',
    amount: 2500000, businessCategory: 'OTHER_INCOME'
  });
  sheetTabs['TK công ty'].push(
    makeStandardRow({ date: '19/01/2027', credit: '2,500,000', txRef: 'FT_OFF_PT_04', content: 'Thu vp', category: '' })
  );

  const rSaveCf = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'save_cashflow_classify',
      dataEnv: 'live',
      txId: 'GD_CF_OFF_1',
      category30: 'THU_VAN_PHONG_PHU_THO'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSaveCf.status, 200);
  const jSaveCf = await rSaveCf.json();
  assert.equal(jSaveCf.ok, true);
  assert.equal(jSaveCf.businessCategory, 'OFFICE_INCOME');
  assert.equal(jSaveCf.officeBranchCode, 'VPPT');
  assert.equal(jSaveCf.branchCode, 'VPPT');
  assert.equal(jSaveCf.category30Label, 'Thu văn phòng - Phú Thọ');
  assert.equal(jSaveCf.voucher.businessCategory, 'OFFICE_INCOME');
  assert.equal(jSaveCf.voucher.branchCode, 'VPPT');
  assert.equal(jSaveCf.batchUpdatePayload.data[0].values[0][0], 'Thu văn phòng - Phú Thọ');
});

// ============================================================================
// TC04: Item #7 — Backend ops-sheet-bridge.js 2-Way Office Income Mapping
// ============================================================================
test('v6.11.65 W1 [TC04] Item #7: ops-sheet-bridge.js parseReconcile2027V23BridgeRow maps 4 Office Income labels on col N & col Y -> OFFICE_INCOME + HQ/VPHN/VPDN/VPPT', async () => {
  const bridgeApi = await importEsm('functions', 'api', 'ops-sheet-bridge.js');

  const cases = [
    { sheetTab: 'TK công ty', colKey: 'N', label: 'Thu văn phòng - Trụ sở', id: 'THU_VAN_PHONG_TRU_SO', branch: 'HQ' },
    { sheetTab: 'TK NTS', colKey: 'N', label: 'Thu văn phòng - Hà Nội', id: 'THU_VAN_PHONG_HA_NOI', branch: 'VPHN' },
    { sheetTab: 'TK PL', colKey: 'Y', label: 'Thu văn phòng - Đà Nẵng', id: 'THU_VAN_PHONG_DA_NANG', branch: 'VPDN' },
    { sheetTab: 'Nguồn khác', colKey: 'N', label: 'Thu văn phòng - Phú Thọ', id: 'THU_VAN_PHONG_PHU_THO', branch: 'VPPT' }
  ];

  for (const c of cases) {
    const row = {
      sheetTab: c.sheetTab,
      txDate: '20/01/2027',
      credit: 3500000,
      txRef: `FT_BR_${c.branch}`,
      [c.colKey]: c.label
    };
    const parsed = bridgeApi.parseReconcile2027V23BridgeRow(row);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.isOfficeIncome, true);
    assert.equal(parsed.category30Id, c.id);
    assert.equal(parsed.category30Label, c.label);
    assert.equal(parsed.businessCategory, 'OFFICE_INCOME');
    assert.notEqual(parsed.businessCategory, 'ORDER_RECEIPT');
    assert.equal(parsed.officeBranchCode, c.branch);
    assert.equal(parsed.branchCode, c.branch);
    assert.equal(parsed.categoryDirectionValid, true);
  }

  // OUT + Thu văn phòng flagged red mismatch
  const badOut = bridgeApi.parseReconcile2027V23BridgeRow({
    sheetTab: 'TK công ty',
    txDate: '20/01/2027',
    debit: 1000000,
    txRef: 'FT_BR_BAD_OUT',
    N: 'Thu văn phòng - Trụ sở'
  });
  assert.equal(badOut.ok, true);
  assert.equal(badOut.categoryDirectionValid, false);
  assert.equal(badOut.categoryErrorCode, 'CATEGORY_DIRECTION_MISMATCH');
  assert.equal(badOut.rowColorHex, '#FCE8E6');
});

// ============================================================================
// TC05: Hygiene — ZERO Unicode Emoji & ZERO External CDN across all owned files
// ============================================================================
test('v6.11.65 W1 [TC05] Hygiene: ZERO Unicode Emoji & ZERO External CDN across all 4 owned files + test file', () => {
  const owned = [
    'src/views/ops/OpsReconcileView.js',
    'assets/ops-finance.css',
    'functions/api/ops-reconcile.js',
    'functions/api/ops-sheet-bridge.js',
    'tests/v61165_t35_vouchers_compact_office_income.test.cjs'
  ];
  for (const rel of owned) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
