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
const normFold=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[đĐ]/g,'D').toUpperCase().trim();
export function isNonRoomProgram(p){
 if(!p||typeof p!=='object')return false;
 if(p.kind==='addon_service')return true;
 const t=normFold(p.title??p.label);
 if(!t)return false;
 return /\b(?:DICH VU AN UONG|AN UONG DAT THEM|AN UONG|BANG GIA BUA AN|BUA AN DAT THEM|BUA AN|GALA DINNER|TIEC TOI|BUFFET|PHU THU|GIUONG PHU|EXTRA BED|EX+E*TRA BED|CHINH SACH TRE EM|BANG PHU THU|XE DUA DON|DICH VU SPA|VE VUI CHOI|DICH VU BO SUNG|DICH VU DAT THEM|FB CREDIT|F\s*&\s*B CREDIT|RESORT CREDIT|CREDIT|TIN DUNG AM THUC|SINH NHAT|TRANG MAT|KY NIEM)\b/.test(t)
  && !/\b(?:GIA PHONG|BANG GIA PHONG|HOP DONG|PROMOTION|COMMIT|VOUCHER PHONG|COMBO PHONG|FAMILY PACKAGE)\b/.test(t);
}
export function isSurchargeColumn(colLabel,rate){
 if(rate&&(rate.internal===true||rate.isSupplement===true||rate.cellStatus==='TEXT_BENEFIT'||rate.cellStatus==='FREE'||rate.cellStatus==='EXPLICIT_ZERO'))return true;
 if(rate&&rate.unit==='VND/person/meal')return true;
 const t=normFold(colLabel??rate?.colLabel);
 if(!t)return false;
 if(/\b(?:CUT[\s-]*OFF|RELEASE DAY|HAN BAO|HAN CHOT|THOI HAN HUY|GIAI DOAN PHU THU|MUC UU DAI|SOFA BED|SO LUONG|SO KHACH|SO DEM|SUC CHUA|DIEN TICH|MIN STAY|TRE DUOI \d+|NGUOI LON\s*\(TU \d+ TUOI|MOI NGUOI)\b|\/\s*(?:NGUOI|PAX|KHACH|TRE|BE)\b/.test(t))return true;
 return /\b(?:PHU THU|SURCHARGE|GIUONG PHU|EXTRA BED|EX+E*TRA BED|GALA|BUA AN|AN SANG DAT THEM|MEAL|TRE EM|CHILD|NGUOI THU 3|TIN DUNG|CREDIT|F&?B CREDIT|GIAM TRUC TIEP|PHI DICH VU|NET)\b/.test(t)
  && !/(?:GOI PHONG|PACKAGE|N\d+D|BAO GOM PHU THU)/.test(t);
}
export function isNonRoomRowName(room){
 const t=normFold(room);
 if(!t)return true;
 if(/^(?:MO TA|GHI CHU|CHU THICH|DIEU KIEN|LUU Y|STT|HANG PHONG|LOAI PHONG)\b/.test(t))return true;
 if(/\b(?:EX+E*TRABED|EX+E*TRA[\s-]*BED|GIUONG PHU|NEM PHU|SOFA BED|BUNKBED|BUNK BED|CUI|BABY COT|DEM NOEL|NOEL|GIANG SINH|GIAO THUA|TAT NIEN|TUY CHON|NAM MOI|NEW YEAR|DEM NGUOC|COUNTDOWN|GALA DINNER|TIEC TOI|TIEC BUFFET|HALF[\s-]*BOARD|FULL[\s-]*BOARD|PHU THU|SURCHARGE|NANG HANG|UPGRADE|EARLY CHECK|LATE CHECK|FB CREDIT|F\s*&\s*B CREDIT|RESORT CREDIT|TIN DUNG AM THUC|CREDIT)\b/.test(t))return true;
 return /^(?:AN\s*\d*\s*BUOI|AN SANG|AN TRUA|AN TOI|BUA SANG|BUA TRUA|BUA TOI|BUFFET|TRE EM|NGUOI LON\s*\/?\s*TRE EM|NGUOI LON THEM|NGUOI LON THU 3|NGUOI THU 3|GALA|XE DUA DON|DON TIEN|SPA|MASSAGE|VE VUI CHOI|PHI DICH VU)\b/.test(t);
}
export function normalizeRoomKey(name){
 return normFold(name)
  .replace(/\([^)]*\)/g,' ')
  .replace(/\b1\s*BR\b/g,'ONE BEDROOM')
  .replace(/\b2\s*BR\b/g,'TWO BEDROOM')
  .replace(/\b3\s*BR\b/g,'THREE BEDROOM')
  .replace(/\bDLX\b/g,'DELUXE')
  .replace(/\bSTD\b/g,'STANDARD')
  .replace(/\bSUP\b/g,'SUPERIOR')
  .replace(/\bOV\b/g,'OCEAN VIEW')
  .replace(/\bGV\b/g,'GARDEN VIEW')
  .replace(/\bPV\b/g,'POOL VIEW')
  .replace(/[^A-Z0-9]+/g,' ')
  .trim();
}
export function computeActiveMinRoomPrice(hotel, todayIsoArg){
 if(!hotel||typeof hotel!=='object')return {price:null,amount:null,status:'CONTACT',kind:null};
 const todayIso=todayIsoArg||new Date().toISOString().slice(0,10);
 const progs=Array.isArray(hotel.programs)?hotel.programs:[];
 if(progs.length){
  const activeWin=[], expiredWin=[];
  for(const p of progs){
   if(!p||p.expired===true||p.status==='PAUSED_ERROR'||isNonRoomProgram(p))continue;
   let progMax=0;
   for(const tbl of (p.prices||[])){
    for(const row of (tbl.rows||[])){
     if(isNonRoomRowName(row?.room))continue;
     for(const r of (row?.rates||[])){
      if(r&&!isSurchargeColumn(r.colLabel,r)&&integer(r.amount,150000,limit)&&r.amount>progMax)progMax=r.amount;
     }
    }
   }
   for(const tbl of (p.prices||[])){
    const tblRates=(tbl.rows||[]).filter(row=>!isNonRoomRowName(row?.room)).flatMap(row=>(row?.rates||[]).filter(r=>r&&!isSurchargeColumn(r.colLabel,r)&&integer(r.amount,150000,limit)));
    if(!tblRates.length)continue;
    const tblMax=tblRates.reduce((m,r)=>Math.max(m,r.amount),0);
    const allColsWkndHol=tblRates.every(r=>r.period?.days==='weekend'||/\b(?:CUOI TUAN|WEEKEND|NGAY LE|HOLIDAY|LE TET|PHU THU|SURCHARGE|T6|T7|THU 6|THU 7)\b/.test(normFold(r.colLabel)));
    if(progMax>=1500000&&allColsWkndHol&&tblMax<=progMax*0.45)continue;
    for(const row of (tbl.rows||[])){
     if(isNonRoomRowName(row?.room))continue;
     const validRowRates=(row?.rates||[]).filter(r=>r&&!isSurchargeColumn(r.colLabel,r)&&integer(r.amount,150000,limit));
     const maxRowAmt=validRowRates.reduce((m,r)=>Math.max(m,r.amount),0);
     for(const r of validRowRates){
      const colN=normFold(r.colLabel);
      const isWkndOrHol=r.period?.days==='weekend'||/\b(?:CUOI TUAN|WEEKEND|NGAY LE|HOLIDAY|LE TET|PHU THU|SURCHARGE|T6|T7|THU 6|THU 7)\b/.test(colN);
      if(r.amount<700000&&Math.max(maxRowAmt,progMax)>=1100000&&(isWkndOrHol||r.amount<maxRowAmt*0.55))continue;
      const periods=Array.isArray(r.period?.periods)?r.period.periods.filter(sp=>sp&&sp.to):[];
      if(!periods.length){
       activeWin.push({p:r.amount,f:null,t:null,k:p.kind||'contract'});
      }else{
       const validSp=periods.filter(sp=>sp.to>=todayIso);
       if(validSp.length){
        const curSp=validSp.find(sp=>!sp.from||sp.from<=todayIso)||validSp[0];
        activeWin.push({p:r.amount,f:curSp.from||null,t:curSp.to,k:p.kind||'contract'});
       }else{
        expiredWin.push({p:r.amount,k:p.kind||'contract'});
       }
      }
     }
    }
   }
  }
  if(activeWin.length){
   const current=activeWin.filter(w=>!w.f||w.f<=todayIso);
   const pool=current.length?current:activeWin;
   const best=pool.reduce((a,b)=>(a.p<=b.p?a:b));
   return {price:best.p,amount:best.p,status:'ACTIVE',kind:best.k};
  }
  if(expiredWin.length)return {price:null,amount:null,status:'EXPIRED',kind:null};
  return {price:null,amount:null,status:'CONTACT',kind:null};
 }
 const windows=Array.isArray(hotel.pw)?hotel.pw:[];
 if(windows.length){
  const active=windows.filter(w=>w&&integer(w.p,150000,limit)&&(!w.t||w.t>=todayIso));
  if(active.length){
   const current=active.filter(w=>!w.f||w.f<=todayIso);
   const pool=current.length?current:active;
   const best=pool.reduce((a,b)=>(a.p<=b.p?a:b));
   return {price:best.p,amount:best.p,status:'ACTIVE',kind:best.k||'contract'};
  }
  return {price:null,amount:null,status:'EXPIRED',kind:null};
 }
 if(integer(hotel.minPrice,150000,limit))return {price:hotel.minPrice,amount:hotel.minPrice,status:'ACTIVE',kind:'contract'};
 return {price:null,amount:null,status:'CONTACT',kind:null};
}
export function computeSafeMinRoomPrice(hotel, todayIsoArg){
 const res=computeActiveMinRoomPrice(hotel,todayIsoArg);
 return res.price;
}
const nightlyUnit=u=>u==='VND/room/night'||u==='VND/villa/night'||u==='VND/person/night';
const packageUnit=u=>u==='VND/package'||u==='VND/room/package'||u==='VND/villa/package';
const isVillaRoom=s=>/\b(?:villa|biệt\s*thự|biet\s*thu|căn\s*\d|pool\s*villa)\b/iu.test(String(s||''));
const isCruiseOrCombo=(hotel,p,room)=>p?.kind==='package'||/\b(?:du\s*thuyền|cruise|combo|trọn\s*gói)\b/iu.test([hotel?.hotelName,p?.title,p?.label,room].filter(Boolean).join(' '));
function inferOccupancy(row){
 const raw=typeof row.occupancy==='string'?row.occupancy.trim():'';
 const mRange=/(\d{1,2})\s*[-–—]\s*(\d{1,2})\s*(?:nl|người\s*lớn|nguoi\s*lon|người|nguoi|khách|khach|adult|pax|a\b)/i.exec(raw);
 const mAdult=mRange?null:(/(\d{1,2})\s*(?:nl|người\s*lớn|nguoi\s*lon|người|nguoi|khách|khach|adult|pax|a\b)/i.exec(raw)||/^(\d{1,2})\b/.exec(raw));
 const mChild=/(\d{1,2})\s*(?:te|trẻ|tre|child|c\b)/i.exec(raw);
 const maxAdults=mRange?Math.min(30,Math.max(1,Number(mRange[2]))):(mAdult?Math.min(30,Math.max(1,Number(mAdult[1]))):2);
 const maxChildren=mChild?Math.min(10,Number(mChild[1])):2;
 return {minAdults:1,maxAdults,maxChildren,maxGuests:Math.min(30,maxAdults+maxChildren),inferred:!mRange&&!mAdult};
}
function guests(row,params,allowReference=false){
 let o=typeof row.occupancy==='object'&&row.occupancy!==null?row.occupancy:row;
 let inferredBase=false;
 if(allowReference&&!integer(o.maxAdults,1,30)){o=inferOccupancy(row);inferredBase=o.inferred===true;}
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
   params.adults+params.childAges.length>params.rooms*end){
  if(allowReference&&inferredBase&&params.adults>=params.rooms)return 'EXTRA_CHECK';
  return false;
 }
 if(params.rooms===1)return true;
 // No per-room attribution can safely be inferred when children are present.
 return params.childAges.length===0?true:(allowReference?'EXTRA_CHECK':null);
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
const validIsoStr=(d,mo,y)=>{const u=new Date(Date.UTC(y,mo-1,d));return y>=2000&&y<=2100&&u.getUTCFullYear()===y&&u.getUTCMonth()===mo-1&&u.getUTCDate()===d?u.toISOString().slice(0,10):null;};
export function normalizeViDateText(raw){
 let s=String(raw??'').replace(/[–—−]/g,'-');
 // Convert "ngày 01 tháng 09 năm 2026" / "01 tháng 9/2026" / "01 tháng 09" -> "01/09/2026" or "01/09"
 s=s.replace(/(?:\bngày\s+)?(\d{1,2})\s*tháng\s*(\d{1,2})(?:\s*(?:năm|[/.])\s*(20\d{2}))?(?!\d)/giu,(_,d,mo,y)=>y?`${d}/${mo}/${y}`:`${d}/${mo}`);
 s=s.replace(/\bngày\s+(\d{1,2}[/.]\d{1,2})/giu,'$1');
 return s;
}
function extractExplicitWindows(text){
 const s=normalizeViDateText(text);
 const out=[];
 const fullRx=/(?<!\d)(\d{1,2})(?:[/.](\d{1,2})(?:[/.](20\d{2}))?)?\s*(?:-|đến|tới|to)\s*(\d{1,2})[/.](\d{1,2})[/.](20\d{2})(?!\d)/giu;
 let mm;
 while((mm=fullRx.exec(s))){
  const y=+mm[6], end=validIsoStr(+mm[4],+mm[5],y), start=validIsoStr(+mm[1],+(mm[2]||mm[5]),mm[3]?+mm[3]:y);
  if(start&&end&&start<=end)out.push({from:start,to:end});
 }
 const nowRx=/(?:từ\s+nay|nay|hiện\s*tại|now)\s*(?:-|đến|tới|to)\s*(\d{1,2})[/.](\d{1,2})[/.](20\d{2})(?!\d)/giu;
 while((mm=nowRx.exec(s))){
  const y=+mm[3], end=validIsoStr(+mm[1],+mm[2],y), start=validIsoStr(1,1,Math.min(y,2026));
  if(start&&end&&start<=end)out.push({from:start,to:end});
 }
 return out;
}
function fitYearlessToWindows(d1,m1,d2,m2,windows){
 if(!Array.isArray(windows)||!windows.length)return null;
 const years=new Set();
 for(const w of windows){
  if(!w?.from||!w?.to)continue;
  const yA=Number(String(w.from).slice(0,4)), yB=Number(String(w.to).slice(0,4));
  if(yA>=2000&&yB>=yA&&yB<=2100)for(let y=yA;y<=yB;y++)years.add(y);
 }
 const hits=[];
 for(const y of [...years].sort((a,b)=>a-b)){
  const yEnd=(m2<m1||(m2===m1&&d2<d1))?y+1:y;
  const from=validIsoStr(d1,m1,y), to=validIsoStr(d2,m2,yEnd);
  if(!from||!to)continue;
  if(windows.some(w=>w?.from&&w?.to&&from>=w.from&&to<=w.to))hits.push({from,to,conflict:false});
 }
 return hits.length===1?hits[0]:null;
}
function resolveRatePeriodWithFallback(rate, fallbackProgYear, stayWindows=null){
 const base=rate?.period&&typeof rate.period==='object'?rate.period:{periods:[],blackouts:[],days:'',weekdayCodes:[]};
 if(Array.isArray(base.periods)&&base.periods.length)return base;
 const rawLbl=normalizeViDateText(rate?.colLabel||'');
 if(!rawLbl)return base;
 const inferred=[];
 const seq={lastYear:null,lastMonth:0};
 for(const lbl of rawLbl.split(/\r?\n/)){
  const used=[];
  const lineY=[...lbl.matchAll(/\b(202[5-9])\b/g)].map(x=>Number(x[1]));
  const defY=lineY.length===1?lineY[0]:(lineY.length>1&&new Set(lineY).size===1?lineY[0]:fallbackProgYear);

  // 1. Explicit full ranges: dd/mm(/yyyy) - dd/mm/yyyy
  const fullRx=/(?<!\d)(\d{1,2})(?:[/.](\d{1,2})(?:[/.](20\d{2}))?)?\s*(?:-|đến|tới|to)\s*(\d{1,2})[/.](\d{1,2})[/.](20\d{2})(?!\d)/giu;
  let mm;
  while((mm=fullRx.exec(lbl))){
   const y=+mm[6], end=validIsoStr(+mm[4],+mm[5],y), start=validIsoStr(+mm[1],+(mm[2]||mm[5]),mm[3]?+mm[3]:y);
   if(start&&end&&start<=end){inferred.push({from:start,to:end,conflict:false});seq.lastYear=y;seq.lastMonth=+mm[5];used.push([mm.index,fullRx.lastIndex]);}
  }
  // 2. Year-less ranges: 4-tier inference (stayWindow fit -> defY -> sequential rollover)
  const shortRangeRx=/(?<![\d/.])(\d{1,2})[/.](\d{1,2})(?![/.]\d)\s*(?:-|đến|tới|to)\s*(\d{1,2})[/.](\d{1,2})(?![/.]\d)/giu;
  while((mm=shortRangeRx.exec(lbl))){
   if(used.some(([l,u])=>mm.index>=l&&mm.index<u))continue;
   const d1=+mm[1],m1=+mm[2],d2=+mm[3],m2=+mm[4];
   let hit=fitYearlessToWindows(d1,m1,d2,m2,stayWindows);
   if(!hit){
    let yStart=defY;
    if(!yStart&&seq.lastYear)yStart=(m1<seq.lastMonth)?seq.lastYear+1:seq.lastYear;
    if(yStart){
     const yEnd=(m2<m1||(m2===m1&&d2<d1))?yStart+1:yStart;
     const from=validIsoStr(d1,m1,yStart),to=validIsoStr(d2,m2,yEnd);
     if(from&&to)hit={from,to,conflict:false};
    }
   }
   if(hit){inferred.push(hit);seq.lastYear=Number(hit.to.slice(0,4));seq.lastMonth=Number(hit.to.slice(5,7));used.push([mm.index,shortRangeRx.lastIndex]);}
  }
  // 3. Single explicit dates dd/mm/yyyy
  const singleFullRx=/(?<!\d)(\d{1,2})[/.](\d{1,2})[/.](20\d{2})(?!\d)/g;
  while((mm=singleFullRx.exec(lbl))){
   if(used.some(([l,u])=>mm.index>=l&&mm.index<u))continue;
   const dt=validIsoStr(+mm[1],+mm[2],+mm[3]);
   if(dt){inferred.push({from:dt,to:dt,conflict:false});seq.lastYear=+mm[3];seq.lastMonth=+mm[2];used.push([mm.index,singleFullRx.lastIndex]);}
  }
  // 4. Standalone year-less single dates ("01 tháng 09", "01/09", "24/12") via stayWindow / defY / rollover
  const singleShortRx=/(?<![\d/.])(\d{1,2})[/.](\d{1,2})(?![/.]\d)/g;
  while((mm=singleShortRx.exec(lbl))){
   if(used.some(([l,u])=>mm.index>=l&&mm.index<u))continue;
   const d1=+mm[1],m1=+mm[2];
   if(d1<1||d1>31||m1<1||m1>12)continue;
   let hit=fitYearlessToWindows(d1,m1,d1,m1,stayWindows);
   if(!hit){
    let yStart=defY;
    if(!yStart&&seq.lastYear)yStart=(m1<seq.lastMonth)?seq.lastYear+1:seq.lastYear;
    if(yStart){
     const dt=validIsoStr(d1,m1,yStart);
     if(dt)hit={from:dt,to:dt,conflict:false};
    }
   }
   if(hit){inferred.push(hit);seq.lastYear=Number(hit.to.slice(0,4));seq.lastMonth=Number(hit.to.slice(5,7));used.push([mm.index,singleShortRx.lastIndex]);}
  }
 }
 return inferred.length?{...base,periods:inferred}:base;
}
function coveringSpanLengthDays(t, p){
 if(!p||!Array.isArray(p.periods)||!p.periods.length)return 99999;
 let best=99999;
 for(const sp of p.periods){
  const ab=span(sp);
  if(ab&&t>=ab[0]&&t<=ab[1]){
   const days=Math.max(1,Math.round((ab[1]-ab[0])/DAY)+1);
   if(days<best)best=days;
  }
 }
 return best;
}
function pickMostSpecificMatchingRate(candidates, t){
 // candidates: [{ r, period }]
 if(!candidates.length)return null;
 if(candidates.length===1)return candidates[0].r;
 const ranked=candidates.map(({r,period})=>{
  const wc=Array.isArray(period?.weekdayCodes)?period.weekdayCodes:[];
  const hasWeekday=(wc.length>0&&wc.length<7)?1:0;
  const spanDays=coveringSpanLengthDays(t,period);
  const lblN=normFold(r?.colLabel||'');
  const isPeakHol=/\b(?:LE\s*TET|NGAY\s*LE|DINH\s*DIEM|PEAK|FESTIVE|HOLIDAY|NOEL|GIAO\s*THUA|GIANG\s*SINH|CAO\s*DIEM)\b/.test(lblN)?1:0;
  const isHolidayExact=/\b(?:LE\s*TET|NGAY\s*LE|DINH\s*DIEM|FESTIVE|HOLIDAY|NOEL|GIAO\s*THUA|GIANG\s*SINH)\b/.test(lblN)||(Boolean(isPeakHol)&&spanDays<=21);
  const tier=isHolidayExact?3:(hasWeekday?2:1);
  return {r,tier,hasWeekday,spanDays,isPeakHol,amount:Number(r?.amount||0)};
 });
 ranked.sort((a,b)=>{
  // 1. Holiday/short-peak exact tier (3) > specific weekday tier (2) > generic base range (1)
  if(b.tier!==a.tier)return b.tier-a.tier;
  // 2. Within same tier, specific weekday tier overrides all-week tier
  if(b.hasWeekday!==a.hasWeekday)return b.hasWeekday-a.hasWeekday;
  // 3. Shorter covering period span strictly overrides broader season
  if(a.spanDays!==b.spanDays)return a.spanDays-b.spanDays;
  // 4. Holiday/Peak keyword overrides Regular when span lengths tie
  if(b.isPeakHol!==a.isPeakHol)return b.isPeakHol-a.isPeakHol;
  // 5. Same date scope (e.g. BB vs HB vs AI meal plans): pick lowest base tier
  return a.amount-b.amount;
 });
 return ranked[0].r;
}
export function summarizeSeasonLabel(colLabel){
 const raw=String(colLabel||'').replace(/\s+/g,' ').trim();
 if(!raw)return '';
 // Extract human-friendly season/tier name before raw date dump
 const head=raw.split(/(?:\b\d{1,2}[/.]\d{1,2}(?:[/.]20\d{2})?|\b(?:0[1-9]|[12]\d|3[01])\/)/)[0].replace(/[\s·•:–—-]+$/,'').trim();
 if(head&&head.length>=2&&head.length<=48)return head;
 return raw.length<=42?raw:raw.slice(0,42).trim()+'…';
}
export function classifyProgramAllotmentNeed(programTitle = '', programKind = '') {
 const k = String(programKind || '').trim().toLowerCase();
 if (['commit', 'voucher', 'promotion', 'promo', 'ctkm', 'top_account'].includes(k)) return true;
 const t = normFold(programTitle);
 if (!t) return false;
 return /\b(?:CTKM|PROMOTION|PROMO|KHUYEN\s*MAI|COMMIT(?:\s*202\d)?|VOUCHER|FLASH\s*SALE|UU\s*DAI\s*DAC\s*BIET)\b/.test(t);
}

const RAW_AGE_TOKEN_RE = /^\s*(\d{1,2})\s*$/;

export function parseAndValidateChildAges(rawAgesInput, declaredChildrenCount = 0) {
 const declared = Math.max(0, Number.isInteger(Number(declaredChildrenCount)) ? Number(declaredChildrenCount) : 0);
 let rawTokens = [];
 if (Array.isArray(rawAgesInput)) {
  rawTokens = rawAgesInput.map(x => (x === null || x === undefined) ? '' : String(x));
 } else if (typeof rawAgesInput === 'string') {
  const trimmed = rawAgesInput.trim();
  rawTokens = trimmed ? rawAgesInput.split(/[,;\n]+/) : [];
 }

 if (declared === 0) {
  if (!rawTokens.length) return { status: 'NONE', ages: [], declaredCount: 0, invalidTokens: [] };
  // If user typed ages while declared=0, respect declared=0 as no children unless caller passed ages directly
  return { status: 'NONE', ages: [], declaredCount: 0, invalidTokens: [] };
 }

 const ages = [];
 const invalidTokens = [];
 for (const tok of rawTokens) {
  const s = String(tok);
  const m = RAW_AGE_TOKEN_RE.exec(s);
  if (!m) {
   invalidTokens.push(s);
   continue;
  }
  const n = Number(m[1]);
  if (!Number.isInteger(n) || n < 0 || n > 17) {
   invalidTokens.push(s);
   continue;
  }
  ages.push(n);
 }

 if (invalidTokens.length > 0 || ages.length !== declared) {
  return { status: 'INCOMPLETE', ages, declaredCount: declared, invalidTokens };
 }
 return { status: 'COMPLETE', ages, declaredCount: declared, invalidTokens: [] };
}

const CHILD_POLICY_AMBIGUOUS_RE = /\b(?:GIUONG\s*PHU|EXTRA\s*BED|NGU\s*CHUNG|KHONG\s*GIUONG|BE\s*THU\s*2|TRE\s*THU\s*2|TUY\s*CHON|HOAC|CUOI\s*TUAN|LE\s*TET|CAO\s*DIEM|THAP\s*DIEM|AN\s*SANG\s*RIENG|PHU\s*THU\s*THEM|TIEC\s*TOI|GALA)\b/i;

export function parseStrictChildPolicyBands(policyLines = []) {
 const lines = Array.isArray(policyLines) ? policyLines.map(x => String(typeof x === 'string' ? x : (x?.text || '')).trim()).filter(Boolean) : [];
 if (!lines.length) return null;

 // Fail-Closed Gate: reject whole text parser if any child policy line contains ambiguous/multi-branch keywords
 for (const ln of lines) {
  const f = normFold(ln);
  if (/(?:TRE\s*EM|BE|TUOI|CHILD)/.test(f) && CHILD_POLICY_AMBIGUOUS_RE.test(f)) {
   return null;
  }
  // Reject price ranges like "300.000 - 500.000"
  if (/(?:TRE\s*EM|BE|TUOI|CHILD)/.test(f) && /\d{2,3}[.,]\d{3}\s*[-–—]\s*\d{2,3}[.,]\d{3}/.test(ln)) {
   return null;
  }
 }

 const bands = [];
 for (const ln of lines) {
  const f = normFold(ln);
  if (!/(?:TRE\s*EM|TRE|BE|TUOI|CHILD)/.test(f)) continue;

  let minAge = null, maxAge = null;
  const mUnder = /(?:DUOI|NHO\s*HON|<)\s*(\d{1,2})\s*TUOI/.exec(f);
  const mRange = /(?:TU\s*)?(\d{1,2})\s*(?:[-–—]|DEN|TO)\s*(?:DUOI\s*)?(\d{1,2})\s*TUOI/.exec(f);
  if (mUnder) {
   const u = Number(mUnder[1]);
   if (u >= 1 && u <= 18) { minAge = 0; maxAge = u - 1; }
  } else if (mRange) {
   const a = Number(mRange[1]), b = Number(mRange[2]);
   const isExclusiveUpper = /DEN\s*DUOI\s*\d/.test(f);
   const hi = isExclusiveUpper ? b - 1 : b;
   if (a >= 0 && hi >= a && hi <= 17) { minAge = a; maxAge = hi; }
  }
  if (minAge === null || maxAge === null) continue;

  const isFree = /\b(?:MIEN\s*PHI|FREE|0\s*(?:D|VND))\b/.test(f) && !/[1-9]\d{1,2}[.,]\d{3}/.test(ln);
  if (isFree) {
   bands.push({ minAge, maxAge, amount: 0, unit: 'VND/child/night', free: true });
   continue;
  }

  // Must specify exact single numeric VND amount per child/night
  const amtMatches = [...ln.matchAll(/(\d{1,3}(?:[.,]\d{3})+)\s*(?:đ|d|vnđ|vnd)?/gi)];
  if (amtMatches.length !== 1) return null;
  const amt = Number(amtMatches[0][1].replace(/[.,]/g, ''));
  const hasPerNight = /(?:\/\s*(?:TRE|BE|NGUOI|KHACH|PAX)\s*\/\s*DEM|\/\s*DEM|\/\s*NIGHT)/i.test(f);
  if (!hasPerNight || !integer(amt, 10000, limit)) return null;
  bands.push({ minAge, maxAge, amount: amt, unit: 'VND/child/night', free: false });
 }

 if (!bands.length) return null;
 // Validate zero overlap between bands
 bands.sort((a, b) => a.minAge - b.minAge || a.maxAge - b.maxAge);
 for (let i = 1; i < bands.length; i++) {
  if (bands[i].minAge <= bands[i - 1].maxAge) return null;
 }
 return bands;
}

export function evaluateChildSurcharges({
 declaredChildren = 0,
 rawChildAges = [],
 nights = 1,
 structuredBands = null,
 defaultChildUnit = 'VND/child/night',
 policyLines = [],
 allowTextParser = true
} = {}) {
 const nightCount = integer(nights, 1, 31) ? nights : 1;
 const ageCheck = parseAndValidateChildAges(rawChildAges, declaredChildren);
 if (ageCheck.status === 'NONE') {
  return { status: 'NONE', ages: [], childSurchargeTotal: 0, perNightChildTotal: 0, allFree: false, breakdown: [], note: '', source: 'none' };
 }
 if (ageCheck.status !== 'COMPLETE') {
  return { status: 'UNCONFIRMED', ages: ageCheck.ages, childSurchargeTotal: null, perNightChildTotal: null, allFree: false, breakdown: [], note: 'Chưa gồm phụ thu trẻ em, nếu có', reason: 'INCOMPLETE_AGES', source: 'none' };
 }

 const hasStructured = Array.isArray(structuredBands) && structuredBands.length > 0;
 const bands = hasStructured ? structuredBands : (allowTextParser ? parseStrictChildPolicyBands(policyLines) : null);
 const source = hasStructured ? 'structured' : (bands ? 'strict_text' : 'none');
 if (!Array.isArray(bands) || !bands.length) {
  return { status: 'UNCONFIRMED', ages: ageCheck.ages, childSurchargeTotal: null, perNightChildTotal: null, allFree: false, breakdown: [], note: 'Chưa gồm phụ thu trẻ em, nếu có', reason: 'NO_POLICY_BANDS', source };
 }

 const breakdown = [];
 let perNightChildTotal = 0;
 for (const age of ageCheck.ages) {
  const matched = bands.filter(b =>
   integer(b?.minAge, 0, 17) &&
   integer(b?.maxAge, b.minAge, 17) &&
   age >= b.minAge && age <= b.maxAge &&
   integer(b?.amount, 0, limit) &&
   (b.unit ?? defaultChildUnit) === 'VND/child/night'
  );
  if (matched.length !== 1) {
   return { status: 'UNCONFIRMED', ages: ageCheck.ages, childSurchargeTotal: null, perNightChildTotal: null, allFree: false, breakdown: [], note: 'Chưa gồm phụ thu trẻ em, nếu có', reason: 'AGE_OUT_OF_BAND_OR_AMBIGUOUS', source };
  }
  const amt = matched[0].amount;
  perNightChildTotal += amt;
  breakdown.push({ age, perNight: amt, total: amt * nightCount, free: amt === 0 });
 }

 const childSurchargeTotal = perNightChildTotal * nightCount;
 const allFree = childSurchargeTotal === 0;
 return {
  status: 'CONFIRMED',
  ages: ageCheck.ages,
  childSurchargeTotal,
  perNightChildTotal,
  allFree,
  breakdown,
  note: allFree ? '0 đ (Miễn phí theo chính sách)' : '',
  source
 };
}

function isMealPlanTierLabel(lblNorm) {
 return /\b(?:RO|BB|HB|FB|AI|ROOM\s*ONLY|BED\s*&\s*BREAKFAST|HALF\s*BOARD|FULL\s*BOARD|ALL\s*INCLUSIVE|AN\s*SANG|AN\s*2\s*BUA|AN\s*3\s*BUA)\b/.test(lblNorm);
}

function resolveNightRateWithConflictCheck(hits, t) {
 const ranked = hits.map(({ r, period }) => {
  const wc = Array.isArray(period?.weekdayCodes) ? period.weekdayCodes : [];
  const hasWeekday = (wc.length > 0 && wc.length < 7) ? 1 : 0;
  const spanDays = coveringSpanLengthDays(t, period);
  const lblN = normFold(r?.colLabel || '');
  const isPeakHol = /\b(?:LE\s*TET|NGAY\s*LE|DINH\s*DIEM|PEAK|FESTIVE|HOLIDAY|NOEL|GIAO\s*THUA|GIANG\s*SINH|CAO\s*DIEM)\b/.test(lblN) ? 1 : 0;
  // 3 explicit specificity tiers: PEAK_EXACT/Holiday (3) > DOW_SCOPED (2) > BASE_RANGE (1)
  const isHolidayExact = /\b(?:LE\s*TET|NGAY\s*LE|DINH\s*DIEM|FESTIVE|HOLIDAY|NOEL|GIAO\s*THUA|GIANG\s*SINH)\b/.test(lblN) || (Boolean(isPeakHol) && spanDays <= 21);
  const tier = isHolidayExact ? 3 : (hasWeekday ? 2 : 1);
  return { r, tier, hasWeekday, spanDays, isPeakHol, lblN, amount: Number(r?.amount || 0) };
 });
 ranked.sort((a, b) => {
  if (b.tier !== a.tier) return b.tier - a.tier;
  if (b.hasWeekday !== a.hasWeekday) return b.hasWeekday - a.hasWeekday;
  if (a.spanDays !== b.spanDays) return a.spanDays - b.spanDays;
  if (b.isPeakHol !== a.isPeakHol) return b.isPeakHol - a.isPeakHol;
  return a.amount - b.amount;
 });
 const top = ranked[0];
 const sameScope = ranked.filter(x =>
  x.tier === top.tier &&
  x.hasWeekday === top.hasWeekday &&
  x.spanDays === top.spanDays &&
  x.isPeakHol === top.isPeakHol
 );
 const distinctAmounts = new Set(sameScope.map(x => x.amount));
 if (distinctAmounts.size > 1) {
  // Meal-plan tiers (BB vs HB vs AI) at the same date scope are intentional distinct packages, NOT conflicting errors
  const allDistinctMealTiers = sameScope.every(x => isMealPlanTierLabel(x.lblN));
  if (!allDistinctMealTiers) {
   return { conflict: true, rate: null, conflictingRates: sameScope.map(x => x.r) };
  }
 }
 return { conflict: false, rate: top.r, conflictingRates: [] };
}

export function buildPublicQuoteViewModel({
 hotelName = '',
 stars = null,
 address = '',
 province = '',
 roomName = '',
 programTitle = '',
 programKind = '',
 fromDate = '',
 toDate = '',
 nights = 1,
 rooms = 1,
 adults = 2,
 declaredChildren = 0,
 rawChildAges = [],
 rateStatus = 'EXACT',
 roomTotal = 0,
 roomPerNight = 0,
 nightBreakdown = null,
 isVilla = false,
 customClientTotal = 0,
 structuredChildBands = null,
 defaultChildUnit = 'VND/child/night',
 childPolicyLines = [],
 allowChildTextParser = true,
 needsSalesAllotmentCheck = null,
 missingDates = [],
 conflictDates = []
} = {}) {
 // SECURITY BOUNDARY: ViewModel contains ZERO internal CTV/NET/markup fields!
 const safeNights = integer(nights, 1, 31) ? nights : 1;
 const safeRooms = integer(rooms, 1, 30) ? rooms : 1;
 const safeAdults = integer(adults, 1, 200) ? adults : 2;
 const safeDeclaredChildren = Math.max(0, Number.isInteger(Number(declaredChildren)) ? Number(declaredChildren) : 0);
 const needSalesCheck = needsSalesAllotmentCheck !== null
  ? Boolean(needsSalesAllotmentCheck)
  : classifyProgramAllotmentNeed(programTitle, programKind);
 const hasCustomTotal = Number.isSafeInteger(customClientTotal) && customClientTotal > 0;
 const effectiveStatus = hasCustomTotal && rateStatus !== 'CONFLICT' ? 'EXACT' : String(rateStatus || 'NO_RATE_FOR_DATES');

 const childEval = evaluateChildSurcharges({
  declaredChildren: safeDeclaredChildren,
  rawChildAges,
  nights: safeNights,
  structuredBands: structuredChildBands,
  defaultChildUnit,
  policyLines: childPolicyLines,
  allowTextParser: allowChildTextParser
 });

 const validRoomTotal = effectiveStatus === 'EXACT'
  ? (hasCustomTotal ? customClientTotal : (Number.isSafeInteger(roomTotal) && roomTotal > 0 ? roomTotal : 0))
  : 0;
 const validRoomPerNight = validRoomTotal > 0
  ? (Number.isSafeInteger(roomPerNight) && roomPerNight > 0 ? roomPerNight : Math.round(validRoomTotal / (safeRooms * safeNights)))
  : 0;

 const unit = isVilla ? 'villa/đêm' : 'phòng/đêm';
 const unitNoun = isVilla ? 'villa' : 'phòng';

 const fmtMoney = n => Number.isSafeInteger(n) ? new Intl.NumberFormat('vi-VN').format(n) + ' đ' : '';
 const pricingLines = [];
 let showRoomTotal = false;
 let showGrandTotal = false;
 let grandTotal = null;
 let childSurchargeTotal = null;
 let statusNote = '';

 if (effectiveStatus !== 'EXACT' || validRoomTotal <= 0) {
  // Mục 13: thiếu dù 1 đêm, hết hạn hoặc dữ liệu mâu thuẫn -> KHÔNG hiện bất kỳ con số tổng nào!
  showRoomTotal = false;
  showGrandTotal = false;
  grandTotal = null;
  if (effectiveStatus === 'CONFLICT') {
   statusNote = 'Dữ liệu giá có mâu thuẫn cho giai đoạn chọn — vui lòng liên hệ Sales kiểm tra.';
  } else if (effectiveStatus === 'EXPIRED_PROGRAM') {
   statusNote = 'Chương trình đã hết hiệu lực — vui lòng liên hệ Sales kiểm tra bảng giá mới.';
  } else if (effectiveStatus === 'PARTIAL') {
   statusNote = 'Thiếu giá cho một số đêm trong kỳ ở — vui lòng liên hệ Sales kiểm tra.';
  } else {
   statusNote = 'Chưa có giá áp dụng cho giai đoạn chọn — vui lòng liên hệ Sales kiểm tra.';
  }
  pricingLines.push(statusNote);
  if (needSalesCheck) pricingLines.push('Liên hệ Sales kiểm quỹ');
 } else {
  showRoomTotal = true;
  const hasMultiTier = Array.isArray(nightBreakdown) && nightBreakdown.length > 1 && !hasCustomTotal;
  if (hasMultiTier) {
   pricingLines.push('Chi tiết đơn giá theo ngày:');
   for (const seg of nightBreakdown) {
    const segRange = seg.from === seg.to ? seg.from : `${seg.from} – ${seg.to}`;
    const lblStr = seg.label ? ` · ${seg.label}` : '';
    pricingLines.push(`- ${seg.rangeDisplay || segRange} (${seg.nights} đêm${lblStr}): ${fmtMoney(seg.sellingPerNight)}/${unit}`);
   }
  } else if (validRoomPerNight > 0) {
   pricingLines.push(`Đơn giá: ${fmtMoney(validRoomPerNight)}/${unit}`);
  }

  if (childEval.status === 'NONE') {
   showGrandTotal = true;
   grandTotal = validRoomTotal;
   pricingLines.push(`Tiền phòng: ${fmtMoney(validRoomTotal)}`);
   pricingLines.push(`Tổng tiền trọn gói: ${fmtMoney(grandTotal)}`);
  } else if (childEval.status === 'CONFIRMED') {
   childSurchargeTotal = childEval.childSurchargeTotal;
   grandTotal = validRoomTotal + childSurchargeTotal;
   showGrandTotal = true;
   pricingLines.push(`Tiền phòng: ${fmtMoney(validRoomTotal)}`);
   pricingLines.push(`Phụ thu trẻ em: ${childEval.allFree ? '0 đ (Miễn phí theo chính sách)' : fmtMoney(childSurchargeTotal)}`);
   pricingLines.push(`Tổng tiền (đã gồm phụ thu trẻ em): ${fmtMoney(grandTotal)}`);
  } else {
   // Mục 12: Chưa đủ căn cứ tính phụ thu trẻ em -> CHỈ hiện Tiền phòng + Chưa gồm phụ thu trẻ em, nếu có; CẤM gọi là "Tổng tiền trọn gói"!
   showGrandTotal = false;
   grandTotal = null;
   pricingLines.push(`Tiền phòng: ${fmtMoney(validRoomTotal)}`);
   pricingLines.push('Chưa gồm phụ thu trẻ em, nếu có');
  }

  // Mục 13: Tách trực giao kiểm quỹ Sales cho CTKM / Commit 2027 / Commit 2026-Voucher
  if (needSalesCheck) {
   pricingLines.push('Liên hệ Sales kiểm quỹ');
  }
 }

 return {
  hotelName,
  stars,
  address,
  province,
  roomName,
  programTitle,
  programKind,
  fromDate,
  toDate,
  nights: safeNights,
  rooms: safeRooms,
  adults: safeAdults,
  declaredChildren: safeDeclaredChildren,
  childAges: childEval.ages,
  unit,
  unitNoun,
  rateStatus: effectiveStatus,
  showRoomTotal,
  roomTotal: showRoomTotal ? validRoomTotal : null,
  roomPerNight: showRoomTotal ? validRoomPerNight : null,
  childSurchargeStatus: childEval.status,
  childSurchargeTotal,
  childSurchargeAllFree: childEval.allFree,
  childSurchargeBreakdown: childEval.breakdown,
  childSurchargeNote: childEval.note,
  showGrandTotal,
  grandTotal,
  needsSalesAllotmentCheck: needSalesCheck,
  missingDates: Array.isArray(missingDates) ? [...missingDates] : [],
  conflictDates: Array.isArray(conflictDates) ? [...conflictDates] : [],
  statusNote,
  pricingLines
 };
}

export function resolveRoomRatesForStay(roomRates, fromIso, toIso, opts={}){
 const tStart=stamp(fromIso), tEnd=stamp(toIso);
 const len=(tStart!==null&&tEnd!==null)?Math.round((tEnd-tStart)/DAY):0;
 const nights=integer(len,1,31)?Array.from({length:len},(_,i)=>iso(tStart+DAY*i)):[];
 const programTitle=String(opts?.programTitle||'');
 const programKind=String(opts?.programKind||'');
 const needsSalesAllotmentCheck=classifyProgramAllotmentNeed(programTitle, programKind);
 if(opts?.expired===true){
  return {
   status:'EXPIRED_PROGRAM',nights:[],matchedCount:0,totalNights:nights.length,
   missingDates:nights,conflictDates:[],baseTotalPerRoom:0,minNightRate:0,maxNightRate:0,
   isUniformRate:false,segments:[],unit:opts?.isVilla?'VND/villa/night':'VND/room/night',
   needsSalesAllotmentCheck
  };
 }
 const stayPeriodText=String(opts?.stayPeriod||'');
 const stayWindows=extractExplicitWindows(programTitle + '\n' + stayPeriodText);
 const isVilla=Boolean(opts?.isVilla);
 const progYears=[...programTitle.matchAll(/\b(202[5-9])\b/g)].map(x=>Number(x[1]));
 const fallbackProgYear=opts?.fallbackYear||(progYears.length===1?progYears[0]:(progYears.length>1&&new Set(progYears).size===1?progYears[0]:null));
 const rawValid=(Array.isArray(roomRates)?roomRates:[]).filter(r=>
  r&&r.internal!==true&&r.isSupplement!==true&&r.stopSell!==true&&r.cellStatus!=='STOP_SELL'&&r.cellStatus!=='TEXT_BENEFIT'&&
  !isSurchargeColumn(r.colLabel,r)&&integer(r.amount,250000,limit)
 );
 const maxRowAmt=rawValid.reduce((m,r)=>Math.max(m,r.amount),0);
 const validRates=rawValid.filter(r=>{
  const colN=normFold(r.colLabel);
  const isWkndOrHol=r.period?.days==='weekend'||/\b(?:CUOI TUAN|WEEKEND|NGAY LE|HOLIDAY|LE TET|PHU THU|SURCHARGE|T6|T7|THU 6|THU 7)\b/.test(colN);
  if(r.amount<700000&&maxRowAmt>=1100000&&(isWkndOrHol||r.amount<maxRowAmt*0.55))return false;
  return true;
 });
 const prepared=validRates.map(r=>({r,period:resolveRatePeriodWithFallback(r,fallbackProgYear,stayWindows)}));
 const anyHasExplicitPeriods=prepared.some(x=>Array.isArray(x.period?.periods)&&x.period.periods.length>0);
 const isAllYearFlat=!anyHasExplicitPeriods&&prepared.length===1;
 const defaultUnit=isVilla?'VND/villa/night':'VND/room/night';

 const nightResults=[];
 const missingDates=[];
 const conflictDates=[];
 for(const date of nights){
  const t=stamp(date);
  if(isAllYearFlat){
   const r=prepared[0].r;
   nightResults.push({date,matched:true,conflict:false,amount:r.amount,colLabel:r.colLabel||'',seasonLabel:summarizeSeasonLabel(r.colLabel),unit:r.unit||defaultUnit});
   continue;
  }
  const hits=prepared.filter(x=>covers(t,x.period)===true);
  if(!hits.length){
   missingDates.push(date);
   nightResults.push({date,matched:false,conflict:false,amount:null,colLabel:'',seasonLabel:'',unit:defaultUnit});
   continue;
  }
  const resolved=resolveNightRateWithConflictCheck(hits,t);
  if(resolved.conflict){
   conflictDates.push(date);
   nightResults.push({date,matched:false,conflict:true,amount:null,colLabel:'',seasonLabel:'',unit:defaultUnit});
   continue;
  }
  const best=resolved.rate;
  nightResults.push({
   date,
   matched:true,
   conflict:false,
   amount:best.amount,
   colLabel:best.colLabel||'',
   seasonLabel:summarizeSeasonLabel(best.colLabel),
   unit:best.unit||defaultUnit
  });
 }

 const matchedNights=nightResults.filter(x=>x.matched);
 const status=!nights.length?'NO_RATE_FOR_DATES'
  :(conflictDates.length>0?'CONFLICT'
  :(matchedNights.length===nights.length?'EXACT'
  :(matchedNights.length>0?'PARTIAL':'NO_RATE_FOR_DATES')));

 const segments=[];
 for(const n of matchedNights){
  const prev=segments[segments.length-1];
  if(prev&&prev.amount===n.amount&&prev.label===n.seasonLabel&&stamp(n.date)===stamp(prev.to)+DAY){
   prev.to=n.date;
   prev.nights+=1;
  }else{
   segments.push({from:n.date,to:n.date,nights:1,amount:n.amount,label:n.seasonLabel});
  }
 }

 const baseTotalPerRoom=status==='EXACT'?matchedNights.reduce((s,n)=>s+n.amount,0):0;
 const amounts=matchedNights.map(n=>n.amount);
 const minNightRate=amounts.length?Math.min(...amounts):0;
 const maxNightRate=amounts.length?Math.max(...amounts):0;
 const isUniformRate=amounts.length>0&&minNightRate===maxNightRate;
 const unit=matchedNights[0]?.unit||defaultUnit;

 return {
  status,
  nights:nightResults,
  matchedCount:matchedNights.length,
  totalNights:nights.length,
  missingDates,
  conflictDates,
  baseTotalPerRoom,
  minNightRate,
  maxNightRate,
  isUniformRate,
  segments,
  unit,
  needsSalesAllotmentCheck
 };
}

export function quoteStay(hotel, job={}, options={}){
 const allowReference=Boolean(options?.allowReference??job?.allowReference);
 const before=stamp(job.from),end=stamp(job.to),len=before!==null&&end!==null?(end-before)/DAY:0;
 const nights=integer(len,1,31)?Array.from({length:len},(_,i)=>iso(before+DAY*i)):[];
 const params={...job,rooms:job.rooms??1,adults:job.adults??2,childAges:job.childAges??job.ages??[],
  markup:job.markup??job.margin??0,markupMode:job.markupMode??job.marginType??'total'};
 const offers=[],partialOffers=[],issues=[];
 const issue=(code,extras={})=>{
  const help=msg[code]??'Điều kiện giá chưa được xác nhận: '+(clean(code,80)||'cần Sales kiểm tra')+'.';
  const scope=[extras.programTitle,extras.room].filter(Boolean).join(' · ');
  issues.push({code,...extras,message:(scope?scope+': ':'')+(extras.date?'Đêm '+extras.date+': ':'')+help});
 };
 const result=()=>({ok:offers.length>0,nights,offers,partialOffers,issues});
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
  if(isNonRoomProgram(p))continue;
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
    const room=clean(row.room,160);if(!room||isNonRoomRowName(room))continue;
    const context={...program,room};
    const villa=isVillaRoom(room), specialProduct=isCruiseOrCombo(hotel,p,room);
    const hasExplicitOcc=(typeof row.occupancy==='object'&&row.occupancy!==null&&integer(row.occupancy.maxAdults,1,30))||(typeof row.occupancy==='string'&&/\d/.test(row.occupancy));
    const hasExplicitPersonUnit=(row.rates??[]).some(r=>r?.unit==='VND/person/night');
    if(allowReference&&specialProduct&&!hasExplicitOcc&&!hasExplicitPersonUnit){
     issue('SPECIAL_PRODUCT_CHECK',{...context,message:`${programTitle} · ${room}: Du thuyền / combo cần Sales kiểm tra điều kiện riêng.`});
     continue;
    }
    const guestCheck=hasExplicitPersonUnit?true:guests(row,params,allowReference);
    if(guestCheck!==true&&guestCheck!=='EXTRA_CHECK'){issue('OCCUPANCY',context);continue;}
    let surchargeUnconfirmed=guestCheck==='EXTRA_CHECK'||(allowReference&&villa&&!hasExplicitOcc);
    const rowChecks=(row.reviewLocks??[]).flatMap(l=>blocked(l,nights,params,allowReference));
    if(rowChecks.length){for(const c of rowChecks)issue(c.code,{...context,date:c.date});continue;}
    // Rule 2B: Phòng thường -> VND/room/night, Villa -> VND/villa/night tự động; Combo/Voucher -> VND/package
    const defaultUnit=(p.kind==='voucher'||p.kind==='package')?'VND/package':(villa?'VND/villa/night':'VND/room/night');
    // Rule 3A: Chưa ghi đối tượng áp dụng -> mặc định Nội địa / FIT; có ghi riêng giữ nguyên điều kiện riêng
    const rates=(row.rates??[]).filter(r=>{
     if(!r||r.internal===true||r.isSupplement===true||r.cellStatus==='TEXT_BENEFIT'||isSurchargeColumn(r.colLabel,r))return false;
     const rm=r.market??p.market, rs=r.segment??p.segment;
     const effMarket=allowReference?(rm||'domestic'):rm;
     const effSegment=allowReference?(rs||'FIT'):rs;
     return effMarket===params.market&&effSegment===params.segment;
    });
    const progYears=[...String(programTitle||'').matchAll(/\b(202[5-9])\b/g)].map(x=>Number(x[1]));
    const fallbackProgYear=progYears.length===1?progYears[0]:(progYears.length>1&&new Set(progYears).size===1?progYears[0]:null);
    const stayWindows=extractExplicitWindows(String(programTitle||'')+'\n'+String(hotel?.stayPeriod||''));
    const resolveRatePeriod=(rate)=>resolveRatePeriodWithFallback(rate,fallbackProgYear,stayWindows);
    // Detect sibling TEXT_BENEFIT holiday/surcharge columns (e.g. Angel Beach "LỄ TẾT 24/12: Phụ thu 250,000/đêm/phòng")
    const textAddonNotes=[];
    for(const r of (row.rates??[])){
     if(r?.cellStatus==='TEXT_BENEFIT'&&r.displayText&&/PHU THU|SURCHARGE|\d{3}/.test(normFold(r.displayText))){
      const tp=resolveRatePeriod(r);
      const hitNight=nights.find(dt=>covers(stamp(dt),tp)===true);
      if(hitNight){
       surchargeUnconfirmed=true;
       textAddonNotes.push(`${clean(r.colLabel,90)||hitNight}: ${clean(r.displayText,180)}`);
      }
     }
    }
    const rateDates=nights.map(date=>{
     const periodMatches=rates.map(r=>{const rp=resolveRatePeriod(r);return [r,covers(stamp(date),rp),rp];}), match=periodMatches.filter(x=>x[1]===true);
     if(!allowReference&&periodMatches.some(x=>x[1]===null))return {date,code:'PERIOD_INVALID'};
     if(match.length!==1){
      if(match.length>1){
       if(allowReference){
        const validMatch=match.filter(x=>integer(x[0].amount,0,limit)&&x[0].stopSell!==true&&x[0].cellStatus!=='STOP_SELL').map(x=>({r:x[0],period:x[2]}));
        if(validMatch.length){
         const best=pickMostSpecificMatchingRate(validMatch,stamp(date));
         const resolvedUnit=best.unit||(!specialProduct?defaultUnit:'');
         if(nightlyUnit(resolvedUnit)||packageUnit(resolvedUnit))return {date,r:best,unit:resolvedUnit};
        }
       }
       return {date,code:'OVERLAPPING_RATES'};
      }
      return {date,code:periodMatches.some(x=>x[1]===null)?'PERIOD_INVALID':'MISSING_NIGHT'};
     }
     const r=match[0][0];
     if(r.stopSell===true||r.cellStatus==='STOP_SELL')return {date,code:'STOP_SELL'};
     const locks=(r.reviewLocks??[]).flatMap(l=>blocked(l,[date],params,allowReference));
     if(locks.length)return {date,code:locks[0].code};
     const resolvedUnit=r.unit||(allowReference&&!specialProduct?defaultUnit:'');
     if(!integer(r.amount,0,limit)||r.cellStatus&&!['PRICE','FREE','EXPLICIT_ZERO'].includes(r.cellStatus)||
       (r.amount===0&&!['FREE','EXPLICIT_ZERO'].includes(r.cellStatus))||(!nightlyUnit(resolvedUnit)&&!packageUnit(resolvedUnit)))return {date,code:'PRICE_INVALID'};
     return {date,r,unit:resolvedUnit};
    });
    const validNights=rateDates.filter(x=>!x.code);
    if(rateDates.some(x=>x.code)){
     // Rule 4A: Nếu có ít nhất 1 đêm hợp lệ -> vẫn hiện giá từng đêm hợp lệ, đêm thiếu ghi "Cần kiểm tra giá", CHƯA cộng tổng cả chuyến!
     if(allowReference&&validNights.length>0){
      const includes=textLines(p.includes), conditions=textLines(p.conditions), children=textLines(p.children), surcharges=[...textLines(p.surcharges), ...textAddonNotes];
      partialOffers.push({
       ...context,programIndex,tableIndex,roomIndex,programKind:p.kind,unit:validNights[0].unit,isReference,partial:true,hasTotal:false,
       customerTotal:null,ctvTotal:null,surchargeUnconfirmed:true,includes,conditions,children,surcharges,
       nights:rateDates.map(x=>x.code?{date:x.date,needsCheck:true,label:'Cần kiểm tra giá',customerPrice:null,perUnitCustomer:null}:{date:x.date,needsCheck:false,perUnitBase:x.r.amount,perUnitCustomer:x.r.amount+(totalMode?0:params.markup),base:x.r.amount*params.rooms,ctv:x.r.amount*params.rooms,customer:x.r.amount*params.rooms+(totalMode?0:params.markup*params.rooms),customerPrice:x.r.amount*params.rooms+(totalMode?0:params.markup*params.rooms)})
      });
     }
     for(const n of rateDates.filter(x=>x.code))issue(n.code,{...context,date:n.date});continue;
    }
    const unit=rateDates[0].unit;
    if(!rateDates.every(x=>x.unit===unit)){issue('PRICE_INVALID',context);continue;}
    const includes=textLines(p.includes), conditions=textLines(p.conditions), children=textLines(p.children), surcharges=[...textLines(p.surcharges), ...textAddonNotes];
    const base={...context,programIndex,tableIndex,roomIndex,programKind:p.kind,unit,isReference,includes,conditions,children,surcharges};
    if(packageUnit(unit)){
     const r=rateDates[0].r, duration=r.packageNights??row.packageNights??p.packageNights;
     if(!integer(duration,1,31)||len!==duration||!rateDates.every(x=>x.r===r)){issue('PACKAGE_LENGTH',context);continue;}
     if(params.childAges.length||p.mandatoryFees?.length||row.mandatoryFees?.length||!totalMode&&params.markup>0||
       (unit==='VND/package'&&params.rooms!==1)){issue('PACKAGE_SCOPE',context);continue;}
     if(p.packagePrice!=null&&p.packagePrice!==r.amount){issue('PRICE_INVALID',context);continue;}
     const ctvTotal=r.amount*params.rooms,markupTotal=params.markup;
     offers.push({...base,packageNights:duration,nights:[],ctvTotal,markupTotal,marginTotal:markupTotal,
      customerTotal:ctvTotal+markupTotal,surchargeUnconfirmed:false,appliedPolicy:[]});continue;
    }
    const rules=row.childFee?.bands??row.childRules??p.childFee?.bands??p.childRules;
    const defaultChildUnit=row.childFee?.unit??p.childFee?.unit;
    const fees=row.mandatoryFees??p.mandatoryFees??[];
    if(!Array.isArray(fees)||fees.some(f=>!Array.isArray(f?.dates)||!f.dates.length||f.dates.some(d=>stamp(d)===null))){
     issue('GALA_REQUIRED',context);continue;
    }
    const applied=new Set(), lineItems=[];
    if(guestCheck==='EXTRA_CHECK')applied.add('Giá phòng cơ bản cho 2 người lớn/phòng · Chưa gồm phụ thu thêm người hoặc giường phụ cần xác nhận.');
    if(allowReference&&villa&&!hasExplicitOcc)applied.add('Hạng Villa chưa ghi số khách tiêu chuẩn · Chưa gồm phụ thu thêm người cần xác nhận với Sales.');
    for(const note of textAddonNotes)applied.add(note);
    let fail=false;
    for(const [i,{date,r}] of rateDates.entries()){
     let supplement=0;
     for(const age of params.childAges){
      const applicable=Array.isArray(rules)?rules.filter(b=>integer(b?.minAge,0,17)&&integer(b?.maxAge,b.minAge,17)&&
        age>=b.minAge&&age<=b.maxAge):[];
      if(applicable.length!==1||!integer(applicable[0].amount,0,limit)||(applicable[0].unit??defaultChildUnit)!=='VND/child/night'){
       if(allowReference){
        surchargeUnconfirmed=true;
        applied.add('Trẻ '+age+' tuổi: Chưa gồm phụ thu cần xác nhận với Sales.');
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
     const multiplier=unit==='VND/person/night'?params.adults:params.rooms;
     const markup=totalMode?Math.floor(params.markup/len)+(i<params.markup%len?1:0):params.markup*multiplier;
     const amount=r.amount*multiplier,ctv=amount+supplement, customer=ctv+markup;
     const perUnitCustomer=r.amount+(totalMode?0:params.markup);
     if(!Number.isSafeInteger(customer)){issue('PRICE_INVALID',{...context,date});fail=true;break;}
     lineItems.push({date,base:amount,perUnitBase:r.amount,perUnitCustomer,rooms:multiplier,supplement,ctv,customer,customerPrice:customer,guestTotal:customer,markup});
    }
    if(fail)continue;
    const sum=k=>lineItems.reduce((s,n)=>s+n[k],0);
    // Rule 5A: Phân biệt tổng tiền phòng cơ bản (khi chưa rõ phụ thu) với tổng đầy đủ
    offers.push({...base,nights:lineItems,ctvTotal:sum('ctv'),markupTotal:sum('markup'),marginTotal:sum('markup'),
       customerTotal:sum('customer'),surchargeUnconfirmed,
       totalLabel:surchargeUnconfirmed?'Tổng tiền phòng cơ bản (Chưa gồm phụ thu cần xác nhận)':'Tổng giá báo khách',
       appliedPolicy:[...applied]});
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
 const unitTxt=offer.unit==='VND/villa/night'?'/villa/đêm':offer.unit==='VND/person/night'?'/khách/đêm':'/phòng/đêm';
 const text=[...(hotel.demo?['BẢN THỬ · KHÔNG GỬI KHÁCH']:[]),title,room+' · '+job.rooms+(offer.unit==='VND/villa/night'?' villa':' phòng'),
   'Nhận '+job.from+' · trả '+job.to+' · '+(offer.packageNights??offer.nights.length)+' đêm'];
 if(offer.packageNights)text.push('Gói trọn kỳ '+offer.packageNights+' đêm.');
 else for(const n of offer.nights)text.push(n.date+': '+fmt(n.perUnitCustomer??n.customerPrice)+unitTxt);
 const qtyHint=(!offer.packageNights&&job.rooms>1)?' ('+job.rooms+(offer.unit==='VND/villa/night'?' villa':' phòng')+' × '+offer.nights.length+' đêm)':'';
 text.push((offer.surchargeUnconfirmed?'Tổng tiền phòng cơ bản':'Tổng giá báo khách')+qtyHint+': '+fmt(offer.customerTotal));
 if(offer.surchargeUnconfirmed)text.push('Lưu ý: Chưa gồm phụ thu cần xác nhận.');
 const included=textLines(offer.includes), extras=textLines(offer.appliedPolicy);
 if(included.length)text.push('Bao gồm:',...included);
 if(extras.length)text.push('Phụ thu đã áp dụng:',...extras);
 return text.concat(QUOTE_CLOSING).join('\n');
}
