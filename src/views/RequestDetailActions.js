import {el,control,asyncButton,outLabel} from './DashboardCommon.js';
const uid=/^[a-zA-Z0-9_-]{1,128}$/;
const numeric=(v,min,max)=>/^\d+$/.test(v)&&+v>=min&&+v<=max;
const input=(type,value='')=>{const x=el('input');x.type=type;x.value=value??'';return x;};

const ENTRY_POINT_LABELS=Object.freeze({
 hotel:'Khách sạn & Resort',
 combo:'Combo du lịch',
 allotment:'Quỹ phòng / Quỹ Ôm',
 commit_voucher:'Commit / Voucher',
 landtour:'Landtour',
 ticket:'Vé vui chơi',
 flight:'Vé máy bay',
 ctv_corner:'Góc CTV'
});

const CHANNEL_LABELS=Object.freeze({
 web:'Web',
 email:'Email',
 zalo:'Zalo'
});

const CANONICAL_ORIGIN='https://ctv.timestravel.vn';

export function buildRequestDeepLink(row,role='ctv'){
 const reqId=String(row?.requestId??row?.id??row?.orderId??'').trim();
 if(!reqId||!uid.test(reqId))return '';
 const isInternal=role==='sales'||role==='admin'||role==='manager'||role==='super_admin';
 if(isInternal){
  return `${CANONICAL_ORIGIN}/KLV?tab=ctv_requests&requestId=${encodeURIComponent(reqId)}`;
 }
 return `${CANONICAL_ORIGIN}/?view=request&id=${encodeURIComponent(reqId)}`;
}

function renderRequestMetaSummary(host,row,role){
 const reqId=String(row?.requestId??row?.id??row?.orderId??'').trim();
 const entryKey=String(row?.entryPoint||'').trim().toLowerCase();
 const entryLabel=ENTRY_POINT_LABELS[entryKey]||'';
 const channelsRaw=Array.isArray(row?.channelsUsed)&&row.channelsUsed.length
  ? row.channelsUsed
  : (row?.channel?[row.channel]:[]);
 const channelLabels=[...new Set(channelsRaw.map(c=>CHANNEL_LABELS[String(c||'').trim().toLowerCase()]).filter(Boolean))];
 const quoteCode=String(row?.quoteCode||'').trim().toUpperCase();
 const deepLink=buildRequestDeepLink(row,role);
 const hasMeta=Boolean(entryLabel||channelLabels.length||quoteCode||row?.manualEditDiverged||deepLink);
 if(!hasMeta)return;

 const meta=el('div',undefined,'tt-req-meta');
 meta.dataset.ttRequestId=reqId;
 if(entryKey)meta.dataset.entryPoint=entryKey;
 if(quoteCode)meta.dataset.quoteCode=quoteCode;

 const parts=[];
 if(entryLabel)parts.push(`Nguồn: ${entryLabel}`);
 if(channelLabels.length)parts.push(`Kênh gửi: ${channelLabels.join(' + ')}`);
 if(quoteCode)parts.push(`Mã báo giá: ${quoteCode}`);
 if(parts.length){
  const summary=el('p',parts.join(' · '),'p4note tt-req-meta-line');
  summary.dataset.ttReqMeta='summary';
  meta.append(summary);
 }
 if(row?.manualEditDiverged===true){
  const warn=el('p','Nội dung chỉnh tay khác dữ liệu báo giá gốc — Sales cần đối chiếu lại trước khi chốt.','quote-alert tt-req-meta-warn');
  warn.dataset.ttReqMeta='diverged';
  meta.append(warn);
 }
 if(deepLink){
  const linkRow=el('div',undefined,'tt-req-deeplink-row');
  const anchor=el('a','Mở liên kết trực tiếp','tt-req-deeplink');
  anchor.href=deepLink;
  anchor.dataset.deepLink=deepLink;
  anchor.rel='noopener';
  linkRow.append(anchor);
  meta.append(linkRow);
 }
 host.append(meta);
}

function mutation(host,title,label,fn){
 const d=el('details'),status=outLabel();d.append(el('summary',title));
 const submit=invoke=>d.append(asyncButton(label,invoke,status,true),status);
 host.append(d);fn(d,submit);
}
export function renderRequestDetailActions(host,row,{role,edit,cancel,confirm,complete}={}){
 const reqId=String(row?.requestId??row?.id??row?.orderId??'');
 if(!row||!uid.test(reqId))return;
 renderRequestMetaSummary(host,row,role);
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
