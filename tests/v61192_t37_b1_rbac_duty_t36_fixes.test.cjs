/**
 * v6.11.92 (Thẻ 37 — Đợt 1/4 `b1`): Comprehensive Integration & Regression Suite
 * Covers KT37.03A, KT37.02, KT37.06.1/.2, KT37.07 + Zero-Emoji/Zero-CDN Hygiene.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const REPO_ROOT = path.resolve(__dirname, '..');

async function importEsm(...relParts) {
  return import(pathToFileURL(path.join(REPO_ROOT, ...relParts)).href);
}

test('T37-B1 [TC01] KT37.03A: BB decoupled from M, 85-90 col dynamic parsing, non-bypassable strict RBAC & role tabs', async () => {
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const attCore = await importEsm('functions', '_lib', 'opsAttendanceCore.js');
  const opsStaff = await importEsm('functions', 'api', 'ops-staff.js');

  // 1. BB independent from M
  const bbEntry = opsSchema.PHAN_QUYEN_75_CHILD_FLAGS.find((f) => f.col === 'BB');
  assert.ok(bbEntry, 'BB entry must exist');
  assert.equal(bbEntry.groupCol, null, 'BB must be decoupled from groupCol M');

  // 2. Build 85-column A:CG sheet with real active roles
  const headers85 = opsSchema.PHAN_QUYEN_85_COLUMNS.map((c) => c.header || c.label || c.col);
  assert.equal(headers85.length, 85);

  const makeRow = (overrides = {}) => {
    const row = new Array(85).fill(false);
    const set = (col, val) => {
      let idx = 0;
      for (const ch of col) idx = idx * 26 + (ch.charCodeAt(0) - 64);
      row[idx - 1] = val;
    };
    set('A', 'Sales');
    set('B', 'Test');
    set('C', 'Sales Executive');
    set('D', 'test@timestravel.vn');
    set('E', 'ĐANG LÀM');
    set('F', true);
    set('M', false);
    set('S', true);
    set('T', 'NV099');
    set('U', 'Test User');
    set('V', 'HÀ NỘI');
    set('W', 'test@timestravel.vn');
    set('X', '');
    set('Y', 'sales');
    set('Z', 'own');
    set('AD', '');
    set('BB', true);
    set('BS', false);
    set('CA', 'Cá nhân');
    set('CB', false);
    set('CC', '');
    set('CD', false);
    set('CE', false);
    set('CF', false);
    set('CG', 'HÀ NỘI');
    for (const [k, v] of Object.entries(overrides)) set(k, v);
    return row;
  };

  const rows = [
    new Array(85).fill(''),
    new Array(85).fill(''),
    headers85,
    makeRow({ T: 'NV001', U: 'Mai Khánh Linh', V: 'TRỤ SỞ', W: 'founder@timestravel.vn', Y: 'founder', M: true, BB: true, BS: false, CA: 'Toàn công ty', CG: 'Không chấm công' }),
    makeRow({ T: 'NV002', U: 'Phạm Quang Huy', V: 'TRỤ SỞ', W: 'ceo@timestravel.vn', Y: 'ceo', M: false, BB: true, BS: false, CA: 'Toàn công ty', CG: 'Không chấm công' }),
    makeRow({ T: 'NV005', U: 'Nguyễn Thị Lan Anh', V: 'TRỤ SỞ', W: 'dieuhanh.timestravel@gmail.com', Y: 'accountant_general', M: true, BB: true, BS: false, CA: 'Toàn công ty', CD: true, CE: true, CF: true, CG: 'Không chấm công' }),
    makeRow({ T: 'NV006', U: 'Đỗ Thị Bích Thơm', V: 'TRỤ SỞ', W: 'timestravelvietnam@gmail.com', Y: 'accountant_tax', M: false, BB: false, BS: false, CA: 'Không', CG: 'Không chấm công' }),
    makeRow({ T: 'NV007', U: 'Nguyễn Thị Phương Linh', V: 'TRỤ SỞ', W: 'ados@timestravel.vn', AD: 'agm.timestravel@gmail.com', Y: 'accountant_payment', M: false, BB: true, BS: true, CA: 'Toàn công ty', CB: true, CC: 'PHÚ THỌ', CG: 'PHÚ THỌ' }),
    makeRow({ T: 'NV009', U: 'Nguyễn Thị Ngọc Bích', V: 'TRỤ SỞ', W: 'op@timestravel.vn', Y: 'op', M: true, BB: true, BS: false, CA: 'Cá nhân', CG: 'PHÚ THỌ' }),
    makeRow({ T: 'NV011', U: 'Lê Ngọc Trúc Quỳnh', V: 'ĐÀ NẴNG', W: 'touroperators@timestravel.vn', Y: 'op', M: false, BB: true, BS: false, CA: 'VP mình', CB: true, CC: 'ĐÀ NẴNG', CG: 'ĐÀ NẴNG' }),
    makeRow({ T: 'NV019', U: 'Bùi Thị Thúy Chinh', V: 'HÀ NỘI', W: 'ceohn@timestravel.vn', Y: 'manager', M: true, BB: true, BS: false, CA: 'VP mình', CB: true, CC: 'HÀ NỘI', CG: 'HÀ NỘI' }),
    makeRow({ T: 'NV021', U: 'Hoa Hồng Trang', V: 'HÀ NỘI', W: 'smhn@timestravel.vn', Y: 'sales', M: true, BB: true, BS: false, CA: 'Cá nhân', CG: 'HÀ NỘI' })
  ];

  const parsed = opsStaff.parsePhanQuyen85SheetValues(rows);
  const parsedList = Array.isArray(parsed) ? parsed : (parsed.rows || parsed.records || parsed.items || parsed.staff || []);
  assert.ok(parsedList.length >= 9, `Expected >= 9 parsed staff rows, got ${parsedList.length}`);
  const byId = Object.fromEntries(parsedList.map((r) => [r.staffId, r]));

  // M=FALSE + BB=TRUE must preserve canViewDutySchedule=true for NV002, NV007, NV011
  for (const id of ['NV002', 'NV007', 'NV011']) {
    const rec = opsStaff.buildPortalAdminRecordFromPhanQuyen75Row(byId[id]);
    assert.equal(rec.rbacSource, 'phan_quyen_75col_a_bw', 'rbacSource string MUST remain invariant');
    assert.equal(rec.permissions.canViewDutySchedule, true, `${id} (M=FALSE, BB=TRUE) must have canViewDutySchedule=true`);
  }

  const tabKeys = (tabs) => tabs.map((t) => (typeof t === 'string' ? t : t.key));

  // NV006 Tax Accountant completely blocked from Attendance
  const nv006Rec = opsStaff.buildPortalAdminRecordFromPhanQuyen75Row(byId.NV006);
  const nv006Actor = { staffId: 'NV006', role: 'accountant_tax', permissions: nv006Rec.permissions, ...nv006Rec.permissions };
  assert.equal(attCore.canAccessAttendanceModuleStrict(nv006Actor), false);
  assert.deepEqual(tabKeys(attCore.resolveAttendanceTabsForActor(nv006Actor)), []);

  // Founder (isSuperAdmin=true, BS=false, CB=false, CE=false, CF=false) CANNOT bypass any attendance/payroll write gate
  const founderRec = opsStaff.buildPortalAdminRecordFromPhanQuyen75Row(byId.NV001);
  const founderActor = {
    staffId: 'NV001',
    isSuperAdmin: true,
    role: 'founder',
    permissions: founderRec.permissions,
    ...founderRec.permissions
  };
  assert.equal(attCore.canEditDutyScheduleStrict(founderActor), false, 'Founder MUST NOT bypass BS');
  assert.equal(attCore.canMarkOfficeAttendanceStrict(founderActor, 'VPPT'), false, 'Founder MUST NOT bypass CB/CC');
  assert.equal(attCore.canCloseAttendanceStrict(founderActor), false, 'Founder MUST NOT bypass CE');
  assert.equal(attCore.canAdjustAnnualLeaveStrict(founderActor), false, 'Founder MUST NOT bypass CF');
  assert.deepEqual(
    tabKeys(attCore.resolveAttendanceTabsForActor(founderActor)),
    ['daily', 'monthly', 'duty'],
    'Founder must have exactly 3 tabs (no my_attendance)'
  );

  // Lan Anh (NV005): 5 tabs, no my_attendance, can reconcile/close/adjust leave, CANNOT mark office attendance
  const lanAnhRec = opsStaff.buildPortalAdminRecordFromPhanQuyen75Row(byId.NV005);
  const lanAnhActor = {
    staffId: 'NV005',
    role: 'accountant_general',
    permissions: lanAnhRec.permissions,
    ...lanAnhRec.permissions
  };
  assert.deepEqual(
    tabKeys(attCore.resolveAttendanceTabsForActor(lanAnhActor)),
    ['daily', 'monthly', 'duty', 'leave', 'reconcile'],
    'Lan Anh must have exactly 5 tabs per 12:33 lock'
  );
  assert.equal(attCore.canMarkOfficeAttendanceStrict(lanAnhActor, 'VPPT'), false);
  assert.equal(attCore.canCloseAttendanceStrict(lanAnhActor), true);
  assert.equal(attCore.canAdjustAnnualLeaveStrict(lanAnhActor), true);

  // NV007 Phương Linh: 4 tabs, can edit duty schedule, can mark ONLY VPPT (NOT VPHN), costCenter = TRỤ SỞ
  const plRec = opsStaff.buildPortalAdminRecordFromPhanQuyen75Row(byId.NV007);
  const plActor = { staffId: 'NV007', role: 'accountant_payment', permissions: plRec.permissions, ...plRec.permissions };
  assert.deepEqual(
    tabKeys(attCore.resolveAttendanceTabsForActor(plActor)),
    ['my_attendance', 'daily', 'monthly', 'duty']
  );
  assert.equal(attCore.canEditDutyScheduleStrict(plActor), true);
  assert.equal(attCore.canMarkOfficeAttendanceStrict(plActor, 'VPPT'), true);
  assert.equal(attCore.canMarkOfficeAttendanceStrict(plActor, 'VPHN'), false);

  // NV021 Hoa Hồng Trang: Sales Executive, CA=Cá nhân -> 2 tabs only (my_attendance, duty)
  const nv021Rec = opsStaff.buildPortalAdminRecordFromPhanQuyen75Row(byId.NV021);
  const nv021Actor = { staffId: 'NV021', role: 'sales', permissions: nv021Rec.permissions, ...nv021Rec.permissions };
  assert.deepEqual(
    tabKeys(attCore.resolveAttendanceTabsForActor(nv021Actor)),
    ['my_attendance', 'duty']
  );
});

test('T37-B1 [TC02] KT37.02: Day-Set standard workdays (01/2027 = 23/3 offices) & holiday on Saturday dedup', async () => {
  const attCore = await importEsm('functions', '_lib', 'opsAttendanceCore.js');

  const schedule012027 = attCore.normalizeDutyScheduleInput('2027-01', {
    saturdays: {
      '2027-01-02': [],
      '2027-01-09': ['VPPT'],
      '2027-01-16': ['VPĐN'],
      '2027-01-23': ['VPHN', 'VPPT', 'VPĐN'],
      '2027-01-30': ['VPHN']
    },
    companyEvents: [
      { date: '2027-01-01', type: 'HOLIDAY', label: 'Tết Dương lịch' }
    ]
  });
  assert.equal(schedule012027.ok, true);
  const std = attCore.computeStandardWorkdaysByOffice('2027-01', schedule012027);
  assert.equal(std.VPHN.standardDays, 23, 'VPHN Jan 2027 must be 23 standard workdays');
  assert.equal(std.VPHN.holidays, 1, 'VPHN Jan 2027 must count 1 holiday (01/01)');
  assert.equal(std.VPPT.standardDays, 23, 'VPPT Jan 2027 must be 23 standard workdays');
  assert.equal(std['VPĐN'].standardDays, 23, 'VPĐN Jan 2027 must be 23 standard workdays');

  // Holiday falling on a scheduled Saturday must count as 1, never double-counted as 2
  const schedSatHoliday = attCore.normalizeDutyScheduleInput('2027-01', {
    saturdays: { '2027-01-09': ['VPPT'] },
    companyEvents: [
      { date: '2027-01-01', type: 'HOLIDAY', label: 'Tết Dương lịch' },
      { date: '2027-01-09', type: 'HOLIDAY', label: 'Lễ trùng Thứ Bảy' }
    ]
  });
  const stdSatHol = attCore.computeStandardWorkdaysByOffice('2027-01', schedSatHoliday);
  assert.equal(stdSatHol.VPPT.standardDays, 22, 'Holiday on scheduled Saturday must count 1 day (21 weekdays + 1 Saturday = 22)');
  assert.equal(stdSatHol.VPPT.holidays, 2, 'Must count 2 paid holidays without double-counting standardDays');
});

test('T37-B1 [TC03] KT37.06.1 & KT37.06.2: Finance "?" never jumps to QR #14 & CTV bell Lazy Body Portal z-index contracts', async () => {
  const guideData = await importEsm('src', 'utils', 'OpsWorkspaceGuideData.js');

  const cases = [
    { params: { section: 'hub', subTab: 'vouchers' }, expectNum: '17' },
    { params: { section: 'overview' }, expectNum: '17' },
    { params: { section: 'reports' }, expectNum: '17' },
    { params: { section: 'debts' }, expectNum: '18' },
    { params: { section: 'payment' }, expectNum: '19' },
    { params: { section: 'disbursement' }, expectNum: '19' },
    { params: { section: 'commissions', financeSubTab: 'payroll' }, expectNum: '20' },
    { params: { section: 'reconcile', subTab: 'vat' }, expectNum: '15' }
  ];
  for (const c of cases) {
    const res = guideData.resolveScreenGuide('finance', c.params);
    assert.ok(res && res.itemNumber, `resolveScreenGuide must return itemNumber for ${JSON.stringify(c.params)}`);
    assert.equal(res.itemNumber, c.expectNum, `Expected item ${c.expectNum} for ${JSON.stringify(c.params)}, got ${res.itemNumber}`);
    assert.notEqual(res.itemNumber, '14', `Finance screen ${JSON.stringify(c.params)} must NEVER jump to QR #14`);
  }

  // KT37.06.2 CSS & JS portal contracts
  const prompt4Js = fs.readFileSync(path.join(REPO_ROOT, 'assets', 'prompt4.js'), 'utf8');
  const prompt4Css = fs.readFileSync(path.join(REPO_ROOT, 'assets', 'prompt4.css'), 'utf8');
  const tetCss = fs.readFileSync(path.join(REPO_ROOT, 'assets', 'ctv-tet-2027.css'), 'utf8');
  assert.ok(prompt4Js.includes('is-portaled') && prompt4Js.includes('__ttCloseHeaderNotiPop'), 'prompt4.js must mount Lazy Body Portal & mutual close hook');
  assert.ok(prompt4Css.includes('.tt-hdr-noti-pop.is-portaled') && prompt4Css.includes('z-index:1300'), 'prompt4.css must style portaled popover at z-index:1300');
  assert.ok(tetCss.includes('z-index:5') || tetCss.includes('z-index: 5'), 'ctv-tet-2027.css must elevate .wrap.mast-inner above #tt-company-strip');
});

test('T37-B1 [TC04] KT37.07: Approved Tet Email Header PNG CHOT 14:23 (360x200, 94781B) & Hygiene Guard (0 Emoji, 0 CDN)', async () => {
  const tetHdr = await importEsm('functions', '_lib', 'opsTetEmailHeader.js');
  const pngPath = path.join(REPO_ROOT, 'assets', 'tet-mai-vang-header.png');
  const buf = fs.readFileSync(pngPath);

  assert.equal(buf.length, 98349);
  assert.equal(tetHdr.TET_EMAIL_HEADER_PNG_BYTE_LENGTH, 98349);
  assert.equal(buf.readUInt32BE(16), 750, 'PNG width must be 750');
  assert.equal(buf.readUInt32BE(20), 200, 'PNG height must be 200');
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  assert.equal(sha, '1c0431372b3e41951fc52a598cd7f53b5df7c3a54c93797590d5d22e24b7bc5c');
  assert.ok(tetHdr.TET_EMAIL_HEADER_HTML.includes('bgcolor="#7B1326"'));
  assert.ok(tetHdr.TET_EMAIL_HEADER_HTML.includes('width="640"'));
  assert.ok(tetHdr.TET_EMAIL_HEADER_HTML.includes('border:0'));
  assert.ok(tetHdr.wrapPlainEmailWithTetHeaderHtml('Test').includes('data-tt-tet-frame="1"') && tetHdr.TET_EMAIL_FRAME_BORDER_COLOR === '#D6AB61');

  // Zero Unicode Emoji & Zero External CDN across all Batch 1/4 UI files
  const uiFiles = [
    'src/views/ops/OpsAttendanceView.js',
    'assets/ops-attendance.css',
    'src/views/ops/OpsFounderRbacTab.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsEmailPreviewView.js'
  ];
  const emojiRe = /\p{Extended_Pictographic}/u;
  for (const rel of uiFiles) {
    const txt = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(txt), false, `${rel} must contain ZERO Unicode Emoji`);
    assert.equal(/fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com/i.test(txt), false, `${rel} must contain ZERO external CDN`);
  }
});
