import {AREAS,catalogView,suggestCatalog,publicId,validConfig,PortalSource,publicText,normalize,specialKind,inventoryState,formatPrice,viDate,draftRequest,CLOSING,compareCommitVoucherHotels} from '../src/PortalData.js';
import {DemoSource} from '../src/PortalDemo.js';
import * as pricing from '../src/PricingEngine.js';
import {bindTableImageButton} from '../src/TableImageExporter.js';
import {FirestoreCatalog,DEFAULT_COMPANY_DIRECTORY,DEFAULT_THEME,DEFAULT_TICKETS,DEFAULT_INCENTIVES,ADMIN_PERMISSIONS,STAFF_ROLE_LABELS,resolveCtvTier,DEFAULT_LOYALTY_CONFIG,normalizeMediaUrl,canUnlockCtvVault,canManageVoucherCatalog,normalizeVoucherCatalogConfig} from '../src/FirestoreCatalog.js';
import {renderSharedDirectoryList} from '../src/utils/DirectoryComponent.js';
import {isVerifiedBusinessContactEmail,normalizeDirectoryStaffList} from '../src/utils/StaffDirectoryRules.js';
import {createBenchmarkHub} from '../src/views/BenchmarkHub.js';
import {renderDesignStudio} from '../src/views/DesignStudio.js';
import {openAiPhotoModal} from '../src/views/AiPhotoHelper.js';
import {openClientQuoteModal,openFbPostModal} from '../src/views/CtvTools.js';
import {createCtvStore,renderCtvCorner} from '../src/views/CtvHub.js';
import {openSupportModal} from '../src/views/SupportIntake.js';
import {readAppState,patchAppState,clearAppState,shouldRestoreSavedState,savePendingDeepLink,readPendingDeepLink,clearPendingDeepLink} from '../src/SessionState.js';
import {enhanceDomTableAutoFit} from '../src/utils/tableAutoFit.js';
import {createExitGuard} from '../src/utils/exitGuard.js';
import {renderZoneInto} from '../src/utils/ZoneRenderer.js';
import {mountCompiledLayerCss,ensureLayerActionCaptureInstalled,applyStructuralOverrides} from '../src/utils/LayerOverrides.js';
import {renderDynamicAnchorInto} from '../src/utils/MediaZoneRuntime.js';
import {loadVisualEditor} from '../src/utils/lazyVendor.js';
import {buildCanonicalProductUrl,parseDeepLinkHash,extractTicketTypesFromProduct,ticketRequiresChildHeight,buildTicketInquiryMessage,buildTicketSystemDraft} from '../src/utils/ProductShareLinks.js';
import {dedupePhotoUrls} from '../src/utils/HotelPhotoStandards.js';
import {createLiveAutoSync} from '../src/utils/LiveAutoSync.js';
import {mountDateRangePicker,diffCalendarNights} from '../src/utils/DateRangePicker.js';
import {formatVndDot,MARKUP_PRESETS_ROOM,mountCurrencyMarkupInput} from '../src/utils/CurrencyMarkupInput.js';
import {collectDesignFontTokens,ensureFontsLoaded} from '../src/utils/FontRegistry.js';
import {parseChildAgesAndBirthdates,CHILD_AGE_INPUT_PLACEHOLDER,CHILD_AGE_INPUT_HINT} from '../src/utils/ChildAgeBirthdateParser.js';
import {initCtvTetTheme,syncCtvTetConfig,isCtvTetThemeActive} from '../src/utils/CtvTetTheme.js';

const __bootDeepLink=parseDeepLinkHash(location.hash);
if(__bootDeepLink)savePendingDeepLink(__bootDeepLink);

const KLV_PENDING_TARGET_KEY='tt_klv_pending_target_v1';
const KLV_PENDING_MIRROR_KEY='tt_klv_pending_target_mirror_v1';
const PWA_DRAFT_STORE_KEY='tt_pwa_draft_store_v1';
const KLV_TARGET_TTL_MS=30*60*1000;
const OPS_NOTI_SYNC_EVENT='tt-ops-notifications-sync';
let pwaDraftBridge=globalThis.__TT_PWA_DRAFT_BRIDGE__||null;
function getPwaDraftBridgeSync(){
 if(pwaDraftBridge)return pwaDraftBridge;
 if(globalThis.__TT_PWA_DRAFT_BRIDGE__){
  pwaDraftBridge=globalThis.__TT_PWA_DRAFT_BRIDGE__;
  return pwaDraftBridge;
 }
 return null;
}
function loadPwaDraftBridge(){
 const syncBridge=getPwaDraftBridgeSync();
 if(syncBridge)return Promise.resolve(syncBridge);
 return import('../src/utils/PwaDraftBridge.js')
  .then(mod=>{
   pwaDraftBridge=mod?.default||mod||globalThis.__TT_PWA_DRAFT_BRIDGE__||null;
   return pwaDraftBridge;
  })
  .catch(()=>getPwaDraftBridgeSync());
}
loadPwaDraftBridge();

const KLV_ORDER_CODE_RE=/^[A-Za-z0-9_-]{3,48}$/;
const KLV_COMMENT_ID_RE=/^[A-Za-z0-9_-]{3,64}$/;
const KLV_TAB_RE=/^[A-Za-z0-9_-]{2,48}$/;
const KLV_REQUEST_ID_RE=/^[A-Za-z0-9_-]{3,80}$/;

export function parseKlvQueryTarget(locInput=null){
 try{
  const loc=locInput&&typeof locInput==='object'
   ?locInput
   :(typeof locInput==='string'&&locInput.trim()
    ?new URL(locInput.trim(),'https://ctv.timestravel.vn')
    :(globalThis.location||{}));
  const sp=new URLSearchParams(String(loc?.search||''));
  let rawOrder=String(sp.get('order')||sp.get('orderCode')||sp.get('order_code')||'').trim();
  let rawComment=String(sp.get('comment')||sp.get('commentId')||'').trim();
  let rawTab=String(sp.get('tab')||'').trim();
  let rawRequestId=String(sp.get('requestId')||sp.get('request_id')||sp.get('openCtvRequestId')||'').trim();
  const hashStr=String(loc?.hash||'');
  if(hashStr){
   const cleanHash=hashStr.replace(/^#\/?/,'');
   const qIdx=cleanHash.indexOf('?');
   const hashPath=qIdx>=0?cleanHash.slice(0,qIdx):cleanHash;
   const hashQuery=qIdx>=0?cleanHash.slice(qIdx+1):'';
   const hashMatch=/^ops\/order\/([^/?#]+)/i.exec(hashPath);
   if(hashMatch&&hashMatch[1]){
    let decoded='';
    try{decoded=decodeURIComponent(hashMatch[1]).trim();}catch(_){decoded=String(hashMatch[1]).trim();}
    if(!rawOrder&&decoded)rawOrder=decoded;
   }
   if(hashQuery){
    const hsp=new URLSearchParams(hashQuery);
    if(!rawOrder)rawOrder=String(hsp.get('order')||hsp.get('orderCode')||hsp.get('order_code')||'').trim();
    if(!rawComment)rawComment=String(hsp.get('comment')||hsp.get('commentId')||'').trim();
    if(!rawTab)rawTab=String(hsp.get('tab')||'').trim();
    if(!rawRequestId)rawRequestId=String(hsp.get('requestId')||hsp.get('request_id')||hsp.get('openCtvRequestId')||'').trim();
   }
  }
  return {
   path:'/KLV',
   order:KLV_ORDER_CODE_RE.test(rawOrder)?rawOrder.toUpperCase():'',
   comment:KLV_COMMENT_ID_RE.test(rawComment)?rawComment:'',
   tab:KLV_TAB_RE.test(rawTab)?rawTab.toLowerCase():'',
   requestId:KLV_REQUEST_ID_RE.test(rawRequestId)?rawRequestId:'',
   ts:Date.now()
  };
 }catch(_){return {path:'/KLV',order:'',comment:'',tab:'',requestId:'',ts:Date.now()};}
}
export function isKlvEntryMode(locInput=null,docInput=null){
 const doc=docInput||globalThis.document;
 const loc=locInput&&typeof locInput==='object'
  ?locInput
  :(typeof locInput==='string'&&locInput.trim()
   ?(()=>{try{return new URL(locInput.trim(),'https://ctv.timestravel.vn');}catch(_){return {};}})()
   :(globalThis.location||{}));
 if(!locInput&&doc?.documentElement?.dataset?.entry==='klv')return true;
 if(/^\/klv\/?$/i.test(String(loc?.pathname||'')))return true;
 const t=parseKlvQueryTarget(loc);
 return Boolean(t.order||t.requestId||t.tab==='ctv_requests');
}
export function saveKlvPendingTarget(target,uidHint=''){
 try{
  const t=target&&typeof target==='object'?target:parseKlvQueryTarget();
  const now=Date.now();
  const rawTab=String(t.tab||'').trim();
  const rawRequestId=String(t.requestId||'').trim();
  const cleanTarget={
   path:'/KLV',
   order:KLV_ORDER_CODE_RE.test(String(t.order||''))?String(t.order).toUpperCase():'',
   comment:KLV_COMMENT_ID_RE.test(String(t.comment||''))?String(t.comment):'',
   tab:KLV_TAB_RE.test(rawTab)?rawTab.toLowerCase():'',
   requestId:KLV_REQUEST_ID_RE.test(rawRequestId)?rawRequestId:'',
   ts:now
  };
  const serialized=JSON.stringify(cleanTarget);
  sessionStorage.setItem(KLV_PENDING_TARGET_KEY,serialized);
  const uid=String(uidHint||globalThis.__TT_PORTAL_UID_HINT__||'anon').trim()||'anon';
  const b=getPwaDraftBridgeSync();
  if(b&&typeof b.saveKlvPendingTargetMirror==='function'){
   b.saveKlvPendingTargetMirror(cleanTarget,{uid,now,ttlMs:KLV_TARGET_TTL_MS});
  }else{
   try{sessionStorage.setItem('tt-klv-pending-target',serialized);}catch(_){}
   try{
    localStorage.setItem(KLV_PENDING_MIRROR_KEY,JSON.stringify({
     uid,
     target:cleanTarget,
     savedAt:now,
     expiresAt:now+KLV_TARGET_TTL_MS
    }));
   }catch(_){}
  }
 }catch(_){}
}
export function readKlvPendingTarget(uidHint=''){
 const normalizeParsed=(parsed)=>{
  if(!parsed||parsed.path!=='/KLV')return null;
  if(Number.isFinite(parsed.ts)&&Date.now()-parsed.ts>KLV_TARGET_TTL_MS)return null;
  const rawTab=String(parsed.tab||'').trim();
  const rawRequestId=String(parsed.requestId||'').trim();
  return {
   path:'/KLV',
   order:KLV_ORDER_CODE_RE.test(String(parsed.order||''))?String(parsed.order).toUpperCase():'',
   comment:KLV_COMMENT_ID_RE.test(String(parsed.comment||''))?String(parsed.comment):'',
   tab:KLV_TAB_RE.test(rawTab)?rawTab.toLowerCase():'',
   requestId:KLV_REQUEST_ID_RE.test(rawRequestId)?rawRequestId:''
  };
 };
 try{
  const raw=sessionStorage.getItem(KLV_PENDING_TARGET_KEY);
  if(raw){
   const parsed=JSON.parse(raw);
   const norm=normalizeParsed(parsed);
   if(norm)return norm;
   sessionStorage.removeItem(KLV_PENDING_TARGET_KEY);
  }
 }catch(_){}
 const expectedUid=String(uidHint||globalThis.__TT_PORTAL_UID_HINT__||'anon').trim()||'anon';
 const b=getPwaDraftBridgeSync();
 if(b&&typeof b.readKlvPendingTargetMirror==='function'){
  try{
   const mirrored=b.readKlvPendingTargetMirror({uid:expectedUid});
   const norm=normalizeParsed(mirrored);
   if(norm)return norm;
  }catch(_){}
 }
 try{
  const rawLocal=localStorage.getItem(KLV_PENDING_MIRROR_KEY);
  if(!rawLocal)return null;
  const parsed=JSON.parse(rawLocal);
  const exp=Number(parsed?.expiresAt||0);
  if(!Number.isFinite(exp)||exp<=Date.now()){
   localStorage.removeItem(KLV_PENDING_MIRROR_KEY);
   return null;
  }
  const storedUid=String(parsed?.uid||'anon').trim()||'anon';
  if(storedUid!=='anon'&&expectedUid!=='anon'&&storedUid!==expectedUid)return null;
  return normalizeParsed(parsed?.target||null);
 }catch(_){
  try{localStorage.removeItem(KLV_PENDING_MIRROR_KEY);}catch(__){}
  return null;
 }
}
export function clearKlvPendingTarget(){
 try{sessionStorage.removeItem(KLV_PENDING_TARGET_KEY);}catch(_){}
 try{sessionStorage.removeItem('tt-klv-pending-target');}catch(_){}
 try{localStorage.removeItem(KLV_PENDING_MIRROR_KEY);}catch(_){}
 const b=getPwaDraftBridgeSync();
 if(b&&typeof b.clearKlvPendingTargetMirror==='function'){
  try{b.clearKlvPendingTargetMirror();}catch(_){}
 }
}
const __bootKlvPath=/^\/klv\/?$/i.test(String(location?.pathname||''));
const __bootKlvTarget=parseKlvQueryTarget();
const __bootKlvHasDeepLink=Boolean(__bootKlvTarget.order||__bootKlvTarget.requestId||__bootKlvTarget.tab==='ctv_requests');
if(__bootKlvPath||__bootKlvHasDeepLink){
 document.documentElement.dataset.entry='klv';
 saveKlvPendingTarget(__bootKlvTarget);
 if(!__bootKlvPath&&__bootKlvHasDeepLink){
  try{
   const qs=new URLSearchParams();
   if(__bootKlvTarget.order)qs.set('order',__bootKlvTarget.order);
   if(__bootKlvTarget.comment)qs.set('comment',__bootKlvTarget.comment);
   if(__bootKlvTarget.tab)qs.set('tab',__bootKlvTarget.tab);
   if(__bootKlvTarget.requestId)qs.set('requestId',__bootKlvTarget.requestId);
   history.replaceState(history.state,'','/KLV?'+qs.toString());
  }catch(_){}
 }
}else{
 const __pendingKlv=readKlvPendingTarget();
 const __hasGoogleRedirect=(()=>{try{return Boolean(sessionStorage.getItem('tt_google_mode'));}catch(_){return false;}})();
 const __hasPwaUpdateToken=(()=>{try{return new URLSearchParams(String(location?.search||'')).has('_u');}catch(_){return false;}})();
 if(__pendingKlv&&(__hasGoogleRedirect||__hasPwaUpdateToken)){
  document.documentElement.dataset.entry='klv';
  try{
   const qs=new URLSearchParams();
   if(__pendingKlv.order)qs.set('order',__pendingKlv.order);
   if(__pendingKlv.comment)qs.set('comment',__pendingKlv.comment);
   if(__pendingKlv.tab)qs.set('tab',__pendingKlv.tab);
   if(__pendingKlv.requestId)qs.set('requestId',__pendingKlv.requestId);
   const qStr=qs.toString();
   history.replaceState(history.state,'','/KLV'+(qStr?'?'+qStr:''));
  }catch(_){}
 }
}

const RUNTIME_ERR_KEY='tt-runtime-errors-v1';
function recordRuntimeError(sourceTag, err, extra={}){
 try{
  const list=JSON.parse(sessionStorage.getItem(RUNTIME_ERR_KEY)||'[]');
  const arr=Array.isArray(list)?list:[];
  arr.push({
   at:new Date().toISOString(),
   source:String(sourceTag||'runtime'),
   message:String(err?.message||err||'Unknown error').slice(0,240),
   stack:String(err?.stack||'').slice(0,500),
   ...extra
  });
  sessionStorage.setItem(RUNTIME_ERR_KEY,JSON.stringify(arr.slice(-20)));
 }catch(_){}
}
window.__ttRecordRuntimeError=recordRuntimeError;
window.addEventListener('error',ev=>{recordRuntimeError('window.error',ev?.error||ev?.message,{file:ev?.filename||'',line:ev?.lineno||0});});
window.addEventListener('unhandledrejection',ev=>{recordRuntimeError('unhandledrejection',ev?.reason||'Promise rejected');});

let appStateRestoredOnce=false;
let scrollSaveTimer=null;
let pendingRestoreScroll=null;
function captureLeftScroll(){
 try{return Math.max(0,Math.round(document.querySelector('#tt-benchmark-hub .tt-split-left')?.scrollTop||0));}catch{return 0;}
}
function captureStayInputs(){
 return {
  hotelId:routeFrom().view==='stay'?(routeFrom().id||''):'',
  from:$('p4-from')?.value||'',
  to:$('p4-to')?.value||'',
  rooms:Number($('p4-rooms')?.value)||1,
  adults:Number($('p4-adults')?.value)||2,
  ages:$('p4-ages')?.value||'',
  market:$('p4-market')?.value||'domestic',
  segment:$('p4-segment')?.value||'FIT'
 };
}
function persistCurrentViewState(extra={}){
 try{
  const r=routeFrom();
  const hs=benchmarkHub?.getState?.()||{};
  patchAppState({
   route:r.view||'hub',
   routeArg:r.id||'',
   hubTab:hs.tab||'hotels',
   selectedId:hs.selectedId||null,
   selectedItemKind:hs.selectedItemKind||null,
   detailView:hs.detailView||'rates',
   q:hs.q||'',
   province:hs.province||'',
   stay:captureStayInputs(),
   leftScrollTop:captureLeftScroll(),
   scrollY:window.scrollY||document.documentElement.scrollTop||0,
   ...extra
  });
 }catch(_){}
}
function scheduleScrollSave(){
 if(scrollSaveTimer)clearTimeout(scrollSaveTimer);
 scrollSaveTimer=setTimeout(()=>persistCurrentViewState(),220);
}
window.addEventListener('scroll',scheduleScrollSave,{passive:true});
document.addEventListener('scroll',e=>{if(e.target&&e.target.classList&&e.target.classList.contains('tt-split-left'))scheduleScrollSave();},{passive:true,capture:true});
window.addEventListener('pagehide',()=>persistCurrentViewState());
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')persistCurrentViewState();});
document.addEventListener('times-request-logout-code',()=>{
 appStateRestoredOnce=false;
 pendingRestoreScroll=null;
 pwaPortalSnapshotRestoredOnce=false;
 clearAppState();
 try{localStorage.removeItem(PWA_DRAFT_STORE_KEY);}catch(_){}
 clearKlvPendingTarget();
 const b=getPwaDraftBridgeSync();
 if(b&&typeof b.clearAllPwaDraftsOnLogout==='function'){try{b.clearAllPwaDraftsOnLogout();}catch(_){}}
 const toast=$('tt-pwa-restore-toast');
 if(toast)toast.remove();
});

const isRoleplaySessionActive=()=>{
 try{if(sessionStorage.getItem('tt_roleplay_active')==='1')return true;}catch(_){}
 return /[?&]roleplay=1(?:&|$|#)/.test(String(location.search||'')+String(location.hash||''));
};
const isPilotCtvPersonaActive=()=>{
 try{
  if(fbUserState?.isPilotCtvPersona===true)return true;
  const pFromState=String(fbUserState?.pilotPersonaActive||'').trim().toLowerCase();
  if(pFromState==='ctv')return true;
  const envFromGlobal=String(globalThis.__TT_ACTIVE_OPS_DATA_ENV__||'').trim().toLowerCase();
  const envFromStore=String(sessionStorage.getItem('tt_ops_pilot_env')||'').trim().toLowerCase();
  const dataEnv=envFromGlobal==='live'||envFromGlobal==='pilot'?envFromGlobal:(envFromStore==='live'||envFromStore==='pilot'?envFromStore:'');
  if(dataEnv!=='pilot')return false;
  return String(sessionStorage.getItem('tt_ops_pilot_persona')||'').trim().toLowerCase()==='ctv';
 }catch(_){
  return Boolean(fbUserState?.isPilotCtvPersona===true);
 }
};
const isEffectiveAdminSession=()=>Boolean(
 fbUserState?.logged
 &&!fbUserState?.isRoleplay
 &&!isRoleplaySessionActive()
 &&!isPilotCtvPersonaActive()
);
function getActiveSalesListForPortal(){
 const dirStaff=Array.isArray(siteContent?.directory?.staff)&&siteContent.directory.staff.length
  ? siteContent.directory.staff
  : (Array.isArray(siteContent?.publicSales)&&siteContent.publicSales.length
    ? siteContent.publicSales
    : DEFAULT_COMPANY_DIRECTORY.staff);
 const normalized=normalizeDirectoryStaffList(dirStaff||[],{includeInactive:false,ensureVerifiedActiveStaff:true});
 const salesOnly=normalized.filter(s=>
  Boolean(s?.email)
  &&s.active!==false
  &&s.departed!==true
  &&s.acceptingOrders!==false
  &&(s.groupKey==='sales_product'||s.acceptingOrders===true)
 );
 const listOut=salesOnly.length?salesOnly:normalized;
 if(typeof window!=='undefined'){
  window.__ttSiteContent=siteContent;
  window.__ttActiveSalesList=listOut;
 }
 return listOut;
}
function getAssignedSalesEmailForPortal(){
 return String(
  fbUserState?.assignedSalesEmail
  ||fbUserState?.ctvAccount?.assignedSalesEmail
  ||fbUserState?.accountDoc?.assignedSalesEmail
  ||fbUserState?.profile?.assignedSalesEmail
  ||''
 ).trim().toLowerCase();
}
function isInternalSalesCheckoutActor(){
 return Boolean(isEffectiveAdminSession()&&!isPilotCtvPersonaActive()&&canOpenOpsWorkspace());
}
async function handleSalesCheckoutToKlv(prefill={}){
 if(!isInternalSalesCheckoutActor())return false;
 const cleanPrefill=prefill&&typeof prefill==='object'?{...prefill}:{};
 let linkedOrderCode=String(
  cleanPrefill.linkedOrderCode
  ||cleanPrefill.existingOrderCode
  ||cleanPrefill.quoteLinkedOrderCode
  ||''
 ).trim().toUpperCase();
 const quoteCode=String(cleanPrefill.sourceQuoteCode||cleanPrefill.quoteCode||'').trim().toUpperCase();
 if(!linkedOrderCode&&quoteCode&&fbUserState?.logged&&typeof globalThis.fetch==='function'){
  try{
   const tok=await fbUserState.getToken?.();
   if(tok){
    const res=await globalThis.fetch('/api/ops-orders',{
     method:'POST',
     headers:{'Content-Type':'application/json',Authorization:'Bearer '+tok},
     credentials:'same-origin',
     body:JSON.stringify({action:'lookup_order_or_quote',quoteCode})
    });
    const json=await res.json().catch(()=>null);
    if(res.ok&&json?.ok&&json?.alreadyOrdered&&json?.orderCode){
     linkedOrderCode=String(json.orderCode).trim().toUpperCase();
    }
   }
  }catch(_){}
 }
 if(linkedOrderCode){
  await openLazyOpsWorkspace('order-detail',{orderCode:linkedOrderCode});
  return {opened:'order-detail',orderCode:linkedOrderCode};
 }
 await openLazyOpsWorkspace('create-order',{
  ...cleanPrefill,
  ...(quoteCode?{sourceQuoteCode:quoteCode}:{})
 });
 return {opened:'create-order',sourceQuoteCode:quoteCode};
}
if(typeof window!=='undefined'){
 window.__ttOpenOpsDetailedOrder=(prefill={})=>openLazyOpsWorkspace('create-order',prefill||{});
 window.__ttOpenOpsOrderDetail=(orderCode,extra={})=>openLazyOpsWorkspace('order-detail',{orderCode, ...(extra||{})});
 window.__ttGetFirebaseIdToken=()=>fbUserState?.getToken?.()||Promise.resolve(null);
}
const $=id=>document.getElementById(id);
const fsClient=new FirestoreCatalog({projectId:'timestravelctv',roleplay:isRoleplaySessionActive()});
const ctvStore=createCtvStore();
let ctvLoyaltyState={summary:null,recentNotifications:[],unreadCount:0};
let opsNotiState={items:[],unreadCount:0};
let notiFetchEpoch=0;
let opsNotiAbortCtrl=null;
function isCtvOrPilotCtvNotiMode(){
 try{
  const pStore=String(sessionStorage.getItem('tt_ops_pilot_persona')||'').trim().toLowerCase();
  if(pStore==='ctv')return true;
 }catch(_){}
 if(isPilotCtvPersonaActive())return true;
 return !isEffectiveAdminSession()||!canOpenOpsWorkspace();
}
function resetOpsNotiStateForCtv(){
 notiFetchEpoch+=1;
 if(opsNotiAbortCtrl){try{opsNotiAbortCtrl.abort();}catch(_){}opsNotiAbortCtrl=null;}
 opsNotiState={items:[],unreadCount:0};
}
function formatPublicStaffTitle(rawTitle,staffRole=''){
 const original=String(rawTitle||'').trim().normalize('NFC');
 const role=String(staffRole||'').trim().toLowerCase();
 const isSalesRole=role==='sales'||role==='ops_sales'||role==='sale';
 const roleFallbackMap={
  accountant:'Kế toán',ops_accountant:'Kế toán',ke_toan:'Kế toán',
  product:'Sản phẩm',product_staff:'Sản phẩm',ops_product:'Sản phẩm',
  operator:'Điều hành',ops_operator:'Điều hành',
  marketing:'Marketing',hr:'Nhân sự',admin:'Hành chính',it:'IT'
 };
 if(!original)return isSalesRole?'Sales':'';
 const folded=original.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[đĐ]/g,'d').toLowerCase();
 if(!/\b(?:thu\s*viec|probation(?:ary)?|thuc\s*tap(?:\s*sinh)?|intern(?:ship)?)\b/.test(folded))return original;
 const mentionsSales=/\b(?:sales?|nvkd|kinh\s*doanh|tu\s*van)\b/.test(folded);
 const mentionsOtherDept=/\b(?:ke\s*toan|accountant|accounting|tai\s*chinh|san\s*pham|nguon\s*hang|product|dieu\s*hanh|operator|operation|marketing|mkt|truyen\s*thong|content|thiet\s*ke|design|media|hanh\s*chinh|nhan\s*su|tuyen\s*dung|hr|it|ky\s*thuat|cong\s*nghe|cskh|cham\s*soc\s*khach\s*hang|phap\s*che)\b/.test(folded);
 const isManagerTitle=/\b(?:truong|manager|lead|leader|giam\s*doc|pho\s*phong|director|head|agm|ceo|founder)\b/.test(folded);
 if(!mentionsOtherDept&&!isManagerTitle&&(mentionsSales||isSalesRole||!roleFallbackMap[role]))return 'Sales';
 let cleaned=original
  .replace(/\(\s*(?:nhân\s*viên\s*)?(?:thử\s*việc|thu\s*viec|probation(?:ary)?|thực\s*tập(?:\s*sinh)?|thuc\s*tap(?:\s*sinh)?|intern(?:ship)?)\s*\)/giu,' ')
  .replace(/[-–—/|,·•:]\s*(?:nhân\s*viên\s*)?(?:thử\s*việc|thu\s*viec|probation(?:ary)?|thực\s*tập(?:\s*sinh)?|thuc\s*tap(?:\s*sinh)?|intern(?:ship)?)\b/giu,' ')
  .replace(/\b(?:thử\s*việc|thu\s*viec|probation(?:ary)?|thực\s*tập(?:\s*sinh)?|thuc\s*tap(?:\s*sinh)?|intern(?:ship)?)\s*[-–—/|,·•:]\s*/giu,' ')
  .replace(/\b(?:thử\s*việc|thu\s*viec|probation(?:ary)?|thực\s*tập(?:\s*sinh)?|thuc\s*tap(?:\s*sinh)?|intern(?:ship)?)\b/giu,' ')
  .replace(/\(\s*\)/g,' ')
  .replace(/^[\s\-–—/|,·•:]+|[\s\-–—/|,·•:]+$/g,'')
  .replace(/\s{2,}/g,' ')
  .trim();
 if(!cleaned||/^(?:nhân\s*viên|nhan\s*vien|nv)$/i.test(cleaned)){
  return roleFallbackMap[role]||(isSalesRole?'Sales':'Nhân sự Times Travel');
 }
 return cleaned;
}
let klvFlowSeq=0;
let siteContent={design:{heroEnabled:true,heroEffect:'slide',heroAutoplayMs:5000,heroSlides:[],hotelMedia:{},aiMailConfig:{enabled:false,provider:'manual'},theme:{...DEFAULT_THEME}},deals:[],inventory:[],landtours:[],tickets:[...DEFAULT_TICKETS],incentives:{...DEFAULT_INCENTIVES},flights:[],directory:DEFAULT_COMPANY_DIRECTORY};
let fbUserState={logged:false,isSuperAdmin:false,isAdmin:false,staffRole:'ctv',permissions:{},email:'',getToken:async()=>null};
fsClient.setAuthTokenProvider(async()=>{try{return (await fbUserState.getToken?.())||null;}catch(_){return null;}});
let benchmarkHub=null;
let visualEditorInst=null;
const canAccessDesign=()=>Boolean(isEffectiveAdminSession()&&(fbUserState.isSuperAdmin||(fbUserState.isAdmin&&(fbUserState.permissions?.design_media||fbUserState.permissions?.deals_stopsales||fbUserState.permissions?.inventory_flights))));
const canEditVisual=()=>Boolean(isEffectiveAdminSession()&&(fbUserState.isSuperAdmin||(fbUserState.isAdmin&&fbUserState.permissions?.design_media)));
const canAccessAiMail=()=>Boolean(isEffectiveAdminSession()&&(fbUserState.isSuperAdmin||(fbUserState.isAdmin&&fbUserState.permissions?.ai_email_connect)));
const canWriteContent=()=>Boolean(isEffectiveAdminSession()&&(fbUserState.isSuperAdmin||(fbUserState.isAdmin&&fbUserState.permissions?.write_content)));
const canEditHotel=()=>Boolean(isEffectiveAdminSession()&&(fbUserState.isSuperAdmin||(fbUserState.isAdmin&&fbUserState.permissions?.edit_hotel_sync)));
const canEditDirectory=()=>Boolean(isEffectiveAdminSession()&&(fbUserState.isSuperAdmin||(fbUserState.isAdmin&&fbUserState.staffRole==='admin')));
const canCtvOrders=()=>Boolean(isEffectiveAdminSession()&&(fbUserState.isSuperAdmin||(fbUserState.isAdmin&&(fbUserState.permissions?.approve_ctv||fbUserState.permissions?.manage_requests||fbUserState.staffRole==='sales'))));
const canDeals=()=>Boolean(isEffectiveAdminSession()&&(fbUserState.isSuperAdmin||(fbUserState.isAdmin&&fbUserState.permissions?.deals_stopsales)));
const canIncentives=()=>Boolean(isEffectiveAdminSession()&&(fbUserState.isSuperAdmin||(fbUserState.isAdmin&&(fbUserState.permissions?.deals_stopsales||fbUserState.permissions?.manage_ctv_vouchers))));
const canLoyaltyAdmin=()=>Boolean(isEffectiveAdminSession()&&(fbUserState.isSuperAdmin||(fbUserState.isAdmin&&fbUserState.permissions?.manage_ctv_vouchers)));
const canManagePhotos=()=>Boolean(
 isEffectiveAdminSession()
 &&(
  fbUserState.isSuperAdmin
  ||(fbUserState.isAdmin&&Boolean(fbUserState.permissions?.design_media||fbUserState.permissions?.edit_hotel_sync))
 )
);
const canViewStaffAllotment=()=>{
 if(!isEffectiveAdminSession())return false;
 const r=String(fbUserState.staffRole||'').trim().toLowerCase();
 return Boolean(
  fbUserState.isSuperAdmin
  ||fbUserState.isAdmin
  ||fbUserState.isStaff
  ||['founder','super_admin','admin','director','manager','team_lead','product','product_staff','ops_product','sales','ops_sales','sale','ops','operator','ops_operator','accountant','cskh'].includes(r)
  ||fbUserState.permissions?.inventory_flights
  ||fbUserState.permissions?.design_media
  ||fbUserState.permissions?.edit_hotel_sync
  ||fbUserState.permissions?.ops_access
  ||fbUserState.permissions?.ops_orders
 );
};
const canManageAllotmentVisibility=()=>{
 if(!isEffectiveAdminSession())return false;
 if(fbUserState.isSuperAdmin)return true;
 const r=String(fbUserState.staffRole||'').trim().toLowerCase();
 if(['founder','super_admin','admin','product','product_staff','ops_product'].includes(r))return true;
 if(fbUserState.isAdmin&&!['sales','ops_sales','sale','ctv','accountant','manager','team_lead','director'].includes(r)&&fbUserState.permissions?.inventory_flights)return true;
 return false;
};
const canOpenOpsWorkspace=()=>Boolean(
 isEffectiveAdminSession()
 &&(
  fbUserState.isSuperAdmin
  ||fbUserState.isAdmin
  ||fbUserState.isStaff
  ||fbUserState.permissions?.ops_access
  ||fbUserState.permissions?.ops_orders
  ||['sales','cskh','team_lead','ops','product_staff','accountant','accountant_payment','accountant_general','accountant_tax','payment_accountant','agm','founder','director','admin','super_admin'].includes(String(fbUserState.staffRole||'').toLowerCase())
 )
);
const isAdminFloatingModalOpen=()=>Boolean(($('tt-design-studio')&&!$('tt-design-studio').hidden)||($('p5-workspace')&&!$('p5-workspace').hidden));
function clearAdminNavActive(){
 for(const id of ['tt-design-open','tt-hotel-media-r2-open','tt-ai-connect-open','tt-admins-open','tt-landtour-write-open','tt-ctv-approve-open','tt-deals-open','tt-incentives-open','tt-loyalty-admin-open','p5-workspace-open']){
  if($(id))$(id).classList.remove('active');
 }
}
function syncAdminBackdropAndFab(){
 const anyOpen=isAdminFloatingModalOpen();
 if($('tt-floating-ws-backdrop'))$('tt-floating-ws-backdrop').hidden=!anyOpen;
 document.body.classList.toggle('tt-modal-open',anyOpen);
 syncAdminNavButtons();
}
function closeAdminFloatingModals(){
 if($('tt-design-studio')){
  $('tt-design-studio').hidden=true;
  $('tt-design-studio').classList.remove('tt-ctv-orders-fullpage');
 }
 if($('p5-workspace'))$('p5-workspace').hidden=true;
 clearAdminNavActive();
 syncAdminBackdropAndFab();
}
function syncVeFabState(detail={}){
 const fab=$('tt-ve-fab');
 if(!fab)return;
 const active=Boolean(detail.active);
 const editMode=Boolean(detail.editMode);
 fab.classList.toggle('is-editing',active&&editMode);
 fab.classList.toggle('is-paused',active&&!editMode);
 const lbl=fab.querySelector('.tt-ve-fab-label');
 if(lbl)lbl.textContent=active?(editMode?'Đang sửa':'Tạm tắt'):'Sửa web';
}
function syncAdminNavButtons(){
 const unlocked=Boolean(source&&(source.code||source.vaultKey||mode==='demo'));
 const effectiveAdmin=isEffectiveAdminSession();
 const effSuperAdmin=Boolean(effectiveAdmin&&fbUserState.isSuperAdmin);
 const effAdmin=Boolean(effectiveAdmin&&fbUserState.isAdmin);
 if($('tt-landtour-write-open'))$('tt-landtour-write-open').hidden=!canWriteContent();
 if($('tt-ctv-approve-open'))$('tt-ctv-approve-open').hidden=!canCtvOrders();
 syncSalesCtvReqMenuBadge();
 if($('tt-deals-open'))$('tt-deals-open').hidden=!canDeals();
 if($('tt-incentives-open'))$('tt-incentives-open').hidden=!canIncentives();
 if($('tt-loyalty-admin-open'))$('tt-loyalty-admin-open').hidden=!canLoyaltyAdmin();
 if($('tt-hotel-media-r2-open'))$('tt-hotel-media-r2-open').hidden=!(canEditHotel()||canEditVisual());
 if($('tt-design-open'))$('tt-design-open').hidden=true;
 if($('tt-visual-editor-open'))$('tt-visual-editor-open').hidden=!canEditVisual();
 if($('tt-ve-fab'))$('tt-ve-fab').hidden=!canEditVisual()||isAdminFloatingModalOpen();
 if($('tt-ai-connect-open'))$('tt-ai-connect-open').hidden=!canAccessAiMail();
 if($('tt-admins-open'))$('tt-admins-open').hidden=!effSuperAdmin;
 if($('p4-edit-hotel'))$('p4-edit-hotel').hidden=!canEditHotel();
 if($('mast-refresh-btn'))$('mast-refresh-btn').hidden=!unlocked;
 if($('mast-logout-btn'))$('mast-logout-btn').hidden=!unlocked&&!fbUserState.logged;
 const showOpsBtns=canOpenOpsWorkspace();
 if($('tt-drawer-ops-quick-btn'))$('tt-drawer-ops-quick-btn').hidden=!showOpsBtns;
 if($('tt-drawer-ops-work-btn'))$('tt-drawer-ops-work-btn').hidden=!showOpsBtns;
 if($('tt-drawer-ops-group'))$('tt-drawer-ops-group').hidden=!showOpsBtns;
 if($('tt-drawer-ops-quick-mobile-btn'))$('tt-drawer-ops-quick-mobile-btn').hidden=!showOpsBtns;
 if($('tt-drawer-ops-work-mobile-btn'))$('tt-drawer-ops-work-mobile-btn').hidden=!showOpsBtns;
 if(!effectiveAdmin&&$('p5-workspace-open'))$('p5-workspace-open').hidden=true;
 const admGrp=$('tt-drawer-admin-group');
 if(admGrp){
  const anyAdm=effectiveAdmin&&(canWriteContent()||canCtvOrders()||canDeals()||canIncentives()||canLoyaltyAdmin()||canAccessAiMail()||effSuperAdmin||($('p5-workspace-open')&&!$('p5-workspace-open').hidden));
  admGrp.hidden=!anyAdm;
 }
 const uLbl=$('tt-drawer-user-label');
 const emailOrLabel=fbUserState.email||(unlocked?'CTV (Mã truy cập)':'Cổng CTV Times Travel');
 if(uLbl)uLbl.textContent=emailOrLabel;
 const avEl=$('tt-drawer-avatar');
 if(avEl){
  const init=String(fbUserState.email||'TT').replace(/@.*$/,'').slice(0,2).toUpperCase();
  avEl.textContent=init||'TT';
 }
 const roleBadge=$('tt-drawer-role-badge');
 if(roleBadge){
  const rKey=effSuperAdmin?'super_admin':(effAdmin?(fbUserState.staffRole||'admin'):(effectiveAdmin?(fbUserState.staffRole||'ctv'):'ctv'));
  const rLabel=isPilotCtvPersonaActive()?'CTV Pilot (TEST)':(STAFF_ROLE_LABELS[rKey]||'Cộng tác viên');
  roleBadge.textContent=`${rLabel} · Xem chi tiết quyền ›`;
 }
}
function openRolePermissionsModal(){
 const dlg=$('tt-role-perms-modal'), body=$('tt-role-perms-body');
 if(!dlg||!body)return;
 body.replaceChildren();
 const effectiveAdmin=isEffectiveAdminSession();
 const effSuperAdmin=Boolean(effectiveAdmin&&fbUserState.isSuperAdmin);
 const effAdmin=Boolean(effectiveAdmin&&fbUserState.isAdmin);
 const rKey=effSuperAdmin?'super_admin':(effAdmin?(fbUserState.staffRole||'admin'):(effectiveAdmin?(fbUserState.staffRole||'ctv'):'ctv'));
 const rLabel=isPilotCtvPersonaActive()?'CTV Pilot (TEST)':(STAFF_ROLE_LABELS[rKey]||'Cộng tác viên');
 const top=node('div',undefined,'tt-rp-summary');
 top.append(
  node('p',fbUserState.email||'Phiên Cộng tác viên (Mã truy cập)','tt-rp-email'),
  node('span',rLabel,'tt-role-pill')
 );
 body.append(top);
 const granted=[], locked=[];
 for(const p of ADMIN_PERMISSIONS){
  const has=Boolean(effSuperAdmin||(effAdmin&&fbUserState.permissions?.[p.key]));
  if(has)granted.push(p);
  else locked.push(p);
 }
 const renderGroup=(title,items,cls)=>{
  const sec=node('section',undefined,'tt-rp-group '+cls);
  sec.append(node('h3',`${title} (${items.length})`));
  if(!items.length){
   sec.append(node('p','Không có mục nào.','p4note'));
  }else{
   const ul=node('ul',undefined,'tt-rp-list');
   for(const it of items)ul.append(node('li',it.label));
   sec.append(ul);
  }
  body.append(sec);
 };
 if(effSuperAdmin||effAdmin){
  renderGroup('Quyền bạn đang sở hữu',granted,'granted');
  renderGroup('Quyền chưa được cấp',locked,'locked');
 }else{
  const ctvSec=node('section',undefined,'tt-rp-group granted');
  ctvSec.append(node('h3','Quyền lợi Cộng tác viên'));
  const ul=node('ul',undefined,'tt-rp-list');
  for(const lbl of [
   'Tra cứu toàn bộ bảng giá CTV khách sạn 1:1, Landtour, Vé vui chơi & Quỹ phòng mở bán',
   'Cộng lãi bán nhanh (+100k..+500k), tạo báo giá Zalo & chụp ảnh PNG gửi khách',
   'Lưu danh sách khách sạn yêu thích & gửi yêu cầu kiểm quỹ trực tiếp cho Sales'
  ])ul.append(node('li',lbl));
  ctvSec.append(ul);
  body.append(ctvSec);
  renderGroup('Quyền quản trị (dành cho nhân sự nội bộ Times Travel)',locked,'locked');
 }
 if(!dlg.open)dlg.showModal();
}
const setLoading=(on,text)=>{
 const el=$('tt-loading');if(!el)return;
 if(text&&$('tt-loading-text'))$('tt-loading-text').textContent=text;
 el.hidden=!on;
};
let loaderDepth=0;
async function runWithLoader(taskFn,text='Đang tải…'){
 loaderDepth++;
 let shown=false;
 const timer=setTimeout(()=>{shown=true;setLoading(true,text);},120);
 const safety=setTimeout(()=>{if(shown)setLoading(false);},15000);
 try{
  return await taskFn();
 }finally{
  clearTimeout(timer);
  clearTimeout(safety);
  loaderDepth=Math.max(0,loaderDepth-1);
  if(shown&&loaderDepth===0)setLoading(false);
 }
}
function setBannerCollapsed(collapsed,{save=false}={}){
 document.body.classList.toggle('tt-header-collapsed',Boolean(collapsed));
 const tb=$('tt-banner-toggle');
 if(tb)tb.setAttribute('aria-expanded',String(!collapsed));
 if(save){try{localStorage.setItem('tt_banner_collapsed_v42',collapsed?'1':'0');}catch(_){}}
 const pop=$('tt-hdr-noti-pop');
 if(pop&&!pop.hidden&&pop.classList.contains('is-portaled')){
  requestAnimationFrame(()=>syncPortaledNotiPopPosition());
 }
}
function openSideDrawer(){
 closeHeaderNotiPop();
 closeZaloGroupsPopovers();
 const d=$('tt-side-drawer'), b=$('tt-drawer-backdrop'), trig=$('tt-drawer-open');
 if(!d)return;
 d.classList.add('open');
 d.setAttribute('aria-hidden','false');
 if(b)b.hidden=false;
 if(trig)trig.setAttribute('aria-expanded','true');
 document.body.classList.add('tt-drawer-open');
}
function closeSideDrawer(){
 const d=$('tt-side-drawer'), b=$('tt-drawer-backdrop'), trig=$('tt-drawer-open');
 if(!d)return;
 d.classList.remove('open');
 d.setAttribute('aria-hidden','true');
 if(b)b.hidden=true;
 if(trig)trig.setAttribute('aria-expanded','false');
 document.body.classList.remove('tt-drawer-open');
}
if($('tt-banner-toggle')){
 const savedColl=(()=>{try{return localStorage.getItem('tt_banner_collapsed_v42');}catch{return null;}})();
 if(savedColl==='1'||(savedColl===null&&window.innerWidth<=768))setBannerCollapsed(true);
 $('tt-banner-toggle').onclick=()=>setBannerCollapsed(!document.body.classList.contains('tt-header-collapsed'),{save:true});
}
if($('tt-drawer-open'))$('tt-drawer-open').onclick=openSideDrawer;
if($('tt-drawer-close'))$('tt-drawer-close').onclick=closeSideDrawer;
if($('tt-drawer-backdrop'))$('tt-drawer-backdrop').onclick=closeSideDrawer;
if($('tt-side-drawer'))$('tt-side-drawer').addEventListener('click',e=>{
 const tabBtn=e.target?.closest?.('[data-drawer-hub-tab]');
 if(tabBtn){
  closeSideDrawer();
  go('hub');
  benchmarkHub?.setTab(tabBtn.dataset.drawerHubTab);
  return;
 }
 const routeBtn=e.target?.closest?.('[data-drawer-route]');
 if(routeBtn){
  closeSideDrawer();
  go(routeBtn.dataset.drawerRoute);
  return;
 }
 if(e.target?.closest?.('.tt-drawer-item'))closeSideDrawer();
});
if($('tt-side-drawer'))$('tt-side-drawer').querySelectorAll('details.tt-drawer-acc').forEach(acc=>{
 acc.addEventListener('toggle',()=>{
  if(!acc.open)return;
  const body=$('tt-side-drawer')?.querySelector?.('.tt-drawer-body');
  if(!body)return;
  requestAnimationFrame(()=>{
   try{acc.scrollIntoView({block:'nearest',behavior:'smooth'});}catch(_){}
  });
 });
});
async function openVisualEditor({preserveCurrentView=false}={}){
 if(!canEditVisual())return;
 closeSideDrawer();
 if(visualEditorInst?.isActive?.()){
  if(preserveCurrentView&&typeof visualEditorInst.togglePauseBrowse==='function'){
   visualEditorInst.togglePauseBrowse();
   return;
  }
  visualEditorInst.destroy();
  visualEditorInst=null;
  syncVeFabState({active:false,editMode:false});
  return;
 }
 closeAdminFloatingModals();
 if($('tt-ctv-hub'))$('tt-ctv-hub').hidden=true;
 if(!preserveCurrentView){
  go('hub');
 }else{
  const curView=routeFrom().view;
  if(!curView||!routes.includes(curView))go('hub');
 }
 setLoading(true,'Đang mở Trình chỉnh sửa trang web trực quan…');
 try{
  const mod=await loadVisualEditor();
  if(!mod||typeof mod.mountVisualEditor!=='function')throw Error('VISUAL_EDITOR_UNAVAILABLE');
  const origDesignSnapshot=structuredClone(siteContent.design||{});
  visualEditorInst=mod.mountVisualEditor({
   getSiteContent:()=>siteContent,
   getHotels:()=>list,
   getTickets:()=>siteContent?.tickets||[],
   getLandtours:()=>siteContent?.landtours||[],
   firestore:fsClient,
   webhookUrl:source?.url||'',
   sheetBaseUrl:siteContent?.design?.sheetBaseUrl||'',
   adminEmail:fbUserState.email||'',
   getAdminToken:fbUserState.getToken,
   onEditHotelSync:canEditHotel()?(hid=>{const h=list.find(x=>x.id===hid);if(h)openHotelEditDialog(h);}):null,
   onSelectHotel:id=>benchmarkHub?.openHotel?.(id),
   onSelectTab:tab=>benchmarkHub?.setTab?.(tab),
   onSelectTicket:id=>benchmarkHub?.openTicket?.(id),
   onSelectLandtour:id=>benchmarkHub?.openLandtour?.(id),
   onViewportChange:()=>benchmarkHub?.redraw?.(),
   onPreviewDesign:(nextDesign,{zoneId=null,anchorId=null,layerOnly=false,refreshBanners=false,full=false}={})=>{
    siteContent={...siteContent,design:nextDesign};
    applyDesignHeader();
    if(layerOnly){
     benchmarkHub?.applyLayerOverridesLocal?.(nextDesign.layerOverrides);
    }else if(anchorId){
     if(anchorId==='stay:top'||anchorId==='footer:top'){
      const targetEl=document.querySelector(`[data-tt-anchor="${anchorId}"]`);
      if(targetEl){
       renderDynamicAnchorInto(targetEl,anchorId,nextDesign.dynamicZones||{},{
        editMode:Boolean(visualEditorInst?.isEditing?.()),
        onSelectHotel:id=>{go('hub');benchmarkHub?.openHotel?.(id);},
        onSelectTab:tab=>{go('hub');benchmarkHub?.setTab?.(tab);},
        onSelectTicket:id=>{go('hub');benchmarkHub?.openTicket?.(id);},
        onSelectLandtour:id=>{go('hub');benchmarkHub?.openLandtour?.(id);}
       });
       visualEditorInst?.refreshOverlays?.();
      }
     }else{
      benchmarkHub?.renderDynamicAnchorLocal?.(anchorId,nextDesign.dynamicZones);
     }
    }else if(zoneId&&zoneId!=='footer_top'){
     benchmarkHub?.renderZoneLocal?.(zoneId,nextDesign.zones);
    }else if(refreshBanners&&!full){
     benchmarkHub?.refreshHomeBannersLocal?.(siteContent);
    }else if(full){
     benchmarkHub?.setData?.({hotels:list,siteContent});
    }
   },
   onPublished:savedDesign=>{
    siteContent={...siteContent,design:savedDesign};
    applyDesignHeader();
    benchmarkHub?.setData?.({hotels:list,siteContent});
   },
   onExit:()=>{
    visualEditorInst=null;
    syncVeFabState({active:false,editMode:false});
    if(siteContent.design?.designRev===origDesignSnapshot.designRev){
     applyDesignHeader();
     benchmarkHub?.setData?.({hotels:list,siteContent});
    }
   }
  });
  syncVeFabState({active:Boolean(visualEditorInst?.isActive?.()),editMode:Boolean(visualEditorInst?.isEditing?.())});
 }catch(err){
  status('error','Chưa mở được trình chỉnh sửa trực quan: '+(err?.message||'Lỗi tải mô-đun.'));
 }finally{
  setLoading(false);
 }
}
if($('tt-role-perms-open'))$('tt-role-perms-open').onclick=()=>{closeSideDrawer();openRolePermissionsModal();};
if($('tt-visual-editor-open'))$('tt-visual-editor-open').onclick=()=>openVisualEditor();
if($('tt-ve-fab'))$('tt-ve-fab').onclick=()=>{
 if(!canEditVisual())return;
 if(visualEditorInst?.isActive?.()){
  if(typeof visualEditorInst.togglePauseBrowse==='function'){
   visualEditorInst.togglePauseBrowse();
  }else{
   visualEditorInst.destroy();
   visualEditorInst=null;
   syncVeFabState({active:false,editMode:false});
  }
  return;
 }
 closeAdminFloatingModals();
 openVisualEditor({preserveCurrentView:true});
};
document.addEventListener('tt-ve-mode-change',e=>syncVeFabState(e?.detail||{}));
document.addEventListener('tt-floating-ws-change',()=>syncAdminBackdropAndFab());
if($('tt-floating-ws-backdrop'))$('tt-floating-ws-backdrop').onclick=()=>closeAdminFloatingModals();
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'){
  closeSideDrawer();
  if(isAdminFloatingModalOpen())closeAdminFloatingModals();
 }
});
if($('tt-catalog-filter-toggle')&&$('tt-catalog-filters')){
 const ft=$('tt-catalog-filter-toggle'), fb=$('tt-catalog-filters');
 ft.onclick=()=>{
  const open=fb.classList.toggle('open');
  ft.setAttribute('aria-expanded',String(open));
 };
}
const localIsoDate=(offsetDays=0)=>{
 const d=new Date(Date.now()+offsetDays*86400000);
 const y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0'), day=String(d.getDate()).padStart(2,'0');
 return `${y}-${m}-${day}`;
};
function syncDateLabels(){}
function applyDesignHeader(){
 const d=siteContent?.design||{};
 if(!isKlvEntryMode())syncCtvTetConfig(d);
 ensureFontsLoaded(collectDesignFontTokens(d),document);
 mountCompiledLayerCss(d.layerOverrides||{});
 const th={...DEFAULT_THEME,...(d.theme||{})};
 const dir=siteContent?.directory||DEFAULT_COMPANY_DIRECTORY;
 const rootStyle=document.documentElement.style;
 if(/^#[0-9a-f]{6}$/i.test(th.bannerBg||''))rootStyle.setProperty('--tt-banner-bg',th.bannerBg);
 if(/^#[0-9a-f]{6}$/i.test(th.copperAccent||''))rootStyle.setProperty('--tt-copper',th.copperAccent);
 if(/^#[0-9a-f]{6}$/i.test(th.ctaBg||''))rootStyle.setProperty('--tt-cta',th.ctaBg);
 const metaTheme=document.querySelector('meta[name="theme-color"]');
 if(metaTheme){
  if(isCtvTetThemeActive())metaTheme.setAttribute('content','#7D142C');
  else if(/^#[0-9a-f]{6}$/i.test(th.bannerBg||''))metaTheme.setAttribute('content',th.bannerBg);
 }
 const wm=$('tt-brand-wordmark');
 if(wm&&th.brandWordmark){
  const clean=String(th.brandWordmark).trim();
  const hasDot=clean.endsWith('.');
  wm.replaceChildren(document.createTextNode(hasDot?clean.slice(0,-1):clean));
  if(hasDot){const sp=document.createElement('span');sp.textContent='.';wm.append(sp);}
 }
 if($('tt-brand-slogan')&&th.brandSlogan)$('tt-brand-slogan').textContent=th.brandSlogan;
 const customLogo=$('tt-custom-logo'), wmWrap=$('tt-wordmark-wrap');
 const logoUrl=normalizeMediaUrl(th.customLogoUrl);
 if(customLogo&&wmWrap){
  if(th.showLogoImage&&logoUrl){customLogo.src=logoUrl;customLogo.hidden=false;wmWrap.hidden=true;}
  else{customLogo.hidden=true;wmWrap.hidden=false;}
 }
 if($('tt-brand-title')&&d.brandTitle)$('tt-brand-title').textContent=d.brandTitle;
 if($('tt-brand-sub')&&list.length){
  const provCount=new Set(list.map(x=>x.province).filter(Boolean)).size;
  $('tt-brand-sub').textContent=`${list.length} khách sạn · ${provCount} điểm đến`;
 }
 if($('tt-cs-hotline')&&dir.hotline){$('tt-cs-hotline').textContent=dir.hotline;$('tt-cs-hotline').href='tel:'+String(dir.hotline).replace(/[^\d+]/g,'');}
 if($('tt-cs-web')&&dir.website){const cleanWeb=String(dir.website).replace(/^https?:\/\/www\.timestravel\.vn(?=[/?#]|$)/i,'https://timestravel.vn');$('tt-cs-web').textContent=cleanWeb.replace(/^https?:\/\/(?:www\.)?/i,'').replace(/\/$/,'');$('tt-cs-web').href=cleanWeb;}
 if($('tt-cs-flight')&&dir.flightWeb)$('tt-cs-flight').href=dir.flightWeb;
 if($('tt-cs-zalo')&&dir.zaloGroup)$('tt-cs-zalo').href=dir.zaloGroup;
 if($('tt-cs-offices')&&Array.isArray(dir.offices)&&dir.offices.length)$('tt-cs-offices').textContent=dir.offices.map(o=>o.city).join(' · ');
 const staffCount7=normalizeDirectoryStaffList(dir.staff||DEFAULT_COMPANY_DIRECTORY.staff,{includeInactive:false,ensureVerifiedActiveStaff:true}).length;
 const isV6105Strip=$('tt-company-strip')?.getAttribute?.('data-tt-strip-layout')==='v6105';
 if($('tt-cs-dir-open'))$('tt-cs-dir-open').textContent=isV6105Strip?`Liên hệ (${staffCount7})`:`Danh sách liên hệ (${staffCount7})`;
 if($('tt-contacts-open'))$('tt-contacts-open').textContent=`Danh sách liên hệ (${staffCount7})`;
 renderCtvHeaderBar();
 const favCnt=ctvStore.favoriteIds().length, unrd=ctvStore.unreadCount();
 if($('tt-ctv-hub-open'))$('tt-ctv-hub-open').textContent=unrd?`Góc CTV (${unrd} mới)`:(favCnt?`Góc CTV (${favCnt})`:'Góc CTV');
 const footerZone=$('tt-zone-footer-top');
 if(footerZone){
  renderZoneInto(footerZone,'footer_top',d.zones||{},{
   editMode:Boolean(visualEditorInst?.isEditing?.()),
   onSelectHotel:id=>{go('hub');benchmarkHub?.openHotel?.(id);},
   onSelectTab:tab=>{go('hub');benchmarkHub?.setTab?.(tab);}
  });
 }
 const dynAnchorOpts={
  editMode:Boolean(visualEditorInst?.isEditing?.()),
  onSelectHotel:id=>{go('hub');benchmarkHub?.openHotel?.(id);},
  onSelectTab:tab=>{go('hub');benchmarkHub?.setTab?.(tab);},
  onSelectTicket:id=>{go('hub');benchmarkHub?.openTicket?.(id);},
  onSelectLandtour:id=>{go('hub');benchmarkHub?.openLandtour?.(id);}
 };
 for(const anchorId of ['stay:top','footer:top']){
  const anchorEl=document.querySelector(`[data-tt-anchor="${anchorId}"]`);
  if(anchorEl)renderDynamicAnchorInto(anchorEl,anchorId,d.dynamicZones||{},dynAnchorOpts);
 }
 applyStructuralOverrides(document.querySelector('header.mast'),d.layerOverrides||{},{scope:'header'});
 applyStructuralOverrides(document.querySelector('footer.company-footer'),d.layerOverrides||{},{scope:'footer'});
 visualEditorInst?.refreshOverlays?.();
}
let currentContactHotel=null;
let currentContactTicketCtx=null;
let ticketMirrorReqSeq=0;
function inferProductKindForLink(item){
 if(!item||typeof item!=='object')return 'hotel';
 const k=String(item.kind||'').trim().toLowerCase();
 if(k==='ticket'||k==='tickets')return 'tickets';
 if(k==='landtour'||k==='landtours')return 'landtours';
 const name=String(item.hotelName||item.title||'').trim();
 if(/^\[V[eé]\s*vui\s*ch[oơ]i\]/i.test(name))return 'tickets';
 if(/^\[Tour\]/i.test(name))return 'landtours';
 return 'hotel';
}
export function buildZaloSaleMessage(hotel){
 if(hotel&&hotel.hotelName){
  const linkKind=inferProductKindForLink(hotel);
  const canonicalUrl=buildCanonicalProductUrl(linkKind,hotel.id||'');
  const pre=hotel.prefillStay||null;
  const dateLine=pre&&pre.fromDate&&pre.toDate?`${viDate(pre.fromDate)} – ${viDate(pre.toDate)}`:'';
  const roomLine=pre?[pre.roomName,pre.rooms?`${pre.rooms} phòng`:''].filter(Boolean).join(' · '):'';
  const paxLine=pre?`${pre.adults||2} người lớn${pre.children?` · ${pre.children} trẻ em`:''}`:'';
  const lines=[
   'Chào Times Travel, em là CTV nhờ anh/chị kiểm tra quỹ phòng giúp em ạ:',
   'Khách sạn: '+hotel.hotelName+(hotel.province?' ('+hotel.province+')':''),
   'Ngày nhận – trả phòng: '+dateLine,
   'Hạng phòng / số phòng: '+roomLine,
   'Số khách (người lớn / trẻ em + tuổi): '+paxLine
  ];
  if(canonicalUrl)lines.push('Link bảng giá: '+canonicalUrl);
  lines.push('Tên CTV / SĐT: ');
  return lines.join('\n');
 }
 return [
  'Chào Times Travel, em là CTV cần hỗ trợ báo giá / đặt dịch vụ:',
  'Khách sạn / Tour quan tâm: ',
  'Ngày đi – ngày về: ',
  'Số khách: ',
  'Tên CTV / SĐT: '
 ].join('\n');
}
let contactSortableInstances=[];
const staffIdentityKey=s=>String(s?.email||s?.phone||s?.name||'').trim().toLowerCase();
function destroyContactSortables(){
 for(const inst of contactSortableInstances){try{inst?.destroy?.();}catch{}}
 contactSortableInstances=[];
}
function decorateCtvHeaderBtn(btn, kind, labelText){
 if(!btn)return;
 if(btn.getAttribute('data-ctv-hdr-decorated')==='1')return;
 btn.setAttribute('data-ctv-hdr-decorated','1');
 const ns='http://www.w3.org/2000/svg';
 const svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 24 24');
 svg.setAttribute('width','15');
 svg.setAttribute('height','15');
 svg.setAttribute('fill','none');
 svg.setAttribute('stroke','currentColor');
 svg.setAttribute('stroke-width','1.9');
 svg.setAttribute('stroke-linecap','round');
 svg.setAttribute('stroke-linejoin','round');
 svg.setAttribute('aria-hidden','true');
 if(kind==='workspace'){
  const r=document.createElementNS(ns,'rect');r.setAttribute('x','3');r.setAttribute('y','7');r.setAttribute('width','18');r.setAttribute('height','13');r.setAttribute('rx','2');
  const p=document.createElementNS(ns,'path');p.setAttribute('d','M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2');
  svg.append(r,p);
 }else{
  const p1=document.createElementNS(ns,'path');p1.setAttribute('d','M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z');
  const p2=document.createElementNS(ns,'polyline');p2.setAttribute('points','14 2 14 8 20 8');
  const p3=document.createElementNS(ns,'line');p3.setAttribute('x1','8');p3.setAttribute('y1','13');p3.setAttribute('x2','16');p3.setAttribute('y2','13');
  const p4=document.createElementNS(ns,'line');p4.setAttribute('x1','8');p4.setAttribute('y1','17');p4.setAttribute('x2','13');p4.setAttribute('y2','17');
  svg.append(p1,p2,p3,p4);
 }
 btn.replaceChildren(svg,node('span',labelText));
}
function syncCtvHeaderActive(activeKey=''){
 const wsBtn=$('tt-hdr-workspace-btn');
 const ordBtn=$('tt-hdr-orders-btn');
 if(wsBtn){
  const wsOn=activeKey==='workspace';
  wsBtn.classList.toggle('is-active',wsOn);
  wsBtn.setAttribute('aria-pressed',wsOn?'true':'false');
 }
 if(ordBtn){
  const ordOn=activeKey==='orders';
  ordBtn.classList.toggle('is-active',ordOn);
  ordBtn.setAttribute('aria-pressed',ordOn?'true':'false');
 }
}
function renderCtvHeaderBar(){
 const bar=$('tt-ctv-header-bar');
 const wsBtn=$('tt-hdr-workspace-btn');
 const ordBtn=$('tt-hdr-orders-btn');
 const drawerOrdersBtn=$('tt-drawer-orders-btn');
 const drawerPtsBtn=$('tt-drawer-points-btn');
 if(!bar&&!drawerOrdersBtn&&!drawerPtsBtn)return;
 decorateCtvHeaderBtn(wsBtn,'workspace','Góc làm việc');
 decorateCtvHeaderBtn(ordBtn,'orders','Đơn hàng');
 const showBar=Boolean(fbUserState.logged&&canUnlockCtvVault(fbUserState));
 if(bar)bar.hidden=!showBar;
 if(drawerOrdersBtn)drawerOrdersBtn.hidden=!showBar;
 if(drawerPtsBtn)drawerPtsBtn.hidden=!showBar;
 if(!showBar)return;
 const sum=ctvLoyaltyState.summary||{};
 const usable=Math.max(0,Number(sum.usablePoints??0));
 const tierPoints=Math.max(0,Number(sum.tierPoints??usable));
 const tierLabel=String(sum.tierLabel||resolveCtvTier(tierPoints,DEFAULT_LOYALTY_CONFIG).label||'Hạng Bạc');
 const shortTier=tierLabel.replace(/^Hạng\s+/i,'');
 const ptsBtn=$('tt-hdr-points-btn');
 if(ptsBtn)ptsBtn.textContent=`${usable} điểm · ${shortTier}`;
 if(drawerPtsBtn)drawerPtsBtn.textContent=`Điểm & hạng (${usable} điểm · ${tierLabel})`;
 const opsAllowed=isEffectiveAdminSession()&&canOpenOpsWorkspace();
 const effectiveOpsAllowed=opsAllowed&&!isCtvOrPilotCtvNotiMode();
 if(!effectiveOpsAllowed&&opsNotiState.items?.length){opsNotiState={items:[],unreadCount:0};}
 const opsItems=effectiveOpsAllowed&&Array.isArray(opsNotiState.items)?opsNotiState.items:[];
 const opsUnread=effectiveOpsAllowed?Math.max(0,Number(opsNotiState.unreadCount??0)):0;
 const unread=Math.max(0,Number(ctvLoyaltyState.unreadCount??0))+opsUnread;
 const badge=$('tt-hdr-noti-badge');
 if(badge){
  badge.hidden=unread<=0;
  badge.textContent=unread>99?'99+':String(unread);
 }
 const listEl=$('tt-hdr-noti-list');
 if(listEl){
  listEl.replaceChildren();
  const notis=Array.isArray(ctvLoyaltyState.recentNotifications)?ctvLoyaltyState.recentNotifications:[];
  if(!opsItems.length&&!notis.length){
   listEl.append(node('p','Chưa có thông báo mới.','p4note tt-hdr-noti-empty'));
  }else{
   if(opsItems.length){
    listEl.append(node('div','Khu làm việc nội bộ','tt-hdr-noti-section-lbl'));
    for(const n of opsItems.slice(0,10)){
     const isRead=Boolean(n.read??n.isRead);
     const row=node('div',undefined,'tt-hdr-noti-item is-ops-clickable'+(isRead?'':' unread'));
     row.tabIndex=0;
     row.setAttribute('role','button');
     const kind=String(n.kind||n.type||'comment').trim().toLowerCase();
     const isDisb=kind.startsWith('disbursement_')||Boolean(n.proposalNo||n.proposalId||n.voucherNo||n.voucherId);
     const tagText=kind==='disbursement_proposal_submitted'
      ?'Đề nghị chi'
      :(kind==='disbursement_pc_issued'
       ?'Phiếu chi chờ chuyển'
       :(isDisb
        ?'Đề nghị chi'
        :(kind.includes('edit_request')||kind==='needs_edit'
         ?'Cần sửa'
         :(kind.includes('recheck')?'Chờ kiểm lại':'Bình luận'))));
     const tagCls='tt-hdr-noti-ops-tag'+(isDisb?' is-disbursement':(kind.includes('edit_request')||kind==='needs_edit'?' is-edit':(kind.includes('recheck')?' is-recheck':'')));
     const headRow=node('strong');
     const headTitle=isDisb
      ?(n.voucherNo&&n.proposalNo?`${n.proposalNo} · ${n.voucherNo}`:(n.proposalNo||n.voucherNo||n.title||'Đề nghị chi'))
      :String(n.orderCode||n.title||'Đơn hàng');
     headRow.append(node('span',tagText,tagCls),document.createTextNode(headTitle));
     row.append(
      headRow,
      node('p',n.message||n.body||n.preview||n.summary||(isDisb?'Có đề nghị chi cần xử lý.':'Có cập nhật mới trong đơn hàng.')),
      node('small',[n.authorName||n.actorName||'',n.createdAt?viDate(String(n.createdAt).slice(0,10)):''].filter(Boolean).join(' · '))
     );
     const openTarget=()=>{
      closeHeaderNotiPop();
      const nid=String(n.id||n.notificationId||'').trim();
      if(nid&&!isRead)markOpsNotificationsReadFromPortal([nid]);
      if(kind==='disbursement_proposal_submitted'){
       openLazyOpsWorkspace('dashboard',{
        openDisbursementModal:'approval',
        proposalNo:String(n.proposalNo||n.proposalId||''),
        orderCode:String(n.orderCode||''),
        amountVnd:Number(n.amountVnd||0),
        authorName:String(n.authorName||''),
        createdAt:String(n.createdAt||'')
       });
      }else if(kind==='disbursement_pc_issued'||kind==='disbursement_proposal_approved'){
       openLazyOpsWorkspace('finance',{
        section:'payment',
        subTab:'pending_transfer',
        voucherNo:String(n.voucherNo||n.voucherId||''),
        pcNo:String(n.voucherNo||n.voucherId||''),
        proposalNo:String(n.proposalNo||n.proposalId||''),
        amountVnd:Number(n.amountVnd||0),
        transferCopyText:String(n.transferCopyText||'')
       });
      }else if(isDisb){
       openLazyOpsWorkspace('finance',{
        section:'payment',
        subTab:'my_proposals',
        proposalNo:String(n.proposalNo||n.proposalId||'')
       });
      }else if(n.orderCode){
       openLazyOpsWorkspace('order-detail',{orderCode:String(n.orderCode),commentId:String(n.commentId||''),openComments:true});
      }else{
       openLazyOpsWorkspace('dashboard');
      }
     };
     row.onclick=openTarget;
     row.onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();openTarget();}};
     listEl.append(row);
    }
   }
   if(notis.length){
    if(opsItems.length)listEl.append(node('div','Thông báo Cổng CTV','tt-hdr-noti-section-lbl'));
    for(const n of notis.slice(0,15)){
     const row=node('div',undefined,'tt-hdr-noti-item'+(n.read?'':' unread'));
     row.append(
      node('strong',n.title||n.type||'Thông báo'),
      node('p',n.message||n.body||n.summary||''),
      node('small',n.createdAt?viDate(String(n.createdAt).slice(0,10)):'')
     );
     listEl.append(row);
    }
   }
  }
 }
}
function normalizeOpsNotificationItems(raw){
 const arr=Array.isArray(raw?.notifications)?raw.notifications:(Array.isArray(raw?.items)?raw.items:[]);
 const items=arr.filter(Boolean).map(n=>({
  id:String(n.id||n.notificationId||''),
  orderCode:String(n.orderCode||''),
  commentId:String(n.commentId||''),
  proposalNo:String(n.proposalNo||n.proposalId||''),
  proposalId:String(n.proposalId||n.proposalNo||''),
  voucherNo:String(n.voucherNo||n.voucherId||''),
  voucherId:String(n.voucherId||n.voucherNo||''),
  amountVnd:Math.max(0,Math.round(Number(n.amountVnd??n.amount??0)||0)),
  transferCopyText:String(n.transferCopyText||''),
  type:String(n.type||n.kind||'comment'),
  kind:String(n.kind||n.type||'comment'),
  title:String(n.title||''),
  message:String(n.message||n.body||n.preview||n.summary||''),
  authorName:String(n.authorName||n.actorName||n.createdByName||''),
  createdAt:String(n.createdAt||''),
  read:Boolean(n.read??n.isRead)
 }));
 const unreadCount=Number.isFinite(Number(raw?.unreadCount))
  ?Math.max(0,Number(raw.unreadCount))
  :items.filter(x=>!x.read).length;
 return {items,unreadCount};
}
const CTV_REQ_COUNT_SYNC_EVENT='tt-ctv-requests-count-sync';
let cachedPortalOpsClient=null;
let portalCtvReqCounts={actionableCount:0,unassignedCount:0,overdue30mCount:0,ycCount:0,ttCount:0,totalCount:0};
async function getPortalOpsClient(){
 if(!isEffectiveAdminSession()||!canOpenOpsWorkspace())return null;
 if(cachedPortalOpsClient)return cachedPortalOpsClient;
 try{
  const {OpsClient}=await import('../src/utils/OpsClient.js');
  cachedPortalOpsClient=new OpsClient({getToken:()=>fbUserState.getToken()});
  return cachedPortalOpsClient;
 }catch(_){
  return null;
 }
}
function syncSalesCtvReqMenuBadge(){
 const btnEl=$('tt-ctv-approve-open');
 if(!btnEl)return;
 const isSalesOnly=Boolean(isEffectiveAdminSession()&&fbUserState.staffRole==='sales'&&!fbUserState.isSuperAdmin&&!fbUserState.permissions?.approve_ctv);
 const labelText=isSalesOnly?'Yêu cầu CTV':'CTV & Đơn hàng';
 const cnt=isEffectiveAdminSession()&&canCtvOrders()?Math.max(0,Math.floor(Number(portalCtvReqCounts?.actionableCount)||0)):0;
 let lblSpan=btnEl.querySelector('.tt-ctv-menu-label');
 let badgeEl=btnEl.querySelector('[data-sales-ctv-req-badge="1"]');
 if(!lblSpan||!badgeEl){
  btnEl.replaceChildren();
  lblSpan=node('span',labelText,'tt-ctv-menu-label');
  badgeEl=node('span',String(cnt),'tt-tab-badge tt-sales-ctv-req-badge');
  badgeEl.setAttribute('data-sales-ctv-req-badge','1');
  btnEl.append(lblSpan,' ',badgeEl);
 }else{
  lblSpan.textContent=labelText;
 }
 badgeEl.textContent=cnt>99?'99+':String(cnt);
 badgeEl.hidden=cnt<=0;
}
async function refreshSalesCtvRequestBadge(){
 if(!isEffectiveAdminSession()||!canCtvOrders()){
  portalCtvReqCounts={actionableCount:0,unassignedCount:0,overdue30mCount:0,ycCount:0,ttCount:0,totalCount:0};
  syncSalesCtvReqMenuBadge();
  return;
 }
 try{
  const cli=await getPortalOpsClient();
  if(!cli||typeof cli.listUnifiedCtvRequests!=='function')return;
  const res=await cli.listUnifiedCtvRequests({statusFilter:'actionable'});
  if(res?.counts&&typeof res.counts==='object'){
   portalCtvReqCounts={
    actionableCount:Math.max(0,Math.floor(Number(res.counts.actionableCount)||0)),
    unassignedCount:Math.max(0,Math.floor(Number(res.counts.unassignedCount)||0)),
    overdue30mCount:Math.max(0,Math.floor(Number(res.counts.overdue30mCount)||0)),
    ycCount:Math.max(0,Math.floor(Number(res.counts.ycCount)||0)),
    ttCount:Math.max(0,Math.floor(Number(res.counts.ttCount)||0)),
    totalCount:Math.max(0,Math.floor(Number(res.counts.totalCount)||0))
   };
   syncSalesCtvReqMenuBadge();
   window.dispatchEvent(new CustomEvent(CTV_REQ_COUNT_SYNC_EVENT,{detail:{counts:portalCtvReqCounts,source:'ctv_portal_menu'}}));
  }
 }catch(_){}
}
window.addEventListener(CTV_REQ_COUNT_SYNC_EVENT,ev=>{
 const det=ev?.detail||{};
 if(det.source==='ctv_portal_menu')return;
 if(det.counts&&typeof det.counts==='object'){
  portalCtvReqCounts={...portalCtvReqCounts,...det.counts};
  syncSalesCtvReqMenuBadge();
 }
});
async function refreshOpsNotificationsForStaff(){
 if(isCtvOrPilotCtvNotiMode()){
  resetOpsNotiStateForCtv();
  renderCtvHeaderBar();
  return;
 }
 const activePersona=(()=>{try{return String(sessionStorage.getItem('tt_ops_pilot_persona')||'').trim().toLowerCase();}catch(_){return '';}})();
 if(activePersona==='ctv'){
  resetOpsNotiStateForCtv();
  renderCtvHeaderBar();
  return;
 }
 const reqEpoch=++notiFetchEpoch;
 if(opsNotiAbortCtrl){try{opsNotiAbortCtrl.abort();}catch(_){}opsNotiAbortCtrl=null;}
 const ctrl=typeof AbortController==='function'?new AbortController():null;
 opsNotiAbortCtrl=ctrl;
 try{
  const tok=await fbUserState.getToken();
  if(!tok||reqEpoch!==notiFetchEpoch||isCtvOrPilotCtvNotiMode())return;
  const headers={Authorization:'Bearer '+tok,'Content-Type':'application/json'};
  if(activePersona)headers['X-TT-Pilot-Persona']=activePersona;
  const res=await fetch('/api/ops-comments',{
   method:'POST',
   headers,
   credentials:'omit',
   cache:'no-store',
   ...(ctrl?{signal:ctrl.signal}:{}),
   body:JSON.stringify({action:'list_notifications',limit:20})
  });
  if(reqEpoch!==notiFetchEpoch||isCtvOrPilotCtvNotiMode()){
   if(isCtvOrPilotCtvNotiMode()){opsNotiState={items:[],unreadCount:0};renderCtvHeaderBar();}
   return;
  }
  if(res.status===403){
   opsNotiState={items:[],unreadCount:0};
   renderCtvHeaderBar();
   return;
  }
  if(!res.ok)return;
  const data=await res.json().catch(()=>null);
  if(reqEpoch!==notiFetchEpoch||isCtvOrPilotCtvNotiMode())return;
  if(!data?.ok)return;
  opsNotiState=normalizeOpsNotificationItems(data);
  renderCtvHeaderBar();
  window.dispatchEvent(new CustomEvent(OPS_NOTI_SYNC_EVENT,{detail:{...opsNotiState,source:'ctv_portal'}}));
 }catch(_){}
 finally{
  if(opsNotiAbortCtrl===ctrl)opsNotiAbortCtrl=null;
 }
}
async function markOpsNotificationsReadFromPortal(ids=[]){
 if(isCtvOrPilotCtvNotiMode()){
  resetOpsNotiStateForCtv();
  renderCtvHeaderBar();
  return;
 }
 const idList=Array.isArray(ids)?ids.filter(Boolean):[];
 const idSet=new Set(idList);
 const markAll=!idList.length;
 opsNotiState={
  items:(opsNotiState.items||[]).map(n=>(markAll||idSet.has(n.id))?{...n,read:true}:n),
  unreadCount:markAll?0:(opsNotiState.items||[]).filter(n=>!n.read&&!idSet.has(n.id)).length
 };
 renderCtvHeaderBar();
 window.dispatchEvent(new CustomEvent(OPS_NOTI_SYNC_EVENT,{detail:{...opsNotiState,source:'ctv_portal'}}));
 try{
  const tok=await fbUserState.getToken();
  if(!tok||isCtvOrPilotCtvNotiMode())return;
  const headers={Authorization:'Bearer '+tok,'Content-Type':'application/json'};
  const activePersona=(()=>{try{return String(sessionStorage.getItem('tt_ops_pilot_persona')||'').trim().toLowerCase();}catch(_){return '';}})();
  if(activePersona&&activePersona!=='ctv')headers['X-TT-Pilot-Persona']=activePersona;
  await fetch('/api/ops-comments',{
   method:'POST',
   headers,
   credentials:'omit',
   cache:'no-store',
   body:JSON.stringify({action:'mark_notifications_read',ids:idList,all:markAll,markAll})
  });
 }catch(_){}
}
window.addEventListener(OPS_NOTI_SYNC_EVENT,ev=>{
 const det=ev?.detail||{};
 if(det.source==='ctv_portal')return;
 if(isCtvOrPilotCtvNotiMode()){
  resetOpsNotiStateForCtv();
  renderCtvHeaderBar();
  return;
 }
 if(Array.isArray(det.items)||Array.isArray(det.notifications)||Number.isFinite(Number(det.unreadCount))){
  opsNotiState=normalizeOpsNotificationItems(det);
  renderCtvHeaderBar();
 }
});
window.addEventListener('tt-ops-pilot-persona-changed',()=>{
 if(isCtvOrPilotCtvNotiMode()){
  resetOpsNotiStateForCtv();
  portalCtvReqCounts={actionableCount:0,unassignedCount:0,overdue30mCount:0,ycCount:0,ttCount:0,totalCount:0};
  if(visualEditorInst?.isActive?.()){
   try{visualEditorInst.destroy();}catch(_){}
   visualEditorInst=null;
   syncVeFabState({active:false,editMode:false});
  }
  closeAdminFloatingModals();
 }else if(canOpenOpsWorkspace()){
  refreshOpsNotificationsForStaff();
  if(canCtvOrders())refreshSalesCtvRequestBadge();
 }
 syncAdminNavButtons();
 renderCtvHeaderBar();
 if(benchmarkHub)benchmarkHub.redraw();
});
async function refreshCtvLoyaltyHeader(){
 if(!fbUserState.logged||!canUnlockCtvVault(fbUserState))return;
 try{
  const tok=await fbUserState.getToken();
  if(!tok||typeof fsClient.fetchLoyaltyHeaderSummary!=='function')return;
  const data=await fsClient.fetchLoyaltyHeaderSummary(tok);
  if(data&&typeof data==='object'){
   ctvLoyaltyState={
    summary:data.summary||data.rewards||data,
    recentNotifications:Array.isArray(data.recentNotifications)?data.recentNotifications:(Array.isArray(data.summary?.recentNotifications)?data.summary.recentNotifications:[]),
    unreadCount:Number(data.unreadCount??data.summary?.unreadCount??0)
   };
   document.dispatchEvent(new CustomEvent('times-loyalty-updated',{detail:{...ctvLoyaltyState,source:'header_fetch'}}));
  }
 }catch(_){}
}
document.addEventListener('times-loyalty-updated',ev=>{
 const det=ev?.detail||{};
 if(det.summary)ctvLoyaltyState.summary=det.summary;
 if(Array.isArray(det.recentNotifications))ctvLoyaltyState.recentNotifications=det.recentNotifications;
 if(Number.isFinite(Number(det.unreadCount)))ctvLoyaltyState.unreadCount=Math.max(0,Number(det.unreadCount));
 renderCtvHeaderBar();
});
async function openLazyOpsWorkspace(initialRoute='dashboard',routeParams={},extraOpts={}){
 if(!extraOpts?.klvEntryMode&&!canOpenOpsWorkspace())return;
 closeSideDrawer();
 const savedScrollY=window.scrollY||document.documentElement.scrollTop||0;
 const savedLeftScroll=captureLeftScroll();
 if(!extraOpts?.klvEntryMode)persistCurrentViewState({scrollY:savedScrollY,leftScrollTop:savedLeftScroll});
 try{
  const { openOpsWorkspace } = await import('../src/views/ops/OpsWorkspaceApp.js');
  if(typeof openOpsWorkspace!=='function')return;
  await openOpsWorkspace({
   initialRoute,
   params:routeParams&&typeof routeParams==='object'?routeParams:{},
   getToken:fbUserState.getToken,
   actor:extraOpts?.preloadedBootstrap?.actor||fbUserState,
   preloadedBootstrap:extraOpts?.preloadedBootstrap||null,
   klvEntryMode:Boolean(extraOpts?.klvEntryMode),
   onClose:()=>{
    if(extraOpts?.klvEntryMode){
     clearKlvPendingTarget();
     try{
      if(/^https?:/i.test(String(location?.protocol||''))){
       location.assign('/');
       return;
      }
     }catch(_){}
    }
    requestAnimationFrame(()=>{
     try{window.scrollTo(0,savedScrollY);}catch(_){}
     try{
      const leftEl=document.querySelector('#tt-benchmark-hub .tt-split-left');
      if(leftEl)leftEl.scrollTop=savedLeftScroll;
     }catch(_){}
    });
   }
  });
 }catch(err){
  recordRuntimeError('ops.lazy_open',err,{initialRoute});
  status('error','Không tải được Khu làm việc. Vui lòng thử lại.');
 }
}

function showKlvDeniedScreen({title,message,meta='',isCtvPersona=false}={}){
 const screen=$('tt-klv-denied-screen');
 if(!screen)return;
 if($('tt-auth-gate'))$('tt-auth-gate').hidden=true;
 const opsRoot=$('tt-ops-root');
 if(opsRoot){
  opsRoot.hidden=true;
  try{opsRoot.replaceChildren();}catch(_){}
 }
 if($('tt-klv-denied-title'))$('tt-klv-denied-title').textContent=title||'Tài khoản chưa có quyền Khu làm việc';
 if($('tt-klv-denied-msg'))$('tt-klv-denied-msg').textContent=message||'Tài khoản hiện tại không có quyền truy cập Khu làm việc nội bộ Times Travel.';
 if($('tt-klv-denied-meta'))$('tt-klv-denied-meta').textContent=meta||'';
 const backBtn=$('tt-klv-back-ctv-btn');
 if(backBtn){
  const host=String(location?.hostname||'').toLowerCase();
  backBtn.href=host==='ctv.timestravel.vn'?'https://ctv.timestravel.vn/':'/';
  backBtn.onclick=()=>{clearKlvPendingTarget();};
 }
 const resetBtn=$('tt-klv-reset-persona-btn');
 if(resetBtn){
  resetBtn.hidden=!isCtvPersona;
  resetBtn.onclick=()=>{
   try{sessionStorage.removeItem('tt_ops_pilot_persona');}catch(_){}
   screen.hidden=true;
   runKlvEntryFlow(fbUserState);
  };
 }
 const switchBtn=$('tt-klv-switch-account-btn');
 if(switchBtn){
  switchBtn.onclick=()=>{
   screen.hidden=true;
   $('mast-logout-btn')?.click();
  };
 }
 screen.hidden=false;
}

async function runKlvEntryFlow(userState){
 if(!isKlvEntryMode())return;
 const seq=++klvFlowSeq;
 const st=userState&&typeof userState==='object'?userState:fbUserState;
 if(!st?.authBootDone){
  setLoading(true,'Đang xác thực phiên Khu làm việc…');
  return;
 }
 const currentTarget=(()=>{
  const fromUrl=parseKlvQueryTarget();
  if(fromUrl.order||fromUrl.comment||fromUrl.tab||fromUrl.requestId)return fromUrl;
  return readKlvPendingTarget()||fromUrl;
 })();
 // State 2: Not logged in -> open shared login gate on clean /KLV shell
 if(!st.logged){
  saveKlvPendingTarget(currentTarget);
  if($('tt-klv-denied-screen'))$('tt-klv-denied-screen').hidden=true;
  const opsRoot=$('tt-ops-root');
  if(opsRoot&&opsRoot.parentNode)opsRoot.parentNode.removeChild(opsRoot);
  if($('tt-klv-gate-banner'))$('tt-klv-gate-banner').hidden=false;
  if($('tt-auth-gate'))$('tt-auth-gate').hidden=false;
  document.body.classList.add('auth-locked');
  setLoading(false);
  return;
 }
 // Logged in -> 1 single authoritative checkpoint: POST /api/ops-config bootstrap
 setLoading(true,'Đang kiểm tra quyền Khu làm việc…');
 try{
  const tok=await st.getToken?.();
  if(seq!==klvFlowSeq)return;
  if(!tok){
   saveKlvPendingTarget(currentTarget);
   if($('tt-klv-denied-screen'))$('tt-klv-denied-screen').hidden=true;
   if($('tt-klv-gate-banner'))$('tt-klv-gate-banner').hidden=false;
   if($('tt-auth-gate'))$('tt-auth-gate').hidden=false;
   if($('tt-gate-status'))$('tt-gate-status').textContent='Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để vào Khu làm việc.';
   setLoading(false);
   return;
  }
  let activePersona=(()=>{try{return String(sessionStorage.getItem('tt_ops_pilot_persona')||'').trim().toLowerCase();}catch(_){return '';}})();
  const fetchKlvBootstrap=async(persona)=>{
   const hdrs={Authorization:'Bearer '+tok,'Content-Type':'application/json'};
   if(persona)hdrs['X-TT-Pilot-Persona']=persona;
   const r=await fetch('/api/ops-config',{
    method:'POST',
    headers:hdrs,
    credentials:'omit',
    cache:'no-store',
    body:JSON.stringify({action:'bootstrap'})
   });
   const d=await r.json().catch(()=>null);
   return {res:r,data:d};
  };
  let {res,data}=await fetchKlvBootstrap(activePersona);
  if(seq!==klvFlowSeq)return;
  // v6.11.97/v6.11.98 (Mục 12): Auto-clear stale tt_ops_pilot_persona & retry bootstrap exactly ONCE without X-TT-Pilot-Persona:
  // 1) On LIVE: 403 PILOT_PERSONA_DISABLED_ON_LIVE for any stale persona.
  // 2) On PILOT: 403 with stale activePersona === 'ctv' on a direct /KLV deep-link (order / requestId / tab)
  //    so a real Ops user (e.g. Book) isn't locked out of /KLV; a real CTV still receives 403 on retry.
  const bootErrCode=String(data?.error||data?.code||'').trim();
  const hasDirectKlvDeepLink=Boolean(currentTarget.order||currentTarget.requestId||currentTarget.tab);
  const isPilotEnvBlocked=String(data?.activeDataEnv||data?.config?.activeDataEnv||'').trim().toLowerCase()==='pilot'
   ||String(data?.pilotPersonaActive||'').trim().toLowerCase()==='ctv';
  const shouldRetryLivePersona=res.status===403&&bootErrCode==='PILOT_PERSONA_DISABLED_ON_LIVE'&&Boolean(activePersona);
  const shouldRetryPilotCtvDeepLink=res.status===403&&bootErrCode!=='ACCOUNT_LOGIN_LOCKED'&&activePersona==='ctv'&&hasDirectKlvDeepLink&&(isPilotEnvBlocked||bootErrCode==='OPS_FORBIDDEN');
  if(shouldRetryLivePersona||shouldRetryPilotCtvDeepLink){
   try{
    sessionStorage.removeItem('tt_ops_pilot_persona');
    sessionStorage.removeItem('tt_ops_pilot_test_mode');
   }catch(_){}
   activePersona='';
   ({res,data}=await fetchKlvBootstrap(''));
   if(seq!==klvFlowSeq)return;
  }
  // State 4: Locked account -> dispatch times-account-locked, wipe session & block 100%
  if(res.status===403&&(data?.error==='ACCOUNT_LOGIN_LOCKED'||data?.code==='ACCOUNT_LOGIN_LOCKED')){
   setLoading(false);
   window.dispatchEvent(new CustomEvent('times-account-locked',{
    detail:{error:'ACCOUNT_LOGIN_LOCKED',message:data?.message||'Tài khoản đã bị khóa đăng nhập.'}
   }));
   return;
  }
  // State 2: Session expired / 401 -> return to shared login gate preserving /KLV target
  if(res.status===401){
   saveKlvPendingTarget(currentTarget);
   if($('tt-klv-denied-screen'))$('tt-klv-denied-screen').hidden=true;
   if($('tt-klv-gate-banner'))$('tt-klv-gate-banner').hidden=false;
   if($('tt-auth-gate'))$('tt-auth-gate').hidden=false;
   if($('tt-gate-status'))$('tt-gate-status').textContent='Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để vào Khu làm việc.';
   setLoading(false);
   return;
  }
  // State 3: Authenticated CTV without Ops permission -> clean notice + "Về Cổng CTV", 0 redirect loop
  if(res.status===403||!res.ok||!data?.ok){
   setLoading(false);
   const isCtvPersona=Boolean(data?.pilotPersonaActive==='ctv'||activePersona==='ctv');
   showKlvDeniedScreen({
    title:isCtvPersona?'Đang mô phỏng vai trò CTV (Pilot)':'Tài khoản chưa có quyền Khu làm việc',
    message:isCtvPersona
     ?'Tài khoản CTV không có quyền truy cập Khu làm việc nội bộ (403 OPS_FORBIDDEN). Bấm nút bên dưới để quay lại vai trò mặc định hoặc về Cổng CTV.'
     :'Tài khoản CTV hiện tại không có quyền truy cập Khu làm việc nội bộ. Vui lòng quay về Cổng CTV hoặc đổi sang tài khoản nhân sự Times Travel.',
    meta:st.email?`Tài khoản đang đăng nhập: ${st.email}`:'',
    isCtvPersona
   });
   return;
  }
  // State 1: Authorized Staff -> open lazy OpsWorkspaceApp straight to dashboard or deep-linked order/comment
  document.body.classList.remove('auth-locked');
  if($('tt-auth-gate'))$('tt-auth-gate').hidden=true;
  if($('tt-klv-denied-screen'))$('tt-klv-denied-screen').hidden=true;
  clearKlvPendingTarget();
  const targetTab=String(currentTarget.tab||'').trim().toLowerCase();
  const targetRequestId=String(currentTarget.requestId||'').trim();
  const initialRoute=currentTarget.order
   ?'order-detail'
   :((targetTab==='ctv_requests'||targetRequestId)?'orders':'dashboard');
  const routeParams=currentTarget.order
   ?{
     orderCode:currentTarget.order,
     commentId:currentTarget.comment||'',
     openComments:Boolean(currentTarget.comment),
     ...(targetTab?{tab:targetTab}:{}),
     ...(targetRequestId?{requestId:targetRequestId}:{})
    }
   :(targetTab==='ctv_requests'||targetRequestId)
    ?{
      tab:targetTab||'ctv_requests',
      orderType:'CTV_REQUESTS',
      ...(targetRequestId?{requestId:targetRequestId,openCtvRequestId:targetRequestId}:{})
     }
    :(targetTab?{tab:targetTab}:{});
  setLoading(false);
  await openLazyOpsWorkspace(initialRoute,routeParams,{klvEntryMode:true,preloadedBootstrap:data});
 }catch(err){
  if(seq!==klvFlowSeq)return;
  setLoading(false);
  recordRuntimeError('klv.bootstrap',err);
  showKlvDeniedScreen({
   title:'Không kết nối được máy chủ Khu làm việc',
   message:'Vui lòng kiểm tra kết nối mạng rồi tải lại trang, hoặc quay về Cổng CTV.',
   meta:st.email?`Tài khoản: ${st.email}`:''
  });
 }
}
if($('tt-hdr-workspace-btn'))$('tt-hdr-workspace-btn').onclick=()=>openCtvHub('quotes');
if($('tt-hdr-orders-btn'))$('tt-hdr-orders-btn').onclick=()=>openCtvHub('orders');
if($('tt-hdr-points-btn'))$('tt-hdr-points-btn').onclick=()=>openCtvHub('rewards');
if($('tt-drawer-orders-btn'))$('tt-drawer-orders-btn').onclick=()=>{closeSideDrawer();openCtvHub('orders');};
if($('tt-drawer-points-btn'))$('tt-drawer-points-btn').onclick=()=>{closeSideDrawer();openCtvHub('rewards');};
if($('tt-drawer-ops-quick-btn'))$('tt-drawer-ops-quick-btn').onclick=()=>openLazyOpsWorkspace('quick-order');
if($('tt-drawer-ops-work-btn'))$('tt-drawer-ops-work-btn').onclick=()=>openLazyOpsWorkspace('dashboard');
if($('tt-drawer-ops-quick-mobile-btn'))$('tt-drawer-ops-quick-mobile-btn').onclick=()=>openLazyOpsWorkspace('quick-order');
if($('tt-drawer-ops-work-mobile-btn'))$('tt-drawer-ops-work-mobile-btn').onclick=()=>openLazyOpsWorkspace('dashboard');
let ttNotiPopHomeWrap=null;
function closeZaloGroupsPopovers(){
 for(const openWrap of [...document.querySelectorAll('[data-tt-hub-zalo-wrap="1"].is-open, .tt-hub-zalo-wrap.is-open')]){
  openWrap.classList.remove('is-open');
  const tBtn=openWrap.querySelector?.('[data-tt-zalo-groups-toggle="1"]');
  if(tBtn)tBtn.setAttribute('aria-expanded','false');
 }
}
function syncPortaledNotiPopPosition(){
 const pop=$('tt-hdr-noti-pop');
 const btn=$('tt-hdr-noti-btn');
 if(!pop||!btn)return;
 const rect=btn.getBoundingClientRect();
 const maxTop=Math.max(52,(window.innerHeight||844)-200);
 const topPx=rect.bottom>0
  ?Math.max(52,Math.min(maxTop,Math.round(rect.bottom+8)))
  :64;
 pop.style.setProperty('--tt-noti-portal-top',`${topPx}px`);
 pop.style.setProperty('--tt-noti-top',`${topPx}px`);
 pop.style.zIndex='1300';
 if(window.innerWidth>768){
  const rightPx=rect.right>0
   ?Math.max(12,Math.min(Math.max(12,window.innerWidth-352),Math.round(window.innerWidth-rect.right)))
   :16;
  pop.style.setProperty('--tt-noti-portal-right',`${rightPx}px`);
 }else{
  pop.style.removeProperty('--tt-noti-portal-right');
 }
}
function portalNotiPopToBody(){
 const pop=$('tt-hdr-noti-pop');
 if(!pop||!document.body)return;
 if(!ttNotiPopHomeWrap){
  ttNotiPopHomeWrap=pop.closest?.('.tt-hdr-noti-wrap')||pop.parentElement||null;
 }
 if(pop.parentElement!==document.body){
  document.body.appendChild(pop);
 }
 pop.classList.add('is-portaled');
 pop.setAttribute('data-noti-portaled','1');
 pop.style.zIndex='1300';
 syncPortaledNotiPopPosition();
}
function restoreNotiPopHome(){
 const pop=$('tt-hdr-noti-pop');
 if(!pop)return;
 pop.classList.remove('is-portaled');
 pop.removeAttribute('data-noti-portaled');
 pop.style.removeProperty('--tt-noti-portal-top');
 pop.style.removeProperty('--tt-noti-portal-right');
 pop.style.removeProperty('--tt-noti-top');
 pop.style.removeProperty('z-index');
 const home=ttNotiPopHomeWrap||document.querySelector('.tt-hdr-noti-wrap');
 if(home&&pop.parentElement!==home){
  home.appendChild(pop);
 }
}
function closeHeaderNotiPop(){
 const pop=$('tt-hdr-noti-pop');
 if(pop)pop.hidden=true;
 restoreNotiPopHome();
 $('tt-hdr-noti-btn')?.setAttribute('aria-expanded','false');
}
window.__ttCloseHeaderNotiPop=closeHeaderNotiPop;
function positionMobileNotiPop(){
 const pop=$('tt-hdr-noti-pop');
 const btn=$('tt-hdr-noti-btn');
 if(!pop||!btn)return;
 if(window.innerWidth<=768){
  const rect=btn.getBoundingClientRect();
  const maxTop=Math.max(52,(window.innerHeight||844)-200);
  const topPx=rect.bottom>0
   ?Math.max(52,Math.min(maxTop,Math.round(rect.bottom+8)))
   :64;
  pop.style.setProperty('--tt-noti-top',`${topPx}px`);
 }else{
  pop.style.removeProperty('--tt-noti-top');
 }
 if(pop.classList.contains('is-portaled')){
  syncPortaledNotiPopPosition();
 }
}
if($('tt-hdr-noti-btn')&&$('tt-hdr-noti-pop')){
 $('tt-hdr-noti-btn').onclick=e=>{
  e.stopPropagation();
  const pop=$('tt-hdr-noti-pop');
  const nextOpen=pop.hidden;
  if(nextOpen){
   closeZaloGroupsPopovers();
   pop.hidden=false;
   portalNotiPopToBody();
   positionMobileNotiPop();
   $('tt-hdr-noti-btn').setAttribute('aria-expanded','true');
  }else{
   closeHeaderNotiPop();
  }
 };
 window.addEventListener('resize',()=>{
  const pop=$('tt-hdr-noti-pop');
  if(pop&&!pop.hidden)positionMobileNotiPop();
 });
 window.addEventListener('orientationchange',()=>{
  const pop=$('tt-hdr-noti-pop');
  if(pop&&!pop.hidden)requestAnimationFrame(()=>positionMobileNotiPop());
 });
 window.addEventListener('scroll',()=>{
  const pop=$('tt-hdr-noti-pop');
  if(pop&&!pop.hidden&&pop.classList.contains('is-portaled'))syncPortaledNotiPopPosition();
 },{passive:true});
 document.addEventListener('click',e=>{
  if(e.target?.closest?.('[data-tt-zalo-groups-toggle="1"]')){
   closeHeaderNotiPop();
   return;
  }
  const pop=$('tt-hdr-noti-pop');
  if(pop&&!pop.hidden&&!e.target?.closest?.('.tt-hdr-noti-wrap')&&!e.target?.closest?.('#tt-hdr-noti-pop')){
   closeHeaderNotiPop();
  }
 });
 document.addEventListener('keydown',e=>{
  const pop=$('tt-hdr-noti-pop');
  if(e?.key==='Escape'&&pop&&!pop.hidden){
   closeHeaderNotiPop();
  }
 });
}
if($('tt-hdr-noti-mark-all')){
 $('tt-hdr-noti-mark-all').onclick=async()=>{
  const readBeforeIso=new Date().toISOString();
  ctvLoyaltyState.unreadCount=0;
  ctvLoyaltyState.recentNotifications=(ctvLoyaltyState.recentNotifications||[]).map(n=>({...n,read:true}));
  renderCtvHeaderBar();
  if(canOpenOpsWorkspace()&&opsNotiState.unreadCount>0){
   markOpsNotificationsReadFromPortal([]);
  }
  try{
   const tok=await fbUserState.getToken();
   if(tok&&typeof fsClient.markNotificationsReadEdge==='function'){
    await fsClient.markNotificationsReadEdge({readBeforeIso},tok);
   }
  }catch(_){}
 };
}
if($('tt-hdr-noti-clear-all')){
 $('tt-hdr-noti-clear-all').onclick=async()=>{
  const ok=typeof window.confirm==='function'?window.confirm('Xóa tất cả thông báo của bạn?'):true;
  if(!ok)return;
  const btn=$('tt-hdr-noti-clear-all');
  if(btn)btn.disabled=true;
  try{
   const tok=await fbUserState.getToken();
   if(!tok)throw new Error('AUTH_REQUIRED');
   const headers={'Content-Type':'application/json',Authorization:`Bearer ${tok}`};
   const res=await fetch('/api/ops-comments',{
    method:'POST',
    headers,
    body:JSON.stringify({action:'clear_all_notifications',audience:isCtvOrPilotCtvNotiMode()?'ctv':'internal'})
   });
   const json=await res.json().catch(()=>null);
   if(!res.ok||!json?.ok)throw new Error(json?.message||json?.error||'CLEAR_FAILED');
   ctvLoyaltyState.unreadCount=0;
   ctvLoyaltyState.recentNotifications=[];
   opsNotiState={items:[],unreadCount:0};
   renderCtvHeaderBar();
  }catch(err){
   try{const listEl=$('tt-hdr-noti-list');if(listEl)listEl.prepend(node('p',err?.message||'Chưa xóa được thông báo. Vui lòng thử lại.','p4note'));}catch(_){}
  }finally{
   if(btn)btn.disabled=false;
  }
 };
}
function renderContactList(filter=''){
 const box=$('tt-contact-list');if(!box)return;
 destroyContactSortables();
 const dir=siteContent?.directory||DEFAULT_COMPANY_DIRECTORY;
 const q=normalize(filter);
 const isAdminSortMode=canEditDirectory()&&!q;
 const rawStaff=Array.isArray(dir.staff)&&dir.staff.length?dir.staff:DEFAULT_COMPANY_DIRECTORY.staff;
 const orderedSource=[...rawStaff].sort((a,b)=>{
  const sa=Number.isFinite(Number(a?.sortOrder))?Number(a.sortOrder):Number.MAX_SAFE_INTEGER;
  const sb=Number.isFinite(Number(b?.sortOrder))?Number(b.sortOrder):Number.MAX_SAFE_INTEGER;
  if(sa!==sb)return sa-sb;
  const ta=Number.isFinite(Number(a?.stt))?Number(a.stt):Number.MAX_SAFE_INTEGER;
  const tb=Number.isFinite(Number(b?.stt))?Number(b.stt):Number.MAX_SAFE_INTEGER;
  return ta-tb;
 });
 const sanitizedStaff=orderedSource.map(s=>s&&typeof s==='object'?{...s,role:formatPublicStaffTitle(s.role||s.title||'',s.staffRole||s.portalGroupKey||'')}:s);
 box.replaceChildren();
 if(isAdminSortMode){
  const adminBar=node('div',undefined,'tt-contact-admin-bar');
  adminBar.append(node('span','Chế độ Admin: Kéo thả hoặc bấm mũi tên để sắp xếp & Lưu thứ tự'));
  const statusEl=node('span','','p4note');
  const saveOrderBtn=button('Lưu thứ tự danh bạ',async()=>{
   saveOrderBtn.disabled=true;
   statusEl.textContent='Đang lưu thứ tự…';
   try{
    const orderMap=new Map();
    for(const grpEl of box.querySelectorAll('.tt-contact-group-list')){
     const rows=[...grpEl.querySelectorAll('.tt-contact-row')];
     rows.forEach((row,idx)=>{
      const key=row.dataset.staffKey;
      if(key)orderMap.set(key,idx+1);
     });
    }
    const nextStaff=rawStaff.map(s=>{
     const key=staffIdentityKey(s);
     return orderMap.has(key)?{...s,sortOrder:orderMap.get(key)}:{...s};
    });
    const nextDirectory={...dir,staff:nextStaff};
    const tok=await fbUserState.getToken();
    await fsClient.saveDirectory(nextDirectory,tok);
    siteContent={...siteContent,directory:nextDirectory};
    statusEl.textContent='Đã lưu thứ tự danh bạ.';
   }catch(err){
    statusEl.textContent='Lỗi lưu thứ tự: '+(err?.message||'vui lòng thử lại');
   }finally{
    saveOrderBtn.disabled=false;
   }
  },'action p4primary');
  adminBar.append(saveOrderBtn,statusEl);
  box.append(adminBar);
 }
 const listHost=node('div',undefined,'tt-dir-host');
 box.append(listHost);
 const moveStaffByDelta=(person,delta)=>{
  if(!canEditDirectory()||!person)return;
  const activeList=normalizeDirectoryStaffList(sanitizedStaff,{includeInactive:false,ensureVerifiedActiveStaff:true});
  const grpMembers=activeList.filter(m=>m.groupKey===person.groupKey);
  const curIdx=grpMembers.findIndex(m=>m.nameKey===person.nameKey);
  const targetIdx=curIdx+delta;
  if(curIdx<0||targetIdx<0||targetIdx>=grpMembers.length)return;
  const reordered=[...grpMembers];
  const [moved]=reordered.splice(curIdx,1);
  reordered.splice(targetIdx,0,moved);
  const rankByKey=new Map(reordered.map((m,i)=>[m.nameKey,i+1]));
  const nextStaff=rawStaff.map(s=>{
   const normOne=normalizeDirectoryStaffList([s],{includeInactive:true,ensureVerifiedActiveStaff:false})[0];
   const r=normOne?rankByKey.get(normOne.nameKey):undefined;
   return r!==undefined?{...s,sortOrder:r}:{...s};
  });
  siteContent={...siteContent,directory:{...dir,staff:nextStaff}};
  renderContactList(filter);
 };
 const rendered=renderSharedDirectoryList({
  container:listHost,
  staffList:sanitizedStaff,
  query:filter,
  canReorder:isAdminSortMode,
  onMove:isAdminSortMode?moveStaffByDelta:null,
  onSelectContact:(person,action)=>{
   if(action==='zalo'){
    const msg=$('tt-contact-msg')?.value||'';
    if(msg)copy(msg);
   }
  },
  doc:document
 });
 if(isAdminSortMode&&rendered.items.length){
  const byName=new Map(rendered.items.map(p=>[p.name,p]));
  for(const grpEl of listHost.querySelectorAll('.tt-dir-list')){
   grpEl.classList.add('tt-contact-group-list');
   for(const row of grpEl.querySelectorAll('.tt-contact-row')){
    const hit=byName.get(row.getAttribute('data-dir-name')||'');
    if(hit)row.dataset.staffKey=staffIdentityKey(hit);
    const handle=node('button','⋮⋮','tt-drag-handle');
    handle.type='button';
    handle.setAttribute('aria-label','Kéo để sắp xếp');
    row.prepend(handle);
   }
  }
  import('./vendor/editor/sortable.esm.js').then(mod=>{
   const SortableCls=mod?.Sortable||mod?.default;
   if(!SortableCls)return;
   for(const grpEl of listHost.querySelectorAll('.tt-contact-group-list')){
    contactSortableInstances.push(SortableCls.create(grpEl,{
     handle:'.tt-drag-handle',
     animation:150,
     fallbackOnBody:false,
     ghostClass:'tt-sortable-ghost',
     chosenClass:'tt-sortable-chosen'
    }));
   }
  }).catch(()=>{});
 }
}
function ensureContactTicketFields(){
 const body=$('tt-contact-body');
 if(!body)return null;
 let wrap=$('tt-contact-ticket-fields');
 if(wrap)return wrap;
 wrap=node('div',undefined,'tt-contact-ticket-fields p4grid');
 wrap.id='tt-contact-ticket-fields';
 wrap.hidden=true;

 const typeLbl=node('label','Loại vé');
 const typeSel=node('select');
 typeSel.id='tt-tk-type';
 typeLbl.append(typeSel);

 const dateLbl=node('div',undefined,'tt-tk-date-wrap');
 dateLbl.append(node('span','Ngày đi','tt-tk-date-lbl'));
 const tkDrpHost=node('div',undefined,'tt-tk-drp-host');
 const tkDrp=mountDateRangePicker(tkDrpHost,{
  singleDate:true,
  fromDate:localIsoDate(1),
  fromInputAttrs:{id:'tt-tk-date'},
  onChange:()=>syncTicketInquiryUi()
 });
 const dateInp=tkDrp.fromInput;
 dateLbl.append(tkDrpHost);

 const adultsLbl=node('label','Người lớn');
 const adultsInp=node('input');
 adultsInp.type='number';
 adultsInp.min='1';
 adultsInp.value='2';
 adultsInp.id='tt-tk-adults';
 adultsInp.inputMode='numeric';
 adultsLbl.append(adultsInp);

 const childrenLbl=node('label','Trẻ em');
 const childrenInp=node('input');
 childrenInp.type='number';
 childrenInp.min='0';
 childrenInp.value='0';
 childrenInp.id='tt-tk-children';
 childrenInp.inputMode='numeric';
 childrenLbl.append(childrenInp);

 const heightWrap=node('label','Chiều cao trẻ em','tt-tk-height-wrap');
 heightWrap.id='tt-tk-height-wrap';
 heightWrap.hidden=true;
 const heightInp=node('input');
 heightInp.type='text';
 heightInp.id='tt-tk-height';
 heightInp.placeholder='VD: 1 bé 1m15, 1 bé 1m32';
 heightWrap.append(heightInp);

 const noteLbl=node('label','Ghi chú');
 const noteInp=node('input');
 noteInp.type='text';
 noteInp.id='tt-tk-note';
 noteInp.placeholder='Khung giờ, combo buffet, xuất vé gấp…';
 noteLbl.append(noteInp);

 wrap.append(typeLbl,dateLbl,adultsLbl,childrenLbl,heightWrap,noteLbl);

 for(const ctrl of [typeSel,dateInp,adultsInp,childrenInp,heightInp,noteInp]){
  ctrl.addEventListener('change',syncTicketInquiryUi);
  ctrl.addEventListener('input',syncTicketInquiryUi);
 }

 const msgWrap=$('tt-contact-msg-wrap');
 if(msgWrap&&msgWrap.parentNode===body)body.insertBefore(wrap,msgWrap);
 else body.prepend(wrap);
 return wrap;
}
function populateTicketTypeSelect(ctx){
 const sel=$('tt-tk-type');
 if(!sel||!ctx)return;
 const tk=ctx.ticket||{};
 const tkForExtract=(!Array.isArray(tk.items)||!tk.items.length)&&(!Array.isArray(tk.ticketTypes)||!tk.ticketTypes.length)&&Array.isArray(tk.prices)&&tk.prices.length
  ? {...tk,items:tk.prices}
  : tk;
 const extracted=extractTicketTypesFromProduct(tkForExtract,ctx.mirrorDoc||null);
 ctx.extracted=extracted;
 const prevVal=sel.value;
 sel.replaceChildren();
 if(extracted.options.length){
  for(const opt of extracted.options){
   const o=node('option',opt.label);
   o.value=opt.label;
   sel.append(o);
  }
  if(prevVal&&extracted.options.some(o=>o.label===prevVal))sel.value=prevVal;
  else sel.selectedIndex=0;
 }else{
  const o=node('option','Nhờ Sales tư vấn loại vé phù hợp');
  o.value='';
  sel.append(o);
 }
}
function getCurrentTicketFormState(){
 const ctx=currentContactTicketCtx;
 if(!ctx)return null;
 const sel=$('tt-tk-type');
 const selIdx=sel?sel.selectedIndex:-1;
 const opts=Array.isArray(ctx.extracted?.options)?ctx.extracted.options:[];
 const selectedOpt=selIdx>=0&&selIdx<opts.length?opts[selIdx]:null;
 const ticketType=sel?String(sel.value||'').trim():'';
 const visitDate=String($('tt-tk-date')?.value||'').trim();
 const adults=Math.max(1,Number($('tt-tk-adults')?.value||1)||1);
 const children=Math.max(0,Number($('tt-tk-children')?.value||0)||0);
 const requiresChildHeight=ticketRequiresChildHeight({
  option:selectedOpt,
  childCount:children,
  productHasChildHeightPolicy:Boolean(ctx.extracted?.productHasChildHeightPolicy)
 });
 const rawHeight=String($('tt-tk-height')?.value||'').trim();
 const childHeight=requiresChildHeight&&children>0?rawHeight:'';
 const note=String($('tt-tk-note')?.value||'').trim();
 return {
  ticket:ctx.ticket,
  ticketType,
  visitDate,
  adults,
  children,
  childHeight,
  requiresChildHeight,
  note
 };
}
function syncTicketInquiryUi(){
 const st=getCurrentTicketFormState();
 if(!st)return;
 const hWrap=$('tt-tk-height-wrap');
 if(hWrap)hWrap.hidden=!st.requiresChildHeight;
 const msgEl=$('tt-contact-msg');
 if(msgEl)msgEl.value=buildTicketInquiryMessage(st);
}
export function openContactModal(ctx=null){
 const dlg=$('tt-contact-modal');if(!dlg)return;
 const dir=siteContent?.directory||DEFAULT_COMPANY_DIRECTORY;
 const titleEl=$('tt-contact-title');
 const isTicket=Boolean(ctx&&ctx.kind==='ticket');
 if(isTicket){
  currentContactHotel=null;
  const fallbackTk=(siteContent?.tickets||[]).find(x=>x&&x.id===(ctx.id||ctx.ticketId))||null;
  const tk=ctx.ticket||fallbackTk||{id:ctx.id||'',title:ctx.title||ctx.hotelName||'Vé vui chơi',destination:ctx.province||ctx.destination||''};
  const tkTitle=String(ctx.title||tk.title||'Vé vui chơi').trim()||'Vé vui chơi';
  currentContactTicketCtx={
   ticket:tk,
   title:tkTitle,
   mirrorDoc:ctx.mirrorDoc||null,
   extracted:{options:[],productHasChildHeightPolicy:false}
  };
  if(titleEl)titleEl.textContent='Hỏi vé với Sales · '+tkTitle;
  const fieldsBox=ensureContactTicketFields();
  if(fieldsBox)fieldsBox.hidden=false;
  if($('tt-tk-date'))$('tt-tk-date').value=String(ctx.visitDate||'');
  if($('tt-tk-adults'))$('tt-tk-adults').value=String(Math.max(1,Number(ctx.adults||2)||2));
  if($('tt-tk-children'))$('tt-tk-children').value=String(Math.max(0,Number(ctx.children||0)||0));
  if($('tt-tk-height'))$('tt-tk-height').value=String(ctx.childHeight||'');
  if($('tt-tk-note'))$('tt-tk-note').value=String(ctx.note||'');
  populateTicketTypeSelect(currentContactTicketCtx);
  syncTicketInquiryUi();
  if($('tt-contact-send-system'))$('tt-contact-send-system').hidden=!tk?.id;
  if(!currentContactTicketCtx.mirrorDoc&&tk?.mirrorDocId&&typeof fsClient?.fetchTicketMirror==='function'){
   const reqId=++ticketMirrorReqSeq;
   Promise.resolve(fsClient.fetchTicketMirror(tk.mirrorDocId)).then(mDoc=>{
    if(reqId!==ticketMirrorReqSeq)return;
    if(!currentContactTicketCtx||currentContactTicketCtx.ticket?.id!==tk.id)return;
    if(!mDoc)return;
    currentContactTicketCtx.mirrorDoc=mDoc;
    populateTicketTypeSelect(currentContactTicketCtx);
    syncTicketInquiryUi();
   }).catch(()=>{});
  }
 }else{
  currentContactTicketCtx=null;
  currentContactHotel=ctx;
  const fieldsBox=$('tt-contact-ticket-fields');
  if(fieldsBox)fieldsBox.hidden=true;
  if(titleEl)titleEl.textContent=ctx&&ctx.hotelName?'Hỏi phòng với Sale · '+ctx.hotelName:'Hỏi Sales · Tư vấn và đặt phòng';
  if($('request-title'))$('request-title').textContent='Soạn & gửi yêu cầu kiểm tra phòng';
  if($('tt-contact-msg'))$('tt-contact-msg').value=buildZaloSaleMessage(ctx);
  if($('tt-contact-send-system'))$('tt-contact-send-system').hidden=!ctx?.id;
 }
 const comp=$('tt-contact-company');
 if(comp){
  comp.replaceChildren();
  const top=node('div',undefined,'tt-contact-hotline tt-hotline-compact-bar');
  top.setAttribute('data-hotline-compact','1');
  const left=node('div',undefined,'tt-hotline-compact-info');
  left.append(node('strong','Hotline Times Travel'),node('small',dir.hotline||'0969.024.222'));
  const hotActs=node('div',undefined,'tt-hotline-compact-acts');
  const callHot=node('a','Gọi hotline','action p4primary tt-hotline-call-btn');
  callHot.href='tel:'+String(dir.hotline||'0969024222').replace(/[^\d+]/g,'');
  const meta=node('div',undefined,'tt-contact-meta tt-hotline-extra-panel');
  meta.id='tt-hotline-extra-panel';
  meta.setAttribute('data-hotline-extra-panel','1');
  meta.hidden=true;
  if(Array.isArray(dir.offices)&&dir.offices.length){
   for(const ofx of dir.offices)meta.append(node('p','VP '+ofx.city+': '+ofx.address));
  }
  const linksRow=node('div',undefined,'tt-contact-links');
  if(dir.website){const a=node('a','Website: timestravel.vn','action soft');a.href=String(dir.website).replace(/^https?:\/\/www\.timestravel\.vn(?=[/?#]|$)/i,'https://timestravel.vn');a.target='_blank';a.rel='noopener';linksRow.append(a);}
  if(dir.flightWeb){const a=node('a','Web vé máy bay','action soft');a.href=dir.flightWeb;a.target='_blank';a.rel='noopener';linksRow.append(a);}
  if(dir.zaloGroup){const a=node('a','Nhóm Zalo CTV','action soft');a.href=dir.zaloGroup;a.target='_blank';a.rel='noopener';linksRow.append(a);}
  if(dir.facebook){const a=node('a','Facebook Times Travel','action soft');a.href=dir.facebook;a.target='_blank';a.rel='noopener';linksRow.append(a);}
  if(linksRow.childElementCount)meta.append(linksRow);
  if(Array.isArray(dir.quickDesk)&&dir.quickDesk.length){
   const qd=node('div',undefined,'tt-quick-desk');
   const activeStaffList=normalizeDirectoryStaffList(
    Array.isArray(dir.staff)&&dir.staff.length?dir.staff:DEFAULT_COMPANY_DIRECTORY.staff,
    {includeInactive:false,ensureVerifiedActiveStaff:true}
   );
   const findQuickDeskStaff=(item)=>{
    const itemDigits=String(item?.phone||'').replace(/\D/g,'');
    if(itemDigits.length>=9){
     const byPhone=activeStaffList.find(s=>s.phoneRaw===itemDigits);
     if(byPhone)return byPhone;
    }
    const cNorm=normalize(item?.contact||'');
    if(cNorm){
     return activeStaffList.find(s=>cNorm.includes(normalize(s.name))||normalize(s.name).includes(cNorm.replace(/^(?:ms|mr|mrs)\.?\s*/i,'').trim()))||null;
    }
    return null;
   };
   for(const item of dir.quickDesk){
    const dRow=node('div',undefined,'tt-qd-row');
    const matchedStaff=findQuickDeskStaff(item);
    const phoneDisplay=matchedStaff?.phone||String(item.phone||'').trim();
    const phoneDigits=matchedStaff?.phoneRaw||String(item.phone||'').replace(/[^\d]/g,'');
    const rawItemEmail=String(item.email||'').trim().toLowerCase();
    const verifiedEmail=matchedStaff?.email||(isVerifiedBusinessContactEmail(rawItemEmail)?rawItemEmail:'');
    const infoWrap=node('div',undefined,'tt-qd-info');
    infoWrap.style.minWidth='0';
    const titleSpan=node('div',`${item.label}: ${item.contact}`);
    titleSpan.style.fontWeight='600';
    infoWrap.append(titleSpan);
    const contactParts=[];
    if(phoneDisplay)contactParts.push(`SĐT: ${phoneDisplay}`);
    if(verifiedEmail)contactParts.push(`Email: ${verifiedEmail}`);
    if(contactParts.length){
     const detailLine=node('small',contactParts.join(' · '),'tt-qd-detail');
     detailLine.setAttribute('data-qd-contact-detail','1');
     detailLine.style.display='block';
     detailLine.style.overflowWrap='anywhere';
     infoWrap.append(detailLine);
    }
    dRow.append(infoWrap);
    const actWrap=node('div',undefined,'tt-qd-acts');
    actWrap.style.display='flex';
    actWrap.style.gap='6px';
    actWrap.style.flex='none';
    if(phoneDigits){
     const a=node('a','Gọi','action soft');
     a.href='tel:'+phoneDigits;
     actWrap.append(a);
    }
    if(verifiedEmail){
     const mailA=node('a','Email','action soft');
     mailA.href='mailto:'+verifiedEmail;
     mailA.setAttribute('data-qd-email-link',verifiedEmail);
     actWrap.append(mailA);
    }
    if(actWrap.childElementCount)dRow.append(actWrap);
    qd.append(dRow);
   }
   meta.append(qd);
  }
  const moreBtn=button('Xem liên hệ khác',()=>{
   const nextOpen=meta.hidden;
   meta.hidden=!nextOpen;
   top.classList.toggle('is-expanded',nextOpen);
   moreBtn.textContent=nextOpen?'Thu gọn liên hệ':'Xem liên hệ khác';
   moreBtn.setAttribute('aria-expanded',String(nextOpen));
  },'action soft tt-hotline-more-btn');
  moreBtn.setAttribute('data-hotline-more-toggle','1');
  moreBtn.setAttribute('aria-expanded','false');
  moreBtn.setAttribute('aria-controls','tt-hotline-extra-panel');
  hotActs.append(callHot,moreBtn);
  top.append(left,hotActs);
  comp.append(top,meta);
 }
 if($('tt-contact-search'))$('tt-contact-search').value='';
 renderContactList('');
 if(!dlg.open)dlg.showModal();
}
function syncStickyBackbar({visible=false,title=''}={}){
 const bar=$('tt-sticky-backbar');if(!bar)return;
 bar.hidden=!visible;
 if($('tt-sticky-title'))$('tt-sticky-title').textContent=title||'';
}
function syncHubNavPills(activeTab,counts){
 if(counts){
  if($('nav-cnt-hotels'))$('nav-cnt-hotels').textContent=String(counts.hotels??0);
  if($('nav-cnt-inv'))$('nav-cnt-inv').textContent=String(counts.inventory??0);
  if($('nav-cnt-voucher'))$('nav-cnt-voucher').textContent=String(counts.voucher??0);
  if($('nav-cnt-lt'))$('nav-cnt-lt').textContent=String(counts.landtours??0);
  if($('nav-cnt-tickets'))$('nav-cnt-tickets').textContent=String(counts.tickets??0);
 }
 for(const b of document.querySelectorAll('#p4nav [data-hub-tab]')){
  b.classList.toggle('active',Boolean(activeTab&&b.dataset.hubTab===activeTab));
 }
}
let siteContentInFlight=null;
let siteContentLoadedOnce=false;
let catalogLoadedOnce=false;
const isPortalUnlocked=()=>Boolean(source&&(mode==='demo'||source.code||source.vaultKey));
function hasProductForDeepLink(dl){
 if(!dl||!dl.id)return false;
 if(dl.kind==='hotel')return Array.isArray(list)&&list.some(h=>h&&h.id===dl.id);
 if(dl.kind==='tickets')return Array.isArray(siteContent?.tickets)&&siteContent.tickets.some(t=>t&&t.id===dl.id&&t.active!==false);
 if(dl.kind==='landtours')return Array.isArray(siteContent?.landtours)&&siteContent.landtours.some(lt=>lt&&lt.id===dl.id&&lt.active!==false);
 return false;
}
function showDeepLinkNotFoundNotice(dl){
 const labelMap={hotel:'khách sạn',tickets:'vé vui chơi',landtours:'landtour / tour'};
 const kindLabel=labelMap[dl?.kind]||'sản phẩm';
 const msg=`Không tìm thấy ${kindLabel} theo đường dẫn chia sẻ (có thể sản phẩm đã tạm ẩn hoặc thay đổi mã).`;
 status('info',msg);
 if($('p4-live'))$('p4-live').textContent=msg;
}
function invokeHubDeepLink(dl){
 if(!benchmarkHub||!dl||!dl.id)return false;
 const exists=hasProductForDeepLink(dl);
 if(dl.kind==='hotel'){
  if(!exists&&!catalogLoadedOnce)return false;
  const res=typeof benchmarkHub.openHotel==='function'?benchmarkHub.openHotel(dl.id):false;
  if(res===true)return true;
  if(res===false)return false;
  return exists;
 }
 if(dl.kind==='tickets'){
  if(!exists&&!siteContentLoadedOnce)return false;
  const res=typeof benchmarkHub.openTicket==='function'?benchmarkHub.openTicket(dl.id):false;
  if(res===true)return true;
  if(res===false)return false;
  return exists;
 }
 if(dl.kind==='landtours'){
  if(!exists&&!siteContentLoadedOnce)return false;
  const res=typeof benchmarkHub.openLandtour==='function'?benchmarkHub.openLandtour(dl.id):false;
  if(res===true)return true;
  if(res===false)return false;
  return exists;
 }
 return false;
}
function tryConsumePendingDeepLink(){
 if(!isPortalUnlocked())return false;
 const dl=readPendingDeepLink();
 if(!dl)return false;
 if(!benchmarkHub&&$('tt-benchmark-hub')){
  show('hub');
  ensureBenchmarkHubInstance();
 }
 if(!benchmarkHub)return false;
 if($('tt-benchmark-hub')?.hidden)show('hub');
 benchmarkHub.setData({hotels:list,siteContent});
 const opened=invokeHubDeepLink(dl);
 if(opened){
  clearPendingDeepLink();
  if(dl.canonicalHash&&location.hash!==dl.canonicalHash){
   history.replaceState(historyState(),'',dl.canonicalHash);
  }
  return true;
 }
 const isFinalForKind=dl.kind==='hotel'?catalogLoadedOnce:siteContentLoadedOnce;
 if(isFinalForKind){
  clearPendingDeepLink();
  showDeepLinkNotFoundNotice(dl);
 }
 return false;
}
async function loadSiteContentNow({force=false}={}){
 if(!force&&siteContentInFlight)return siteContentInFlight;
 const task=(async()=>{
  try{
   const tok=fbUserState.logged?await fbUserState.getToken().catch(()=>null):null;
   siteContent=await fsClient.fetchPublicContent({idbCache:source?.idbCache||null,idToken:tok,force});
   siteContentLoadedOnce=true;
   const refreshedSales=getActiveSalesListForPortal();
   if(fbUserState&&typeof fbUserState==='object'){
    fbUserState.activeSalesList=refreshedSales;
    if(!fbUserState.assignedSalesEmail)fbUserState.assignedSalesEmail=getAssignedSalesEmailForPortal();
   }
   applyDesignHeader();
   if(benchmarkHub)benchmarkHub.setData({hotels:list,siteContent});
   try{
    const edgeAl=siteContent?._edgeAllotment||null;
    const [alSync,alVis]=edgeAl&&(edgeAl.sync||edgeAl.visibility)
     ? [edgeAl.sync,edgeAl.visibility||{}]
     : await Promise.all([
        fsClient.fetchAllotmentSyncStatus().catch(()=>null),
        fsClient.fetchAllotmentVisibilityMap().catch(()=>({}))
       ]);
    const isStaff=canViewStaffAllotment();
    const liveAllotCount=isStaff
     ? Math.max(0,Number(alSync?.fundCount||0))
     : Object.values(alVis||{}).filter(v=>v&&v.ctvVisible===true).length;
    if(benchmarkHub&&typeof benchmarkHub.setAllotmentCount==='function')benchmarkHub.setAllotmentCount(liveAllotCount);
   }catch(_){}
   if(isPortalUnlocked()&&readPendingDeepLink())tryConsumePendingDeepLink();
  }catch(_){
   if(mode==='demo'){
    siteContentLoadedOnce=true;
    if(isPortalUnlocked()&&readPendingDeepLink())tryConsumePendingDeepLink();
   }
  }
 })();
 siteContentInFlight=task;
 try{return await task;}finally{if(siteContentInFlight===task)siteContentInFlight=null;}
}
const node=(tag,value,cls)=>{const x=document.createElement(tag);if(value!==undefined)x.textContent=String(value);if(cls)x.className=cls;return x;};
const button=(label,handler,cls='action soft')=>{const b=node('button',label,cls);b.type='button';b.onclick=handler??null;return b;};
const routes=['hub','catalog','stay','voucher','hotel'];
const names={promo:'Promotion',promotion:'Promotion',contract:'Hợp đồng',commit:'Commit',voucher:'Voucher',package:'Combo'};
const stamp=new Intl.DateTimeFormat('vi-VN',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Ho_Chi_Minh'});
const fmtTime=x=>Number.isFinite(Date.parse(x))?stamp.format(new Date(x)):'';
const filters={q:'',area:'',region:'',stars:'',kind:''};
const detachImages=[];
let source=null, mode='', list=[], data=null, stale=false, busy=false, renderSeq=0, lastCheck=null, quoteView=null, startToken=0;
const rules=()=>Array.from(document.querySelectorAll('#p4-programs details[open]'),x=>x.dataset.scope);
const routeFrom=()=>{
 const dl=parseDeepLinkHash(location.hash);
 if(dl)return {view:'hub',id:dl.id,kind:dl.kind,index:null,deepLink:dl};
 const [view,id,index]=decodeHash();
 return {view:routes.includes(view)?view:document.body.dataset.entry,id:publicId(id)?id:null,index:/^\d+$/.test(index||'')?Number(index):null,kind:null,deepLink:null};
};
function decodeHash(){try{return location.hash.slice(1).split('/').map(decodeURIComponent);}catch{return [];}}
const readSession=endpoint=>{
 // v6.0 (Decision A4): Ghi nhớ đăng nhập lâu dài qua localStorage (browserLocalPersistence); chỉ đăng xuất khi bấm Đăng xuất!
 try{if(globalThis.localStorage)return globalThis.localStorage;}catch{}
 try{return sessionStorage;}catch{return null;}
};
function status(kind,text){
 const bar=$('p4-status');
 bar.dataset.kind=kind;$('p4-message').textContent=text;
 bar.hidden=kind==='ok'||!text;
 $('p4-refresh').hidden=!source||mode==='live'&&!source.code&&!source.vaultKey;
 $('p4-refresh').textContent=kind==='error'?'Thử lại':'Làm mới';
 $('p4-lock').hidden=mode!=='live'||!source?.code;
 syncAdminNavButtons();
}
function syncStayRouteChromeCompact(isStay){
 const quoteSec=$('p4-quote');
 if(!quoteSec)return;
 const banner=quoteSec.querySelector('header.entry-home.tt-hero-banner, .tt-hero-banner');
 if(banner){
  banner.setAttribute('aria-hidden','true');
  banner.setAttribute('data-tt-t27-hidden','1');
 }
 const subNav=quoteSec.querySelector(':scope > .tt-sub-nav')||quoteSec.querySelector('.tt-sub-nav');
 if(subNav){
  subNav.hidden=Boolean(isStay);
  subNav.setAttribute('aria-hidden',isStay?'true':'false');
 }
}
function show(name) {
 const hub=$('tt-benchmark-hub'),ctv=$('tt-ctv-hub');
 closeAdminFloatingModals();
 if(document.body)document.body.classList.remove('tt-has-bottom-bar');
 if(ctv)ctv.hidden=true;
 if($('tt-ctv-hub-open'))$('tt-ctv-hub-open').classList.remove('active');
 syncCtvHeaderActive('');
 if(hub)hub.hidden=name!=='hub';
 $('p4-filters').hidden=!['catalog','voucher'].includes(name);
 $('p4-special').hidden=name!=='voucher';
 $('p4-detail').hidden=name!=='hotel';
 $('p4-quote').hidden=name!=='stay';
 syncStayRouteChromeCompact(name==='stay');
 $('p4nav').hidden=!name;
 if(typeof syncP4NavScrollControls==='function')syncP4NavScrollControls();
 for(const a of $('p4nav').querySelectorAll('a')){const active=a.dataset.route===name;a.classList.toggle('active',active);if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');}
 if(name!=='hub')syncHubNavPills(null);
 if(name==='hub'){
  const st=benchmarkHub?.getState?.();
  const activeDetailId=st?.selectedId||st?.ticketSelectedId||null;
  syncStickyBackbar({visible:Boolean(activeDetailId),title:''});
 }else if(name){
  const titles={stay:'Tra kỳ nghỉ/ Tính combo',catalog:'Danh mục khách sạn',voucher:'Commit / Voucher',hotel:'Chi tiết khách sạn'};
  syncStickyBackbar({visible:true,title:titles[name]||''});
 }else{
  syncStickyBackbar({visible:false});
 }
 syncAdminNavButtons();
}
function historyState({scroll=window.scrollY}={}){return {...history.state,ctv:true,filters:{...filters},scroll,details:rules()};}
history.scrollRestoration='manual';
function go(view,id,index,{from,replace=false,keep=false}={}){
 const hash='#'+[view,id,index].filter(x=>x!==null&&x!==undefined).map(encodeURIComponent).join('/');
 const prev=routeFrom();if(prev.view===view&&prev.id===(id??null)&&prev.index===(index??null)){renderRoute();return;}
 history.replaceState(historyState(),'');
 const next={ctv:true,filters:{...filters},scroll:0,from:from??prev.view,details:[]};
 if(replace)history.replaceState(next,'',hash);else history.pushState(next,'',hash);
 if(!keep&&view==='stay')quoteView=null;
 window.scrollTo(0,0);renderRoute();
}
function tryStepBackInApp(){
 if(isAdminFloatingModalOpen()){closeAdminFloatingModals();return true;}
 if($('tt-ctv-hub')&&!$('tt-ctv-hub').hidden){$('tt-ctv-hub').hidden=true;go('hub',null,null,{replace:true});return true;}
 const curView=routeFrom().view;
 if(curView==='hub'&&history.state?.from==='catalog'){go('catalog',null,null,{replace:true});return true;}
 if(curView&&curView!=='hub'){go('hub',null,null,{replace:true});return true;}
 const hubSt=benchmarkHub?.getState?.();
 if(hubSt?.selectedId||hubSt?.ticketSelectedId){benchmarkHub.goBack();return true;}
 if(hubSt?.tab&&hubSt.tab!=='hotels'){benchmarkHub.setTab('hotels');syncHubNavPills('hotels');return true;}
 return false;
}
const exitGuard=createExitGuard({
 window,
 document,
 autoBind:false,
 isUnlocked:()=>!document.body.classList.contains('auth-locked'),
 tryStepBackInApp
});
let pendingCodeUnlock=false;
function resetToDefaultHomeAfterCodeUnlock(){
 const currentDl=parseDeepLinkHash(location.hash);
 if(currentDl){
  savePendingDeepLink(currentDl);
  return false;
 }
 if(readPendingDeepLink())return false;
 clearAppState();
 appStateRestoredOnce=true;
 pendingRestoreScroll=null;
 try{
  history.replaceState({ctv:true,filters:{...filters},scroll:0,from:'hub',details:[]},'','#hub');
 }catch(_){
  try{location.hash='#hub';}catch(__){}
 }
 if(benchmarkHub){
  benchmarkHub.goHome?.();
 }
 syncHubNavPills('hotels');
 return true;
}
document.addEventListener('times-access-changed',ev=>{
 const det=ev?.detail||{};
 if(!det.unlocked)return;
 exitGuard.arm();
 const isCodeUnlock=Boolean(
  pendingCodeUnlock
  ||det.mode==='quick_code'
  ||det.source==='access_code'
  ||(det.mode!=='live'&&det.mode!=='demo')
 );
 if(isCodeUnlock){
  pendingCodeUnlock=false;
  const didReset=resetToDefaultHomeAfterCodeUnlock();
  if(didReset&&isPortalUnlocked()){
   renderRoute();
  }
 }
});
window.addEventListener('pointerdown',()=>{
 if(!document.body.classList.contains('auth-locked')&&!exitGuard.isArmed())exitGuard.arm();
},{passive:true});
function restoreLocation(ev){
 if(exitGuard.handlePopState(ev))return;
 const saved=history.state;
 if(saved?.filters)Object.assign(filters,saved.filters);
 quoteView=null;
 renderRoute({restore:saved});
}
window.addEventListener('popstate',restoreLocation);
window.addEventListener('hashchange',()=>{
 const klvTarget=parseKlvQueryTarget();
 if(klvTarget.order||klvTarget.requestId||klvTarget.tab==='ctv_requests'){
  document.documentElement.dataset.entry='klv';
  saveKlvPendingTarget(klvTarget);
  runKlvEntryFlow(fbUserState);
  return;
 }
 const dl=parseDeepLinkHash(location.hash);
 if(dl){
  savePendingDeepLink(dl);
  if(isPortalUnlocked()){
   if(!tryConsumePendingDeepLink())renderRoute();
  }
  return;
 }
 if(isPortalUnlocked())renderRoute();
});
window.addEventListener('pagehide',()=>history.replaceState(historyState(),''));
for(const a of $('p4nav').querySelectorAll('a'))a.addEventListener('click',e=>{if(e.button!==0||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;e.preventDefault();go(a.dataset.route);});
for(const b of document.querySelectorAll('#p4nav [data-hub-tab]'))b.addEventListener('click',()=>{
 const tab=b.dataset.hubTab;
 closeAdminFloatingModals();
 if($('tt-ctv-hub'))$('tt-ctv-hub').hidden=true;
 go('hub');
 if(benchmarkHub)benchmarkHub.setTab(tab);
 syncHubNavPills(tab);
});
let syncP4NavScrollControls=null;
(function initP4NavDesktopScroll(){
 const nav=$('p4nav');
 if(!nav||!nav.parentElement)return;
 let shell=nav.parentElement.classList?.contains('tt-nav-scroll-shell')?nav.parentElement:null;
 if(!shell){
  shell=document.createElement('div');
  shell.className='tt-nav-scroll-shell';
  nav.parentElement.insertBefore(shell,nav);
  shell.appendChild(nav);
 }
 const isMobileNav=()=>{
  if(typeof window==='undefined')return false;
  if(typeof window.matchMedia==='function'){
   try{
    const mq=window.matchMedia('(max-width: 768px)');
    if(mq&&typeof mq.matches==='boolean')return mq.matches;
   }catch(_){}
  }
  return Number(window.innerWidth||0)<=768;
 };
 const mkArrow=(dir,label,dPath)=>{
  const btn=document.createElement('button');
  btn.type='button';
  btn.className=`tt-nav-scroll-btn is-${dir}`;
  btn.setAttribute('aria-label',label);
  btn.title=label;
  btn.hidden=true;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('width','16');
  svg.setAttribute('height','16');
  svg.setAttribute('fill','none');
  svg.setAttribute('stroke','currentColor');
  svg.setAttribute('stroke-width','2.4');
  svg.setAttribute('stroke-linecap','round');
  svg.setAttribute('stroke-linejoin','round');
  svg.setAttribute('aria-hidden','true');
  const poly=document.createElementNS('http://www.w3.org/2000/svg','polyline');
  poly.setAttribute('points',dPath);
  svg.appendChild(poly);
  btn.appendChild(svg);
  return btn;
 };
 const prevBtn=mkArrow('prev','Cuộn menu sang trái','15 18 9 12 15 6');
 const nextBtn=mkArrow('next','Cuộn menu sang phải','9 18 15 12 9 6');
 shell.insertBefore(prevBtn,nav);
 shell.appendChild(nextBtn);
 const update=()=>{
  shell.hidden=Boolean(nav.hidden);
  if(nav.hidden){
   prevBtn.hidden=true;
   prevBtn.disabled=true;
   prevBtn.setAttribute('aria-hidden','true');
   nextBtn.hidden=true;
   nextBtn.disabled=true;
   nextBtn.setAttribute('aria-hidden','true');
   shell.classList.remove('has-overflow-left','has-overflow-right');
   return;
  }
  const mobile=isMobileNav();
  const maxScroll=Math.max(0,nav.scrollWidth-nav.clientWidth);
  const hasLeft=!mobile&&maxScroll>4&&nav.scrollLeft>2;
  const hasRight=maxScroll>4&&nav.scrollLeft<maxScroll-2;
  prevBtn.hidden=!hasLeft;
  prevBtn.disabled=!hasLeft;
  prevBtn.setAttribute('aria-hidden',String(!hasLeft));
  nextBtn.hidden=!hasRight;
  nextBtn.disabled=!hasRight;
  nextBtn.setAttribute('aria-hidden',String(!hasRight));
  shell.classList.toggle('has-overflow-left',hasLeft);
  shell.classList.toggle('has-overflow-right',hasRight);
 };
 const scrollNavBy=(dir)=>{
  const maxScroll=Math.max(0,nav.scrollWidth-nav.clientWidth);
  if(maxScroll<=4)return;
  const step=isMobileNav()?Math.max(160,Math.round((nav.clientWidth||260)*0.72)):260;
  const target=Math.max(0,Math.min(maxScroll,nav.scrollLeft+dir*step));
  if(typeof nav.scrollTo==='function'){
   try{nav.scrollTo({left:target,behavior:'smooth'});}
   catch(_){nav.scrollLeft=target;}
  }else if(typeof nav.scrollBy==='function'){
   try{nav.scrollBy({left:dir*step,behavior:'smooth'});}
   catch(_){nav.scrollLeft=target;}
  }else{
   nav.scrollLeft=target;
  }
  setTimeout(update,260);
  setTimeout(update,520);
 };
 prevBtn.addEventListener('click',(e)=>{
  e.preventDefault();
  e.stopPropagation();
  if(prevBtn.hidden||prevBtn.disabled)return;
  scrollNavBy(-1);
 });
 nextBtn.addEventListener('click',(e)=>{
  e.preventDefault();
  e.stopPropagation();
  if(nextBtn.hidden||nextBtn.disabled)return;
  scrollNavBy(1);
 });
 nav.addEventListener('scroll',update,{passive:true});
 nav.addEventListener('scrollend',update,{passive:true});
 nav.addEventListener('wheel',(e)=>{
  if(nav.scrollWidth<=nav.clientWidth+2)return;
  if(!e.shiftKey&&Math.abs(e.deltaY)>Math.abs(e.deltaX)){
   const prev=nav.scrollLeft;
   nav.scrollLeft+=e.deltaY;
   if(nav.scrollLeft!==prev){
    e.preventDefault();
    update();
   }
  }
 },{passive:false});
 window.addEventListener('resize',update,{passive:true});
 if(typeof window.ResizeObserver==='function'){
  try{
   const ro=new window.ResizeObserver(update);
   ro.observe(nav);
   ro.observe(shell);
  }catch(_){}
 }
 if(typeof window.MutationObserver==='function'){
  try{
   const mo=new window.MutationObserver(()=>requestAnimationFrame(update));
   mo.observe(nav,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['hidden','class','style']});
  }catch(_){}
 }
 if(document.fonts&&document.fonts.ready&&typeof document.fonts.ready.then==='function'){
  document.fonts.ready.then(()=>requestAnimationFrame(update)).catch(()=>{});
 }
 syncP4NavScrollControls=()=>requestAnimationFrame(update);
 requestAnimationFrame(update);
})();
async function syncCtvProfileCloud(){
 if(!fbUserState.logged||!fbUserState.email)return;
 try{
  const tok=await fbUserState.getToken();
  if(tok)await fsClient.saveCtvProfile(fbUserState.uid||fbUserState.email,ctvStore.getState(),tok);
 }catch(_){}
}
function openSupportFlow(opts={}){
 openSupportModal({
  initialType:opts.typeId||'add_price',
  showExtra:Boolean(opts.showExtra),
  hotel:opts.hotel||null,
  quoteSummary:opts.quoteSummary||'',
  user:fbUserState,
  assignedSalesEmail:getAssignedSalesEmailForPortal(),
  activeSalesList:getActiveSalesListForPortal(),
  onCheckRoomBridge:h=>openContactModal(h),
  onSubmit:async payload=>{
   ctvStore.addSupportRequest(payload);
   try{
    const tok=fbUserState.logged?await fbUserState.getToken():null;
    await fsClient.createSupportRequest(payload,tok);
   }catch(_){}
   syncCtvProfileCloud();
   return payload;
  }
 });
}
let favToastTimer=null;
function showFavoriteToast(hotel,liked){
 const prev=document.getElementById('tt-fav-toast');
 if(prev)prev.remove();
 if(favToastTimer){clearTimeout(favToastTimer);favToastTimer=null;}
 const name=String(hotel?.hotelName||'khách sạn').trim();
 const box=node('div',undefined,'tt-fav-toast');
 box.id='tt-fav-toast';
 box.setAttribute('role','status');
 box.setAttribute('aria-live','polite');
 const msg=liked
  ? `Đã thêm ${name} vào Bộ sưu tập của bạn. Times sẽ báo ngay khi KS có giá mới, ưu đãi mới hoặc thay đổi quỹ phòng nhé!`
  : `Đã bỏ lưu ${name} khỏi Bộ sưu tập và ngừng nhận cập nhật về khách sạn này.`;
 box.append(node('p',msg));
 const acts=node('div',undefined,'tt-fav-toast-acts');
 if(liked){
  acts.append(button('Xem bộ sưu tập',()=>{box.remove();openCtvHub('favorites');},'tt-fav-toast-btn'));
 }
 acts.append(button('Đóng',()=>box.remove(),'tt-fav-toast-close'));
 box.append(acts);
 document.body.append(box);
 favToastTimer=setTimeout(()=>{try{box.remove();}catch(_){}},liked?7500:3500);
}
async function openCtvHub(initialTab='orders'){
 const sec=$('tt-ctv-hub'), body=$('tt-ctv-hub-body');
 if(!sec||!body)return;
 closeAdminFloatingModals();
 for(const id of ['tt-benchmark-hub','p4-filters','p4-quote','p4-detail']){const s=$(id);if(s)s.hidden=true;}
 for(const a of $('p4nav').querySelectorAll('a'))a.classList.remove('active');
 syncHubNavPills(null);
 if($('tt-ctv-hub-open'))$('tt-ctv-hub-open').classList.add('active');
 syncCtvHeaderActive(initialTab==='orders'||initialTab==='requests'?'orders':'workspace');
 sec.hidden=false;
 syncStickyBackbar({visible:true,title:'Góc làm việc của CTV'});
 let remoteRequests=[], bookings=[], loyaltyDetail=null;
 if(fbUserState.logged){
  try{
   const tok=await fbUserState.getToken();
   if(tok){
    const pilotActive=(()=>{
     if(isPilotCtvPersonaActive())return true;
     try{
      const g=String(globalThis.__TT_ACTIVE_OPS_DATA_ENV__||'').trim().toLowerCase();
      const s=String(sessionStorage.getItem('tt_ops_pilot_env')||'').trim().toLowerCase();
      return g==='pilot'||(!g&&s==='pilot');
     }catch(_){return false;}
    })();
    const [reqs, ords, loy, pilotReqs]=await Promise.all([
     fsClient.listSupportRequests(tok),
     fsClient.listPortalOrders(tok).catch(()=>[]),
     typeof fsClient.fetchLoyaltyCtvDetail==='function'?fsClient.fetchLoyaltyCtvDetail(tok).catch(()=>null):Promise.resolve(null),
     pilotActive
      ?(async()=>{
       try{
        const { OpsClient } = await import('../src/utils/OpsClient.js');
        const opsCli=new OpsClient({getToken:async()=>tok});
        const res=await opsCli.listMyPilotRequests();
        return Array.isArray(res?.requests)?res.requests:[];
       }catch(_){
        return typeof fsClient.listMyPilotRequests==='function'?fsClient.listMyPilotRequests(tok).catch(()=>[]):[];
       }
      })()
      :Promise.resolve([])
    ]);
    const myEmail=String(fbUserState.email||'').toLowerCase();
    const myUid=String(fbUserState.uid||'').trim();
    const mappedPilotReqs=(Array.isArray(pilotReqs)?pilotReqs:[]).map(pr=>({
     id:pr.requestId||pr.id||pr.orderId||'',
     requestId:pr.requestId||pr.id||'',
     idempotencyKey:pr.idempotencyKey||pr.requestId||pr.id||pr.orderId||'',
     shortCode:pr.shortCode||'',
     requestCode:pr.shortCode||pr.requestCode||pr.orderCode||pr.requestId||'',
     legacyRequestId:pr.legacyRequestId||pr.requestId||'',
     linkedOrderCode:pr.linkedOrderCode||pr.linkedOpsOrderCode||'',
     linkedOpsOrderCode:pr.linkedOpsOrderCode||pr.linkedOrderCode||'',
     requestType:pr.requestType||pr.requestKind||'',
     typeLabel:pr.requestKind==='CONFIRM_BOOKING'?'Đặt dịch vụ mẫu (TEST Pilot)':'Yêu cầu mẫu (TEST Pilot)',
     hotelName:pr.hotelName||pr.serviceName||'[TEST] Khách sạn mẫu Pilot',
     subtitle:pr.subtitle||pr.stayDates||'',
     stayDates:pr.stayDates||'',
     checkIn:pr.checkIn||'',
     checkOut:pr.checkOut||'',
     rooms:pr.rooms||pr.roomsCount||0,
     nights:pr.nights||0,
     items:Array.isArray(pr.items)?pr.items:[],
     estimatedTotal:Number(pr.estimatedTotal||pr.totalReceivable||pr.totalVnd||0)||0,
     content:pr.summary||pr.notes||'[TEST · CTV Pilot] Yêu cầu mẫu trên Pilot.',
     summary:pr.summary||pr.notes||'',
     ownerLabel:pr.assignedSalesName||(pr.assignedSalesEmail||'Chờ phân công'),
     assignedSalesName:pr.assignedSalesName||'',
     assignedSalesEmail:pr.assignedSalesEmail||'',
     ctvEmail:pr.ctvEmail||myEmail,
     ctvUid:pr.ctvUid||myUid,
     status:pr.status||'Mới nhận',
     replyText:pr.inquiryReplyText||pr.replyText||'',
     publicReplies:Array.isArray(pr.publicReplies)?pr.publicReplies:[],
     customerConfirmed:Boolean(pr.customerConfirmed||pr.customerConfirmedAt),
     customerConfirmedAt:pr.customerConfirmedAt||'',
     sourceType:pr.sourceType||'CTV',
     sourceLabel:pr.sourceLabel||(String(pr.sourceType||'').toUpperCase()==='RETAIL'?'Khách lẻ':'CTV'),
     createdAt:pr.createdAt||pr.updatedAt||'',
     isPilotTest:true,
     dataEnv:'pilot'
    }));
    remoteRequests=[
     ...mappedPilotReqs,
     ...reqs.filter(r=>{
      const rEmail=String(r.senderEmail||r.ctvEmail||'').toLowerCase();
      const rUid=String(r.senderUid||r.ctvUid||'').trim();
      return (rEmail&&rEmail===myEmail)||(myUid&&rUid&&rUid===myUid);
     })
    ];
    const mappedPilotOrders=(Array.isArray(pilotReqs)?pilotReqs:[])
     .filter(pr=>pr&&(pr.linkedOpsOrderCode||pr.linkedOrderCode))
     .map(pr=>({
      orderId:pr.orderId||pr.requestId||pr.id,
      requestId:pr.requestId||pr.id||'',
      sourceRequestId:pr.requestId||pr.id||'',
      sourceRequestCode:pr.shortCode||pr.requestCode||'',
      shortCode:pr.shortCode||'',
      orderCode:pr.linkedOpsOrderCode||pr.linkedOrderCode,
      linkedOrderCode:pr.linkedOpsOrderCode||pr.linkedOrderCode,
      hotelName:pr.hotelName||pr.serviceName||'[TEST] Khách sạn mẫu Pilot',
      stayDates:pr.stayDates||'',
      checkIn:pr.checkIn||'',
      checkOut:pr.checkOut||'',
      rooms:pr.rooms||pr.roomsCount||0,
      nights:pr.nights||0,
      items:Array.isArray(pr.items)?pr.items:[],
      totalReceivable:Number(pr.totalReceivable||pr.estimatedTotal||pr.totalVnd||0)||0,
      status:pr.status||'Đã tạo đơn',
      assignedSalesName:pr.assignedSalesName||'',
      assignedSalesEmail:pr.assignedSalesEmail||'',
      ctvEmail:pr.ctvEmail||myEmail,
      ctvUid:pr.ctvUid||myUid,
      summary:pr.summary||pr.notes||'',
      publicReplies:Array.isArray(pr.publicReplies)?pr.publicReplies:[],
      customerConfirmed:Boolean(pr.customerConfirmed||pr.customerConfirmedAt),
      customerConfirmedAt:pr.customerConfirmedAt||'',
      sourceType:pr.sourceType||'CTV',
      sourceLabel:pr.sourceLabel||(String(pr.sourceType||'').toUpperCase()==='RETAIL'?'Khách lẻ':'CTV'),
      createdAt:pr.createdAt||'',
      isPilotTest:true,
      dataEnv:'pilot'
     }));
    const liveOrders=ords.filter(o=>String(o.ctvEmail||'').toLowerCase()===myEmail||(myUid&&String(o.ctvUid||'')===myUid));
    bookings=pilotActive?[...mappedPilotOrders,...liveOrders]:liveOrders;
    loyaltyDetail=loy;
   }
  }catch(_){}
 }
 renderCtvCorner(body,{
  store:ctvStore,
  hotels:list,
  incentives:siteContent.incentives||DEFAULT_INCENTIVES,
  bookings,
  remoteRequests,
  loyaltyDetail,
  user:fbUserState,
  assignedSalesEmail:getAssignedSalesEmailForPortal(),
  activeSalesList:getActiveSalesListForPortal(),
  initialTab,
  onTabChange:tab=>syncCtvHeaderActive(tab==='orders'?'orders':'workspace'),
  onOpenHotel:id=>{sec.hidden=true;go('hub',id);},
  onEditQuote:async q=>{
   const h=list.find(x=>x.id===q.hotelId);
   if(!h)return;
   let det=null;
   try{det=await source.detail(h.id);}catch(_){}
   openClientQuoteModal({
    hotel:h,detail:det,initial:q,
    hotels:Array.isArray(list)?list:[],
    loadDetail:id=>(typeof source?.detail==='function'?source.detail(id):null),
    mediaDoc:source?.mediaCache?.get?.(h.id)||null,
    loadMedia:()=>(typeof source?.media==='function'?source.media(h.id):null),
    authState:fbUserState,
    assignedSalesEmail:getAssignedSalesEmailForPortal(),
    activeSalesList:getActiveSalesListForPortal(),
    isInternalSalesCheckoutActor:()=>isInternalSalesCheckoutActor(),
    onSalesCheckoutToKlv:handleSalesCheckoutToKlv,
    onCopy:text=>copy(text),
    onSaveQuote:nq=>{ctvStore.addSavedQuote(nq);syncCtvProfileCloud();openCtvHub('quotes');},
    onAskSales:hh=>openContactModal(hh)
   });
  },
  onCopy:text=>copy(text),
  onOpenSupport:o=>openSupportFlow(o),
  onEnablePush:()=>{$('p5-push')?.click();},
  onSyncProfile:()=>{applyDesignHeader();syncCtvProfileCloud();}
 });
 window.scrollTo(0,0);
}
if($('tt-ctv-hub-open'))$('tt-ctv-hub-open').onclick=()=>openCtvHub('favorites');
if($('tt-ctv-hub-back'))$('tt-ctv-hub-back').onclick=()=>{if($('tt-ctv-hub'))$('tt-ctv-hub').hidden=true;go('hub');};
if($('tt-support-open'))$('tt-support-open').onclick=()=>openSupportFlow({typeId:'add_price'});
const openContactsHandler=()=>openContactModal(null);
if($('tt-contacts-open'))$('tt-contacts-open').onclick=openContactsHandler;
if($('tt-cs-dir-open'))$('tt-cs-dir-open').onclick=openContactsHandler;
if($('tt-contact-copy-msg'))$('tt-contact-copy-msg').onclick=()=>copy($('tt-contact-msg')?.value||'');
if($('tt-contact-search'))$('tt-contact-search').oninput=e=>renderContactList(e.target.value);
if($('tt-contact-send-system'))$('tt-contact-send-system').onclick=()=>{
 if($('tt-contact-modal')?.open)$('tt-contact-modal').close();
 if(currentContactTicketCtx){
  const st=getCurrentTicketFormState();
  if(st)showTicketRequest(buildTicketSystemDraft(st));
  return;
 }
 if(currentContactHotel)showRequest(currentContactHotel,jobFrom(),null,[]);
};
const handleUniversalBack=()=>{
 if(tryStepBackInApp())return;
 exitGuard.requestExitConfirm();
};
const handleUniversalHome=()=>{
 closeAdminFloatingModals();
 if($('tt-ctv-hub'))$('tt-ctv-hub').hidden=true;
 go('hub');
 benchmarkHub?.goHome?.();
};
if($('mast-home-btn'))$('mast-home-btn').onclick=handleUniversalHome;
if($('tt-sticky-back'))$('tt-sticky-back').onclick=handleUniversalBack;
if($('tt-sticky-home'))$('tt-sticky-home').onclick=handleUniversalHome;
$('p4-back').onclick=e=>{
 e.preventDefault();const back=history.state?.from;
 if(back&&back!=='hotel'&&['hub','stay','catalog','voucher'].includes(back))go(back,null,null,{replace:true});
 else go('hub',null,null,{replace:true});
};
for(const b of document.querySelectorAll('.tt-go-back'))b.onclick=handleUniversalBack;
for(const b of document.querySelectorAll('.tt-go-home'))b.onclick=handleUniversalHome;
$('p4-to-stay').onclick=()=>{const id=routeFrom().id;if(id)go('stay',id);};
function syncStayComboNavLabels(){
 if($('p4-to-stay'))$('p4-to-stay').textContent='Tra kỳ nghỉ/ Tính combo';
 for(const navEl of document.querySelectorAll('#p4nav [data-route="stay"], #tt-side-drawer [data-drawer-route="stay"]')){
  if(!navEl.querySelector('svg'))navEl.textContent='Tra kỳ nghỉ/ Tính combo';
 }
}
syncStayComboNavLabels();
syncStayRouteChromeCompact(false);
const triggerFullRefresh=()=>{
 try{navigator.serviceWorker?.getRegistration?.().then(r=>r?.update?.()).catch(()=>{});}catch(_){}
 refresh(true);
};
$('p4-refresh').onclick=triggerFullRefresh;
if($('mast-refresh-btn'))$('mast-refresh-btn').onclick=triggerFullRefresh;
$('p4-lock').onclick=()=>{
 const key=source?.key;
 source?.setCode(null);
 if(source&&typeof source.setVaultKey==='function')source.setVaultKey(null);
 try{if(key){localStorage.removeItem(key);sessionStorage.removeItem(key);}localStorage.removeItem('ctv_access_code');sessionStorage.removeItem('ctv_access_code');localStorage.removeItem('tt-ctv-admin-code');sessionStorage.removeItem('tt-ctv-admin-code');}catch{}
 list=[];data=null;quoteView=null;startToken++;renderSeq++;clearView();status('', '');show(null);$('access-form').hidden=false;document.dispatchEvent(new CustomEvent('times-access-changed',{detail:{unlocked:false}}));
};
function showAccountLockedBanner(message){
 const msg=String(message||'Tài khoản đã bị Quản trị khóa đăng nhập. Vui lòng liên hệ Quản trị viên.');
 status('error',msg);
 const gate=$('tt-auth-gate');
 if(gate){
  let banner=$('tt-account-locked-banner');
  if(!banner){
   banner=document.createElement('div');
   banner.id='tt-account-locked-banner';
   banner.className='tt-locked-banner';
   banner.setAttribute('role','alert');
   const statusEl=$('tt-gate-status');
   if(statusEl&&statusEl.parentNode)statusEl.parentNode.insertBefore(banner,statusEl);
   else gate.prepend(banner);
  }
  banner.textContent=msg;
  banner.hidden=false;
 }
 if($('tt-gate-status'))$('tt-gate-status').textContent=msg;
}
function handlePortalAccountLocked(detail={}){
 const msg=String(detail?.message||detail?.reason||'Tài khoản đã bị Quản trị khóa đăng nhập. Vui lòng liên hệ Quản trị viên.');
 try{window.CATALOG=null;}catch(_){}
 try{window.__ttPortalCatalogHotels=[];}catch(_){}
 const opsRoot=$('tt-ops-root');
 if(opsRoot){
  opsRoot.hidden=true;
  try{opsRoot.replaceChildren();}catch(_){}
 }
 if($('tt-klv-denied-screen'))$('tt-klv-denied-screen').hidden=true;
 clearKlvPendingTarget();
 try{localStorage.removeItem(PWA_DRAFT_STORE_KEY);}catch(_){}
 const b=getPwaDraftBridgeSync();
 if(b&&typeof b.clearAllPwaDraftsOnLogout==='function'){try{b.clearAllPwaDraftsOnLogout();}catch(_){}}
 closeAdminFloatingModals();
 closeSideDrawer();
 if($('tt-ctv-hub'))$('tt-ctv-hub').hidden=true;
 fbUserState={logged:false,isSuperAdmin:false,isAdmin:false,isStaff:false,staffRole:'ctv',permissions:{},email:'',getToken:async()=>null};
 ctvStore.setScope(null);
 ctvLoyaltyState={summary:null,recentNotifications:[],unreadCount:0};
 opsNotiState={items:[],unreadCount:0};
 renderCtvHeaderBar();
 purgeUnapprovedVaultState('account_locked');
 syncAdminNavButtons();
 showAccountLockedBanner(msg);
}
window.addEventListener('times-account-locked',ev=>{
 handlePortalAccountLocked(ev?.detail||{});
});
document.addEventListener('times-request-logout-code',()=>{
 const key=source?.key;
 source?.setCode(null);
 if(source&&typeof source.setVaultKey==='function')source.setVaultKey(null);
 try{if(key){localStorage.removeItem(key);sessionStorage.removeItem(key);}localStorage.removeItem('ctv_access_code');sessionStorage.removeItem('ctv_access_code');}catch{}
 list=[];data=null;quoteView=null;startToken++;renderSeq++;clearView();status('','');show(null);
});
function closeSensitive(){for(const id of ['p4-raw','p4-manual','p4-request'])if($(id).open)$(id).close();$('p4-clipboard').value='';$('p4-request-text').value='';$('p4-raw-body').replaceChildren();}
function clearView(){
 while(detachImages.length)detachImages.pop()();
 for(const id of ['p4-results','p4-programs','p4-quotes','p4-place','p4-updated'])$(id).replaceChildren();
 closeSensitive();
}
function expire(){
 const key=source?.key;
 source?.setCode(null);try{if(key){localStorage.removeItem(key);sessionStorage.removeItem(key);}localStorage.removeItem('ctv_access_code');sessionStorage.removeItem('ctv_access_code');}catch{}list=[];data=null;quoteView=null;renderSeq++;clearView();show(null);$('access-form').hidden=false;
 status('error','Mã truy cập không còn hiệu lực. Vui lòng nhập mã hợp lệ.');
 document.dispatchEvent(new CustomEvent('times-access-changed',{detail:{unlocked:false,reason:'expired'}}));
}
async function submitAccessCode(raw,remember=false){
 if(!/^[A-Za-z0-9_-]{24,160}$/.test(raw)){status('error','Mã truy cập không đúng định dạng.');return false;}
 if(busy)return false;
 if(mode!=='live'){
  try{localStorage.removeItem('ctv_access_code');sessionStorage.setItem('ctv_access_code',raw);}catch{}
  document.dispatchEvent(new CustomEvent('times-access-changed',{detail:{unlocked:true,mode:'demo'}}));
  return true;
 }
 setLoading(true,'Đang xác thực mã truy cập và tải danh mục khách sạn…');
 try{
  try{if(source?.key){localStorage.removeItem(source.key);sessionStorage.removeItem(source.key);}localStorage.removeItem('ctv_access_code');}catch{}
  // v4.10: Session-scoped login — đóng hẳn tab/app sẽ tự đăng xuất về màn hình đăng nhập
  source.storage=sessionStorage;
  source.setCode(raw);
  pendingCodeUnlock=true;
  await refresh(true,{auth:true});
  const ok=Boolean(!stale&&list.length);
  if(!ok)pendingCodeUnlock=false;
  return ok;
 }finally{setLoading(false);}
}
document.addEventListener('times-access-code',async e=>{
 const ok=await submitAccessCode(String(e.detail?.code||'').trim(),Boolean(e.detail?.remember));
 e.detail?.done?.(ok);
});
$('access-form').onsubmit=async e=>{
 e.preventDefault();
 const raw=$('access-code').value.trim();$('access-code').value='';
 const remember=$('access-code-remember')?.checked!==false;
 await submitAccessCode(raw,remember);
};
function openDesignStudio(initialTab='landtours', extraOpts={}){
 if(!isEffectiveAdminSession())return;
 if(initialTab==='banners'){openVisualEditor({preserveCurrentView:true});return;}
 const ds=$('tt-design-studio');if(!ds)return;
 if(initialTab==='admins'&&!fbUserState.isSuperAdmin)return;
 if(initialTab==='mail'&&!canAccessAiMail())return;
 if(initialTab==='landtours'&&!canWriteContent())return;
 if(initialTab==='ctv_orders'&&!canCtvOrders())return;
 if(initialTab==='deals'&&!canDeals())return;
 if(initialTab==='incentives'&&!canIncentives())return;
 if(initialTab==='loyalty'&&!canLoyaltyAdmin())return;
 if(initialTab==='tickets'&&!(canWriteContent()||canAccessDesign()||Boolean(fbUserState.isAdmin&&fbUserState.permissions?.inventory_flights)))return;
 if(!['admins','mail','landtours','tickets','ctv_orders','deals','incentives','loyalty'].includes(initialTab)&&!canAccessDesign())return;
 closeSideDrawer();
 if($('p5-workspace'))$('p5-workspace').hidden=true;
 clearAdminNavActive();
 if($('tt-landtour-write-open'))$('tt-landtour-write-open').classList.toggle('active',initialTab==='landtours');
 if($('tt-ctv-approve-open'))$('tt-ctv-approve-open').classList.toggle('active',initialTab==='ctv_orders');
 if($('tt-deals-open'))$('tt-deals-open').classList.toggle('active',initialTab==='deals');
 if($('tt-incentives-open'))$('tt-incentives-open').classList.toggle('active',initialTab==='incentives');
 if($('tt-loyalty-admin-open'))$('tt-loyalty-admin-open').classList.toggle('active',initialTab==='loyalty');
 if($('tt-hotel-media-r2-open'))$('tt-hotel-media-r2-open').classList.toggle('active',initialTab==='hotels');
 if($('tt-ai-connect-open'))$('tt-ai-connect-open').classList.toggle('active',initialTab==='mail');
 if($('tt-admins-open'))$('tt-admins-open').classList.toggle('active',initialTab==='admins');
 const headings={
  admins:'Phân quyền Nhân sự',
  mail:'Kết nối AI & Email',
  landtours:'Viết bài Landtour & Tour trọn gói',
  tickets:'Quản lý Vé vui chơi & Cáp treo',
  ctv_orders:extraOpts.initialSubTab==='ctv_requests'?'Yêu cầu CTV':'CTV & Đơn hàng',
  deals:'Khuyến mãi & Stop Sales',
  incentives:'Thưởng CTV & Mốc đêm',
  loyalty:'Điểm thưởng, Sales & CTVAdmin',
  hotels:'Ảnh & Video Khách sạn',
  supply:'Quỹ phòng sẵn'
 };
 if($('tt-design-heading'))$('tt-design-heading').textContent=headings[initialTab]||'Quản trị & Vận hành';
 ds.classList.add('tt-floating-ws-modal');
 ds.classList.toggle('tt-ctv-orders-fullpage',initialTab==='ctv_orders');
 ds.hidden=false;
 syncAdminBackdropAndFab();
 renderDesignStudio($('tt-design-body'),{
  initialTab,
  initialSubTab:extraOpts.initialSubTab||'',
  singleTabMode:extraOpts.singleTabMode!==false,
  editTourId:extraOpts.editTourId||null,
  hotels:list,
  siteContent,
  firestore:fsClient,
  opsClient:cachedPortalOpsClient,
  getOpsClient:getPortalOpsClient,
  webhookUrl:source?.url||'',
  isSuperAdmin:Boolean(fbUserState.isSuperAdmin),
  staffRole:fbUserState.staffRole||'ctv',
  permissions:fbUserState.permissions||{},
  adminEmail:fbUserState.email||'',
  onCopy:text=>copy(text),
  onOpenVisualEditor:()=>{closeAdminFloatingModals();openVisualEditor({preserveCurrentView:true});},
  onOpenAiPhotoHelper:({hotel,currentCount,currentPhotos,existingAlbumUrl})=>openAiPhotoHelperForHotel(hotel,currentCount,existingAlbumUrl,currentPhotos),
  getAdminToken:fbUserState.getToken,
  onUpdated:next=>{
   siteContent=next;
   applyDesignHeader();
   if(benchmarkHub)benchmarkHub.setData({hotels:list,siteContent});
  }
 });
}

function openAiPhotoHelperForHotel(hotel, currentCount = 0, existingAlbumUrl = '', currentPhotos = []){
 if(!canManagePhotos()||!hotel)return;
 const normalizedCurrent=Array.isArray(currentPhotos)?currentPhotos.filter(Boolean):[];
 openAiPhotoModal({
  hotel,
  currentCount,
  currentPhotos:normalizedCurrent,
  existingAlbumUrl,
  onCopy:text=>copy(text),
  onSavePhotos:async({hotel:h,driveUrl,photoUrls})=>{
   const tok=await fbUserState.getToken();
   if(!tok)throw Error('Vui lòng đăng nhập lại bằng tài khoản quản trị hoặc nhân viên.');
   let savedParts=[];
   if(Array.isArray(photoUrls)&&photoUrls.length){
    siteContent.design ||= {heroEnabled:true,heroEffect:'slide',heroAutoplayMs:5000,heroSlides:[],hotelMedia:{}};
    siteContent.design.hotelMedia ||= {};
    const prevHm=siteContent.design.hotelMedia[h.id]||{thumbnail:'',gallery:[],orderedUrls:[],videoUrl:'',bestSeller:false,isNew:false,stopNote:''};
    const proposedUrls=dedupePhotoUrls(photoUrls.map(u=>normalizeMediaUrl(u)||u).filter(Boolean));
    const prevOrdered=Array.isArray(prevHm.orderedUrls)?prevHm.orderedUrls:[];
    const prevGallery=Array.isArray(prevHm.gallery)?prevHm.gallery:[];
    const currentPhotoUrls=normalizedCurrent.map(x=>typeof x==='string'?x:(x?.url||x?.thumb||'')).map(u=>normalizeMediaUrl(u)||u).filter(Boolean);
    const nextOrdered=dedupePhotoUrls([...proposedUrls,...prevOrdered,...currentPhotoUrls,...prevGallery]);
    const nextGallery=dedupePhotoUrls([...proposedUrls,...prevGallery]);
    const nextThumb=nextOrdered[0]||prevHm.thumbnail||nextGallery[0]||'';
    const prevPhotoMeta=(prevHm.photoMeta&&typeof prevHm.photoMeta==='object')?{...prevHm.photoMeta}:{};
    const prevCoverUrl=prevOrdered[0]||prevHm.thumbnail||'';
    const coverChanged=Boolean(prevCoverUrl&&nextThumb&&prevCoverUrl!==nextThumb);
    if(coverChanged&&(prevHm.coverFit||prevHm.coverPosition)){
     const existingPrevMeta=prevPhotoMeta[prevCoverUrl]||{};
     if(!existingPrevMeta.fit&&!existingPrevMeta.position){
      prevPhotoMeta[prevCoverUrl]={
       ...existingPrevMeta,
       fit:prevHm.coverFit||'cover',
       position:prevHm.coverPosition||'50% 50%'
      };
     }
    }
    const nextCoverMeta=prevPhotoMeta[nextThumb]||{};
    const entryPatch={
     orderedUrls:nextOrdered,
     gallery:nextGallery,
     thumbnail:nextThumb,
     coverFit:nextCoverMeta.fit||'cover',
     coverPosition:nextCoverMeta.position||'50% 50%',
     photoMeta:prevPhotoMeta,
     photoOrderUpdatedAt:new Date().toISOString()
    };
    try{
     let res=null;
     if(typeof fsClient.saveHotelMediaOrder==='function'){
      try{
       res=await fsClient.saveHotelMediaOrder(h.id,entryPatch,tok);
      }catch(edgeErr){
       if(edgeErr?.status===404){
        res=await fsClient.patchHotelMediaEntry(h.id,entryPatch,tok);
       }else{
        throw edgeErr;
       }
      }
     }else{
      res=await fsClient.patchHotelMediaEntry(h.id,entryPatch,tok);
     }
     if(res?.design)siteContent={...siteContent,design:res.design};
     const mergedEntry={
      ...prevHm,
      ...(res?.entry||entryPatch),
      ...(res?.mediaRev?{mediaRev:String(res.mediaRev)}:{})
     };
     siteContent.design.hotelMedia[h.id]=mergedEntry;
     if(source?.mediaCache)source.mediaCache.delete(h.id);
    }catch(err){
     if(err?.status===403)throw Object.assign(Error('Tài khoản Sales chỉ được đề xuất ảnh; vui lòng liên hệ Phòng Sản phẩm hoặc Quản trị viên để lưu ảnh lên Web.'),{status:403});
     throw err;
    }
    const listHit=list.find(x=>x.id===h.id);
    if(listHit&&nextThumb)listHit.thumbnail=nextThumb;
    savedParts.push(`${proposedUrls.length} ảnh trực tiếp lên Web (ưu tiên #1–#5)`);
   }
   if(driveUrl){
    const vk=source?.vaultKey;
    if(vk){
     try{
      const existing=await source.detail(h.id);
      if(existing){
       existing.albumUrl=driveUrl;
       await fsClient.saveHotelDirect(vk,existing,tok);
       if(source.cache)source.cache.set(h.id,existing);
      }
     }catch(_){}
    }
    if(source?.url){
     const res=await fsClient.syncBackToSheet(source.url,{
      action:'webSyncBackHotel',
      idToken:tok,
      hotelId:h.id,
      hotelName:h.hotelName,
      albumUrl:driveUrl,
      changes:[]
     });
     savedParts.push(res?.ok?'link Album Drive đã ghi về Sheet 3 & đang trích xuất ảnh':'link Album Drive đã lưu Web');
    }else{
     savedParts.push('link Album Drive đã lưu Web');
    }
   }
   benchmarkHub?.clearCache();
   benchmarkHub?.setData({hotels:list,siteContent});
   try{await refresh({force:true});}catch(_){}
   return {ok:true,message:'Đã lưu thành công: '+savedParts.join(' · ')};
  }
 });
}

async function openHotelEditDialog(hotelInput){
 if(!canEditHotel())return;
 const dlg=$('tt-hotel-edit-dialog'), body=$('tt-hotel-edit-body');
 if(!dlg||!body)return;
 body.replaceChildren(node('p','Đang tải dữ liệu khách sạn…','p4note'));
 if(!dlg.open)dlg.showModal();
 let full=hotelInput;
 if(!Array.isArray(full?.programs)||!full.programs.length){
  try{full=await source.detail(hotelInput.id);}catch(_){}
 }
 if(!full){body.replaceChildren(node('p','Chưa đọc được chi tiết khách sạn.','p4note'));return;}
 const draft=structuredClone(full);
 body.replaceChildren();
 const stat=node('p','','p4note');stat.setAttribute('role','status');
 body.append(node('h3',draft.hotelName+(draft.province?' · '+draft.province:'')),stat);

 const changes=[];
 const metaGrid=node('div',undefined,'p4grid');
 const metaFields=[
  ['bookingPeriod','Thời gian đặt phòng','Ví dụ: Nay – 31/12/2026'],
  ['stayPeriod','Thời gian lưu trú','Ví dụ: 01/08/2026 – 31/12/2026'],
  ['sheetUpdatedDate','Ngày cập nhật','Ví dụ: 14/12/2026'],
  ['picName','Người phụ trách','Ví dụ: Ms. Hoa'],
  ['targetAudience','Đối tượng áp dụng','Ví dụ: Khách lẻ (FIT), Nội địa & Quốc tế']
 ];
 const metaInputs={};
 for(const [key,lbl,ph] of metaFields){
  const l=node('label',lbl);
  const inp=node('input');inp.value=String(draft[key]||'');inp.placeholder=ph;
  inp.oninput=()=>{draft[key]=inp.value.trim();};
  metaInputs[key]=inp;
  l.append(inp);
  metaGrid.append(l);
 }
 body.append(metaGrid);
 const progs=(draft.programs||[]).filter(p=>p&&Array.isArray(p.prices)&&p.prices.length);
 if(!progs.length){
  body.append(node('p','Khách sạn này chưa có bảng giá số tự động. Chị vẫn có thể bổ sung ghi chú lưu trú bên dưới.','p4note'));
 }else{
  for(const p of progs.slice(0,3)){
   body.append(node('strong',cleanUi(p.title||'Chương trình')));
   const w=node('div',undefined,'p4scroll');
   const tbl=node('table',undefined,'p4table');
   const th=node('thead'),hr=node('tr');
   for(const c of ['Hạng phòng','Kỳ giá','Giá hiện tại (VNĐ)','Giá mới (VNĐ)']){const x=node('th',c);hr.append(x);}
   th.append(hr);tbl.append(th);
   const tb=node('tbody');
   for(const tblObj of (p.prices||[])){
    for(const row of (tblObj.rows||[])){
     for(const r of (row.rates||[])){
      if(!Number.isSafeInteger(r.amount))continue;
      const tr=node('tr');
      const oldAmt=r.amount;
      const inp=node('input');inp.type='number';inp.min='0';inp.step='1000';inp.value=String(oldAmt);inp.style.minWidth='120px';
      inp.oninput=()=>{
       const nv=Math.max(0,Math.round(Number(inp.value||0)));
       r.amount=nv;
       const key=p.title+'|'+row.room+'|'+colHeaderLabel(r);
       const ex=changes.find(x=>x._key===key);
       if(ex){ex.newAmount=nv;}
       else if(nv!==oldAmt){changes.push({_key:key,room:row.room,colLabel:colHeaderLabel(r),oldAmount:oldAmt,newAmount:nv});}
      };
      const tdIn=node('td');tdIn.append(inp);
      tr.append(node('th',cleanUi(row.room)),node('td',cleanUi(r.colLabel||periodLabel(r))),node('td',formatPrice(oldAmt)),tdIn);
      tb.append(tr);
     }
    }
   }
   tbl.append(tb);w.append(tbl);body.append(w);
  }
 }
 const lNote=node('label','Ghi chú bổ sung (hiển thị ngay trên web và ghi ngược về Sheet)');
 const iNote=node('textarea');iNote.rows=2;iNote.placeholder='Ví dụ: Cập nhật phụ thu cuối tuần hoặc ưu đãi mới…';
 lNote.append(iNote);
 body.append(lNote);

 const saveBtn=button('Lưu & Ánh xạ ngược về Sheet',async()=>{
  saveBtn.disabled=true;
  stat.textContent='Đang lưu lên web và ánh xạ ngược về Google Sheet…';
  try{
   const tok=await fbUserState.getToken();
   if(!tok)throw Error('Vui lòng đăng nhập lại tài khoản được cấp quyền.');
   const noteTxt=iNote.value.trim();
   if(noteTxt){
    if(draft.programs?.[0]){
     draft.programs[0].notes=Array.isArray(draft.programs[0].notes)?draft.programs[0].notes:[];
     draft.programs[0].notes.push({text:noteTxt});
    }else{
     draft.stayInfo=Array.isArray(draft.stayInfo)?draft.stayInfo:[];
     draft.stayInfo.push(noteTxt);
    }
   }
   const vk=source?.vaultKey;
   if(vk){
    await fsClient.saveHotelDirect(vk,draft,tok);
    if(source.cache)source.cache.set(draft.id,draft);
    if(data?.id===draft.id){data=draft;showDetail(draft);}
    benchmarkHub?.clearCache();
    benchmarkHub?.redraw();
   }
   let sheetNote='';
   if(source?.url){
    const metaEdits={};
    for(const [k,inp] of Object.entries(metaInputs)){
     const v=inp.value.trim();
     if(v&&v!==String(full[k]||''))metaEdits[k]=v;
    }
    const submitSyncBack=async(forceOverwrite=false)=>fsClient.syncBackToSheet(source.url,{
     action:'webSyncBackHotel',
     idToken:tok,
     hotelId:draft.id,
     hotelName:draft.hotelName,
     tabName:draft.tabName||draft.hotelName,
     baseContentHash:String(full?.contentHash||''),
     forceOverwrite,
     priceEdits:changes.map(({room,oldAmount,newAmount})=>({room,oldAmount,newAmount})),
     metaEdits,
     appendNote:noteTxt
    });
    let res=await submitSyncBack(false);
    if(res&&res.conflict){
     const overwrite=window.confirm('Dữ liệu khách sạn này vừa được cập nhật trên Google Sheet gần đây (HTTP 409).\n\nBấm OK để GHI ĐÈ CƯỠNG BỨC bằng bản trên Web, hoặc bấm Hủy để tải lại bản mới nhất từ Sheet.');
     if(overwrite){
      res=await submitSyncBack(true);
     }else{
      stat.textContent='Đã hủy ghi đè do có bản mới trên Google Sheet. Đang tải lại bản mới nhất…';
      if(source?.cache)source.cache.delete(draft.id);
      benchmarkHub?.clearCache();
      benchmarkHub?.redraw();
      return;
     }
    }
    const uc=res?.result?.updatedCells??res?.updatedCells??0;
    const um=res?.result?.metaUpdated??res?.metaUpdated??0;
    const skippedF=Array.isArray(res?.result?.skippedFormulaCells)?res.result.skippedFormulaCells:[];
    const fNote=skippedF.length?(' (Đã giữ nguyên '+skippedF.length+' ô công thức: '+skippedF.join(', ')+')'):'';
    sheetNote=res?.ok?' Đã ánh xạ ngược về Google Sheet ('+uc+' ô giá, '+um+' dòng thông tin).'+fNote:' (Đã cập nhật trực tuyến lên web; kiểm tra kết nối Web App Sheet Gốc.)';
   }
   stat.textContent='Đã lưu thành công.'+sheetNote;
  }catch(err){
   stat.textContent='Chưa lưu được: '+(err?.status===403?'Tài khoản chưa có quyền sửa giá (edit_hotel_sync).':(err?.message||'Lỗi kết nối.'));
  }finally{saveBtn.disabled=false;}
 },'action p4primary');
 body.append(node('div',undefined,'p4controls'));
 body.lastChild.append(saveBtn);
}
function applyMode(which,endpoint){
 mode=which;$('site-mode').textContent=which==='demo'?'Bản minh họa':'Bảng giá CTV';
 $('demo-banner').hidden=which!=='demo';
 source=which==='demo'?new DemoSource():new PortalSource({endpoint,storage:readSession(endpoint),firestore:fsClient});
 list=[];data=null;quoteView=null;stale=false;lastCheck=null;catalogLoadedOnce=false;
 loadSiteContentNow();
 if(mode==='live'&&!source.code&&!source.vaultKey){
  if(fbUserState.logged&&!isUnapprovedAccountState(fbUserState)&&canUnlockCtvVault(fbUserState)){unlockViaFirebaseUser();return;}
  $('access-form').hidden=false;show(null);status('','');return;
 }
 $('access-form').hidden=true;
 if(mode==='live'&&typeof source.hydrateFromCache==='function'&&source.hydrateFromCache()){
  list=source.items;
  applyDesignHeader();
  status('ok','');
  document.dispatchEvent(new CustomEvent('times-access-changed',{detail:{unlocked:true,mode:'live'}}));
  renderRoute();
  refresh(false,{auth:true});
  return;
 }
 if(mode==='live')setLoading(true,'Đang tải bảng giá khách sạn…');
 refresh(true,{auth:mode==='live'}).finally(()=>setLoading(false));
}
function isUnapprovedAccountState(st){
 if(!st||typeof st!=='object')return false;
 if(st.isSuperAdmin||st.isAdmin||st.isStaff)return false;
 if(st.pendingVerify===true||st.ctvApproved===false||st.ctvAccess===false)return true;
 const rawStatus=String(st.approvalStatus||st.accountDoc?.approvalStatus||'').trim().toUpperCase();
 if(rawStatus==='PENDING_APPROVAL'||rawStatus==='REJECTED')return true;
 if(st.logged&&!canUnlockCtvVault(st))return true;
 return false;
}
function purgeUnapprovedVaultState(reason='pending_approval'){
 const key=source?.key;
 source?.setCode?.(null);
 if(source&&typeof source.setVaultKey==='function')source.setVaultKey(null);
 if(source?.cache&&typeof source.cache.clear==='function')source.cache.clear();
 try{
  if(key){localStorage.removeItem(key);sessionStorage.removeItem(key);}
  for(const k of ['ctv_access_code','tt_p4_access_code','tt-ctv-admin-code','tt_vault_key','vaultKey']){
   localStorage.removeItem(k);
   sessionStorage.removeItem(k);
  }
 }catch(_){}
 list=[];data=null;quoteView=null;startToken++;renderSeq++;
 clearView();status('','');show(null);
 document.body.classList.add('auth-locked');
 if($('tt-auth-gate'))$('tt-auth-gate').hidden=false;
 document.dispatchEvent(new CustomEvent('times-access-changed',{detail:{unlocked:false,reason}}));
}
async function unlockViaFirebaseUser(){
 if(!source||mode!=='live'||!fbUserState.logged)return false;
 if(isUnapprovedAccountState(fbUserState)||!canUnlockCtvVault(fbUserState)){
  purgeUnapprovedVaultState();
  return false;
 }
 if(source.vaultKey)return true;
 try{
  const tok=await fbUserState.getToken();
  if(!tok)return false;
  if(!fbUserState.isSuperAdmin&&!fbUserState.isAdmin&&!fbUserState.isStaff&&fbUserState.uid&&!fbUserState.approvalStatus){
   const acct=await fsClient.getCtvAccount(fbUserState.uid,tok).catch(()=>null);
   if(acct){
    fbUserState={...fbUserState,accountDoc:acct,approvalStatus:acct.approvalStatus||''};
    if(isUnapprovedAccountState(fbUserState)||!canUnlockCtvVault(fbUserState)){
     purgeUnapprovedVaultState();
     return false;
    }
   }
  }
  const [meta]=await Promise.all([fsClient.getVaultKeyForUser(tok),loadSiteContentNow()]);
  if(isUnapprovedAccountState(fbUserState)||!canUnlockCtvVault(fbUserState)){
   purgeUnapprovedVaultState();
   return false;
  }
  if(meta?.vaultKey){
   source.setVaultKey(meta.vaultKey);
   $('access-form').hidden=true;
   await refresh(true,{auth:true});
   return true;
  }
 }catch(_){}
 return false;
}
document.addEventListener('times-edge-vault-unlocked',async e=>{
 if(isUnapprovedAccountState(e.detail)||isUnapprovedAccountState(fbUserState)){
  purgeUnapprovedVaultState();
  return;
 }
 const vk=String(e.detail?.vaultKey||'').trim();
 if(typeof e.detail?.getToken==='function'){
  fbUserState={...fbUserState,logged:true,getToken:e.detail.getToken};
 }
 const isInteractiveCodeUnlock=e.detail?.source!=='edge_refresh';
 const didResetHome=isInteractiveCodeUnlock?resetToDefaultHomeAfterCodeUnlock():false;
 if(!source||mode!=='live')return;
 if(vk)source.setVaultKey(vk);
 $('access-form').hidden=true;
 await loadSiteContentNow();
 await refresh(true,{auth:true});
 if(didResetHome&&!readPendingDeepLink()&&!parseDeepLinkHash(location.hash)){
  benchmarkHub?.goHome?.();
  syncHubNavPills('hotels');
 }
});
document.addEventListener('times-firebase-user',async e=>{
 const incomingState=e.detail||{logged:false,isSuperAdmin:false,isAdmin:false,staffRole:'ctv',permissions:{},email:'',getToken:async()=>null};
 fbUserState={
  ...incomingState,
  assignedSalesEmail:String(incomingState.assignedSalesEmail||incomingState.ctvAccount?.assignedSalesEmail||incomingState.accountDoc?.assignedSalesEmail||incomingState.profile?.assignedSalesEmail||'').trim().toLowerCase(),
  activeSalesList:Array.isArray(incomingState.activeSalesList)&&incomingState.activeSalesList.length
   ? incomingState.activeSalesList
   : getActiveSalesListForPortal()
 };
 globalThis.__TT_PORTAL_UID_HINT__=String(fbUserState.uid||'anon');
 fsClient.roleplay=Boolean(fbUserState.isRoleplay||isRoleplaySessionActive());
 if(isKlvEntryMode()){
  runKlvEntryFlow(fbUserState);
  return;
 }
 if(isUnapprovedAccountState(fbUserState)){
  ctvStore.setScope(null);
  ctvLoyaltyState={summary:null,recentNotifications:[],unreadCount:0};
  opsNotiState={items:[],unreadCount:0};
  renderCtvHeaderBar();
  purgeUnapprovedVaultState(String(fbUserState.approvalStatus||'pending_approval').toLowerCase());
  syncAdminNavButtons();
  return;
 }
 ctvStore.setScope(fbUserState.logged?(fbUserState.uid||fbUserState.email):null);
 if(fbUserState.logged&&canUnlockCtvVault(fbUserState)){
  try{
   const tok=await fbUserState.getToken();
   if(tok){
    const remoteProf=await fsClient.fetchCtvProfile(fbUserState.uid||fbUserState.email,tok);
    if(remoteProf)ctvStore.hydrateRemote(remoteProf);
   }
  }catch(_){}
  loadSiteContentNow();
  refreshCtvLoyaltyHeader();
  if(canOpenOpsWorkspace())refreshOpsNotificationsForStaff();
  else opsNotiState={items:[],unreadCount:0};
  if(canCtvOrders())refreshSalesCtvRequestBadge();
  else{
   portalCtvReqCounts={actionableCount:0,unassignedCount:0,overdue30mCount:0,ycCount:0,ttCount:0,totalCount:0};
   syncSalesCtvReqMenuBadge();
  }
 }else{
  ctvLoyaltyState={summary:null,recentNotifications:[],unreadCount:0};
  opsNotiState={items:[],unreadCount:0};
  portalCtvReqCounts={actionableCount:0,unassignedCount:0,overdue30mCount:0,ycCount:0,ttCount:0,totalCount:0};
 }
 applyDesignHeader();
 renderCtvHeaderBar();
 syncAdminNavButtons();
 if(benchmarkHub)benchmarkHub.redraw();
 if(fbUserState.logged&&canUnlockCtvVault(fbUserState)&&mode==='live'&&source&&!source.code&&!source.vaultKey)unlockViaFirebaseUser();
 if(isPortalUnlocked()&&list.length>0)tryRestorePwaPortalSnapshot();
});
if($('tt-landtour-write-open'))$('tt-landtour-write-open').onclick=()=>openDesignStudio('landtours',{singleTabMode:true});
if($('tt-ctv-approve-open'))$('tt-ctv-approve-open').onclick=()=>{
 const isSalesOnly=Boolean(fbUserState.staffRole==='sales'&&!fbUserState.isSuperAdmin&&!fbUserState.permissions?.approve_ctv);
 openDesignStudio('ctv_orders',{singleTabMode:true,initialSubTab:isSalesOnly?'ctv_requests':'approve_ctv'});
};
if($('tt-deals-open'))$('tt-deals-open').onclick=()=>openDesignStudio('deals',{singleTabMode:true});
if($('tt-incentives-open'))$('tt-incentives-open').onclick=()=>openDesignStudio('incentives',{singleTabMode:true});
if($('tt-loyalty-admin-open'))$('tt-loyalty-admin-open').onclick=()=>openDesignStudio('loyalty',{singleTabMode:true});
if($('tt-hotel-media-r2-open'))$('tt-hotel-media-r2-open').onclick=()=>openDesignStudio('hotels',{singleTabMode:true});
if($('tt-design-open'))$('tt-design-open').onclick=()=>openVisualEditor({preserveCurrentView:true});
if($('tt-ai-connect-open'))$('tt-ai-connect-open').onclick=()=>openDesignStudio('mail',{singleTabMode:true});
if($('tt-admins-open'))$('tt-admins-open').onclick=()=>openDesignStudio('admins',{singleTabMode:true});
if($('tt-design-close'))$('tt-design-close').onclick=()=>closeAdminFloatingModals();
if($('tt-design-back'))$('tt-design-back').onclick=()=>closeAdminFloatingModals();
async function start(){
 try{
  const response=await fetch('./config.json',{cache:'no-store',credentials:'same-origin'});
  if(!response.ok)throw Error('CONFIG_UNAVAILABLE');
  const cfg=validConfig(await response.json());applyMode(cfg.mode,cfg.url);
 }catch{
  show(null);status('error','Chưa đọc được cấu hình kết nối. Dữ liệu thật không được lưu ngoại tuyến.');
  const retry=button('Thử lại cấu hình',()=>start());const demo=button('Mở dữ liệu minh họa',()=>applyMode('demo'));
  $('p4-message').append(' ',retry,' ',demo);
 }
}
async function refresh(manual=false,{auth=false,background=false,force=false}={}){
 let isManual=Boolean(manual), isForce=Boolean(force);
 if(manual&&typeof manual==='object'){
  isForce=Boolean(manual.force);
  isManual=Boolean(manual.manual??manual.force);
  auth=Boolean(manual.auth);
  background=Boolean(manual.background);
 }
 if(isManual||isForce){
  if(fsClient)fsClient._unifiedStampCache=null;
 }
 if(isForce){
  await loadSiteContentNow({force:true});
 }
 if(busy||!source||mode==='live'&&!source.code&&!source.vaultKey)return;
 busy=true;const token=++startToken, oldRev=source.rev, oldScroll=window.scrollY, open=rules();
 if(isManual)status('loading','Đang đọc dữ liệu…');
 try{
  const changed=isManual||isForce||!source.rev||await source.changed();
  if(token!==startToken)return;
  if(background&&!isManual&&!stale){
   // v4.10: Kiểm tra nền tuyệt đối KHÔNG tự xóa DOM / nhảy lên đầu trang khi người dùng đang xem hoặc vừa chuyển app/tab!
   if(changed){
    list=await source.catalog();
    if(token!==startToken)return;
    catalogLoadedOnce=true;
    window.__ttPortalCatalogHotels=Array.isArray(list)?list:[];
    if(Array.isArray(list)&&list.length)ctvStore.reconcileHotels(list);
    status('info','Có dữ liệu bảng giá mới — bấm Làm mới khi bạn muốn cập nhật trang đang xem.');
   }
   lastCheck=Date.now();
   return;
  }
  // Recover against the server even if the revision has not changed since a transient connection failure.
  if(changed||stale)list=await source.catalog();
  if(token!==startToken)return;
  catalogLoadedOnce=true;
  const current=routeFrom();
  if(current.view==='hotel'&&current.id&&list.some(x=>x.id===current.id)&&(changed||stale)){
    data=await source.detail(current.id,{fresh:mode==='live'});
  }
  if(token!==startToken)return;
  const rerender=changed||stale||isForce;
  const revChanged=oldRev!==null&&oldRev!==source.rev;
  if(revChanged){quoteView=null;benchmarkHub?.clearCache();}
  stale=false;lastCheck=Date.now();$('access-form').hidden=true;
  window.__ttPortalCatalogHotels=Array.isArray(list)?list:[];
  if(Array.isArray(list)&&list.length)ctvStore.reconcileHotels(list);
  applyDesignHeader();
  status('ok','');
  if(mode==='live'&&!liveAutoSync.getState().baseline){
   setTimeout(()=>{liveAutoSync.checkNow({reason:'init'});},1500);
  }
  if(mode==='live'&&(source?.code||source?.vaultKey))document.dispatchEvent(new CustomEvent('times-access-changed',{detail:{unlocked:true,mode:'live'}}));
  if(rerender)await renderRoute({restore:{scroll:oldScroll,details:open}});
  else if(readPendingDeepLink())tryConsumePendingDeepLink();
 }catch(e){
  if(token!==startToken)return;
  if(e.status===401){expire();return;}
  if(e.status===403&&(e.code==='ACCOUNT_LOGIN_LOCKED'||e.message==='ACCOUNT_LOGIN_LOCKED'||e.data?.error==='ACCOUNT_LOGIN_LOCKED')){
   handlePortalAccountLocked({message:e.data?.message||e.message});
   return;
  }
  if(e.status===403){list=[];data=null;quoteView=null;clearView();}
  stale=true;
  status('error',auth&&!list.length?'Không kết nối được để kiểm tra mã. Chị có thể thử lại.':
    'Lỗi kết nối. '+(list.length?'Đang giữ dữ liệu lần trước; đã khóa sao chép và lưu ảnh.':'Chưa có dữ liệu để hiển thị.'));
  if(!list.length){show(null);$('access-form').hidden=mode!=='live';}
  else if(!background)await renderRoute({restore:{scroll:oldScroll,details:open}});
 }finally{busy=false;}
}
// v6.10.3: Smart Live Auto-Sync (15s Cloudflare Edge stamp poll + instant tab-return check)
// Automatically refreshes open views in-place while preserving scroll & deferring whenever a modal/input is active.
let liveSyncForceDetailUntil=0;
let liveAutoSyncToastTimer=null;
function showLiveAutoSyncToast(msg){
 if(!msg||!document.body)return;
 let el=document.getElementById('tt-live-autosync-toast');
 if(!el){
  el=document.createElement('div');
  el.id='tt-live-autosync-toast';
  el.className='tt-live-autosync-toast';
  el.setAttribute('role','status');
  el.setAttribute('aria-live','polite');
  document.body.appendChild(el);
 }
 el.textContent=msg;
 el.classList.add('show');
 if(liveAutoSyncToastTimer)clearTimeout(liveAutoSyncToastTimer);
 liveAutoSyncToastTimer=setTimeout(()=>{el.classList.remove('show');},3200);
}
async function applyLiveAutoSyncDiff(diff){
 if(busy||!source||mode!=='live'||(!source.code&&!source.vaultKey))return;
 busy=true;
 const token=++startToken;
 const oldScroll=window.scrollY;
 const leftPane=document.querySelector('.tt-split-left');
 const rightPane=document.querySelector('.tt-split-right');
 const oldLeftScroll=leftPane?leftPane.scrollTop:0;
 const oldRightScroll=rightPane?rightPane.scrollTop:0;
 const open=rules();
 try{
  if(fsClient)fsClient._unifiedStampCache=null;
  if(diff.metaChanged){
   liveSyncForceDetailUntil=Date.now()+10_000;
   benchmarkHub?.clearCache?.();
   const freshList=await source.catalog();
   if(token!==startToken)return;
   if(Array.isArray(freshList)&&freshList.length){
    list=freshList;
    catalogLoadedOnce=true;
    window.__ttPortalCatalogHotels=freshList;
    ctvStore.reconcileHotels(freshList);
   }
  }
  if(diff.publicChanged||diff.allotChanged){
   await loadSiteContentNow({force:true});
   if(token!==startToken)return;
  }
  const current=routeFrom();
  if(current.view==='hotel'&&current.id&&diff.metaChanged&&list.some(x=>x.id===current.id)){
   data=await source.detail(current.id,{fresh:true});
   if(token!==startToken)return;
  }
  stale=false;lastCheck=Date.now();
  applyDesignHeader();
  if(current.view==='hub'&&benchmarkHub){
   benchmarkHub.setData({hotels:list,siteContent});
  }else{
   await renderRoute({restore:{scroll:oldScroll,details:open}});
  }
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
   if(Number.isFinite(oldScroll))window.scrollTo(0,oldScroll);
   const lp=document.querySelector('.tt-split-left');
   const rp=document.querySelector('.tt-split-right');
   if(lp&&Number.isFinite(oldLeftScroll))lp.scrollTop=oldLeftScroll;
   if(rp&&Number.isFinite(oldRightScroll))rp.scrollTop=oldRightScroll;
  }));
  showLiveAutoSyncToast('Đã tự động cập nhật dữ liệu mới từ Sheet');
 }catch(_){
  // Silent background failure: keep current view untouched
 }finally{
  busy=false;
 }
}
const liveAutoSync=createLiveAutoSync({
 fetchStamp:async()=>{
  if(!fsClient||typeof fsClient.fetchUnifiedStamp!=='function')return null;
  const tok=fbUserState.logged?await fbUserState.getToken().catch(()=>null):null;
  return fsClient.fetchUnifiedStamp(tok,{force:false,fresh:false});
 },
 isEnabled:()=>Boolean(mode==='live'&&source&&(source.code||source.vaultKey)&&!busy&&isPortalUnlocked()),
 onDeferredNotice:()=>{
  status('info','Có dữ liệu mới từ Sheet — sẽ tự cập nhật ngay sau khi bạn hoàn tất thao tác.');
 },
 onApplyUpdate:applyLiveAutoSyncDiff
});
liveAutoSync.start();
let wasSyncActive=false;
let syncPollTimer=null;
let syncEtaTimer=null;
let syncCollapsed=false;
let syncTargetFinishMs=0;
let syncEtaStatusText='';
function formatEtaVi(sec){
 const s=Math.max(0,Math.round(Number(sec)||0));
 const hh=String(Math.floor(s/3600)).padStart(2,'0');
 const mm=String(Math.floor((s%3600)/60)).padStart(2,'0');
 const ss=String(s%60).padStart(2,'0');
 return `Còn lại: ${hh} giờ ${mm} phút ${ss} giây`;
}
function applySyncCollapsed(next){
 syncCollapsed=Boolean(next);
 const box=$('tt-sync-progress'), exp=$('tt-sp-expand');
 if(box)box.classList.toggle('collapsed',syncCollapsed);
 if(exp)exp.hidden=!syncCollapsed;
}
if($('tt-sp-collapse'))$('tt-sp-collapse').onclick=()=>applySyncCollapsed(true);
if($('tt-sp-expand'))$('tt-sp-expand').onclick=()=>applySyncCollapsed(false);
function renderSyncEta(){
 const etaEl=$('tt-sp-eta');
 if(!etaEl)return;
 if(syncEtaStatusText){etaEl.textContent=syncEtaStatusText;return;}
 if(syncTargetFinishMs>0){
  const remSec=Math.max(0,Math.round((syncTargetFinishMs-Date.now())/1000));
  etaEl.textContent=remSec>0?formatEtaVi(remSec):'Đang hoàn tất lô dữ liệu…';
  return;
 }
 etaEl.textContent='Đang đo tốc độ đồng bộ…';
}
function ensureEtaTicker(running){
 if(running&&!syncEtaTimer){
  syncEtaTimer=setInterval(()=>{
   if(wasSyncActive&&!syncEtaStatusText&&syncTargetFinishMs>0)renderSyncEta();
  },1000);
 }else if(!running&&syncEtaTimer){
  clearInterval(syncEtaTimer);syncEtaTimer=null;
 }
}
async function pollSyncProgress(){
 if(syncPollTimer){clearTimeout(syncPollTimer);syncPollTimer=null;}
 const box=$('tt-sync-progress'), exp=$('tt-sp-expand');
 // v4.15 (Pha 0): Khai tử hoàn toàn pop-up % zombie trên giao diện CTV;
 // chỉ hiển thị thời gian "Cập nhật: dd/mm • HH:mm" trung thực ngay dưới tên từng khách sạn.
 ensureEtaTicker(false);
 wasSyncActive=false;
 syncTargetFinishMs=0;
 syncEtaStatusText='';
 if(box)box.hidden=true;
 if(exp)exp.hidden=true;
}
setTimeout(pollSyncProgress,1800);
window.addEventListener('online',()=>{if(stale)refresh(true);});
window.addEventListener('offline',()=>{if(mode!=='live')return;stale=true;status('error','Đang ngoại tuyến. Giữ bảng đã đọc; khóa sao chép và lưu ảnh.');renderRoute({restore:{scroll:window.scrollY,details:rules()}});});
function options(select,items,selection,first='Tất cả'){
 select.replaceChildren(node('option',first));
 select.options[0].value='';
 for(const item of items){const o=node('option',String(item));o.value=String(item);select.append(o);}
 select.value=selection;
}
for(const [sel,key] of [['q','q'],['area','area'],['region','region'],['stars','stars'],['kind','kind']]){
 $('filter-'+sel).addEventListener(sel==='q'?'input':'change',e=>{
  filters[key]=e.target.value;if(key==='area')filters.region='';
  history.replaceState(historyState(),'');renderDirectory(routeFrom().view==='voucher',true);
 });
}
export function filterVoucherCommitHotels(hotels=[],filterOpts={},voucherCatalog=null,{isStaff=false,todayIso=''}={}){
 const cfg=normalizeVoucherCatalogConfig(voucherCatalog);
 const incSet=new Set(cfg.includedIds);
 const excSet=new Set(cfg.excludedIds);
 const effToday=todayIso||new Date(Date.now()+7*3600000).toISOString().slice(0,10);
 const base=catalogView(hotels,{...filterOpts,special:false});
 const kindFilter=String(filterOpts?.kind||'').trim();
 const matched=base.filter(h=>{
  if(!h||!h.id||excSet.has(h.id))return false;
  const isIncluded=incSet.has(h.id);
  const specialTypes=Array.isArray(h.specialTypes)?h.specialTypes:[];
  const hasNatural=specialTypes.some(k=>specialKind(k)&&(!kindFilter||k===kindFilter));
  const qualifies=isIncluded?(!kindFilter||specialTypes.includes(kindFilter)||!specialTypes.length):hasNatural;
  if(!qualifies)return false;
  if(!isStaff){
   const st=String(h.status||'').trim().toUpperCase();
   if(st==='PAUSED_ERROR'||(st&&st!=='PUBLISHED'))return false;
   if(h.hidden===true||h.active===false||h.ctvVisible===false||h.expired===true)return false;
   const exp=String(h.expiresAt||'').trim();
   if(exp&&/^\d{4}-\d{2}-\d{2}/.test(exp)&&effToday>exp.slice(0,10))return false;
   const evalPrice=typeof pricing.computeActiveMinRoomPrice==='function'?pricing.computeActiveMinRoomPrice(h,effToday):null;
   if(evalPrice&&evalPrice.status==='EXPIRED')return false;
  }
  return true;
 });
 return matched.sort(compareCommitVoucherHotels);
}
function renderDirectory(special,direct=false){
 const selected=document.activeElement?.id;
 if(selected!=='filter-q'||!direct)$('filter-q').value=filters.q;
 options($('filter-area'),AREAS,filters.area,'Toàn quốc');
 options($('filter-region'),[...new Set(list.filter(x=>!filters.area||x.area===filters.area).map(x=>x.province).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'vi')),filters.region,'Mọi tỉnh / điểm đến');
 options($('filter-stars'),[...new Set(list.map(x=>x.stars).filter(Boolean))].sort((a,b)=>b-a),filters.stars,'Mọi hạng sao');
 $('filter-kind').value=filters.kind;
 const items=special
  ? filterVoucherCommitHotels(list,filters,siteContent?.design?.voucherCatalog,{isStaff:canManagePhotos()})
  : catalogView(list,{...filters,special:false});
 $('p4-filters').querySelector('h1').textContent=special?'Commit / Voucher':'Danh mục khách sạn toàn quốc';
 $('p4-count').textContent=items.length+' khách sạn';
 const pills=$('tt-matrix-region-pills');
 const box=$('p4-results');box.replaceChildren();
 if(!special){
  // 3-Column Regional Matrix matching Chị Linh's DANH MỤC KS TOÀN QUỐC sheet!
  box.className='tt-matrix-wrap';
  const allUnfilteredByArea=catalogView(list,{...filters,area:'',special:false});
  const regionDefs=[
   {area:'Miền Bắc',cls:'north',label:'MIỀN BẮC'},
   {area:'Miền Trung',cls:'central',label:'MIỀN TRUNG'},
   {area:'Miền Nam',cls:'south',label:'MIỀN NAM'}
  ];
  const ungrouped=items.filter(h=>!regionDefs.some(r=>r.area===h.area));
  if(ungrouped.length)regionDefs.push({area:'Chưa phân vùng',cls:'other',label:'KHÁC'});
  if(pills){
   pills.hidden=false;
   pills.replaceChildren();
   const mkPill=(val,lbl,cnt)=>{
    const b=button(`${lbl} (${cnt})`,()=>{
     filters.area=val;filters.region='';
     history.replaceState(historyState(),'');
     renderDirectory(false,true);
    },filters.area===val?'action p4primary tt-mr-pill':'action soft tt-mr-pill');
    pills.append(b);
   };
   mkPill('','Tất cả',allUnfilteredByArea.length);
   for(const r of regionDefs.slice(0,3)){
    mkPill(r.area,r.area,allUnfilteredByArea.filter(x=>x.area===r.area).length);
   }
  }
  const activeCols=filters.area?regionDefs.filter(r=>r.area===filters.area):regionDefs;
  const grid=node('div',undefined,'tt-matrix-grid'+(activeCols.length===1?' single-col':''));
  for(const col of activeCols){
   const colItems=items.filter(h=>col.area==='Chưa phân vùng'?!['Miền Bắc','Miền Trung','Miền Nam'].includes(h.area):h.area===col.area)
    .sort((a,b)=>(a.province||'').localeCompare(b.province||'','vi')||((b.stars||0)-(a.stars||0))||String(a.hotelName||'').localeCompare(String(b.hotelName||''),'vi'));
   const sec=node('section',undefined,'tt-matrix-col '+col.cls);
   const head=node('div',undefined,'tt-matrix-head');
   head.append(node('strong',`${col.label} · ${colItems.length} KS`));
   sec.append(head);
   if(!colItems.length){
    sec.append(node('p','Không có khách sạn khớp bộ lọc.','p4note tt-matrix-empty'));
   }else{
    const tbl=node('table',undefined,'tt-matrix-table');
    const thead=node('thead'), htr=node('tr');
    htr.append(node('th','KHU VỰC · SAO'),node('th','TÊN KHÁCH SẠN'));
    thead.append(htr);tbl.append(thead);
    const tbody=node('tbody');
    for(const h of colItems){
     const tr=node('tr');
     const locTxt=[h.province?h.province.toUpperCase():'',h.stars?h.stars+'★':''].filter(Boolean).join(' · ');
     tr.append(node('td',locTxt||'—','tt-matrix-loc'));
     const tdName=node('td',undefined,'tt-matrix-name');
     const linkBtn=button(h.hotelName,()=>go('hub',h.id,null,{from:'catalog'}),'tt-matrix-hotel-btn');
     tdName.append(linkBtn);
     tr.append(tdName);
     tbody.append(tr);
    }
    tbl.append(tbody);sec.append(tbl);
   }
   grid.append(sec);
  }
  box.append(grid);
  if(!items.length)box.append(node('p','Không có khách sạn khớp bộ lọc.','p4note'));
  return;
 }
 if(pills)pills.hidden=true;
 box.className='catalog-grid';
 let group=null;
 for(const h of items){
  if(group!==h.area){group=h.area;box.append(node('h2',group||AREAS[3],'p4area'));}
  const card=node('article',undefined,'catalog-card');card.append(node('p',[h.province,h.stars?h.stars+'★':null].filter(Boolean).join(' · '),'p4note'),node('h3',h.hotelName));
  if(h.status==='PAUSED_ERROR')card.append(node('span','Nguồn đang lỗi · chỉ đối chiếu','p4note'));
  else if(h.pricingStatus==='CONTACT_SALES')card.append(node('span','Liên hệ Sales kiểm giá','tt-contact-badge'));
  const kinds=(h.specialTypes||[]).filter(k=>!filters.kind||k===filters.kind);
  if(kinds.length){
   for(const k of kinds)card.append(button(names[k]??k,()=>{go('hub',h.id,null,{from:'voucher'});}));
  }else{
   card.append(button('Xem bảng giá',()=>{go('hub',h.id,null,{from:'voucher'});}));
  }
  box.append(card);
 }
 if(!items.length)box.append(node('p','Không có khách sạn khớp bộ lọc.','p4note'));
}
function sections(p){
 return [['includes','Bao gồm'],['children','Chính sách trẻ em'],['surcharges','Phụ thu / giường phụ'],['conditions','Điều kiện'],['notes','Ghi chú']];
}
const lineText=x=>publicText(typeof x==='string'?x:x?.text);
function scopeLabel(x){return ({LOUNGE:'Monogram Lounge',VILLA:'Villa'})[x]||'';}
function programKey(p,i){return 'p'+i+'-'+String(p.kind??'').replace(/[^a-z_]/g,'');}
const stripBullet=s=>String(s||'').replace(/^\s*(?:[\u2022\u25AA\u25AB\u25CF\u25E6\u25C6\u25C7\u25A0\u25A1\u2713\u2714\u27A4\u27A2\u25B8\u25BA*]+|[-–—]+)\s*/,'').trim();
function programPanel(parent,part,key){
 for(const [field,title] of sections(part)){
  const values=Array.isArray(part[field])?part[field].filter(x=>lineText(x)):[];
  if(!values.length)continue;
  const d=node('details'),s=node('summary',`${title} (${values.length})`);d.dataset.scope=key+'-'+field;d.open=true;d.append(s);
  const ul=node('ul',undefined,'tt-policy-list');
  for(const x of values){
   const scope=scopeLabel(x?.scope),take=x?.requirement?.roomTier&&x?.requirement?.minNights?' · '+x.requirement.roomTier+', tối thiểu '+x.requirement.minNights+' đêm':'';
   const li=node('li',stripBullet(lineText(x)));
   if(scope||take)li.prepend(node('strong',(scope||'Phạm vi')+take+': '));
   ul.append(li);
  }
  d.append(ul);
  if(['children','surcharges','conditions'].includes(field)){const b=button('Sao chép chính sách',()=>{if(!stale)copy(values.map(x=>scopeLabel(x?.scope)?scopeLabel(x.scope)+': '+stripBullet(lineText(x)):stripBullet(lineText(x))).join('\n'));});b.disabled=stale;d.append(b);}
  parent.append(d);
 }
}
function periodLabel(r){
 const q=r.period||{};
 const spans=(q.periods||[]).map(s=>viDate(s.from)+'–'+viDate(s.to)+(s.conflict?' (kiểm tra năm)':'')).join('\n');
 const blackout=(q.blackouts||[]).map(s=>viDate(s.from)+(s.to===s.from?'':'–'+viDate(s.to))).join(', ');
 return [spans,q.days||((q.weekdayCodes||[]).length>0&&q.weekdayCodes.length!==7?q.weekdayCodes.map(x=>x===0?'CN':'T'+(x+1)).join(', '):''),blackout?'Loại trừ: '+blackout:'',r.market==='domestic'?'Nội địa':r.market==='inbound'?'Inbound':'',r.segment,unitLabel(r.unit)].filter(Boolean).join('\n');
}
const unitLabel=u=>({'VND/room/night':'VNĐ/phòng/đêm','VND/villa/night':'VNĐ/villa/đêm','VND/room/package':'VNĐ/gói','VND/child/night':'VNĐ/trẻ/đêm','VND/package':'VNĐ/gói','VND/person/night':'VNĐ/khách/đêm'})[u]||publicText(u)||'VNĐ/phòng/đêm';
const cleanUi=s=>String(s??'').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/gu,'').replace(/\s+/g,' ').trim();
const colHeaderLabel=r=>{
 const raw=cleanUi(r.colLabel||'');
 if(raw){const u=unitLabel(r.unit);return u&&!raw.toLowerCase().includes(u.toLowerCase())?raw+'\n'+u:raw;}
 return periodLabel(r)||'Kỳ giá';
};
const fmtCellMoney=v=>typeof v==='number'?formatPrice(v):v;
function rateTables(part){
 return (part.prices||[]).flatMap(t=>{
  const columns=[],m=new Map();
  for(const row of t.rows||[])for(const q of row.rates||[]){const k=colHeaderLabel(q);if(!m.has(k)){m.set(k,columns.length);columns.push(k);}}
  if(!columns.length)return [];
  return [{title:cleanUi(part.title),market:[...new Set(t.rows.flatMap(x=>x.rates||[]).map(x=>x.market==='domestic'?'Nội địa':x.market==='inbound'?'Inbound':'').filter(Boolean))].join(' / '),
   unit:[...new Set(t.rows.flatMap(x=>x.rates||[]).map(x=>unitLabel(x.unit)).filter(Boolean))].join(' / '),
   columns:['Hạng phòng','Số khách',...columns],rows:t.rows.map(row=>{
    const amounts=Array(columns.length).fill(null);
    for(const q of row.rates||[]){const n=m.get(colHeaderLabel(q));if(!Number.isInteger(n))continue;
     const value=q.cellStatus==='FREE'?'Miễn phí':Number.isSafeInteger(q.amount)?q.amount:null;
     if(value===null)continue;
     amounts[n]=amounts[n]===null?value:fmtCellMoney(amounts[n])+' / '+fmtCellMoney(value);}
    return [cleanUi(publicText(row.room)),cleanUi(publicText(row.occupancyLabel||row.occupancy)),...amounts];
   }),approved:true,stopped:part.stopped===true}];
 });
}
function appendTable(parent,head,rows){
 const w=node('div',undefined,'p4scroll');w.tabIndex=0;const table=node('table',undefined,'p4table');
 const th=node('thead'),r=node('tr');for(const t of head){const c=node('th',t||'—');c.scope='col';r.append(c);}th.append(r);table.append(th);
 const body=node('tbody');
 for(const rr of rows){const row=node('tr');for(const [i,c] of rr.entries()){const el=node(i?'td':'th',typeof c==='number'?formatPrice(c):c??'—');if(!i)el.scope='row';row.append(el);}body.append(row);}
 table.append(body);w.append(table);parent.append(w);
 enhanceDomTableAutoFit(table);
}
function boundImage(part,hotel,tables){
 const stat=node('p','', 'p4note');stat.setAttribute('role','status');
 const b=button('Lưu ảnh bảng giá',null,'action p4primary');
 const paused=hotel.status==='PAUSED_ERROR'||stale;
 const allowed=tables.length>0&&!paused&&Boolean(hotel.updatedAt)&&part.stopped!==true;
 b.disabled=!allowed;
 if(!allowed)stat.textContent='Chỉ lưu ảnh khi có bảng giá và nguồn đủ căn cứ.';
 if(allowed){const adjusted=tables.map(t=>({...t,title:hotel.demo?t.title+' · DỮ LIỆU MINH HỌA':t.title}));detachImages.push(bindTableImageButton(b,{hotel:hotel.hotelName,stars:hotel.stars,updatedAt:hotel.updatedAt,
     programs:adjusted,approved:true,stale:false},{statusNode:stat,prime:true}));}
 return [b,stat];
}
function showDetail(h, restore={}){
 const box=$('p4-programs');box.replaceChildren();while(detachImages.length)detachImages.pop()();
 $('p4-name').textContent=h.hotelName;
 $('p4-place').textContent=[h.province,h.stars?h.stars+'★':null,h.address].filter(Boolean).join(' · ');
 $('p4-updated').textContent='Mốc nguồn: '+(fmtTime(h.updatedAt)||'Chưa có')+(h.status==='PAUSED_ERROR'?' · Bản trước, nguồn đang lỗi':'');
 const raw=h.rawFallback?.available===true&&Array.isArray(h.rawFallback.tables)&&h.rawFallback.tables.length;
 $('p4-original').hidden=!raw&&!h.demo;
 $('p4-original').onclick=()=>showRaw(h);
 if($('p4-edit-hotel')){
  $('p4-edit-hotel').hidden=!canEditHotel();
  $('p4-edit-hotel').onclick=()=>openHotelEditDialog(h);
 }
 const p=(h.programs||[]).filter(x=>x&&publicText(x.title)&&x.expired!==true).map((x,i)=>({x,i})).sort((a,b)=>Number(a.x.kind==='contract')-Number(b.x.kind==='contract')||a.i-b.i);
 if(!p.length)box.append(node('p','Chưa có bảng giá đã duyệt cho khách sạn này.','p4block'));
 const fromVoucher=history.state?.from==='voucher';
 const category=['voucher','commit','top_account'][routeFrom().index]||filters.kind;
 const subset=fromVoucher&&category?p.filter(k=>k.x.kind===category):p;
 for(const {x,i} of subset){
  if(fromVoucher&&!specialKind(x.kind))continue;
  const part=node('section',undefined,'p4block');part.append(node('h2',cleanUi(x.title)));
  const tables=rateTables(x);
  if(!tables.length)part.append(node('p','Chương trình chưa có bảng giá để báo khách.','p4note'));
  for(const t of tables)appendTable(part,t.columns,t.rows);
  if(tables.length)part.append(...boundImage(x,h,tables));
  programPanel(part,x,programKey(x,i),restore.details??[]);
  box.append(part);
 }
}
function showRaw(h){

 const host=$('p4-raw-body');host.replaceChildren();
 const scope=history.state?.from==='voucher';
 const category=['voucher','commit','top_account'][routeFrom().index]||filters.kind;
 if(h.demo)for(const part of h.programs||[]){
  if(scope&&(!specialKind(part.kind)||category&&category!==part.kind))continue;
  host.append(node('h3',part.title));for(const t of rateTables(part))appendTable(host,t.columns,t.rows);
 }
 for(const t of h.rawFallback?.tables||[]){
  if(scope&&(!specialKind(t.kind)||category&&category!==t.kind))continue;
  if(!Array.isArray(t.rows))continue;
  const table=node('table',undefined,'p4table'),w=node('div',undefined,'p4scroll');w.tabIndex=0;
  for(const [i,arr] of t.rows.entries()){
   const tr=node('tr');if(!Array.isArray(arr))continue;
   for(const x of arr){const c=node(i<2?'th':'td',publicText(x?.text));
    c.colSpan=Number.isInteger(x?.colspan)?Math.min(24,Math.max(1,x.colspan)):1;
    c.rowSpan=Number.isInteger(x?.rowspan)?Math.min(20,Math.max(1,x.rowspan)):1;
    if(/^#[\da-f]{6}$/i.test(x?.background||''))c.style.backgroundColor=x.background;
    if(x?.bold===true)c.style.fontWeight='750';
    tr.append(c);}
   table.append(tr);
  }
  w.append(table);host.append(w);
  enhanceDomTableAutoFit(table);
 }
 $('p4-raw').showModal();
}
function scrollRestore(s){if(!Number.isFinite(s))return;requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo(0,s)));}
function ensureBenchmarkHubInstance(){
 if(benchmarkHub||!$('tt-benchmark-hub'))return benchmarkHub;
 benchmarkHub=createBenchmarkHub($('tt-benchmark-hub'),{
  loadDetail:async id=>{
   let forceDetailFresh=Date.now()<liveSyncForceDetailUntil;
   if(mode==='live'&&fsClient&&typeof fsClient.fetchUnifiedStamp==='function'){
    try{
     const uni=await fsClient.fetchUnifiedStamp(null,{force:true});
     const ms=uni?.metaStamp;
     const remoteHash=String(ms?.indexHash||'');
     const remoteMetaAt=Number(ms?.metaUpdatedAt||0);
     const prevMetaAt=Number(source?._lastCheckedMetaUpdatedAt||0);
     const hashChanged=Boolean(remoteHash&&(!source?.indexHash||remoteHash!==source.indexHash));
     const metaNewer=Boolean(remoteMetaAt&&prevMetaAt&&remoteMetaAt>prevMetaAt);
     if(source&&remoteMetaAt)source._lastCheckedMetaUpdatedAt=remoteMetaAt;
     if(hashChanged||metaNewer){
      forceDetailFresh=true;
      if(typeof source?.catalog==='function'){
       const freshList=await source.catalog().catch(()=>null);
       if(Array.isArray(freshList)&&freshList.length){
        list=freshList;
        window.__ttPortalCatalogHotels=freshList;
       }
      }
     }
    }catch(_){}
   }
   const hm=siteContent?.design?.hotelMedia?.[id];
   const hObj=list.find(x=>x.id===id);
   const mh=String(hm?.mediaRev||hObj?.mediaHash||hObj?.mh||'');
   if(hObj&&mh)hObj.mh=mh;
   return source.detail(id,{fresh:forceDetailFresh});
  },
  loadMedia:async id=>{
   const hm=siteContent?.design?.hotelMedia?.[id];
   const hObj=list.find(x=>x.id===id);
   const mh=String(hm?.mediaRev||hObj?.mediaHash||hObj?.mh||'');
   if(hObj&&mh)hObj.mh=mh;
   if(hm?.mediaRev&&typeof fsClient?.fetchMedia==='function'){
    const freshMedia=await fsClient.fetchMedia(id,{mh}).catch(()=>null);
    if(freshMedia){
     if(source?.mediaCache)source.mediaCache.set(id,freshMedia);
     return freshMedia;
    }
   }
   return typeof source?.media==='function'?source.media(id):null;
  },
  loadTicketMirror:id=>(typeof fsClient?.fetchTicketMirror==='function'?fsClient.fetchTicketMirror(id):null),
  runWithLoader,
  ctvStore,
  onCopy:text=>copy(text),
  onAskSales:h=>openContactModal(h),
  onGoStay:id=>go('stay',id),
  onToggleFavorite:h=>{
   const res=ctvStore.toggleFavorite(h);
   applyDesignHeader();
   syncCtvProfileCloud();
   if(res?.message)$('p4-live').textContent=res.message;
   showFavoriteToast(h,Boolean(res?.liked));
   benchmarkHub?.redraw();
  },
  onOpenCtvHub:tab=>openCtvHub(tab||'favorites'),
  onCheckSheetSyncLive:async()=>{
   const tok=await fbUserState.getToken().catch(()=>null);
   const headers=tok?{Authorization:'Bearer '+tok}:{};
   const [stampRes,indexRes]=await Promise.all([
    fetch('/api/catalog-edge?type=stamp&fresh=1',{credentials:'include',cache:'no-store',headers}),
    fetch('/api/catalog-edge?type=index&fresh=1',{credentials:'include',cache:'no-store',headers})
   ]);
   const stamp=stampRes.ok?await stampRes.json().catch(()=>null):null;
   const index=indexRes.ok?await indexRes.json().catch(()=>null):null;
   if(index&&Array.isArray(index.items)&&index.items.length){
    list=source?._normalizeCatalogItems?source._normalizeCatalogItems(index.items):index.items;
    window.__ttPortalCatalogHotels=list;
   }
   return {stamp,index};
  },
  onClearLocalJsonCache:async()=>{
   try{source?.clearPersistentCache?.();}catch(_){}
   try{await source?.idbCache?.clearAll?.();}catch(_){}
   try{source?.reset?.();}catch(_){}
   try{benchmarkHub?.clearCache?.();}catch(_){}
   await refresh({force:true});
  },
  onOpenClientQuote:({hotel,detail,markup,mediaDoc,initialMode='',initialTab='',initial=null,stayContext=null})=>openClientQuoteModal({
   hotel,detail,
   hotels:Array.isArray(list)?list:[],
   loadDetail:id=>(typeof source?.detail==='function'?source.detail(id):null),
   initialMode,
   initialTab,
   stayContext,
   initial:{
    ...(stayContext&&typeof stayContext==='object'?stayContext:{}),
    ...(initial&&typeof initial==='object'?initial:{}),
    markupPerNight:(initial&&initial.markupPerNight!==undefined?initial.markupPerNight:(markup||0))
   },
   mediaDoc:mediaDoc||source?.mediaCache?.get?.(hotel.id)||null,
   loadMedia:()=>(typeof source?.media==='function'?source.media(hotel.id):null),
   authState:fbUserState,
   assignedSalesEmail:getAssignedSalesEmailForPortal(),
   activeSalesList:getActiveSalesListForPortal(),
   isInternalSalesCheckoutActor:()=>isInternalSalesCheckoutActor(),
   onSalesCheckoutToKlv:handleSalesCheckoutToKlv,
   onCopy:text=>copy(text),
   onSaveQuote:q=>{ctvStore.addSavedQuote(q);applyDesignHeader();syncCtvProfileCloud();},
   onAskSales:hh=>openContactModal(hh)
  }),
  onOpenFbPost:({hotel,detail,photos,markup})=>openFbPostModal({hotel,detail,photos,markup,onCopy:text=>copy(text)}),
  onOpenSupport:o=>openSupportFlow(o),
  onOpenTicketsEditor:()=>openDesignStudio('tickets',{singleTabMode:true}),
  getUser:()=>fbUserState,
  getActiveSalesList:()=>getActiveSalesListForPortal(),
  getAssignedSalesEmail:()=>getAssignedSalesEmailForPortal(),
  isInternalSalesCheckoutActor:()=>isInternalSalesCheckoutActor(),
  onSalesCheckoutToKlv:handleSalesCheckoutToKlv,
  getPilotPersona:()=>{try{return String(fbUserState?.pilotPersonaActive||sessionStorage.getItem('tt_ops_pilot_persona')||'').trim().toLowerCase();}catch(_){return String(fbUserState?.pilotPersonaActive||'').trim().toLowerCase();}},
  canWriteContent:()=>canWriteContent(),
  canEditHotel:()=>canEditHotel(),
  canManagePhotos:()=>canManagePhotos(),
  canManageVoucherCatalog:()=>isEffectiveAdminSession()&&canManageVoucherCatalog(fbUserState),
  canViewPilotAllotment:()=>canViewStaffAllotment(),
  canManageAllotmentVisibility:()=>canManageAllotmentVisibility(),
  onSaveVoucherCatalog:async(cfg)=>{
   const tok=await fbUserState.getToken();
   if(!tok)throw Error('Vui lòng đăng nhập lại bằng tài khoản được cấp quyền chỉnh danh mục Commit / Voucher.');
   try{
    const res=await fsClient.saveVoucherCatalog(cfg,tok);
    if(res?.voucherCatalog){
     siteContent.design ||= {heroEnabled:true,heroEffect:'slide',heroAutoplayMs:5000,heroSlides:[],hotelMedia:{}};
     siteContent.design.voucherCatalog=res.voucherCatalog;
    }
    await refresh({force:true});
    return res;
   }catch(err){
    if(err?.status===403)throw Object.assign(Error('Tài khoản của bạn chưa được cấp quyền chỉnh danh mục Commit / Voucher.'),{status:403});
    throw err;
   }
  },
  loadAllotmentHub:async()=>{
   const isStaff=canViewStaffAllotment();
   const [syncStatus,visibility]=await Promise.all([
    fsClient.fetchAllotmentSyncStatus(),
    fsClient.fetchAllotmentVisibilityMap()
   ]);
   let funds=[];
   if(isStaff&&fbUserState.logged){
    const tok=await fbUserState.getToken();
    if(tok)funds=await fsClient.fetchStaffAllotmentFunds(tok).catch(()=>[]);
   }else{
    funds=await fsClient.fetchCtvVisibleAllotmentFunds().catch(()=>[]);
   }
   return {syncStatus,visibility,funds};
  },
  onUpdateAllotmentConfig:async(fundOrPayload,patch=null,ctvSafeDoc=null)=>{
   const tok=await fbUserState.getToken();
   if(!tok)throw Error('Vui lòng đăng nhập lại bằng tài khoản Founder hoặc Phòng Sản phẩm.');
   const base=fundOrPayload&&typeof fundOrPayload==='object'?fundOrPayload:{};
   const extra=patch&&typeof patch==='object'?patch:{};
   const payload={
    fundId:String(extra.fundId||base.fundId||'').trim(),
    hotelId:String(extra.hotelId||base.hotelId||'').trim(),
    hotelName:String(extra.hotelName||base.hotelName||'').trim(),
    fundName:String(extra.fundName||base.fundName||base.hotelName||base.fundId||'').trim(),
    ...(extra.ctvVisible!==undefined?{ctvVisible:Boolean(extra.ctvVisible)}:(base.ctvVisible!==undefined&&!patch?{ctvVisible:Boolean(base.ctvVisible)}:{})),
    ...(extra.occasionLabel!==undefined?{occasionLabel:extra.occasionLabel}:(base.occasionLabel!==undefined&&!patch?{occasionLabel:base.occasionLabel}:{})),
    ...(extra.ctvNote!==undefined?{ctvNote:extra.ctvNote}:(base.ctvNote!==undefined&&!patch?{ctvNote:base.ctvNote}:{})),
    ...(extra.internalNote!==undefined?{internalNote:extra.internalNote}:(base.internalNote!==undefined&&!patch?{internalNote:base.internalNote}:{})),
    ...(ctvSafeDoc?{ctvSafeDoc}:(extra.ctvSafeDoc?{ctvSafeDoc:extra.ctvSafeDoc}:(base.ctvSafeDoc?{ctvSafeDoc:base.ctvSafeDoc}:{})))
   };
   const res=await fsClient.syncCatalogWriteback('update_allotment_visibility',payload,tok);
   if(!res||res.ok===false){
    const err=Error(res?.message||res?.error||'ALLOTMENT_VISIBILITY_UPDATE_FAILED');
    err.status=res?.status||0;
    err.code=res?.error||'';
    throw err;
   }
   return res;
  },
  onToggleAllotmentCtvVisibility:async(fundDoc,nextVisible,ctvSafeDoc)=>{
   const tok=await fbUserState.getToken();
   if(!tok)throw Error('Vui lòng đăng nhập lại bằng tài khoản Founder hoặc Phòng Sản phẩm.');
   const payload={
    fundId:String(fundDoc?.fundId||'').trim(),
    hotelId:String(fundDoc?.hotelId||'').trim(),
    hotelName:String(fundDoc?.hotelName||'').trim(),
    fundName:String(fundDoc?.fundName||fundDoc?.hotelName||fundDoc?.fundId||'').trim(),
    ctvVisible:Boolean(nextVisible),
    ...(ctvSafeDoc?{ctvSafeDoc}:{})
   };
   const res=await fsClient.syncCatalogWriteback('update_allotment_visibility',payload,tok);
   if(!res||res.ok===false){
    const err=Error(res?.message||res?.error||'ALLOTMENT_VISIBILITY_UPDATE_FAILED');
    err.status=res?.status||0;
    err.code=res?.error||'';
    throw err;
   }
   return res;
  },
  onSaveAllotmentNotes:async(fundId,notes={},fundDoc=null)=>{
   const tok=await fbUserState.getToken();
   if(!tok)throw Error('Vui lòng đăng nhập để lưu ghi chú quỹ phòng.');
   const payload={
    fundId:String(fundId||fundDoc?.fundId||'').trim(),
    hotelId:String(fundDoc?.hotelId||notes?.hotelId||'').trim(),
    hotelName:String(fundDoc?.hotelName||notes?.hotelName||'').trim(),
    ...(notes&&typeof notes==='object'?{internalNote:notes.internalNote,ctvNote:notes.ctvNote}:{})
   };
   const res=await fsClient.syncCatalogWriteback('update_allotment_notes',payload,tok);
   if(!res||res.ok===false){
    const err=Error(res?.message||res?.error||'ALLOTMENT_NOTES_UPDATE_FAILED');
    err.status=res?.status||0;
    err.code=res?.error||'';
    throw err;
   }
   return res;
  },
  loadPilotAllotment:async id=>{
   if(!fbUserState.logged)return null;
   const tok=await fbUserState.getToken();
   return tok?fsClient.fetchPilotAllotment(id,tok):null;
  },
  onOpenAiPhotoHelper:({hotel,currentCount,currentPhotos,existingAlbumUrl})=>openAiPhotoHelperForHotel(hotel,currentCount,existingAlbumUrl,currentPhotos),
  getAdminToken:fbUserState.getToken,
  webhookUrl:source?.url||'',
  firestore:fsClient,
  onManageHotelPhoto:async payload=>{
   const tok=await fbUserState.getToken();
   if(!tok)throw Error('Vui lòng đăng nhập lại bằng tài khoản quản trị hoặc nhân sự được cấp quyền.');
   if(!source?.url)throw Error('Chưa cấu hình URL Web App đồng bộ Google Sheet.');
   const out=await fsClient.manageHotelPhotosRemote(source.url,{...payload,idToken:tok});
   if(payload?.hotelId){
    const cached=source?.cache?.get?.(payload.hotelId);
    if(cached&&Array.isArray(out.albumPhotos)){
     cached.albumPhotos=out.albumPhotos;
     cached.thumbnail=out.thumbnail||out.albumPhotos[0]?.thumb||null;
    }
    const listHit=list.find(x=>x.id===payload.hotelId);
    if(listHit&&Array.isArray(out.albumPhotos)){
     listHit.thumbnail=out.thumbnail||out.albumPhotos[0]?.thumb||null;
     listHit.albumCount=out.albumPhotos.length;
     listHit.hasAlbum=out.albumPhotos.length>0||Boolean(cached?.albumUrl);
    }
   }
   return out;
  },
  onSaveHotelPhotoOrder:async(hotelId,entryPatchOrUrls)=>{
   const tok=await fbUserState.getToken();
   if(!tok)throw Error('Vui lòng đăng nhập lại bằng tài khoản quản trị hoặc nhân sự được cấp quyền.');
   const patch=Array.isArray(entryPatchOrUrls)
    ? {orderedUrls:entryPatchOrUrls,thumbnail:entryPatchOrUrls[0]||''}
    : (entryPatchOrUrls&&typeof entryPatchOrUrls==='object'?{...entryPatchOrUrls}:{});
   if(Array.isArray(patch.orderedUrls)&&!patch.thumbnail&&patch.orderedUrls[0]){
    patch.thumbnail=patch.orderedUrls[0];
   }
   try{
    let res=null;
    if(typeof fsClient.saveHotelMediaOrder==='function'){
     try{
      res=await fsClient.saveHotelMediaOrder(hotelId,patch,tok);
     }catch(edgeErr){
      if(edgeErr?.status===404){
       res=await fsClient.patchHotelMediaEntry(hotelId,patch,tok);
      }else{
       throw edgeErr;
      }
     }
    }else{
     res=await fsClient.patchHotelMediaEntry(hotelId,patch,tok);
    }
    if(res?.design)siteContent={...siteContent,design:res.design};
    const nextEntry={
     ...(res?.entry||patch),
     ...(res?.mediaRev?{mediaRev:String(res.mediaRev)}:{})
    };
    siteContent.design ||= {};
    siteContent.design.hotelMedia ||= {};
    siteContent.design.hotelMedia[hotelId]={
     ...(siteContent.design.hotelMedia[hotelId]||{}),
     ...nextEntry
    };
    const listHit=list.find(x=>x.id===hotelId);
    if(listHit){
     if(nextEntry?.thumbnail)listHit.thumbnail=nextEntry.thumbnail;
     if(nextEntry?.mediaRev)listHit.mh=String(nextEntry.mediaRev);
    }
    if(source?.mediaCache)source.mediaCache.delete(hotelId);
    await refresh({force:true});
    return nextEntry;
   }catch(err){
    if(err?.status===403){
     throw Object.assign(Error('Tài khoản Sales chỉ được xem hoặc đề xuất ảnh; vui lòng liên hệ Phòng Sản phẩm hoặc Quản trị viên để lưu thay đổi thứ tự ảnh.'),{status:403});
    }
    throw err;
   }
  },
  onDetailSettled:()=>{
   if(pendingRestoreScroll){
    const y=pendingRestoreScroll.scrollY||0;
    const ly=pendingRestoreScroll.leftScrollTop||0;
    pendingRestoreScroll=null;
    if(ly>0){
     const leftEl=document.querySelector('#tt-benchmark-hub .tt-split-left');
     if(leftEl)leftEl.scrollTop=ly;
    }
    if(y>0)scrollRestore(y);
   }
  },
  onOpenLandtourEditor:tourId=>openDesignStudio('landtours',{editTourId:tourId,singleTabMode:true}),
  isVisualEditing:()=>Boolean(visualEditorInst?.isEditing?.()),
  onRenderedZones:()=>{visualEditorInst?.refreshOverlays?.();},
  onEditHotel:h=>openHotelEditDialog(h),
  onFilterChange:({q,province})=>persistCurrentViewState({q,province}),
  onStateChange:({tab,selectedId,ticketSelectedId,selectedItemKind,detailView,q,province,selectedTitle,counts})=>{
   const activeDetailId=selectedId||ticketSelectedId||null;
   syncHubNavPills(tab,counts);
   if(routeFrom().view==='hub'){
    syncStickyBackbar({visible:Boolean(activeDetailId),title:selectedTitle||''});
    if(activeDetailId&&window.innerWidth<=768)setBannerCollapsed(true);
   }
   if(activeDetailId&&exitGuard.isArmed()){
    const prevSub=history.state?.ttSubView||'';
    if(prevSub!==('detail:'+activeDetailId))exitGuard.pushViewState('detail:'+activeDetailId);
   }
   if(!activeDetailId&&!readPendingDeepLink()&&parseDeepLinkHash(location.hash)){
    history.replaceState(historyState(),'','#hub');
   }
   if(appStateRestoredOnce){
    persistCurrentViewState({hubTab:tab,selectedId,selectedItemKind:ticketSelectedId?'ticket':selectedItemKind,detailView,q,province});
   }
  }
 });
 return benchmarkHub;
}
let pwaPortalSnapshotRestoredOnce=false;
let pwaRestoreToastTimer=null;

function getPortalDraftScope(){
 if(typeof globalThis.__TT_OPS_DRAFT_CONTEXT_OVERRIDE__==='function'){
  try{
   const opsScope=globalThis.__TT_OPS_DRAFT_CONTEXT_OVERRIDE__();
   if(opsScope&&typeof opsScope==='object')return opsScope;
  }catch(_){}
 }
 const uid=String(fbUserState?.uid||(isPortalUnlocked()?'ctv_code_session':'anon')).trim()||'anon';
 const role=String(
  fbUserState?.isSuperAdmin?'super_admin':(fbUserState?.isAdmin?(fbUserState.staffRole||'admin'):(fbUserState?.staffRole||(isPortalUnlocked()?'ctv':'guest')))
 ).trim().toLowerCase()||'guest';
 let personaScope='self';
 try{
  if(fbUserState?.isRoleplay||isRoleplaySessionActive())personaScope='roleplay';
  else{
   const p=String(sessionStorage.getItem('tt_ops_pilot_persona')||'').trim().toLowerCase();
   if(p)personaScope='persona_'+p;
  }
 }catch(_){}
 const dataEnv=mode==='demo'?'demo':(String(globalThis.__TT_ACTIVE_OPS_DATA_ENV__||'pilot').trim().toLowerCase()||'pilot');
 return {uid,role,personaScope,dataEnv};
}

function showPortalPwaRestoreToast(message,{allowDiscard=false,onDiscard=null}={}){
 const prev=$('tt-pwa-restore-toast');
 if(prev)prev.remove();
 if(pwaRestoreToastTimer){clearTimeout(pwaRestoreToastTimer);pwaRestoreToastTimer=null;}
 if(!document.body||!message)return null;
 const box=node('div',undefined,'tt-fav-toast tt-pwa-restore-toast');
 box.id='tt-pwa-restore-toast';
 box.setAttribute('role','status');
 box.setAttribute('aria-live','polite');
 box.setAttribute('data-pwa-restore-toast','true');
 box.append(node('p',message));
 const acts=node('div',undefined,'tt-fav-toast-acts');
 if(allowDiscard&&typeof onDiscard==='function'){
  const discardBtn=button('Bỏ nháp',()=>{
   box.remove();
   try{onDiscard();}catch(_){}
  },'tt-fav-toast-btn');
  discardBtn.setAttribute('data-pwa-discard-draft','true');
  acts.append(discardBtn);
 }
 acts.append(button('Đóng',()=>box.remove(),'tt-fav-toast-close'));
 box.append(acts);
 document.body.append(box);
 pwaRestoreToastTimer=setTimeout(()=>{try{box.remove();}catch(_){}},9000);
 return box;
}

function capturePortalStayFormDraft(){
 const sharedRaw=String($('child-ages-shared')?.value||'').trim();
 const ages=sharedRaw?[sharedRaw]:[...($('age-fields')?.querySelectorAll('input')||[])].map(el=>String(el.value||'').trim()).filter(Boolean);
 return {
  query:String($('query')?.value||''),
  ci:String($('ci')?.value||''),
  co:String($('co')?.value||''),
  units:String($('units')?.value||'1'),
  adults:String($('adults')?.value||'2'),
  kids:String($('kids')?.value||'0'),
  childAgesRaw:sharedRaw,
  ages,
  market:String($('market')?.value||'domestic'),
  segment:String($('segment')?.value||'FIT'),
  margin:String($('margin')?.value||'0'),
  marginType:String($('margin-type')?.value||'night')
 };
}

function hasPortalUnsavedWork(){
 if(document.getElementById('tt-ops-root'))return false;
 if(visualEditorInst?.isActive?.())return true;
 if($('tt-design-studio')&&!$('tt-design-studio').hidden)return true;
 if($('p4-request')?.open&&String($('p4-request-text')?.value||'').trim())return true;
 if($('tt-contact-modal')?.open&&String($('tt-contact-msg')?.value||'').trim())return true;
 if($('tt-hotel-edit-dialog')?.open)return true;
 const openDlgs=document.querySelectorAll('dialog[open]');
 for(const dlg of openDlgs){
  if(['p4-manual','p4-raw','tt-install-guide','tt-role-perms-modal'].includes(dlg.id))continue;
  const inputs=dlg.querySelectorAll('input:not([type="hidden"]):not([type="password"]):not([type="file"]),textarea');
  for(const inp of inputs){
   if(String(inp.value||'').trim())return true;
  }
 }
 if(routeFrom().view==='stay'){
  const q=String($('query')?.value||'').trim();
  const marginVal=Number($('margin')?.value||0);
  const kidsVal=Number($('kids')?.value||0);
  if(q||marginVal>0||kidsVal>0)return true;
 }
 return false;
}

function getPortalUnrecoverableReason(){
 if(document.getElementById('tt-ops-root'))return null;
 try{
  const fileInputs=document.querySelectorAll('input[type="file"]');
  for(const inp of fileInputs){
   if(inp?.files&&inp.files.length>0){
    return 'Tệp ảnh/chứng từ đang chọn chưa tải lên sẽ không giữ được sau khi cập nhật.';
   }
  }
 }catch(_){}
 if(visualEditorInst?.isActive?.()){
  return 'Thay đổi chưa xuất bản trong Trình chỉnh sửa trực quan không thể tự lưu tạm — nên bấm "Ở lại để lưu" trước.';
 }
 return null;
}

function capturePortalPwaDraft(){
 if(document.getElementById('tt-ops-root'))return null;
 const r=routeFrom();
 const hs=benchmarkHub?.getState?.()||null;
 const stayForm=capturePortalStayFormDraft();
 const contactDraft=$('tt-contact-modal')?.open
  ? {
     open:true,
     msg:String($('tt-contact-msg')?.value||''),
     ticketDate:String($('tt-tk-date')?.value||''),
     ticketAdults:String($('tt-tk-adults')?.value||''),
     ticketChildren:String($('tt-tk-children')?.value||''),
     ticketHeight:String($('tt-tk-height')?.value||''),
     ticketNote:String($('tt-tk-note')?.value||'')
    }
  : null;
 return {
  route:{view:r.view||'hub',id:r.id||'',index:r.index??null},
  filters:{...filters},
  hubState:hs?{
   tab:hs.tab||'hotels',
   selectedId:hs.selectedId||null,
   ticketSelectedId:hs.ticketSelectedId||null,
   selectedItemKind:hs.selectedItemKind||null,
   detailView:hs.detailView||'rates',
   q:hs.q||'',
   province:hs.province||''
  }:null,
  stayForm,
  contactDraft,
  ctvHubOpen:Boolean($('tt-ctv-hub')&&!$('tt-ctv-hub').hidden),
  designStudioOpen:Boolean($('tt-design-studio')&&!$('tt-design-studio').hidden),
  scrollY:window.scrollY||document.documentElement.scrollTop||0,
  leftScrollTop:captureLeftScroll()
 };
}

function registerPortalPwaDraftBridge(){
 loadPwaDraftBridge().then(b=>{
  if(!b)return;
  if(typeof b.setPwaDraftContextGetter==='function'){
   b.setPwaDraftContextGetter(getPortalDraftScope);
  }
  if(typeof b.registerPwaDraftProvider==='function'){
   b.registerPwaDraftProvider('ctv_portal',{
    hasUnsavedWork:hasPortalUnsavedWork,
    hasUnrecoverableItems:getPortalUnrecoverableReason,
    capture:capturePortalPwaDraft,
    clear:()=>{
     const toast=$('tt-pwa-restore-toast');
     if(toast)toast.remove();
    }
   });
  }
  if(isPortalUnlocked()&&list.length>0)tryRestorePwaPortalSnapshot();
 }).catch(()=>{});
}
registerPortalPwaDraftBridge();

function resetPortalStayFormDefaults(){
 if($('query'))$('query').value='';
 if($('units'))$('units').value='1';
 if($('adults'))$('adults').value='2';
 if($('kids'))$('kids').value='0';
 fitSummary();
 if($('margin'))$('margin').value='0';
 Object.assign(filters,{q:'',area:'',region:'',stars:'',kind:''});
}

function tryRestorePwaPortalSnapshot(){
 if(pwaPortalSnapshotRestoredOnce||isKlvEntryMode()||document.getElementById('tt-ops-root'))return false;
 const b=getPwaDraftBridgeSync();
 if(!b||typeof b.peekRestorablePwaSnapshot!=='function')return false;
 const scope=getPortalDraftScope();
 const found=b.peekRestorablePwaSnapshot({scopeOverride:scope});
 if(!found||!found.record)return false;
 const drafts=found.record.drafts||{};
 const portalDraft=drafts.ctv_portal;
 const reqDraft=drafts.pilot5_request_modal;
 if(!portalDraft&&!reqDraft)return false;
 pwaPortalSnapshotRestoredOnce=true;
 b.consumeRestorablePwaSnapshot?.({scopeOverride:scope});

 let fallbackReason='';
 if(portalDraft?.designStudioOpen&&!canAccessDesign()){
  fallbackReason='Đã cập nhật phiên bản mới. Quyền truy cập mục quản trị trước đó đã thay đổi, hệ thống đưa bạn về trang gần nhất còn quyền.';
 }
 if(portalDraft?.filters&&typeof portalDraft.filters==='object'){
  Object.assign(filters,{
   q:String(portalDraft.filters.q||''),
   area:String(portalDraft.filters.area||''),
   region:String(portalDraft.filters.region||''),
   stars:String(portalDraft.filters.stars||''),
   kind:String(portalDraft.filters.kind||'')
  });
 }
 if(portalDraft?.stayForm&&typeof portalDraft.stayForm==='object'){
  const sf=portalDraft.stayForm;
  if($('query')&&typeof sf.query==='string')$('query').value=sf.query;
  if(stayDatePicker&&sf.ci&&sf.co)stayDatePicker.setRange(sf.ci,sf.co,{silent:true});
  else{
   if($('ci')&&sf.ci)$('ci').value=sf.ci;
   if($('co')&&sf.co)$('co').value=sf.co;
  }
  if($('units')&&sf.units)$('units').value=String(sf.units);
  if($('adults')&&sf.adults)$('adults').value=String(sf.adults);
  if($('kids')&&sf.kids!==undefined)$('kids').value=String(sf.kids);
  fitSummary();
  const sharedInp=$('child-ages-shared');
  if(sharedInp){
   if(typeof sf.childAgesRaw==='string'&&sf.childAgesRaw.trim()){
    sharedInp.value=sf.childAgesRaw.trim();
   }else if(Array.isArray(sf.ages)&&sf.ages.length){
    sharedInp.value=sf.ages.map(v=>String(v||'').trim()).filter(Boolean).join(', ');
   }
   validateStayChildAgesInline();
  }
  if($('market')&&sf.market)$('market').value=sf.market;
  if($('segment')&&sf.segment)$('segment').value=sf.segment;
  if($('margin')&&sf.margin!==undefined)$('margin').value=String(sf.margin);
  if($('margin-type')&&sf.marginType)$('margin-type').value=sf.marginType;
 }
 const targetRoute=portalDraft?.route||{};
 const targetView=routes.includes(targetRoute.view)?targetRoute.view:'hub';
 const targetId=targetRoute.id||null;
 if((targetView==='hotel'||targetView==='stay')&&targetId&&!list.some(x=>x.id===targetId)){
  fallbackReason='Đã cập nhật phiên bản mới. Đường dẫn khách sạn trước đó không còn khả dụng, hệ thống đưa bạn về mục gần nhất.';
  go('hub',null,null,{replace:true});
 }else if(targetView!=='hub'){
  go(targetView,targetId||undefined,targetRoute.index??undefined,{replace:true,keep:true});
 }else{
  ensureBenchmarkHubInstance();
  if(portalDraft?.hubState){
   benchmarkHub?.restoreSnapshot?.({
    hubTab:portalDraft.hubState.tab||'hotels',
    selectedId:portalDraft.hubState.selectedId||null,
    selectedItemKind:portalDraft.hubState.selectedItemKind||null,
    detailView:portalDraft.hubState.detailView||'rates',
    q:portalDraft.hubState.q||'',
    province:portalDraft.hubState.province||''
   });
  }
 }
 if(portalDraft?.scrollY>0)scrollRestore(portalDraft.scrollY);
 if(reqDraft?.requestText&&$('p4-request-text')){
  $('p4-request-text').value=String(reqDraft.requestText);
 }

 const discardDraft=()=>{
  resetPortalStayFormDefaults();
  b.clearPwaDraftsForScope?.(scope);
  go('hub',null,null,{replace:true});
  benchmarkHub?.goHome?.();
 };
 showPortalPwaRestoreToast(
  fallbackReason||'Đã cập nhật, tiếp tục phần đang làm',
  {allowDiscard:!fallbackReason,onDiscard:discardDraft}
 );
 return true;
}

async function renderRoute({restore}={}){
 const seq=++renderSeq;
 if(!source||mode==='live'&&!source.code&&!source.vaultKey){show(null);return;}
 const pendingAtEntry=readPendingDeepLink();
 const r=routeFrom();
 if(r.deepLink&&(!pendingAtEntry||pendingAtEntry.kind!==r.deepLink.kind||pendingAtEntry.id!==r.deepLink.id)){
  const curSt=benchmarkHub?.getState?.();
  const curActive=curSt?.selectedId||curSt?.ticketSelectedId||null;
  if(curActive!==r.deepLink.id)savePendingDeepLink(r.deepLink);
 }
 const effectiveView=(r.deepLink||readPendingDeepLink())?'hub':r.view;
 show(effectiveView);
 if(effectiveView!=='hotel')while(detachImages.length)detachImages.pop()();
 if(effectiveView==='hub'){
  ensureBenchmarkHubInstance();
  const prevWinY=window.scrollY||0;
  benchmarkHub?.setData({hotels:list,siteContent});
  const hasPendingDl=Boolean(readPendingDeepLink());
  if(!hasPendingDl&&list.length>0&&!pwaPortalSnapshotRestoredOnce){
   if(tryRestorePwaPortalSnapshot()){
    appStateRestoredOnce=true;
    return;
   }
  }
  if(!appStateRestoredOnce&&list.length>0){
   appStateRestoredOnce=true;
   const savedSnap=!hasPendingDl&&shouldRestoreSavedState(location.hash)?readAppState():null;
   if(savedSnap){
    if(savedSnap.stay){
     if(savedSnap.stay.from&&$('p4-from'))$('p4-from').value=savedSnap.stay.from;
     if(savedSnap.stay.to&&$('p4-to'))$('p4-to').value=savedSnap.stay.to;
     if(savedSnap.stay.rooms&&$('p4-rooms'))$('p4-rooms').value=String(savedSnap.stay.rooms);
     if(savedSnap.stay.adults&&$('p4-adults'))$('p4-adults').value=String(savedSnap.stay.adults);
     if(typeof savedSnap.stay.ages==='string'&&$('p4-ages'))$('p4-ages').value=savedSnap.stay.ages;
     if(savedSnap.stay.market&&$('p4-market'))$('p4-market').value=savedSnap.stay.market;
     if(savedSnap.stay.segment&&$('p4-segment'))$('p4-segment').value=savedSnap.stay.segment;
    }
    if(savedSnap.route&&savedSnap.route!=='hub'&&routes.includes(savedSnap.route)){
     go(savedSnap.route,savedSnap.routeArg||undefined,undefined,{replace:true});
     if(savedSnap.scrollY>0)setTimeout(()=>scrollRestore(savedSnap.scrollY),280);
     return;
    }
    pendingRestoreScroll={scrollY:savedSnap.scrollY||0,leftScrollTop:savedSnap.leftScrollTop||0};
    benchmarkHub?.restoreSnapshot(savedSnap);
    if(savedSnap.leftScrollTop>0){
     requestAnimationFrame(()=>{
      const leftEl=document.querySelector('#tt-benchmark-hub .tt-split-left');
      if(leftEl)leftEl.scrollTop=savedSnap.leftScrollTop;
     });
    }
    if(savedSnap.scrollY>0&&!savedSnap.selectedId){
     setTimeout(()=>{
      const y=pendingRestoreScroll?.scrollY||0;
      pendingRestoreScroll=null;
      if(y>0)scrollRestore(y);
     },180);
    }
   }
  }else if(Number.isFinite(restore?.scroll)&&restore.scroll>0){
   scrollRestore(restore.scroll);
  }else if(prevWinY>0){
   scrollRestore(prevWinY);
  }
  if(readPendingDeepLink()){
   tryConsumePendingDeepLink();
  }else if(r.id&&!r.deepLink){
   benchmarkHub?.openHotel(r.id);
  }
 }
 if(effectiveView!=='hub'&&appStateRestoredOnce){
  persistCurrentViewState({route:effectiveView,routeArg:r.id||''});
 }
 if(effectiveView==='catalog'||effectiveView==='voucher')renderDirectory(effectiveView==='voucher');
 if(effectiveView==='stay'){
  const h=list.find(x=>x.id===r.id);
  $('p4-selected').textContent=h?'Đang tra cho '+h.hotelName:'Chọn khách sạn hoặc tìm một điểm đến.';
  if(h)$('query').value=h.hotelName;
  if(quoteView)renderQuotes(quoteView);
  else $('p4-quotes').replaceChildren();
 }
 if(effectiveView==='hotel'){
  const h=list.find(x=>x.id===r.id);
  if(!h){$('p4-name').textContent='Không tìm thấy khách sạn';$('p4-programs').replaceChildren();$('p4-place').textContent='';$('p4-updated').textContent='';$('p4-original').hidden=true;$('p4-to-stay').disabled=true;return;}
  $('p4-to-stay').disabled=false;
  if(data?.id!==h.id){$('p4-name').textContent=h.hotelName;$('p4-place').textContent=h.province;$('p4-updated').textContent='';$('p4-original').hidden=true;$('p4-programs').replaceChildren(node('p','Đang tải bảng giá…','p4note'));}
  try{
   const item=data?.id===r.id&&(stale||data===source.cache?.get(r.id))?data:await source.detail(r.id);
   if(seq!==renderSeq)return;data=item;showDetail(item,restore??{});if(!restore)$('p4-name').focus({preventScroll:true});
  }catch(e){
   if(seq!==renderSeq)return;if(e.status===401){expire();return;}
   $('p4-programs').replaceChildren(node('p','Chưa đọc được bảng giá. Kiểm tra nguồn hoặc bấm Thử lại.','p4block'));
   status('error','Không đọc được bảng giá khách sạn này.');
  }
 }
 scrollRestore(restore?.scroll);
}
$('p4-select-all').onclick=()=>{$('p4-clipboard').focus();$('p4-clipboard').select();$('p4-clipboard').setSelectionRange(0,$('p4-clipboard').value.length);};
$('p4-copy-request').onclick=()=>copy($('p4-request-text').value);
async function copy(value){
 if(!value)return;
 try{await navigator.clipboard.writeText(value);$('p4-live').textContent='Đã sao chép.';}
 catch{$('p4-clipboard').value=value;$('p4-manual').showModal();$('p4-select-all').click();}
}
function validateStayChildAgesInline(){
 const kids=Math.max(0,Number($('kids')?.value||0));
 const inp=$('child-ages-shared');
 const errEl=$('child-ages-shared-err');
 if(!kids||!inp){
  if(errEl){errEl.textContent='';errEl.hidden=true;}
  return parseChildAgesAndBirthdates('',{expectedCount:0});
 }
 const parsed=parseChildAgesAndBirthdates(inp.value,{expectedCount:kids,checkInDate:$('ci')?.value||''});
 if(errEl){
  if(!parsed.ok){
   errEl.textContent=parsed.errors[0]||'Tuổi bé / Ngày sinh chưa hợp lệ.';
   errEl.hidden=false;
   inp.setAttribute('aria-invalid','true');
  }else{
   errEl.textContent='';
   errEl.hidden=true;
   inp.removeAttribute('aria-invalid');
  }
 }
 return parsed;
}
function fitSummary(){
 const kids=Math.max(0,Number($('kids').value||0));
 const priorRaw=String($('child-ages-shared')?.value||'').trim();
 $('guest-summary').textContent=$('units').value+' phòng · '+$('adults').value+' người lớn'+(kids?' · '+kids+' trẻ':'');
 const wrap=$('age-fields');
 wrap.replaceChildren();
 wrap.hidden=!kids;
 if(!kids)return;
 const l=node('label','Tuổi bé / Ngày sinh','field');
 l.style.gridColumn='1 / -1';
 const x=node('input');
 x.id='child-ages-shared';
 x.type='text';
 x.autocomplete='off';
 x.placeholder=CHILD_AGE_INPUT_PLACEHOLDER;
 x.value=priorRaw;
 x.addEventListener('input',validateStayChildAgesInline);
 x.addEventListener('change',validateStayChildAgesInline);
 const hint=node('span',CHILD_AGE_INPUT_HINT,'p4note');
 hint.style.display='block';
 hint.style.fontSize='12px';
 hint.style.marginTop='4px';
 const err=node('p','','p4note');
 err.id='child-ages-shared-err';
 err.style.color='#b91c1c';
 err.style.margin='4px 0 0';
 err.hidden=true;
 l.append(x,hint,err);
 wrap.append(l);
 validateStayChildAgesInline();
}
for(const s of ['kids','units','adults'])$(s).onchange=fitSummary;
fitSummary();

// Mục 1 & 9: Mount single-box DateRangePicker (preserving proxy #ci & #co without native `required`) + CurrencyMarkupInput for Stay #margin
let stayDatePicker=null;
function setStayDateInlineError(message=''){
 const errEl=$('tt-stay-drp-err');
 const trig=$('tt-stay-drp-host')?.querySelector?.('.tt-drp-trigger');
 const msg=String(message||'').trim();
 if(errEl){
  errEl.textContent=msg;
  errEl.hidden=!msg;
 }
 if(trig){
  if(msg)trig.setAttribute('aria-invalid','true');
  else trig.removeAttribute('aria-invalid');
 }
}
const stayDrpHost=$('tt-stay-drp-host');
if(stayDrpHost){
 const initFrom=localIsoDate(1);
 const initTo=localIsoDate(2);
 const fallbackBox=stayDrpHost.querySelector('.tt-stay-date-fallback');
 if(fallbackBox)fallbackBox.remove();
 stayDatePicker=mountDateRangePicker(stayDrpHost,{
  fromDate:initFrom,
  toDate:initTo,
  fromInputAttrs:{id:'ci'},
  toInputAttrs:{id:'co'},
  onChange:()=>{setStayDateInlineError('');syncDateLabels();validateStayChildAgesInline();}
 });
 const existingErr=$('tt-stay-drp-err');
 if(existingErr)stayDrpHost.append(existingErr);
}else if($('ci')&&$('co')){
 $('ci').removeAttribute('required');
 $('co').removeAttribute('required');
 $('ci').value=localIsoDate(1);
 $('co').value=localIsoDate(2);
 syncDateLabels();
 $('ci').addEventListener('change',()=>{
  setStayDateInlineError('');
  const ciVal=$('ci').value, coVal=$('co').value;
  if(ciVal&&(!coVal||coVal<=ciVal)){
   const next=new Date(Date.parse(ciVal+'T00:00:00Z')+86400000);
   if(Number.isFinite(next.getTime()))$('co').value=next.toISOString().slice(0,10);
  }
  syncDateLabels();
 });
 $('ci').addEventListener('input',()=>{setStayDateInlineError('');syncDateLabels();});
 $('co').addEventListener('change',()=>{setStayDateInlineError('');syncDateLabels();});
 $('co').addEventListener('input',()=>{setStayDateInlineError('');syncDateLabels();});
}
if($('margin')&&$('margin').parentElement){
 const origMargin=$('margin');
 origMargin.type='hidden';
 const marginHost=node('div',undefined,'tt-stay-margin-cmi');
 origMargin.parentElement.append(marginHost);
 mountCurrencyMarkupInput(marginHost,{
  value:Number(origMargin.value||0),
  presets:MARKUP_PRESETS_ROOM,
  placeholder:'0đ',
  ariaLabel:'Cộng lãi khách lẻ',
  onChange:val=>{origMargin.value=String(Math.max(0,Number(val||0)));}
 });
}

// Instant Vietnamese-normalized Autocomplete Dropdown (#query-suggestions: D matches D & Đ)
const queryInput=$('query'), sugBox=$('query-suggestions');
let sugActive=-1;
function closeSuggestions(){
 if(!sugBox)return;
 sugBox.hidden=true;sugBox.replaceChildren();sugActive=-1;
 if(queryInput)queryInput.setAttribute('aria-expanded','false');
}
function renderSuggestions(){
 if(!queryInput||!sugBox)return;
 if(!list.length){closeSuggestions();return;}
 const q=queryInput.value.trim();
 const {provinces,hotels}=suggestCatalog(list,q,{maxProvinces:50,maxHotels:40});
 sugBox.replaceChildren();sugActive=-1;
 if(!provinces.length&&!hotels.length){
  sugBox.append(node('p','Không tìm thấy khách sạn hoặc điểm đến khớp "'+q+'".','tt-sug-empty'));
  sugBox.hidden=false;queryInput.setAttribute('aria-expanded','true');
  return;
 }
 const pickProvince=provName=>{
  queryInput.value=provName;
  closeSuggestions();
  go('stay',null,null,{replace:true,keep:true});
  $('form').requestSubmit();
 };
 const pickHotel=h=>{
  queryInput.value=h.hotelName;
  closeSuggestions();
  go('stay',h.id,null,{replace:true,keep:true});
  $('form').requestSubmit();
 };
 if(provinces.length){
  sugBox.append(node('div','Điểm đến ('+provinces.length+')','tt-sug-group'));
  for(const p of provinces){
   const b=node('button',undefined,'tt-sug-item');b.type='button';b.setAttribute('role','option');b.setAttribute('aria-selected','false');
   b.append(node('strong',p.name),node('small',p.count+' khách sạn'));
   b.onmousedown=e=>{e.preventDefault();pickProvince(p.name);};
   b.onclick=()=>pickProvince(p.name);
   sugBox.append(b);
  }
 }
 if(hotels.length){
  sugBox.append(node('div','Khách sạn gợi ý ('+hotels.length+')','tt-sug-group'));
  for(const h of hotels){
   const b=node('button',undefined,'tt-sug-item');b.type='button';b.setAttribute('role','option');b.setAttribute('aria-selected','false');
   const meta=[h.province,h.stars?h.stars+'★':null].filter(Boolean).join(' · ');
   b.append(node('strong',h.hotelName),node('small',meta||'Times Travel'));
   b.onmousedown=e=>{e.preventDefault();pickHotel(h);};
   b.onclick=()=>pickHotel(h);
   sugBox.append(b);
  }
 }
 sugBox.hidden=false;queryInput.setAttribute('aria-expanded','true');
}
if(queryInput&&sugBox){
 queryInput.addEventListener('focus',()=>renderSuggestions());
 queryInput.addEventListener('input',()=>renderSuggestions());
 queryInput.addEventListener('keydown',e=>{
  if(sugBox.hidden)return;
  const items=[...sugBox.querySelectorAll('.tt-sug-item')];
  if(!items.length)return;
  if(e.key==='ArrowDown'){e.preventDefault();sugActive=(sugActive+1)%items.length;}
  else if(e.key==='ArrowUp'){e.preventDefault();sugActive=(sugActive-1+items.length)%items.length;}
  else if(e.key==='Escape'){closeSuggestions();return;}
  else if(e.key==='Enter'&&sugActive>=0&&items[sugActive]){e.preventDefault();items[sugActive].click();return;}
  else return;
  items.forEach((el,idx)=>el.setAttribute('aria-selected',String(idx===sugActive)));
  items[sugActive]?.scrollIntoView({block:'nearest'});
 });
 document.addEventListener('click',e=>{
  if(!sugBox.hidden&&!e.target.closest('.location-control'))closeSuggestions();
 });
}
function jobFrom(){
 const pickerRange=stayDatePicker&&typeof stayDatePicker.getRange==='function'?stayDatePicker.getRange():null;
 const from=String(pickerRange?.fromDate||$('ci')?.value||'').trim();
 const to=String(pickerRange?.toDate||$('co')?.value||'').trim();
 const rooms=Number($('units').value),adults=Number($('adults').value);
 const kids=Math.max(0,Number($('kids')?.value||0));
 const parsed=validateStayChildAgesInline();
 // STRICT PII FIREWALL (#4): only integer childAgesPublic (0..17) is passed to quoteStay/quoteText
 return {from,to,rooms,adults,ages:parsed.ok?parsed.childAgesPublic:[],childAgesValid:parsed.ok,childAgesErrors:parsed.errors,kids,market:$('market').value,segment:$('segment').value,
  margin:Number($('margin').value),marginType:$('margin-type').value};
}
const dateList=(a,b)=>{
 const end=Date.parse(b),begin=Date.parse(a),len=(end-begin)/864e5;
 return Number.isInteger(len)&&len>0&&len<=31?Array.from({length:len},(_,i)=>new Date(begin+i*864e5).toISOString().slice(0,10)):[];
};
function quoteFor(h,job){
 if(h?.status==='PAUSED_ERROR'||stale)return {offers:[],issues:['Bản giá cũ chưa được đối chiếu lại.']};
 const fn=pricing.quoteStay??pricing.evaluateStay??pricing.calculateStay;
 if(typeof fn!=='function')return {offers:[],issues:['Chưa có bộ tính giá.']};
 return fn(h,job,{allowReference:true});
}
$('form').onsubmit=async e=>{
 e.preventDefault();
 closeSuggestions();
 if(!source)return;
 const seq=++renderSeq, job=jobFrom(),root=$('p4-quotes');
 const dates=dateList(job.from,job.to);job.dates=dates;
 if(!job.from||!job.to){
  quoteView=null;
  const msg='Vui lòng chọn ngày nhận và trả phòng trước khi tính giá.';
  setStayDateInlineError(msg);
  root.replaceChildren(node('p',msg,'p4block'));
  $('tt-stay-drp-host')?.querySelector?.('.tt-drp-trigger')?.focus?.();
  return;
 }
 if(!dates.length){
  quoteView=null;
  const msg='Ngày trả phải sau ngày nhận. Tối đa 31 đêm mỗi lượt.';
  setStayDateInlineError(msg);
  root.replaceChildren(node('p',msg,'p4block'));
  $('tt-stay-drp-host')?.querySelector?.('.tt-drp-trigger')?.focus?.();
  return;
 }
 setStayDateInlineError('');
 if(job.kids>0&&!job.childAgesValid){quoteView=null;root.replaceChildren(node('p',job.childAgesErrors?.[0]||'Tuổi bé / Ngày sinh chưa hợp lệ.','p4block'));return;}
 const {id}=routeFrom(), q=$('query').value;
 const selected=id&&list.find(x=>id===x.id);
 const pool=selected&&normalize(q)===normalize(selected.hotelName)?[selected]:catalogView(list,{q});
 if(!pool.length){quoteView=null;root.replaceChildren(node('p','Không tìm thấy khách sạn, thử đổi từ khóa.','p4block'));return;}
 const slice=pool.slice(0,15);
 const uncached=slice.filter(h=>!source.cache?.has(h.id));
 root.replaceChildren(node('p',uncached.length?'Đang tải bảng giá ('+uncached.length+' khách sạn) và tính từng đêm…':'Đang tính giá từng đêm…','p4block'));
 if(uncached.length)setLoading(true,'Đang tra cứu bảng giá cho '+slice.length+' khách sạn…');
 const reports=[];
 try{
  let loadedMap=new Map();
  if(typeof source.batchDetail==='function'){
   loadedMap=await source.batchDetail(slice.map(h=>h.id));
  }else{
   for(let i=0;i<slice.length;i+=4){
    const facts=await Promise.all(slice.slice(i,i+4).map(async h=>{
     try{return [h.id,await source.detail(h.id)];}
     catch(err){if(seq===renderSeq&&err.status===401)expire();return [h.id,null];}
    }));
    for(const [hid,prod] of facts)if(prod)loadedMap.set(hid,prod);
   }
  }
  if(seq!==renderSeq)return;
  for(const h of slice){
   const d=loadedMap.get(h.id);
   if(d)reports.push([d,quoteFor(d,job)]);
   else reports.push([h,{offers:[],issues:['Chưa đọc được bảng giá chi tiết. Bấm Thử lại hoặc Xem bảng giá đầy đủ.']}]);
  }
 }catch(err){
  if(seq!==renderSeq)return;
  if(err?.status===401){expire();return;}
  if(err?.message==='REV_CHANGED'){
   await refresh(true);
   return;
  }
  for(const h of slice)reports.push([h,{offers:[],issues:['Không kết nối được nguồn giá.']}]);
 }finally{setLoading(false);}
 quoteView={reports,job,limited:pool.length>15,expanded:new Set(slice.length===1?[slice[0].id]:[])};
 renderQuotes(quoteView);
};
const offerTotal=o=>o?.guestTotal??o?.totalWithMargin??o?.total??o?.customerTotal;
const offerBase=o=>o?.baseTotal??o?.ctvTotal??o?.base??o?.total;
const offerMargin=o=>o?.markupTotal??o?.marginTotal??o?.markup??o?.margin??0;
const offerNights=o=>o?.nights??o?.nightly??[];
const conditions=(o,h)=>o.program??h.programs?.find(p=>p.id===o.programId)??(Number.isInteger(o.programIndex)?h.programs?.[o.programIndex]:null);
const textOf=x=>typeof x==='string'?x:x?.message||x?.date&&('Đêm '+viDate(x.date)+' cần kiểm tra')||x?.code||'Cần xác nhận điều kiện giá.';
function offerUnitInfo(o){
 const u=String(o?.unit||offerNights(o)?.[0]?.unit||'VND/room/night');
 if(u==='VND/villa/night')return {col:'Đơn giá / 1 villa / đêm',short:'villa',suffix:'/villa/đêm'};
 if(u==='VND/person/night')return {col:'Đơn giá / 1 khách / đêm',short:'khách',suffix:'/khách/đêm'};
 return {col:'Đơn giá / 1 phòng / đêm',short:'phòng',suffix:'/phòng/đêm'};
}
function offerText(h,o,job){
 const p=conditions(o,h);const ui=offerUnitInfo(o);const nights=offerNights(o);
 const arr=[h.demo?'BẢN THỬ · KHÔNG GỬI KHÁCH':'',h.hotelName,(o.room??o.roomName??'Hạng phòng')+' · '+job.rooms+' '+ui.short,
  `Nhận ${viDate(job.from)} · trả ${viDate(job.to)} · ${job.dates.length} đêm`].filter(Boolean);
 for(const n of nights){
  const unitAmt=n.perUnitCustomer??n.customer??n.guestTotal??n.guestPrice??n.totalWithMargin??n.customerPrice;
  if(Number.isSafeInteger(unitAmt))arr.push(viDate(n.date)+': '+formatPrice(unitAmt)+ui.suffix);
 }
 const multLabel=job.rooms>1?` (${job.rooms} ${ui.short} × ${nights.length||job.dates.length} đêm)`:` (${nights.length||job.dates.length} đêm)`;
 arr.push((o.surchargeUnconfirmed?'Tổng tiền phòng cơ bản':'Tổng giá báo khách')+multLabel+': '+formatPrice(offerTotal(o)));
 if(o.surchargeUnconfirmed)arr.push('Lưu ý: Chưa gồm phụ thu cần xác nhận.');
 const include=o.includes??(p?.includes||[]).filter(x=>!x?.scope||x.scope==='COMMON');
 const extra=o.appliedPolicy??o.surchargeNotes??[...(o.children??[]),...(o.surcharges??[])];
 if(include.length)arr.push('Bao gồm:',...include.map(lineText).filter(Boolean));
 if(extra.length)arr.push('Phụ thu đã áp dụng:',...extra.map(x=>typeof x==='string'?x:x?.text||'').filter(x=>x&&publicText(x)));
 arr.push(CLOSING);return arr.join('\n');
}
function showTicketRequest(bundle){
 if(!bundle||!bundle.draft)return;
 if($('request-title'))$('request-title').textContent='Soạn & gửi yêu cầu hỏi vé';
 $('p4-request-text').value=bundle.text||'';
 document.dispatchEvent(new CustomEvent('times-request-draft',{detail:{
  demo:false,
  ...bundle.draft,
  directory:siteContent?.directory||DEFAULT_COMPANY_DIRECTORY
 }}));
 $('p4-request').showModal();
}
function showRequest(h,job,room,issues,programKey){
 if($('request-title'))$('request-title').textContent='Soạn & gửi yêu cầu kiểm tra phòng';
 const productKind=inferProductKindForLink(h);
 const productUrl=buildCanonicalProductUrl(productKind,h?.id||'');
 const baseNotes=draftRequest(h,job,room,issues);
 const notes=productUrl?`${baseNotes}\nLink bảng giá: ${productUrl}`:baseNotes;
 $('p4-request-text').value=notes;
 document.dispatchEvent(new CustomEvent('times-request-draft',{detail:{
  demo:h.demo===true,hotelPublicId:h.id,hotelName:h.hotelName||'',productKind,productUrl,directory:siteContent?.directory||DEFAULT_COMPANY_DIRECTORY,programKey:programKey||'',roomName:room||'',roomCount:job.rooms,checkIn:job.from,checkOut:job.to,
  adults:job.adults,childrenAges:job.ages||[],market:job.market,segment:job.segment,notes:issues.join('; ').slice(0,380)
 }}));
 $('p4-request').showModal();
}
function addInventory(container,h,job,room){
 if(h.hasVerifiedInventory!==true)return;
 const p=node('p','', 'p4note');p.setAttribute('role','status');
 const b=button('Kiểm tra quỹ',async()=>{
  b.disabled=true;p.textContent='Đang đối chiếu quỹ theo đêm…';
  try{
   const payload=await source.inventory(h.id,{...job,room});
   const r=inventoryState(payload,job.dates,job.rooms);
   if(r.status==='hidden'){b.hidden=true;p.textContent='';return;}
   const label={available:'Đủ quỹ theo nguồn đã xác minh',stop:'Có đêm dừng bán',short:'Có đêm không đủ quỹ',unknown:'Cần kiểm lại quỹ'};
   p.textContent=label[r.status]+': '+r.nights.map(x=>viDate(x.date)+' '+({available:'đủ',stop:'dừng bán',short:'thiếu',unknown:'chưa rõ'})[x.status]).join(' · ');
  }catch(e){if(e.status===401){expire();return;}p.textContent='Chưa kiểm được nguồn quỹ.';}
  finally{b.disabled=false;}
 });
 if(stale)b.disabled=true;
 container.append(b,p);
}
const staySelectedRoomMap=new Map();
function staySelectionScopeKey(hotelId,job){
 return `${String(hotelId||'').trim()}::${String(job?.from||'').trim()}::${String(job?.to||'').trim()}`;
}
function getStayScopeSelectionMap(hotelId,job){
 const scopeKey=staySelectionScopeKey(hotelId,job);
 let m=staySelectedRoomMap.get(scopeKey);
 if(!m){
  m=new Map();
  staySelectedRoomMap.set(scopeKey,m);
 }
 return m;
}
function computeStayOptionPrices(o,job,nightsCount){
 const roomsNum=Math.max(1,Number(job?.rooms)||1);
 const nights=offerNights(o);
 const effectiveNights=Math.max(1,Number(o?.packageNights||nights.length||nightsCount||1));
 const rawOfferTotal=Number(offerTotal(o)||0);
 let perRoomTotal=Math.round(rawOfferTotal/roomsNum);
 if(nights.length>0&&nights.every(n=>Number.isSafeInteger(n?.perUnitCustomer??n?.customer??n?.customerPrice))){
  const sumUnit=nights.reduce((acc,n)=>{
   if(Number.isSafeInteger(n?.perUnitCustomer))return acc+n.perUnitCustomer;
   return acc+Math.round(Number(n?.customer??n?.customerPrice??0)/roomsNum);
  },0);
  if(Number.isSafeInteger(sumUnit)&&sumUnit>0)perRoomTotal=sumUnit;
 }
 const totalPrice=Number.isSafeInteger(perRoomTotal)&&perRoomTotal>0?perRoomTotal:rawOfferTotal;
 const nightlyPrice=Math.round(totalPrice/effectiveNights);
 return {totalPrice,nightlyPrice};
}
function buildStayRoomOptionRecord(hotel,o,p,job,nightsCount){
 const hotelId=String(hotel?.id||'').trim();
 const programId=String(p?.id??o?.programId??'').trim();
 const programTitle=cleanUi(p?.title??o?.programTitle??'');
 const roomName=String(o?.room??o?.roomName??'Hạng phòng').trim();
 const {totalPrice,nightlyPrice}=computeStayOptionPrices(o,job,nightsCount);
 const optionKey=`${hotelId}::${programId||programTitle}::${roomName}::${totalPrice}`;
 return {
  optionKey,
  roomName,
  programTitle,
  programId,
  totalPrice,
  nightlyPrice,
  roomsCount:1,
  roomObj:o
 };
}
function openStayHotelQuote(hotel,job,{initialTab='quote',markupPerNight=null,selectedRoomOptions=[],searchedRoomsCount=null}={}){
 const detail=source?.cache?.get?.(hotel.id)||hotel;
 const launchStayQuote=openClientQuoteModal;
 const cleanSelectedRooms=Array.isArray(selectedRoomOptions)?selectedRoomOptions.filter(Boolean):[];
 const searchedRooms=Number.isInteger(searchedRoomsCount)&&searchedRoomsCount>0?searchedRoomsCount:Math.max(1,Number(job?.rooms)||1);
 const mode=initialTab==='combo'?'combo':'stay';
 launchStayQuote({
  hotel,
  detail,
  hotels:Array.isArray(list)?list:[],
  loadDetail:id=>(typeof source?.detail==='function'?source.detail(id):null),
  initialTab,
  initial:{
   mode,
   fromDate:job.from,
   toDate:job.to,
   rooms:job.rooms||1,
   adults:job.adults||2,
   children:Array.isArray(job.ages)?job.ages.length:0,
   childrenAges:Array.isArray(job.ages)?job.ages:[],
   markupPerNight:markupPerNight!==null?markupPerNight:(Number(job.margin)||0),
   selectedRoomOptions:cleanSelectedRooms,
   searchedRoomsCount:searchedRooms,
   comboInitial:{
    selectedRoomOptions:cleanSelectedRooms,
    searchedRoomsCount:searchedRooms
   }
  },
  mediaDoc:source?.mediaCache?.get?.(hotel.id)||null,
  loadMedia:()=>(typeof source?.media==='function'?source.media(hotel.id):null),
  authState:fbUserState,
  assignedSalesEmail:getAssignedSalesEmailForPortal(),
  activeSalesList:getActiveSalesListForPortal(),
  isInternalSalesCheckoutActor:()=>isInternalSalesCheckoutActor(),
  onSalesCheckoutToKlv:handleSalesCheckoutToKlv,
  onCopy:text=>copy(text),
  onSaveQuote:q=>{ctvStore.addSavedQuote(q);applyDesignHeader();syncCtvProfileCloud();},
  onAskSales:hh=>openContactModal(hh)
 });
}
function renderQuotes(view){
 const host=$('p4-quotes');host.replaceChildren();
 const {reports,job}=view;
 const nightsCount=Math.max(1,Number(job.dates?.length||diffCalendarNights(job.from,job.to)||1));
 // Mục 7: GIỮ NGUYÊN 100% THỨ TỰ DANH SÁCH HIỆN TẠI — TUYỆT ĐỐI KHÔNG đẩy khách sạn "Chưa có giá kỳ này" xuống cuối!
 for(const [hotel,out] of reports){
  const opts=(out.offers??out.candidates??out.results??[]).filter(x=>x&&x.ok!==false&&x.eligible!==false&&Number.isSafeInteger(offerTotal(x))&&offerTotal(x)>0);
  const issues=(out.issues??out.reasons??out.blocked??[]).map(textOf).filter(Boolean);
  const active=stale||hotel.status==='PAUSED_ERROR'?[]:opts;
  const valid=active.sort((a,b)=>offerTotal(a)-offerTotal(b));
  const hasPrice=valid.length>0;

  const d=node('section',undefined,'p4block tt-stay-card-v68'+(hasPrice?'':' is-no-rate'));
  d.setAttribute('data-stay-hotel-id',String(hotel.id||''));
  d.setAttribute('data-stay-has-rate',hasPrice?'1':'0');

  const hm=siteContent?.design?.hotelMedia?.[hotel.id]||{};
  const thumbUrl=normalizeMediaUrl(hm.orderedUrls?.[0]||hm.thumbnail||hotel.thumbnail||'');
  const cardTop=node('div',undefined,'tt-stay-card-top'+(thumbUrl?'':' no-thumb'));
  if(!thumbUrl){
   d.classList.add('no-thumb');
   d.setAttribute('data-stay-no-thumb','1');
  }
  let thumbBox=null;
  if(thumbUrl){
   thumbBox=node('div',undefined,'tt-stay-thumb');
   const im=node('img');im.src=thumbUrl;im.alt=hotel.hotelName||'';im.loading='lazy';
   im.onerror=()=>{
    thumbBox?.remove?.();
    cardTop.classList.add('no-thumb');
    d.classList.add('no-thumb');
    d.setAttribute('data-stay-no-thumb','1');
   };
   thumbBox.append(im);
  }

  const infoBox=node('div',undefined,'tt-stay-card-info');
  infoBox.append(
   node('h2',hotel.hotelName,'tt-stay-hotel-name'),
   node('p',[hotel.province,hotel.stars?hotel.stars+'★':null].filter(Boolean).join(' · '),'tt-stay-hotel-meta')
  );

  const priceBox=node('div',undefined,'tt-stay-card-price tt-stay-total-row');
  priceBox.setAttribute('data-stay-total-row','1');
  if(hasPrice){
   const top=valid[0];
   const topUi=offerUnitInfo(top);
   const totalAmt=offerTotal(top);
   const stayQty=job.rooms>1?`${job.rooms} ${topUi.short} · ${nightsCount} đêm`:`${nightsCount} đêm`;
   infoBox.append(node('p',`${top.room??top.roomName??'Hạng phòng phù hợp'} · ${cleanUi(conditions(top,hotel)?.title??top.programTitle??'')}`.replace(/\s*·\s*$/,''),'tt-stay-room-pkg'));
   priceBox.append(
    node('span',`Tổng ${stayQty}: `,'tt-stay-nights-badge tt-quote-headline-sub'),
    node('strong',formatVndDot(totalAmt),'tt-stay-total-amt')
   );
  }else{
   priceBox.append(node('span','Chưa có giá kỳ này','tt-stay-no-rate-pill'));
  }

  const ctaBox=node('div',undefined,'tt-stay-card-cta');
  ctaBox.setAttribute('data-stay-cta-row','1');
  if(hasPrice){
   const calcBtn=button('Tính báo giá',()=>openStayHotelQuote(hotel,job,{initialTab:'quote'}),'action p4primary tt-stay-quote-btn');
   calcBtn.setAttribute('data-stay-action','quote');
   ctaBox.append(calcBtn);
  }else{
   const askBtn=button('Hỏi phòng Sale',()=>openContactModal({...hotel,prefillStay:{fromDate:job.from,toDate:job.to,rooms:job.rooms,adults:job.adults,children:(job.ages||[]).length}}),'action soft tt-stay-quote-btn');
   ctaBox.append(askBtn);
  }

  if(thumbBox)cardTop.append(thumbBox,infoBox,priceBox,ctaBox);
  else cardTop.append(infoBox,priceBox,ctaBox);
  d.append(cardTop);

  // Collapsible "Xem chi tiết" holds nightly breakdown, room options, combo handoff & full sheet link
  const details=node('details',undefined,'tt-stay-details-v68');
  details.open=view.expanded.has(hotel.id);
  const sum=node('summary',hasPrice?`Xem chi tiết (${valid.length} lựa chọn)`:'Xem chi tiết');
  details.append(sum);
  details.ontoggle=()=>{if(details.open)view.expanded.add(hotel.id);else view.expanded.delete(hotel.id);};

  const scopeMap=getStayScopeSelectionMap(hotel.id,job);
  const validOptionByKey=new Map();
  const collectSelectedOptions=()=>{
   const out=[];
   for(const [k] of scopeMap.entries()){
    const rec=validOptionByKey.get(k);
    if(rec)out.push(rec);
   }
   return out;
  };
  const detailActions=node('div',undefined,'p4controls tt-stay-detail-acts');
  const comboBtn=button('Tính combo (giữ nguyên thông tin)',()=>{
   openStayHotelQuote(hotel,job,{
    initialTab:'combo',
    selectedRoomOptions:collectSelectedOptions(),
    searchedRoomsCount:Math.max(1,Number(job?.rooms)||1)
   });
  },'action soft tt-stay-combo-btn');
  comboBtn.setAttribute('data-stay-combo-btn','1');
  const syncComboBtn=()=>{
   const cnt=collectSelectedOptions().length;
   comboBtn.textContent=cnt>0?`Tính combo (${cnt} hạng đã chọn)`:'Tính combo (giữ nguyên thông tin)';
   comboBtn.setAttribute('data-selected-count',String(cnt));
   comboBtn.classList.toggle('is-has-selection',cnt>0);
  };
  detailActions.append(
   comboBtn,
   button('Xem toàn bộ bảng giá',()=>go('hotel',hotel.id,null,{from:'stay'}),'action soft')
  );
  details.append(detailActions);

  if(hasPrice){
   for(const [i,o] of valid.entries()){
    const p=conditions(o,hotel), room=o.room??o.roomName??'Hạng phòng', ui=offerUnitInfo(o);
    const optRec=buildStayRoomOptionRecord(hotel,o,p,job,nightsCount);
    validOptionByKey.set(optRec.optionKey,optRec);
    const isPicked=scopeMap.has(optRec.optionKey);
    if(isPicked)scopeMap.set(optRec.optionKey,optRec);
    const box=node('article',undefined,'p4block tt-stay-opt-card'+(isPicked?' is-selected':''));
    box.setAttribute('data-stay-option-key',optRec.optionKey);
    const optHead=node('div',undefined,'tt-stay-opt-head');
    const titleEl=node('h3',room+' · '+cleanUi(p?.title??o.programTitle??'Chương trình'));
    const pickLabel=node('label',undefined,'tt-stay-room-pick'+(isPicked?' is-checked':''));
    const pickCb=node('input',undefined,'tt-stay-room-check');
    pickCb.type='checkbox';
    pickCb.checked=isPicked;
    pickCb.setAttribute('data-stay-room-check',optRec.optionKey);
    pickCb.setAttribute('aria-label',`Chọn ${room} (${optRec.programTitle||'Chương trình'}) để tính combo`);
    const pickText=node('span',isPicked?'Đã chọn':'Chọn tính combo','tt-stay-room-pick-text');
    pickText.setAttribute('data-stay-room-pick-text','1');
    pickCb.onchange=()=>{
     if(pickCb.checked)scopeMap.set(optRec.optionKey,optRec);
     else scopeMap.delete(optRec.optionKey);
     pickLabel.classList.toggle('is-checked',pickCb.checked);
     box.classList.toggle('is-selected',pickCb.checked);
     pickText.textContent=pickCb.checked?'Đã chọn':'Chọn tính combo';
     syncComboBtn();
    };
    pickLabel.append(pickCb,pickText);
    optHead.append(titleEl,pickLabel);
    box.append(optHead);
    const nights=offerNights(o);
    if(o.packageNights)box.append(node('p','Gói trọn kỳ '+o.packageNights+' đêm','p4note'));
    if(nights.length)appendTable(box,['Đêm lưu trú',ui.col],nights.map(n=>[viDate(n.date),n.perUnitCustomer??n.customer??n.guestTotal??n.guestPrice??n.totalWithMargin??n.customerPrice??n.amount??n.price??null]));
    if(Number(offerMargin(o))>0){box.append(node('p','Giá CTV: '+formatVndDot(offerBase(o))),node('p','Lãi cộng thêm: '+formatVndDot(offerMargin(o))));}
    const totalLbl=job.rooms>1?` (${job.rooms} ${ui.short} × ${nights.length||nightsCount} đêm)`:` (${nights.length||nightsCount} đêm)`;
    box.append(node('p',(o.surchargeUnconfirmed?'Tổng tiền phòng cơ bản':'Tổng giá báo khách')+totalLbl+': '+formatVndDot(offerTotal(o)),'p4total'));
    if(o.surchargeUnconfirmed)box.append(node('p','Chưa gồm phụ thu cần xác nhận. Vui lòng gửi Sales kiểm tra phụ thu trẻ em/thêm người.','p4note'));
    if(Array.isArray(o.appliedPolicy)&&o.appliedPolicy.length){
     for(const note of o.appliedPolicy)box.append(node('p',note,'p4note'));
    }
    if(p)programPanel(box,p,'quote-'+i,[]);
    const c=button('Sao chép báo giá',()=>{if(!stale)copy(offerText(hotel,o,job));},'action p4primary');
    box.append(c,button('Soạn yêu cầu kiểm tra phòng',()=>showRequest(hotel,job,room,[],p?.id??o.programId??'')));
    addInventory(box,hotel,job,room);details.append(box);
   }
  }else{
   const partials=(out.partialOffers||[]).filter(x=>x&&Array.isArray(x.nights)&&x.nights.length);
   if(partials.length&&!stale&&hotel.status!=='PAUSED_ERROR'){
    details.append(node('p','Đã có giá cho các đêm hợp lệ; các đêm thiếu hoặc ngoài kỳ giá cần kiểm tra nên chưa cộng tổng cả chuyến.','p4note'));
    for(const po of partials.slice(0,4)){
     const box=node('article',undefined,'p4block');
     box.append(node('h3',(po.room||'Hạng phòng')+' · '+(po.programTitle||'Chương trình')));
     appendTable(box,['Đêm lưu trú','Đơn giá / phòng / đêm'],po.nights.map(n=>[viDate(n.date),n.needsCheck?'Cần kiểm tra giá':(n.perUnitCustomer??n.customerPrice)]));
     box.append(button('Soạn yêu cầu kiểm tra phòng',()=>showRequest(hotel,job,po.room,['Một số đêm cần kiểm tra giá'],po.programId||'')));
     details.append(box);
    }
   }else{
    details.append(node('p','Chưa có giá tự động cho ngày '+viDate(job.from)+' – '+viDate(job.to)+'.','p4note'));
    for(const iss of [...new Set(issues)].slice(0,6))details.append(node('p',iss,'p4note'));
    details.append(button('Soạn yêu cầu kiểm tra phòng',()=>showRequest(hotel,job,null,issues)));
   }
  }
  syncComboBtn();
  d.append(details);
  host.append(d);
 }
 if(view.limited)host.append(node('p','Đang hiện 15 khách sạn đầu. Gõ tên khách sạn cụ thể trong ô tìm kiếm để tra nhanh hơn.','p4note'));
}
if(!isKlvEntryMode()){
 if(!location.hash)history.replaceState({ctv:true,filters:{...filters},scroll:0},'', '#'+document.body.dataset.entry);
 else if(history.state?.filters)Object.assign(filters,history.state.filters);
}
ensureLayerActionCaptureInstalled({
 onNavigate:({type,target})=>{
  if(type==='hotel'){go('hub');benchmarkHub?.openHotel?.(target);}
  else if(type==='tab'){
   if(target==='stay')go('stay');
   else if(target==='catalog')go('catalog');
   else{go('hub');benchmarkHub?.setTab?.(target);}
  }else if(type==='ticket'){go('hub');benchmarkHub?.openTicket?.(target);}
  else if(type==='landtour'){go('hub');benchmarkHub?.openLandtour?.(target);}
  else if(type==='voucher'){go('hub');benchmarkHub?.setTab?.('voucher');}
  else if(type==='copy'){copy(target);}
 }
});
if(typeof window!=='undefined'){
 window.__ttComboCatalogBridge={
  getHotels:()=>Array.isArray(list)?list:[],
  loadDetail:id=>(typeof source?.detail==='function'?source.detail(id):null),
  getUser:()=>fbUserState,
  getActiveSalesList:()=>getActiveSalesListForPortal(),
  getAssignedSalesEmail:()=>getAssignedSalesEmailForPortal(),
  isInternalSalesCheckoutActor:()=>isInternalSalesCheckoutActor(),
  onSalesCheckoutToKlv:handleSalesCheckoutToKlv
 };
}
if(!isKlvEntryMode()){
 initCtvTetTheme({
  config:siteContent?.design||{},
  onChange:(_st,reason)=>{
   if(reason==='toggle-enabled'||reason==='config-sync'){
    benchmarkHub?.refreshTetSlide?.();
   }
  }
 });
 start();
}
import('./pilot5.js?v=v3.3').then(m=>m.initP5({readGuest:()=>mode==='live'&&!stale?source?.code:null,priceStatus:()=>mode==='live'&&!stale?'Đang đọc được nguồn giá đã duyệt trong phiên này.':'Không có nguồn giá đã xác minh cho phiên này.',onDraft:async d=>{
 if(d.hotelPublicId&&list.some(x=>x.id===d.hotelPublicId))go('stay',d.hotelPublicId);
 else go('stay');
 if(!d.tentativeDates){
  if(stayDatePicker&&d.checkIn&&d.checkOut)stayDatePicker.setRange(d.checkIn,d.checkOut,{silent:true});
  else{if(d.checkIn)$('ci').value=d.checkIn;if(d.checkOut)$('co').value=d.checkOut;}
 }else{
  if(stayDatePicker)stayDatePicker.setRange('','',{silent:true});
  else{$('ci').value='';$('co').value='';}
 }
 syncDateLabels();
 if(d.roomCount)$('units').value=String(d.roomCount);
 if(d.adults)$('adults').value=String(d.adults);
 if(Array.isArray(d.childrenAges)&&d.childrenAges.length<=4)$('kids').value=String(d.childrenAges.length);
 fitSummary();
 if($('child-ages-shared')&&Array.isArray(d.childrenAges)&&d.childrenAges.length){
  $('child-ages-shared').value=d.childrenAges.map(v=>String(v??'').trim()).filter(Boolean).join(', ');
  validateStayChildAgesInline();
 }
 if(d.market)$('market').value=d.market;if(d.segment)$('segment').value=d.segment;
 $('guest-choice').open=true;$('p4-selected').textContent+=' · Bản nháp, chị kiểm tra lại trước khi gửi.';
 }})).catch(()=>{});
