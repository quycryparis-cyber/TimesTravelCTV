'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let Window;
try {
  ({ Window } = require(__pWork('tools', 'node_modules', 'happy-dom')));
} catch (_) {
  ({ Window } = require('happy-dom'));
}

const SAMPLE_HOTELS = [
  {
    id: '548b4915dd309337799865478f436373',
    hotelName: 'ANGEL BEACH HOTEL 4*',
    area: 'Miền Trung',
    province: 'Đà Nẵng',
    stars: 4,
    status: 'PUBLISHED',
    minPrice: 850000,
    albumCount: 40,
    hasAlbum: true,
    updatedAt: '2026-12-15T22:10:00.000Z',
    detail: {
      id: '548b4915dd309337799865478f436373',
      hotelName: 'ANGEL BEACH HOTEL 4*',
      province: 'Đà Nẵng',
      stars: 4,
      updatedAt: '2026-12-15T22:10:00.000Z',
      albumUrl: 'https://drive.google.com/drive/folders/1AngelBeachSampleFolderId123',
      albumPhotos: Array.from({ length: 40 }, (_, i) => ({
        id: 'photo_' + i,
        name: 'Ảnh ' + (i + 1),
        group: i < 15 ? 'Hạng phòng' : 'Hồ bơi & Tiện ích',
        url: 'https://lh3.googleusercontent.com/d/sample_' + i + '=w1200',
        thumb: 'https://lh3.googleusercontent.com/d/sample_' + i + '=w480'
      })),
      programs: [
        {
          id: 'p1',
          kind: 'contract',
          title: 'HỢP ĐỒNG 2026',
          rates: [{ room: 'Deluxe Twin', colLabel: '01/09 - 31/12', baseAmount: 850000, unit: 'VND/room/night' }],
          prices: [{
            rows: [{
              room: 'Deluxe Twin',
              rates: [{ colLabel: '01/09 - 31/12', amount: 850000, unit: 'VND/room/night' }]
            }]
          }],
          includes: [{ text: 'Ăn sáng buffet hàng ngày cho 2 khách' }],
          children: [{ text: 'Trẻ dưới 6 tuổi miễn phí chung giường bố mẹ' }],
          surcharges: [],
          conditions: [],
          notes: []
        }
      ],
      sheetMirror: [
        { type: 'program_banner', text: 'HỢP ĐỒNG 2026' },
        {
          type: 'table',
          headerRows: 1,
          isRoomRateTable: true,
          rows: [
            [{ t: 'Hạng phòng', b: 1 }, { t: '01/09 - 31/12', b: 1 }],
            [{ t: 'Deluxe Twin' }, { t: '850.000', n: 850000, m: 1, u: 'VND/room/night' }]
          ]
        }
      ]
    }
  },
  {
    id: '02fe6f15a3742078b3c91d18c57a616c',
    hotelName: 'RADISSON BLU RESORT 5*',
    area: 'Miền Nam',
    province: 'Phú Quốc',
    stars: 5,
    status: 'PUBLISHED',
    minPrice: 1800000,
    albumCount: 0,
    hasAlbum: true,
    updatedAt: '2026-12-15T21:15:32.000Z',
    detail: {
      id: '02fe6f15a3742078b3c91d18c57a616c',
      hotelName: 'RADISSON BLU RESORT 5*',
      province: 'Phú Quốc',
      stars: 5,
      updatedAt: '2026-12-15T21:15:32.000Z',
      albumUrl: 'https://drive.google.com/drive/folders/1HNi6Bxhj9mYGXcXM1oqN8bxmb6vPQjKt',
      albumPhotos: [],
      programs: [
        {
          id: 'p1',
          kind: 'contract',
          title: 'HỢP ĐỒNG 2026',
          rates: [{ room: 'Deluxe Room', colLabel: 'Mùa thấp điểm', baseAmount: 1800000, unit: 'VND/room/night' }],
          prices: [{
            rows: [{
              room: 'Deluxe Room',
              rates: [{ colLabel: 'Mùa thấp điểm', amount: 1800000, unit: 'VND/room/night' }]
            }]
          }],
          includes: [{ text: 'Ăn sáng buffet hàng ngày' }],
          children: [],
          surcharges: [],
          conditions: [],
          notes: []
        }
      ],
      sheetMirror: [
        { type: 'program_banner', text: 'HỢP ĐỒNG 2026' },
        {
          type: 'table',
          headerRows: 2,
          isRoomRateTable: true,
          rows: [
            [{ t: 'Hạng phòng', b: 1, rs: 2 }, { t: 'Giai đoạn 2026', b: 1, cs: 2 }],
            [{ t: 'Thấp điểm', b: 1 }, { t: 'Cao điểm', b: 1 }],
            [{ t: 'Deluxe Room' }, { t: '1.800.000', n: 1800000, m: 1, u: 'VND/room/night' }, { t: '2.400.000', n: 2400000, m: 1, u: 'VND/room/night' }]
          ]
        },
        { type: 'section_header', text: 'BỮA ĂN BẮT BUỘC' },
        { type: 'text_block', lines: [{ t: '- VND 2,650,000 Net/người lớn - Bữa tối Giáng Sinh (24.12.2026)' }] },
        { type: 'section_header', text: 'BAO GỒM' },
        { type: 'text_block', lines: [{ t: '- Ăn sáng tự chọn hàng ngày' }] }
      ]
    }
  },
  {
    id: '05b31d001e43ab451e943acda36fe293',
    hotelName: 'CENTARA VÂN ĐỒN 5*',
    area: 'Miền Bắc',
    province: 'Quảng Ninh',
    stars: 5,
    status: 'PUBLISHED',
    minPrice: 1600000,
    albumCount: 0,
    hasAlbum: true,
    updatedAt: '2026-12-15T23:00:00.000Z',
    detail: {
      id: '05b31d001e43ab451e943acda36fe293',
      hotelName: 'CENTARA VÂN ĐỒN 5*',
      province: 'Quảng Ninh',
      stars: 5,
      updatedAt: '2026-12-15T23:00:00.000Z',
      albumUrl: 'https://www.centarahotelsresorts.com/centara/cvd',
      albumPhotos: [],
      programs: [
        {
          id: 'p1',
          kind: 'promo',
          title: 'PROMOTION 2026',
          rates: [{ room: 'Deluxe Ocean', colLabel: 'Trong tuần', baseAmount: 1600000, unit: 'VND/room/night' }],
          prices: [{
            rows: [{
              room: 'Deluxe Ocean',
              rates: [{ colLabel: 'Trong tuần', amount: 1600000, unit: 'VND/room/night' }]
            }]
          }],
          includes: [],
          children: [],
          surcharges: [],
          conditions: [],
          notes: []
        }
      ],
      sheetMirror: [
        { type: 'program_banner', text: 'PROMOTION 2026' },
        {
          type: 'table',
          headerRows: 1,
          isRoomRateTable: true,
          rows: [
            [{ t: 'Hạng phòng', b: 1 }, { t: 'Trong tuần', b: 1 }],
            [{ t: 'Deluxe Ocean' }, { t: '1.600.000', n: 1600000, m: 1, u: 'VND/room/night' }]
          ]
        }
      ]
    }
  }
];

function setupDom() {
  const win = new Window({ url: 'https://quycryparis-cyber.github.io/TimesTravelCTV/#hub' });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    HTMLElement: globalThis.HTMLElement,
    DocumentFragment: globalThis.DocumentFragment,
    CustomEvent: globalThis.CustomEvent,
    requestAnimationFrame: globalThis.requestAnimationFrame
  };
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.location = win.location;
  globalThis.localStorage = win.localStorage;
  globalThis.sessionStorage = win.sessionStorage;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.DocumentFragment = win.DocumentFragment;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  return {
    win,
    cleanup() {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
      try { win.close(); } catch (_) {}
    }
  };
}

const flush = () => new Promise(r => setTimeout(r, 35));

test('DOM Smoke Gate (happy-dom): 3 live hotel archetypes x 2 roles (CTV & Admin) + Error Boundary', async () => {
  const { win, cleanup } = setupDom();
  const unhandled = [];
  const onReject = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onReject);

  try {
    const mod = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'views', 'BenchmarkHub.js')).href);
    assert.equal(typeof mod.createBenchmarkHub, 'function');

    for (const role of ['CTV', 'ADMIN']) {
      const host = win.document.createElement('div');
      win.document.body.replaceChildren(host);
      const isAdmin = role === 'ADMIN';
      const detailById = new Map(SAMPLE_HOTELS.map(h => [h.id, h.detail]));

      const hub = mod.createBenchmarkHub(host, {
        loadDetail: async (id) => detailById.get(id),
        onGoStay: () => {},
        onAskSales: () => {},
        onCopy: () => {},
        canManagePhotos: () => isAdmin,
        canEditHotel: () => isAdmin,
        canViewPilotAllotment: () => isAdmin
      });

      hub.setData({
        hotels: SAMPLE_HOTELS.map(({ detail, ...summary }) => summary),
        siteContent: { design: {}, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
      });

      for (const sample of SAMPLE_HOTELS) {
        hub.openHotel(sample.id);
        await flush();

        const detailCard = host.querySelector('.tt-detail-card');
        assert.ok(detailCard, `[${role}] ${sample.hotelName}: detail card must render`);
        const detailBody = detailCard.querySelector('.tt-detail-programs');
        assert.ok(detailBody, `[${role}] ${sample.hotelName}: detailBody must exist`);
        assert.equal(detailBody.getAttribute('aria-busy'), null, `[${role}] ${sample.hotelName}: aria-busy must clear`);
        assert.ok(!detailBody.textContent.includes('Đang tải…'), `[${role}] ${sample.hotelName}: MUST NOT stay frozen at Đang tải…`);
        assert.ok(detailBody.querySelector('.tt-sheet-mirror-wrap, .tt-sheet-rate-table'), `[${role}] ${sample.hotelName}: rate table must render`);

        const stampEl = detailCard.querySelector('.tt-hd-updated');
        assert.ok(stampEl && stampEl.textContent.includes('Cập nhật:'), `[${role}] ${sample.hotelName}: honest Cập nhật timestamp must render`);

        const editPhotoBtn = detailCard.querySelector('.tt-dtab-edit-photo');
        if (isAdmin) {
          assert.ok(editPhotoBtn, `[ADMIN] ${sample.hotelName}: Admin must see "Sửa ảnh khách sạn" button`);
        } else {
          assert.equal(editPhotoBtn, null, `[CTV] ${sample.hotelName}: CTV must NOT see Admin photo button`);
        }

        if (sample.hotelName.includes('RADISSON BLU')) {
          assert.ok(detailBody.textContent.includes('BỮA ĂN BẮT BUỘC'), `[${role}] Radisson Blu PQ must render BỮA ĂN BẮT BUỘC`);
          assert.ok(detailBody.textContent.includes('2,650,000 Net/người lớn'), `[${role}] Radisson Blu PQ must keep public Gala Dinner Net text`);
          assert.ok(detailBody.textContent.includes('BAO GỒM'), `[${role}] Radisson Blu PQ must render BAO GỒM`);
        }
      }
    }

    // Error Boundary test: failing loadDetail clears "Đang tải…" and renders friendly fallback + Retry button
    const errHost = win.document.createElement('div');
    win.document.body.replaceChildren(errHost);
    const errHub = mod.createBenchmarkHub(errHost, {
      loadDetail: async () => { throw new Error('SIMULATED_RENDER_FAILURE'); },
      onGoStay: () => {},
      onAskSales: () => {},
      onCopy: () => {},
      canManagePhotos: () => false
    });
    errHub.setData({
      hotels: [SAMPLE_HOTELS[0]].map(({ detail, ...summary }) => summary),
      siteContent: { design: {}, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
    });
    errHub.openHotel(SAMPLE_HOTELS[0].id);
    await flush();
    const errBody = errHost.querySelector('.tt-detail-programs');
    assert.ok(errBody && !errBody.textContent.includes('Đang tải…'), 'Error Boundary must clear Đang tải…');
    assert.ok(errBody.querySelector('.tt-render-error-fallback'), 'Error Boundary must render fallback card');
    assert.ok(errBody.textContent.includes('Thử lại'), 'Error Boundary must render Retry button');
    assert.equal(unhandled.length, 0, 'Zero unhandled Promise rejections permitted');
  } finally {
    process.off('unhandledRejection', onReject);
    cleanup();
  }
});
