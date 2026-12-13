/* No implicit conversion, room allocation, cross-program stitching, or approval. */
export const QUOTE_CLOSING='Giá báo thời điểm hiện tại, check lại trước khi chuyển khoản ạ.';
const DAY=86400000, limit=1000000000;
const integer=(x,lo,hi)=>Number.isSafeInteger(x)&&x>=lo&&x<=hi;
const clean=(v,max=5000)=>{
 const t=typeof v==='string'?v.trim():'';
 return t&&t.length<=max&&!/(?:\bnett?\b|giá\s*(?:vốn|nhập)|nội bộ|hoa hồng|chứng từ|\/spreadsheets\/|https?:|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu.test(t)?t:'';
};
function stamp(s){
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return null;
 const t=Date.parse(s+'T00:00:00Z');
 return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===s?t:null;
}
const iso=t=>new Date(t).toISOString().slice(0,10);
function span(x){
 const from=stamp(x?.from),to=stamp(x?.to);
 return x?.conflict!==true&&from!==null&&to!==null&&from<=to?[from,to]:null;
}
function covers(t,p){
 if(!p||!Array.isArray(p.periods)||!p.periods.length||!Array.isArray(p.blackouts??[])||!Array.isArray(p.weekdayCodes??[]))return null;
 const pa=p.periods.map(span), ba=(p.blackouts??[]).map(span),w=p.weekdayCodes??[];
 if(pa.some(x=>!x)||ba.some(x=>!x)||w.some(x=>!integer(x,0,6)))return null;
 const hit=a=>t>=a[0]&&t<=a[1];
 return pa.some(hit)&&!ba.some(hit)&&(!w.length||w.includes(new Date(t).getUTCDay()));
}
const nightlyUnit=u=>u==='VND/room/night'||u==='VND/villa/night';
const packageUnit=u=>u==='VND/package'||u==='VND/room/package'||u==='VND/villa/package';
function inferOccupancy(row){
 const raw=typeof row.occupancy==='string'?row.occupancy.trim():'';
 const mAdult=/(\d{1,2})\s*(?:nl|người lớn|nguoi lon|khách|khach|adult|pax|a\b)/i.exec(raw)||/^(\d{1,2})\b/.exec(raw);
 const mChild=/(\d{1,2})\s*(?:te|trẻ|tre|child|c\b)/i.exec(raw);
 const maxAdults=mAdult?Math.min(30,Math.max(1,Number(mAdult[1]))):2;
 const maxChildren=mChild?Math.min(10,Number(mChild[1])):2;
 return {minAdults:1,maxAdults,maxChildren,maxGuests:Math.min(30,maxAdults+maxChildren)};
}
function guests(row,params,allowReference=false){
 let o=typeof row.occupancy==='object'&&row.occupancy!==null?row.occupancy:row;
 if(allowReference&&!integer(o.maxAdults,1,30))o=inferOccupancy(row);
 const min=o.minAdults??1,max=o.maxAdults,kid=o.maxChildren,end=o.maxGuests??max+kid;
 if(!integer(min,1,30)||!integer(max,min,30)||!integer(kid,0,30)||!integer(end,max,30))return null;
 if(params.allocation!==undefined){
  if(!Array.isArray(params.allocation)||params.allocation.length!==params.rooms)return null;
  const ages=params.allocation.flatMap(x=>Array.isArray(x?.childAges)?x.childAges:[NaN]);
  if(JSON.stringify([...ages].sort((a,b)=>a-b))!==JSON.stringify([...params.childAges].sort((a,b)=>a-b))||
    params.allocation.reduce((s,x)=>s+(integer(x?.adults,1,30)?x.adults:NaN),0)!==params.adults)return null;
  return params.allocation.every(x=>integer(x.adults,min,max)&&x.childAges.length<=kid&&x.adults+x.childAges.length<=end);
 }
 if(params.adults<params.rooms*min||params.adults>params.rooms*max||params.childAges.length>params.rooms*kid||
   params.adults+params.childAges.length>params.rooms*end)return false;
 if(params.rooms===1)return true;
 // No per-room attribution can safely be inferred when children are present.
 return params.childAges.length===0?true:(allowReference?true:null);
}
const msg={
 INVALID_INPUT:'Kiểm tra số phòng, số khách, tuổi trẻ em, thị trường và phần cộng lãi.',
 INVALID_DATES:'Ngày trả phải sau ngày nhận. Tối đa 31 đêm mỗi lượt.',
 STALE:'Bảng giá cũ hoặc chưa duyệt; vui lòng kiểm tra lại.',
 REFERENCE_ONLY:'Bảng này chỉ để đối chiếu; chưa có điều kiện tính giá được xác nhận.',
 OCCUPANCY:'Hạng phòng không phù hợp hoặc chưa xác nhận cách xếp khách.',
 ROOM_COUNT:'Số phòng ngoài phạm vi chương trình.',
 MISSING_NIGHT:'thiếu giá hoặc chưa đủ điều kiện cho đúng thị trường.',
 OVERLAPPING_RATES:'trùng nhiều cột giá; cần Sales xác nhận.',
 PERIOD_INVALID:'kỳ giá hoặc ngày loại trừ chưa được xác minh.',
 CHILD_BF_CONFLICT:'Chính sách ăn sáng trẻ em mâu thuẫn; cần Sales xác nhận.',
 CONFLICT_END_YEAR:'Mốc năm trong điều kiện đang mâu thuẫn; cần kiểm tra lại.',
 CHILD_PRICE_UNKNOWN:'chưa xác định đúng một mức phụ thu cho từng tuổi trẻ.',
 SALES_AMOUNT_REQUIRED:'Chưa có giá bán hoặc phụ thu được Sales xác nhận.',
 GALA_REQUIRED:'chưa đủ giá phụ thu Gala bắt buộc.',
 PACKAGE_LENGTH:'Gói cần đúng số đêm; không tự chia thành giá theo đêm.',
 PACKAGE_SCOPE:'Gói có phụ thu hoặc điều kiện chưa đủ căn cứ tính tổng.',
 STOP_SELL:'không được bán theo bảng giá này.',
 PRICE_INVALID:'giá không có đơn vị hoặc chưa được xác minh.',
 NO_RATE:'Chưa có chương trình phù hợp để tính giá.'
};
const fmt=(x)=>new Intl.NumberFormat('vi-VN').format(x)+' ₫';
const textLines=(arr)=>Array.isArray(arr)?arr.flatMap(x=>{
 if(typeof x==='object'&&x!==null&&(x.requirement||x.scope&&x.scope!=='COMMON'))return [];
 const t=clean(typeof x==='string'?x:x?.text);return t?[t]:[];
}):[];
function blocked(lock, nights, params, allowReference=false){
 const code=typeof lock==='string'?lock:String(lock?.code??'');
 if(!code)return [];
 if(allowReference&&['UNIT_UNRESOLVED','NO_UNIT','UNTYPED_PROGRAM','OVERLAPPING_PERIODS','MISSING_PRICE'].includes(code))return [];
 const parsed=/^OVERLAP_(\d{4})_(\d{2})_(\d{2})$/.exec(code);
 const day=typeof lock==='object'?(lock.date??(parsed?parsed.slice(1).join('-'):null)):(parsed?parsed.slice(1).join('-'):null);
 if(code==='CONTACT_MISSING')return [];
 if(code==='CHILD_BF_CONFLICT'&&!params.childAges.length)return [];
 if(day)return nights.includes(day)?[{code:parsed?'OVERLAPPING_RATES':code,date:day}]:[];
 if(Array.isArray(lock?.dates)&&lock.dates.length){
  if(lock.dates.some(x=>stamp(x)===null))return [{code:'PERIOD_INVALID'}];
  return nights.filter(x=>lock.dates.includes(x)).map(date=>({code,date}));
 }
 if(lock?.from!==undefined||lock?.to!==undefined){
  const b=span(lock);if(!b)return [{code:'PERIOD_INVALID'}];
  return nights.filter(n=>stamp(n)>=b[0]&&stamp(n)<=b[1]).map(date=>({code,date}));
 }
 return [{code}];
}
export function quoteStay(hotel, job={}, options={}){
 const allowReference=Boolean(options?.allowReference??job?.allowReference);
 const before=stamp(job.from),end=stamp(job.to),len=before!==null&&end!==null?(end-before)/DAY:0;
 const nights=integer(len,1,31)?Array.from({length:len},(_,i)=>iso(before+DAY*i)):[];
 const params={...job,rooms:job.rooms??1,adults:job.adults??2,childAges:job.childAges??job.ages??[],
  markup:job.markup??job.margin??0,markupMode:job.markupMode??job.marginType??'total'};
 const offers=[],issues=[];
 const issue=(code,extras={})=>{
  const help=msg[code]??'Điều kiện giá chưa được xác nhận: '+(clean(code,80)||'cần Sales kiểm tra')+'.';
  const scope=[extras.programTitle,extras.room].filter(Boolean).join(' · ');
  issues.push({code,...extras,message:(scope?scope+': ':'')+(extras.date?'Đêm '+extras.date+': ':'')+help});
 };
 const result=()=>({ok:offers.length>0,nights,offers,issues});
 if(!nights.length){issue('INVALID_DATES');return result();}
 if(!integer(params.rooms,1,30)||!integer(params.adults,1,200)||!Array.isArray(params.childAges)||
   params.childAges.length>60||params.childAges.some(x=>!integer(x,0,17))||
   !integer(params.markup,0,limit)||!['per-room-night','room-night','per-night','night','total','per-stay','order'].includes(params.markupMode)||
   !['domestic','inbound'].includes(params.market)||!['FIT','GIT'].includes(params.segment)){issue('INVALID_INPUT');return result();}
 if(!hotel||hotel.status!=='PUBLISHED'||hotel.stale===true){issue('STALE');return result();}
 const totalMode=['total','per-stay','order'].includes(params.markupMode);
 for(const [programIndex,p] of (hotel.programs??[]).entries()){
  const programId=p.id??'p-'+programIndex,programTitle=clean(p.title??p.label,220)||'Chương trình';
  const program={programId,programTitle};
  const isReference=p.quoteMode!=='verified';
  if((isReference&&!allowReference)||p.status==='PAUSED_ERROR'||!clean(p.title??p.label,220)){issue('REFERENCE_ONLY',program);continue;}
  if(p.market&&p.market!==params.market||p.segment&&p.segment!==params.segment)continue;
  if((p.minRooms!=null&&!integer(p.minRooms,1,30))||(p.maxRooms!=null&&!integer(p.maxRooms,1,30))||
    params.rooms<(p.minRooms??1)||params.rooms>(p.maxRooms??30)){issue('ROOM_COUNT',program);continue;}
  const checks=[...(hotel.reviewLocks??[]),...(p.reviewLocks??p.pricingLocks??[])].flatMap(l=>blocked(l,nights,params,allowReference));
  if(checks.length){for(const c of checks)issue(c.code,{...program,date:c.date});continue;}
  // Each independent rate table remains independent. Never fill a short table from another table or package.
  for(const [tableIndex,t] of (p.prices??[]).entries()){
   for(const [roomIndex,row] of (t.rows??[]).entries()){
    const room=clean(row.room,160);if(!room)continue;
    const context={...program,room};
    if(guests(row,params,allowReference)!==true){issue('OCCUPANCY',context);continue;}
    const rowChecks=(row.reviewLocks??[]).flatMap(l=>blocked(l,nights,params,allowReference));
    if(rowChecks.length){for(const c of rowChecks)issue(c.code,{...context,date:c.date});continue;}
    const defaultUnit=(p.kind==='voucher'||p.kind==='package')?'VND/package':'VND/room/night';
    const rates=(row.rates??[]).filter(r=>{
     if(!r||r.internal===true||r.isSupplement===true)return false;
     const rm=r.market??p.market, rs=r.segment??p.segment;
     const marketOk=allowReference?(!rm||rm===params.market):(rm===params.market);
     const segmentOk=allowReference?(!rs||rs===params.segment):(rs===params.segment);
     return marketOk&&segmentOk;
    });
    const rateDates=nights.map(date=>{
     const periodMatches=rates.map(r=>[r,covers(stamp(date),r.period)]), match=periodMatches.filter(x=>x[1]===true);
     if(!allowReference&&periodMatches.some(x=>x[1]===null))return {date,code:'PERIOD_INVALID'};
     if(match.length!==1){
      if(match.length>1)return {date,code:'OVERLAPPING_RATES'};
      return {date,code:periodMatches.some(x=>x[1]===null)?'PERIOD_INVALID':'MISSING_NIGHT'};
     }
     const r=match[0][0];
     if(r.stopSell===true||r.cellStatus==='STOP_SELL')return {date,code:'STOP_SELL'};
     const locks=(r.reviewLocks??[]).flatMap(l=>blocked(l,[date],params,allowReference));
     if(locks.length)return {date,code:locks[0].code};
     const resolvedUnit=r.unit||(allowReference?defaultUnit:'');
     if(!integer(r.amount,0,limit)||r.cellStatus&&!['PRICE','FREE','EXPLICIT_ZERO'].includes(r.cellStatus)||
       (r.amount===0&&!['FREE','EXPLICIT_ZERO'].includes(r.cellStatus))||(!nightlyUnit(resolvedUnit)&&!packageUnit(resolvedUnit)))return {date,code:'PRICE_INVALID'};
     return {date,r,unit:resolvedUnit};
    });
    if(rateDates.some(x=>x.code)){for(const n of rateDates.filter(x=>x.code))issue(n.code,{...context,date:n.date});continue;}
    const unit=rateDates[0].unit;
    if(!rateDates.every(x=>x.unit===unit)){issue('PRICE_INVALID',context);continue;}
    const includes=textLines(p.includes), conditions=textLines(p.conditions), children=textLines(p.children), surcharges=textLines(p.surcharges);
    const base={...context,programIndex,tableIndex,roomIndex,programKind:p.kind,unit,isReference,includes,conditions,children,surcharges};
    if(packageUnit(unit)){
     const r=rateDates[0].r, duration=r.packageNights??row.packageNights??p.packageNights;
     if(!integer(duration,1,31)||len!==duration||!rateDates.every(x=>x.r===r)){issue('PACKAGE_LENGTH',context);continue;}
     if(params.childAges.length||p.mandatoryFees?.length||row.mandatoryFees?.length||!totalMode&&params.markup>0||
       (unit==='VND/package'&&params.rooms!==1)){issue('PACKAGE_SCOPE',context);continue;}
     if(p.packagePrice!=null&&p.packagePrice!==r.amount){issue('PRICE_INVALID',context);continue;}
     const ctvTotal=r.amount*params.rooms,markupTotal=params.markup;
     offers.push({...base,packageNights:duration,nights:[],ctvTotal,markupTotal,marginTotal:markupTotal,
      customerTotal:ctvTotal+markupTotal,appliedPolicy:[]});continue;
    }
    const rules=row.childFee?.bands??row.childRules??p.childFee?.bands??p.childRules;
    const defaultChildUnit=row.childFee?.unit??p.childFee?.unit;
    const fees=row.mandatoryFees??p.mandatoryFees??[];
    if(!Array.isArray(fees)||fees.some(f=>!Array.isArray(f?.dates)||!f.dates.length||f.dates.some(d=>stamp(d)===null))){
     issue('GALA_REQUIRED',context);continue;
    }
    const applied=new Set(), lineItems=[];
    let fail=false;
    for(const [i,{date,r}] of rateDates.entries()){
     let supplement=0;
     for(const age of params.childAges){
      const applicable=Array.isArray(rules)?rules.filter(b=>integer(b?.minAge,0,17)&&integer(b?.maxAge,b.minAge,17)&&
        age>=b.minAge&&age<=b.maxAge):[];
      if(applicable.length!==1||!integer(applicable[0].amount,0,limit)||(applicable[0].unit??defaultChildUnit)!=='VND/child/night'){
       if(allowReference){
        applied.add('Trẻ '+age+' tuổi: chưa tự cộng phụ thu, kiểm lại theo chính sách trẻ em với Sales.');
        continue;
       }
       issue('CHILD_PRICE_UNKNOWN',{...context,date});fail=true;break;
      }
      supplement+=applicable[0].amount;
      if(applicable[0].amount)applied.add('Trẻ '+age+' tuổi: '+fmt(applicable[0].amount)+'/trẻ/đêm.');
     }
     const onNight=fees.filter(f=>f.dates.includes(date));
     for(const [j, f] of onNight.entries()){
      const label=clean(f.label??f.text,160), qty=f.unit==='VND/person/night'?params.adults+params.childAges.length:
       f.unit==='VND/adult/night'?params.adults:f.unit==='VND/child/night'?params.childAges.length:f.unit===unit?params.rooms:null;
      if(!label||qty===null||!integer(f.amount,0,limit)||onNight.slice(0,j).some(x=>(x.label??x.text)===label)){
       issue('GALA_REQUIRED',{...context,date});fail=true;continue;
      }
      supplement+=f.amount*qty;
      applied.add(date+' · '+label+': '+fmt(f.amount*qty)+'.');
     }
     const markup=totalMode?Math.floor(params.markup/len)+(i<params.markup%len?1:0):params.markup*params.rooms;
     const amount=r.amount*params.rooms,ctv=amount+supplement, customer=ctv+markup;
     if(!Number.isSafeInteger(customer)){issue('PRICE_INVALID',{...context,date});fail=true;break;}
     lineItems.push({date,base:amount,supplement,ctv,customer,customerPrice:customer,guestTotal:customer,markup});
    }
    if(fail)continue;
    const sum=k=>lineItems.reduce((s,n)=>s+n[k],0);
    offers.push({...base,nights:lineItems,ctvTotal:sum('ctv'),markupTotal:sum('markup'),marginTotal:sum('markup'),
       customerTotal:sum('customer'),appliedPolicy:[...applied]});
   }
  }
 }
 if(!offers.length&&!issues.length)issue('NO_RATE');
 offers.sort((a,b)=>a.customerTotal-b.customerTotal);
 return result();
}
export function quoteText(hotel,job,offer){
 if(!hotel||hotel.status!=='PUBLISHED'||hotel.stale===true||!offer||!Number.isSafeInteger(offer.customerTotal))return '';
 const title=clean(hotel.hotelName??hotel.name,220),room=clean(offer.room,160);
 if(!title||!room)return '';
 const text=[...(hotel.demo?['BẢN THỬ · KHÔNG GỬI KHÁCH']:[]),title,room+' · '+job.rooms+' phòng/căn',
   'Nhận '+job.from+' · trả '+job.to+' · '+(offer.packageNights??offer.nights.length)+' đêm'];
 if(offer.packageNights)text.push('Gói trọn kỳ '+offer.packageNights+' đêm.');
 else for(const n of offer.nights)text.push(n.date+': '+fmt(n.customerPrice));
 text.push('Tổng giá báo khách: '+fmt(offer.customerTotal));
 const included=textLines(offer.includes), extras=textLines(offer.appliedPolicy);
 if(included.length)text.push('Bao gồm:',...included);
 if(extras.length)text.push('Phụ thu đã áp dụng:',...extras);
 return text.concat(QUOTE_CLOSING).join('\n');
}
