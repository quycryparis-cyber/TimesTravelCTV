'use strict';

/**
 * TimesTravelCTV v6.11.18 (T30-M07 — Chốt 23:40 ICT & Chốt 22:20):
 * 1. Auto-sync 3 fund groups (commit / voucher / top_account) from unified membershipMap to CTV portal
 *    (BenchmarkHub pure helpers + live DOM 4-pill filter + multi-group dedupe in "Tất cả" + publish/price gate + 0 NET/fund leak).
 * 2. Edge API catalog-edge.js reading & merging `portal_public/supplier_memberships` safely (Zero-Wipe on 404/500,
 *    strict sensitive-field stripping, cache invalidation).
 * 3. KKDAY CTV ticket pricing normalizer (`VÉ SUNWORLD gid=1577846474` F:H = NL/TE/NCT & `VÉ VIN gid=590596868` F:H = >=140cm/100-<140cm/>=60 tuổi):
 *    no NCT->TE/EB rewrite, no blank->free, block _WEB_TICKETS_SYNC gid=426931927 zero price, no C:E->F:H substitution,
 *    no 2026->2027 extrapolation, header filtering, full 10-park preservation, and VinWonders Phu Quoc 2.222.000đ quote verification.
 * 4. Zero-KB CTV Isolation, Zero-Emoji, Zero-CDN hygiene checks.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

function mountDom({ url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 860 } = {}) {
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

function makeFsField(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(makeFsField) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) fields[k] = makeFsField(v);
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function makeFsDoc(name, obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) fields[k] = makeFsField(v);
  return { name, fields };
}

async function makeSignedEdgeCookie(env, payload) {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const secret = env.SESSION_HMAC_SECRET || env.FB_SA_PRIVATE_KEY;
  const nowSec = Math.floor(Date.now() / 1000);
  const token = await edgeAuth.signHmacToken({ epoch: 1, iat: nowSec, exp: nowSec + 3600, ...payload }, secret);
  return `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

test('v6.11.18 T30-M07 [1/4]: BenchmarkHub single membership source — tick/untick commit/voucher/top_account, multi-group 1-record dedupe in "Tất cả", publish/price gate, 0 name guessing, 0 NET/fund leak', async (t) => {
  const {
    createBenchmarkHub,
    resolveHotelFundGroupSet,
    filterHotelsByFundGroup,
    resolveHotelFundBadges
  } = await importEsm('src', 'views', 'BenchmarkHub.js');

  const hAllThree = {
    id: 'h-furama',
    facilityId: 'fac-furama',
    supplierCode: 'KS001',
    hotelName: 'Furama Resort Đà Nẵng',
    area: 'Miền Trung',
    province: 'Đà Nẵng',
    status: 'PUBLISHED',
    minPrice: 4200000,
    // Deliberately inject sensitive fields to verify CTV sanitizer strips them
    netPrice: 3100000,
    fundBalanceVnd: 250000000,
    costVnd: 3000000,
    internalEmail: 'ncc-secret@furama.vn'
  };
  const hDupSameFacility = {
    ...hAllThree,
    id: 'h-furama-alias' // Different id, SAME facilityId -> MUST dedupe to 1 record!
  };
  const hParkHyattUnticked = {
    id: 'h-park-hyatt',
    facilityId: 'fac-park-hyatt',
    supplierCode: 'KS002',
    hotelName: 'Park Hyatt Phú Quốc', // Matches Fixed-12 name, but official membershipMap explicitly unticks all 3!
    area: 'Miền Nam',
    province: 'Phú Quốc',
    status: 'PUBLISHED',
    minPrice: 6500000,
    specialTypes: ['top_account'] // Stale flag that official membershipMap MUST override!
  };
  const hUnpublishedDraft = {
    id: 'h-draft-ncc',
    facilityId: 'fac-draft',
    supplierCode: 'KS003',
    hotelName: 'Resort Chưa Công Bố',
    area: 'Miền Trung',
    province: 'Huế',
    status: 'DRAFT',
    minPrice: 2500000
  };
  const hPublicFlagFalse = {
    id: 'h-ineligible',
    facilityId: 'fac-ineligible',
    supplierCode: 'KS004',
    hotelName: 'Resort Không Cho Công Bố',
    area: 'Miền Nam',
    province: 'Phú Quốc',
    status: 'PUBLISHED',
    minPrice: 3100000
  };
  const hNoValidPriceOrFund = {
    id: 'h-no-price',
    facilityId: 'fac-no-price',
    supplierCode: 'KS005',
    hotelName: 'Resort Chưa Có Giá Hợp Lệ',
    area: 'Miền Bắc',
    province: 'Sa Pa',
    status: 'PUBLISHED',
    minPrice: 0,
    programs: []
  };
  const hValidFundNoPrice = {
    id: 'h-valid-fund',
    facilityId: 'fac-valid-fund',
    supplierCode: 'KS006',
    hotelName: 'Resort Có Quỹ Hợp Lệ',
    area: 'Miền Bắc',
    province: 'Hạ Long',
    status: 'PUBLISHED',
    minPrice: 0,
    hasActiveFund: true
  };

  // Scenario A: Tick independently commit -> voucher -> top_account -> all 3 on fac-furama
  const hotelsPool = [
    hAllThree,
    hDupSameFacility,
    hParkHyattUnticked,
    hUnpublishedDraft,
    hPublicFlagFalse,
    hNoValidPriceOrFund,
    hValidFundNoPrice
  ];

  // A1: Only commit ticked on fac-furama
  const mapCommitOnly = {
    'fac-furama': { fundGroups: ['commit'], publicEligible: true, updatedAt: '2026-12-28T01:00:00Z' },
    'fac-park-hyatt': { fundGroups: [], publicEligible: true, updatedAt: '2026-12-28T01:00:00Z' },
    'fac-draft': { fundGroups: ['commit', 'voucher'], publicEligible: true, updatedAt: '2026-12-28T01:00:00Z' },
    'fac-ineligible': { fundGroups: ['commit'], publicEligible: false, updatedAt: '2026-12-28T01:00:00Z' },
    'fac-no-price': { fundGroups: ['voucher'], publicEligible: true, updatedAt: '2026-12-28T01:00:00Z' },
    'fac-valid-fund': { fundGroups: ['voucher'], publicEligible: true, updatedAt: '2026-12-28T01:00:00Z' }
  };

  assert.deepEqual([...resolveHotelFundGroupSet(hAllThree, mapCommitOnly)], ['commit']);
  assert.deepEqual([...resolveHotelFundGroupSet(hParkHyattUnticked, mapCommitOnly)], [], 'Official membershipMap [] MUST override hotel name & stale specialTypes');
  assert.deepEqual(filterHotelsByFundGroup(hotelsPool, 'commit', mapCommitOnly, { nowDate: '2026-12-28' }).map((h) => h.facilityId), ['fac-furama']);
  assert.deepEqual(filterHotelsByFundGroup(hotelsPool, 'voucher', mapCommitOnly, { nowDate: '2026-12-28' }).map((h) => h.facilityId), ['fac-valid-fund']);
  assert.deepEqual(filterHotelsByFundGroup(hotelsPool, 'top_account', mapCommitOnly, { nowDate: '2026-12-28' }), []);
  assert.deepEqual(filterHotelsByFundGroup(hotelsPool, 'quy_om', mapCommitOnly, { nowDate: '2026-12-28' }), [], 'quy_om MUST never appear in CTV fund groups');

  // Verify unpublished / publicEligible:false / no-price hotels are NEVER auto-published even when ticked
  const allA1 = filterHotelsByFundGroup(hotelsPool, 'all', mapCommitOnly, { nowDate: '2026-12-28' });
  assert.deepEqual(allA1.map((h) => h.facilityId), ['fac-furama', 'fac-valid-fund']);
  // Verify sensitive fields stripped on CTV output
  const furamaOut = allA1.find((h) => h.facilityId === 'fac-furama');
  assert.equal(furamaOut.netPrice, undefined, 'CTV output MUST NOT leak netPrice');
  assert.equal(furamaOut.fundBalanceVnd, undefined, 'CTV output MUST NOT leak fundBalanceVnd');
  assert.equal(furamaOut.costVnd, undefined, 'CTV output MUST NOT leak costVnd');
  assert.equal(furamaOut.internalEmail, undefined, 'CTV output MUST NOT leak internalEmail');

  // A2: Tick ALL 3 groups on fac-furama (commit + voucher + top_account)
  const mapAll3 = {
    ...mapCommitOnly,
    'fac-furama': { fundGroups: ['commit', 'voucher', 'top_account'], publicEligible: true, updatedAt: '2026-12-28T01:05:00Z' }
  };
  assert.deepEqual([...resolveHotelFundGroupSet(hAllThree, mapAll3)], ['commit', 'voucher', 'top_account']);
  assert.deepEqual(resolveHotelFundBadges(hAllThree, mapAll3).map((b) => b.label), ['Commit', 'Voucher', 'Top Account']);

  assert.deepEqual(filterHotelsByFundGroup(hotelsPool, 'commit', mapAll3, { nowDate: '2026-12-28' }).map((h) => h.facilityId), ['fac-furama']);
  assert.deepEqual(filterHotelsByFundGroup(hotelsPool, 'voucher', mapAll3, { nowDate: '2026-12-28' }).map((h) => h.facilityId), ['fac-furama', 'fac-valid-fund']);
  assert.deepEqual(filterHotelsByFundGroup(hotelsPool, 'top_account', mapAll3, { nowDate: '2026-12-28' }).map((h) => h.facilityId), ['fac-furama']);
  // In "Tất cả", fac-furama appears EXACTLY ONCE despite being ticked in all 3 groups + having duplicate alias entry!
  const allA2 = filterHotelsByFundGroup(hotelsPool, 'all', mapAll3, { nowDate: '2026-12-28' });
  assert.deepEqual(allA2.map((h) => h.facilityId), ['fac-furama', 'fac-valid-fund']);
  assert.equal(allA2.filter((h) => h.facilityId === 'fac-furama').length, 1, 'Multi-group NCC must appear EXACTLY ONCE in Tất cả');

  // A3: Untick voucher & commit on fac-furama (leave only top_account) -> immediately leaves commit & voucher!
  const mapTopOnly = {
    ...mapAll3,
    'fac-furama': { fundGroups: ['top_account'], publicEligible: true, updatedAt: '2026-12-28T01:10:00Z' }
  };
  assert.deepEqual(filterHotelsByFundGroup(hotelsPool, 'commit', mapTopOnly, { nowDate: '2026-12-28' }), []);
  assert.deepEqual(filterHotelsByFundGroup(hotelsPool, 'voucher', mapTopOnly, { nowDate: '2026-12-28' }).map((h) => h.facilityId), ['fac-valid-fund']);
  assert.deepEqual(filterHotelsByFundGroup(hotelsPool, 'top_account', mapTopOnly, { nowDate: '2026-12-28' }).map((h) => h.facilityId), ['fac-furama']);

  // Scenario B: Live DOM verification in BenchmarkHub (4 filter pills + immediate refresh on setData)
  const dom = mountDom({ width: 1280, height: 860 });
  t.after(dom.cleanup);

  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);
  const hub = createBenchmarkHub(host, {
    getUser: () => ({ uid: 'ctv-01', role: 'ctv' }),
    todayIso: '2026-12-28'
  });

  hub.setData({
    hotels: hotelsPool,
    siteContent: {
      design: { heroEnabled: false, voucherCatalog: { includedIds: [], excludedIds: [] }, supplierMemberships: mapAll3 },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: [],
      incentives: {}
    }
  });
  hub.setTab('voucher');

  // "Tất cả" renders exactly 2 unique facilities (Miền Bắc -> Miền Trung: h-valid-fund + h-furama ONCE); Park Hyatt unticked & Draft/Ineligible/NoPrice hidden
  const allRows = [...host.querySelectorAll('.tt-vc-row')];
  assert.deepEqual(allRows.map((r) => r.getAttribute('data-tt-entity-id')).sort(), ['h-furama', 'h-valid-fund']);
  assert.equal(allRows.filter((r) => r.getAttribute('data-tt-entity-id') === 'h-furama').length, 1);
  assert.equal(host.querySelector('.tt-vc-row[data-tt-entity-id="h-park-hyatt"]'), null);
  assert.equal(host.querySelector('.tt-vc-row[data-tt-entity-id="h-draft-ncc"]'), null);
  assert.equal(host.querySelector('.tt-vc-row[data-tt-entity-id="h-ineligible"]'), null);
  assert.equal(host.querySelector('.tt-vc-row[data-tt-entity-id="h-no-price"]'), null);

  // Verify 4 filter pill labels & counts
  const groupBar = host.querySelector('[data-tt-voucher-group-bar="1"]');
  assert.ok(groupBar);
  assert.equal(groupBar.querySelector('[data-tt-voucher-group="all"]').textContent.trim(), 'Tất cả (2)');
  assert.equal(groupBar.querySelector('[data-tt-voucher-group="commit"]').textContent.trim(), 'Commit (1)');
  assert.equal(groupBar.querySelector('[data-tt-voucher-group="voucher"]').textContent.trim(), 'Voucher (2)');
  assert.equal(groupBar.querySelector('[data-tt-voucher-group="top_account"]').textContent.trim(), 'Top Account (1)');

  // Click Commit -> only Furama; click Top Account -> only Furama; click Voucher -> Furama + Valid Fund
  groupBar.querySelector('[data-tt-voucher-group="commit"]').click();
  assert.deepEqual([...host.querySelectorAll('.tt-vc-row')].map((r) => r.getAttribute('data-tt-entity-id')), ['h-furama']);
  assert.deepEqual([...host.querySelectorAll('.tt-split-left [data-tt-hotel-card]')].map((c) => c.getAttribute('data-tt-hotel-card')), ['h-furama']);

  host.querySelector('[data-tt-voucher-group="top_account"]').click();
  assert.deepEqual([...host.querySelectorAll('.tt-vc-row')].map((r) => r.getAttribute('data-tt-entity-id')), ['h-furama']);

  // Live refresh after unticking commit & voucher on fac-furama (keeping only top_account):
  // Immediately reflected on Commit pill count (0) and Top Account list (1)
  hub.setData({
    hotels: hotelsPool,
    siteContent: {
      design: { heroEnabled: false, voucherCatalog: { includedIds: [], excludedIds: [] }, supplierMemberships: mapTopOnly },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: [],
      incentives: {}
    }
  });
  assert.equal(host.querySelector('[data-tt-voucher-group="commit"]').textContent.trim(), 'Commit (0)');
  assert.equal(host.querySelector('[data-tt-voucher-group="voucher"]').textContent.trim(), 'Voucher (1)');
  assert.equal(host.querySelector('[data-tt-voucher-group="top_account"]').textContent.trim(), 'Top Account (1)');
  assert.deepEqual([...host.querySelectorAll('.tt-vc-row')].map((r) => r.getAttribute('data-tt-entity-id')), ['h-furama']);

  // Switch to Commit -> empty immediately!
  host.querySelector('[data-tt-voucher-group="commit"]').click();
  assert.equal(host.querySelectorAll('.tt-vc-row').length, 0);
});

test('v6.11.18 T30-M07 [2/4]: catalog-edge.js merges portal_public/supplier_memberships safely (Zero-Wipe on 404/500), strips sensitive NET/fund fields, and refreshes on invalidate', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    CTV_VAULT_KEY: 'vault-t30-m07',
    SESSION_HMAC_SECRET: 'test-edge-secret-t30-m07-32bytes-ok!',
    GAS_WEBHOOK_KEY: 'whk-t30-m07-secret',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };

  const catalogEdge = await importEsm('functions', 'api', 'catalog-edge.js');
  catalogEdge.clearCatalogEdgeCacheForTest();

  // 1) Pure sanitizer & merger check: strips ALL sensitive fields (net*, fundBalance*, costVnd, internalEmail, bankAccount)
  const sanitizedMap = catalogEdge.sanitizeSupplierMembershipMap({
    json: JSON.stringify({
      'fac-01': {
        facilityId: 'fac-01',
        supplierCode: 'KS001',
        fundGroups: ['commit', 'voucher', 'quy_om', 'top_account'],
        publicEligible: true,
        updatedAt: '2026-12-28T02:00:00Z',
        netPriceVnd: 2100000,
        fundBalanceVnd: 500000000,
        costVnd: 2050000,
        internalEmail: 'secret@ncc.vn',
        bankAccountNumber: '0011223344'
      }
    })
  });
  assert.deepEqual(sanitizedMap['fac-01'].fundGroups, ['commit', 'voucher', 'top_account'], 'Must keep only commit/voucher/top_account and drop quy_om');
  assert.equal(sanitizedMap['fac-01'].publicEligible, true);
  assert.equal(sanitizedMap['fac-01'].netPriceVnd, undefined);
  assert.equal(sanitizedMap['fac-01'].fundBalanceVnd, undefined);
  assert.equal(sanitizedMap['fac-01'].costVnd, undefined);
  assert.equal(sanitizedMap['fac-01'].internalEmail, undefined);
  assert.equal(sanitizedMap['fac-01'].bankAccountNumber, undefined);

  // 2) Full Edge API test: public_bundle + index + hotel_full + cache invalidation
  let membershipState = {
    'fac-furama': {
      facilityId: 'fac-furama',
      supplierCode: 'KS001',
      fundGroups: ['commit', 'top_account'],
      publicEligible: true,
      updatedAt: '2026-12-28T02:00:00Z',
      netRate: 3000000,
      fundBalance: 999000000,
      costVnd: 2950000,
      internalEmail: 'ketoan-ncc@furama.vn'
    },
    'KS002': {
      supplierCode: 'KS002',
      fundGroups: ['voucher'],
      publicEligible: true,
      updatedAt: '2026-12-28T02:00:00Z'
    }
  };
  let membershipMode = 'OK'; // 'OK' | 'NOT_FOUND' | 'ERROR_500'

  const indexItems = [
    {
      id: 'h-furama',
      facilityId: 'fac-furama',
      supplierCode: 'KS001',
      hotelName: 'Furama Resort Đà Nẵng',
      status: 'PUBLISHED',
      minPrice: 4200000,
      netPrice: 3100000,
      fundBalanceVnd: 500000000,
      costVnd: 3000000
    },
    {
      id: 'h-vinpearl',
      supplierCode: 'KS002',
      hotelName: 'Vinpearl Resort Nha Trang',
      status: 'PUBLISHED',
      minPrice: 2800000
    }
  ];

  const mockFetcher = async (url) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-m07', expires_in: 3600 }), { status: 200 });
    }
    if (s.includes('portal_public/supplier_memberships')) {
      if (membershipMode === 'NOT_FOUND') return new Response('{}', { status: 404 });
      if (membershipMode === 'ERROR_500') return new Response('Internal Error', { status: 500 });
      return new Response(JSON.stringify(makeFsDoc('supplier_memberships', { json: JSON.stringify(membershipState) })), { status: 200 });
    }
    if (s.includes('portal_public/design')) {
      return new Response(JSON.stringify(makeFsDoc('design', { json: JSON.stringify({ heroEnabled: true, voucherCatalog: { includedIds: [], excludedIds: [] } }) })), { status: 200 });
    }
    if (s.includes('portal_public/deals_index')) {
      return new Response(JSON.stringify(makeFsDoc('deals_index', {
        json: JSON.stringify([
          { id: 'd1', facilityId: 'fac-furama', title: 'Deal Furama', netCost: 2500000, fundBalanceVnd: 10000000 }
        ])
      })), { status: 200 });
    }
    if (s.includes('portal_public/tickets_index')) {
      return new Response(JSON.stringify(makeFsDoc('tickets_index', { json: '[]' })), { status: 200 });
    }
    if (s.includes('portal_public/') || s.includes('portal_private/')) {
      return new Response(JSON.stringify(makeFsDoc('doc', { json: '[]' })), { status: 200 });
    }
    if (s.includes('portal_allotment_visibility')) {
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }
    if (s.includes('/meta/index')) {
      return new Response(JSON.stringify(makeFsDoc('index', { revision: 'r1', itemsJson: JSON.stringify(indexItems) })), { status: 200 });
    }
    if (s.includes('/hotels/h-furama')) {
      return new Response(JSON.stringify(makeFsDoc('h-furama', {
        revision: 'r1',
        productJson: JSON.stringify({
          id: 'h-furama',
          facilityId: 'fac-furama',
          hotelName: 'Furama Resort Đà Nẵng',
          netPrice: 3100000,
          costVnd: 3000000,
          fundBalanceVnd: 500000000
        })
      })), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const ctvCookie = await makeSignedEdgeCookie(env, { uid: 'ctv-m07', group: 'ctv' });

  // (a) public_bundle merges supplierMemberships & strips sensitive fields
  const rBundle = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle', { headers: { Cookie: ctvCookie } }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(rBundle.status, 200);
  const jBundle = await rBundle.json();
  assert.equal(jBundle.ok, true);
  assert.deepEqual(jBundle.supplierMemberships['fac-furama'].fundGroups, ['commit', 'top_account']);
  assert.deepEqual(jBundle.design.supplierMemberships['fac-furama'].fundGroups, ['commit', 'top_account']);
  assert.deepEqual(jBundle.deals[0].supplierFundGroups, ['commit', 'top_account']);
  const bundleStr = JSON.stringify(jBundle);
  assert.equal(bundleStr.includes('netRate'), false);
  assert.equal(bundleStr.includes('netCost'), false);
  assert.equal(bundleStr.includes('fundBalance'), false);
  assert.equal(bundleStr.includes('costVnd'), false);
  assert.equal(bundleStr.includes('ketoan-ncc@furama.vn'), false);

  // (b) index merges supplierFundGroups by BOTH facilityId & supplierCode and strips sensitive fields
  const rIndex = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index', { headers: { Cookie: ctvCookie } }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(rIndex.status, 200);
  const jIndex = await rIndex.json();
  const idxFurama = jIndex.items.find((x) => x.id === 'h-furama');
  const idxVin = jIndex.items.find((x) => x.id === 'h-vinpearl');
  assert.deepEqual(idxFurama.supplierFundGroups, ['commit', 'top_account']);
  assert.equal(idxFurama.supplierMembershipManaged, true);
  assert.equal(idxFurama.netPrice, undefined);
  assert.equal(idxFurama.fundBalanceVnd, undefined);
  assert.equal(idxFurama.costVnd, undefined);
  assert.deepEqual(idxVin.supplierFundGroups, ['voucher']);

  // (c) hotel_full merges supplierFundGroups & strips sensitive fields
  const rHotel = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=hotel_full&id=h-furama', { headers: { Cookie: ctvCookie } }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(rHotel.status, 200);
  const jHotel = await rHotel.json();
  assert.deepEqual(jHotel.product.supplierFundGroups, ['commit', 'top_account']);
  assert.equal(jHotel.product.netPrice, undefined);
  assert.equal(jHotel.product.costVnd, undefined);
  assert.equal(jHotel.product.fundBalanceVnd, undefined);

  // (d) Update membership & call POST action=invalidate -> CTV immediately gets updated groups!
  membershipState['fac-furama'].fundGroups = ['voucher'];
  const rInv = await catalogEdge.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TT-Webhook-Key': env.GAS_WEBHOOK_KEY },
      body: JSON.stringify({ action: 'invalidate', hotelId: 'h-furama' })
    }),
    env
  });
  assert.equal(rInv.status, 200);
  const rIndexAfter = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index', { headers: { Cookie: ctvCookie } }),
    env,
    fetcher: mockFetcher
  });
  const jIndexAfter = await rIndexAfter.json();
  assert.deepEqual(jIndexAfter.items.find((x) => x.id === 'h-furama').supplierFundGroups, ['voucher']);

  // (e) Zero-Wipe resilience: missing doc (404) & Firestore error (500) both fall back cleanly to {} without breaking bundle or index!
  for (const mode of ['NOT_FOUND', 'ERROR_500']) {
    membershipMode = mode;
    catalogEdge.clearCatalogEdgeCacheForTest();
    const rb = await catalogEdge.onRequestGet({
      request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle', { headers: { Cookie: ctvCookie } }),
      env,
      fetcher: mockFetcher
    });
    assert.equal(rb.status, 200, `public_bundle must succeed (Zero-Wipe) when supplier_memberships is ${mode}`);
    const jb = await rb.json();
    assert.equal(jb.ok, true);
    assert.deepEqual(jb.supplierMemberships, {});

    const ri = await catalogEdge.onRequestGet({
      request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index', { headers: { Cookie: ctvCookie } }),
      env,
      fetcher: mockFetcher
    });
    assert.equal(ri.status, 200, `index must succeed (Zero-Wipe) when supplier_memberships is ${mode}`);
    const ji = await ri.json();
    assert.equal(ji.ok, true);
    assert.equal(ji.items.length, 2);
  }
});

test('v6.11.18 T30-M07 [3/4]: normalizeKkdayCtvTicketPricing & calculateKkdayCtvTicketQuote — SunWorld NL/TE/NCT vs VinWonders >=140cm/100-<140cm/>=60 tuổi, block _WEB_TICKETS_SYNC 0đ, block C:E->F:H, block 2026->2027, VinWonders PQ 2.222.000đ', async () => {
  const {
    normalizeKkdayCtvTicketPricing,
    calculateKkdayCtvTicketQuote,
    KKDAY_CTV_TICKET_SOURCES
  } = await importEsm('functions', 'api', 'catalog-edge.js');

  assert.equal(KKDAY_CTV_TICKET_SOURCES.SUNWORLD.gid, '1577846474');
  assert.equal(KKDAY_CTV_TICKET_SOURCES.VINWONDERS.gid, '590596868');
  assert.equal(KKDAY_CTV_TICKET_SOURCES.FORBIDDEN_WEB_SYNC_GID, '426931927');

  const rawParks = [
    // Header garbage row -> MUST be filtered out
    { id: 'hdr-1', title: 'LOẠI VÉ', prices: [{ label: 'LOẠI VÉ', F: 100000 }] },
    // 1. VinWonders Phú Quốc — Mandatory verification case (VÉ VIN gid=590596868, F7=802k, G7=618k, H7=618k, 07/01–31/12/2026)
    {
      id: 'tk-vin-pq',
      productId: 'PROD_VIN_PQ',
      ticketId: 'TK_VIN_PQ',
      title: 'VinWonders Phú Quốc',
      destination: 'Phú Quốc',
      sourceGid: '590596868',
      sourceTab: 'VÉ VIN',
      prices: [
        { label: 'LOẠI VÉ', F: 'GIÁ ĐẠI LÝ' }, // Header row inside prices -> MUST be filtered out
        {
          priceId: 'VIN_PQ_STD_2026',
          label: 'Vé vào cửa VinWonders Phú Quốc',
          period: '07/01–31/12/2026',
          C: '950.000đ',
          D: '710.000đ',
          E: '710.000đ',
          F: '802.000đ',
          G: '618.000đ',
          H: '618.000đ',
          netPrice: 750000
        },
        // Blank F:H cell with Public C:E present -> MUST NOT infer free AND MUST NOT substitute C:E for F:H!
        {
          priceId: 'VIN_PQ_VIP_BLANK',
          label: 'Vé VIP chưa có giá đại lý',
          period: '07/01–31/12/2026',
          C: 1500000,
          D: 1100000,
          E: 1100000,
          F: '',
          G: null,
          H: '—'
        },
        // _WEB_TICKETS_SYNC gid=426931927 with 0 price -> MUST be blocked (even if isFree=true leaked!)
        {
          priceId: 'WEB_SYNC_ZERO_ROW',
          label: 'Vé lỗi đồng bộ web sync',
          sourceGid: '426931927',
          sourceTab: '_WEB_TICKETS_SYNC',
          period: '07/01–31/12/2026',
          agencyPrice: 0,
          retailPrice: 950000,
          isFree: true
        }
      ]
    },
    // 2. Sun World Bà Nà Hills (VÉ SUNWORLD gid=1577846474, F:H = NL / TE / NCT)
    {
      id: 'tk-bana',
      productId: 'PROD_SW_BANA',
      title: 'Sun World Bà Nà Hills',
      destination: 'Đà Nẵng',
      sourceGid: '1577846474',
      sourceTab: 'VÉ SUNWORLD',
      prices: [
        {
          priceId: 'SW_BANA_2026',
          label: 'Cáp treo khứ hồi ngoại tỉnh',
          period: '01/01–31/12/2026',
          C: 950000,
          D: 750000,
          E: 750000,
          F: 890000,
          G: 700000,
          H: 700000
        },
        // Explicit source-confirmed free ticket (not from _WEB_TICKETS_SYNC) -> allowed as FREE 0đ
        {
          priceId: 'SW_BANA_FREE',
          label: 'Trẻ em dưới 1m (Miễn phí)',
          period: '01/01–31/12/2026',
          agencyPrice: 0,
          freeConfirmedBySource: true
        }
      ]
    },
    // 3..10: All other existing parks must be preserved cleanly
    { id: 'tk-fansipan', title: 'Sun World Fansipan Legend', destination: 'Sa Pa', sourceGid: '1577846474', prices: [{ priceId: 'SW_FAN', label: 'Cáp treo', period: '01/01–31/12/2026', F: 800000, G: 550000, H: 800000 }] },
    { id: 'tk-hon-thom', title: 'Sun World Hòn Thơm', destination: 'Phú Quốc', sourceGid: '1577846474', prices: [{ priceId: 'SW_HT', label: 'Cáp treo', period: '01/01–31/12/2026', F: 650000, G: 500000, H: 650000 }] },
    { id: 'tk-ky-uc', title: 'Ký ức Hội An', destination: 'Hội An', sourceGid: '1577846474', prices: [{ priceId: 'KU_HA', label: 'Show Ký ức', period: '01/01–31/12/2026', F: 540000, G: 270000, H: 540000 }] },
    { id: 'tk-ha-long', title: 'Sun World Hạ Long', destination: 'Hạ Long', sourceGid: '1577846474', prices: [{ priceId: 'SW_HL', label: 'Công viên Rồng', period: '01/01–31/12/2026', F: 280000, G: 180000, H: 280000 }] },
    { id: 'tk-ba-den', title: 'Sun World Núi Bà Đen', destination: 'Tây Ninh', sourceGid: '1577846474', prices: [{ priceId: 'SW_BD', label: 'Cáp treo Vân Sơn', period: '01/01–31/12/2026', F: 380000, G: 280000, H: 380000 }] },
    { id: 'tk-grand-world', title: 'Grand World Phú Quốc', destination: 'Phú Quốc', sourceGid: '590596868', prices: [{ priceId: 'GW_PQ', label: 'Bảo tàng Gấu Teddy', period: '07/01–31/12/2026', F: 170000, G: 130000, H: 130000 }] },
    { id: 'tk-vin-nt', title: 'VinWonders Nha Trang', destination: 'Nha Trang', sourceGid: '590596868', prices: [{ priceId: 'VIN_NT', label: 'Vé vào cửa', period: '07/01–31/12/2026', F: 880000, G: 660000, H: 660000 }] },
    { id: 'tk-vin-nha', title: 'VinWonders Nam Hội An', destination: 'Hội An', sourceGid: '590596868', prices: [{ priceId: 'VIN_NHA', label: 'Vé vào cửa', period: '07/01–31/12/2026', F: 540000, G: 410000, H: 410000 }] }
  ];

  const normalized2026 = normalizeKkdayCtvTicketPricing(rawParks, { useDate: '2026-06-15' });

  // Header park filtered out; all 10 real parks preserved!
  assert.equal(normalized2026.length, 10, 'Header LOẠI VÉ must be dropped while keeping all 10 parks');
  assert.equal(normalized2026.some((p) => p.id === 'hdr-1'), false);

  // Check VÉ SUNWORLD audience labels: NL / TE / NCT (NEVER rewrite NCT to TE/EB!)
  const bana = normalized2026.find((p) => p.id === 'tk-bana');
  assert.equal(bana.productId, 'PROD_SW_BANA');
  assert.equal(bana.sourceGid, '1577846474');
  const banaMainRows = bana.prices.filter((r) => String(r.priceId || '').startsWith('SW_BANA_2026_'));
  assert.deepEqual(banaMainRows.map((r) => r.audienceLabel), ['NL', 'TE', 'NCT']);
  assert.deepEqual(banaMainRows.map((r) => r.ctvPrice), [890000, 700000, 700000]);
  const banaNct = banaMainRows.find((r) => r.audienceLabel === 'NCT');
  assert.equal(banaNct.audienceKey, 'senior');
  assert.notEqual(banaNct.audienceLabel, 'TE');
  assert.notEqual(banaNct.audienceLabel, 'EB');
  // Explicit source-confirmed free row stays FREE 0đ
  const banaFree = bana.prices.find((r) => r.priceId === 'SW_BANA_FREE');
  assert.equal(banaFree.ctvPrice, 0);
  assert.equal(banaFree.priceStatus, 'FREE');
  assert.equal(banaFree.isFree, true);

  // Check VÉ VIN audience labels: >=140cm / 100-<140cm / >=60 tuổi + IDs preserved + header row removed
  const vinPq = normalized2026.find((p) => p.id === 'tk-vin-pq');
  assert.equal(vinPq.productId, 'PROD_VIN_PQ');
  assert.equal(vinPq.ticketId, 'TK_VIN_PQ');
  assert.equal(vinPq.sourceGid, '590596868');
  assert.equal(vinPq.prices.some((r) => r.label === 'LOẠI VÉ'), false, 'LOẠI VÉ row inside prices must be stripped');

  const vinStdRows = vinPq.prices.filter((r) => String(r.priceId || '').startsWith('VIN_PQ_STD_2026_'));
  assert.deepEqual(vinStdRows.map((r) => r.audienceLabel), ['>=140cm', '100-<140cm', '>=60 tuổi']);
  assert.deepEqual(vinStdRows.map((r) => r.ctvPrice), [802000, 618000, 618000]);
  assert.deepEqual(vinStdRows.map((r) => r.publicPrice), [950000, 710000, 710000]);
  assert.equal(vinStdRows[0].validFrom, '2026-01-07');
  assert.equal(vinStdRows[0].validTo, '2026-12-31');
  assert.equal(vinStdRows[0].netPrice, undefined, 'Sensitive netPrice must be stripped from ticket rows');

  // Blank F:H cells -> null PENDING_PRICE_VERIFY (NO free 0đ inference, NO C:E public price fallback!)
  const vinBlankRows = vinPq.prices.filter((r) => String(r.priceId || '').startsWith('VIN_PQ_VIP_BLANK_'));
  assert.equal(vinBlankRows.length, 3);
  for (const br of vinBlankRows) {
    assert.equal(br.ctvPrice, null, 'Blank F:H cell MUST be null, NEVER 0 or C:E');
    assert.equal(br.isFree, false);
    assert.equal(br.priceStatus, 'PENDING_PRICE_VERIFY');
    assert.equal(br.sellable, false);
    assert.ok(br.publicPrice >= 1100000, 'Public price C:E kept only as reference publicPrice');
  }

  // _WEB_TICKETS_SYNC (gid=426931927) zero price -> BLOCKED (NEVER sellable 0đ!)
  const webSyncRow = vinPq.prices.find((r) => r.priceId === 'WEB_SYNC_ZERO_ROW');
  assert.equal(webSyncRow.ctvPrice, null);
  assert.equal(webSyncRow.sellable, false);
  assert.equal(webSyncRow.priceStatus, 'PENDING_PRICE_VERIFY');
  assert.equal(webSyncRow.priceVerifyReason, 'WEB_SYNC_ZERO_PRICE_BLOCKED');

  // MANDATORY EXAMPLE CHECK:
  // VinWonders Phú Quốc 07/01–31/12/2026 (F7=802k, G7=618k, H7=618k):
  // 2 khách >=140cm + 1 trẻ 100-<140cm = 2×802.000 + 1×618.000 = 2.222.000đ (0 extra markup!)
  const quote2026 = calculateKkdayCtvTicketQuote(
    rawParks[1],
    [
      { audienceLabel: '>=140cm', qty: 2 },
      { audienceLabel: '100-<140cm', qty: 1 }
    ],
    { useDate: '2026-06-15' }
  );
  assert.equal(quote2026.ok, true);
  assert.equal(quote2026.status, 'CONFIRMED');
  assert.equal(quote2026.totalCtvVnd, 2222000, '2×802.000 + 1×618.000 MUST equal exact 2.222.000đ without double markup');
  assert.deepEqual(quote2026.lines.map((l) => l.lineTotalVnd), [1604000, 618000]);

  // MANDATORY 2027 GUARD: Same guests on a 2027 date -> PENDING_PRICE_VERIFY, totalCtvVnd: null (NEVER extrapolate 2026 rates!)
  const normalized2027 = normalizeKkdayCtvTicketPricing([rawParks[1]], { useDate: '2027-02-10' });
  const vin2027Std = normalized2027[0].prices.filter((r) => String(r.priceId || '').startsWith('VIN_PQ_STD_2026_'));
  for (const r27 of vin2027Std) {
    assert.equal(r27.ctvPrice, null, '2026 rate MUST NOT be applied to 2027 date');
    assert.equal(r27.priceStatus, 'PENDING_PRICE_VERIFY');
    assert.equal(r27.priceVerifyReason, 'YEAR_2027_UNVERIFIED');
    assert.equal(r27.sellable, false);
  }
  const quote2027 = calculateKkdayCtvTicketQuote(
    rawParks[1],
    [
      { audienceLabel: '>=140cm', qty: 2 },
      { audienceLabel: '100-<140cm', qty: 1 }
    ],
    { useDate: '2027-02-10' }
  );
  assert.equal(quote2027.ok, false);
  assert.equal(quote2027.status, 'PENDING_PRICE_VERIFY');
  assert.equal(quote2027.requiresPriceVerification, true);
  assert.equal(quote2027.reason, 'YEAR_2027_UNVERIFIED');
  assert.equal(quote2027.totalCtvVnd, null);
});

test('v6.11.18 T30-M07 [4/4]: Zero-KB CTV Isolation, Zero-Emoji & Zero-CDN across all owned files', () => {
  const hubSrc = readText('src', 'views', 'BenchmarkHub.js');
  const edgeSrc = readText('functions', 'api', 'catalog-edge.js');
  const testSrc = readText('tests', 'v61118_t30_m07_ctv_commit_sync.test.cjs');

  // Zero-KB CTV Isolation: NO static import of OpsClient.js, VisualEditor.js, LoyaltyAdminPanel.js, or src/views/ops/* in BenchmarkHub.js
  const forbiddenStaticImportRx = /^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"][^'"]*(?:OpsClient\.js|VisualEditor\.js|LoyaltyAdminPanel\.js|\/ops\/|views\/ops\/)['"]/gm;
  assert.equal(forbiddenStaticImportRx.test(hubSrc), false, 'BenchmarkHub.js MUST have ZERO static imports of OpsClient/VisualEditor/LoyaltyAdminPanel/ops/*');

  // Zero-Emoji & Zero-CDN across all 3 owned files (allowing classic hotel star symbol U+2605 in BenchmarkHub)
  const emojiRx = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\uFE0F]/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;
  for (const [label, src] of [
    ['src/views/BenchmarkHub.js', hubSrc],
    ['functions/api/catalog-edge.js', edgeSrc],
    ['tests/v61118_t30_m07_ctv_commit_sync.test.cjs', testSrc]
  ]) {
    assert.equal(emojiRx.test(src), false, `Zero Unicode Emoji required in ${label}`);
    assert.equal(cdnRx.test(src), false, `Zero External CDN required in ${label}`);
  }
});
