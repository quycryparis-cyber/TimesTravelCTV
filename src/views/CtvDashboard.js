import {el,action,tabs,date,empty,fillList,requestCard,asyncButton,outLabel} from './DashboardCommon.js';
const steps=['Mới nhận','Đang xử lý','Đã báo giá','Đã xác nhận','Hoàn tất'];
function ctvRequest(r,actions){
 const a=requestCard(r,actions);
 if(r.status==='Hủy')a.append(el('p','Yêu cầu đã hủy.','quote-alert'));
 else{
  const prog=el('ol',undefined,'p4note');prog.setAttribute('aria-label','Tiến độ xử lý');
  for(const s of steps){const li=el('li',s);if(s===r.status)li.setAttribute('aria-current','step');prog.append(li);}a.append(prog);
 }
 if(r.bookingConfirmed&&typeof actions.support==='function'){
  const st=outLabel();a.append(asyncButton('Gửi yêu cầu hỗ trợ',()=>actions.support(r.id),st),st);
 }
 return a;
}
function voucher(v){
 const a=el('article',undefined,'catalog-card');
 a.append(el('h3',v.title||'Ưu đãi'),el('p',v.state||'Chưa rõ trạng thái'));
 if(v.code)a.append(el('p','Mã ưu đãi: '+v.code));
 if(v.expiresAt)a.append(el('p','Hạn dùng: '+date(v.expiresAt)));
 if(v.conditions)a.append(el('p',v.conditions,'p4text'));
 return a;
}
export function renderCtvDashboard(host,{data,actions={}}={}){
 host.replaceChildren();
 if(data?.role!=='ctv')return empty(host,'Cần tài khoản CTV hợp lệ để mở mục này.');
 host.append(el('h2','Trang Cộng tác viên'));
 const list=Array.isArray(data.requests)?data.requests:[],grants=Array.isArray(data.vouchers)?data.vouchers:[];
 tabs(host,[
  ['Đơn của tôi',p=>fillList(p,list,r=>ctvRequest(r,actions),'Chưa có yêu cầu trong tài khoản này.')],
  ['Gửi yêu cầu',p=>{p.append(el('p','Chọn khách sạn, kỳ ở và hạng phòng trước khi gửi. Xem giá bằng mã vẫn không cần đăng ký.'),action('Chọn khách sạn để gửi yêu cầu',actions.openPrices,true));}],
  ['Voucher & ưu đãi',p=>fillList(p,grants,voucher,'Chưa thấy ưu đãi đã cấp trong tài khoản này.')],
  ['Tra cứu giá & quỹ',p=>{p.append(el('p','Tra cứu theo phạm vi được Times cấp; không xác nhận còn phòng nếu chưa có nguồn quỹ.'),action('Mở tra cứu giá',actions.openPrices,true));}],
  ['Liên hệ Sales',p=>{
   const s=data.assignedSales;
   if(s){p.append(el('p',s.name));if(/^\+?[0-9][0-9 .-]{7,20}$/.test(s.phone||'')){const a=el('a','Gọi '+s.phone,'action soft');a.href='tel:'+s.phone.replace(/[^+0-9]/g,'');p.append(a);}}
   else empty(p,'Chưa có thông tin liên hệ công khai của Sales được phân công.');
   const bookings=list.filter(r=>r.bookingConfirmed);
   if(bookings.length&&actions.support)fillList(p,bookings,r=>ctvRequest(r,actions),'Chưa có booking cần hỗ trợ.');
  }]
 ]);
}
