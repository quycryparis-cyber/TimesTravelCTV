'use strict';
/* TimesTravelCTV v6.8.0 — Catalog Rates Audit Script (Muc 4 & Muc 14)
 * Scans catalog hotel records (from --input <json>, data/, PortalDemo, and 2027 benchmark set),
 * runs PricingEngine (computeActiveMinRoomPrice + healHotelProgramsV68), and classifies issues into:
 *   1. CLIENT_PRICING_BUG_FIXED
 *   2. GAS_PARSER_DROPPED_ROWS
 *   3. SOURCE_SHEET_MISSING_RATE
 * Zero-Emoji, Zero-CDN, deterministic JSON stdout.
 */

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function parseCliArgs(argv) {
  const opts = { input: '', today: '2026-12-19' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === '--input' || a === '-i') && argv[i + 1]) {
      opts.input = argv[++i];
    } else if (a === '--today' && argv[i + 1]) {
      opts.today = argv[++i];
    }
  }
  return opts;
}

function buildBuiltinBenchmarkHotels() {
  return [
    {
      id: 'radisson-blu-phu-quoc',
      gid: '959729455',
      hotelName: 'RADISSON BLU RESORT PHÚ QUỐC 5 SAO',
      status: 'PUBLISHED',
      stayPeriod: '01/01/2026 - 31/12/2026',
      pw: [
        { p: 1950000, f: '2026-04-01', t: '2026-05-31', k: 'promo' },
        { p: 2430000, f: '2026-11-01', t: '2027-03-31', k: 'commit' }
      ],
      programs: [
        {
          id: 'rad-commit-2027',
          title: 'COMMIT 2026 - 2027',
          kind: 'commit',
          prices: [{
            rows: [{
              room: 'Deluxe Room',
              occupancy: '2 NL',
              rates: [{
                amount: 2430000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                colLabel: 'COMMIT MÙA THƯỜNG\n01.11.26 - 22.12.26\n05.01.27 - 04.02.27\n15.02.27 - 31.03.27',
                period: {
                  periods: [{ from: '2026-01-01', to: '2026-10-31', conflict: false }],
                  blackouts: [],
                  days: '',
                  weekdayCodes: []
                }
              }]
            }]
          }]
        }
      ]
    },
    {
      id: 'jardin-de-pu-luong',
      gid: '857337425',
      hotelName: 'JARDIN DE PÙ LUÔNG',
      status: 'PUBLISHED',
      stayPeriod: 'Thời gian lưu trú: đến 28/02/2027',
      pw: [{ p: 1350000, f: '2026-01-01', t: '2026-11-30', k: 'contract' }],
      programs: [
        {
          id: 'jardin-2026-2027',
          title: 'BẢNG GIÁ PHÒNG',
          kind: 'contract',
          conditions: [{ text: 'Thời gian đặt và lưu trú áp dụng đến 28/02/2027.' }],
          prices: [{
            rows: [{
              room: 'Bungalow Garden View',
              occupancy: '2 NL',
              rates: [{
                amount: 1350000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                colLabel: 'Ngày thường (CN - T5)',
                period: {
                  periods: [{ from: '2026-01-01', to: '2026-11-30', conflict: false }],
                  blackouts: [],
                  days: 'weekday',
                  weekdayCodes: [0, 1, 2, 3, 4]
                }
              }]
            }]
          }]
        }
      ]
    },
    {
      id: 'brics-boutique-da-lat',
      gid: '1282383958',
      hotelName: 'BRICS BOUTIQUE HOTEL ĐÀ LẠT',
      status: 'PUBLISHED',
      stayPeriod: '01/01/2026 - 31/12/2026',
      programs: [
        {
          id: 'brics-hd-2026',
          title: 'Hợp đồng 2026',
          kind: 'contract',
          prices: [{
            rows: [{
              room: 'Superior',
              occupancy: '2 NL',
              rates: [{
                amount: 850000,
                unit: 'VND/room/night',
                cellStatus: 'PRICE',
                colLabel: '01/01/2026 - 30/11/2026',
                period: {
                  periods: [{ from: '2026-01-01', to: '2026-11-30', conflict: false }],
                  blackouts: [],
                  days: '',
                  weekdayCodes: []
                }
              }]
            }]
          }]
        }
      ],
      sheetMirror: {
        mv: 2,
        sp: [{}],
        blocks: [
          { type: 'program_banner', text: 'HỢP ĐỒNG 2027' },
          {
            type: 'table',
            hr: 1,
            isRoomRateTable: true,
            rows: [
              [{ t: 'HẠNG PHÒNG', c: 0 }, { t: 'SỐ KHÁCH', c: 1 }, { t: 'Mùa cao điểm ngày thường (01/01 - 31/12)', c: 2 }],
              [{ t: 'Superior', c: 0 }, { t: '2 NL', c: 1 }, { t: '900.000', c: 2, n: 900000, m: 1 }]
            ]
          }
        ]
      }
    },
    {
      id: 'angsana-dhawa-ho-tram',
      gid: '876259639',
      hotelName: 'ANGSANA & DHAWA HỒ TRÀM 5 SAO',
      status: 'PUBLISHED',
      pricingStatus: 'CONTACT_SALES',
      stayPeriod: '01/01/2026 - 31/12/2026',
      programs: [
        {
          title: 'Bảng giá (Hỏi Sales)',
          kind: 'other',
          prices: []
        }
      ],
      sheetMirror: {
        mv: 2,
        sp: [{}],
        blocks: [
          { type: 'program_banner', text: 'HỢP ĐỒNG 2027 — ANGSANA HỒ TRÀM' },
          {
            type: 'table',
            hr: 1,
            isRoomRateTable: true,
            rows: [
              [{ t: 'HẠNG PHÒNG', c: 0 }, { t: 'SỐ KHÁCH', c: 1 }, { t: 'NGÀY Ở', c: 2 }, { t: '03/01/2027 - 31/03/2027', c: 3 }],
              [{ t: 'Garden View Suite', c: 0 }, { t: '2 NL', c: 1 }, { t: 'Ngày thường', c: 2 }, { t: '2.800.000', c: 3, n: 2800000, m: 1 }]
            ]
          },
          { type: 'program_banner', text: 'HỢP ĐỒNG 2027 — DHAWA HỒ TRÀM' },
          {
            type: 'table',
            hr: 1,
            isRoomRateTable: true,
            rows: [
              [{ t: 'HẠNG PHÒNG', c: 0 }, { t: 'SỐ KHÁCH', c: 1 }, { t: 'NGÀY Ở', c: 2 }, { t: '03/01/2027 - 31/03/2027', c: 3 }],
              [{ t: 'Superior Room', c: 0 }, { t: '2 NL', c: 1 }, { t: 'Ngày thường', c: 2 }, { t: '1.950.000', c: 3, n: 1950000, m: 1 }]
            ]
          }
        ]
      }
    },
    {
      id: 'source-sheet-missing-sample',
      gid: '999000001',
      hotelName: 'KHÁCH SẠN CHƯA CÓ GIÁ NGUỒN (MẪU KIỂM ĐỊNH)',
      status: 'PUBLISHED',
      pricingStatus: 'CONTACT_SALES',
      programs: [
        {
          title: 'Bảng giá (Hỏi Sales)',
          kind: 'other',
          prices: []
        }
      ],
      sheetMirror: {
        mv: 2,
        sp: [{}],
        blocks: [
          { type: 'text_block', lines: [{ t: 'Đang chờ khách sạn gửi bảng giá 2027.' }] }
        ]
      }
    }
  ];
}

function loadInputHotels(opts) {
  if (opts.input) {
    const abs = path.isAbsolute(opts.input) ? opts.input : path.resolve(process.cwd(), opts.input);
    const raw = JSON.parse(fs.readFileSync(abs, 'utf8'));
    if (Array.isArray(raw)) return raw;
    if (Array.isArray(raw.items)) return raw.items;
    if (Array.isArray(raw.products)) return raw.products;
    return [];
  }
  const dataDir = path.join(ROOT, 'data');
  const fromData = [];
  if (fs.existsSync(dataDir)) {
    for (const file of fs.readdirSync(dataDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dataDir, file), 'utf8'));
        const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : (Array.isArray(parsed?.products) ? parsed.products : []));
        for (const h of list) {
          if (h && typeof h === 'object' && (h.hotelName || h.id)) fromData.push(h);
        }
      } catch (_) {}
    }
  }
  return fromData.length ? fromData : buildBuiltinBenchmarkHotels();
}

function legacyRateExpiredCheck(hotel, todayIso) {
  const progs = Array.isArray(hotel?.programs) ? hotel.programs : [];
  let hasRate = false;
  let hasActive = false;
  for (const p of progs) {
    for (const t of (p?.prices || [])) {
      for (const rw of (t?.rows || [])) {
        for (const r of (rw?.rates || [])) {
          if (!Number.isSafeInteger(r?.amount) || r.amount < 150000) continue;
          hasRate = true;
          const ps = Array.isArray(r?.period?.periods) ? r.period.periods : [];
          if (!ps.length || ps.some(sp => sp?.to && sp.to >= todayIso)) hasActive = true;
        }
      }
    }
  }
  if (!hasRate) return 'CONTACT';
  return hasActive ? 'ACTIVE' : 'EXPIRED';
}

async function runAudit(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  const pricingMod = await import(pathToFileURL(path.join(ROOT, 'src/PricingEngine.js')).href);
  const { computeActiveMinRoomPrice, healHotelProgramsV68 } = pricingMod;

  const hotels = loadInputHotels(opts);
  const report = {
    schemaVersion: 'v6.8.0-catalog-audit',
    todayIso: opts.today,
    totalScanned: hotels.length,
    summary: {
      CLIENT_PRICING_BUG_FIXED: 0,
      GAS_PARSER_DROPPED_ROWS: 0,
      SOURCE_SHEET_MISSING_RATE: 0,
      OK_ALREADY_ACTIVE: 0
    },
    CLIENT_PRICING_BUG_FIXED: [],
    GAS_PARSER_DROPPED_ROWS: [],
    SOURCE_SHEET_MISSING_RATE: []
  };

  for (const hotel of hotels) {
    if (!hotel || typeof hotel !== 'object') continue;
    const beforeLegacyStatus = legacyRateExpiredCheck(hotel, opts.today);
    const origProgCount = Array.isArray(hotel.programs) ? hotel.programs.length : 0;
    const healed = healHotelProgramsV68(hotel);
    const healedProgCount = Array.isArray(healed.programs) ? healed.programs.length : 0;
    const recoveredFromMirror = healed !== hotel && (
      healed.programs.some(p => p && p._v68Recovered === true)
      || healedProgCount > origProgCount
      || (beforeLegacyStatus === 'CONTACT' && healed.pricingStatus === 'READY')
    );

    const afterEval = computeActiveMinRoomPrice(healed, opts.today);

    if (recoveredFromMirror && afterEval.status === 'ACTIVE') {
      const recoveredTitles = (healed.programs || []).map(p => p.title).filter(Boolean);
      report.GAS_PARSER_DROPPED_ROWS.push({
        id: String(hotel.id || ''),
        gid: String(hotel.gid || ''),
        hotelName: String(hotel.hotelName || ''),
        beforeStatus: beforeLegacyStatus,
        afterStatus: afterEval.status,
        activePrice: afterEval.price,
        recoveredPrograms: recoveredTitles,
        reason: 'SheetMirror contains valid 2027 rate block dropped by legacy GAS sync; healed at T=0 and fixed in Parser.gs/SyncEngine.gs.'
      });
      report.summary.GAS_PARSER_DROPPED_ROWS++;
    } else if (beforeLegacyStatus !== 'ACTIVE' && afterEval.status === 'ACTIVE') {
      report.CLIENT_PRICING_BUG_FIXED.push({
        id: String(hotel.id || ''),
        gid: String(hotel.gid || ''),
        hotelName: String(hotel.hotelName || ''),
        beforeStatus: beforeLegacyStatus,
        afterStatus: afterEval.status,
        activePrice: afterEval.price,
        programsCount: healedProgCount,
        reason: 'Legacy period/year-2026 clip caused false EXPIRED; fixed by 2026/2027 rollover healer in PricingEngine.js.'
      });
      report.summary.CLIENT_PRICING_BUG_FIXED++;
    } else if (afterEval.status === 'CONTACT' || afterEval.status === 'EXPIRED') {
      report.SOURCE_SHEET_MISSING_RATE.push({
        id: String(hotel.id || ''),
        gid: String(hotel.gid || ''),
        hotelName: String(hotel.hotelName || ''),
        status: afterEval.status,
        reason: afterEval.status === 'CONTACT'
          ? 'No valid room rate rows found in programs or sheetMirror; source sheet needs rate input.'
          : 'All source sheet rate periods have expired before audit date.'
      });
      report.summary.SOURCE_SHEET_MISSING_RATE++;
    } else {
      report.summary.OK_ALREADY_ACTIVE++;
    }
  }

  return report;
}

if (require.main === module) {
  runAudit()
    .then((report) => {
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
      process.exit(0);
    })
    .catch((err) => {
      process.stderr.write(`AUDIT_ERROR: ${err?.message || err}\n`);
      process.exit(1);
    });
}

module.exports = { runAudit, buildBuiltinBenchmarkHotels };
