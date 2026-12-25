import {el,action,tabs,control,select,date,empty,fillList,requestCard,asyncButton,outLabel} from './DashboardCommon.js';
const roles=['sales','cskh','team_lead','admin'];
const SALES_BLOCKED_NOTI_TYPES=new Set(['deposit_reminder','payment_reminder']);
export const SALES_POINTS_RULE_DEFS=Object.freeze([
 Object.freeze({key:'REFERRAL',points:5,label:'+5 điểm — Giới thiệu CTV hợp lệ (xác thực OTP & đã duyệt)'}),
 Object.freeze({key:'FIRST_WEB_ORDER',points:20,label:'+20 điểm — Đơn Web đầu tiên của CTV'}),
 Object.freeze({key:'NEXT_WEB_ORDER',points:5,label:'+5 điểm — Đơn Web tiếp theo của CTV'}),
 Object.freeze({key:'OUTSIDE_WEB_ORDER',points:1,label:'+1 điểm — Đơn ngoài Web gắn ID CTV'}),
 Object.freeze({key:'QR_PAID',points:1,label:'+1 điểm — QR thanh toán (dòng song song đơn gốc)'})
]);
const SALES_MILESTONE_TARGET_CTV=100;
const SALES_MILESTONE_BONUS_VND=1000000;
const SALES_PAYOUT_UNIT_POINTS=100;
const SALES_PAYOUT_UNIT_VND=100000;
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
function fmtVndDotSales(amount){
 const n=Math.max(0,Math.round(Number(amount)||0));
 return `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g,'.')}đ`;
}
function fmtIntSales(val){
 const n=Math.max(0,Math.floor(Number(val)||0));
 return String(n).replace(/\B(?=(\d{3})+(?!\d))/g,'.');
}
export function computeSalesPointsPreview(summary={}){
 const src=summary&&typeof summary==='object'?summary:{};
 const availablePoints=Math.max(0,Math.floor(Number(src.availablePoints??src.usablePoints??0)||0));
 const payoutUnits=Math.floor(availablePoints/SALES_PAYOUT_UNIT_POINTS);
 const pointsRedeemed=payoutUnits*SALES_PAYOUT_UNIT_POINTS;
 const estimatedPayoutVnd=payoutUnits*SALES_PAYOUT_UNIT_VND;
 const carryOverPoints=availablePoints-pointsRedeemed;
 const reversals=Array.isArray(src.nextPeriodReversals)?src.nextPeriodReversals:[];
 const nextPeriodReversalPoints=Math.max(
  0,
  Math.floor(Number(src.nextPeriodReversalPoints??reversals.reduce((acc,r)=>acc+Math.abs(Number(r?.pointsDelta??r?.points??0)||0),0))||0)
 );
 const verifiedCtvCount=Math.max(0,Math.floor(Number(src.verifiedCtvCount??src.validCtvCount??0)||0));
 const milestoneRemaining=Math.max(0,SALES_MILESTONE_TARGET_CTV-verifiedCtvCount);
 const milestonePercent=Math.min(100,Math.round((verifiedCtvCount/SALES_MILESTONE_TARGET_CTV)*100));
 const rawMilestoneStatus=String(src.milestoneStatus||(verifiedCtvCount>=SALES_MILESTONE_TARGET_CTV?'ELIGIBLE_PENDING_APPROVAL':'IN_PROGRESS')).toUpperCase();
 const rawBreakdown=src.breakdown&&typeof src.breakdown==='object'?src.breakdown:{};
 const rules=SALES_POINTS_RULE_DEFS.map((rule)=>{
  const entry=rawBreakdown[rule.key]||rawBreakdown[rule.key.toLowerCase()]||{};
  const countVal=Math.max(0,Math.floor(Number(typeof entry==='number'?entry:(entry.count??0))||0));
  const pointsVal=typeof entry==='object'&&entry&&entry.points!==undefined
   ?Math.max(0,Math.floor(Number(entry.points)||0))
   :countVal*rule.points;
  return {...rule,count:countVal,earnedPoints:pointsVal};
 });
 return {
  staffId:String(src.staffId||src.staffCode||''),
  periodKey:String(src.periodKey||''),
  availablePoints,
  payoutUnits,
  pointsRedeemed,
  estimatedPayoutVnd,
  carryOverPoints,
  nextPeriodReversalPoints,
  nextPeriodReversals:reversals,
  verifiedCtvCount,
  milestoneTarget:SALES_MILESTONE_TARGET_CTV,
  milestoneBonusVnd:SALES_MILESTONE_BONUS_VND,
  milestoneRemaining,
  milestonePercent,
  milestoneStatus:rawMilestoneStatus,
  rules,
  expenseGroup:'MARKETING_EXPENSE',
  deductedFromCommission:false
 };
}
function createSalesAwardSvg(){
 const ns='http://www.w3.org/2000/svg';
 const svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 20 20');svg.setAttribute('width','18');svg.setAttribute('height','18');
 svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.75');
 svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');svg.setAttribute('aria-hidden','true');
 for(const d of ['M10 12.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z','M7.5 11.8L6.5 18l3.5-2 3.5 2-1-6.2']){
  const p=document.createElementNS(ns,'path');p.setAttribute('d',d);svg.appendChild(p);
 }
 return svg;
}
function milestoneStatusLabel(status){
 if(status==='DISBURSED')return 'Đã chi thưởng nóng 1.000.000đ';
 if(status==='APPROVED_BY_MANAGER')return 'Quản lý đã duyệt — Chờ Kế toán chi 1.000.000đ';
 if(status==='ELIGIBLE_PENDING_APPROVAL'||status==='PENDING_MANAGER_APPROVAL')return 'Đã đạt mốc 100 CTV — Chờ Quản lý duyệt';
 return 'Đang tích lũy mốc 100 CTV hợp lệ';
}
export function renderSalesPointsCard(salesPointsData={}){
 const pv=computeSalesPointsPreview(salesPointsData);
 const sec=el('section',undefined,'catalog-card tt-sales-points-card');
 sec.setAttribute('data-sales-points-dashboard','1');
 sec.setAttribute('data-expense-group','MARKETING_EXPENSE');
 const head=el('div',undefined,'p4controls');
 const titleWrap=el('h3');
 titleWrap.append(createSalesAwardSvg(),el('span',' Điểm thưởng của tôi'));
 head.append(titleWrap);
 if(pv.staffId){
  const staffBadge=el('span',`Mã NV: ${pv.staffId}`,'tt-tab-badge');
  staffBadge.setAttribute('data-sales-pts-staff-id',pv.staffId);
  head.append(staffBadge);
 }
 sec.append(
  head,
  el('p','Sổ điểm Sales tách biệt hoàn toàn với Điểm CTV và Hoa hồng Sales. Chi phí quy đổi hạch toán vào Chi phí Marketing (không trừ hoa hồng Sales).','p4note')
 );
 const kpiGrid=el('div',undefined,'p4grid tt-sales-pts-kpis');
 const makeKpi=(label,value,attr)=>{
  const box=el('div',undefined,'catalog-card');
  box.setAttribute(attr,'1');
  box.append(el('div',label,'p4note'),el('strong',value,'p4total'));
  return box;
 };
 kpiGrid.append(
  makeKpi('Điểm khả dụng',`${fmtIntSales(pv.availablePoints)} điểm`,'data-sales-pts-available'),
  makeKpi('Quy đổi dự kiến (bội số 100.000đ)',fmtVndDotSales(pv.estimatedPayoutVnd),'data-sales-pts-payout-preview'),
  makeKpi('Điểm dư chuyển kỳ sau',`${fmtIntSales(pv.carryOverPoints)} điểm`,'data-sales-pts-carryover')
 );
 if(pv.nextPeriodReversalPoints>0||pv.nextPeriodReversals.length>0){
  const revBox=el('div',undefined,'catalog-card quote-alert');
  revBox.setAttribute('data-sales-pts-reversal','1');
  revBox.append(
   el('div','Bút toán đảo kỳ sau','p4note'),
   el('strong',`-${fmtIntSales(pv.nextPeriodReversalPoints)} điểm`),
   el('p','Hoàn/hủy sau chốt kỳ sinh bút toán đảo sang kỳ sau — không sửa kỳ đã khóa.','p4note')
  );
  kpiGrid.append(revBox);
 }
 sec.append(kpiGrid);
 const rulesWrap=el('div',undefined,'tt-sales-pts-rules');
 rulesWrap.setAttribute('data-sales-pts-rules','1');
 rulesWrap.append(
  el('h4','Chi tiết cộng điểm theo quy tắc'),
  el('p','Đơn thu đủ 100% sau trừ voucher (ví dụ 5.000.000đ − 200.000đ = 4.800.000đ) đủ điều kiện cộng điểm ngay.','p4note')
 );
 const tbl=el('table',undefined,'p4table');
 const th=el('thead'),hr=el('tr');
 for(const col of ['Quy tắc tính điểm Sales','Số lượt','Điểm đã ghi nhận'])hr.append(el('th',col));
 th.append(hr);tbl.append(th);
 const tb=el('tbody');
 for(const r of pv.rules){
  const tr=el('tr');
  tr.setAttribute('data-sales-rule',r.key);
  tr.append(
   el('td',r.label),
   el('td',`${fmtIntSales(r.count)} lượt`),
   el('td',`+${fmtIntSales(r.earnedPoints)} điểm`)
  );
  tb.append(tr);
 }
 tbl.append(tb);
 rulesWrap.append(tbl);
 sec.append(rulesWrap);
 const msWrap=el('div',undefined,'catalog-card tt-sales-pts-milestone');
 msWrap.setAttribute('data-sales-pts-milestone','1');
 msWrap.append(
  el('h4','Mốc 100 CTV hợp lệ (Thưởng nóng 1.000.000đ — Quản lý duyệt)'),
  el('p',`${fmtIntSales(pv.verifiedCtvCount)} / ${pv.milestoneTarget} CTV hợp lệ (${pv.milestonePercent}%) · ${pv.milestoneRemaining>0?`Còn ${fmtIntSales(pv.milestoneRemaining)} CTV hợp lệ nữa`:'Đã chạm mốc 100 CTV hợp lệ'}`,'p4text')
 );
 const progBar=el('div',undefined,'tt-sales-pts-progress');
 progBar.setAttribute('role','progressbar');
 progBar.setAttribute('aria-label','Tiến độ mốc 100 CTV hợp lệ');
 progBar.setAttribute('aria-valuemin','0');
 progBar.setAttribute('aria-valuemax',String(pv.milestoneTarget));
 progBar.setAttribute('aria-valuenow',String(Math.min(pv.milestoneTarget,pv.verifiedCtvCount)));
 const fill=el('div',`${pv.milestonePercent}%`,'tt-sales-pts-progress-fill');
 fill.style.width=`${pv.milestonePercent}%`;
 progBar.append(fill);
 msWrap.append(progBar,el('p',`Trạng thái mốc thưởng: ${milestoneStatusLabel(pv.milestoneStatus)}`,'p4note'));
 sec.append(msWrap);
 return sec;
}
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
 const panel=el('section',undefined,'catalog-card tt-noti-popover-shell');
 panel.setAttribute('data-sales-noti-panel','true');panel.hidden=true;
 const head=el('div',undefined,'p4controls tt-noti-popover-head');
 const headTitle=el('strong','Thông báo Sales');
 const markAllBtn=action('Đọc tất cả',()=>{markRead({all:true});});
 markAllBtn.setAttribute('data-sales-noti-mark-all','true');
 head.append(headTitle,markAllBtn);
 const listHost=el('div',undefined,'tt-sales-noti-list tt-noti-popover-list');
 const statusNote=el('p','','p4note tt-noti-clear-status');
 statusNote.hidden=true;
 const footer=el('div',undefined,'p4controls tt-noti-popover-footer');
 footer.setAttribute('data-noti-fixed-footer','true');
 const viewAllBtn=action('Xem tất cả',()=>{showAll=!showAll;draw();});
 viewAllBtn.setAttribute('data-sales-noti-view-all','true');
 const clearAllBtn=el('button','Xóa tất cả','action soft tt-noti-clear-all-btn');
 clearAllBtn.type='button';
 clearAllBtn.setAttribute('data-action','clear-all-notifications');
 clearAllBtn.setAttribute('data-sales-noti-clear-all','true');
 footer.append(viewAllBtn,clearAllBtn);
 panel.append(head,listHost,statusNote,footer);
 function broadcastSync(){
  try{
   if(typeof window!=='undefined'&&typeof window.dispatchEvent==='function'&&typeof CustomEvent==='function'){
    window.dispatchEvent(new CustomEvent('tt-ops-notifications-sync',{
     detail:{items,notifications:items,unreadCount:items.filter(x=>!x.read).length,source:'sales_dashboard'}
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
    const res=await actions.clearAllNotifications({action:'clear_all_notifications'});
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
     body:JSON.stringify({action:'clear_all_notifications'})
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
  clearAllBtn.disabled=items.length===0;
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
export function extractUnifiedActionableCount(src={}){
 if(!src||typeof src!=='object')return 0;
 const direct=src.counts?.actionableCount??src.unifiedCtvRequests?.counts?.actionableCount??src.ctvRequestsCounts?.actionableCount;
 if(direct!==undefined&&direct!==null&&Number.isFinite(Number(direct))){
  return Math.max(0,Math.floor(Number(direct)));
 }
 const list=Array.isArray(src.unifiedCtvRequests?.items)?src.unifiedCtvRequests.items:(Array.isArray(src.requests)?src.requests:[]);
 return list.filter(r=>{
  if(!r||typeof r!=='object')return false;
  if(typeof r.isActionable==='boolean')return r.isActionable;
  const st=String(r.status||'').trim().toLowerCase();
  return !['hoàn tất','hoàn thành','đã hủy','hủy','resolved','closed','done'].includes(st)&&!r.linkedOrderCode&&!r.linkedOpsOrderCode;
 }).length;
}
export function renderSalesDashboard(host,{data,actions={}}={}){
 if(typeof host.__ttSalesCtvReqCleanup==='function'){try{host.__ttSalesCtvReqCleanup();}catch(_){}}
 host.replaceChildren();if(!roles.includes(data?.role))return empty(host,'Cần tài khoản nhân sự được cấp quyền.');
 const rows=Array.isArray(data.requests)?data.requests:[];
 const tickets=Array.isArray(data.tickets)?data.tickets:[];
 const people=Array.isArray(data.people)?data.people:[];
 const role=data.role, cards=(p,found)=>fillList(p,found,r=>staffCard(r,role,actions),'Không có hồ sơ trong mục này.');
 let unifiedItems=Array.isArray(data.unifiedCtvRequests?.items)?data.unifiedCtvRequests.items:[];
 let unifiedCount=extractUnifiedActionableCount(data);
 const topRow=el('div',undefined,'p4controls');
 const reqEntryBtn=el('button',undefined,'action soft tt-sales-ctv-req-entry');
 reqEntryBtn.type='button';
 reqEntryBtn.setAttribute('data-sales-open-unified-requests','1');
 reqEntryBtn.append(el('span','Yêu cầu CTV'));
 const reqEntryBadge=el('span',String(unifiedCount),'tt-tab-badge tt-sales-ctv-req-badge');
 reqEntryBadge.setAttribute('data-sales-ctv-req-badge','1');
 reqEntryBadge.hidden=unifiedCount<=0;
 reqEntryBtn.append(' ',reqEntryBadge);
 const unifiedQueuePanel=el('section',undefined,'catalog-card tt-sales-unified-queue');
 unifiedQueuePanel.setAttribute('data-sales-unified-queue','1');
 unifiedQueuePanel.hidden=true;
 const updateUnifiedBadge=(cnt)=>{
  unifiedCount=Math.max(0,Math.floor(Number(cnt)||0));
  reqEntryBadge.textContent=unifiedCount>99?'99+':String(unifiedCount);
  reqEntryBadge.hidden=unifiedCount<=0;
 };
 const drawUnifiedQueue=()=>{
  unifiedQueuePanel.replaceChildren();
  const qHead=el('div',undefined,'p4controls');
  qHead.append(el('h3',`Hàng chờ Yêu cầu CTV cần xử lý (${unifiedCount})`),action('Đóng',()=>{unifiedQueuePanel.hidden=true;}));
  unifiedQueuePanel.append(qHead);
  if(!unifiedItems.length){
   unifiedQueuePanel.append(el('p','Hiện không có yêu cầu CTV cần xử lý trong hàng chờ hợp nhất.','p4note'));
   return;
  }
  for(const it of unifiedItems){
   const itemCard=el('article',undefined,'catalog-card');
   const codeTxt=String(it.requestCode||it.orderCode||it.requestId||'');
   itemCard.setAttribute('data-unified-req-id',String(it.requestId||codeTxt));
   itemCard.append(
    el('strong',`${codeTxt} · ${it.hotelName||it.title||'Yêu cầu CTV'}`),
    el('p',[it.status||'Mới nhận',it.ctvName?`CTV: ${it.ctvName}`:'',it.ctvPhone||''].filter(Boolean).join(' · '),'p4note')
   );
   if(it.summary)itemCard.append(el('p',it.summary,'p4text'));
   unifiedQueuePanel.append(itemCard);
  }
 };
 const listFn=typeof actions?.listUnifiedCtvRequests==='function'
  ?actions.listUnifiedCtvRequests
  :(typeof actions?.opsClient?.listUnifiedCtvRequests==='function'?((f)=>actions.opsClient.listUnifiedCtvRequests(f)):null);
 const syncUnifiedFromSource=async()=>{
  if(!listFn)return;
  try{
   const res=await listFn({statusFilter:'actionable'});
   if(res&&typeof res==='object'){
    unifiedItems=Array.isArray(res.items)?res.items:(Array.isArray(res.requests)?res.requests:[]);
    const nextCnt=extractUnifiedActionableCount(res);
    updateUnifiedBadge(nextCnt);
    if(!unifiedQueuePanel.hidden)drawUnifiedQueue();
    if(typeof window!=='undefined'&&typeof window.dispatchEvent==='function'&&typeof CustomEvent==='function'){
     window.dispatchEvent(new CustomEvent('tt-ctv-requests-count-sync',{
      detail:{counts:{...(res.counts||{}),actionableCount:nextCnt},source:'sales_dashboard'}
     }));
    }
   }
  }catch(_){}
 };
 reqEntryBtn.onclick=async()=>{
  if(typeof actions?.openUnifiedCtvRequests==='function'){
   return actions.openUnifiedCtvRequests({statusFilter:'actionable',counts:{actionableCount:unifiedCount}});
  }
  unifiedQueuePanel.hidden=!unifiedQueuePanel.hidden;
  if(!unifiedQueuePanel.hidden){
   drawUnifiedQueue();
   if(listFn)await syncUnifiedFromSource();
  }
 };
 const onCountSync=(ev)=>{
  const det=ev?.detail||{};
  if(det.source==='sales_dashboard')return;
  const nextCnt=det.counts?.actionableCount;
  if(nextCnt!==undefined&&nextCnt!==null)updateUnifiedBadge(nextCnt);
 };
 if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
  window.addEventListener('tt-ctv-requests-count-sync',onCountSync);
  host.__ttSalesCtvReqCleanup=()=>window.removeEventListener('tt-ctv-requests-count-sync',onCountSync);
 }
 if(listFn&&!data.unifiedCtvRequests)syncUnifiedFromSource();
 topRow.append(el('h2',role==='cskh'?'Trang chăm sóc khách hàng':'Trang phụ trách Sales'),reqEntryBtn,renderSalesNotificationBell(host,data,actions));
 host.append(topRow,unifiedQueuePanel);
 if(role!=='cskh'||data.salesPoints||data.salesPointsSummary){
  host.append(renderSalesPointsCard(data.salesPoints||data.salesPointsSummary||{}));
 }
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
