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
function staffCard(r,role,api){
 const w=requestCard(r,api);
 if(role==='sales'&&r.status==='Mới nhận'&&api.acknowledge){
  const s=outLabel();w.append(asyncButton('Tiếp nhận xử lý',()=>api.acknowledge(r.id),s,true),s);
 }
 if(role==='sales'&&['Đang xử lý','Đã báo giá'].includes(r.status)&&api.sendQuote)w.append(quoteForm(r.id,api.sendQuote));
 if(role==='sales'&&r.bookingConfirmed&&api.saveTourkit)w.append(codeForm(r.id,api.saveTourkit));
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
 tabs(host,[
  ['Request mới',p=>{if(['admin','team_lead'].includes(role)&&queues.length)p.append(el('h3','Chờ phân công'));cards(p,rows.filter(r=>r.status==='Mới nhận'));}],
  ['Đang xử lý',p=>cards(p,rows.filter(r=>r.status==='Đang xử lý'))],
  ['Đã báo giá',p=>cards(p,rows.filter(r=>r.status==='Đã báo giá'))],
  ['Booking thành công',p=>cards(p,rows.filter(r=>r.bookingConfirmed))],
  ['Công việc quá hạn',p=>cards(p,rows.filter(r=>r.overdue))],
  ['CTV phụ trách',p=>fillList(p,people,who=>{const a=el('article',undefined,'catalog-card');a.append(el('h3',who.name||'CTV'));if(who.area)a.append(el('p',who.area));return a;},'Chưa có hồ sơ CTV trong phạm vi được giao.')],
  ['Lịch CSKH',p=>{
   const upcoming=rows.filter(r=>r.bookingConfirmed&&r.checkIn).sort((a,b)=>a.checkIn.localeCompare(b.checkIn));
   p.append(el('h3','Check-in và chăm sóc'),el('p','Mặc định liên hệ qua CTV; chỉ liên hệ trực tiếp khi có thỏa thuận.','p4note'));
   cards(p,upcoming);
   if(tickets.length){p.append(el('h3','Phản ánh'));fillList(p,tickets,t=>{const a=el('article',undefined,'catalog-card');a.append(el('h3',t.title||'Phản ánh'),el('p',[t.status,t.priority,date(t.createdAt)].filter(Boolean).join(' · ')));if(t.requestId&&actions.openRequest)a.append(action('Mở hồ sơ',()=>actions.openRequest(t.requestId)));return a;},'Chưa có phản ánh.');}
  }]
 ]);
}
