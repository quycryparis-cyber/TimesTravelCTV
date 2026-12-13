import {el,action,tabs,control,select,date,empty,fillList,requestCard,asyncButton,outLabel} from './DashboardCommon.js';
const roles=['sales','cskh','team_lead','admin'];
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
 host.append(el('h2',role==='cskh'?'Trang chăm sóc khách hàng':'Trang phụ trách Sales'));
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
