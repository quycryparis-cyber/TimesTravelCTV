import {RequestClient,requestConfig,requestIdOk} from '../src/RequestClient.js';
import {enablePush} from '../src/PushManager.js';

const $=id=>document.getElementById(id);
const make=(tag,s)=>{const n=document.createElement(tag);if(s!==undefined)n.textContent=s;return n;};
import {renderCtvDashboard} from '../src/views/CtvDashboard.js';
import {renderSalesDashboard} from '../src/views/SalesDashboard.js';
import {renderAdminDashboard} from '../src/views/AdminDashboard.js';
import {renderRequestDetailActions} from '../src/views/RequestDetailActions.js';
import {renderChatbot} from '../src/views/Chatbot.js';
const allowedActions=['Mới nhận','Đang xử lý','Đã báo giá','Đã xác nhận','Hoàn tất','Hủy'];
const errorText=(e)=>e?.status===401||e?.status===403?'Quyền không hợp lệ hoặc đã thu hồi.':e?.message==='REQUEST_NETWORK'?'Chưa kết nối được. Bấm thử lại, hệ thống giữ mã chống gửi trùng.':'Chưa xử lý được. Vui lòng kiểm tra thông tin hoặc hỏi Times.';
let client,profile=null,context=null,tabSeq=0,readGuest=()=>null;
function publicField(form,key){return form.elements.namedItem(key);}
const text=(form,key)=>String(publicField(form,key)?.value??'').trim();
const set=(form,key,v)=>publicField(form,key).value=v??'';
const say=(id,value)=>{$(id).textContent=value;};
const payload=(result)=>result?.profile??result?.user??result?.data??result;
function authError(e){return e?.code==='auth/wrong-password'||e?.code==='auth/invalid-credential'?'Email hoặc mật khẩu không đúng.':e?.code==='auth/email-already-in-use'?'Email đã có tài khoản. Chọn Đăng nhập.':'Chưa xác thực được tài khoản. Kiểm tra kết nối.';}
async function currentProfile(){
 try{const result=await client.rpc('selfProfile',{},{guest:false});profile={...payload(result),role:result.role??payload(result)?.role};return Boolean(profile?.role);}
 catch{profile=null;return false;}
}
function state(){
 const logged=Boolean(client.auth?.currentUser);
 $('p5-auth-form').hidden=logged;$('p5-enroll').hidden=!logged||Boolean(profile?.role);
 $('p5-signed').hidden=!logged;$('p5-list').hidden=!profile?.role;
 $('p5-push').hidden=!profile?.role||!client.config.vapidKey||profile.role==='guest_code';
 if(profile?.role)say('p5-role','Đã đăng nhập tài khoản Times Travel.');
 else if(logged)say('p5-role','Xác minh email, sau đó hoàn tất hồ sơ CTV.');
 if(!logged)$('p5-order-data').replaceChildren();
}
function card(row){
 const d=make('article'), h=make('h3',row.requestCode||'Yêu cầu');d.append(h);
 d.append(make('p',[row.hotelName,row.status].filter(Boolean).join(' · ')));
 if(row.checkIn&&row.checkOut)d.append(make('p','Nhận '+row.checkIn+' · trả '+row.checkOut));
 if(row.requestId||row.id){
  const k=row.requestId||row.id;
  const b=make('button','Mở yêu cầu');b.type='button';b.className='action soft';b.onclick=()=>openOrder(k,true);d.append(b);
 }
 return d;
}
async function openOrder(id,change=false){
 if(!requestIdOk(id)||!profile){say('p5-account-status','Đăng nhập tài khoản được giao để mở yêu cầu.');return;}
 if(change){const url=new URL(location.href);url.searchParams.set('view','request');url.searchParams.set('id',id);history.replaceState(history.state,'',url);}
 if(!$('p5-account').open)$('p5-account').showModal();
 const box=$('p5-order-data'),tick=++tabSeq;box.replaceChildren(make('p','Đang đọc yêu cầu…'));
 try{
  const response=await client.rpc('getRequest',{requestId:id},{guest:false});
  if(tick!==tabSeq)return;
  const row=response.request??response.item??response.data;if(!row)throw Error('REQUEST_DENIED');
  box.replaceChildren(make('h3',row.requestCode??'Chi tiết yêu cầu'),make('p',row.hotelName||''),make('p',allowedActions.includes(row.status)?row.status:'Chưa có trạng thái'));
  if(row.roomName)box.append(make('p',row.roomName));
  if(Number.isSafeInteger(row.quotedEstimate)&&row.quotedEstimate>0)box.append(make('p','Báo giá: '+new Intl.NumberFormat('vi-VN').format(row.quotedEstimate)+' ₫'));
  if(row.quoteNote)box.append(make('p',row.quoteNote));
  if(row.checkIn&&row.checkOut)box.append(make('p','Nhận '+row.checkIn+' · trả '+row.checkOut));
  const mutate=async(action,input)=>{
   try{await client.rpc(action,{requestId:id,...input},{guest:false,includePriceCode:action==='editRequest'});await openOrder(id);}
   catch(e){throw Error(errorText(e));}
  };
  renderRequestDetailActions(box,row,{role:profile.role,
   edit:request=>mutate('editRequest',{request}),
   cancel:()=>mutate('updateRequest',{status:'Hủy'}),
   confirm:input=>mutate('updateRequest',{status:'Đã xác nhận',...input}),
   complete:()=>mutate('updateRequest',{status:'Hoàn tất'})});
  if(profile.role==='sales'&&row.status==='Mới nhận'){
   const b=make('button','Tiếp nhận xử lý');b.type='button';b.className='action';
   b.onclick=async()=>{b.disabled=true;try{await client.rpc('acknowledgeRequest',{requestId:id},{guest:false});await openOrder(id);}catch(e){say('p5-account-status',errorText(e));b.disabled=false;}};
   box.append(b);
  }
 }catch(e){if(tick===tabSeq)box.replaceChildren(make('p',errorText(e)));}
}
function signedLink(){
 const p=new URLSearchParams(location.search);return p.get('view')==='request'&&requestIdOk(p.get('id'))?p.get('id'):null;
}
function pref(form,p){
 for(const [k,v] of [['name',p?.fullName??p?.displayName],['phone',p?.phoneNormalized??p?.phone],['zalo',p?.zaloPhone],['email',p?.email]])set(form,k,v);
}
async function dashboard(input={range:'today'}){
 const tick=++tabSeq,host=$('p5-order-data');
 host.replaceChildren(make('p','Đang đọc mục quản lý…'));
 try{
  const data=await client.rpc('dashboard',input,{guest:false});
  if(tick!==tabSeq)return;
  const update=(a,input)=>client.rpc(a,input,{guest:false}).then(async r=>{await dashboard(inputRange);return r;}).catch(e=>{throw Error(errorText(e));});
  const inputRange=input;
  const actions={
   openRequest:id=>openOrder(id,true),openPrices:()=>{$('p5-account').close();document.querySelector('[data-route=catalog]')?.click();},
   refresh:q=>dashboard(q),acknowledge:id=>update('acknowledgeRequest',{requestId:id}),
   sendQuote:(id,v)=>update('updateRequest',{requestId:id,status:'Đã báo giá',...v}),
   assign:(id,v)=>update('assignRequest',{requestId:id,salesUid:v.assignedSalesUid,reason:v.reason}),
   saveTourkit:async(id,code)=>{
    const {request}=await client.rpc('getRequest',{requestId:id},{guest:false});
    return update('recordTourkit',{requestId:id,code,status:'PENDING_REVIEW',source:'MANUAL_STAFF',evidenceAt:new Date().toISOString(),
       evidenceRef:'manual:'+id.slice(0,32),checkIn:request.checkIn,checkOut:request.checkOut});
   },
   support:id=>openSupport(id)
  };
  if(data.role==='admin')Object.assign(actions,{
   saveReminders:settings=>update('saveReminders',{settings}),
   saveSalesAvailability:x=>update('saveSalesAvailability',x),
   checkWebDb:async()=>opts.priceStatus?.()??'Chưa đọc được trạng thái nguồn giá.',
   revokeStaff:x=>update('revokeStaffAccess',x),
   manageAccessCodes:()=>openAdminConfig('codes'),
   manageSales:()=>openAdminConfig('assign'),
   exportBackup:async()=>{const r=await client.rpc('backupStatus',{},{guest:false});say('p5-account-status',r.backupAcceptedAt?'Drive đã nhận bản mã hóa gần nhất: '+r.backupAcceptedAt:'Chưa có bản sao lưu Drive được kiểm chứng.');}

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
function openSupport(requestId){
 const f=$('p6-support-form');f.reset();delete f.dataset.key;f.querySelector('button[type=submit]').disabled=false;f.dataset.requestId=requestId;say('p6-support-status','');
 $('p6-support').showModal();
}
export async function initP5(opts={}){
 readGuest=opts.readGuest??(()=>null);
 let raw;try{const res=await fetch('./firebase-client-config.json',{cache:'no-store'});if(!res.ok)return;raw=requestConfig(await res.json());}catch{return;}
 if(!raw)return;
 client=new RequestClient(raw,readGuest);
 $('p5-account-open').hidden=false;
 $('p5-account-open').onclick=async()=>{
  if(!$('p5-account').open)$('p5-account').showModal();
  try{await client.boot();await currentProfile();state();const id=signedLink();if(id&&profile)openOrder(id);else if(profile&&client.config.workflow)await dashboard({range:'today'});}
  catch{say('p5-account-status','Chưa tải được đăng nhập thử nghiệm.');}
 };
 $('p5-auth-form').onsubmit=async e=>{
  e.preventDefault();const f=e.currentTarget,isCreate=e.submitter?.value==='create',pw=text(f,'password'),email=text(f,'email');
  say('p5-account-status','Đang xác thực…');
  try{
   if(isCreate){await client.signUp(email,pw);say('p5-account-status','Đã yêu cầu email xác minh. Hãy mở email rồi quay lại hoàn tất hồ sơ.');}
   else {await client.signIn(email,pw);await currentProfile();say('p5-account-status','');}
   state();const id=signedLink();if(profile&&id)openOrder(id);
  }catch(err){say('p5-account-status',authError(err));}finally{set(f,'password','');}
 };
 $('p5-enroll').onsubmit=async e=>{
  e.preventDefault();const f=e.currentTarget;
  try{
   if(!await client.verify()){say('p5-account-status','Email chưa được xác minh.');return;}
   await client.rpc('registerCtv',{profile:{fullName:text(f,'fullName'),phone:text(f,'phone'),zaloPhone:text(f,'zalo'),area:text(f,'area'),email:client.auth.currentUser.email}},{guest:false});
   await client.auth.currentUser.getIdToken(true);await currentProfile();state();say('p5-account-status','Đã tạo hồ sơ. Phạm vi xem giá không tự thay đổi.');
  }catch(err){say('p5-account-status',errorText(err));}
 };
 $('p5-signout').onclick=async()=>{await client.logout();tabSeq++;profile=null;state();say('p5-account-status','Đã đăng xuất tài khoản.');};
 $('p5-list').onclick=async()=>{
  if(client.config.workflow){await dashboard();return;}
  const box=$('p5-order-data'),tick=++tabSeq;box.replaceChildren(make('p','Đang mở danh sách…'));
  try{const response=await client.rpc('listRequests',{limit:20},{guest:false});if(tick!==tabSeq)return;
   const items=response.items??response.requests??[];
   box.replaceChildren(...(items.length?items.map(card):[make('p','Chưa có yêu cầu trong phạm vi tài khoản.')]));
  }catch(err){if(tick===tabSeq)box.replaceChildren(make('p',errorText(err)));}
 };
 $('p5-push').onclick=async()=>{
  const b=$('p5-push');b.disabled=true;
  try{
   const result=await enablePush({firebaseApp:client.app,vapidKey:client.config.vapidKey,
      register:input=>client.rpc('registerPush',{device:input},{guest:false})});
   say('p5-account-status',result?.message??'Thiết bị đã được kiểm tra.');
  }catch{say('p5-account-status','Chưa bật được thông báo trên máy này.');}
  finally{b.disabled=false;}
 };
 document.addEventListener('times-request-draft',e=>{
  context=e.detail;const form=$('p5-send-form');
  form.hidden=!context||context.demo||!readGuest()&&!profile?.role;
  if(!form.hidden){pref(form,profile);say('p5-send-status','');}
 });
 $('p5-send-form').onsubmit=async e=>{
  e.preventDefault();const f=e.currentTarget,b=f.querySelector('button[type=submit]');
  if(!context||context.demo||!context.hotelPublicId||b.disabled)return;
  b.disabled=true;say('p5-send-status','Đang lưu yêu cầu…');
  try{
    const req={...context,contactInfo:{name:text(f,'name'),phone:text(f,'phone'),zalo:text(f,'zalo'),email:text(f,'email')}};
    delete req.demo;
    const r=await client.create(req);
    say('p5-send-status',r.message??'Times Travel đã nhận yêu cầu '+r.requestCode+', Sales phụ trách sẽ kiểm tra và phản hồi sớm.');
    $('p5-invite').hidden=Boolean(profile);
    return;
  }catch(error){say('p5-send-status',errorText(error));}
  b.disabled=false;
 };
 $('p5-account-invite').onclick=()=>{$('p4-request').close();$('p5-account-open').click();};
 if(client.config.workflow){
  const b=$('p6-chat-open');b.hidden=false;
  let dispose;
  b.onclick=()=>{
   if(!readGuest()){say('p4-live','Nhập mã xem giá hợp lệ trước khi tra với trợ lý.');return;}
   const d=$('p6-chat');
   if(dispose)dispose();
   dispose=renderChatbot($('p6-chat-body'),{
    ask:input=>client.rpc('chatbot',{...input,accessCode:readGuest()},{guest:false}),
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
    const r=await client.rpc('manageAccessCode',q,{guest:false});set(ca,'code','');
    const box=$('p6-admin-code');box.hidden=!r.accessCode;box.value=r.accessCode??'';
    if(r.accessCode){box.focus();box.select();}
    say('p6-admin-status',(r.revoked?'Đã thu hồi quyền gửi yêu cầu.':'Mã gửi yêu cầu chỉ hiện một lần.')+' Bảng quyền xem giá Apps Script cần cập nhật riêng.');
   }catch(e){say('p6-admin-status',errorText(e));}
   finally{submit.disabled=false;}
  };
  af.onsubmit=async e=>{
   e.preventDefault();const submit=e.submitter;submit.disabled=true;
   try{await client.rpc('assignCtv',{ctvUid:text(af,'ctvUid'),salesUid:text(af,'salesUid'),reason:text(af,'reason')},{guest:false});
      say('p6-admin-status','Đã thay Sales cho hồ sơ CTV; các đơn cũ giữ nguyên trừ khi bàn giao từng đơn.');}
   catch(e){say('p6-admin-status',errorText(e));}
   finally{submit.disabled=false;}
  };
  $('p6-admin').addEventListener('close',()=>{$('p6-admin-code').value='';say('p6-admin-status','');});
  const f=$('p6-support-form');
  f.onsubmit=async e=>{
   e.preventDefault();const submit=e.submitter;if(submit.disabled)return;
   submit.disabled=true;
   const input={requestId:f.dataset.requestId,topic:text(f,'topic'),description:text(f,'description'),priority:text(f,'priority'),idempotencyKey:
    f.dataset.key||(f.dataset.key=crypto.randomUUID())};
   say('p6-support-status','Đang ghi nhận…');
   try{await client.rpc('createSupportTicket',input,{guest:false});say('p6-support-status','Đã ghi nhận phản ánh để Sales/CSKH tiếp nhận.');}
   catch(e){say('p6-support-status',errorText(e));submit.disabled=false;}
  };
 }
 if(signedLink()||new URLSearchParams(location.search).get('view')==='vouchers')$('p5-account-open').click();
}
