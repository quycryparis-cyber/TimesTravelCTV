import {RequestClient,requestConfig,requestIdOk} from '../src/RequestClient.js';
import {DemoWorkflowClient} from '../src/DemoWorkflowAdapter.js';
import {
 enablePush,
 fetchWebPushConfig,
 registerOpsPushDevice,
 unregisterOpsPushDevice,
 PUSH_TOKEN_STORAGE_KEY
} from '../src/PushManager.js';
import {FirestoreCatalog,SUPER_ADMIN_EMAIL,STAFF_ROLE_LABELS,AUTH_APPROVAL_STATUS,isCtvAccountApproved,canUnlockCtvVault,defaultAdminPermissions,DEFAULT_COMPANY_DIRECTORY,computeRoomNights} from '../src/FirestoreCatalog.js';
import {normalizeDirectoryStaffList} from '../src/utils/StaffDirectoryRules.js';
import {renderCtvDashboard} from '../src/views/CtvDashboard.js';
import {parsePublicTrackQuery,renderPublicTrackRequestView} from '../src/views/CtvHub.js';
import {renderSalesDashboard} from '../src/views/SalesDashboard.js';
import {renderAdminDashboard} from '../src/views/AdminDashboard.js';
import {renderRequestDetailActions} from '../src/views/RequestDetailActions.js';
import {renderChatbot} from '../src/views/Chatbot.js';
import {clearAppState} from '../src/SessionState.js';
import {createCacheStore} from '../src/CacheStore.js';
import {
 getCompanyHotline,
 getCompanyZaloOa,
 getCompanyZaloGroups
} from '../src/utils/CompanyContactsConfig.js';
import {
 shouldShowGatePromoCard,
 renderAuthGatePromoCard,
 resolvePortalAudienceType,
 shouldShowGuestPromoSlide
} from '../src/utils/AuthGatePromoCard.js';

export const PENDING_APPROVAL_MESSAGE='Tài khoản của bạn đã đăng ký thành công và đang chờ Quản trị viên (chị Linh) phê duyệt mở quyền xem bảng giá CTV';
export const PENDING_REG_PROOF_KEY='tt_pending_reg_proof_v1';
export const ROLEPLAY_ACTIVE_KEY='tt_roleplay_active';
export const ROLEPLAY_NONCE_KEY='tt_roleplay_nonce';
const ROLEPLAY_HANDOFF_KEY='tt_roleplay_handoff_v1';
export const OPS_PILOT_PERSONA_KEY='tt_ops_pilot_persona';
export const OPS_PILOT_ENV_KEY='tt_ops_pilot_env';
export const PILOT_SAMPLE_REQUESTS_KEY='tt_pilot_sample_requests_v1';
export const KLV_PENDING_TARGET_KEY='tt_klv_pending_target_v1';
export const PUSH_BOUND_UID_STORAGE_KEY='tt_push_bound_uid_v1';
export const REF_STAFF_CODE_STORAGE_KEY='tt_ref_staff_code_v1';
const KLV_PENDING_MIRROR_KEY='tt_klv_pending_target_mirror_v1';
const PWA_DRAFT_STORE_KEY='tt_pwa_draft_store_v1';
const KLV_TARGET_TTL_MS=30*60*1000;
const REVOKED_QUICK_CODES=new Set(['MAIHAIDANG']);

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

function clearPwaDraftsAndKlvMirrorsSafe(){
 try{globalThis.sessionStorage?.removeItem(KLV_PENDING_TARGET_KEY);}catch(_){}
 try{globalThis.sessionStorage?.removeItem('tt-klv-pending-target');}catch(_){}
 try{globalThis.localStorage?.removeItem(KLV_PENDING_MIRROR_KEY);}catch(_){}
 try{globalThis.localStorage?.removeItem(PWA_DRAFT_STORE_KEY);}catch(_){}
 const b=getPwaDraftBridgeSync();
 if(b&&typeof b.clearAllPwaDraftsOnLogout==='function'){
  try{b.clearAllPwaDraftsOnLogout();}catch(_){}
 }
}

function getActivePilotUidHint(){
 try{
  const u=client?.auth?.currentUser;
  if(u?.uid)return String(u.uid).trim();
 }catch(_){}
 return 'anon';
}

export function parseOpsOrderDeepLinkHash(rawHash=''){
 const m=/^#\/?ops\/order\/([A-Za-z0-9_-]{3,48})(?:[/?#]|$)/i.exec(String(rawHash||'').trim());
 return m?String(m[1]).trim().toUpperCase():'';
}

export function isKlvEntryRoute(){
 try{
  if(typeof document!=='undefined'&&document.documentElement?.dataset?.entry==='klv')return true;
 }catch(_){}
 if(parseOpsOrderDeepLinkHash(globalThis.location?.hash||''))return true;
 return /^\/klv\/?$/i.test(String(globalThis.location?.pathname||''));
}

export function captureKlvTargetFromLocation(uidOverride='',overrides=null){
 try{
  const sp=new URLSearchParams(String(globalThis.location?.search||''));
  const hashOrder=parseOpsOrderDeepLinkHash(globalThis.location?.hash||'');
  const rawOrder=String(overrides?.order??sp.get('order')??hashOrder??'').trim();
  const rawComment=String(overrides?.comment??sp.get('comment')??'').trim();
  const rawTab=String(overrides?.tab??sp.get('tab')??'').trim().toLowerCase();
  const rawRequestId=String(overrides?.requestId??sp.get('requestId')??'').trim();
  const order=/^[A-Za-z0-9_-]{3,48}$/.test(rawOrder)?rawOrder.toUpperCase():'';
  const comment=/^[A-Za-z0-9_-]{3,64}$/.test(rawComment)?rawComment:'';
  const tab=/^[a-z0-9_-]{2,48}$/.test(rawTab)?rawTab:'';
  const requestId=/^[A-Za-z0-9_-]{1,128}$/.test(rawRequestId)?rawRequestId:'';
  const now=Date.now();
  const target={path:'/KLV',order,comment,tab,requestId,ts:now};
  const serialized=JSON.stringify(target);
  globalThis.sessionStorage?.setItem(KLV_PENDING_TARGET_KEY,serialized);
  const uid=String(uidOverride||getActivePilotUidHint()||'anon').trim()||'anon';
  const b=getPwaDraftBridgeSync();
  if(b&&typeof b.saveKlvPendingTargetMirror==='function'){
   b.saveKlvPendingTargetMirror(target,{uid,now,ttlMs:KLV_TARGET_TTL_MS});
  }else{
   try{globalThis.sessionStorage?.setItem('tt-klv-pending-target',serialized);}catch(_){}
   try{
    globalThis.localStorage?.setItem(KLV_PENDING_MIRROR_KEY,JSON.stringify({
     uid,
     target,
     savedAt:now,
     expiresAt:now+KLV_TARGET_TTL_MS
    }));
   }catch(_){}
  }
  return target;
 }catch(_){
  return {path:'/KLV',order:'',comment:'',tab:'',requestId:'',ts:Date.now()};
 }
}

export function readPendingKlvTarget(uidOverride=''){
 const normalizeParsed=(parsed)=>{
  if(!parsed||parsed.path!=='/KLV')return null;
  if(Number.isFinite(parsed.ts)&&Date.now()-parsed.ts>KLV_TARGET_TTL_MS)return null;
  const rawTab=String(parsed.tab||'').trim().toLowerCase();
  const rawRequestId=String(parsed.requestId||'').trim();
  return {
   path:'/KLV',
   order:/^[A-Za-z0-9_-]{3,48}$/.test(String(parsed.order||''))?String(parsed.order).toUpperCase():'',
   comment:/^[A-Za-z0-9_-]{3,64}$/.test(String(parsed.comment||''))?String(parsed.comment):'',
   tab:/^[a-z0-9_-]{2,48}$/.test(rawTab)?rawTab:'',
   requestId:/^[A-Za-z0-9_-]{1,128}$/.test(rawRequestId)?rawRequestId:''
  };
 };
 try{
  const raw=globalThis.sessionStorage?.getItem(KLV_PENDING_TARGET_KEY);
  if(raw){
   const parsed=JSON.parse(raw);
   const norm=normalizeParsed(parsed);
   if(norm)return norm;
   try{globalThis.sessionStorage.removeItem(KLV_PENDING_TARGET_KEY);}catch(_){}
  }
 }catch(_){}
 const expectedUid=String(uidOverride||getActivePilotUidHint()||'anon').trim()||'anon';
 const b=getPwaDraftBridgeSync();
 if(b&&typeof b.readKlvPendingTargetMirror==='function'){
  try{
   const mirrored=b.readKlvPendingTargetMirror({uid:expectedUid});
   const norm=normalizeParsed(mirrored);
   if(norm)return norm;
  }catch(_){}
 }
 try{
  const rawLocal=globalThis.localStorage?.getItem(KLV_PENDING_MIRROR_KEY);
  if(!rawLocal)return null;
  const parsed=JSON.parse(rawLocal);
  const exp=Number(parsed?.expiresAt||0);
  if(!Number.isFinite(exp)||exp<=Date.now()){
   globalThis.localStorage.removeItem(KLV_PENDING_MIRROR_KEY);
   return null;
  }
  const storedUid=String(parsed?.uid||'anon').trim()||'anon';
  if(storedUid!=='anon'&&expectedUid!=='anon'&&storedUid!==expectedUid)return null;
  return normalizeParsed(parsed?.target||null);
 }catch(_){
  try{globalThis.localStorage?.removeItem(KLV_PENDING_MIRROR_KEY);}catch(__){}
  return null;
 }
}

export function isRoleplayTab(){
 try{
  if(globalThis.sessionStorage?.getItem(ROLEPLAY_ACTIVE_KEY)==='1')return true;
 }catch(_){}
 const loc=globalThis.location;
 const combined=String(loc?.search||'')+String(loc?.hash||'');
 return /[?&]roleplay=1(?:&|$|#)/.test(combined);
}

export function detectAndPersistRoleplayFlag(){
 try{
  const loc=globalThis.location;
  const search=String(loc?.search||'');
  const hash=String(loc?.hash||'');
  const hasFlag=/[?&]roleplay=1(?:&|$|#)/.test(search+hash);
  if(hasFlag){
   globalThis.sessionStorage?.setItem(ROLEPLAY_ACTIVE_KEY,'1');
   const sp=new URLSearchParams(search);
   let nonce=String(sp.get('rpNonce')||'').trim();
   if(!nonce&&hash.includes('?')){
    const hsp=new URLSearchParams(hash.slice(hash.indexOf('?')+1));
    nonce=String(hsp.get('rpNonce')||'').trim();
   }
   if(nonce){
    globalThis.sessionStorage?.setItem(ROLEPLAY_NONCE_KEY,nonce);
    if(sp.has('rpNonce')&&typeof globalThis.history?.replaceState==='function'){
     sp.delete('rpNonce');
     const nextQs=sp.toString();
     const cleanUrl=(loc?.pathname||'/')+(nextQs?'?'+nextQs:'')+(hash||'');
     globalThis.history.replaceState(globalThis.history.state,'',cleanUrl);
    }
   }
  }
 }catch(_){}
 return isRoleplayTab();
}

export function extractReferralStaffCodeFromUrl(locOverride=null){
 try{
  const loc=locOverride||globalThis.location;
  const sp=new URLSearchParams(String(loc?.search||''));
  let ref=String(sp.get('ref')||'').trim();
  if(!ref&&String(loc?.hash||'').includes('?')){
   const h=String(loc.hash);
   const hsp=new URLSearchParams(h.slice(h.indexOf('?')+1));
   ref=String(hsp.get('ref')||'').trim();
  }
  const clean=ref.toUpperCase();
  return /^[A-Z0-9_-]{2,32}$/.test(clean)?clean:'';
 }catch(_){
  return '';
 }
}

export function readStoredReferralStaffCode(storage=globalThis.sessionStorage){
 try{
  const raw=String(storage?.getItem?.(REF_STAFF_CODE_STORAGE_KEY)||'').trim().toUpperCase();
  return /^[A-Z0-9_-]{2,32}$/.test(raw)?raw:'';
 }catch(_){
  return '';
 }
}

export function persistReferralStaffCodeFromUrl(locOverride=null,storage=globalThis.sessionStorage){
 const code=extractReferralStaffCodeFromUrl(locOverride);
 if(code){
  try{storage?.setItem?.(REF_STAFF_CODE_STORAGE_KEY,code);}catch(_){}
  return code;
 }
 return readStoredReferralStaffCode(storage);
}

export function readPublicTrackParams(locOverride=null){
 try{
  const rawSearch=typeof locOverride==='string'
   ?locOverride
   :String((locOverride||globalThis.location)?.search||'');
  if(!rawSearch)return null;
  const sp=new URLSearchParams(rawSearch);
  const track=String(sp.get('track')||'').trim();
  const token=String(sp.get('t')||'').trim();
  if(/^[A-Za-z0-9_-]{3,64}$/.test(track)&&/^[A-Za-z0-9_=-]{8,256}$/.test(token)){
   return {track,t:token};
  }
  return null;
 }catch(_){
  return null;
 }
}

export function isPublicTrackRoute(locOverride=null){
 return Boolean(readPublicTrackParams(locOverride));
}

export async function mountPublicTrackOverlayIfNeeded({
 locOverride=null,
 doc=globalThis.document,
 transport=null,
 apiBaseUrl='',
 onBackToPortal=null
}={}){
 const parsed=parsePublicTrackQuery(locOverride);
 if(!parsed||!doc?.body)return null;
 const gate=doc.getElementById('tt-auth-gate');
 if(gate)gate.hidden=true;
 try{doc.body.classList.remove('auth-locked');}catch(_){}
 let overlay=doc.getElementById('tt-public-track-overlay');
 if(!overlay){
  overlay=doc.createElement('section');
  overlay.id='tt-public-track-overlay';
  overlay.className='tt-public-track-overlay';
  overlay.setAttribute('data-public-track-overlay','1');
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-label','Theo dõi hồ sơ Times Travel');
  overlay.style.cssText='position:fixed;inset:0;z-index:9990;overflow-y:auto;background:rgba(15,23,42,0.55);padding:20px 12px;box-sizing:border-box';
  doc.body.appendChild(overlay);
 }
 overlay.hidden=false;
 const closeOverlay=()=>{
  overlay.hidden=true;
  try{overlay.remove();}catch(_){}
  try{
   const loc=locOverride&&typeof locOverride==='object'?locOverride:globalThis.location;
   if(loc&&typeof globalThis.history?.replaceState==='function'){
    const sp=new URLSearchParams(String(loc.search||''));
    sp.delete('track');
    sp.delete('t');
    const qStr=sp.toString();
    const nextUrl=String(loc.pathname||'/')+(qStr?'?'+qStr:'')+String(loc.hash||'');
    globalThis.history.replaceState(globalThis.history.state,'',nextUrl);
   }
  }catch(_){}
  if(typeof onBackToPortal==='function'){
   try{onBackToPortal();}catch(_){}
  }
 };
 const inner=doc.createElement('div');
 inner.className='tt-public-track-overlay-inner';
 inner.style.cssText='max-width:720px;margin:0 auto;display:flex;flex-direction:column;gap:8px';
 const topBar=doc.createElement('div');
 topBar.className='tt-public-track-overlay-bar';
 topBar.style.cssText='display:flex;justify-content:flex-end';
 const closeBtn=doc.createElement('button');
 closeBtn.type='button';
 closeBtn.className='action soft tt-public-track-close-btn';
 closeBtn.setAttribute('data-public-track-close','1');
 closeBtn.textContent='Đóng / Xem bảng giá';
 closeBtn.onclick=closeOverlay;
 topBar.appendChild(closeBtn);
 const hostEl=doc.createElement('div');
 hostEl.id='tt-public-track-host';
 inner.append(topBar,hostEl);
 overlay.replaceChildren(inner);
 const effectiveTransport=typeof transport==='function'
  ?transport
  :(typeof initOpts?.fetcher==='function'?initOpts.fetcher:globalThis.fetch);
 const viewHandle=await renderPublicTrackRequestView(hostEl,{
  requestCode:parsed.requestCode,
  trackToken:parsed.trackToken,
  transport:effectiveTransport,
  apiBaseUrl,
  onBackToPortal:closeOverlay,
  doc
 });
 return {
  overlay,
  host:hostEl,
  requestCode:parsed.requestCode,
  trackToken:parsed.trackToken,
  close:closeOverlay,
  viewHandle
 };
}

export async function unsubscribeLocalPushSubscriptionSafe({nav=globalThis.navigator,timeoutMs=1500}={}){
 try{
  if(!nav?.serviceWorker?.ready)return false;
  let timer=null;
  const reg=await Promise.race([
   nav.serviceWorker.ready.catch(()=>null),
   new Promise(resolve=>{
    timer=setTimeout(()=>resolve(null),Math.max(200,Number(timeoutMs)||1500));
    if(typeof timer?.unref==='function')timer.unref();
   })
  ]);
  if(timer)clearTimeout(timer);
  const sub=await reg?.pushManager?.getSubscription?.().catch(()=>null);
  if(sub&&typeof sub.unsubscribe==='function'){
   const ok=await sub.unsubscribe().catch(()=>false);
   return ok!==false;
  }
  return false;
 }catch(_){
  return false;
 }
}

export async function performOfflineSafePushLogout({
 idToken='',
 firebaseApp=null,
 fetcher=null,
 nav=globalThis.navigator,
 storage=globalThis.localStorage,
 unregisterFn=unregisterOpsPushDevice,
 timeoutMs=2500
}={}){
 let serverUnregistered=false;
 let localUnsubscribed=false;
 const isOffline=nav?.onLine===false;
 if(!isOffline&&typeof unregisterFn==='function'){
  let timer=null;
  try{
   const unregRes=await Promise.race([
    unregisterFn({
     idToken,
     firebaseApp,
     ...(typeof fetcher==='function'?{fetcher}:{}),
     ...(storage?{storage}:{})
    }).catch(()=>null),
    new Promise(resolve=>{
     timer=setTimeout(()=>resolve(null),Math.max(300,Number(timeoutMs)||2500));
     if(typeof timer?.unref==='function')timer.unref();
    })
   ]);
   serverUnregistered=Boolean(unregRes?.unregistered);
  }catch(_){}
  finally{
   if(timer)clearTimeout(timer);
  }
 }
 if(isOffline||!serverUnregistered){
  localUnsubscribed=await unsubscribeLocalPushSubscriptionSafe({nav});
 }
 try{storage?.removeItem?.(PUSH_BOUND_UID_STORAGE_KEY);}catch(_){}
 try{storage?.removeItem?.(PUSH_TOKEN_STORAGE_KEY);}catch(_){}
 return {ok:true,offline:isOffline,serverUnregistered,localUnsubscribed};
}

export async function reconcilePushOwnershipOnLogin({
 uid='',
 isOpsEligible=false,
 idToken='',
 firebaseApp=null,
 vapidKey='',
 nav=globalThis.navigator,
 notifications=globalThis.Notification,
 storage=globalThis.localStorage,
 fetcher=null,
 registerFn=registerOpsPushDevice,
 enablePushFn=enablePush,
 resolveVapidFn=null
}={}){
 const cleanUid=String(uid||'').trim();
 const prevBoundUid=(()=>{try{return String(storage?.getItem?.(PUSH_BOUND_UID_STORAGE_KEY)||'').trim();}catch(_){return '';}})();
 const storedToken=(()=>{try{return String(storage?.getItem?.(PUSH_TOKEN_STORAGE_KEY)||'').trim();}catch(_){return '';}})();

 if(!isOpsEligible){
  if(prevBoundUid||storedToken){
   const localUnsubscribed=await unsubscribeLocalPushSubscriptionSafe({nav});
   try{storage?.removeItem?.(PUSH_BOUND_UID_STORAGE_KEY);}catch(_){}
   try{storage?.removeItem?.(PUSH_TOKEN_STORAGE_KEY);}catch(_){}
   return {ok:true,action:'unsubscribed_non_ops',localUnsubscribed};
  }
  return {ok:true,action:'noop_non_ops',localUnsubscribed:false};
 }

 if(!cleanUid){
  return {ok:false,action:'missing_uid'};
 }
 if(prevBoundUid&&prevBoundUid===cleanUid){
  return {ok:true,action:'already_bound',uid:cleanUid};
 }

 const ownerChanged=Boolean(prevBoundUid&&prevBoundUid!==cleanUid);
 const permissionGranted=notifications?.permission==='granted';
 if(!ownerChanged&&!storedToken&&!permissionGranted){
  return {ok:true,action:'noop_ungranted',uid:cleanUid};
 }

 const ua=String(nav?.userAgent||'');
 const platform=/iPhone|iPad|iPod/i.test(ua)?'ios':(/Android/i.test(ua)?'android':'web');

 if(storedToken&&idToken&&typeof registerFn==='function'){
  try{
   const regRes=await registerFn({
    token:storedToken,
    platform,
    deviceName:'Times Travel App',
    idToken,
    ...(typeof fetcher==='function'?{fetcher}:{}),
    ...(storage?{storage}:{})
   });
   if(regRes?.ok===true){
    try{storage?.setItem?.(PUSH_BOUND_UID_STORAGE_KEY,cleanUid);}catch(_){}
    return {ok:true,action:'rebound_existing_token',uid:cleanUid};
   }
  }catch(_){}
 }

 if(permissionGranted&&firebaseApp&&typeof enablePushFn==='function'){
  try{
   const effectiveVapid=String(vapidKey||'').trim()
    ||(typeof resolveVapidFn==='function'?String(await resolveVapidFn(idToken)||'').trim():'');
   if(effectiveVapid){
    const enRes=await enablePushFn({
     firebaseApp,
     vapidKey:effectiveVapid,
     register:input=>registerFn({
      ...input,
      idToken,
      ...(typeof fetcher==='function'?{fetcher}:{}),
      ...(storage?{storage}:{})
     }),
     deviceName:'Times Travel App',
     nav,
     notifications,
     storage
    });
    if(enRes?.ok===true){
     try{storage?.setItem?.(PUSH_BOUND_UID_STORAGE_KEY,cleanUid);}catch(_){}
     return {ok:true,action:'rebound_fresh_token',uid:cleanUid};
    }
   }
  }catch(_){}
 }

 if(ownerChanged||storedToken){
  const localUnsubscribed=await unsubscribeLocalPushSubscriptionSafe({nav});
  try{storage?.removeItem?.(PUSH_BOUND_UID_STORAGE_KEY);}catch(_){}
  try{storage?.removeItem?.(PUSH_TOKEN_STORAGE_KEY);}catch(_){}
  return {ok:true,action:'revoked_stale_owner',localUnsubscribed};
 }
 return {ok:true,action:'noop_pending_rebind',uid:cleanUid};
}

export function handleServiceWorkerPushMessage(data,{
 win=globalThis.window,
 navigateOrder=null,
 navigateCtvRequest=null
}={}){
 if(!data||typeof data!=='object')return {handled:false};
 const msgType=String(data.type||'').trim();
 if(msgType==='TT_PUSH_ARRIVED'){
  const detail={
   ttView:String(data.ttView||'').trim(),
   eventType:String(data.eventType||data.eventKind||'').trim(),
   requestId:String(data.requestId||'').trim(),
   requestCode:String(data.requestCode||data.shortCode||'').trim().toUpperCase(),
   orderCode:String(data.orderCode||'').trim().toUpperCase()
  };
  try{
   if(win&&typeof win.dispatchEvent==='function'&&typeof (win.CustomEvent||globalThis.CustomEvent)==='function'){
    const EvCtor=win.CustomEvent||globalThis.CustomEvent;
    win.dispatchEvent(new EvCtor('tt:push-arrived',{detail}));
   }
  }catch(_){}
  return {handled:true,type:'TT_PUSH_ARRIVED',detail};
 }
 if(msgType==='TT_PUSH_OPEN_CTV_REQUEST'){
  const rawReqId=String(data.requestId||'').trim();
  const requestId=/^[A-Za-z0-9_-]{1,128}$/.test(rawReqId)?rawReqId:'';
  const rawCode=String(data.requestCode||data.shortCode||'').trim().toUpperCase();
  const requestCode=/^[A-Za-z0-9_-]{1,64}$/.test(rawCode)?rawCode:'';
  const detail={requestId,requestCode};
  captureKlvTargetFromLocation('',{tab:'ctv_requests',requestId});
  try{
   if(win&&typeof win.dispatchEvent==='function'&&typeof (win.CustomEvent||globalThis.CustomEvent)==='function'){
    const EvCtor=win.CustomEvent||globalThis.CustomEvent;
    win.dispatchEvent(new EvCtor('tt:open-ctv-request',{detail}));
   }
  }catch(_){}
  if(typeof navigateCtvRequest==='function'){
   navigateCtvRequest(requestId,requestCode);
  }
  return {handled:true,type:'TT_PUSH_OPEN_CTV_REQUEST',detail};
 }
 if(msgType==='TT_PUSH_OPEN_OPS_ORDER'&&data.orderCode){
  if(typeof navigateOrder==='function'){
   navigateOrder(data.orderCode);
  }
  return {handled:true,type:'TT_PUSH_OPEN_OPS_ORDER',orderCode:String(data.orderCode).trim().toUpperCase()};
 }
 return {handled:false};
}

function readPendingRegProof(){
 try{
  const raw=globalThis.sessionStorage?.getItem(PENDING_REG_PROOF_KEY);
  if(!raw)return null;
  const parsed=JSON.parse(raw);
  return parsed&&typeof parsed==='object'?parsed:null;
 }catch(_){return null;}
}
function savePendingRegProof(obj){
 try{
  if(!obj)globalThis.sessionStorage?.removeItem(PENDING_REG_PROOF_KEY);
  else globalThis.sessionStorage?.setItem(PENDING_REG_PROOF_KEY,JSON.stringify(obj));
 }catch(_){}
}

export function normalizeVnPhoneClient(raw){
 const cleaned=String(raw||'').trim().replace(/[\s.()-]/g,'');
 if(!cleaned)return '';
 if(cleaned.startsWith('+84'))return '0'+cleaned.slice(3);
 if(cleaned.startsWith('84')&&cleaned.length===11)return '0'+cleaned.slice(2);
 return cleaned;
}

export function isValidVnPhoneClient(raw){
 return /^0[35789]\d{8}$/.test(normalizeVnPhoneClient(raw));
}

const $=id=>document.getElementById(id);
const setGateLoading=(on,msg)=>{
 const el=$('tt-loading');if(!el)return;
 if(msg&&$('tt-loading-text'))$('tt-loading-text').textContent=msg;
 el.hidden=!on;
};
const make=(tag,s,cls)=>{const n=document.createElement(tag);if(s!==undefined)n.textContent=s;if(cls)n.className=cls;return n;};
const allowedActions=['Mới nhận','Đang xử lý','Đã báo giá','Đã xác nhận','Hoàn tất','Hủy'];
const ROLE_LABELS={ctv:'CTV',sales:'Sales',product_staff:'Phòng Sản phẩm',cskh:'CSKH',team_lead:'Trưởng nhóm',admin:'Quản trị viên',super_admin:'Quản trị viên tối cao'};
const errorText=(e)=>e?.status===401||e?.status===403?'Quyền không hợp lệ hoặc đã thu hồi.':e?.message==='REQUEST_NETWORK'?'Chưa kết nối được. Bấm thử lại, hệ thống giữ mã chống gửi trùng.':'Chưa xử lý được. Vui lòng kiểm tra thông tin hoặc hỏi Times.';
let client,fallbackClient=null,profile=null,context=null,tabSeq=0,readGuest=()=>null,initOpts={},codeUnlocked=false,gateUserInteracting=false,openedFromGuestHero=false;
let activeShowGateTab=null,activeClearSignupOtpFlow=null;
export function getDefaultGateTab(){
 return isKlvEntryRoute()?'signin':'code';
}

function isQuickCodeUserGlobal(u){
 return Boolean(u&&String(u.uid||'').startsWith('ctv_code_'));
}

function buildCurrentAudienceContext(){
 const u=client?.auth?.currentUser||null;
 const quickCodeUser=isQuickCodeUserGlobal(u);
 const personalFbUser=Boolean(u&&!quickCodeUser);
 const isRoleplay=Boolean(isRoleplayTab()||isPilotCtvPersonaActive());
 const isDemo=Boolean(client?.isDemo);
 const ap=computeApprovalState();
 const userObj=personalFbUser
  ? {
     uid:String(u.uid||''),
     email:String(adminAccess.email||u.email||'').trim().toLowerCase(),
     isAdmin:Boolean(adminAccess.isSuperAdmin||adminAccess.isAdmin),
     isSuperAdmin:Boolean(adminAccess.isSuperAdmin),
     isStaff:Boolean(ap.isStaff),
     staffRole:String(adminAccess.staffRole||profile?.role||'ctv')
    }
  : null;
 return {
  codeUnlocked:Boolean(codeUnlocked||quickCodeUser),
  hasFirebaseUser:personalFbUser,
  isRoleplayActive:isRoleplay,
  isDemoMode:isDemo,
  user:userObj
 };
}

export function getPilotGateState(){
 const audienceType=resolvePortalAudienceType(buildCurrentAudienceContext());
 return {
  activeGateTab,
  codeUnlocked:Boolean(codeUnlocked),
  gateUserInteracting:Boolean(gateUserInteracting),
  openedFromGuestHero:Boolean(openedFromGuestHero),
  hasSavedAccessCode:savedAccessCode(),
  audienceType,
  shouldShowGuestPromoSlide:audienceType==='guest_code'
 };
}

function syncBackToCatalogButton(gate){
 const root=gate||$('tt-auth-gate');
 if(!root)return;
 const btn=root.querySelector('[data-tt-gate-back-to-catalog="1"]');
 if(!btn)return;
 btn.hidden=!openedFromGuestHero;
}

function syncGatePromoCard(gate,tabName){
 if(!gate)return;
 const doc=gate.ownerDocument||globalThis.document;
 let slot=gate.querySelector('[data-tt-gate-promo-slot="1"]')||doc?.getElementById?.('tt-gate-promo-slot')||null;
 const installWrap=gate.querySelector('.tt-gate-install');
 if(!slot&&installWrap&&installWrap.parentNode){
  slot=doc.createElement('div');
  slot.id='tt-gate-promo-slot';
  slot.className='tt-gate-promo-slot';
  slot.setAttribute('data-tt-gate-promo-slot','1');
  installWrap.parentNode.insertBefore(slot,installWrap);
 }
 if(!slot)return;
 const ap=computeApprovalState();
 const show=!isKlvEntryRoute()&&!ap.isBlockedPendingOrRejected&&shouldShowGatePromoCard(tabName);
 slot.hidden=!show;
 if(show&&!slot.querySelector('[data-tt-gate-promo-card="1"]')){
  const cardEl=renderAuthGatePromoCard({
   doc,
   onOpenSignup:()=>{
    if(typeof activeShowGateTab==='function')activeShowGateTab('signup');
    else{
     gateUserInteracting=true;
     activeGateTab='signup';
     syncGateTabUi(gate,'signup');
     syncGate();
    }
   }
  });
  if(cardEl)slot.replaceChildren(cardEl);
 }
}

export function openSignupFromGuestHero(){
 if(isKlvEntryRoute()||computeApprovalState().isBlockedPendingOrRejected){
  return {ok:false,openedFromGuestHero:false,activeGateTab};
 }
 openedFromGuestHero=true;
 if(typeof activeShowGateTab==='function'){
  activeShowGateTab('signup');
 }else{
  gateUserInteracting=true;
  activeGateTab='signup';
  syncGateTabUi($('tt-auth-gate'),'signup');
 }
 syncBackToCatalogButton($('tt-auth-gate'));
 syncGate();
 return {
  ok:true,
  activeGateTab,
  openedFromGuestHero,
  codeUnlocked:Boolean(codeUnlocked),
  gateUserInteracting:Boolean(gateUserInteracting)
 };
}

export function closeSignupToCatalog(){
 if(typeof activeClearSignupOtpFlow==='function'){
  activeClearSignupOtpFlow({hideBox:true});
 }
 say('gate-otp-status','');
 say('tt-gate-status','');
 const signupForm=$('tt-gate-signup');
 if(signupForm){
  set(signupForm,'password','');
  if($('gate-signup-otp'))$('gate-signup-otp').value='';
 }
 const gate=$('tt-auth-gate');
 try{
  const ae=document.activeElement;
  if(ae&&gate&&gate.contains(ae)&&typeof ae.blur==='function')ae.blur();
 }catch(_){}
 gateUserInteracting=false;
 openedFromGuestHero=false;
 syncBackToCatalogButton(gate);
 syncGate();
 return {
  ok:true,
  gateHidden:Boolean(gate?.hidden),
  codeUnlocked:Boolean(codeUnlocked),
  gateUserInteracting:Boolean(gateUserInteracting),
  openedFromGuestHero:Boolean(openedFromGuestHero),
  hasSavedAccessCode:savedAccessCode()
 };
}

function attachPilotGateGlobal(){
 if(!globalThis.window)return;
 globalThis.window.__ttPilotGate={
  openSignupFromGuestHero,
  closeSignupToCatalog,
  showGateTab:(tab,opts={})=>{
   if(typeof activeShowGateTab==='function')activeShowGateTab(tab,opts);
   else{
    gateUserInteracting=true;
    activeGateTab=tab||getDefaultGateTab();
    syncGateTabUi($('tt-auth-gate'),activeGateTab);
    syncGate();
   }
  },
  getState:getPilotGateState,
  resolveAudienceType:()=>resolvePortalAudienceType(buildCurrentAudienceContext()),
  shouldShowGuestPromoSlide:()=>shouldShowGuestPromoSlide(buildCurrentAudienceContext()),
  syncGate
 };
}

const PW_EYE_SVG_SHOW='<svg class="pw-eye-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
const PW_EYE_SVG_HIDE='<svg class="pw-eye-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.94 10.94 0 0 1 12 5c7 0 11 7 11 7a21.8 21.8 0 0 1-3.17 4.27"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

function ensurePwEyeStyles(doc=globalThis.document){
 if(!doc||!doc.head||doc.getElementById('tt-pw-eye-style'))return;
 const st=doc.createElement('style');
 st.id='tt-pw-eye-style';
 st.textContent='.pw-toggle{display:inline-flex;align-items:center;justify-content:center;cursor:pointer;line-height:1}.pw-toggle svg{display:block;pointer-events:none}';
 doc.head.appendChild(st);
}

function renderPwToggleButtonState(btn,isVisible){
 if(!btn)return;
 const visible=Boolean(isVisible);
 const label=visible?'Ẩn mật khẩu':'Hiện mật khẩu';
 btn.type='button';
 btn.setAttribute('aria-label',label);
 btn.setAttribute('aria-pressed',String(visible));
 btn.setAttribute('title',label);
 btn.dataset.pwVisible=visible?'true':'false';
 btn.innerHTML=visible?PW_EYE_SVG_HIDE:PW_EYE_SVG_SHOW;
}

function bindPasswordEyeToggleElement(inp,btn){
 if(!inp||!btn)return btn;
 btn.type='button';
 btn.classList.add('pw-toggle');
 renderPwToggleButtonState(btn,inp.type!=='password');
 btn.onmousedown=e=>{
  try{e.preventDefault();}catch(_){}
 };
 btn.onclick=e=>{
  if(e&&typeof e.preventDefault==='function')e.preventDefault();
  if(e&&typeof e.stopPropagation==='function')e.stopPropagation();
  const doc=inp.ownerDocument||globalThis.document;
  const wasFocused=Boolean(doc&&doc.activeElement===inp);
  const prevVal=inp.value;
  let selStart=null,selEnd=null,selDir='none';
  try{
   if(typeof inp.selectionStart==='number'&&typeof inp.selectionEnd==='number'){
    selStart=inp.selectionStart;
    selEnd=inp.selectionEnd;
    selDir=inp.selectionDirection||'none';
   }
  }catch(_){}
  const show=inp.type==='password';
  inp.type=show?'text':'password';
  if(inp.value!==prevVal)inp.value=prevVal;
  renderPwToggleButtonState(btn,show);
  try{
   if(wasFocused&&typeof inp.focus==='function'){
    try{inp.focus({preventScroll:true});}catch(_){inp.focus();}
   }
   if(typeof selStart==='number'&&typeof selEnd==='number'&&typeof inp.setSelectionRange==='function'){
    inp.setSelectionRange(selStart,selEnd,selDir);
   }
  }catch(_){}
 };
 return btn;
}

export function initPasswordEyeToggles(root=globalThis.document){
 const doc=root?.ownerDocument||root||globalThis.document;
 if(!doc)return [];
 ensurePwEyeStyles(doc);
 const bound=[];
 const seenInputs=new Set();
 const explicitPairs=[
  ['gate-toggle-pw','gate-password'],
  ['gate-signup-toggle-pw','gate-signup-password'],
  ['gate-code-toggle-pw','gate-access-code'],
  ['gate-admin-toggle-pw','gate-admin-password'],
  ['access-code-toggle-pw','access-code'],
  ['p5-toggle-pw','p5-password'],
  ['p6-revoke-toggle-pw','p6-revoke-code']
 ];
 for(const [btnId,inpId] of explicitPairs){
  const btn=doc.getElementById(btnId);
  const inp=doc.getElementById(inpId);
  if(btn&&inp){
   bindPasswordEyeToggleElement(inp,btn);
   seenInputs.add(inp);
   bound.push({input:inp,button:btn});
  }
 }
 const scopes=['tt-auth-gate','p5-account','access-form','p6-admin']
  .map(id=>doc.getElementById(id))
  .filter(Boolean);
 for(const scope of scopes){
  const pwInputs=scope.querySelectorAll('input[type="password"]');
  for(const inp of pwInputs){
   if(seenInputs.has(inp))continue;
   seenInputs.add(inp);
   let wrap=inp.closest?.('.pw-wrap')||null;
   let btn=wrap?wrap.querySelector('button.pw-toggle'):null;
   if(!wrap&&inp.parentNode){
    wrap=doc.createElement('span');
    wrap.className='pw-wrap';
    inp.parentNode.insertBefore(wrap,inp);
    wrap.appendChild(inp);
   }
   if(!btn&&wrap){
    btn=doc.createElement('button');
    btn.type='button';
    btn.className='pw-toggle';
    wrap.appendChild(btn);
   }
   if(btn){
    bindPasswordEyeToggleElement(inp,btn);
    bound.push({input:inp,button:btn});
   }
  }
 }
 return bound;
}

function createPilotZaloOaAnchor(doc,directory,className='action soft tt-zalo-oa-btn'){
 const oa=getCompanyZaloOa(directory);
 const a=doc.createElement('a');
 a.className=className;
 a.setAttribute('data-tt-zalo-oa','1');
 a.href=oa.url;
 a.target='_blank';
 a.rel='noopener noreferrer';
 a.textContent=oa.label;
 return a;
}

function createPilotZaloGroupsInline(doc,directory,{firstLinkId='',firstLinkSlot='',linkClass='tt-zalo-group-link'}={}){
 const groups=getCompanyZaloGroups(directory);
 const wrap=doc.createElement('span');
 wrap.className='tt-zalo-groups-inline';
 wrap.setAttribute('data-tt-zalo-groups',String(groups.length));
 groups.forEach((g,idx)=>{
  if(idx>0){
   const sep=doc.createElement('span');
   sep.className='tt-zalo-sep';
   sep.setAttribute('aria-hidden','true');
   sep.textContent='|';
   wrap.appendChild(sep);
  }
  const a=doc.createElement('a');
  a.className=linkClass;
  if(idx===0&&firstLinkId)a.id=firstLinkId;
  if(idx===0&&firstLinkSlot)a.setAttribute('data-tt-slot',firstLinkSlot);
  a.setAttribute('data-tt-zalo-group',String(g.index));
  a.href=g.url;
  a.target='_blank';
  a.rel='noopener noreferrer';
  a.textContent=g.label;
  wrap.appendChild(a);
 });
 return wrap;
}

export function buildPilotCompanyContactChannels(doc=globalThis.document,directory=DEFAULT_COMPANY_DIRECTORY){
 const d=doc||globalThis.document;
 const hotline=getCompanyHotline(directory);
 const box=d.createElement('div');
 box.className='tt-pilot-contact-channels';
 box.setAttribute('data-tt-pilot-contacts','1');

 const pair=d.createElement('div');
 pair.className='tt-hotline-oa-pair';
 const callHot=d.createElement('a');
 callHot.className='action p4primary tt-hotline-call-btn';
 callHot.setAttribute('data-tt-hotline-btn','1');
 callHot.href=hotline.href;
 callHot.title=`Hotline ${hotline.display}`;
 callHot.textContent=hotline.label;
 const oaBtn=createPilotZaloOaAnchor(d,directory,'action soft tt-zalo-oa-btn');
 pair.append(callHot,oaBtn);

 const grpRow=d.createElement('div');
 grpRow.className='tt-zalo-groups-row';
 const grpLabel=d.createElement('strong');
 grpLabel.textContent='Nhóm Zalo CTV:';
 grpRow.append(grpLabel,createPilotZaloGroupsInline(d,directory));

 box.append(pair,grpRow);
 return box;
}

let syncingPilotContacts=false;
export function syncCompanyContactsUi(doc=globalThis.document,directory=DEFAULT_COMPANY_DIRECTORY){
 const d=doc||globalThis.document;
 if(!d||syncingPilotContacts)return;
 syncingPilotContacts=true;
 try{
  const dir=directory||DEFAULT_COMPANY_DIRECTORY;
  // 1. Contact directory modal (#tt-contact-company): Zalo OA beside Hotline + 3 CTV Zalo groups
  const comp=d.getElementById('tt-contact-company');
  if(comp){
   if(!comp.childElementCount){
    comp.appendChild(buildPilotCompanyContactChannels(d,dir));
   }else{
    const hotBtn=comp.querySelector('.tt-hotline-call-btn, a[href^="tel:"]');
    if(hotBtn&&!comp.querySelector('[data-tt-zalo-oa="1"]')){
     const oaBtn=createPilotZaloOaAnchor(d,dir,'action soft tt-zalo-oa-btn');
     if(hotBtn.parentNode){
      hotBtn.parentNode.insertBefore(oaBtn,hotBtn.nextSibling);
     }
    }
    if(!comp.querySelector('[data-tt-zalo-groups="3"]')){
     const linksRow=comp.querySelector('.tt-contact-links');
     const inlineGroups=createPilotZaloGroupsInline(d,dir);
     if(linksRow){
      const oldZalo=linksRow.querySelector('a[href*="zalo.me/g/"]');
      if(oldZalo&&oldZalo.parentNode){
       oldZalo.parentNode.replaceChild(inlineGroups,oldZalo);
      }else{
       linksRow.appendChild(inlineGroups);
      }
     }else{
      const grpRow=d.createElement('div');
      grpRow.className='tt-zalo-groups-row';
      const lbl=d.createElement('strong');
      lbl.textContent='Nhóm Zalo CTV:';
      grpRow.append(lbl,inlineGroups);
      comp.appendChild(grpRow);
     }
    }
   }
  }

  // 2. Help / Support modal (#p6-support / #p6-support-form): Hotline + Zalo OA + 3 Zalo groups
  const supportHost=d.getElementById('p6-support-form')||d.getElementById('p6-support');
  if(supportHost){
   let supportContacts=supportHost.querySelector('[data-tt-support-contacts="1"]');
   if(!supportContacts){
    supportContacts=d.createElement('div');
    supportContacts.className='tt-support-quick-contacts';
    supportContacts.setAttribute('data-tt-support-contacts','1');
    supportHost.insertBefore(supportContacts,supportHost.firstChild);
   }
   supportContacts.replaceChildren(buildPilotCompanyContactChannels(d,dir));
  }

  // 3. Company strip (#tt-company-strip): sync Zalo OA + 3 Zalo groups + mobile dropdown toggle without duplication
  const strip=d.getElementById('tt-company-strip');
  if(strip){
   const existingOa=strip.querySelector('[data-tt-zalo-oa="1"]');
   if(existingOa){
    const oa=getCompanyZaloOa(dir);
    existingOa.href=oa.url;
    existingOa.textContent=oa.label;
   }else{
    const stripHot=d.getElementById('tt-cs-hotline');
    if(stripHot){
     const oaBtn=createPilotZaloOaAnchor(d,dir,'tt-cs-link tt-zalo-oa-btn');
     const hotItem=stripHot.closest?.('.tt-cs-item')||stripHot;
     if(hotItem.parentNode){
      hotItem.parentNode.insertBefore(oaBtn,hotItem.nextSibling);
     }
    }
   }
   const zaloWrap=strip.querySelector('[data-tt-hub-zalo-wrap="1"]');
   if(zaloWrap){
    const groups=getCompanyZaloGroups(dir);
    const links=[...zaloWrap.querySelectorAll('a[data-tt-zalo-group]')];
    groups.forEach((g,idx)=>{
     const linkEl=links[idx];
     if(linkEl){
      linkEl.href=g.url;
      linkEl.textContent=g.label;
     }
    });
    const toggleBtn=zaloWrap.querySelector('[data-tt-zalo-groups-toggle="1"]');
    if(toggleBtn&&!toggleBtn.dataset.ttZaloToggleBound){
     toggleBtn.dataset.ttZaloToggleBound='1';
     toggleBtn.onclick=(ev)=>{
      if(ev&&typeof ev.stopPropagation==='function')ev.stopPropagation();
      const nextOpen=!zaloWrap.classList.contains('is-open');
      zaloWrap.classList.toggle('is-open',nextOpen);
      toggleBtn.setAttribute('aria-expanded',String(nextOpen));
     };
    }
   }else{
    const oldStripZalo=d.getElementById('tt-cs-zalo');
    if(oldStripZalo&&!strip.querySelector('[data-tt-zalo-groups="3"]')){
     const inlineGroups=createPilotZaloGroupsInline(d,dir,{
      firstLinkId:'tt-cs-zalo',
      firstLinkSlot:'strip-zalo',
      linkClass:'tt-cs-link tt-zalo-group-link'
     });
     if(oldStripZalo.parentNode){
      oldStripZalo.parentNode.replaceChild(inlineGroups,oldStripZalo);
     }
    }
   }
  }

  // 4. Pending CTV gate box (#tt-gate-pending-box): quick support channels
  const pendingBox=d.getElementById('tt-gate-pending-box');
  if(pendingBox&&!pendingBox.querySelector('[data-tt-pilot-contacts="1"]')){
   pendingBox.appendChild(buildPilotCompanyContactChannels(d,dir));
  }
 }finally{
  syncingPilotContacts=false;
 }
}

let contactCompanyObserver=null;
function observeContactCompanyModal(doc=globalThis.document){
 const d=doc||globalThis.document;
 const comp=d?.getElementById?.('tt-contact-company');
 if(!comp||typeof globalThis.MutationObserver!=='function')return;
 if(contactCompanyObserver){
  try{contactCompanyObserver.disconnect();}catch(_){}
  contactCompanyObserver=null;
 }
 contactCompanyObserver=new globalThis.MutationObserver(()=>{
  if(syncingPilotContacts)return;
  syncCompanyContactsUi(d,context?.directory||DEFAULT_COMPANY_DIRECTORY);
 });
 contactCompanyObserver.observe(comp,{childList:true});
}

let activeGateTab='code',lastAuthenticatedUid='',lastReconciledPushUid='',wasLastStateUnlocked=false,authBootDone=false;
let lockedAccountHandlerRef=null,lockHandlingInProgress=false;
let quickCodeRevokedHandlerRef=null,quickCodeRevokedInProgress=false;
let pilotPersonaChangedHandlerRef=null;
let swMessageHandlerRef=null;
let fsAdminClient=new FirestoreCatalog({projectId:'timestravelctv'});
const sharedIdbCache=createCacheStore();
const FOUNDER_EMAILS=new Set([SUPER_ADMIN_EMAIL]);
let adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email:'',ctvAccount:null};
const SESSION_HINT_KEY='tt_fb_session_hint_v1';
const SESSION_HINT_TTL_MS=90*24*3600000;
const isEdgeOrigin=()=>Boolean(initOpts?.isEdge)||/(?:^|\.)timestravel\.vn$|pages\.dev$/i.test(globalThis.location?.hostname||'');
const getFetcher=()=>typeof initOpts?.fetcher==='function'?initOpts.fetcher:(...a)=>globalThis.fetch(...a);

const SENSITIVE_STORAGE_EXACT_KEYS=[
 'vaultKey',
 'tt_vault_key',
 'ctv_vault_key',
 'tt_p4_access_code',
 'ctv_access_code',
 'tt-ctv-admin-code',
 'TimesTravelCache',
 'portal_hotels'
];
const SENSITIVE_STORAGE_PREFIXES=[
 'tt-ctv-session-v4:',
 'tt-ctv-cache-v5:',
 'tt-ctv-d5:',
 'tt_p4_',
 'TimesTravelCache:',
 'portal_hotels:'
];

function deleteIdbDatabaseSafe(idb,dbName,timeoutMs=350){
 if(!idb||typeof idb.deleteDatabase!=='function')return Promise.resolve();
 return new Promise(resolve=>{
  let done=false;
  const finish=()=>{if(!done){done=true;clearTimeout(timer);resolve();}};
  const timer=setTimeout(finish,timeoutMs);
  try{
   const req=idb.deleteDatabase(dbName);
   if(req){
    req.onsuccess=finish;
    req.onerror=finish;
    req.onblocked=finish;
   }else{
    finish();
   }
  }catch{finish();}
 });
}

export async function purgeSensitivePricingCache({deleteCookie=true,dispatchEvent=true,idbCache=null,idbFactory=null,fetcher=null,forceCookieDelete=false,roleplaySafe=false}={}){
 const inRoleplay=roleplaySafe===true||isRoleplayTab();
 const storageTargets=inRoleplay?[globalThis.sessionStorage]:[globalThis.localStorage,globalThis.sessionStorage];
 for(const box of storageTargets){
  try{
   if(!box)continue;
   for(const k of SENSITIVE_STORAGE_EXACT_KEYS)box.removeItem(k);
   const rm=[];
   for(let i=0;i<box.length;i++){
    const k=String(box.key(i)||'');
    if(SENSITIVE_STORAGE_PREFIXES.some(pfx=>k.startsWith(pfx)))rm.push(k);
   }
   for(const k of rm)box.removeItem(k);
  }catch(_){}
 }
 // Chốt 2 (CTVAdmin Isolation): Tab 2 roleplay TUYỆT ĐỐI không xóa IndexedDB và không xóa Cookie Tab 1!
 if(!inRoleplay){
  try{await (idbCache||sharedIdbCache)?.clearAll?.();}catch(_){}
  const idb=idbFactory||(typeof globalThis!=='undefined'?globalThis.indexedDB:null);
  if(idb){
   await Promise.all([
    deleteIdbDatabaseSafe(idb,'TimesTravelCache'),
    deleteIdbDatabaseSafe(idb,'portal_hotels'),
    deleteIdbDatabaseSafe(idb,'times_ctv_db_v1')
   ]);
  }
 }
 const fnFetch=fetcher||getFetcher();
 const canCallApi=forceCookieDelete||isEdgeOrigin()||/^https?:\/\/(?:localhost|127\.0\.0\.1)/i.test(globalThis.location?.origin||'');
 if(!inRoleplay&&deleteCookie&&canCallApi&&typeof fnFetch==='function'){
  try{await fnFetch('/api/ctv-refresh',{method:'DELETE',credentials:'include'}).catch(()=>{});}catch(_){}
 }
 if(dispatchEvent&&typeof document!=='undefined'&&typeof document.dispatchEvent==='function'){
  try{document.dispatchEvent(new CustomEvent('times-request-logout-code'));}catch(_){}
 }
}

function computeApprovalState(){
 const u=client?.auth?.currentUser||null;
 const isStaff=Boolean(
  adminAccess.isSuperAdmin
  ||adminAccess.isAdmin
  ||['super_admin','admin','product_staff','sales'].includes(String(adminAccess.staffRole||''))
 );
 if(!u){
  if(codeUnlocked){
   return {logged:false,isStaff:false,approvalStatus:AUTH_APPROVAL_STATUS.APPROVED,ctvApproved:true,isBlockedPendingOrRejected:false};
  }
  return {logged:false,isStaff:false,approvalStatus:'',ctvApproved:false,isBlockedPendingOrRejected:false};
 }
 if(adminAccess.pendingVerify){
  return {logged:true,isStaff:false,approvalStatus:'PENDING_EMAIL_VERIFY',ctvApproved:false,isBlockedPendingOrRejected:false};
 }
 if(isStaff){
  return {logged:true,isStaff:true,approvalStatus:AUTH_APPROVAL_STATUS.APPROVED,ctvApproved:true,isBlockedPendingOrRejected:false};
 }
 const rawDocStatus=String(adminAccess.ctvAccount?.approvalStatus||'').trim().toUpperCase();
 const approved=isCtvAccountApproved(adminAccess.ctvAccount,{
  isSuperAdmin:adminAccess.isSuperAdmin,
  isAdmin:adminAccess.isAdmin,
  isStaff,
  staffRole:adminAccess.staffRole
 });
 const approvalStatus=approved
  ?AUTH_APPROVAL_STATUS.APPROVED
  :(rawDocStatus===AUTH_APPROVAL_STATUS.REJECTED?AUTH_APPROVAL_STATUS.REJECTED:AUTH_APPROVAL_STATUS.PENDING_APPROVAL);
 return {
  logged:true,
  isStaff:false,
  approvalStatus,
  ctvApproved:approved,
  isBlockedPendingOrRejected:!approved
 };
}

function readSessionHint(){
 try{
  const raw=localStorage.getItem(SESSION_HINT_KEY)||sessionStorage.getItem(SESSION_HINT_KEY);
  if(!raw)return null;
  const parsed=JSON.parse(raw);
  if(!parsed||!parsed.email||!Number.isFinite(parsed.ts)||Date.now()-parsed.ts>SESSION_HINT_TTL_MS)return null;
  const st=String(parsed.approvalStatus||'').trim().toUpperCase();
  if(parsed.ctvApproved===false||st===AUTH_APPROVAL_STATUS.PENDING_APPROVAL||st===AUTH_APPROVAL_STATUS.REJECTED)return null;
  return parsed;
 }catch{return null;}
}
function writeSessionHint(acc){
 try{
  if(!acc||!acc.email){clearSessionHint();return;}
  const approved=Boolean(acc.isSuperAdmin||acc.isAdmin||isCtvAccountApproved(acc.ctvAccount,acc));
  if(!approved||acc.pendingVerify){clearSessionHint();return;}
  const payload=JSON.stringify({
   email:acc.email,isSuperAdmin:Boolean(acc.isSuperAdmin),isAdmin:Boolean(acc.isAdmin),
   staffRole:acc.staffRole||'ctv',permissions:acc.permissions||{},
   approvalStatus:AUTH_APPROVAL_STATUS.APPROVED,ctvApproved:true,ts:Date.now()
  });
  localStorage.setItem(SESSION_HINT_KEY,payload);
  sessionStorage.setItem(SESSION_HINT_KEY,payload);
 }catch{}
}
function clearSessionHint(){try{localStorage.removeItem(SESSION_HINT_KEY);sessionStorage.removeItem(SESSION_HINT_KEY);}catch{}}
const CTV_LOCKED_MESSAGE_VI='Tài khoản thành viên của bạn đang tạm khóa. Vui lòng liên hệ Times Travel để được hỗ trợ.';
const CTV_LOCK_BC_NAME='tt_ctv_session_lock';
const CTV_LOCK_STORAGE_KEY='tt_ctv_session_lock_evt';
let ctvLockBroadcastChannel=null;
function broadcastAccountLockedToOtherTabs(message){
 const msg=String(message||CTV_LOCKED_MESSAGE_VI);
 const payload={type:'CTV_LOCKED',message:msg,ts:Date.now()};
 try{
  if(typeof globalThis.BroadcastChannel==='function'){
   if(!ctvLockBroadcastChannel)ctvLockBroadcastChannel=new globalThis.BroadcastChannel(CTV_LOCK_BC_NAME);
   ctvLockBroadcastChannel.postMessage(payload);
  }
 }catch(_){}
 try{
  if(globalThis.localStorage){
   globalThis.localStorage.setItem(CTV_LOCK_STORAGE_KEY,JSON.stringify(payload));
   globalThis.localStorage.removeItem(CTV_LOCK_STORAGE_KEY);
  }
 }catch(_){}
}
function showLockedAccountBannerInGate(message){
 const msg=String(message||CTV_LOCKED_MESSAGE_VI);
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
 say('tt-gate-status',msg);
 say('p5-account-status',msg);
}
function isAccountLoginLockedError(errOrData,status=0){
 const code=String(errOrData?.code||errOrData?.error||errOrData?.data?.error||'').trim();
 if(code==='ACCOUNT_LOGIN_LOCKED')return true;
 const st=Number(status||errOrData?.status||0);
 return st===403&&String(errOrData?.message||'').includes('ACCOUNT_LOGIN_LOCKED');
}
function dispatchAccountLockedEvent(message){
 try{
  if(globalThis.window&&typeof globalThis.window.dispatchEvent==='function'&&typeof globalThis.window.CustomEvent==='function'){
   globalThis.window.dispatchEvent(new globalThis.window.CustomEvent('times-account-locked',{
    detail:{error:'ACCOUNT_LOGIN_LOCKED',message:String(message||'Tài khoản đã bị Quản trị khóa đăng nhập. Vui lòng liên hệ Quản trị viên.')}
   }));
  }
 }catch(_){}
}
async function resolveAdminAccess({forceRefresh=false}={}){
 const u=client?.auth?.currentUser;
 if(!u){adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email:'',ctvAccount:null};return adminAccess;}
 const email=String(u.email||'').trim().toLowerCase();
 if(email===SUPER_ADMIN_EMAIL){
  adminAccess={isSuperAdmin:true,isAdmin:true,staffRole:'super_admin',pendingVerify:false,permissions:defaultAdminPermissions(),email,ctvAccount:null};
  writeSessionHint(adminAccess);
  if(isEdgeOrigin()&&typeof client?.syncAdminClaimsEdge==='function'){
   client.syncAdminClaimsEdge().then(r=>{
    if(isAccountLoginLockedError(r,r?.status)){dispatchAccountLockedEvent(r?.message);return;}
    if(typeof u?.getIdToken==='function')return u.getIdToken(true);
   }).catch(err=>{
    if(isAccountLoginLockedError(err))dispatchAccountLockedEvent(err?.data?.message||err?.message);
   });
  }
  return adminAccess;
 }
 try{
  if(forceRefresh&&typeof u.reload==='function')await u.reload();
  const tok=await u.getIdToken(Boolean(forceRefresh));
  if(!tok)return {isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email,ctvAccount:null};
  // Parallel lookup: cut 2 sequential Firestore round-trips into 1!
  const [rec,ctvAcc]=await Promise.all([
   fsAdminClient.getAdminRecord(email,tok).catch(()=>null),
   u.uid?fsAdminClient.getCtvAccount(u.uid,tok).catch(()=>null):Promise.resolve(null)
  ]);
  if(rec&&rec.active){
   const verified=client.isDemo||u.emailVerified===true;
   const staffRole=rec.staffRole||'admin';
   adminAccess={isSuperAdmin:false,isAdmin:verified,staffRole:verified?staffRole:'ctv',pendingVerify:!verified,permissions:verified?rec.permissions:{},email,ctvAccount:null};
   if(verified){
    writeSessionHint(adminAccess);
    if(isEdgeOrigin()&&typeof client?.syncAdminClaimsEdge==='function'){
     client.syncAdminClaimsEdge().then(r=>{
      if(isAccountLoginLockedError(r,r?.status)){dispatchAccountLockedEvent(r?.message);return;}
      if(typeof u?.getIdToken==='function')return u.getIdToken(true);
     }).catch(err=>{
      if(isAccountLoginLockedError(err))dispatchAccountLockedEvent(err?.data?.message||err?.message);
     });
    }
   }
   return adminAccess;
  }
  const effectiveCtvAcc=ctvAcc||(adminAccess.ctvAccount?.uid===u.uid?adminAccess.ctvAccount:null);
  if(effectiveCtvAcc&&(String(effectiveCtvAcc.approvalStatus||'').toUpperCase()==='LOCKED'||effectiveCtvAcc.loginLocked===true)){
   adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email,ctvAccount:effectiveCtvAcc};
   dispatchAccountLockedEvent(effectiveCtvAcc.lockReason||CTV_LOCKED_MESSAGE_VI);
   return adminAccess;
  }
  adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email,ctvAccount:effectiveCtvAcc};
  const ctvOk=isCtvAccountApproved(effectiveCtvAcc,adminAccess);
  if(!ctvOk){
   codeUnlocked=false;
   clearSessionHint();
   await purgeSensitivePricingCache({deleteCookie:true,dispatchEvent:true});
   if(isEdgeOrigin()&&typeof client?.syncAdminClaimsEdge==='function'){
    client.syncAdminClaimsEdge().then(r=>{
     if(isAccountLoginLockedError(r,r?.status)){dispatchAccountLockedEvent(r?.message);return;}
     if(typeof u?.getIdToken==='function')return u.getIdToken(true);
    }).catch(err=>{
     if(isAccountLoginLockedError(err))dispatchAccountLockedEvent(err?.data?.message||err?.message);
    });
   }
  }else{
   writeSessionHint(adminAccess);
   if(isEdgeOrigin()&&typeof client?.syncAdminClaimsEdge==='function'){
    client.syncAdminClaimsEdge().then(r=>{
     if(isAccountLoginLockedError(r,r?.status)){dispatchAccountLockedEvent(r?.message);return;}
     if(typeof u?.getIdToken==='function')return u.getIdToken(true);
    }).catch(err=>{
     if(isAccountLoginLockedError(err))dispatchAccountLockedEvent(err?.data?.message||err?.message);
    });
   }
  }
  return adminAccess;
 }catch(_){}
 adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email,ctvAccount:adminAccess.ctvAccount?.uid===u.uid?adminAccess.ctvAccount:null};
 return adminAccess;
}
function sparkFallbackProfile(user){
 if(!user)return null;
 const email=String(user.email||'').toLowerCase();
 const sr=adminAccess.staffRole;
 const role=FOUNDER_EMAILS.has(email)||sr==='admin'||sr==='super_admin'?'admin':sr==='product_staff'?'product_staff':sr==='sales'?'sales':email.startsWith('sales')?'sales':email.startsWith('cskh')?'cskh':email.startsWith('lead')?'team_lead':'ctv';
 const defaultName=email===SUPER_ADMIN_EMAIL?'Quản trị viên tối cao (Times Travel)':STAFF_ROLE_LABELS[sr]||email.split('@')[0];
 return {uid:user.uid,email:user.email,fullName:adminAccess.ctvAccount?.fullName||user.displayName||defaultName,phone:adminAccess.ctvAccount?.phone||'',role,staffRole:sr,sparkLocal:true};
}
async function activeRpc(action,body={},options={}){
 if(!client.isDemo&&!client.config.sparkAuthOnly){
  return client.rpc(action,body,options);
 }
 if(!client.isDemo&&client.config.sparkAuthOnly){
  if(!fallbackClient)fallbackClient=new DemoWorkflowClient();
  const u=client.auth?.currentUser;
  if(u){
   const p=sparkFallbackProfile(u);
   fallbackClient._session={...p,assignedSales:{uid:'demo-sales-001',name:'Sales phụ trách Times Travel',phone:'0969024222'}};
   fallbackClient.auth.currentUser=u;
  }
  return fallbackClient.rpc(action,body,options);
 }
 return client.rpc(action,body,options);
}
function savedAccessCode(){
 for(const box of [localStorage,sessionStorage]){
  try{
   if(!box)continue;
   if(box.getItem('ctv_access_code'))return true;
   for(let i=0;i<box.length;i++)if(String(box.key(i)||'').startsWith('tt-ctv-session-v4:')&&box.getItem(box.key(i)))return true;
  }catch{}
 }
 return false;
}
function syncGateTabUi(gate,tabName){
 if(!gate)return;
 const target=tabName||getDefaultGateTab();
 const tabs=gate.querySelectorAll('[data-gate-tab]');
 for(const b of tabs){
  b.setAttribute('aria-selected',String(b.dataset.gateTab===target));
 }
 for(const pid of ['tt-gate-signin','tt-gate-signup','tt-gate-code','tt-gate-admin']){
  const p=$(pid);
  if(p)p.hidden=pid!==('tt-gate-'+target);
 }
 syncGatePromoCard(gate,target);
 syncBackToCatalogButton(gate);
}
function syncGate(){
 const gate=$('tt-auth-gate');
 if(!gate)return;
 const inKlv=isKlvEntryRoute();
 if($('tt-klv-gate-banner'))$('tt-klv-gate-banner').hidden=!inKlv;
 if(inKlv){
  if($('tt-gate-pending-box'))$('tt-gate-pending-box').hidden=true;
  const tabStripKlv=gate.querySelector('[role="tablist"]');
  if(tabStripKlv)tabStripKlv.hidden=false;
  const hasSignedUser=Boolean(client?.auth?.currentUser)&&!adminAccess.pendingVerify;
  if(!authBootDone||hasSignedUser){
   gate.hidden=true;
   document.body.classList.add('auth-locked');
  }else{
   gate.hidden=false;
   document.body.classList.add('auth-locked');
   if(!activeGateTab||activeGateTab==='signup'||activeGateTab==='code'){
    activeGateTab='signin';
   }
   syncGateTabUi(gate,activeGateTab);
  }
  syncGatePromoCard(gate,activeGateTab);
  if($('gate-demo-roles'))$('gate-demo-roles').hidden=!client?.isDemo;
  return;
 }
 if(isPublicTrackRoute()&&!gateUserInteracting){
  gate.hidden=true;
  document.body.classList.remove('auth-locked');
  return;
 }
 const ap=computeApprovalState();
 const pendingBox=$('tt-gate-pending-box');
 const tabStrip=gate.querySelector('[role="tablist"]');
 const panelIds=['tt-gate-signin','tt-gate-signup','tt-gate-code','tt-gate-admin'];
 if(ap.isBlockedPendingOrRejected){
  codeUnlocked=false;
  openedFromGuestHero=false;
  gate.hidden=false;
  document.body.classList.add('auth-locked');
  if(tabStrip)tabStrip.hidden=true;
  for(const pid of panelIds){const p=$(pid);if(p)p.hidden=true;}
  syncGatePromoCard(gate,'pending');
  syncBackToCatalogButton(gate);
  if(pendingBox){
   pendingBox.hidden=false;
   if(ap.approvalStatus===AUTH_APPROVAL_STATUS.REJECTED){
    say('gate-pending-heading','Tài khoản CTV chưa được mở quyền');
    say('gate-pending-msg','Tài khoản của bạn đã đăng ký nhưng hiện chưa được phê duyệt mở quyền xem bảng giá CTV. Vui lòng liên hệ Quản trị viên (chị Linh) qua Hotline 0969.024.222.');
   }else{
    say('gate-pending-heading','Hồ sơ CTV đang chờ phê duyệt');
    say('gate-pending-msg',PENDING_APPROVAL_MESSAGE);
   }
   const ctv=adminAccess.ctvAccount;
   const metaParts=[
    ctv?.fullName||'',
    adminAccess.email||client?.auth?.currentUser?.email||'',
    ctv?.phone||'',
    (ctv?.phoneVerificationStatus==='PENDING_PHONE_VERIFY'||ctv?.otpFallbackManual)?'Chờ xác thực số điện thoại':''
   ].filter(Boolean);
   say('gate-pending-meta',metaParts.join(' · '));
  }
  if($('gate-demo-roles'))$('gate-demo-roles').hidden=!client?.isDemo;
  return;
 }
 if(pendingBox&&!pendingBox.hidden){
  pendingBox.hidden=true;
 }
 if(tabStrip){
  tabStrip.hidden=false;
 }
 if(!activeGateTab){
  activeGateTab=getDefaultGateTab();
 }
 syncGateTabUi(gate,activeGateTab);
 // STRICT v6.6 GATE LOCK: Never unlock while user is interacting with gate tabs/inputs,
 // never unlock for PENDING_APPROVAL/REJECTED CTVs, and never unlock from unverified localStorage strings!
 const unlocked=!gateUserInteracting&&((Boolean(client?.auth?.currentUser)&&!adminAccess.pendingVerify&&ap.ctvApproved)||codeUnlocked);
 gate.hidden=unlocked;
 document.body.classList.toggle('auth-locked',!unlocked);
 if($('gate-demo-roles'))$('gate-demo-roles').hidden=!client?.isDemo;
}
function publicField(form,key){return form.elements.namedItem(key);}
const text=(form,key)=>String(publicField(form,key)?.value??'').trim();
const set=(form,key,v)=>{const el=publicField(form,key);if(el)el.value=v??'';};
const say=(id,value)=>{const n=$(id);if(n)n.textContent=value;};
const payload=(result)=>result?.profile??result?.user??result?.data??result;
function authError(e){
 if(e?.code)console.warn('[TimesAuth]',e.code,e.message||'');
 if(e?.code==='auth/wrong-password'||e?.code==='auth/invalid-credential')return 'Email hoặc mật khẩu không đúng.';
 if(e?.code==='auth/email-already-in-use')return 'Email đã có tài khoản. Chọn Đăng nhập hoặc Đăng nhập bằng Google.';
 if(e?.code==='auth/user-not-found')return 'Không tìm thấy tài khoản với email này.';
 if(e?.code==='auth/too-many-requests')return 'Thử quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.';
 if(e?.code==='auth/operation-not-allowed')return 'Chưa bật Đăng nhập Google trên Firebase Console. Vào Authentication → Sign-in method → bật Google rồi thử lại.';
 if(e?.code==='auth/popup-closed-by-user'||e?.code==='auth/cancelled-popup-request')return 'Bạn đã đóng cửa sổ chọn tài khoản Google.';
 if(e?.code==='auth/popup-blocked')return 'Trình duyệt đang chặn cửa sổ bật lên (pop-up). Hãy cho phép pop-up hoặc thử lại.';
 if(e?.code==='auth/unauthorized-domain')return 'Tên miền chưa được thêm vào Authorized Domains trên Firebase.';
 return 'Chưa xác thực được tài khoản'+(e?.code?' ('+e.code+')':'')+'. Kiểm tra kết nối hoặc mở bằng Chrome/Safari.';
}
const isEmbeddedWebView=()=>/FBAN|FBAV|Messenger|Zalo|Line\/|Instagram|MicroMessenger/i.test(navigator.userAgent||'');

async function currentProfile(){
 try{
  const result=await activeRpc('selfProfile',{},{guest:false});
  profile={...payload(result),role:result.role??payload(result)?.role};
  return Boolean(profile?.role);
 }catch{
  if(!client.isDemo&&client.auth?.currentUser){
   profile=sparkFallbackProfile(client.auth.currentUser);
   return Boolean(profile?.role);
  }
  profile=null;return false;
 }
}

export function getActiveOpsPilotEnv(){
 const globalEnv=String(globalThis.__TT_ACTIVE_OPS_DATA_ENV__||'').trim().toLowerCase();
 if(globalEnv==='live')return 'live';
 if(globalEnv==='pilot')return 'pilot';
 try{
  const stored=String(globalThis.sessionStorage?.getItem(OPS_PILOT_ENV_KEY)||'').trim().toLowerCase();
  if(stored==='live')return 'live';
  if(stored==='pilot')return 'pilot';
 }catch(_){}
 return '';
}

export function getActiveOpsPilotPersona(){
 try{
  return String(globalThis.sessionStorage?.getItem(OPS_PILOT_PERSONA_KEY)||'').trim().toLowerCase();
 }catch(_){
  return '';
 }
}

export function isPilotCtvPersonaActive(overrides=null){
 const dataEnv=overrides&&typeof overrides.dataEnv==='string'
  ?String(overrides.dataEnv).trim().toLowerCase()
  :getActiveOpsPilotEnv();
 if(dataEnv!=='pilot')return false;
 const persona=overrides&&typeof overrides.persona==='string'
  ?String(overrides.persona).trim().toLowerCase()
  :getActiveOpsPilotPersona();
 if(persona!=='ctv')return false;
 const isFounder=overrides&&typeof overrides.isSuperAdmin==='boolean'
  ?overrides.isSuperAdmin
  :Boolean(
   adminAccess?.isSuperAdmin===true
   ||String(adminAccess?.email||client?.auth?.currentUser?.email||'').trim().toLowerCase()===SUPER_ADMIN_EMAIL
  );
 return isFounder;
}

const PILOT_BANNER_DEFAULT_H=48;
let pilotBannerResizeObserver=null;
let pilotBannerResizeWinBound=false;

export function syncPilotBannerCssOffset(doc=globalThis.document){
 if(!doc||!doc.documentElement)return 0;
 const banner=doc.getElementById('tt-pilot-ctv-banner');
 const rpBanner=doc.getElementById('tt-roleplay-banner');
 let totalH=0;
 for(const el of [rpBanner,banner]){
  if(!el||el.hidden)continue;
  const rect=typeof el.getBoundingClientRect==='function'?el.getBoundingClientRect():null;
  const measured=Number(rect?.height||el.offsetHeight||0);
  totalH+=measured>0?Math.ceil(measured):PILOT_BANNER_DEFAULT_H;
 }
 doc.documentElement.style.setProperty('--tt-pilot-banner-h',`${totalH}px`);
 if(doc.body)doc.body.classList.toggle('tt-has-pilot-banner',totalH>0);
 return totalH;
}

function getPilotSampleSalesOptions(){
 try{
  const list=normalizeDirectoryStaffList(DEFAULT_COMPANY_DIRECTORY.staff||[],{includeInactive:false,ensureVerifiedActiveStaff:true});
  return list.filter(s=>
   Boolean(s?.email)
   &&s.groupKey==='sales_product'
  );
 }catch(_){
  return [];
 }
}

export async function createPilotSampleRequest({
 dataEnv=getActiveOpsPilotEnv(),
 persona=getActiveOpsPilotPersona(),
 isSuperAdmin=undefined,
 assignedSalesEmail='',
 assignedSalesName='',
 salesOverrideEmail='',
 hotelName='[TEST] Khách sạn mẫu Pilot',
 notes='',
 summary='',
 requestKind='ROOM_INQUIRY',
 checkIn='',
 checkOut='',
 roomsCount=1,
 adults=2,
 opsClient=null,
 getToken=null,
 transport=null,
 baseUrl=''
}={}){
 const normEnv=String(dataEnv||'').trim().toLowerCase();
 if(normEnv!=='pilot'){
  return {ok:false,blocked:true,error:'PILOT_ONLY_BLOCKED',message:'Nút Tạo yêu cầu mẫu (TEST) chỉ hoạt động trên môi trường Pilot.'};
 }
 const allowedFounder=typeof isSuperAdmin==='boolean'
  ?isSuperAdmin
  :Boolean(
   adminAccess?.isSuperAdmin===true
   ||String(adminAccess?.email||client?.auth?.currentUser?.email||'').trim().toLowerCase()===SUPER_ADMIN_EMAIL
  );
 if(!allowedFounder&&persona!=='ctv'){
  return {ok:false,blocked:true,error:'PILOT_ROLE_REQUIRED',message:'Chỉ hỗ trợ tạo yêu cầu mẫu (TEST) trong chế độ thử nghiệm Pilot.'};
 }
 const chosenSalesEmail=String(salesOverrideEmail||assignedSalesEmail||'').trim().toLowerCase();
 let chosenSalesName=String(assignedSalesName||'').trim();
 if(chosenSalesEmail&&!chosenSalesName){
  const hit=getPilotSampleSalesOptions().find(s=>String(s.email||'').trim().toLowerCase()===chosenSalesEmail);
  chosenSalesName=hit?.name||chosenSalesEmail;
 }
 const assignmentStatus=chosenSalesEmail?'ASSIGNED':'UNASSIGNED';
 const clientRequestId='pilot_req_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8);
 const nowIso=new Date().toISOString();
 const cleanHotel=String(hotelName||'[TEST] Khách sạn mẫu Pilot').trim();
 const cleanSummary=String(
  summary
  ||notes
  ||(chosenSalesEmail
   ?`[TEST · CTV Pilot] Yêu cầu mẫu gán Sales ${chosenSalesName||chosenSalesEmail} trên Pilot (0 chạm quỹ và 0 chạm dữ liệu Live).`
   :'[TEST · CTV Pilot] Yêu cầu mẫu chưa phân Sales (về hàng chờ Quản lý) trên Pilot (0 chạm quỹ và 0 chạm dữ liệu Live).')
 ).trim();
 const requestPayload={
  clientRequestId,
  requestKind:String(requestKind||'ROOM_INQUIRY').trim().toUpperCase(),
  entryPoint:'pilot_ctv_banner',
  channel:'web',
  isPilotTest:true,
  dataEnv:'pilot',
  persona:persona||'ctv',
  hotelName:cleanHotel,
  name:String(profile?.fullName||adminAccess?.ctvAccount?.fullName||'CTV Pilot (TEST)').trim(),
  phone:String(profile?.phone||adminAccess?.ctvAccount?.phone||'0969024222').trim(),
  ctvName:String(profile?.fullName||adminAccess?.ctvAccount?.fullName||'CTV Pilot (TEST)').trim(),
  ctvPhone:String(profile?.phone||adminAccess?.ctvAccount?.phone||'0969024222').trim(),
  checkIn:String(checkIn||'').trim(),
  checkOut:String(checkOut||'').trim(),
  roomsCount:Math.max(1,Math.floor(Number(roomsCount||1)||1)),
  adults:Math.max(1,Math.floor(Number(adults||2)||2)),
  assignedSalesEmail:chosenSalesEmail,
  assignedSalesName:chosenSalesEmail?chosenSalesName:'',
  salesOverrideEmail:chosenSalesEmail,
  assignmentStatus,
  summary:cleanSummary,
  notes:cleanSummary
 };
 let apiClient=opsClient;
 if(!apiClient){
  const tokenFn=typeof getToken==='function'
   ?getToken
   :async()=>{
    try{return await client?.auth?.currentUser?.getIdToken?.()||null;}catch(_){return null;}
   };
  const { OpsClient } = await import('../src/utils/OpsClient.js');
  apiClient=new OpsClient({
   getToken:tokenFn,
   ...(typeof transport==='function'?{transport}:{}),
   ...(baseUrl?{baseUrl}:{})
  });
 }
 let apiRes=null;
 try{
  apiRes=await apiClient.createPilotSampleRequest(requestPayload);
 }catch(err){
  const code=String(err?.code||err?.payload?.error||'PILOT_SAMPLE_API_FAILED');
  const status=Number(err?.status||0);
  const message=code==='AUTH_REQUIRED'||status===401
   ?'Chưa xác thực phiên đăng nhập để lưu yêu cầu mẫu lên máy chủ Pilot.'
   :(code==='PILOT_ONLY_BLOCKED'||status===403
    ?(err?.message||'Máy chủ từ chối tạo yêu cầu mẫu (chỉ hoạt động trên môi trường Pilot).')
    :(err?.message||'Chưa lưu được yêu cầu mẫu (TEST) lên máy chủ Pilot. Vui lòng thử lại.'));
  return {ok:false,blocked:status===403,status,error:code,message};
 }
 const requestId=String(apiRes?.requestId||apiRes?.id||'').trim();
 if(!apiRes?.ok||!requestId){
  return {
   ok:false,
   error:'MISSING_REQUEST_ID',
   message:'Máy chủ chưa trả về mã requestId hợp lệ. Chưa xác nhận tạo yêu cầu mẫu (TEST).'
  };
 }
 const requestCode=String(apiRes.requestCode||apiRes.orderCode||requestId).trim();
 const record={
  requestId,
  id:requestId,
  requestCode,
  label:'TEST',
  dataEnv:'pilot',
  isPilotTest:true,
  persona:persona||'ctv',
  hotelName:cleanHotel,
  summary:cleanSummary,
  assignedSalesEmail:String(apiRes.assignedSalesEmail??chosenSalesEmail).trim().toLowerCase(),
  assignedSalesName:String(apiRes.assignedSalesName??(chosenSalesEmail?chosenSalesName:'Chờ phân công')).trim(),
  assignmentStatus:String(apiRes.assignmentStatus||assignmentStatus).trim().toUpperCase(),
  status:String(apiRes.status||'Mới nhận').trim(),
  bellNotified:Boolean(apiRes.bellNotified),
  createdAt:String(apiRes.createdAt||nowIso)
 };
 try{
  if(globalThis.window&&typeof globalThis.window.dispatchEvent==='function'&&typeof globalThis.window.CustomEvent==='function'){
   globalThis.window.dispatchEvent(new globalThis.window.CustomEvent('times-pilot-sample-request-created',{detail:record}));
  }
 }catch(_){}
 return {ok:true,requestId,record,response:apiRes};
}

function syncPilotCtvBanner(){
 if(typeof document==='undefined'||!document.body)return;
 const active=isPilotCtvPersonaActive();
 let banner=$('tt-pilot-ctv-banner');
 if(!active){
  if(banner){
   banner.hidden=true;
   const sampleBtn=banner.querySelector('[data-action="create-pilot-sample-request"]');
   if(sampleBtn)sampleBtn.hidden=true;
  }
  if(pilotBannerResizeObserver){
   try{pilotBannerResizeObserver.disconnect();}catch(_){}
   pilotBannerResizeObserver=null;
  }
  syncPilotBannerCssOffset(document);
  return;
 }
 if(!banner){
  banner=document.createElement('div');
  banner.id='tt-pilot-ctv-banner';
  banner.className='tt-roleplay-banner tt-pilot-ctv-banner';
  banner.setAttribute('data-pilot-ctv-banner','true');
  banner.setAttribute('role','status');
  banner.setAttribute('aria-live','polite');
  const textSpan=document.createElement('span');
  textSpan.id='tt-pilot-ctv-banner-text';
  textSpan.textContent='Đang chạy thử vai CTV Pilot (TEST) — Môi trường Pilot độc lập, không chạm quỹ hay dữ liệu Live.';
  const statusSpan=document.createElement('span');
  statusSpan.id='tt-pilot-ctv-status';
  statusSpan.className='p4note';
  statusSpan.style.marginLeft='8px';
  const salesSelect=document.createElement('select');
  salesSelect.id='tt-pilot-sample-sales-select';
  salesSelect.className='tt-pilot-sales-select';
  salesSelect.setAttribute('aria-label','Chọn Sales nhận yêu cầu mẫu Pilot');
  const unassignedOpt=document.createElement('option');
  unassignedOpt.value='';
  unassignedOpt.textContent='Chưa phân Sales (Hàng chờ Quản lý)';
  salesSelect.append(unassignedOpt);
  for(const s of getPilotSampleSalesOptions()){
   const opt=document.createElement('option');
   opt.value=String(s.email).trim().toLowerCase();
   opt.textContent='Gán Sales: '+s.name;
   salesSelect.append(opt);
  }
  const sampleBtn=document.createElement('button');
  sampleBtn.type='button';
  sampleBtn.id='tt-pilot-sample-req-btn';
  sampleBtn.className='action soft';
  sampleBtn.setAttribute('data-action','create-pilot-sample-request');
  sampleBtn.setAttribute('data-pilot-only','true');
  sampleBtn.textContent='Tạo yêu cầu mẫu (TEST)';
  sampleBtn.onclick=async()=>{
   if(sampleBtn.disabled)return;
   sampleBtn.disabled=true;
   statusSpan.textContent='Đang lưu yêu cầu mẫu (TEST) lên máy chủ Pilot…';
   try{
    const selectedEmail=String(salesSelect.value||'').trim().toLowerCase();
    const res=await createPilotSampleRequest({assignedSalesEmail:selectedEmail});
    if(!res.ok){
     statusSpan.textContent=res.message||'Chưa tạo được yêu cầu mẫu (TEST) trên Pilot.';
     return;
    }
    const routeLabel=res.record.assignedSalesEmail
     ?('gán Sales '+(res.record.assignedSalesName||res.record.assignedSalesEmail))
     :'về hàng chờ Quản lý (chưa phân Sales)';
    statusSpan.textContent='Đã lưu yêu cầu mẫu (TEST) '+res.record.requestCode+' (ID: '+res.requestId+') '+routeLabel+' trên máy chủ Pilot.';
   }finally{
    sampleBtn.disabled=false;
    syncPilotBannerCssOffset(document);
   }
  };
  const exitBtn=document.createElement('button');
  exitBtn.type='button';
  exitBtn.id='tt-pilot-ctv-exit-btn';
  exitBtn.className='action soft';
  exitBtn.setAttribute('data-action','exit-pilot-ctv-persona');
  exitBtn.textContent='Thoát vai CTV Pilot';
  exitBtn.onclick=()=>{
   try{globalThis.sessionStorage?.removeItem(OPS_PILOT_PERSONA_KEY);}catch(_){}
   try{
    if(globalThis.window&&typeof globalThis.window.dispatchEvent==='function'&&typeof globalThis.window.CustomEvent==='function'){
     globalThis.window.dispatchEvent(new globalThis.window.CustomEvent('tt-ops-pilot-persona-changed',{detail:{persona:'',env:getActiveOpsPilotEnv()}}));
    }
   }catch(_){}
   updateHeaderAndNav();
   syncPilotCtvBanner();
   state();
  };
  banner.append(textSpan,salesSelect,sampleBtn,exitBtn,statusSpan);
  const rpBanner=$('tt-roleplay-banner');
  if(rpBanner&&rpBanner.parentNode)rpBanner.parentNode.insertBefore(banner,rpBanner.nextSibling);
  else document.body.prepend(banner);
 }
 banner.hidden=false;
 const sampleBtn=banner.querySelector('[data-action="create-pilot-sample-request"]');
 if(sampleBtn)sampleBtn.hidden=getActiveOpsPilotEnv()!=='pilot';
 syncPilotBannerCssOffset(document);
 if(typeof globalThis.requestAnimationFrame==='function'){
  globalThis.requestAnimationFrame(()=>syncPilotBannerCssOffset(document));
 }
 if(!pilotBannerResizeObserver&&typeof globalThis.ResizeObserver==='function'){
  try{
   pilotBannerResizeObserver=new globalThis.ResizeObserver(()=>syncPilotBannerCssOffset(document));
   pilotBannerResizeObserver.observe(banner);
  }catch(_){}
 }
 if(!pilotBannerResizeWinBound&&globalThis.window&&typeof globalThis.window.addEventListener==='function'){
  pilotBannerResizeWinBound=true;
  globalThis.window.addEventListener('resize',()=>syncPilotBannerCssOffset(document),{passive:true});
 }
}

function updateHeaderAndNav(){
 const logged=Boolean(client.auth?.currentUser);
 const unlocked=logged||codeUnlocked;
 const pilotCtvActive=isPilotCtvPersonaActive();
 const btn=$('p5-account-open'), wsBtn=$('p5-workspace-open'), welcome=$('tt-welcome-cta'), logoutBtn=$('mast-logout-btn');
 if(btn){
  btn.hidden=false;
  btn.classList.toggle('signed',logged);
  if(pilotCtvActive){
   btn.textContent='CTV Pilot (TEST)';
  } else if(adminAccess.isSuperAdmin){
   btn.textContent='Quản trị tối cao';
  } else if(adminAccess.isAdmin&&adminAccess.staffRole){
   btn.textContent=STAFF_ROLE_LABELS[adminAccess.staffRole]||'Quản trị viên';
  } else if(profile?.role){
   const roleText=ROLE_LABELS[profile.role]||profile.role;
   btn.textContent=roleText+(client.isDemo?' (mẫu)':'');
  } else if(logged){
   btn.textContent='Tài khoản CTV';
  } else {
   btn.textContent='Đăng nhập';
  }
 }
 if(logoutBtn)logoutBtn.hidden=!unlocked;
 if(wsBtn)wsBtn.hidden=pilotCtvActive||isRoleplayTab()||!profile?.role||!client.config.workflow;
 if(welcome)welcome.hidden=logged;
 const wsPush=$('p5-ws-push');
 if(wsPush)wsPush.hidden=!profile?.role||!client.config.vapidKey||profile.role==='guest_code';
 syncPilotCtvBanner();
}

function state(){
 const logged=Boolean(client.auth?.currentUser);
 const currentUid=String(client.auth?.currentUser?.uid||'');
 const ap=computeApprovalState();
 const canUnlock=!ap.isBlockedPendingOrRejected&&canUnlockCtvVault({
  uid:currentUid,
  isSuperAdmin:Boolean(adminAccess.isSuperAdmin),
  isAdmin:Boolean(adminAccess.isSuperAdmin||adminAccess.isAdmin),
  isStaff:Boolean(ap.isStaff),
  staffRole:adminAccess.staffRole||'ctv',
  pendingVerify:Boolean(adminAccess.pendingVerify),
  approvalStatus:ap.approvalStatus,
  ctvApproved:Boolean(ap.ctvApproved),
  accountDoc:adminAccess.ctvAccount||null,
  hasValidAccessCode:Boolean(codeUnlocked)
 });
 if((lastAuthenticatedUid&&lastAuthenticatedUid!==currentUid)||(wasLastStateUnlocked&&!canUnlock)){
  const rp=isRoleplayTab();
  purgeSensitivePricingCache({deleteCookie:!rp&&!canUnlock,dispatchEvent:!canUnlock,roleplaySafe:rp}).catch(()=>{});
 }
 lastAuthenticatedUid=currentUid;
 wasLastStateUnlocked=canUnlock;
 const unverified=logged&&!client.isDemo&&client.auth.currentUser?.emailVerified===false;
 const isOpsPushEligible=Boolean(logged&&!ap.isBlockedPendingOrRejected&&(ap.isStaff||adminAccess.isAdmin||adminAccess.isSuperAdmin));
 if(logged&&currentUid&&!isRoleplayTab()&&!client.isDemo&&lastReconciledPushUid!==currentUid){
  lastReconciledPushUid=currentUid;
  (async()=>{
   try{
    const idToken=isOpsPushEligible?(await client?.auth?.currentUser?.getIdToken?.().catch(()=>'')||''):'';
    await reconcilePushOwnershipOnLogin({
     uid:currentUid,
     isOpsEligible:isOpsPushEligible,
     idToken,
     firebaseApp:client?.app||null,
     vapidKey:typeof client?.config?.vapidKey==='string'?client.config.vapidKey.trim():'',
     fetcher:getFetcher(),
     resolveVapidFn:resolveActivePushVapidKey
    });
   }catch(_){}
  })();
 }else if(!logged){
  lastReconciledPushUid='';
 }
 if($('p5-auth-form'))$('p5-auth-form').hidden=logged;
 if($('p5-demo-roles'))$('p5-demo-roles').hidden=logged||!client.isDemo;
 if($('p5-enroll'))$('p5-enroll').hidden=!logged||Boolean(profile?.role)||ap.isBlockedPendingOrRejected;
 if($('p5-signed'))$('p5-signed').hidden=!logged;
 if($('p5-list'))$('p5-list').hidden=!profile?.role||ap.isBlockedPendingOrRejected;
 if($('p5-push')){
  const canShowPush=isOpsPushEligible||Boolean(profile?.role&&client.config.vapidKey&&profile.role!=='guest_code'&&!ap.isBlockedPendingOrRejected);
  $('p5-push').hidden=!canShowPush;
  if(canShowPush){
   const hasRegToken=(()=>{try{return Boolean(globalThis.localStorage?.getItem(PUSH_TOKEN_STORAGE_KEY));}catch(_){return false;}})();
   $('p5-push').textContent=hasRegToken?'Đã bật thông báo (kiểm tra lại)':'Bật thông báo';
  }
 }
 syncBellPaymentAndPushControls(isOpsPushEligible);
 if($('p5-resend-verify'))$('p5-resend-verify').hidden=!unverified;
 if(ap.isBlockedPendingOrRejected){
  say('p5-role',PENDING_APPROVAL_MESSAGE);
 } else if(profile?.role){
  const label=ROLE_LABELS[profile.role]||profile.role;
  const who=profile.fullName||profile.email||'Tài khoản Times Travel';
  say('p5-role','Đã đăng nhập: '+who+' · Vai trò: '+label+(client.remember?' (đã ghi nhớ đăng nhập)':''));
 } else if(logged){
  say('p5-role','Xác minh email, sau đó hoàn tất hồ sơ CTV.');
 }
 if(!logged||ap.isBlockedPendingOrRejected){
  if($('p5-order-data'))$('p5-order-data').replaceChildren();
  const ws=$('p5-workspace');
  if(ws&&!ws.hidden)closeWorkspace();
 }
 updateHeaderAndNav();
 syncGate();
 const audienceType=resolvePortalAudienceType(buildCurrentAudienceContext());
 const assignedSalesEmail=String(adminAccess.ctvAccount?.assignedSalesEmail||profile?.assignedSalesEmail||'').trim().toLowerCase();
 const assignedSalesName=String(adminAccess.ctvAccount?.assignedSalesName||profile?.assignedSalesName||'').trim();
 const rawSalesStaff=Array.isArray(globalThis?.window?.__ttActiveSalesList)&&globalThis.window.__ttActiveSalesList.length
  ? globalThis.window.__ttActiveSalesList
  : (globalThis?.window?.__ttSiteContent?.directory?.staff||globalThis?.window?.__ttSiteContent?.publicSales||DEFAULT_COMPANY_DIRECTORY.staff||[]);
 const activeSalesList=normalizeDirectoryStaffList(rawSalesStaff,{includeInactive:false,ensureVerifiedActiveStaff:true}).filter(s=>
  Boolean(s?.email)
  &&s.acceptingOrders!==false
  &&(s.groupKey==='sales_product'||s.acceptingOrders===true)
 );
 document.dispatchEvent(new CustomEvent('times-firebase-user',{detail:{
  logged,
  authBootDone,
  isKlvEntry:isKlvEntryRoute(),
  uid:currentUid,
  email:adminAccess.email||String(client.auth?.currentUser?.email||'').toLowerCase(),
  isSuperAdmin:Boolean(adminAccess.isSuperAdmin),
  isAdmin:Boolean(adminAccess.isSuperAdmin||adminAccess.isAdmin),
  isStaff:Boolean(ap.isStaff),
  staffRole:adminAccess.staffRole||'ctv',
  approvalStatus:ap.approvalStatus,
  ctvApproved:Boolean(ap.ctvApproved),
  ctvAccess:Boolean(ap.ctvApproved),
  pendingVerify:Boolean(adminAccess.pendingVerify),
  pendingAdminVerify:Boolean(adminAccess.pendingVerify),
  accountDoc:adminAccess.ctvAccount||null,
  ctvAccount:adminAccess.ctvAccount||null,
  assignedSalesEmail,
  assignedSalesName,
  activeSalesList,
  isRoleplay:isRoleplayTab(),
  pilotPersonaActive:isPilotCtvPersonaActive()?'ctv':'',
  isPilotCtvPersona:isPilotCtvPersonaActive(),
  codeUnlocked:Boolean(codeUnlocked),
  audienceType,
  isGuestCodeSession:audienceType==='guest_code',
  permissions:adminAccess.permissions||{},
  user:client.auth?.currentUser||null,
  profile,
  getToken:async()=>{try{return await client.auth?.currentUser?.getIdToken()||null;}catch{return null;}}
 }}));
}

function closeWorkspace(){
 const ws=$('p5-workspace');
 if(ws)ws.hidden=true;
 if($('p5-workspace-open'))$('p5-workspace-open').classList.remove('active');
 const dsOpen=Boolean($('tt-design-studio')&&!$('tt-design-studio').hidden);
 if(!dsOpen){
  if($('tt-floating-ws-backdrop'))$('tt-floating-ws-backdrop').hidden=true;
  document.body.classList.remove('tt-modal-open');
 }
 document.dispatchEvent(new CustomEvent('tt-floating-ws-change',{detail:{open:dsOpen,target:'p5-workspace'}}));
}

function openWorkspace(){
 const ws=$('p5-workspace');if(!ws)return;
 const dr=$('tt-side-drawer');
 if(dr){dr.classList.remove('open');dr.setAttribute('aria-hidden','true');}
 if($('tt-drawer-backdrop'))$('tt-drawer-backdrop').hidden=true;
 if($('tt-drawer-open'))$('tt-drawer-open').setAttribute('aria-expanded','false');
 document.body.classList.remove('tt-drawer-open');
 if($('tt-design-studio'))$('tt-design-studio').hidden=true;
 for(const id of ['tt-design-open','tt-ai-connect-open','tt-admins-open','tt-landtour-write-open','tt-ctv-approve-open','tt-deals-open','tt-incentives-open'])if($(id))$(id).classList.remove('active');
 ws.classList.add('tt-floating-ws-modal');
 ws.hidden=false;
 if($('tt-floating-ws-backdrop'))$('tt-floating-ws-backdrop').hidden=false;
 document.body.classList.add('tt-modal-open');
 if($('tt-ve-fab'))$('tt-ve-fab').hidden=true;
 if($('p5-workspace-open'))$('p5-workspace-open').classList.add('active');
 const roleLabel=ROLE_LABELS[profile?.role]||'Quản lý';
 say('p5-ws-badge',client.isDemo?'Chế độ trải nghiệm mẫu · '+roleLabel:'Không gian làm việc · '+roleLabel);
 say('p5-ws-title',profile?.fullName||roleLabel);
 document.dispatchEvent(new CustomEvent('tt-floating-ws-change',{detail:{open:true,target:'p5-workspace'}}));
}

function card(row){
 const d=make('article',undefined,'catalog-card'), h=make('h3',row.requestCode||'Yêu cầu');d.append(h);
 d.append(make('p',[row.hotelName,row.status].filter(Boolean).join(' · ')));
 if(row.checkIn&&row.checkOut)d.append(make('p','Nhận '+row.checkIn+' · trả '+row.checkOut,'p4note'));
 if(row.requestId||row.id){
  const k=row.requestId||row.id;
  const b=make('button','Mở yêu cầu','action soft');b.type='button';b.onclick=()=>openOrder(k,true);d.append(b);
 }
 return d;
}

async function openOrder(id,change=false){
 if(!requestIdOk(id)||!profile){say('p5-account-status','Đăng nhập tài khoản được giao để mở yêu cầu.');return;}
 if(change){const url=new URL(location.href);url.searchParams.set('view','request');url.searchParams.set('id',id);history.replaceState(history.state,'',url);}
 if(!$('p5-account').open)$('p5-account').showModal();
 const box=$('p5-order-data'),tick=++tabSeq;box.replaceChildren(make('p','Đang đọc yêu cầu…','p4note'));
 try{
  const response=await activeRpc('getRequest',{requestId:id},{guest:false});
  if(tick!==tabSeq)return;
  const row=response.request??response.item??response.data;if(!row)throw Error('REQUEST_DENIED');
  box.replaceChildren(
   make('h3',row.requestCode??'Chi tiết yêu cầu'),
   make('p',row.hotelName||''),
   make('p',allowedActions.includes(row.status)?row.status:'Chưa có trạng thái',row.overdue?'quote-alert':'p4note')
  );
  if(row.roomName)box.append(make('p','Hạng phòng: '+row.roomName));
  if(Number.isSafeInteger(row.quotedEstimate)&&row.quotedEstimate>0)box.append(make('p','Báo giá: '+new Intl.NumberFormat('vi-VN').format(row.quotedEstimate)+' ₫','p4total'));
  if(row.quoteNote)box.append(make('p',row.quoteNote,'p4note'));
  if(row.checkIn&&row.checkOut)box.append(make('p','Nhận '+row.checkIn+' · trả '+row.checkOut,'p4note'));
  if(row.tourkitBookingCode)box.append(make('p','Mã Tourkit: '+row.tourkitBookingCode));
  if(Array.isArray(row.activityLogs)&&row.activityLogs.length){
   const d=make('details');d.append(make('summary','Lịch sử hoạt động ('+row.activityLogs.length+')'));
   const ul=make('ul',undefined,'tt-activity-list');
   for(const lg of row.activityLogs.slice(-8)){ul.append(make('li',(lg.at?lg.at.slice(0,16).replace('T',' ')+' · ':'')+(lg.event||lg.action||'Cập nhật')));}
   d.append(ul);box.append(d);
  }
  const mutate=async(action,input)=>{
   try{
    await activeRpc(action,{requestId:id,...input},{guest:false,includePriceCode:action==='editRequest'});
    await openOrder(id);
    if($('p5-workspace')&&!$('p5-workspace').hidden)await dashboard({range:'today'});
   }catch(e){throw Error(errorText(e));}
  };
  renderRequestDetailActions(box,row,{role:profile.role,
   edit:request=>mutate('editRequest',{request}),
   cancel:()=>mutate('updateRequest',{status:'Hủy'}),
   confirm:input=>mutate('updateRequest',{status:'Đã xác nhận',...input}),
   complete:()=>mutate('updateRequest',{status:'Hoàn tất'})});
  if(profile.role==='sales'&&row.status==='Mới nhận'){
   const b=make('button','Tiếp nhận xử lý','action p4primary');b.type='button';
   b.onclick=async()=>{b.disabled=true;try{await activeRpc('acknowledgeRequest',{requestId:id},{guest:false});await openOrder(id);}catch(e){say('p5-account-status',errorText(e));b.disabled=false;}};
   box.append(b);
  }
 }catch(e){if(tick===tabSeq)box.replaceChildren(make('p',errorText(e)));}
}

function signedLink(){
 const p=new URLSearchParams(location.search);return p.get('view')==='request'&&requestIdOk(p.get('id'))?p.get('id'):null;
}
function pref(form,p){
 const ctv=adminAccess.ctvAccount;
 const name=String(p?.fullName??p?.displayName??ctv?.fullName??'').trim();
 const phone=String(p?.phoneNormalized??p?.phone??ctv?.phone??'').trim();
 const email=String(p?.email??ctv?.email??client?.auth?.currentUser?.email??'').trim();
 for(const [k,v] of [['name',name],['phone',phone],['email',email]])set(form,k,v);
 return {name,phone,email};
}

async function dashboard(input={range:'today'}){
 openWorkspace();
 const tick=++tabSeq,host=$('p5-workspace-body')||$('p5-order-data');
 host.replaceChildren(make('p','Đang đọc mục quản lý…','p4note'));
 try{
  const data=await activeRpc('dashboard',input,{guest:false});
  if(tick!==tabSeq)return;
  const inputRange=input;
  const update=(a,body)=>activeRpc(a,body,{guest:false}).then(async r=>{await dashboard(inputRange);return r;}).catch(e=>{throw Error(errorText(e));});
  const actions={
   getToken:()=>(typeof client?.auth?.currentUser?.getIdToken==='function'?client.auth.currentUser.getIdToken():Promise.resolve('')),
   openRequest:id=>openOrder(id,true),
   openPrices:()=>{if($('p5-account').open)$('p5-account').close();closeWorkspace();document.querySelector('[data-route=catalog]')?.click();},
   refresh:q=>dashboard(q),
   acknowledge:id=>update('acknowledgeRequest',{requestId:id}),
   sendQuote:(id,v)=>update('updateRequest',{requestId:id,status:'Đã báo giá',...v}),
   assign:(id,v)=>update('assignRequest',{requestId:id,salesUid:v.assignedSalesUid,reason:v.reason}),
   saveTourkit:async(id,code)=>{
    const {request}=await activeRpc('getRequest',{requestId:id},{guest:false});
    return update('recordTourkit',{requestId:id,code,status:'PENDING_REVIEW',source:'MANUAL_STAFF',evidenceAt:new Date().toISOString(),
     evidenceRef:'manual:'+id.slice(0,32),checkIn:request.checkIn,checkOut:request.checkOut});
   },
   support:id=>openSupport(id),
   setConsent:(id,v)=>update('setCustomerConsent',{requestId:id,...v}),
   updateTicket:(ticketId,state)=>update('updateSupportTicket',{ticketId,state}),
   redeemVoucher:(requestId,voucherId)=>update('redeemVoucher',{requestId,voucherId})
  };
  if(data.role==='admin')Object.assign(actions,{
   saveReminders:settings=>update('saveReminders',{settings}),
   saveSalesAvailability:x=>update('saveSalesAvailability',x),
   checkWebDb:async()=>initOpts.priceStatus?.()??'Chưa đọc được trạng thái nguồn giá.',
   revokeStaff:x=>update('revokeStaffAccess',x),
   manageAccessCodes:()=>openAdminConfig('codes'),
   manageSales:()=>openAdminConfig('assign'),
   manageVouchers:()=>openVoucherConfig(),
   exportBackup:async()=>{const r=await activeRpc('backupStatus',{},{guest:false});say('p5-ws-status',r.backupAcceptedAt?'Drive đã nhận bản mã hóa gần nhất: '+r.backupAcceptedAt:'Chưa có bản sao lưu Drive được kiểm chứng.');}
  });
  if(data.role==='ctv')renderCtvDashboard(host,{data,actions});
  else if(['sales','cskh'].includes(data.role))renderSalesDashboard(host,{data,actions});
  else if(['team_lead','admin'].includes(data.role))renderAdminDashboard(host,{data,actions});
  else host.replaceChildren(make('p','Tài khoản này không có trang quản lý.'));
 }catch(e){if(tick===tabSeq)host.replaceChildren(make('p',errorText(e)));}
}

function openAdminConfig(mode){
 const d=$('p6-admin'),a=$('p6-code-form'),b=$('p6-assign-form');
 a.hidden=mode!=='codes';b.hidden=mode!=='assign';a.reset();b.reset();say('p6-admin-status','');$('p6-admin-code').value='';$('p6-admin-code').hidden=true;
 d.showModal();
}
function openVoucherConfig(){
 const d=$('p6-voucher-dialog'),f=$('p6-voucher-form');
 if(!d||!f)return;
 f.reset();say('p6-voucher-status','');d.showModal();
}
function openSupport(requestId){
 const f=$('p6-support-form');f.reset();delete f.dataset.key;f.querySelector('button[type=submit]').disabled=false;f.dataset.requestId=requestId;say('p6-support-status','');
 syncCompanyContactsUi(document,context?.directory||DEFAULT_COMPANY_DIRECTORY);
 $('p6-support').showModal();
}

async function resolveActivePushVapidKey(idToken){
 const staticKey=typeof client?.config?.vapidKey==='string'?client.config.vapidKey.trim():'';
 if(staticKey)return staticKey;
 if(!idToken)return '';
 const cfg=await fetchWebPushConfig({idToken});
 return cfg?.enabled&&cfg.vapidPublicKey?cfg.vapidPublicKey:'';
}

async function triggerPush(statusId){
 try{
  if(client.isDemo){
   const r=await client.rpc('registerPush',{device:{platform:'preview'}},{guest:false});
   say(statusId,r.message);return r;
  }
  const idToken=await client?.auth?.currentUser?.getIdToken?.().catch(()=>'')||'';
  const vapidKey=await resolveActivePushVapidKey(idToken);
  if(!vapidKey){
   const msg='Thông báo đẩy đang chờ cấu hình VAPID Key trên máy chủ.';
   say(statusId,msg);
   return {ok:false,reason:'PUSH_NOT_CONFIGURED',message:msg};
  }
  const isOpsStaff=Boolean(adminAccess?.isAdmin||adminAccess?.isSuperAdmin||['sales','accountant','manager','operator','product','cskh','team_lead','admin','super_admin'].includes(String(adminAccess?.staffRole||'').toLowerCase()));
  const registerFn=isOpsStaff&&idToken
   ?input=>registerOpsPushDevice({...input,idToken})
   :input=>client.rpc('registerPush',{device:input},{guest:false});
  const result=await enablePush({
   firebaseApp:client.app,
   vapidKey,
   register:registerFn,
   deviceName:'Times Travel App'
  });
  say(statusId,result?.message??'Thiết bị đã được kiểm tra.');
  if(result?.ok){
   const boundUid=String(client?.auth?.currentUser?.uid||'').trim();
   if(boundUid&&isOpsStaff){
    try{globalThis.localStorage?.setItem(PUSH_BOUND_UID_STORAGE_KEY,boundUid);}catch(_){}
   }
   if($('p5-push'))$('p5-push').textContent='Đã bật thông báo (kiểm tra lại)';
  }
  return result;
 }catch{
  const msg='Chưa bật được thông báo trên máy này.';
  say(statusId,msg);
  return {ok:false,message:msg};
 }
}

let bellActiveGroup='all';
function syncBellPaymentAndPushControls(isOpsEligible){
 const pop=$('tt-hdr-noti-pop');
 if(!pop||typeof document==='undefined')return;
 const existingBar=$('tt-bell-t29-bar');
 if(!isOpsEligible||isPilotCtvPersonaActive()){
  if(existingBar)existingBar.hidden=true;
  bellActiveGroup='all';
  return;
 }
 let bar=existingBar;
 if(!bar){
  bar=document.createElement('div');
  bar.id='tt-bell-t29-bar';
  bar.className='tt-bell-t29-bar';
  const tabAll=document.createElement('button');
  tabAll.type='button';
  tabAll.id='tt-bell-tab-all';
  tabAll.className='action soft tt-bell-bar-btn tt-bell-tab-btn';
  tabAll.dataset.bellGroup='all';
  tabAll.setAttribute('aria-pressed','true');
  tabAll.textContent='Tất cả';
  const tabPay=document.createElement('button');
  tabPay.type='button';
  tabPay.id='tt-bell-tab-payment';
  tabPay.className='action soft tt-bell-bar-btn tt-bell-tab-btn';
  tabPay.dataset.bellGroup='payment';
  tabPay.setAttribute('aria-pressed','false');
  tabPay.textContent='Thanh toán';
  const pushBtn=document.createElement('button');
  pushBtn.type='button';
  pushBtn.id='tt-bell-push-btn';
  pushBtn.className='action soft tt-bell-bar-btn tt-bell-push-btn';
  pushBtn.textContent='Bật thông báo';
  const statusLine=document.createElement('div');
  statusLine.id='tt-bell-push-status';
  statusLine.className='tt-bell-push-status';
  statusLine.style.display='none';
  const loadGroupList=async(grp)=>{
   bellActiveGroup=grp;
   tabAll.setAttribute('aria-pressed',grp==='all'?'true':'false');
   tabPay.setAttribute('aria-pressed',grp==='payment'?'true':'false');
   const listEl=$('tt-hdr-noti-list');
   if(!listEl)return;
   try{
    const tok=await client?.auth?.currentUser?.getIdToken?.().catch(()=>'')||'';
    if(!tok)return;
    const headers={Authorization:'Bearer '+tok,'Content-Type':'application/json'};
    const activePersona=(()=>{try{return String(globalThis.sessionStorage?.getItem(OPS_PILOT_PERSONA_KEY)||'').trim().toLowerCase();}catch(_){return '';}})();
    if(activePersona&&activePersona!=='ctv')headers['X-TT-Pilot-Persona']=activePersona;
    const res=await fetch('/api/ops-comments',{
     method:'POST',
     headers,
     credentials:'omit',
     cache:'no-store',
     body:JSON.stringify({action:'list_notifications',group:grp,limit:30})
    });
    if(!res.ok)return;
    const data=await res.json().catch(()=>null);
    if(!data?.ok)return;
    const payUnread=Number(data?.unreadByGroup?.payment||0);
    tabPay.textContent=payUnread>0?`Thanh toán (${payUnread})`:'Thanh toán';
    const items=Array.isArray(data.notifications)?data.notifications:[];
    if(grp==='payment'){
     listEl.replaceChildren();
     if(!items.length){
      const p=document.createElement('p');
      p.className='p4note';
      p.style.cssText='padding:10px;margin:0;';
      p.textContent='Chưa có thông báo thanh toán nào.';
      listEl.appendChild(p);
      return;
     }
     for(const it of items){
      const row=document.createElement('button');
      row.type='button';
      row.className='tt-noti-payment-item'+(it.isRead?'':' is-unread');
      row.style.cssText='display:block;width:100%;text-align:left;padding:8px 10px;border:0;border-bottom:1px solid #f1f5f9;background:'+(it.isRead?'#fff':'#ecfdf5')+';cursor:pointer;';
      const titleEl=document.createElement('strong');
      titleEl.style.cssText='display:block;font-size:12.5px;color:#0f172a;';
      titleEl.textContent=String(it.title||'Đã nhận tiền');
      const bodyEl=document.createElement('div');
      bodyEl.style.cssText='font-size:12px;color:#334155;white-space:pre-line;margin-top:2px;';
      bodyEl.textContent=String(it.message||'');
      row.append(titleEl,bodyEl);
      row.onclick=async()=>{
       try{
        await fetch('/api/ops-comments',{
         method:'POST',
         headers,
         credentials:'omit',
         cache:'no-store',
         body:JSON.stringify({action:'mark_notifications_read',ids:it.notificationId?[it.notificationId]:[],orderCode:it.orderCode||''})
        });
       }catch(_){}
       if(it.orderCode){
        const code=String(it.orderCode).trim().toUpperCase();
        try{globalThis.location.hash='#ops/order/'+encodeURIComponent(code);}catch(_){}
        try{globalThis.location.assign('/KLV?order='+encodeURIComponent(code));}catch(_){}
       }
      };
      listEl.appendChild(row);
     }
    }
   }catch(_){}
  };
  tabAll.onclick=()=>loadGroupList('all');
  tabPay.onclick=()=>loadGroupList('payment');
  pushBtn.onclick=async()=>{
   pushBtn.disabled=true;
   statusLine.style.display='block';
   const r=await triggerPush('tt-bell-push-status');
   if(r?.ok){
    pushBtn.textContent='Đã bật thông báo';
    pushBtn.setAttribute('data-push-enabled','1');
    pushBtn.classList.add('is-push-enabled');
   }
   pushBtn.disabled=false;
  };
  bar.append(tabAll,tabPay,pushBtn,statusLine);
  const headEl=pop.querySelector('.tt-hdr-noti-head');
  if(headEl&&headEl.nextSibling)pop.insertBefore(bar,headEl.nextSibling);
  else pop.prepend(bar);
 }
 bar.hidden=false;
}

export async function initP5(opts={}){
 initOpts=opts;readGuest=opts.readGuest??(()=>null);
 if(typeof activeClearSignupOtpFlow==='function'){
  try{activeClearSignupOtpFlow({hideBox:true});}catch(_){}
 }
 authBootDone=false;
 gateUserInteracting=false;
 codeUnlocked=false;
 openedFromGuestHero=false;
 activeGateTab=getDefaultGateTab();
 attachPilotGateGlobal();
 const inRoleplay=detectAndPersistRoleplayFlag();
 if(opts.fsClient)fsAdminClient=opts.fsClient;
 if(inRoleplay)fsAdminClient.roleplay=true;

 const pendingKlvBeforeBoot=!inRoleplay?readPendingKlvTarget():null;
 const hasPendingGoogleRedirect=(()=>{try{return Boolean(globalThis.sessionStorage?.getItem('tt_google_mode'));}catch(_){return false;}})();
 const hasPwaHardUpdateToken=(()=>{try{return new URLSearchParams(String(globalThis.location?.search||'')).has('_u');}catch(_){return false;}})();
 if(isKlvEntryRoute()){
  try{if(typeof document!=='undefined'&&document.documentElement)document.documentElement.dataset.entry='klv';}catch(_){}
  captureKlvTargetFromLocation();
 }else if(pendingKlvBeforeBoot&&(hasPendingGoogleRedirect||hasPwaHardUpdateToken)){
  try{
   if(typeof document!=='undefined'&&document.documentElement)document.documentElement.dataset.entry='klv';
   if(typeof globalThis.history?.replaceState==='function'){
    const qs=new URLSearchParams();
    if(pendingKlvBeforeBoot.order)qs.set('order',pendingKlvBeforeBoot.order);
    if(pendingKlvBeforeBoot.comment)qs.set('comment',pendingKlvBeforeBoot.comment);
    if(pendingKlvBeforeBoot.tab)qs.set('tab',pendingKlvBeforeBoot.tab);
    if(pendingKlvBeforeBoot.requestId)qs.set('requestId',pendingKlvBeforeBoot.requestId);
    const qStr=qs.toString();
    globalThis.history.replaceState(globalThis.history.state,'','/KLV'+(qStr?'?'+qStr:''));
   }
  }catch(_){}
 }
 if(!isKlvEntryRoute()&&isPublicTrackRoute()){
  mountPublicTrackOverlayIfNeeded({
   transport:typeof opts.fetcher==='function'?opts.fetcher:undefined,
   onBackToPortal:()=>{try{state();}catch(_){}}
  }).catch(()=>{});
 }

 const getPilotDraftScope=()=>{
  if(typeof globalThis.__TT_OPS_DRAFT_CONTEXT_OVERRIDE__==='function'){
   try{
    const opsScope=globalThis.__TT_OPS_DRAFT_CONTEXT_OVERRIDE__();
    if(opsScope&&typeof opsScope==='object')return opsScope;
   }catch(_){}
  }
  const u=client?.auth?.currentUser||null;
  const uid=String(u?.uid||(codeUnlocked?'ctv_code_session':'anon')).trim()||'anon';
  const role=String(
   adminAccess?.isSuperAdmin?'super_admin':(adminAccess?.isAdmin?(adminAccess.staffRole||'admin'):(profile?.role||adminAccess?.staffRole||(codeUnlocked?'ctv':'guest')))
  ).trim().toLowerCase()||'guest';
  let personaScope='self';
  try{
   if(isRoleplayTab())personaScope='roleplay';
   else{
    const p=String(globalThis.sessionStorage?.getItem('tt_ops_pilot_persona')||'').trim().toLowerCase();
    if(p)personaScope='persona_'+p;
   }
  }catch(_){}
  const dataEnv=client?.isDemo?'demo':(String(globalThis.__TT_ACTIVE_OPS_DATA_ENV__||'pilot').trim().toLowerCase()||'pilot');
  return {uid,role,personaScope,dataEnv};
 };

 loadPwaDraftBridge().then(b=>{
  if(!b)return;
  if(typeof b.setPwaDraftContextGetter==='function'){
   b.setPwaDraftContextGetter(getPilotDraftScope);
  }
  if(typeof b.registerPwaDraftProvider==='function'){
   b.registerPwaDraftProvider('pilot5_request_modal',{
    hasUnsavedWork:()=>{
     const dlg=$('p4-request');
     if(!dlg||!dlg.open)return false;
     const reqTxt=String($('p4-request-text')?.value||'').trim();
     return Boolean(reqTxt);
    },
    capture:()=>{
     const dlg=$('p4-request');
     if(!dlg||!dlg.open)return null;
     const f=$('p5-send-form');
     const reqTxt=String($('p4-request-text')?.value||'').trim();
     if(!reqTxt)return null;
     return {
      requestText:reqTxt,
      contactName:f?text(f,'name'):'',
      contactPhone:f?text(f,'phone'):'',
      contactEmail:f?text(f,'email'):'',
      salesOverrideEmail:String($('p5-sales-override')?.value||'').trim()
     };
    }
   });
  }
 }).catch(()=>{});
 if(isKlvEntryRoute()){
  const gateEl=$('tt-auth-gate');
  if(gateEl)gateEl.hidden=true;
  setGateLoading(true,'Đang xác thực phiên Khu làm việc…');
 }

 const rpBanner=$('tt-roleplay-banner');
 if(rpBanner)rpBanner.hidden=!inRoleplay;
 const refStaffCode=persistReferralStaffCodeFromUrl();
 if(refStaffCode&&$('gate-signup-staff-code'))$('gate-signup-staff-code').value=refStaffCode;

 // CRITICAL v3.0 FIX: Bind 4-Tab Auth Gate & password toggles SYNCHRONOUSLY BEFORE any await/Firebase CDN load
 // so Messenger/Zalo/mobile in-app browsers respond immediately to taps on all 4 tabs!
 const gateTabs=[...document.querySelectorAll('[data-gate-tab]')];
 const gatePanels={signin:$('tt-gate-signin'),signup:$('tt-gate-signup'),code:$('tt-gate-code'),admin:$('tt-gate-admin')};
 let tsWidgetId=null, tsSignupWidgetId=null, tsScriptLoaded=false, cachedTurnstileSiteKey='';
 const tsPendingBoxes=new Set();
 let signupFormOpenedAtMs=Date.now();
 let otpCooldownTimer=null;
 const resetSignupOtpState=()=>({email:'',phone:'',staffCode:'',channel:'zalo',deliveryMode:'',expiresInSec:900,phoneVerificationStatus:'',challengeToken:'',proofToken:'',fallbackToken:'',verified:false,fallbackManual:false});
 let signupOtpState=resetSignupOtpState();
 const readSignupStaffCode=(f)=>String(text(f,'staffCode')||text(f,'inviteCode')||'').trim().toUpperCase();
 const cachedPendingProof=readPendingRegProof();
 if(cachedPendingProof&&cachedPendingProof.otpProofToken){
  signupOtpState={
   email:String(cachedPendingProof.email||'').toLowerCase(),
   phone:String(cachedPendingProof.phone||''),
   staffCode:String(cachedPendingProof.staffCode||'').toUpperCase(),
   channel:String(cachedPendingProof.otpChannel||'zalo'),
   deliveryMode:String(cachedPendingProof.deliveryMode||''),
   expiresInSec:900,
   phoneVerificationStatus:cachedPendingProof.otpFallbackManual?'PENDING_PHONE_VERIFY':'VERIFIED',
   challengeToken:'',
   proofToken:String(cachedPendingProof.otpProofToken||''),
   fallbackToken:String(cachedPendingProof.fallbackToken||''),
   verified:Boolean(cachedPendingProof.otpVerified!==false),
   fallbackManual:Boolean(cachedPendingProof.otpFallbackManual)
  };
 }

 async function mountTurnstileIfNeeded(targetBoxId='tt-turnstile-box'){
  if(!isEdgeOrigin())return;
  const box=$(targetBoxId);
  if(!box)return;
  if(!cachedTurnstileSiteKey){
   try{
    const r=await getFetcher()('./config.json',{cache:'default'});
    if(r.ok){const c=await r.json();cachedTurnstileSiteKey=String(c?.TURNSTILE_SITE_KEY||'').trim();}
   }catch(_){}
  }
  if(!cachedTurnstileSiteKey)return;
  const renderBox=(boxId)=>{
   if(typeof window.turnstile?.render!=='function')return;
   const targetEl=$(boxId);
   if(!targetEl)return;
   if(boxId==='tt-signup-turnstile-box'){
    if(tsSignupWidgetId!==null){try{window.turnstile.reset(tsSignupWidgetId);}catch(_){}return;}
    tsSignupWidgetId=window.turnstile.render(targetEl,{sitekey:cachedTurnstileSiteKey,theme:'light'});
    return;
   }
   if(tsWidgetId!==null){try{window.turnstile.reset(tsWidgetId);}catch(_){}return;}
   tsWidgetId=window.turnstile.render(targetEl,{sitekey:cachedTurnstileSiteKey,theme:'light'});
  };
  const renderPending=()=>{
   for(const id of Array.from(tsPendingBoxes)){
    tsPendingBoxes.delete(id);
    renderBox(id);
   }
  };
  if(typeof window.turnstile?.render==='function'){renderBox(targetBoxId);return;}
  tsPendingBoxes.add(targetBoxId);
  if(!tsScriptLoaded){
   tsScriptLoaded=true;
   const sc=document.createElement('script');
   sc.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
   sc.async=true;sc.defer=true;
   sc.onload=renderPending;
   document.head.appendChild(sc);
  }
 }
 const showGateTab=(tab,{prefillInvite='',preserveStatus=false}={})=>{
  gateUserInteracting=true;
  activeGateTab=tab||getDefaultGateTab();
  if($('tt-gate-pending-box'))$('tt-gate-pending-box').hidden=true;
  const tabStrip=$('tt-auth-gate')?.querySelector?.('[role="tablist"]');
  if(tabStrip)tabStrip.hidden=false;
  syncGateTabUi($('tt-auth-gate'),activeGateTab);
  if(!preserveStatus)say('tt-gate-status','');
  if(activeGateTab==='code')mountTurnstileIfNeeded('tt-turnstile-box');
  if(activeGateTab==='signup'){
   signupFormOpenedAtMs=Date.now();
   if(prefillInvite&&$('tt-gate-signup')){
    if(publicField($('tt-gate-signup'),'staffCode'))set($('tt-gate-signup'),'staffCode',prefillInvite);
    else set($('tt-gate-signup'),'inviteCode',prefillInvite);
   }
   mountTurnstileIfNeeded('tt-signup-turnstile-box');
  }
 };
 activeShowGateTab=showGateTab;
 activeGateTab=getDefaultGateTab();
 syncGateTabUi($('tt-auth-gate'),activeGateTab);
 for(const b of gateTabs)b.onclick=e=>{e.preventDefault();e.stopPropagation();showGateTab(b.dataset.gateTab);};
 const gateRoot=$('tt-auth-gate');
 if(gateRoot){
  gateRoot.addEventListener('focusin',e=>{
   if(e.target?.closest?.('[data-tt-gate-back-to-catalog="1"]'))return;
   if(!computeApprovalState().isBlockedPendingOrRejected)gateUserInteracting=true;
  });
  gateRoot.addEventListener('pointerdown',e=>{
   if(e.target?.closest?.('[data-tt-gate-back-to-catalog="1"]'))return;
   if(!computeApprovalState().isBlockedPendingOrRejected&&e.target?.closest?.('input,select,textarea,[data-gate-tab]'))gateUserInteracting=true;
  });
  const backToCatalogBtn=gateRoot.querySelector('[data-tt-gate-back-to-catalog="1"]');
  if(backToCatalogBtn){
   backToCatalogBtn.hidden=!openedFromGuestHero;
   backToCatalogBtn.onclick=e=>{
    if(e&&typeof e.preventDefault==='function')e.preventDefault();
    if(e&&typeof e.stopPropagation==='function')e.stopPropagation();
    closeSignupToCatalog();
   };
  }
 }
 initPasswordEyeToggles(document);
 syncCompanyContactsUi(document,DEFAULT_COMPANY_DIRECTORY);
 observeContactCompanyModal(document);

 const setSignupInlineStatus=(msg)=>{
  const el=$('gate-signup-inline-status');
  if(!el)return;
  const clean=String(msg||'').trim();
  el.textContent=clean;
  el.hidden=!clean;
 };

 const getOtpActionBtn=()=>$('gate-resend-otp-btn')||$('gate-send-otp-btn');

 const clearSignupOtpFlow=({hideBox=true}={})=>{
  if(otpCooldownTimer){clearInterval(otpCooldownTimer);otpCooldownTimer=null;}
  signupOtpState=resetSignupOtpState();
  savePendingRegProof(null);
  if($('gate-signup-otp'))$('gate-signup-otp').value='';
  const resendBtn=$('gate-resend-otp-btn');
  if(resendBtn){resendBtn.disabled=false;resendBtn.textContent='Gửi lại mã';resendBtn.hidden=true;}
  const changePhoneBtn=$('gate-change-phone-btn');
  if(changePhoneBtn)changePhoneBtn.hidden=true;
  const legacySendBtn=$('gate-send-otp-btn');
  if(legacySendBtn){legacySendBtn.disabled=false;legacySendBtn.textContent='Gửi mã OTP Zalo';}
  const submitBtn=$('gate-signup-submit-btn');
  if(submitBtn)submitBtn.textContent='Đăng ký tài khoản CTV';
  if($('gate-otp-verify-row'))$('gate-otp-verify-row').hidden=true;
  if(hideBox&&$('gate-signup-otp-box'))$('gate-signup-otp-box').hidden=true;
  setSignupInlineStatus('');
 };
 activeClearSignupOtpFlow=clearSignupOtpFlow;

 const startOtpCooldownUi=(sec=60)=>{
  const btns=[$('gate-resend-otp-btn'),$('gate-send-otp-btn')].filter(Boolean);
  if(!btns.length)return;
  if(otpCooldownTimer){clearInterval(otpCooldownTimer);otpCooldownTimer=null;}
  const resendBtn=$('gate-resend-otp-btn');
  if(resendBtn)resendBtn.hidden=false;
  const setIdle=()=>btns.forEach(b=>{b.disabled=false;b.textContent=b.id==='gate-resend-otp-btn'?'Gửi lại mã':'Gửi mã OTP Zalo';});
  let rem=Math.max(0,Math.ceil(Number(sec)||0));
  if(rem<=0){setIdle();return;}
  btns.forEach(b=>{b.disabled=true;b.textContent='Gửi lại mã ('+rem+'s)';});
  otpCooldownTimer=setInterval(()=>{
   rem--;
   if(rem<=0){
    clearInterval(otpCooldownTimer);otpCooldownTimer=null;
    setIdle();
   }else{
    btns.forEach(b=>{b.textContent='Gửi lại mã ('+rem+'s)';});
   }
  },1000);
  if(typeof otpCooldownTimer?.unref==='function')otpCooldownTimer.unref();
 };

 const invalidateOtpIfFieldsChanged=(normEmail,normPhone,cleanStaffCode)=>{
  const hasOtpContext=Boolean(
   signupOtpState.challengeToken
   ||signupOtpState.verified
   ||signupOtpState.fallbackManual
   ||signupOtpState.email
   ||signupOtpState.phone
  );
  if(!hasOtpContext)return;
  if(
   signupOtpState.email!==normEmail
   ||signupOtpState.phone!==normPhone
   ||signupOtpState.staffCode!==cleanStaffCode
  ){
   clearSignupOtpFlow({hideBox:true});
   say('gate-otp-status','');
  }
 };

 const requestSignupOtp=async()=>{
  const f=$('tt-gate-signup');
  if(!f)return {ok:false};
  const cleanStaffCode=readSignupStaffCode(f);
  const fullName=text(f,'fullName');
  const normPhone=normalizeVnPhoneClient(text(f,'phone'));
  const normEmail=text(f,'email').toLowerCase();
  const channel='zalo';
  if(cleanStaffCode&&!/^[A-Z0-9_-]{2,32}$/.test(cleanStaffCode)){
   const msg='Mã nhân viên giới thiệu không đúng định dạng (2–32 ký tự chữ/số).';
   say('gate-otp-status',msg);say('tt-gate-status',msg);setSignupInlineStatus(msg);$('gate-signup-staff-code')?.focus();
   return {ok:false};
  }
  if(!fullName){const msg='Vui lòng nhập Họ và tên.';say('gate-otp-status',msg);say('tt-gate-status',msg);setSignupInlineStatus(msg);$('tt-gate-signup')?.elements?.namedItem('fullName')?.focus();return {ok:false};}
  if(!isValidVnPhoneClient(normPhone)){
   const msg='Số điện thoại không hợp lệ. Vui lòng nhập SĐT di động Việt Nam 10 số (VD: 0969024222).';
   say('gate-otp-status',msg);say('tt-gate-status',msg);setSignupInlineStatus(msg);$('gate-signup-phone')?.focus();
   return {ok:false};
  }
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)){
   const msg='Vui lòng nhập Email đăng ký đúng định dạng.';
   say('gate-otp-status',msg);say('tt-gate-status',msg);setSignupInlineStatus(msg);
   return {ok:false};
  }
  set(f,'phone',normPhone);
  if(publicField(f,'staffCode'))set(f,'staffCode',cleanStaffCode);
  const tsToken=f.querySelector('input[name="cf-turnstile-response"]')?.value||document.querySelector('input[name="cf-turnstile-response"]')?.value||'';
  const websiteHp=String(f.querySelector('input[name="websiteHp"]')?.value||'').trim();
  const actionBtn=getOtpActionBtn();
  const sendBtn=$('gate-send-otp-btn');
  if(actionBtn)actionBtn.disabled=true;
  if(sendBtn)sendBtn.disabled=true;
  const sendingMsg='Đang kiểm tra thông tin và gửi mã OTP 6 số qua Zalo…';
  say('gate-otp-status',sendingMsg);say('tt-gate-status',sendingMsg);setSignupInlineStatus(sendingMsg);
  try{
   const res=await getFetcher()('/api/ctv-otp',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    credentials:isRoleplayTab()?'omit':'include',
    cache:'no-store',
    body:JSON.stringify({action:'send',email:normEmail,phone:normPhone,fullName,staffCode:cleanStaffCode,channel,turnstileToken:tsToken,websiteHp,formOpenedAtMs:signupFormOpenedAtMs})
   });
   if(tsSignupWidgetId!==null&&typeof window.turnstile?.reset==='function'){try{window.turnstile.reset(tsSignupWidgetId);}catch(_){}}
   if(res.status===404||res.status===405){
    const fbMsg='Zalo hiện chưa gửi được mã OTP. Hồ sơ sẽ được lưu ở trạng thái "Chờ xác thực số điện thoại" để Quản trị viên xác minh và duyệt mở quyền.';
    signupOtpState={email:normEmail,phone:normPhone,staffCode:cleanStaffCode,channel,deliveryMode:'FALLBACK_PENDING_PHONE',expiresInSec:900,phoneVerificationStatus:'PENDING_PHONE_VERIFY',challengeToken:'',proofToken:'',fallbackToken:'static-fallback',verified:false,fallbackManual:true};
    if($('gate-otp-verify-row'))$('gate-otp-verify-row').hidden=true;
    if($('gate-signup-otp-box'))$('gate-signup-otp-box').hidden=true;
    if($('gate-signup-otp'))$('gate-signup-otp').value='';
    say('gate-otp-status',fbMsg);say('tt-gate-status',fbMsg);setSignupInlineStatus(fbMsg);
    if(actionBtn)actionBtn.disabled=false;
    if(sendBtn)sendBtn.disabled=false;
    return {ok:true,deliveryStatus:'FALLBACK_MANUAL_VERIFY'};
   }
   const data=await res.json().catch(()=>null);
   if(res.status===403&&isAccountLoginLockedError(data,res.status)){
    dispatchAccountLockedEvent(data?.message);
    if(actionBtn)actionBtn.disabled=false;
    if(sendBtn)sendBtn.disabled=false;
    return {ok:false};
   }
   if(!res.ok||!data?.ok){
    const msg=(data?.error==='INVALID_STAFF_CODE'||data?.error==='STAFF_CODE_CONFLICT')
     ?(data?.message||'Mã nhân viên giới thiệu không tồn tại, đã nghỉ việc hoặc đang bị trùng. Vui lòng kiểm tra lại hoặc để trống để gửi hồ sơ chờ duyệt.')
     :(data?.error==='TURNSTILE_FAILED'
      ?'Vui lòng hoàn tất xác minh bảo mật Cloudflare phía trên rồi bấm lại Đăng ký tài khoản CTV để nhận mã OTP Zalo.'
      :(data?.message||'Không gửi được mã OTP qua Zalo. Vui lòng kiểm tra lại số điện thoại.'));
    say('gate-otp-status',msg);say('tt-gate-status',msg);setSignupInlineStatus(msg);
    if(res.status===429&&data?.retryAfterSec)startOtpCooldownUi(Math.min(60,Number(data.retryAfterSec)));
    else{if(actionBtn)actionBtn.disabled=false;if(sendBtn)sendBtn.disabled=false;}
    return {ok:false};
   }
   const isManualFallback=data.deliveryStatus==='FALLBACK_MANUAL_VERIFY'
    ||data.deliveryMode==='FALLBACK_PENDING_PHONE_VERIFY'
    ||(data.deliveryStatus!=='SENT'&&!data.otpChallengeToken&&data.phoneVerificationStatus==='PENDING_PHONE_VERIFY');
   if(isManualFallback){
    const reasonTag=data.zaloReason?(' ['+String(data.zaloReason)+']'):'';
    const fbMsg=(data.message||'Zalo hiện chưa gửi được mã OTP. Hồ sơ sẽ được lưu ở trạng thái "Chờ xác thực số điện thoại" để Quản trị viên xác minh và duyệt mở quyền.')+reasonTag;
    signupOtpState={email:normEmail,phone:normPhone,staffCode:cleanStaffCode,channel:String(data.channel||'zalo'),deliveryMode:String(data.deliveryMode||'FALLBACK_PENDING_PHONE'),expiresInSec:900,phoneVerificationStatus:'PENDING_PHONE_VERIFY',challengeToken:'',proofToken:'',fallbackToken:data.fallbackToken||'fallback',verified:false,fallbackManual:true};
    if($('gate-otp-verify-row'))$('gate-otp-verify-row').hidden=true;
    if($('gate-signup-otp-box'))$('gate-signup-otp-box').hidden=true;
    if($('gate-signup-otp'))$('gate-signup-otp').value='';
    say('gate-otp-status',fbMsg);
    say('tt-gate-status',fbMsg);
    setSignupInlineStatus(fbMsg);
    if(actionBtn)actionBtn.disabled=false;
    if(sendBtn)sendBtn.disabled=false;
    return {ok:true,deliveryStatus:'FALLBACK_MANUAL_VERIFY'};
   }
   const resolvedChannel=String(data.channel||'zalo');
   const deliveryMode=String(data.deliveryMode||'');
   const expiresInSec=Number(data.expiresInSec||900);
   const ttlMin=Math.max(1,Math.round(expiresInSec/60));
   signupOtpState={email:normEmail,phone:normPhone,staffCode:cleanStaffCode,channel:resolvedChannel,deliveryMode,expiresInSec,phoneVerificationStatus:'',challengeToken:data.otpChallengeToken||'',proofToken:'',fallbackToken:'',verified:false,fallbackManual:false};
   if($('gate-signup-otp-box'))$('gate-signup-otp-box').hidden=false;
   if($('gate-otp-verify-row'))$('gate-otp-verify-row').hidden=false;
   if($('gate-resend-otp-btn'))$('gate-resend-otp-btn').hidden=false;
   if($('gate-change-phone-btn'))$('gate-change-phone-btn').hidden=false;
   const submitBtn=$('gate-signup-submit-btn');
   if(submitBtn)submitBtn.textContent='Xác nhận mã OTP & Hoàn tất đăng ký CTV';
   let sentMsg='';
   if(deliveryMode==='PILOT_SIMULATED'){
    const pilotOtpHint=data.pilotOtp?(' Mã thử nghiệm Pilot 0đ: '+String(data.pilotOtp)+'.'):'';
    sentMsg=data.message||('Chế độ Pilot 0đ (Zalo OTP mô phỏng): Đã tạo mã xác minh 6 số cho SĐT '+normPhone+' (hiệu lực '+ttlMin+' phút).'+pilotOtpHint+' Nhập mã rồi bấm Đăng ký tài khoản CTV.');
   }else{
    sentMsg=data.message||('Đã gửi mã xác minh 6 số qua Zalo tới SĐT '+normPhone+' (hiệu lực '+ttlMin+' phút). Nhập mã rồi bấm Đăng ký tài khoản CTV.');
   }
   say('gate-otp-status',sentMsg);
   say('tt-gate-status',sentMsg);
   setSignupInlineStatus(sentMsg);
   startOtpCooldownUi(data.cooldownSec||60);
   $('gate-signup-otp-box')?.scrollIntoView?.({behavior:'smooth',block:'center'});
   $('gate-signup-otp')?.focus();
   return {ok:true,deliveryStatus:'SENT',deliveryMode};
  }catch(_){
   const fbMsg='Zalo hiện chưa gửi được mã OTP. Hồ sơ sẽ được lưu ở trạng thái "Chờ xác thực số điện thoại" để Quản trị viên xác minh và duyệt mở quyền.';
   signupOtpState={email:normEmail,phone:normPhone,staffCode:cleanStaffCode,channel,deliveryMode:'FALLBACK_PENDING_PHONE',expiresInSec:900,phoneVerificationStatus:'PENDING_PHONE_VERIFY',challengeToken:'',proofToken:'',fallbackToken:'net-fallback',verified:false,fallbackManual:true};
   if($('gate-otp-verify-row'))$('gate-otp-verify-row').hidden=true;
   if($('gate-signup-otp-box'))$('gate-signup-otp-box').hidden=true;
   if($('gate-signup-otp'))$('gate-signup-otp').value='';
   say('gate-otp-status',fbMsg);say('tt-gate-status',fbMsg);setSignupInlineStatus(fbMsg);
   if(actionBtn)actionBtn.disabled=false;
   if(sendBtn)sendBtn.disabled=false;
   return {ok:true,deliveryStatus:'FALLBACK_MANUAL_VERIFY'};
  }
 };

 const verifySignupOtp=async()=>{
  const f=$('tt-gate-signup');
  if(!f)return false;
  const normEmail=text(f,'email').toLowerCase();
  const normPhone=normalizeVnPhoneClient(text(f,'phone'));
  const cleanStaffCode=readSignupStaffCode(f);
  const fullName=text(f,'fullName');
  const area=text(f,'area');
  const otpCode=String($('gate-signup-otp')?.value||text(f,'otpCode')||'').trim();
  if(!/^\d{6}$/.test(otpCode)){
   const msg='Vui lòng nhập đúng 6 chữ số OTP vừa nhận qua Zalo.';
   say('gate-otp-status',msg);say('tt-gate-status',msg);$('gate-signup-otp')?.focus();
   return false;
  }
  if(!signupOtpState.challengeToken){
   say('gate-otp-status','Vui lòng bấm Đăng ký tài khoản CTV để nhận mã xác minh 6 số qua Zalo trước.');
   return false;
  }
  const vBtn=$('gate-verify-otp-btn');
  if(vBtn)vBtn.disabled=true;
  say('gate-otp-status','Đang kiểm tra mã OTP Zalo…');
  try{
   const res=await getFetcher()('/api/ctv-otp',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    credentials:isRoleplayTab()?'omit':'include',
    cache:'no-store',
    body:JSON.stringify({action:'verify',email:normEmail,phone:normPhone,otpCode,channel:signupOtpState.channel||'zalo',otpChallengeToken:signupOtpState.challengeToken})
   });
   const data=await res.json().catch(()=>null);
   if(!res.ok||!data?.ok||!data?.verified){
    const msg=data?.message||'Mã OTP chưa đúng hoặc đã hết hạn (hiệu lực 15 phút).';
    say('gate-otp-status',msg);say('tt-gate-status',msg);
    return false;
   }
   signupOtpState.verified=true;
   signupOtpState.phoneVerificationStatus='VERIFIED';
   signupOtpState.channel=String(data.channel||signupOtpState.channel||'zalo');
   signupOtpState.proofToken=data.otpProofToken||'verified';
   savePendingRegProof({
    email:normEmail,
    phone:normPhone,
    fullName,
    area,
    staffCode:cleanStaffCode,
    otpProofToken:signupOtpState.proofToken,
    otpChannel:signupOtpState.channel,
    deliveryMode:signupOtpState.deliveryMode||'',
    otpVerified:true,
    otpFallbackManual:false,
    ts:Date.now()
   });
   const okMsg='Đã xác thực mã OTP Zalo thành công. Bấm Đăng ký tài khoản CTV để hoàn tất.';
   say('gate-otp-status',okMsg);
   setSignupInlineStatus(okMsg);
   say('tt-gate-status','');
   return true;
  }catch(_){
   say('gate-otp-status','Không kết nối được cổng xác thực OTP Zalo. Vui lòng thử lại.');
   return false;
  }finally{
   if(vBtn)vBtn.disabled=false;
  }
 };

 if($('gate-resend-otp-btn'))$('gate-resend-otp-btn').onclick=()=>requestSignupOtp();
 if($('gate-send-otp-btn'))$('gate-send-otp-btn').onclick=()=>requestSignupOtp();
 if($('gate-verify-otp-btn'))$('gate-verify-otp-btn').onclick=()=>verifySignupOtp();
 if($('gate-change-phone-btn'))$('gate-change-phone-btn').onclick=()=>{
  clearSignupOtpFlow({hideBox:true});
  say('gate-otp-status','');
  say('tt-gate-status','Nhập số điện thoại Zalo mới rồi bấm Đăng ký tài khoản CTV để nhận mã OTP.');
  const phoneEl=$('gate-signup-phone');
  if(phoneEl){phoneEl.focus();phoneEl.select?.();}
 };

 const signupFormForListeners=$('tt-gate-signup');
 if(signupFormForListeners){
  const handleSignupFieldEdit=()=>{
   const curEmail=text(signupFormForListeners,'email').toLowerCase();
   const curPhone=normalizeVnPhoneClient(text(signupFormForListeners,'phone'));
   const curStaffCode=readSignupStaffCode(signupFormForListeners);
   invalidateOtpIfFieldsChanged(curEmail,curPhone,curStaffCode);
  };
  for(const fieldKey of ['email','phone','staffCode','inviteCode']){
   const el=publicField(signupFormForListeners,fieldKey);
   if(el&&typeof el.addEventListener==='function'){
    el.addEventListener('input',handleSignupFieldEdit);
    el.addEventListener('change',handleSignupFieldEdit);
   }
  }
 }

 const QUICK_CODE_REVOKED_MSG='Mã truy cập chung đã được thay đổi, vui lòng nhập mã mới.';
 const isQuickCodeUser=(u)=>Boolean(u&&String(u.uid||'').startsWith('ctv_code_'));
 const isPersonalSignedInAccount=()=>{
  const u=client?.auth?.currentUser;
  return Boolean(u&&!isQuickCodeUser(u)&&String(u.email||'').trim());
 };
 const handleQuickCodeRevoked=async(detail={})=>{
  if(quickCodeRevokedInProgress||isPersonalSignedInAccount())return;
  quickCodeRevokedInProgress=true;
  const msg=String(detail?.message||QUICK_CODE_REVOKED_MSG);
  try{
   codeUnlocked=false;
   gateUserInteracting=false;
   openedFromGuestHero=false;
   clearSessionHint();
   if(!client?.auth?.currentUser||isQuickCodeUser(client.auth.currentUser)){
   try{await client?.logout?.();}catch(_){}
   profile=null;
    lastAuthenticatedUid='';
    wasLastStateUnlocked=false;
   }
   const rp=isRoleplayTab();
   clearPwaDraftsAndKlvMirrorsSafe();
   await purgeSensitivePricingCache({deleteCookie:!rp,dispatchEvent:true,roleplaySafe:rp});
   showGateTab('code',{preserveStatus:true});
   gateUserInteracting=false;
   state();
   say('tt-gate-status',msg);
  }finally{
   quickCodeRevokedInProgress=false;
  }
 };

 // Optimistic instant session unlock ONLY if NOT in roleplay tab AND NOT in /KLV entry AND valid APPROVED hint exists
 const hint=!inRoleplay&&!isKlvEntryRoute()?readSessionHint():null;
 if(hint&&!gateUserInteracting){
  const gate=$('tt-auth-gate');
  if(gate){gate.hidden=true;document.body.classList.remove('auth-locked');}
  adminAccess={isSuperAdmin:hint.isSuperAdmin,isAdmin:hint.isAdmin,staffRole:hint.staffRole,pendingVerify:false,permissions:hint.permissions,email:hint.email,ctvAccount:null};
 }

 let raw=null;
 if(!opts.client){
  try{const res=await getFetcher()('./firebase-client-config.json',{cache:'default'});if(res.ok)raw=requestConfig(await res.json());}catch{raw=null;}
 }
 const rcOpts=inRoleplay
  ? {appName:'TimesTravelCTV-Roleplay',roleplay:true,ephemeralSession:true}
  : {appName:'TimesTravelCTV-Pilot',roleplay:false,ephemeralSession:false};
 client=opts.client||(raw?new RequestClient(raw,readGuest,getFetcher(),rcOpts):new DemoWorkflowClient());

 // Auto-restore persisted session on page load (OR isolated CTVAdmin Roleplay boot on Tab 2)
 try{
  await client.boot({remember:!inRoleplay});
  if(inRoleplay){
   // Chốt 1 (CTVAdmin Isolation): BỎ QUA hoàn toàn refreshEdgeSession()! Chỉ dùng customToken từ rpNonce hoặc handoff.
   let rpToken='';
   const savedNonce=(()=>{try{return String(sessionStorage.getItem(ROLEPLAY_NONCE_KEY)||'').trim();}catch(_){return '';}})();
   if(savedNonce&&typeof getFetcher()==='function'){
    try{
     const exRes=await getFetcher()('/api/loyalty-ledger',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      credentials:'omit',
      cache:'no-store',
      body:JSON.stringify({action:'exchange_roleplay_nonce',rpNonce:savedNonce})
     });
     const exData=exRes?.ok?await exRes.json().catch(()=>null):null;
     if(exData?.customToken)rpToken=String(exData.customToken);
     if(exData?.vaultKey){
      try{document.dispatchEvent(new CustomEvent('times-edge-vault-unlocked',{detail:{vaultKey:String(exData.vaultKey),roleplay:true,source:'roleplay'}}));}catch(_){}
     }
     try{sessionStorage.removeItem(ROLEPLAY_NONCE_KEY);}catch(_){}
    }catch(_){}
   }
   if(!rpToken){
    try{
     const rawHo=localStorage.getItem(ROLEPLAY_HANDOFF_KEY);
     if(rawHo){
      localStorage.removeItem(ROLEPLAY_HANDOFF_KEY);
      const ho=JSON.parse(rawHo);
      if(ho&&ho.customToken&&Date.now()-Number(ho.ts||0)<120000)rpToken=String(ho.customToken);
     }
    }catch(_){}
   }
   if(rpToken&&typeof client.signInWithCustomToken==='function'){
    await client.signInWithCustomToken(rpToken,{remember:false});
   }
  }else{
   const hasRedirectPending=Boolean(sessionStorage.getItem('tt_google_mode'));
   const redir=hasRedirectPending?await client.finishGoogleRedirect?.():null;
   if(redir?.error)say('tt-gate-status',authError(redir.error));
   const shouldCheckEdgeRefresh=isEdgeOrigin()&&(!client.auth?.currentUser||isQuickCodeUser(client.auth.currentUser));
   if(shouldCheckEdgeRefresh){
    let edgeRef=null;
    let quickCodeRevokedFromEdge=false;
    if(!opts.client&&typeof getFetcher()==='function'){
     try{
      const r=await getFetcher()('/api/ctv-refresh',{method:'POST',credentials:'include',cache:'no-store'});
      const d=await r.json().catch(()=>null);
      if(r.status===401&&d?.error==='QUICK_CODE_REVOKED'){
       quickCodeRevokedFromEdge=true;
       edgeRef={ok:false,status:401,error:'QUICK_CODE_REVOKED',message:d?.message||QUICK_CODE_REVOKED_MSG};
      }else if(r.status===403&&isAccountLoginLockedError(d,r.status)){
       edgeRef={ok:false,status:403,error:'ACCOUNT_LOGIN_LOCKED',message:d?.message};
      }else if(r.ok&&d?.ok&&d.customToken){
       if(typeof client.signInWithCustomToken==='function')await client.signInWithCustomToken(d.customToken,{remember:true});
       edgeRef=d;
      }
     }catch(_){}
    }else if(!client.auth?.currentUser&&typeof client.refreshEdgeSession==='function'){
     edgeRef=await client.refreshEdgeSession();
     if(edgeRef&&(edgeRef.error==='QUICK_CODE_REVOKED'||(edgeRef.status===401&&edgeRef.data?.error==='QUICK_CODE_REVOKED'))){
      quickCodeRevokedFromEdge=true;
     }
    }
    if(quickCodeRevokedFromEdge){
     await handleQuickCodeRevoked({message:edgeRef?.message||QUICK_CODE_REVOKED_MSG});
    }else if(isAccountLoginLockedError(edgeRef,edgeRef?.status)){
     dispatchAccountLockedEvent(edgeRef?.message);
    }else if(edgeRef?.ok){
     if(edgeRef.kind!=='personal')codeUnlocked=true;
     if(edgeRef.vaultKey){
      document.dispatchEvent(new CustomEvent('times-edge-vault-unlocked',{detail:{vaultKey:edgeRef.vaultKey,group:edgeRef.group||'general',source:'edge_refresh',getToken:async()=>{try{return await client.auth?.currentUser?.getIdToken()||null;}catch{return null;}}}}));
     }
    }
   }
  }
  if(client.auth?.currentUser){
   const pendingMode=sessionStorage.getItem('tt_google_mode')||'';
   try{sessionStorage.removeItem('tt_google_mode');}catch(_){}
   const acc=await resolveAdminAccess({forceRefresh:false});
   if(pendingMode==='admin'&&!acc.isSuperAdmin&&!acc.isAdmin){
    await client.logout();
    clearSessionHint();
    adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email:'',ctvAccount:null};
    say('tt-gate-status','Email '+(acc.email||'này')+' chưa được Quản trị viên tối cao ('+SUPER_ADMIN_EMAIL+') cấp quyền quản trị.');
   }else if(isCtvAccountApproved(acc.ctvAccount,acc)){
    await currentProfile();
   }
  }else if(hint){
   clearSessionHint();
   adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email:'',ctvAccount:null};
  }
 }catch{}
 authBootDone=true;
 if(isKlvEntryRoute()&&!client.auth?.currentUser){
  setGateLoading(false);
 }
 state();
 if(!isKlvEntryRoute()&&activeGateTab==='code'&&$('tt-auth-gate')&&!$('tt-auth-gate').hidden){
  mountTurnstileIfNeeded('tt-turnstile-box');
 }

 const handleGoogleSignIn=async({adminOnly=false,remember=false,statusId='tt-gate-status'}={})=>{
  if(isEmbeddedWebView()){
   say(statusId,'Trình duyệt trong Messenger/Zalo không hỗ trợ cửa sổ Google. Hãy bấm dấu 3 chấm góc trên phải → "Mở bằng trình duyệt" (Chrome/Safari) để đăng nhập bằng Gmail, hoặc nhập mật khẩu web bên dưới.');
   return;
  }
  say(statusId,'Đang mở cửa sổ chọn tài khoản Google (Gmail)…');
  setGateLoading(true,'Đang đăng nhập bằng Google (Gmail)…');
  try{
   try{
    sessionStorage.setItem('tt_google_mode',adminOnly?'admin':'any');
    if(isKlvEntryRoute())captureKlvTargetFromLocation();
   }catch(_){}
   const user=await client.signInWithGoogle({remember,role:adminOnly?'admin':'ctv'});
   if(!user)return; // Redirecting to Google
   try{sessionStorage.removeItem('tt_google_mode');}catch(_){}
   const acc=await resolveAdminAccess({forceRefresh:false});
   if(adminOnly&&!acc.isSuperAdmin&&!acc.isAdmin){
    await client.logout();
    adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email:'',ctvAccount:null};
    say(statusId,'Email '+(user.email||'')+' chưa được Quản trị viên tối cao ('+SUPER_ADMIN_EMAIL+') cấp quyền quản trị.');
    state();
    return;
   }
   const isFirstTimeGoogleUser=!user.metadata?.creationTime||!user.metadata?.lastSignInTime||user.metadata.creationTime===user.metadata.lastSignInTime;
   if(!acc.isSuperAdmin&&!acc.isAdmin&&!acc.ctvAccount&&user.uid&&isFirstTimeGoogleUser){
    try{
     const tok=await user.getIdToken();
     const created=tok?await fsAdminClient.createCtvAccount(user.uid,{email:user.email||'',fullName:user.displayName||(user.email||'').split('@')[0],phone:'',area:''},tok):null;
     if(created)adminAccess.ctvAccount=created;
     await resolveAdminAccess({forceRefresh:false});
    }catch(_){}
   }
   if(isCtvAccountApproved(adminAccess.ctvAccount,adminAccess)){
    await currentProfile();
   }
   gateUserInteracting=false;
   say(statusId,'');
   if($('p5-account')?.open)$('p5-account').close();
   state();
  }catch(err){
   say(statusId,authError(err));
  }finally{
   setGateLoading(false);
  }
 };
 if($('gate-admin-google-btn'))$('gate-admin-google-btn').onclick=()=>handleGoogleSignIn({adminOnly:true,remember:$('gate-admin-remember')?.checked!==false,statusId:'tt-gate-status'});
 if($('gate-signin-google-btn'))$('gate-signin-google-btn').onclick=()=>handleGoogleSignIn({adminOnly:false,remember:$('gate-remember')?.checked!==false,statusId:'tt-gate-status'});
 if($('p5-google-btn'))$('p5-google-btn').onclick=()=>handleGoogleSignIn({adminOnly:false,remember:$('p5-auth-remember')?.checked!==false,statusId:'p5-account-status'});

 const handleAccountLockedSignOut=async(detail={})=>{
  if(lockHandlingInProgress)return;
  lockHandlingInProgress=true;
  const msg=String(detail?.message||detail?.reason||'Tài khoản đã bị Quản trị khóa đăng nhập. Vui lòng liên hệ Quản trị viên.');
  try{
   try{if(globalThis.window)globalThis.window.CATALOG=null;}catch(_){}
   const opsRoot=$('tt-ops-root');
   if(opsRoot){
    opsRoot.hidden=true;
    try{opsRoot.replaceChildren();}catch(_){}
   }
   if($('tt-klv-denied-screen'))$('tt-klv-denied-screen').hidden=true;
   try{
    globalThis.sessionStorage?.removeItem(KLV_PENDING_TARGET_KEY);
    globalThis.sessionStorage?.removeItem(OPS_PILOT_PERSONA_KEY);
    globalThis.sessionStorage?.removeItem(OPS_PILOT_ENV_KEY);
    globalThis.sessionStorage?.removeItem(PILOT_SAMPLE_REQUESTS_KEY);
   }catch(_){}
   if($('tt-pilot-ctv-banner'))$('tt-pilot-ctv-banner').hidden=true;
   clearPwaDraftsAndKlvMirrorsSafe();
   clearSignupOtpFlow({hideBox:true});
   const rp=isRoleplayTab();
   if(!rp){
    clearSessionHint();
    clearAppState();
    if(!detail.fromCrossTab){
     broadcastAccountLockedToOtherTabs(msg);
    }
   }
   const lockIdToken=!rp?(await client?.auth?.currentUser?.getIdToken?.().catch(()=>'')||''):'';
   if(!rp){
    await performOfflineSafePushLogout({idToken:lockIdToken,firebaseApp:client?.app,fetcher:getFetcher()}).catch(()=>{});
   }
   try{await client?.logout?.();}catch(_){}
   tabSeq++;profile=null;codeUnlocked=false;gateUserInteracting=false;openedFromGuestHero=false;
   lastAuthenticatedUid='';lastReconciledPushUid='';wasLastStateUnlocked=false;
   adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email:'',ctvAccount:null};
   await purgeSensitivePricingCache({deleteCookie:!rp,dispatchEvent:true,roleplaySafe:rp});
   if($('p5-account')?.open)$('p5-account').close();
   if($('p5-workspace')&&!$('p5-workspace').hidden)closeWorkspace();
   state();
   showLockedAccountBannerInGate(msg);
  }finally{
   lockHandlingInProgress=false;
  }
 };
 if(typeof globalThis.window?.addEventListener==='function'){
  if(lockedAccountHandlerRef&&typeof globalThis.window.removeEventListener==='function'){
   globalThis.window.removeEventListener('times-account-locked',lockedAccountHandlerRef);
  }
  lockedAccountHandlerRef=ev=>{handleAccountLockedSignOut(ev?.detail||{});};
  globalThis.window.addEventListener('times-account-locked',lockedAccountHandlerRef);
  try{
   if(typeof globalThis.BroadcastChannel==='function'){
    if(!ctvLockBroadcastChannel)ctvLockBroadcastChannel=new globalThis.BroadcastChannel(CTV_LOCK_BC_NAME);
    ctvLockBroadcastChannel.onmessage=ev=>{
     const d=ev?.data||{};
     if(d.type==='CTV_LOCKED')handleAccountLockedSignOut({message:d.message||CTV_LOCKED_MESSAGE_VI,fromCrossTab:true});
    };
   }
  }catch(_){}
  globalThis.window.addEventListener('storage',ev=>{
   if(ev?.key===CTV_LOCK_STORAGE_KEY&&ev?.newValue){
    try{
     const d=JSON.parse(ev.newValue);
     if(d?.type==='CTV_LOCKED')handleAccountLockedSignOut({message:d.message||CTV_LOCKED_MESSAGE_VI,fromCrossTab:true});
    }catch(_){}
   }
  });
  if(typeof globalThis.document?.addEventListener==='function'){
   globalThis.document.addEventListener('visibilitychange',()=>{
    if(globalThis.document.visibilityState!=='visible')return;
    const u=client?.auth?.currentUser;
    if(!u||adminAccess.isSuperAdmin||adminAccess.isAdmin||!isEdgeOrigin())return;
    if(typeof getFetcher()==='function'){
     getFetcher()('/api/ctv-refresh',{method:'POST',credentials:'include',cache:'no-store'})
      .then(async r=>{
       if(r.status===403){
        const d=await r.json().catch(()=>null);
        if(isAccountLoginLockedError(d,r.status))dispatchAccountLockedEvent(d?.message||CTV_LOCKED_MESSAGE_VI);
       }
      }).catch(()=>{});
    }
   });
  }
  if(quickCodeRevokedHandlerRef&&typeof globalThis.window.removeEventListener==='function'){
   globalThis.window.removeEventListener('times-quick-code-revoked',quickCodeRevokedHandlerRef);
  }
  quickCodeRevokedHandlerRef=ev=>{handleQuickCodeRevoked(ev?.detail||{});};
  globalThis.window.addEventListener('times-quick-code-revoked',quickCodeRevokedHandlerRef);
  if(pilotPersonaChangedHandlerRef&&typeof globalThis.window.removeEventListener==='function'){
   globalThis.window.removeEventListener('tt-ops-pilot-persona-changed',pilotPersonaChangedHandlerRef);
  }
  pilotPersonaChangedHandlerRef=ev=>{
   const det=ev?.detail||{};
   if(det.env==='live'){
    try{
     globalThis.sessionStorage?.removeItem(OPS_PILOT_PERSONA_KEY);
     globalThis.sessionStorage?.removeItem(OPS_PILOT_ENV_KEY);
    }catch(_){}
    try{globalThis.__TT_ACTIVE_OPS_DATA_ENV__='live';}catch(_){}
   }else if(det.env==='pilot'){
    try{globalThis.sessionStorage?.setItem(OPS_PILOT_ENV_KEY,'pilot');}catch(_){}
    try{globalThis.__TT_ACTIVE_OPS_DATA_ENV__='pilot';}catch(_){}
   }
   updateHeaderAndNav();
   syncPilotCtvBanner();
   state();
  };
  globalThis.window.addEventListener('tt-ops-pilot-persona-changed',pilotPersonaChangedHandlerRef);
 }

 const performFullLogout=async()=>{
  clearSignupOtpFlow({hideBox:true});
  if($('tt-klv-denied-screen'))$('tt-klv-denied-screen').hidden=true;
  if($('tt-pilot-ctv-banner'))$('tt-pilot-ctv-banner').hidden=true;
  try{
   globalThis.sessionStorage?.removeItem(OPS_PILOT_PERSONA_KEY);
   globalThis.sessionStorage?.removeItem(OPS_PILOT_ENV_KEY);
   globalThis.sessionStorage?.removeItem(PILOT_SAMPLE_REQUESTS_KEY);
  }catch(_){}
  clearPwaDraftsAndKlvMirrorsSafe();
  const rp=isRoleplayTab();
  if(!rp){
   clearSessionHint();
   clearAppState();
  }else{
   try{
    sessionStorage.removeItem(ROLEPLAY_ACTIVE_KEY);
    sessionStorage.removeItem(ROLEPLAY_NONCE_KEY);
   }catch(_){}
   if($('tt-roleplay-banner'))$('tt-roleplay-banner').hidden=true;
  }
  const logoutIdToken=!rp?(await client?.auth?.currentUser?.getIdToken?.().catch(()=>'')||''):'';
  if(!rp){
   await performOfflineSafePushLogout({idToken:logoutIdToken,firebaseApp:client?.app,fetcher:getFetcher()}).catch(()=>{});
  }
  try{await client.logout();}catch(_){}
  tabSeq++;profile=null;codeUnlocked=false;gateUserInteracting=false;openedFromGuestHero=false;
  activeGateTab=getDefaultGateTab();
  lastAuthenticatedUid='';lastReconciledPushUid='';wasLastStateUnlocked=false;
  adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email:'',ctvAccount:null};
  await purgeSensitivePricingCache({deleteCookie:!rp,dispatchEvent:true,roleplaySafe:rp});
  if($('p5-account')?.open)$('p5-account').close();
  state();
  say('p5-account-status',rp?'Đã thoát chế độ đóng vai CTVAdmin an toàn (giữ nguyên phiên Quản trị viên).':'Đã đăng xuất.');
  say('tt-gate-status',rp?'Đã thoát chế độ đóng vai CTVAdmin an toàn. Bạn có thể đóng tab này.':'Đã đăng xuất khỏi hệ thống.');
 };
 if($('tt-roleplay-exit-btn'))$('tt-roleplay-exit-btn').onclick=performFullLogout;
 if($('mast-logout-btn'))$('mast-logout-btn').onclick=performFullLogout;
 if($('gate-pending-logout-btn'))$('gate-pending-logout-btn').onclick=performFullLogout;
 if($('gate-pending-recheck-btn'))$('gate-pending-recheck-btn').onclick=async()=>{
  const btn=$('gate-pending-recheck-btn');
  if(btn)btn.disabled=true;
  say('tt-gate-status','Đang kiểm tra trạng thái phê duyệt…');
  setGateLoading(true,'Đang kiểm tra trạng thái phê duyệt…');
  try{
   const acc=await resolveAdminAccess({forceRefresh:true});
   if(isCtvAccountApproved(acc.ctvAccount,acc)){
    if(isEdgeOrigin()&&typeof client?.syncAdminClaimsEdge==='function'){
     const synced=await client.syncAdminClaimsEdge().catch(()=>null);
     if(synced?.vaultKey){
      document.dispatchEvent(new CustomEvent('times-edge-vault-unlocked',{detail:{vaultKey:synced.vaultKey,group:'personal',getToken:async()=>{try{return await client.auth?.currentUser?.getIdToken()||null;}catch{return null;}}}}));
     }
    }
    await currentProfile();
    gateUserInteracting=false;
    say('tt-gate-status','');
    state();
   }else{
    say('tt-gate-status','Hồ sơ vẫn đang chờ Quản trị viên (chị Linh) phê duyệt. Vui lòng thử lại sau.');
    state();
   }
  }finally{
   if(btn)btn.disabled=false;
   setGateLoading(false);
  }
 };

 if($('gate-forgot-btn'))$('gate-forgot-btn').onclick=async()=>{
  const email=text($('tt-gate-signin'),'email');
  if(!email){say('tt-gate-status','Nhập email đăng nhập trước khi bấm Quên mật khẩu.');return;}
  say('tt-gate-status','Đang gửi email đặt lại mật khẩu…');
  try{
   await client.resetPassword(email);
   say('tt-gate-status',client.isDemo?'[Chế độ mẫu] Đã mô phỏng gửi email đặt lại mật khẩu tới '+email+'.':'Đã gửi email đặt lại mật khẩu tới '+email+'. Kiểm tra hộp thư đến hoặc Spam.');
  }catch(err){say('tt-gate-status',authError(err));}
 };
 if($('tt-gate-signin'))$('tt-gate-signin').onsubmit=async e=>{
  e.preventDefault();
  const f=e.currentTarget, email=text(f,'email'), pw=text(f,'password'), remember=$('gate-remember')?.checked!==false;
  say('tt-gate-status','Đang xác thực đăng nhập…');
  setGateLoading(true,'Đang xác thực tài khoản…');
  try{
   await client.signIn(email,pw,{remember});
   const acc=await resolveAdminAccess({forceRefresh:false});
   const approved=isCtvAccountApproved(acc.ctvAccount,acc);
   if(approved)await currentProfile();
   gateUserInteracting=false;
   say('tt-gate-status','');
   state();
   if(approved&&profile&&client.config.workflow)await dashboard({range:'today'});
  }catch(err){say('tt-gate-status',authError(err));}
  finally{set(f,'password','');setGateLoading(false);}
 };
 if($('tt-gate-signup'))$('tt-gate-signup').onsubmit=async e=>{
  e.preventDefault();
  const f=e.currentTarget;
  const cleanStaffCode=readSignupStaffCode(f);
  const fullName=text(f,'fullName');
  const normPhone=normalizeVnPhoneClient(text(f,'phone'));
  const normEmail=text(f,'email').toLowerCase();
  const pw=text(f,'password');
  const area=text(f,'area');
  const remember=$('gate-signup-remember')?.checked!==false;
  if(cleanStaffCode&&!/^[A-Z0-9_-]{2,32}$/.test(cleanStaffCode)){
   say('tt-gate-status','Mã nhân viên giới thiệu không đúng định dạng (2–32 ký tự chữ/số).');
   $('gate-signup-staff-code')?.focus();
   return;
  }
  if(!fullName){say('tt-gate-status','Vui lòng nhập Họ và tên.');return;}
  if(!isValidVnPhoneClient(normPhone)){
   const msg='Số điện thoại không hợp lệ. Vui lòng nhập SĐT di động Việt Nam 10 số (VD: 0969024222).';
   say('tt-gate-status',msg);say('gate-otp-status',msg);$('gate-signup-phone')?.focus();
   return;
  }
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)){say('tt-gate-status','Vui lòng nhập Email đăng ký đúng định dạng.');return;}
  if(pw.length<8){say('tt-gate-status','Mật khẩu cần tối thiểu 8 ký tự.');return;}
  set(f,'phone',normPhone);
  if(publicField(f,'staffCode'))set(f,'staffCode',cleanStaffCode);
  invalidateOtpIfFieldsChanged(normEmail,normPhone,cleanStaffCode);

  if(!signupOtpState.verified&&!signupOtpState.fallbackManual){
   const otpDigits=String($('gate-signup-otp')?.value||text(f,'otpCode')||'').trim();
   if(signupOtpState.challengeToken&&/^\d{6}$/.test(otpDigits)){
    const okVerify=await verifySignupOtp();
    if(!okVerify)return;
   }else if(signupOtpState.challengeToken){
    if($('gate-signup-otp-box'))$('gate-signup-otp-box').hidden=false;
    if($('gate-otp-verify-row'))$('gate-otp-verify-row').hidden=false;
    const msg='Vui lòng nhập đủ 6 chữ số mã xác minh đã gửi qua Zalo tới SĐT '+normPhone+'.';
    say('gate-otp-status',msg);say('tt-gate-status',msg);
    $('gate-signup-otp')?.focus();
    return;
   }else{
    const sent=await requestSignupOtp();
    if(!sent.ok)return;
    if(sent.deliveryStatus!=='FALLBACK_MANUAL_VERIFY'){
     return;
    }
   }
  }

  say('tt-gate-status','Đang đăng ký tài khoản CTV…');
  setGateLoading(true,'Đang hoàn tất đăng ký CTV…');
  try{
   // Orphan CTV recovery: if Firebase Auth user was created on a previous attempt that hit 503, signIn instead of failing!
   try{
    await client.signUp(normEmail,pw,{remember});
   }catch(signUpErr){
    const pendingProof=readPendingRegProof();
    const canRecover=signUpErr?.code==='auth/email-already-in-use'
     &&((pendingProof&&pendingProof.email===normEmail&&pendingProof.otpProofToken)||signupOtpState.proofToken);
    if(!canRecover)throw signUpErr;
    await client.signIn(normEmail,pw,{remember});
   }
   const u=client.auth?.currentUser;
   const tok=u?await u.getIdToken():null;
   const pendingProof=readPendingRegProof();
   const effectiveProofToken=signupOtpState.proofToken||pendingProof?.otpProofToken||signupOtpState.fallbackToken||'';

   let regResult=null;
   if(u&&tok&&typeof fsAdminClient?.registerCtvAccountEdge==='function'){
    try{
     regResult=await fsAdminClient.registerCtvAccountEdge({
      fullName,
      phone:normPhone,
      email:normEmail,
      area,
      staffCode:cleanStaffCode,
      otpProofToken:effectiveProofToken,
      fallbackToken:signupOtpState.fallbackToken||'',
      otpVerified:Boolean(signupOtpState.verified),
      otpChannel:String(signupOtpState.channel||'zalo'),
      otpFallbackManual:Boolean(signupOtpState.fallbackManual),
      phoneVerificationStatus:signupOtpState.verified?'VERIFIED':'PENDING_PHONE_VERIFY'
     },tok);
    }catch(edgeErr){
     if(isAccountLoginLockedError(edgeErr)){
      dispatchAccountLockedEvent(edgeErr?.data?.message||edgeErr?.message);
      return;
     }
     if(edgeErr?.status===400||edgeErr?.code==='INVALID_STAFF_CODE'||edgeErr?.code==='STAFF_CODE_CONFLICT'){
      say('tt-gate-status',edgeErr?.data?.message||'Mã nhân viên giới thiệu không hợp lệ, đã nghỉ việc hoặc đang bị trùng.');
      return;
     }
     if(edgeErr?.status===503||edgeErr?.status>=500){
      // Keep proofToken in sessionStorage for idempotent Orphan CTV retry!
      if(effectiveProofToken){
       savePendingRegProof({
        email:normEmail,phone:normPhone,fullName,area,staffCode:cleanStaffCode,
        otpProofToken:effectiveProofToken,otpChannel:signupOtpState.channel||'zalo',
        otpVerified:Boolean(signupOtpState.verified),otpFallbackManual:Boolean(signupOtpState.fallbackManual),
        ts:Date.now()
       });
      }
      say('tt-gate-status','Hệ thống tạm bận (503). Mã xác thực của bạn đã được giữ nguyên — hãy bấm Đăng ký lại sau vài giây.');
      return;
     }
     // 404 non-Edge static host fallback
     if(edgeErr?.status!==404)throw edgeErr;
    }
   }

   if(regResult?.approvalStatus===AUTH_APPROVAL_STATUS.APPROVED){
    savePendingRegProof(null);
    if(regResult.account)adminAccess.ctvAccount=regResult.account;
    else adminAccess.ctvAccount={uid:String(u?.uid||''),email:normEmail,fullName,phone:normPhone,area,staffCode:cleanStaffCode,approvalStatus:AUTH_APPROVAL_STATUS.APPROVED};
    if(typeof u?.getIdToken==='function')await u.getIdToken(true).catch(()=>{});
    await resolveAdminAccess({forceRefresh:false});
    await currentProfile();
    if(regResult.vaultKey){
     document.dispatchEvent(new CustomEvent('times-edge-vault-unlocked',{detail:{vaultKey:regResult.vaultKey,group:'personal',getToken:async()=>{try{return await client.auth?.currentUser?.getIdToken()||null;}catch{return null;}}}}));
    }
    clearSignupOtpFlow({hideBox:true});
    gateUserInteracting=false;
    openedFromGuestHero=false;
    say('tt-gate-status','');
    state();
    return;
   }

   const localPendingDoc=regResult?.account||{
    uid:String(u?.uid||'pending_ctv'),
    email:normEmail,
    fullName,
    phone:normPhone,
    area,
    staffCode:cleanStaffCode,
    inviteCode:cleanStaffCode,
    otpVerified:Boolean(signupOtpState.verified),
    otpChannel:String(signupOtpState.channel||'zalo'),
    otpFallbackManual:Boolean(signupOtpState.fallbackManual),
    phoneVerificationStatus:signupOtpState.verified?'VERIFIED':'PENDING_PHONE_VERIFY',
    approvalStatus:AUTH_APPROVAL_STATUS.PENDING_APPROVAL
   };
   if(!regResult&&u&&tok){
    try{
     const savedDoc=await fsAdminClient.createCtvAccount(u.uid,{
      email:normEmail,fullName,phone:normPhone,area,inviteCode:cleanStaffCode,
      otpVerified:Boolean(signupOtpState.verified),otpChannel:String(signupOtpState.channel||'zalo'),
      otpFallbackManual:Boolean(signupOtpState.fallbackManual)
     },tok);
     if(savedDoc)adminAccess.ctvAccount=savedDoc;
    }catch(_){}
   }else{
    adminAccess.ctvAccount=localPendingDoc;
   }
   if(!adminAccess.ctvAccount||adminAccess.ctvAccount.uid!==localPendingDoc.uid){
    adminAccess.ctvAccount=localPendingDoc;
   }
   await resolveAdminAccess({forceRefresh:false});
   if(!adminAccess.ctvAccount)adminAccess.ctvAccount=localPendingDoc;
   codeUnlocked=false;
   clearSessionHint();
   await purgeSensitivePricingCache({deleteCookie:!isRoleplayTab(),dispatchEvent:true,roleplaySafe:isRoleplayTab()});
   clearSignupOtpFlow({hideBox:true});
   gateUserInteracting=false;
   openedFromGuestHero=false;
   say('tt-gate-status',PENDING_APPROVAL_MESSAGE);
   state();
  }catch(err){say('tt-gate-status',authError(err));}
  finally{set(f,'password','');setGateLoading(false);}
 };
 if($('tt-gate-code'))$('tt-gate-code').onsubmit=async e=>{
  e.preventDefault();
  const f=e.currentTarget, code=text(f,'accessCode'), remember=$('gate-code-remember')?.checked!==false;
  const upperCode=code.toUpperCase();
  if(REVOKED_QUICK_CODES.has(upperCode)){
   say('tt-gate-status','Mã truy cập này đã bị thu hồi. Vui lòng dùng mã truy cập mới hoặc đăng ký tài khoản CTV.');
   return;
  }
  if(isEdgeOrigin()&&/^[A-Za-z0-9_-]{4,64}$/.test(code)){
   say('tt-gate-status','Đang xác thực mã truy cập qua tường lửa bảo mật…');
   setGateLoading(true,'Đang xác thực mã truy cập…');
   try{
    const tsInput=f.querySelector('input[name="cf-turnstile-response"]');
    const turnstileToken=tsInput?.value||'';
    const res=await client.loginShortCodeEdge({code,turnstileToken,remember});
    gateUserInteracting=false;openedFromGuestHero=false;codeUnlocked=true;set(f,'accessCode','');say('tt-gate-status','');
    document.dispatchEvent(new CustomEvent('times-edge-vault-unlocked',{detail:{vaultKey:res.vaultKey||'',group:res.group||'quick',source:'access_code',remember,getToken:async()=>{try{return await client.auth?.currentUser?.getIdToken()||null;}catch{return null;}}}}));
    state();
   }catch(err){
    if(tsWidgetId!==null&&typeof window.turnstile?.reset==='function'){try{window.turnstile.reset(tsWidgetId);}catch(_){}}
    say('tt-gate-status',err?.status===429?'Bạn đã nhập sai quá 5 lần. Vui lòng thử lại sau 30 phút.':'Mã truy cập chưa đúng hoặc chưa vượt xác minh bảo mật.');
   }finally{setGateLoading(false);}
   return;
  }
  if(!/^[A-Za-z0-9_-]{24,160}$/.test(code)){say('tt-gate-status','Mã truy cập không hợp lệ. Vui lòng kiểm tra lại mã do Times Travel cung cấp.');return;}
  say('tt-gate-status','Đang kiểm tra mã truy cập…');
  document.dispatchEvent(new CustomEvent('times-access-code',{detail:{code,remember,done:ok=>{
   if(ok){gateUserInteracting=false;openedFromGuestHero=false;codeUnlocked=true;set(f,'accessCode','');say('tt-gate-status','');state();}
   else say('tt-gate-status','Mã truy cập không hợp lệ hoặc chưa kết nối được.');
  }}}));
 };
 if($('gate-admin-forgot-btn'))$('gate-admin-forgot-btn').onclick=async()=>{
  const email=text($('tt-gate-admin'),'email');
  if(!email){say('tt-gate-status','Nhập email Quản trị viên trước khi bấm Quên mật khẩu.');return;}
  say('tt-gate-status','Đang gửi email đặt lại mật khẩu…');
  try{
   await client.resetPassword(email);
   say('tt-gate-status','Đã gửi email đặt lại mật khẩu tới '+email+'.');
  }catch(err){say('tt-gate-status',authError(err));}
 };
 if($('gate-admin-signup-btn'))$('gate-admin-signup-btn').onclick=async()=>{
  const f=$('tt-gate-admin');if(!f)return;
  const email=text(f,'email').toLowerCase(), pw=text(f,'password'), remember=$('gate-admin-remember')?.checked!==false;
  if(!email||!email.includes('@')){say('tt-gate-status','Nhập email Quản trị viên (đã được QTV tối cao duyệt) rồi bấm Đăng ký QTV mới.');$('gate-admin-email')?.focus();return;}
  if(pw.length<8){say('tt-gate-status','Nhập mật khẩu mới tối thiểu 8 ký tự rồi bấm Đăng ký QTV mới.');$('gate-admin-password')?.focus();return;}
  if($('gate-admin-verify-box'))$('gate-admin-verify-box').hidden=true;
  say('tt-gate-status','Đang tạo tài khoản Quản trị viên…');
  setGateLoading(true,'Đang tạo tài khoản Quản trị viên…');
  try{
   await client.signUp(email,pw,{remember});
   const acc=await resolveAdminAccess({forceRefresh:false});
   if(acc.isSuperAdmin||acc.isAdmin){
    await currentProfile();
    gateUserInteracting=false;
    say('tt-gate-status','');
    state();
   }else if(acc.pendingVerify){
    if($('gate-admin-verify-box'))$('gate-admin-verify-box').hidden=false;
    say('gate-admin-verify-msg','Đã tạo tài khoản cho '+email+' (đã được QTV tối cao duyệt). Hãy mở hộp thư bấm liên kết xác minh của Firebase rồi bấm nút bên dưới.');
    say('tt-gate-status','Cần xác minh email để kích hoạt quyền Quản trị viên.');
    state();
   }else{
    await client.logout();
    adminAccess={isSuperAdmin:false,isAdmin:false,pendingVerify:false,permissions:{},email:''};
    say('tt-gate-status','Email '+email+' chưa có trong danh sách Phân quyền QTV của QTV tối cao ('+SUPER_ADMIN_EMAIL+'). Hãy nhờ QTV tối cao thêm email trước rồi đăng nhập lại.');
    state();
   }
  }catch(err){say('tt-gate-status',authError(err));}
  finally{set(f,'password','');setGateLoading(false);}
 };
 if($('gate-admin-resend-verify'))$('gate-admin-resend-verify').onclick=async()=>{
  try{await client.resend();say('gate-admin-verify-msg','Đã gửi lại liên kết xác minh tới hộp thư của bạn. Hãy bấm liên kết trong email rồi quay lại.');}
  catch{say('gate-admin-verify-msg','Chưa gửi lại được email xác minh. Đợi ít phút rồi thử lại.');}
 };
 if($('gate-admin-check-verify'))$('gate-admin-check-verify').onclick=async()=>{
  say('gate-admin-verify-msg','Đang kiểm tra trạng thái xác minh…');
  const acc=await resolveAdminAccess({forceRefresh:true});
  if(acc.isSuperAdmin||acc.isAdmin){
   if($('gate-admin-verify-box'))$('gate-admin-verify-box').hidden=true;
   await currentProfile();
   gateUserInteracting=false;
   say('tt-gate-status','');
   state();
  }else{
   say('gate-admin-verify-msg','Email vẫn chưa được xác minh. Mở email Firebase trong hộp thư đến hoặc Spam rồi bấm lại.');
  }
 };
 if($('tt-gate-admin'))$('tt-gate-admin').onsubmit=async e=>{
  e.preventDefault();
  const f=e.currentTarget, email=text(f,'email').toLowerCase(), pw=text(f,'password'), remember=$('gate-admin-remember')?.checked!==false;
  if($('gate-admin-verify-box'))$('gate-admin-verify-box').hidden=true;
  say('tt-gate-status','Đang xác thực quyền Quản trị viên…');
  setGateLoading(true,'Đang xác thực Quản trị viên…');
  try{
   await client.signIn(email,pw,{remember});
   const acc=await resolveAdminAccess({forceRefresh:false});
   if(acc.isSuperAdmin||acc.isAdmin){
    await currentProfile();
    gateUserInteracting=false;
    say('tt-gate-status','');
    state();
   }else if(acc.pendingVerify){
    try{await client.resend();}catch(_){}
    if($('gate-admin-verify-box'))$('gate-admin-verify-box').hidden=false;
    say('gate-admin-verify-msg','Email '+email+' đã được Quản trị viên tổng duyệt. Vui lòng mở hộp thư bấm liên kết xác minh của Firebase rồi bấm nút bên dưới.');
    say('tt-gate-status','Cần xác minh email để kích hoạt quyền Quản trị viên.');
    state();
   }else{
    await client.logout();
    adminAccess={isSuperAdmin:false,isAdmin:false,pendingVerify:false,permissions:{},email:''};
    say('tt-gate-status','Email này chưa được Quản trị viên tổng ('+SUPER_ADMIN_EMAIL+') cấp quyền quản trị.');
    state();
   }
  }catch(err){say('tt-gate-status',authError(err));}
  finally{set(f,'password','');setGateLoading(false);}
 };
 document.addEventListener('times-access-changed',e=>{
  codeUnlocked=Boolean(e.detail?.unlocked);
  if(!codeUnlocked&&e.detail?.reason==='expired')say('tt-gate-status','Mã truy cập đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại.');
  state();
 });

 // Welcome CTA & header button
 if($('tt-welcome-btn'))$('tt-welcome-btn').onclick=()=>$('p5-account-open').click();
 $('p5-account-open').onclick=async()=>{
  if(!$('p5-account').open)$('p5-account').showModal();
  try{
   await client.boot();
   if(client.auth?.currentUser&&!profile)await currentProfile();
   state();
   const id=signedLink();
   if(id&&profile)openOrder(id);
  }catch{say('p5-account-status','Chưa tải được đăng nhập Firebase.');}
 };

 if($('p5-workspace-open'))$('p5-workspace-open').onclick=async()=>{if(profile)await dashboard({range:'today'});else $('p5-account-open').click();};
 if($('p5-ws-close'))$('p5-ws-close').onclick=()=>closeWorkspace();
 if($('p5-ws-back'))$('p5-ws-back').onclick=()=>closeWorkspace();
 if($('p5-ws-account'))$('p5-ws-account').onclick=()=>$('p5-account-open').click();
 if($('p5-ws-push'))$('p5-ws-push').onclick=async e=>{e.currentTarget.disabled=true;await triggerPush('p5-ws-status');e.currentTarget.disabled=false;};

 // Show/Hide password toggles (already bound synchronously via initPasswordEyeToggles)
 initPasswordEyeToggles(document);

 // Forgot password button
 if($('p5-forgot-btn'))$('p5-forgot-btn').onclick=async()=>{
  const email=text($('p5-auth-form'),'email');
  if(!email){say('p5-account-status','Nhập email đăng nhập trước khi bấm Quên mật khẩu.');return;}
  say('p5-account-status','Đang gửi hướng dẫn đặt lại mật khẩu…');
  try{
   await client.resetPassword(email);
   say('p5-account-status',client.isDemo?'[Chế độ mẫu] Đã mô phỏng gửi email đặt lại mật khẩu tới '+email+'.':'Đã gửi email đặt lại mật khẩu tới '+email+'. Kiểm tra hộp thư đến hoặc Spam.');
  }catch(err){say('p5-account-status',authError(err));}
 };

 // Resend verification email
 if($('p5-resend-verify'))$('p5-resend-verify').onclick=async()=>{
  try{await client.resend();say('p5-account-status','Đã gửi lại email xác minh. Vui lòng kiểm tra hộp thư.');}
  catch{say('p5-account-status','Chưa gửi lại được email xác minh. Đợi ít phút rồi thử lại.');}
 };

 // Quick role login buttons (preview mode only)
 for(const btn of document.querySelectorAll('[data-demo-role]')){
  btn.onclick=async()=>{
   if(!client.isDemo)return;
   const fromGate=Boolean(btn.closest('#tt-auth-gate'));
   const remember=(fromGate?$('gate-remember'):$('p5-auth-remember'))?.checked!==false;
   await client.signInAsRole(btn.dataset.demoRole,{remember});
   await currentProfile();
   say('p5-account-status','Đã vào chế độ xem thử vai trò '+ROLE_LABELS[profile.role]+(remember?' (tự nhớ sau khi tải lại trang).':'.'));
   state();
   if($('p5-account').open)$('p5-account').close();
   await dashboard({range:'today'});
  };
 }

 $('p5-auth-form').onsubmit=async e=>{
  e.preventDefault();
  const f=e.currentTarget,isCreate=e.submitter?.value==='create',pw=text(f,'password'),email=text(f,'email');
  const remember=$('p5-auth-remember')?.checked!==false;
  if(isCreate){
   if($('p5-account')?.open)$('p5-account').close();
   if($('tt-gate-signup')&&email)set($('tt-gate-signup'),'email',email);
   showGateTab('signup',{preserveStatus:true});
   syncGate();
   say('tt-gate-status','Vui lòng nhập Họ tên, SĐT Việt Nam, Email và xác thực OTP để đăng ký tài khoản CTV.');
   set(f,'password','');
   return;
  }
  say('p5-account-status','Đang xác thực…');
  try{
   await client.signIn(email,pw,{remember});
   const acc=await resolveAdminAccess({forceRefresh:false});
   const approved=isCtvAccountApproved(acc.ctvAccount,acc);
   if(approved){
    await currentProfile();
    say('p5-account-status',remember?'Đăng nhập thành công. Phiên đã được lưu trên thiết bị này.':'Đăng nhập thành công (chỉ lưu trong phiên hiện tại).');
   }else{
    if($('p5-account')?.open)$('p5-account').close();
   }
   state();
   const id=signedLink();
   if(approved&&profile&&id)openOrder(id);
   else if(approved&&profile&&client.config.workflow){$('p5-account').close();await dashboard({range:'today'});}
  }catch(err){say('p5-account-status',authError(err));}
  finally{set(f,'password','');}
 };

 $('p5-enroll').onsubmit=async e=>{
  e.preventDefault();const f=e.currentTarget;
  try{
   if(!await client.verify()){say('p5-account-status','Email chưa được xác minh.');return;}
   await client.rpc('registerCtv',{profile:{fullName:text(f,'fullName'),phone:text(f,'phone'),zaloPhone:text(f,'zalo'),area:text(f,'area'),email:client.auth.currentUser.email}},{guest:false});
   await client.auth.currentUser.getIdToken(true);await currentProfile();state();say('p5-account-status','Đã tạo hồ sơ. Phạm vi xem giá không tự thay đổi.');
  }catch(err){say('p5-account-status',errorText(err));}
 };

 $('p5-signout').onclick=performFullLogout;

 $('p5-list').onclick=async()=>{
  if(client.config.workflow){$('p5-account').close();await dashboard({range:'today'});return;}
  const box=$('p5-order-data'),tick=++tabSeq;box.replaceChildren(make('p','Đang mở danh sách…'));
  try{const response=await client.rpc('listRequests',{limit:20},{guest:false});if(tick!==tabSeq)return;
   const items=response.items??response.requests??[];
   box.replaceChildren(...(items.length?items.map(card):[make('p','Chưa có yêu cầu trong phạm vi tài khoản.')]));
  }catch(err){if(tick===tabSeq)box.replaceChildren(make('p',errorText(err)));}
 };

 $('p5-push').onclick=async()=>{const b=$('p5-push');b.disabled=true;await triggerPush('p5-account-status');b.disabled=false;};

 const ORDER_DRAFT_ID_PREFIX='tt_order_req_id_v1:';
 const draftFingerprint=(hotelId,summary,contact)=>{
  const raw=[
   String(hotelId||'').trim(),
   String(summary||'').trim(),
   String(contact?.name||'').trim(),
   String(contact?.phone||'').trim(),
   String(contact?.email||'').trim().toLowerCase()
  ].join('|');
  let h=2166136261;
  for(let i=0;i<raw.length;i++){
   h^=raw.charCodeAt(i);
   h=Math.imul(h,16777619);
  }
  return ORDER_DRAFT_ID_PREFIX+(h>>>0).toString(36);
 };
 const getOrCreateClientRequestId=(fpKey)=>{
  try{
   const existing=sessionStorage.getItem(fpKey);
   if(existing)return existing;
  }catch{}
  const id='ord_'+(globalThis.crypto?.randomUUID?globalThis.crypto.randomUUID():(Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,10)));
  try{sessionStorage.setItem(fpKey,id);}catch{}
  return id;
 };
 const clearClientRequestId=(fpKey)=>{try{sessionStorage.removeItem(fpKey);}catch{}};
 const getSalesDirectoryList=()=>{
  const staff=context?.directory?.staff||DEFAULT_COMPANY_DIRECTORY.staff||[];
  return normalizeDirectoryStaffList(staff,{includeInactive:false,ensureVerifiedActiveStaff:true}).filter(s=>
   Boolean(s?.email)
   &&s.acceptingOrders!==false
   &&(s.groupKey==='sales_product'||s.acceptingOrders===true)
  );
 };
 const syncContactSummaryUi=(form,contact)=>{
  const summaryCard=$('p5-contact-summary');
  const fieldsBox=$('p5-contact-fields');
  const nameEl=$('p5-contact-summary-name');
  const metaEl=$('p5-contact-summary-meta');
  const hasSaved=Boolean(contact?.name&&contact?.phone);
  if(summaryCard&&fieldsBox){
   if(hasSaved){
    if(nameEl)nameEl.textContent=contact.name;
    if(metaEl)metaEl.textContent=[contact.phone,contact.email].filter(Boolean).join(' · ');
    summaryCard.hidden=false;
    fieldsBox.hidden=true;
   }else{
    summaryCard.hidden=true;
    fieldsBox.hidden=false;
   }
  }
 };
 const populateSalesOverrideSelect=()=>{
  const sel=$('p5-sales-override');
  if(!sel)return;
  const assignedEmail=String(adminAccess.ctvAccount?.assignedSalesEmail||'').trim().toLowerCase();
  const assignedName=adminAccess.ctvAccount?.assignedSalesName||assignedEmail;
  const defaultLabel=assignedEmail
   ?'Mặc định (Sales phụ trách: '+(assignedName||assignedEmail)+')'
   :'Mặc định (Chờ phân công)';
  const opts=[make('option',defaultLabel)];
  opts[0].value='';
  for(const s of getSalesDirectoryList()){
   const branchLabel=String(s.branchShort||s.branch||s.office||s.area||'').trim();
   const roleLabel=String(s.roleDisplay||s.role||'').trim();
   const label=s.name+(roleLabel?' — '+roleLabel:'')+(branchLabel&&!roleLabel.includes(branchLabel)?' ('+branchLabel+')':'');
   const opt=make('option',label);
   opt.value=String(s.email).trim().toLowerCase();
   opts.push(opt);
  }
  sel.replaceChildren(...opts);
  sel.value='';
 };
 if($('p5-contact-edit-btn')){
  $('p5-contact-edit-btn').onclick=()=>{
   if($('p5-contact-summary'))$('p5-contact-summary').hidden=true;
   if($('p5-contact-fields'))$('p5-contact-fields').hidden=false;
   const form=$('p5-send-form');
   publicField(form,'name')?.focus();
  };
 }

 document.addEventListener('times-request-draft',e=>{
  context=e.detail;const form=$('p5-send-form');
  const sparkOrDemo=client.isDemo||client.config.sparkAuthOnly;
  const canSend=Boolean(context)&&(!context.demo||sparkOrDemo)&&(Boolean(readGuest())||Boolean(profile?.role)||sparkOrDemo);
  form.hidden=!canSend;
  if(!form.hidden){
   const contact=pref(form,profile);
   syncContactSummaryUi(form,contact);
   populateSalesOverrideSelect();
   const submitBtn=form.querySelector('button[type=submit]');
   if(submitBtn)submitBtn.disabled=false;
   say('p5-send-status','');
  }
 });

 $('p5-send-form').onsubmit=async e=>{
  e.preventDefault();const f=e.currentTarget,b=f.querySelector('button[type=submit]');
  const sparkOrDemo=client.isDemo||client.config.sparkAuthOnly;
  if(!context||(!sparkOrDemo&&context.demo)||!context.hotelPublicId||b.disabled)return;
  b.disabled=true;say('p5-send-status','Đang lưu yêu cầu…');
  try{
   const contactInfo={name:text(f,'name'),phone:text(f,'phone'),email:text(f,'email')};
   const summaryText=String($('p4-request-text')?.value||'').trim();
   const req={...context,contactInfo};
   delete req.demo;
   const u=client.auth?.currentUser;
   const tok=u?await u.getIdToken().catch(()=>null):null;
   const overrideEmail=String($('p5-sales-override')?.value||text(f,'salesOverrideEmail')||'').trim().toLowerCase();
   const ctvAssignedEmail=String(adminAccess.ctvAccount?.assignedSalesEmail||'').trim().toLowerCase();
   let assignedEmail='',assignedName='Chờ phân công',assignmentStatus='UNASSIGNED',salesOverrideMode='UNASSIGNED';
   if(overrideEmail){
    const hit=getSalesDirectoryList().find(s=>String(s.email||'').trim().toLowerCase()===overrideEmail);
    assignedEmail=overrideEmail;
    assignedName=hit?.name||overrideEmail;
    assignmentStatus='ASSIGNED';
    salesOverrideMode=(ctvAssignedEmail&&overrideEmail===ctvAssignedEmail)?'ASSIGNED':'ONE_OFF_OVERRIDE';
   }else if(ctvAssignedEmail){
    assignedEmail=ctvAssignedEmail;
    assignedName=adminAccess.ctvAccount?.assignedSalesName||ctvAssignedEmail;
    assignmentStatus='ASSIGNED';
    salesOverrideMode='ASSIGNED';
   }
   const fpKey=draftFingerprint(context.hotelPublicId,summaryText,contactInfo);
   const clientRequestId=getOrCreateClientRequestId(fpKey);
   const roomsCount=Math.max(1,Number(context.roomsCount||context.roomCount||1)||1);
   const nightsCount=Math.max(0,Number(context.nightsCount||0)||computeRoomNights(context.checkIn,context.checkOut,1));
   const quotedRoomNights=Math.max(0,Number(context.quotedRoomNights||0)||(roomsCount*nightsCount));
   let ord=null;
   if(!client.isDemo&&typeof globalThis.fetch==='function'){
    try{
     const headers={'Content-Type':'application/json'};
     if(tok)headers.Authorization='Bearer '+tok;
     const persona=isPilotCtvPersonaActive()?'ctv':'';
     if(persona)headers['X-TT-Pilot-Persona']=persona;
     const apiRes=await globalThis.fetch('/api/submit-ticket',{
      method:'POST',
      headers,
      credentials:'same-origin',
      body:JSON.stringify({
       entryPoint:'hotel',
       channel:'web',
       intent:context.orderIntent||'ROOM_INQUIRY',
       requestKind:context.orderIntent||'ROOM_INQUIRY',
       orderIntent:context.orderIntent||'ROOM_INQUIRY',
       clientRequestId,
       idempotencyKey:clientRequestId,
       ctvType:u?'REGISTERED':'ACCESS_CODE',
       ctvUid:u?.uid||'',
       ctvEmail:u?.email||contactInfo.email||'',
       ctvName:contactInfo.name||adminAccess.ctvAccount?.fullName||'',
       ctvPhone:contactInfo.phone||adminAccess.ctvAccount?.phone||'',
       name:contactInfo.name||adminAccess.ctvAccount?.fullName||'',
       phone:contactInfo.phone||adminAccess.ctvAccount?.phone||'',
       email:u?.email||contactInfo.email||'',
       assignedSalesEmail:assignedEmail,
       assignedSalesName:assignedName,
       routeToAdminQueue:!assignedEmail,
       assignmentStatus,
       salesOverrideMode,
       hotelId:context.hotelPublicId||'',
       hotelPublicId:context.hotelPublicId||'',
       hotelName:context.hotelName||'',
       productTitle:context.hotelName||'',
       roomName:context.roomName||'',
       checkIn:context.checkIn||'',
       checkOut:context.checkOut||'',
       roomsCount,
       nightsCount,
       quotedRoomNights,
       isTestCtvAdmin:isRoleplayTab(),
       summary:summaryText,
       notes:summaryText,
       bodyText:summaryText
      })
     });
     const apiJson=await apiRes.json().catch(()=>null);
     if(apiRes.ok&&apiJson?.ok){
      ord=apiJson;
     }
    }catch(_){}
   }
   if(!ord){
    ord=await fsAdminClient.createPortalOrder({
     clientRequestId,
     ctvType:u?'REGISTERED':'ACCESS_CODE',
     ctvUid:u?.uid||'',
     ctvEmail:u?.email||contactInfo.email||'',
     ctvName:contactInfo.name||adminAccess.ctvAccount?.fullName||'',
     ctvPhone:contactInfo.phone||adminAccess.ctvAccount?.phone||'',
     assignedSalesEmail:assignedEmail,
     assignedSalesName:assignedName,
     assignmentStatus,
     salesOverrideMode,
     hotelId:context.hotelPublicId||'',
     hotelName:context.hotelName||'',
     checkIn:context.checkIn||'',
     checkOut:context.checkOut||'',
     roomsCount,
     nightsCount,
     quotedRoomNights,
     orderIntent:context.orderIntent||'ROOM_INQUIRY',
     isTestCtvAdmin:isRoleplayTab(),
     summary:summaryText
    },tok);
   }
   clearClientRequestId(fpKey);
   const secCall=client.config.sparkAuthOnly&&!client.isDemo?(fallbackClient||(fallbackClient=new DemoWorkflowClient())).create(req):client.create(req);
   secCall.catch(()=>null);
   const codeLabel=ord?.shortCode||ord?.requestCode||ord?.orderCode||ord?.orderId||ord?.requestId||'';
   const targetMsg=assignmentStatus==='UNASSIGNED'
    ?'hàng chờ Chờ phân công'
    :assignedName+' ('+assignedEmail+')';
   say('p5-send-status','Đã gửi yêu cầu '+codeLabel+' tới '+targetMsg+(salesOverrideMode==='ONE_OFF_OVERRIDE'?' (chỉ áp dụng cho yêu cầu này, giữ nguyên Sales phụ trách gốc).':'.'));
   $('p5-invite').hidden=Boolean(profile);
   return;
  }catch(error){
   const msg=(error?.status===401||error?.status===403)
    ?'Phiên đăng nhập hết hạn hoặc chưa đủ quyền. Dữ liệu trong form được giữ nguyên, vui lòng đăng nhập lại rồi bấm gửi lại.'
    :'Lỗi gửi yêu cầu ('+(error?.message||'kết nối/máy chủ')+'). Dữ liệu trong form và nội dung đã được giữ nguyên — bấm gửi lại (hệ thống giữ mã chống gửi trùng).';
   say('p5-send-status',msg);
  }
  b.disabled=false;
 };

 $('p5-account-invite').onclick=()=>{$('p4-request').close();$('p5-account-open').click();};

 if(client.config.workflow){
  const b=$('p6-chat-open');b.hidden=false;
  let dispose;
  b.onclick=()=>{
   if(!client.isDemo&&!client.config.sparkAuthOnly&&!readGuest()){say('p4-live','Nhập mã xem giá hợp lệ trước khi tra với trợ lý.');return;}
   const d=$('p6-chat');
   if(dispose)dispose();
   dispose=renderChatbot($('p6-chat-body'),{
    ask:input=>activeRpc('chatbot',{...input,accessCode:readGuest()},{guest:false}),
    onDraft:async draft=>{d.close();await opts.onDraft?.(draft);}
   });
   d.showModal();
  };
  const ca=$('p6-code-form'),af=$('p6-assign-form');
  ca.onsubmit=async e=>{
   e.preventDefault();const submit=e.submitter;submit.disabled=true;
   const q=submit.value==='revoke'?{operation:'revoke',accessCode:text(ca,'code')}:
    {operation:'issue',hotelPublicIds:text(ca,'hotels').split(/[,\s]+/).filter(Boolean),validDays:Number(text(ca,'days')),type:text(ca,'type')};
   try{
    const r=await activeRpc('manageAccessCode',q,{guest:false});set(ca,'code','');
    const box=$('p6-admin-code');box.hidden=!r.accessCode;box.value=r.accessCode??'';
    if(r.accessCode){box.focus();box.select();}
    say('p6-admin-status',(r.revoked?'Đã thu hồi quyền gửi yêu cầu.':'Mã gửi yêu cầu chỉ hiện một lần.')+' Bảng quyền xem giá Apps Script cần cập nhật riêng.');
   }catch(e){say('p6-admin-status',errorText(e));}
   finally{submit.disabled=false;}
  };
  af.onsubmit=async e=>{
   e.preventDefault();const submit=e.submitter;submit.disabled=true;
   try{await activeRpc('assignCtv',{ctvUid:text(af,'ctvUid'),salesUid:text(af,'salesUid'),reason:text(af,'reason')},{guest:false});
    say('p6-admin-status','Đã thay Sales cho hồ sơ CTV; các đơn cũ giữ nguyên trừ khi bàn giao từng đơn.');}
   catch(e){say('p6-admin-status',errorText(e));}
   finally{submit.disabled=false;}
  };
  $('p6-admin').addEventListener('close',()=>{$('p6-admin-code').value='';say('p6-admin-status','');});

  const vf=$('p6-voucher-form');
  if(vf){
   vf.onsubmit=async e=>{
    e.preventDefault();const btn=vf.querySelector('button[type=submit]');btn.disabled=true;
    say('p6-voucher-status','Đang lưu chiến dịch ưu đãi…');
    try{
     const body={
      campaignId:text(vf,'campaignId'),kind:text(vf,'kind'),name:text(vf,'name'),
      discountType:text(vf,'discountType'),discountValue:Number(text(vf,'discountValue')),
      validDays:Number(text(vf,'validDays')),startsAt:text(vf,'startsAt')+'T00:00:00Z',endsAt:text(vf,'endsAt')+'T23:59:59Z',
      productIds:text(vf,'productIds').split(/[,\s]+/).filter(Boolean),terms:text(vf,'terms'),
      active:Boolean(publicField(vf,'active')?.checked),stackable:Boolean(publicField(vf,'stackable')?.checked)
     };
     await activeRpc('setVoucherCampaign',body,{guest:false});
     say('p6-voucher-status','Đã lưu chiến dịch ưu đãi '+body.campaignId+'.');
    }catch(err){say('p6-voucher-status',errorText(err));}
    finally{btn.disabled=false;}
   };
  }

  const f=$('p6-support-form');
  f.onsubmit=async e=>{
   e.preventDefault();const submit=e.submitter;if(submit.disabled)return;
   submit.disabled=true;
   const input={requestId:f.dataset.requestId,topic:text(f,'topic'),description:text(f,'description'),priority:text(f,'priority'),idempotencyKey:
    f.dataset.key||(f.dataset.key=crypto.randomUUID())};
   say('p6-support-status','Đang ghi nhận…');
   try{await activeRpc('createSupportTicket',input,{guest:false});say('p6-support-status','Đã ghi nhận phản ánh để Sales/CSKH tiếp nhận.');}
   catch(e){say('p6-support-status',errorText(e));submit.disabled=false;}
  };
 }

 if(signedLink()||new URLSearchParams(location.search).get('view')==='vouchers')$('p5-account-open').click();

 const openOpsOrderFromDeepLink=(rawOrderCode)=>{
  const code=String(rawOrderCode||'').trim().toUpperCase();
  if(!/^[A-Za-z0-9_-]{3,48}$/.test(code))return;
  captureKlvTargetFromLocation();
  try{
   const curPath=String(globalThis.location?.pathname||'');
   const curSearch=new URLSearchParams(String(globalThis.location?.search||''));
   if(!/^\/klv\/?$/i.test(curPath)||String(curSearch.get('order')||'').toUpperCase()!==code){
    globalThis.location.assign('/KLV?order='+encodeURIComponent(code));
   }
  }catch(_){}
 };
 const openCtvRequestFromDeepLink=(rawRequestId)=>{
  const cleanReqId=String(rawRequestId||'').trim();
  const safeReqId=/^[A-Za-z0-9_-]{1,128}$/.test(cleanReqId)?cleanReqId:'';
  captureKlvTargetFromLocation('',{tab:'ctv_requests',requestId:safeReqId});
  try{
   const curPath=String(globalThis.location?.pathname||'');
   const curSearch=new URLSearchParams(String(globalThis.location?.search||''));
   const sameTab=String(curSearch.get('tab')||'').toLowerCase()==='ctv_requests';
   const sameReq=String(curSearch.get('requestId')||'')===safeReqId;
   if(!/^\/klv\/?$/i.test(curPath)||!sameTab||!sameReq){
    const targetUrl='/KLV?tab=ctv_requests'+(safeReqId?'&requestId='+encodeURIComponent(safeReqId):'');
    globalThis.location.assign(targetUrl);
   }
  }catch(_){}
 };
 if(typeof globalThis.window?.addEventListener==='function'){
  globalThis.window.addEventListener('hashchange',()=>{
   const hashOrder=parseOpsOrderDeepLinkHash(globalThis.location?.hash||'');
   if(hashOrder)openOpsOrderFromDeepLink(hashOrder);
  });
 }
 if(typeof globalThis.navigator?.serviceWorker?.addEventListener==='function'){
  if(swMessageHandlerRef&&typeof globalThis.navigator.serviceWorker.removeEventListener==='function'){
   globalThis.navigator.serviceWorker.removeEventListener('message',swMessageHandlerRef);
  }
  swMessageHandlerRef=ev=>{
   handleServiceWorkerPushMessage(ev?.data,{
    win:globalThis.window,
    navigateOrder:openOpsOrderFromDeepLink,
    navigateCtvRequest:openCtvRequestFromDeepLink
   });
  };
  globalThis.navigator.serviceWorker.addEventListener('message',swMessageHandlerRef);
 }
}
