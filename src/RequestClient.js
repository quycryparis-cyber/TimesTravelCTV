/* Prompt 5/RC3 + v6.1 Wave 2 + v6.8.29 browser adapter. Self-hosted Firebase Auth (0 gstatic.com script loads) + Edge Short-Code Custom Token Auth + Shared Booking Request Forwarding. */
import { loadFirebaseAuth } from './utils/lazyVendor.js';
export const SDK='https://www.gstatic.com/firebasejs/11.10.0/';
const appId=/^[a-z0-9][a-z0-9-]{3,62}$/;
const idPattern=/^[a-zA-Z0-9_-]{12,100}$/;
const validEntryPoints=new Set(['hotel','combo','allotment','commit_voucher','landtour','ticket','flight','ctv_corner']);
const validChannels=new Set(['web','email','zalo']);
function normalizeBookingForwardFields(src){
 if(!src||typeof src!=='object')return {};
 const out={};
 if(typeof src.entryPoint==='string'&&validEntryPoints.has(src.entryPoint.trim().toLowerCase())){
  out.entryPoint=src.entryPoint.trim().toLowerCase();
 }
 if(typeof src.channel==='string'&&validChannels.has(src.channel.trim().toLowerCase())){
  out.channel=src.channel.trim().toLowerCase();
 }
 const cid=String(src.clientRequestId||src.idempotencyKey||'').trim();
 if(cid)out.clientRequestId=cid;
 if(typeof src.manualEditDiverged==='boolean')out.manualEditDiverged=src.manualEditDiverged;
 const qCode=String(src.quoteCode||'').trim().toUpperCase();
 if(qCode)out.quoteCode=qCode;
 return out;
}
export function requestConfig(value){
 if(value?.enabled!==true)return null;
 const app=value?.app, project=app?.projectId;
 const allowedDomains=[project+'.firebaseapp.com','ctv.timestravel.vn'];
 if(!appId.test(project||'')||!allowedDomains.includes(app.authDomain)||
  typeof app.apiKey!=='string'||!app.apiKey||typeof app.appId!=='string'||!app.appId||
  typeof app.messagingSenderId!=='string'||!/^\d{5,20}$/.test(app.messagingSenderId))throw Error('PILOT_CONFIG');
 for(const key of Object.keys(app))if(!['apiKey','authDomain','projectId','appId','messagingSenderId','storageBucket','measurementId'].includes(key))throw Error('PILOT_CONFIG');
 const url=new URL(value.requestApiUrl);
 if(url.origin!=='https://asia-southeast1-'+project+'.cloudfunctions.net'||url.pathname!=='/requestApi'||url.search||url.hash||url.username||url.password)throw Error('PILOT_CONFIG');
 if(value.vapidKey&&(!/^[A-Za-z0-9_-]{60,160}$/.test(value.vapidKey)))throw Error('PILOT_CONFIG');
 return {app,url:url.href,vapidKey:value.vapidKey||'',workflow:value.workflow===true,sparkAuthOnly:value.sparkAuthOnly===true};
}
export const requestIdOk=value=>typeof value==='string'&&idPattern.test(value);
export class RequestClient {
 constructor(config,readGuest,transport=(...args)=>globalThis.fetch(...args),{sdkLoader,appName='TimesTravelCTV-Pilot',ephemeralSession=false,roleplay=false}={}){
  this.config=config;this.readGuest=readGuest;this.transport=transport;this.pending=null;
  this.appName=String(appName||'TimesTravelCTV-Pilot');
  this.roleplay=roleplay===true;
  this.ephemeralSession=ephemeralSession===true||this.roleplay;
  this.remember=!this.ephemeralSession;
  this._appliedRemember=null;this._boot=null;
  this._sdkLoader=sdkLoader??(()=>loadFirebaseAuth());
 }
 async _applyPersistence(remember){
  if(!this.auth||!this.mod?.setPersistence)return;
  // v6.8: Roleplay & ephemeral tabs ALWAYS stay in browserSessionPersistence (fallback inMemoryPersistence) to isolate Tab 1.
  const wantLocal=!this.ephemeralSession&&!this.roleplay&&remember!==false;
  const target=wantLocal
   ? (this.mod.browserLocalPersistence||this.mod.browserSessionPersistence||this.mod.inMemoryPersistence)
   : (this.mod.browserSessionPersistence||this.mod.inMemoryPersistence);
  if(!target||this._appliedRemember===wantLocal)return;
  try{
   await this.mod.setPersistence(this.auth,target);
   this._appliedRemember=wantLocal;
  }catch{
   if(!wantLocal&&this.mod.inMemoryPersistence&&target!==this.mod.inMemoryPersistence){
    try{await this.mod.setPersistence(this.auth,this.mod.inMemoryPersistence);this._appliedRemember=false;}catch{}
   }
  }
 }
 async setRemember(remember=true){
  this.remember=(!this.ephemeralSession&&!this.roleplay)&&remember!==false;
  await this._applyPersistence(this.remember);
 }
 async boot({remember=true}={}){
  this.remember=(!this.ephemeralSession&&!this.roleplay)&&remember!==false;
  if(this.auth){await this._applyPersistence(this.remember);return;}
  if(this._boot)return this._boot;
  this._boot=(async()=>{
   const [core,mod]=await Promise.all([this._sdkLoader('firebase-app.js'),this._sdkLoader('firebase-auth.js')]);
   const host=String(globalThis.location?.hostname||'').toLowerCase();
   const appCfg=host==='ctv.timestravel.vn'?{...this.config.app,authDomain:'ctv.timestravel.vn'}:this.config.app;
   const existingApps=typeof core.getApps==='function'?core.getApps():[];
   const matchedApp=Array.isArray(existingApps)?existingApps.find(a=>a&&a.name===this.appName):null;
   this.app=matchedApp||core.initializeApp(appCfg,this.appName);
   if(!this.roleplay&&this.app){try{globalThis.__TT_FIREBASE_APP__=this.app;}catch(_){}}
   this.mod=mod;
   this.auth=mod.getAuth(this.app);
   await this._applyPersistence(this.remember);
   if(typeof this.auth.authStateReady==='function')await this.auth.authStateReady();
  })().catch(err=>{this._boot=null;throw err;});
  return this._boot;
 }
 onAuthChange(listener){
  if(!this.auth||typeof this.mod?.onAuthStateChanged!=='function')return ()=>{};
  return this.mod.onAuthStateChanged(this.auth,listener);
 }
 async signIn(email,password,{remember}={}){
  await this.boot({remember});
  return (await this.mod.signInWithEmailAndPassword(this.auth,email,password)).user;
 }
 async signInWithCustomToken(customToken,{remember=true}={}){
  await this.boot({remember});
  if(typeof this.mod?.signInWithCustomToken!=='function')throw Error('CUSTOM_TOKEN_UNSUPPORTED');
  return (await this.mod.signInWithCustomToken(this.auth,customToken)).user;
 }
 async loginShortCodeEdge({code,turnstileToken='',remember=true}={}){
  const wantRemember=remember!==false&&!this.ephemeralSession&&!this.roleplay;
  const res=await this.transport('/api/ctv-login',{
   method:'POST',
   headers:{'Content-Type':'application/json'},
   credentials:this.roleplay?'omit':'include',
   cache:'no-store',
   body:JSON.stringify({code:String(code||'').trim(),turnstileToken,remember:wantRemember})
  });
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data?.ok){
   throw Object.assign(Error(data?.error||'AUTH_DENIED'),{status:res.status,retryAfterSec:data?.retryAfterSec||0,remaining:data?.remaining});
  }
  if(data.customToken)await this.signInWithCustomToken(data.customToken,{remember:wantRemember});
  return data;
 }
 async refreshEdgeSession(){
  if(this.roleplay||this.ephemeralSession)return null;
  try{
   const res=await this.transport('/api/ctv-refresh',{method:'POST',credentials:'include',cache:'no-store'});
   if(!res.ok)return null;
   const data=await res.json().catch(()=>null);
   if(data?.ok&&data.customToken){
    await this.signInWithCustomToken(data.customToken,{remember:true});
    return data;
   }
  }catch(_){}
  return null;
 }
 async syncAdminClaimsEdge(){
  const u=this.auth?.currentUser;
  if(!u)return null;
  try{
   const tok=await u.getIdToken();
   const res=await this.transport('/api/sync-claims',{
    method:'POST',
    headers:{Authorization:'Bearer '+tok,'Content-Type':'application/json'},
    credentials:this.roleplay?'omit':'include',
    cache:'no-store'
   });
   const data=await res.json().catch(()=>null);
   if(res.ok&&data?.ok&&data.updated){
    await u.getIdToken(true);
   }
   return data;
  }catch(_){return null;}
 }
 async signUp(email,password,{remember}={}){
  await this.boot({remember});
  const {user}=await this.mod.createUserWithEmailAndPassword(this.auth,email,password);
  await this.mod.sendEmailVerification(user);
  return user;
 }
 async signInWithGoogle({remember=true,preferRedirect=false}={}){
  await this.boot({remember});
  if(typeof this.mod?.GoogleAuthProvider!=='function')throw Error('GOOGLE_UNSUPPORTED');
  const provider=new this.mod.GoogleAuthProvider();
  provider.setCustomParameters({prompt:'select_account'});
  if(preferRedirect&&typeof this.mod.signInWithRedirect==='function'){
   await this.mod.signInWithRedirect(this.auth,provider);
   return null;
  }
  try{
   const res=await this.mod.signInWithPopup(this.auth,provider);
   return res?.user||null;
  }catch(err){
   if((err?.code==='auth/popup-blocked'||err?.code==='auth/operation-not-supported-in-this-environment'||err?.code==='auth/internal-error')&&typeof this.mod.signInWithRedirect==='function'){
    await this.mod.signInWithRedirect(this.auth,provider);
    return null;
   }
   throw err;
  }
 }
 async finishGoogleRedirect(){
  if(!this.auth||typeof this.mod?.getRedirectResult!=='function')return null;
  try{
   const res=await this.mod.getRedirectResult(this.auth);
   return res?.user||null;
  }catch(err){
   return {error:err};
  }
 }
 async resetPassword(email){
  await this.boot();
  if(typeof this.mod.sendPasswordResetEmail!=='function')throw Error('RESET_UNSUPPORTED');
  return this.mod.sendPasswordResetEmail(this.auth,email);
 }
 async resend(){if(this.auth?.currentUser&&!this.auth.currentUser.emailVerified)return this.mod.sendEmailVerification(this.auth.currentUser);}
 async verify(){const u=this.auth?.currentUser;if(!u)return false;await this.mod.reload(u);if(!u.emailVerified)return false;await u.getIdToken(true);return true;}
 async logout(){this.pending=null;if(this.auth)await this.mod.signOut(this.auth);}
 async rpc(action,body={},options={}){
  const headers={'Content-Type':'application/json'};
  const u=this.auth?.currentUser;
  if(u&&!options.guest)headers.Authorization='Bearer '+await u.getIdToken(options.refresh===true);
  const accessCode=(options.includePriceCode===true||(!u||options.guest)&&options.guest!==false)?this.readGuest?.():undefined;
  let response;
  try{response=await this.transport(this.config.url,{method:'POST',headers,credentials:'omit',cache:'no-store',body:JSON.stringify({action,...body,...(accessCode?{accessCode}:{})}),signal:AbortSignal.timeout(13000)});}
  catch{throw Error('REQUEST_NETWORK');}
  const payload=await response.json().catch(()=>null);
  if(!response.ok||!payload?.ok)throw Object.assign(Error('REQUEST_DENIED'),{status:payload?.status??response.status,reason:payload?.error??null});
  return payload;
 }
 async create(request){
  const forwarded=normalizeBookingForwardFields(request);
  const cleanRequest=request&&typeof request==='object'?{...request,...forwarded}:request;
  const intent=JSON.stringify(cleanRequest);
  const preferredKey=forwarded.clientRequestId||'';
  if(!this.pending||this.pending.intent!==intent){
   this.pending={intent,key:preferredKey||globalThis.crypto.randomUUID()};
  }else if(preferredKey){
   this.pending.key=preferredKey;
  }
  const slot=this.pending;
  if(slot.inflight)return slot.inflight;
  slot.inflight=this.rpc(
   'createRequest',
   {request:cleanRequest,idempotencyKey:slot.key,...forwarded},
   {includePriceCode:true}
  ).finally(()=>{slot.inflight=null;});
  return slot.inflight;
 }
 async submitBookingRequest(request={},options={}){
  const forwarded=normalizeBookingForwardFields(request);
  const payload={
   ...(request&&typeof request==='object'?request:{}),
   ...forwarded,
   ...(forwarded.clientRequestId?{idempotencyKey:forwarded.clientRequestId}:{})
  };
  const headers={'Content-Type':'application/json'};
  const u=this.auth?.currentUser;
  if(u&&!options.guest){
   headers.Authorization='Bearer '+await u.getIdToken(options.refresh===true);
  }
  let response;
  try{
   response=await this.transport(options.endpoint||'/api/submit-ticket',{
    method:'POST',
    headers,
    credentials:this.roleplay?'omit':'include',
    cache:'no-store',
    body:JSON.stringify(payload),
    signal:AbortSignal.timeout(13000)
   });
  }catch{
   throw Error('REQUEST_NETWORK');
  }
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data?.ok){
   throw Object.assign(Error(data?.message||data?.error||'REQUEST_DENIED'),{status:response.status,reason:data?.error??null});
  }
  return data;
 }
}
