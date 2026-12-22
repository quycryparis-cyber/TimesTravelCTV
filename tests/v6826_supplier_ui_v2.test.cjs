'use strict';

/**
 * v6.8.26 BATCH3 — Mục #19 Chi tiết NCC Mobile V2 & Mục #18/#21 Giao diện danh sách NCC
 * Tests:
 *  - #18 UI: short code only (KS001...), hide long facilityId/UUID, "Xem trước ánh xạ mã NCC" modal (CHƯA đụng cột A)
 *  - #21 UI: 6 Price Sheet statuses + "Chưa làm giá" quick filter + Sales read-only vs Founder/Manager/Product toggle
 *  - #19 UI: Compact header, 1-line Email đặt phòng +n CC, STRICTLY 1 close button (×), Sửa hồ sơ -> Cấu hình quỹ
 *  - #19 Stats: 1 Kỳ selector (Tháng/Quý/Năm/Khoảng tùy chọn via 1-box DateRangePicker allowSameDay) + 3 horizontal buttons (Check-in | Check-out | Ngày đặt)
 *  - #19 Fund: Independent Fund Period, 31/03-03/04 night split (1 Q1 + 2 Q2), 3 columns Đã bán | Đang giữ | Còn lại, Top Account volume-only, No-target "Chưa có chỉ tiêu"
 *  - #19 Security: Compact orders + "Xem tất cả đơn >", ZERO NET/payment/guest PII leaks
 *  - Hygiene: Zero Emoji, Zero CDN on OpsSuppliersView.js & ops-suppliers-commit.css
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, { timeout = 2500, step = 15, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    let val;
    try { val = fn(); } catch (_) { val = false; }
    if (val) return val;
    if (Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

function makeSuppliersFixture() {
  return [
    {
      supplierCode: 'KS0001',
      shortSupplierCode: 'KS001',
      legacySupplierCode: 'NCC-000001',
      facilityId: 'fac-uuid-9876543210-secret-an-hai',
      name: 'An Hải Riverside Resort',
      serviceType: 'hotel',
      region: 'Đà Nẵng',
      bookingEmail: 'rsvn@anhai.vn',
      bookingCcEmails: ['dos@anhai.vn', 'sales@anhai.vn'],
      emailVerified: true,
      fundGroups: ['commit', 'quy_om'],
      hasCommit: true,
      hasQuyOm: true,
      priceSheetStatus: 'HAS_PRICE_SHEET',
      priceSheetUrl: 'https://sheets.timestravel.vn/ks001'
    },
    {
      supplierCode: 'KS0002',
      shortSupplierCode: 'KS002',
      facilityId: 'fac-uuid-222222-not-priced',
      name: 'Biển Xanh Hotel',
      serviceType: 'hotel',
      region: 'Nha Trang',
      bookingEmail: '',
      bookingCcEmails: [],
      fundGroups: ['top_account'],
      hasTopAccount: true,
      priceSheetStatus: 'NOT_PRICED_YET'
    },
    {
      supplierCode: 'KS0003',
      shortSupplierCode: 'KS003',
      facilityId: '',
      name: 'Namia River Retreat',
      serviceType: 'hotel',
      region: 'Hội An',
      bookingEmail: 'book@namia.vn',
      fundGroups: ['commit'],
      hasCommit: true,
      priceSheetStatus: 'PRICED_UNLINKED'
    },
    {
      supplierCode: 'KS0004',
      shortSupplierCode: 'KS004',
      facilityId: 'fac-uuid-444444-expired',
      name: 'Silk Path Huế',
      serviceType: 'hotel',
      region: 'Huế',
      bookingEmail: 'rsvn@silkpath.vn',
      fundGroups: ['commit'],
      hasCommit: true,
      priceSheetStatus: 'PRICE_EXPIRED'
    },
    {
      supplierCode: 'KS0005',
      shortSupplierCode: 'KS005',
      facilityId: 'fac-uuid-555555-unknown',
      name: 'Mây Trắng Boutique',
      serviceType: 'hotel',
      region: 'Đà Lạt',
      bookingEmail: 'book@maytrang.vn',
      priceSheetStatus: 'PRICE_SOURCE_UNKNOWN'
    },
    {
      supplierCode: 'XE0001',
      shortSupplierCode: 'XE001',
      facilityId: 'fac-uuid-666666-car',
      name: 'Nhà xe Miền Trung',
      serviceType: 'car',
      region: 'Đà Nẵng',
      bookingEmail: 'xe@mientrung.vn',
      noPriceNeeded: true,
      priceSheetStatus: 'NO_PRICE_NEEDED'
    }
  ];
}

function makeBoardByCode() {
  return {
    KS0001: {
      ok: true,
      canEditCommit: true,
      canApproveCommit: true,
      contract: {
        supplierCode: 'KS0001',
        hasCommitContract: true,
        totalCommitQuota: 100,
        unit: 'room',
        validFrom: '2027-01-01',
        validTo: '2027-03-31',
        approvalStatus: 'approved',
        lockBatches: [
          {
            lockId: 'LK_1',
            codeRef: 'LOCK-Q1',
            roomName: 'Deluxe Ocean',
            rooms: 2,
            checkIn: '2027-03-31',
            checkOut: '2027-04-03',
            status: 'active',
            confirmed: true
          }
        ]
      },
      reconciliation: {
        hasCommitContract: true,
        totalCommitQuota: 100,
        unit: 'room',
        actualSoldNights: 5,
        soldFromLockNights: 0,
        lockReservedNights: 6,
        lockUnsoldNights: 6,
        commitDeductedNights: 11,
        remainingCommitNights: 89
      },
      nightTrackingOrders: [
        {
          itemId: 'ORD01_i1',
          orderCode: 'TIMESBK0127',
          roomName: 'Deluxe Ocean',
          rooms: 1,
          nights: 3,
          roomNights: 3,
          checkIn: '2027-03-31',
          checkOut: '2027-04-03',
          bookingDate: '2027-03-20',
          supplierCodeRef: 'CONF-AN-HAI',
          hasCode: true,
          status: 'confirmed',
          // Sensitive fields that MUST NEVER leak into UI!
          netPrice: 3450000,
          totalNet: 10350000,
          paymentStatus: 'Đã chuyển khoản 10.350.000đ',
          bankAccount: 'VCB-007100999888',
          guestRepName: 'Nguyễn Văn Bí Mật',
          guestPhone: '0909888777',
          guestEmail: 'secret.guest@gmail.com',
          guestIdCard: '048090001234'
        },
        {
          itemId: 'ORD02_i1',
          orderCode: 'TIMESBK0227',
          roomName: 'Superior Garden',
          rooms: 1,
          nights: 2,
          roomNights: 2,
          checkIn: '2027-03-10',
          checkOut: '2027-03-12',
          bookingDate: '', // Missing bookingDate — createdAt MUST NEVER be substituted!
          createdAt: '2027-03-05T08:00:00Z',
          supplierCodeRef: 'CONF-LEGACY',
          hasCode: true,
          status: 'confirmed'
        },
        {
          itemId: 'ORD03_i1',
          orderCode: 'TIMESBK0327',
          roomName: 'Suite Pool',
          rooms: 1,
          nights: 2,
          roomNights: 2,
          checkIn: '2027-03-25',
          checkOut: '2027-03-27',
          bookingDate: '2027-03-22',
          supplierCodeRef: '',
          hasCode: false,
          status: 'waiting_supplier'
        }
      ]
    },
    KS0002: {
      ok: true,
      canEditCommit: true,
      contract: { supplierCode: 'KS0002', hasCommitContract: false, totalCommitQuota: 0, lockBatches: [] },
      reconciliation: { hasCommitContract: false, actualSoldNights: 12 },
      nightTrackingOrders: []
    },
    KS0003: {
      ok: true,
      canEditCommit: true,
      contract: { supplierCode: 'KS0003', hasCommitContract: true, totalCommitQuota: 0, quotaStatus: 'no_target', lockBatches: [] },
      reconciliation: { hasCommitContract: true, totalCommitQuota: 0, actualSoldNights: 4 },
      nightTrackingOrders: [
        {
          itemId: 'NM01_i1',
          orderCode: 'TIMESBK5027',
          roomName: 'River Villa',
          rooms: 2,
          nights: 2,
          roomNights: 4,
          checkIn: '2027-03-15',
          checkOut: '2027-03-17',
          bookingDate: '2027-03-01',
          supplierCodeRef: 'NM-CODE',
          hasCode: true,
          status: 'confirmed'
        }
      ]
    }
  };
}

async function mountSuppliersView({ actor = { isSuperAdmin: true }, suppliers = makeSuppliersFixture(), boards = makeBoardByCode() } = {}) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const updateCalls = [];
  const viewMod = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const client = {
    async listSuppliers() {
      return {
        ok: true,
        suppliers,
        ambiguousSyncQueue: [],
        totalFacilities: suppliers.length,
        codedCount: suppliers.length,
        missingBookingEmailCount: suppliers.filter((s) => !s.bookingEmail).length
      };
    },
    async getSupplierCommitBoard(code) {
      return boards[code] || { ok: true, contract: {}, reconciliation: {}, nightTrackingOrders: [] };
    },
    async updateSupplier(code, patch) {
      updateCalls.push({ code, patch });
      const target = suppliers.find((s) => s.supplierCode === code);
      if (target) Object.assign(target, patch);
      return { ok: true, supplier: target };
    },
    async upsertSupplierCommit(code, contract) {
      updateCalls.push({ action: 'upsertSupplierCommit', code, contract });
      return { ok: true };
    }
  };

  const handle = await viewMod.renderOpsSuppliersView(host, {
    doc,
    actor,
    client,
    onToast() {}
  });

  return { win, doc, host, viewMod, handle, updateCalls };
}

test('v6.8.26 [TC01] #18 Directory shows short code only (hides facilityId/UUID) + Mapping Preview modal (CHƯA đụng cột A)', async () => {
  const { doc, host, handle } = await mountSuppliersView();
  try {
    const cards = Array.from(host.querySelectorAll('.tt-sup-card'));
    assert.ok(cards.length >= 6);

    // Short code KS001 rendered; long technical facilityId MUST NOT appear in cards or table rows
    const cardText = host.querySelector('.tt-sup-cards').textContent;
    const tableText = host.querySelector('.tt-sup-table-wrap').textContent;
    assert.ok(cardText.includes('KS001'));
    assert.ok(tableText.includes('KS001'));
    assert.equal(cardText.includes('fac-uuid-9876543210-secret-an-hai'), false, 'Mobile cards must hide long technical facilityId');
    assert.equal(tableText.includes('fac-uuid-9876543210-secret-an-hai'), false, 'Desktop table must hide long technical facilityId');

    // Click "Xem trước ánh xạ mã NCC"
    const previewBtn = host.querySelector('[data-sup-action="preview-code-mapping"]');
    assert.ok(previewBtn, 'Must render "Xem trước ánh xạ mã NCC" button');
    previewBtn.click();

    const modal = await waitFor(() => doc.querySelector('[data-code-mapping-preview-modal="true"]'), { label: 'mapping preview modal' });
    await waitFor(() => modal.querySelector('[data-code-mapping-table="true"]'), { label: 'mapping preview table' });

    const modalTxt = modal.textContent;
    assert.ok(modalTxt.includes('CHƯA đụng cột A file Nguồn hàng'), 'Must clearly state column A is untouched');
    assert.ok(modalTxt.includes('fac-uuid-9876543210-secret-an-hai'), 'Mapping preview table shows facilityId');
    assert.ok(modalTxt.includes('NCC-000001'), 'Mapping preview table shows legacy code');
    assert.ok(modalTxt.includes('KS001'), 'Mapping preview table shows proposed short code');
  } finally {
    handle.destroy();
  }
});

test('v6.8.26 [TC02] #21 6 Price Sheet statuses + "Chưa làm giá" filter + Sales read-only vs Product/Manager/Founder toggle', async () => {
  // 1) Sales actor (read-only)
  const salesCtx = await mountSuppliersView({ actor: { staffRole: 'sales', isSuperAdmin: false, isManager: false, isProduct: false } });
  try {
    const statuses = Array.from(salesCtx.host.querySelectorAll('.tt-sup-table-wrap [data-price-sheet-status]'))
      .map((n) => n.getAttribute('data-price-sheet-status'));
    for (const expected of [
      'HAS_PRICE_SHEET',
      'NOT_PRICED_YET',
      'PRICED_UNLINKED',
      'PRICE_EXPIRED',
      'PRICE_SOURCE_UNKNOWN',
      'NO_PRICE_NEEDED'
    ]) {
      assert.ok(statuses.includes(expected), `Missing price sheet status badge: ${expected}`);
    }

    // HAS_PRICE_SHEET renders link
    const linkEl = salesCtx.host.querySelector('.tt-sup-table-wrap [data-price-sheet-link="true"]');
    assert.ok(linkEl && linkEl.getAttribute('href') === 'https://sheets.timestravel.vn/ks001');

    // Sales CANNOT toggle "Không cần bảng giá"
    assert.equal(
      salesCtx.host.querySelectorAll('[data-action="toggle-no-price-needed"]').length,
      0,
      'Sales must NOT see toggle button for Không cần bảng giá'
    );

    // Quick filter "Chưa làm giá"
    const notPricedBtn = salesCtx.host.querySelector('[data-price-filter="NOT_PRICED_YET"]');
    assert.ok(notPricedBtn);
    notPricedBtn.click();

    const filteredRows = salesCtx.host.querySelectorAll('.tt-sup-table-wrap tbody tr');
    assert.equal(filteredRows.length, 1);
    assert.equal(filteredRows[0].getAttribute('data-short-code'), 'KS002');
  } finally {
    salesCtx.handle.destroy();
  }

  // 2) Product actor (can toggle "Không cần bảng giá")
  const prodCtx = await mountSuppliersView({ actor: { staffRole: 'product', isProduct: true } });
  try {
    const toggleBtn = prodCtx.host.querySelector('.tt-sup-table-wrap tr[data-short-code="KS002"] [data-action="toggle-no-price-needed"]');
    assert.ok(toggleBtn, 'Product role must see toggle button for Không cần bảng giá');
    toggleBtn.click();
    await waitFor(() => prodCtx.updateCalls.length > 0, { label: 'updateSupplier noPriceNeeded' });
    assert.equal(prodCtx.updateCalls[0].code, 'KS0002');
    assert.equal(prodCtx.updateCalls[0].patch.noPriceNeeded, true);
  } finally {
    prodCtx.handle.destroy();
  }
});

test('v6.8.26 [TC03] #19 Mobile V2 Detail Header: short code, hidden facilityId, 1-line Email +n CC, STRICTLY 1 close button, Sửa hồ sơ -> Cấu hình quỹ', async () => {
  const { doc, host, handle } = await mountSuppliersView();
  try {
    const nameBtn = host.querySelector('.tt-sup-card[data-short-code="KS001"] .tt-sup-name-btn');
    assert.ok(nameBtn);
    nameBtn.click();

    const modal = await waitFor(() => doc.querySelector('[data-sup-detail-modal-v2="true"]'), { label: 'detail V2 modal' });
    await waitFor(() => modal.querySelector('[data-night-stats-section="true"]'), { label: 'detail stats rendered' });

    // Strictly 1 close button (x), NO duplicate "Đóng" button
    const closeBtns = modal.querySelectorAll('[data-sup-modal-close="true"]');
    assert.equal(closeBtns.length, 1, 'Must have strictly 1 close button (×)');
    const dongBtns = Array.from(modal.querySelectorAll('button')).filter((b) => b.textContent.trim() === 'Đóng');
    assert.equal(dongBtns.length, 0, 'Must NOT have a second "Đóng" button in footer');

    // Short code shown, long facilityId hidden
    assert.equal(modal.querySelector('[data-sup-short-code]').textContent.trim(), 'KS001');
    assert.equal(modal.textContent.includes('fac-uuid-9876543210-secret-an-hai'), false, 'Detail modal must hide long technical facilityId');

    // Strictly 1 line Email đặt phòng + 2 CC
    const emailLines = modal.querySelectorAll('[data-sup-detail-email-line="true"]');
    assert.equal(emailLines.length, 1);
    assert.ok(emailLines[0].textContent.includes('Email đặt phòng:'));
    assert.ok(emailLines[0].textContent.includes('rsvn@anhai.vn +2 CC'));

    // Click "Sửa hồ sơ" -> contains "Cấu hình quỹ"
    const editBtn = modal.querySelector('[data-sup-detail-action="edit-profile"]');
    assert.ok(editBtn);
    editBtn.click();

    const fundCfg = await waitFor(() => doc.querySelector('[data-sup-profile-fund-config="true"]'), { label: 'Cấu hình quỹ in Sửa hồ sơ' });
    assert.ok(fundCfg.textContent.includes('Cấu hình quỹ'));
  } finally {
    handle.destroy();
  }
});

test('v6.8.26 [TC04] #19 Order Stats: 3 horizontal buttons (Check-in | Check-out | Ngày đặt), 1-box Custom DateRangePicker, isolated missing data', async () => {
  const { doc, host, handle } = await mountSuppliersView();
  try {
    host.querySelector('.tt-sup-card[data-short-code="KS001"] .tt-sup-name-btn').click();
    const modal = await waitFor(() => doc.querySelector('[data-sup-detail-modal-v2="true"]'), { label: 'detail modal' });
    await waitFor(() => modal.querySelector('[data-night-stats-section="true"]'), { label: 'stats loaded' });

    // 3 horizontal visible buttons
    const basisBtns = Array.from(modal.querySelectorAll('[data-night-filter="dateBasis"] [data-date-basis]'));
    assert.deepEqual(basisBtns.map((b) => b.textContent.trim()), ['Check-in', 'Check-out', 'Ngày đặt']);

    // Click "Ngày đặt" -> TIMESBK0227 (missing bookingDate, has createdAt) MUST be isolated into missing section!
    basisBtns[2].click();
    const missSec = await waitFor(() => modal.querySelector('[data-night-missing-section="true"]'), { label: 'missing data section' });
    assert.ok(missSec.textContent.includes('1 đơn'));
    assert.ok(modal.querySelector('[data-night-metric="confirmedOrders"]').textContent.includes('1 đơn'));
    assert.ok(modal.querySelector('[data-night-metric="pendingOrders"]').textContent.includes('1 đơn'));

    // Switch Kỳ to "Khoảng tùy chọn" -> mounts 1-box DateRangePicker (allowSameDay: true)
    const periodSel = modal.querySelector('[data-night-filter="periodMode"]');
    periodSel.value = 'custom';
    periodSel.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));

    const drp = await waitFor(() => modal.querySelector('[data-night-custom-range-host="true"] [data-tt-drp="filter-range"]'), { label: '1-box DateRangePicker' });
    assert.ok(drp, 'Custom period must mount 1-box DateRangePicker with allowSameDay=true');
  } finally {
    handle.destroy();
  }
});

test('v6.8.26 [TC05] #19 Independent Fund Period, 31/03-03/04 split (1 Q1 + 2 Q2), 3 columns, Top Account volume-only, No-target "Chưa có chỉ tiêu"', async () => {
  const { doc, host, viewMod, handle } = await mountSuppliersView();
  try {
    // 1) Pure cross-period split check: 31/03 -> 03/04 = 1 night Q1 (31/03) + 2 nights Q2 (01/04, 02/04), checkout 03/04 excluded!
    const crossOrder = [{ orderCode: 'TIMESBK0127', checkIn: '2027-03-31', checkOut: '2027-04-03', rooms: 1 }];
    const q1Split = viewMod.splitClientOrderNightsByPeriod(crossOrder, '2027-01-01', '2027-03-31');
    const q2Split = viewMod.splitClientOrderNightsByPeriod(crossOrder, '2027-04-01', '2027-06-30');
    assert.equal(q1Split.totalNightsInPeriod, 1, '31/03-03/04 must have exactly 1 night in Q1');
    assert.equal(q2Split.totalNightsInPeriod, 2, '31/03-03/04 must have exactly 2 nights in Q2 (checkout 03/04 excluded)');

    // 2) KS001: Fund Period independent from Order Filter + 3 columns Đã bán | Đang giữ | Còn lại
    host.querySelector('.tt-sup-card[data-short-code="KS001"] .tt-sup-name-btn').click();
    const modal1 = await waitFor(() => doc.querySelector('[data-sup-detail-modal-v2="true"]'), { label: 'KS001 modal' });
    await waitFor(() => modal1.querySelector('[data-fund-3col="true"]'), { label: '3-col fund block' });

    assert.equal(modal1.querySelector('[data-fund-col="sold"] .tt-fund-col-k').textContent.trim(), 'Đã bán');
    assert.equal(modal1.querySelector('[data-fund-col="holding"] .tt-fund-col-k').textContent.trim(), 'Đang giữ');
    assert.equal(modal1.querySelector('[data-fund-col="remaining"] .tt-fund-col-k').textContent.trim(), 'Còn lại');

    // Change Fund Period to Quarter II / 2027 -> Q2 has 2 sold nights (01/04, 02/04) + 4 holding LOCK nights (2 rooms × 2 nights)
    const fMode = modal1.querySelector('[data-fund-period-select="true"]');
    fMode.value = 'quarter';
    fMode.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
    const fYear = modal1.querySelector('[data-fund-period-year="true"]');
    fYear.value = '2027';
    fYear.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
    const fQ = modal1.querySelector('[data-fund-period-quarter="true"]');
    fQ.value = '2';
    fQ.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));

    assert.equal(modal1.querySelector('[data-fund-col="sold"] .tt-fund-col-v').textContent.trim(), '2 đêm');
    assert.equal(modal1.querySelector('[data-fund-col="holding"] .tt-fund-col-v').textContent.trim(), '4 đêm');
    // Order stats above remain on all_year (unaffected by Fund Period change!)
    assert.equal(modal1.querySelector('[data-night-filter="periodMode"]').value, 'all_year');

    // 3) KS002: Top Account without fund config -> NO fund quota block, ONLY Top Account volume
    modal1.querySelector('[data-sup-modal-close="true"]').click();
    host.querySelector('.tt-sup-card[data-short-code="KS002"] .tt-sup-name-btn').click();
    const modal2 = await waitFor(() => doc.querySelector('[data-sup-detail-modal-v2="true"]'), { label: 'KS002 modal' });
    await waitFor(() => modal2.querySelector('[data-top-account-volume="true"]'), { label: 'Top Account volume block' });
    assert.equal(modal2.querySelector('[data-fund-quota-block="true"]'), null, 'Top Account without fund must NOT render fund quota block');
    assert.ok(modal2.querySelector('[data-sup-detail-email-line="true"]').textContent.includes('Chưa có email đặt phòng'));

    // 4) KS003 (Namia): no target quota -> shows "Chưa có chỉ tiêu", NEVER fake remaining "0 đêm"
    modal2.querySelector('[data-sup-modal-close="true"]').click();
    host.querySelector('.tt-sup-card[data-short-code="KS003"] .tt-sup-name-btn').click();
    const modal3 = await waitFor(() => doc.querySelector('[data-sup-detail-modal-v2="true"]'), { label: 'KS003 modal' });
    await waitFor(() => modal3.querySelector('[data-fund-block-state="no_target"]'), { label: 'no_target fund block' });
    assert.equal(
      modal3.querySelector('[data-fund-col="remaining"] .tt-fund-col-v').textContent.trim(),
      'Chưa có chỉ tiêu'
    );
  } finally {
    handle.destroy();
  }
});

test('v6.8.26 [TC06] #19 Compact Orders in Period + "Xem tất cả đơn >" + ZERO NET / payment / sensitive guest PII leaks', async () => {
  const { doc, host, handle } = await mountSuppliersView();
  try {
    host.querySelector('.tt-sup-card[data-short-code="KS001"] .tt-sup-name-btn').click();
    const modal = await waitFor(() => doc.querySelector('[data-sup-detail-modal-v2="true"]'), { label: 'KS001 modal' });
    await waitFor(() => modal.querySelector('[data-sup-orders-in-period="true"]'), { label: 'orders in period' });

    const viewAllBtn = modal.querySelector('[data-sup-action="view-all-orders"]');
    assert.ok(viewAllBtn && viewAllBtn.textContent.includes('Xem tất cả đơn >'));

    const allText = modal.textContent;
    assert.ok(allText.includes('TIMESBK0127'));
    assert.ok(allText.includes('Deluxe Ocean'));

    // Strictly ZERO sensitive leaks!
    for (const forbidden of [
      '3450000',
      '10350000',
      '10.350.000',
      'VCB-007100999888',
      'Đã chuyển khoản',
      'Nguyễn Văn Bí Mật',
      '0909888777',
      'secret.guest@gmail.com',
      '048090001234'
    ]) {
      assert.equal(allText.includes(forbidden), false, `Sensitive data leaked into Supplier Detail UI: ${forbidden}`);
    }
  } finally {
    handle.destroy();
  }
});

test('v6.8.26 [TC07] Zero-Emoji & Zero-CDN hygiene on OpsSuppliersView.js and ops-suppliers-commit.css', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

  for (const rel of ['src/views/ops/OpsSuppliersView.js', 'assets/ops-suppliers-commit.css']) {
    const src = read(rel);
    assert.equal(strictEmojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
