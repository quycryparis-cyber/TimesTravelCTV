'use strict';

const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { Window } = __pHappyDom();
const readText = (...parts) => fs.readFileSync(__pRepo(...parts), 'utf8');
const importEsm = (...parts) => import(__pUrl(...parts));

function setupDom(t) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/#hub' });
  win.document.write('<!doctype html><html><head></head><body></body></html>');
  win.document.close();

  const keys = ['window', 'document', 'navigator', 'Event', 'HTMLElement', 'Node'];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setGlobal = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });

  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('navigator', { clipboard: { writeText: async () => {} } });
  setGlobal('Event', win.Event);
  setGlobal('HTMLElement', win.HTMLElement);
  setGlobal('Node', win.Node);

  t.after(() => {
    for (const [k, desc] of prev.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  });

  return { win, doc: win.document };
}

test('v6.11.8 [1/7] DirectoryComponent renders single unified component with verified data, 0 "thử việc", hides departed/paused & hides missing Email/Phone pills', async (t) => {
  const { doc } = setupDom(t);
  const { renderSharedDirectoryList } = await importEsm('src', 'utils', 'DirectoryComponent.js');
  const { DEFAULT_COMPANY_DIRECTORY } = await importEsm('src', 'FirestoreCatalog.js');

  const dirtyStaff = [
    ...DEFAULT_COMPANY_DIRECTORY.staff,
    // Inject stale / dirty / departed records to prove StaffDirectoryRules + DirectoryComponent sanitize 100%
    {
      stt: 7,
      staffId: 'NV007',
      name: 'Nguyễn Thị Phương Linh',
      role: 'AGM',
      branch: 'VP Phú Thọ',
      phone: '0398.424.077',
      zaloPhone: '0398424077',
      email: 'ados@timestravel.vn'
    },
    {
      stt: 14,
      staffId: 'NV014',
      name: 'Nguyễn Thị Lệ Trinh',
      role: 'Sales Executive',
      branch: 'VP Đà Nẵng',
      phone: '0912.162.048',
      email: 'wrong.old@timestravel.vn'
    },
    {
      stt: 15,
      staffId: 'NV015',
      name: 'Huỳnh Thị Hà Nhân',
      role: 'Sales thử việc',
      branch: 'VP Đà Nẵng',
      phone: '0707.366.570',
      email: ''
    },
    {
      stt: 20,
      staffId: 'NV020',
      name: 'Đặng Thị Xuân',
      role: 'Sales Executive',
      branch: 'VP Hà Nội',
      phone: '0911.822.333',
      email: 'ddomicehn@timestravel.vn',
      employmentStatus: 'TẠM NGHỈ'
    },
    {
      stt: 29,
      stableKey: 'HIST:NV024:29',
      staffId: 'NV024',
      name: 'Lê Thị Bích Mai',
      role: 'Sales Executive',
      branch: 'VP Hà Nội',
      employmentStatus: 'ĐÃ NGHỈ',
      readOnlyHistory: true
    },
    {
      stt: 30,
      staffId: 'NV099',
      name: 'Nhân sự Tạm Nghỉ Test',
      role: 'Sales',
      branch: 'VP Hà Nội',
      status: 'TẠM NGHỈ'
    },
    {
      stt: 31,
      staffId: 'NV098',
      name: 'Nhân sự Thiếu SĐT Email',
      role: 'Sales thử việc',
      branch: 'VP Đà Nẵng',
      phone: '',
      email: ''
    }
  ];

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const res = renderSharedDirectoryList({
    container: host,
    staffList: dirtyStaff,
    query: '',
    canReorder: false,
    doc
  });

  assert.equal(host.getAttribute('data-shared-directory'), 'v6118');
  assert.ok(res.count >= 23, `Expected >= 23 active contacts, got ${res.count}`);

  const fullText = host.textContent || '';
  assert.doesNotMatch(fullText, /thử\s*việc|thu\s*viec|probation/i, 'Directory must never expose "thử việc"');
  assert.doesNotMatch(fullText, /Đặng Thị Xuân/i, 'TẠM NGHỈ staff Đặng Thị Xuân must be hidden');
  assert.doesNotMatch(fullText, /Lê Thị Bích Mai/i, 'ĐÃ NGHỈ historical staff Lê Thị Bích Mai must be hidden');
  assert.doesNotMatch(fullText, /Nhân sự Tạm Nghỉ Test/i, 'Generic TẠM NGHỈ staff must be hidden');

  // Verify Phương Linh (NV007): 0342.973.982 (NOT stale 0398.424.077), visible SĐT & verified Email text
  const linhRow = host.querySelector('[data-dir-name="Nguyễn Thị Phương Linh"]');
  assert.ok(linhRow, 'Phương Linh row must be rendered');
  assert.match(linhRow.textContent, /0342\.973\.982/);
  assert.doesNotMatch(linhRow.textContent, /0398\.424\.077/);
  assert.match(linhRow.querySelector('[data-dir-phone-text]')?.textContent || '', /SĐT:\s*0342\.973\.982/);
  assert.match(linhRow.querySelector('[data-dir-email-text]')?.textContent || '', /Email:\s*ados@timestravel\.vn/);
  assert.equal(linhRow.querySelector('[data-dir-action="call"]')?.getAttribute('href'), 'tel:0342973982');
  assert.equal(linhRow.querySelector('[data-dir-action="zalo"]')?.getAttribute('href'), 'https://zalo.me/0342973982');
  assert.equal(linhRow.querySelector('[data-dir-action="email"]')?.getAttribute('href'), 'mailto:ados@timestravel.vn');

  // Verify Leadership & HQ normalization: Founder & DOS · Trụ sở, CEO · Trụ sở, Kế toán tổng hợp · Trụ sở
  const founderRow = host.querySelector('[data-dir-name="Mai Khánh Linh"]');
  assert.ok(founderRow, 'Mai Khánh Linh row must be rendered');
  assert.equal(founderRow.querySelector('.tt-dir-role')?.textContent.trim(), 'Founder & DOS · Trụ sở');
  assert.match(founderRow.querySelector('[data-dir-email-text]')?.textContent || '', /founder@timestravel\.vn/);

  const ceoRow = host.querySelector('[data-dir-name="Phạm Quang Huy"]');
  assert.ok(ceoRow, 'Phạm Quang Huy row must be rendered');
  assert.equal(ceoRow.querySelector('.tt-dir-role')?.textContent.trim(), 'CEO · Trụ sở');
  assert.match(ceoRow.querySelector('[data-dir-email-text]')?.textContent || '', /ceo@timestravel\.vn/);

  const lanAnhRow = host.querySelector('[data-dir-name="Nguyễn Thị Lan Anh"]');
  assert.ok(lanAnhRow, 'Nguyễn Thị Lan Anh row must be rendered');
  assert.equal(lanAnhRow.querySelector('.tt-dir-role')?.textContent.trim(), 'Kế toán tổng hợp · Trụ sở');
  assert.match(lanAnhRow.querySelector('[data-dir-email-text]')?.textContent || '', /dieuhanh\.timestravel@gmail\.com/);

  // Verify Lệ Trinh (NV014): sales12@timestravel.vn
  const trinhRow = host.querySelector('[data-dir-name="Nguyễn Thị Lệ Trinh"]');
  assert.ok(trinhRow, 'Lệ Trinh row must be rendered');
  assert.equal(trinhRow.querySelector('[data-dir-action="email"]')?.getAttribute('href'), 'mailto:sales12@timestravel.vn');
  assert.equal(trinhRow.querySelectorAll('.tt-dir-act').length, 3, 'Contact with phone + email renders all 3 pastel pills');

  // Verify Hà Nhân (NV015), Hải Anh (NV023), Thu Hiền (NV024): exact role & hidden Email button when email absent
  for (const [name, expectedRole, expectedPhoneRaw] of [
    ['Huỳnh Thị Hà Nhân', 'Sales · Đà Nẵng', '0707366570'],
    ['Đỗ Hải Anh', 'Sales · Hà Nội', '0947438418'],
    ['Nguyễn Thị Thu Hiền', 'Sales · Hà Nội', '0339322453']
  ]) {
    const row = host.querySelector(`[data-dir-name="${name}"]`);
    assert.ok(row, `${name} must be rendered`);
    assert.equal(row.querySelector('.tt-dir-role')?.textContent.trim(), expectedRole);
    assert.equal(row.querySelector('[data-dir-action="call"]')?.getAttribute('href'), `tel:${expectedPhoneRaw}`);
    assert.equal(row.querySelector('[data-dir-action="zalo"]')?.getAttribute('href'), `https://zalo.me/${expectedPhoneRaw}`);
    assert.equal(row.querySelector('[data-dir-action="email"]'), null, `${name} without company email must hide Email button`);
    // Each rendered pill has thin-stroke SVG icon
    for (const pill of row.querySelectorAll('.tt-dir-act')) {
      assert.ok(pill.querySelector('svg'), 'Each action pill must contain an inline SVG icon');
    }
  }

  // Verify contact missing both phone & email hides all 3 action pills & strips "thử việc"
  const noContactRow = host.querySelector('[data-dir-name="Nhân sự Thiếu SĐT Email"]');
  assert.ok(noContactRow);
  assert.equal(noContactRow.querySelector('.tt-dir-role')?.textContent.trim(), 'Sales · Đà Nẵng');
  assert.equal(noContactRow.querySelectorAll('.tt-dir-act').length, 0);
});

test('v6.11.8 [2/7] assets/prompt4.css: horizontal compact mobile row (min-height 58px, no column stack), 44x44px pastel pills & 0 horizontal scroll', () => {
  const css = readText('assets', 'prompt4.css');

  // Mobile @media(max-width:650px) must NOT force .tt-contact-row into vertical column stack
  const mobileBlocks = [...css.matchAll(/@media\(max-width:650px\)\{([\s\S]*?)\r?\n\}/g)].map((m) => m[1]);
  assert.ok(mobileBlocks.length >= 1, 'assets/prompt4.css must keep @media(max-width:650px) block');
  for (const blk of mobileBlocks) {
    assert.doesNotMatch(blk, /\.tt-contact-row\s*\{[^}]*flex-direction:\s*column/i, 'Mobile .tt-contact-row must NOT stack vertically');
  }
  assert.ok(
    mobileBlocks.some((blk) => /\.tt-contact-row,\s*\.tt-dir-row\s*\{[^}]*flex-direction:\s*row[^}]*min-height:\s*58px/i.test(blk)),
    'Mobile @media(max-width:650px) must keep horizontal compact .tt-contact-row,.tt-dir-row (>= 58px)'
  );

  // Scoped .tt-dir-* rules matching IMG_08
  for (const sel of [
    '.tt-dir-host',
    '.tt-dir-group',
    '.tt-dir-group-title',
    '.tt-dir-list',
    '.tt-dir-row',
    '.tt-dir-info',
    '.tt-dir-name',
    '.tt-dir-role',
    '.tt-dir-phone',
    '.tt-dir-acts',
    '.tt-dir-act',
    '.tt-dir-act-call',
    '.tt-dir-act-zalo',
    '.tt-dir-act-email',
    '.tt-dir-move-btn'
  ]) {
    assert.ok(css.includes(sel), `assets/prompt4.css must define ${sel}`);
  }
  assert.match(css, /\.tt-dir-act\s*\{[^}]*min-width:\s*44px\s*;\s*min-height:\s*44px/);
  assert.match(css, /\.tt-dir-act-zalo\s*\{[^}]*#0068ff/i, 'Zalo pill must use recognizable Zalo blue');
  assert.match(css, /\.tt-contact-list\s*\{[^}]*overflow-x:\s*hidden/);
  assert.match(css, /\.tt-dir-host\s*\{[^}]*overflow-x:\s*hidden/);
});

test('v6.11.8 [3/7] assets/prompt4.js: renderContactList delegates solely to renderSharedDirectoryList, counts active staff via normalizeDirectoryStaffList, preserves admin-only reorder', () => {
  const p4 = readText('assets', 'prompt4.js');

  assert.match(p4, /import\s*\{[^}]*renderSharedDirectoryList[^}]*\}\s*from\s*'\.\.\/src\/utils\/DirectoryComponent\.js'/);
  assert.match(p4, /import\s*\{[^}]*normalizeDirectoryStaffList[^}]*\}\s*from\s*'\.\.\/src\/utils\/StaffDirectoryRules\.js'/);

  // staffCount7 uses normalizeDirectoryStaffList (excluding departed/paused)
  assert.match(p4, /const\s+staffCount7\s*=\s*normalizeDirectoryStaffList\(/);

  // renderContactList calls renderSharedDirectoryList with canReorder gated by isAdminSortMode (canEditDirectory)
  const renderFnMatch = p4.match(/function renderContactList\([\s\S]*?\r?\n\}\r?\nfunction ensureContactTicketFields/);
  assert.ok(renderFnMatch, 'renderContactList function must exist');
  const fnBody = renderFnMatch[0];
  assert.match(fnBody, /renderSharedDirectoryList\(\{/);
  assert.match(fnBody, /canReorder:\s*isAdminSortMode/);
  assert.match(fnBody, /const\s+isAdminSortMode\s*=\s*canEditDirectory\(\)\s*&&\s*!q/);
  assert.doesNotMatch(fnBody, /Chat Zalo/, 'Legacy inline Chat Zalo row renderer must be replaced by DirectoryComponent');
});

test('v6.11.8 [4/7] assets/prompt4.js (#7 Allotment RBAC): separates canViewStaffAllotment (includes Sales) vs canManageAllotmentVisibility (Founder/Admin/Product ONLY) and wires Edge callbacks', () => {
  const p4 = readText('assets', 'prompt4.js');

  // Extract & execute both permission functions across all roles in an isolated harness
  const viewFnMatch = p4.match(/const\s+canViewStaffAllotment\s*=\s*\(\)\s*=>\s*\{[\s\S]*?\n\};/);
  const manageFnMatch = p4.match(/const\s+canManageAllotmentVisibility\s*=\s*\(\)\s*=>\s*\{[\s\S]*?\n\};/);
  assert.ok(viewFnMatch, 'canViewStaffAllotment must be defined in assets/prompt4.js');
  assert.ok(manageFnMatch, 'canManageAllotmentVisibility must be defined in assets/prompt4.js');

  const evalRbac = (fbUserState, effectiveSession = true) => {
    const runner = new Function(
      'fbUserState',
      'isEffectiveAdminSession',
      `${viewFnMatch[0]}\n${manageFnMatch[0]}\nreturn { canView: canViewStaffAllotment(), canManage: canManageAllotmentVisibility() };`
    );
    return runner(fbUserState, () => effectiveSession);
  };

  // Founder / Super Admin: view=true, manage=true
  assert.deepEqual(evalRbac({ isSuperAdmin: true, isAdmin: true, staffRole: 'super_admin', permissions: {} }), { canView: true, canManage: true });
  // Admin: view=true, manage=true
  assert.deepEqual(evalRbac({ isSuperAdmin: false, isAdmin: true, staffRole: 'admin', permissions: {} }), { canView: true, canManage: true });
  // Phòng Sản phẩm (product / product_staff / ops_product): view=true, manage=true
  for (const role of ['product', 'product_staff', 'ops_product']) {
    assert.deepEqual(
      evalRbac({ isSuperAdmin: false, isAdmin: false, isStaff: true, staffRole: role, permissions: {} }),
      { canView: true, canManage: true },
      `Role ${role} must both view staff allotment and manage CTV visibility`
    );
  }
  // Sales (even if permissions.inventory_flights was erroneously set): view=true, manage=FALSE!
  assert.deepEqual(
    evalRbac({ isSuperAdmin: false, isAdmin: true, isStaff: true, staffRole: 'sales', permissions: { inventory_flights: true } }),
    { canView: true, canManage: false },
    'Sales MUST view staff allotment but MUST be blocked from managing CTV visibility'
  );
  assert.deepEqual(
    evalRbac({ isSuperAdmin: false, isAdmin: false, isStaff: true, staffRole: 'sales', permissions: {} }),
    { canView: true, canManage: false },
    'Standard Sales MUST view staff allotment (fixing old canManagePhotos bug)'
  );
  // Manager / Accountant: view=true, manage=FALSE
  assert.deepEqual(
    evalRbac({ isSuperAdmin: false, isAdmin: true, isStaff: true, staffRole: 'manager', permissions: { inventory_flights: true } }),
    { canView: true, canManage: false }
  );
  assert.deepEqual(
    evalRbac({ isSuperAdmin: false, isAdmin: false, isStaff: true, staffRole: 'accountant', permissions: {} }),
    { canView: true, canManage: false }
  );
  // CTV or Pilot CTV Persona (effectiveSession=false): view=false, manage=false
  assert.deepEqual(
    evalRbac({ isSuperAdmin: true, isAdmin: true, staffRole: 'super_admin', permissions: {} }, false),
    { canView: false, canManage: false },
    'CTV / Pilot CTV persona must see neither staff allotment nor visibility controls'
  );

  // Verify BenchmarkHub props & loadSiteContentNow wiring
  assert.match(p4, /canViewPilotAllotment:\s*\(\)\s*=>\s*canViewStaffAllotment\(\)/);
  assert.match(p4, /canManageAllotmentVisibility:\s*\(\)\s*=>\s*canManageAllotmentVisibility\(\)/);
  assert.match(p4, /onUpdateAllotmentConfig:\s*async\s*\(/);
  assert.match(p4, /syncCatalogWriteback\('update_allotment_visibility'/);
  assert.match(p4, /onSaveAllotmentNotes:\s*async\s*\(/);
  assert.match(p4, /syncCatalogWriteback\('update_allotment_notes'/);
  assert.match(p4, /onToggleAllotmentCtvVisibility:\s*async\s*\(/, 'Backward-compatible onToggleAllotmentCtvVisibility must be preserved');
  assert.match(p4, /loadAllotmentHub:\s*async\s*\(\)\s*=>\s*\{\s*const\s+isStaff\s*=\s*canViewStaffAllotment\(\)/);
});

test('v6.11.8 [5/7] SharedBookingRequestModal normalizes activeSalesList via StaffDirectoryRules (hides departed/paused, enforces Lệ Trinh email & Phương Linh phone)', async (t) => {
  const { doc } = setupDom(t);
  const modalMod = await importEsm('src', 'views', 'SharedBookingRequestModal.js');

  const handle = modalMod.openSharedBookingRequestModal({
    entryPoint: 'hotel',
    productTitle: 'Shilla Monogram Đà Nẵng',
    totalVnd: 5200000,
    assignedSalesEmail: 'sales12@timestravel.vn',
    activeSalesList: [
      { name: 'Nguyễn Thị Lệ Trinh', email: 'stale@timestravel.vn', phone: '0912.162.048', active: true },
      { name: 'Nguyễn Thị Phương Linh', email: 'ados@timestravel.vn', phone: '0398.424.077', active: true },
      { name: 'Đặng Thị Xuân', email: 'ddomicehn@timestravel.vn', active: true },
      { name: 'Lê Thị Bích Mai', email: 'mai@timestravel.vn', stableKey: 'HIST:NV024:29', employmentStatus: 'ĐÃ NGHỈ' },
      { name: 'Tạm Nghỉ User', email: 'paused@timestravel.vn', employmentStatus: 'TẠM NGHỈ' }
    ]
  });

  const sel = doc.querySelector('[data-tt-sbm="sales-select"]');
  assert.ok(sel);
  const vals = [...sel.options].map((o) => o.value);
  assert.equal(vals.includes('sales12@timestravel.vn'), true, 'Lệ Trinh must resolve to verified sales12@timestravel.vn');
  assert.equal(vals.includes('stale@timestravel.vn'), false);
  assert.equal(vals.includes('ddomicehn@timestravel.vn'), false, 'Đặng Thị Xuân must be excluded');
  assert.equal(vals.includes('mai@timestravel.vn'), false, 'Lê Thị Bích Mai must be excluded');
  assert.equal(vals.includes('paused@timestravel.vn'), false, 'TẠM NGHỈ staff must be excluded');
  assert.equal(sel.value, 'sales12@timestravel.vn');

  handle.selectSales('ados@timestravel.vn');
  assert.equal(handle.getState().selectedSales.zaloPhone, '0342973982', 'Phương Linh must resolve to verified 0342973982');
  handle.close();
});

test('v6.11.8 [6/7] CompanyContactsConfig, pilot5.js & DesignStudio.js all route staff lists through normalizeDirectoryStaffList', async () => {
  const contacts = await importEsm('src', 'utils', 'CompanyContactsConfig.js');
  const { DEFAULT_COMPANY_DIRECTORY } = await importEsm('src', 'FirestoreCatalog.js');

  const staff = contacts.getNormalizedDirectoryStaff({
    staff: [
      ...DEFAULT_COMPANY_DIRECTORY.staff,
      { name: 'Đặng Thị Xuân', email: 'ddomicehn@timestravel.vn', employmentStatus: 'TẠM NGHỈ' }
    ]
  });
  assert.equal(staff.some((s) => /Đặng Thị Xuân/i.test(s.name)), false);
  assert.equal(staff.find((s) => s.staffId === 'NV007')?.phoneRaw, '0342973982');
  assert.equal(staff.find((s) => s.staffId === 'NV014')?.email, 'sales12@timestravel.vn');
  assert.equal(staff.find((s) => s.staffId === 'NV024')?.roleDisplay, 'Sales · Hà Nội');
  assert.equal(staff.some((s) => /thử\s*việc/i.test(s.roleDisplay)), false);

  const salesOnly = contacts.getVerifiedSalesContacts(DEFAULT_COMPANY_DIRECTORY);
  assert.ok(salesOnly.length > 0);
  assert.equal(salesOnly.every((s) => Boolean(s.email) && s.groupKey === 'sales_product'), true);

  const pilot5Src = readText('assets', 'pilot5.js');
  assert.match(pilot5Src, /import\s*\{[^}]*normalizeDirectoryStaffList[^}]*\}\s*from\s*'\.\.\/src\/utils\/StaffDirectoryRules\.js'/);
  assert.match(pilot5Src, /normalizeDirectoryStaffList\(staff,/);

  const dsSrc = readText('src', 'views', 'DesignStudio.js');
  assert.match(dsSrc, /import\s*\{[^}]*normalizeDirectoryStaffList[^}]*\}\s*from\s*'\.\.\/utils\/StaffDirectoryRules\.js'/);
  assert.match(dsSrc, /const\s+dirStaff\s*=\s*normalizeDirectoryStaffList\(/);
});

test('v6.11.8 [7/7] Hygiene across all 7 owned files: Zero Unicode Emoji, Zero External CDN, Zero legacy github.io domain', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const owned = [
    ['assets', 'prompt4.js'],
    ['assets', 'prompt4.css'],
    ['assets', 'pilot5.js'],
    ['src', 'views', 'SharedBookingRequestModal.js'],
    ['src', 'views', 'DesignStudio.js'],
    ['src', 'utils', 'CompanyContactsConfig.js'],
    ['tests', 'v6118_directory_ui.test.cjs']
  ];
  for (const rel of owned) {
    const src = readText(...rel);
    const label = rel.join('/');
    assert.equal(emojiRx.test(src), false, `Disallowed Unicode emoji in ${label}`);
    assert.equal(cdnRx.test(src), false, `Disallowed external CDN in ${label}`);
    if (rel[0] !== 'tests') {
      assert.equal(/github\.io/i.test(src), false, `Legacy github.io domain in ${label}`);
    }
  }
});
