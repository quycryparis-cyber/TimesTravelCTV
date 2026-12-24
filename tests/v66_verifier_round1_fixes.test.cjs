'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let Window;
for (const candidate of [
  __pWork('tools', 'node_modules', 'happy-dom'),
  'happy-dom',
  __pWork("tools", "node_modules", "happy-dom")
]) {
  try {
    ({ Window } = require(candidate));
    if (Window) break;
  } catch (_) {}
}

const ROOT = path.resolve(__dirname, '..');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

function makeRs256Pair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'jwk' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  return { jwk: { ...publicKey, kid: 'kid-v66-audit', alg: 'RS256', use: 'sig' }, privateKey };
}

test('v6.6 Verifier Fix #1: Raw/unsynced Firebase JWT of PENDING_APPROVAL CTV MUST get 403 on /api/catalog-edge while Legacy CTV gets 200', async () => {
  const { signRs256Jwt, clearEdgeAuthCachesForTest } = await importEsm('functions/_lib/edgeAuth.js');
  const { onRequestGet, clearCatalogEdgeCacheForTest } = await importEsm('functions/api/catalog-edge.js');

  clearEdgeAuthCachesForTest();
  clearCatalogEdgeCacheForTest();

  const { jwk, privateKey } = makeRs256Pair();
  const nowSec = Math.floor(Date.now() / 1000);

  // Raw Firebase ID token WITHOUT ctvAccess / ctvApproved / approvalStatus custom claims!
  const mintRawIdToken = (uid, email) => signRs256Jwt({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    email,
    iat: nowSec,
    exp: nowSec + 3600
  }, privateKey, { kid: jwk.kid });

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privateKey,
    CTV_VAULT_KEY: 'a'.repeat(64)
  };

  const mockFetcher = async (url) => {
    if (url.includes('service_accounts/v1/jwk/securetoken')) {
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-audit' }), { status: 200 });
    }
    if (url.endsWith('/portal_ctv_accounts/uid_pending_times160120')) {
      return new Response(JSON.stringify({
        fields: {
          uid: { stringValue: 'uid_pending_times160120' },
          inviteCode: { stringValue: 'TIMES160120' },
          approvalStatus: { stringValue: 'PENDING_APPROVAL' }
        }
      }), { status: 200 });
    }
    if (url.endsWith('/portal_ctv_accounts/uid_legacy_ctv')) {
      return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    }
    if (url.endsWith('/meta/index')) {
      return new Response(JSON.stringify({
        fields: {
          revision: { stringValue: 'r66' },
          indexHash: { stringValue: 'idx66' },
          itemsJson: { stringValue: JSON.stringify([{ id: '1112921349', hotelName: 'Bliss Hội An', minPrice: 2530000 }]) }
        }
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ fields: {} }), { status: 200 });
  };

  const pendingJwt = await mintRawIdToken('uid_pending_times160120', 'newctv@gmail.com');
  const pendingRes = await onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index', {
      headers: { Authorization: `Bearer ${pendingJwt}` }
    }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(pendingRes.status, 403, 'Unsynced PENDING_APPROVAL JWT must be blocked with 403!');
  const pendingBody = await pendingRes.json();
  assert.equal(pendingBody.error, 'ACCOUNT_PENDING_APPROVAL');

  const legacyJwt = await mintRawIdToken('uid_legacy_ctv', 'legacy@gmail.com');
  const legacyRes = await onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index', {
      headers: { Authorization: `Bearer ${legacyJwt}` }
    }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(legacyRes.status, 200, 'Legacy CTV without portal_ctv_accounts doc must pass via Legacy Grace Rule!');
});

test('v6.6 Verifier Fix #2 & #3: Unconfirmed mandatory Gala hides "Tổng tiền trọn gói", child Gala counts 3.25M, and Bliss 24-26/12 PDF matches table/total/optional', async () => {
  const { buildClientQuoteModel, renderClientQuoteText, buildClientQuotePdfNode } = await importEsm('src/views/CtvTools.js');

  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  try {
    const hotel = { id: '1112921349', hotelName: 'Bliss Hội An Beach Resort & Wellness', stars: 5, province: 'Quảng Nam' };

    // Case 2A: Updated per The 20 #4.2: Gala Dinner Le/Tet chi ghi chu, khong cong tong;
    // Unconfirmed mandatory NON-GALA holiday room surcharge still hides "Tổng tiền trọn gói"
    const detailUnconf = {
      ...hotel,
      programs: [{
        id: 'p-winter',
        title: 'Winter Promotion 2026',
        kind: 'promotion',
        prices: [{
          rows: [{
            room: 'Deluxe',
            occupancy: '2 NL',
            rates: [{
              amount: 2530000,
              colLabel: '01/11/2026 - 31/03/2027',
              period: { periods: [{ from: '2026-11-01', to: '2027-03-31' }], blackouts: [] }
            }]
          }]
        }],
        surcharges: [{ text: 'Đêm 31/12/2026: Phụ thu phòng Lễ bắt buộc theo thông báo của khu nghỉ' }]
      }]
    };

    const mUnconf = buildClientQuoteModel({
      hotel,
      detail: detailUnconf,
      roomName: 'Deluxe',
      programTitle: 'Winter Promotion 2026',
      fromDate: '2026-12-30',
      toDate: '2027-01-01',
      rooms: 1,
      adults: 2,
      sellingPerNight: 2530000,
      sellingTotal: 5060000,
      rateStatus: 'EXACT'
    });
    assert.equal(mUnconf.vm.showGrandTotal, false);
    assert.equal(mUnconf.vm.grandTotal, null);
    const txtUnconf = renderClientQuoteText(mUnconf);
    assert.match(txtUnconf, /Tạm tính tiền phòng:\s*5\.060\.000/);
    assert.doesNotMatch(txtUnconf, /Tổng tiền trọn gói/);

    // Case 2B: Updated per The 20 #4.2: Gala Dinner Le/Tet chi ghi chu, khong cong tong
    // Bliss 31/12/2026 - 01/01/2027 (2 NL + 1 TE 8 tuổi): room 2.53M + child stay 250k = 2.78M; Gala moved to galaNotes[]
    const detailGala = {
      ...hotel,
      programs: [{
        id: 'p-winter',
        title: 'Winter Promotion 2026',
        kind: 'promotion',
        childRules: [
          { minAge: 0, maxAge: 5, amount: 0, unit: 'VND/child/night', free: true },
          { minAge: 6, maxAge: 11, amount: 250000, unit: 'VND/child/night', free: false }
        ],
        prices: [{
          rows: [{
            room: 'Deluxe',
            occupancy: '2 NL + 2 TE',
            rates: [{
              amount: 2530000,
              colLabel: '01/11/2026 - 31/03/2027',
              period: { periods: [{ from: '2026-11-01', to: '2027-03-31' }], blackouts: [] }
            }]
          }]
        }],
        surcharges: [{ text: 'Đêm 31/12/2026: Bữa tối Gala bắt buộc NL: 1.300.000 VNĐ · TE (6-11 tuổi): 650.000 VNĐ' }]
      }]
    };
    const mGala = buildClientQuoteModel({
      hotel,
      detail: detailGala,
      roomName: 'Deluxe',
      programTitle: 'Winter Promotion 2026',
      fromDate: '2026-12-31',
      toDate: '2027-01-01',
      rooms: 1,
      adults: 2,
      children: 1,
      childAges: '8',
      sellingPerNight: 2530000,
      sellingTotal: 2530000,
      rateStatus: 'EXACT'
    });
    assert.equal(mGala.vm.mandatorySurchargeTotal, 0);
    assert.equal(mGala.vm.showGrandTotal, true);
    assert.equal(mGala.vm.grandTotal, 2530000 + 250000);
    assert.equal(mGala.vm.galaNotes.length, 1);
    assert.equal(mGala.vm.galaNotes[0].adultAmount, 1300000);
    assert.equal(mGala.vm.galaNotes[0].adultTotalForStay, 2600000);

    // Case 3: Bliss 24-26/12/2026 (2 nights, night 24/12 mandatory 500k room surcharge, optional Noel Gala 1.1M/NL)
    const detailNoel = {
      ...hotel,
      programs: [{
        id: 'p-winter',
        title: 'Winter Promotion 2026',
        kind: 'promotion',
        prices: [{
          rows: [{
            room: 'Deluxe',
            occupancy: '2 NL',
            rates: [{
              amount: 2530000,
              colLabel: '01/11/2026 - 31/03/2027',
              period: { periods: [{ from: '2026-11-01', to: '2027-03-31' }], blackouts: [] }
            }]
          }]
        }],
        surcharges: [
          { text: 'Phụ thu phòng đêm Lễ 24/12/2026 (Bắt buộc): 500.000 VNĐ/phòng/đêm' },
          { text: 'Tiệc Đêm Noel 24/12/2026 (Tùy chọn): 1.100.000 VNĐ/người lớn' }
        ]
      }]
    };
    const mNoel = buildClientQuoteModel({
      hotel,
      detail: detailNoel,
      roomName: 'Deluxe',
      programTitle: 'Winter Promotion 2026',
      fromDate: '2026-12-24',
      toDate: '2026-12-26',
      rooms: 1,
      adults: 2,
      sellingPerNight: 2530000,
      sellingTotal: 5060000,
      rateStatus: 'EXACT'
    });
    assert.equal(mNoel.vm.grandTotal, 5560000);
    const pdfNode = buildClientQuotePdfNode({ vm: mNoel.vm, policies: mNoel.policies, doc: win.document });
    const pdfHtmlText = pdfNode.textContent;
    assert.match(pdfHtmlText, /1 phòng x 1 đêm/);
    assert.match(pdfHtmlText, /500\.000đ/);
    assert.match(pdfHtmlText, /Tiền phòng:\s*5\.060\.000đ/);
    assert.match(pdfHtmlText, /Phụ thu bắt buộc:\s*500\.000đ/);
    assert.match(pdfHtmlText, /5\.560\.000đ/);
    assert.match(pdfHtmlText, /Tùy chọn \(không cộng tự động\)/);
  } finally {
    win.close();
  }
});

test('v6.6 Verifier Fix #4: ComboQuoteView enforces Bliss blackout 04-11/02/2027 & merges Angsana split weekday room rows', async () => {
  const { mountComboQuoteView } = await importEsm('src/views/ComboQuoteView.js');
  const { COMBO_QUOTE_STATUS } = await importEsm('src/ComboEngine.js');

  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = win.document;
  globalThis.window = win;
  try {
    // 4A: Bliss Hội An blackout 04/02 - 11/02/2027 MUST lock ROOM_PRICE_INCOMPLETE
    const blissDetail = {
      id: '1112921349',
      hotelName: 'Bliss Hội An Beach Resort & Wellness',
      programs: [{
        id: 'p-winter',
        title: 'Winter Promotion (01/11/2026 - 31/03/2027, không áp dụng giai đoạn 04/02 - 11/02/2027)',
        kind: 'promotion',
        prices: [{
          rows: [{
            room: 'Deluxe',
            occupancy: '2 NL',
            rates: [{
              amount: 2530000,
              colLabel: '01/11/2026 - 31/03/2027',
              period: { periods: [{ from: '2026-11-01', to: '2027-03-31' }], blackouts: [] }
            }]
          }]
        }]
      }]
    };
    const hostBliss = win.document.createElement('div');
    win.document.body.appendChild(hostBliss);
    const instBliss = mountComboQuoteView(hostBliss, {
      hotel: { id: '1112921349', hotelName: 'Bliss Hội An Beach Resort & Wellness' },
      detail: blissDetail,
      initial: {
        fromDate: '2027-02-04',
        toDate: '2027-02-06',
        rooms: [{ roomName: 'Deluxe', adults: 2 }],
        profit: { adult: '200.000' }
      }
    });
    const resBliss = instBliss.getComboResult();
    assert.equal(resBliss.status, COMBO_QUOTE_STATUS.ROOM_PRICE_INCOMPLETE);
    assert.equal(resBliss.canFinalizeClientQuote, false);
    assert.equal(resBliss.grandTotal, null);
    instBliss.destroy();

    // 4B: Angsana Hồ Tràm split weekday rows merge into 1 single room option in Combo room selector
    const angsanaDetail = {
      id: '876259639',
      hotelName: 'Angsana & Dhawa Hồ Tràm',
      programs: [{
        id: 'p-ang',
        title: 'Gói 2027',
        prices: [{
          rows: [
            { room: 'Garden View Suite King/Twin · Ngày thường', rates: [{ amount: 2800000, colLabel: '03/01/2027 - 05/02/2027', period: { periods: [{ from: '2027-01-03', to: '2027-02-05' }], weekdayCodes: [0, 1, 2, 3, 4] } }] },
            { room: 'Garden View Suite King/Twin · Thứ Sáu', rates: [{ amount: 3200000, colLabel: '03/01/2027 - 05/02/2027', period: { periods: [{ from: '2027-01-03', to: '2027-02-05' }], weekdayCodes: [5] } }] },
            { room: 'Garden View Suite King/Twin · Thứ Bảy', rates: [{ amount: 3600000, colLabel: '03/01/2027 - 05/02/2027', period: { periods: [{ from: '2027-01-03', to: '2027-02-05' }], weekdayCodes: [6] } }] }
          ]
        }]
      }]
    };
    const hostAng = win.document.createElement('div');
    win.document.body.appendChild(hostAng);
    const instAng = mountComboQuoteView(hostAng, {
      hotel: { id: '876259639', hotelName: 'Angsana & Dhawa Hồ Tràm' },
      detail: angsanaDetail,
      initial: {
        fromDate: '2027-01-14', // Thursday
        toDate: '2027-01-16',   // Thursday + Friday = 2.8M + 3.2M = 6.0M!
        profit: { adult: '100.000' }
      }
    });
    const roomOptions = hostAng.querySelectorAll('select option');
    const gardenOpts = Array.from(roomOptions).filter((o) => /Garden View Suite/i.test(o.textContent));
    assert.equal(gardenOpts.length, 1, 'Split weekday rows MUST merge into 1 room option in ComboQuoteView');
    const resAng = instAng.getComboResult();
    assert.equal(resAng.componentTotals.room, 6000000, 'Thursday (2.8M) + Friday (3.2M) must total 6.000.000đ');
    instAng.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    win.close();
  }
});
