'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { repoFileUrl: __pUrl } = require('./_portable.cjs');

function makeRsaPair(kid = 'kid-v61113-rbac-crm') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}
const RSA = makeRsaPair();

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
  const nowSec = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat: nowSec - 10,
      exp: nowSec + 3600
    },
    RSA.pem,
    { kid: RSA.kid }
  );
}

function createMockPlatform(edgeAuth) {
  const docs = new Map();
  let txSeq = 1;
  const activeTx = new Map();
  const docPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  function setDoc(rel, dataObj) {
    const prev = docs.get(rel);
    const ver = (prev ? prev.version : 0) + 1;
    docs.set(rel, {
      data: structuredClone(dataObj),
      version: ver,
      updateTime: new Date(1_800_000_000_000 + ver * 1000).toISOString()
    });
  }
  function getDoc(rel) {
    const rec = docs.get(rel);
    return rec ? structuredClone(rec.data) : null;
  }
  function listDocsByPrefix(prefix) {
    const out = [];
    for (const [k, rec] of docs.entries()) {
      if (k.startsWith(prefix)) out.push({ path: k, id: k.slice(prefix.length), data: structuredClone(rec.data) });
    }
    return out;
  }
  function toPayload(rel, rec) {
    const fields = {};
    for (const [k, v] of Object.entries(rec.data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docPrefix}${rel}`, fields, updateTime: rec.updateTime };
  }
  function extractDocPath(urlStr) {
    const marker = '/databases/(default)/documents/';
    const idx = urlStr.indexOf(marker);
    if (idx < 0) return '';
    return decodeURIComponent(urlStr.slice(idx + marker.length).split('?')[0]);
  }
  function matchFilter(recData, ff) {
    if (!ff?.field?.fieldPath) return true;
    const fp = ff.field.fieldPath;
    const actual = recData?.[fp];
    const op = String(ff.op || 'EQUAL').toUpperCase();
    if (op === 'IN') {
      const vals = (ff.value?.arrayValue?.values || []).map((v) => String(edgeAuth.parseFirestoreValue(v) ?? ''));
      return vals.includes(String(actual ?? ''));
    }
    const exp = edgeAuth.parseFirestoreValue(ff.value);
    return String(actual ?? '') === String(exp ?? '');
  }

  async function fetcher(urlInput, init = {}) {
    const urlStr = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (urlStr.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-v61113', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [RSA.pubJwk] }), { status: 200 });
    }
    if (urlStr.endsWith(':beginTransaction')) {
      const txId = `tx_${txSeq++}`;
      activeTx.set(txId, true);
      return new Response(JSON.stringify({ transaction: txId }), { status: 200 });
    }
    if (urlStr.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const names = Array.isArray(body.documents) ? body.documents : [];
      const out = names.map((fullName) => {
        const rel = fullName.startsWith(docPrefix) ? fullName.slice(docPrefix.length) : fullName;
        const rec = docs.get(rel);
        return rec ? { found: toPayload(rel, rec) } : { missing: fullName };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (urlStr.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update) {
          const rel = w.update.name.slice(docPrefix.length);
          const parsed = {};
          for (const [k, v] of Object.entries(w.update.fields || {})) {
            parsed[k] = edgeAuth.parseFirestoreValue(v);
          }
          setDoc(rel, parsed);
        } else if (w.delete) {
          const rel = w.delete.slice(docPrefix.length);
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: new Date().toISOString() })) }), { status: 200 });
    }
    if (urlStr.endsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const colId = sq.from?.[0]?.collectionId || '';
      const where = sq.where || null;
      const limit = Number(sq.limit) || 2000;
      const prefix = `${colId}/`;
      const out = [];
      for (const [rel, rec] of docs.entries()) {
        if (!rel.startsWith(prefix)) continue;
        let ok = true;
        if (where?.fieldFilter) ok = matchFilter(rec.data, where.fieldFilter);
        else if (where?.compositeFilter?.filters) {
          ok = where.compositeFilter.filters.every((f) => matchFilter(rec.data, f.fieldFilter));
        }
        if (ok) out.push({ document: toPayload(rel, rec) });
        if (out.length >= limit) break;
      }
      return new Response(JSON.stringify(out.length ? out : [{ readTime: new Date().toISOString() }]), { status: 200 });
    }
    if (urlStr.includes('/databases/(default)/documents/')) {
      const rel = extractDocPath(urlStr);
      if (method === 'GET') {
        if (!rel.includes('/')) {
          const prefix = `${rel}/`;
          const documents = [];
          for (const [k, rec] of docs.entries()) {
            if (k.startsWith(prefix)) documents.push(toPayload(k, rec));
          }
          return new Response(JSON.stringify({ documents }), { status: 200 });
        }
        const rec = docs.get(rel);
        if (!rec) return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, rec)), { status: 200 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const prev = docs.get(rel)?.data || {};
        const next = { ...prev };
        for (const [k, v] of Object.entries(body.fields || {})) {
          next[k] = edgeAuth.parseFirestoreValue(v);
        }
        setDoc(rel, next);
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNMOCKED_URL', url: urlStr }), { status: 404 });
  }

  return { setDoc, getDoc, listDocsByPrefix, fetcher };
}

function build75HeaderRow() {
  return [
    'PHÒNG BAN', 'NHÂN VIÊN / MÃ NV', 'CHỨC VỤ', 'EMAIL ĐĂNG NHẬP', 'TRẠNG THÁI',
    'ĐĂNG NHẬP', 'Tạo / sửa booking', 'Gửi email NCC', 'Báo cáo', 'Nội dung / Tour',
    'Giá / Ưu đãi', 'Quỹ / Commit', 'CTV / CSKH', 'Thu & Đối soát', 'Chi',
    'Khóa / Mở đơn', 'Duyệt hoa hồng', 'AI / Gmail', 'CHỐT QUYỀN', 'MÃ NV',
    'HỌ TÊN', 'VĂN PHÒNG', 'EMAIL KLV', 'EMAIL CTV', 'VAI TRÒ KLV',
    'PHẠM VI ĐƠN', 'VAI TRÒ CTV', 'MÃ GIỚI THIỆU', 'EMAIL CÔNG TY', 'EMAIL HỖ TRỢ',
    'LINK FILE SALES', 'MỐC BÀN GIAO', 'GHI CHÚ', 'CĂN CỨ / TÌNH TRẠNG', 'LỖI CẦN ĐỐI SOÁT',
    'ĐỒNG BỘ WEB LÚC', 'KHÓA HỒ SƠ',
    'Tạo / sửa đơn', 'Gửi NCC', 'Lập phiếu thu', 'Lập phiếu chi', 'Đối soát',
    'Khóa / mở đơn', 'Duyệt hoa hồng', 'Xuất báo cáo', 'Giao diện / ảnh', 'Khuyến mãi / Stop Sales',
    'Quỹ phòng / Landtour', 'Viết / sửa tour', 'Sửa giá / ánh xạ', 'Duyệt CTV / phân Sales', 'AI & Gmail',
    'Nhận đơn / CSKH', 'Lịch trực', 'CTV / Voucher / Báo cáo', 'Danh mục Commit / Voucher',
    'VAI TRÒ CŨ', 'TẠO BOOKING CŨ', 'TOURKIT CŨ', 'UNC KHÁCH CŨ', 'UNC NCC CŨ', 'EMAIL V6 CŨ',
    'VAT / Hóa đơn', 'Thanh toán / UNC', 'Quản lý Voucher NCC', 'Cấn trừ NCC',
    'CRM cá nhân (xem/sửa)', 'CRM toàn công ty (chỉ xem)', 'Quản lý quỹ tiền NCC & cọc Commit',
    'Tạo / sửa NCC', 'Quản lý lịch trực', 'Duyệt chi', 'Quản trị ưu đãi CTV',
    'Khóa / mở điểm CTV', 'CRM toàn công ty (quản lý hồ sơ gốc)'
  ];
}

function make75Row(overrides = {}) {
  const row = new Array(75).fill('FALSE');
  for (let i = 0; i <= 4; i++) row[i] = '';
  for (let i = 19; i <= 36; i++) row[i] = '';
  for (let i = 56; i <= 61; i++) row[i] = '';
  const colToIdx = {};
  for (let i = 0; i < 75; i++) {
    let s = '';
    let n = i + 1;
    while (n > 0) {
      const m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    colToIdx[s] = i;
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (colToIdx[k] !== undefined) row[colToIdx[k]] = v;
  }
  return row;
}

test('v6.11.13 [QA01..QA10 + IT-01] 75-column A:BW dynamic header parser, 1:1 checkbox RBAC, parent/child guards, TẠM NGHỈ vs ĐÃ NGHỈ & IT boundary', async () => {
  const opsSchema = await import(__pUrl('functions/_lib/opsSchema.js'));
  const opsStaff = await import(__pUrl('functions/api/ops-staff.js'));

  assert.equal(opsSchema.PHAN_QUYEN_75_COL_COUNT, 78);
  assert.equal(opsSchema.PHAN_QUYEN_75_RANGE, 'A:BZ');
  assert.equal(opsSchema.PHAN_QUYEN_75_COLUMNS.length, 78);
  assert.equal(opsSchema.PHAN_QUYEN_75_COLUMNS[75]?.col, 'BX');
  assert.equal(opsSchema.PHAN_QUYEN_75_COLUMNS[75]?.key, 'canRequestVatInvoice');
  assert.equal(opsSchema.PHAN_QUYEN_75_COLUMNS[76]?.col, 'BY');
  assert.equal(opsSchema.PHAN_QUYEN_75_COLUMNS[76]?.key, 'canCreateDisbursementProposal');
  assert.equal(opsSchema.PHAN_QUYEN_75_COLUMNS[77]?.col, 'BZ');
  assert.equal(opsSchema.PHAN_QUYEN_75_COLUMNS[77]?.key, 'canClassifyCashflow');
  assert.equal(opsSchema.PHAN_QUYEN_LIVE_SYNC_DEFAULT_LOCKED, true);

  // Build synthetic 75-column sheet matching Row 3 (NV023), Row 4 (Header), Rows 5..14 (all roles), Row 35+ (Tech Table)
  const sheetValues = [
    ['PHÂN QUYỀN NHÂN SỰ · MỖI NGƯỜI MỘT DÒNG'],
    ['Ghi chú'],
    make75Row({
      A: 'Chờ xác minh', B: 'Đỗ Hải Anh\nNV023 · HÀ NỘI', C: 'Sales', E: 'ĐANG LÀM',
      T: 'NV023', U: 'Đỗ Hải Anh', V: 'HÀ NỘI', W: '', AK: 'NV023',
      F: 'TRUE', G: 'TRUE', S: 'TRUE', AL: 'TRUE'
    }),
    build75HeaderRow(),
    // NV001 Founder — full operational + BO..BW
    make75Row({
      A: 'Quản trị', B: 'Mai Khánh Linh\nNV001 · TRỤ SỞ', C: 'Founder&Dos', E: 'ĐANG LÀM',
      T: 'NV001', U: 'Mai Khánh Linh', V: 'TRỤ SỞ', W: 'founder@timestravel.vn', X: 'book.timestravel@gmail.com',
      Y: 'Quản trị tối cao', Z: 'Toàn công ty', AK: 'NV001',
      F: 'TRUE', G: 'TRUE', H: 'TRUE', I: 'TRUE', J: 'TRUE', K: 'TRUE', L: 'TRUE', M: 'TRUE',
      N: 'TRUE', O: 'TRUE', P: 'TRUE', Q: 'TRUE', R: 'TRUE', S: 'TRUE',
      AL: 'TRUE', AM: 'TRUE', AN: 'TRUE', AO: 'TRUE', AP: 'TRUE', AQ: 'TRUE', AR: 'TRUE', AS: 'TRUE',
      AT: 'TRUE', AU: 'TRUE', AV: 'TRUE', AW: 'TRUE', AX: 'TRUE', AY: 'TRUE', AZ: 'TRUE', BA: 'TRUE',
      BB: 'TRUE', BC: 'TRUE', BD: 'TRUE',
      BM: 'TRUE', BN: 'TRUE', BO: 'TRUE', BP: 'TRUE', BQ: 'TRUE', BR: 'TRUE', BS: 'TRUE', BT: 'TRUE',
      BU: 'TRUE', BV: 'TRUE', BW: 'TRUE'
    }),
    // NV002 CEO — R+AZ business AI/Gmail (NO secrets!), Z=Toàn công ty, NO CRM
    make75Row({
      A: 'Leader / Quản lý VP', B: 'Phạm Quang Huy\nNV002 · TRỤ SỞ', C: 'CEO', E: 'ĐANG LÀM',
      T: 'NV002', U: 'Phạm Quang Huy', V: 'TRỤ SỞ', W: 'ceo@timestravel.vn', Y: 'Quản lý', Z: 'Toàn công ty', AK: 'NV002',
      F: 'TRUE', G: 'TRUE', H: 'TRUE', I: 'TRUE', R: 'TRUE', S: 'TRUE',
      AL: 'TRUE', AM: 'TRUE', AS: 'TRUE', AZ: 'TRUE'
    }),
    // NV005 Lan Anh KTTH — BP read-only CRM, BQ fund, BT approve disburse, BV lock points, NO G/H booking
    make75Row({
      A: 'Kế toán / Tài chính', B: 'Nguyễn Thị Lan Anh\nNV005 · TRỤ SỞ', C: 'Kế toán tổng hợp', E: 'ĐANG LÀM',
      T: 'NV005', U: 'Nguyễn Thị Lan Anh', V: 'TRỤ SỞ', W: 'dieuhanh.timestravel@gmail.com', Y: 'Kế toán tổng hợp', Z: 'Toàn công ty', AK: 'NV005',
      F: 'TRUE', I: 'TRUE', M: 'TRUE', N: 'TRUE', O: 'TRUE', P: 'TRUE', Q: 'TRUE', S: 'TRUE',
      AN: 'TRUE', AO: 'TRUE', AP: 'TRUE', AQ: 'TRUE', AR: 'TRUE', AS: 'TRUE', BC: 'TRUE',
      BM: 'TRUE', BN: 'TRUE', BP: 'TRUE', BQ: 'TRUE', BT: 'TRUE', BV: 'TRUE'
    }),
    // NV006 Tax — ONLY BK
    make75Row({
      A: 'Kế toán / Tài chính', B: 'Đỗ Thị Bích Thơm\nNV006 · TRỤ SỞ', C: 'Kế toán thuế', E: 'ĐANG LÀM',
      T: 'NV006', U: 'Đỗ Thị Bích Thơm', V: 'TRỤ SỞ', W: 'timestravelvietnam@gmail.com', Y: 'Kế toán thuế', Z: 'Toàn công ty · chỉ VAT', AK: 'NV006',
      F: 'TRUE', S: 'TRUE', BK: 'TRUE'
    }),
    // NV007 Payment — ONLY BL + BN (NO AO, NO BT, NO CRM)
    make75Row({
      A: 'Kế toán / Tài chính', B: 'Nguyễn Thị Phương Linh\nNV007 · TRỤ SỞ', C: 'AGM / Kế toán thanh toán', E: 'ĐANG LÀM',
      T: 'NV007', U: 'Nguyễn Thị Phương Linh', V: 'TRỤ SỞ', W: 'ados@timestravel.vn', Y: 'Kế toán thanh toán', Z: 'Toàn công ty · thanh toán theo phân công', AK: 'NV007',
      F: 'TRUE', S: 'TRUE', BL: 'TRUE', BN: 'TRUE'
    }),
    // NV015 Hà Nhân (UPDATED BY FOUNDER 27/12): Sales + create/edit order (G+AL), reports (I+AS), CTV/CSKH (M+BA), personal CRM (BO), H=FALSE blocks AM=TRUE
    make75Row({
      A: 'Phòng Sales (chờ xác minh)', B: 'Huỳnh Thị Hà Nhân\nNV015 · ĐÀ NẴNG', C: 'Sales', E: 'ĐANG LÀM',
      T: 'NV015', U: 'Huỳnh Thị Hà Nhân', V: 'ĐÀ NẴNG', W: 'sales30.timestravel@gmail.com', Y: 'Sales', Z: 'Cá nhân / được giao', AK: 'NV015',
      F: 'TRUE', G: 'TRUE', H: 'FALSE', I: 'TRUE', M: 'TRUE', S: 'TRUE',
      AL: 'TRUE', AM: 'TRUE', AS: 'TRUE', BA: 'TRUE', BO: 'TRUE'
    }),
    // NV024 Thu Hiền — Sales + ONLY AT (CTV photo edit), NO AU/AX/BR
    make75Row({
      A: 'Phòng sản phẩm', B: 'Nguyễn Thị Thu Hiền\nNV024 · HÀ NỘI', C: 'Sales', E: 'ĐANG LÀM',
      T: 'NV024', U: 'Nguyễn Thị Thu Hiền', V: 'HÀ NỘI', W: 'sales18timestravelhn@gmail.com', Y: 'Sales', Z: 'Cá nhân / được giao', AK: 'NV024',
      F: 'TRUE', G: 'TRUE', H: 'TRUE', I: 'TRUE', J: 'TRUE', M: 'TRUE', S: 'TRUE',
      AL: 'TRUE', AM: 'TRUE', AS: 'TRUE', AT: 'TRUE', BA: 'TRUE', BO: 'TRUE'
    }),
    // Parent-OFF blocks Child test: K=FALSE while AU=TRUE -> AU MUST be FALSE!
    make75Row({
      A: 'Phòng Sales', B: 'Test Conflict\nNV099 · ĐÀ NẴNG', C: 'Sales', E: 'ĐANG LÀM',
      T: 'NV099', U: 'Test Conflict', V: 'ĐÀ NẴNG', W: 'sales99@timestravel.vn', Y: 'Sales', Z: 'Cá nhân / được giao', AK: 'NV099',
      F: 'TRUE', K: 'FALSE', J: 'TRUE', S: 'TRUE', AU: 'TRUE', AT: 'FALSE', AW: 'FALSE'
    }),
    // NV028 Đặng Thị Xuân — TẠM NGHỈ (AK=NV028 reopenable, hidden from directory, login revoked)
    make75Row({
      A: 'Phòng Sales', B: 'Đặng Thị Xuân\nNV028 · ONLINE', C: 'Sales Executive', E: 'TẠM NGHỈ',
      T: 'NV028', U: 'Đặng Thị Xuân', V: 'ONLINE', W: 'ddomicehn@timestravel.vn', Y: 'Sales', Z: 'Cá nhân / được giao', AK: 'NV028'
    }),
    // NV027 Vũ Thị Linh — ĐÃ NGHỈ (AK=HIST:NV027:31 frozen permanently)
    make75Row({
      A: 'Phòng Sales', B: 'Vũ Thị Linh\nNV027 · HÀ NỘI', C: 'Sales Executive', E: 'ĐÃ NGHỈ',
      T: 'NV027', U: 'Vũ Thị Linh', V: 'HÀ NỘI', W: 'sales18@timestravel.vn', Y: 'Sales', Z: 'Cá nhân / được giao', AK: 'HIST:NV027:31'
    }),
    // Technical table Row 35+ sentinel MUST be ignored
    ['PHÂN QUYỀN • TÀI KHOẢN VÀ QUYỀN ĐẦY ĐỦ'],
    ['PHÒNG BAN', 'NHÂN VIÊN', 'THÔNG TIN / QUYỀN', 'GIÁ TRỊ / TÍCH']
  ];

  const parsed = opsStaff.parsePhanQuyen75SheetValues(sheetValues);
  assert.equal(parsed.headerRowNumber, 4);
  assert.equal(parsed.rescuedRows.length, 1);
  assert.equal(parsed.rescuedRows[0].staffId, 'NV023');
  assert.equal(parsed.rows.length, 11, 'Must parse Row 3 + 10 staff rows and stop before technical table');
  assert.ok(parsed.semanticStoppedAtRow > 4, 'Must semantically stop before technical table');

  const byId = new Map(parsed.rows.map((r) => [r.staffId, r]));

  // QA01 + NV023 empty email blocked even when F/G/S TRUE
  const nv023 = byId.get('NV023');
  assert.equal(nv023.loginAllowed, false);
  assert.equal(nv023.needsEmailSupplement, true);
  assert.equal(nv023.effectivePermissions.canCreateEditOrder, false);

  // Founder NV001 full rights + BW + BT + AO + AN (and never secret/live sync bypass)
  const nv001 = byId.get('NV001');
  assert.equal(nv001.loginAllowed, true);
  assert.equal(nv001.effectivePermissions.canManageMasterCrm, true);
  assert.equal(nv001.effectivePermissions.canReadCompanyCrm, true);
  assert.equal(nv001.effectivePermissions.canApproveDisbursement, true);
  assert.equal(nv001.effectivePermissions.canCreatePaymentVoucher, true);
  assert.equal(nv001.effectivePermissions.canCreateEditSupplier, true);
  assert.equal(nv001.effectivePermissions.canManageSupplierFundDeposit, true);
  assert.equal(nv001.effectivePermissions.canManageConnectionSecrets, false);

  // QA02 CEO NV002: scope all, business AI/Gmail ON, secrets OFF, CRM OFF
  const nv002 = byId.get('NV002');
  assert.equal(nv002.dataScope, 'all');
  assert.equal(nv002.effectivePermissions.canUseBusinessAiGmail, true);
  assert.equal(nv002.effectivePermissions.canManageConnectionSecrets, false);
  assert.equal(nv002.effectivePermissions.canUsePersonalCrm, false);
  assert.equal(nv002.effectivePermissions.canReadCompanyCrm, false);

  // QA03 KTTH NV005: BP read-only CRM, BQ fund, BT approve disburse, BV lock points, NO booking, NO BW
  const nv005 = byId.get('NV005');
  assert.equal(nv005.dataScope, 'all');
  assert.equal(nv005.effectivePermissions.canCreateEditOrder, false);
  assert.equal(nv005.effectivePermissions.canCreatePaymentVoucher, true);
  assert.equal(nv005.effectivePermissions.canApproveDisbursement, true);
  assert.equal(nv005.effectivePermissions.canReadCompanyCrm, true);
  assert.equal(nv005.effectivePermissions.canManageMasterCrm, false);
  assert.equal(nv005.effectivePermissions.canManageSupplierFundDeposit, true);
  assert.equal(nv005.effectivePermissions.canLockUnlockCtvPoints, true);

  // QA04 KTTT NV007: ONLY BL + BN
  const nv007 = byId.get('NV007');
  assert.equal(nv007.effectivePermissions.canManagePaymentUnc, true);
  assert.equal(nv007.effectivePermissions.canManageSupplierCreditOffset, true);
  assert.equal(nv007.effectivePermissions.canCreatePaymentVoucher, false);
  assert.equal(nv007.effectivePermissions.canApproveDisbursement, false);
  assert.equal(nv007.effectivePermissions.canReadCompanyCrm, false);

  // QA05 Tax NV006: ONLY BK
  const nv006 = byId.get('NV006');
  assert.equal(nv006.effectivePermissions.canManageVatInvoice, true);
  assert.equal(nv006.effectivePermissions.canReadCompanyCrm, false);
  assert.equal(nv006.effectivePermissions.canCreateReceiptVoucher, false);

  // NV015 Hà Nhân (UPDATED BY FOUNDER 27/12): create/edit order ON (G+AL), reports ON (I+AS), CSKH ON (M+BA), BO ON, H=FALSE blocks AM=TRUE
  const nv015 = byId.get('NV015');
  assert.equal(nv015.effectivePermissions.canCreateEditOrder, true);
  assert.equal(nv015.effectivePermissions.canExportReports, true);
  assert.equal(nv015.effectivePermissions.canReceiveCtvRequestsCskh, true);
  assert.equal(nv015.effectivePermissions.canUsePersonalCrm, true);
  assert.equal(nv015.effectivePermissions.canSendSupplierEmail, false, 'H=FALSE must block AM=TRUE on NV015');
  assert.ok(nv015.groupChildConflicts.includes('H=FALSE_BLOCKS_AM'));

  // NV024 Thu Hiền: Sales + ONLY AT (CTV photo), AM blocked because Gmail (not @timestravel.vn)
  const nv024 = byId.get('NV024');
  assert.equal(nv024.effectivePermissions.canEditVisualMedia, true);
  assert.equal(nv024.effectivePermissions.canManagePromoStopSales, false);
  assert.equal(nv024.effectivePermissions.canCreateEditSupplier, false);
  assert.equal(nv024.effectivePermissions.canUsePersonalCrm, true);

  // Parent-OFF blocks Child & Parent-ON never auto-enables Child
  const nv099 = byId.get('NV099');
  assert.equal(nv099.effectivePermissions.canManagePromoStopSales, false, 'K=FALSE must block AU=TRUE');
  assert.ok(nv099.groupChildConflicts.includes('K=FALSE_BLOCKS_AU'));
  assert.equal(nv099.effectivePermissions.canEditVisualMedia, false, 'J=TRUE must NEVER auto-enable AT=FALSE');
  assert.equal(nv099.effectivePermissions.canWriteEditTour, false, 'J=TRUE must NEVER auto-enable AW=FALSE');

  // QA07 TẠM NGHỈ (NV028) vs ĐÃ NGHỈ (NV027)
  const nv028 = byId.get('NV028');
  assert.equal(nv028.employmentStatus, 'paused');
  assert.equal(nv028.loginAllowed, false);
  assert.equal(nv028.hiddenFromDirectory, true);
  assert.equal(nv028.stableKey, 'NV028');
  assert.equal(nv028.canReopenSameStaffId, true);

  const nv027 = byId.get('NV027');
  assert.equal(nv027.employmentStatus, 'departed');
  assert.equal(nv027.loginAllowed, false);
  assert.equal(nv027.isFrozenHist, true);
  assert.equal(nv027.canReopenSameStaffId, false);

  // IT technical boundary (separate technical capability with audit log; NO auto live money / live sync)
  const itCap = opsSchema.resolveItTechnicalCapability({ email: 'quycryparis@gmail.com' });
  assert.equal(itCap.isItTechnical, true);
  assert.equal(itCap.requiresAuditLog, true);
  assert.equal(itCap.canInspectAllModulesOnTest, true);
  assert.equal(itCap.canAutoRunLiveMoney, false);
  assert.equal(itCap.canAutoSyncLiveRbacWithoutFounderApproval, false);

  // KTTH BT Disbursement Approval & Founder AO substitute
  assert.equal(opsSchema.canActorApproveOutsidePaymentVoucher({
    staffId: 'NV005', staffRole: 'accountant_general', isGeneralAccountant: true, permissions: { col_BT: true }
  }), true);
  assert.equal(opsSchema.canActorApproveOutsidePaymentVoucher({
    staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true, permissions: { col_BT: true }
  }), false, 'KTTT NV007 can NEVER approve disbursement');
  assert.equal(opsSchema.canActorCreateOutsideVoucher({
    email: 'book.timestravel@gmail.com', isSuperAdmin: true, permissions: { col_AO: true }
  }), true, 'Founder with AO can substitute when KTTH is absent');
});

test('v6.11.13 [QA11 + KTTH-01] CRM 5-Rule Verification: 1 Master ID, multi-phone (0/+84/spaces), cross-ID 409 block, per-Sales private alias preserved on Founder BW rename, BP read-only 403 on write, BO isolation', async () => {
  const edgeAuth = await import(__pUrl('functions/_lib/edgeAuth.js'));
  const opsCustomers = await import(__pUrl('functions/api/ops-customers.js'));
  const platform = createMockPlatform(edgeAuth);
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  platform.setDoc('ops_system_config/runtime', { activeDataEnv: 'pilot', crmEnabledLive: false });
  platform.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', staffId: 'NV001', staffRole: 'founder', active: true,
    permissions: { ops_access: true, col_BP: true, col_BW: true }
  });
  platform.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com', staffId: 'NV005', staffRole: 'accountant_general', active: true,
    permissions: { ops_access: true, ops_finance: true, col_BP: true, col_BW: false }
  });
  platform.setDoc('portal_admins/sales06@timestravel.vn', {
    email: 'sales06@timestravel.vn', staffId: 'NV004', staffRole: 'sales', active: true,
    permissions: { ops_access: true, ops_orders: true, col_BO: true, col_BP: false, col_BW: false }
  });
  platform.setDoc('portal_admins/sales08@timestravel.vn', {
    email: 'sales08@timestravel.vn', staffId: 'NV008', staffRole: 'sales', active: true,
    permissions: { ops_access: true, ops_orders: true, col_BO: true, col_BP: false, col_BW: false }
  });
  platform.setDoc('portal_admins/ceo@timestravel.vn', {
    email: 'ceo@timestravel.vn', staffId: 'NV002', staffRole: 'ceo', active: true,
    permissions: { ops_access: true, ops_orders: true, col_BO: false, col_BP: false, col_BW: false }
  });
  platform.setDoc('portal_admins/ados@timestravel.vn', {
    email: 'ados@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', active: true,
    permissions: { ops_access: true, ops_payment_only: true, col_BL: true, col_BO: false, col_BP: false, col_BW: false }
  });

  const tokFounder = await mintJwt(edgeAuth, { uid: 'u_founder', email: 'book.timestravel@gmail.com', role: 'founder', isSuperAdmin: true });
  const tokLanAnh = await mintJwt(edgeAuth, { uid: 'u_nv005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general' });
  const tokSalesA = await mintJwt(edgeAuth, { uid: 'u_nv004', email: 'sales06@timestravel.vn', role: 'sales' });
  const tokSalesB = await mintJwt(edgeAuth, { uid: 'u_nv008', email: 'sales08@timestravel.vn', role: 'sales' });
  const tokCeo = await mintJwt(edgeAuth, { uid: 'u_nv002', email: 'ceo@timestravel.vn', role: 'ceo' });
  const tokKttt = await mintJwt(edgeAuth, { uid: 'u_nv007', email: 'ados@timestravel.vn', role: 'accountant_payment' });

  const callCrm = async (token, body) => {
    const req = new Request('https://ctv.timestravel.vn/api/ops-customers', {
      method: 'POST',
      headers: {
        Origin: 'https://ctv.timestravel.vn',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(body)
    });
    const res = await opsCustomers.onRequestPost({ request: req, env, fetcher: platform.fetcher });
    return { status: res.status, json: await res.json() };
  };

  // 1. CEO (BO=BP=BW=false) & KTTT (BO=BP=BW=false) MUST be blocked 403 CRM_FORBIDDEN
  const ceoRes = await callCrm(tokCeo, { action: 'search', q: '' });
  assert.equal(ceoRes.status, 403);
  assert.equal(ceoRes.json.error, 'CRM_FORBIDDEN');
  const ktttRes = await callCrm(tokKttt, { action: 'search', q: '' });
  assert.equal(ktttRes.status, 403);
  assert.equal(ktttRes.json.error, 'CRM_FORBIDDEN');

  // 2. Founder creates verified Master customer Binh with phone 0901 234 567 (Sales A linked with alias "Khách chị Bình")
  const createA = await callCrm(tokFounder, {
    action: 'create',
    customer: {
      officialName: 'Chị Bình Gốc',
      aliasName: 'Khách chị Bình',
      phone: '0901 234 567',
      verified: true,
      salesEmail: 'sales06@timestravel.vn',
      salesName: 'Phùng Đức Toàn'
    }
  });
  assert.equal(createA.status, 200);
  const masterId = createA.json.customer.customerId;
  assert.ok(masterId);

  // 3. Sales B saves SAME customer using "+84 901 234 567" and private alias "Bình Travel" -> auto-links SAME Master ID, ZERO leak of Sales A!
  const createB = await callCrm(tokSalesB, {
    action: 'create',
    customer: {
      aliasName: 'Bình Travel',
      phone: '+84 901 234 567'
    }
  });
  assert.equal(createB.status, 200);
  assert.equal(createB.json.customer.customerId, masterId, '+84901234567 must normalize and auto-link to exact Master ID');
  assert.equal(createB.json.linkedToExistingMaster, true);
  assert.equal(createB.json.customer.aliasName, 'Bình Travel');
  const bRaw = JSON.stringify(createB.json);
  assert.equal(bRaw.includes('Khách chị Bình'), false, 'ZERO leak of Sales A alias');
  assert.equal(bRaw.includes('sales06@timestravel.vn'), false, 'ZERO leak of Sales A email');

  // 4. Add valid 2nd phone (0912 345 678) to Master ID -> searching either phone returns exact SAME Master ID
  const addBadPhone = await callCrm(tokSalesA, { action: 'crm_add_phone', customerId: masterId, phone: 'abc-123' });
  assert.equal(addBadPhone.status, 400);
  assert.equal(addBadPhone.json.error, 'INVALID_PHONE');

  const addPhone2 = await callCrm(tokFounder, { action: 'crm_add_phone', customerId: masterId, phone: '+84 912 345 678', verified: true });
  assert.equal(addPhone2.status, 200);
  const searchByPhone2 = await callCrm(tokSalesA, { action: 'search', q: '0912345678' });
  assert.equal(searchByPhone2.status, 200);
  assert.equal(searchByPhone2.json.customers.length, 1);
  assert.equal(searchByPhone2.json.customers[0].customerId, masterId);

  // 5. Rule #2: Create Customer #2 with phone 0988 777 666 -> trying to add 0988 777 666 to Master ID #1 MUST FAIL 409 PHONE_BELONGS_TO_OTHER_CUSTOMER & queue Founder BW review ticket!
  const createCust2 = await callCrm(tokFounder, {
    action: 'create',
    customer: { officialName: 'Khách Hai', phone: '0988777666', verified: true, salesEmail: 'sales08@timestravel.vn' }
  });
  assert.equal(createCust2.status, 200);
  const cust2Id = createCust2.json.customer.customerId;
  assert.notEqual(cust2Id, masterId);

  const dupPhoneRes = await callCrm(tokSalesA, { action: 'crm_add_phone', customerId: masterId, phone: '+84 988 777 666' });
  assert.equal(dupPhoneRes.status, 409);
  assert.equal(dupPhoneRes.json.error, 'PHONE_BELONGS_TO_OTHER_CUSTOMER');
  const dupTickets = platform.listDocsByPrefix('ops_reconcile_review_queue/')
    .filter((d) => d.data.reason === 'PHONE_BELONGS_TO_OTHER_CUSTOMER');
  assert.equal(dupTickets.length, 1, 'Must queue Founder (BW) duplicate phone review ticket');
  assert.equal(dupTickets[0].data.requiredPermission, 'BW');

  // 6. Rule #3: Founder (BW) edits canonical officialName -> "Nguyễn Thị Bình" -> Sales A STILL sees "Khách chị Bình", Sales B STILL sees "Bình Travel"!
  const renameRes = await callCrm(tokFounder, {
    action: 'crm_update_profile',
    customerId: masterId,
    patch: { officialName: 'Nguyễn Thị Bình' }
  });
  assert.equal(renameRes.status, 200);

  const detA = await callCrm(tokSalesA, { action: 'crm_detail', customerId: masterId });
  assert.equal(detA.status, 200);
  assert.equal(detA.json.link.aliasName, 'Khách chị Bình', 'Founder rename MUST NOT overwrite Sales A private alias');

  const detB = await callCrm(tokSalesB, { action: 'crm_detail', customerId: masterId });
  assert.equal(detB.status, 200);
  assert.equal(detB.json.link.aliasName, 'Bình Travel', 'Founder rename MUST NOT overwrite Sales B private alias');

  // Direct URL/API cross-access by Sales A to Cust2 (owned only by Sales B) -> 403 CRM_CUSTOMER_FORBIDDEN
  const crossAccess = await callCrm(tokSalesA, { action: 'crm_detail', customerId: cust2Id });
  assert.equal(crossAccess.status, 403);
  assert.equal(crossAccess.json.error, 'CRM_CUSTOMER_FORBIDDEN');

  // 7. Rule #5 + KTTH-01: Lan Anh (NV005, BP=TRUE, BW=FALSE) -> CAN read ALL company customers (both Master & Cust2), BLOCKED 403 on ALL writes & merge!
  const laSearch = await callCrm(tokLanAnh, { action: 'search', q: '' });
  assert.equal(laSearch.status, 200);
  assert.equal(laSearch.json.scope, 'all');
  assert.equal(laSearch.json.customers.length, 2, 'KTTH BP sees ALL company customers for reconciliation');

  const laDetail = await callCrm(tokLanAnh, { action: 'crm_detail', customerId: masterId });
  assert.equal(laDetail.status, 200);
  assert.equal(laDetail.json.profile.officialName, 'Nguyễn Thị Bình');

  const laWriteCreate = await callCrm(tokLanAnh, { action: 'create', customer: { aliasName: 'Hack', phone: '0977111222' } });
  assert.equal(laWriteCreate.status, 403);
  assert.equal(laWriteCreate.json.error, 'CRM_READ_ONLY_FORBIDDEN');

  const laWriteUpdate = await callCrm(tokLanAnh, { action: 'crm_update_profile', customerId: masterId, patch: { officialName: 'Sua trom' } });
  assert.equal(laWriteUpdate.status, 403);
  assert.equal(laWriteUpdate.json.error, 'CRM_READ_ONLY_FORBIDDEN');

  const laMerge = await callCrm(tokLanAnh, { action: 'crm_founder_merge_claim', ticketId: dupTickets[0].id, targetCustomerId: masterId, sourceCustomerIds: [cust2Id] });
  assert.equal(laMerge.status, 403);

  const salesMerge = await callCrm(tokSalesA, { action: 'crm_founder_merge_claim', ticketId: dupTickets[0].id, targetCustomerId: masterId, sourceCustomerIds: [cust2Id] });
  assert.equal(salesMerge.status, 403);
});

test('v6.11.14 [SYNC-E2E] 100% Tick/Untick Sync, NV015 Hà Nhân Create Order, Brand-New Staff NV029 Info+Title+Perms, Email Change Revoke & TẠM NGHỈ Reopen', async () => {
  const edgeAuth = await import(__pUrl('functions/_lib/edgeAuth.js'));
  const opsStaff = await import(__pUrl('functions/api/ops-staff.js'));
  const opsFirestore = await import(__pUrl('functions/_lib/opsFirestore.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = createMockPlatform(edgeAuth);
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn'
  };

  platform.setDoc('ops_system_config/runtime', { activeDataEnv: 'pilot', phanQuyenLiveSyncApproved: false });
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', phanQuyenLiveSyncApproved: false });
  platform.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', staffId: 'NV001', staffRole: 'founder', active: true, permissions: { ops_access: true }
  });
  platform.setDoc('portal_private/directory', { json: JSON.stringify({ companyName: 'TIMES TRAVEL', staff: [] }) });

  const tokFounder = await mintJwt(edgeAuth, { uid: 'u_founder', email: 'book.timestravel@gmail.com', role: 'founder', isSuperAdmin: true });
  const callStaff = async (body) => {
    const req = new Request('https://ctv.timestravel.vn/api/ops-staff', {
      method: 'POST',
      headers: { Origin: 'https://ctv.timestravel.vn', 'Content-Type': 'application/json', Authorization: `Bearer ${tokFounder}` },
      body: JSON.stringify(body)
    });
    const res = await opsStaff.onRequestPost({ request: req, env, fetcher: platform.fetcher });
    return { status: res.status, json: await res.json() };
  };

  const resolveActorByEmail = async (uid, email) => {
    const tok = await mintJwt(edgeAuth, { uid, email, role: 'sales' });
    const req = new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Origin: 'https://ctv.timestravel.vn', Authorization: `Bearer ${tok}` }
    });
    return await opsFirestore.resolveOpsActor(req, env, platform.fetcher);
  };

  const buildSheet = (rows) => [
    ['PHÂN QUYỀN NHÂN SỰ'],
    ['Ghi chú'],
    [],
    build75HeaderRow(),
    ...rows,
    ['PHÂN QUYỀN • TÀI KHOẢN VÀ QUYỀN ĐẦY ĐỦ']
  ];

  // 0. Live target without Founder approval MUST remain locked 403
  const liveLocked = await callStaff({ action: 'sync_phan_quyen_75', targetEnv: 'live', sheetValues: buildSheet([]) });
  assert.equal(liveLocked.status, 403);
  assert.equal(liveLocked.json.error, 'RBAC_LIVE_SYNC_LOCKED_PENDING_APPROVAL');

  // 1. Sync Round 1: NV015 Hà Nhân (TICKED G+AL+I+AS+M+BA+BO, H=FALSE blocks AM=TRUE) + Brand-New Employee NV029 (Trần Minh Khôi)
  const nv015Row = make75Row({
    A: 'Phòng Sales', B: 'Huỳnh Thị Hà Nhân\nNV015 · ĐÀ NẴNG', C: 'Sales', E: 'ĐANG LÀM',
    T: 'NV015', U: 'Huỳnh Thị Hà Nhân', V: 'ĐÀ NẴNG', W: 'sales30.timestravel@gmail.com', Y: 'Sales', Z: 'Cá nhân / được giao', AK: 'NV015',
    F: 'TRUE', G: 'TRUE', H: 'FALSE', I: 'TRUE', M: 'TRUE', S: 'TRUE',
    AL: 'TRUE', AM: 'TRUE', AS: 'TRUE', BA: 'TRUE', BO: 'TRUE'
  });
  const nv029RowTicked = make75Row({
    A: 'Phòng sản phẩm', B: 'Trần Minh Khôi\nNV029 · ĐÀ NẴNG', C: 'Sales Executive', E: 'ĐANG LÀM',
    T: 'NV029', U: 'Trần Minh Khôi', V: 'ĐÀ NẴNG', W: 'sales29@timestravel.vn', AC: 'sales29@timestravel.vn',
    Y: 'Sales', Z: 'Cá nhân / được giao', AK: 'NV029',
    F: 'TRUE', G: 'TRUE', H: 'TRUE', I: 'TRUE', J: 'TRUE', M: 'TRUE', S: 'TRUE',
    AL: 'TRUE', AM: 'TRUE', AS: 'TRUE', AT: 'TRUE', BA: 'TRUE', BO: 'TRUE', BR: 'TRUE'
  });

  const sync1 = await callStaff({
    action: 'sync_phan_quyen_75',
    sheetValues: buildSheet([nv015Row, nv029RowTicked])
  });
  assert.equal(sync1.status, 200);
  assert.equal(sync1.json.ok, true);
  assert.equal(sync1.json.createdProfiles, 2, 'Must auto-create ops_staff_profiles for NV015 & brand-new NV029');
  assert.equal(sync1.json.syncedAdmins, 2);

  // Verify NV015 Hà Nhân in resolveOpsActor (create order ON, CRM BO ON, send supplier email OFF due to H=FALSE)
  const a15 = await resolveActorByEmail('u_nv015', 'sales30.timestravel@gmail.com');
  assert.equal(a15.ok, true);
  assert.equal(a15.actor.staffId, 'NV015');
  assert.equal(a15.actor.canCreateEditOrder, true, 'NV015 Hà Nhân must be allowed to create/edit Sales orders');
  assert.equal(a15.actor.canUsePersonalCrm, true);
  assert.equal(a15.actor.canExportReports, true);
  assert.equal(a15.actor.canSendSupplierEmail, false, 'H=FALSE must block AM=TRUE');

  // Verify brand-new NV029 profile + directory + live permissions in resolveOpsActor
  const prof29 = platform.getDoc('ops_staff_profiles/NV029');
  assert.equal(prof29.fullName, 'Trần Minh Khôi');
  assert.equal(prof29.title, 'Sales Executive');
  assert.equal(prof29.department, 'Phòng sản phẩm');
  assert.equal(prof29.branchCode, 'VPĐN');
  const dir1 = JSON.parse(platform.getDoc('portal_private/directory').json);
  const dir29 = dir1.staff.find((s) => s.name === 'Trần Minh Khôi');
  assert.ok(dir29, 'Brand-new staff NV029 must appear in public directory automatically');
  assert.equal(dir29.role, 'Sales Executive');
  assert.equal(dir29.branch, 'VP Đà Nẵng');

  const a29On = await resolveActorByEmail('u_nv029', 'sales29@timestravel.vn');
  assert.equal(a29On.ok, true);
  assert.equal(a29On.actor.canCreateEditOrder, true);
  assert.equal(a29On.actor.canSendSupplierEmail, true);
  assert.equal(a29On.actor.canEditVisualMedia, true);
  assert.equal(a29On.actor.canUsePersonalCrm, true);
  assert.equal(a29On.actor.canCreateEditSupplier, true);

  // 2. Sync Round 2 (UNTICK): Untick G, AT, BO, BR on NV029 -> resolveOpsActor MUST flip ALL 4 to false immediately!
  const nv029RowUnticked = make75Row({
    A: 'Phòng sản phẩm', B: 'Trần Minh Khôi\nNV029 · ĐÀ NẴNG', C: 'SALES MANAGER', E: 'ĐANG LÀM',
    T: 'NV029', U: 'Trần Minh Khôi', V: 'ĐÀ NẴNG', W: 'sales29@timestravel.vn', AC: 'sales29@timestravel.vn',
    Y: 'Quản lý Sales', Z: 'Chi nhánh', AK: 'NV029',
    F: 'TRUE', G: 'FALSE', H: 'TRUE', I: 'TRUE', J: 'TRUE', M: 'TRUE', S: 'TRUE',
    AL: 'TRUE', AM: 'TRUE', AS: 'TRUE', AT: 'FALSE', BA: 'TRUE', BO: 'FALSE', BR: 'FALSE'
  });
  const sync2 = await callStaff({
    action: 'sync_phan_quyen_75',
    sheetValues: buildSheet([nv015Row, nv029RowUnticked])
  });
  assert.equal(sync2.status, 200);
  const a29Off = await resolveActorByEmail('u_nv029', 'sales29@timestravel.vn');
  assert.equal(a29Off.ok, true);
  assert.equal(a29Off.actor.title, 'SALES MANAGER', 'Updated title must sync 100%');
  assert.equal(a29Off.actor.canCreateEditOrder, false, 'Unticking G must immediately revoke AL/canCreateEditOrder');
  assert.equal(a29Off.actor.canEditVisualMedia, false, 'Unticking AT must immediately revoke canEditVisualMedia');
  assert.equal(a29Off.actor.canUsePersonalCrm, false, 'Unticking BO must immediately revoke canUsePersonalCrm');
  assert.equal(a29Off.actor.canCreateEditSupplier, false, 'Unticking BR must immediately revoke canCreateEditSupplier');
  assert.equal(a29Off.actor.canSendSupplierEmail, true, 'Still-ticked H+AM must remain true');

  // 3. Sync Round 3 (EMAIL CHANGE): Change NV029 email sales29@ -> sales29new@ -> old revoked 403, new works keeping NV029!
  const nv029EmailChanged = make75Row({
    A: 'Phòng sản phẩm', B: 'Trần Minh Khôi\nNV029 · ĐÀ NẴNG', C: 'SALES MANAGER', E: 'ĐANG LÀM',
    T: 'NV029', U: 'Trần Minh Khôi', V: 'ĐÀ NẴNG', W: 'sales29new@timestravel.vn', AC: 'sales29new@timestravel.vn',
    Y: 'Quản lý Sales', Z: 'Chi nhánh', AK: 'NV029',
    F: 'TRUE', G: 'TRUE', H: 'TRUE', I: 'TRUE', S: 'TRUE', AL: 'TRUE', AM: 'TRUE', AS: 'TRUE', BO: 'TRUE'
  });
  const sync3 = await callStaff({
    action: 'sync_phan_quyen_75',
    sheetValues: buildSheet([nv015Row, nv029EmailChanged])
  });
  assert.equal(sync3.status, 200);
  assert.equal(sync3.json.revokedOldEmails, 1);
  const oldAuth = await resolveActorByEmail('u_nv029_old', 'sales29@timestravel.vn');
  assert.equal(oldAuth.ok, false);
  assert.equal(oldAuth.status, 403, 'Old email MUST be revoked immediately upon email change');
  const newAuth = await resolveActorByEmail('u_nv029_new', 'sales29new@timestravel.vn');
  assert.equal(newAuth.ok, true);
  assert.equal(newAuth.actor.staffId, 'NV029', 'Staff ID NV029 must be preserved on email change');
  assert.equal(newAuth.actor.canCreateEditOrder, true);

  // 4. Sync Round 4 (TẠM NGHỈ -> REOPEN): Pause NV029 (AK=NV029) -> 403 + hidden from Directory -> Return -> works again!
  const nv029Paused = make75Row({
    A: 'Phòng sản phẩm', B: 'Trần Minh Khôi\nNV029 · ĐÀ NẴNG', C: 'SALES MANAGER', E: 'TẠM NGHỈ',
    T: 'NV029', U: 'Trần Minh Khôi', V: 'ĐÀ NẴNG', W: 'sales29new@timestravel.vn', AK: 'NV029'
  });
  await callStaff({ action: 'sync_phan_quyen_75', sheetValues: buildSheet([nv015Row, nv029Paused]) });
  const pausedAuth = await resolveActorByEmail('u_nv029_new', 'sales29new@timestravel.vn');
  assert.equal(pausedAuth.ok, false);
  assert.equal(pausedAuth.status, 403, 'TẠM NGHỈ must immediately block login');
  const dirPaused = JSON.parse(platform.getDoc('portal_private/directory').json);
  assert.equal(dirPaused.staff.some((s) => s.name === 'Trần Minh Khôi'), false, 'TẠM NGHỈ must hide from public directory');

  await callStaff({ action: 'sync_phan_quyen_75', sheetValues: buildSheet([nv015Row, nv029EmailChanged]) });
  const reopenAuth = await resolveActorByEmail('u_nv029_new', 'sales29new@timestravel.vn');
  assert.equal(reopenAuth.ok, true);
  assert.equal(reopenAuth.actor.staffId, 'NV029', 'Returning from TẠM NGHỈ must reopen under exact old NV029');

  // 5. Gap #1 + #2 + #3 + #4 verification:
  // - Gap #2: Y="Chờ xác nhận" -> staffRole='pending' (NEVER 'sales')
  // - Gap #3: Missing THÔNG TIN row -> reported in missingThongTinContactStaffIds
  // - Gap #1: Manager/KTTH with G/AL/P/AQ/N/AP unticked -> legacy isGeneralAccountant=false, canLockOrder=false, ops-orders create_quick=403 ORDER_CREATE_FORBIDDEN
  // - Gap #4: Bridge-secret signed sync_phan_quyen_75 succeeds on targetEnv='live'
  const nv030Pending = make75Row({
    A: 'Phòng Sales', B: 'Lê Chờ Duyệt\nNV030 · HÀ NỘI', C: 'Sales', E: 'ĐANG LÀM',
    T: 'NV030', U: 'Lê Chờ Duyệt', V: 'HÀ NỘI', W: 'sales30new@gmail.com', Y: 'Chờ xác nhận', Z: 'Cá nhân / được giao', AK: 'NV030',
    F: 'TRUE', G: 'FALSE', I: 'TRUE', S: 'TRUE'
  });
  const envWithBridge = { ...env, TT_BRIDGE_HMAC_SECRET: 'bridge-secret-v61115' };
  const bridgeReq = new Request('https://ctv.timestravel.vn/api/ops-staff', {
    method: 'POST',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      'Content-Type': 'application/json',
      'X-TT-Bridge-Secret': 'bridge-secret-v61115'
    },
    body: JSON.stringify({
      action: 'sync_phan_quyen_75',
      targetEnv: 'live',
      source: 'gas_phan_quyen_75_trigger',
      sheetValues: buildSheet([nv030Pending])
    })
  });
  const bridgeRes = await opsStaff.onRequestPost({ request: bridgeReq, env: envWithBridge, fetcher: platform.fetcher });
  assert.equal(bridgeRes.status, 200, 'Gap #4: Bridge-secret GAS trigger must sync 75-col Live');
  const bridgeJson = await bridgeRes.json();
  assert.equal(bridgeJson.ok, true);
  assert.ok(bridgeJson.missingThongTinContactStaffIds.includes('NV030'), 'Gap #3: Must report NV030 missing THÔNG TIN contact');
  const adm30 = platform.getDoc('portal_admins/sales30new@gmail.com');
  assert.equal(adm30.staffRole, 'pending', 'Gap #2: Y="Chờ xác nhận" must map to pending, NEVER sales');

  const actor30 = await resolveActorByEmail('u_nv030', 'sales30new@gmail.com');
  assert.equal(actor30.ok, true);
  assert.equal(actor30.actor.canCreateEditOrder, false);
  assert.equal(actor30.actor.canLockOrder, false);
  assert.equal(actor30.actor.isGeneralAccountant, false);

  const opsOrders = await import(__pUrl('functions/api/ops-orders.js'));
  const tok30 = await mintJwt(edgeAuth, { uid: 'u_nv030', email: 'sales30new@gmail.com', role: 'pending' });
  const createOrderReq = new Request('https://ctv.timestravel.vn/api/ops-orders', {
    method: 'POST',
    headers: { Origin: 'https://ctv.timestravel.vn', 'Content-Type': 'application/json', Authorization: `Bearer ${tok30}` },
    body: JSON.stringify({ action: 'create_quick', guestRepName: 'Khách Test' })
  });
  const createOrderRes = await opsOrders.onRequestPost({ request: createOrderReq, env: envWithBridge, fetcher: platform.fetcher });
  assert.equal(createOrderRes.status, 403, 'Gap #1: Unticked G/AL must block ops-orders create_quick with 403');
  assert.equal((await createOrderRes.json()).error, 'ORDER_CREATE_FORBIDDEN');
});
