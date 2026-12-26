'use strict';

/**
 * v6.11.6 (The 27 Batch 2 — #1 T27-M01):
 * Comprehensive Acceptance Suite for Single Pricing Engine Model 04 (src/StayPricingEngine04.js)
 * Sourced directly from TimesTravel_QuyChuan04_The27.xlsx (Rulebook v2026.12.26):
 *   - 28/28 IT Acceptance Cases (T01..T28, sheet "Nghiệm thu IT")
 *   - 16/16 KOI Verification Cases (K01..K16, sheet "Đối chiếu & test")
 *   - 74/74 KOI Source Room Price Cells (11 + 11 + 13 + 39 = 74, checksum 576,180,000 VND, 0 rooms from addons)
 *   - StayPricingAdapter seam integration (MODEL_04 exact quote + Fail-Closed BLOCK_UNSTRUCTURED_RULE)
 *   - Static Hygiene (ZERO DOM, ZERO Unicode Emoji, ZERO external CDN, ZERO Ops/VisualEditor imports)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const ROOT = resolveRepo();

let M04;
let Adapter;

test.before(async () => {
  M04 = await import(repoFileUrl('src', 'StayPricingEngine04.js'));
  Adapter = await import(repoFileUrl('src', 'utils', 'StayPricingAdapter.js'));
});

test.after(() => {
  if (Adapter && typeof Adapter.registerStayPricingModel04Evaluator === 'function') {
    Adapter.registerStayPricingModel04Evaluator(null);
  }
});

// ============================================================================
// EMBEDDED FIXTURES (0 external file dependency in CI)
// ============================================================================

const DEMO_HOTEL_ID = 'DEMO-HOTEL-04';
const DEMO_REV_V1 = 'rev-demo-2026-12-26-v1';
const KOI_HOTEL_ID = 'DN-KOI-5S';
const KOI_REV_V1 = 'rev-koi-2026-12-25-v1';

/**
 * All 74 verified source room price cells from sheet "Giá phòng có cấu trúc"
 * (11 K26-AUTUMN + 11 K26-INBOUND + 13 K27-SPRING + 39 K27-COMMIT = 74 cells; sum = 576,180,000 VND).
 * Tuple format: [program_id, room_name, market, source_occ, season_label, weekdays, amount, cell_ref]
 */
const KOI_74_SOURCE_CELLS = Object.freeze([
  // K26-AUTUMN (11 cells)
  ['K26-AUTUMN', 'Deluxe Studio', 'DOM', '2 NL + 2 TE', '2026-09-01..2026-12-31', 'ALL', 2090000, 'C13'],
  ['K26-AUTUMN', 'Deluxe', 'DOM', null, '2026-09-01..2026-12-31', 'ALL', 2265000, 'C14'],
  ['K26-AUTUMN', 'Harmony Suite Beachfront', 'DOM', null, '2026-09-01..2026-12-31', 'ALL', 2915000, 'C15'],
  ['K26-AUTUMN', 'Ocean Grand Suite with Pool', 'DOM', null, '2026-09-01..2026-12-31', 'ALL', 4450000, 'C16'],
  ['K26-AUTUMN', '02-bedroom Apartment', 'DOM', '4 NL + 2 TE', '2026-09-01..2026-12-31', 'ALL', 4710000, 'C17'],
  ['K26-AUTUMN', '03-bedroom Apartment', 'DOM', '6 NL + 3 TE', '2026-09-01..2026-12-31', 'ALL', 6630000, 'C18'],
  ['K26-AUTUMN', 'Duplex', 'DOM', null, '2026-09-01..2026-12-31', 'ALL', 6900000, 'C19'],
  ['K26-AUTUMN', 'Duplex with Pool', 'DOM', null, '2026-09-01..2026-12-31', 'ALL', 7705000, 'C20'],
  ['K26-AUTUMN', 'Pool View Bungalow', 'DOM', null, '2026-09-01..2026-12-31', 'ALL', 6940000, 'C21'],
  ['K26-AUTUMN', 'Sapphire Villa', 'DOM', null, '2026-09-01..2026-12-31', 'ALL', 7565000, 'C22'],
  ['K26-AUTUMN', 'Ruby Villa', 'DOM', '7 NL + 3 TE', '2026-09-01..2026-12-31', 'ALL', 8200000, 'C23'],
  // K26-INBOUND (11 cells)
  ['K26-INBOUND', 'Deluxe Studio King/Twin', 'INBOUND', '2 NL + 2 TE', '2026-12-01..2026-12-31', 'ALL', 2525000, 'C37'],
  ['K26-INBOUND', 'Deluxe King/Twin', 'INBOUND', null, '2026-12-01..2026-12-31', 'ALL', 2710000, 'C38'],
  ['K26-INBOUND', 'Harmony Suite Beach Front', 'INBOUND', null, '2026-12-01..2026-12-31', 'ALL', 3400000, 'C39'],
  ['K26-INBOUND', 'Ocean Grand Suite with Pool', 'INBOUND', null, '2026-12-01..2026-12-31', 'ALL', 4940000, 'C40'],
  ['K26-INBOUND', '2 Bedroom Apartment', 'INBOUND', '4 NL + 2 TE', '2026-12-01..2026-12-31', 'ALL', 5325000, 'C41'],
  ['K26-INBOUND', '3 Bedroom Apartment', 'INBOUND', '6 NL + 3 TE', '2026-12-01..2026-12-31', 'ALL', 7300000, 'C42'],
  ['K26-INBOUND', 'Duplex', 'INBOUND', null, '2026-12-01..2026-12-31', 'ALL', 7750000, 'C43'],
  ['K26-INBOUND', 'Duplex With Pool', 'INBOUND', null, '2026-12-01..2026-12-31', 'ALL', 8650000, 'C44'],
  ['K26-INBOUND', 'Pool view Bungalow', 'INBOUND', null, '2026-12-01..2026-12-31', 'ALL', 7750000, 'C45'],
  ['K26-INBOUND', 'Sapphire Villa - (3 bedrooms)', 'INBOUND', null, '2026-12-01..2026-12-31', 'ALL', 8650000, 'C46'],
  ['K26-INBOUND', 'Ruby Villa (3 double + 1 single)', 'INBOUND', '7 NL + 3 TE', '2026-12-01..2026-12-31', 'ALL', 9325000, 'C47'],
  // K27-SPRING (13 cells)
  ['K27-SPRING', 'Deluxe Studio', 'DOM', '2 NL + 2 TE', '2027-01-01..2027-03-31', 'ALL', 2300000, 'C69'],
  ['K27-SPRING', 'Deluxe', 'DOM', null, '2027-01-01..2027-03-31', 'ALL', 2500000, 'C70'],
  ['K27-SPRING', 'Harmony Suite Beach Front', 'DOM', null, '2027-01-01..2027-03-31', 'ALL', 3300000, 'C71'],
  ['K27-SPRING', 'Ocean Grand Suite with Pool', 'DOM', null, '2027-01-01..2027-03-31', 'ALL', 4920000, 'C72'],
  ['K27-SPRING', '2 Bedroom Apartment', 'DOM', '4 NL + 2 TE', '2027-01-01..2027-03-31', 'ALL', 5185000, 'C73'],
  ['K27-SPRING', '3 Bedroom Apartment', 'DOM', '6 NL + 3 TE', '2027-01-01..2027-03-31', 'ALL', 6730000, 'C74'],
  ['K27-SPRING', 'Pool View Bungalow', 'DOM', null, '2027-01-01..2027-03-31', 'ALL', 7660000, 'C75'],
  ['K27-SPRING', 'Duplex', 'DOM', null, '2027-01-01..2027-03-31', 'ALL', 7660000, 'C76'],
  ['K27-SPRING', 'Duplex With Pool', 'DOM', null, '2027-01-01..2027-03-31', 'ALL', 8850000, 'C77'],
  ['K27-SPRING', 'Sapphire Villa (3 bedrooms)', 'DOM', null, '2027-01-01..2027-03-31', 'ALL', 8850000, 'C78'],
  ['K27-SPRING', 'Ruby Villa (3 double + 1 single)', 'DOM', '7 NL + 3 TE', '2027-01-01..2027-03-31', 'ALL', 9780000, 'C79'],
  ['K27-SPRING', 'Sapphire Beachfront Villa (3 bedrooms)', 'DOM', '6 NL + 3 TE', '2027-01-01..2027-03-31', 'ALL', 12730000, 'C80'],
  ['K27-SPRING', 'Ruby Beachfront Villa (3 double + 1 single)', 'DOM', '7 NL + 3 TE', '2027-01-01..2027-03-31', 'ALL', 15370000, 'C81'],
  // K27-COMMIT (39 cells = 13 rooms x 3 columns: LOW, HIGH CN-T5, HIGH T6-T7)
  ['K27-COMMIT', 'Deluxe Studio', 'DOM', '2 NL + 2 TE', 'LOW_2027', 'ALL', 2640000, 'C85'],
  ['K27-COMMIT', 'Deluxe Studio', 'DOM', '2 NL + 2 TE', '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 2860000, 'D85'],
  ['K27-COMMIT', 'Deluxe Studio', 'DOM', '2 NL + 2 TE', '2027-06-01..2027-08-31', 'FRI,SAT', 3060000, 'E85'],
  ['K27-COMMIT', 'Deluxe', 'DOM', null, 'LOW_2027', 'ALL', 2850000, 'C86'],
  ['K27-COMMIT', 'Deluxe', 'DOM', null, '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 3090000, 'D86'],
  ['K27-COMMIT', 'Deluxe', 'DOM', null, '2027-06-01..2027-08-31', 'FRI,SAT', 3290000, 'E86'],
  ['K27-COMMIT', 'Harmony Suite Beach Front', 'DOM', null, 'LOW_2027', 'ALL', 3830000, 'C87'],
  ['K27-COMMIT', 'Harmony Suite Beach Front', 'DOM', null, '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 4140000, 'D87'],
  ['K27-COMMIT', 'Harmony Suite Beach Front', 'DOM', null, '2027-06-01..2027-08-31', 'FRI,SAT', 4340000, 'E87'],
  ['K27-COMMIT', 'Ocean Grand Suite with Pool', 'DOM', null, 'LOW_2027', 'ALL', 5650000, 'C88'],
  ['K27-COMMIT', 'Ocean Grand Suite with Pool', 'DOM', null, '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 6120000, 'D88'],
  ['K27-COMMIT', 'Ocean Grand Suite with Pool', 'DOM', null, '2027-06-01..2027-08-31', 'FRI,SAT', 6320000, 'E88'],
  ['K27-COMMIT', '2 Bedroom Apartment', 'DOM', '4 NL + 2 TE', 'LOW_2027', 'ALL', 6220000, 'C89'],
  ['K27-COMMIT', '2 Bedroom Apartment', 'DOM', '4 NL + 2 TE', '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 6710000, 'D89'],
  ['K27-COMMIT', '2 Bedroom Apartment', 'DOM', '4 NL + 2 TE', '2027-06-01..2027-08-31', 'FRI,SAT', 7210000, 'E89'],
  ['K27-COMMIT', '3 Bedroom Apartment', 'DOM', '6 NL + 3 TE', 'LOW_2027', 'ALL', 7790000, 'C90'],
  ['K27-COMMIT', '3 Bedroom Apartment', 'DOM', '6 NL + 3 TE', '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 8990000, 'D90'],
  ['K27-COMMIT', '3 Bedroom Apartment', 'DOM', '6 NL + 3 TE', '2027-06-01..2027-08-31', 'FRI,SAT', 9790000, 'E90'],
  ['K27-COMMIT', 'Pool View Bungalow', 'DOM', null, 'LOW_2027', 'ALL', 9280000, 'C91'],
  ['K27-COMMIT', 'Pool View Bungalow', 'DOM', null, '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 10030000, 'D91'],
  ['K27-COMMIT', 'Pool View Bungalow', 'DOM', null, '2027-06-01..2027-08-31', 'FRI,SAT', 11030000, 'E91'],
  ['K27-COMMIT', 'Duplex', 'DOM', null, 'LOW_2027', 'ALL', 9105000, 'C92'],
  ['K27-COMMIT', 'Duplex', 'DOM', null, '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 9855000, 'D92'],
  ['K27-COMMIT', 'Duplex', 'DOM', null, '2027-06-01..2027-08-31', 'FRI,SAT', 10855000, 'E92'],
  ['K27-COMMIT', 'Duplex With Pool', 'DOM', null, 'LOW_2027', 'ALL', 10530000, 'C93'],
  ['K27-COMMIT', 'Duplex With Pool', 'DOM', null, '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 11400000, 'D93'],
  ['K27-COMMIT', 'Duplex With Pool', 'DOM', null, '2027-06-01..2027-08-31', 'FRI,SAT', 12400000, 'E93'],
  ['K27-COMMIT', 'Sapphire Villa (3 bedrooms)', 'DOM', null, 'LOW_2027', 'ALL', 10530000, 'C94'],
  ['K27-COMMIT', 'Sapphire Villa (3 bedrooms)', 'DOM', null, '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 11400000, 'D94'],
  ['K27-COMMIT', 'Sapphire Villa (3 bedrooms)', 'DOM', null, '2027-06-01..2027-08-31', 'FRI,SAT', 12400000, 'E94'],
  ['K27-COMMIT', 'Ruby Villa (3 double + 1 single)', 'DOM', '7 NL + 3 TE', 'LOW_2027', 'ALL', 11305000, 'C95'],
  ['K27-COMMIT', 'Ruby Villa (3 double + 1 single)', 'DOM', '7 NL + 3 TE', '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 12265000, 'D95'],
  ['K27-COMMIT', 'Ruby Villa (3 double + 1 single)', 'DOM', '7 NL + 3 TE', '2027-06-01..2027-08-31', 'FRI,SAT', 13265000, 'E95'],
  ['K27-COMMIT', 'Sapphire Beachfront Villa (3 bedrooms)', 'DOM', '6 NL + 3 TE', 'LOW_2027', 'ALL', 12730000, 'C96'],
  ['K27-COMMIT', 'Sapphire Beachfront Villa (3 bedrooms)', 'DOM', '6 NL + 3 TE', '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 13810000, 'D96'],
  ['K27-COMMIT', 'Sapphire Beachfront Villa (3 bedrooms)', 'DOM', '6 NL + 3 TE', '2027-06-01..2027-08-31', 'FRI,SAT', 14810000, 'E96'],
  ['K27-COMMIT', 'Ruby Beachfront Villa (3 double + 1 single)', 'DOM', '7 NL + 3 TE', 'LOW_2027', 'ALL', 15370000, 'C97'],
  ['K27-COMMIT', 'Ruby Beachfront Villa (3 double + 1 single)', 'DOM', '7 NL + 3 TE', '2027-06-01..2027-08-31', 'SUN,MON,TUE,WED,THU', 16690000, 'D97'],
  ['K27-COMMIT', 'Ruby Beachfront Villa (3 double + 1 single)', 'DOM', '7 NL + 3 TE', '2027-06-01..2027-08-31', 'FRI,SAT', 17690000, 'E97']
]);

function buildKoi74RoomPriceRecords() {
  return KOI_74_SOURCE_CELLS.map(([programId, roomName, market, sourceOcc, season, weekdays, amount, cellRef], idx) => {
    const base = {
      block_type: 'ROOM_PRICE',
      hotel_id: KOI_HOTEL_ID,
      revision_id: KOI_REV_V1,
      program_id: programId,
      rule_id: `KOI-CELL-${String(idx + 1).padStart(2, '0')}-${cellRef}`,
      room_id: roomName,
      room_name: roomName,
      market,
      segment: 'FIT',
      weekdays,
      charge_unit: 'ROOM_NIGHT',
      amount,
      charge_mode: 'BASE',
      price_status: 'EXACT',
      price_basis: 'CTV',
      source_occupancy_text: sourceOcc,
      source_occupancy_only: true,
      source_ref: `Nguồn KOI 25.12!${cellRef}`
    };
    if (season === 'LOW_2027') {
      base.date_ranges = [
        { from: '2027-01-01', to: '2027-05-31' },
        { from: '2027-09-01', to: '2027-12-31' }
      ];
    } else {
      const [from, to] = season.split('..');
      base.stay_from = from;
      base.stay_to = to;
    }
    return base;
  });
}

function buildDemoCatalog() {
  return {
    hotel_id: DEMO_HOTEL_ID,
    revision_id: DEMO_REV_V1,
    programs: [
      {
        program_id: 'DEMO-DOM-27',
        name: 'PROMOTION 2027 - NOI DIA',
        market: 'DOM',
        segment: 'FIT',
        book_start: '2026-12-01',
        book_end: '2027-12-31'
      }
    ],
    records: [
      {
        block_type: 'ROOM_PRICE', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'DEMO-DOM-27', rule_id: 'D-DLX', room_id: 'DLX', room_name: 'Deluxe',
        stay_from: '2027-06-01', stay_to: '2027-12-31', weekdays: 'ALL', market: 'DOM',
        charge_unit: 'ROOM_NIGHT', amount: 2000000, charge_mode: 'BASE', price_status: 'EXACT',
        included_adults: 2, extra_bed_allowed: true, source_ref: 'Mẫu 04 C13'
      },
      {
        block_type: 'ADDON', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'DEMO-DOM-27', rule_id: 'D-WEEKEND', charge_key: 'weekend',
        room_scope: 'ALL', stay_from: '2027-06-01', stay_to: '2027-12-31', weekdays: 'FRI,SAT',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 400000, charge_mode: 'AUTO_ADD',
        price_status: 'EXACT', display_name: 'Phụ thu cuối tuần', source_ref: 'Mẫu 04 C22'
      },
      {
        block_type: 'RESTRICTION', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'DEMO-DOM-27', rule_id: 'D-MINSTAY', restriction_type: 'MIN_NIGHTS',
        room_scope: 'ALL', stay_from: '2027-09-02', stay_to: '2027-09-02', weekdays: 'ALL',
        market: 'DOM', min_nights: 2, charge_mode: 'BLOCK', source_ref: 'Mẫu 04 C29'
      },
      {
        block_type: 'ADDON', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'DEMO-DOM-27', rule_id: 'D-AS0', charge_key: 'child_breakfast',
        room_scope: 'ALL', stay_from: '2027-06-01', stay_to: '2027-12-31', weekdays: 'ALL',
        age_min: 0, age_max: 6, market: 'DOM', charge_unit: 'CHILD_NIGHT', amount: 0,
        charge_mode: 'FREE', price_status: 'EXACT', max_sharing_children_per_room: 2,
        display_name: 'Ăn sáng trẻ em dưới 6 tuổi', source_ref: 'Mẫu 04 C19'
      },
      {
        block_type: 'ADDON', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'DEMO-DOM-27', rule_id: 'D-AS6', charge_key: 'child_breakfast',
        room_scope: 'ALL', stay_from: '2027-06-01', stay_to: '2027-12-31', weekdays: 'ALL',
        age_min: 6, age_max: 12, market: 'DOM', charge_unit: 'CHILD_NIGHT', amount: 500000,
        charge_mode: 'AUTO_ADD', price_status: 'EXACT', max_sharing_children_per_room: 2,
        display_name: 'Ăn sáng trẻ em 6 đến dưới 12 tuổi', source_ref: 'Mẫu 04 C20'
      },
      {
        block_type: 'ADDON', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'DEMO-DOM-27', rule_id: 'D-BED-AS', charge_key: 'extra_bed',
        room_scope: 'ALL', stay_from: '2027-06-01', stay_to: '2027-12-31', weekdays: 'ALL',
        age_min: 12, market: 'DOM', charge_unit: 'BED_NIGHT', amount: 1000000,
        charge_mode: 'AUTO_ADD', price_status: 'EXACT', included_items: ['breakfast'],
        display_name: 'Giường phụ + AS', source_ref: 'Mẫu 04 C21'
      },
      {
        block_type: 'ADDON', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'DEMO-DOM-27', rule_id: 'D-LE', charge_key: 'holiday',
        room_scope: 'ALL', stay_from: '2027-09-02', stay_to: '2027-09-02', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 600000, charge_mode: 'AUTO_ADD',
        price_status: 'EXACT', display_name: 'Phụ thu Lễ 02/09', source_ref: 'Mẫu 04 C23'
      },
      {
        block_type: 'ADDON', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'DEMO-DOM-27', rule_id: 'D-CAR', charge_key: 'airport_car',
        room_scope: 'ALL', stay_from: '2027-06-01', stay_to: '2027-12-31', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'VEHICLE_TRIP', amount: 300000, charge_mode: 'OPTIONAL',
        price_status: 'EXACT', display_name: 'Xe đưa đón sân bay', source_ref: 'Mẫu 04 C25'
      },
      {
        block_type: 'ADDON', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'DEMO-DOM-27', rule_id: 'D-GALA', charge_key: 'gala',
        room_scope: 'ALL', stay_from: '2027-12-31', stay_to: '2027-12-31', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'PERSON_EVENT', amount: 3300000, charge_mode: 'NOTE_ONLY',
        price_status: 'EXACT', guest_group: 'Người lớn', display_name: 'Gala bắt buộc',
        source_ref: 'Mẫu 04 C26'
      }
    ]
  };
}

function buildKoiFullCatalog() {
  const roomPrices74 = buildKoi74RoomPriceRecords();
  const addonsAndRules = [
    // K26-AUTUMN child policy + 31/12/2026 on request holiday/gala
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K26-AUTUMN', rule_id: 'K26-AS0', charge_key: 'child_breakfast',
      room_scope: 'ALL', stay_from: '2026-09-01', stay_to: '2026-12-31', weekdays: 'ALL',
      age_min: 0, age_max: 6, market: 'DOM', charge_unit: 'CHILD_NIGHT', amount: 0,
      charge_mode: 'FREE', price_status: 'EXACT', max_sharing_children_per_room: 2,
      display_name: 'Ăn sáng trẻ dưới 6 tuổi', source_ref: 'KOI R32'
    },
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K26-AUTUMN', rule_id: 'K26-AS6', charge_key: 'child_breakfast',
      room_scope: 'ALL', stay_from: '2026-09-01', stay_to: '2026-12-31', weekdays: 'ALL',
      age_min: 6, age_max: 12, market: 'DOM', charge_unit: 'CHILD_NIGHT', amount: 500000,
      charge_mode: 'AUTO_ADD', price_status: 'EXACT', max_sharing_children_per_room: 2,
      display_name: 'Ăn sáng trẻ 6 đến dưới 12 tuổi', source_ref: 'KOI R33'
    },
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K26-AUTUMN', rule_id: 'K26-EB', charge_key: 'extra_bed',
      room_scope: 'ALL', stay_from: '2026-09-01', stay_to: '2026-12-31', weekdays: 'ALL',
      age_min: 12, market: 'DOM', charge_unit: 'BED_NIGHT', amount: 1000000,
      charge_mode: 'AUTO_ADD', price_status: 'EXACT', included_items: ['breakfast'],
      display_name: 'Giường phụ + AS', source_ref: 'KOI R34'
    },
    // K27-SPRING rules from sheet "Bản ghi chuẩn IT - KOI"
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-SPRING', rule_id: 'K-SPR-AS0', charge_key: 'child_breakfast',
      room_scope: 'ALL', stay_from: '2027-01-01', stay_to: '2027-03-31', weekdays: 'ALL',
      age_min: 0, age_max: 6, market: 'DOM', charge_unit: 'CHILD_NIGHT', amount: 0,
      charge_mode: 'FREE', price_status: 'EXACT', max_sharing_children_per_room: 2,
      display_name: 'Ăn sáng trẻ dưới 6 tuổi', source_ref: 'C106'
    },
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-SPRING', rule_id: 'K-SPR-AS6', charge_key: 'child_breakfast',
      room_scope: 'ALL', stay_from: '2027-01-01', stay_to: '2027-03-31', weekdays: 'ALL',
      age_min: 6, age_max: 12, market: 'DOM', charge_unit: 'CHILD_NIGHT', amount: 500000,
      charge_mode: 'AUTO_ADD', price_status: 'EXACT', max_sharing_children_per_room: 2,
      display_name: 'Ăn sáng trẻ 6 đến dưới 12 tuổi', source_ref: 'C107'
    },
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-SPRING', rule_id: 'K-SPR-EB', charge_key: 'extra_bed',
      room_scope: 'ALL', stay_from: '2027-01-01', stay_to: '2027-03-31', weekdays: 'ALL',
      age_min: 12, market: 'DOM', charge_unit: 'BED_NIGHT', amount: 1000000,
      charge_mode: 'AUTO_ADD', price_status: 'EXACT', included_items: ['breakfast'],
      display_name: 'Giường phụ + AS', source_ref: 'C108'
    },
    // Verified holiday surcharges: Deluxe Studio (500k), 2BR Apt (800k), 3BR Apt (1.2M)
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-SPRING', rule_id: 'K-SPR-HOL-JAN', charge_key: 'holiday',
      room_scope: 'Deluxe Studio', stay_from: '2027-01-01', stay_to: '2027-01-01', weekdays: 'ALL',
      market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 500000, charge_mode: 'AUTO_ADD',
      price_status: 'EXACT', display_name: 'Phụ thu Lễ 01/01', source_ref: 'C110 + A82'
    },
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-SPRING', rule_id: 'K-SPR-HOL-2BR', charge_key: 'holiday',
      room_scope: '2 Bedroom Apartment', date_ranges: [{ from: '2027-01-01', to: '2027-01-01' }, { from: '2027-02-05', to: '2027-02-08' }],
      weekdays: 'ALL', market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 800000, charge_mode: 'AUTO_ADD',
      price_status: 'EXACT', display_name: 'Phụ thu Lễ/Tết 2BR', source_ref: 'C114'
    },
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-SPRING', rule_id: 'K-SPR-HOL-3BR', charge_key: 'holiday',
      room_scope: '3 Bedroom Apartment', date_ranges: [{ from: '2027-01-01', to: '2027-01-01' }, { from: '2027-02-05', to: '2027-02-08' }],
      weekdays: 'ALL', market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 1200000, charge_mode: 'AUTO_ADD',
      price_status: 'EXACT', display_name: 'Phụ thu Lễ/Tết 3BR', source_ref: 'C115'
    },
    // Unverified merged scope rooms (C110:C122) — K10
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-SPRING', rule_id: 'K-SPR-HOL-UNVERIFIED-MERGE', charge_key: 'holiday',
      room_ids: ['Deluxe', 'Harmony Suite Beach Front', 'Ocean Grand Suite with Pool', 'Pool View Bungalow', 'Duplex'],
      date_ranges: [{ from: '2027-01-01', to: '2027-01-01' }, { from: '2027-02-05', to: '2027-02-08' }],
      weekdays: 'ALL', market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: null,
      charge_mode: 'ON_REQUEST', price_status: 'ON_REQUEST', unverified_merged_scope: true,
      display_name: 'Phụ thu Lễ/Tết (phạm vi gộp chờ xác minh)', source_ref: 'C110:C122'
    },
    {
      block_type: 'RESTRICTION', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-SPRING', rule_id: 'K-SPR-HOLMIN-JAN', restriction_type: 'MIN_NIGHTS',
      room_scope: 'ALL', stay_from: '2027-01-01', stay_to: '2027-01-01', weekdays: 'ALL',
      market: 'DOM', min_nights: 2, charge_mode: 'BLOCK', source_ref: 'A82'
    },
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-SPRING', rule_id: 'K-SPR-HOL-FEB', charge_key: 'holiday',
      room_scope: 'Deluxe Studio', stay_from: '2027-02-05', stay_to: '2027-02-08', weekdays: 'ALL',
      market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 500000, charge_mode: 'AUTO_ADD',
      price_status: 'EXACT', display_name: 'Phụ thu Tết 05-08/02', source_ref: 'A82 + C110'
    },
    {
      block_type: 'RESTRICTION', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-SPRING', rule_id: 'K-SPR-HOLMIN-FEB', restriction_type: 'MIN_NIGHTS',
      room_scope: 'ALL', stay_from: '2027-02-05', stay_to: '2027-02-08', weekdays: 'ALL',
      market: 'DOM', min_nights: 2, charge_mode: 'BLOCK', source_ref: 'A82'
    },
    // K27-COMMIT Gala 31/12/2027 ON_REQUEST (K09), DIFF TBA (K11), Late Checkout without base (K13), plus optional weekend duplicate guard
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-COMMIT', rule_id: 'K-COM-GALA', charge_key: 'gala',
      room_scope: 'ALL', stay_from: '2027-12-31', stay_to: '2027-12-31', weekdays: 'ALL',
      market: 'DOM', charge_unit: 'PERSON_EVENT', amount: null, raw_price_text: 'Liên hệ Sales',
      charge_mode: 'NOTE_ONLY', price_status: 'ON_REQUEST', guest_group: 'Tất cả khách',
      display_name: 'Tiệc tối bắt buộc 31/12/2027', source_ref: 'A123'
    },
    {
      block_type: 'RESTRICTION', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-COMMIT', rule_id: 'K-COM-DIFF-TBA', restriction_type: 'DIFF_TBA',
      room_scope: 'ALL', market: 'DOM', charge_mode: 'BLOCK', source_ref: 'A125'
    },
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-COMMIT', rule_id: 'K-COM-LCO-18-NO-BASE', charge_key: 'late_checkout',
      exclusive_group: 'late_checkout', tier: 'UNTIL_18',
      room_scope: 'ALL', stay_from: '2027-01-01', stay_to: '2027-12-31', weekdays: 'ALL',
      market: 'DOM', charge_unit: 'PERCENT_OF_BASE', percent: 0.5, percent_base: null,
      charge_mode: 'OPTIONAL', price_status: 'EXACT',
      display_name: 'Trả phòng trễ đến 18:00', source_ref: 'A129'
    },
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-COMMIT', rule_id: 'K-COM-LCO-AFTER18-NO-BASE', charge_key: 'late_checkout',
      exclusive_group: 'late_checkout', tier: 'AFTER_18',
      room_scope: 'ALL', stay_from: '2027-01-01', stay_to: '2027-12-31', weekdays: 'ALL',
      market: 'DOM', charge_unit: 'PERCENT_OF_BASE', percent: 1.0, percent_base: null,
      charge_mode: 'OPTIONAL', price_status: 'EXACT',
      display_name: 'Trả phòng trễ sau 18:00', source_ref: 'A129'
    },
    {
      block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
      program_id: 'K27-COMMIT', rule_id: 'K-COM-WE-DUP-GUARD', charge_key: 'weekend',
      room_scope: 'Deluxe Studio', stay_from: '2027-06-01', stay_to: '2027-08-31', weekdays: 'FRI,SAT',
      market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 200000, charge_mode: 'AUTO_ADD',
      price_status: 'EXACT', display_name: 'Phụ thu cuối tuần (kiểm tra chống cộng trùng cột E85)'
    }
  ];

  return {
    hotel_id: KOI_HOTEL_ID,
    revision_id: KOI_REV_V1,
    programs: [
      { program_id: 'K26-AUTUMN', name: 'AUTUMN FLASH SALE 2026', market: 'DOM', segment: 'FIT', book_end: '2026-12-31' },
      { program_id: 'K26-INBOUND', name: 'PROMOTION 2026 INBOUND', market: 'INBOUND', segment: 'FIT', book_end: '2026-12-31' },
      { program_id: 'K27-SPRING', name: 'SPRING SALE 2027', market: 'DOM', segment: 'FIT', book_end: '2027-03-31' },
      { program_id: 'K27-COMMIT', name: 'COMMIT 2027', market: 'DOM', segment: 'FIT', book_end: '2027-12-31' }
    ],
    records: [...roomPrices74, ...addonsAndRules]
  };
}

// ============================================================================
// PART A: 28/28 ACCEPTANCE CASES (T01..T28, sheet "Nghiệm thu IT")
// ============================================================================

test('T01: Cuối tuần 400k — 04-07/06/2027, 1 phòng (2 đêm T6/T7 + 1 đêm CN, không tính checkout 07) = 6.800.000đ', () => {
  const res = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27',
    roomId: 'DLX',
    checkIn: '2027-06-04',
    checkOut: '2027-06-07',
    bookingDate: '2027-05-01',
    rooms: 1,
    adults: 2
  }, buildDemoCatalog());

  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res.blocked, false);
  assert.equal(res.totalNights, 3);
  assert.equal(res.roomTotalVnd, 6000000);
  assert.equal(res.surchargeTotalVnd, 800000);
  assert.equal(res.grandTotalVnd, 6800000);
  assert.deepEqual(res.nightsBreakdown.map((n) => [n.date, n.totalVnd]), [
    ['2027-06-04', 2400000],
    ['2027-06-05', 2400000],
    ['2027-06-06', 2000000]
  ]);
});

test('T02: Không nhân toàn kỳ — Cùng ca T01 với 2 phòng = 13.600.000đ (400k x 2 phòng x 2 đêm)', () => {
  const res = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27',
    roomId: 'DLX',
    checkIn: '2027-06-04',
    checkOut: '2027-06-07',
    bookingDate: '2027-05-01',
    rooms: 2,
    adults: 2
  }, buildDemoCatalog());

  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res.roomTotalVnd, 12000000);
  assert.equal(res.surchargeTotalVnd, 1600000);
  assert.equal(res.grandTotalVnd, 13600000);
});

test('T03: Giá cuối tuần đã gồm — Cột T6/T7 đã là 2.400.000đ, KHÔNG cộng phụ thu 400k lần hai = 6.800.000đ', () => {
  const catalog = {
    hotel_id: DEMO_HOTEL_ID,
    revision_id: DEMO_REV_V1,
    records: [
      {
        block_type: 'ROOM_PRICE', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'P-WE-INCL', rule_id: 'R-WD', room_id: 'DLX', room_name: 'Deluxe',
        stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'SUN,MON,TUE,WED,THU',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 2000000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ROOM_PRICE', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'P-WE-INCL', rule_id: 'R-WE', room_id: 'DLX', room_name: 'Deluxe',
        stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'FRI,SAT',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 2400000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'P-WE-INCL', rule_id: 'A-WE', charge_key: 'weekend',
        room_scope: 'ALL', stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'FRI,SAT',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 400000, charge_mode: 'AUTO_ADD', price_status: 'EXACT'
      }
    ]
  };
  const res = M04.evaluateStayModel04({
    programId: 'P-WE-INCL',
    roomId: 'DLX',
    checkIn: '2027-06-04',
    checkOut: '2027-06-07',
    bookingDate: '2027-05-01',
    rooms: 1
  }, catalog);

  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res.roomTotalVnd, 6800000);
  assert.equal(res.surchargeTotalVnd, 0);
  assert.equal(res.grandTotalVnd, 6800000);
  assert.equal(res.skippedDuplicateCharges.length, 2);
});

test('T04: Lễ min 2 đêm — 1 đêm 02/09/2027 bị chặn, tuyệt đối không đọc số 2 thành giá tiền', () => {
  const res = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27',
    roomId: 'DLX',
    checkIn: '2027-09-02',
    checkOut: '2027-09-03',
    bookingDate: '2027-08-01',
    rooms: 1
  }, buildDemoCatalog());

  assert.equal(res.blocked, true);
  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.NOT_APPLICABLE);
  assert.equal(res.blockCode, M04.MODEL04_BLOCK_CODES.MIN_NIGHTS_NOT_MET);
  assert.equal(res.minNightsRequired, 2);
  assert.equal(res.grandTotalVnd, null);

  // Also ensure validator rejects a RESTRICTION carrying an amount
  const badRestr = M04.validateModel04Records([{
    block_type: 'RESTRICTION', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
    program_id: 'P1', rule_id: 'BAD-MIN', min_nights: 2, amount: 2
  }]);
  assert.equal(badRestr.blocked, true);
  assert.equal(badRestr.blockCode, M04.MODEL04_BLOCK_CODES.RESTRICTION_HAS_AMOUNT);
});

test('T05: Ngày thiếu giá / Hạn đặt hết / XXX / On request / từ 9xxx -> Chặn, không biến thành 0đ hay lấy giá ngày khác', () => {
  const demo = buildDemoCatalog();

  // (a) Booking date after book_end -> expired
  const expired = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27',
    roomId: 'DLX',
    checkIn: '2027-12-20',
    checkOut: '2027-12-22',
    bookingDate: '2028-01-02'
  }, demo);
  assert.equal(expired.blocked, true);
  assert.equal(expired.status, M04.MODEL04_QUOTE_STATUS.NOT_APPLICABLE);
  assert.equal(expired.blockCode, M04.MODEL04_BLOCK_CODES.PROGRAM_EXPIRED_BOOKING);
  assert.equal(expired.grandTotalVnd, null);

  // (b) Missing rate date (May 2027 outside June-Dec 2027)
  const missingDate = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27',
    roomId: 'DLX',
    checkIn: '2027-05-30',
    checkOut: '2027-06-02',
    bookingDate: '2027-05-01'
  }, demo);
  assert.equal(missingDate.blocked, true);
  assert.equal(missingDate.status, M04.MODEL04_QUOTE_STATUS.CONTACT_SALES);
  assert.equal(missingDate.blockCode, M04.MODEL04_BLOCK_CODES.MISSING_RATE_FOR_DATE);
  assert.deepEqual(missingDate.missingDates, ['2027-05-30', '2027-05-31']);

  // (c) Raw "XXX", "On request", "từ 9xxx" -> CONTACT_SALES, never 0
  for (const rawText of ['XXX', 'On request', 'từ 9xxx']) {
    const out = M04.evaluateStayModel04({
      programId: 'P-OR',
      roomId: 'DLX',
      checkIn: '2027-06-10',
      checkOut: '2027-06-12',
      bookingDate: '2027-05-01'
    }, {
      hotel_id: DEMO_HOTEL_ID,
      revision_id: DEMO_REV_V1,
      records: [{
        block_type: 'ROOM_PRICE', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
        program_id: 'P-OR', rule_id: 'R1', room_id: 'DLX',
        stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: null, raw_price_text: rawText,
        charge_mode: 'BASE', price_status: 'ON_REQUEST'
      }]
    });
    assert.equal(out.blocked, true, `Must block raw_price_text="${rawText}"`);
    assert.equal(out.status, M04.MODEL04_QUOTE_STATUS.CONTACT_SALES);
    assert.equal(out.grandTotalVnd, null);
  }
});

test('T06: KOI Deluxe Studio 5 tuổi — Spring 03-05/01/2027, 2 NL + 1 TE 5t = 4.600.000đ (0đ FREE có chứng cứ)', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    roomId: 'Deluxe Studio',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'Deluxe Studio', adults: 2, children: 1, childrenAges: [5], includedAdults: 2 }]
  }, buildKoiFullCatalog());

  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res.roomTotalVnd, 4600000);
  assert.equal(res.childSurchargeTotalVnd, 0);
  assert.equal(res.grandTotalVnd, 4600000);
});

test('T07: KOI 6 đến <12 tuổi — 6t & 11t đều = 5.600.000đ (0 cộng lãi lên phụ thu trẻ em) + kiểm ngưỡng <=6 vs <6', () => {
  const koi = buildKoiFullCatalog();
  for (const age of [6, 11]) {
    const res = M04.evaluateStayModel04({
      programId: 'K27-SPRING',
      roomId: 'Deluxe Studio',
      checkIn: '2027-01-03',
      checkOut: '2027-01-05',
      bookingDate: '2026-12-26',
      rooms: [{ roomId: 'Deluxe Studio', adults: 2, children: 1, childrenAges: [age], includedAdults: 2 }],
      markup: { amount: 0.1, unit: 'PERCENT_ROOM' } // 10% on room only; 0% on child surcharge!
    }, koi);

    assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
    assert.equal(res.roomTotalVnd, 4600000);
    assert.equal(res.childSurchargeTotalVnd, 1000000);
    assert.equal(res.ctvGrandTotalVnd, 5600000);
    assert.equal(res.grandTotalVnd, 5600000);
    // Markup is 10% of 4,600,000 = 460,000 (NOT 560,000 — 0 markup on child surcharge!)
    assert.equal(res.markupTotalVnd, 460000);
    assert.equal(res.clientGrandTotalVnd, 6060000);
  }

  // Rule #09: Inclusive <=6 vs Exclusive <6 simulation for age 6
  const inclusiveSixCatalog = {
    hotel_id: 'H-SIM',
    revision_id: 'rev-sim',
    records: [
      {
        block_type: 'ROOM_PRICE', hotel_id: 'H-SIM', revision_id: 'rev-sim',
        program_id: 'P-INCL6', rule_id: 'R1', room_id: 'DLX',
        stay_from: '2027-01-01', stay_to: '2027-01-31', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 2300000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'H-SIM', revision_id: 'rev-sim',
        program_id: 'P-INCL6', rule_id: 'C-LE6', charge_key: 'child_breakfast',
        room_scope: 'ALL', stay_from: '2027-01-01', stay_to: '2027-01-31', weekdays: 'ALL',
        age_min: 0, age_max: 6, age_max_inclusive: true, market: 'DOM',
        charge_unit: 'CHILD_NIGHT', amount: 0, charge_mode: 'FREE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'H-SIM', revision_id: 'rev-sim',
        program_id: 'P-INCL6', rule_id: 'C-7-11', charge_key: 'child_breakfast',
        room_scope: 'ALL', stay_from: '2027-01-01', stay_to: '2027-01-31', weekdays: 'ALL',
        age_min: 7, age_max: 12, market: 'DOM',
        charge_unit: 'CHILD_NIGHT', amount: 500000, charge_mode: 'AUTO_ADD', price_status: 'EXACT'
      }
    ]
  };
  const sim6 = M04.evaluateStayModel04({
    programId: 'P-INCL6',
    roomId: 'DLX',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'DLX', adults: 2, children: 1, childrenAges: [6], includedAdults: 2 }]
  }, inclusiveSixCatalog);
  assert.equal(sim6.grandTotalVnd, 4600000, 'When age_max_inclusive=true (<=6), age 6 must be FREE');
});

test('T08: KOI đủ 12 tuổi / 3 NL kê 1 giường phụ = 6.600.000đ (không cộng AS lần 2; chặn nếu chưa xác minh giường)', () => {
  const koi = buildKoiFullCatalog();

  // Case 1: 3 adults (or 2 adults + 12yo child) with extraBedAllowed=true -> 6,600,000
  const res3NL = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'Deluxe Studio', adults: 3, children: 0, includedAdults: 2, extraBedRequested: 1, extraBedAllowed: true }]
  }, koi);
  assert.equal(res3NL.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res3NL.roomTotalVnd, 4600000);
  assert.equal(res3NL.surchargeTotalVnd, 2000000);
  assert.equal(res3NL.grandTotalVnd, 6600000);

  // Case 2: 2 adults + 1 child aged 12 (classified as adult/extra-bed) -> 6,600,000, 0 extra breakfast double-charge
  const resAge12 = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'Deluxe Studio', adults: 2, children: 1, childrenAges: [12], includedAdults: 2, extraBedAllowed: true }]
  }, koi);
  assert.equal(resAge12.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(resAge12.childSurchargeTotalVnd, 0);
  assert.equal(resAge12.grandTotalVnd, 6600000);

  // Case 3: extraBedAllowed unverified (null) -> BLOCKED OCCUPANCY_UNVERIFIED
  const unverified = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'Deluxe Studio', adults: 3, includedAdults: 2, extraBedRequested: 1, extraBedAllowed: null }]
  }, koi);
  assert.equal(unverified.blocked, true);
  assert.equal(unverified.blockCode, M04.MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED);
  assert.equal(unverified.grandTotalVnd, null);
});

test('T09: KOI cuối tuần đã có cột giá — Commit 04-07/06/2027, Deluxe Studio 2 NL = 8.980.000đ (3.060k x 2 + 2.860k)', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-COMMIT',
    roomId: 'Deluxe Studio',
    checkIn: '2027-06-04',
    checkOut: '2027-06-07',
    bookingDate: '2027-05-01',
    rooms: 1,
    adults: 2
  }, buildKoiFullCatalog());

  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res.roomTotalVnd, 8980000);
  assert.equal(res.surchargeTotalVnd, 0, 'Must NOT double-add weekend surcharge over E85 weekend rate column');
  assert.equal(res.grandTotalVnd, 8980000);
  assert.equal(res.skippedDuplicateCharges.length, 2);
});

test('T10: KOI Lễ/Tết đã xác minh — Spring 01-03/01/2027 Deluxe Studio 2 NL = 5.100.000đ (lễ chỉ thu đêm 01/01)', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    roomId: 'Deluxe Studio',
    checkIn: '2027-01-01',
    checkOut: '2027-01-03',
    bookingDate: '2026-12-26',
    rooms: 1,
    adults: 2
  }, buildKoiFullCatalog());

  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res.roomTotalVnd, 4600000);
  assert.equal(res.surchargeTotalVnd, 500000);
  assert.equal(res.grandTotalVnd, 5100000);
  assert.deepEqual(res.nightsBreakdown.map((n) => [n.date, n.totalVnd]), [
    ['2027-01-01', 2800000],
    ['2027-01-02', 2300000]
  ]);
});

test('T11: Gala bắt buộc — Radisson 31/12 (3.300.000/người/lần): hiển thị riêng ngoài tổng, bắt buộc xác nhận, không lộ NET', () => {
  const radisson = {
    hotel_id: 'PQ-RADISSON-5S',
    revision_id: 'rev-rad-2027',
    records: [
      {
        block_type: 'ROOM_PRICE', hotel_id: 'PQ-RADISSON-5S', revision_id: 'rev-rad-2027',
        program_id: 'RAD-27', rule_id: 'R-DLX', room_id: 'DLX', room_name: 'Deluxe',
        stay_from: '2027-12-20', stay_to: '2028-01-05', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 3500000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'PQ-RADISSON-5S', revision_id: 'rev-rad-2027',
        program_id: 'RAD-27', rule_id: 'RAD-GALA-3112', charge_key: 'gala',
        room_scope: 'ALL', stay_from: '2027-12-31', stay_to: '2027-12-31', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'PERSON_EVENT', amount: 3300000, charge_mode: 'NOTE_ONLY',
        price_status: 'EXACT', price_basis: 'CTV', guest_group: 'Người lớn',
        display_name: 'Gala Dinner 31/12 bắt buộc'
      }
    ]
  };
  const res = M04.evaluateStayModel04({
    programId: 'RAD-27',
    roomId: 'DLX',
    checkIn: '2027-12-30',
    checkOut: '2028-01-01',
    bookingDate: '2027-11-01',
    rooms: 1,
    adults: 2,
    role: 'ctv'
  }, radisson);

  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res.roomTotalVnd, 7000000);
  assert.equal(res.roomAndSurchargeTotalVnd, 7000000);
  assert.equal(res.grandTotalVnd, 7000000, 'Gala MUST NOT be added into room/grand total');
  assert.equal(res.requiresGalaConfirmation, true);
  assert.equal(res.canAutoConfirmBooking, false);
  assert.equal(res.galaNotes.length, 1);
  assert.equal(res.galaNotes[0].date, '2027-12-31');
  assert.equal(res.galaNotes[0].guestGroup, 'Người lớn');
  assert.equal(res.galaNotes[0].amountVnd, 3300000);
  assert.equal(res.galaNotes[0].excludedFromTotal, true);

  // Also test NET-only Gala -> must NEVER leak NET amount to CTV, shows "Liên hệ Sales"
  const netGalaRes = M04.evaluateStayModel04({
    programId: 'RAD-NET',
    roomId: 'DLX',
    checkIn: '2027-12-30',
    checkOut: '2028-01-01',
    bookingDate: '2027-11-01',
    role: 'ctv'
  }, {
    hotel_id: 'PQ-RADISSON-5S',
    revision_id: 'rev-rad-net',
    records: [
      { ...radisson.records[0], program_id: 'RAD-NET' },
      { ...radisson.records[1], program_id: 'RAD-NET', price_basis: 'NET', amount: 2800000 }
    ]
  });
  assert.equal(netGalaRes.blocked, true);
  assert.equal(netGalaRes.galaNotes[0].amountVnd, null);
  assert.equal(netGalaRes.galaNotes[0].displayPrice, 'Liên hệ Sales');
  assert.equal(/2800000|\bnet\b/i.test(JSON.stringify(netGalaRes)), false, 'NET Gala price must never leak to CTV JSON');
});

test('T12: Không lấy phụ thu làm giá từ — KOI Autumn còn hiệu lực -> 2.090.000đ (không lấy 500k phụ thu trẻ em)', () => {
  const card = M04.pickModel04CardFromPrice(buildKoiFullCatalog(), {
    asOfDate: '2026-12-26',
    market: 'DOM'
  });
  assert.equal(card.found, true);
  assert.equal(card.amountVnd, 2090000);
  assert.equal(card.roomName, 'Deluxe Studio');
  assert.equal(card.programId, 'K26-AUTUMN');
});

test('T13: Phụ thu xe — 300.000/xe/chuyến x 2 xe x 1 chuyến = 600.000đ (không nhân 3 đêm hay 4 khách)', () => {
  const res = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27',
    roomId: 'DLX',
    checkIn: '2027-06-01',
    checkOut: '2027-06-04', // 3 weekday nights (Tue, Wed, Thu) = 6,000,000
    bookingDate: '2027-05-01',
    rooms: [{ roomId: 'DLX', adults: 2, children: 2, childrenAges: [3, 4], includedAdults: 2 }],
    selectedAddons: [{ ruleId: 'D-CAR', vehicles: 2, trips: 1 }]
  }, buildDemoCatalog());

  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res.roomTotalVnd, 6000000);
  assert.equal(res.otherSurchargeTotalVnd, 600000);
  assert.equal(res.grandTotalVnd, 6600000);

  // Standalone service evaluation = 600,000
  const standalone = M04.evaluateServiceOrTourModel04({
    programId: 'DEMO-DOM-27',
    selectedAddons: [{ ruleId: 'D-CAR', vehicles: 2, trips: 1 }]
  }, buildDemoCatalog());
  assert.equal(standalone.grandTotalVnd, 600000);
});

test('T14: Giá phần trăm — Late checkout 50% đêm cuối (3.000.000) = 1.500.000đ; độc quyền với 100% sau 18h', () => {
  const lcoCatalog = {
    hotel_id: 'H-LCO',
    revision_id: 'rev-lco',
    records: [
      {
        block_type: 'ROOM_PRICE', hotel_id: 'H-LCO', revision_id: 'rev-lco',
        program_id: 'P-LCO', rule_id: 'N1', room_id: 'DLX',
        stay_from: '2027-06-03', stay_to: '2027-06-03', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 2000000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ROOM_PRICE', hotel_id: 'H-LCO', revision_id: 'rev-lco',
        program_id: 'P-LCO', rule_id: 'N2', room_id: 'DLX',
        stay_from: '2027-06-04', stay_to: '2027-06-04', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 3000000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'H-LCO', revision_id: 'rev-lco',
        program_id: 'P-LCO', rule_id: 'LCO-18', charge_key: 'late_checkout',
        exclusive_group: 'late_checkout', tier: 'UNTIL_18',
        room_scope: 'ALL', stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'PERCENT_OF_BASE', percent: 0.5, percent_base: 'LAST_NIGHT',
        charge_mode: 'OPTIONAL', price_status: 'EXACT', display_name: 'Trả phòng trễ đến 18h'
      },
      {
        block_type: 'ADDON', hotel_id: 'H-LCO', revision_id: 'rev-lco',
        program_id: 'P-LCO', rule_id: 'LCO-AFTER18', charge_key: 'late_checkout',
        exclusive_group: 'late_checkout', tier: 'AFTER_18',
        room_scope: 'ALL', stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'PERCENT_OF_BASE', percent: 1.0, percent_base: 'LAST_NIGHT',
        charge_mode: 'OPTIONAL', price_status: 'EXACT', display_name: 'Trả phòng trễ sau 18h'
      }
    ]
  };

  // 50% of last night (3M) = 1.5M; even if both tiers accidentally passed, exclusive_group prevents charging both!
  const res50 = M04.evaluateStayModel04({
    programId: 'P-LCO',
    roomId: 'DLX',
    checkIn: '2027-06-03',
    checkOut: '2027-06-05',
    bookingDate: '2027-05-01',
    selectedAddons: [{ ruleId: 'LCO-18' }, { ruleId: 'LCO-AFTER18' }]
  }, lcoCatalog);

  assert.equal(res50.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res50.roomTotalVnd, 5000000);
  assert.equal(res50.surchargeTotalVnd, 1500000);
  assert.equal(res50.grandTotalVnd, 6500000);
  assert.equal(res50.skippedDuplicateCharges.some((s) => s.reason === 'EXCLUSIVE_GROUP_ALREADY_APPLIED'), true);

  // 100% after 18h alone = 3.0M
  const res100 = M04.evaluateStayModel04({
    programId: 'P-LCO',
    roomId: 'DLX',
    checkIn: '2027-06-03',
    checkOut: '2027-06-05',
    bookingDate: '2027-05-01',
    selectedAddons: [{ ruleId: 'LCO-AFTER18' }]
  }, lcoCatalog);
  assert.equal(res100.surchargeTotalVnd, 3000000);
  assert.equal(res100.grandTotalVnd, 8000000);
});

test('T15: Landtour nhiều đối tượng — Bà Nà 2 NL VN + 1 TE VN + 1 em bé <1m = 3.600.000đ (0 phụ thu 100k quốc tế) + TOUR_GROUP vs PERSON_TOUR', () => {
  const landtourCatalog = {
    hotel_id: 'LT-BANA-DN',
    revision_id: 'rev-lt-27',
    records: [
      {
        block_type: 'ADDON', hotel_id: 'LT-BANA-DN', revision_id: 'rev-lt-27',
        program_id: 'LT-BANA', rule_id: 'BANA-ADULT', guest_group: 'ADULT_VN',
        market: 'ALL', charge_unit: 'PERSON_TOUR', amount: 1270000,
        charge_mode: 'AUTO_ADD', price_status: 'EXACT', display_name: 'Người lớn'
      },
      {
        block_type: 'ADDON', hotel_id: 'LT-BANA-DN', revision_id: 'rev-lt-27',
        program_id: 'LT-BANA', rule_id: 'BANA-CHILD', guest_group: 'CHILD_VN',
        market: 'ALL', charge_unit: 'PERSON_TOUR', amount: 1060000,
        charge_mode: 'AUTO_ADD', price_status: 'EXACT', display_name: 'Trẻ em 1m-1m4'
      },
      {
        block_type: 'ADDON', hotel_id: 'LT-BANA-DN', revision_id: 'rev-lt-27',
        program_id: 'LT-BANA', rule_id: 'BANA-INF', guest_group: 'INFANT_UNDER_1M',
        market: 'ALL', charge_unit: 'PERSON_TOUR', amount: 0,
        charge_mode: 'FREE', price_status: 'EXACT', display_name: 'Em bé dưới 1m'
      },
      {
        block_type: 'ADDON', hotel_id: 'LT-BANA-DN', revision_id: 'rev-lt-27',
        program_id: 'LT-BANA', rule_id: 'BANA-FOREIGN', charge_key: 'foreign_surcharge',
        market: 'INBOUND', charge_unit: 'PERSON_TOUR', amount: 100000,
        charge_mode: 'AUTO_ADD', price_status: 'EXACT', display_name: 'Phụ thu khách nước ngoài'
      },
      {
        block_type: 'ADDON', hotel_id: 'LT-BANA-DN', revision_id: 'rev-lt-27',
        program_id: 'LT-BANA', rule_id: 'T-GROUP', charge_key: 'tour_group_fee',
        market: 'ALL', charge_unit: 'TOUR_GROUP', amount: 400000,
        charge_mode: 'OPTIONAL', price_status: 'EXACT', display_name: 'Tour trọn đoàn'
      },
      {
        block_type: 'ADDON', hotel_id: 'LT-BANA-DN', revision_id: 'rev-lt-27',
        program_id: 'LT-BANA', rule_id: 'T-PAX', charge_key: 'person_tour_fee',
        market: 'ALL', charge_unit: 'PERSON_TOUR', amount: 400000,
        charge_mode: 'OPTIONAL', price_status: 'EXACT', display_name: 'Tour theo khách'
      }
    ]
  };

  // Pure VN group: 2 x 1,270,000 + 1,060,000 + 0 = 3,600,000 (NO 100k foreign surcharge!)
  const vnRes = M04.evaluateServiceOrTourModel04({
    programId: 'LT-BANA',
    serviceDate: '2027-05-15',
    participants: [
      { groupKey: 'ADULT_VN', market: 'DOM', count: 2 },
      { groupKey: 'CHILD_VN', market: 'DOM', count: 1 },
      { groupKey: 'INFANT_UNDER_1M', market: 'DOM', count: 1 }
    ]
  }, landtourCatalog);
  assert.equal(vnRes.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(vnRes.grandTotalVnd, 3600000);

  // Mixed group (2 VN + 1 Foreign adult): 100k foreign surcharge applies ONLY once to the 1 foreign guest
  const mixedRes = M04.evaluateServiceOrTourModel04({
    programId: 'LT-BANA',
    serviceDate: '2027-05-15',
    participants: [
      { groupKey: 'ADULT_VN', market: 'DOM', count: 2 },
      { groupKey: 'ADULT_VN', market: 'INBOUND', count: 1 }
    ]
  }, landtourCatalog);
  assert.equal(mixedRes.grandTotalVnd, 3 * 1270000 + 100000);

  // Rule 13.7: TOUR_GROUP = 400,000 regardless of 4 guests vs PERSON_TOUR = 1,600,000 for 4 guests
  const tourGrp = M04.evaluateServiceOrTourModel04({
    programId: 'LT-BANA',
    selectedAddons: [{ ruleId: 'T-GROUP', tours: 1, guests: 4 }]
  }, landtourCatalog);
  assert.equal(tourGrp.grandTotalVnd, 400000);

  const paxTour = M04.evaluateServiceOrTourModel04({
    programId: 'LT-BANA',
    selectedAddons: [{ ruleId: 'T-PAX', tours: 1, guests: 4 }]
  }, landtourCatalog);
  assert.equal(paxTour.grandTotalVnd, 1600000);
});

test('T16: Giường phụ đúng phòng — 1 Double + 1 Twin, chỉ Twin kê 1 giường phụ (chặn nếu hạng cấm kê)', () => {
  const demo = buildDemoCatalog();
  const res = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27',
    checkIn: '2027-06-01',
    checkOut: '2027-06-03', // 2 weekday nights
    bookingDate: '2027-05-01',
    rooms: [
      { roomId: 'DLX', roomName: 'Deluxe', bedType: 'DOUBLE', adults: 2, extraBedRequested: 0, includedAdults: 2 },
      { roomId: 'DLX', roomName: 'Deluxe', bedType: 'TWIN', adults: 3, extraBedRequested: 1, extraBedAllowed: true, includedAdults: 2 }
    ]
  }, demo);

  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res.roomTotalVnd, 8000000); // 2 rooms x 2 nights x 2M
  assert.equal(res.surchargeTotalVnd, 2000000); // ONLY 1 bed x 2 nights on Twin (NOT 4M!)
  assert.equal(res.grandTotalVnd, 10000000);
  assert.equal(res.roomsBreakdown[0].extraBedsCharged, 0);
  assert.equal(res.roomsBreakdown[1].extraBedsCharged, 1);

  // Room forbidding extra bed -> BLOCKED EXTRA_BED_NOT_ALLOWED
  const blocked = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27',
    checkIn: '2027-06-01',
    checkOut: '2027-06-03',
    bookingDate: '2027-05-01',
    rooms: [{ roomId: 'DLX', bedType: 'DOUBLE', adults: 3, extraBedRequested: 1, extraBedAllowed: false, includedAdults: 2 }]
  }, demo);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.blockCode, M04.MODEL04_BLOCK_CODES.EXTRA_BED_NOT_ALLOWED);
});

test('T17: Giá nguồn thiếu đơn vị hoặc đơn vị mơ hồ ("đêm", "lần", "tour") -> Chặn báo giá, không coi 0', () => {
  for (const badUnit of ['', null, 'đêm', 'lần', 'tour', 'UNKNOWN']) {
    const check = M04.normalizeChargeUnit(badUnit);
    assert.equal(check.ok, false, `Unit "${badUnit}" must be rejected`);

    const quote = M04.evaluateStayModel04({
      programId: 'P-BAD-UNIT',
      roomId: 'DLX',
      checkIn: '2027-06-01',
      checkOut: '2027-06-03',
      bookingDate: '2027-05-01'
    }, {
      hotel_id: 'H-BAD',
      revision_id: 'rev-bad',
      records: [{
        block_type: 'ROOM_PRICE', hotel_id: 'H-BAD', revision_id: 'rev-bad',
        program_id: 'P-BAD-UNIT', rule_id: 'R1', room_id: 'DLX',
        stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'ALL',
        market: 'DOM', charge_unit: badUnit, amount: 2000000, charge_mode: 'BASE', price_status: 'EXACT'
      }]
    });
    assert.equal(quote.blocked, true);
    assert.equal(quote.status, M04.MODEL04_QUOTE_STATUS.CONTACT_SALES);
    assert.equal(quote.blockCode, M04.MODEL04_BLOCK_CODES.MISSING_CHARGE_UNIT);
    assert.equal(quote.grandTotalVnd, null);
  }
});

test('T18: Quyền lợi 2/3 đêm — Sheraton 2026 (2N trà chiều; 3N trà chiều + nâng hạng + buffet sáng), không mang sang 2027, không cộng thành tiền', () => {
  const sheraton = {
    hotel_id: 'DN-SHERATON-5S',
    revision_id: 'rev-she-26-27',
    records: [
      // 2026 TOP ACCOUNT
      {
        block_type: 'ROOM_PRICE', hotel_id: 'DN-SHERATON-5S', revision_id: 'rev-she-26-27',
        program_id: 'SHE-TOP-2026', rule_id: 'R26', room_id: 'DLX', room_name: 'Deluxe',
        stay_from: '2026-01-01', stay_to: '2026-12-31', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 4000000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'BENEFIT', hotel_id: 'DN-SHERATON-5S', revision_id: 'rev-she-26-27',
        program_id: 'SHE-TOP-2026', rule_id: 'B26-BF', room_scope: 'ALL',
        stay_from: '2026-01-01', stay_to: '2026-12-31', market: 'DOM',
        min_nights: 1, title: 'Buffet sáng hằng ngày'
      },
      {
        block_type: 'BENEFIT', hotel_id: 'DN-SHERATON-5S', revision_id: 'rev-she-26-27',
        program_id: 'SHE-TOP-2026', rule_id: 'B26-TEA', room_scope: 'ALL',
        stay_from: '2026-01-01', stay_to: '2026-12-31', market: 'DOM',
        min_nights: 2, title: 'Trà chiều cho 2 khách'
      },
      {
        block_type: 'BENEFIT', hotel_id: 'DN-SHERATON-5S', revision_id: 'rev-she-26-27',
        program_id: 'SHE-TOP-2026', rule_id: 'B26-UPG', room_scope: 'DLX',
        stay_from: '2026-01-01', stay_to: '2026-12-31', market: 'DOM',
        min_nights: 3, title: 'Nâng hạng phòng miễn phí', upgrade_target_room: 'Ocean View', availability_prerequisite: true
      },
      // 2027 TOP ACCOUNT (only breakfast, NO 2026 tea/upgrade!) + unapproved NET child breakfast (#15)
      {
        block_type: 'ROOM_PRICE', hotel_id: 'DN-SHERATON-5S', revision_id: 'rev-she-26-27',
        program_id: 'SHE-TOP-2027', rule_id: 'R27', room_id: 'DLX', room_name: 'Deluxe',
        stay_from: '2027-01-01', stay_to: '2027-12-31', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 4200000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'BENEFIT', hotel_id: 'DN-SHERATON-5S', revision_id: 'rev-she-26-27',
        program_id: 'SHE-TOP-2027', rule_id: 'B27-BF', room_scope: 'ALL',
        stay_from: '2027-01-01', stay_to: '2027-12-31', market: 'DOM',
        min_nights: 1, title: 'Buffet sáng hằng ngày'
      },
      {
        block_type: 'ADDON', hotel_id: 'DN-SHERATON-5S', revision_id: 'rev-she-26-27',
        program_id: 'SHE-TOP-2027', rule_id: 'A27-CHD-NET', charge_key: 'child_breakfast',
        room_scope: 'ALL', stay_from: '2027-01-01', stay_to: '2027-12-31', weekdays: 'ALL',
        age_min: 6, age_max: 12, market: 'DOM', charge_unit: 'CHILD_NIGHT', amount: 288000,
        price_basis: 'NET', charge_mode: 'AUTO_ADD', price_status: 'EXACT', display_name: 'Ăn sáng trẻ em'
      }
    ]
  };

  // 2026 - 2 nights: Buffet + Tea (NO upgrade)
  const stay2N = M04.evaluateStayModel04({
    programId: 'SHE-TOP-2026', roomId: 'DLX', checkIn: '2026-10-10', checkOut: '2026-10-12', bookingDate: '2026-10-01'
  }, sheraton);
  assert.equal(stay2N.surchargeTotalVnd, 0);
  assert.deepEqual(stay2N.benefits.map((b) => b.benefitId), ['B26-BF', 'B26-TEA']);

  // 2026 - 3 nights: Buffet + Tea + Upgrade (keeps breakfast intact!)
  const stay3N = M04.evaluateStayModel04({
    programId: 'SHE-TOP-2026', roomId: 'DLX', checkIn: '2026-10-10', checkOut: '2026-10-13', bookingDate: '2026-10-01'
  }, sheraton);
  assert.equal(stay3N.surchargeTotalVnd, 0);
  assert.deepEqual(stay3N.benefits.map((b) => b.benefitId), ['B26-BF', 'B26-TEA', 'B26-UPG']);

  // 2027 - 3 nights: ONLY 2027 breakfast, ZERO 2026 tea/upgrade leakage
  const stay27 = M04.evaluateStayModel04({
    programId: 'SHE-TOP-2027', roomId: 'DLX', checkIn: '2027-02-10', checkOut: '2027-02-13', bookingDate: '2027-01-10'
  }, sheraton);
  assert.deepEqual(stay27.benefits.map((b) => b.benefitId), ['B27-BF']);

  // Rule #15: Sheraton 2027 child age 8 with only 288,000 NET -> BLOCKED UNAPPROVED_NET_ONLY, never 0, never leaks NET
  const netChild = M04.evaluateStayModel04({
    programId: 'SHE-TOP-2027', roomId: 'DLX', checkIn: '2027-02-10', checkOut: '2027-02-12', bookingDate: '2027-01-10',
    rooms: [{ roomId: 'DLX', adults: 2, children: 1, childrenAges: [8] }], role: 'ctv'
  }, sheraton);
  assert.equal(netChild.blocked, true);
  assert.equal(netChild.blockCode, M04.MODEL04_BLOCK_CODES.UNAPPROVED_NET_ONLY);
  assert.equal(/288000/.test(JSON.stringify(netChild)), false);
});

test('T19: Khác thị trường — DOM vs INBOUND và FIT vs GIT cách ly; không cộng phụ thu Inbound nếu giá nền Inbound đã gồm', () => {
  const mktCatalog = {
    hotel_id: 'H-MKT',
    revision_id: 'rev-mkt',
    records: [
      {
        block_type: 'ROOM_PRICE', hotel_id: 'H-MKT', revision_id: 'rev-mkt',
        program_id: 'P-INB', rule_id: 'R-INB-FIT', room_id: 'DLX',
        stay_from: '2027-01-01', stay_to: '2027-12-31', weekdays: 'ALL',
        market: 'INBOUND', segment: 'FIT', charge_unit: 'ROOM_NIGHT', amount: 2525000,
        charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'H-MKT', revision_id: 'rev-mkt',
        program_id: 'P-INB', rule_id: 'A-INB', charge_key: 'inbound',
        room_scope: 'ALL', stay_from: '2027-01-01', stay_to: '2027-12-31', weekdays: 'ALL',
        market: 'INBOUND', segment: 'FIT', charge_unit: 'ROOM_NIGHT', amount: 100000,
        charge_mode: 'AUTO_ADD', price_status: 'EXACT', display_name: 'Phụ thu Inbound'
      }
    ]
  };

  // DOM guest trying INBOUND program -> MARKET_MISMATCH
  const domBlocked = M04.evaluateStayModel04({
    programId: 'P-INB', roomId: 'DLX', checkIn: '2027-03-01', checkOut: '2027-03-03', bookingDate: '2027-02-01',
    market: 'DOM', segment: 'FIT'
  }, mktCatalog);
  assert.equal(domBlocked.blocked, true);
  assert.equal(domBlocked.blockCode, M04.MODEL04_BLOCK_CODES.MARKET_MISMATCH);

  // GIT guest trying FIT program -> SEGMENT_MISMATCH
  const gitBlocked = M04.evaluateStayModel04({
    programId: 'P-INB', roomId: 'DLX', checkIn: '2027-03-01', checkOut: '2027-03-03', bookingDate: '2027-02-01',
    market: 'INBOUND', segment: 'GIT'
  }, mktCatalog);
  assert.equal(gitBlocked.blocked, true);
  assert.equal(gitBlocked.blockCode, M04.MODEL04_BLOCK_CODES.SEGMENT_MISMATCH);

  // INBOUND FIT guest: Inbound base rate already includes inbound -> does NOT double-add 100k surcharge
  const inbOk = M04.evaluateStayModel04({
    programId: 'P-INB', roomId: 'DLX', checkIn: '2027-03-01', checkOut: '2027-03-03', bookingDate: '2027-02-01',
    market: 'INBOUND', segment: 'FIT'
  }, mktCatalog);
  assert.equal(inbOk.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(inbOk.grandTotalVnd, 5050000);
  assert.equal(inbOk.surchargeTotalVnd, 0);
});

test('T20: Vượt nhóm tuổi/số trẻ — Thiếu tuổi chặn; trẻ thứ 3 chặn; miễn phí tính riêng từng phòng không gộp đoàn', () => {
  const koi = buildKoiFullCatalog();

  // (a) Missing child age -> MISSING_CHILD_AGE
  const missingAge = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'Deluxe Studio', adults: 2, children: 1, childrenAges: [] }]
  }, koi);
  assert.equal(missingAge.blocked, true);
  assert.equal(missingAge.blockCode, M04.MODEL04_BLOCK_CODES.MISSING_CHILD_AGE);

  // (b) 3rd sharing child under 12 in 1 room -> EXCEEDS_FREE_CHILD_LIMIT
  const thirdChild = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'Deluxe Studio', adults: 2, children: 3, childrenAges: [3, 4, 5] }]
  }, koi);
  assert.equal(thirdChild.blocked, true);
  assert.equal(thirdChild.blockCode, M04.MODEL04_BLOCK_CODES.EXCEEDS_FREE_CHILD_LIMIT);

  // (c) Rule #11: 2 rooms, each has 1 free child when maxFreeChildrenPerRoom=1 -> BOTH free (per-room)
  const twoRoomsPerRoom = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [
      { roomId: 'Deluxe Studio', adults: 2, children: 1, childrenAges: [4], maxFreeChildrenPerRoom: 1 },
      { roomId: 'Deluxe Studio', adults: 2, children: 1, childrenAges: [5], maxFreeChildrenPerRoom: 1 }
    ]
  }, koi);
  assert.equal(twoRoomsPerRoom.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(twoRoomsPerRoom.childSurchargeTotalVnd, 0);
  assert.equal(twoRoomsPerRoom.grandTotalVnd, 9200000);

  // (d) 1 room with 2 children age 4 when maxFreeChildrenPerRoom=1 -> BLOCKED
  const oneRoomExceeds = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'Deluxe Studio', adults: 2, children: 2, childrenAges: [4, 5], maxFreeChildrenPerRoom: 1 }]
  }, koi);
  assert.equal(oneRoomExceeds.blocked, true);
  assert.equal(oneRoomExceeds.blockCode, M04.MODEL04_BLOCK_CODES.EXCEEDS_FREE_CHILD_LIMIT);
});

test('T21: Khoản trống và miễn phí — 0đ có chứng cứ FREE hợp lệ vs ô trống/XXX bị chặn', () => {
  const validFree = M04.validateModel04Records([{
    block_type: 'ADDON', hotel_id: 'H1', revision_id: 'r1', program_id: 'P1', rule_id: 'A-FREE',
    charge_unit: 'CHILD_NIGHT', amount: 0, charge_mode: 'FREE', price_status: 'EXACT', source_ref: 'C106'
  }]);
  assert.equal(validFree.valid, true);
  assert.equal(validFree.blocked, false);

  // Unverified zero with AUTO_ADD (not FREE) -> blocked!
  const unverifiedZero = M04.validateModel04Records([{
    block_type: 'ADDON', hotel_id: 'H1', revision_id: 'r1', program_id: 'P1', rule_id: 'A-ZERO',
    charge_unit: 'ROOM_NIGHT', amount: 0, charge_mode: 'AUTO_ADD', price_status: 'EXACT'
  }]);
  assert.equal(unverifiedZero.blocked, true);

  // Blank AUTO_ADD addon during evaluation -> blocked ON_REQUEST_PRICE (not 0đ!)
  const blankQuote = M04.evaluateStayModel04({
    programId: 'P-BLK', roomId: 'DLX', checkIn: '2027-06-01', checkOut: '2027-06-03', bookingDate: '2027-05-01'
  }, {
    hotel_id: 'H1',
    revision_id: 'r1',
    records: [
      {
        block_type: 'ROOM_PRICE', hotel_id: 'H1', revision_id: 'r1', program_id: 'P-BLK', rule_id: 'R1', room_id: 'DLX',
        stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'ALL', market: 'DOM',
        charge_unit: 'ROOM_NIGHT', amount: 2000000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'H1', revision_id: 'r1', program_id: 'P-BLK', rule_id: 'A-UNK',
        charge_key: 'peak_fee', room_scope: 'ALL', stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: null, charge_mode: 'AUTO_ADD', price_status: 'ON_REQUEST'
      }
    ]
  });
  assert.equal(blankQuote.blocked, true);
  assert.equal(blankQuote.blockCode, M04.MODEL04_BLOCK_CODES.ON_REQUEST_PRICE);
  assert.equal(blankQuote.grandTotalVnd, null);
});

test('T22: Ngày và giá nhầm — 31/12 không đọc thành tiền; giá 400.000 / 50% / tối thiểu 2 đêm trong NOTE -> BLOCK_UNSTRUCTURED_RULE', () => {
  // Clean note with date 31/12 and check-in/out times -> MUST NOT false-positive
  const cleanNote = M04.detectUnstructuredRuleText('Nhận phòng 15:00; trả phòng 12:00. Chương trình áp dụng đến 31/12/2027.');
  assert.equal(cleanNote.hasUnstructuredRule, false);
  assert.ok(cleanNote.extractedDatesIgnored.includes('31/12/2027'));

  // Free text with 31/12 + 400.000 -> BLOCK_UNSTRUCTURED_RULE, date 31/12 ignored (not money)
  const badNote = M04.detectUnstructuredRuleText('Ngày 31/12 áp dụng phụ thu cuối tuần 400.000/phòng/đêm và tối thiểu 2 đêm.');
  assert.equal(badNote.hasUnstructuredRule, true);
  assert.equal(badNote.blockCode, M04.MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE);
  assert.ok(badNote.extractedDatesIgnored.includes('31/12'));

  // Engine fails closed when NOTE block contains unstructured pricing text (never auto-extracts 400k into total)
  const demo = buildDemoCatalog();
  demo.records.push({
    block_type: 'NOTE', hotel_id: DEMO_HOTEL_ID, revision_id: DEMO_REV_V1,
    program_id: 'DEMO-DOM-27', rule_id: 'N-BAD',
    text: 'Lưu ý: 31/12 phụ thu cuối tuần 400.000đ và trả phòng muộn 50%.'
  });
  const quote = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27', roomId: 'DLX', checkIn: '2027-06-04', checkOut: '2027-06-07', bookingDate: '2027-05-01'
  }, demo);
  assert.equal(quote.blocked, true);
  assert.equal(quote.blockCode, M04.MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE);
  assert.equal(quote.grandTotalVnd, null);
});

test('T23: Quỹ Commit/Voucher hết & STOP_SALE / BLACKOUT có căn cứ -> Chặn chốt tự động', () => {
  // (a) Exhausted Commit/Voucher allotment
  const outQuota = M04.evaluateStayModel04({
    programId: 'K27-COMMIT',
    roomId: 'Deluxe Studio',
    checkIn: '2027-06-04',
    checkOut: '2027-06-07',
    bookingDate: '2027-05-01',
    rooms: 2,
    allotment: { availableRooms: 1 }
  }, buildKoiFullCatalog());
  assert.equal(outQuota.blocked, true);
  assert.equal(outQuota.status, M04.MODEL04_QUOTE_STATUS.PENDING_AVAILABILITY);
  assert.equal(outQuota.blockCode, M04.MODEL04_BLOCK_CODES.ALLOTMENT_EXHAUSTED);
  assert.equal(outQuota.needsSalesAllotmentCheck, true);

  // (b) Radisson Villa STOP_SALE 15/12/2026 - 15/01/2027 (even though price exists!)
  const radStop = M04.evaluateStayModel04({
    programId: 'RAD-VILLA',
    roomId: 'VILLA-2BR',
    checkIn: '2026-12-20',
    checkOut: '2026-12-22',
    bookingDate: '2026-12-01'
  }, {
    hotel_id: 'PQ-RADISSON-5S',
    revision_id: 'rev-rad-stop',
    records: [
      {
        block_type: 'ROOM_PRICE', hotel_id: 'PQ-RADISSON-5S', revision_id: 'rev-rad-stop',
        program_id: 'RAD-VILLA', rule_id: 'RV1', room_id: 'VILLA-2BR',
        stay_from: '2026-12-01', stay_to: '2027-01-31', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'VILLA_NIGHT', amount: 12000000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'RESTRICTION', hotel_id: 'PQ-RADISSON-5S', revision_id: 'rev-rad-stop',
        program_id: 'RAD-VILLA', rule_id: 'STOP-DEC-JAN', restriction_type: 'STOP_SALE',
        room_scope: 'VILLA-2BR', stay_from: '2026-12-15', stay_to: '2027-01-15', weekdays: 'ALL',
        market: 'DOM', charge_mode: 'BLOCK'
      }
    ]
  });
  assert.equal(radStop.blocked, true);
  assert.equal(radStop.status, M04.MODEL04_QUOTE_STATUS.NOT_APPLICABLE);
  assert.equal(radStop.blockCode, M04.MODEL04_BLOCK_CODES.STOP_SALE);
  assert.equal(radStop.grandTotalVnd, null);
});

test('T24: Đồng bộ phiên bản — Cùng revision_id qua engine/card/adapter; phát hiện thay đổi phiên bản (STALE_REVISION)', () => {
  const v1 = buildDemoCatalog();
  const q1 = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27', roomId: 'DLX', checkIn: '2027-06-04', checkOut: '2027-06-07', bookingDate: '2027-05-01'
  }, v1);
  const c1 = M04.pickModel04CardFromPrice(v1, { asOfDate: '2027-05-01' });
  assert.equal(q1.revisionId, DEMO_REV_V1);
  assert.equal(c1.revisionId, DEMO_REV_V1);

  // Source updates to v2 -> checking against old quote's revision flags revisionChanged & blocks auto-confirm
  const v2 = buildDemoCatalog();
  v2.revision_id = 'rev-demo-2026-12-27-v2';
  v2.records.forEach((r) => {
    r.revision_id = v2.revision_id;
    if (r.rule_id === 'D-DLX') r.amount = 2200000;
  });
  const q2Warn = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27', roomId: 'DLX', checkIn: '2027-06-04', checkOut: '2027-06-07', bookingDate: '2027-05-01',
    expectedRevisionId: DEMO_REV_V1
  }, v2);
  assert.equal(q2Warn.revisionId, 'rev-demo-2026-12-27-v2');
  assert.equal(q2Warn.revisionChanged, true);
  assert.equal(q2Warn.canAutoConfirmBooking, false);
  assert.equal(q2Warn.grandTotalVnd, 7400000);

  const q2Strict = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27', roomId: 'DLX', checkIn: '2027-06-04', checkOut: '2027-06-07', bookingDate: '2027-05-01',
    expectedRevisionId: DEMO_REV_V1, blockOnStaleRevision: true
  }, v2);
  assert.equal(q2Strict.blocked, true);
  assert.equal(q2Strict.blockCode, M04.MODEL04_BLOCK_CODES.STALE_REVISION);
});

test('T25: Kiểm quyền & định dạng — CTV/Client không bao giờ lộ NET hay trường nội bộ; Founder giữ đủ audit', () => {
  const dirtyQuote = {
    status: 'PRICED',
    grandTotalVnd: 6800000,
    netPrice: 5500000,
    netAmount: 5500000,
    priceBasis: 'NET',
    source_ref: 'File Chuẩn!C13',
    internalNotes: 'Giá vốn hợp đồng nội bộ 5.5M NET',
    lineItems: [
      { label: 'Phòng Deluxe (giá NET hợp đồng)', unitPriceVnd: 2000000, netAmount: 1700000, priceBasis: 'CTV' },
      { label: 'Gala nội bộ', amountVnd: 2800000, priceBasis: 'NET', displayPrice: '2.800.000đ' }
    ]
  };

  for (const role of ['ctv', 'client']) {
    const clean = M04.sanitizeModel04QuoteForRole(dirtyQuote, role);
    const json = JSON.stringify(clean);
    assert.equal(clean.netPrice, undefined);
    assert.equal(clean.netAmount, undefined);
    assert.equal(clean.source_ref, undefined);
    assert.equal(clean.internalNotes, undefined);
    assert.equal(clean.lineItems[1].amountVnd, null);
    assert.equal(clean.lineItems[1].displayPrice, 'Liên hệ Sales');
    assert.equal(/\bnet\b|netPrice|netAmount|source_ref|internalNotes|5500000|1700000/i.test(json), false, `Role ${role} must have 0 NET/internal leakage`);
  }

  const founder = M04.sanitizeModel04QuoteForRole(dirtyQuote, 'founder');
  assert.equal(founder.netPrice, 5500000);
  assert.equal(founder.source_ref, 'File Chuẩn!C13');
});

test('T26: Hạng và giá riêng — VOCO Hello VOCO gói 4.690.000đ vs phụ thu 1.155.000đ; blackout 02-13/02/2027 không cộng tạo 5.845.000đ', () => {
  const voco = {
    hotel_id: 'DN-VOCO-BANA',
    revision_id: 'rev-voco-27',
    records: [
      {
        block_type: 'ROOM_PRICE', hotel_id: 'DN-VOCO-BANA', revision_id: 'rev-voco-27',
        program_id: 'HELLO-VOCO-27', rule_id: 'V-PKG', room_id: 'VOCO-STD', room_name: 'Hello VOCO Standard',
        stay_from: '2027-01-01', stay_to: '2027-03-31', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'PACKAGE_STAY', amount: 4690000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'DN-VOCO-BANA', revision_id: 'rev-voco-27',
        program_id: 'HELLO-VOCO-27', rule_id: 'V-HOL-SUR', charge_key: 'holiday',
        room_scope: 'ALL', stay_from: '2027-02-02', stay_to: '2027-02-13', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 1155000, charge_mode: 'AUTO_ADD', price_status: 'EXACT'
      },
      {
        block_type: 'RESTRICTION', hotel_id: 'DN-VOCO-BANA', revision_id: 'rev-voco-27',
        program_id: 'HELLO-VOCO-27', rule_id: 'V-BO-TET', restriction_type: 'BLACKOUT',
        room_scope: 'ALL', stay_from: '2027-02-02', stay_to: '2027-02-13', weekdays: 'ALL',
        market: 'DOM', charge_mode: 'BLOCK'
      }
    ]
  };

  // Card price picks 4,690,000 package rate, NEVER 1,155,000 surcharge!
  const card = M04.pickModel04CardFromPrice(voco, { asOfDate: '2027-01-05' });
  assert.equal(card.amountVnd, 4690000);

  // Valid non-blackout stay -> 4,690,000 (PACKAGE_STAY not multiplied by nights)
  const validStay = M04.evaluateStayModel04({
    programId: 'HELLO-VOCO-27', roomId: 'VOCO-STD',
    checkIn: '2027-01-10', checkOut: '2027-01-12', bookingDate: '2027-01-05'
  }, voco);
  assert.equal(validStay.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(validStay.grandTotalVnd, 4690000);

  // Blackout 02-13/02/2027 overlapping 1.155M surcharge -> BLOCKED BLACKOUT_SURCHARGE_CONFLICT (never 5,845,000!)
  const boStay = M04.evaluateStayModel04({
    programId: 'HELLO-VOCO-27', roomId: 'VOCO-STD',
    checkIn: '2027-02-05', checkOut: '2027-02-07', bookingDate: '2027-01-05'
  }, voco);
  assert.equal(boStay.blocked, true);
  assert.equal(boStay.blockCode, M04.MODEL04_BLOCK_CODES.BLACKOUT_SURCHARGE_CONFLICT);
  assert.equal(boStay.grandTotalVnd, null);
});

test('T27: KOI Tết 05-08/02 — Spring 05-07/02/2027, 1 Deluxe Studio 2 NL = 5.600.000đ (2x2.300k + 2x500k)', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    roomId: 'Deluxe Studio',
    checkIn: '2027-02-05',
    checkOut: '2027-02-07',
    bookingDate: '2027-01-15',
    rooms: 1,
    adults: 2
  }, buildKoiFullCatalog());

  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res.roomTotalVnd, 4600000);
  assert.equal(res.surchargeTotalVnd, 1000000);
  assert.equal(res.grandTotalVnd, 5600000);
});

test('T28: KOI Tết tối thiểu 2 đêm — Spring 06-07/02/2027 (1 đêm), 1 Deluxe Studio -> Chặn MIN_NIGHTS_NOT_MET', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    roomId: 'Deluxe Studio',
    checkIn: '2027-02-06',
    checkOut: '2027-02-07',
    bookingDate: '2027-01-15',
    rooms: 1,
    adults: 2
  }, buildKoiFullCatalog());

  assert.equal(res.blocked, true);
  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.NOT_APPLICABLE);
  assert.equal(res.blockCode, M04.MODEL04_BLOCK_CODES.MIN_NIGHTS_NOT_MET);
  assert.equal(res.minNightsRequired, 2);
  assert.equal(res.grandTotalVnd, null);
});

// ============================================================================
// PART B: 16/16 KOI VERIFICATION CASES (K01..K16, sheet "Đối chiếu & test")
// ============================================================================

test('K01: 74 ô giá nguồn KOI (11 + 11 + 13 + 39 = 74, tổng 576.180.000đ) & 0 hạng phòng sinh từ phụ thu', () => {
  const koi = buildKoiFullCatalog();
  const roomPrices = koi.records.filter((r) => r.block_type === 'ROOM_PRICE');
  assert.equal(roomPrices.length, 74);

  const countByProg = roomPrices.reduce((acc, r) => {
    acc[r.program_id] = (acc[r.program_id] || 0) + 1;
    return acc;
  }, {});
  assert.deepEqual(countByProg, {
    'K26-AUTUMN': 11,
    'K26-INBOUND': 11,
    'K27-SPRING': 13,
    'K27-COMMIT': 39
  });

  const exactChecksum = roomPrices.reduce((s, r) => s + r.amount, 0);
  assert.equal(exactChecksum, 576180000);

  // extractModel04Rooms MUST ONLY create rooms from ROOM_PRICE (11 + 11 + 13 + 13 = 48 distinct program-rooms; 0 from addons)
  const extractedRooms = M04.extractModel04Rooms(koi);
  assert.equal(extractedRooms.length, 48);
  assert.equal(extractedRooms.some((rm) => /phụ thu|ăn sáng|giường phụ|gala|trả phòng/i.test(rm.roomName)), false);
});

test('K02: Header giá từ KOI Autumn 2026 còn hiệu lực = 2.090.000đ (không lấy 500k ăn sáng)', () => {
  const card = M04.pickModel04CardFromPrice(buildKoiFullCatalog(), {
    programId: 'K26-AUTUMN',
    asOfDate: '2026-12-26'
  });
  assert.equal(card.found, true);
  assert.equal(card.amountVnd, 2090000);
  assert.equal(card.roomId, 'Deluxe Studio');
});

test('K03: KOI Spring phí trẻ 6 tuổi — 03-05/01/2027, 2 NL + 1 TE 6t = 5.600.000đ', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'Deluxe Studio', adults: 2, children: 1, childrenAges: [6] }]
  }, buildKoiFullCatalog());
  assert.equal(res.grandTotalVnd, 5600000);
  assert.equal(res.roomTotalVnd, 4600000);
  assert.equal(res.childSurchargeTotalVnd, 1000000);
});

test('K04: KOI Spring trẻ 5 tuổi ngủ chung — 03-05/01/2027 = 4.600.000đ (0đ AS có chứng cứ)', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'Deluxe Studio', adults: 2, children: 1, childrenAges: [5] }]
  }, buildKoiFullCatalog());
  assert.equal(res.grandTotalVnd, 4600000);
  assert.equal(res.childSurchargeTotalVnd, 0);
});

test('K05: KOI Spring đủ 12 tuổi / 3 NL, 1 giường phụ cho phép = 6.600.000đ (không tính AS lần 2)', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'Deluxe Studio', adults: 3, includedAdults: 2, extraBedRequested: 1, extraBedAllowed: true }]
  }, buildKoiFullCatalog());
  assert.equal(res.grandTotalVnd, 6600000);
  assert.equal(res.surchargeTotalVnd, 2000000);
});

test('K06: KOI Commit cuối tuần — 04-07/06/2027, 1 phòng Deluxe Studio = 8.980.000đ', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-COMMIT',
    roomId: 'Deluxe Studio',
    checkIn: '2027-06-04',
    checkOut: '2027-06-07',
    bookingDate: '2027-05-01',
    rooms: 1
  }, buildKoiFullCatalog());
  assert.equal(res.grandTotalVnd, 8980000);
  assert.equal(res.surchargeTotalVnd, 0);
});

test('K07: KOI Spring lễ theo hạng — Deluxe Studio 01-03/01/2027 = 5.100.000đ (lễ 500k chỉ đêm 01/01)', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    roomId: 'Deluxe Studio',
    checkIn: '2027-01-01',
    checkOut: '2027-01-03',
    bookingDate: '2026-12-26',
    rooms: 1
  }, buildKoiFullCatalog());
  assert.equal(res.grandTotalVnd, 5100000);
  assert.equal(res.surchargeTotalVnd, 500000);
});

test('K08: KOI Spring min 2 đêm — 01-02/01/2027 (1 đêm) bị chặn, không bán', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    roomId: 'Deluxe Studio',
    checkIn: '2027-01-01',
    checkOut: '2027-01-02',
    bookingDate: '2026-12-26',
    rooms: 1
  }, buildKoiFullCatalog());
  assert.equal(res.blocked, true);
  assert.equal(res.blockCode, M04.MODEL04_BLOCK_CODES.MIN_NIGHTS_NOT_MET);
});

test('K09: KOI Commit Gala 31/12/2027 Liên hệ Sales — chỉ ghi chú ngoài tổng, chặn chốt tự động, không coi miễn phí', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-COMMIT',
    roomId: 'Deluxe Studio',
    checkIn: '2027-12-30',
    checkOut: '2028-01-01',
    bookingDate: '2027-11-01',
    rooms: 1
  }, buildKoiFullCatalog());
  assert.equal(res.blocked, true);
  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.CONTACT_SALES);
  assert.equal(res.blockCode, M04.MODEL04_BLOCK_CODES.GALA_ON_REQUEST);
  assert.equal(res.canAutoConfirmBooking, false);
  assert.equal(res.requiresGalaConfirmation, true);
  assert.equal(res.galaNotes.length, 1);
  assert.equal(res.galaNotes[0].date, '2027-12-31');
  assert.equal(res.galaNotes[0].amountVnd, null);
  assert.equal(res.galaNotes[0].isFree, false);
  assert.equal(res.galaNotes[0].displayPrice, 'Liên hệ Sales');
  assert.equal(res.partialTotalVnd, 5280000, 'Verified room portion (2 x 2.64M) visible without Gala added');
  assert.equal(res.grandTotalVnd, null, 'Exact grand total locked while mandatory Gala is ON_REQUEST');
});

test('K10: KOI phạm vi gộp 2027 (C110:C122) — Deluxe Studio/2BR/3BR có số tính đúng; Deluxe chưa xác minh merge bị chặn', () => {
  const koi = buildKoiFullCatalog();

  // Verified 2 Bedroom Apartment (C114 = 800k)
  const apt2 = M04.evaluateStayModel04({
    programId: 'K27-SPRING', roomId: '2 Bedroom Apartment',
    checkIn: '2027-01-01', checkOut: '2027-01-03', bookingDate: '2026-12-26'
  }, koi);
  assert.equal(apt2.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(apt2.grandTotalVnd, 2 * 5185000 + 800000);

  // Verified 3 Bedroom Apartment (C115 = 1,200k)
  const apt3 = M04.evaluateStayModel04({
    programId: 'K27-SPRING', roomId: '3 Bedroom Apartment',
    checkIn: '2027-01-01', checkOut: '2027-01-03', bookingDate: '2026-12-26'
  }, koi);
  assert.equal(apt3.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(apt3.grandTotalVnd, 2 * 6730000 + 1200000);

  // Unverified merged scope room ("Deluxe") on holiday 01/01 -> BLOCKED UNVERIFIED_MERGED_SCOPE (never 0đ!)
  const dlxBlocked = M04.evaluateStayModel04({
    programId: 'K27-SPRING', roomId: 'Deluxe',
    checkIn: '2027-01-01', checkOut: '2027-01-03', bookingDate: '2026-12-26'
  }, koi);
  assert.equal(dlxBlocked.blocked, true);
  assert.equal(dlxBlocked.status, M04.MODEL04_QUOTE_STATUS.CONTACT_SALES);
  assert.equal(dlxBlocked.blockCode, M04.MODEL04_BLOCK_CODES.UNVERIFIED_MERGED_SCOPE);
  assert.equal(dlxBlocked.grandTotalVnd, null);
});

test('K11: KOI ngày DIFF thông báo sau (A125) -> Chặn DIFF_DATES_TBA, không suy ngày/giá', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-COMMIT',
    roomId: 'Deluxe Studio',
    checkIn: '2027-06-12',
    checkOut: '2027-06-14',
    bookingDate: '2027-05-01',
    isDiffEvent: true
  }, buildKoiFullCatalog());
  assert.equal(res.blocked, true);
  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.CONTACT_SALES);
  assert.equal(res.blockCode, M04.MODEL04_BLOCK_CODES.DIFF_DATES_TBA);
});

test('K12: KOI khách & giường — Số khách nguồn là sức chứa (không suy trẻ thứ 3 miễn phí, chặn khi chưa xác minh occupancy)', () => {
  const koi = buildKoiFullCatalog();

  // Require verified occupancy on room that only has capacity text ("2 NL + 2 TE") -> BLOCKED OCCUPANCY_UNVERIFIED
  const unverifiedOcc = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    roomId: 'Deluxe Studio',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    requireVerifiedOccupancy: true
  }, koi);
  assert.equal(unverifiedOcc.blocked, true);
  assert.equal(unverifiedOcc.blockCode, M04.MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED);

  // 3rd child in Deluxe Studio -> BLOCKED EXCEEDS_FREE_CHILD_LIMIT
  const thirdChild = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    checkIn: '2027-01-03',
    checkOut: '2027-01-05',
    bookingDate: '2026-12-26',
    rooms: [{ roomId: 'Deluxe Studio', adults: 2, children: 3, childrenAges: [2, 4, 7] }]
  }, koi);
  assert.equal(thirdChild.blocked, true);
  assert.equal(thirdChild.blockCode, M04.MODEL04_BLOCK_CODES.EXCEEDS_FREE_CHILD_LIMIT);
});

test('K13: KOI Late checkout (A129) — Chặn khi thiếu percent_base; tính đúng 50% / 100% khi đã chốt cơ sở LAST_NIGHT', () => {
  const koi = buildKoiFullCatalog();

  // Without confirmed percent_base -> BLOCKED MISSING_PERCENT_BASE
  const noBase = M04.evaluateStayModel04({
    programId: 'K27-COMMIT',
    roomId: 'Deluxe Studio',
    checkIn: '2027-06-04',
    checkOut: '2027-06-07',
    bookingDate: '2027-05-01',
    selectedAddons: [{ ruleId: 'K-COM-LCO-18-NO-BASE' }]
  }, koi);
  assert.equal(noBase.blocked, true);
  assert.equal(noBase.blockCode, M04.MODEL04_BLOCK_CODES.MISSING_PERCENT_BASE);

  // Once percent_base='LAST_NIGHT' is confirmed: last night 06/06 (Sun) = 2,860,000 -> 50% = 1,430,000
  const lco18 = koi.records.find((r) => r.rule_id === 'K-COM-LCO-18-NO-BASE');
  lco18.percent_base = 'LAST_NIGHT';
  const withBase = M04.evaluateStayModel04({
    programId: 'K27-COMMIT',
    roomId: 'Deluxe Studio',
    checkIn: '2027-06-04',
    checkOut: '2027-06-07',
    bookingDate: '2027-05-01',
    selectedAddons: [{ ruleId: 'K-COM-LCO-18-NO-BASE' }]
  }, koi);
  assert.equal(withBase.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(withBase.roomTotalVnd, 8980000);
  assert.equal(withBase.surchargeTotalVnd, 1430000);
  assert.equal(withBase.grandTotalVnd, 10410000);
});

test('K14: Bản nguồn KOI bất biến (0 đột biến mảng đầu vào) & bắt lỗi thừa số 0 (10.000.000 vs 1.000.000 giường phụ)', () => {
  const koi = buildKoiFullCatalog();
  const snapshotBefore = JSON.stringify(koi);
  M04.evaluateStayModel04({
    programId: 'K27-COMMIT',
    roomId: 'Deluxe Studio',
    checkIn: '2027-06-04',
    checkOut: '2027-06-07',
    bookingDate: '2027-05-01'
  }, koi);
  assert.equal(JSON.stringify(koi), snapshotBefore, 'Engine must NEVER mutate source catalog');

  // Guard against extra-zero typo (10,000,000 vs verified 1,000,000 extra bed)
  const typoCheck = M04.validateModel04Records([{
    block_type: 'ADDON', hotel_id: KOI_HOTEL_ID, revision_id: KOI_REV_V1,
    program_id: 'K27-SPRING', rule_id: 'K-SPR-EB-TYPO',
    charge_unit: 'BED_NIGHT', amount: 10000000, source_verified_amount: 1000000,
    charge_mode: 'AUTO_ADD', price_status: 'EXACT'
  }]);
  assert.equal(typoCheck.blocked, true);
  assert.equal(typoCheck.blockCode, M04.MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE);
});

test('K15: KOI Tết tháng 2 — Spring 05-07/02/2027 Deluxe Studio 2 NL = 5.600.000đ (2 đêm lễ x 500k)', () => {
  const res = M04.evaluateStayModel04({
    programId: 'K27-SPRING',
    roomId: 'Deluxe Studio',
    checkIn: '2027-02-05',
    checkOut: '2027-02-07',
    bookingDate: '2027-01-10'
  }, buildKoiFullCatalog());
  assert.equal(res.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(res.grandTotalVnd, 5600000);
});

test('K16: KOI Tết tối thiểu 2 đêm & tồn quỹ — 1 đêm chặn; đủ 2 đêm nhưng hết quỹ chặn; đủ 2 đêm + còn quỹ mới có giá', () => {
  const koi = buildKoiFullCatalog();

  const oneNight = M04.evaluateStayModel04({
    programId: 'K27-SPRING', roomId: 'Deluxe Studio',
    checkIn: '2027-02-06', checkOut: '2027-02-07', bookingDate: '2027-01-10',
    allotment: { availableRooms: 5 }
  }, koi);
  assert.equal(oneNight.blocked, true);
  assert.equal(oneNight.blockCode, M04.MODEL04_BLOCK_CODES.MIN_NIGHTS_NOT_MET);

  const twoNightsNoQuota = M04.evaluateStayModel04({
    programId: 'K27-SPRING', roomId: 'Deluxe Studio',
    checkIn: '2027-02-05', checkOut: '2027-02-07', bookingDate: '2027-01-10',
    allotment: { availableRooms: 0 }
  }, koi);
  assert.equal(twoNightsNoQuota.blocked, true);
  assert.equal(twoNightsNoQuota.blockCode, M04.MODEL04_BLOCK_CODES.ALLOTMENT_EXHAUSTED);

  const twoNightsWithQuota = M04.evaluateStayModel04({
    programId: 'K27-SPRING', roomId: 'Deluxe Studio',
    checkIn: '2027-02-05', checkOut: '2027-02-07', bookingDate: '2027-01-10',
    allotment: { availableRooms: 3, verified: true },
    requireVerifiedAvailability: true
  }, koi);
  assert.equal(twoNightsWithQuota.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(twoNightsWithQuota.grandTotalVnd, 5600000);
});

// ============================================================================
// PART C: SCHEMA CONSTANTS, UNIT MATRIX, CONFLICTS, ADAPTER BRIDGE & HYGIENE
// ============================================================================

test('Schema & Contract Keys: Verify all Model 04 constants, 13 charge units, date guard & missing contract keys', () => {
  assert.equal(M04.MODEL04_SCHEMA_VERSION, '04');
  assert.deepEqual(Object.keys(M04.MODEL04_BLOCK_TYPES), ['ROOM_PRICE', 'ADDON', 'RESTRICTION', 'BENEFIT', 'NOTE']);
  assert.deepEqual(Object.keys(M04.MODEL04_CHARGE_MODES), [
    'BASE', 'AUTO_ADD', 'OPTIONAL', 'INCLUDED', 'ALREADY_INCLUDED',
    'FREE', 'NOTE_ONLY', 'ON_REQUEST', 'NOT_APPLICABLE', 'BLOCK'
  ]);
  assert.deepEqual(Object.keys(M04.MODEL04_CHARGE_UNITS), [
    'ROOM_NIGHT', 'VILLA_NIGHT', 'PERSON_NIGHT', 'CHILD_NIGHT', 'BED_NIGHT',
    'ROOM_EVENT', 'PERSON_EVENT', 'VEHICLE_TRIP', 'TICKET_USE',
    'TOUR_GROUP', 'PERSON_TOUR', 'PACKAGE_STAY', 'PERCENT_OF_BASE'
  ]);
  assert.deepEqual(Object.keys(M04.MODEL04_QUOTE_STATUS), [
    'PRICED', 'CONTACT_SALES', 'NOT_APPLICABLE', 'PENDING_AVAILABILITY'
  ]);

  // Missing contract keys (hotel_id / program_id / room_id / revision_id) -> MISSING_REQUIRED_KEYS
  const missingKeys = M04.validateModel04Records([{
    block_type: 'ROOM_PRICE', charge_unit: 'ROOM_NIGHT', amount: 1000000, charge_mode: 'BASE', price_status: 'EXACT'
  }]);
  assert.equal(missingKeys.blocked, true);
  assert.equal(missingKeys.blockCode, M04.MODEL04_BLOCK_CODES.MISSING_REQUIRED_KEYS);

  // Shorthand "400k" inside NOTE -> BLOCK_UNSTRUCTURED_RULE
  const shortK = M04.detectUnstructuredRuleText('Lưu ý: phụ thu cuối tuần 400k/phòng/đêm.');
  assert.equal(shortK.hasUnstructuredRule, true);
  assert.equal(shortK.blockCode, M04.MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE);

  // checkOut <= checkIn -> INVALID_DATE_RANGE
  const badRange = M04.evaluateStayModel04({
    programId: 'DEMO-DOM-27', roomId: 'DLX', checkIn: '2027-06-07', checkOut: '2027-06-07', bookingDate: '2027-05-01'
  }, buildDemoCatalog());
  assert.equal(badRange.blocked, true);
  assert.equal(badRange.blockCode, M04.MODEL04_BLOCK_CODES.INVALID_DATE_RANGE);

  // Rule 13.7 unit multiplication: PERSON_NIGHT (100k x 3 pax x 2 nights = 600k), ROOM_EVENT, PERSON_EVENT, TICKET_USE
  const unitCatalog = {
    hotel_id: 'H-UNIT',
    revision_id: 'rev-unit',
    records: [
      {
        block_type: 'ROOM_PRICE', hotel_id: 'H-UNIT', revision_id: 'rev-unit', program_id: 'P-U',
        rule_id: 'R1', room_id: 'DLX', stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 1000000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'H-UNIT', revision_id: 'rev-unit', program_id: 'P-U',
        rule_id: 'A-PAX-NIGHT', charge_key: 'resort_fee', room_scope: 'ALL',
        stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'PERSON_NIGHT', amount: 100000, charge_mode: 'AUTO_ADD', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'H-UNIT', revision_id: 'rev-unit', program_id: 'P-U',
        rule_id: 'A-ROOM-EV', charge_key: 'room_setup', room_scope: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_EVENT', amount: 250000, charge_mode: 'OPTIONAL', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'H-UNIT', revision_id: 'rev-unit', program_id: 'P-U',
        rule_id: 'A-PAX-EV', charge_key: 'dinner_set', room_scope: 'ALL',
        market: 'DOM', charge_unit: 'PERSON_EVENT', amount: 350000, charge_mode: 'OPTIONAL', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'H-UNIT', revision_id: 'rev-unit', program_id: 'P-U',
        rule_id: 'A-TICKET', charge_key: 'park_ticket', room_scope: 'ALL',
        market: 'DOM', charge_unit: 'TICKET_USE', amount: 200000, charge_mode: 'OPTIONAL', price_status: 'EXACT'
      }
    ]
  };
  const unitQuote = M04.evaluateStayModel04({
    programId: 'P-U',
    checkIn: '2027-06-01',
    checkOut: '2027-06-03', // 2 nights
    bookingDate: '2027-05-01',
    rooms: [{ roomId: 'DLX', adults: 3, includedAdults: 3 }], // 3 pax x 2 nights x 100k = 600k
    selectedAddons: [
      { ruleId: 'A-ROOM-EV', rooms: 1, events: 1 },     // 250k
      { ruleId: 'A-PAX-EV', persons: 3, events: 1 },    // 1,050k
      { ruleId: 'A-TICKET', tickets: 3, uses: 1 }       // 600k
    ]
  }, unitCatalog);
  assert.equal(unitQuote.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(unitQuote.roomTotalVnd, 2000000);
  assert.equal(unitQuote.surchargeTotalVnd, 600000 + 250000 + 1050000 + 600000);
  assert.equal(unitQuote.grandTotalVnd, 4500000);
});

test('Validator: Bắt CONFLICTING_RULES khi 2 luật ROOM_PRICE hoặc ADDON cùng ngày/hạng/key mâu thuẫn giá', () => {
  const conflictRoom = M04.validateModel04Records([
    {
      block_type: 'ROOM_PRICE', hotel_id: 'H1', revision_id: 'r1', program_id: 'P1',
      rule_id: 'R-A', room_id: 'DLX', stay_from: '2027-06-01', stay_to: '2027-06-30',
      weekdays: 'FRI,SAT', market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 2860000, charge_mode: 'BASE', price_status: 'EXACT'
    },
    {
      block_type: 'ROOM_PRICE', hotel_id: 'H1', revision_id: 'r1', program_id: 'P1',
      rule_id: 'R-B', room_id: 'DLX', stay_from: '2027-06-01', stay_to: '2027-06-30',
      weekdays: 'FRI,SAT', market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 3060000, charge_mode: 'BASE', price_status: 'EXACT'
    }
  ]);
  assert.equal(conflictRoom.blocked, true);
  assert.equal(conflictRoom.blockCode, M04.MODEL04_BLOCK_CODES.CONFLICTING_RULES);

  const conflictAddon = M04.validateModel04Records([
    {
      block_type: 'ADDON', hotel_id: 'H1', revision_id: 'r1', program_id: 'P1',
      rule_id: 'A-1', charge_key: 'weekend', room_scope: 'ALL',
      stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'FRI,SAT',
      market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 400000, charge_mode: 'AUTO_ADD', price_status: 'EXACT'
    },
    {
      block_type: 'ADDON', hotel_id: 'H1', revision_id: 'r1', program_id: 'P1',
      rule_id: 'A-2', charge_key: 'weekend', room_scope: 'ALL',
      stay_from: '2027-06-01', stay_to: '2027-06-30', weekdays: 'SAT',
      market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 500000, charge_mode: 'AUTO_ADD', price_status: 'EXACT'
    }
  ]);
  assert.equal(conflictAddon.blocked, true);
  assert.equal(conflictAddon.blockCode, M04.MODEL04_BLOCK_CODES.CONFLICTING_RULES);
});

test('Adapter Bridge: createModel04AdapterEvaluator() tương thích 100% với StayPricingAdapter.evaluateStayQuoteViaAdapter', () => {
  const koi = buildKoiFullCatalog();
  Adapter.registerStayPricingModel04Evaluator(M04.createModel04AdapterEvaluator());

  const hotel = { id: KOI_HOTEL_ID, hotelName: 'KOI Resort', pricingSchemaVersion: '04', revision_id: KOI_REV_V1 };
  const program = {
    id: 'K27-COMMIT',
    program_id: 'K27-COMMIT',
    pricingSchemaVersion: '04',
    revision_id: KOI_REV_V1,
    market: 'DOM',
    model04Rules: koi.records.filter((r) => r.program_id === 'K27-COMMIT')
  };

  // 1. Exact priced stay through adapter
  const priced = Adapter.evaluateStayQuoteViaAdapter({
    hotel,
    program,
    roomName: 'Deluxe Studio',
    fromDate: '2027-06-04',
    toDate: '2027-06-07',
    bookingDateIso: '2027-05-01',
    rooms: 1,
    adults: 2,
    legacyEvaluator: () => { throw new Error('LEGACY must not be called for MODEL_04 program'); }
  });
  assert.equal(priced.mode, Adapter.STAY_PRICING_MODE.MODEL_04);
  assert.equal(priced.blocked, false);
  assert.equal(priced.result.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(priced.result.grandTotalVnd, 8980000);
  assert.equal(priced.result.roomTotalVnd, 8980000);
  assert.equal(priced.result.surchargeTotalVnd, 0);
  assert.equal(priced.result.childSurchargeTotalVnd, 0);
  assert.equal(priced.result.revisionId, KOI_REV_V1);
  assert.equal(Array.isArray(priced.result.galaNotes), true);
  assert.equal(Array.isArray(priced.result.benefits), true);
  assert.equal(priced.result.nightsBreakdown.length, 3);
  assert.equal(priced.result.nights.length, 3);

  // 2. Fail-Closed BLOCK_UNSTRUCTURED_RULE through adapter
  const badProgram = {
    ...program,
    model04Notes: ['Phụ thu cuối tuần 400.000/phòng/đêm ghi trong lưu ý tự do']
  };
  const blocked = Adapter.evaluateStayQuoteViaAdapter({
    hotel,
    program: badProgram,
    roomName: 'Deluxe Studio',
    fromDate: '2027-06-04',
    toDate: '2027-06-07',
    bookingDateIso: '2027-05-01',
    rooms: 1,
    adults: 2
  });
  assert.equal(blocked.mode, Adapter.STAY_PRICING_MODE.MODEL_04);
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.blockCode, M04.MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE);
  assert.equal(blocked.result.grandTotalVnd, null);

  Adapter.registerStayPricingModel04Evaluator(null);
});

test('Verifier R1 Regression: Unicode vnđ/đ BLOCK_UNSTRUCTURED_RULE, Unicode "nội bộ" scrubber & multi-season child lineItems sum invariant', () => {
  // 1) Unicode đ / vnđ without thousand separators MUST trigger BLOCK_UNSTRUCTURED_RULE
  for (const note of ['Phí 300000 vnđ', 'Thu thêm 500000đ', 'Đóng 200000đ/đêm']) {
    const det = M04.detectUnstructuredRuleText(note);
    assert.equal(det.hasUnstructuredRule, true, `Must detect unstructured money in "${note}"`);
    assert.equal(det.blockCode, M04.MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE);
    assert.ok(det.signals.length > 0);
  }

  // 2) Unicode "nội bộ" / "giá vốn" stripped for CTV/client while preserving "Internet Wi-Fi"
  const scrubbed = M04.sanitizeModel04QuoteForRole({
    note: 'Thông tin nội bộ cho nhân viên',
    benefit: 'Internet Wi-Fi miễn phí toàn khu nghỉ dưỡng',
    displayNote: 'Bản duyệt giá vốn 2.000.000đ'
  }, 'ctv');
  assert.equal(scrubbed.note.includes('nội bộ'), false, 'Must strip "nội bộ" for CTV');
  assert.equal(scrubbed.benefit, 'Internet Wi-Fi miễn phí toàn khu nghỉ dưỡng', 'Must NOT corrupt "Internet"');
  assert.equal(scrubbed.displayNote.includes('giá vốn'), false, 'Must strip "giá vốn"');
  assert.equal(scrubbed.displayNote.includes('Bản duyệt'), false, 'Must strip "Bản duyệt"');

  // 3) Multi-season & mixed FREE/PAID child surcharge lineItems sum MUST equal ctvGrandTotalVnd
  const makeMixedCatalog = (night1Rule, night2Rule) => ({
    hotel_id: 'MIXED-HTL',
    revision_id: 'rev-mixed-r1',
    programs: [{ program_id: 'P-MIX', market: 'DOM', segment: 'FIT' }],
    rooms: [{ room_id: 'DLX', room_name: 'Deluxe', included_adults: 2, max_free_children_per_room: 2 }],
    records: [
      {
        block_type: 'ROOM_PRICE', hotel_id: 'MIXED-HTL', program_id: 'P-MIX', room_id: 'DLX', rule_id: 'R-BASE',
        revision_id: 'rev-mixed-r1', stay_from: '2027-07-01', stay_to: '2027-07-05', weekdays: 'ALL',
        market: 'DOM', charge_unit: 'ROOM_NIGHT', amount: 2000000, charge_mode: 'BASE', price_status: 'EXACT'
      },
      {
        block_type: 'ADDON', hotel_id: 'MIXED-HTL', program_id: 'P-MIX', room_scope: 'ALL', rule_id: 'C-N1',
        revision_id: 'rev-mixed-r1', stay_from: '2027-07-01', stay_to: '2027-07-01', weekdays: 'ALL',
        age_min: 6, age_max: 12, market: 'DOM', charge_unit: 'CHILD_NIGHT',
        charge_key: 'child_breakfast', display_name: 'Ăn sáng trẻ em',
        ...night1Rule
      },
      {
        block_type: 'ADDON', hotel_id: 'MIXED-HTL', program_id: 'P-MIX', room_scope: 'ALL', rule_id: 'C-N2',
        revision_id: 'rev-mixed-r1', stay_from: '2027-07-02', stay_to: '2027-07-02', weekdays: 'ALL',
        age_min: 6, age_max: 12, market: 'DOM', charge_unit: 'CHILD_NIGHT',
        charge_key: 'child_breakfast', display_name: 'Ăn sáng trẻ em',
        ...night2Rule
      }
    ]
  });

  const cases = [
    {
      name: '300k night 1 + 500k night 2',
      n1: { amount: 300000, charge_mode: 'AUTO_ADD', price_status: 'EXACT' },
      n2: { amount: 500000, charge_mode: 'AUTO_ADD', price_status: 'EXACT' },
      expectedChild: 800000,
      expectedGrand: 4800000
    },
    {
      name: '500k night 1 + FREE night 2',
      n1: { amount: 500000, charge_mode: 'AUTO_ADD', price_status: 'EXACT' },
      n2: { amount: 0, charge_mode: 'FREE', price_status: 'EXACT' },
      expectedChild: 500000,
      expectedGrand: 4500000
    },
    {
      name: 'FREE night 1 + 500k night 2',
      n1: { amount: 0, charge_mode: 'FREE', price_status: 'EXACT' },
      n2: { amount: 500000, charge_mode: 'AUTO_ADD', price_status: 'EXACT' },
      expectedChild: 500000,
      expectedGrand: 4500000
    }
  ];

  for (const tc of cases) {
    const res = M04.evaluateStayModel04({
      hotelId: 'MIXED-HTL',
      programId: 'P-MIX',
      roomId: 'DLX',
      checkIn: '2027-07-01',
      checkOut: '2027-07-03',
      bookingDate: '2027-06-01',
      market: 'DOM',
      rooms: [{ roomId: 'DLX', adults: 2, childrenAges: [8] }]
    }, makeMixedCatalog(tc.n1, tc.n2));
    assert.equal(res.blocked, false, tc.name);
    assert.equal(res.childSurchargeTotalVnd, tc.expectedChild, `${tc.name}: childSurchargeTotalVnd`);
    assert.equal(res.ctvGrandTotalVnd, tc.expectedGrand, `${tc.name}: ctvGrandTotalVnd`);
    const sumLines = res.lineItems.reduce((acc, it) => acc + Number(it.totalVnd || 0), 0);
    assert.equal(sumLines, res.ctvGrandTotalVnd, `${tc.name}: sum(lineItems)=${sumLines} MUST equal ctvGrandTotalVnd=${res.ctvGrandTotalVnd}`);
  }
});

test('Static Hygiene: ZERO DOM, ZERO Unicode Emoji, ZERO external CDN, ZERO Ops/VisualEditor imports in owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com/i;
  const forbiddenImportRx = /import\s+[^;]*?(?:VisualEditor|views\/ve\/|views\/ops\/|LoyaltyAdminPanel)/;
  const domRx = /\b(?:window|document|HTMLElement|DOMParser|localStorage|sessionStorage)\b/;

  const engineSrc = fs.readFileSync(path.join(ROOT, 'src', 'StayPricingEngine04.js'), 'utf8');
  const testSrc = fs.readFileSync(path.join(ROOT, 'tests', 'v6116_t27_m01_model04_engine.test.cjs'), 'utf8');

  assert.equal(emojiRx.test(engineSrc), false, 'StayPricingEngine04.js must have 0 Unicode Emoji');
  assert.equal(cdnRx.test(engineSrc), false, 'StayPricingEngine04.js must have 0 CDN URLs');
  assert.equal(forbiddenImportRx.test(engineSrc), false, 'StayPricingEngine04.js must have 0 Ops/VisualEditor imports');
  assert.equal(domRx.test(engineSrc), false, 'StayPricingEngine04.js must have 0 DOM globals');

  assert.equal(emojiRx.test(testSrc), false, 'Test file must have 0 Unicode Emoji');
  assert.equal(cdnRx.test(testSrc), false, 'Test file must have 0 CDN URLs');
});
