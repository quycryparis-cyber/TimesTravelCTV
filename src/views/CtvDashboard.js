import {el,action,tabs,control,date,empty,fillList,requestCard,asyncButton,outLabel} from './DashboardCommon.js';
import {
 renderCtvVoucherVaultPanel,
 resolveVoucherDisplayState,
 DEFAULT_CTV_VOUCHER_PROGRAMS,
 mergeCtvUnifiedOrdersAndRequests,
 filterCtvUnifiedOrders,
 CTV_ORDERS_SEARCH_PLACEHOLDER
} from './CtvHub.js';
import {
 resolveEffectiveLoyaltyTiersClient,
 resolveCtvTier
} from '../FirestoreCatalog.js';
export function formatCtvTierPointsLabel(summary={}){
 const usable=Math.max(0,Math.floor(Number(summary?.usablePoints??summary?.points??0)||0));
 const tierLabel=String(summary?.tierLabel||'Hạng Bạc').trim()||'Hạng Bạc';
 return `${tierLabel} · ${usable} điểm`;
}
export function createCtvTierPointsPill(summary={},opts={}){
 const d=opts.doc||globalThis.document;
 const b=d.createElement('button');
 b.type='button';
 b.className='action soft tt-ctv-tier-points-pill';
 b.textContent=formatCtvTierPointsLabel(summary);
 b.setAttribute('data-ctv-tier-points-pill','1');
 b.setAttribute('aria-label','Hạng và điểm khả dụng CTV');
 if(opts.rightAligned){b.style.marginLeft='auto';}
 if(typeof opts.onClick==='function')b.onclick=opts.onClick;
 return b;
}
export function renderCtvMobileCompactRow(host,{summary={},staffCount=23,onOpenContacts,onOpenRewards,doc}={}){
 const d=doc||host?.ownerDocument||globalThis.document;
 const row=d.createElement('div');
 row.className='tt-ctv-mobile-compact-row';
 row.setAttribute('data-ctv-mobile-compact-row','1');
 row.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;flex-wrap:nowrap';
 const count=Math.max(0,Math.floor(Number(staffCount??23)||0));
 const contactBtn=d.createElement('button');
 contactBtn.type='button';
 contactBtn.className='action soft tt-mobile-contact-btn';
 contactBtn.textContent=`Liên hệ (${count})`;
 contactBtn.setAttribute('data-mobile-contact-compact','1');
 if(typeof onOpenContacts==='function')contactBtn.onclick=onOpenContacts;
 const pill=createCtvTierPointsPill(summary,{onClick:onOpenRewards,doc:d,rightAligned:true});
 row.append(contactBtn,pill);
 if(host&&typeof host.append==='function')host.append(row);
 return row;
}
const steps=['Mới nhận','Đang xử lý','Đã báo giá','Đã xác nhận','Hoàn tất'];
const CTV_FORBIDDEN_NOTI_TYPES=new Set([
 'order_comment',
 'edit_request_open',
 'edit_request_recheck',
 'edit_request_resolved',
 'deposit_reminder',
 'payment_reminder',
 'qr_auto_match',
 'unassigned_request_escalation',
 'cancel_requested_internal',
 'ctv_booking_request'
]);
const CTV_NOTI_LABELS={
 ctv_request_reply:'Phản hồi yêu cầu',
 ctv_order_status:'Trạng thái đơn',
 ctv_payment_status:'Thanh toán',
 ctv_points_credited:'Điểm thưởng',
 ctv_voucher_granted:'Voucher mới',
 ctv_voucher_expiring:'Voucher sắp hết hạn',
 ctv_favorite_hotel_promo:'Ưu đãi KS yêu thích'
};
export function isCtvSafeNotification(notif){
 if(!notif||typeof notif!=='object')return false;
 if(notif.internalOnly===true||String(notif.audience||'').trim().toLowerCase()==='internal')return false;
 const t=String(notif.type||notif.kind||'').trim().toLowerCase();
 if(CTV_FORBIDDEN_NOTI_TYPES.has(t))return false;
 return String(notif.audience||'').trim().toLowerCase()==='ctv'||t.startsWith('ctv_');
}
export function filterCtvSafeNotifications(list){
 if(!Array.isArray(list))return [];
 return list.filter(isCtvSafeNotification).map((n)=>({
  id:String(n.id||n.notificationId||''),
  type:String(n.type||n.kind||'ctv_order_status').trim().toLowerCase(),
  title:String(n.title||'Thông báo CTV'),
  message:String(n.message||n.body||n.summary||''),
  requestId:String(n.requestId||''),
  orderCode:String(n.orderCode||''),
  voucherId:String(n.voucherId||''),
  linkUrl:String(n.linkUrl||''),
  createdAt:String(n.createdAt||''),
  read:Boolean(n.read??n.isRead)
 }));
}
function createBellSvg(){
 const ns='http://www.w3.org/2000/svg';
 const svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 20 20');svg.setAttribute('width','18');svg.setAttribute('height','18');
 svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.75');
 svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');
 for(const d of ['M15 7a5 5 0 0 0-10 0c0 5-2 6.5-2 6.5h14s-2-1.5-2-6.5','M11.6 16.3a1.8 1.8 0 0 1-3.2 0']){
  const p=document.createElementNS(ns,'path');p.setAttribute('d',d);svg.appendChild(p);
 }
 return svg;
}
function renderCtvNotificationBell(host,data,actions){
 if(typeof host.__ttCtvNotiCleanup==='function'){try{host.__ttCtvNotiCleanup();}catch(_){}}
 let items=filterCtvSafeNotifications(data?.notifications);
 let showAll=false;
 const wrap=el('div',undefined,'tt-ctv-noti-wrap');
 const btn=el('button',undefined,'action soft');
 btn.type='button';btn.setAttribute('data-ctv-noti-bell','true');btn.setAttribute('aria-label','Thông báo Cộng tác viên');btn.setAttribute('aria-expanded','false');
 btn.append(createBellSvg(),el('span',' Thông báo'));
 const badge=el('span','0','tt-tab-badge');badge.setAttribute('data-ctv-noti-badge','true');badge.hidden=true;
 btn.append(' ',badge);
 const panel=el('section',undefined,'catalog-card tt-noti-popover-shell');
 panel.setAttribute('data-ctv-noti-panel','true');panel.hidden=true;
 const head=el('div',undefined,'p4controls tt-noti-popover-head');
 const headTitle=el('strong','Thông báo của tôi');
 const markAllBtn=action('Đọc tất cả',()=>{markRead({all:true});});
 markAllBtn.setAttribute('data-ctv-noti-mark-all','true');
 head.append(headTitle,markAllBtn);
 const listHost=el('div',undefined,'tt-ctv-noti-list tt-noti-popover-list');
 const statusNote=el('p','','p4note tt-noti-clear-status');
 statusNote.hidden=true;
 const footer=el('div',undefined,'p4controls tt-noti-popover-footer');
 footer.setAttribute('data-noti-fixed-footer','true');
 const viewAllBtn=action('Xem tất cả',()=>{showAll=!showAll;draw();});
 viewAllBtn.setAttribute('data-ctv-noti-view-all','true');
 const clearAllBtn=el('button','Xóa tất cả','action soft tt-noti-clear-all-btn');
 clearAllBtn.type='button';
 clearAllBtn.setAttribute('data-action','clear-all-notifications');
 clearAllBtn.setAttribute('data-ctv-noti-clear-all','true');
 footer.append(viewAllBtn,clearAllBtn);
 panel.append(head,listHost,statusNote,footer);
 function broadcastSync(){
  try{
   if(typeof window!=='undefined'&&typeof window.dispatchEvent==='function'&&typeof CustomEvent==='function'){
    window.dispatchEvent(new CustomEvent('tt-ops-notifications-sync',{
     detail:{items,notifications:items,unreadCount:items.filter(x=>!x.read).length,audience:'ctv',source:'ctv_dashboard'}
    }));
   }
  }catch(_){}
 }
 async function handleClearAll(){
  const confirmPrompt='Xóa tất cả thông báo của bạn?';
  const confirmed=typeof actions?.confirmClearAll==='function'
   ?Boolean(actions.confirmClearAll(confirmPrompt))
   :(typeof window!=='undefined'&&typeof window.confirm==='function'?Boolean(window.confirm(confirmPrompt)):true);
  if(!confirmed)return;
  clearAllBtn.disabled=true;
  statusNote.hidden=true;
  try{
   if(typeof actions?.clearAllNotifications==='function'){
    const res=await actions.clearAllNotifications({action:'clear_all_notifications',audience:'ctv'});
    if(res&&res.ok===false)throw new Error(res.message||res.error||'CLEAR_FAILED');
   }else{
    const transport=typeof actions?.transport==='function'?actions.transport:globalThis.fetch;
    if(typeof transport!=='function')throw new Error('NO_TRANSPORT');
    const headers={'Content-Type':'application/json'};
    if(typeof actions?.getToken==='function'){
     const tok=await actions.getToken().catch(()=>'');
     if(tok)headers.Authorization=`Bearer ${tok}`;
    }
    const res=await transport(`${String(actions?.baseUrl||'').replace(/\/$/,'')}/api/ops-comments`,{
     method:'POST',
     headers,
     body:JSON.stringify({action:'clear_all_notifications',audience:'ctv'})
    });
    const json=await res.json().catch(()=>null);
    if(!res.ok||!json?.ok)throw new Error(json?.message||json?.error||`HTTP_${res.status}`);
   }
   items=[];
   showAll=false;
   draw();
   broadcastSync();
  }catch(err){
   statusNote.hidden=false;
   statusNote.textContent=err?.message||'Chưa xóa được thông báo. Vui lòng thử lại.';
  }finally{
   clearAllBtn.disabled=items.length===0;
  }
 }
 clearAllBtn.onclick=()=>{handleClearAll();};
 function markRead(arg){
  const isAll=arg==='all'||(arg&&arg.all===true);
  const idSet=new Set(Array.isArray(arg)?arg:[]);
  items=items.map(n=>(isAll||idSet.has(n.id)?{...n,read:true}:n));
  draw();broadcastSync();
  if(typeof actions?.markNotificationsRead==='function'){
   try{actions.markNotificationsRead(isAll?{all:true,audience:'ctv'}:Array.from(idSet));}catch(_){}
  }
 }
 function openDeepLink(item){
  if(item.id&&!item.read)markRead([item.id]);
  if(typeof actions?.openNotification==='function')return actions.openNotification(item);
  if(item.requestId&&typeof actions?.openRequest==='function')return actions.openRequest(item.requestId);
  if(item.voucherId&&typeof actions?.openVoucher==='function')return actions.openVoucher(item.voucherId);
  if(typeof actions?.openPrices==='function')return actions.openPrices();
 }
 function draw(){
  const unread=items.filter(x=>!x.read).length;
  badge.hidden=unread<=0;badge.textContent=unread>99?'99+':String(unread);
  markAllBtn.disabled=unread<=0;
  clearAllBtn.disabled=items.length===0;
  viewAllBtn.hidden=items.length===0;viewAllBtn.textContent=showAll?'Thu gọn':'Xem tất cả';
  listHost.replaceChildren();
  if(!items.length){listHost.append(el('p','Chưa có thông báo mới.','p4note'));return;}
  const visible=showAll?items:items.slice(0,10);
  for(const item of visible){
   const card=el('article',undefined,'catalog-card');
   card.setAttribute('data-ctv-noti-id',item.id);
   card.setAttribute('data-ctv-noti-type',item.type);
   card.setAttribute('data-ctv-noti-read',item.read?'true':'false');
   if(item.linkUrl)card.setAttribute('data-ctv-noti-link',item.linkUrl);
   const tag=CTV_NOTI_LABELS[item.type]||'Thông báo';
   card.append(el('p',tag+(item.createdAt?' · '+date(item.createdAt):''),'p4note'),el('strong',item.title));
   if(item.message)card.append(el('p',item.message,'p4text'));
   const bar=el('div',undefined,'p4controls');
   const openBtn=action('Xem chi tiết',()=>openDeepLink(item),!item.read);
   openBtn.setAttribute('data-ctv-noti-open',item.id);
   bar.append(openBtn);
   if(!item.read&&item.id){
    const mBtn=action('Đã đọc',()=>markRead([item.id]));
    mBtn.setAttribute('data-ctv-noti-mark-one',item.id);
    bar.append(mBtn);
   }
   card.append(bar);
   listHost.append(card);
  }
 }
 btn.onclick=()=>{
  panel.hidden=!panel.hidden;
  btn.setAttribute('aria-expanded',String(!panel.hidden));
 };
 const onSync=(ev)=>{
  const det=ev?.detail||{};
  if(det.source==='ctv_dashboard'||det.audience!=='ctv')return;
  if(Array.isArray(det.items)||Array.isArray(det.notifications)){
   items=filterCtvSafeNotifications(det.items||det.notifications);
   draw();
  }
 };
 if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
  window.addEventListener('tt-ops-notifications-sync',onSync);
  host.__ttCtvNotiCleanup=()=>window.removeEventListener('tt-ops-notifications-sync',onSync);
 }
 draw();
 wrap.append(btn,panel);
 return wrap;
}
function consentBox(r,fn){
 const d=el('details');d.append(el('summary','Thỏa thuận CSKH liên hệ khách'));
 const ok=el('input'),ref=el('input');ok.type='checkbox';ok.checked=r.customerConsent?.directContact===true;
 ref.type='text';ref.maxLength=100;ref.placeholder='Mã xác nhận thỏa thuận (VD: TT-CONSENT-01)';ref.value=r.customerConsent?.evidenceRef??'';
 const st=outLabel(),btn=asyncButton('Lưu thỏa thuận CSKH',()=>{
  const ev=ref.value.trim();
  if(ok.checked&&!/^[-_A-Za-z0-9:]{6,100}$/.test(ev))return 'Nhập mã bằng chứng thỏa thuận (6–100 ký tự chữ/số).';
  return fn(r.id,{directContact:ok.checked,evidenceRef:ok.checked?ev:''});
 },st);
 d.append(el('p','Mặc định Times Travel chăm sóc khách qua CTV. Chỉ liên hệ trực tiếp khi có thỏa thuận booking.','p4note'),
  control('Khách đồng ý Times Travel CSKH trực tiếp',ok),control('Mã thỏa thuận booking',ref),btn,st);
 return d;
}
async function callCtvDashboardSubmitTicket({action,payload={},actions={}}={}){
 const transport=typeof actions?.transport==='function'?actions.transport:globalThis.fetch;
 if(typeof transport!=='function')throw new Error('NO_TRANSPORT');
 const headers={'Content-Type':'application/json'};
 if(typeof actions?.getToken==='function'){
  const tok=await actions.getToken().catch(()=>'');
  if(tok)headers.Authorization=`Bearer ${tok}`;
 }
 const url=`${String(actions?.baseUrl||'').replace(/\/$/,'')}/api/submit-ticket`;
 const res=await transport(url,{
  method:'POST',
  headers,
  credentials:'omit',
  cache:'no-store',
  body:JSON.stringify({
   action,
   ...payload,
   ...(payload.message?{replyText:payload.message,text:payload.message}:{}),
   ...(payload.clientRequestId?{idempotencyKey:payload.clientRequestId}:{})
  })
 });
 const json=await res.json().catch(()=>null);
 if(!res.ok||!json?.ok)throw new Error(json?.message||json?.error||`HTTP_${res.status}`);
 return json;
}
function ctvRequest(r,actions){
 const a=requestCard(r,actions);
 const reqTargetId=String(r.rawRequestId||r.requestId||r.id||'').trim();
 const reqTargetCode=String(r.shortRequestCode||r.requestCode||r.code||r.id||'').trim();
 let isCustomerConfirmed=Boolean(r.isCustomerConfirmed||r.customerConfirmedAt||/khách đã chốt|customer_confirmed/i.test(String(r.status||'')));
 const isAlreadyOrder=Boolean(r.bookingConfirmed||r.orderCode||r.officialOrderCode||r.linkedOrderCode);
 const isCancelled=/hủy|cancel/i.test(String(r.status||''));
 if(isCancelled)a.append(el('p','Yêu cầu đã hủy.','quote-alert'));
 else{
  const prog=el('ol',undefined,'tt-stepper');prog.setAttribute('aria-label','Tiến độ xử lý');
  const idx=steps.indexOf(r.status);
  for(const [i,s] of steps.entries()){
   const li=el('li',s,i<idx?'done':undefined);
   if(s===r.status)li.setAttribute('aria-current','step');
   prog.append(li);
  }
  a.append(prog);
 }

 const confirmedBadge=el('div','Khách đã chốt — chờ Sales xử lý','tt-ctv-ord-confirmed-badge');
 confirmedBadge.setAttribute('data-ctv-confirmed-badge','1');
 confirmedBadge.style.cssText='display:inline-flex;align-items:center;padding:5px 11px;border-radius:999px;background:#DBEAFE;color:#1E40AF;font-size:12.5px;font-weight:700;margin:6px 0';
 confirmedBadge.hidden=!(isCustomerConfirmed&&!isAlreadyOrder&&!isCancelled);
 a.append(confirmedBadge);

 const repliesList=Array.isArray(r.publicReplies)?r.publicReplies.slice():[];
 if(r.replyText&&!repliesList.some(x=>String(x?.body||x?.text||x||'')===String(r.replyText))){
  repliesList.unshift({id:'legacy_reply',body:String(r.replyText),authorName:'Times Travel',authorRole:'staff',createdAt:''});
 }
 const repliesHost=el('div',undefined,'tt-ctv-public-replies');
 repliesHost.setAttribute('data-ctv-public-replies','1');
 repliesHost.style.cssText='display:flex;flex-direction:column;gap:6px;margin:8px 0';
 const drawReplies=()=>{
  repliesHost.replaceChildren();
  repliesHost.hidden=repliesList.length===0;
  for(const rep of repliesList){
   const txt=typeof rep==='string'?rep:String(rep?.body||rep?.text||rep?.message||'').trim();
   if(!txt)continue;
   const role=String(rep?.authorRole||rep?.senderType||rep?.senderRole||rep?.role||'').trim().toLowerCase();
   const isCust=role==='guest'||role==='ctv'||role==='customer'||role==='retail'||role==='client'||String(rep?.direction||'').trim().toLowerCase()==='inbound';
   const itemEl=el('div',undefined,isCust?'tt-req-reply is-ctv':'tt-req-reply is-staff');
   itemEl.setAttribute('data-reply-role',isCust?'ctv':'staff');
   itemEl.style.cssText=isCust
    ?'padding:8px 10px;border-radius:10px;background:#F8FAFC;border:1px solid #CBD5E1;font-size:13px'
    :'padding:8px 10px;border-radius:10px;background:#EDF6F0;border:1px solid #C5DFCE;font-size:13px';
   itemEl.append(el('div',isCust?(rep?.authorName||'Bạn'):(rep?.authorName||'Times Travel'),'p4note'),el('div',txt));
   repliesHost.append(itemEl);
  }
 };
 drawReplies();
 a.append(repliesHost);

 if(!isCancelled){
  const m34Wrap=el('div',undefined,'tt-ctv-ord-actions-m34');
  m34Wrap.setAttribute('data-ctv-request-actions',reqTargetId);
  m34Wrap.style.cssText='display:flex;flex-direction:column;gap:8px;margin-top:8px;padding-top:8px;border-top:1px dashed #DCE6E1';
  const fbLabel=outLabel();

  if(!isAlreadyOrder&&!isCustomerConfirmed){
   let confirmInFlight=false;
   const confirmBtn=el('button','Chốt đơn','action p4primary tt-ctv-confirm-btn');
   confirmBtn.type='button';
   confirmBtn.setAttribute('data-ctv-action','confirm-request');
   confirmBtn.setAttribute('data-request-id',reqTargetId);
   confirmBtn.onclick=async()=>{
    if(confirmInFlight||isCustomerConfirmed)return;
    confirmInFlight=true;
    confirmBtn.disabled=true;
    confirmBtn.textContent='Đang gửi chốt đơn...';
    fbLabel.textContent='';
    const clientRequestId=`ctvcfm_${reqTargetId.replace(/[^A-Za-z0-9_-]/g,'')}_${Date.now()}`;
    const payload={requestId:reqTargetId,requestCode:reqTargetCode,note:'',clientRequestId};
    try{
     const res=typeof actions?.confirmRequest==='function'
      ?await actions.confirmRequest(payload)
      :await callCtvDashboardSubmitTicket({action:'ctv_confirm_request',payload,actions});
     if(res&&res.ok===false)throw new Error(res.message||res.error||'Chưa chốt được yêu cầu.');
     isCustomerConfirmed=true;
     confirmedBadge.hidden=false;
     confirmBtn.hidden=true;
     fbLabel.textContent='Đã ghi nhận chốt đơn trên hồ sơ cũ — Sales phụ trách sẽ xử lý ngay.';
    }catch(err){
     confirmBtn.disabled=false;
     confirmBtn.textContent='Chốt đơn';
     fbLabel.textContent=err?.message||'Chưa chốt được yêu cầu. Vui lòng thử lại.';
    }finally{
     confirmInFlight=false;
    }
   };
   m34Wrap.append(confirmBtn);
  }

  let replyInFlight=false;
  const replyRow=el('div',undefined,'tt-ctv-reply-composer');
  replyRow.setAttribute('data-ctv-reply-box','1');
  replyRow.style.cssText='display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap';
  const replyTa=el('textarea');
  replyTa.rows=2;
  replyTa.maxLength=2000;
  replyTa.placeholder='Nhập phản hồi cho Sales ngay trên hồ sơ này...';
  replyTa.setAttribute('data-ctv-reply-input','1');
  replyTa.setAttribute('data-request-id',reqTargetId);
  replyTa.style.cssText='flex:1 1 200px;min-height:40px;padding:7px 9px;border:1px solid #CBD5E1;border-radius:10px;font:inherit;font-size:13px';
  const sendReplyBtn=el('button','Gửi phản hồi','action soft tt-ctv-send-reply-btn');
  sendReplyBtn.type='button';
  sendReplyBtn.setAttribute('data-ctv-action','send-reply');
  sendReplyBtn.setAttribute('data-request-id',reqTargetId);
  sendReplyBtn.onclick=async()=>{
   if(replyInFlight)return;
   const msg=String(replyTa.value||'').trim();
   if(!msg){fbLabel.textContent='Vui lòng nhập nội dung phản hồi trước khi gửi.';return;}
   replyInFlight=true;
   sendReplyBtn.disabled=true;
   sendReplyBtn.textContent='Đang gửi...';
   fbLabel.textContent='';
   const clientRequestId=`ctvrep_${reqTargetId.replace(/[^A-Za-z0-9_-]/g,'')}_${Date.now()}_${Math.random().toString(36).slice(2,7)}`;
   const payload={requestId:reqTargetId,requestCode:reqTargetCode,message:msg,clientRequestId};
   try{
    const res=typeof actions?.replyRequest==='function'
     ?await actions.replyRequest(payload)
     :await callCtvDashboardSubmitTicket({action:'ctv_reply_request',payload,actions});
    if(res&&res.ok===false)throw new Error(res.message||res.error||'Chưa gửi được phản hồi.');
    repliesList.push({id:clientRequestId,body:msg,text:msg,authorName:'CTV',authorRole:'ctv',senderType:'ctv',createdAt:String(res?.createdAt||new Date().toISOString())});
    replyTa.value='';
    drawReplies();
    fbLabel.textContent='Đã gửi phản hồi tới Sales phụ trách.';
   }catch(err){
    fbLabel.textContent=err?.message||'Chưa gửi được phản hồi. Vui lòng thử lại.';
   }finally{
    replyInFlight=false;
    sendReplyBtn.disabled=false;
    sendReplyBtn.textContent='Gửi phản hồi';
   }
  };
  replyRow.append(replyTa,sendReplyBtn);
  m34Wrap.append(replyRow,fbLabel);
  a.append(m34Wrap);
 }

 if(r.bookingConfirmed&&typeof actions.support==='function'){
  const st=outLabel();a.append(asyncButton('Gửi yêu cầu hỗ trợ',()=>actions.support(r.id),st),st);
 }
 if(r.bookingConfirmed&&typeof actions.setConsent==='function')a.append(consentBox(r,actions.setConsent));
 return a;
}
export function renderCtvDashboard(host,{data,actions={}}={}){
 host.replaceChildren();
 if(data?.role!=='ctv')return empty(host,'Cần tài khoản CTV hợp lệ để mở mục này.');
 const rawSummary=data.loyaltySummary||data.loyalty||data.rewards||{};
 const nowMs=Number.isFinite(Number(data.nowMs))?Number(data.nowMs):Date.now();
 const loyaltyCfg=data.loyaltyConfig||data.loyaltyDetail?.config||null;
 const tierSchedule=resolveEffectiveLoyaltyTiersClient({
  ...(loyaltyCfg||{}),
  activeTiers:data.activeTiers||data.loyaltyDetail?.activeTiers||rawSummary.activeTiers,
  tierSchedule:data.tierSchedule||data.loyaltyDetail?.tierSchedule||rawSummary.tierSchedule
 },nowMs);
 const computedTier=resolveCtvTier(
  Math.max(0,Number(rawSummary.tierPoints??rawSummary.usablePoints??rawSummary.points??0)||0),
  tierSchedule,
  {nowMs,recognizedMinTierKey:rawSummary.recognizedMinTierKey||rawSummary.tierKey||''}
 );
 const loyaltySummary={
  ...rawSummary,
  tierKey:rawSummary.tierKey||computedTier.key,
  tierLabel:rawSummary.tierLabel||computedTier.label
 };
 const topRow=el('div',undefined,'p4controls tt-ctv-dashboard-head');
 const headRight=el('div',undefined,'p4controls tt-ctv-dashboard-head-right');
 headRight.setAttribute('data-ctv-header-actions','1');
 const bellEl=renderCtvNotificationBell(host,data,actions);
 const tierPill=createCtvTierPointsPill(loyaltySummary,{
  onClick:()=>{
   if(typeof actions.openVoucherVault==='function')return actions.openVoucherVault();
   const tabBtn=[...host.querySelectorAll('[role="group"] button')].find((b)=>b.textContent.includes('Kho ưu đãi'));
   tabBtn?.click?.();
  }
 });
 headRight.append(bellEl,tierPill);
 topRow.append(el('h2','Trang Cộng tác viên'),headRight);
 host.append(topRow);
 if(data.isMobile===true){
  renderCtvMobileCompactRow(host,{
   summary:loyaltySummary,
   staffCount:data.staffCount??23,
   onOpenContacts:actions.openContacts,
   onOpenRewards:actions.openVoucherVault
  });
 }
 const list=Array.isArray(data.requests)?data.requests:[],grants=Array.isArray(data.vouchers)?data.vouchers:[];
 const bookingsList=Array.isArray(data.bookings)?data.bookings:(Array.isArray(data.orders)?data.orders:[]);
 const unifiedList=mergeCtvUnifiedOrdersAndRequests({
  bookings:bookingsList,
  remoteRequests:list,
  currentUser:data.user||null
 });
 const activeVouchers=grants.filter((v)=>{
  const st=resolveVoucherDisplayState(v,nowMs).statusKey;
  return st==='AVAILABLE'||st==='HELD';
 }).length;
 tabs(host,[
  ['Đơn của tôi',p=>{
   let activeFilter='all';
   let searchQuery='';
   const toolbar=el('div',undefined,'tt-ctv-orders-toolbar');
   const pills=el('div',undefined,'tt-ctv-orders-filter-pills');
   pills.setAttribute('data-ctv-orders-filters','1');
   const searchInput=el('input');
   searchInput.type='search';
   searchInput.className='tt-ctv-orders-search-input';
   searchInput.placeholder=CTV_ORDERS_SEARCH_PLACEHOLDER;
   searchInput.setAttribute('data-ctv-orders-search','1');
   const listBox=el('div',undefined,'tt-ctv-orders-list');
   const drawUnified=()=>{
    listBox.replaceChildren();
    const filtered=filterCtvUnifiedOrders(unifiedList,{tab:activeFilter,query:searchQuery});
    if(!filtered.length){
     empty(listBox,unifiedList.length?'Không tìm thấy đơn hàng hoặc yêu cầu phù hợp.':'Chưa có yêu cầu trong tài khoản này.');
     return;
    }
    fillList(listBox,filtered,item=>{
     const rawMatch=list.find(r=>r&&(r.id===item.id||r.requestCode===item.shortRequestCode||r.orderCode===item.officialOrderCode))||null;
     const card=ctvRequest({
      ...(rawMatch||{}),
      id:item.primaryCode,
      rawRequestId:item.rawRequestId||rawMatch?.requestId||rawMatch?.id||item.id,
      code:item.primaryCode,
      shortRequestCode:item.shortRequestCode||'',
      requestCode:item.referenceRequestCode||item.shortRequestCode||'',
      orderCode:item.officialOrderCode||'',
      officialOrderCode:item.officialOrderCode||'',
      hotelName:item.title,
      status:item.statusLabel,
      isCustomerConfirmed:item.isCustomerConfirmed,
      customerConfirmedAt:item.customerConfirmedAt,
      publicReplies:item.publicReplies,
      replyText:item.replyText,
      summary:item.summary,
      createdAt:item.createdAt
     },actions);
     if(item.referenceRequestCode&&item.officialOrderCode){
      card.append(el('p',`Đơn ${item.officialOrderCode} (từ yêu cầu ${item.referenceRequestCode})`,'p4note'));
     }
     return card;
    },'Chưa có yêu cầu trong tài khoản này.');
   };
   const pillBtns=[];
   for(const [fid,flbl] of [['all','Tất cả'],['request','Yêu cầu'],['created','Đã tạo đơn'],['cancelled','Đã hủy']]){
    const b=el('button',flbl,'tt-ctv-ord-filter-pill'+(fid==='all'?' is-active':''));
    b.type='button';
    b.setAttribute('data-ctv-orders-filter',fid);
    b.onclick=()=>{
     activeFilter=fid;
     for(const pb of pillBtns)pb.classList.toggle('is-active',pb.getAttribute('data-ctv-orders-filter')===activeFilter);
     drawUnified();
    };
    pillBtns.push(b);
    pills.append(b);
   }
   searchInput.oninput=()=>{searchQuery=searchInput.value;drawUnified();};
   toolbar.append(pills,searchInput);
   p.append(toolbar,listBox);
   drawUnified();
  },unifiedList.length],
  ['Gửi yêu cầu',p=>{p.append(el('p','Chọn khách sạn, kỳ ở và hạng phòng trước khi gửi. Xem giá bằng mã vẫn không cần đăng ký. Yêu cầu sẽ tự động chuyển về đúng Sales phụ trách.'),action('Chọn khách sạn để gửi yêu cầu',actions.openPrices,true));}],
  ['Kho ưu đãi',p=>{
   renderCtvVoucherVaultPanel(p,{
    loyaltySummary,
    loyaltyConfig:loyaltyCfg,
    activeTiers:tierSchedule.activeTiers,
    tierSchedule,
    voucherPrograms:data.voucherPrograms||DEFAULT_CTV_VOUCHER_PROGRAMS,
    vouchers:grants,
    nowMs,
    onRedeemVoucher:actions.redeemVoucher,
    onClaimWelcome:actions.claimWelcomeVoucher,
    onCopyCode:actions.copyCode,
    onOpenLoyaltyRules:actions.openLoyaltyRules,
    showPointCounters:true
   });
  },activeVouchers],
  ['Tra cứu giá & quỹ',p=>{p.append(el('p','Tra cứu theo phạm vi được Times cấp; không xác nhận còn phòng nếu chưa có nguồn quỹ.'),action('Mở tra cứu giá',actions.openPrices,true));}],
  ['Liên hệ Sales',p=>{
   const s=data.assignedSales;
   if(s){
    const box=el('article',undefined,'catalog-card');
    box.append(el('h3',s.name),el('p','Sales phụ trách hồ sơ CTV của chị. Mọi yêu cầu mới sẽ tự chuyển trực tiếp cho nhân sự này.','p4note'));
    if(/^\+?[0-9][0-9 .-]{7,20}$/.test(s.phone||'')){const a=el('a','Gọi '+s.phone,'action p4primary');a.href='tel:'+s.phone.replace(/[^+0-9]/g,'');box.append(a);}
    p.append(box);
   } else empty(p,'Chưa có thông tin liên hệ công khai của Sales được phân công.');
   const bookings=list.filter(r=>r.bookingConfirmed);
   if(bookings.length&&actions.support){
    p.append(el('h3','Booking đã xác nhận · Yêu cầu hỗ trợ / CSKH'));
    fillList(p,bookings,r=>ctvRequest(r,actions),'Chưa có booking cần hỗ trợ.');
   }
  }]
 ]);
}
