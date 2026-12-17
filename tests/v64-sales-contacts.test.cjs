'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Mục 7 (pilot5.js): Contact summary toggle, no Zalo field, Sales override, UNASSIGNED queue, and anti-fake-success idempotency', () => {
  const pilot5 = read('assets/pilot5.js');

  // Contact summary card + edit toggle + no zalo input in #p5-send-form
  assert.match(pilot5, /p5-contact-summary/);
  assert.match(pilot5, /p5-contact-fields/);
  assert.match(pilot5, /p5-contact-edit-btn/);
  assert.doesNotMatch(pilot5, /contactInfo:\{[^}]*\bzalo:/);

  // Sales override dropdown + ONE_OFF_OVERRIDE / UNASSIGNED routing
  assert.match(pilot5, /p5-sales-override/);
  assert.match(pilot5, /ONE_OFF_OVERRIDE/);
  assert.match(pilot5, /assignmentStatus='UNASSIGNED'/);
  assert.match(pilot5, /Chờ phân công/);

  // Anti-fake-success: NO .catch(()=>null) on createPortalOrder, must use clientRequestId + sessionStorage
  assert.match(pilot5, /await\s+fsAdminClient\.createPortalOrder\(/);
  assert.doesNotMatch(pilot5, /createPortalOrder\([\s\S]{0,600}\)\.catch\(/);
  assert.match(pilot5, /clientRequestId/);
  assert.match(pilot5, /sessionStorage\.getItem\(/);
  assert.match(pilot5, /sessionStorage\.setItem\(/);
  assert.match(pilot5, /sessionStorage\.removeItem\(/);
  assert.match(pilot5, /Đã gửi yêu cầu /);
});

test('Mục 7 (FirestoreCatalog.createPortalOrder): Idempotent clientRequestId, UNASSIGNED queue, and ONE_OFF_OVERRIDE', async () => {
  const modUrl = pathToFileURL(path.join(ROOT, 'src/FirestoreCatalog.js')).href;
  const { FirestoreCatalog } = await import(modUrl);

  const patchedUrls = [];
  const client = new FirestoreCatalog({
    projectId: 'timestravelctv',
    fetcher: async (url, init) => {
      patchedUrls.push({ url, method: init?.method, body: init?.body });
      return { ok: true, status: 200, json: async () => ({}) };
    }
  });

  // Case 1: UNASSIGNED (no assignedSalesEmail)
  const ord1 = await client.createPortalOrder({
    clientRequestId: 'ord_test_unassigned_1',
    ctvName: 'Nguyen Van A',
    ctvPhone: '0901234567',
    hotelId: 'ht-1',
    hotelName: 'Hotel A',
    summary: 'Check phong'
  }, 'tok_1');
  assert.equal(ord1.orderId, 'ord_test_unassigned_1');
  assert.equal(ord1.clientRequestId, 'ord_test_unassigned_1');
  assert.equal(ord1.assignmentStatus, 'UNASSIGNED');
  assert.equal(ord1.assignedSalesEmail, '');
  assert.equal(ord1.assignedSalesName, 'Chờ phân công');
  assert.equal(ord1.salesOverrideMode, 'UNASSIGNED');

  // Case 2: Retry with same clientRequestId hits exact same Firestore doc path (idempotent)
  const ord1Retry = await client.createPortalOrder({
    clientRequestId: 'ord_test_unassigned_1',
    ctvName: 'Nguyen Van A',
    ctvPhone: '0901234567',
    hotelId: 'ht-1',
    hotelName: 'Hotel A',
    summary: 'Check phong'
  }, 'tok_1');
  assert.equal(ord1Retry.orderId, ord1.orderId);
  assert.equal(patchedUrls[0].url, patchedUrls[1].url);
  assert.match(patchedUrls[0].url, /portal_orders\/ord_test_unassigned_1$/);

  // Case 3: ONE_OFF_OVERRIDE
  const ord2 = await client.createPortalOrder({
    clientRequestId: 'ord_test_override_2',
    ctvName: 'Nguyen Van B',
    ctvPhone: '0909998888',
    assignedSalesEmail: 'sales06@timestravel.vn',
    assignedSalesName: 'Phùng Đức Toàn',
    salesOverrideMode: 'ONE_OFF_OVERRIDE',
    hotelId: 'ht-2',
    hotelName: 'Hotel B',
    summary: 'Check phong B'
  }, 'tok_2');
  assert.equal(ord2.assignmentStatus, 'ASSIGNED');
  assert.equal(ord2.assignedSalesEmail, 'sales06@timestravel.vn');
  assert.equal(ord2.salesOverrideMode, 'ONE_OFF_OVERRIDE');
});

test('Mục 7 (DesignStudio.js): Renders tt-unassigned-pill and Chờ phân công for UNASSIGNED orders', () => {
  const ds = read('src/views/DesignStudio.js');
  assert.match(ds, /ord\.assignmentStatus === 'UNASSIGNED' \|\| !ord\.assignedSalesEmail/);
  assert.match(ds, /tt-unassigned-pill/);
  assert.match(ds, /'Chờ phân công'/);
  assert.doesNotMatch(ds, /'Phụ trách: ' \+ \(ord\.assignedSalesEmail \|\| SUPER_ADMIN_EMAIL\)/);
});

test('Mục 8 (prompt4.js & FirestoreCatalog.js): Admin-only SortableJS drag-drop, saveDirectory, and sortOrder persistence', async () => {
  const prompt4 = read('assets/prompt4.js');
  assert.match(prompt4, /canEditDirectory/);
  assert.match(prompt4, /tt-contact-admin-bar/);
  assert.match(prompt4, /Lưu thứ tự danh bạ/);
  assert.match(prompt4, /tt-drag-handle/);
  assert.match(prompt4, /\.\/vendor\/editor\/sortable\.esm\.js/);
  assert.match(prompt4, /fallbackOnBody:\s*false/);
  assert.match(prompt4, /tt-sortable-ghost/);
  assert.match(prompt4, /tt-sortable-chosen/);
  assert.match(prompt4, /fsClient\.saveDirectory\(/);

  // Verify sortStaffDirectory respects Admin-saved sortOrder while keeping default Chinh-last rule
  const modUrl = pathToFileURL(path.join(ROOT, 'src/FirestoreCatalog.js')).href;
  const { DEFAULT_COMPANY_DIRECTORY, sortStaffDirectory, classifyStaffGroup } = await import(modUrl);

  const defaultSorted = sortStaffDirectory(DEFAULT_COMPANY_DIRECTORY.staff);
  const defaultSales = defaultSorted.filter(s => classifyStaffGroup(s).key === 'sales');
  assert.match(defaultSales[defaultSales.length - 1].name, /Bùi Thị Thúy Chinh/i);

  // Admin custom sortOrder overrides subRank/stt within a group
  const customStaff = DEFAULT_COMPANY_DIRECTORY.staff.map(s => {
    if (/Bùi Thị Thúy Chinh/i.test(s.name)) return { ...s, sortOrder: 1 };
    if (/Phùng Đức Toàn/i.test(s.name)) return { ...s, sortOrder: 2 };
    return { ...s, sortOrder: 10 };
  });
  const customSorted = sortStaffDirectory(customStaff).filter(s => classifyStaffGroup(s).key === 'sales');
  assert.match(customSorted[0].name, /Bùi Thị Thúy Chinh/i);
  assert.match(customSorted[1].name, /Phùng Đức Toàn/i);
});

test('Zero emoji icons in modified public JS files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}]/u;
  for (const rel of ['assets/pilot5.js', 'assets/prompt4.js', 'src/views/DesignStudio.js']) {
    const content = read(rel);
    assert.equal(emojiRe.test(content), false, `Found disallowed emoji in ${rel}`);
  }
});

test('Mục 8 Verifier Regression: canEditDirectory in prompt4.js strictly restricts drag-drop to super_admin & admin (blocks product_staff/sales/ctv)', () => {
  const prompt4Src = fs.readFileSync(path.join(ROOT, 'assets/prompt4.js'), 'utf8');
  const m = prompt4Src.match(/const\s+canEditDirectory\s*=\s*\(\)\s*=>\s*([^;]+);/);
  assert.ok(m, 'canEditDirectory definition must exist in assets/prompt4.js');
  const expr = m[1];
  assert.doesNotMatch(expr, /write_content|design_media|product_staff|sales/, 'canEditDirectory MUST NOT grant directory reorder to product_staff or sales permissions');
  assert.match(expr, /isSuperAdmin/, 'super_admin must be allowed');
  assert.match(expr, /staffRole\s*===\s*'admin'/, 'only staffRole === admin must be allowed');
});
