'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const { Window } = __pHappyDom();

test('v6.8 Wave 0 [1/9]: edgeAuth revokes MAIHAIDANG, enables TIMES160120 quick access, guards FORBIDDEN_PRICE_SHEET_ID, staffCode & OWASP cell sanitizer', async () => {
  const {
    REVOKED_ACCESS_CODES,
    DEFAULT_QUICK_ACCESS_CODE,
    DEFAULT_PUBLIC_SIGNUP_CODE,
    FORBIDDEN_PRICE_SHEET_ID,
    isForbiddenTargetSheetId,
    matchShortAccessCode,
    deriveStaffCodeFromEmail,
    deriveLegacyStaffCode7FromEmail,
    normalizeStaffCodeInput,
    isValidStaffCodeFormat,
    sanitizeSpreadsheetCell,
    maskPhoneForSheet,
    sha256HexEdge
  } = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));

  assert.equal(REVOKED_ACCESS_CODES.includes('MAIHAIDANG'), true);
  assert.equal(REVOKED_ACCESS_CODES.includes('TIMES160120'), true);
  assert.equal(DEFAULT_QUICK_ACCESS_CODE, 'TIMESTRAVEL2027');
  assert.equal(DEFAULT_PUBLIC_SIGNUP_CODE, '');
  assert.equal(FORBIDDEN_PRICE_SHEET_ID, '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY');

  // Hard-block revoked codes even if explicitly active in config.codes
  const cfgWithMai = {
    epoch: 3,
    codes: {
      MAIHAIDANG: { group: 'legacy', status: 'active' },
      TIMES160120: { group: 'quick', status: 'active' },
      TT2026: { group: 'general', status: 'active' }
    }
  };
  assert.equal(matchShortAccessCode('MAIHAIDANG', cfgWithMai), null);
  assert.equal(matchShortAccessCode('  maihaidang ', cfgWithMai), null);
  assert.equal(matchShortAccessCode('TIMES160120', cfgWithMai), null);

  // Case-insensitive current quick access code when not revoked
  for (const variant of [DEFAULT_QUICK_ACCESS_CODE, DEFAULT_QUICK_ACCESS_CODE.toLowerCase(), '  TiMeStRaVeL2027  ']) {
    const matched = matchShortAccessCode(variant, cfgWithMai);
    assert.deepEqual(matched, {
      code: DEFAULT_QUICK_ACCESS_CODE,
      group: 'quick',
      status: 'active',
      epoch: 3,
      quickCodeEpoch: 2,
      isQuickCode: true
    });
  }

  // Explicit revoke of current quick access code in config.codes blocks it
  const cfgRevokedQuick = {
    epoch: 4,
    codes: { [DEFAULT_QUICK_ACCESS_CODE]: { group: 'quick', status: 'revoked' } }
  };
  assert.equal(matchShortAccessCode(DEFAULT_QUICK_ACCESS_CODE.toLowerCase(), cfgRevokedQuick), null);

  // Forbidden sheet guard (raw ID, full URL, and SHA-256 hash)
  assert.equal(await isForbiddenTargetSheetId(FORBIDDEN_PRICE_SHEET_ID), true);
  assert.equal(await isForbiddenTargetSheetId(`https://docs.google.com/spreadsheets/d/${FORBIDDEN_PRICE_SHEET_ID}/edit#gid=0`), true);
  const hash = await sha256HexEdge(FORBIDDEN_PRICE_SHEET_ID);
  assert.equal(await isForbiddenTargetSheetId(hash), true);
  assert.equal(await isForbiddenTargetSheetId('1SafeInternalCtvSheetId9876543210'), false);

  // Staff code derivation & validation (v6.8.4 The 13: exact 7-char canonical + hidden 8-char legacy alias, no auto-pad)
  assert.equal(deriveStaffCodeFromEmail('op@timestravel.vn'), 'NGOCBIC');
  assert.equal(deriveStaffCodeFromEmail('ceo@timestravel.vn'), 'PHAMHUY');
  assert.equal(deriveStaffCodeFromEmail('book.timestravel@gmail.com'), 'BOOKTIM');
  assert.equal(deriveLegacyStaffCode7FromEmail('book.timestravel@gmail.com'), 'BOOKTIM');
  assert.equal(deriveStaffCodeFromEmail('sales08@timestravel.vn'), 'SALES08');
  assert.equal(deriveStaffCodeFromEmail('a@timestravel.vn'), '');
  assert.equal(deriveStaffCodeFromEmail(''), '');

  assert.equal(normalizeStaffCodeInput('  sAles08 '), 'SALES08');
  assert.equal(isValidStaffCodeFormat('op'), true);
  assert.equal(isValidStaffCodeFormat('SALES_08-A'), true);
  assert.equal(isValidStaffCodeFormat('A'), false);
  assert.equal(isValidStaffCodeFormat('BAD CODE!'), false);

  // OWASP Formula Injection & phone masking
  assert.equal(sanitizeSpreadsheetCell('=HYPERLINK("http://evil")'), "'=HYPERLINK(\"http://evil\")");
  assert.equal(sanitizeSpreadsheetCell('+1+1'), "'+1+1");
  assert.equal(sanitizeSpreadsheetCell('-2+3'), "'-2+3");
  assert.equal(sanitizeSpreadsheetCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(sanitizeSpreadsheetCell('Line1\r\nLine2\tTab'), 'Line1 Line2 Tab');
  assert.equal(sanitizeSpreadsheetCell('A'.repeat(300), { maxLen: 20 }).length, 20);
  assert.equal(maskPhoneForSheet('0969.024.222'), '096***4222');
  assert.equal(maskPhoneForSheet('+84 969 024 222'), '096***4222');
});

test('v6.8 Wave 0 [2/9]: FirestoreCatalog _patchDoc merge/updateMask Zero-Wipe, 7-group staff directory (PA 4B), loyalty helpers & Edge adapters', async () => {
  const {
    FirestoreCatalog,
    DEFAULT_COMPANY_DIRECTORY,
    PORTAL_STAFF_GROUPS_V68,
    getPortalStaffDirectoryV68,
    sortStaffPortal7,
    DEFAULT_LOYALTY_CONFIG,
    computeRoomNights,
    resolveCtvTier
  } = await import(__pUrl('src', 'FirestoreCatalog.js'));

  // 1. DEFAULT_COMPANY_DIRECTORY kept at 20 records for v3_5 / v64 backwards compat
  assert.equal(DEFAULT_COMPANY_DIRECTORY.staff.length, 20);

  // 2. 7-group staff directory v6.8
  assert.equal(PORTAL_STAFF_GROUPS_V68.length, 7);
  assert.deepEqual(
    PORTAL_STAFF_GROUPS_V68.map((g) => g.key),
    ['founder', 'sales', 'ops', 'hanoi_manager', 'accounting', 'back_office', 'ceo']
  );

  const staffWithDupHoa = [
    ...DEFAULT_COMPANY_DIRECTORY.staff,
    { name: 'Ngọc Hoa', role: 'Phòng Sản phẩm', phone: '', email: '' }
  ];
  const activeV68 = getPortalStaffDirectoryV68(staffWithDupHoa);
  // Departed Đặng Thị Xuân hidden by default
  assert.equal(activeV68.some((s) => /đặng\s+thị\s+xuân/i.test(s.name)), false);
  // Founder first, CEO last
  assert.match(activeV68[0].name, /Mai Khánh Linh/);
  assert.equal(activeV68[0].portalGroupKey, 'founder');
  assert.match(activeV68[activeV68.length - 1].name, /Phạm Quang Huy/);
  assert.equal(activeV68[activeV68.length - 1].portalGroupKey, 'ceo');

  // Bùi Thị Thúy Chinh immediately before Kế toán (Nguyễn Thị Lan Anh)
  const idxChinh = activeV68.findIndex((s) => /Bùi Thị Thúy Chinh/i.test(s.name));
  const idxLanAnh = activeV68.findIndex((s) => /Nguyễn Thị Lan Anh/i.test(s.name));
  assert.ok(idxChinh > 0 && idxLanAnh === idxChinh + 1, 'Bùi Thị Thúy Chinh must appear immediately before Kế toán');

  // Hồng Hoa / Ngọc Hoa merged into 1 single profile under Sales -> product_team
  const hoaMatches = activeV68.filter((s) => /Hồng Hoa|Ngọc Hoa/i.test(s.name));
  assert.equal(hoaMatches.length, 1);
  assert.equal(hoaMatches[0].name, 'Nguyễn Thị Hồng Hoa (Ngọc Hoa)');
  assert.equal(hoaMatches[0].email, 'sales08@timestravel.vn');
  assert.equal(hoaMatches[0].portalGroupKey, 'sales');
  assert.equal(hoaMatches[0].portalSubGroup, 'product_team');

  // Ngô Thị Minh & Huỳnh Thị Hà Nhân added under Sales with ZERO fabricated phone/email/staffCode
  for (const targetName of ['Ngô Thị Minh', 'Huỳnh Thị Hà Nhân']) {
    const rec = activeV68.find((s) => s.name === targetName);
    assert.ok(rec, `${targetName} must be present`);
    assert.equal(rec.portalGroupKey, 'sales');
    assert.equal(rec.portalSubGroup, 'nv_sales');
    assert.equal(rec.phone, '');
    assert.equal(rec.zaloPhone, '');
    assert.equal(rec.email, '');
    assert.equal(rec.staffCode, '');
  }

  // sortStaffPortal7 preserves exact order even from reversed input
  const resorted = sortStaffPortal7([...activeV68].reverse());
  assert.deepEqual(resorted.map((s) => s.name), activeV68.map((s) => s.name));

  // includeDeparted reveals Đặng Thị Xuân marked departed & staffCode disabled
  const allV68 = getPortalStaffDirectoryV68(DEFAULT_COMPANY_DIRECTORY.staff, { includeDeparted: true });
  const xuan = allV68.find((s) => /Đặng Thị Xuân/i.test(s.name));
  assert.ok(xuan);
  assert.equal(xuan.departed, true);
  assert.equal(xuan.active, false);
  assert.equal(xuan.staffCode, '');
  assert.equal(xuan.revokedStaffCode, 'DDOMICEH');
  assert.deepEqual(xuan.revokedStaffCodes, ['DDOMICEH', 'DDOMICE']);

  // 3. Loyalty pure helpers
  assert.equal(DEFAULT_LOYALTY_CONFIG.pointsPerRoomNight, 1);
  assert.equal(DEFAULT_LOYALTY_CONFIG.pointValueVnd, 1000);
  assert.equal(computeRoomNights('2026-12-23', '2026-12-26', 2), 6);
  assert.equal(computeRoomNights('2026-12-26', '2026-12-23', 2), 0);
  assert.equal(resolveCtvTier(0).key, 'SILVER');
  assert.equal(resolveCtvTier(99).key, 'SILVER');
  assert.equal(resolveCtvTier(100).key, 'GOLD');
  assert.equal(resolveCtvTier(499).key, 'GOLD');
  assert.equal(resolveCtvTier(500).key, 'DIAMOND');

  // 4. _patchDoc merge / updateMask + Edge-First Adapter calls + mediaRev preservation
  const calls = [];
  const cat = new FirestoreCatalog({
    projectId: 'timestravelctv',
    edgeBase: '/api/catalog-edge',
    roleplay: true,
    fetcher: async (url, init) => {
      calls.push({ url: String(url), method: init?.method || 'GET', credentials: init?.credentials, body: init?.body });
      if (String(url).includes('/api/hotel-media')) {
        return new Response(JSON.stringify({ ok: true, mediaRev: 'mrev-99', entry: { mediaRev: 'mrev-99' } }), { status: 200 });
      }
      if (String(url).includes('/api/loyalty-ledger')) {
        return new Response(JSON.stringify({ ok: true, summary: { usablePoints: 12 } }), { status: 200 });
      }
      if (String(url).includes('/api/ctv-export')) {
        return new Response(JSON.stringify({ ok: true, exported: 5 }), { status: 200 });
      }
      if (String(url).includes('/api/ctv-register')) {
        return new Response(JSON.stringify({ ok: true, approvalStatus: 'APPROVED' }), { status: 200 });
      }
      if (String(url).includes('type=public_bundle')) {
        return new Response(JSON.stringify({
          ok: true,
          design: { hotelMedia: { 'ks-1': { thumbnail: 'https://example.com/1.jpg', mediaRev: 1734567890 } } },
          deals: [], inventory: [], landtours: [], tickets: []
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ fields: {} }), { status: 200 });
    }
  });

  await cat._patchDoc('portal_ctv_accounts/u1', { fullName: 'CTV A', phone: '0909123456' }, 'tok-1', { merge: true });
  const patchCall = calls.find((c) => c.method === 'PATCH');
  assert.ok(patchCall.url.includes('updateMask.fieldPaths=fullName'));
  assert.ok(patchCall.url.includes('updateMask.fieldPaths=phone'));

  const hmRes = await cat.patchHotelMediaEntry('ks-1', { orderedUrls: ['https://example.com/a.jpg'] }, 'tok-1');
  assert.equal(hmRes.viaEdge, true);
  assert.equal(hmRes.mediaRev, 'mrev-99');

  const regRes = await cat.registerCtvAccountEdge({ email: 'a@b.com', staffCode: 'SALES08' }, 'tok-1');
  assert.equal(regRes.approvalStatus, 'APPROVED');

  const loyRes = await cat.fetchLoyaltyHeaderSummary('tok-1');
  assert.equal(loyRes.summary.usablePoints, 12);

  await cat.fetchLoyaltyCtvDetail('tok-1');
  await cat.fetchLoyaltyAdminOverview('tok-1');
  await cat.reconcileAndCreditOrderEdge({ orderId: 'o1' }, 'tok-1');
  await cat.reverseOrderLoyaltyEdge({ orderId: 'o1' }, 'tok-1');
  await cat.saveLoyaltyConfigEdge(DEFAULT_LOYALTY_CONFIG, 'tok-1');
  await cat.approveSalesRewardEdge({ rewardId: 'r1' }, 'tok-1');
  await cat.markNotificationsReadEdge({}, 'tok-1');
  await cat.provisionRoleplayCtvAdminEdge({}, 'tok-1');
  const expRes = await cat.exportCtvDirectoryEdge({}, 'tok-1');
  assert.equal(expRes.exported, 5);

  // roleplay=true forces credentials: 'omit' on edge calls
  const edgeCalls = calls.filter((c) => c.url.startsWith('/api/'));
  assert.ok(edgeCalls.length >= 10);
  for (const ec of edgeCalls) {
    assert.equal(ec.credentials, 'omit', `Roleplay edge call ${ec.url} must use credentials: omit`);
  }

  // fetchPublicContent preserves mediaRev as string
  const pub = await cat.fetchPublicContent({ idToken: 'tok-1', force: true });
  assert.equal(pub.design.hotelMedia['ks-1'].mediaRev, '1734567890');
});

test('v6.8 Wave 0 [3/9]: RequestClient isolates roleplay appName, uses getApps/getAuth/setPersistence (0 initializeAuth), skips refreshEdgeSession & forces credentials:omit', async () => {
  const { RequestClient } = await import(__pUrl('src', 'RequestClient.js'));
  const rcSrc = fs.readFileSync(__pRepo('src', 'RequestClient.js'), 'utf8');
  assert.equal(/\binitializeAuth\b/.test(rcSrc), false, 'RequestClient MUST NEVER call initializeAuth');

  const initCalls = [];
  const persistCalls = [];
  const transportCalls = [];
  const fakeApps = [];
  const fakeSdkLoader = async (name) => {
    if (name === 'firebase-app.js') {
      return {
        getApps: () => fakeApps,
        initializeApp: (cfg, appName) => {
          const app = { name: appName, cfg };
          fakeApps.push(app);
          initCalls.push(appName);
          return app;
        }
      };
    }
    return {
      browserLocalPersistence: 'LOCAL',
      browserSessionPersistence: 'SESSION',
      inMemoryPersistence: 'MEMORY',
      getAuth: (app) => ({ app, currentUser: { getIdToken: async () => 'rp-tok' } }),
      setPersistence: async (_auth, p) => { persistCalls.push(p); },
      signOut: async () => {}
    };
  };

  const rc = new RequestClient(
    { app: { apiKey: 'k', projectId: 'timestravelctv', authDomain: 'ctv.timestravel.vn' }, url: 'https://example.com' },
    () => '',
    async (url, init) => {
      transportCalls.push({ url, init });
      return new Response(JSON.stringify({ ok: true, updated: false }), { status: 200 });
    },
    { sdkLoader: fakeSdkLoader, appName: 'TimesTravelCTV-Roleplay', roleplay: true }
  );

  assert.equal(rc.remember, false);
  await rc.boot({ remember: true }); // roleplay overrides remember=true
  assert.deepEqual(initCalls, ['TimesTravelCTV-Roleplay']);
  assert.deepEqual(persistCalls, ['SESSION']);

  // refreshEdgeSession is a no-op in roleplay mode
  const refreshed = await rc.refreshEdgeSession();
  assert.equal(refreshed, null);
  assert.equal(transportCalls.length, 0);

  // syncAdminClaimsEdge enforces credentials: 'omit'
  await rc.syncAdminClaimsEdge();
  assert.equal(transportCalls.length, 1);
  assert.equal(transportCalls[0].init.credentials, 'omit');
});

test('v6.8 Wave 0 [4/9]: HotelPhotoStandards enforces 4-level precedence (mediaDoc.orderedUrls latest mediaRev -> hm.orderedUrls -> pinnedOrder -> base)', async () => {
  const { resolveOrderedHotelPhotos } = await import(__pUrl('src', 'utils', 'HotelPhotoStandards.js'));

  const baseDrive = [
    { id: 'f1', url: 'https://lh3.googleusercontent.com/d/1111111111111111=w1600' },
    { id: 'f2', url: 'https://lh3.googleusercontent.com/d/2222222222222222=w1600' },
    { id: 'f3', url: 'https://lh3.googleusercontent.com/d/3333333333333333=w1600' }
  ];

  // Level 1: mediaDoc.orderedUrls with newer mediaRev wins over stale hm.orderedUrls
  const l1 = resolveOrderedHotelPhotos({
    hm: {
      mediaRev: 100,
      orderedUrls: [baseDrive[0].url, baseDrive[1].url, baseDrive[2].url]
    },
    mediaDoc: {
      mediaRev: 200,
      drivePhotos: baseDrive,
      orderedUrls: [baseDrive[2].url, baseDrive[0].url, baseDrive[1].url],
      pinnedOrder: ['f1', 'f2', 'f3']
    }
  });
  assert.deepEqual(l1.map((p) => p.id), ['f3', 'f1', 'f2']);

  // Level 1b: Slimmed hm (no orderedUrls) uses mediaDoc.orderedUrls
  const l1b = resolveOrderedHotelPhotos({
    hm: { thumbnail: baseDrive[1].url, mediaRev: 200 },
    mediaDoc: {
      mediaRev: 200,
      drivePhotos: baseDrive,
      orderedUrls: [baseDrive[1].url, baseDrive[2].url, baseDrive[0].url]
    }
  });
  assert.deepEqual(l1b.map((p) => p.id), ['f2', 'f3', 'f1']);

  // Level 2: Legacy v6.7 hm.orderedUrls wins over mediaDoc.pinnedOrder & coverId
  const l2 = resolveOrderedHotelPhotos({
    hm: { orderedUrls: [baseDrive[1].url, baseDrive[0].url, baseDrive[2].url] },
    mediaDoc: { drivePhotos: baseDrive, pinnedOrder: ['f3', 'f2', 'f1'], coverId: 'f3' }
  });
  assert.deepEqual(l2.map((p) => p.id), ['f2', 'f1', 'f3']);

  // Level 3: mediaDoc.pinnedOrder + coverId wins over base
  const l3 = resolveOrderedHotelPhotos({
    hm: {},
    mediaDoc: { drivePhotos: baseDrive, pinnedOrder: ['f2', 'f3', 'f1'], coverId: 'f3' }
  });
  assert.deepEqual(l3.map((p) => p.id), ['f3', 'f2', 'f1']);

  // Level 4: Base order fallback
  const l4 = resolveOrderedHotelPhotos({ hm: {}, mediaDoc: { drivePhotos: baseDrive } });
  assert.deepEqual(l4.map((p) => p.id), ['f1', 'f2', 'f3']);
});

test('v6.8 Wave 0 [5/9]: FontRegistry (10 fonts, aliases, lazy @font-face) + 32 verified binary wOF2 files matching manifest.json <= 750 KB', async () => {
  const {
    VN_FONT_CATALOG,
    LEGACY_FONT_ALIASES,
    resolveFontFamilyStack,
    collectDesignFontTokens,
    ensureFontsLoaded
  } = await import(__pUrl('src', 'utils', 'FontRegistry.js'));

  assert.equal(VN_FONT_CATALOG.length, 10);
  assert.deepEqual(
    VN_FONT_CATALOG.map((f) => f.id),
    ['be_vietnam_pro', 'playfair_display', 'inter', 'lora', 'montserrat', 'merriweather', 'roboto', 'nunito', 'georgia', 'mono']
  );
  assert.equal(LEGACY_FONT_ALIASES.default, 'be_vietnam_pro');
  assert.equal(LEGACY_FONT_ALIASES.serif, 'playfair_display');
  assert.equal(LEGACY_FONT_ALIASES.rounded, 'nunito');
  assert.match(resolveFontFamilyStack('serif'), /Playfair Display/);
  assert.match(resolveFontFamilyStack('rounded'), /Nunito/);
  assert.match(resolveFontFamilyStack('mono'), /monospace/);

  const used = collectDesignFontTokens({
    homeBanners: [{ fieldStyles: { title: { fontFamily: 'playfair_display' }, badge: { fontFamily: 'georgia' } } }],
    heroSlides: [{ fieldStyles: { title: { fontFamily: 'rounded' } } }],
    layerOverrides: { groups: { g1: { fontFamily: 'inter' } }, items: { i1: { fontFamily: 'mono' } } }
  });
  assert.deepEqual(used.sort(), ['inter', 'nunito', 'playfair_display']);

  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  try {
    // Empty tokens -> 0 rules injected
    assert.deepEqual(ensureFontsLoaded([], win.document), []);
    assert.equal(win.document.getElementById('tt-lazy-fonts'), null);

    // Load only 2 fonts -> only those 2 @font-face sets injected, 0 Google Fonts CDN
    const loaded = ensureFontsLoaded(['lora', 'montserrat', 'georgia'], win.document);
    assert.deepEqual(loaded.sort(), ['lora', 'montserrat']);
    const styleEl = win.document.getElementById('tt-lazy-fonts');
    assert.ok(styleEl);
    assert.match(styleEl.textContent, /\.\/assets\/vendor\/fonts\/lora-400-vietnamese\.woff2/);
    assert.match(styleEl.textContent, /\.\/assets\/vendor\/fonts\/montserrat-700-latin\.woff2/);
    assert.equal(styleEl.textContent.includes('fonts.googleapis.com'), false);
    assert.equal(styleEl.textContent.includes('fonts.gstatic.com'), false);
  } finally {
    win.close();
  }

  // Verify all 32 binary WOFF2 files on disk against manifest.json (INV-8)
  const fontsDir = __pRepo('assets', 'vendor', 'fonts');
  const manifest = JSON.parse(fs.readFileSync(path.join(fontsDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.fileCount, 32);
  assert.equal(manifest.files.length, 32);
  let totalBytes = 0;
  for (const entry of manifest.files) {
    const filePath = path.join(fontsDir, entry.file);
    assert.ok(fs.existsSync(filePath), `Missing font file: ${entry.file}`);
    const buf = fs.readFileSync(filePath);
    assert.equal(buf.subarray(0, 4).toString('hex'), '774f4632', `${entry.file} must start with wOF2 magic bytes`);
    assert.equal(buf.length, entry.bytes, `${entry.file} byte size mismatch`);
    const actualSha = crypto.createHash('sha256').update(buf).digest('hex');
    assert.equal(actualSha, entry.sha256, `${entry.file} SHA-256 mismatch`);
    totalBytes += buf.length;
  }
  assert.equal(totalBytes, manifest.totalBytes);
  assert.ok(totalBytes <= 750 * 1024, `Total WOFF2 bytes (${totalBytes}) must be <= 750 KB`);
});

test('v6.8 Wave 0 [6/9]: DateRangePicker keeps 2 sr-only proxies, enforces toDate > fromDate, auto-closes on tap 2 & restores on Cancel/outside click', async () => {
  const {
    diffCalendarNights,
    formatCompactRangeLabel,
    mountDateRangePicker
  } = await import(__pUrl('src', 'utils', 'DateRangePicker.js'));

  assert.equal(diffCalendarNights('2026-12-23', '2026-12-25'), 2);
  assert.equal(diffCalendarNights('2026-12-25', '2026-12-23'), 0);
  assert.equal(formatCompactRangeLabel('2026-12-23', '2026-12-25'), '23/12 → 25/12 · 2 đêm');
  assert.equal(formatCompactRangeLabel('', ''), 'Chọn ngày nhận – trả phòng');

  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const changes = [];
    const picker = mountDateRangePicker(host, {
      doc: win.document,
      fromDate: '2026-12-20',
      toDate: '2026-12-22',
      fromInputAttrs: { id: 'ci' },
      toInputAttrs: { id: 'co', 'data-combo-to': '1' },
      onChange: (r) => changes.push(r)
    });

    // Proxy inputs present & compatible with v6.6
    assert.equal(win.document.getElementById('ci'), picker.fromInput);
    assert.equal(win.document.getElementById('co'), picker.toInput);
    assert.equal(picker.fromInput.type, 'date');
    assert.equal(picker.toInput.getAttribute('aria-hidden'), 'true');
    assert.equal(picker.fromInput.classList.contains('sr-only'), true);

    // Open -> tap 23 -> tap 20 (<= 23, must NOT commit invalid range) -> tap Cancel -> restores 20..22
    picker.open();
    host.querySelector('[data-date="2026-12-23"]').click();
    host.querySelector('[data-date="2026-12-20"]').click();
    assert.equal(changes.length, 0, 'Tapping date <= check-in must restart check-in instead of committing');
    host.querySelector('.tt-drp-cancel').click();
    assert.deepEqual(picker.getRange(), { fromDate: '2026-12-20', toDate: '2026-12-22', nights: 2 });

    // Open -> tap 23 -> tap 26 -> commits & auto-closes
    picker.open();
    host.querySelector('[data-date="2026-12-23"]').click();
    host.querySelector('[data-date="2026-12-26"]').click();
    assert.equal(host.querySelector('.tt-drp-popover').hidden, true);
    assert.deepEqual(picker.getRange(), { fromDate: '2026-12-23', toDate: '2026-12-26', nights: 3 });
    assert.equal(picker.fromInput.value, '2026-12-23');
    assert.equal(picker.toInput.value, '2026-12-26');
    assert.equal(changes.length, 1);
    assert.equal(host.querySelector('.tt-drp-label').textContent, '23/12 → 26/12 · 3 đêm');

    picker.destroy();
  } finally {
    win.close();
  }
});

test('v6.8 Wave 0 [7/9]: CurrencyMarkupInput formats 1.000.000đ, steps presets stopping at bounds & preserves custom typed 700.000đ', async () => {
  const {
    formatVndDot,
    parseVndInput,
    MARKUP_PRESETS_ROOM,
    MARKUP_PRESETS_TICKET,
    mountCurrencyMarkupInput
  } = await import(__pUrl('src', 'utils', 'CurrencyMarkupInput.js'));

  assert.equal(formatVndDot(1000000), '1.000.000đ');
  assert.equal(formatVndDot(0), '0đ');
  assert.equal(formatVndDot(700000), '700.000đ');
  assert.equal(parseVndInput('1.000.000đ'), 1000000);
  assert.equal(parseVndInput('', { allowEmpty: true }), null);
  assert.equal(parseVndInput('', { allowEmpty: false }), 0);
  assert.deepEqual([...MARKUP_PRESETS_ROOM], [0, 50000, 100000, 200000, 300000, 500000]);
  assert.deepEqual([...MARKUP_PRESETS_TICKET], [0, 20000, 50000, 100000, 200000]);

  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  try {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const seen = [];
    const ctrl = mountCurrencyMarkupInput(host, {
      doc: win.document,
      value: 0,
      presets: MARKUP_PRESETS_ROOM,
      onChange: (v) => seen.push(v)
    });

    assert.equal(ctrl.input.value, '0đ');
    // Step down at min (0) stays at 0 (no wrap to 500000!)
    host.querySelector('[data-cmi-step="down"]').click();
    assert.equal(ctrl.getValue(), 0);

    // Step up through presets & stop at 500000 (no wrap to 0!)
    const upBtn = host.querySelector('[data-cmi-step="up"]');
    for (let i = 0; i < 10; i++) upBtn.click();
    assert.equal(ctrl.getValue(), 500000);
    assert.equal(ctrl.input.value, '500.000đ');

    // Type custom value 700000 outside presets -> preserved verbatim as 700.000đ
    ctrl.input.value = '700000';
    ctrl.input.dispatchEvent(new win.Event('input', { bubbles: true }));
    assert.equal(ctrl.getValue(), 700000);
    assert.equal(ctrl.input.value, '700.000đ');

    // Open dropdown & click 200.000đ preset
    ctrl.input.click();
    assert.equal(host.querySelector('.tt-cmi-menu').hidden, false);
    host.querySelector('[data-cmi-preset="200000"]').click();
    assert.equal(ctrl.getValue(), 200000);
    assert.equal(host.querySelector('.tt-cmi-menu').hidden, true);

    ctrl.destroy();
  } finally {
    win.close();
  }
});

test('v6.8 Wave 0 [8/9]: TicketCatalogNormalizer blocks date prices (5012026/15012026), preserves 1012000/500000, Fansipan Cable Car priority, 1 card/park & idempotent', async () => {
  const {
    stripDateTokensBeforePriceParse,
    isDateMasqueradingAsPrice,
    canonicalParkGroupKey,
    pickTicketCardFromPrice,
    normalizeTicketsCatalogV68
  } = await import(__pUrl('src', 'utils', 'TicketCatalogNormalizer.js'));

  assert.equal(stripDateTokensBeforePriceParse('Vé Bà Nà (Update 05/01/2026)'), 'Vé Bà Nà');
  assert.equal(isDateMasqueradingAsPrice(5012026), true);
  assert.equal(isDateMasqueradingAsPrice(15012026), true);
  assert.equal(isDateMasqueradingAsPrice(1012000), false);
  assert.equal(isDateMasqueradingAsPrice(500000), false);
  assert.equal(isDateMasqueradingAsPrice(850000), false);

  const rawTickets = [
    {
      id: 'tk-fs-1',
      title: 'Sun World Fansipan Legend (Update 05/01/2026)',
      destination: 'Sa Pa',
      shortDesc: 'Vé QR code qua cổng trực tiếp, xuất vé nhanh — KHÔNG hoàn/hủy/đổi.',
      prices: [
        { label: 'Tàu hỏa leo núi Mường Hoa', retailPrice: 200000, agencyPrice: 180000 },
        { label: 'Buffet trưa Vân Sam', retailPrice: 300000, agencyPrice: 270000 },
        { label: 'Cáp treo khứ hồi người lớn (Update 05/01/2026)', retailPrice: 5012026, agencyPrice: 5012026 },
        { label: 'Cáp treo khứ hồi người lớn', retailPrice: 850000, agencyPrice: 800000 }
      ]
    },
    {
      id: 'tk-fs-2',
      title: 'Vé Cáp treo Fansipan (Sa Pa)',
      destination: 'Sa Pa',
      prices: [
        { label: 'Cáp treo khứ hồi trẻ em', retailPrice: 600000, agencyPrice: 550000 }
      ]
    },
    {
      id: 'tk-bn-1',
      title: 'Sun World Bà Nà Hills',
      destination: 'Đà Nẵng',
      prices: [
        { label: 'Vé cáp treo NL', retailPrice: 1012000, agencyPrice: 1012000 },
        { label: 'Lỗi ngày', retailPrice: 15012026, agencyPrice: 15012026 }
      ]
    }
  ];

  assert.equal(canonicalParkGroupKey(rawTickets[0]), canonicalParkGroupKey(rawTickets[1]));
  const once = normalizeTicketsCatalogV68(rawTickets);
  const twice = normalizeTicketsCatalogV68(once);
  assert.deepEqual(twice, once, 'normalizeTicketsCatalogV68 must be strictly idempotent');

  // 2 Fansipan cards merged into 1 + 1 Ba Na card = 2 cards total
  assert.equal(once.length, 2);
  const fsCard = once.find((t) => t.parkGroupKey === 'sunworld_fansipan');
  assert.ok(fsCard);
  assert.equal(fsCard.shortDesc, '', 'Boilerplate QR/no-refund text must be stripped');
  assert.equal(fsCard.prices.some((p) => p.agencyPrice === 5012026), false);
  // Fansipan cardFromPrice picks Cable Car (550000), NOT Muong Hoa (180000) or Buffet (270000)
  assert.equal(pickTicketCardFromPrice(fsCard), 550000);
  assert.equal(fsCard.cardFromPrice, 550000);

  const bnCard = once.find((t) => t.parkGroupKey === 'sunworld_ba_na_hills');
  assert.equal(bnCard.prices.length, 1);
  assert.equal(bnCard.prices[0].agencyPrice, 1012000);
});

test('v6.8 Wave 0 [9/9]: firestore.rules security patches + sw.js 4 new URLs + Zero-Emoji across all Wave 0 files', () => {
  const rulesRaw = fs.readFileSync(__pWork('RC6', 'SOURCE-PRIVATE', 'firebase', 'firestore.rules'), 'utf8');
  const activeRules = rulesRaw.split(/\r?\n/).filter((l) => !l.trim().startsWith('//')).join('\n');

  // 4 v6.8 security fixes
  assert.match(activeRules, /match\s+\/portal_ctv_accounts\/\{uid\}[\s\S]*?allow\s+list:[\s\S]*?isVerifiedStaff\(\)\s*&&\s*resource\.data\.get\('assignedSalesEmail',\s*''\)\s*==\s*authEmail\(\)/);
  assert.match(activeRules, /match\s+\/portal_orders\/\{orderId\}[\s\S]*?allow\s+create:\s*if\s+isApprovedPortalViewer\(\)[\s\S]*?status',\s*''\)\s*==\s*'Mới nhận'[\s\S]*?paymentReconciled',\s*false\)\s*==\s*false/);
  assert.match(activeRules, /match\s+\/portal_orders\/\{orderId\}[\s\S]*?allow\s+update:[\s\S]*?'paymentReconciled'[\s\S]*?'Hoàn tất'/);
  for (const col of [
    'portal_ctv_rewards',
    'portal_loyalty_ledger',
    'portal_loyalty_config',
    'portal_sales_rewards',
    'portal_staff_codes',
    'portal_notifications'
  ]) {
    assert.match(activeRules, new RegExp(`match\\s+\\/${col}\\/\\{[^}]+\\}[\\s\\S]*?allow\\s+write:\\s*if\\s+false;`), `${col} must hard-lock allow write: if false`);
  }

  // sw.js registers the 4 new Wave 0 modules and keeps v6.7-pro-1 / 6.7.0
  const swSrc = fs.readFileSync(__pRepo('sw.js'), 'utf8');
  for (const u of [
    './src/utils/FontRegistry.js',
    './src/utils/DateRangePicker.js',
    './src/utils/CurrencyMarkupInput.js',
    './src/utils/TicketCatalogNormalizer.js'
  ]) {
    assert.ok(swSrc.includes(`'${u}'`), `sw.js must include ${u}`);
  }
  const ver = JSON.parse(fs.readFileSync(__pRepo('version.json'), 'utf8')).version;
  const mm = ver.split('.').slice(0, 2).join('.');
  assert.ok(swSrc.includes(`CACHE_PREFIX+'v${mm}-pro-1'`));
  assert.ok(swSrc.includes(`VENDOR_CACHE='timestravel-ctv-vendor-v${ver}'`));

  // Zero-Emoji check across Wave 0 JS files
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  for (const rel of [
    'functions/_lib/edgeAuth.js',
    'src/FirestoreCatalog.js',
    'src/RequestClient.js',
    'src/utils/HotelPhotoStandards.js',
    'src/utils/FontRegistry.js',
    'src/utils/DateRangePicker.js',
    'src/utils/CurrencyMarkupInput.js',
    'src/utils/TicketCatalogNormalizer.js',
    'scripts/fetch_vn_fonts_vendor.mjs'
  ]) {
    const content = fs.readFileSync(__pRepo(rel), 'utf8');
    assert.equal(emojiRx.test(content), false, `Disallowed emoji found in ${rel}`);
  }
});
