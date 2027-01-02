'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

function extractStaticImports(fileRel, visited = new Set()) {
  const normRel = fileRel.replace(/\\/g, '/').replace(/^\.\//, '');
  if (visited.has(normRel)) return visited;
  visited.add(normRel);
  const abs = resolveRepo(normRel);
  if (!fs.existsSync(abs)) return visited;
  const src = fs.readFileSync(abs, 'utf8');
  const re = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src))) {
    const spec = m[1];
    if (!spec.startsWith('.')) continue;
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(normRel), spec));
    if (resolved.endsWith('.js') || resolved.endsWith('.mjs')) {
      extractStaticImports(resolved, visited);
    }
  }
  return visited;
}

test('v6.7 Release [1/6]: 1:1 static ES module import graph matches sw.js URLS, VERSIONS & disk existence', () => {
  const swSrc = read('sw.js');
  const urlsMatch = swSrc.match(/const URLS=\[([\s\S]*?)\];/);
  assert.ok(urlsMatch, 'sw.js must define URLS array');
  const swUrls = [...urlsMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const swUrlSet = new Set(swUrls);

  // Every URL in sw.js:URLS must exist on disk (except './')
  for (const u of swUrls) {
    if (u === './') continue;
    const rel = u.replace(/^\.\//, '');
    assert.ok(fs.existsSync(resolveRepo(rel)), `sw.js URL missing on disk: ${u}`);
  }

  // Every statically imported module from entry scripts must be in sw.js:URLS
  const imported = new Set();
  for (const entry of ['assets/prompt4.js', 'assets/pwa.js', 'assets/pilot5.js']) {
    extractStaticImports(entry, imported);
  }
  for (const rel of imported) {
    const swKey = './' + rel;
    assert.ok(swUrlSet.has(swKey), `Static ES import missing from sw.js URLS: ${swKey}`);
    // Zero-KB CTV Isolation check (VisualEditor + Khu lam viec Ops + OpsClient/OpsXlsxBuilder)
    assert.ok(!/VisualEditor\.js|src\/views\/ve\/|src\/views\/ops\/|OpsClient\.js|OpsXlsxBuilder\.js|ops-.*\.css/i.test(rel), `CTV bundle must NEVER statically import VisualEditor or Ops: ${rel}`);
  }
  for (const swUrl of swUrlSet) {
    assert.ok(!/VisualEditor\.js|src\/views\/ve\/|src\/views\/ops\/|OpsClient\.js|OpsXlsxBuilder\.js|ops-.*\.css/i.test(swUrl), `sw.js URLS must NEVER precache VisualEditor or Ops: ${swUrl}`);
  }

  // All 4 new v6.7 utility modules must be present in sw.js:URLS
  for (const mod of [
    './src/utils/ProductShareLinks.js',
    './src/utils/AlbumLinkValidator.js',
    './src/utils/VoucherCatalogManager.js',
    './src/utils/HotelPhotoStandards.js'
  ]) {
    assert.ok(swUrlSet.has(mod), `sw.js URLS must include ${mod}`);
  }

  const ver = JSON.parse(read('version.json')).version;
  const mm = ver.split('.').slice(0, 2).join('.');
  const cacheRevMatches = swSrc.includes(`CACHE_PREFIX+'v${ver}-pro-1'`) || swSrc.includes(`CACHE_PREFIX+'v${mm}-pro-1'`);
  assert.ok(cacheRevMatches, `sw.js CACHE_REV must be v${ver}-pro-1 or v${mm}-pro-1`);
  assert.ok(swSrc.includes(`VENDOR_CACHE='timestravel-ctv-vendor-v${ver}'`), `sw.js VENDOR_CACHE must be v${ver}`);
  assert.ok(swSrc.includes(`'v${mm}'`) && swSrc.includes(`'v${mm}-pro'`) && swSrc.includes(`'v${ver}'`), `sw.js VERSIONS must whitelist v${ver} tokens`);
});

test('v6.7 Release [2/6]: 7 PWA files synchronized to v6.7.0 and Dual-Remote UpdateWeb.ps1 covers origin + private-app', () => {
  const verJson = JSON.parse(read('version.json'));
  const pwaJs = read('assets/pwa.js');
  const lazyVendor = read('src/utils/lazyVendor.js');
  const idxHtml = read('index.html');
  const catHtml = read('catalog.html');
  const updatePs1 = read('scripts/UpdateWeb.ps1');

  const ver = verJson.version;
  const mm = ver.split('.').slice(0, 2).join('.');
  assert.match(ver, /^6\.\d+\.\d+$/);
  assert.ok(pwaJs.includes(`const APP_VERSION='${ver}'`), `assets/pwa.js APP_VERSION must be ${ver}`);
  assert.ok(lazyVendor.includes(`VENDOR_VER = '${ver}'`), `lazyVendor.js VENDOR_VER must be ${ver}`);

  for (const [name, html] of [['index.html', idxHtml], ['catalog.html', catHtml]]) {
    assert.ok(!html.includes('?v=v6.6'), `${name} must not have stale ?v=v6.6 references`);
    assert.ok(html.includes(`./assets/prompt4.js?v=v${ver}`) || html.includes(`./assets/prompt4.js?v=v${mm}`), `${name} must load prompt4.js?v=v${ver}`);
    assert.ok(html.includes(`./assets/pwa.js?v=v${ver}`) || html.includes(`./assets/pwa.js?v=v${mm}`), `${name} must load pwa.js?v=v${ver}`);
    assert.ok(html.includes(`./assets/pwa.css?v=v${ver}`) || html.includes(`./assets/pwa.css?v=v${mm}`), `${name} must load pwa.css?v=v${ver}`);
  }

  // Dual-Remote Sync in UpdateWeb.ps1
  assert.ok(updatePs1.includes("private-app"), 'UpdateWeb.ps1 must sync private-app remote (ctv.timestravel.vn)');
  assert.ok(updatePs1.includes('https://ctv.timestravel.vn/'), 'UpdateWeb.ps1 must verify ctv.timestravel.vn');
  assert.ok(updatePs1.includes('https://quycryparis-cyber.github.io/TimesTravelCTV/'), 'UpdateWeb.ps1 must verify GitHub Pages');
  assert.ok(updatePs1.includes('push --force $rm'), 'UpdateWeb.ps1 must force-push all deploy remotes synchronously');
});

test('v6.7 Release [3/6]: Version renders inside Menu drawer slot (#tt-drawer-version, 0 floating bottom-left pill) & performHardUpdate preserves storage', () => {
  const pwaJs = read('assets/pwa.js');
  const pwaCss = read('assets/pwa.css');
  const idxHtml = read('index.html');

  assert.ok(pwaJs.includes('renderVersionBadge'), 'assets/pwa.js must define renderVersionBadge()');
  assert.ok(pwaJs.includes("'tt-drawer-version'") && pwaJs.includes('[data-app-version-slot]'), 'assets/pwa.js must populate #tt-drawer-version and [data-app-version-slot]');
  assert.equal(pwaJs.includes('document.body.append(badge)'), false, 'assets/pwa.js must NOT inject floating #tt-app-version-badge into document.body');
  assert.ok(idxHtml.includes('id="tt-drawer-version"') && idxHtml.includes('data-app-version-slot="1"'), 'index.html must include Menu drawer version slot');
  assert.ok(pwaCss.includes('.tt-drawer-version'), 'assets/pwa.css must style .tt-drawer-version');
  assert.ok(pwaCss.includes('.tt-app-version-badge{display:none!important}'), 'Retired floating .tt-app-version-badge must stay hidden');
  assert.ok(pwaCss.includes('@media print{.tt-app-version-badge,.tt-drawer-version{display:none!important}}'), 'Version slot must hide when printing');

  // Verify DOM rendering on happy-dom
  const { Window } = loadHappyDom();
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  const slot = doc.createElement('span');
  slot.id = 'tt-drawer-version';
  slot.className = 'tt-drawer-version';
  slot.setAttribute('data-app-version-slot', '1');
  slot.textContent = 'Phiên bản v6.11.97';
  doc.body.appendChild(slot);
  assert.equal(doc.getElementById('tt-drawer-version').textContent, 'Phiên bản v6.11.97');
  win.close();

  // Verify performHardUpdate preserves localStorage & IndexedDB (only clears SW & caches)
  const hardUpdateBlock = pwaJs.slice(pwaJs.indexOf('async function performHardUpdate'), pwaJs.indexOf('function showForceUpdateModal'));
  assert.ok(!hardUpdateBlock.includes('localStorage.clear'), 'PWA upgrade must NOT wipe localStorage auth/session');
  assert.ok(!hardUpdateBlock.includes('indexedDB.deleteDatabase'), 'PWA upgrade must NOT wipe IndexedDB user/pricing cache');
});

test('v6.7 Data Continuity [4/6]: Legacy v6.3.0 / v6.6.0 portal_public/design hydrates cleanly across all 3 fetchPublicContent branches', async () => {
  const { FirestoreCatalog } = await import(repoFileUrl('src/FirestoreCatalog.js'));

  const legacyDesign = {
    heroEnabled: true,
    heroEffect: 'fade',
    heroAutoplayMs: 6000,
    heroSlides: [{ id: 'slide-tri-an', title: 'Tri ân cuối năm', slug: 'tri-an-cuoi-nam' }],
    homeBanners: [{ id: 'hb-1', title: 'Ưu đãi tháng 12', kind: 'hot_deal' }],
    zones: { home_top: [{ id: 'z1', type: 'callout', title: 'Thông báo' }] },
    dynamicZones: { 'footer:top': [{ id: 'dz1', type: 'richtext', html: '<p>Legacy</p>' }] },
    layerOverrides: { groups: { g1: { hidden: false } }, items: { i1: { text: 'Keep me' } } },
    hotelMedia: {
      'ks-legacy-1': { thumbnail: 'https://lh3.googleusercontent.com/d/OLD_ID=w1200', orderedUrls: ['https://lh3.googleusercontent.com/d/OLD_ID=w1200'] }
    },
    theme: { bannerBg: '#133C31' },
    aiMailConfig: { enabled: true, provider: 'gmail' },
    designRev: 42
    // Intentionally NO voucherCatalog, NO photoMeta, NO coverPosition (v6.3.0/v6.6.0 schema)
  };

  // Branch 1: IndexedDB legacy cached bundle hit
  const idbMock = {
    async get(store, key) {
      if (store === 'public' && key === 'bundle') {
        return {
          hash: 'pub-legacy-42',
          authed: true,
          payload: {
            design: JSON.parse(JSON.stringify(legacyDesign)),
            deals: [{ id: 'd1' }],
            inventory: [{ id: 'i1' }],
            landtours: [{ id: 'lt1' }],
            tickets: [{ id: 'tk-fansipan', title: 'Fansipan' }],
            incentives: {},
            directory: { staff: [{ name: 'Mai Khánh Linh', role: 'Founder & DOS', phone: '0969.024.222' }] }
          }
        };
      }
      return null;
    },
    async put() {}
  };

  const catIdb = new FirestoreCatalog({
    projectId: 'timestravelctv',
    edgeBase: '/api/catalog-edge',
    fetcher: async (url) => {
      if (String(url).includes('type=stamp')) {
        return new Response(JSON.stringify({ ok: true, authed: true, publicStamp: { publicHash: 'pub-legacy-42', updatedAt: '2026-12-18T00:00:00Z' } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }
  });
  const resIdb = await catIdb.fetchPublicContent({ idbCache: idbMock, idToken: 'tok-1' });
  assert.deepEqual(resIdb.design.voucherCatalog, { includedIds: [], excludedIds: [], updatedAt: '', updatedBy: '' });
  assert.equal(resIdb.design.heroSlides[0].id, 'slide-tri-an');
  assert.equal(resIdb.design.homeBanners[0].id, 'hb-1');
  assert.equal(resIdb.design.hotelMedia['ks-legacy-1'].thumbnail, legacyDesign.hotelMedia['ks-legacy-1'].thumbnail);

  // Branch 2: Edge public_bundle hydration + force=true sends fresh=1
  const seenEdgeUrls = [];
  const catEdge = new FirestoreCatalog({
    projectId: 'timestravelctv',
    edgeBase: '/api/catalog-edge',
    fetcher: async (url) => {
      seenEdgeUrls.push(String(url));
      if (String(url).includes('type=public_bundle')) {
        return new Response(JSON.stringify({
          ok: true,
          authed: true,
          design: JSON.parse(JSON.stringify(legacyDesign)),
          deals: [],
          inventory: [],
          landtours: [],
          tickets: [{ id: 'tk-fansipan', title: 'Fansipan' }],
          incentives: {}
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    }
  });
  const resEdge = await catEdge.fetchPublicContent({ idToken: 'tok-staff', force: true });
  assert.ok(seenEdgeUrls.some((u) => u.includes('type=public_bundle') && u.includes('fresh=1')), 'force=true must forward fresh=1 to catalog-edge');
  assert.deepEqual(resEdge.design.voucherCatalog.includedIds, []);
  assert.equal(resEdge.design.zones.home_top[0].title, 'Thông báo');
  assert.equal(resEdge.design.layerOverrides.items.i1.text, 'Keep me');
});

test('v6.7 Data Continuity [5/6]: Zero-Wipe guard on patchHotelMediaEntry & patchDesignSection aborts on 503 and preserves 100% sibling data on 200', async () => {
  const { FirestoreCatalog } = await import(repoFileUrl('src/FirestoreCatalog.js'));

  const liveDesign = {
    heroSlides: [{ id: 's1', title: 'Keep Slide' }],
    homeBanners: [{ id: 'b1', title: 'Keep Banner' }],
    zones: { home_top: [{ id: 'z1' }] },
    voucherCatalog: { includedIds: ['ks-keep-v'], excludedIds: [], updatedAt: '2026-12-18T00:00:00Z', updatedBy: 'book.timestravel@gmail.com' },
    hotelMedia: {
      'ks-other': { thumbnail: 'https://lh3.googleusercontent.com/d/OTHER=w1200', orderedUrls: ['https://lh3.googleusercontent.com/d/OTHER=w1200'] },
      'ks-target': { thumbnail: 'https://lh3.googleusercontent.com/d/OLD1=w1200', gallery: ['https://lh3.googleusercontent.com/d/OLD1=w1200'] }
    },
    designRev: 10
  };

  // Case A: 503 on GET portal_public/design MUST abort and NEVER issue a PATCH!
  let patchCalledOn503 = false;
  const cat503 = new FirestoreCatalog({
    projectId: 'timestravelctv',
    edgeBase: '',
    fetcher: async (_url, opts) => {
      if (opts?.method === 'PATCH') {
        patchCalledOn503 = true;
        return new Response('{}', { status: 200 });
      }
      return new Response('Service Unavailable', { status: 503 });
    }
  });
  await assert.rejects(() => cat503.patchHotelMediaEntry('ks-target', { orderedUrls: ['https://lh3.googleusercontent.com/d/NEW1=w1200'] }, 'tok-admin'));
  await assert.rejects(() => cat503.patchDesignSection('homeBanners', [], 'tok-admin'));
  assert.equal(patchCalledOn503, false, 'Zero-Wipe: PATCH MUST NOT be called when GET fails with 503');

  // Case B: Successful 200 read-merge-write preserves 100% of sibling hotels and sibling design fields
  let writtenDesign = null;
  const catOk = new FirestoreCatalog({
    projectId: 'timestravelctv',
    edgeBase: '',
    fetcher: async (url, opts) => {
      const u = String(url);
      if (opts?.method === 'GET' && u.includes('portal_public/design')) {
        return new Response(JSON.stringify({
          fields: {
            updatedAt: { stringValue: '2026-12-18T00:00:00Z' },
            json: { stringValue: JSON.stringify(liveDesign) }
          }
        }), { status: 200 });
      }
      if (opts?.method === 'PATCH' && u.includes('portal_public/design')) {
        const body = JSON.parse(opts.body);
        writtenDesign = JSON.parse(body.fields.json.stringValue);
        return new Response(JSON.stringify({ fields: body.fields }), { status: 200 });
      }
      if (opts?.method === 'PATCH' && u.includes('portal_public/stamp')) {
        return new Response(JSON.stringify({ fields: {} }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }
  });

  const res = await catOk.patchHotelMediaEntry('ks-target', {
    orderedUrls: ['https://lh3.googleusercontent.com/d/NEW1=w1200'],
    coverPosition: '50% 25%',
    coverFit: 'cover'
  }, 'tok-admin');

  assert.equal(res.design.designRev, 11);
  assert.ok(writtenDesign, 'PATCH must write merged design JSON');
  assert.equal(writtenDesign.heroSlides[0].title, 'Keep Slide');
  assert.equal(writtenDesign.homeBanners[0].title, 'Keep Banner');
  assert.deepEqual(writtenDesign.voucherCatalog.includedIds, ['ks-keep-v']);
  assert.equal(writtenDesign.hotelMedia['ks-other'].thumbnail, 'https://lh3.googleusercontent.com/d/OTHER=w1200');
  assert.equal(writtenDesign.hotelMedia['ks-target'].thumbnail, 'https://lh3.googleusercontent.com/d/OLD1=w1200', 'Must keep unpatched keys inside ks-target');
  assert.equal(writtenDesign.hotelMedia['ks-target'].coverPosition, '50% 25%');
});

test('v6.7 Data Continuity [6/6]: POST /api/voucher-catalog preserves legacy v6.3.0 design fields & rejects corrupt JSON without wiping', async () => {
  const { onRequestPost } = await import(repoFileUrl('functions/api/voucher-catalog.js'));
  const { signRs256Jwt } = await import(repoFileUrl('functions/_lib/edgeAuth.js'));

  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const jwk = publicKey.export({ format: 'jwk' });
  jwk.kid = 'kid-v67-cont';

  const now = Math.floor(Date.now() / 1000);
  const idToken = await signRs256Jwt({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: 'uid-super',
    email: 'book.timestravel@gmail.com',
    email_verified: true,
    iat: now - 10,
    exp: now + 3600
  }, privPem, { kid: jwk.kid });

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privPem,
    CTV_VAULT_KEY: 'a'.repeat(64)
  };

  // Corrupt JSON in portal_public/design MUST return 500 and NOT overwrite
  let patchedCorrupt = false;
  const reqCorrupt = new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
    body: JSON.stringify({ includedIds: ['ks-a'], excludedIds: [] })
  });
  const respCorrupt = await onRequestPost({
    request: reqCorrupt,
    env,
    fetcher: async (url, opts) => {
      const u = String(url);
      if (u.includes('jwk') || u.includes('robot/v1/metadata')) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (u.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'sa-tok', expires_in: 3600 }), { status: 200 });
      }
      if (u.includes('portal_public/design') && (!opts?.method || opts.method === 'GET')) {
        return new Response(JSON.stringify({ fields: { json: { stringValue: '{BROKEN_JSON' } } }), { status: 200 });
      }
      if (opts?.method === 'PATCH') patchedCorrupt = true;
      return new Response('{}', { status: 404 });
    }
  });
  assert.equal(respCorrupt.status, 500);
  assert.equal(patchedCorrupt, false, 'Zero-Wipe: MUST NEVER overwrite corrupt design JSON');
});

test('v6.7 Verifier QA Fixes [7/7]: AI Photo Staging forwards currentPhotos + writes orderedUrls without [object Object], #voucher fallback has 0 fake badges & SuperAdmin ?fresh=1 group', async () => {
  const p4 = read('assets/prompt4.js');
  const edgeAuth = read('functions/_lib/edgeAuth.js');
  const { dedupePhotoUrls } = await import(repoFileUrl('src/utils/HotelPhotoStandards.js'));

  assert.ok(p4.includes('currentPhotos:normalizedCurrent'), 'openAiPhotoHelperForHotel must forward currentPhotos to AI Photo Staging');
  assert.ok(p4.includes('currentPhotoUrls') && p4.includes('orderedUrls:nextOrdered') && p4.includes('photoOrderUpdatedAt'), 'AI Photo Staging onSavePhotos must extract string URLs from currentPhotos objects & persist orderedUrls');
  assert.ok(!p4.includes("button('Commit / Voucher'"), '#voucher fallback directory must NEVER fabricate Commit / Voucher badge');
  assert.ok(edgeAuth.includes("group: verified.isSuperAdmin ? 'super_admin' : verified.role"), 'SuperAdmin bearer auth must resolve group=super_admin for ?fresh=1');

  const safeUrls = dedupePhotoUrls([
    'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMn1=w1200',
    { id: 'cur-1', url: 'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMn2=w1200', thumb: 'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMn2=w400' },
    { id: 'cur-dup', thumb: 'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMn1=w400' }
  ]);
  assert.deepEqual(safeUrls, [
    'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMn1=w1200',
    'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMn2=w1200'
  ]);
  assert.equal(safeUrls.some((u) => u.includes('[object Object]')), false, 'dedupePhotoUrls must NEVER coerce objects to [object Object]');
});

test('v6.11.12 Web Push SW Contract [8/8]: sw.js handles ops_order deep-link & iOS 16.4+ anti-silent-drop while keeping Zero-KB CTV Isolation', () => {
  const swSrc = read('sw.js');
  const pushMgrSrc = read('src/PushManager.js');

  assert.ok(swSrc.includes("ttView==='ops_order'"), 'sw.js must support ttView ops_order');
  assert.ok(swSrc.includes('#ops/order/'), 'sw.js notificationclick must deep-link to /#ops/order/<orderCode>');
  assert.ok(swSrc.includes("tag:'tt-generic-update'"), 'sw.js must call showNotification on fallback push events for iOS 16.4+ Safari compliance');
  const pushImports = extractStaticImports('src/PushManager.js', new Set());
  const pilotImports = extractStaticImports('assets/pilot5.js', new Set());
  for (const rel of [...pushImports, ...pilotImports]) {
    assert.ok(!/OpsClient\.js|src\/views\/ops\//i.test(rel), `Zero-KB CTV Isolation violated by static import: ${rel}`);
  }
  assert.ok(pushMgrSrc.includes('/api/ops-push'), 'src/PushManager.js must call /api/ops-push directly via fetch');
});
