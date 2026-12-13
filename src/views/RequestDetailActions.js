import {el,control,asyncButton,outLabel} from './DashboardCommon.js';
const uid=/^[a-zA-Z0-9_-]{1,128}$/;
const numeric=(v,min,max)=>/^\d+$/.test(v)&&+v>=min&&+v<=max;
const input=(type,value='')=>{const x=el('input');x.type=type;x.value=value??'';return x;};
function mutation(host,title,label,fn){
 const d=el('details'),status=outLabel();d.append(el('summary',title));
 const submit=invoke=>d.append(asyncButton(label,invoke,status,true),status);
 host.append(d);fn(d,submit);
}
export function renderRequestDetailActions(host,row,{role,edit,cancel,confirm,complete}={}){
 if(!row||!uid.test(row.requestId??row.id??''))return;
 if(role==='ctv'&&['Mới nhận','Đang xử lý'].includes(row.status)&&typeof edit==='function'){
  mutation(host,'Sửa yêu cầu','Lưu thay đổi',(d,submit)=>{
   const ci=input('date',row.checkIn),co=input('date',row.checkOut),rooms=input('number',row.roomCount),adults=input('number',row.adults);
   const ages=input('text',(row.childrenAges??[]).join(', ')),notes=el('textarea');
   for(const [x,min,max] of [[rooms,1,30],[adults,1,100]]){x.min=min;x.max=max;x.step=1;}
   ages.maxLength=160;notes.maxLength=1200;notes.value=row.notes??'';
   d.append(control('Ngày nhận phòng',ci),control('Ngày trả phòng',co),control('Số phòng',rooms),
    control('Số người lớn',adults),control('Tuổi trẻ em, cách nhau dấu phẩy',ages),control('Ghi chú',notes));
   submit(()=>{
    const kids=ages.value.trim()?ages.value.split(',').map(x=>x.trim()):[];
    if(!ci.value||!co.value||ci.value>=co.value||!numeric(rooms.value,1,30)||!numeric(adults.value,+rooms.value,100)||
      kids.length>40||kids.some(x=>!numeric(x,0,17)))return 'Kiểm tra ngày ở, số phòng, số khách và tuổi trẻ em.';
    return edit({checkIn:ci.value,checkOut:co.value,roomCount:+rooms.value,adults:+adults.value,childrenAges:kids.map(Number),notes:notes.value.trim()});
   });
  });
 }
 if(role==='ctv'&&['Mới nhận','Đang xử lý','Đã báo giá'].includes(row.status)&&typeof cancel==='function'){
  mutation(host,'Hủy yêu cầu','Xác nhận hủy',(d,submit)=>{
   const box=input('checkbox');d.append(control('Tôi đồng ý hủy yêu cầu này',box));
   submit(()=>box.checked?cancel():'Tích xác nhận trước khi hủy.');
  });
 }
 if(role==='ctv'&&row.status==='Đã xác nhận')host.append(el('p','Booking đã xác nhận. Liên hệ Sales để đổi hoặc hủy.','p4note'));
 if(role==='sales'&&row.status==='Đã báo giá'&&typeof confirm==='function'){
  mutation(host,'Xác nhận booking','Lưu xác nhận booking',(d,submit)=>{
   const code=input('text',row.tourkitBookingCode),box=input('checkbox');code.maxLength=48;
   d.append(control('Mã Tourkit',code),control('Đã có xác nhận hợp lệ từ nhà cung cấp',box));
   submit(()=>{
    const value=code.value.trim().toUpperCase();
    if(!box.checked||!/^TIMES[A-Z0-9_-]{3,44}$/.test(value))return 'Cần mã Tourkit và xác nhận của nhà cung cấp.';
    return confirm({tourkitBookingCode:value,confirmedBySupplier:true});
   });
  });
 }
 if(role==='sales'&&row.status==='Đã xác nhận'&&typeof complete==='function'){
  mutation(host,'Đánh dấu hoàn tất','Lưu hoàn tất',(d,submit)=>{
   const box=input('checkbox');d.append(control('Dịch vụ đã hoàn tất và mình đã kiểm tra',box),
    el('p','Thưởng chỉ cấp khi Tourkit đã xác minh và đơn đủ điều kiện.','p4note'));
   submit(()=>box.checked?complete():'Tích xác nhận hoàn tất trước khi lưu.');
  });
 }
}
