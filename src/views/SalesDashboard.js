import {el,action,tabs,control,select,date,empty,fillList,requestCard,asyncButton,outLabel} from './DashboardCommon.js';
const roles=['sales','cskh','team_lead','admin'];
const SALES_BLOCKED_NOTI_TYPES=new Set(['deposit_reminder','payment_reminder']);
const SALES_NOTI_LABELS={
 ctv_booking_request:'Yêu cầu CTV',
 code_verification:'Xác nhận CODE',
 points_credited:'Cộng điểm',
 qr_confirmed:'Xác nhận QR',
 order_comment:'Bình luận Kế toán',
 edit_request_open:'Cần sửa',
 edit_request_recheck:'Chờ kiểm lại',
 edit_request_resolved:'Đã xử lý'
};
export function isSalesAllowedNotification(notif){
 if(!notif||typeof notif!=='object')return false;
 const t=String(notif.type||notif.kind||'').trim().toLowerCase();
 // HARD BLOCK: Sales NEVER receives deposit/payment deadline reminders
 if(SALES_BLOCKED_NOTI_TYPES.has(t))return false;
 if(String(notif.audience||'').trim().toLowerCase()==='ctv')return false;
 return true;
}
export function filterSalesNotifications(list){
 if(!Array.isArray(list))return [];
 return list.filter(isSalesAllowedNotification).map((n)=>({
  id:String(n.id||n.notificationId||''),
  type:String(n.type||n.kind||'order_comment').trim().toLowerCase(),
  channel:String(n.channel||'').trim().toLowerCase(),
  title:String(n.title||'Thông báo Sales'),
  message:String(n.message||n.body||n.summary||''),
  requestId:String(n.requestId||''),
  orderCode:String(n.orderCode||''),
  commentId:String(n.commentId||''),
  linkUrl:String(n.linkUrl||''),
  createdAt:String(n.createdAt||''),
  read:Boolean(n.read??n.isRead)
 }));
}
function createSalesBellSvg(){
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
function renderSalesNotificationBell(host,data,actions){
 if(typeof host.__ttSalesNotiCleanup==='function'){try{host.__ttSalesNotiCleanup();}catch(_){}}
 let items=filterSalesNotifications(data?.notifications);
 let showAll=false;
 const wrap=el('div',undefined,'tt-sales-noti-wrap');
 const btn=el('button',undefined,'action soft');
 btn.type='button';btn.setAttribute('data-sales-noti-bell','true');btn.setAttribute('aria-label','Thông báo Sales');btn.setAttribute('aria-expanded','false');
 btn.append(createSalesBellSvg(),el('span',' Thông báo'));
 const badge=el('span','0','tt-tab-badge');badge.setAttribute('data-sales-noti-badge','true');badge.hidden=true;
 btn.append(' ',badge);
 const panel=el('section',undefined,'catalog-card');
 panel.setAttribute('data-sales-noti-panel','true');panel.hidden=true;
 const head=el('div',undefined,'p4controls');
 const headTitle=el('strong','Thông báo Sales');
 const markAllBtn=action('Đánh dấu đã đọc tất cả',()=>{markRead({all:true});});
 markAllBtn.setAttribute('data-sales-noti-mark-all','true');
 head.append(headTitle,markAllBtn);
 const listHost=el('div',undefined,'tt-sales-noti-list');
 const viewAllBtn=action('Xem tất cả',()=>{showAll=!showAll;draw();});
 viewAllBtn.setAttribute('data-sales-noti-view-all','true');
 panel.append(head,listHost,viewAllBtn);
 function broadcastSync(){
  try{
   if(typeof window!=='undefined'&&typeof window.dispatchEvent==='function'&&typeof CustomEvent==='function'){
    window.dispatchEvent(new CustomEvent('tt-ops-notifications-sync',{
     detail:{items,notifications:items,unreadCount:items.filter(x=>!x.read).length,source:'sales_dashboard'}
    }));
   }
  }catch(_){}
 }
 function markRead(arg){
  const isAll=arg==='all'||(arg&&arg.all===true);
  const idSet=new Set(Array.isArray(arg)?arg:[]);
  items=items.map(n=>(isAll||idSet.has(n.id)?{...n,read:true}:n));
  draw();broadcastSync();
  if(typeof actions?.markNotificationsRead==='function'){
   try{actions.markNotificationsRead(isAll?{all:true}:Array.from(idSet));}catch(_){}
  }
 }
 function openDeepLink(item){
  if(item.id&&!item.read)markRead([item.id]);
  if(typeof actions?.openNotification==='function')return actions.openNotification(item);
  if(item.orderCode&&typeof actions?.openOrder==='function')return actions.openOrder(item.orderCode,item.commentId);
  if(item.requestId&&typeof actions?.openRequest==='function')return actions.openRequest(item.requestId);
 }
 function draw(){
  const unread=items.filter(x=>!x.read).length;
  badge.hidden=unread<=0;badge.textContent=unread>99?'99+':String(unread);
  markAllBtn.disabled=unread<=0;
  viewAllBtn.hidden=items.length===0;viewAllBtn.textContent=showAll?'Thu gọn':'Xem tất cả';
  listHost.replaceChildren();
  if(!items.length){listHost.append(el('p','Chưa có thông báo mới cho Sales.','p4note'));return;}
  const visible=showAll?items:items.slice(0,10);
  for(const item of visible){
   const card=el('article',undefined,'catalog-card');
   card.setAttribute('data-sales-noti-id',item.id);
   card.setAttribute('data-sales-noti-type',item.type);
   card.setAttribute('data-sales-noti-read',item.read?'true':'false');
   if(item.channel)card.setAttribute('data-sales-noti-channel',item.channel);
   if(item.linkUrl)card.setAttribute('data-sales-noti-link',item.linkUrl);
   const label=SALES_NOTI_LABELS[item.type]||'Thông báo';
   const metaParts=[label,item.channel?item.channel.toUpperCase():'',item.orderCode||item.requestId,item.createdAt?date(item.createdAt):''].filter(Boolean);
   card.append(el('p',metaParts.join(' · '),'p4note'),el('strong',item.title));
   if(item.message)card.append(el('p',item.message,'p4text'));
   const bar=el('div',undefined,'p4controls');
   const openBtn=action('Mở ngay',()=>openDeepLink(item),!item.read);
   openBtn.setAttribute('data-sales-noti-open',item.id);
   bar.append(openBtn);
   if(!item.read&&item.id){
    const mBtn=action('Đã đọc',()=>markRead([item.id]));
    mBtn.setAttribute('data-sales-noti-mark-one',item.id);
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
  if(det.source==='sales_dashboard'||det.audience==='ctv')return;
  if(Array.isArray(det.items)||Array.isArray(det.notifications)){
   items=filterSalesNotifications(det.items||det.notifications);
   draw();
  }
 };
 if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
  window.addEventListener('tt-ops-notifications-sync',onSync);
  host.__ttSalesNotiCleanup=()=>window.removeEventListener('tt-ops-notifications-sync',onSync);
 }
 draw();
 wrap.append(btn,panel);
 return wrap;
}
function quoteForm(id,fn){
 const b=el('details'), sm=el('summary','Gửi báo giá nhanh');b.append(sm);
 const amount=el('input'),note=el('textarea');amount.type='number';amount.min='1';amount.max='1000000000';amount.step='1';amount.required=true;
 note.maxLength=500;note.rows=2;
 const status=outLabel(),send=asyncButton('Xác nhận gửi báo giá',()=>{
  const v=Number(amount.value);
  if(!Number.isSafeInteger(v)||v<1||v>1e9)return 'Nhập tiền nguyên VND từ 1 đến 1.000.000.000.';
  return fn(id,{quotedEstimate:v,quoteNote:note.value.trim()});
 },status,true);
 b.append(control('Tổng giá gửi CTV (VNĐ)',amount),control('Ghi chú báo giá',note),send,status);return b;
}
function codeForm(id,fn){
 const form=el('details');form.append(el('summary','Cập nhật mã Tourkit'));
 const code=el('input');code.type='text';code.maxLength=48;code.autocomplete='off';
 const msg=outLabel(),submit=asyncButton('Lưu mã đã đối chiếu',()=>{
  const text=code.value.trim().toUpperCase();
  if(!/^TIMES[A-Z0-9_-]{3,44}$/.test(text))return 'Mã Tourkit không hợp lệ.';
  return fn(id,text);
 },msg);
 form.append(control('Mã booking Tourkit',code),submit,msg);return form;
}
function redeemForm(id,fn){
 const form=el('details');form.append(el('summary','Áp dụng / đổi mã ưu đãi'));
 const vid=el('input');vid.type='text';vid.maxLength=80;vid.placeholder='ID hoặc mã voucher CTV';
 const msg=outLabel(),submit=asyncButton('Áp dụng voucher vào đơn',()=>{
  const val=vid.value.trim();
  if(!/^[A-Za-z0-9_-]{4,80}$/.test(val))return 'Nhập ID hoặc mã voucher hợp lệ.';
  return fn(id,val);
 },msg);
 form.append(control('Mã / ID voucher',vid),submit,msg);return form;
}
function transferForm(id,fn){
 const form=el('details');form.append(el('summary','Bàn giao / Chuyển Sales'));
 const target=el('input'),why=el('input');target.maxLength=128;why.maxLength=160;
 const status=outLabel(),submit=asyncButton('Xác nhận bàn giao',()=>{
  const uid=target.value.trim(), reason=why.value.trim();
  if(!/^[A-Za-z0-9:_-]{1,128}$/.test(uid)||reason.length<4)return 'Điền mã tài khoản và lý do bàn giao.';
  return fn(id,{assignedSalesUid:uid,reason});
 },status);
 form.append(control('Mã tài khoản Sales nhận bàn giao',target),control('Lý do bàn giao',why),submit,status);return form;
}
function ticketCard(t,actions){
 const a=el('article',undefined,'catalog-card');
 const stVal=t.state||t.status||'OPEN';
 a.append(el('h3',t.title||t.topic||'Phản ánh'),el('p',[stVal,t.priority,date(t.createdAt)].filter(Boolean).join(' · '),t.priority==='URGENT'?'quote-alert':'p4note'));
 if(t.description)a.append(el('p',t.description,'p4text'));
 const bar=el('div',undefined,'p4controls');
 if(t.requestId&&actions.openRequest)bar.append(action('Mở hồ sơ',()=>actions.openRequest(t.requestId)));
 if(actions.updateTicket&&t.id&&stVal!=='RESOLVED'){
  const msg=outLabel();
  if(stVal==='OPEN')bar.append(asyncButton('Nhận xử lý',()=>actions.updateTicket(t.id,'IN_PROGRESS'),msg));
  bar.append(asyncButton('Đã giải quyết',()=>actions.updateTicket(t.id,'RESOLVED'),msg,true));
  a.append(bar,msg);
  return a;
 }
 if(bar.childNodes.length)a.append(bar);
 return a;
}
function staffCard(r,role,api){
 const w=requestCard(r,api);
 if(role==='sales'&&r.status==='Mới nhận'&&api.acknowledge){
  const s=outLabel();w.append(asyncButton('Tiếp nhận xử lý',()=>api.acknowledge(r.id),s,true),s);
 }
 if(role==='sales'&&['Đang xử lý','Đã báo giá'].includes(r.status)&&api.sendQuote)w.append(quoteForm(r.id,api.sendQuote));
 if(role==='sales'&&r.bookingConfirmed&&api.saveTourkit)w.append(codeForm(r.id,api.saveTourkit));
 if(['sales','admin'].includes(role)&&r.bookingConfirmed&&api.redeemVoucher)w.append(redeemForm(r.id,api.redeemVoucher));
 if(r.tourkitBookingCode)w.append(el('p','Tourkit: '+r.tourkitBookingCode+(r.tourkitSyncStatus?' · '+r.tourkitSyncStatus:'')));
 if(r.assignmentStatus==='UNASSIGNED_QUEUE')w.append(el('p','Chờ phân công','quote-alert'));
 if(['team_lead','admin'].includes(role)&&r.status!=='Hoàn tất'&&r.status!=='Hủy'&&api.assign)w.append(transferForm(r.id,api.assign));
 return w;
}
export function renderSalesDashboard(host,{data,actions={}}={}){
 host.replaceChildren();if(!roles.includes(data?.role))return empty(host,'Cần tài khoản nhân sự được cấp quyền.');
 const rows=Array.isArray(data.requests)?data.requests:[];
 const tickets=Array.isArray(data.tickets)?data.tickets:[];
 const people=Array.isArray(data.people)?data.people:[];
 const role=data.role, cards=(p,found)=>fillList(p,found,r=>staffCard(r,role,actions),'Không có hồ sơ trong mục này.');
 const topRow=el('div',undefined,'p4controls');
 topRow.append(el('h2',role==='cskh'?'Trang chăm sóc khách hàng':'Trang phụ trách Sales'),renderSalesNotificationBell(host,data,actions));
 host.append(topRow);
 const queues=rows.filter(r=>r.assignmentStatus==='UNASSIGNED_QUEUE');
 const newly=rows.filter(r=>r.status==='Mới nhận');
 const working=rows.filter(r=>r.status==='Đang xử lý');
 const quoted=rows.filter(r=>r.status==='Đã báo giá');
 const booked=rows.filter(r=>r.bookingConfirmed);
 const overdue=rows.filter(r=>r.overdue);
 const openTickets=tickets.filter(t=>(t.state||t.status)!=='RESOLVED');
 tabs(host,[
  ['Request mới',p=>{if(['admin','team_lead'].includes(role)&&queues.length)p.append(el('h3','Chờ phân công'));cards(p,newly);},newly.length],
  ['Đang xử lý',p=>cards(p,working),working.length],
  ['Đã báo giá',p=>cards(p,quoted),quoted.length],
  ['Booking thành công',p=>cards(p,booked),booked.length],
  ['Công việc quá hạn',p=>cards(p,overdue),overdue.length,true],
  ['CTV phụ trách',p=>fillList(p,people,who=>{const a=el('article',undefined,'catalog-card');a.append(el('h3',who.name||'CTV'));if(who.area)a.append(el('p',who.area,'p4note'));return a;},'Chưa có hồ sơ CTV trong phạm vi được giao.'),people.length],
  ['Lịch CSKH',p=>{
   const upcoming=rows.filter(r=>r.bookingConfirmed&&r.checkIn).sort((a,b)=>a.checkIn.localeCompare(b.checkIn));
   p.append(el('h3','Check-in và chăm sóc'),el('p','Mặc định liên hệ qua CTV; chỉ liên hệ trực tiếp khi có thỏa thuận. Tự động nhắc trước check-in và khảo sát sau lưu trú.','p4note'));
   cards(p,upcoming);
   p.append(el('h3','Phản ánh & yêu cầu hỗ trợ'));
   fillList(p,tickets,t=>ticketCard(t,actions),'Chưa có phản ánh.');
  },openTickets.length,openTickets.some(t=>t.priority==='URGENT')]
 ]);
}
