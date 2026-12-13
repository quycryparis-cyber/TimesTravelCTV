import {makeDutyEditor} from './DutyEditor.js';
import {el,action,tabs,control,select,date,empty,fillList,requestCard,asyncButton,outLabel,count,pct} from './DashboardCommon.js';
import {renderSalesDashboard} from './SalesDashboard.js';
const who=['admin','team_lead'];
const milestones=['Khi nhận','Nhắc Sales lần 1','Nhắc Sales lần 2','Báo Trưởng nhóm','Báo Quản lý / Founder'];
const labels=['CN','Thứ hai','Thứ ba','Thứ tư','Thứ năm','Thứ sáu','Thứ bảy'];
const dateField=()=>{const x=el('input');x.type='date';return x;};
function filters(host,data,actions){
 if(!actions.refresh)return;
 const opt=select([['today','Hôm nay'],['week','Tuần này'],['month','Tháng này'],['custom','Tùy chọn']]);
 opt.value=data.range?.type??'today';
 const from=dateField(),to=dateField();from.value=data.range?.from??'';to.value=data.range?.to??'';
 const a=control('Từ ngày',from),b=control('Đến ngày',to);
 const update=()=>{a.hidden=opt.value!=='custom';b.hidden=a.hidden;};opt.onchange=update;update();
 const st=outLabel(), run=asyncButton('Áp dụng khoảng thời gian',()=>{
  if(opt.value==='custom'&&(!from.value||!to.value||from.value>to.value))return 'Chọn đúng ngày bắt đầu và kết thúc.';
  return actions.refresh({range:opt.value,...(opt.value==='custom'?{from:from.value,to:to.value}:{})});
 },st);
 const p=el('div',undefined,'p4controls');p.append(control('Khoảng thời gian',opt),a,b,run);host.append(p,st);
}
function stat(label,value,tone){
 const a=el('article',undefined,'catalog-card tt-kpi-card'+(tone?' '+tone:''));
 a.append(el('h3',label),el('p',value,'p4total'));return a;
}
function bars(host,label,rows){
 if(!Array.isArray(rows)||!rows.length)return;
 host.append(el('h3',label));
 const table=el('table',undefined,'p4table');
 const tr=el('tr');
 for(const name of ['Nhóm','Đơn nhận','Booking','Tỷ lệ chốt','Phản hồi TB','Quá hạn']){const th=el('th',name);th.scope='col';tr.append(th);}
 const head=el('thead');head.append(tr);table.append(head);
 const body=el('tbody');
 const max=Math.max(1,...rows.map(r=>r.requests||0));
 for(const r of rows){
  const row=el('tr'),name=el('th',r.label||'Chưa xác minh');name.scope='row';row.append(name);
  const volumes=el('td',count(r.requests));
  if(Number.isInteger(r.requests)&&r.requests>=0){const bar=el('progress');bar.max=max;bar.value=r.requests;bar.setAttribute('aria-label','Số đơn: '+r.requests);volumes.append(el('br'),bar);}
  row.append(volumes,el('td',count(r.bookings)),el('td',pct(r.conversion)),el('td',Number.isFinite(r.responseAverageMinutes)?r.responseAverageMinutes+' phút':'Chưa đủ dữ liệu'),el('td',count(r.overdue)));body.append(row);
 }
 table.append(body);const wrapper=el('div',undefined,'p4scroll');wrapper.tabIndex=0;wrapper.append(table);host.append(wrapper);
}
function reminders(host,data,actions){
 const current=data.settings;
 if(!current){empty(host,'Chưa đọc được thiết lập nhắc việc.');return;}
 const name=current.source==='saved'?'Cấu hình đã lưu':current.source==='invalid'?'Lịch cũ không hợp lệ; đang tắt nhắc':'Giá trị mặc định tham khảo, chưa lưu';
 const found=el('section',undefined,'p4block');host.append(found);
 found.append(el('h3','Mốc nhắc và lịch trực'),el('p',name,'p4note'),
  el('p','Nguyên tắc: Founder chỉ nhận cảnh báo bất thường hoặc quá hạn mốc cuối (60 phút), không nhận thông báo của toàn bộ đơn hàng.','tt-founder-note'));
 const enabled=el('input');enabled.type='checkbox';enabled.checked=current.enabled===true;const timing=[];
 for(const [i,desc] of milestones.entries()){
  const field=el('input');field.type='number';field.min='0';field.max='1440';field.step='1';field.value=current.milestones?.[i];field.readOnly=i===0;
  timing.push(field);
 }
 found.append(control('Bật nhắc việc tự động',enabled));
 const plan=el('fieldset'),legend=el('legend','Các mốc phút, theo thứ tự tăng');plan.append(legend);
 timing.forEach((t,i)=>plan.append(control(milestones[i],t)));found.append(plan);
 const dayGrid=el('fieldset');dayGrid.append(el('legend','Giờ làm việc hàng tuần'));
 const days=labels.map((label,i)=>{
  const line=el('div',undefined,'p4controls'),enabled=el('input'),from=el('input'),to=el('input');
  enabled.type='checkbox';enabled.checked=Boolean(current.weekly?.[i]?.length);
  from.type='text';to.type='text';from.inputMode='text';to.inputMode='text';from.placeholder='HH:mm';to.placeholder='HH:mm';
  from.value=current.weekly?.[i]?.[0]?.[0]??'08:00';to.value=current.weekly?.[i]?.[0]?.[1]??'21:00';
  const extra=current.weekly?.[i]?.slice(1)||[];
  line.append(control(label,enabled),control('Bắt đầu',from),control('Kết thúc',to));
  if(extra.length)line.append(el('p','Giữ các ca khác đang có: '+extra.map(x=>x.join('–')).join(', '),'p4note'));dayGrid.append(line);
  return {enabled,from,to,extra};
 });found.append(dayGrid);
 const exceptions=el('details');exceptions.append(el('summary','Ngày lễ / ngày có lịch khác / Sales trực thay'));
 const readDuty=makeDutyEditor(exceptions,current);found.append(exceptions);
 const note=outLabel(), cmd=asyncButton('Lưu lịch nhắc',actions.saveReminders?()=>{
  if(timing.some(t=>t.value===''))return 'Điền đầy đủ các mốc nhắc.';
  const minutes=timing.map(x=>Number(x.value));
  if(minutes.some((n,i)=>!Number.isInteger(n)||n>1440||i>0&&n<=minutes[i-1])||minutes[0]!==0)return 'Mốc phải tăng dần và bắt đầu từ 0.';
  const weekly={};
  for(const [i,c] of days.entries()){
   if(!c.enabled.checked)continue;
   if(!c.from.value||!c.to.value||c.from.value>=c.to.value)return 'Giờ kết thúc phải sau giờ bắt đầu.';
   weekly[i]=[[c.from.value,c.to.value],...c.extra];
  }
  let exceptions;
  try{exceptions=readDuty();}catch(e){return e.message;}
  return actions.saveReminders({enabled:enabled.checked,timezone:'Asia/Ho_Chi_Minh',milestones:minutes,weekly,...exceptions});
 }:null,note,true);
 found.append(cmd,note);
}
function adminPanel(host,data,actions){
 if(data.role!=='admin'){empty(host,'Các cài đặt hệ thống cần tài khoản Founder / Admin.');return;}
 reminders(host,data,actions);
 const p=el('section',undefined,'p4block');p.append(el('h3','Vận hành hệ thống & Phân quyền'));
 const inspect=outLabel(), ops=el('div',undefined,'p4controls');
 if(actions.checkWebDb)ops.append(asyncButton('Kiểm tra kết nối giá phiên này',actions.checkWebDb,inspect));
 if(actions.exportBackup)ops.append(asyncButton('Xem lần sao lưu gần nhất',actions.exportBackup,inspect));
 if(actions.manageAccessCodes)ops.append(action('Cấp / thu hồi mã truy cập CTV', actions.manageAccessCodes));
 if(actions.manageSales)ops.append(action('Gán Sales cho CTV',actions.manageSales));
 if(actions.manageVouchers)ops.append(action('Quản lý chiến dịch Voucher',actions.manageVouchers,true));
 p.append(ops,inspect);
 if(actions.saveSalesAvailability){
  const d=el('details');d.append(el('summary','Cập nhật Sales nghỉ và người thay thế'));
  const t=el('input'),b=el('input'),on=el('input'),until=el('input');
  t.maxLength=b.maxLength=128;on.type='checkbox';until.type='datetime-local';
  d.append(control('Mã tài khoản Sales',t),control('Đang nghỉ',on),
    control('Nghỉ đến (giờ Việt Nam, có thể để trống)',until),control('Mã Sales thay thế cùng nhóm',b));
  const output=outLabel();
  d.append(asyncButton('Lưu lịch nghỉ Sales',()=>{
   const salesUid=t.value.trim(),backupSalesUid=b.value.trim()||null;
   if(!/^[A-Za-z0-9_-]{1,128}$/.test(salesUid)||backupSalesUid&&!/^[A-Za-z0-9_-]{1,128}$/.test(backupSalesUid)||salesUid===backupSalesUid)return 'Kiểm tra mã Sales và người thay thế.';
   if(!on.checked&&until.value)return 'Bật Đang nghỉ nếu có ngày giờ kết thúc.';
   const point=until.value?new Date(until.value+'+07:00'):null;
   if(point&&!Number.isFinite(point.getTime()))return 'Kiểm tra ngày giờ kết thúc.';
   return actions.saveSalesAvailability({salesUid,backupSalesUid,onLeave:on.checked,leaveUntil:point?.toISOString()??null});
  },output,true),output,el('p','Đơn đang xử lý phải bàn giao riêng. Không chuyển ngầm toàn bộ đơn cũ.','p4note'));p.append(d);
 }
 if(actions.revokeStaff){
  const section=el('details');section.append(el('summary','Thu hồi quyền nhân sự nghỉ việc'));
  const employee=el('input'),replacement=el('input'),verify=el('input');
  employee.maxLength=128;replacement.maxLength=128;verify.type='checkbox';
  const stop=outLabel(),send=asyncButton('Xác nhận thu hồi quyền',()=>{
   const staffUid=employee.value.trim(),handoverToSalesUid=replacement.value.trim()||null;
   if(!verify.checked||!/^[a-zA-Z0-9:_-]{1,128}$/.test(staffUid)||handoverToSalesUid&&!/^[a-zA-Z0-9:_-]{1,128}$/.test(handoverToSalesUid))return 'Điền mã tài khoản và tích xác nhận trước khi thu hồi.';
   return actions.revokeStaff({staffUid,handoverToSalesUid});
  },stop);
  section.append(control('Mã tài khoản nhân sự',employee),control('Mã Sales nhận bàn giao (nếu có)',replacement),
   control('Tôi kiểm tra đúng người và đồng ý thu hồi',verify),send,stop);p.append(section);
 }
 host.append(p);
}
export function renderAdminDashboard(host,{data,actions={}}={}){
 host.replaceChildren();
 if(!who.includes(data?.role))return empty(host,'Cần tài khoản quản lý được cấp quyền.');
 host.append(el('h2',data.role==='admin'?'Trang Founder / Admin':'Trang Trưởng nhóm'));
 if(data.role==='admin')host.append(el('p','Chế độ cảnh báo Founder: chỉ nhận cảnh báo bất thường hoặc đơn quá hạn mốc cuối (60 phút), không gửi thông báo toàn bộ đơn hàng.','tt-founder-note'));
 filters(host,data,actions);
 const m=data.metrics;
 const overdueRows=(data.requests||[]).filter(r=>r.overdue);
 const tickets=data.tickets||[];
 const openTickets=tickets.filter(t=>(t.state||t.status)!=='RESOLVED');
 tabs(host,[
  ['Kết quả',p=>{
   if(!m)return empty(p,'Chưa đọc được chỉ số trong phạm vi này.');
   if(data.range)p.append(el('p',date(data.range.from)+' đến '+date(data.range.to),'p4note'));
   if(!m.requestPeriodComplete)p.append(el('p','Khoảng này vượt số hồ sơ mỗi lượt. Kết quả nhóm là mẫu đã đọc; chọn khoảng ngắn hơn để lấy tỷ lệ toàn kỳ.','quote-alert'));
   const grid=el('div',undefined,'catalog-grid');
   grid.append(stat('Yêu cầu',count(m.requests)),stat('Booking đã xác nhận / hoàn tất',count(m.bookings),'ok'),stat('Tỷ lệ chốt',pct(m.conversion),'ok'),
    stat('Phản hồi TB',Number.isFinite(m.responseAverageMinutes)?m.responseAverageMinutes+' phút':'Chưa đủ dữ liệu'),
    stat('CTV đăng ký mới',count(m.ctvNew)),stat('CTV đã gửi yêu cầu',count(m.ctvActive)),
    stat('Ưu đãi đã cấp',count(m.vouchersGranted)),stat('Ưu đãi đã đổi',count(m.vouchersRedeemed)),
    stat('Phản ánh đang mở',count(m.openSupport),m.openSupport>0?'warn':undefined),stat('Quá hạn trong hồ sơ đã đọc',count(m.overdueInRecent),m.overdueInRecent>0?'warn':undefined));p.append(grid);
   if(data.coverage?.activityIsRequestOnly)p.append(el('p','CTV hoạt động tính theo yêu cầu đã gửi. Chưa đo lượt tra cứu. Không suy doanh thu.','p4note'));
   bars(p,'Theo kênh',m.byChannel);bars(p,'Theo Sales',m.bySales);bars(p,'Theo văn phòng',m.byOffice);
  }],
  ['Điều phối đơn',p=>renderSalesDashboard(p,{data,actions}),(data.requests||[]).length],
  ['Việc quá hạn',p=>fillList(p,overdueRows,r=>requestCard(r,actions),'Chưa thấy việc quá hạn trong các hồ sơ đã kiểm.'),overdueRows.length,true],
  ['CSKH',p=>fillList(p,tickets,t=>{
   const a=el('article',undefined,'catalog-card'), stVal=t.state||t.status||'OPEN';
   a.append(el('h3',t.title||t.topic||'Phản ánh'),el('p',[stVal,t.priority].filter(Boolean).join(' · '),t.priority==='URGENT'?'quote-alert':'p4note'));
   if(t.description)a.append(el('p',t.description,'p4text'));
   if(Number.isInteger(t.rating))a.append(el('p','Đánh giá: '+t.rating));
   const bar=el('div',undefined,'p4controls');
   if(actions.openRequest&&t.requestId)bar.append(action('Mở yêu cầu',()=>actions.openRequest(t.requestId)));
   if(actions.updateTicket&&t.id&&stVal!=='RESOLVED'){
    const msg=outLabel();
    if(stVal==='OPEN')bar.append(asyncButton('Nhận xử lý',()=>actions.updateTicket(t.id,'IN_PROGRESS'),msg));
    bar.append(asyncButton('Đã giải quyết',()=>actions.updateTicket(t.id,'RESOLVED'),msg,true));
    a.append(bar,msg);
    return a;
   }
   if(bar.childNodes.length)a.append(bar);
   return a;
  },'Chưa có phản ánh trong phạm vi này.'),openTickets.length,openTickets.some(t=>t.priority==='URGENT')],
  ...(data.role==='admin'?[['Quản trị',p=>adminPanel(p,data,actions)]]:[])
 ]);
}
