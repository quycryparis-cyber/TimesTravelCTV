'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { loadHappyDom, repoFileUrl, resolveRepo } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

function settle(ms = 35) {
  return new Promise((r) => setTimeout(r, ms));
}

async function withDom(url, fn) {
  const win = new Window({ url, width: 1280, height: 900 });
  const keys = ['window', 'document', 'Node', 'HTMLElement', 'Element', 'Event', 'CustomEvent', 'localStorage'];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  setG('window', win);
  setG('document', win.document);
  setG('Node', win.Node);
  setG('HTMLElement', win.HTMLElement);
  setG('Element', win.Element);
  setG('Event', win.Event);
  setG('CustomEvent', win.CustomEvent);
  setG('localStorage', win.localStorage);

  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    return await fn({ win, doc: win.document, host });
  } finally {
    for (const [k, desc] of prev.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) {}
  }
}

test('v6.10.7 TC01 (CtvHub): 4-col tier table (0/200/1.000, 5/6/7, 50k/100k/200k, Platinum locked "Sắp ra mắt"), outside-Web 1pt note, no Early Deal/upgrade voucher, inline ? popover & Birthday voucher Web-only', async () => {
  const ctvHub = await importEsm('src', 'views', 'CtvHub.js');

  await withDom('https://ctv.timestravel.vn/#hub', async ({ win, doc, host }) => {
    const store = ctvHub.createCtvStore(win.localStorage);
    ctvHub.renderCtvCorner(host, {
      store,
      hotels: [],
      initialTab: 'rewards',
      nowMs: Date.parse('2027-02-10T04:00:00Z'),
      loyaltyDetail: {
        summary: {
          tierKey: 'GOLD',
          tierLabel: 'Hạng Vàng',
          tierPoints: 260,
          usablePoints: 180,
          pendingPoints: 30,
          pointDebt: 0
        },
        config: {
          webPointsPerRoomNight: 5,
          legacyWebPointsPerRoomNight: 2,
          outsideWebPointsPerRoomNight: 1,
          webPointsEffectiveFrom: '2027-01-01',
          pointValueVnd: 1000
        },
        vouchers: [
          {
            id: 'bday-2027',
            sourceType: 'BIRTHDAY',
            voucherCode: 'BDAY2027-C0012',
            title: 'Voucher Sinh nhật Hạng Vàng',
            valueVnd: 100000,
            status: 'AVAILABLE',
            expiresAt: '2027-03-01T00:00:00Z'
          }
        ]
      }
    });

    const table = host.querySelector('[data-ctv-tier-benefits-table="1"]');
    assert.ok(table, 'Must render 4-column tier benefits table');

    const silverCol = table.querySelector('[data-tier-col="SILVER"]');
    const goldCol = table.querySelector('[data-tier-col="GOLD"]');
    const diamondCol = table.querySelector('[data-tier-col="DIAMOND"]');
    const platCol = table.querySelector('[data-tier-col="PLATINUM"]');
    assert.ok(silverCol && goldCol && diamondCol && platCol, 'Must render all 4 tier columns');

    assert.match(silverCol.textContent, /Bạc/);
    assert.match(silverCol.textContent, /0 điểm/);
    assert.match(silverCol.textContent, /5 điểm\/đêm/);
    assert.match(silverCol.textContent, /50\.000đ/);

    assert.match(goldCol.textContent, /Vàng/);
    assert.match(goldCol.textContent, /200 điểm/);
    assert.match(goldCol.textContent, /6 điểm\/đêm/);
    assert.match(goldCol.textContent, /100\.000đ/);

    assert.match(diamondCol.textContent, /Kim cương/);
    assert.match(diamondCol.textContent, /1\.000 điểm/);
    assert.match(diamondCol.textContent, /7 điểm\/đêm/);
    assert.match(diamondCol.textContent, /200\.000đ/);

    // Platinum strictly locked "Sắp ra mắt" with ZERO threshold or numeric benefit leakage
    assert.equal(platCol.getAttribute('data-tier-locked'), 'true');
    assert.match(platCol.textContent, /Platinum/);
    assert.match(platCol.textContent, /Sắp ra mắt/);
    assert.doesNotMatch(platCol.textContent, /\b\d+\s*điểm|\d{2,3}\.000đ|8\s*điểm/i, 'Platinum card MUST NOT leak threshold or numeric perks on CTV UI');

    // Exact 1-line outside-Web note directly under 4-column table
    const outsideNote = table.querySelector('[data-ctv-outside-web-note="1"]');
    assert.ok(outsideNote);
    assert.equal(outsideNote.textContent.trim(), 'Đặt ngoài Web: 1 điểm/đêm phòng, áp dụng cho mọi hạng.');

    // No Early Deal / Deal sớm / old 100k/300k tier upgrade voucher
    assert.doesNotMatch(host.textContent, /Deal sớm|Early Deal|thăng hạng/i);

    // Clear separation between Điểm xếp hạng vs Điểm khả dụng
    const tierStat = host.querySelector('[data-ctv-loyalty-stat="tier-points"]');
    const usableStat = host.querySelector('[data-ctv-loyalty-stat="usable"]');
    assert.match(tierStat.textContent, /Điểm xếp hạng/);
    assert.match(tierStat.textContent, /Không giảm khi đổi điểm/i);
    assert.match(usableStat.textContent, /Điểm khả dụng/);
    assert.match(usableStat.textContent, /1\.000đ/);

    // Inline `?` button toggles popover
    const helpBtn = host.querySelector('[data-ctv-loyalty-help-btn="1"]');
    const helpPop = host.querySelector('[data-ctv-loyalty-help-popover="1"]');
    assert.ok(helpBtn && helpPop);
    assert.equal(helpPop.hidden, true);
    helpBtn.click();
    assert.equal(helpPop.hidden, false);
    assert.equal(helpBtn.getAttribute('aria-expanded'), 'true');
    assert.match(helpPop.textContent, /5 điểm\/đêm/);
    assert.match(helpPop.textContent, /6 điểm\/đêm/);
    assert.match(helpPop.textContent, /7 điểm\/đêm/);
    assert.match(helpPop.textContent, /1\.000\.000đ/);
    assert.match(helpPop.textContent, /30 ngày/);

    // Kho ưu đãi & Birthday voucher BDAY2027-C0012 + Web-only rules
    const rulesEl = host.querySelector('[data-ctv-voucher-rules="1"]');
    assert.ok(rulesEl);
    assert.match(rulesEl.textContent, /1 voucher\/đơn/i);
    assert.match(rulesEl.textContent, /Không cộng dồn/i);
    assert.match(rulesEl.textContent, /không quy đổi tiền mặt/i);
    const bdayItem = host.querySelector('[data-voucher-id="bday-2027"]');
    assert.ok(bdayItem);
    assert.equal(bdayItem.getAttribute('data-voucher-source'), 'BIRTHDAY');
    assert.match(bdayItem.textContent, /BDAY2027-C0012/);
  });
});

test('v6.10.7 TC02 (SharedBookingRequestModal): Logged-in CTV self-selects 1 Web voucher or direct point-redeem (50/100/150/200) + ? popover; Zalo channel strips Web voucher', async () => {
  const modalMod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');

  await withDom('https://ctv.timestravel.vn/#hotel', async ({ doc }) => {
    const submitted = [];
    const handle = modalMod.openSharedBookingRequestModal({
      entryPoint: 'hotel',
      quoteCode: 'BG000888',
      productTitle: 'Furama Resort Đà Nẵng',
      stayDates: '10/02/2027 - 12/02/2027',
      totalVnd: 5400000,
      ctvUid: 'ctv_12',
      ctvCode: 'C0012',
      ctvName: 'Nguyễn Minh Anh',
      usablePoints: 160,
      pointDebt: 0,
      availableVouchers: [
        { voucherCode: 'BDAY2027-C0012', sourceType: 'BIRTHDAY', title: 'Voucher Sinh nhật', valueVnd: 100000, status: 'AVAILABLE' },
        { voucherCode: 'PTS-50K-01', sourceType: 'POINT_REDEEM', title: 'Voucher Đổi điểm 50k', valueVnd: 50000, status: 'AVAILABLE' }
      ],
      assignedSalesEmail: 'sales08@timestravel.vn',
      activeSalesList: [{ email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', zaloPhone: '0969024222', active: true }],
      openUrl: () => {},
      onSubmit: async (payload) => {
        submitted.push(payload);
        return { ok: true, requestId: payload.clientRequestId };
      }
    });

    const vBox = doc.querySelector('[data-tt-sbm="ctv-voucher-box"]');
    const vSel = doc.querySelector('[data-tt-sbm="voucher-select"]');
    const vHelpBtn = doc.querySelector('[data-tt-sbm="voucher-help-btn"]');
    const vHelpPop = doc.querySelector('[data-tt-sbm="voucher-help-popover"]');
    assert.ok(vBox && vSel && vHelpBtn && vHelpPop);
    assert.equal(vHelpPop.hidden, true);
    vHelpBtn.click();
    assert.equal(vHelpPop.hidden, false);

    // Direct redeem 200 pts disabled because usablePoints = 160; 50/100/150 enabled
    const opt150 = vSel.querySelector('option[value="redeem:150"]');
    const opt200 = vSel.querySelector('option[value="redeem:200"]');
    assert.equal(opt150.disabled, false);
    assert.equal(opt200.disabled, true);

    // Pick Birthday voucher -> sent on Web, stripped on Zalo
    handle.selectVoucher('voucher:BDAY2027-C0012');
    await handle.submitChannel('web');
    await handle.submitChannel('zalo');

    assert.equal(submitted.length, 2);
    assert.equal(submitted[0].channel, 'web');
    assert.equal(submitted[0].appliedVoucherCode, 'BDAY2027-C0012');
    assert.equal(submitted[0].appliedVoucherValueVnd, 100000);
    assert.equal(submitted[0].directRedeemPoints, 0);
    assert.equal(submitted[0].ctvWebVoucherSelfSelected, true);

    assert.equal(submitted[1].channel, 'zalo');
    assert.equal(submitted[1].appliedVoucherCode, '');
    assert.equal(submitted[1].directRedeemPoints, 0);
    assert.equal(submitted[1].ctvWebVoucherSelfSelected, false);

    // Switch to direct point redeem (100 points) -> single selection replaces voucher
    handle.selectVoucher('redeem:100');
    await handle.submitChannel('web');
    assert.equal(submitted[2].appliedVoucherCode, '');
    assert.equal(submitted[2].directRedeemPoints, 100);
    assert.equal(submitted[2].directRedeemValueVnd, 100000);

    handle.close();
  });
});

test('v6.10.7 TC03 (OpsCtvRequestsView): T26-M02 removes Sales voucher picker & Zalo voucher-link flow; Web voucher is read-only + ? popover, Zalo request has 0 voucher buttons', async () => {
  const reqView = await importEsm('src', 'views', 'ops', 'OpsCtvRequestsView.js');

  await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
    const handle = reqView.renderOpsCtvRequestsView(host, {
      doc,
      actor: { email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', staffRole: 'sales', isSales: true },
      roleFlags: { isSalesOnly: true },
      statusFilter: 'all',
      requests: [
        {
          requestId: 'req_web_vc',
          requestCode: 'YC000501',
          requestType: 'booking_inquiry',
          channel: 'Web',
          sourceChannel: 'web',
          hotelName: 'Furama Resort Đà Nẵng',
          ctvName: 'CTV Minh Anh',
          claimedByEmail: 'sales08@timestravel.vn',
          claimedByName: 'Ngọc Hoa',
          appliedVoucherCode: 'BDAY2027-C0012',
          appliedVoucherValueVnd: 100000,
          status: 'Đang xử lý'
        },
        {
          requestId: 'req_zalo_no_vc',
          requestCode: 'YC000502',
          requestType: 'booking_inquiry',
          channel: 'Zalo',
          sourceChannel: 'zalo',
          hotelName: 'Bliss Hội An Resort',
          ctvName: 'CTV Gia Huy',
          claimedByEmail: 'sales08@timestravel.vn',
          claimedByName: 'Ngọc Hoa',
          status: 'Đang xử lý'
        }
      ]
    });

    // List view: Web request shows read-only voucher label + ? help button; ZERO Sales voucher picker or Zalo confirm link
    const webRow = host.querySelector('[data-ctv-request-id="req_web_vc"]');
    assert.ok(webRow);
    const roBadge = webRow.querySelector('[data-ctv-voucher-readonly="1"]');
    assert.ok(roBadge, 'Web request with voucher must show read-only label');
    assert.match(roBadge.textContent, /Mã voucher CTV đã áp:\s*BDAY2027-C0012/);

    const helpBtn = webRow.querySelector('[data-ctv-voucher-help-btn="1"]');
    const helpPop = webRow.querySelector('[data-ctv-voucher-help-popover="1"]');
    assert.ok(helpBtn && helpPop);
    assert.equal(helpPop.hidden, true);
    helpBtn.click();
    assert.equal(helpPop.hidden, false);
    assert.equal(
      helpPop.querySelector('[data-offer-help-copy="1"]').textContent,
      'Đơn từ Web: CTV tự chọn ưu đãi, Sales nhận và kiểm tra hợp lệ. Đơn Zalo: muốn dùng ưu đãi, CTV đăng nhập Web và tự gửi đơn. Sales không chọn, đổi điểm hoặc sửa voucher thay CTV.'
    );
    assert.match(helpPop.textContent, /Xem quy chế điểm & hạng/);

    // Zalo row has NO voucher badge & NO voucher picker
    const zaloRow = host.querySelector('[data-ctv-request-id="req_zalo_no_vc"]');
    assert.equal(zaloRow.querySelector('[data-ctv-voucher-readonly="1"]'), null);

    // Ensure ZERO Sales-select-voucher / send-Zalo-voucher-link controls exist anywhere
    assert.doesNotMatch(host.textContent, /Chọn voucher hộ|Đổi điểm hộ|Gửi link xác nhận voucher/i);

    // Detail view for Web request: read-only voucher badge + ? button
    handle.openDetail('req_web_vc');
    const webDetail = host.querySelector('[data-ctv-detail-view="req_web_vc"]');
    assert.ok(webDetail);
    const detailRo = webDetail.querySelector('[data-ctv-voucher-readonly="1"]');
    assert.ok(detailRo);
    assert.match(detailRo.textContent, /Mã voucher CTV đã áp:\s*BDAY2027-C0012/);

    // Detail view for Zalo request: NO voucher selector, only outside-web read-only note
    handle.openDetail('req_zalo_no_vc');
    const zaloDetail = host.querySelector('[data-ctv-detail-view="req_zalo_no_vc"]');
    assert.ok(zaloDetail);
    assert.equal(Boolean(zaloDetail.querySelector('[data-ctv-voucher-readonly="1"]')), false);
    assert.ok(zaloDetail.querySelector('[data-ctv-voucher-outside-note="1"]'));
    assert.doesNotMatch(zaloDetail.textContent, /Chọn voucher hộ|Đổi điểm hộ|Gửi link xác nhận voucher/i);

    handle.destroy();
  });
});

test('v6.10.7 TC04 (LoyaltyAdminPanel): 0/200/1.000 defaults, Platinum locked "Sắp ra mắt", effective 01/01/2027 & Founder Threshold Impact Report (0 CTV bị hạ hạng cũ)', async () => {
  const lap = await importEsm('src', 'views', 'LoyaltyAdminPanel.js');

  await withDom('https://ctv.timestravel.vn/#admin', async ({ win, host }) => {
    let impactCalls = 0;
    lap.renderLoyaltyAdminPanel(host, {
      isSuperAdmin: true,
      getAdminToken: async () => 'tok-founder',
      client: {
        getLoyaltyThresholdImpactReport: async () => {
          impactCalls += 1;
          return {
            ok: true,
            totalChecked: 24,
            affectedCount: 2,
            downgradedCount: 0,
            zeroRetroactiveDowngrade: true,
            affected: [
              {
                ctvUid: 'ctv_1',
                ctvShortCode: 'C0015',
                ctvName: 'Trần Minh Anh',
                tierPoints: 140,
                oldTierKey: 'GOLD',
                oldTierLabel: 'Hạng Vàng',
                recognizedMinTierKey: 'GOLD',
                preservedTierKey: 'GOLD',
                preservedTierLabel: 'Hạng Vàng',
                pointsNeededForNewThreshold: 60
              },
              {
                ctvUid: 'ctv_2',
                ctvShortCode: 'C0028',
                ctvName: 'Lê Thu Hà',
                tierPoints: 620,
                oldTierKey: 'DIAMOND',
                oldTierLabel: 'Hạng Kim cương',
                recognizedMinTierKey: 'DIAMOND',
                preservedTierKey: 'DIAMOND',
                preservedTierLabel: 'Hạng Kim cương',
                pointsNeededForNewThreshold: 380
              }
            ]
          };
        }
      },
      firestore: {
        fetchLoyaltyAdminOverview: async () => ({ config: null, orders: [], salesRewards: [], ctvSummaries: [] })
      }
    });
    await settle(40);

    // Defaults: 0 / 200 / 1000, effective 2027-01-01, Platinum locked "Sắp ra mắt"
    assert.equal(host.querySelector('input[data-tier-min="SILVER"]').value, '0');
    assert.equal(host.querySelector('input[data-tier-min="GOLD"]').value, '200');
    assert.equal(host.querySelector('input[data-tier-min="DIAMOND"]').value, '1000');
    assert.equal(host.querySelector('input[data-loyalty-effective-from="1"]').value, '2027-01-01');
    const platCard = host.querySelector('[data-tier-config-card="PLATINUM"]');
    assert.ok(platCard);
    assert.equal(platCard.getAttribute('data-tier-locked'), 'true');
    assert.match(platCard.textContent, /Sắp ra mắt/);
    const platInp = platCard.querySelector('input[data-tier-min="PLATINUM"]');
    assert.equal(platInp.disabled, true);

    // Founder unlocks internal Platinum threshold (> 1000)
    const platToggle = host.querySelector('input[data-platinum-unlock-toggle="1"]');
    platToggle.checked = true;
    platToggle.dispatchEvent(new win.Event('change', { bubbles: true }));
    await settle(20);
    assert.equal(host.querySelector('input[data-tier-min="PLATINUM"]').disabled, false);

    // Click Founder Threshold Impact Report button
    const impactBtn = host.querySelector('button[data-action="load-threshold-impact-report"]');
    assert.ok(impactBtn);
    impactBtn.click();
    await settle(30);

    assert.equal(impactCalls, 1);
    const zeroBanner = host.querySelector('[data-impact-zero-downgrade="1"]');
    assert.ok(zeroBanner);
    assert.match(zeroBanner.textContent, /0 CTV bị hạ hạng cũ/);
    const impactTbl = host.querySelector('[data-impact-report-table="1"]');
    assert.ok(impactTbl);
    assert.match(impactTbl.textContent, /Hạng bảo lưu \(recognizedMinTierKey\)/);
    assert.match(impactTbl.textContent, /C0015/);
    assert.match(impactTbl.textContent, /GOLD/);
    assert.match(impactTbl.textContent, /DIAMOND/);
  });
});

test('v6.10.7 TC05 (OpsOrderDetailView): 3-dot menu [data-action="order-more-menu"] visible ONLY for Founder & NV005 Lan Anh, hidden for NV006/NV007/Sales/Manager, preserves [data-action="toggle-order-lock"], supports Lock/Unlock/Revoke', async () => {
  const detailMod = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  function makeOrderMock(overrides = {}) {
    return {
      orderCode: 'TIMESBK2701',
      status: 'confirmed',
      isLocked: false,
      guestRepName: 'Nguyễn Minh Quân',
      totalReceivable: 6000000,
      actualReceived: 6000000,
      loyaltySyncState: 'NONE',
      items: [
        {
          itemId: 'it1',
          serviceType: 'hotel',
          supplierName: 'Furama Resort Đà Nẵng',
          checkIn: '2027-01-10',
          checkOut: '2027-01-12',
          nights: 2,
          itemStatus: 'confirmed',
          roomLines: [{ roomName: 'Garden Superior', qty: 1, nights: 2, unitNet: 2200000, netStatus: 'set' }]
        }
      ],
      ...overrides
    };
  }

  // 1) Hidden for NV006 (tax), NV007 (payment), Sales, Manager
  for (const [label, actor] of [
    ['NV006 Tax Accountant', { staffId: 'NV006', email: 'nv006@timestravel.vn', staffRole: 'accountant_tax', isAccountant: true, canLockCtvOrderLoyalty: false }],
    ['NV007 Payment Accountant', { staffId: 'NV007', email: 'nv007@timestravel.vn', staffRole: 'accountant_payment', isAccountant: true, canLockCtvOrderLoyalty: false }],
    ['Sales', { staffId: 'NV008', email: 'sales08@timestravel.vn', staffRole: 'sales', isSales: true, canLockCtvOrderLoyalty: false }],
    ['Manager', { staffId: 'NV002', email: 'smdn@timestravel.vn', staffRole: 'manager', isManager: true, canLockCtvOrderLoyalty: false }]
  ]) {
    await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
      const ord = makeOrderMock();
      const cleanup = detailMod.renderOpsOrderDetailView(host, {
        doc,
        actor,
        client: {
          getOrderDetail: async () => ({ ok: true, order: ord, items: ord.items }),
          listOrderComments: async () => ({ ok: true, comments: [] }),
          listSuppliers: async () => ({ ok: true, suppliers: [] })
        },
        onToast: () => {},
        navigate: () => {}
      }, { orderCode: ord.orderCode });
      await settle(50);
      assert.equal(Boolean(host.querySelector('[data-action="order-more-menu"]')), false, `${label} MUST NOT see order-more-menu`);
      cleanup();
    });
  }

  // 2) Visible for Founder & NV005 Lan Anh + preserves [data-action="toggle-order-lock"] + Lock -> Unlock -> Revoke flows
  for (const [label, actor] of [
    ['Founder', { staffId: 'FOUNDER', email: 'book.timestravel@gmail.com', isSuperAdmin: true, canLockOrder: true, canLockCtvOrderLoyalty: true }],
    ['NV005 Lan Anh', { staffId: 'NV005', email: 'ketoan@timestravel.vn', isAccountant: true, canLockOrder: true, canLockCtvOrderLoyalty: true }]
  ]) {
    await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
      const apiCalls = [];
      const ord = makeOrderMock({ loyaltySyncState: 'NONE' });
      const cleanup = detailMod.renderOpsOrderDetailView(host, {
        doc,
        actor,
        client: {
          getOrderDetail: async () => ({ ok: true, order: ord, items: ord.items }),
          listOrderComments: async () => ({ ok: true, comments: [] }),
          listSuppliers: async () => ({ ok: true, suppliers: [] }),
          lockOrderCtvLoyalty: async (code, reason) => {
            apiCalls.push({ fn: 'lock', code, reason });
            return { ok: true, loyaltySyncState: 'LOCKED_NO_POINTS' };
          },
          unlockOrderCtvLoyalty: async (code, reason) => {
            apiCalls.push({ fn: 'unlock', code, reason });
            return { ok: true, loyaltySyncState: 'NONE' };
          },
          revokeOrderCtvLoyalty: async (code, reason) => {
            apiCalls.push({ fn: 'revoke', code, reason });
            return { ok: true, loyaltySyncState: 'REVOKED' };
          }
        },
        onToast: () => {},
        navigate: () => {}
      }, { orderCode: ord.orderCode });
      await settle(50);

      // Existing flat lock button preserved intact
      assert.ok(host.querySelector('[data-action="toggle-order-lock"]'), `${label} must still see toggle-order-lock`);
      const moreBtn = host.querySelector('[data-action="order-more-menu"]');
      assert.ok(moreBtn, `${label} MUST see order-more-menu 3-dot button`);

      // A) Lock CTV Loyalty
      moreBtn.click();
      const lockItem = host.querySelector('[data-action="lock-order-ctv-loyalty"]');
      assert.ok(lockItem);
      assert.match(lockItem.textContent, /Khóa tích điểm CTV/);
      lockItem.click();
      const lockTa = doc.querySelector('[data-modal="lock-ctv-loyalty"] textarea[data-field="ctvLoyaltyReason"]');
      assert.ok(lockTa);
      lockTa.value = 'Đơn thỏa thuận giá đặc biệt';
      doc.querySelector('[data-action="submit-lock-ctv-loyalty"]').click();
      await settle(30);

      assert.equal(apiCalls[0].fn, 'lock');
      assert.equal(apiCalls[0].code, 'TIMESBK2701');
      assert.equal(apiCalls[0].reason, 'Đơn thỏa thuận giá đặc biệt');
      const lockBadge = host.querySelector('[data-ctv-loyalty-status="LOCKED_NO_POINTS"]');
      assert.ok(lockBadge);
      assert.match(lockBadge.textContent, /Đã khóa tích điểm CTV/);
      assert.match(lockBadge.textContent, /Đơn thỏa thuận giá đặc biệt/);

      // B) Unlock CTV Loyalty
      host.querySelector('[data-action="order-more-menu"]').click();
      const unlockItem = host.querySelector('[data-action="unlock-order-ctv-loyalty"]');
      assert.ok(unlockItem);
      assert.match(unlockItem.textContent, /Mở khóa tích điểm CTV/);
      unlockItem.click();
      const unlockTa = doc.querySelector('[data-modal="unlock-ctv-loyalty"] textarea[data-field="ctvLoyaltyReason"]');
      unlockTa.value = 'Xác minh lại hợp lệ tích điểm';
      doc.querySelector('[data-action="submit-unlock-ctv-loyalty"]').click();
      await settle(30);
      assert.equal(apiCalls[1].fn, 'unlock');
      assert.equal(Boolean(host.querySelector('[data-ctv-loyalty-status="LOCKED_NO_POINTS"]')), false);

      cleanup();
    });
  }

  // 3) Credited order -> menu shows "Thu hồi điểm CTV đã cộng" with zero-debt / append-only history warning
  await withDom('https://ctv.timestravel.vn/KLV', async ({ doc, host }) => {
    const revCalls = [];
    const ord = makeOrderMock({ loyaltySyncState: 'CREDITED', loyaltyCreditedPoints: 30 });
    const cleanup = detailMod.renderOpsOrderDetailView(host, {
      doc,
      actor: { staffId: 'NV005', email: 'ketoan@timestravel.vn', isAccountant: true, canLockOrder: true, canLockCtvOrderLoyalty: true },
      client: {
        getOrderDetail: async () => ({ ok: true, order: ord, items: ord.items }),
        listOrderComments: async () => ({ ok: true, comments: [] }),
        listSuppliers: async () => ({ ok: true, suppliers: [] }),
        revokeOrderCtvLoyalty: async (code, reason) => {
          revCalls.push({ code, reason });
          return { ok: true, loyaltySyncState: 'REVOKED' };
        }
      },
      onToast: () => {},
      navigate: () => {}
    }, { orderCode: ord.orderCode });
    await settle(50);

    host.querySelector('[data-action="order-more-menu"]').click();
    const revItem = host.querySelector('[data-action="revoke-order-ctv-loyalty"]');
    assert.ok(revItem);
    assert.match(revItem.textContent, /Thu hồi điểm CTV đã cộng/);
    revItem.click();

    const modal = doc.querySelector('[data-modal="revoke-ctv-loyalty"]');
    assert.ok(modal);
    assert.match(modal.textContent, /không xóa lịch sử/i);
    assert.match(modal.textContent, /không tạo số dư âm/i);
    modal.querySelector('textarea[data-field="ctvLoyaltyReason"]').value = 'Cộng nhầm đơn không đủ điều kiện';
    modal.querySelector('[data-action="submit-revoke-ctv-loyalty"]').click();
    await settle(30);

    assert.equal(revCalls.length, 1);
    assert.equal(revCalls[0].reason, 'Cộng nhầm đơn không đủ điều kiện');
    const revBadge = host.querySelector('[data-ctv-loyalty-status="REVOKED"]');
    assert.ok(revBadge);
    assert.match(revBadge.textContent, /Đã thu hồi điểm CTV/);
    cleanup();
  });
});

test('v6.10.7 TC06 (Hygiene & Zero-KB CTV Isolation): CtvHub & SharedBookingRequestModal have 0 ops/* or VisualEditor imports; all owned files have 0 Unicode Emoji & 0 external CDN', () => {
  const ctvIsolatedFiles = [
    ['src', 'views', 'CtvHub.js'],
    ['src', 'views', 'SharedBookingRequestModal.js']
  ];
  const opsOrEditorRx = /(?:src\/views\/ops\/|\.\/ops\/|VisualEditor)/;
  for (const parts of ctvIsolatedFiles) {
    const src = readRepo(...parts);
    assert.equal(opsOrEditorRx.test(src), false, `${parts.join('/')} MUST maintain Zero-KB CTV Isolation`);
  }

  const allOwnedFiles = [
    ['src', 'views', 'CtvHub.js'],
    ['src', 'views', 'LoyaltyAdminPanel.js'],
    ['src', 'views', 'SharedBookingRequestModal.js'],
    ['src', 'views', 'ops', 'OpsCtvRequestsView.js'],
    ['src', 'views', 'ops', 'OpsOrderDetailView.js'],
    ['tests', 'v6107_loyalty_ui.test.cjs']
  ];
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\uFE0F]/u;
  const cdnRx = /https?:\/\/(?:cdn\.|unpkg\.com|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

  for (const parts of allOwnedFiles) {
    const src = readRepo(...parts);
    assert.equal(emojiRx.test(src), false, `${parts.join('/')} must have ZERO Unicode Emoji`);
    assert.equal(cdnRx.test(src), false, `${parts.join('/')} must have ZERO External CDN`);
  }
});
