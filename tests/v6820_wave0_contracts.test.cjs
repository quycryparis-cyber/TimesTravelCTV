'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const importEsm = (...parts) => import(repoFileUrl(...parts));

test('v6.8.21 Wave0 [#4] ChildAgeBirthdateParser parses ages, birthdates, mixed input & enforces 3-layer PII firewall', async () => {
  const mod = await importEsm('src', 'utils', 'ChildAgeBirthdateParser.js');

  // 1. Pure ages
  const rAges = mod.parseChildAgesAndBirthdates('4, 8', { expectedCount: 2, checkInDate: '2026-12-25' });
  assert.equal(rAges.ok, true);
  assert.deepEqual(rAges.childAgesPublic, [4, 8]);
  assert.equal(rAges.childAgesRaw, '4, 8');
  assert.equal(
    mod.formatChildrenEmailLine({ childrenCount: 2, childAgesRaw: rAges.childAgesRaw, childAgesEntries: rAges.childAgesEntries }),
    'Trẻ em: 2 bé (4 tuổi, 8 tuổi)'
  );

  // 2. Pure birthdates (2-digit year, Vietnamese prose, dots, slashes)
  const rDob = mod.parseChildAgesAndBirthdates('2-2-22; mùng 3 tháng 3 năm 2023', { expectedCount: 2, checkInDate: '2026-06-15' });
  assert.equal(rDob.ok, true);
  assert.deepEqual(rDob.childAgesPublic, [4, 3]);
  const emailDob = mod.formatChildrenEmailLine({ childrenCount: 2, childAgesRaw: rDob.childAgesRaw, childAgesEntries: rDob.childAgesEntries });
  assert.equal(emailDob, 'Trẻ em: 2 bé (ngày sinh: 2-2-22 và mùng 3 tháng 3 năm 2023)');

  // 3. Mixed age + birthdate (exact client example "4, 2-2-22") & recalculates on check-in change without mutating raw
  const rMixBefore = mod.parseChildAgesAndBirthdates('4, 2-2-22', { expectedCount: 2, checkInDate: '2026-02-01' });
  assert.equal(rMixBefore.ok, true);
  assert.deepEqual(rMixBefore.childAgesPublic, [4, 3], 'Before 2026-02-02 birthday -> age 3');
  const rMixAfter = mod.parseChildAgesAndBirthdates('4, 2-2-22', { expectedCount: 2, checkInDate: '2026-02-02' });
  assert.equal(rMixAfter.ok, true);
  assert.deepEqual(rMixAfter.childAgesPublic, [4, 4], 'On 2026-02-02 birthday -> age 4');
  assert.equal(rMixAfter.childAgesRaw, '4, 2-2-22');
  assert.equal(
    mod.formatChildrenEmailLine({ childrenCount: 2, childAgesRaw: rMixAfter.childAgesRaw, childAgesEntries: rMixAfter.childAgesEntries }),
    'Trẻ em: 2 bé (4 tuổi và ngày sinh: 2-2-22)'
  );

  // 4. Empty optional input when children > 0
  const rEmpty = mod.parseChildAgesAndBirthdates('', { expectedCount: 2, checkInDate: '2026-06-15' });
  assert.equal(rEmpty.ok, true);
  assert.equal(mod.formatChildrenEmailLine({ childrenCount: 2, childAgesRaw: '' }), 'Trẻ em: 2 bé');

  // 5. Validation errors: invalid calendar date, future 2-digit year, age >= 18, count mismatch
  assert.equal(mod.parseChildAgesAndBirthdates('31/02/2022', { expectedCount: 1, checkInDate: '2026-06-15' }).ok, false);
  assert.equal(mod.parseChildAgesAndBirthdates('01/01/35', { expectedCount: 1, checkInDate: '2026-06-15' }).ok, false);
  assert.equal(mod.parseChildAgesAndBirthdates('01/01/05', { expectedCount: 1, checkInDate: '2026-06-15' }).ok, false);
  assert.equal(mod.parseChildAgesAndBirthdates('18', { expectedCount: 1, checkInDate: '2026-06-15' }).ok, false);
  assert.equal(mod.parseChildAgesAndBirthdates('4', { expectedCount: 2, checkInDate: '2026-06-15' }).ok, false);

  // 6. Strict public PII firewall
  const pubLbl = mod.formatPublicChildAgesLabel(rMixAfter.childAgesPublic);
  assert.equal(pubLbl, '4 tuổi, 4 tuổi');
  assert.equal(/\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(pubLbl), false);
  const sanitized = mod.stripBirthdatePiiForPublic({
    childAgesRaw: '4, 2-2-22',
    childAgesEntries: rMixAfter.childAgesEntries,
    childAgesPublic: [4, 4]
  });
  assert.equal(sanitized.childAgesRaw, undefined);
  assert.equal(sanitized.childAgesEntries, undefined);
  assert.deepEqual(sanitized.childAgesPublic, [4, 4]);
});

test('v6.8.21 Wave0 [#2] OpsRoomPriceLookup resolves uniform, variable, missing nights & lookupSeq anti-race', async () => {
  const mod = await importEsm('src', 'utils', 'OpsRoomPriceLookup.js');

  const hotel = {
    id: 'h-test-1',
    hotelName: 'Resort Test 5*',
    programs: [
      {
        title: 'BẢNG GIÁ 2026 NỘI ĐỊA',
        kind: 'standard',
        prices: [
          {
            rows: [
              {
                room: 'Deluxe Garden View',
                rates: [
                  {
                    colLabel: 'Trong tuần',
                    amount: 2000000,
                    unit: 'VND/room/night',
                    period: { periods: [{ from: '2026-06-01', to: '2026-06-30', conflict: false }], blackouts: [], weekdayCodes: [0, 1, 2, 3, 4] }
                  },
                  {
                    colLabel: 'Cuối tuần',
                    amount: 2600000,
                    unit: 'VND/room/night',
                    period: { periods: [{ from: '2026-06-01', to: '2026-06-30', conflict: false }], blackouts: [], weekdayCodes: [5, 6] }
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  };

  // Uniform 2 weekday nights (Mon 2026-06-08 -> Wed 2026-06-10)
  const uniform = mod.lookupOpsRoomNightlySellPrice(hotel, {
    roomName: 'Deluxe Garden View',
    checkIn: '2026-06-08',
    checkOut: '2026-06-10',
    rooms: 2,
    bookingDate: '2026-06-01'
  });
  assert.equal(uniform.ok, true);
  assert.equal(uniform.status, 'EXACT');
  assert.equal(uniform.isUniformRate, true);
  assert.equal(uniform.unitSellPerNight, 2000000);
  assert.equal(uniform.totalForRooms, 8000000);
  assert.equal(uniform.programTitle, 'BẢNG GIÁ 2026 NỘI ĐỊA');

  // Variable nights (Thu 2026-06-11 -> Sat 2026-06-13: 1 weekday 2M + 1 Friday 2.6M)
  const variable = mod.lookupOpsRoomNightlySellPrice(hotel, {
    roomName: 'Deluxe Garden View',
    checkIn: '2026-06-11',
    checkOut: '2026-06-13',
    rooms: 2,
    bookingDate: '2026-06-01'
  });
  assert.equal(variable.ok, true);
  assert.equal(variable.isUniformRate, false);
  assert.equal(variable.segments.length, 2);
  assert.equal(variable.totalPerRoom, 4600000);
  assert.equal(variable.totalForRooms, 9200000);

  // Missing night (2026-06-30 priced, 2026-07-01 missing) -> NEVER fill 0đ or show totalForRooms!
  const partial = mod.lookupOpsRoomNightlySellPrice(hotel, {
    roomName: 'Deluxe Garden View',
    checkIn: '2026-06-30',
    checkOut: '2026-07-02',
    rooms: 1,
    bookingDate: '2026-06-01'
  });
  assert.equal(partial.ok, false);
  assert.equal(partial.totalForRooms, null);
  assert.equal(partial.unitSellPerNight, null);
  assert.deepEqual(partial.missingDates, ['2026-07-01']);
  assert.ok(partial.summaryText.includes('Chưa có giá'));

  // Sequencer anti-race
  const seq = mod.createLookupSequencer();
  const t1 = seq.next();
  const t2 = seq.next();
  assert.equal(seq.isCurrent(t1), false);
  assert.equal(seq.isCurrent(t2), true);
});

test('v6.8.21 Wave0 [#10] OpsVietQr inline mount blocks pendingAttach & enforces strict orderCode-only memo', async () => {
  const qrMod = await importEsm('src', 'utils', 'OpsVietQr.js');
  const { Window } = loadHappyDom();
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;

  // Pending attach order blocked
  const c1 = doc.createElement('div');
  const ctrl1 = qrMod.mountInlineOrderPaymentQr({
    container: c1,
    order: { orderCode: '', pendingAttach: true },
    dataEnv: 'pilot',
    allowOverRemaining: true,
    doc
  });
  assert.ok(c1.textContent.includes('Gắn mã nội bộ để tạo QR'));
  assert.equal(ctrl1.getResult().ok, false);

  // Saved Quick Order allows over-remaining & memo is strictly orderCode ONLY
  const c2 = doc.createElement('div');
  const ctrl2 = qrMod.mountInlineOrderPaymentQr({
    container: c2,
    order: { orderCode: 'TIMESBK0726', remainingReceivable: 2000000 },
    dataEnv: 'pilot',
    allowOverRemaining: true,
    doc
  });
  assert.ok(c2.textContent.includes('MẪU TEST PILOT'));
  assert.equal(c2.textContent.includes('tối đa'), false, 'Quick order inline QR must not display "tối đa..." cap');
  assert.equal(ctrl2.getResult().ok, true);
  assert.equal(ctrl2.getResult().memo, 'TIMESBK0726');
  assert.equal(ctrl2.getResult().qrPayload.includes('MAU TEST PILOT'), false);
  ctrl2.renderQr(5000000);
  assert.equal(ctrl2.getResult().ok, true);
  assert.equal(ctrl2.getResult().amount, 5000000);
  ctrl2.destroy();
  win.close();
});

test('v6.8.21 Wave0 [#4] Tra ky nghi (#p4-quote in assets/prompt4.js) renders single #child-ages-shared box & passes only childAgesPublic', () => {
  const fs = require('node:fs');
  const { resolveRepo } = require('./_portable.cjs');
  const src = fs.readFileSync(resolveRepo('assets/prompt4.js'), 'utf8');
  assert.ok(src.includes("import {parseChildAgesAndBirthdates,CHILD_AGE_INPUT_PLACEHOLDER,CHILD_AGE_INPUT_HINT} from '../src/utils/ChildAgeBirthdateParser.js';"), 'prompt4.js must import ChildAgeBirthdateParser');
  assert.ok(src.includes("x.id='child-ages-shared'"), 'Tra ky nghi fitSummary must render single #child-ages-shared input');
  assert.ok(src.includes("Tuổi bé / Ngày sinh"), 'Tra ky nghi must use unified label "Tuổi bé / Ngày sinh"');
  assert.equal(src.includes("Tuổi trẻ '+(i+1)"), false, 'Tra ky nghi must no longer render N separate number inputs');
  assert.ok(src.includes('ages:parsed.ok?parsed.childAgesPublic:[]'), 'jobFrom() must strictly pass integer childAgesPublic only');
});
