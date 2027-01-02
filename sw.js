/* TimesTravelCTV: Offline public shell only. Pricing requests and config always go to network. */
'use strict';
const CACHE_PREFIX='timestravel-ctv-shell-';
const CACHE_REV=CACHE_PREFIX+'v6.11.99-pro-1';
const VENDOR_CACHE='timestravel-ctv-vendor-v6.11.99';
const VENDOR_PREFIX='/assets/vendor/';
const SCOPE=new URL(self.registration.scope);
const URLS=['./','./index.html','./catalog.html','./manifest.webmanifest','./assets/pwa.js','./assets/pwa.css',
  './assets/portal.css','./assets/prompt4.css','./assets/t27-compact.css','./assets/ctv-tet-2027.css','./assets/prompt4.js','./assets/company-footer.js','./assets/logo-timestravel.png',
  './assets/pilot5.js','./src/CacheStore.js','./src/utils/ImageCompressor.js','./src/utils/MediaUploader.js','./src/utils/ZoneRenderer.js','./src/utils/LayerOverrides.js','./src/utils/MediaZoneRuntime.js','./src/utils/tableAutoFit.js','./src/utils/sheetMirrorRenderer.js','./src/utils/exitGuard.js','./src/utils/lazyVendor.js','./src/utils/HotelSearchPicker.js','./src/utils/ProductShareLinks.js','./src/utils/AlbumLinkValidator.js','./src/utils/VoucherCatalogManager.js','./src/utils/HotelPhotoStandards.js','./src/utils/FontRegistry.js','./src/utils/DateRangePicker.js','./src/utils/CurrencyMarkupInput.js','./src/utils/TicketCatalogNormalizer.js','./src/utils/QuoteShareClient.js','./src/utils/StayPricingAdapter.js','./src/StayPricingEngine04.js','./src/utils/PwaDraftBridge.js','./src/utils/ChildAgeBirthdateParser.js','./src/utils/ServiceCartStore.js','./src/utils/CompanyContactsConfig.js','./src/utils/StaffDirectoryRules.js','./src/utils/DirectoryComponent.js','./src/utils/StickyPriceTable.js','./src/utils/LiveAutoSync.js','./src/utils/LandtourPricingSchema.js','./src/utils/AuthGatePromoCard.js','./src/utils/CtvTetTheme.js','./src/ComboEngine.js','./src/FirestoreCatalog.js','./src/AllotmentEngine.js','./src/SessionState.js','./src/views/BenchmarkHub.js','./src/views/TicketsViewV25.js','./src/views/AdminSheetSyncHubCard.js','./src/views/HomeBannerGrid.js','./src/views/LandtourDocViewer.js','./src/views/LandtourGridView.js','./src/views/StopSalesBannerView.js','./src/views/DealHotBannerView.js','./src/views/SharedBookingRequestModal.js','./src/views/ServiceCartDrawer.js','./src/views/HotelCompareModal.js','./src/views/DesignStudio.js','./src/views/LandtourEditor.js','./src/views/AiPhotoHelper.js','./src/views/CtvTools.js','./src/views/QuotePdfBuilder.js','./src/views/ComboQuoteView.js','./src/views/CtvHub.js','./src/views/SupportIntake.js','./src/RequestClient.js','./src/DemoWorkflowAdapter.js','./src/views/DashboardCommon.js','./src/views/CtvDashboard.js','./src/views/SalesDashboard.js','./src/views/AdminDashboard.js','./src/views/Chatbot.js','./src/views/RequestDetailActions.js','./src/views/DutyEditor.js','./src/PushManager.js','./src/PortalData.js','./src/PortalDemo.js','./src/PricingEngine.js','./src/TableImageExporter.js',
  './assets/icons/sprite.svg','./assets/tet-2027-hero-desktop.webp','./assets/tet-2027-hero-mobile.webp','./assets/tet-2027-header-left.webp','./assets/tet-2027-header-right.webp','./assets/tet-2027-header-mobile.webp','./icons/icon-192.png','./icons/icon-512.png','./icons/maskable-512.png'];
const ALLOW=new Set(URLS.map(p=>new URL(p,SCOPE).href));
const HTML=new Set(['./','./index.html','./catalog.html'].map(p=>new URL(p,SCOPE).href));
const VERSIONS=new Set(['p4-rc1','p6-rc1','p6-rc2','p6-rc3','p6-rc4','p6-rc5','v2.0-rc6','v2.1-pro','v2.2','v2.2-pro','v3.0','v3.0-pro','v3.1','v3.1-pro','v3.2','v3.2-pro','v3.3','v3.3-pro','v3.4','v3.5','v3.5-pro','v4.0','v4.0-pro','v4.0.0','v4.1','v4.1-pro','v4.1.0','v4.2','v4.2-pro','v4.2.0','v4.3','v4.3-pro','v4.3.0','v4.4','v4.4-pro','v4.4.0','v4.5','v4.5-pro','v4.5.0','v4.6','v4.6-pro','v4.6.0','v4.7','v4.7-pro','v4.7.0','v4.8','v4.8-pro','v4.8.0','v4.9','v4.9-pro','v4.9.0','v4.10','v4.10-pro','v4.10.0','v4.11','v4.11-pro','v4.11.0','v4.12','v4.12-pro','v4.12.0','v4.13','v4.13-pro','v4.13.0','v4.14','v4.14-pro','v4.14.0','v4.15','v4.15-pro','v4.15.0','v5.0','v5.0-pro','v5.0.0','v5.1','v5.1-pro','v5.1.0','v5.2','v5.2-pro','v5.2.0','v5.3','v5.3-pro','v5.3.0','v5.4','v5.4-pro','v5.4.0','v5.5','v5.5-pro','v5.5.0','v6.0','v6.0-pro','v6.0.0','v6.1','v6.1-pro','v6.1.0','v6.2','v6.2-pro','v6.2.0','v6.3','v6.3-pro','v6.3.0','v6.4','v6.4-pro','v6.4.0','v6.5','v6.5-pro','v6.5.0','v6.6','v6.6-pro','v6.6.0','v6.7','v6.7-pro','v6.7.0','v6.8','v6.8-pro','v6.8.0','v6.8.1','v6.8.1-pro','v6.8.2','v6.8.2-pro','v6.8.3','v6.8.3-pro','v6.8.4','v6.8.4-pro','v6.8.5','v6.8.5-pro','v6.8.6','v6.8.6-pro','v6.8.7','v6.8.7-pro','v6.8.8','v6.8.8-pro','v6.8.9','v6.8.9-pro','v6.8.10','v6.8.10-pro','v6.8.11','v6.8.11-pro','v6.8.12','v6.8.12-pro','v6.8.13','v6.8.13-pro','v6.8.14','v6.8.14-pro','v6.8.15','v6.8.15-pro','v6.8.16','v6.8.16-pro','v6.8.17','v6.8.17-pro','v6.8.18','v6.8.18-pro','v6.8.19','v6.8.19-pro','v6.8.20','v6.8.20-pro','v6.8.21','v6.8.21-pro','v6.8.22','v6.8.22-pro','v6.8.23','v6.8.23-pro','v6.8.24','v6.8.24-pro','v6.8.25','v6.8.25-pro','v6.8.26','v6.8.26-pro','v6.8.27','v6.8.27-pro','v6.8.28','v6.8.28-pro','v6.8.29','v6.8.29-pro','v6.8.30','v6.8.30-pro','v6.8.31','v6.8.31-pro','v6.8.32','v6.8.32-pro','v6.8.33','v6.8.33-pro','v6.8.34','v6.8.34-pro','v6.8.35','v6.8.35-pro','v6.8.36','v6.8.36-pro','v6.8.37','v6.8.37-pro','v6.8.38','v6.8.38-pro','v6.8.39','v6.8.39-pro','v6.8.40','v6.8.40-pro','v6.8.41','v6.8.41-pro','v6.8.42','v6.8.42-pro','v6.8.43','v6.8.43-pro','v6.8.44','v6.8.44-pro','v6.8.45','v6.8.45-pro','v6.8.46','v6.8.46-pro','v6.8.47','v6.8.47-pro','v6.8.48','v6.8.48-pro','v6.8.49','v6.8.49-pro','v6.8.50','v6.8.50-pro','v6.8.51','v6.8.51-pro','v6.8.52','v6.8.52-pro','v6.8.53','v6.8.53-pro','v6.8.54','v6.8.54-pro','v6.9','v6.9-pro','v6.9.0','v6.9.0-pro','v6.9.1','v6.9.1-pro','v6.9.2','v6.9.2-pro','v6.9.3','v6.9.3-pro','v6.9.4','v6.9.4-pro','v6.9.5','v6.9.5-pro','v6.9.6','v6.9.6-pro','v6.9.7','v6.9.7-pro','v6.10','v6.10-pro','v6.10.0','v6.10.0-pro','v6.10.1','v6.10.1-pro','v6.10.2','v6.10.2-pro','v6.10.3','v6.10.3-pro','v6.10.4','v6.10.4-pro','v6.10.5','v6.10.5-pro','v6.10.8','v6.10.8-pro','v6.10.9','v6.10.9-pro','v6.11','v6.11-pro','v6.11.0','v6.11.0-pro','v6.11.1','v6.11.1-pro','v6.11.2','v6.11.2-pro','v6.11.3','v6.11.3-pro','v6.11.4','v6.11.4-pro','v6.11.5','v6.11.5-pro','v6.11.6','v6.11.6-pro','v6.11.7','v6.11.7-pro','v6.11.8','v6.11.8-pro','v6.11.9','v6.11.9-pro','v6.11.10','v6.11.10-pro','v6.11.11','v6.11.11-pro','v6.11.12','v6.11.12-pro','v6.11.13','v6.11.13-pro','v6.11.14','v6.11.14-pro','v6.11.15','v6.11.15-pro','v6.11.16','v6.11.16-pro','v6.11.17','v6.11.17-pro','v6.11.19','v6.11.19-pro','v6.11.20','v6.11.20-pro','v6.11.21','v6.11.21-pro','v6.11.22','v6.11.22-pro','v6.11.23','v6.11.23-pro','v6.11.24','v6.11.24-pro','v6.11.25','v6.11.25-pro','v6.11.26','v6.11.26-pro','v6.11.27','v6.11.27-pro','v6.11.28','v6.11.28-pro','v6.11.29','v6.11.29-pro','v6.11.30','v6.11.30-pro','v6.11.31','v6.11.31-pro','v6.11.32','v6.11.32-pro','v6.11.33','v6.11.33-pro','v6.11.34','v6.11.34-pro','v6.11.35','v6.11.35-pro','v6.11.38','v6.11.38-pro','v6.11.39','v6.11.39-pro','v6.11.40','v6.11.40-pro','v6.11.41','v6.11.41-pro','v6.11.42','v6.11.42-pro','v6.11.43','v6.11.43-pro','v6.11.44','v6.11.44-pro','v6.11.45','v6.11.45-pro','v6.11.46','v6.11.46-pro','v6.11.47','v6.11.47-pro','v6.11.48','v6.11.48-pro','v6.11.49','v6.11.49-pro','v6.11.50','v6.11.50-pro','v6.11.51','v6.11.51-pro','v6.11.52','v6.11.52-pro','v6.11.53','v6.11.53-pro','v6.11.54','v6.11.54-pro','v6.11.55','v6.11.55-pro','v6.11.56','v6.11.56-pro','v6.11.57','v6.11.57-pro','v6.11.58','v6.11.58-pro','v6.11.59','v6.11.59-pro','v6.11.60','v6.11.60-pro','v6.11.61','v6.11.61-pro','v6.11.62','v6.11.62-pro','v6.11.63','v6.11.63-pro','v6.11.64','v6.11.64-pro','v6.11.65','v6.11.65-pro','v6.11.66','v6.11.66-pro','v6.11.67','v6.11.67-pro','v6.11.68','v6.11.68-pro','v6.11.69','v6.11.69-pro','v6.11.70','v6.11.70-pro','v6.11.71','v6.11.71-pro','v6.11.72','v6.11.72-pro','v6.11.73','v6.11.73-pro','v6.11.74','v6.11.74-pro','v6.11.75','v6.11.75-pro','v6.11.76','v6.11.76-pro','v6.11.78','v6.11.78-pro','v6.11.79','v6.11.79-pro','v6.11.80','v6.11.80-pro','v6.11.81','v6.11.81-pro','v6.11.82','v6.11.82-pro','v6.11.83','v6.11.83-pro','v6.11.84','v6.11.84-pro','v6.11.85','v6.11.85-pro','v6.11.86','v6.11.86-pro','v6.11.87','v6.11.87-pro','v6.11.88','v6.11.88-pro','v6.11.89','v6.11.89-pro','v6.11.90','v6.11.90-pro','v6.11.91','v6.11.91-pro','v6.11.92','v6.11.92-pro','v6.11.93','v6.11.93-pro','v6.11.94','v6.11.94-pro','v6.11.95','v6.11.95-pro','v6.11.96','v6.11.96-pro','v6.11.97','v6.11.97-pro','v6.11.98','v6.11.98-pro','v6.11.99','v6.11.99-pro','04-pages-77']);
function scopeAsset(request) {
  if(request.method!=='GET'||request.headers.has('authorization')||request.headers.has('range'))return null;
  const url=new URL(request.url);
  if(url.pathname.endsWith('/version.json'))return null;
  if(url.origin!==SCOPE.origin||!url.pathname.startsWith(SCOPE.pathname))return null;
  if([...url.searchParams.keys()].some(k=>k!=='v')||url.searchParams.getAll('v').length>1||
      (url.searchParams.has('v')&&!VERSIONS.has(url.searchParams.get('v'))))return null;
  url.search='';url.hash='';
  return ALLOW.has(url.href)?url.href:null;
}
function safeResponse(response,key) {
  if(!response?.ok||response.redirected||response.type==='opaque'||
     /(?:^|[,\s])(?:private|no-store)(?:$|[,\s=])/i.test(response.headers.get('cache-control')||'')||
     /(?:^|,)\s*(?:\*|authorization|cookie)\s*(?:,|$)/i.test(response.headers.get('vary')||''))return false;
  const url=new URL(response.url||key);
  url.search='';url.hash='';
  return url.href===key;
}
async function update(cache, request, key) {
  const response=await fetch(request);
  if(safeResponse(response,key))try{await cache.put(key,response.clone());}catch(_){/* Quota does not block online usage. */}
  return response;
}
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE_REV);
    // Same-origin explicit URLs; Cloudflare Pages 308-redirects /index.html -> / and /catalog.html -> /catalog.
    // Never abort SW installation (which would break Web Push) on same-origin pretty-URL redirects or single transient fetches.
    await Promise.all(URLS.map(async path=>{
      try{
        const key=new URL(path,SCOPE).href;
        await update(cache,new Request(key,{cache:'reload',credentials:'omit'}),key);
      }catch(_){/* Keep SW install resilient so Web Push always activates. */}
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const revisions=await caches.keys();
    const keep=new Set([CACHE_REV,VENDOR_CACHE]);
    await Promise.all(revisions.filter(k=>(k.startsWith(CACHE_PREFIX)||k.startsWith('timestravel-ctv-vendor-'))&&!keep.has(k)).map(k=>caches.delete(k)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  if(event.request.method==='GET'){
    const reqUrl=new URL(event.request.url);
    if(reqUrl.origin===self.location.origin&&reqUrl.pathname.includes(VENDOR_PREFIX)){
      event.respondWith(caches.open(VENDOR_CACHE).then(cache=>cache.match(event.request).then(cached=>{
        if(cached)return cached;
        return fetch(event.request).then(resp=>{
          if(resp&&resp.ok)try{cache.put(event.request,resp.clone());}catch(_){}
          return resp;
        });
      })));
      return;
    }
  }
  const key=scopeAsset(event.request);
  if(!key)return; // API, POST, configuration and any undisclosed paths: native network only.
  const cachePromise=caches.open(CACHE_REV);
  const network=cachePromise.then(cache=>update(cache,event.request,key));
  const isCodeOrDoc=event.request.mode==='navigate'||HTML.has(key)||/\.(?:html?|css|js|webmanifest)$/i.test(new URL(key).pathname);
  if(isCodeOrDoc){
    event.respondWith(cachePromise.then(async cache=>{
      try {
        const live=await network;
        if(live.status<500)return live;
        return await cache.match(key)||live;
      } catch(e) {
        return await cache.match(key)||new Response('Không có kết nối. Mở lại khi có mạng.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
      }
    }));
  } else {
    event.waitUntil(network.catch(()=>null));
    event.respondWith(cachePromise.then(async cache=>await cache.match(key)||await network));
  }
});
// Standard Push event (FCM data-only) in the existing worker; no secondary worker competes for this scope.
// Apple iOS 16.4+ Safari Web Push strictly requires calling showNotification() on EVERY push event to prevent subscription revocation.
const NOTICE='Times Travel có cập nhật';
const BODY='Mở ứng dụng và đăng nhập để kiểm tra.';
const isRequestId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(id);
const isNoticeId=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
const isOpsOrderCode=code=>typeof code==='string'&&/^[A-Za-z0-9_-]{3,48}$/.test(code);
const sanitizePushText=(raw,fallback,maxLen=160)=>{
  const s=String(raw??'').replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/g,'').trim();
  if(!s)return fallback;
  return s.length>maxLen?s.slice(0,maxLen):s;
};
const SW_PHONE_SCRUB_RE=/(^|[^\dA-Za-z])(?:\+?84|0)\s*[\d.\-\s]{8,12}/g;
const SW_SENSITIVE_FINANCE_RE=/\b(?:gi[aá]\s*)?net\b(?:\s*[:=]?\s*[\d.,]+\s*(?:k|tr|tri[ệe]u|trieu|đ|d|vn[đd])?)?|l[ợoơ]i\s*nhu[ậaâ]n(?:\s*[:=]?\s*[\d.,]+\s*(?:k|tr|tri[ệe]u|trieu|đ|d|vn[đd])?)?|s[ốo]\s*d[ưuu](?:\s*t[àa]i\s*kho[ảa]n)?(?:\s*[:=]?\s*[\d.,]+\s*(?:k|tr|tri[ệe]u|trieu|đ|d|vn[đd])?)?/gi;
const SW_PHONE_LABEL_ORPHAN_RE=/\b(?:s[đd]t|hotline|zalo|li[êe]n\s*h[ệe]|lh)\s*[:=-]?\s*(?=$|[·|,;)\]])/gi;
const scrubSensitivePushText=(raw,fallback,maxLen=160)=>{
  const base=sanitizePushText(raw,'',maxLen*2);
  if(!base)return fallback;
  const cleaned=base
    .replace(SW_PHONE_SCRUB_RE,'$1 ')
    .replace(SW_SENSITIVE_FINANCE_RE,' ')
    .replace(SW_PHONE_LABEL_ORPHAN_RE,' ')
    .replace(/\(\s*[-,:;·/]*\s*\)/g,' ')
    .replace(/\[\s*[-,:;·/]*\s*\]/g,' ')
    .replace(/[ \t]*·(?:[ \t]*·)+[ \t]*/g,' · ')
    .replace(/[ \t]{2,}/g,' ')
    .replace(/^[ \t·|,;:–—-]+|[ \t·|,;:–—-]+$/g,'')
    .trim();
  if(!cleaned)return fallback;
  return cleaned.length>maxLen?cleaned.slice(0,maxLen).trim():cleaned;
};
const ALLOWED_OPS_PUSH_TITLES=new Set([
  'Đã thu tiền QR',
  'Đã thu tiền chuyển khoản',
  'Đã nhận tiền',
  'Đã thanh toán đủ'
]);
const ALLOWED_CTV_REQ_TITLE_PREFIXES=[
  'Yêu cầu mới',
  'Khách đã chốt đơn',
  'Có phản hồi mới',
  'TIMES TRAVEL'
];
const CTV_REQ_EVENT_DEFAULT_TITLES={
  created:'Yêu cầu mới – CTV gửi yêu cầu',
  assigned:'Yêu cầu mới – CTV gửi yêu cầu',
  confirmed:'Khách đã chốt đơn',
  replied:'Có phản hồi mới'
};
const CTV_REQ_EVENT_DEFAULT_BODIES={
  created:'Bấm để xem chi tiết',
  assigned:'Bấm để xem chi tiết',
  confirmed:'Bấm để xem chi tiết',
  replied:'Bấm để xem chi tiết'
};
const isValidCtvPushTitle=t=>Boolean(t)&&ALLOWED_CTV_REQ_TITLE_PREFIXES.some(
  p=>t===p||t.startsWith(`${p} `)||t.startsWith(`${p} –`)||t.startsWith(`${p} -`)||t.startsWith(`${p} ·`)
);
const broadcastPushArrived=async(payload,{requireWindowMeta=false}={})=>{
  try{
    if(!self.clients||typeof self.clients.matchAll!=='function')return;
    const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for(const c of clients){
      try{
        if(requireWindowMeta&&c.visibilityState===undefined&&c.focused===undefined&&c.id===undefined&&c.type===undefined){
          continue;
        }
        const u=new URL(c.url);
        if(u.origin===SCOPE.origin&&u.pathname.startsWith(SCOPE.pathname)&&typeof c.postMessage==='function'){
          c.postMessage({type:'TT_PUSH_ARRIVED',...payload});
        }
      }catch(_){}
    }
  }catch(_){}
};
self.addEventListener('push',event=>{
  const iconUrl=new URL('icons/icon-192.png',SCOPE).href;
  let p=null;
  try{p=event.data?.json();}catch(_){p=null;}
  const d=p?.data??p;
  if(d?.ttPush==='1'&&d?.ttView==='ops_order'&&isOpsOrderCode(d?.orderCode)){
    const orderCode=String(d.orderCode).trim().toUpperCase();
    const fallbackTitle=String(d.receiptSource||'').trim().toLowerCase()==='bank_transfer'
      ?'Đã thu tiền chuyển khoản'
      :'Đã thu tiền QR';
    const rawTitle=sanitizePushText(d.title,'',64);
    const baseTitle=ALLOWED_OPS_PUSH_TITLES.has(rawTitle)?rawTitle:fallbackTitle;
    const title=baseTitle.startsWith('\u2705')?baseTitle:`\u2705 ${baseTitle}`;
    const body=scrubSensitivePushText(d.body,`${orderCode} · Đã ghi nhận thanh toán mới`,160);
    const tag=sanitizePushText(d.deliveryId||d.noticeId||`ops_order_${orderCode}`,`ops_order_${orderCode}`,128);
    event.waitUntil(Promise.all([
      self.registration.showNotification(title,{
        body,
        tag,
        renotify:true,
        icon:iconUrl,
        badge:iconUrl,
        data:{
          ttView:'ops_order',
          orderCode,
          noticeId:isNoticeId(d.noticeId)?d.noticeId:'',
          deliveryId:sanitizePushText(d.deliveryId||'', '', 128),
          url:`/#ops/order/${encodeURIComponent(orderCode)}`
        }
      }),
      broadcastPushArrived({ttView:'ops_order',orderCode,requestId:''},{requireWindowMeta:true})
    ]));
    return;
  }
  if(d?.ttPush==='1'&&d?.ttView==='ctv_request'){
    const requestId=isRequestId(d?.requestId)?String(d.requestId).trim():'';
    const rawCode=String(d?.requestCode||d?.shortCode||'').trim().toUpperCase();
    const requestCode=isRequestId(rawCode)?rawCode:'';
    const eventType=String(d?.eventType||d?.eventKind||'created').trim().toLowerCase();
    const defaultTitle=CTV_REQ_EVENT_DEFAULT_TITLES[eventType]||CTV_REQ_EVENT_DEFAULT_TITLES.created;
    const defaultBody=CTV_REQ_EVENT_DEFAULT_BODIES[eventType]||CTV_REQ_EVENT_DEFAULT_BODIES.created;
    const cleanTitle=scrubSensitivePushText(d?.title,'',96);
    const titleValid=isValidCtvPushTitle(cleanTitle);
    const baseTitle=titleValid?cleanTitle:defaultTitle;
    const title=baseTitle.startsWith('\uD83D\uDD14')?baseTitle:`\uD83D\uDD14 ${baseTitle}`;
    const body=titleValid?scrubSensitivePushText(d?.body,defaultBody,140):defaultBody;
    const targetUrl=requestId
      ?`/KLV?tab=ctv_requests&requestId=${encodeURIComponent(requestId)}`
      :'/KLV?tab=ctv_requests';
    const tag=sanitizePushText(
      d.deliveryId||d.noticeId||(requestId?`ctv_request_${requestId}`:'ctv_request'),
      'ctv_request',
      128
    );
    event.waitUntil(Promise.all([
      self.registration.showNotification(title,{
        body,
        tag,
        renotify:true,
        icon:iconUrl,
        badge:iconUrl,
        data:{
          ttView:'ctv_request',
          eventType,
          requestId,
          requestCode,
          noticeId:isNoticeId(d.noticeId)?d.noticeId:'',
          deliveryId:sanitizePushText(d.deliveryId||'','',128),
          url:targetUrl
        }
      }),
      broadcastPushArrived({ttView:'ctv_request',eventType,requestId,requestCode,orderCode:''})
    ]));
    return;
  }
  if(d?.ttPush==='1'&&d?.ttView==='self_test'){
    const tag=sanitizePushText(d.deliveryId||'tt-self-test','tt-self-test',128);
    const body=scrubSensitivePushText(
      d?.body,
      'Thông báo đẩy Times Travel đang hoạt động bình thường trên máy này.',
      160
    );
    event.waitUntil(self.registration.showNotification('\u2705 Kiểm tra thông báo điện thoại',{
      body,
      tag,
      renotify:true,
      icon:iconUrl,
      badge:iconUrl,
      data:{ttView:'self_test',url:'/KLV'}
    }));
    return;
  }
  if(d?.ttPush==='1'&&(d.ttView==='vouchers'||isRequestId(d.requestId))&&isNoticeId(d.noticeId)){
    event.waitUntil(self.registration.showNotification(NOTICE,{
      body:BODY,
      tag:d.noticeId,
      renotify:false,
      icon:iconUrl,
      badge:iconUrl,
      data:d.ttView==='vouchers'?{ttView:'vouchers',noticeId:d.noticeId}:{requestId:d.requestId,noticeId:d.noticeId}
    }));
    return;
  }
  // iOS 16.4+ anti-silent-drop fallback: always show a generic notification rather than dropping the push silently.
  event.waitUntil(self.registration.showNotification(NOTICE,{
    body:BODY,
    tag:'tt-generic-update',
    renotify:false,
    icon:iconUrl,
    badge:iconUrl,
    data:{ttView:'home'}
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification?.close();
  const d=event.notification?.data||{};
  let url=null;
  if(d.ttView==='ops_order'&&isOpsOrderCode(d.orderCode)){
    const orderCode=String(d.orderCode).trim().toUpperCase();
    url=new URL('./',SCOPE);
    url.hash=`#ops/order/${encodeURIComponent(orderCode)}`;
  }else if(d.ttView==='ctv_request'){
    url=new URL('./KLV',SCOPE);
    url.searchParams.set('tab','ctv_requests');
    if(isRequestId(d.requestId))url.searchParams.set('requestId',String(d.requestId).trim());
  }else if(isNoticeId(d?.noticeId)&&(d.ttView==='vouchers'||isRequestId(d?.requestId))){
    url=new URL('./',SCOPE);
    url.searchParams.set('view',d.ttView==='vouchers'?'vouchers':'request');
    if(d.ttView!=='vouchers')url.searchParams.set('id',d.requestId);
  }else if(d.ttView==='self_test'){
    url=new URL('./KLV',SCOPE);
  }else if(d.ttView==='home'){
    url=new URL('./',SCOPE);
  }
  if(!url)return;
  event.waitUntil((async()=>{
    const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const current=clients.find(c=>{
      try{const u=new URL(c.url);return u.origin===SCOPE.origin&&u.pathname.startsWith(SCOPE.pathname);}catch(_){return false;}
    });
    if(current){
      try{
        if(d.ttView==='ops_order'&&isOpsOrderCode(d.orderCode)&&typeof current.postMessage==='function'){
          current.postMessage({type:'TT_PUSH_OPEN_OPS_ORDER',orderCode:String(d.orderCode).trim().toUpperCase()});
        }else if(d.ttView==='ctv_request'&&typeof current.postMessage==='function'){
          current.postMessage({
            type:'TT_PUSH_OPEN_CTV_REQUEST',
            requestId:isRequestId(d.requestId)?String(d.requestId).trim():'',
            requestCode:isRequestId(d.requestCode)?String(d.requestCode).trim().toUpperCase():''
          });
        }
      }catch(_){}
      if(typeof current.navigate==='function'){
        try{
          const next=await current.navigate(url.href);
          if(next?.focus){await next.focus();return;}
        }catch(_){}
      }
      if(typeof current.focus==='function'){
        try{await current.focus();return;}catch(_){}
      }
    }
    if(self.clients.openWindow)await self.clients.openWindow(url.href);
  })());
});
