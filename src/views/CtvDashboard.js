import {el,action,tabs,control,date,empty,fillList,requestCard,asyncButton,outLabel} from './DashboardCommon.js';
const steps=['Mới nhận','Đang xử lý','Đã báo giá','Đã xác nhận','Hoàn tất'];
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
function ctvRequest(r,actions){
 const a=requestCard(r,actions);
 if(r.status==='Hủy')a.append(el('p','Yêu cầu đã hủy.','quote-alert'));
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
 if(r.bookingConfirmed&&typeof actions.support==='function'){
  const st=outLabel();a.append(asyncButton('Gửi yêu cầu hỗ trợ',()=>actions.support(r.id),st),st);
 }
 if(r.bookingConfirmed&&typeof actions.setConsent==='function')a.append(consentBox(r,actions.setConsent));
 return a;
}
function voucher(v){
 const a=el('article',undefined,'catalog-card');
 const expMs=v.expiresAt?Date.parse(v.expiresAt)-Date.now():NaN;
 const soon=Number.isFinite(expMs)&&expMs>0&&expMs<7*86400000;
 a.append(el('h3',v.title||v.name||'Ưu đãi'));
 const stText=(v.state||v.status||'Chưa rõ trạng thái')+(soon?' · Sắp hết hạn':'');
 a.append(el('p',stText,soon?'quote-alert':'p4note'));
 if(v.code){
  const row=el('div',undefined,'p4controls');
  row.append(el('span',v.code,'tt-voucher-code'));
  const st=outLabel();
  row.append(action('Sao chép mã',async()=>{
   try{await navigator.clipboard?.writeText(v.code);st.textContent='Đã sao chép mã '+v.code;}
   catch{st.textContent='Mã ưu đãi: '+v.code;}
  }));
  a.append(row,st);
 }
 if(v.expiresAt)a.append(el('p','Hạn dùng: '+date(v.expiresAt),'p4note'));
 if(v.conditions||v.terms)a.append(el('p',v.conditions||v.terms,'p4text'));
 return a;
}
export function renderCtvDashboard(host,{data,actions={}}={}){
 host.replaceChildren();
 if(data?.role!=='ctv')return empty(host,'Cần tài khoản CTV hợp lệ để mở mục này.');
 host.append(el('h2','Trang Cộng tác viên'));
 const list=Array.isArray(data.requests)?data.requests:[],grants=Array.isArray(data.vouchers)?data.vouchers:[];
 const activeVouchers=grants.filter(v=>(v.state||v.status)==='ACTIVE').length;
 tabs(host,[
  ['Đơn của tôi',p=>fillList(p,list,r=>ctvRequest(r,actions),'Chưa có yêu cầu trong tài khoản này.'),list.length],
  ['Gửi yêu cầu',p=>{p.append(el('p','Chọn khách sạn, kỳ ở và hạng phòng trước khi gửi. Xem giá bằng mã vẫn không cần đăng ký. Yêu cầu sẽ tự động chuyển về đúng Sales phụ trách.'),action('Chọn khách sạn để gửi yêu cầu',actions.openPrices,true));}],
  ['Voucher & ưu đãi',p=>fillList(p,grants,voucher,'Chưa thấy ưu đãi đã cấp trong tài khoản này.'),activeVouchers],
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
