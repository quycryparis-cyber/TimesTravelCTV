'use strict';

/**
 * Times Travel CTV v6.11.11 (The 29 Dot 1 - #7 & #4 Staff/Directory - w1-staff-dir)
 * Comprehensive Test Suite covering:
 *   TC01: 66-col A:BN PHÂN QUYỀN parser (Row 4 header detection, Row 3 NV023 rescue without auto-account,
 *         Row 35+ semantic stop without hardcoded cutoff, EMPTY_EMAIL fix for NV005/006/014/015/022,
 *         TRỤ SỞ/HQ for NV001/NV002, NV024 active vs HIST:NV024:29 isolation, 3-layer Y/Z/Flags AL..BD+BK..BN)
 *   TC02: Parallel 2-tab Directory Sync (PHÂN QUYỀN + THÔNG TIN via values:batchGet), 0 touches to portal_admins,
 *         ops_system_config/staff_identity_fast_map (<8 KB) for NV001/002/005/006/007, 0 loginEmail leak,
 *         0 'Sales · Phú Thọ' fallback & Zero-Wipe preservation on empty sheet
 *   TC03: End-to-End API preview_phan_quyen_66 & Fail-Closed HTTP 403 RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL on apply_phan_quyen_live
 *   TC04: UI DirectoryComponent.js + assets/prompt4.js (Founder & DOS · Trụ sở, CEO · Trụ sở, Kế toán tổng hợp · Trụ sở,
 *         visible SĐT + verified work Email text, hidden email when unverified/absent, Xem liên hệ khác, Zero-KB Ops Isolation)
 *   TC05: UI OpsStaffView.js (Preview 66 cols modal, Sync Public Directory button, Live RBAC lock banner gid=2026122729)
 *   TC06: Hygiene Guard (Zero Unicode Emoji, Zero External CDN, Zero legacy github.io domain across all 6 owned files)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v61111-staff') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, pem, kid, { uid = 'u_sa', email = 'book.timestravel@gmail.com', role = 'super_admin', isSuperAdmin = true } = {}) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    pem,
    { kid }
  );
}

function build66ColHeaders() {
  const h = Array(66).fill('');
  h[0] = 'PHÒNG BAN';
  h[1] = 'NHÂN VIÊN / MÃ NV';
  h[2] = 'CHỨC VỤ';
  h[3] = 'EMAIL ĐĂNG NHẬP';
  h[4] = 'TRẠNG THÁI';
  h[5] = 'ĐĂNG NHẬP';
  h[6] = 'Tạo / sửa booking';
  h[7] = 'Gửi email NCC';
  h[8] = 'Báo cáo';
  h[9] = 'Nội dung / Tour';
  h[10] = 'Giá / Ưu đãi';
  h[11] = 'Quỹ / Commit';
  h[12] = 'CTV / CSKH';
  h[13] = 'Thu & Đối soát';
  h[14] = 'Chi';
  h[15] = 'Khóa / Mở đơn';
  h[16] = 'Duyệt hoa hồng';
  h[17] = 'AI / Gmail';
  h[18] = 'CHỐT QUYỀN'; // S
  h[19] = 'MÃ NV'; // T
  h[20] = 'HỌ TÊN'; // U
  h[21] = 'VĂN PHÒNG'; // V
  h[22] = 'EMAIL KLV'; // W
  h[23] = 'EMAIL CTV'; // X
  h[24] = 'VAI TRÒ KLV'; // Y
  h[25] = 'PHẠM VI ĐƠN'; // Z
  h[26] = 'VAI TRÒ CTV'; // AA
  h[27] = 'MÃ GIỚI THIỆU'; // AB
  h[28] = 'EMAIL CÔNG TY'; // AC
  h[29] = 'EMAIL HỖ TRỢ'; // AD
  h[30] = 'SĐT CÔNG VIỆC'; // AE
  h[31] = 'ZALO CÔNG VIỆC'; // AF
  h[36] = 'KHÓA ỔN ĐỊNH'; // AK
  const dCols = ['AL', 'AM', 'AN', 'AO', 'AP', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AV', 'AW', 'AX', 'AY', 'AZ', 'BA', 'BB', 'BC', 'BD'];
  dCols.forEach((c, idx) => { h[37 + idx] = c; });
  h[56] = 'CHỜ DUYỆT VAI TRÒ'; // BE
  h[62] = 'VAT / Hóa đơn'; // BK
  h[63] = 'Thanh toán / UNC'; // BL
  h[64] = 'Quản lý Voucher NCC'; // BM
  h[65] = 'Cấn trừ NCC'; // BN
  return h;
}

function make66Row(ov = {}) {
  const row = Array(66).fill('');
  row[0] = ov.department || '';
  row[1] = ov.staffLabelOrId || (ov.staffId && ov.fullName ? `${ov.staffId} - ${ov.fullName}` : '');
  row[2] = ov.title !== undefined ? ov.title : '';
  row[3] = ov.loginEmail || '';
  row[4] = ov.status !== undefined ? ov.status : 'ĐANG LÀM';
  if (ov.groups) {
    const letters = ['F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R'];
    letters.forEach((l, i) => {
      if (ov.groups[l] !== undefined) row[5 + i] = ov.groups[l];
    });
  }
  row[18] = ov.chotQuyen !== undefined ? ov.chotQuyen : true;
  row[19] = ov.staffId || '';
  row[20] = ov.fullName || '';
  row[21] = ov.branch || '';
  row[22] = ov.klvEmail || '';
  row[23] = ov.ctvEmail || '';
  row[24] = ov.layoutRole || '';
  row[25] = ov.orderScope || '';
  row[26] = ov.ctvRole || '';
  row[27] = ov.referralCode || '';
  row[28] = ov.companyEmail || '';
  row[29] = ov.supportEmail || '';
  row[30] = ov.workPhone || '';
  row[31] = ov.workZalo || '';
  row[36] = ov.AK || ov.stableKey || ov.staffId || '';
  if (ov.detailFlags) {
    const dCols = ['AL', 'AM', 'AN', 'AO', 'AP', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AV', 'AW', 'AX', 'AY', 'AZ', 'BA', 'BB', 'BC', 'BD'];
    dCols.forEach((c, i) => {
      if (ov.detailFlags[c] !== undefined) row[37 + i] = ov.detailFlags[c];
    });
    if (ov.detailFlags.BK !== undefined) row[62] = ov.detailFlags.BK;
    if (ov.detailFlags.BL !== undefined) row[63] = ov.detailFlags.BL;
    if (ov.detailFlags.BM !== undefined) row[64] = ov.detailFlags.BM;
    if (ov.detailFlags.BN !== undefined) row[65] = ov.detailFlags.BN;
  }
  if (ov.pendingRoleVerification !== undefined) row[56] = ov.pendingRoleVerification;
  return row;
}

function buildRealistic66SheetValues() {
  const headers = build66ColHeaders();
  const rows = [
    ['BẢNG PHÂN QUYỀN TIMES TRAVEL 2026-2027 (66 CỘT A:BN)'], // Row 1
    ['Lưu ý: Chờ Founder duyệt tab GIẢI THÍCH PHÂN QUYỀN'], // Row 2
    // Row 3: NV023 Đỗ Hải Anh sitting ABOVE Row 4 header with NO email!
    make66Row({
      department: 'Kinh doanh',
      staffId: 'NV023',
      fullName: 'Đỗ Hải Anh',
      title: 'Sales thử việc',
      branch: 'VP HÀ NỘI',
      status: 'ĐANG LÀM',
      chotQuyen: false,
      layoutRole: 'sales',
      orderScope: 'own'
    }),
    headers, // Row 4: Official header row!
    // Body rows (Row 5+)
    make66Row({
      department: 'Ban Giám Đốc',
      staffId: 'NV001',
      fullName: 'Mai Khánh Linh',
      title: 'Founder & DOS',
      branch: 'TRỤ SỞ',
      status: 'ĐANG LÀM',
      klvEmail: 'founder@timestravel.vn',
      companyEmail: 'founder@timestravel.vn',
      layoutRole: 'founder',
      orderScope: 'ALL',
      groups: { F: true, G: true, H: true, N: true, O: true, P: true },
      detailFlags: { AL: true, AO: true, AQ: true, BK: true, BL: true, BM: true, BN: true }
    }),
    make66Row({
      department: 'Ban Giám Đốc',
      staffId: 'NV002',
      fullName: 'Phạm Quang Huy',
      title: 'CEO',
      branch: 'TRỤ SỞ',
      status: 'ĐANG LÀM',
      klvEmail: 'ceo@timestravel.vn',
      companyEmail: 'ceo@timestravel.vn',
      layoutRole: 'ceo',
      orderScope: 'ALL',
      groups: { F: true, P: true },
      detailFlags: { AL: true, AQ: true, AZ: false }
    }),
    make66Row({
      department: 'Tài chính - Kế toán',
      staffId: 'NV005',
      fullName: 'Nguyễn Thị Lan Anh',
      title: 'Kế toán tổng hợp',
      branch: 'TRỤ SỞ',
      status: 'ĐANG LÀM',
      klvEmail: 'dieuhanh.timestravel@gmail.com',
      supportEmail: 'dieuhanh.timestravel@gmail.com',
      layoutRole: 'accountant_general',
      orderScope: 'ALL',
      groups: { F: true, N: true, O: true },
      detailFlags: { AL: true, BB: true, BC: true, BK: true, BN: true }
    }),
    make66Row({
      department: 'Tài chính - Kế toán',
      staffId: 'NV006',
      fullName: 'Đỗ Thị Bích Thơm',
      title: 'Kế toán thuế',
      branch: 'TRỤ SỞ',
      status: 'ĐANG LÀM',
      ctvEmail: 'timestravelvietnam@gmail.com',
      layoutRole: 'accountant_tax',
      orderScope: 'ALL',
      // Group N=TRUE, ONLY BK=TRUE explicit, BL unset -> BL MUST stay FALSE (0 auto-enable child flags)
      groups: { F: true, N: true, O: true },
      detailFlags: { AL: true, BK: true }
    }),
    make66Row({
      department: 'Tài chính - Kế toán',
      staffId: 'NV007',
      fullName: 'Nguyễn Thị Phương Linh',
      title: 'AGM / Kế toán thanh toán',
      branch: 'VP PHÚ THỌ',
      status: 'ĐANG LÀM',
      klvEmail: 'ados@timestravel.vn',
      companyEmail: 'ados@timestravel.vn',
      layoutRole: 'accountant_payment',
      orderScope: 'ALL',
      groups: { F: true, O: true },
      detailFlags: { AL: true, BL: true, BN: true }
    }),
    make66Row({
      department: 'Kinh doanh',
      staffId: 'NV014',
      fullName: 'Nguyễn Thị Lệ Trinh',
      title: 'Sales Executive',
      branch: 'VP ĐÀ NẴNG',
      status: 'ĐANG LÀM',
      companyEmail: 'sales12@timestravel.vn',
      layoutRole: 'sales',
      orderScope: 'own'
    }),
    make66Row({
      department: 'Kinh doanh',
      staffId: 'NV015',
      fullName: 'Huỳnh Thị Hà Nhân',
      title: 'Sales thử việc',
      branch: 'VP ĐÀ NẴNG',
      status: 'ĐANG LÀM',
      klvEmail: 'hanhan.personal.login@gmail.com',
      companyEmail: '',
      layoutRole: 'sales',
      orderScope: 'own'
    }),
    make66Row({
      department: 'Kinh doanh',
      staffId: 'NV022',
      fullName: 'Nguyễn Ngọc Linh',
      title: 'Sales Executive',
      branch: 'VP HÀ NỘI',
      status: 'ĐANG LÀM',
      supportEmail: 'sales1timestravelhn@gmail.com',
      layoutRole: 'sales',
      orderScope: 'own'
    }),
    make66Row({
      department: 'Kinh doanh',
      staffId: 'NV024',
      AK: 'NV024',
      fullName: 'Nguyễn Thị Thu Hiền',
      title: 'Sales thử việc',
      branch: 'VP HÀ NỘI',
      status: 'ĐANG LÀM',
      loginEmail: 'thuhien.private.login@gmail.com',
      companyEmail: '',
      layoutRole: 'sales',
      orderScope: 'own'
    }),
    make66Row({
      department: 'Kinh doanh',
      staffId: 'NV024',
      AK: 'HIST:NV024:29',
      fullName: 'Lê Thị Bích Mai',
      title: 'Sales Executive',
      branch: 'VP ĐÀ NẴNG',
      status: 'ĐÃ NGHỈ',
      chotQuyen: false
    }),
    make66Row({
      department: 'Vận hành',
      staffId: 'NV031',
      fullName: 'Trần Văn Trống Chức Vụ',
      title: '',
      branch: 'VP HÀ NỘI',
      status: 'ĐANG LÀM',
      klvEmail: 'nv031.login@gmail.com',
      companyEmail: ''
    }),
    // Blank separator then Technical Reference Table (Row 35+ equivalent)
    [],
    ['BẢNG QUY ƯỚC PHÂN QUYỀN KỸ THUẬT (HÀNG 35+)'],
    ['CỘT', 'Ý NGHĨA', 'GHI CHÚ'],
    ['AL', 'Truy cập KLV', 'Không được parse thành nhân sự'],
    ['BK', 'VAT / Hóa đơn', 'Không được parse thành nhân sự']
  ];
  return rows;
}

function makeMockPlatform(edgeAuth, pubJwk, {
  sheetTabs = [],
  batchValueRanges = null,
  singleValuesByTab = null
} = {}) {
  const docs = new Map();
  const calls = [];
  let txSeq = 1;
  const prefix = 'projects/timestravelctv/databases/(default)/documents/';

  const setDoc = (rel, data) => docs.set(rel, structuredClone(data));
  const getDoc = (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null);

  function toPayload(rel, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `${prefix}${rel}`,
      fields,
      updateTime: '2026-12-27T12:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput || '');
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61111-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('fields=sheets')) {
      return new Response(JSON.stringify({ sheets: sheetTabs }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchGet')) {
      if (Array.isArray(batchValueRanges)) {
        return new Response(JSON.stringify({ valueRanges: batchValueRanges }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values/')) {
      if (singleValuesByTab && typeof singleValuesByTab === 'function') {
        return new Response(JSON.stringify({ values: singleValuesByTab(url) }), { status: 200 });
      }
      return new Response(JSON.stringify({ values: [] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        } else if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const relWithQ = url.slice(idx + marker.length);
      const [rawRel, qs] = relWithQ.split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET' && !rel.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(rel + '/') && !k.slice(rel.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH') {
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
        const params = new URLSearchParams(qs || '');
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(rel)) {
          const cur = docs.get(rel);
          for (const fp of mask) cur[fp] = parsed[fp];
          docs.set(rel, cur);
        } else {
          docs.set(rel, parsed);
        }
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, calls, setDoc, getDoc, fetcher };
}

test('v6.11.11 [TC01] 66-col A:BN PHÂN QUYỀN parser: Row 4 header, Row 3 NV023 rescue, Row 35+ semantic stop, EMPTY_EMAIL fix (NV005/006/014/015/022), HQ & NV024/HIST isolation', async () => {
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');
  const values = buildRealistic66SheetValues();

  const parsed = staffMod.parsePhanQuyen66SheetValues(values);
  assert.equal(parsed.headerRowNumber, 4, 'Must detect official header on Row 4');
  assert.equal(parsed.rescuedRows.length, 1, 'Must rescue Row 3 NV023 Đỗ Hải Anh above header');
  assert.ok(parsed.semanticStoppedAtRow !== null && parsed.semanticStoppedAtRow >= 17, 'Must semantically stop before technical table');
  assert.equal(parsed.ignoredTrailingRowsCount, 4, 'Must skip technical table and all rows below it');
  assert.equal(parsed.rows.some((r) => /BẢNG QUY ƯỚC|Không được parse/i.test(`${r.fullName} ${r.staffId}`)), false);

  const byKey = new Map(parsed.rows.map((r) => [r.stableKey, r]));

  // Row 3 NV023 Đỗ Hải Anh: rescued, needsEmailSupplement=true, autoCreateAccount=false
  const nv023 = byKey.get('NV023');
  assert.ok(nv023, 'NV023 Đỗ Hải Anh must not be dropped');
  assert.equal(nv023.rescuedAboveHeader, true);
  assert.equal(nv023.sheetRowNumber, 3);
  assert.equal(nv023.needsEmailSupplement, true);
  assert.equal(nv023.autoCreateAccount, false);
  assert.equal(nv023.branchCode, 'VPHN');

  // NV001 & NV002: TRỤ SỞ -> HQ
  const nv001 = byKey.get('NV001');
  assert.equal(nv001.branchCode, 'HQ');
  assert.equal(nv001.branchLabel, 'Trụ sở');
  assert.equal(nv001.title, 'Founder & DOS');
  assert.equal(nv001.layoutRole, 'founder');
  assert.equal(nv001.dataScope, 'all');
  assert.equal(nv001.extraFlags.canManageSupplierCreditOffset, true);

  const nv002 = byKey.get('NV002');
  assert.equal(nv002.branchCode, 'HQ');
  assert.equal(nv002.branchLabel, 'Trụ sở');
  assert.equal(nv002.title, 'CEO');
  assert.equal(nv002.effectivePermissions.canUseAiGmail, false, 'NV002 explicit AZ=FALSE must stay FALSE');

  // Fix EMPTY_EMAIL for NV005 / NV006 / NV014 / NV015 / NV022 (reading W / X / AC / AD)
  assert.equal(byKey.get('NV005').email, 'dieuhanh.timestravel@gmail.com');
  assert.equal(byKey.get('NV006').email, 'timestravelvietnam@gmail.com');
  assert.equal(byKey.get('NV014').email, 'sales12@timestravel.vn');
  assert.equal(byKey.get('NV015').email, 'hanhan.personal.login@gmail.com');
  assert.equal(byKey.get('NV015').verifiedWorkEmail, '', 'Personal login Gmail of NV015 must NOT become verifiedWorkEmail');
  assert.equal(byKey.get('NV022').email, 'sales1timestravelhn@gmail.com');

  // 3-layer separation: NV006 has group O=TRUE but BL unset -> canManagePaymentUnc MUST stay FALSE (0 auto-enable child flags)
  assert.equal(byKey.get('NV006').extraFlags.canManageVatInvoice, true);
  assert.equal(byKey.get('NV006').extraFlags.canManagePaymentUnc, false, 'Group checkbox must NEVER auto-enable child detail flag BL');

  // NV024 Thu Hiền vs HIST:NV024:29 Bích Mai isolated 100%
  const nv024 = byKey.get('NV024');
  const histNv024 = byKey.get('HIST:NV024:29');
  assert.ok(nv024 && histNv024);
  assert.equal(nv024.fullName, 'Nguyễn Thị Thu Hiền');
  assert.equal(nv024.readOnlyHistory, false);
  assert.equal(nv024.webStaffUid, 'staff_uid_nv024_active');
  assert.equal(nv024.verifiedWorkEmail, '', 'NV024 loginEmail must NOT become verifiedWorkEmail');
  assert.equal(histNv024.fullName, 'Lê Thị Bích Mai');
  assert.equal(histNv024.readOnlyHistory, true);
  assert.equal(histNv024.webStaffUid, 'uid_hist_nv024_row29');

  // Classify non-NV023 rows: 0 EMPTY_EMAIL for NV005/006/014/015/022!
  const classified = staffMod.classifyStaffImportRows(parsed.rows, [], { strictRequireStaffId: true });
  const emptyErrIds = classified.errorRows.filter((e) => e.reasonCode === 'EMPTY_EMAIL').map((e) => e.staffId);
  for (const sid of ['NV005', 'NV006', 'NV014', 'NV015', 'NV022']) {
    assert.equal(emptyErrIds.includes(sid), false, `${sid} must NOT fail with EMPTY_EMAIL`);
  }

  // Semantic stop is NOT hardcoded at row 35: a real staff row at Row 36 BEFORE technical table at Row 38 still parses!
  const extendedValues = [
    ['Title'], ['Note'], [], build66ColHeaders(),
    ...Array.from({ length: 31 }, (_, i) => make66Row({
      staffId: `NV${String(101 + i).padStart(3, '0')}`,
      fullName: `Nhân sự Hàng ${5 + i}`,
      title: 'Sales Executive',
      branch: 'VP HÀ NỘI',
      status: 'ĐANG LÀM',
      klvEmail: `nv${101 + i}@timestravel.vn`
    })),
    // Row 36 (1-indexed): new hire beyond Row 35
    make66Row({
      staffId: 'NV036',
      fullName: 'Nhân sự Tuyển Mới Hàng 36',
      title: 'Sales Executive',
      branch: 'VP ĐÀ NẴNG',
      status: 'ĐANG LÀM',
      klvEmail: 'nv036@timestravel.vn'
    }),
    [],
    ['BẢNG QUY ƯỚC KỸ THUẬT'] // Row 38
  ];
  const extParsed = staffMod.parsePhanQuyen66SheetValues(extendedValues);
  assert.equal(extParsed.rows.some((r) => r.staffId === 'NV036'), true, 'Semantic stop must allow real staff added past Row 35');
  assert.equal(extParsed.semanticStoppedAtRow, 38);
});

test('v6.11.11 [TC02] Parallel 2-tab Directory Sync (PHÂN QUYỀN + THÔNG TIN): 0 portal_admins writes, staff_identity_fast_map <8KB, 0 loginEmail leak, 0 Sales·Phú Thọ & Zero-Wipe', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const pqValues = buildRealistic66SheetValues();
  const ttValues = [
    ['STT', 'HỌ VÀ TÊN', 'CHỨC VỤ', 'SĐT', 'CMT', 'EMAIL CÔNG TY', 'GMAIL', 'TRẠNG THÁI'],
    ['TRỤ SỞ'],
    ['1', 'Mai Khánh Linh', 'Sai Chức Vụ Ở Tab Thông Tin', '0969024222', '001122334455', 'founder@timestravel.vn', 'private.founder@gmail.com', 'ĐANG LÀM'],
    ['2', 'Phạm Quang Huy', 'Sai Chức Vụ', '0342333999', '', 'ceo@timestravel.vn', '', 'ĐANG LÀM'],
    ['5', 'Nguyễn Thị Lan Anh', 'Accountant', '0964909379', '', '', 'dieuhanh.timestravel@gmail.com', 'ĐANG LÀM'],
    ['6', 'Đỗ Thị Bích Thơm', 'Accountant', '0373120836', '', '', 'timestravelvietnam@gmail.com', 'ĐANG LÀM'],
    ['7', 'Nguyễn Thị Phương Linh', 'AGM', '0988111222', '', 'ados@timestravel.vn', '', 'ĐANG LÀM'],
    ['VP ĐÀ NẴNG'],
    ['14', 'Nguyễn Thị Lệ Trinh', 'Sales', '0912162048', '', 'sales12@timestravel.vn', '', 'ĐANG LÀM'],
    ['15', 'Huỳnh Thị Hà Nhân', 'Sales thử việc', '0707366570', '', '', 'hanhan.unverified@gmail.com', 'ĐANG LÀM'],
    ['VP HÀ NỘI'],
    ['22', 'Nguyễn Ngọc Linh', 'Sales', '0985315946', '', '', 'sales1timestravelhn@gmail.com', 'ĐANG LÀM'],
    ['23', 'Đỗ Hải Anh', 'Sales thử việc', '947438418', '', '', 'haianh.unverified@gmail.com', 'ĐANG LÀM'],
    ['24', 'Nguyễn Thị Thu Hiền', 'Sales thử việc', '339322453', '', '', 'thuhien.unverified@gmail.com', 'ĐANG LÀM'],
    ['31', 'Trần Văn Trống Chức Vụ', '', '0909888777', '', '', 'nv031.unverified@gmail.com', 'ĐANG LÀM']
  ];

  const plat = makeMockPlatform(edgeAuth, pubJwk, {
    sheetTabs: [
      { properties: { title: 'PHÂN QUYỀN', sheetId: 2026122219 } },
      { properties: { title: 'THÔNG TIN', sheetId: 0 } }
    ],
    batchValueRanges: [
      { range: "'PHÂN QUYỀN'!A1:BN80", values: pqValues },
      { range: "'THÔNG TIN'!A1:N250", values: ttValues }
    ]
  });

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v61111-dir-secret'
  };

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', phanQuyenLiveSyncApproved: false });
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', { email: 'dieuhanh.timestravel@gmail.com', staffRole: 'agm', immutableCheck: 'KEEP' });
  plat.setDoc('ops_staff_profiles/HIST:NV024:29', {
    staffId: 'HIST:NV024:29',
    stableKey: 'HIST:NV024:29',
    fullName: 'Lê Thị Bích Mai',
    branchCode: 'VPĐN',
    status: 'departed',
    readOnlyHistory: true
  });
  plat.setDoc('portal_private/directory', { json: JSON.stringify({ companyName: 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM', staff: [] }) });

  const adminJwt = await mintJwt(edgeAuth, pem, kid);
  const res = await staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync_public_directory_from_sheets' })
    }),
    env,
    fetcher: plat.fetcher
  });

  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.parallelBatchUsed, true, 'Must read PHÂN QUYỀN + THÔNG TIN in parallel via values:batchGet');
  assert.equal(json.portalAdminsUntouched, true);
  assert.equal(json.updatedAdmins, 0);
  assert.equal(json.fastMapUpdated, true);
  assert.equal(json.rescuedRowsCount, 1);

  // STRICT CHECK: ZERO PATCH/COMMIT writes to portal_admins!
  assert.equal(
    plat.calls.some((c) => c.method === 'PATCH' && c.url.includes('portal_admins')),
    false,
    'Directory sync MUST NEVER write to portal_admins'
  );
  assert.equal(plat.getDoc('portal_admins/dieuhanh.timestravel@gmail.com').immutableCheck, 'KEEP');

  // Verify ops_system_config/staff_identity_fast_map (< 8 KB) covers NV001/NV002/NV005/NV006/NV007
  const fastMap = plat.getDoc('ops_system_config/staff_identity_fast_map');
  assert.ok(fastMap && fastMap.byEmail);
  const fastMapBytes = new TextEncoder().encode(JSON.stringify(fastMap)).length;
  assert.ok(fastMapBytes < 8192, `staff_identity_fast_map must be < 8KB, got ${fastMapBytes}B`);
  assert.equal(fastMap.byEmail['founder@timestravel.vn']?.staffId, 'NV001');
  assert.equal(fastMap.byEmail['founder@timestravel.vn']?.branchCode, 'HQ');
  assert.equal(fastMap.byEmail['ceo@timestravel.vn']?.staffId, 'NV002');
  assert.equal(fastMap.byEmail['dieuhanh.timestravel@gmail.com']?.staffId, 'NV005');
  assert.equal(fastMap.byEmail['timestravelvietnam@gmail.com']?.staffId, 'NV006');
  assert.equal(fastMap.byEmail['ados@timestravel.vn']?.staffId, 'NV007');

  // Verify published portal_private/directory
  const pubDir = JSON.parse(plat.getDoc('portal_private/directory').json);
  const byName = new Map(pubDir.staff.map((s) => [s.name, s]));

  // 1:1 Col C Title + Col V Office from PHÂN QUYỀN (ignoring dirty title in THÔNG TIN), Phone & verified work Email from THÔNG TIN
  assert.equal(byName.get('Mai Khánh Linh').role, 'Founder & DOS');
  assert.equal(byName.get('Mai Khánh Linh').branch, 'Trụ sở');
  assert.equal(byName.get('Mai Khánh Linh').branchCode, 'HQ');
  assert.equal(byName.get('Mai Khánh Linh').phone, '0969.024.222');
  assert.equal(byName.get('Mai Khánh Linh').email, 'founder@timestravel.vn');

  assert.equal(byName.get('Phạm Quang Huy').role, 'CEO');
  assert.equal(byName.get('Phạm Quang Huy').branch, 'Trụ sở');
  assert.equal(byName.get('Phạm Quang Huy').branchCode, 'HQ');
  assert.equal(byName.get('Phạm Quang Huy').email, 'ceo@timestravel.vn');

  assert.equal(byName.get('Nguyễn Thị Lan Anh').role, 'Kế toán tổng hợp');
  assert.equal(byName.get('Nguyễn Thị Lan Anh').branch, 'Trụ sở');
  assert.equal(byName.get('Nguyễn Thị Lan Anh').email, 'dieuhanh.timestravel@gmail.com');

  // NV023 rescued Row 3 visible with verified phone & 0 leaked email
  assert.ok(byName.has('Đỗ Hải Anh'));
  assert.equal(byName.get('Đỗ Hải Anh').phoneRaw, '0947438418');
  assert.equal(byName.get('Đỗ Hải Anh').email, '');

  // NV015 & NV024 (v6.11.31): Any valid email entered on PHÂN QUYỀN / THÔNG TIN is displayed automatically (no hardcoded Gmail whitelist!)
  assert.ok(byName.get('Huỳnh Thị Hà Nhân').email);
  assert.equal(byName.get('Nguyễn Thị Thu Hiền').email, '');
  assert.equal(byName.has('Lê Thị Bích Mai'), false, 'HIST:NV024:29 departed staff must be excluded');

  // Empty title NV031: NEVER falls back to 'Sales · Phú Thọ'
  const nv031 = byName.get('Trần Văn Trống Chức Vụ');
  assert.ok(nv031);
  assert.equal(nv031.role, 'Nhân sự');
  assert.doesNotMatch(nv031.role, /Sales\s*·\s*Phú Thọ/i);
  assert.ok(nv031.email);

  // Zero-Wipe guard: empty sheet preserves existing portal_private/directory
  const emptyPlat = makeMockPlatform(edgeAuth, pubJwk, {
    sheetTabs: [
      { properties: { title: 'PHÂN QUYỀN', sheetId: 2026122219 } },
      { properties: { title: 'THÔNG TIN', sheetId: 0 } }
    ],
    batchValueRanges: [
      { range: "'PHÂN QUYỀN'!A1:BN80", values: [] },
      { range: "'THÔNG TIN'!A1:N250", values: [] }
    ]
  });
  emptyPlat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  emptyPlat.setDoc('portal_private/directory', { json: JSON.stringify({ staff: [{ name: 'Preserved Good Data' }] }) });
  const zwRes = await (await staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync_public_directory_from_sheets' })
    }),
    env,
    fetcher: emptyPlat.fetcher
  })).json();
  assert.equal(zwRes.ok, false);
  assert.equal(zwRes.error, 'ZERO_WIPE_EMPTY_STAFF_SHEET');
  assert.equal(JSON.parse(emptyPlat.getDoc('portal_private/directory').json).staff[0].name, 'Preserved Good Data');
});

test('v6.11.11 [TC03] API preview_phan_quyen_66 & Fail-Closed HTTP 403 RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL on apply_phan_quyen_live', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const staffMod = await importEsm('functions', 'api', 'ops-staff.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v61111-lock-secret'
  };
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', phanQuyenLiveSyncApproved: false });

  const adminJwt = await mintJwt(edgeAuth, pem, kid);
  const postStaff = (payload) => staffMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }),
    env,
    fetcher: plat.fetcher
  });

  // 1. preview_phan_quyen_66 returns 66-col mapping + Row 3 rescue + semantic stop + liveSyncLocked=true
  const prevRes = await postStaff({
    action: 'preview_phan_quyen_66',
    values: buildRealistic66SheetValues()
  });
  assert.equal(prevRes.status, 200);
  const prevJson = await prevRes.json();
  assert.equal(prevJson.ok, true);
  assert.equal(prevJson.range, 'A:BN');
  assert.equal(prevJson.columnCount, 66);
  assert.equal(prevJson.schemaVersion, 'phan_quyen_66col_a_bn');
  assert.equal(prevJson.headerRowNumber, 4);
  assert.equal(prevJson.liveSyncLocked, true);
  assert.equal(prevJson.liveSyncLockCode, 'RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL');
  assert.equal(prevJson.explainTabGid, '2026122729');
  assert.equal(prevJson.columns.length, 66);
  assert.equal(prevJson.rescuedRows.length, 1);
  assert.equal(prevJson.rescuedRows[0].staffId, 'NV023');
  assert.equal(prevJson.rescuedRows[0].needsEmailSupplement, true);
  assert.equal(prevJson.rescuedRows[0].autoCreateAccount, false);
  assert.ok(prevJson.semanticStoppedAtRow >= 17);

  // 2. apply_phan_quyen_live MUST fail closed with HTTP 403 RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL
  // even when caller passes founderExplainTabApproved: true!
  const lockRes = await postStaff({
    action: 'apply_phan_quyen_live',
    founderExplainTabApproved: true
  });
  assert.equal(lockRes.status, 403);
  const lockJson = await lockRes.json();
  assert.equal(lockJson.ok, false);
  assert.equal(lockJson.error, 'RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL');
  assert.equal(lockJson.explainTabGid, '2026122729');
  assert.equal(lockJson.portalAdminsUntouched, true);
  assert.equal(plat.calls.some((c) => c.method === 'PATCH' && c.url.includes('portal_admins')), false);
});

test('v6.11.11 [TC04] UI DirectoryComponent.js & assets/prompt4.js: Role·Trụ sở, visible SĐT + verified Email text, 0 Sales·Phú Thọ, 0 loginEmail leak & Zero-KB Ops Isolation', async () => {
  const { renderSharedDirectoryList, formatDirectoryRoleOfficeLabel } = await importEsm('src', 'utils', 'DirectoryComponent.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub' });
  const doc = win.document;

  try {
    assert.equal(formatDirectoryRoleOfficeLabel({ roleDisplay: 'Founder & DOS', branchShort: 'Trụ sở' }), 'Founder & DOS · Trụ sở');
    assert.equal(formatDirectoryRoleOfficeLabel({ roleDisplay: 'CEO', branchShort: 'Trụ sở' }), 'CEO · Trụ sở');
    assert.equal(formatDirectoryRoleOfficeLabel({ roleDisplay: 'Kế toán tổng hợp', branchShort: 'Trụ sở' }), 'Kế toán tổng hợp · Trụ sở');
    assert.equal(formatDirectoryRoleOfficeLabel({ roleDisplay: '', branchShort: 'Phú Thọ' }), 'Nhân sự · Phú Thọ');

    const host = doc.createElement('div');
    doc.body.appendChild(host);
    renderSharedDirectoryList({
      container: host,
      doc,
      staffList: [
        { staffId: 'NV001', name: 'Mai Khánh Linh', role: 'Founder & DOS', branch: 'Trụ sở', branchCode: 'HQ', phone: '0969.024.222', email: 'founder@timestravel.vn', fromPhanQuyen: true },
        { staffId: 'NV002', name: 'Phạm Quang Huy', role: 'CEO', branch: 'Trụ sở', branchCode: 'HQ', phone: '0342.333.999', email: 'ceo@timestravel.vn', fromPhanQuyen: true },
        { staffId: 'NV005', name: 'Nguyễn Thị Lan Anh', role: 'Kế toán tổng hợp', branch: 'Trụ sở', branchCode: 'HQ', phone: '0964.909.379', email: 'dieuhanh.timestravel@gmail.com', fromPhanQuyen: true },
        { staffId: 'NV023', name: 'Đỗ Hải Anh', role: 'Sales thử việc', branch: 'VP Hà Nội', branchCode: 'VPHN', phone: '947438418', email: '', loginEmail: 'haianh.login@gmail.com', fromPhanQuyen: true },
        { staffId: 'NV031', name: 'Trần Văn Trống Chức Vụ', role: '', branch: 'VP Phú Thọ', branchCode: 'VPPT', phone: '0909.888.777', email: 'private.unverified@gmail.com', loginEmail: 'private.unverified@gmail.com', fromPhanQuyen: true }
      ]
    });

    const founderRow = host.querySelector('[data-dir-name="Mai Khánh Linh"]');
    assert.equal(founderRow.querySelector('.tt-dir-role').textContent.trim(), 'Founder & DOS · Trụ sở');
    assert.match(founderRow.querySelector('[data-dir-phone-text]').textContent, /SĐT:\s*0969\.024\.222/);
    assert.match(founderRow.querySelector('[data-dir-email-text]').textContent, /Email:\s*founder@timestravel\.vn/);

    const ceoRow = host.querySelector('[data-dir-name="Phạm Quang Huy"]');
    assert.equal(ceoRow.querySelector('.tt-dir-role').textContent.trim(), 'CEO · Trụ sở');
    assert.match(ceoRow.querySelector('[data-dir-email-text]').textContent, /Email:\s*ceo@timestravel\.vn/);

    const lanAnhRow = host.querySelector('[data-dir-name="Nguyễn Thị Lan Anh"]');
    assert.equal(lanAnhRow.querySelector('.tt-dir-role').textContent.trim(), 'Kế toán tổng hợp · Trụ sở');
    assert.match(lanAnhRow.querySelector('[data-dir-email-text]').textContent, /Email:\s*dieuhanh\.timestravel@gmail\.com/);

    // NV023: no verified email -> Email text & pill hidden, loginEmail NOT leaked
    const haiAnhRow = host.querySelector('[data-dir-name="Đỗ Hải Anh"]');
    assert.equal(haiAnhRow.querySelector('[data-dir-email-text]'), null);
    assert.equal(haiAnhRow.querySelector('[data-dir-action="email"]'), null);
    assert.doesNotMatch(haiAnhRow.textContent, /haianh\.login@gmail\.com/);

    // NV031 empty role at VPPT: NEVER 'Sales · Phú Thọ', NEVER leaks unverified Gmail
    const emptyRoleRow = host.querySelector('[data-dir-name="Trần Văn Trống Chức Vụ"]');
    assert.equal(emptyRoleRow.querySelector('.tt-dir-role').textContent.trim(), 'Nhân sự · Phú Thọ');
    assert.doesNotMatch(emptyRoleRow.textContent, /Sales\s*·\s*Phú Thọ/i);
    assert.equal(emptyRoleRow.querySelector('[data-dir-email-text]'), null);
    assert.doesNotMatch(emptyRoleRow.textContent, /private\.unverified@gmail\.com/);
  } finally {
    await win.happyDOM.close();
  }

  // Verify assets/prompt4.js Xem liên hệ khác wiring + strict Zero-KB Ops Isolation
  const p4Src = readRepo('assets/prompt4.js');
  assert.match(p4Src, /data-qd-contact-detail/);
  assert.match(p4Src, /isVerifiedBusinessContactEmail/);
  assert.match(p4Src, /SĐT:\s*\$\{phoneDisplay\}/);
  assert.match(p4Src, /Email:\s*\$\{verifiedEmail\}/);
  assert.equal(/import\s+[^;]*OpsClient\.js/.test(p4Src), false, 'Zero-KB CTV Isolation: prompt4.js must NOT static-import OpsClient.js');
  assert.equal(/import\s+[^;]*src\/views\/ops\//.test(p4Src), false, 'Zero-KB CTV Isolation: prompt4.js must NOT static-import src/views/ops/*');
});

test('v6.11.11 [TC05] UI OpsStaffView.js: Preview 66 cols PHÂN QUYỀN (A:BN), Sync Public Directory button & Live RBAC lock banner (gid=2026122729)', async () => {
  const viewMod = await importEsm('src', 'views', 'ops', 'OpsStaffView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;

  const called = [];
  const toasts = [];
  try {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const unmount = await viewMod.mountOpsStaffView(host, {
      doc,
      rootEl: host,
      actor: { email: 'book.timestravel@gmail.com', isSuperAdmin: true, canViewStaff: true },
      bootstrap: { config: { activeDataEnv: 'live' } },
      client: {
        listStaffProfiles: async () => ({
          ok: true,
          canSyncStaff: true,
          items: [
            { staffId: 'NV001', fullName: 'Mai Khánh Linh', role: 'founder', branchCode: 'HQ', email: 'founder@timestravel.vn', status: 'active', loginLocked: false }
          ]
        }),
        previewPhanQuyen66: async () => {
          called.push('preview_phan_quyen_66');
          return {
            ok: true,
            range: 'A:BN',
            columnCount: 66,
            headerRowNumber: 4,
            semanticStoppedAtRow: 35,
            liveSyncLocked: true,
            explainTabGid: '2026122729',
            rescuedRows: [{ rowNumber: 3, staffId: 'NV023', fullName: 'Đỗ Hải Anh', needsEmailSupplement: true, autoCreateAccount: false }],
            columns: [
              { col: 'C', detectedHeader: 'CHỨC VỤ', key: 'title', layer: 'profile' },
              { col: 'Y', detectedHeader: 'VAI TRÒ KLV', key: 'layoutRole', layer: 'layout' },
              { col: 'Z', detectedHeader: 'PHẠM VI ĐƠN', key: 'orderScope', layer: 'scope' },
              { col: 'BN', detectedHeader: 'Cấn trừ NCC', key: 'canManageSupplierCreditOffset', layer: 'detail' }
            ],
            summary: { total: 2, verifiedActive: 1, needsEmailSupplementCount: 1, historicalKeyCount: 0 },
            rows: [
              {
                rowNumber: 3,
                rescuedAboveHeader: true,
                staffId: 'NV023',
                stableKey: 'NV023',
                fullName: 'Đỗ Hải Anh',
                title: 'Sales thử việc',
                branchCode: 'VPHN',
                branchLabel: 'VP Hà Nội',
                status: 'ĐANG LÀM',
                needsEmailSupplement: true,
                layoutRole: 'sales',
                dataScope: 'own',
                grantedCount: 0,
                totalFlagsCount: 23,
                grantedKeys: []
              },
              {
                rowNumber: 5,
                staffId: 'NV001',
                stableKey: 'NV001',
                fullName: 'Mai Khánh Linh',
                title: 'Founder & DOS',
                branchCode: 'HQ',
                branchLabel: 'Trụ sở',
                status: 'ĐANG LÀM',
                klvEmail: 'founder@timestravel.vn',
                companyEmail: 'founder@timestravel.vn',
                layoutRole: 'founder',
                dataScope: 'all',
                grantedCount: 23,
                totalFlagsCount: 23,
                grantedKeys: ['canManageVatInvoice', 'canManageSupplierCreditOffset']
              }
            ]
          };
        },
        syncDirectoryFromSheets: async () => {
          called.push('sync_public_directory_from_sheets');
          return {
            ok: true,
            activePublicStaffCount: 23,
            hiddenInactiveCount: 5,
            portalAdminsUntouched: true
          };
        },
        applyPhanQuyenLive: async () => {
          called.push('apply_phan_quyen_live');
          throw Object.assign(new Error('RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL'), { status: 403 });
        }
      },
      onToast: (msg, kind) => toasts.push({ msg, kind })
    });

    // 1. Live RBAC lock banner visible on page
    const lockBanner = host.querySelector('[data-ops-staff-rbac-lock-banner="true"]');
    assert.ok(lockBanner, 'Live RBAC safety lock banner must be visible');
    assert.match(lockBanner.textContent, /gid=2026122729/);
    assert.match(lockBanner.textContent, /RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL/);

    // 2. Click Preview 66 cols PHÂN QUYỀN (A:BN)
    const pq66Btn = host.querySelector('[data-ops-staff-preview-pq66="true"]');
    assert.ok(pq66Btn);
    pq66Btn.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(called.includes('preview_phan_quyen_66'), true);
    assert.ok(host.querySelector('[data-ops-pq66-columns-table="true"]'));
    const staffTbl = host.querySelector('[data-ops-pq66-staff-table="true"]');
    assert.ok(staffTbl);
    assert.match(staffTbl.textContent, /NV023/);
    assert.match(staffTbl.textContent, /Cần bổ sung email/);
    assert.match(staffTbl.textContent, /Founder & DOS/);
    assert.ok(host.querySelector('[data-ops-pq66-rescued="true"]'));

    // Click locked Apply Live RBAC button -> catches 403 and warns user
    const applyLockedBtn = host.querySelector('[data-ops-pq66-apply-live="true"]');
    assert.ok(applyLockedBtn);
    applyLockedBtn.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(called.includes('apply_phan_quyen_live'), true);
    assert.equal(toasts.some((t) => /RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL/.test(t.msg)), true);

    // 3. Click Sync Public Directory button
    const syncDirBtn = host.querySelector('[data-ops-staff-sync-directory="true"]');
    assert.ok(syncDirBtn);
    syncDirBtn.click();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(called.includes('sync_public_directory_from_sheets'), true);
    assert.equal(toasts.some((t) => /0 chạm portal_admins/.test(t.msg)), true);

    unmount();
  } finally {
    await win.happyDOM.close();
  }
});

test('v6.11.11 [TC06] Hygiene Guard: Zero Unicode Emoji, Zero External CDN, Zero legacy github.io across all 6 w1-staff-dir owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const strictOpsEmojiRx = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRx = /https?:\/\/(cdn\.|fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com)/i;

  const owned = [
    'functions/api/ops-staff.js',
    'src/utils/DirectoryComponent.js',
    'assets/prompt4.js',
    'src/views/ops/OpsStaffView.js',
    'tests/v61111_t29_m07_m04_staff_directory.test.cjs',
    'tests/v6118_directory_ui.test.cjs'
  ];

  for (const rel of owned) {
    const src = readRepo(rel);
    const rx = rel === 'assets/prompt4.js' ? emojiRx : strictOpsEmojiRx;
    assert.equal(rx.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRx.test(src), false, `Zero-CDN violation in ${rel}`);
    if (!rel.startsWith('tests/')) {
      assert.equal(/github\.io/i.test(src), false, `Legacy github.io domain violation in ${rel}`);
    }
  }
});
