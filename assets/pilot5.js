import {RequestClient,requestConfig,requestIdOk} from '../src/RequestClient.js';
import {DemoWorkflowClient} from '../src/DemoWorkflowAdapter.js';
import {enablePush} from '../src/PushManager.js';
import {FirestoreCatalog,SUPER_ADMIN_EMAIL,STAFF_ROLE_LABELS,defaultAdminPermissions,DEFAULT_COMPANY_DIRECTORY,classifyStaffGroup,sortStaffDirectory} from '../src/FirestoreCatalog.js';
import {renderCtvDashboard} from '../src/views/CtvDashboard.js';
import {renderSalesDashboard} from '../src/views/SalesDashboard.js';
import {renderAdminDashboard} from '../src/views/AdminDashboard.js';
import {renderRequestDetailActions} from '../src/views/RequestDetailActions.js';
import {renderChatbot} from '../src/views/Chatbot.js';
import {clearAppState} from '../src/SessionState.js';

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
let client,fallbackClient=null,profile=null,context=null,tabSeq=0,readGuest=()=>null,initOpts={},codeUnlocked=false,gateUserInteracting=false;
const fsAdminClient=new FirestoreCatalog({projectId:'timestravelctv'});
const FOUNDER_EMAILS=new Set([SUPER_ADMIN_EMAIL]);
let adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email:'',ctvAccount:null};
const SESSION_HINT_KEY='tt_fb_session_hint_v1';
const isEdgeOrigin=()=>/(?:^|\.)timestravel\.vn$|pages\.dev$/i.test(globalThis.location?.hostname||'');
function readSessionHint(){
 try{
  const raw=localStorage.getItem(SESSION_HINT_KEY)||sessionStorage.getItem(SESSION_HINT_KEY);
  if(!raw)return null;
  const parsed=JSON.parse(raw);
  if(!parsed||!parsed.email||!Number.isFinite(parsed.ts)||Date.now()-parsed.ts>7*24*3600000)return null;
  return parsed;
 }catch{return null;}
}
function writeSessionHint(acc){
 try{
  if(!acc||!acc.email){localStorage.removeItem(SESSION_HINT_KEY);sessionStorage.removeItem(SESSION_HINT_KEY);return;}
  const payload=JSON.stringify({
   email:acc.email,isSuperAdmin:Boolean(acc.isSuperAdmin),isAdmin:Boolean(acc.isAdmin),
   staffRole:acc.staffRole||'ctv',permissions:acc.permissions||{},ts:Date.now()
  });
  localStorage.setItem(SESSION_HINT_KEY,payload);
  sessionStorage.setItem(SESSION_HINT_KEY,payload);
 }catch{}
}
function clearSessionHint(){try{localStorage.removeItem(SESSION_HINT_KEY);sessionStorage.removeItem(SESSION_HINT_KEY);}catch{}}
async function resolveAdminAccess({forceRefresh=false}={}){
 const u=client?.auth?.currentUser;
 if(!u){adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email:'',ctvAccount:null};return adminAccess;}
 const email=String(u.email||'').trim().toLowerCase();
 if(email===SUPER_ADMIN_EMAIL){
  adminAccess={isSuperAdmin:true,isAdmin:true,staffRole:'super_admin',pendingVerify:false,permissions:defaultAdminPermissions(),email,ctvAccount:null};
  writeSessionHint(adminAccess);
  if(isEdgeOrigin()&&typeof client?.syncAdminClaimsEdge==='function')client.syncAdminClaimsEdge().catch(()=>{});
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
    if(isEdgeOrigin()&&typeof client?.syncAdminClaimsEdge==='function')client.syncAdminClaimsEdge().catch(()=>{});
   }
   return adminAccess;
  }
  adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email,ctvAccount:ctvAcc||null};
  writeSessionHint(adminAccess);
  return adminAccess;
 }catch(_){}
 adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email,ctvAccount:null};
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
function syncGate(){
 const gate=$('tt-auth-gate');
 if(!gate)return;
 // STRICT v4.2 GATE LOCK: Never unlock while user is actively interacting with gate tabs/inputs,
 // and NEVER unlock from unverified localStorage strings alone!
 const unlocked=!gateUserInteracting&&((Boolean(client?.auth?.currentUser)&&!adminAccess.pendingVerify)||codeUnlocked);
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

function updateHeaderAndNav(){
 const logged=Boolean(client.auth?.currentUser);
 const unlocked=logged||codeUnlocked;
 const btn=$('p5-account-open'), wsBtn=$('p5-workspace-open'), welcome=$('tt-welcome-cta'), logoutBtn=$('mast-logout-btn');
 if(btn){
  btn.hidden=false;
  btn.classList.toggle('signed',logged);
  if(adminAccess.isSuperAdmin){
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
 if(wsBtn)wsBtn.hidden=!profile?.role||!client.config.workflow;
 if(welcome)welcome.hidden=logged;
 const wsPush=$('p5-ws-push');
 if(wsPush)wsPush.hidden=!profile?.role||!client.config.vapidKey||profile.role==='guest_code';
}

function state(){
 const logged=Boolean(client.auth?.currentUser);
 const unverified=logged&&!client.isDemo&&client.auth.currentUser?.emailVerified===false;
 $('p5-auth-form').hidden=logged;
 if($('p5-demo-roles'))$('p5-demo-roles').hidden=logged||!client.isDemo;
 $('p5-enroll').hidden=!logged||Boolean(profile?.role);
 $('p5-signed').hidden=!logged;
 $('p5-list').hidden=!profile?.role;
 $('p5-push').hidden=!profile?.role||!client.config.vapidKey||profile.role==='guest_code';
 if($('p5-resend-verify'))$('p5-resend-verify').hidden=!unverified;
 if(profile?.role){
  const label=ROLE_LABELS[profile.role]||profile.role;
  const who=profile.fullName||profile.email||'Tài khoản Times Travel';
  say('p5-role','Đã đăng nhập: '+who+' · Vai trò: '+label+(client.remember?' (đã ghi nhớ đăng nhập)':''));
 } else if(logged){
  say('p5-role','Xác minh email, sau đó hoàn tất hồ sơ CTV.');
 }
 if(!logged){
  $('p5-order-data').replaceChildren();
  const ws=$('p5-workspace');
  if(ws&&!ws.hidden)closeWorkspace();
 }
 updateHeaderAndNav();
 syncGate();
 document.dispatchEvent(new CustomEvent('times-firebase-user',{detail:{
  logged,
  isSuperAdmin:Boolean(adminAccess.isSuperAdmin),
  isAdmin:Boolean(adminAccess.isSuperAdmin||adminAccess.isAdmin),
  staffRole:adminAccess.staffRole||'ctv',
  ctvAccount:adminAccess.ctvAccount||null,
  pendingAdminVerify:Boolean(adminAccess.pendingVerify),
  permissions:adminAccess.permissions||{},
  email:adminAccess.email||String(client.auth?.currentUser?.email||'').toLowerCase(),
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
 $('p6-support').showModal();
}

async function triggerPush(statusId){
 try{
  if(client.isDemo){
   const r=await client.rpc('registerPush',{device:{platform:'preview'}},{guest:false});
   say(statusId,r.message);return;
  }
  const result=await enablePush({firebaseApp:client.app,vapidKey:client.config.vapidKey,
   register:input=>client.rpc('registerPush',{device:input},{guest:false})});
  say(statusId,result?.message??'Thiết bị đã được kiểm tra.');
 }catch{say(statusId,'Chưa bật được thông báo trên máy này.');}
}

export async function initP5(opts={}){
 initOpts=opts;readGuest=opts.readGuest??(()=>null);

 // CRITICAL v3.0 FIX: Bind 4-Tab Auth Gate & password toggles SYNCHRONOUSLY BEFORE any await/Firebase CDN load
 // so Messenger/Zalo/mobile in-app browsers respond immediately to taps on all 4 tabs!
 const gateTabs=[...document.querySelectorAll('[data-gate-tab]')];
 const gatePanels={signin:$('tt-gate-signin'),signup:$('tt-gate-signup'),code:$('tt-gate-code'),admin:$('tt-gate-admin')};
 let tsWidgetId=null, tsScriptLoaded=false, cachedTurnstileSiteKey='';
 async function mountTurnstileIfNeeded(){
  if(!isEdgeOrigin())return;
  const box=$('tt-turnstile-box');
  if(!box)return;
  if(!cachedTurnstileSiteKey){
   try{
    const r=await fetch('./config.json',{cache:'default'});
    if(r.ok){const c=await r.json();cachedTurnstileSiteKey=String(c?.TURNSTILE_SITE_KEY||'').trim();}
   }catch(_){}
  }
  if(!cachedTurnstileSiteKey)return;
  const renderWidget=()=>{
   if(typeof window.turnstile?.render!=='function')return;
   if(tsWidgetId!==null){try{window.turnstile.reset(tsWidgetId);}catch(_){}return;}
   tsWidgetId=window.turnstile.render(box,{sitekey:cachedTurnstileSiteKey,theme:'light'});
  };
  if(typeof window.turnstile?.render==='function'){renderWidget();return;}
  if(!tsScriptLoaded){
   tsScriptLoaded=true;
   const sc=document.createElement('script');
   sc.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
   sc.async=true;sc.defer=true;
   sc.onload=renderWidget;
   document.head.appendChild(sc);
  }
 }
 const showGateTab=tab=>{
  gateUserInteracting=true;
  for(const b of gateTabs)b.setAttribute('aria-selected',String(b.dataset.gateTab===tab));
  for(const [k,p] of Object.entries(gatePanels))if(p)p.hidden=k!==tab;
  say('tt-gate-status','');
  if(tab==='code')mountTurnstileIfNeeded();
 };
 for(const b of gateTabs)b.onclick=e=>{e.preventDefault();e.stopPropagation();showGateTab(b.dataset.gateTab);};
 const gateRoot=$('tt-auth-gate');
 if(gateRoot){
  gateRoot.addEventListener('focusin',()=>{gateUserInteracting=true;});
  gateRoot.addEventListener('pointerdown',e=>{if(e.target?.closest?.('input,select,textarea,[data-gate-tab]'))gateUserInteracting=true;});
 }
 const gatePwToggle=$('gate-toggle-pw'), gatePwInput=$('gate-password');
 if(gatePwToggle&&gatePwInput){
  gatePwToggle.onclick=()=>{
   const show=gatePwInput.type==='password';
   gatePwInput.type=show?'text':'password';
   gatePwToggle.textContent=show?'Ẩn':'Hiện';
  };
 }
 const gateAdminPwToggle=$('gate-admin-toggle-pw'), gateAdminPwInput=$('gate-admin-password');
 if(gateAdminPwToggle&&gateAdminPwInput){
  gateAdminPwToggle.onclick=()=>{
   const show=gateAdminPwInput.type==='password';
   gateAdminPwInput.type=show?'text':'password';
   gateAdminPwToggle.textContent=show?'Ẩn':'Hiện';
  };
 }

 // Optimistic instant session unlock ONLY if a valid remembered Firebase hint exists AND user has not touched the gate
 const hint=readSessionHint();
 if(hint&&!gateUserInteracting){
  const gate=$('tt-auth-gate');
  if(gate){gate.hidden=true;document.body.classList.remove('auth-locked');}
  adminAccess={isSuperAdmin:hint.isSuperAdmin,isAdmin:hint.isAdmin,staffRole:hint.staffRole,pendingVerify:false,permissions:hint.permissions,email:hint.email,ctvAccount:null};
 }

 let raw=null;
 try{const res=await fetch('./firebase-client-config.json',{cache:'default'});if(res.ok)raw=requestConfig(await res.json());}catch{raw=null;}
 client=raw?new RequestClient(raw,readGuest):new DemoWorkflowClient();

 // Auto-restore persisted session on page load (browserLocalPersistence, Google redirect, or 90-day HttpOnly Edge cookie)
 try{
  await client.boot();
  const hasRedirectPending=Boolean(sessionStorage.getItem('tt_google_mode'));
  const redir=hasRedirectPending?await client.finishGoogleRedirect?.():null;
  if(redir?.error)say('tt-gate-status',authError(redir.error));
  if(!client.auth?.currentUser&&isEdgeOrigin()&&typeof client.refreshEdgeSession==='function'){
   const edgeRef=await client.refreshEdgeSession();
   if(edgeRef?.ok&&edgeRef.vaultKey){
    codeUnlocked=true;
    document.dispatchEvent(new CustomEvent('times-edge-vault-unlocked',{detail:{vaultKey:edgeRef.vaultKey,group:edgeRef.group||'general',getToken:async()=>{try{return await client.auth?.currentUser?.getIdToken()||null;}catch{return null;}}}}));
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
   }else{
    await currentProfile();
   }
  }else if(hint){
   // Session expired or signed out elsewhere -> immediately re-lock gate!
   clearSessionHint();
   adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email:'',ctvAccount:null};
  }
 }catch{}
 // Never auto-unlock from unverified localStorage access code — wait for prompt4.js 'times-access-changed' verification!
 state();

 const handleGoogleSignIn=async({adminOnly=false,remember=false,statusId='tt-gate-status'}={})=>{
  if(isEmbeddedWebView()){
   say(statusId,'Trình duyệt trong Messenger/Zalo không hỗ trợ cửa sổ Google. Hãy bấm dấu 3 chấm góc trên phải → "Mở bằng trình duyệt" (Chrome/Safari) để đăng nhập bằng Gmail, hoặc nhập mật khẩu web bên dưới.');
   return;
  }
  say(statusId,'Đang mở cửa sổ chọn tài khoản Google (Gmail)…');
  setGateLoading(true,'Đang đăng nhập bằng Google (Gmail)…');
  try{
   try{sessionStorage.setItem('tt_google_mode',adminOnly?'admin':'any');}catch(_){}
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
   if(!acc.isSuperAdmin&&!acc.isAdmin&&!acc.ctvAccount&&user.uid){
    try{
     const tok=await user.getIdToken();
     if(tok)await fsAdminClient.createCtvAccount(user.uid,{email:user.email||'',fullName:user.displayName||(user.email||'').split('@')[0],phone:'',area:''},tok);
     await resolveAdminAccess({forceRefresh:false});
    }catch(_){}
   }
   await currentProfile();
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

 const performFullLogout=async()=>{
  clearSessionHint();
  clearAppState();
  try{await client.logout();}catch(_){}
  tabSeq++;profile=null;codeUnlocked=false;
  adminAccess={isSuperAdmin:false,isAdmin:false,staffRole:'ctv',pendingVerify:false,permissions:{},email:'',ctvAccount:null};
  for(const box of [localStorage,sessionStorage]){
   try{
    if(!box)continue;
    box.removeItem('ctv_access_code');
    const rm=[];
    for(let i=0;i<box.length;i++)if(String(box.key(i)||'').startsWith('tt-ctv-session-v4:'))rm.push(box.key(i));
    for(const k of rm)box.removeItem(k);
   }catch(_){}
  }
  if(isEdgeOrigin()){try{fetch('/api/ctv-refresh',{method:'DELETE',credentials:'include'}).catch(()=>{});}catch(_){}}
  document.dispatchEvent(new CustomEvent('times-request-logout-code'));
  if($('p5-account')?.open)$('p5-account').close();
  state();
  say('p5-account-status','Đã đăng xuất.');
  say('tt-gate-status','Đã đăng xuất khỏi hệ thống.');
 };
 if($('mast-logout-btn'))$('mast-logout-btn').onclick=performFullLogout;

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
   await resolveAdminAccess({forceRefresh:false});
   await currentProfile();
   gateUserInteracting=false;
   say('tt-gate-status','');
   state();
   if(profile&&client.config.workflow)await dashboard({range:'today'});
  }catch(err){say('tt-gate-status',authError(err));}
  finally{set(f,'password','');setGateLoading(false);}
 };
 if($('tt-gate-signup'))$('tt-gate-signup').onsubmit=async e=>{
  e.preventDefault();
  const f=e.currentTarget, email=text(f,'email'), pw=text(f,'password'), remember=$('gate-signup-remember')?.checked!==false;
  const fullName=text(f,'fullName'), phone=text(f,'phone'), area=text(f,'area');
  say('tt-gate-status','Đang tạo tài khoản CTV…');
  setGateLoading(true,'Đang tạo tài khoản CTV…');
  try{
   await client.signUp(email,pw,{remember});
   try{
    const u=client.auth?.currentUser;
    const tok=u?await u.getIdToken():null;
    if(u&&tok)await fsAdminClient.createCtvAccount(u.uid,{email,fullName,phone,area},tok);
   }catch(_){}
   await resolveAdminAccess({forceRefresh:false});
   if(client.isDemo||client.config.sparkAuthOnly){
    await activeRpc('registerCtv',{profile:{fullName,phone,area,email}},{guest:false});
    await currentProfile();
    gateUserInteracting=false;
    say('tt-gate-status','Đăng ký thành công! Hồ sơ CTV đang chờ Quản trị viên duyệt & phân Sales phụ trách.');
    state();
   }else{
    try{sessionStorage.setItem('tt_pending_enroll',JSON.stringify({fullName,phone,area}));}catch{}
    gateUserInteracting=false;
    say('tt-gate-status','Đăng ký thành công! Tài khoản đang chờ duyệt & phân Sales phụ trách.');
    state();
   }
  }catch(err){say('tt-gate-status',authError(err));}
  finally{set(f,'password','');setGateLoading(false);}
 };
 if($('tt-gate-code'))$('tt-gate-code').onsubmit=async e=>{
  e.preventDefault();
  const f=e.currentTarget, code=text(f,'accessCode'), remember=$('gate-code-remember')?.checked!==false;
  if(isEdgeOrigin()&&/^[A-Za-z0-9_-]{4,64}$/.test(code)){
   say('tt-gate-status','Đang xác thực mã truy cập qua tường lửa bảo mật…');
   setGateLoading(true,'Đang xác thực mã truy cập…');
   try{
    const tsInput=f.querySelector('input[name="cf-turnstile-response"]');
    const turnstileToken=tsInput?.value||'';
    const res=await client.loginShortCodeEdge({code,turnstileToken});
    gateUserInteracting=false;codeUnlocked=true;set(f,'accessCode','');say('tt-gate-status','');
    document.dispatchEvent(new CustomEvent('times-edge-vault-unlocked',{detail:{vaultKey:res.vaultKey||'',group:res.group||'general',getToken:async()=>{try{return await client.auth?.currentUser?.getIdToken()||null;}catch{return null;}}}}));
    state();
   }catch(err){
    if(tsWidgetId!==null&&typeof window.turnstile?.reset==='function'){try{window.turnstile.reset(tsWidgetId);}catch(_){}}
    say('tt-gate-status',err?.status===429?'Bạn đã nhập sai quá 5 lần. Vui lòng thử lại sau 30 phút.':'Mã truy cập chưa đúng hoặc chưa vượt xác minh bảo mật.');
   }finally{setGateLoading(false);}
   return;
  }
  if(!/^[A-Za-z0-9_-]{24,160}$/.test(code)){say('tt-gate-status','Mã truy cập cần dài từ 24 đến 160 ký tự (trên tên miền ctv.timestravel.vn hỗ trợ mã ngắn từ 4 ký tự).');return;}
  say('tt-gate-status','Đang kiểm tra mã truy cập…');
  document.dispatchEvent(new CustomEvent('times-access-code',{detail:{code,remember,done:ok=>{
   if(ok){gateUserInteracting=false;codeUnlocked=true;set(f,'accessCode','');say('tt-gate-status','');state();}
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

 // Show/Hide password toggle
 const pwToggle=$('p5-toggle-pw'), pwInput=$('p5-password');
 if(pwToggle&&pwInput){
  pwToggle.onclick=()=>{
   const show=pwInput.type==='password';
   pwInput.type=show?'text':'password';
   pwToggle.textContent=show?'Ẩn':'Hiện';
  };
 }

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
  say('p5-account-status','Đang xác thực…');
  try{
   if(isCreate){
    await client.signUp(email,pw,{remember});
    if(client.isDemo){await currentProfile();say('p5-account-status','[Chế độ mẫu] Đã tạo tài khoản CTV thử nghiệm & tự ghi nhớ đăng nhập.');}
    else say('p5-account-status','Đã yêu cầu email xác minh. Hãy mở email rồi quay lại hoàn tất hồ sơ.');
   } else {
    await client.signIn(email,pw,{remember});
    await currentProfile();
    say('p5-account-status',remember?'Đăng nhập thành công. Phiên đã được lưu trên thiết bị này.':'Đăng nhập thành công (chỉ lưu trong phiên hiện tại).');
   }
   state();
   const id=signedLink();
   if(profile&&id)openOrder(id);
   else if(profile&&client.config.workflow){$('p5-account').close();await dashboard({range:'today'});}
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
  return sortStaffDirectory(staff).filter(s=>classifyStaffGroup(s).key==='sales'&&s.email);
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
   ?'Mặc định ('+(assignedName||assignedEmail)+')'
   :'Mặc định (Chờ phân công)';
  const opts=[make('option',defaultLabel)];
  opts[0].value='';
  for(const s of getSalesDirectoryList()){
   const opt=make('option',s.name+(s.role?' — '+s.role:''));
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
    salesOverrideMode='ONE_OFF_OVERRIDE';
   }else if(ctvAssignedEmail){
    assignedEmail=ctvAssignedEmail;
    assignedName=adminAccess.ctvAccount?.assignedSalesName||ctvAssignedEmail;
    assignmentStatus='ASSIGNED';
    salesOverrideMode='ASSIGNED';
   }
   const fpKey=draftFingerprint(context.hotelPublicId,summaryText,contactInfo);
   const clientRequestId=getOrCreateClientRequestId(fpKey);
   const ord=await fsAdminClient.createPortalOrder({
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
    summary:summaryText
   },tok);
   clearClientRequestId(fpKey);
   const secCall=client.config.sparkAuthOnly&&!client.isDemo?(fallbackClient||(fallbackClient=new DemoWorkflowClient())).create(req):client.create(req);
   secCall.catch(()=>null);
   const codeLabel=ord?.orderCode||ord?.orderId||'';
   const targetMsg=assignmentStatus==='UNASSIGNED'
    ?'hàng chờ Chờ phân công'
    :assignedName+' ('+assignedEmail+')';
   say('p5-send-status','Đã gửi yêu cầu '+codeLabel+' tới '+targetMsg+'.');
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
}
