/**
 * Times Travel CTV v6.9.1 — Staff VP Section-Header Parser & Dynamic Tingee Checklist Tests
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
function loadEsm(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

test('v6.9.1 [1/3]: detectOfficeSectionHeader recognizes VP PHÚ THỌ / VP ĐÀ NẴNG / VP HÀ NỘI / VP HỒ CHÍ MINH and ignores normal staff rows', async () => {
  const { detectOfficeSectionHeader } = await loadEsm('functions/_lib/opsSchema.js');

  assert.equal(detectOfficeSectionHeader(['VP PHÚ THỌ', '', '']).branchCode, 'VPPT');
  assert.equal(detectOfficeSectionHeader(['VP ĐÀ NẴNG']).branchCode, 'VPĐN');
  assert.equal(detectOfficeSectionHeader(['VP HÀ NỘI']).branchCode, 'VPHN');
  assert.equal(detectOfficeSectionHeader(['VP HỒ CHÍ MINH']).branchCode, 'VPHCM');
  assert.equal(detectOfficeSectionHeader(['11', 'Lê Ngọc Trúc Quỳnh', 'TOUR OPERATOR', '0905523135', '', 'touroperators@timestravel.vn']), null);
});

test('v6.9.1 [2/3]: parseStaffSheetWithOfficeSections assigns every staff row under VP... header (Lê Ngọc Trúc Quỳnh -> VPĐN)', async () => {
  const { parseStaffSheetWithOfficeSections } = await loadEsm('functions/api/ops-staff.js');
  const rows = [
    ['STT', 'HỌ VÀ TÊN', 'CHỨC VỤ', 'SĐT', 'CMT', 'EMAIL CÔNG TY', 'GMAIL', 'NGÀY THÁNG NĂM SINH', 'ĐỊA CHỈ'],
    ['VP PHÚ THỌ'],
    ['1', 'Mai Khánh Linh', 'Founder&Dos', '0969024222', '132340173', 'founder@timestravel.vn', 'sales01.timestravel@gmail.com', '25/08/1995', 'Việt Trì, Phú Thọ'],
    ['VP ĐÀ NẴNG'],
    ['11', 'Lê Ngọc Trúc Quỳnh', 'TOUR OPERATOR', '0905523135', '062187005069', 'touroperators@timestravel.vn', 'touroperators.timestravel@gmail.com', '27/10/1987', 'Đà Nẵng'],
    ['14', 'Nguyễn Thị Lệ Trinh', 'Sales Executive', '0912162048', '049199003773', 'sales12@timestravel.vn', 'sales12.timestravel@gmail.com', '19/11/1999', 'Đà Nẵng'],
    ['VP HÀ NỘI'],
    ['19', 'Bùi Thị Thúy Chinh', 'Director of sales', '0975992111', '031189010129', 'ceohn@timestravel.vn', 'ceotimestravelhn@gmail.com', '27/08/1989', 'Hà Nội']
  ];

  const parsed = parseStaffSheetWithOfficeSections(rows);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0].name, 'Mai Khánh Linh');
  assert.equal(parsed[0].branchCode, 'VPPT');
  assert.equal(parsed[1].name, 'Lê Ngọc Trúc Quỳnh');
  assert.equal(parsed[1].branchCode, 'VPĐN');
  assert.equal(parsed[1].branch, 'VP Đà Nẵng');
  assert.equal(parsed[2].name, 'Nguyễn Thị Lệ Trinh');
  assert.equal(parsed[2].branchCode, 'VPĐN');
  assert.equal(parsed[3].name, 'Bùi Thị Thúy Chinh');
  assert.equal(parsed[3].branchCode, 'VPHN');
});

test('v6.9.1 [3/3]: buildTingeeUatChecklist dynamically reflects verified CHK4/CHK5 proof while keeping CHK6 honest', async () => {
  const { buildTingeeUatChecklist } = await loadEsm('functions/_lib/tingeeClient.js');
  const list = buildTingeeUatChecklist({
    hasLiveCredentials: true,
    chk4InstallmentReplacePassed: true,
    chk5WebhookVerifiedPassed: false,
    tingeeAutoReceiptLiveEnabled: false
  });
  assert.equal(list.find((x) => x.id === 'CHK4_INSTALLMENT_REPLACE').done, true);
  assert.equal(list.find((x) => x.id === 'CHK5_WEBHOOK_PT_PTC_POINT').done, false);
  assert.equal(list.find((x) => x.id === 'CHK6_LIVE_SWITCH').done, false);
});
