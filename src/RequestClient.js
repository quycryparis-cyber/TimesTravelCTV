/* Prompt 5 browser adapter. Firebase web config is public; never put private credentials here. */
export const SDK='https://www.gstatic.com/firebasejs/11.10.0/';
const appId=/^[a-z0-9][a-z0-9-]{3,62}$/;
const idPattern=/^[a-zA-Z0-9_-]{12,100}$/;
export function requestConfig(value){
 if(value?.enabled!==true)return null;
 const app=value?.app, project=app?.projectId;
 if(!appId.test(project||'')||app.authDomain!==project+'.firebaseapp.com'||
  typeof app.apiKey!=='string'||!app.apiKey||typeof app.appId!=='string'||!app.appId||
  typeof app.messagingSenderId!=='string'||!/^\d{5,20}$/.test(app.messagingSenderId))throw Error('PILOT_CONFIG');
 for(const key of Object.keys(app))if(!['apiKey','authDomain','projectId','appId','messagingSenderId','storageBucket','measurementId'].includes(key))throw Error('PILOT_CONFIG');
 const url=new URL(value.requestApiUrl);
 if(url.origin!=='https://asia-southeast1-'+project+'.cloudfunctions.net'||url.pathname!=='/requestApi'||url.search||url.hash||url.username||url.password)throw Error('PILOT_CONFIG');
 if(value.vapidKey&&(!/^[A-Za-z0-9_-]{60,160}$/.test(value.vapidKey)))throw Error('PILOT_CONFIG');
 return {app,url:url.href,vapidKey:value.vapidKey||'',workflow:value.workflow===true};
}
export const requestIdOk=value=>typeof value==='string'&&idPattern.test(value);
export class RequestClient {
 constructor(config,readGuest,transport=(...args)=>globalThis.fetch(...args)){
  this.config=config;this.readGuest=readGuest;this.transport=transport;this.pending=null;
 }
 async boot(){
  if(this.auth)return;
  const [core,mod]=await Promise.all([import(SDK+'firebase-app.js'),import(SDK+'firebase-auth.js')]);
  this.app=core.initializeApp(this.config.app,'TimesTravelCTV-Pilot');this.mod=mod;
  this.auth=mod.getAuth(this.app);
  await mod.setPersistence(this.auth,mod.browserSessionPersistence);
  await this.auth.authStateReady();
 }
 async signIn(email,password){await this.boot();return (await this.mod.signInWithEmailAndPassword(this.auth,email,password)).user;}
 async signUp(email,password){
  await this.boot();
  const {user}=await this.mod.createUserWithEmailAndPassword(this.auth,email,password);
  await this.mod.sendEmailVerification(user);
  return user;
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
  const intent=JSON.stringify(request);
  if(!this.pending||this.pending.intent!==intent)this.pending={intent,key:globalThis.crypto.randomUUID()};
  const slot=this.pending;
  if(slot.inflight)return slot.inflight;
  slot.inflight=this.rpc('createRequest',{request,idempotencyKey:slot.key},{includePriceCode:true}).finally(()=>{slot.inflight=null;});
  return slot.inflight;
 }
}
