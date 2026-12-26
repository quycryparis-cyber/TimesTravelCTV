'use strict';

/**
 * v6.11.4 (The 27 Dot 1 — T27-M03): Tickets UI & Role-Gated Expired Filter Tests
 * 1. Anti-race mirror hydration: tk.prices stays primary; delayed 300ms mirror hydration MUST NOT resurrect expired tickets
 * 2. Role-gated expired filter [3.1 B]:
 *    - CTV, ctv_pilot (even when underlying user is super_admin / canWriteContent=true), accountant, viewer, guest:
 *      0-DOM expired rows, 0-DOM 100%-expired park cards, 0-DOM expired toggle, cardFromPrice excludes expired prices
 *    - Verified internal staff (founder, admin, superadmin, product, sales, manager, ops, canWriteContent=true):
 *      renders [data-tt-tkv25-expired-toggle="1"] (default OFF); turning ON reveals muted expired rows with
 *      "Hết hiệu lực — Không bán giá cũ", hard-disabled +/- buttons (0 cart add), and IMMUTABLE 4-chip counts
 * 3. Closed-season guard [3.2] (e.g. VinWonders Nha Trang Buggy months 6-7-8):
 *    - Changing Ngày sử dụng * into blackout month preserves qty (no silent delete), excludes from total,
 *      shows red alert + "Gỡ vé tạm đóng", hard-locks "+ Thêm vào giỏ hàng" & "Xem trước & Hỏi Sales";
 *      clicking "Gỡ vé tạm đóng" removes blocked rows while preserving other valid rows
 * 4. Mobile IMG_01 & IMG_02 layout + #tt-ve-fab guard:
 *    - Search + Date row stretched equal-height, single-line "Ngày sử dụng *" (white-space: nowrap)
 *    - Direct inline Cộng lãi/vé (0đ default, manual input, -/+, 5 visible quick presets without Mức popover)
 *    - Compact cart bar hidden at qty=0, sets doc.body.classList.contains('tt-has-bottom-bar') when qty>0 and clears on 0 / tab leave
 * 5. Static Hygiene: 0 Unicode Emoji, 0 CDN, 0 Ops/VisualEditor imports
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

function mountDom({ url = 'https://ctv.timestravel.vn/#hub', width = 390, height = 844 } = {}) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const keys = [
    'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Node', 'Element', 'Event', 'CustomEvent', 'KeyboardEvent', 'requestAnimationFrame'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });

  for (const k of keys) {
    if (k === 'requestAnimationFrame') setG(k, (cb) => setTimeout(cb, 0));
    else if (k === 'window') setG(k, win);
    else setG(k, win[k]);
  }
  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.happyDOM?.close?.(); } catch (_) {}
      try { win.close?.(); } catch (_) {}
    }
  };
}

const TICKETS_WITH_EXPIRED_AND_CLOSED = [
  {
    id: 'tk-fansipan',
    title: 'Sun World Fansipan Legend',
    destination: 'Sa Pa',
    active: true,
    mirrorDocId: 'mir-fansipan',
    cardFromPrice: 500000, // Stale expired price from old cache — MUST be ignored in favor of active 802.000đ!
    prices: [
      {
        label: 'Cáp treo khứ hồi Q1 (Hết hạn 31/03/2026)',
        agencyPrice: 500000,
        retailPrice: 550000,
        applyPeriodRaw: 'Từ nay đến hết 31/03/2026',
        validTo: '2026-03-31'
      },
      {
        label: 'Cáp treo khứ hồi (Người lớn)',
        agencyPrice: 802000,
        retailPrice: 850000,
        applyPeriodRaw: '01/04/2026 - 31/12/2027',
        validFrom: '2026-04-01',
        validTo: '2027-12-31'
      }
    ]
  },
  {
    id: 'tk-vin-nt',
    title: 'VinWonders Nha Trang',
    destination: 'Nha Trang',
    active: true,
    prices: [
      {
        label: 'Vé vào cửa VinWonders Nha Trang (NL)',
        agencyPrice: 880000,
        retailPrice: 950000,
        validFrom: '2026-01-01',
        validTo: '2027-12-31'
      },
      {
        label: 'Xe điện Buggy VinWonders Nha Trang (Đóng GĐ tháng 6-7-8)',
        agencyPrice: 120000,
        retailPrice: 150000,
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
        blackoutMonths: [6, 7, 8]
      }
    ]
  },
  {
    id: 'tk-expired-park',
    title: 'Sun World Bà Nà Hills Promo Q1',
    destination: 'Đà Nẵng',
    active: true,
    cardFromPrice: 650000,
    prices: [
      {
        label: 'Vé Promo Q1 (Hết hạn 31/03/2026)',
        agencyPrice: 650000,
        retailPrice: 700000,
        validTo: '2026-03-31',
        isExpiredSource: true
      }
    ]
  }
];

test('v6.11.4 T27-M03 [1/5] Pure RBAC helper canViewExpiredTicketsInternal strictly separates internal staff vs CTV/ctv_pilot/accountant/viewer/guest', async () => {
  const { canViewExpiredTicketsInternal } = await importEsm('src', 'views', 'TicketsViewV25.js');

  // Non-internal roles -> ALWAYS false
  assert.equal(canViewExpiredTicketsInternal({}), false, 'Guest must be false');
  assert.equal(canViewExpiredTicketsInternal({ user: { role: 'ctv' } }), false);
  assert.equal(canViewExpiredTicketsInternal({ user: { role: 'ctv_pilot' } }), false);
  assert.equal(canViewExpiredTicketsInternal({ user: { staffRole: 'accountant' } }), false);
  assert.equal(canViewExpiredTicketsInternal({ user: { role: 'viewer' } }), false);
  assert.equal(canViewExpiredTicketsInternal({ user: { role: 'guest' } }), false);

  // Pilot impersonation to ctv/ctv_pilot MUST override founder + canWriteContent=true
  assert.equal(
    canViewExpiredTicketsInternal({
      pilotPersona: 'ctv_pilot',
      user: { isSuperAdmin: true, staffRole: 'founder' },
      canWriteContent: () => true
    }),
    false,
    'ctv_pilot impersonation MUST override founder & canWriteContent=true'
  );
  assert.equal(
    canViewExpiredTicketsInternal({
      opts: { pilotPersona: 'ctv', canWriteContent: () => true },
      user: { isAdmin: true, staffRole: 'admin' }
    }),
    false,
    'ctv impersonation MUST override admin'
  );
  assert.equal(
    canViewExpiredTicketsInternal({
      opts: { pilotPersona: 'accountant', canWriteContent: () => true }
    }),
    false,
    'accountant impersonation MUST return false'
  );

  // Verified internal staff -> ALWAYS true
  for (const role of ['founder', 'admin', 'superadmin', 'super_admin', 'product', 'product_staff', 'sales', 'manager', 'ops']) {
    assert.equal(
      canViewExpiredTicketsInternal({ user: { staffRole: role }, canWriteContent: () => false }),
      true,
      `Internal role "${role}" must be allowed`
    );
  }
  assert.equal(canViewExpiredTicketsInternal({ opts: { canWriteContent: () => true } }), true);
});

test('v6.11.4 T27-M03 [2/5] Anti-race mirror hydration & [3.1 B] CTV/ctv_pilot/accountant 0-DOM expired filter (including 100%-expired park card & stale cardFromPrice)', async (t) => {
  const dom = mountDom({ width: 1280, height: 860 });
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');

  // Delayed mirror returns an expired row without structured validTo — must NOT overwrite tk.prices!
  let mirrorResolved = false;
  const loadTicketMirror = async () => {
    await new Promise((r) => setTimeout(r, 40));
    mirrorResolved = true;
    return {
      sheetMirror: {
        mv: 2,
        blocks: [{
          type: 'table',
          hr: 1,
          rows: [
            [{ t: 'Loại vé' }, { t: 'Ngày áp dụng' }, { t: 'Giá công bố' }, { t: 'Giá đại lý' }],
            [{ t: 'Cáp treo khứ hồi Q1 (Mirror hồi sinh)' }, { t: 'Từ nay đến hết 31/03/2026' }, { t: '550.000' }, { t: '500.000' }],
            [{ t: 'Cáp treo khứ hồi (Người lớn)' }, { t: '01/04/2026 - 31/12/2027' }, { t: '850.000' }, { t: '802.000' }]
          ]
        }]
      }
    };
  };

  // Test CTV, ctv_pilot (impersonating founder!), and accountant
  for (const scenario of [
    { name: 'ctv', opts: { getUser: () => ({ uid: 'u-ctv', role: 'ctv' }), canWriteContent: () => false } },
    { name: 'ctv_pilot', opts: { pilotPersona: 'ctv_pilot', getUser: () => ({ uid: 'u-founder', isSuperAdmin: true, staffRole: 'founder' }), canWriteContent: () => true } },
    { name: 'accountant', opts: { getUser: () => ({ uid: 'u-acc', staffRole: 'accountant' }), canWriteContent: () => false } }
  ]) {
    const host = dom.doc.createElement('div');
    dom.doc.body.appendChild(host);
    const hub = createBenchmarkHub(host, {
      ...scenario.opts,
      todayIso: '2026-04-20',
      loadTicketMirror
    });
    hub.setData({
      hotels: [],
      siteContent: {
        design: { heroEnabled: false },
        deals: [],
        inventory: [],
        landtours: [],
        tickets: TICKETS_WITH_EXPIRED_AND_CLOSED,
        incentives: {}
      }
    });
    hub.setTab('tickets');
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(mirrorResolved, true);

    // 0-DOM expired toggle
    assert.equal(host.querySelector('[data-tt-tkv25-expired-toggle="1"]'), null, `${scenario.name}: MUST NOT render expired toggle in DOM`);

    // 0-DOM 100%-expired park card (tk-expired-park hidden -> only 2 active parks remain)
    const cards = [...host.querySelectorAll('.tt-tkv2-park-card')];
    assert.deepEqual(cards.map((c) => c.getAttribute('data-tt-tkv2-park')), ['tk-fansipan', 'tk-vin-nt'], `${scenario.name}: 100%-expired park must be 0-DOM`);

    // 4 dynamic chip counts reflect strictly active parks: All=2, Sa Pa=1, Sun World=0, VinWonders=1
    const chipTexts = [...host.querySelectorAll('[data-tt-tkv2-dest-bar="1"] button')].map((b) => b.textContent.trim());
    assert.deepEqual(chipTexts, ['Tất cả (2)', 'Sa Pa (1)', 'Sun World (0)', 'VinWonders (1)']);

    // Stale expired cardFromPrice (500.000đ) MUST NOT appear; active 802.000đ appears instead
    const fanCard = host.querySelector('[data-tt-tkv2-park="tk-fansipan"]');
    assert.match(fanCard.textContent, /802\.000đ/);
    assert.equal(fanCard.textContent.includes('500.000'), false, `${scenario.name}: expired price 500.000 must not show on card`);

    // 0-DOM expired rows inside Fansipan even AFTER 40ms mirror hydration resolved!
    const rows = [...host.querySelectorAll('[data-tt-tkv2-row]')];
    assert.equal(rows.length, 1, `${scenario.name}: only 1 non-expired Fansipan row may render after mirror hydration`);
    assert.equal(host.textContent.includes('Hết hạn 31/03/2026'), false);
    assert.equal(host.textContent.includes('Mirror hồi sinh'), false);
    host.remove();
  }
});

test('v6.11.4 T27-M03 [3/5] [3.1 B] Internal staff (Sales/Product/Founder) sees read-only expired toggle: default OFF, ON shows muted expired rows with hard-disabled +/- and immutable 4-chip counts', async (t) => {
  const dom = mountDom({ width: 1280, height: 860 });
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  // Sales has canWriteContent=false, yet is verified internal staff -> MUST see read-only toggle!
  const hub = createBenchmarkHub(host, {
    getUser: () => ({ uid: 'u-sales', staffRole: 'sales', email: 'sales08@timestravel.vn' }),
    canWriteContent: () => false,
    todayIso: '2026-04-20'
  });
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: TICKETS_WITH_EXPIRED_AND_CLOSED,
      incentives: {}
    }
  });
  hub.setTab('tickets');

  const toggle = host.querySelector('[data-tt-tkv25-expired-toggle="1"]');
  assert.ok(toggle, 'Sales internal staff MUST see read-only expired toggle');
  assert.equal(toggle.checked, false, 'Expired toggle must default to OFF');
  assert.match(host.querySelector('[data-tt-tkv25-expired-toggle-wrap="1"]').textContent, /Hiện vé hết hạn để cập nhật giá/);

  const chipsBefore = [...host.querySelectorAll('[data-tt-tkv2-dest-bar="1"] button')].map((b) => b.textContent.trim());
  assert.deepEqual(chipsBefore, ['Tất cả (2)', 'Sa Pa (1)', 'Sun World (0)', 'VinWonders (1)']);
  assert.equal(host.querySelectorAll('[data-tt-tkv2-row]').length, 1);

  // Turn toggle ON -> expired rows & 100%-expired park appear in muted read-only state, 4-chip counts stay IDENTICAL!
  toggle.checked = true;
  toggle.dispatchEvent(new dom.win.Event('change', { bubbles: true }));

  const chipsAfter = [...host.querySelectorAll('[data-tt-tkv2-dest-bar="1"] button')].map((b) => b.textContent.trim());
  assert.deepEqual(chipsAfter, chipsBefore, 'Toggling expired view MUST NOT change 4 group chip counts');

  // 100%-expired park card now visible to staff so they can inspect & update prices
  assert.ok(host.querySelector('[data-tt-tkv2-park="tk-expired-park"]'), 'Staff with toggle ON can inspect 100%-expired park');

  // Fansipan now shows 2 rows: 1 expired (muted + badge + hard-disabled +/-) and 1 active
  const rows = [...host.querySelectorAll('[data-tt-tkv2-row]')];
  assert.equal(rows.length, 2);
  const expRow = host.querySelector('[data-tt-tkv25-row-expired="1"]');
  assert.ok(expRow, 'Expired row must carry data-tt-tkv25-row-expired="1"');
  assert.match(expRow.textContent, /Hết hiệu lực — Không bán giá cũ/);

  const [expMinus, expPlus] = [...expRow.querySelectorAll('.tt-tkv2-qty-btn')];
  assert.equal(expMinus.disabled, true, 'Expired row minus button MUST be hard disabled');
  assert.equal(expPlus.disabled, true, 'Expired row plus button MUST be hard disabled');

  // Attempting to click disabled plus button MUST NOT add to cart
  expPlus.click();
  assert.equal(expRow.querySelector('[data-tt-tkv2-qty]').textContent, '0');
  assert.equal(host.querySelector('[data-ticket-sticky-bar="1"]'), null, 'Expired row must never enter cart');
});

test('v6.11.4 T27-M03 [4/5] [3.2] CLOSED_SEASON guard (months 6-7-8): preserves qty, excludes from total, shows red alert + "Gỡ vé tạm đóng", locks Add Cart & Preview', async (t) => {
  const dom = mountDom({ width: 1280, height: 860 });
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const { getSharedServiceCart } = await importEsm('src', 'utils', 'ServiceCartStore.js');
  const sharedCart = getSharedServiceCart('ctv_t27_closed');
  sharedCart.clearAll();

  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);
  const hub = createBenchmarkHub(host, {
    getUser: () => ({ uid: 'ctv_t27_closed', role: 'ctv' }),
    todayIso: '2026-04-20'
  });
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: TICKETS_WITH_EXPIRED_AND_CLOSED,
      incentives: {}
    }
  });
  hub.setTab('tickets');

  // Open VinWonders Nha Trang
  host.querySelector('[data-tt-tkv2-park="tk-vin-nt"] .tt-tkv2-park-trigger').click();
  const rows = [...host.querySelectorAll('[data-tt-tkv2-row]')];
  assert.equal(rows.length, 2);

  // Set valid May date first, add 1 Entrance (880k) + 2 Buggy (120k × 2 = 240k) -> total 1.120.000đ
  const dateIn = host.querySelector('[data-tt-tkv2-global-use-date="1"]');
  dateIn.value = '2026-05-15';
  dateIn.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  rows[0].querySelector('[data-tt-tkv2-add]').click();
  rows[1].querySelector('[data-tt-tkv2-add]').click();
  rows[1].querySelector('[data-tt-tkv2-add]').click();
  assert.equal(rows[0].querySelector('[data-tt-tkv2-qty]').textContent, '1');
  assert.equal(rows[1].querySelector('[data-tt-tkv2-qty]').textContent, '2');
  assert.match(host.querySelector('[data-ticket-sticky-bar="1"]').textContent, /1\.120\.000đ/);

  // Change Ngày sử dụng * to July (month 7 in blackoutMonths [6,7,8]):
  // - Buggy qty MUST stay 2 (NOT silently deleted!)
  // - Buggy 240k MUST be excluded from total (total becomes 880.000đ)
  // - Red alert + "Gỡ vé tạm đóng" button rendered
  // - "+ Thêm vào giỏ hàng" and "Xem trước & Hỏi Sales" are hard-locked disabled
  dateIn.value = '2026-07-15';
  dateIn.dispatchEvent(new dom.win.Event('change', { bubbles: true }));

  assert.equal(rows[1].querySelector('[data-tt-tkv2-qty]').textContent, '2', 'Closed-season row qty MUST be preserved');
  assert.equal(rows[1].getAttribute('data-tt-tkv25-row-closed'), '1');
  assert.equal(rows[1].querySelector('[data-tt-tkv2-add]').disabled, true, 'Plus button disabled during blackout month');
  assert.equal(rows[1].querySelector('[data-tt-tkv25-row-avail-alert]').hidden, false);

  const bar = host.querySelector('[data-ticket-sticky-bar="1"]');
  assert.ok(bar);
  assert.ok(bar.querySelector('[data-tt-tkv25-closed-alert="1"]'), 'Cart bar must show red closed-season alert');
  assert.match(bar.querySelector('.tt-tkv2-cart-total').textContent, /880\.000đ/, 'Closed-season items must be excluded from total');
  assert.equal(bar.querySelector('.tt-tkv2-cart-total').textContent.includes('1.120.000'), false);

  const addCartBtn = bar.querySelector('[data-tt-add-to-cart="ticket"]');
  const previewBtn = bar.querySelector('[data-tt-tkv2-open-preview="1"]');
  assert.equal(addCartBtn.disabled, true, '+ Thêm vào giỏ hàng must be locked');
  assert.equal(previewBtn.disabled, true, 'Xem trước & Hỏi Sales must be locked');
  addCartBtn.click();
  previewBtn.click();
  assert.equal(sharedCart.getSnapshot().lines.length, 0, 'Locked cart button must not add items');
  assert.equal(host.querySelector('[data-tt-tkv2-preview="1"]'), null, 'Locked preview button must not open preview');

  // Click "Gỡ vé tạm đóng" -> removes Buggy (qty -> 0), keeps Entrance (qty 1 = 880.000đ), unlocks both buttons!
  const removeBtn = bar.querySelector('[data-tt-tkv25-remove-closed="1"]');
  assert.ok(removeBtn && removeBtn.textContent.trim() === 'Gỡ vé tạm đóng');
  removeBtn.click();

  assert.equal(rows[1].querySelector('[data-tt-tkv2-qty]').textContent, '0');
  assert.equal(rows[0].querySelector('[data-tt-tkv2-qty]').textContent, '1');
  const barAfter = host.querySelector('[data-ticket-sticky-bar="1"]');
  assert.equal(barAfter.querySelector('[data-tt-tkv25-closed-alert="1"]'), null);
  assert.equal(barAfter.querySelector('[data-tt-add-to-cart="ticket"]').disabled, false);
  assert.equal(barAfter.querySelector('[data-tt-tkv2-open-preview="1"]').disabled, false);
  assert.match(barAfter.querySelector('.tt-tkv2-cart-total').textContent, /880\.000đ/);
});

test('v6.11.4 T27-M03 [5/5] Mobile IMG_01/02 (stretched Search+Date nowrap *, direct Cộng lãi/vé presets, body.tt-has-bottom-bar toggle) & Static Hygiene', async (t) => {
  const dom = mountDom({ width: 390, height: 844 });
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await importEsm('src', 'views', 'BenchmarkHub.js');
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const hub = createBenchmarkHub(host, {
    isMobileViewport: () => true,
    getUser: () => ({ uid: 'u-mob-ctv', role: 'ctv' }),
    todayIso: '2026-04-20'
  });
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: TICKETS_WITH_EXPIRED_AND_CLOSED,
      incentives: {}
    }
  });
  hub.setTab('tickets');

  // Search + Date row stretched equal-height & single-line "Ngày sử dụng *"
  const topRow = host.querySelector('[data-tt-tkv2-search-date-row="1"]');
  assert.equal(topRow.style.alignItems, 'stretch');
  const dateLbl = host.querySelector('.tt-tkv25-date-lbl');
  assert.equal(dateLbl.style.whiteSpace, 'nowrap');
  assert.match(dateLbl.textContent, /Ngày sử dụng \*/);

  // Direct inline Cộng lãi/vé presets (0 / +20k / +50k / +100k / +200k) without Mức button
  assert.equal(host.querySelector('[data-tt-tk-markup-presets-toggle="1"]'), null);
  const directPanel = host.querySelector('[data-tt-tkv25-presets-direct="1"]');
  assert.ok(directPanel);
  assert.equal(directPanel.style.display, 'flex');
  assert.deepEqual(
    [...directPanel.querySelectorAll('[data-cmi-chip]')].map((b) => b.textContent.trim()),
    ['0đ', '+20.000đ', '+50.000đ', '+100.000đ', '+200.000đ']
  );

  // Initially qty=0 -> no cart bar and NO body.tt-has-bottom-bar
  assert.equal(dom.doc.body.classList.contains('tt-has-bottom-bar'), false);

  // Open Fansipan Mobile detail -> direct markup presets visible, add 1 ticket -> body.tt-has-bottom-bar ON
  host.querySelector('[data-tt-tkv2-park="tk-fansipan"] .tt-tkv2-park-trigger').click();
  assert.ok(host.querySelector('[data-tt-tkv25-detail-presets-direct="1"]'));
  assert.equal(host.querySelector('.tt-tkv25-detail-date-box .tt-tkv25-date-lbl').style.whiteSpace, 'nowrap');

  const addBtn = host.querySelector('[data-tt-tkv2-add]');
  addBtn.click();
  assert.equal(dom.doc.body.classList.contains('tt-has-bottom-bar'), true, 'Opening cart bar must add tt-has-bottom-bar to doc.body');
  assert.ok(host.querySelector('.tt-t27-compact-cart-bar'));

  // Decrement back to 0 -> cart bar disappears and body.tt-has-bottom-bar is removed
  host.querySelector('.tt-tkv2-qty-btn').click();
  assert.equal(host.querySelector('[data-ticket-sticky-bar="1"]'), null);
  assert.equal(dom.doc.body.classList.contains('tt-has-bottom-bar'), false, 'Hiding cart bar must remove tt-has-bottom-bar from doc.body');

  // Set date and enter Preview mode -> bottom cart bar hides and clears body.tt-has-bottom-bar
  addBtn.click();
  assert.equal(dom.doc.body.classList.contains('tt-has-bottom-bar'), true);
  const mobDateIn = host.querySelector('[data-tt-tkv25-detail-date-input="1"]');
  mobDateIn.value = '2026-05-15';
  mobDateIn.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  host.querySelector('[data-tt-tkv2-open-preview="1"]').click();
  assert.equal(dom.doc.body.classList.contains('tt-has-bottom-bar'), false, 'Preview mode must clear tt-has-bottom-bar');

  // Verify direct renderTicketsViewV25 registers detachImg cleanup for body.tt-has-bottom-bar
  const { renderTicketsViewV25 } = await importEsm('src', 'views', 'TicketsViewV25.js');
  const directPane = dom.doc.createElement('div');
  dom.doc.body.appendChild(directPane);
  const localDetach = [];
  const localTicketState = {
    query: '',
    chipGroup: '',
    markup: 0,
    globalUseDate: '2026-05-15',
    selectedId: 'tk-fansipan',
    showPreview: false,
    inquiryInFlight: false,
    showExpiredForStaff: false,
    cart: new Map([['k1', { key: 'k1', parkId: 'tk-fansipan', parkTitle: 'Fansipan', label: 'NL', ctvPrice: 802000, priceStatus: 'CONFIRMED', useDate: '2026-05-15', qty: 1 }]]),
    parkUseDate: new Map(),
    mirrorRowsCache: new Map(),
    expandedDetails: new Set(),
    expandedQuickNotes: new Set()
  };
  renderTicketsViewV25(directPane, {
    doc: dom.doc,
    state: { q: '', ticketMirrorCache: new Map() },
    ticketState: localTicketState,
    opts: { todayIso: '2026-04-20' },
    getNormalizedTickets: () => TICKETS_WITH_EXPIRED_AND_CLOSED,
    isHubMobileViewport: () => true,
    detachImg: localDetach
  });
  assert.equal(dom.doc.body.classList.contains('tt-has-bottom-bar'), true);
  while (localDetach.length) localDetach.pop()();
  assert.equal(dom.doc.body.classList.contains('tt-has-bottom-bar'), false, 'Teardown via detachImg must clear tt-has-bottom-bar');

  // Static hygiene: 0 Unicode Emoji, 0 CDN, 0 Ops/VisualEditor imports
  const v25Src = readText('src', 'views', 'TicketsViewV25.js');
  const emojiRx = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\uFE0F]/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;
  const forbiddenImportRx = /(?:import\s+[^;\n]*['"][^'"]*(?:\/ops\/|VisualEditor\.js|views\/ve\/|LoyaltyAdminPanel\.js)['"]|import\s*\(\s*['"][^'"]*(?:\/ops\/|VisualEditor\.js|views\/ve\/|LoyaltyAdminPanel\.js)['"]\s*\))/;
  assert.equal(emojiRx.test(v25Src), false, 'TicketsViewV25.js must have 0 Unicode Emoji');
  assert.equal(cdnRx.test(v25Src), false, 'TicketsViewV25.js must have 0 External CDN');
  assert.equal(forbiddenImportRx.test(v25Src), false, 'TicketsViewV25.js must have 0 Ops/VisualEditor imports');
});
