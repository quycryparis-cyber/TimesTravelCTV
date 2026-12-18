import {siteFetch, demoHotelIndex, demoRecords} from './demo-api.js?v=04-pages-77';
import {buildPublicQuoteViewModel, classifyProgramAllotmentNeed} from '../src/PricingEngine.js';
import {exportStayQuotePdf, formatQuotePdfFilename} from '../src/views/QuotePdfBuilder.js';
import {mountComboQuoteView} from '../src/views/ComboQuoteView.js';

function portalNeedsSalesCheck(rowOrTitle, kind=''){
 if(typeof rowOrTitle==='string')return classifyProgramAllotmentNeed(rowOrTitle, kind);
 if(!rowOrTitle||typeof rowOrTitle!=='object')return false;
 const title=[rowOrTitle.programTitle,rowOrTitle.label,rowOrTitle.title].filter(Boolean).join(' ');
 const inferredKind=kind||(rowOrTitle.rule?'promotion':(rowOrTitle.key?.startsWith('marriott-')||rowOrTitle.key?.startsWith('emp-')?'commit':''));
 return classifyProgramAllotmentNeed(title, inferredKind);
}

const snapshot=[];
const hotelIndex=demoHotelIndex;
const seasonal=[];
const advancedQuotes=[];
const salesHold=()=>null; const salesHolds={};
function quoteNightOffset(s,i){return new Date(Date.parse(s)+i*86400000).toISOString().slice(0,10);}
function evaluateReviewedQuote(r,v,now=Date.now()){
 const n=Math.round((Date.parse(v.co)-Date.parse(v.ci))/86400000);
 if(!Number.isInteger(n)||n<1||n>31||v.ci>r.end||v.co<=r.start)return null;
 const nights=Array.from({length:n},(_,i)=>{
  const date=quoteNightOffset(v.ci,i);
  const window=r.periods.find(t=>date>=t.from&&date<=t.to);
  const q=new Date(date+'T00:00:00Z').getUTCDay();
  const holiday=window?.min??0;
  const p=window?.prices.length===3?window.prices[q===6?2:q===5?1:0]:
          window?.prices.length===2?window.prices[q===6?1:0]:window?.prices[0];
  return {date,price:p??null,label:holiday?window.label:window?.prices.length>1?(q===6?'Thứ Bảy':q===5&&window.prices.length===3?'Thứ Sáu':'Trong tuần'):window?.label,min:holiday};
 });
 const min=Math.max(...nights.map(x=>x.min));
 let reason='',supp=0;
 const baseMax=r.maxAdults??2;
 const checked=Date.parse(r.checkedAt);
 if(now>=checked+7*86400000)reason='Bảng giá đã quá 7 ngày kể từ lúc rà; cần Times kiểm tra lại.';
 else if(v.market==='inbound'&&!r.inbound)reason='Gói này chỉ báo tự động cho khách nội địa.';
 else if(v.market==='inbound'&&r.inbound==='confirm')reason='Times cần xác nhận thị trường áp dụng trước khi dùng giá này.';
 else if(nights.some(x=>x.price===null))reason='Có đêm ngoài giai đoạn đã kiểm hoặc trùng lễ cần xác nhận.';
 else if(n<min)reason='Giai đoạn này yêu cầu tối thiểu '+min+' đêm.';
 else if(v.adults>baseMax*v.units||v.adults<v.units)reason='Cần kiểm tra cách xếp khách và phụ thu.';
 else if(v.kids&&(!Array.isArray(v.ages)||v.ages.length!==v.kids||v.ages.some(x=>!Number.isInteger(x)||x<0||x>17)))reason='Chọn tuổi từng trẻ vào ngày nhận phòng.';
 else if(v.kids){
  if(v.units!==1||v.adults!==2||v.kids!==1||!Number.isInteger(r.freeChildUnder))reason='Cần Times xác nhận sức chứa và phụ thu trẻ em.';
  else if(v.ages[0]>=r.freeChildUnder)reason='Độ tuổi này cần Times kiểm tra phụ thu hoặc giường phụ.';
 }
 return {nights,reason,supp,total:reason?null:nights.reduce((a,x)=>a+x.price,0)*v.units+supp,min};
}

// Conservative estimate from a displayed source rate table. Not a booking quote.
// Unsupported or overlapping columns are never inferred from price, order or season name.
const refNorm=x=>String(x??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/[–—−]/g,'-');
const REF_DAY=86400000;
const REF_RANGE=/(\d{1,2})(?:\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{2}|\d{4}))?)?\s*-\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(20\d\d|\d\d)(?!\d)/g;
function refDay(d,m,y){y=Number(y);if(y<100)y+=2000;d=Number(d);m=Number(m);if(y<2026||y>2032||m<1||m>12||d<1||d>31)return null;const t=Date.UTC(y,m-1,d),x=new Date(t);return x.getUTCMonth()===m-1&&x.getUTCDate()===d?t:null;}
function refRanges(label){
 const s=refNorm(label);const ranges=[];let invalid=false;
 const rest=s.replace(REF_RANGE,(_,a,b,c,d,e,f)=>{
  const from=refDay(a,b??e,c??f),to=refDay(d,e,f);
  if(from===null||to===null||from>to||to-from>370*REF_DAY)invalid=true;else ranges.push([from,to]);
  return ' ';
 });
 if(/\b\d{1,2}\s*\/\s*\d{1,2}\b/.test(rest))invalid=true;
 return {ranges,rest,invalid};
}
function refWeek(label){
 const s=refNorm(label);const tokens=Array.from(s.matchAll(/\b(chu nhat|cn|thu\s*[2-7]|t[2-7]|thu bay|thu sau)\b/g),m=>({x:m[0].replace(/\s/g,''),start:m.index,end:m.index+m[0].length}));
 const day=x=>x==='cn'||x==='chunhat'?0:x==='thubay'?6:x==='thusau'?5:Number(x.at(-1))-1;
 if(!tokens.length)return /\b(?:cuoi tuan|trong tuan|ngay thuong|weekday|weekend|fri|sat|sun|mon)\b/.test(s)?null:[0,1,2,3,4,5,6];
 if(tokens.length>2)return null;
 if(tokens.length===1)return [day(tokens[0].x)];
 const [a,b]=tokens,l=day(a.x),r=day(b.x),sep=s.slice(a.end,b.start).trim();
 if(['va','&',',','/','+'].includes(sep))return [l,r];
 if(!/^(?:-|den|toi)$/.test(sep))return null;
 const days=[l];while(days.at(-1)!==r&&days.length<7)days.push((days.at(-1)+1)%7);
 return days;
}
function refMarket(text){
 const s=refNorm(text);
 const all=/\ball markets?\b|tat ca (?:cac )?thi truong|toan bo (?:cac )?thi truong|moi thi truong/.test(s);
 const vn=/\bnoi dia\b|\bdomestic\b|quoc tich viet nam|quoc tich vn|thi truong viet nam|khach viet nam/.test(s);
 const foreign=/\binbound\b|quoc te|nuoc ngoai|trung quoc|han quoc/.test(s);
 if(/ngoai tru|phu thu|khong ap dung|chi ap dung|truong hop/.test(s))return null;
 if(all)return 'all';if(vn&&!foreign)return 'domestic';if(foreign&&!vn&&/^(thi truong[: ]*)?inbound\s*$/.test(s.trim()))return 'inbound';return null;
}
const refTooConditional=/\b(?:combo|package|goi|khuye?n mai|promotion|flash sale|stay pay|tang dem|mien phi dem|phu thu|surcharge|khong ap dung|ngoai tru|dat truoc|tra truoc|khong hoan|non.refund|non.cancellable|stop.sell|booking code|close.out|blackout|tuy ngay|theo yeu cau|yeu cau (?:an|thanh toan)|phai dat|cod)\b/;
const refMin=s=>{
 const m=Array.from(s.matchAll(/(?:toi thieu|min(?:imum)?)\s*(?:luu tru\s*)?(\d{1,2})\s*(?:dem|nights?)\b/g),x=>Number(x[1]));
 if(/toi thieu|minimum/.test(s)&&!m.length)return null;
 return Math.max(1,...m);
};
function refBooking(record,title,now){
 const s=refNorm(title),m=s.match(/thoi gian dat(?: phong)?\s*:\s*([^\n|]+)/);
 const raw=m?.[1]??record.booking??'';
 const clean=refNorm(raw).trim();
 if(!clean||/^(?:tuy chuong trinh|theo tung chuong trinh ben duoi|dang cap nhat)$/.test(clean))return false;
 if(/^den khi co thong bao moi$/.test(clean))return true;
 const x=refRanges(clean);
 if(!x.invalid&&x.ranges.length===1)return x.ranges[0][0]<=now&&now<=x.ranges[0][1];
 const z=clean.match(/^(?:tu )?(?:nay|now|hom nay)\s*(?:den|cho den|-)(?:\s*-)?\s*(\d{1,2})\/(\d{1,2})\/(20\d{2})$/);
 return !!z&&Number.isFinite(refDay(z[1],z[2],z[3]))&&now<=refDay(z[1],z[2],z[3]);
}
function refStay(title,record){
 const s=refNorm(title),m=s.match(/thoi gian luu tru\s*:\s*([^\n|]+)/);
 const a=refRanges(m?.[1]??title);
 if(!a.invalid&&a.ranges.length===1&&!/thoi gian dat/.test(s))return a.ranges;
 if(m&&!a.invalid&&a.ranges.length===1)return a.ranges;
 // Only inherit a single explicit tab-wide period when the program has no dates of its own.
 const b=refRanges(record.stay);
 return !a.invalid&&a.ranges.length===0&&!b.invalid&&b.ranges.length===1?b.ranges:[];
}
function refHoliday(label){return /(?:^|\W)(?:le(?:\s*[\/ ]\s*tet)?|tet|holiday|ngay dac biet)(?:\W|$)/.test(refNorm(label));}
function refColumn(header,fallback){
 const x=refRanges(header),s=x.rest.trim(),week=refWeek(s),min=refMin(s);
 if(x.invalid||refTooConditional.test(s)||min===null||min>31||week===null)return null;
 // Do not treat a package total, an unspecified holiday, or conditional pricing as an ordinary night.
 if(/\b\d\s*n\s*\d\s*d\b|\b\d+\s*(?:dem|nights?)\b/.test(s.replace(/(?:toi thieu|min(?:imum)?)\s*(?:luu tru\s*)?\d+\s*(?:dem|nights?)\b/g,'')))return null;
 if(!x.ranges.length&&(refHoliday(header)||/le tet|cac giai doan con lai|tu ngay|thang\s+\d/i.test(s)))return null;
 const ranges=x.ranges.length?x.ranges:fallback;
 if(!ranges.length)return null;
 return {ranges,week,min,holiday:refHoliday(header),header};
}
function computeReferenceEstimate(record,v,asOf,now=Date.now()){
 const empty=reason=>({programs:[],reason});
 if(salesHold(record?.gid))return empty(salesHold(record.gid));
 const t=Date.parse(asOf);
 if(!Number.isFinite(t)||now>=t+7*REF_DAY||t>now+5*60*1000)return empty('Bảng tham khảo đã quá hạn rà; cần đọc lại file Chuẩn.');
 const ci=Date.parse(v.ci),co=Date.parse(v.co),n=(co-ci)/REF_DAY;
 if(!Number.isInteger(n)||n<1||n>31)return empty('Chọn kỳ ở từ 1 đến 31 đêm.');
 if(v.kids||!Number.isInteger(v.units)||v.units<1||v.units>5||v.adults!==2*v.units)return empty('Bản ước tính hiện chỉ tính 2 người lớn/phòng, không có trẻ em. Cần Times kiểm tra cách xếp khách và phụ thu.');
 const today=Math.floor((now+7*3600000)/REF_DAY)*REF_DAY;
 if(ci<today)return empty('Ngày nhận phòng đã qua; chọn kỳ ở mới.');
 if(record.gid===1490964273){
  // Panama contract 2026, A11:G21. December is regular except the New Year's Eve peak.
  const table=record.tables?.[0];
  if(record.sourceDigest!=='e1a515d337c9f72a4310c104ae6ea17b3b06f0db9a5195a722b209637ef6503d'||
     record.tables?.length!==1||table?.title!=='HỢP ĐỒNG 2026'||table.columns?.[2]!=='MÙA THƯỜNG\nTHÁNG 3,4,5,9,10,11,12'){
   return empty('Bảng hợp đồng Panama cần được đối chiếu lại.');
  }
  if(v.market!=='domestic'||v.units!==1||ci<Date.UTC(2026,11,1)||co>Date.UTC(2026,11,31)){
   return empty('Kỳ đã kiểm tại Panama áp dụng cho một phòng, hai người lớn nội địa, các đêm thường trong tháng 12/2026 đến hết đêm 30/12.');
  }
  // Project only the reviewed room and occupancy rows into the common nightly calculator.
  const standardRows=table.rows.filter(row=>row[1]==='2 người lớn'&&row[0]!=='SUPERIOR TWIN').map(row=>row.slice(0,3));
  const standardColumns=[table.columns[0],table.columns[1],'01/12/2026 - 30/12/2026'];
  record={...record,tables:[{...table,columns:standardColumns,rows:standardRows}]};
 }
 if(record.gid===1741534198){
  const closedNight=['2026-12-25','2027-02-08'].find(day=>v.ci<=day&&day<v.co);
  if(closedNight)return empty('Dela Coupole đóng phòng đêm '+closedNight.split('-').reverse().join('/')+'. Vui lòng chọn kỳ ở khác.');
 }
 if(record.reviewedStayTable){
  const table=record.tables.find(t=>t.title===record.reviewedStayTable);
  if(!table||v.market!=='domestic'||v.ci<'2027-01-01'||v.co>'2027-03-01')return empty('Ngoài kỳ TOP ACCOUNT nội địa đã kiểm.');
  const nights=Array.from({length:n},(_,i)=>new Date(ci+i*REF_DAY).toISOString().slice(0,10));
  const isHoliday=d=>d<='2027-01-02'||(d>='2027-02-08'&&d<='2027-02-10');
  if(n<2&&nights.some(d=>isHoliday(d)&&d!=='2027-02-10'))return empty('Ngày lễ này yêu cầu tối thiểu 2 đêm.');
  const estimates=table.rows.flatMap(row=>{
   const priced=nights.map(date=>{const weekend=[5,6].includes(new Date(date).getUTCDay());return {date,price:row[isHoliday(date)?3:weekend?2:1]};});
   if(priced.some(x=>!Number.isInteger(x.price)||x.price<=0))return [];
   return [{room:row[0],total:priced.reduce((a,x)=>a+x.price,0)*v.units,nights:priced,options:[]}];
  });
  return estimates.length?{programs:[{title:table.title,estimates}],reason:''}:empty('Thiếu giá cho kỳ này.');
 }
 // Reviewed against the contract in the Citadines Bayfront tab, rows 6–25.
 // The February/March nights omitted from the two price columns have no rate.
 const citadines=record.gid===102802815;
 if(citadines&&record.sourceDigest!=='2f34ebcaca9fa02df29aa56f0986bdcdd5f1b891ac7f6a8d3011348b66bf28f5')
  return empty('Bảng giá đã thay đổi; cần đối chiếu lại điều kiện hợp đồng.');
 const outcomes=[];const blockedMinimums=[];let sawMarket=false,sawBooking=false;
 for(const g of record.tables??[]){
  const title=refNorm(g.title),headings=g.columns??[];
  const programMarket=refMarket(title)??(/thi truong:|\binbound\b|quoc te|quoc tich|khach noi dia|all markets?|allmarket/.test(title)?null:refMarket(record.market));
  if(!programMarket||!(programMarket==='all'||programMarket===v.market))continue;
  sawMarket=true;
  if(!refBooking(record,g.title,today))continue;
  sawBooking=true;
  // Stricter eligibility for source snapshots: no promotion bundles, special title-level constraints,
  // split markets within price columns, or titles that carry an unhandled exception.
  const titleRules=title.replace(/thoi gian dat(?: phong)?\s*:\s*[^\n|]+/g,'');
  const citadinesContract=citadines&&g.title==='HỢP ĐỒNG 2026 -2027\nLễ tết yêu cầu tối thiểu 2 đêm';
  if(citadines&&!citadinesContract)continue;
  if(!citadinesContract&&(refTooConditional.test(titleRules)||/toi thieu|rang buoc|khong tra phong|khong nhan phong/.test(titleRules)))continue;
  const columns=headings.flatMap((h,i)=>i>0&&g.rows.some(row=>Number.isInteger(row[i]))?[[i,h]]:[]);
  const fallback=refStay(g.title,record);
  // The first holiday in this table falls in the only January of its stated season.
  const pullman=record.gid===1436249252&&g.title==='CHƯƠNG TRÌNH LEISURE FIT PROPOSAL 2026'&&record.stay==='01/09/2026 – 31/03/2027';
  const pullmanHeaders={
   'GIAI ĐOẠN GIÁ\n01/09/2026 – 31/03/2027 · TRONG TUẦN\n(CN - Thứ 6)':'01/09/2026 - 31/03/2027 · CN - T6',
   'GIAI ĐOẠN GIÁ\n01/09/2026 – 31/03/2027 · CUỐI TUẦN\n(Thứ Bảy)':'01/09/2026 - 31/03/2027 · T7',
   'LỄ/TẾT\n(01–02/01; 06–13/02/2027)':'Lễ/Tết 01/01/2027 - 02/01/2027 và 06/02/2027 - 13/02/2027'
  };
  const reviewed=pullman&&columns.length===3&&columns.every(([,h])=>Object.hasOwn(pullmanHeaders,h));
  const citadinesHeaders={
   '01.11.26-31.12.26\n\n03.01.27-31.01.27':'01/11/2026 - 31/12/2026, 03/01/2027 - 31/01/2027',
   '01.01.27-02.01.27\n\n05-11.02.2027':'Lễ 01/01/2027 - 02/01/2027, 05/02/2027 - 11/02/2027, tối thiểu 2 đêm'
  };
  if(citadinesContract&&(columns.length!==2||!columns.every(([,h])=>Object.hasOwn(citadinesHeaders,h))))continue;
  const reviewedHeaders=citadinesContract?citadinesHeaders:reviewed?pullmanHeaders:null;
  const parsed=columns.map(([i,h])=>[i,refColumn(reviewedHeaders?reviewedHeaders[h]:h,fallback)]);
  if(!parsed.length||parsed.some(([,x])=>!x)||columns.some(([,h])=>/\binbound\b|quoc te|trung quoc|han quoc/.test(refNorm(h))))continue;
  // A single verified price column per night or one explicit holiday overriding one normal rate.
  const choices=Array.from({length:n},(_,i)=>{
   const day=ci+i*REF_DAY,d=new Date(day).getUTCDay();
   const active=parsed.filter(([,c])=>c.week.includes(d)&&c.ranges.some(([a,b])=>day>=a&&day<=b));
   const hol=active.filter(([,c])=>c.holiday),regular=active.filter(([,c])=>!c.holiday);
   const hit=hol.length===1&&regular.length<=1?hol[0]:hol.length===0&&regular.length===1?regular[0]:null;
   return hit?{i:hit[0],iso:new Date(day).toISOString().slice(0,10),label:hit[1].header,min:hit[1].min}:null;
  });
  if(choices.some(x=>x===null))continue;
  const min=Math.max(...choices.map(x=>x.min));
  if(n<min){blockedMinimums.push(min);continue;}
  if(citadinesContract&&min===2&&choices.filter(choice=>choice.min===2).length<2)
   return empty('Kỳ ở chỉ có một đêm trong giai đoạn lễ; cần Times xác nhận điều kiện tối thiểu của hợp đồng.');
  const occ=headings.findIndex((h,i)=>i>0&&/so khach|suc chua|occupancy|pax/.test(refNorm(h)));
  const estimates=g.rows.flatMap(row=>{
   if(!row[0]||/phu thu|surcharge|extra bed|giuo?ng phu|tre em|pick.up|buffet|phu phi|mandatory|dich vu/i.test(refNorm(String(row[0]).split(/\n/)[0])))return [];
   const o=occ>=0?refNorm(row[occ]):'';
   if(o&&!/(?:\b0?2\s*(?:a|nl|khach|nguoi lon|adults?)\b|\b0?2\s*(?:a|nl)\d|\btoi da\s*[3-9]\s*(?:khach|nguoi lon|adults?)\b)/.test(o))return [];
   const nights=choices.map(c=>({date:c.iso,label:c.label,price:row[c.i]}));
   if(nights.some(x=>!Number.isInteger(x.price)||x.price<100000||x.price>1e8))return [];
   const total=nights.reduce((a,x)=>a+x.price,0)*v.units;
   // Options below are only for explicitly mapped, reviewed rules tied to this exact
   // BB table. Keep standalone: zero inferred promotion applicability or stacking.
   const options=(record.offers??[]).flatMap(offer=>{
    if(offer.baseTitle!==g.title||v.ci<offer.ciFrom||v.co>offer.coThrough||!o||v.market!=='domestic')return [];
    if(offer.kind==='early'){
     const tier=offer.tiers?.find(([days])=>ci-today>=days*REF_DAY);
     return tier?[{title:'Đặt sớm '+tier[0]+' ngày · giảm '+tier[1]+'%',total:Math.round(total*(100-tier[1])/100),conditions:offer.conditions}]:[];
    }
    if(offer.kind==='long'&&n===offer.stayNights)return [{title:offer.title,total:total-nights.at(-1).price*v.units,conditions:offer.conditions}];
    return [];
   });
   return [{room:row[0],total,nights,occupancyChecked:Boolean(o),options}];
  });
  if(estimates.length)outcomes.push({title:g.title||'Bảng giá theo giai đoạn',estimates});
 }
 // Keep programs separate; never apply the minimum across different programs.
 return outcomes.length?{programs:outcomes,reason:''}:empty(blockedMinimums.length?'Bảng giá khớp kỳ này yêu cầu ít nhất '+Math.min(...blockedMinimums)+' đêm.':
  !sawMarket?'Chưa xác định được bảng giá cho thị trường đã chọn.':
  !sawBooking?'Chưa xác nhận được thời hạn nhận đặt của bảng giá cho thị trường đã chọn.':
  'Chưa ghép được đủ giá cho từng đêm mà không trùng giai đoạn hoặc vướng điều kiện riêng.');
}

// Classify labels already present in the approved pricebook; no text generation or price inference.
const PROGRAM_ORDER=['promotion','commit','package','contract','other'];
const PROGRAM_LABELS={promotion:'Promotion / Ưu đãi',commit:'Commit',package:'Gói nghỉ',contract:'Hợp đồng',other:'Bảng giá khác'};
function classifyProgram(table){
 const norm=s=>String(s??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d');
 const title=norm(table.title),cols=(table.columns??[]).slice(1).map(norm);
 const labels=[['promotion',/\b(?:promotion|promo|uu dai|khuyen mai|flash sale|early bird|early booking|stay pay|long stay)\b/],['commit',/\b(?:commit(?:ment)?|gia om|quy om)\b/],['package',/\b(?:combo|package|goi phong|goi nghi|\d+n\s*\d+d)\b/],['contract',/\b(?:hop dong|contract)\b/]];
 const found=labels.flatMap(([k,re])=>re.test(title)||cols.some(t=>re.test(t))?[k]:[]);
 return found.length?found:['other'];
}


function evaluateScopedQuote(){return null}
let stockIndex=[];
let currentRates={};
let loadedRateAt=0,rateMode='';
const RATE_MAX_AGE=3*60*60*1000;
const ratesFresh=(now=Date.now())=>loadedRateAt>0&&loadedRateAt<=now+5*60*1000&&now-loadedRateAt<RATE_MAX_AGE;
let sourceEntries=[];
let standardRequest=0;
let stockSourceAt=0,inventoryReadNumber=0,stockReadFailed=false,stockAccessDenied=false;
let stockPriceContext='';
const stockSeenPrices=new Map();
let stockExpires=Date.parse('2026-12-11T12:20:00Z');
const el=id=>document.getElementById(id);
function syncDateUI(){for(const name of ['ci','co'])el(name+'-vn').textContent=el(name).value?fmt(el(name).value):'Chọn ngày';}
for(const name of ['ci','co'])el(name).addEventListener('input',syncDateUI);
const logoImage=el('brand-image');
const showLogo=()=>{if(logoImage?.naturalWidth>0&&el('brand-lockup')?.classList)el('brand-lockup').classList.add('logo-ready');};
if(logoImage?.complete)showLogo();else logoImage?.addEventListener('load',showLogo);

const norm=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').trim();
const money=n=>new Intl.NumberFormat('vi-VN').format(n)+' đ';
const fmt=s=>s.split('-').reverse().join('/');
const fmtStamp=s=>new Intl.DateTimeFormat('vi-VN',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(s));
const day=86400000; const nDays=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/day);
const dateAt=(a,i)=>new Date(Date.parse(a)+i*day).toISOString().slice(0,10);
const vals=()=>({query:el('query').value,ci:el('ci').value,co:el('co').value,units:Number(el('units').value)||1,adults:Number(el('adults').value)||2,kids:Number(el('kids').value)||0,market:el('market').value||'domestic',ages:Array.from({length:Number(el('kids').value)||0},(_,i)=>{const v=el('age-'+i)?.value;return v===''||v==null?null:Number(v);})});
function updateAgeFields(){
 const n=Number(el('kids').value)||0,pl=el('age-fields');
 const old=Array.from({length:4},(_,i)=>el('age-'+i)?.value??'');
 pl.hidden=!n;
 pl.innerHTML=Array.from({length:n},(_,i)=>'<label class="field">Tuổi trẻ '+(i+1)+' khi nhận phòng<select required id="age-'+i+'"><option value="">Chọn tuổi</option>'+Array.from({length:18},(_,j)=>'<option value="'+j+'">'+(j===0?'Dưới 1 tuổi':j+' tuổi')+'</option>').join('')+'</select></label>').join('');
 for(let i=0;i<n;i++)if(el('age-'+i))el('age-'+i).value=old[i];
}
function stayFields(v){return JSON.stringify([v.ci,v.co,v.units,v.adults,v.kids,v.market,v.ages??[]]);}
function stayFormMessage(applied){
 const form=vals();
 if(form.kids&&form.ages.some(age=>age===null))return 'Chọn tuổi của từng trẻ tại ngày nhận phòng rồi bấm Tra giá.';
 return stayFields(form)!==stayFields(applied)?'Thông tin kỳ ở hoặc khách vừa thay đổi. Bấm Tra giá để xem kết quả theo lựa chọn hiện tại.':'';
}
function guestText(v){return v.units+' phòng/căn · '+v.adults+' người lớn'+(v.kids?' · '+v.kids+' trẻ em':'');}
function refreshGuest(){const v=vals();el('guest-summary').textContent=guestText(v)+(v.market==='inbound'?' · Inbound':'');}
el('kids').addEventListener('change',()=>{updateAgeFields();refreshGuest();});
for(const name of ['adults','units','market'])el(name).addEventListener('change',refreshGuest);


let selected=vals();
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function checkStock(item,ci,co,units,now=Date.now()){
 const n=nDays(ci,co);if(!item||!Number.isInteger(n)||n<1||n>31)return null;
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 const nights=Array.from({length:n},(_,i)=>{const date=dateAt(ci,i),row=item.nights[date];const qty=now>=stockExpires||!row||today>=row.release?null:row.stop?0:row.qty;return {date,qty};});
 const count=nights.some(x=>x.qty===null)?null:Math.min(...nights.map(x=>x.qty));
 return {count,nights,missing:nights.filter(x=>x.qty!==null&&x.qty<units),unknown:nights.filter(x=>x.qty===null)};
}
const scopedDirectory=[]; // Filled from the reviewed program registry at build time.
let avanaGuestApproval=null;
function avanaPartyKey(v){return JSON.stringify([v.query,stayFields(v)]);}
function clearAvanaApproval(){
 if(!avanaGuestApproval)return;
 avanaGuestApproval=null;
 resetQuoteView();
}
const scopedKeys=Object.fromEntries(scopedDirectory.map(r=>[r.gid,r.key]));
let scopedOffers=[],scopedReadFailed=false,scopedLoad=0,scopedRevision=0,scopedListRevision=0;
async function readScopedOffers(gid){
 const response=await siteFetch('/api/dated-offers'+(gid?'?gid='+encodeURIComponent(gid):''),{cache:'no-store',credentials:'same-origin'});
 if(response.redirected||[401,403].includes(response.status))markSourceSessionLost();
 if(!response.ok||response.redirected)throw Error();
 const data=await response.json();
 if(!Number.isSafeInteger(data.revision)||data.revision<1||data.revision<scopedRevision||!Array.isArray(data.offers))throw Error();
 const keys=new Set();
 for(const row of data.offers){
  if(!row||row.scoped!==true||!scopedKeys[row.gid]||scopedKeys[row.gid]!==row.key||keys.has(row.key)||(gid&&String(row.gid)!==String(gid))||!Number.isFinite(Date.parse(row.checkedAt))||!row.programTitle||!row.room||!row.hotel||!/^[0-9a-f]{64}$/.test(row.sourceDigest))throw Error();
  keys.add(row.key);
 }
 return {revision:data.revision,rows:data.offers.map(row=>({...row,catalogRevision:data.revision}))};
}
function useScopedOffers(data,gid){
 if(data.revision<scopedRevision)return false;
 if(avanaGuestApproval&&(!gid||String(gid)==='810879132')&&
   !data.rows.some(row=>row.gid===810879132&&row.sourceDigest===avanaGuestApproval.digest))clearAvanaApproval();
 scopedRevision=data.revision;
 if(!gid)scopedListRevision=data.revision;
 scopedOffers=gid?[...scopedOffers.filter(r=>String(r.gid)!==String(gid)),...data.rows]:data.rows;
 return true;
}
async function refreshScopedOffers(){
 const request=++scopedLoad;
 try{
  const data=await readScopedOffers();
  if(request!==scopedLoad)return;
  useScopedOffers(data);scopedReadFailed=false;
 }catch{
  if(request!==scopedLoad)return;
  scopedOffers=[];scopedReadFailed=true;
 }
 render();
}
let princePromotions=[];
function princeRows(record){
 const rule=record.princePromotion,table=record.tables.find(t=>t.title===rule?.title);
 if(!rule||!table||!Number.isFinite(Date.parse(record.readAt)))return [];
 return table.rows.flatMap(([room,,early,late],i)=>{
  if(!Number.isInteger(early)||!Number.isInteger(late))return [];
  return [{hotel:'Prince Hotel Đà Nẵng',region:'Đà Nẵng',room,key:'prince-promo-'+i,group:'prince',label:'Promotion · giá phòng',programTitle:table.title,sourceDigest:record.sourceDigest,rule,early,late,checkedAt:record.readAt,capacity:i<5?2:i<8?4:6,surcharge:i<3?300000:i<5?400000:i<7?500000:i===7?1500000:2000000,note:'Giá Promotion gồm buffet sáng, thuế và phí dịch vụ.'}];
 });
}
function allQuoteRows(){return [...princePromotions,...advancedQuotes,...snapshot,...scopedOffers];}
function matchingText(r){return [r.hotel,r.region,r.room,r.group==='melia'?'ba vi melia':r.group==='dusit'?'tu hoa dusit ha noi':r.key.startsWith('prince')?'sel de mer prince da nang':r.key.startsWith('marriott')?'marriott non nuoc':r.key.startsWith('emp-')?'the empyrean nha trang':''].join(' ');}
const quoteGids={prince:'963106010',marriott:'1594284935',empyrean:'561416767',melia:'1481146040',dusit:'1535094410',radisson:'1515052477',...Object.fromEntries(scopedDirectory.map(r=>[r.group,String(r.gid)]))};
let blockedCatalogGids=null;
let guardRequest=0,guardRevision=-1;
let sourceSessionLost=false;
function markSourceSessionLost(){
 clearAvanaApproval();
 sourceSessionLost=true;el('home-offers').hidden=true;
 try{sessionStorage.removeItem('times-stay-search-v1');}catch{}
 el('source-message').textContent='Chưa đọc được bảng giá riêng tư. Chị kiểm tra phiên đăng nhập của chủ tài khoản rồi thử lại.';
 el('source-warning').hidden=false;
}
async function checkCatalogGuard(){
 const sequence=++guardRequest;
 let blocked=null,sessionLost=false,revision=-1;
 try{
  const response=await siteFetch('/api/catalog-guard',{cache:'no-store'});
  sessionLost=[401,403,404].includes(response.status)||response.redirected;
  if(!response.ok||sessionLost)throw Error();
  const data=await response.json();
  if(!Number.isInteger(data.revision)||!Array.isArray(data.blocked))throw Error();
  revision=data.revision;blocked=new Set(data.blocked);
 }catch{}
 if(sequence!==guardRequest)return false;
 if(sessionLost)markSourceSessionLost();
 guardRevision=revision;blockedCatalogGids=blocked;
 if(avanaGuestApproval&&needsReview('810879132'))clearAvanaApproval();
 return !!blocked;
}
function needsReview(gid){return sourceSessionLost||!gid||!blockedCatalogGids||blockedCatalogGids.has(String(gid));}
function reviewNotice(gid){return '<p>'+esc(salesHold(gid)||'Bảng giá cần xác minh lại cho kỳ ở này.')+' <a href="./catalog.html?gid='+Number(gid)+'">Xem bảng tham khảo</a></p>';}
function compute(r,v,now=Date.now()){
 if(salesHold(r.gid||quoteGids[quoteGroup(r)]))return null;
 if(needsReview(quoteGids[quoteGroup(r)]))return {...r,total:null,nightItems:[],reason:'Bảng giá cần xác minh lại.',catalogBlocked:true};
 const nights=nDays(v.ci,v.co);
 if(!(nights>=1&&nights<=31))return null;
 if(r.scoped){
  if(r.catalogRevision!==guardRevision)return null;
  const confirmed=r.gid===810879132 && avanaGuestApproval?.digest===r.sourceDigest &&
   avanaGuestApproval.party===avanaPartyKey(v) && avanaGuestApproval.party===avanaPartyKey(vals());
  const quote=evaluateScopedQuote(r,confirmed?{...v,avanaDomesticConfirmed:true}:v,now);
  if(!quote)return null;
  return {...r,nights,nightItems:quote.nights,total:quote.total,reason:quote.reason,confirmAvanaMarket:quote.confirmAvanaMarket,stock:null,count:null,full:false};
 }
 if(r.rule){
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(now)),q=r.rule;
  if(today<q.from||today>q.end||v.ci<today||v.ci<q.from||dateAt(v.co,-1)>q.end)return null;
  const items=Array.from({length:nights},(_,i)=>{const date=dateAt(v.ci,i),holiday=q.holidays.includes(date);return {date,price:(date<q.change?r.early:r.late)+(holiday?r.surcharge:0),label:holiday?'Lễ · gồm phụ thu':'Promotion',min:holiday?2:0};});
  const reason=now-Date.parse(r.checkedAt)>=7*86400000?'Cần đọc lại bảng Promotion.':v.market!=='domestic'?'Cần xác nhận quốc tịch thuộc thị trường áp dụng.':v.kids||v.adults!==r.capacity*v.units?'Cần kiểm tra sức chứa và phụ thu.':items.some(n=>n.min>nights)?'Ngày lễ yêu cầu tối thiểu 2 đêm.':v.co>'2027-04-01'?'Cần Times xác nhận lịch lễ hội pháo hoa.':'';
  return {...r,stock:null,count:null,full:false,nights,reason,total:reason?null:items.reduce((n,x)=>n+x.price,0)*v.units,nightItems:items};
 }
 const stock=checkStock(stockIndex.find(x=>x.key===r.key),v.ci,v.co,v.units,now);
 const count=stock?.count??null;
 const quote=r.reviewed?evaluateReviewedQuote(r,v,now):null;
 if(r.reviewed&&!quote)return null;
 if(!r.reviewed&&(r.start>v.ci||r.end<v.co))return null;
 const reason=quote?.reason??(!ratesFresh(now)?(loadedRateAt?'Giá đã quá hạn cập nhật. Cần Times xác nhận.':'Chưa xác minh được giá hiện hành.'):v.market==='inbound'?'Cần kiểm tra mức giá cho thị trường Inbound.':v.kids>0||v.adults>2*v.units||v.adults<v.units?'Cần kiểm tra sức chứa và phụ thu.':'');
 const total=quote?quote.total:reason?null:r.price*nights*v.units;
 const nightItems=quote?.nights??Array.from({length:nights},(_,i)=>({date:dateAt(v.ci,i),price:reason?null:r.price,label:'Giá cơ bản'}));
 return {...r,nights,nightItems,stock,count,total,reason,full:count!==null&&count>=v.units};
}
function showNightlyRates(r,type){
 const rows=r.nightItems;
 const okay=r.total!==null||r.reason==='Có đêm ngoài giai đoạn đã kiểm hoặc trùng lễ cần xác nhận.';
 const each=rows.map(x=>{
  const kind=x.label==='Giá cơ bản'||x.label==='Trong tuần'?'':(x.label??'');
  const special=Boolean(x.min)||['Thứ Bảy','Thứ Sáu'].includes(kind);
  const attr=(special?' night-pinned':'')+(kind.length>14?' night-long-label':'');
  const value=okay&&x.price!==null?money(x.price):'<span class="night-check">Cần xác nhận</span>';
  return '<tr class="'+attr.trim()+'"><th scope="row"><time datetime="'+esc(x.date)+'">'+fmt(x.date)+'</time>'+(kind?'<span class="night-label">'+esc(kind)+'</span>':'')+'</th><td>'+value+'</td></tr>';
 }).join('');
 const long=rows.length>7;
 return '<div class="nightly-rates"><h4 class="nightly-title">Giá từng đêm<small>VNĐ / '+type+' / đêm</small></h4><div class="nightly-scroll'+(long?' long" tabindex="0" role="region" aria-label="Giá các đêm, cuộn để xem thêm':'')+'"><table aria-label="Giá mỗi đêm cho một '+type+'"><tbody>'+each+'</tbody></table></div>'+(long?'<p class="nightly-scroll-hint">Cuộn trong bảng để xem đủ '+rows.length+' đêm.</p>':'')+'</div>';
}
function avanaMarketAction(row){
 if(row.gid!==810879132||(!row.confirmAvanaMarket&&row.total==null))return '';
 const approved=!row.confirmAvanaMarket;
 return '<div class="conditions"><p>Đoàn đủ điều kiện khi mỗi khách có quốc tịch Việt Nam hoặc là người nước ngoài có thẻ cư trú hoặc giấy phép lao động thời hạn 1 năm.</p><button class="action soft" type="button" data-avana-eligibility="'+(approved?'clear':'confirm')+'" aria-pressed="'+approved+'">'+(approved?'Bỏ xác nhận':'Xác nhận đoàn đủ điều kiện')+'</button></div>';
}
function quoteAction(row,index,quick=false){
 if(!row||!Number.isInteger(index)||index<0||quoteTier(row)!==0)return '';
 const copyBtn='<button class="action copy'+(quick?' quick-copy':'')+'" data-copy="'+index+'" data-quote-key="'+esc(row.key)+'" type="button">Sao chép báo giá</button>';
 if(quick)return copyBtn;
 const pdfBtn='<button class="action soft" data-export-pdf="'+index+'" data-quote-key="'+esc(row.key)+'" type="button">Lưu báo giá PDF</button>';
 return copyBtn+pdfBtn;
}
function stockPill(text,level){
 return text?'<span class="pill '+level+'">'+text+'</span>':'';
}
function quoteRateHeadline(row,type,klass){
 if(!row||!Number.isFinite(row.total))return '';
 const nights=row.nightItems?.map(n=>n.price)||[];
 const salesTag=portalNeedsSalesCheck(row)?'<span class="quote-sales-check">Liên hệ Sales kiểm quỹ</span>':'';
 if(!nights.length||nights.some(n=>!Number.isFinite(n)||n<0)||nights.every(n=>n===0))return '<strong class="'+klass+'">'+money(row.total)+'</strong><span class="stay-subtotal">Tiền phòng cả kỳ</span>'+salesTag;
 const varied=new Set(nights).size>1;
 const display=Math.min(...nights.filter(n=>n>0));
 return '<strong class="'+klass+' nightly-headline">'+(varied?'Từ ':'')+money(display)+'<small>/'+type+'/đêm</small></strong>'+
  '<span class="stay-subtotal">Tiền phòng cả kỳ: '+money(row.total)+'</span>'+salesTag;
}
function resultCard(r,i,v){
 if(r.catalogBlocked)return '<article class="card"><h4>'+esc(r.customerRoom||r.room)+'</h4>'+reviewNotice(quoteGids[quoteGroup(r)])+roomRequestButton(i,'quoted',true)+'</article>';
 const shortage=r.stock?.missing?.length>0;
 const stockBadge=shortage?stockPill('Thiếu phòng trong kỳ','no'):r.full?stockPill('Đủ theo bảng quỹ','yes'):'';
 const type=r.villa?'căn':'phòng';
 const action=quoteAction(r,i);
 const stockNote=shortage?'Thiếu ngày '+r.stock.missing.map(x=>fmt(x.date)).join(', ')+'.':r.count==null?'':'Có '+r.count+' '+type+' theo bảng quỹ Times · cần '+v.units;
 const desc=r.reason?'<span class="quote-alert">'+esc(r.reason)+'</span>':'<span class="caption">'+r.nights+' đêm · '+v.units+' '+type+' · '+v.adults+' người lớn'+(v.kids?' · '+v.kids+' trẻ em':'')+'</span>';
 return '<article class="card quote-card"><div class="quote-card-main"><div><h4 class="room">'+esc(r.customerRoom||r.room)+'</h4></div>'+stockBadge+'</div>'+(r.label?'<span class="price-mode">'+esc(r.label)+'</span>':'')+'<div class="rate"><span class="caption">'+(r.total==null?'Chưa thể tính giá kỳ này':'Giá phòng')+'</span>'+(r.total==null?'<strong class="price-title quote-no-total">Cần Times kiểm tra</strong>':quoteRateHeadline(r,type,'price-title'))+desc+'</div>'+(stockNote?'<p class="stock-line">'+esc(stockNote)+'</p>':'')+avanaMarketAction(r)+'<div class="controls quote-operations">'+action+resultPolicyButton(r.hotel,r.room,r.label||(r.key.startsWith('prince-')?'Giá hợp đồng':''),null,null,r)+roomRequestButton(i,'quoted',!action)+'</div>'+showNightlyRates(r,type)+'<details class="conditions"><summary>Quyền lợi &amp; điều kiện</summary><p class="sub">'+esc(r.note)+'</p>'+(r.scoped&&r.guestTerms?'<p class="sub">'+esc(r.guestTerms)+'</p>':'')+'</details></article>';
}

let quoteEpoch=0,copyRequest=0,quoteForSales=null,quoteInDialog=null;
let searchCheckedAt=Date.now();
const displayedQuotes=new Map();
function resetQuoteView(){
 searchCheckedAt=Date.now();
 quoteEpoch++;quoteForSales=null;quoteInDialog=null;displayedQuotes.clear();el('quote-refresh').hidden=true;
}
function changedQuote(message){
 el('quote-refresh-text').textContent=message;
 el('quote-refresh').hidden=false;
}
function quoteSignature(r){
 return JSON.stringify([r.total,r.nightItems,r.count,r.stock?.nights,r.note,r.guestTerms,!!r.villa,r.rule,r.label,r.capacity,r.surcharge,r.priceMode]);
}
function viewQuote(model,v){
 const key=JSON.stringify([model.key,v.ci,v.co,v.units,v.adults,v.kids,v.ages??[],v.market]);
 const next=compute(model,v),prior=displayedQuotes.get(key);
 if(!next||next.total===null||next.stock?.missing?.length){
  if(prior){changedQuote('Dữ liệu vừa thay đổi. Vui lòng kiểm tra lại lựa chọn trước khi báo khách.');displayedQuotes.delete(key);}
  return next;
 }
 if(prior){
  if(quoteSignature(prior)!==quoteSignature(next))changedQuote('Có giá, điều kiện hoặc quỹ mới. Kết quả đang xem vẫn giữ thông tin lần tra trước.');
  return prior;
 }
 const view={...next,seenRateAt:quoteSourceTime(next),seenStockAt:stockSourceAt};
 displayedQuotes.set(key,view);
 return view;
}
function quoteCopyButton(item){
 if(!item)return null;
 const host=el(activeHotel?'detail-output':'results');
 return Array.from(host.querySelectorAll?.('[data-copy][data-quote-key]')??[]).find(node=>node.dataset.quoteKey===item.key);
}
function quoteRecheck(message,canAccept,offer=null,retry=false){
 quoteInDialog=offer;
 el('quote-check-retry').hidden=!retry;
 el('quote-check-scope').textContent=offer?[offer.hotel,offer.room,optionProgram(offer),fmt(selected.ci)+' – '+fmt(selected.co),guestText(selected)].filter(Boolean).join(' · '):'';
 quoteForSales=offer;el('quote-check-ask').hidden=!offer;
 el('quote-check-text').textContent=message;
 el('quote-use-new').hidden=!canAccept;
 el('quote-use-new').textContent=offer?'Xem lại giá mới của hạng này':'Tra lại theo lựa chọn hiện tại';
 const dialog=el('quote-check');if(!dialog.open)dialog.showModal();
}
function useCurrentQuotes(){resetQuoteView();render();}
el('quote-refresh-now').addEventListener('click',useCurrentQuotes);
el('quote-use-new').addEventListener('click',()=>{
 const offer=quoteInDialog;
 el('quote-check').close();
 if(!offer){el('form').requestSubmit();return;}
 useCurrentQuotes();
 if(!activeHotel&&!shown.some(r=>r.key===offer.key)){
  quoteLimit=Math.max(quoteLimit,verifiedHotelNames.size);render();
 }
 const button=quoteCopyButton(offer);
 if(!button)return;
 const options=button.closest('details.hotel-options');if(options)options.open=true;
 (button.closest('.quote-card')??button.closest('.hotel-result'))?.scrollIntoView({block:'center'});
 button.focus({preventScroll:true});
});
el('quote-check-retry').addEventListener('click',async()=>{
 const offer=quoteInDialog;
 el('quote-check').close();
 if(!offer)return;
 await copyQuote(quoteCopyButton(offer),offer);
});
el('quote-check-ask').addEventListener('click',()=>{
 const r=quoteForSales;if(!r)return;
 el('quote-check').close();openQuotedRoomRequest(r);
});
el('quote-check-close').addEventListener('click',()=>el('quote-check').close());
let shown=[];
let quoteLimit=3;
let searched=false;
let catalogLimit=12;
const termText=s=>norm(s).replace(/\b[1-6]\s*[*★]/g,' ').replace(/[^a-z0-9]+/g,' ').trim();
const terms=(query,record)=>termText(query).split(/\s+/).every(q=>termText(record).includes(q));
const verifiedHotelNames=new Map([
 ['HÀ NỘI|MELIA BA VI 5*','melia'],['HÀ NỘI|DUSIT LE PALAIS TỪ HOA HÀ NỘI 5*','dusit'],
 ['ĐÀ NẴNG|RADISSON HOTEL 5*','radisson'],['ĐÀ NẴNG|SEL DE MER (PRINCE HOTEL) 5*','prince'],
 ['ĐÀ NẴNG|MARRIOTT DANANG NON NƯỚC 5*','marriott'],['NHA TRANG|THE EMPYREAN NHA TRANG','empyrean'],
 ...scopedDirectory.map(r=>[r.region+'|'+r.name,r.group])
]);
const pilotKey=r=>verifiedHotelNames.get(r.region+'|'+r.name)??null;
const quoteGroup=r=>r.group||(r.key.startsWith('emp-')?'empyrean':r.key.split('-')[0]);
const slug=r=>termText(r.region+' '+r.name).replace(/ /g,'-');
const propertyPath=r=>'#ks/'+slug(r);
const propertiesBySlug=new Map(hotelIndex.map(r=>[slug(r),r]));
let activeHotel=null,detailView='quote',detailRows=[],detailMarket=0,detailReturn=null,priorHotelQuery=null;
const propertyLink=(r,label='Xem khách sạn')=>'<a class="action soft property-link" href="'+propertyPath(r)+'" data-property="'+slug(r)+'">'+label+'</a>';
const areasFor=area=>[...new Set(hotelIndex.filter(x=>!area||x.area===area).map(x=>x.region))].sort((a,b)=>a.localeCompare(b,'vi'));
function updateRegions(){
 const sel=el('region'), old=sel.value, options=areasFor(el('area').value);
 sel.innerHTML='<option value="">Mọi khu vực</option>'+options.map(x=>'<option>'+esc(x)+'</option>').join('');
 sel.value=options.includes(old)?old:'';
}
function listCatalog(v=selected){
 const area=el('area').value,region=el('region').value,stars=el('stars').value;
 const picks=hotelIndex.filter(r=>(!area||r.area===area)&&(!region||r.region===region)&&(!stars||r.stars===Number(stars))&&terms(v.query,r.name+' '+r.region+' '+r.area));
 const cards=picks.slice(0,catalogLimit).map(r=>{
 const k=pilotKey(r), hit=k?allQuoteRows().filter(x=>quoteGroup(x)===k).map(x=>compute(x,v)).filter(Boolean):[];
 const price=hit.some(x=>x.total!==null), ready=hit.find(x=>x.full);
 const stockBadge=ready?stockPill('Đủ quỹ · '+esc(ready.customerRoom||ready.room),'yes'):hit.length&&hit.every(x=>x.stock?.missing?.length)?stockPill('Không đủ quỹ','no'):'';
 const star=r.stars?' · '+r.stars+' sao':'';
 const source=sourceEntries[hotelIndex.indexOf(r)];
 const priceText=price?'Có giá theo kỳ':source?.tables?'Có bảng giá từ file Chuẩn':source?'Có tab giá nguồn':hit.length?'Cần xác nhận giá':seasonal.some(x=>x.key===k)?'Có bảng giá theo mùa':'Chưa có giá trên app';
 return '<article class="catalog-card"><p class="loc">'+esc(r.region)+star+'</p><h3>'+esc(r.name)+'</h3><div class="catalog-badges"><span class="pill '+(price?'yes':'off')+'">'+priceText+'</span>'+stockBadge+'</div>'+'<div class="controls">'+propertyLink(r)+'</div>'+'</article>';
 });
 const sourceCount=sourceEntries.filter(x=>x.tables>0).length;
 el('catalog-count').textContent=(sourceCount&&!v.query&&!area&&!region&&!stars?sourceCount+' mục có bản giá đọc trong app · ':'')+picks.length+' / '+hotelIndex.length+' mục · '+(picks.length?'Hiển thị '+Math.min(picks.length,catalogLimit):'Chưa có tên khớp');
 el('catalog-grid').innerHTML=cards.length?cards.join(''):'<div class="empty"><h3>Không có tên khớp bộ lọc</h3><p>Thử nhập tên ngắn hoặc bỏ bớt bộ lọc khu vực, hạng sao.</p></div>';
 el('show-more').hidden=picks.length<=catalogLimit;
 el('show-more').textContent='Xem thêm '+Math.min(12,Math.max(0,picks.length-catalogLimit));
}
function quoteTier(row){
 if(row.stock?.missing?.length)return 2;
 return row.total==null||row.reason||row.catalogBlocked?1:0;
}
function rankQuote(a,b){
 return quoteTier(a)-quoteTier(b)||(a.total??Infinity)-(b.total??Infinity)||a.hotel.localeCompare(b.hotel,'vi');
}

let homeOfferState={revision:-1,offers:[]}, homeOfferIndex=0, homeOfferRequest=0, homeOfferClock;
let homeDirectoryReady=false, homeOfferPrevious='', homeLastMarkup='', homePointerStart=null;

function homeOfferMatches(offer,stay,applied,now){
 if(!Number.isFinite(offer.expiresAt)||now>=offer.expiresAt)return false;
 if(!applied)return true;
 const length=nDays(stay.ci,stay.co);
 if(!Number.isInteger(length)||length<1||length>31 || !offer.markets.includes(stay.market) ||
    !Number.isInteger(stay.units)||stay.units<1||stay.units>offer.maxUnits ||
    !terms(stay.query,offer.hotel+' '+offer.region+' '+offer.area))return false;
 const today=new Date(now+7*3600000).toISOString().slice(0,10);
 const last=dateAt(stay.co,-1);
 return nDays(today,stay.ci)>=offer.minLead && stay.ci>=offer.stayFrom && last<=offer.stayThrough &&
   !offer.excluded.some(([from,through])=>stay.ci<=through && last>=from);
}
function visibleHomeOffers(v=selected){
 if(sourceSessionLost||!homeDirectoryReady||guardRevision<1||guardRevision!==homeOfferState.revision ||
     (searched&&(stayFormMessage(v)||termText(vals().query)!==termText(v.query)||el('only-stock').checked)))return [];
 return homeOfferState.offers.filter(o=>!needsReview(String(o.gid))&&homeOfferMatches(o,v,searched,Date.now()));
}
function drawHomeOffers(v=selected){
 const section=el('home-offers'),offers=visibleHomeOffers(v);
 section.hidden=!offers.length;
 if(!offers.length){homeLastMarkup='';homeOfferPrevious='';homeOfferIndex=0;el('home-offer-all').open=false;el('home-offer-panel').innerHTML='';el('home-offer-links').innerHTML='';return;}
 const slides=offers.slice(0,3),ids=slides.map(o=>o.href).join('|');
 if(ids!==homeOfferPrevious){homeOfferIndex=0;homeOfferPrevious=ids;el('home-offer-all').open=false;}
 const i=homeOfferIndex%slides.length,item=slides[i];
 const cta='<a data-home-offer href="'+esc(item.href)+'">Xem ưu đãi</a>';
 const markup='<article class="home-offer-copy"><p class="offer-property">Ưu đãi minh họa · '+esc(item.hotel)+'</p><h2>'+esc(item.title)+'</h2><p class="offer-booking">'+esc(item.bookingText)+'</p><p class="offer-terms">'+esc(item.stayText)+' '+esc(item.terms)+'</p>'+cta+'</article>';
 if(homeLastMarkup!==markup){homeLastMarkup=markup;el('home-offer-panel').innerHTML=markup;}
 el('home-offer-controls').hidden=slides.length<2;
 el('home-offer-position').textContent=(i+1)+' / '+slides.length;
 el('home-offer-marks').innerHTML=slides.length<2?'':slides.map((_,j)=>'<i'+(j===i?' class="active"':'')+'></i>').join('');
 el('home-offer-all').hidden=offers.length<=3;
 if(offers.length>3)el('home-offer-links').innerHTML=offers.map(o=>'<a data-home-offer href="'+esc(o.href)+'">'+esc(o.hotel)+' · '+esc(o.title)+'</a>').join('');
}
async function loadHomeOffers(){
 const request=++homeOfferRequest;
 let state={revision:-1,offers:[]};
 try{
  const res=await siteFetch('/api/home-offers',{cache:'no-store',credentials:'same-origin'});
  if(!res.ok||res.redirected)throw Error();
  const data=await res.json();
  if(!Number.isSafeInteger(data.revision)||data.revision<1||!Array.isArray(data.offers))throw Error();
  if(data.offers.some(o=>!o||!Number.isSafeInteger(o.gid)||!Number.isFinite(o.expiresAt)||
   !Array.isArray(o.markets)||!Array.isArray(o.excluded)||typeof o.href!=='string'||
   !o.href.startsWith('./catalog.html?gid='+o.gid+'&')))throw Error();
  state=data;
 }catch{}
 if(request!==homeOfferRequest)return false;
 homeOfferState=state;drawHomeOffers();
 clearTimeout(homeOfferClock);
 const now=Date.now(),nextIctDay=(Math.floor((now+7*3600000)/86400000)+1)*86400000-7*3600000;
 if(state.offers.length){
  const expires=Math.min(nextIctDay,...state.offers.map(o=>o.expiresAt));
  if(expires>now)homeOfferClock=setTimeout(()=>{drawHomeOffers();loadHomeOffers();},expires-now+1);
 }
 return state.revision>0;
}
function moveHomeOffer(step){
 const n=Math.min(3,visibleHomeOffers().length);if(n<2)return;
 homeOfferIndex=(homeOfferIndex+step+n)%n;drawHomeOffers();
}
el('home-offers').addEventListener('click',async event=>{
 const step=event.target.closest?.('[data-offer-step]');
 if(step){moveHomeOffer(Number(step.dataset.offerStep));return;}
 const link=event.target.closest?.('[data-home-offer]');
 if(!link||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button>0)return;
 event.preventDefault();
 const target=link.getAttribute('href');
 const [source,active]=await Promise.all([checkCatalogGuard(),loadHomeOffers()]);
 if(source&&active&&visibleHomeOffers().some(o=>o.href===target)){location.assign(target);return;}
 drawHomeOffers();el('copy-live').textContent='Ưu đãi vừa thay đổi. Chị xem lại các chương trình còn áp dụng.';
});
el('home-offer-panel').addEventListener('pointerdown',e=>{
 if(!e.isPrimary||e.button!==0||e.target.closest?.('a,button')||visibleHomeOffers().length<2)return;
 homePointerStart=[e.pointerId,e.clientX,e.clientY];
 e.currentTarget.setPointerCapture?.(e.pointerId);
});
el('home-offer-panel').addEventListener('pointerup',e=>{
 const start=homePointerStart;homePointerStart=null;
 if(!start||start[0]!==e.pointerId)return;
 const dx=e.clientX-start[1],dy=e.clientY-start[2];
 if(Math.abs(dx)>=48&&Math.abs(dx)>Math.abs(dy)*1.5)moveHomeOffer(dx<0?1:-1);
});
el('home-offer-panel').addEventListener('pointercancel',()=>{homePointerStart=null;});

function groupHotels(rows,v,onlyStock,exactHotel=null){
 const byKey=new Map();
 for(const row of rows){
  const key=quoteGroup(row);
  if(!byKey.has(key))byKey.set(key,{key,name:row.hotel,rows:[]});
  byKey.get(key).rows.push(row);
 }
 for(const hotel of (exactHotel?[exactHotel]:hotelIndex)){
  const key=pilotKey(hotel)||slug(hotel);
  if(byKey.has(key)){byKey.get(key).hotel=hotel;continue;}
  if(!onlyStock&&terms(v.query,hotel.name+' '+hotel.region+' '+hotel.area))
   byKey.set(key,{key,hotel,name:hotel.name,rows:[]});
 }
 const groups=[...byKey.values()];
 for(const group of groups){
  group.rows.sort(rankQuote);
  group.best=group.rows.find(row=>quoteTier(row)===0);
 }
 return groups.sort((a,b)=>{
  if(Boolean(a.best)!==Boolean(b.best))return a.best?-1:1;
  if(a.best&&b.best){
   if(el('sort').value==='recommended'&&a.best.full!==b.best.full)return a.best.full?-1:1;
   if(a.best.total!==b.best.total)return a.best.total-b.best.total;
  }
  return a.name.localeCompare(b.name,'vi');
 });
}
function optionProgram(row){
 if(row.label||row.priceMode)return row.label||row.priceMode;
 if(row.key.startsWith('prince-'))return 'Hợp đồng';
 if(row.key.startsWith('marriott-')||row.key.startsWith('emp-'))return 'Commit';
 return '';
}
// Preserve the active disclosure and keyboard focus across background reads.
const renderedHotelLists=new WeakMap();
function updateHotelList(host,markup){
 const previous=renderedHotelLists.get(host);
 if(previous?.markup===markup&&previous.root===host.firstElementChild)return;
 const focus=document.activeElement;
 const quickKey=focus?.classList?.contains('quick-copy')&&host.contains(focus)?focus.dataset.quoteKey:null;
 const current=focus?.closest?.('details.hotel-options');
 const focusKey=current&&host.contains(current)?current.dataset.hotelOptions:null;
 const control=focusKey?Array.from(focus.attributes).find(a=>a.name.startsWith('data-')):null;
 host.innerHTML=markup;
 renderedHotelLists.set(host,{markup,root:host.firstElementChild});
 if(quickKey){
  Array.from(host.querySelectorAll('.quick-copy')).find(button=>button.dataset.quoteKey===quickKey)?.focus({preventScroll:true});
 }else if(focusKey){
  const group=Array.from(host.querySelectorAll('details.hotel-options')).find(node=>node.dataset.hotelOptions===focusKey);
  const target=control?Array.from(group?.querySelectorAll('button,a')??[]).find(node=>node.getAttribute(control.name)===control.value):null;
  (target??group?.querySelector('summary'))?.focus({preventScroll:true});
 }
}
function openedOptions(host){
 return new Set(Array.from(host.querySelectorAll?.('details.hotel-options[open]')??[],node=>node.dataset.hotelOptions));
}
function compactReferenceOption(group,v){
 const hotel=group.hotel;
 if(!hotel||group.best||group.rows.some(row=>Number.isFinite(row.total)||row.confirmAvanaMarket))return '';
 const source=sourceEntries[hotelIndex.indexOf(hotel)];
 const base=source&&(source.tables>0||source.hasTable===true)?fullPricebookPath(group):'';
 const year=v.ci?.slice(0,4), sameYear=year&&year===v.co?.slice(0,4)&&/^20[2-9]\d$/.test(year);
 const ref=base&&sameYear&&!base.includes('sheet=')?base+'&year='+year:base;
 const ownHref=propertyPath(hotel);
 const link=ref?'<a class="ref-card-action" href="'+esc(ref)+'">Xem bảng giá đầy đủ</a>':
 '<a class="ref-card-action" href="'+esc(ownHref)+'" data-property="'+esc(slug(hotel))+'">Xem thông tin khách sạn</a>';
 const label=nameForResult(hotel.name);
 const place=hotel.region?'<span class="ref-card-place">'+esc(hotel.region)+'</span>':'';
 const notice=salesHold(quoteGids[group.key])?'Tạm dừng báo giá.':'Kỳ đã chọn chưa có giá xác nhận.';
 return '<article class="hotel-result ref-only-card"><div>'+place+'<h3>'+esc(label)+'</h3><p>'+notice+'</p></div>'+link+'</article>';
}
function nameForResult(name){
 const n=name.replace(/\s+[1-5]\s*\*\s*$/,'').trim();
 if(/^SHILLA MONOGRAM(?: HANOI)?$/i.test(n))return n.replace(/SHILLA MONOGRAM/i,'Shilla Monogram').replace(/HANOI/i,'Hà Nội');
 return n;
}
function fullPricebookPath(group){
 if(sourceSessionLost)return '';
 const gid=sourceEntries[hotelIndex.indexOf(group.hotel)]?.id||quoteGids[group.key];
 const source=gid&&sourceEntries.find(entry=>entry.id===String(gid));
 if(!source||!(source.tables>0||source.hasTable===true)||!/^\d+$/.test(source.id))return '';
 const best=group.best;
 let path='./catalog.html?gid='+source.id;
 if(best?.programTitle?.length<=500&&/^[a-f0-9]{64}$/.test(best.sourceDigest||'')){
  path+='&lead='+encodeURIComponent(best.programTitle)+'&refv='+best.sourceDigest;
  if(best.nightItems?.[0]?.date)path+='&night='+encodeURIComponent(best.nightItems[0].date);
 }
 return path;
}
function hotelOptions(group,v,body,opened,bestIndex,linkToHotel=false){
 const {key,name,rows,best}=group;
 const stateKey=JSON.stringify([key,v.query,v.ci,v.co,v.units,v.adults,v.kids,v.ages,v.market]);
 const stock=best?(best.full?'Đủ theo bảng quỹ':''):rows.length&&rows.every(row=>quoteTier(row)===2)?'Thiếu phòng trong kỳ':'';
 const needsGuestConfirmation=rows.some(row=>row.confirmAvanaMarket);
 const unit=best?.villa||needsGuestConfirmation?'căn':best?'phòng':'phòng/căn';
 const choice=best?[best.customerRoom||best.room,optionProgram(best)].filter(Boolean).map(esc).join(' · '):needsGuestConfirmation?'Mở hạng và xác nhận điều kiện khách':'Chưa có báo giá đủ điều kiện sao chép';
 const hold=salesHold(quoteGids[group.key]);
 const price=hold?'<strong class="no-stay-total">Tạm dừng báo giá</strong>':best?quoteRateHeadline(best,unit,'stay-total') :'<strong class="no-stay-total">'+(needsGuestConfirmation?'Chờ xác nhận nhóm khách':'Cần Times kiểm tra')+'</strong>';
 const heading='<span class="hotel-offer-title">'+esc(name)+'</span><span class="offer-winner">'+choice+'</span>'+
  '<span class="offer-duration">'+nDays(v.ci,v.co)+' đêm · '+v.units+' '+unit+'</span>'+
  '<span class="offer-amount">'+price+(stock?'<span class="offer-stock">'+stock+'</span>':'')+(hold?'':quoteAction(best,bestIndex,true))+'</span>';
 const toggle='<span class="offer-toggle">'+(best?'Xem hạng &amp; từng đêm':'Xem chi tiết giá')+'</span>';
 if(linkToHotel&&group.hotel)return '<article class="hotel-result"><a class="hotel-offer-link" href="'+propertyPath(group.hotel)+'" data-property="'+slug(group.hotel)+'" data-open-options>'+heading+toggle+'</a></article>';
 const fullPricebook=fullPricebookPath(group);
 const pricebookAction=fullPricebook?'<div class="stay-reference-row"><a class="action soft" data-full-pricebook href="'+esc(fullPricebook)+'">Xem bảng giá đầy đủ</a></div>':'';
 return '<article class="hotel-result"><div class="stay-offer-head">'+heading+'</div>'+pricebookAction+'<details class="hotel-options" data-hotel-options="'+esc(stateKey)+'"'+(opened.has(stateKey)?' open':'')+'><summary>'+toggle+'</summary>'+body+'</details></article>';
}
function demoEstimateCard(group,v){
 const record=demoRecords().find(r=>r.name===group.name);
 if(!record)return '';
 const options=computeReferenceEstimate(record,v,record.readAt).programs
  .flatMap(p=>p.estimates.map(o=>({...o,program:p.title}))).sort((a,b)=>a.total-b.total);
 if(!options.length)return '';
 const best=options[0], to='./catalog.html?gid='+record.gid;
 const cards=options.map(o=>'<article class="card estimate-card"><h4>'+esc(o.room)+' · '+esc(o.program)+'</h4><p>'+o.nights.map(n=>fmt(n.date)+' · '+money(n.price)+'/phòng').join('<br>')+'</p><p><strong>Tổng minh họa: '+money(o.total)+'</strong></p></article>').join('');
 return '<article class="hotel-result"><div class="stay-offer-head"><span class="hotel-offer-title">'+esc(record.name)+'</span><span class="offer-winner">'+esc(best.room)+' · '+esc(best.program)+'</span><span class="offer-duration">'+nDays(v.ci,v.co)+' đêm · '+v.units+' phòng</span><span class="offer-amount"><strong>'+money(best.total)+'</strong> · Tổng minh họa</span></div><div class="stay-reference-row"><a class="action soft" href="'+to+'">Xem bảng giá đầy đủ</a></div><details class="hotel-options"><summary>Xem hạng &amp; từng đêm</summary><div class="hotel-group-grid">'+cards+'</div></details></article>';
}
function viewGroupedQuote(groups,v){
 const opened=openedOptions(el('results'));
 const positions=new Map(shown.map((row,index)=>[row.key,index]));
 return groups.map(group=>{
  const demo=demoEstimateCard(group,v);if(demo)return demo;
  const compact=compactReferenceOption(group,v);if(compact)return compact;
  const cards=group.rows.map(row=>resultCard(row,positions.get(row.key),v)).join('');
  const link=group.hotel?propertyLink(group.hotel,group.rows.length?'Xem khách sạn':'Xem khách sạn · Giá từng đêm'):'';
  return hotelOptions(group,v,(cards?'<div class="hotel-group-grid">'+cards+'</div>':'')+
   (link?'<div class="group-property">'+link+'</div>':''),opened,positions.get(group.best?.key),!group.rows.length);
 }).join('');
}
function render(v=selected){
 if(avanaGuestApproval && (avanaGuestApproval.party!==avanaPartyKey(v)||avanaGuestApproval.party!==avanaPartyKey(vals())))clearAvanaApproval();
 if(JSON.stringify(v)!==JSON.stringify(selected))resetQuoteView();
 if(v.query!==selected.query){catalogLimit=12;quoteLimit=v.query?6:3;}
 selected=v;drawHomeOffers(v);
 el('quote-results-section').hidden=!searched;
 if(!el('panel-stock').hidden){showInventorySource();drawStock();}
 refreshGuest();
 const stamp=el('search-checked-at');
 stamp.dateTime=new Date(searchCheckedAt).toISOString();
 stamp.textContent='Thời điểm tra giá · '+fmtStamp(searchCheckedAt)+' (giờ Việt Nam)';
 const context=el('search-context');context.hidden=true;
 el('context-title').textContent=v.query.trim()||'Tất cả khách sạn';
 el('context-date').textContent=v.ci&&v.co?fmt(v.ci)+' – '+fmt(v.co):'';
 el('context-pax').textContent=guestText(v)+(v.market==='inbound'?' · Inbound':'');
 syncDateUI();
 document.querySelectorAll('[data-q]').forEach(b=>b.setAttribute('aria-pressed',String(norm(v.query)===norm(b.dataset.q))));
 const only=el('only-stock');
 only.disabled=Date.now()>=stockExpires;
 if(only.disabled)only.checked=false;
 const pending=stayFormMessage(v);
 if(pending){
  el('quote-more-control').hidden=true;el('results').innerHTML='<p role="status">'+esc(pending)+'</p>';
  shown=[];listCatalog(v);renderDetail();return;
 }
 const days=nDays(v.ci,v.co);
 if(!v.ci||!v.co||!(days>0&&days<=31)){
  const errTitle=(v.ci&&v.co&&days<=0)?'Ngày trả phòng phải sau ngày nhận phòng':'Kiểm tra lại ngày ở';
  const errSub=(v.ci&&v.co&&days<=0)?'Vui lòng chọn ngày trả phòng sau ngày nhận phòng để tính giá và xuất báo giá.':'Chọn kỳ ở từ 1 đến 31 đêm.';
  el('quote-more-control').hidden=true;el('results').innerHTML='<div class="empty"><h3>'+errTitle+'</h3><p>'+errSub+'</p></div>';shown=[];listCatalog(v);renderDetail();return;
 }
 const hotelNameKey=s=>norm(s).replace(/\s*[1-5]\s*(?:\*|sao)\s*$/,'').trim();
 const exactMatches=v.query.trim()?hotelIndex.filter(x=>hotelNameKey(x.name)===hotelNameKey(v.query)):[];
 const exactHotel=exactMatches.length===1?exactMatches[0]:null;
 const candidate=exactHotel?pilotKey(exactHotel):null;
 const exactPilot=candidate&&hotelIndex.filter(h=>pilotKey(h)===candidate).length===1?candidate:null;
 shown=allQuoteRows().filter(r=>exactHotel ?
  (Boolean(exactPilot)&&quoteGroup(r)===exactPilot)||hotelNameKey(r.hotel)===hotelNameKey(exactHotel.name):
  terms(v.query,matchingText(r))).map(r=>viewQuote(r,v)).filter(r=>r&&(!only.checked||r.full));
 const groups=groupHotels(shown,v,only.checked,exactHotel), visible=groups.slice(0,quoteLimit);
 const priced=groups.filter(group=>group.best||group.rows.some(row=>Number.isFinite(row.total))).length;
 stamp.hidden=priced===0;
 const controls=el('sort').closest?.('.result-controls');
 if(controls)controls.hidden=!(priced>1||only.checked||(!only.disabled&&groups.some(g=>g.rows.some(row=>row.full))));
 shown=visible.flatMap(group=>group.rows);
 el('quote-more-control').hidden=groups.length<=quoteLimit;
 el('quote-more').textContent='Xem thêm '+Math.min(6,Math.max(0,groups.length-quoteLimit))+' khách sạn';
 const results=el('results');
 const markup=visible.length?viewGroupedQuote(visible,v):only.checked?'<div class="empty"><h3>Không có hạng đủ quỹ theo bộ lọc</h3><button class="action soft" type="button" data-show-all>Xem tất cả hạng</button></div>':'<div class="empty"><h3>Chưa có giá cho kỳ đã chọn</h3><a class="directory-link" href="#catalog-section">Xem danh mục khách sạn</a></div>';
 updateHotelList(results,markup);
 listCatalog(v);renderDetail();
}
function example(){
 el('query').value='';el('ci').value='2027-01-03';el('co').value='2027-01-05';el('units').value='1';el('adults').value='2';el('kids').value='0';el('market').value='domestic';updateAgeFields();render(vals());
}
function showSeason(key){
 if(key&&seasonal.some(x=>x.key===key))el('season-hotel').value=key;
 pickMarkets();
 el('season-dialog').showModal();
}
function pickMarkets(){
 const hotel=seasonal.find(x=>x.key===el('season-hotel').value)??seasonal[0];
 el('season-market').innerHTML=hotel.variants.map((x,i)=>'<option value="'+i+'">'+esc(x.name)+'</option>').join('');
 el('season-market-wrap').hidden=hotel.variants.length===1;el('season-market').value='0';drawSeason();
}
function seasonalHTML(hotel,variant){
 if(quoteGids[hotel.key]&&needsReview(quoteGids[hotel.key]))return reviewNotice(quoteGids[hotel.key]);
 const group=hotel.variants[Number(variant)]??hotel.variants[0];
 const price=p=>p[1]?(!ratesFresh()||!Number.isInteger(currentRates[p[1]])?'Cần xác nhận':money(currentRates[p[1]])+(rateMode==='synced'?' <span aria-label="Giá đồng bộ">·</span>':'')):p[0]==null?'Cần xác nhận':money(p[0]);
 return '<p class="caption">'+esc(hotel.region)+' · '+esc(hotel.valid)+' · VNĐ/'+esc(hotel.unit)+'/đêm</p><p class="season-tip">Bảng giá tham khảo từ file Báo giá KS toàn quốc (Chuẩn), rà ngày 10/12/2026. Ô có dấu · thuộc nhóm giá đồng bộ. Giá mùa không đồng nghĩa còn phòng; ngày lễ và phụ thu cần xác nhận.</p><table class="season-table"><thead><tr><th scope="col">Hạng phòng</th>'+group.cols.map(c=>'<th scope="col">'+esc(c.name)+'<small>'+esc(c.date)+'</small></th>').join('')+'</tr></thead><tbody>'+group.rooms.map(r=>'<tr><th scope="row">'+esc(r.room)+'</th>'+r.p.map(p=>'<td><strong>'+price(p)+'</strong></td>').join('')+'</tr>').join('')+'</tbody></table><h3 class="room">Điều kiện cần biết</h3><ul class="season-notes">'+hotel.notes.map(n=>'<li>'+esc(n)+'</li>').join('')+'</ul>';
}
function drawSeason(){
 const hotel=seasonal.find(x=>x.key===el('season-hotel').value)??seasonal[0];
 el('season-output').innerHTML=seasonalHTML(hotel,el('season-market').value);
}
el('season-hotel').innerHTML=seasonal.map(x=>'<option value="'+x.key+'">'+esc(x.hotel)+'</option>').join('');
el('season-open').addEventListener('click',()=>showSeason());
el('season-hotel').addEventListener('change',pickMarkets);
el('season-market').addEventListener('change',drawSeason);
el('close-season').addEventListener('click',()=>el('season-dialog').close());
let programFilter='';
function programBlocks(r){
 const regular=r.tables.map((x,i)=>({names:classifyProgram(x),table:x,i}));
 const notes=r.offers?.length?[{names:['promotion'],notes:r.offers}]:[];
 return [...notes,...regular];
}
function rankedSeasonColumns(record,table){
 const rule=record.offers?.find(o=>o.baseTitle===table.title);
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
 if(!rule||today<rule.ciFrom||today>rule.coThrough||Date.now()-Date.parse(record.readAt)>7*86400000)return '';
 const occupancy=table.columns.findIndex(x=>refNorm(x)==='so khach');
 if(occupancy<0)return '';
 const seasons=table.columns.flatMap((column,i)=>{
  if(i<=occupancy)return [];
  const period=refColumn(column,[]);
  if(!period||!period.ranges.some(([,end])=>end>=Date.parse(today)))return [];
  const groups=new Map();
  for(const row of table.rows){
   if(!row[occupancy]||!Number.isInteger(row[i]))continue;
   const group=row[occupancy];
   if(!groups.has(group))groups.set(group,[]);
   groups.get(group).push([row[0],row[i]]);
  }
  if(!groups.size)return [];
  const body=[...groups].map(([group,rows])=>'<section><h5>'+esc(group)+'</h5><table><tbody>'+rows.sort((a,b)=>a[1]-b[1]).map(([room,price])=>'<tr><th scope="row">'+esc(room)+'</th><td>'+money(price)+'</td></tr>').join('')+'</tbody></table></section>').join('');
  const current=period.ranges.some(([start,end])=>start<=Date.parse(today)&&Date.parse(today)<=end);
  return [{column,body,current}];
 });
 if(!seasons.length)return '';
 const active=Math.max(0,seasons.findIndex(s=>s.current));
 return '<div class="source-sheet-table" data-ranked-seasons><h4>Giá thấp trước · VNĐ/phòng/đêm</h4><label>Kỳ / mùa <select data-season-choice>'+seasons.map((s,i)=>'<option value="'+i+'"'+(i===active?' selected':'')+'>'+esc(s.column)+'</option>').join('')+'</select></label>'+seasons.map((s,i)=>'<div data-season-rows="'+i+'"'+(i===active?'':' hidden')+'>'+s.body+'</div>').join('')+'</div>';
}
document.addEventListener?.('change',event=>{
 const select=event.target.closest?.('[data-season-choice]');
 if(select)select.closest('[data-ranked-seasons]').querySelectorAll('[data-season-rows]').forEach(group=>{group.hidden=group.dataset.seasonRows!==select.value;});
});

const policyViews=new WeakMap();
function policyStayKey(v){return JSON.stringify([v.ci,v.co,v.units,v.adults,v.kids,v.ages??[],v.market]);}
function askPolicyMarkup(question){
 return '<p>'+esc(question)+'</p><button type="button" class="action soft" data-ask-policy="'+esc(question)+'">Soạn câu hỏi về phụ thu</button>';
}
function resultPolicyButton(hotel,room,program,record,table,offer){
 const stay='Nhận '+fmt(selected.ci)+', trả '+fmt(selected.co);
 program=program|| (offer?optionProgram(offer):'');
 const context=[hotel,room,program,stay].filter(Boolean).join(' · ');
 if(offer?.scoped){
  record={gid:offer.gid,sourceDigest:offer.sourceDigest};
  table={title:offer.programTitle};program=offer.programTitle;
 }
 let question=selected.kids?'Nhờ team xác nhận số trẻ được miễn tiền phòng, phí ăn sáng và giá giường phụ theo tuổi từng trẻ, cùng đơn vị tính.':'Nhờ team xác nhận phụ thu bắt buộc theo khách hoặc theo phòng, đơn vị tính và điều kiện đổi hủy cho kỳ ở này.';
 let details='';
 const exact=record&&table&&program===table.title;
 if(exact)details='<p role="status">Đang kiểm tra chính sách cho kỳ ở…</p>';
 else if(offer?.rule&&!offer.reason&&selected.ci>=offer.rule.from&&dateAt(selected.co,-1)<=offer.rule.end){
  details='<p>Ăn sáng buffet cho khách tiêu chuẩn. Bảng Promotion ghi miễn phụ thu ăn sáng cho tối đa 2 trẻ dưới 6 tuổi. Từ 12 tuổi bắt buộc kê giường phụ.</p>';
  const holidays=offer.nightItems.filter(night=>offer.rule.holidays.includes(night.date));
  if(holidays.length)details+='<p>Phụ thu lễ '+money(offer.surcharge)+'/phòng/đêm đã tính trong giá các đêm '+holidays.map(night=>fmt(night.date)).join(', ')+'. Kỳ có đêm lễ yêu cầu ít nhất 2 đêm.</p>';
  question='Nhờ team xác nhận phụ thu ăn sáng cho trẻ 6–11 tuổi tính theo bữa hay theo đêm và mức, đơn vị của giường phụ kèm ăn sáng.';
 }
 const attr=exact?' data-policy-gid="'+record.gid+'" data-policy-digest="'+esc(record.sourceDigest)+'"':'';
 return '<details class="conditions" data-stay-policy data-selection="'+esc(policyStayKey(selected))+'" data-hotel="'+esc(hotel)+'" data-room="'+esc(room)+'" data-program="'+esc(program)+'" data-unit="'+(offer?.villa?'villa':offer?'room':'')+'"'+attr+' style="width:100%"><summary style="min-height:44px;align-content:center">Chính sách &amp; phụ thu</summary><p><strong>'+esc(context)+'</strong></p><div data-policy-result>'+details+(exact?'':askPolicyMarkup(question))+'</div></details>';
}
function policyMarkup(r,table){
 const sheet=r.tables.indexOf(table)+1;
 return '<a class="action soft" href="./catalog.html?gid='+Number(r.gid)+'&amp;sheet='+sheet+'&amp;refv='+encodeURIComponent(r.sourceDigest)+'&amp;policy=1#chinh-sach">Xem chính sách của bảng này</a>';
}
function currentPolicySelection(panel){
 return panel.dataset.selection===policyStayKey(selected)&&panel.dataset.selection===policyStayKey(vals());
}
async function readDatedPolicy(panel){
 const data=panel.dataset;
 const params=new URLSearchParams({gid:data.policyGid,digest:data.policyDigest,table:data.program,room:data.room,mode:'dated-policy',ci:selected.ci,co:selected.co,units:String(selected.units),market:selected.market});
 const res=await siteFetch('./catalog.html?'+params,{cache:'no-store',credentials:'same-origin'});
 if(!res.ok||res.redirected)throw Error();
 const dto=await res.json();
 if(typeof dto?.text!=='string'&&typeof dto?.question!=='string')throw Error();
 return dto;
}
async function loadDatedPolicy(panel,copy=false){
 const target=panel.querySelector('[data-policy-result]'),prior=policyViews.get(panel),request={};
 policyViews.set(panel,request);
 const stillHere=()=>panel.isConnected&&panel.open&&policyViews.get(panel)===request;
 const changed=()=>{target.textContent='Ngày ở hoặc thông tin khách đã thay đổi. Chị tra lại giá để kiểm tra chính sách đúng kỳ.';};
 if(!currentPolicySelection(panel)){changed();return;}
 try{
  const value=await readDatedPolicy(panel);
  if(!stillHere())return;
  if(!currentPolicySelection(panel)){changed();return;}
  const excerpt=value.sections?.map(([name,body])=>'<p><strong>'+esc(name)+'</strong> '+esc(body)+'</p>').join('')??'';
  if(!value.text){target.innerHTML=excerpt+askPolicyMarkup(value.question);return;}
  request.text=value.text;
  if(copy&&prior?.text===value.text){
   try{await navigator.clipboard.writeText(value.text);if(stillHere())target.querySelector('[role=status]').textContent='Đã sao chép chính sách.';}
   catch{if(stillHere()){const field=target.querySelector('textarea')??document.createElement('textarea');field.readOnly=true;field.value=value.text;field.setAttribute('aria-label','Nội dung chính sách để sao chép');target.append(field);field.focus();field.select();target.querySelector('[role=status]').textContent='Chạm giữ để sao chép nội dung đã chọn.';}}
   return;
  }
  target.innerHTML=(copy?'<p style="white-space:pre-line">'+esc(value.text)+'</p>':excerpt+'<p>Phụ thu chưa được cộng vào tiền phòng.</p>')+'<button type="button" class="action soft" data-copy-stay-policy>Sao chép chính sách</button><p role="status">'+(copy?'Chính sách vừa thay đổi. Chị xem lại rồi bấm sao chép.':'')+'</p>';
 }catch{if(stillHere())target.innerHTML='<p role="status">Chưa đọc được chính sách cho kỳ ở này.</p><button type="button" class="action soft" data-policy-retry>Thử lại</button>';}
}
document.addEventListener?.('toggle',event=>{
 const panel=event.target;
 if(panel.matches?.('[data-stay-policy][data-policy-gid]')&&panel.open)loadDatedPolicy(panel);
},true);
document.addEventListener?.('click',event=>{
 const button=event.target.closest?.('[data-ask-policy],[data-copy-stay-policy],[data-policy-retry]');
 if(!button)return;
 const panel=button.closest('[data-stay-policy]');
 if(!panel)return;
 if(button.hasAttribute('data-ask-policy')){
  if(!currentPolicySelection(panel)){panel.querySelector('[data-policy-result]').textContent='Thông tin khách hoặc kỳ ở đã thay đổi. Chị tra lại trước khi soạn yêu cầu.';return;}
  const data=panel.dataset;openRoomRequest(data.hotel,data.room,data.unit==='villa'?true:data.unit==='room'?false:undefined,data.program,button.dataset.askPolicy);
 }else loadDatedPolicy(panel,button.hasAttribute('data-copy-stay-policy'));
});
function standardMarkup(r,asOf,organized=false){
 if(salesHold(r.gid))return reviewNotice(r.gid);
 if(needsReview(r.gid))return reviewNotice(r.gid);
  const field=(label,value)=>value?'<span><b>'+label+':</b> '+esc(value)+'</span>':'';
  const cells=(a,tag)=>a.map(c=>'<'+tag+(tag==='th'?' scope="col"':'')+'>'+(typeof c==='number'?money(c):c?esc(c):'–')+'</'+tag+'>').join('');
  const asOfDate=asOf&&Number.isFinite(Date.parse(asOf))?new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(asOf)):'';
  const link='<a class="action soft source-link" href="./catalog.html?gid='+Number(r.gid)+'">Xem bảng giá tham khảo của khách sạn</a>';
  const info='<p class="source-context">Bản tham khảo từ file Chuẩn'+(asOfDate?' · '+esc(asOfDate):'')+'. Có thể có giai đoạn đã hết hạn; kiểm tra ngày áp dụng, hạn đặt và quyền lợi trước khi báo khách.</p><div class="source-metadata">'+field('Thị trường',r.market)+field('Lưu trú',r.stay)+field('Đặt trước',r.booking)+field('Tab cập nhật',r.updated)+field('Đọc tab thành công',r.readAt?new Date(r.readAt).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'')+'</div>';
  const all=programBlocks(r),chosen=organized&&programFilter?all.filter(b=>b.names.includes(programFilter)):all;
  const filters=organized&&all.length?'<div class="program-filters" aria-label="Lọc loại bảng giá">'+[['','Tất cả'],...PROGRAM_ORDER.filter(k=>all.some(b=>b.names.includes(k))).map(k=>[k,PROGRAM_LABELS[k]])].map(([k,l])=>'<button class="chip" type="button" data-program-filter="'+k+'" aria-pressed="'+String(programFilter===k)+'">'+l+'</button>').join('')+'</div>':'';
  const cards=chosen.map((entry,idx)=>{
   const badges=entry.names.map(k=>'<span class="program-badge program-'+k+'">'+PROGRAM_LABELS[k]+'</span>').join('');
   if(entry.notes)return '<section class="program-notes">'+badges+'<h3>Ưu đãi ghi trong file Chuẩn</h3>'+entry.notes.map(o=>'<article><h4>'+esc(o.title)+'</h4><p>'+esc(o.rule)+'</p><p class="caption">'+esc(o.conditions)+'</p></article>').join('')+'</section>';
   const b=entry.table;
   const ranked=rankedSeasonColumns(r,b);
   return '<details class="source-block"'+(idx===0||organized&&chosen.length===1?' open':'')+'><summary>'+badges+'<span>'+esc(b.title||(entry.names.length===1&&entry.names[0]!=='other'?PROGRAM_LABELS[entry.names[0]]:'Bảng giá '+(entry.i+1)))+'</span></summary>'+ranked+'<div class="source-sheet-table" tabindex="0" role="region" aria-label="Bảng giá cuộn ngang"><table><thead><tr>'+cells(b.columns,'th')+'</tr></thead><tbody>'+b.rows.map(row=>'<tr>'+cells(row,'td')+'</tr>').join('')+'</tbody></table></div>'+policyMarkup(r,b)+'</details>';
  }).join('');
  return info+filters+(cards||'<p>Chưa có bảng cho lựa chọn này. Cần Times xác nhận điều kiện áp dụng.</p>')+link;
}
async function showStandard(id){
 const n=++standardRequest, op=el('standard-output'), title=el('standard-title');
 title.textContent='Bảng giá gốc';op.textContent='Đang mở bảng giá…';
 el('standard-dialog').showModal();
 try{
  const res=await siteFetch('/api/standard-pricebook/'+encodeURIComponent(id),{cache:'no-store'});
  if(!res.ok)throw Error('Unavailable');
  const {record:r,asOf}=await res.json();
  if(n!==standardRequest || !el('standard-dialog').open)return;
  title.textContent=r.name;
  op.innerHTML=standardMarkup(r,asOf);
 }catch{if(n===standardRequest)op.textContent='Chưa tải được bảng giá. Chị thử mở lại sau ít phút.';}
}
el('close-standard').addEventListener('click',()=>{standardRequest++;el('standard-dialog').close()});
el('catalog-grid').addEventListener('click',e=>{const b=e.target.closest('[data-season]');if(b)showSeason(b.dataset.season);const a=e.target.closest('[data-standard]');if(a)showStandard(a.dataset.standard);});
async function readInventory(){
 const response=await siteFetch('/api/inventory',{cache:'no-store'});
 if(!response.ok||response.redirected)throw Object.assign(Error(),{stockAccessDenied:response.redirected||[401,403,404].includes(response.status)});
 const d=await response.json(),stamp=Date.parse(d.checkedAt);
 if(d.firstNight!=='2027-01-01'||!Number.isFinite(stamp)||stamp>Date.now()+120000||stamp<stockSourceAt||!['synced','snapshot'].includes(d.mode))throw Error();
 for(const item of stockIndex){
  const slots=d.slots?.[item.key];
  if(!Array.isArray(slots)||slots.length!==90||slots.some(v=>v!==null&&(!Array.isArray(v)||v.length!==3||!Number.isSafeInteger(v[0])||v[0]<0||v[0]>20||!Number.isSafeInteger(v[1])||v[1]<1||v[1]>60||![0,1].includes(v[2])||(v[2]&&v[0]!==0))))throw Error();
 }
 return {data:d,stamp};
}
function adoptInventory({data:d,stamp}){
 if(stamp<stockSourceAt)throw Error();
 stockIndex=stockIndex.map(item=>({...item,nights:Object.fromEntries(d.slots[item.key].flatMap((v,i)=>v==null?[]:[[dateAt(d.firstNight,i),{qty:v[0],release:dateAt(d.firstNight,i-v[1]),stop:v[2]===1}]]))}));
 stockSourceAt=stamp; stockExpires=stamp+(d.mode==='synced'?3:24)*3600000;
}
function showInventorySource(){
 const label=el('inventory-source');
 if(stockAccessDenied||sourceSessionLost){label.textContent='Cần kiểm tra lại phiên truy cập để xem quỹ.';return;}
 if(!stockSourceAt){label.textContent=stockReadFailed?'Chưa đọc được bảng quỹ. Bấm Kiểm tra quỹ để thử lại.':'Đang đọc bảng quỹ…';return;}
 const extra=Date.now()>=stockExpires?' · Quỹ đã quá hạn.':stockReadFailed?' · Chưa đọc được bản mới hơn.':'';
 label.textContent='Quỹ được kiểm tra lúc '+fmtStamp(stockSourceAt)+' (giờ Việt Nam)'+extra;
}
async function loadInventory(){
 const request=++inventoryReadNumber;
 try{
  const latest=await readInventory();
  if(request!==inventoryReadNumber)return;
  adoptInventory(latest);
  stockAccessDenied=false;stockReadFailed=false;
  clearTimeout(inventoryTimer);
  if(Date.now()<stockExpires)inventoryTimer=setTimeout(()=>{showInventorySource();drawStock();render();},stockExpires-Date.now()+30);
 }catch(error){
  if(request!==inventoryReadNumber)return;
  stockReadFailed=true;
  if(error.stockAccessDenied)stockAccessDenied=true;
 }
 showInventorySource();drawStock();render();
}
let inventoryTimer;
async function loadSourceDirectory(retryGuard=false){
 const retry=el('source-retry'),warning=el('source-warning');
 if(retry.disabled)return;
 retry.disabled=true;
 let message='Chưa tải đủ bảng giá. Các lựa chọn đang hiện có thể chưa đầy đủ.';
 try{
  const read=async path=>{
   const response=await siteFetch(path,{cache:'no-store'});
   if([401,403,404].includes(response.status)||response.redirected)markSourceSessionLost();
   if(!response.ok||response.redirected)throw Error();
   return response.json();
  };
  const data=await read('/api/standard-pricebook');
  if(!Array.isArray(data.entries)||data.entries.length!==hotelIndex.length)throw Error();
  sourceEntries=data.entries;
  if(data.entries.some(e=>Object.hasOwn(scopedKeys,e.id)))refreshScopedOffers();
  if(typeof location!=='undefined'&&location.hash?.startsWith('#gia-gid/'))readRoute();
  el('price-audit-open').hidden=false;
  render();
  let promotions=[];
  if(false){
   const detail=await read('/api/standard-pricebook/700000001');
   if(detail?.record?.gid!==963106010)throw Error();
   promotions=princeRows(detail.record);
  }
  if(retryGuard||sourceSessionLost){
   message='Chưa xác minh được phiên bản bảng giá. Chị thử lại để tra giá theo kỳ.';
   if(!await checkCatalogGuard())throw Error();
   sourceSessionLost=false;
  }
  princePromotions=promotions;homeDirectoryReady=true;
  render();
  warning.hidden=true;
 }catch{
  homeDirectoryReady=false;
  if(!sourceSessionLost)el('source-message').textContent=message;
  warning.hidden=false;
  render();
 }finally{retry.disabled=false;}
}
el('source-retry').addEventListener('click',()=>loadSourceDirectory(true));
checkCatalogGuard().then(()=>render());
loadHomeOffers();
loadSourceDirectory();
el('form').addEventListener('input',()=>{
 if(searched)drawHomeOffers();
 if(avanaGuestApproval&&avanaGuestApproval.party!==avanaPartyKey(vals())){clearAvanaApproval();render();}
});
el('form').addEventListener('change',e=>{
 if(['ci','co','units','adults','kids','market'].includes(e.target.id)||e.target.id?.startsWith('age-'))render();
});
el('form').addEventListener('invalid',e=>{
 if(e.target.id?.startsWith('age-')){el('guest-choice').open=true;render();}
},true);
el('form').addEventListener('submit',e=>{e.preventDefault();resetQuoteView();hideSuggestions();if(activeHotel){render(vals());el('guest-choice').open=false;el('detail-output').scrollIntoView({block:'start'});return;}searched=true;quoteLimit=el('query').value.trim()?6:3;render(vals());el('guest-choice').open=false;el('quote-results-section').scrollIntoView({block:'start'});});
el('quote-more').addEventListener('click',()=>{quoteLimit+=6;render();});
el('edit-stay').addEventListener('click',()=>{el('search-title').scrollIntoView({block:'start'});if(typeof el('ci').focus==='function')el('ci').focus({preventScroll:true});});
el('sort').addEventListener('change',()=>render());
el('area').addEventListener('change',()=>{catalogLimit=12;updateRegions();listCatalog();});
for(const id of ['region','stars'])el(id).addEventListener('change',()=>{catalogLimit=12;listCatalog();});
el('show-more').addEventListener('click',()=>{catalogLimit+=12;listCatalog();});
updateRegions();
const queryInput=el('query'),suggestions=el('suggestions');
const destinations=[...new Set(hotelIndex.map(x=>x.region))];
const searchableHotels=hotelIndex.map(x=>({...x,searchKey:termText(x.name)}));
function hideSuggestions(){suggestions.hidden=true;}
function showSuggestions(){
 const q=termText(queryInput.value);
 if(q.length<2){hideSuggestions();return;}
 const words=q.split(/\s+/);
 const match=x=>words.every(w=>x.includes(w));
 const places=destinations.filter(x=>match(termText(x))).slice(0,2).map(x=>({name:x,region:'Điểm đến'}));
 const hotels=searchableHotels.filter(x=>match(x.searchKey)).sort((a,b)=>Number(b.searchKey.startsWith(q))-Number(a.searchKey.startsWith(q))).slice(0,5);
 const matches=[...places,...hotels];
 suggestions.innerHTML=matches.map(x=>'<button type="button" data-suggestion="'+esc(x.name)+'"><strong>'+esc(x.name)+'</strong><small>'+esc(x.region)+'</small></button>').join('');
 suggestions.hidden=!matches.length;
}
queryInput.addEventListener('input',showSuggestions);
queryInput.addEventListener('focus',showSuggestions);
el('form').addEventListener('keydown',e=>{if(e.key==='Escape'&&!suggestions.hidden){e.preventDefault();hideSuggestions();queryInput.focus();hideSuggestions();}else if(e.target===queryInput&&e.key==='ArrowDown'&&!suggestions.hidden){e.preventDefault();suggestions.querySelector('button')?.focus();}});
el('form').addEventListener('focusout',e=>{if(e.relatedTarget&&!el('query').closest('.search-location').contains(e.relatedTarget))hideSuggestions();});
document.addEventListener?.('pointerdown',e=>{if(!e.target.closest('.search-location'))hideSuggestions();});
suggestions.addEventListener('click',e=>{const b=e.target.closest('button[data-suggestion]');if(!b)return;queryInput.value=b.dataset.suggestion;hideSuggestions();if(!el('form').checkValidity()){el('guest-choice').open=true;}el('form').requestSubmit();});
el('only-stock').addEventListener('change',()=>render());
for(const name of ['ci','co'])el(name).addEventListener('change',()=>{el(name+'-vn').textContent=el(name).value?fmt(el(name).value):'';});
document.querySelectorAll('[data-q]').forEach(b=>b.addEventListener('click',()=>{resetQuoteView();el('query').value=b.dataset.q;searched=!!b.dataset.q;render(vals());if(b.dataset.q&&matchMedia('(max-width:620px)').matches)el('quote-results-section').scrollIntoView({block:'start'});}));
el('close-manual-copy').addEventListener('click',()=>el('manual-copy').close());
el('results').addEventListener('click',async e=>{
 if(e.target.closest('[data-property]')?.dataset?.property){enterProperty(e);return;}
 const b=e.target.closest('button');if(!b)return;
 if(b.hasAttribute('data-avana-eligibility')){confirmAvanaParty(b);return;}
 if(b.hasAttribute('data-reset')){example();return;}
 if(b.hasAttribute('data-show-all')){el('only-stock').checked=false;render();return;}
 if(b.hasAttribute('data-room-request')){const item=shown[Number(b.dataset.roomRequest)];if(item)openQuotedRoomRequest(item);return;}
 if(b.hasAttribute('data-export-pdf')){await exportPortalQuotePdf(b,shown[Number(b.dataset.exportPdf)]);return;}
 if(!b.hasAttribute('data-copy'))return;
 await copyQuote(b,shown[Number(b.dataset.copy)]);
});
let auditData=null,auditLimit=18;
async function openPriceAudit(){
 if(!sourceEntries.length)return;
 el('price-audit').showModal();
 if(auditData){drawPriceAudit();return;}
 el('price-audit-status').textContent='Đang tải danh sách…';
 try{
  const r=await siteFetch('/api/standard-pricebook/audit',{cache:'no-store'});if(!r.ok)throw Error();
  const x=await r.json();
  if(!Array.isArray(x.items)||x.items.length!==hotelIndex.length||!Number.isFinite(Date.parse(x.asOf)))throw Error();
  auditData=x;drawPriceAudit();
 }catch{el('price-audit-status').textContent='Chưa tải được kết quả rà bảng giá. Thử mở lại sau.';}
}
function drawPriceAudit(){
 if(!auditData)return;
 const items=auditData.items,query=el('price-audit-query').value,f=el('price-audit-filter').value;
 const matches=items.filter(x=>hotelIndex[x.i]&&(!f||x.state===f)&&terms(query,hotelIndex[x.i].name+' '+hotelIndex[x.i].region));
 const count=items.filter(x=>x.state==='sample').length;
 el('price-audit-status').textContent='Bản chụp '+fmtStamp(auditData.asOf)+' · '+items.length+' mục · '+count+' có kỳ tính được từ bảng Chuẩn · '+matches.length+' khớp bộ lọc.';
 el('price-audit-rows').innerHTML=matches.slice(0,auditLimit).map(x=>{
  const hotel=hotelIndex[x.i],label=x.state==='sample'?'Có kỳ tính được':x.state==='source'?'Chỉ có tab nguồn':'Cần chuẩn hóa điều kiện';
  const note=x.sample?'Ví dụ '+fmt(x.sample.ci)+' – '+fmt(x.sample.co):x.reason;
  return '<article class="audit-row"><div><p class="loc">'+esc(hotel.region)+'</p><h3>'+esc(hotel.name)+'</h3><p class="caption">'+esc(note)+'</p>'+(x.updated?'<small>Tab ghi cập nhật: '+esc(x.updated)+'</small>':'')+'</div><div><span class="pill '+(x.state==='sample'?'yes':'ask')+'">'+label+'</span><a class="action soft property-link" data-audit-property="'+slug(hotel)+'" href="'+propertyPath(hotel)+'/season">Mở bảng của khách sạn</a></div></article>';
 }).join('')||'<p>Không có kết quả theo bộ lọc.</p>';
 el('price-audit-more').hidden=matches.length<=auditLimit;
}
el('price-audit-open').addEventListener('click',openPriceAudit);
el('price-audit-close').addEventListener('click',()=>el('price-audit').close());
el('price-audit-query').addEventListener('input',()=>{auditLimit=18;drawPriceAudit();});
el('price-audit-filter').addEventListener('change',()=>{auditLimit=18;drawPriceAudit();});
el('price-audit-more').addEventListener('click',()=>{auditLimit+=18;drawPriceAudit();});
el('price-audit-rows').addEventListener('click',e=>{
 const a=e.target.closest('[data-audit-property]'),h=a&&propertiesBySlug.get(a.dataset.auditProperty);
 if(!h||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button>0)return;
 e.preventDefault();el('price-audit').close();detailReturn='catalog-grid';
 if(typeof history!=='undefined')history.pushState({detailFrom:true},'',propertyPath(h)+'/season');
 activateDetail(h,'season');
});
function roomRequestButton(i,kind='quoted',primary=false,question=''){
 return '<button class="action '+(primary?'copy':'soft')+' room-request-button" type="button" data-room-request="'+(i??'')+'" data-room-request-kind="'+kind+'"'+(question?' data-question="'+esc(question)+'"':'')+'>Soạn yêu cầu kiểm tra phòng</button>';
}
function quoteSourceTime(r){if(r.seenRateAt)return r.seenRateAt;return r.scoped||r.reviewed||r.rule?r.checkedAt:loadedRateAt?new Date(loadedRateAt).toISOString():null;}
function travellerLine(v,unit='phòng/căn'){
 const ages=v.kids&&v.ages?.every(a=>Number.isInteger(a))?' (tuổi: '+v.ages.join(', ')+')':'';
 return v.units+' '+unit+' · '+v.adults+' người lớn'+(v.kids?' · '+v.kids+' trẻ em'+ages:'')+(v.market==='inbound'?' · Inbound':' · Nội địa');
}
function confirmAvanaParty(button){
 const model=scopedOffers.find(row=>row.gid===810879132);
 if(!model||stayFormMessage(selected)||avanaPartyKey(vals())!==avanaPartyKey(selected))return;
 if(button.dataset.avanaEligibility==='clear')clearAvanaApproval();
 else if(compute(model,selected)?.confirmAvanaMarket){
  avanaGuestApproval={party:avanaPartyKey(selected),digest:model.sourceDigest};
  resetQuoteView();
 }
 render();
}
function openQuotedRoomRequest(item){
 const missing=item.stock?.missing??[];
 const instructions=[];
 if(missing.length)instructions.push('Nhờ kiểm tra thêm quỹ hoặc hạng thay thế cho các đêm '+missing.map(row=>fmt(row.date)).join(', ')+'.');
 if(item.reason)instructions.push(item.reason+' Nhờ kiểm tra giá và điều kiện áp dụng cho đúng kỳ trên.');
 if(!instructions.length&&!item.full)instructions.push('Nhờ xác nhận đủ '+selected.units+' '+(item.villa?'căn':'phòng')+' cho từng đêm của kỳ trên.');
 openRoomRequest(item.hotel,item.room,item.villa,optionProgram(item),instructions.join(' '));
}
function roomRequestDraft(hotel,room,v,villa,program,question){
 const n=nDays(v.ci,v.co);
 if(!hotel||!Number.isInteger(n)||n<1||n>31)return '';
 return ['Chào team Sales Times, nhờ kiểm tra phòng giúp mình:',
  'Khách sạn: '+hotel,'Hạng: '+(room||'Nhờ tư vấn hạng phù hợp'),...(program?['Chương trình: '+program]:[]),
  'Nhận '+fmt(v.ci)+' · trả '+fmt(v.co)+' · '+n+' đêm',
  travellerLine(v,villa===true?'căn':villa===false?'phòng':'phòng/căn'),
  (question||'Nhờ xác nhận còn đủ phòng cả kỳ, giá cuối cùng, phụ thu và điều kiện áp dụng.')+' Cảm ơn team!'].join('\n');
}
function openRoomRequest(hotel,room,villa,program,question){
 if(stayFormMessage(selected)){render();return;}
 const text=roomRequestDraft(hotel,room,selected,villa,program,question);
 if(!text)return;
 el('room-request-text').value=text;el('room-request-status').textContent='';el('room-request-copy').textContent='Sao chép yêu cầu';
 el('room-request').showModal();
}
el('room-request-close').addEventListener('click',()=>el('room-request').close());
el('room-request-copy').addEventListener('click',async()=>{
 const box=el('room-request-text');if(!box.value)return;
 try{await navigator.clipboard.writeText(box.value);el('room-request-copy').textContent='Đã sao chép';el('room-request-status').textContent='Nội dung đã sẵn sàng để gửi Sales Times.';}
 catch{box.focus();box.select();el('room-request-status').textContent='Chạm giữ để sao chép nội dung.';}
});
async function readPrinceOffers(){
 const response=await siteFetch('/api/standard-pricebook/'+quoteGids.prince,{cache:'no-store'});
 if([401,403,404].includes(response.status)||response.redirected)markSourceSessionLost();
 if(!response.ok||response.redirected)throw Error();
 const {record}=await response.json();
 if(record?.gid!==Number(quoteGids.prince)||!Number.isFinite(Date.parse(record.readAt))||Date.parse(record.readAt)>Date.now()+300000)throw Error();
 return princeRows(record);
}
async function copyQuote(b,item){
 if(!item)return;
 if(stayFormMessage(selected)){quoteRecheck('Ngày ở hoặc số khách vừa thay đổi. Vui lòng tra lại trước khi sao chép.',true);return;}
 const epoch=quoteEpoch,request=++copyRequest,stay=JSON.stringify(selected),form=JSON.stringify(vals());
 const abandoned=()=>epoch!==quoteEpoch||request!==copyRequest||stay!==JSON.stringify(selected)||form!==JSON.stringify(vals());
 const initial=Object.hasOwn(item,'total')?item:compute(item,selected);
 if(salesHold(item.gid||quoteGids[quoteGroup(item)])){quoteRecheck(salesHold(item.gid||quoteGids[quoteGroup(item)]),false,item);return;}
 if(!initial||initial.total==null||initial.stock?.missing?.length){render();return;}
 const hasRate=snapshot.some(row=>row.key===item.key);
 const hasStock=stockIndex.some(row=>row.key===item.key);
 let r;
 try{
  const [rates,inventory,promotions,scoped]=await Promise.all([hasRate?readRateState():null,hasStock?readInventory():null,item.rule?readPrinceOffers():null,item.scoped?readScopedOffers(item.gid):null]);
  const validGuard=await checkCatalogGuard();
  if(abandoned())return;
  if(!validGuard||needsReview(quoteGids[quoteGroup(item)])){
   render();
   const retry=!validGuard&&!sourceSessionLost;
   quoteRecheck(retry?'Chưa đọc lại được phiên bản bảng giá. Chị có thể thử lại cho hạng phòng này.':'Bảng giá cần được xác minh lại. Vui lòng yêu cầu Times kiểm tra phòng.',false,item,retry);
   return;
  }
  if(rates)adoptRateState(rates);
  if(inventory)adoptInventory(inventory);
  if(promotions)princePromotions=promotions;
  if(scoped){
   if(scoped.revision!==guardRevision||!useScopedOffers(scoped,item.gid)){
    quoteRecheck('Bảng giá vừa đổi phiên. Chị tra lại để xem giá hiện hành.',false,item,true);return;
   }
  }
  const model=allQuoteRows().find(row=>row.key===item.key&&row.room===item.room&&row.hotel===item.hotel);
  r=model&&compute(model,selected);
  if(!r||r.total==null||r.stock?.missing?.length||(hasStock&&Date.now()>=stockExpires)){
   render();
   quoteRecheck(r?.stock?.missing?.length?'Quỹ hiện tại không đủ cho kỳ ở. Vui lòng yêu cầu kiểm tra phòng.':r?.reason||'Giá, ưu đãi hoặc quỹ đã hết hiệu lực. Vui lòng yêu cầu Times kiểm tra phòng.',false,r??item);return;
  }
 }catch{if(!abandoned()){render();quoteRecheck('Chưa đọc lại được nguồn giá hoặc quỹ hiện tại. Vui lòng thử lại trước khi sao chép.',false,item,!sourceSessionLost);}return;}
 if((r.scoped&&initial.sourceDigest!==r.sourceDigest)||quoteSignature(initial)!==quoteSignature(r)){
  render();
  quoteRecheck(initial.total!==r.total?'Tổng đã xem: '+money(initial.total)+'. Tổng mới: '+money(r.total)+'. Hãy xem lại giá mới trước khi sao chép.':'Điều kiện, giá từng đêm hoặc quỹ đã thay đổi. Hãy xem lại kết quả trước khi sao chép.',true,item);return;
 }
 const unit=r.villa?'căn':'phòng';
 const ages=selected.kids&&selected.ages?.length===selected.kids?' ('+selected.ages.join(', ')+' tuổi)':'';
 const guests=selected.adults+' người lớn'+(selected.kids?', '+selected.kids+' trẻ em'+ages:'');
 const notes=r.note??'';
 const benefits=verifiedQuoteBenefit(notes);
 const terms=r.scoped&&r.guestTerms?[r.guestTerms]:[];
 if(notes.includes('Chưa gồm vé Vườn Quốc gia Ba Vì.'))terms.push('Giá chưa gồm vé Vườn Quốc gia Ba Vì.');
 if(r.rule)terms.push('Giá ưu đãi áp dụng cho khách thuộc thị trường châu Á hoặc Trung Đông.');
 if(notes.includes('khách quốc tịch Việt Nam'))terms.push('Giá áp dụng cho khách có quốc tịch Việt Nam.');
 else if(notes.includes('khách nội địa'))terms.push('Giá áp dụng cho khách nội địa.');
 if(selected.kids&&notes.includes('giá gồm ăn sáng và trẻ ngủ chung giường'))terms.push('Trẻ ngủ chung giường với bố mẹ, đã gồm bữa sáng.');
 const amount=n=>money(n).replace(/ đ$/,'đ');
 const rates=new Map();
 for(const night of r.nightItems){
  if(!rates.has(night.price))rates.set(night.price,[]);
  rates.get(night.price).push(fmt(night.date));
 }
 const unitLines=[...rates].map(([price,dates])=>(rates.size>1?dates.join(', ')+': ':'')+amount(price)+'/'+unit+'/đêm');
 const roomPrices=unitLines.length===1?['* Giá phòng: '+unitLines[0]]:['* Giá phòng theo từng đêm:',...unitLines.map(line=>'  '+line)];
 const arrival=selected.ci.slice(0,4)===selected.co.slice(0,4)?fmt(selected.ci).slice(0,5):fmt(selected.ci);
 const quoteVm=buildPublicQuoteViewModel({
  hotelName:r.hotel,
  roomName:r.customerRoom||r.room,
  programTitle:r.programTitle||r.label||'',
  programKind:r.rule?'promotion':(r.key?.startsWith('marriott-')||r.key?.startsWith('emp-')?'commit':''),
  fromDate:selected.ci,
  toDate:selected.co,
  nights:r.nights,
  rooms:selected.units,
  adults:selected.adults,
  declaredChildren:selected.kids,
  rawChildAges:selected.ages,
  rateStatus:r.total!=null?'EXACT':'NO_RATE_FOR_DATES',
  roomTotal:r.total,
  isVilla:Boolean(r.villa),
  structuredChildBands:Number.isInteger(r.freeChildUnder)?[{minAge:0,maxAge:Math.max(0,r.freeChildUnder-1),amount:0,unit:'VND/child/night',free:true}]:null
 });
 const vmSummaryLines=quoteVm.pricingLines.filter(ln=>!/^(?:Đơn giá:|Chi tiết đơn giá theo ngày:|- )/.test(ln));
 const text=['Em gửi anh/chị báo giá tại '+r.hotel+' ạ.',
  '• '+(r.customerRoom||r.room)+', '+selected.units+' '+unit+' cho '+guests,
  '• Nhận phòng '+arrival+', trả phòng '+fmt(selected.co)+' ('+r.nights+' đêm)',
  ...roomPrices,
  ...vmSummaryLines.map(ln=>'• '+ln),
  ...(benefits?['Bao gồm: '+benefits]:[]),...terms,
  '', 'Giá báo thời điểm hiện tại, check lại trước khi chuyển khoản ạ.'
 ].join('\n');
 try{await navigator.clipboard.writeText(text);if(abandoned())return;const trigger=b?.isConnected?b:quoteCopyButton(r)??b;if(trigger)trigger.textContent='Đã sao chép';el('copy-live').textContent='Đã sao chép báo giá.';}catch{if(abandoned())return;el('manual-copy-text').value=text;el('manual-copy').showModal();el('manual-copy-text').select();}
}

function detailState(){
 if(!activeHotel)return null;
 const h=activeHotel,k=pilotKey(h),source=sourceEntries[hotelIndex.indexOf(h)];
 return {h,k,source,season:seasonal.find(x=>x.key===k),stocks:stockIndex.filter(x=>quoteGroup(x)===k),quotes:allQuoteRows().filter(x=>quoteGroup(x)===k)};
}
const propertyReferences=new Map(),referencePending=new Map();
function propertyReferenceHTML(id){
 if(!id||!/^\d+$/.test(id))return '';
 const existing=propertyReferences.get(id);
 if(existing)return existing;
 if(!referencePending.has(id)){
  const wanted=activeHotel;
  const req=siteFetch('/api/standard-pricebook/'+encodeURIComponent(id),{cache:'no-store'}).then(res=>{
   if([401,403].includes(res.status)||res.redirected){markSourceSessionLost();throw Error();}
   if(!res.ok)throw Error();
   return res.json();
  }).then(data=>{
   if(data?.record?.gid!==Number(id)||!Array.isArray(data.record.tables))throw Error();
   if(propertyReferences.size>=10)propertyReferences.delete(propertyReferences.keys().next().value);
   propertyReferences.set(id,data);
  }).catch(()=>{if(!sourceSessionLost)propertyReferences.set(id,{failed:true});}).finally(()=>{
   referencePending.delete(id);
   if(sourceSessionLost){render();return;}
   if(activeHotel===wanted&&['season','quote'].includes(detailView))renderDetail();
  });
  referencePending.set(id,req);
 }
 return null;
}
function sourceReferenceMarkup(id){
 if(sourceSessionLost)return '<p>Chưa đọc được bảng giá riêng tư. Chị kiểm tra phiên đăng nhập rồi bấm Thử lại ở đầu trang.</p>';
 const data=propertyReferenceHTML(id);
 if(data?.record)return standardMarkup(data.record,data.asOf,true);
 if(data?.failed)return '<p>Chưa tải được bảng giá.</p><button type="button" class="action soft" data-reference-retry="'+id+'">Thử lại</button>';
 return '<p role="status">Đang tải bảng giá từ file Chuẩn…</p>';
}
let estimatedRooms=[];
function estimateMarkup(id,v,quoted=[]){
 estimatedRooms=[];
 if(salesHold(id))return reviewNotice(id)+roomRequestButton(null,'general',true,'Nhờ kiểm tra chương trình 2S cho đúng kỳ ở.');
 if(needsReview(id))return reviewNotice(id)+roomRequestButton(null,'general',true,'Nhờ xác minh giá hiện hành và hạng còn đủ phòng cho từng đêm.');
 const data=propertyReferenceHTML(id);
 if(!data)return '<p role="status">Đang đọc bảng giá để tính theo ngày…</p>';
 if(data.failed)return '<p>Chưa tải được bảng giá để ước tính.</p><button type="button" class="action soft" data-reference-retry="'+id+'">Thử lại</button>'+roomRequestButton(null,'general',false,'Nhờ kiểm tra hạng còn đủ phòng và giá từng đêm cho kỳ trên.');
 const x=computeReferenceEstimate(data.record,v,data.asOf);
 const roomNotice=data.record.gid===1490964273?'<p>Giá Superior Twin đang được đối chiếu với hợp đồng mới.</p>':'';
 if(!x.programs.length)return '<h3>Chưa có giá tính tự động cho kỳ này</h3>'+roomNotice+'<p>'+esc(x.reason)+'</p>'+roomRequestButton(null,'general',true,x.reason+' Nhờ kiểm tra hạng phù hợp và mức giá áp dụng từng đêm.');
 const rooms=new Map();
 for(const group of x.programs)for(const estimate of group.estimates){
   if(quoted.some(r=>r.room===estimate.room&&r.programTitle===group.title)&&!estimate.options?.length)continue;
   if(!rooms.has(estimate.room))rooms.set(estimate.room,[]);
   rooms.get(estimate.room).push({group,estimate});
 }
 if(!rooms.size)return '';
 const blocks=[...rooms].map(([name,choices])=>'<section class="estimate-program"><h3>'+esc(name)+'</h3><div class="estimate-grid">'+choices.map(({group:g,estimate:r})=>{
  const roomIndex=estimatedRooms.push({room:r.room,program:g.title})-1;
  const offers=(data.record.offers??[]).filter(o=>o.baseTitle===g.title);
  const options=(r.options??[]).map(o=>'<article><h5>'+esc(o.title)+'</h5><p>Áp dụng cho kỳ đã chọn · Tổng ước tính '+money(o.total)+'</p><p>'+esc(o.conditions)+'</p>'+resultPolicyButton(data.record.name,r.room,g.title+' · '+o.title,null,null)+roomRequestButton(estimatedRooms.push({room:r.room,program:g.title+' · '+o.title})-1,'estimate')+'</article>').join('');
  const excluded=offers.filter(o=>o.kind==='long'&&r.nights.length!==o.stayNights).map(o=>'<p>Không áp dụng · '+esc(o.title)+' yêu cầu '+o.stayNights+' đêm.</p>').join('');
 const dated=r.nights.map(x=>'<tr><th scope="row"><time datetime="'+x.date+'">'+fmt(x.date)+'</time></th><td>'+money(x.price)+'</td></tr>').join('');
  const salesNote=portalNeedsSalesCheck(g.title)?'<p class="quote-sales-check">Liên hệ Sales kiểm quỹ</p>':'';
  return '<article class="card estimate-card"><h4>'+esc(g.title)+'</h4><p class="estimate-total">'+money(r.total)+'<small> · '+v.units+' phòng/căn × '+r.nights.length+' đêm</small></p>'+salesNote+'<div class="nightly-rates"><h5 class="nightly-title">Giá từng đêm<small>Cho 1 phòng/căn</small></h5><div class="nightly-scroll'+(r.nights.length>7?' long" tabindex="0" role="region" aria-label="Cuộn để xem đủ giá từng đêm':'')+'"><table><tbody>'+dated+'</tbody></table></div></div>'+options+excluded+resultPolicyButton(data.record.name,r.room,g.title,data.record,data.record.tables.find(t=>t.title===g.title))+roomRequestButton(roomIndex,'estimate')+'</article>';
 }).join('')+'</div></section>').join('');
 return '<div class="estimate-result"><h3>Ước tính tiền phòng</h3>'+roomNotice+'<p class="season-tip">Cộng theo kỳ và từng chương trình từ file Chuẩn. Cần kiểm đủ điều kiện và phụ thu trước khi báo khách.</p>'+blocks+'<button type="button" class="action soft" data-detail-view="season">Đối chiếu bảng giá nguồn</button></div>';
}
function renderDetail(){
 const d=detailState();if(!d)return;
 const {h,source,season,stocks,quotes}=d,v=selected,dayCount=nDays(v.ci,v.co);
 const sourceButton=source&&/^[0-9]+$/.test(source.id)?'<button type="button" class="action soft" data-detail-source="'+source.id+'">'+(source.tables?'Xem bảng giá từ file Chuẩn':'Kiểm tra bảng giá tham khảo')+'</button>':'';
 el('property-place').textContent=h.region+(h.stars?' · '+h.stars+' sao':'');
 el('property-name').textContent=quotes[0]?.hotel??h.name;
 el('property-intro').textContent=selectedReferenceNote(h,source)||(quotes.length?'Tra giá cho hạng phòng và kỳ ở đã chọn.':'Xem thông tin giá đã có trong danh mục Times.');
 const panel=el('detail-output');
 const pricebookLink=el('property-full-pricebook'),pricebook=propertyReferencePath(h,source);
 pricebookLink.hidden=!pricebook;
 if(pricebook)pricebookLink.setAttribute('href',pricebook);
 el('detail-stay-box').hidden=detailView==='season';
 el('detail-status').textContent=detailView==='stock'?(stocks.length?el('inventory-source').textContent:''):detailView==='quote'?el('search-checked-at').textContent:'';
 if(detailView==='season'){
   const ref=sourceButton?sourceReferenceMarkup(source.id):'';
   const curated=season?'<div class="detail-season"><label class="field">Thị trường<select id="detail-market">'+season.variants.map((m,i)=>'<option value="'+i+'"'+(i===detailMarket?' selected':'')+'>'+esc(m.name)+'</option>').join('')+'</select></label>'+seasonalHTML(season,detailMarket)+'</div>':'';
   panel.innerHTML='<div class="detail-content"><div class="detail-heading"><h2>Bảng giá &amp; ưu đãi</h2></div>'+
    (ref?ref+(curated?'<details class="source-block detail-reference"><summary>Bảng mùa rút gọn</summary>'+curated+'</details>':''):(curated||(sourceEntries.length?'<p>Chưa có bảng giá để hiển thị.</p>':'<p>Bảng giá từ file Chuẩn chỉ xuất hiện khi tài khoản của chị có quyền xem.</p>')))+'</div>';return;
 }
 if(detailView==='stock'){
   panel.innerHTML='<div class="detail-content"><div class="detail-heading"><h2>Quỹ phòng từng đêm</h2></div><p class="caption">Theo bảng quỹ Times, chưa phải xác nhận đặt phòng.</p>'+
    (!(dayCount>0&&dayCount<=31)?'<p>Chọn kỳ ở từ 1 đến 31 đêm.</p>':!stocks.length?'<p>Chưa có quỹ Times được xác minh cho khách sạn này. Không có nghĩa là hết phòng.</p>':'<div class="detail-stock-grid">'+stocks.map(x=>{
     const state=checkStock(x,v.ci,v.co,v.units),badge=state.missing.length?stockPill('Thiếu phòng trong kỳ','no'):state.count>0?stockPill('Đủ theo bảng quỹ','yes'):'';
     return '<article class="card"><h3>'+esc(x.room)+'</h3>'+badge+'<div class="nightly-scroll'+(dayCount>7?' long" tabindex="0" role="region" aria-label="Quỹ từng đêm, cuộn để xem thêm':'')+'">'+state.nights.map(row=>'<div class="row night"><time datetime="'+row.date+'">'+fmt(row.date)+'</time><strong class="'+(row.qty===null?'unknown':row.qty<v.units?'warn':'')+'">'+(row.qty===null?'Cần xác nhận':row.qty+' '+esc(x.unit))+'</strong></div>').join('')+'</div></article>';
    }).join('')+'</div>')+'</div>';return;
 }
 const pending=stayFormMessage(v);
 if(pending){
  detailRows=[];estimatedRooms=[];
  panel.innerHTML=(salesHold(source?.id)?reviewNotice(source.id):'')+'<p role="status">'+esc(pending)+'</p>';
  return;
 }
 detailRows=quotes.map(r=>viewQuote(r,v)).filter(Boolean).sort(rankQuote);
 if(!(dayCount>0&&dayCount<=31)){panel.innerHTML='<p>Chọn kỳ ở từ 1 đến 31 đêm.</p>';return;}
 const best=detailRows.find(row=>quoteTier(row)===0);
 const group={key:pilotKey(h)||slug(h),name:quotes[0]?.hotel??h.name,rows:detailRows,best};
 const cards=detailRows.length?'<div class="cards hotel-detail-cards">'+detailRows.map((r,i)=>resultCard(r,i,v)).join('')+'</div>':
  (source?.tables?estimateMarkup(source.id,v):'<p>Chưa có giá tính tự động cho kỳ này.</p>'+roomRequestButton(null,'general',true,'Nhờ kiểm tra hạng còn đủ phòng và giá áp dụng từng đêm cho kỳ trên.'));
 let related='';
 if(source?.tables&&Object.hasOwn(scopedKeys,source.id)){
  if(scopedReadFailed)related='<p>Chưa đọc được giá để sao chép cho hạng này.</p><button class="action soft" type="button" data-scoped-retry>Thử lại</button>';
  if(detailRows.length&&!detailRows.some(r=>r.catalogBlocked)){
   const estimates=estimateMarkup(source.id,v,detailRows.filter(r=>r.total!=null));
   if(estimates)related+='<details><summary>Ước tính các hạng và chương trình</summary>'+estimates+'</details>';
  }
 }
 const link=!pricebook&&season?'<button type="button" class="action soft" data-detail-view="season">Xem bảng giá &amp; ưu đãi</button>':'';
 updateHotelList(panel,hotelOptions(group,v,cards+related+(link?'<div class="group-property">'+link+'</div>':''),openedOptions(panel),detailRows.indexOf(best)));
}
function setDetailView(view,focus=false){
 if(!['quote','season','stock'].includes(view))return;
 if(view!==detailView)copyRequest++;
 detailView=view;
 if(activeHotel&&typeof history!=='undefined'&&typeof location!=='undefined'){
  const gid=sourceEntries[hotelIndex.indexOf(activeHotel)]?.id;
  const gidRoute=gid&&location.hash.split('/').slice(0,2).join('/')==='#gia-gid/'+gid;
  history.replaceState(history.state,'',location.pathname+location.search+(gidRoute?'#gia-gid/'+gid:propertyPath(activeHotel))+(view==='quote'?'':'/'+view));
 }
 if(focus&&typeof el('detail-output').scrollIntoView==='function')el('detail-output').scrollIntoView({block:'start'});
 document.querySelectorAll('.property-nav [data-detail-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.detailView===view)));
 renderDetail();
}
function catalogReturnPath(hotel){
 if(typeof location==='undefined'||!location.search)return '';
 const gid=sourceEntries[hotelIndex.indexOf(hotel)]?.id;
 const from=new URLSearchParams(location.search);
 if(!gid||from.get('from')!=='catalog'||from.get('gid')!==gid||location.hash.split('/')[1]!==gid||!location.hash.startsWith('#gia-gid/'))return '';
 const params=new URLSearchParams({gid});
 const version=from.get('refv');
 if(/^[a-f0-9]{64}$/.test(version||''))params.set('refv',version);
 for(const key of ['sheet','column']){
  const value=from.get(key);
  if(value&&/^\d{1,5}$/.test(value)&&(key==='column'||Number(value)>0))params.set(key,value);
 }
 for(const key of ['q','region']){
  const value=from.get(key);
  if(value&&value.length<=160&&!/[\x00-\x1f\x7f]/.test(value))params.set(key,value);
 }
 if(/^[0-6]$/.test(from.get('stars')??''))params.set('stars',from.get('stars'));
 if(['Miền Bắc','Miền Trung','Miền Nam'].includes(from.get('area')))params.set('area',from.get('area'));
 return './catalog.html?'+params.toString();
}
function propertyReferencePath(h,source){
 if(!source||!/^\d+$/.test(source.id))return '';
 return catalogReturnPath(h)||'./catalog.html?gid='+source.id;
}
function selectedReferenceNote(h,source){
 if(!source||!catalogReturnPath(h)||sourceSessionLost)return '';
 const params=new URLSearchParams(location.search),version=params.get('refv');
 if(!/^[a-f0-9]{64}$/.test(version||'')||!params.has('sheet'))return '';
 const record=propertyReferenceHTML(source.id)?.record;
 if(!record||String(record.gid)!==String(source.id))return '';
 if(version!==record.sourceDigest)return 'Bảng tham khảo vừa thay đổi. Mở lại bảng để chọn chương trình và kỳ.';
 const table=record.tables[Number(params.get('sheet'))-1];
 const column=Number(params.get('column'));
 if(!table||!Number.isInteger(column)||column<0||column>=table.columns.length)return '';
 const name=table.title?.trim()||'Bảng '+params.get('sheet');
 return 'Bảng vừa xem · '+[name,column?table.columns[column]:'Tất cả cột'].join(' · ')+'. Tra giá theo ngày xét các lựa chọn đủ điều kiện cho kỳ ở.';
}
function activateDetail(h,view,focus=true){
 if(!h)return;
 if(activeHotel!==h){
  clearAvanaApproval();
  if(!activeHotel&&!priorHotelQuery)priorHotelQuery={input:el('query').value,applied:selected.query};
  resetQuoteView();detailMarket=0;programFilter='';
  el('query').value=h.name;selected={...selected,query:h.name};
 }
 activeHotel=h;
 el('entry-home').hidden=true;
 const back=catalogReturnPath(h);
 el('back-hotels').setAttribute('href',back||'#hotels-home');
 el('detail-back-label').textContent=back?'Quay lại bảng giá tham khảo':'Danh sách khách sạn';
 el('hotel-home').hidden=true;el('hotel-detail').hidden=false;
 el('detail-stay-slot').append(el('form'));
 openPane('hotel');
 setDetailView(view??'quote');
 if(focus){el('hotel-detail').scrollIntoView({block:'start'});el('property-name').focus({preventScroll:true});}
}
function leaveDetail(focus=true){
 if(!activeHotel)return;
 clearAvanaApproval();
 const previous=activeHotel;
 resetQuoteView();activeHotel=null;detailRows=[];
 if(priorHotelQuery){
  el('query').value=priorHotelQuery.input;selected={...selected,query:priorHotelQuery.applied};priorHotelQuery=null;
 }
 el('hotel-detail').hidden=true;el('hotel-home').hidden=false;
 el('results-stay-slot').append(el('form'));
 render(selected);
 if(focus){
  const anchor=document.querySelector((detailReturn==='catalog-grid'?'#catalog-grid':'#results')+' [data-property="'+slug(previous)+'"]');
  const target=anchor??el(detailReturn??'catalog-section');
  target.scrollIntoView?.({block:'center'});anchor?.focus({preventScroll:true});
 }
}
function enterProperty(e){
 const link=e.target.closest('[data-property]');
 if(!link||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button>0)return;
 const h=propertiesBySlug.get(link.dataset.property);if(!h)return;
 e.preventDefault();detailReturn=e.currentTarget.id;
 if(typeof history!=='undefined')history.pushState({detailFrom:true},'',propertyPath(h));
 activateDetail(h);
 if(link.dataset.openOptions!==undefined){const options=el('detail-output').querySelector?.('details.hotel-options');if(options)options.open=true;}
}
el('catalog-grid').addEventListener('click',enterProperty);
el('hotel-detail').addEventListener('click',async e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.hasAttribute('data-avana-eligibility')){confirmAvanaParty(b);return;}
 if(b.hasAttribute('data-program-filter')){programFilter=b.dataset.programFilter;renderDetail();const next=el('detail-output').querySelector('[data-program-filter="'+programFilter+'"]');next?.focus({preventScroll:true});return;}
 if(b.dataset.detailView){
  const reference=b.dataset.detailView==='season'&&propertyReferencePath(activeHotel,detailState()?.source);
  if(reference){location.assign(reference);return;}
  setDetailView(b.dataset.detailView,b.closest('#detail-output')!==null);return;
 }
 if(b.hasAttribute('data-scoped-retry')){await refreshScopedOffers();return;}
 if(b.dataset.referenceRetry){propertyReferences.delete(b.dataset.referenceRetry);renderDetail();return;}
 if(b.dataset.detailSource){await showStandard(b.dataset.detailSource);return;}
 if(b.hasAttribute('data-room-request')){
  const n=Number(b.dataset.roomRequest),d=detailState();if(!d)return;
  if(b.dataset.roomRequestKind==='estimate'){const room=estimatedRooms[n];if(room)openRoomRequest(d.h.name,room.room,undefined,room.program);return;}
  if(b.dataset.roomRequestKind==='general'){openRoomRequest(d.quotes[0]?.hotel??d.h.name,undefined,undefined,undefined,b.dataset.question);return;}
  const item=detailRows[n];if(item)openQuotedRoomRequest(item);return;
 }
 if(b.hasAttribute('data-export-pdf')){await exportPortalQuotePdf(b,detailRows[Number(b.dataset.exportPdf)]);return;}
 if(b.hasAttribute('data-copy'))await copyQuote(b,detailRows[Number(b.dataset.copy)]);
});
el('detail-output').addEventListener('change',e=>{
 if(e.target.id==='detail-market'){detailMarket=Number(e.target.value);renderDetail();el('detail-market').focus();}
});
el('back-hotels').addEventListener('click',e=>{
 if(catalogReturnPath(activeHotel))return;
 e.preventDefault();
 if(typeof history!=='undefined'&&history.state?.detailFrom){history.back();return;}
 if(typeof history!=='undefined')history.replaceState(null,'',location.pathname+location.search+'#tinh-gia');
 leaveDetail();showHotelPage('tinh-gia');
});
function showHotelPage(page){
 openPane('hotel');
 const catalog=page==='catalog-section';
 el('entry-home').hidden=false;el('hotel-home').hidden=false;
 el('catalog-section').hidden=!catalog;
}
function readRoute(){
 if(typeof location==='undefined')return;
 const [,prop,view]=location.hash.split('/');
 if(location.hash.startsWith('#gia-gid/')){
  const i=sourceEntries.findIndex(entry=>entry.id===prop);
  if(i>=0)activateDetail(hotelIndex[i],['stock','season','quote'].includes(view)?view:'quote');
  return;
 }
 const h=location.hash.startsWith('#ks/')&&propertiesBySlug.get(prop);
 if(h){activateDetail(h,['stock','season','quote'].includes(view)?view:undefined);return;}
 const p=location.hash.slice(1),wasDetail=!!activeHotel;
 leaveDetail(wasDetail&&p!=='trang-chu');
 if(p==='stock'||p==='voucher'){openPane(p);return;}
 showHotelPage(p);
 if(p==='catalog-section')el('catalog-section').scrollIntoView?.({block:'start'});
 if(!wasDetail&&p==='tinh-gia')el('search-title').focus?.({preventScroll:true});
}
const modules=['hotel','stock','voucher'];
function openPane(p,updateUrl=false){
 if(p!=='hotel')clearAvanaApproval();
 if(p==='voucher')loadSpecialDirectory();
 el('legacy-product-nav').hidden=p==='hotel';
 if(updateUrl&&p==='hotel'){el('entry-home').hidden=false;el('hotel-home').hidden=false;}
 for(const key of modules){const active=key===p;el('panel-'+key).hidden=!active;el('tab-'+key).setAttribute('aria-selected',String(active));el('tab-'+key).tabIndex=active?0:-1;}
 if(p==='stock'){
   el('stock-ci').value=selected.ci||'2027-01-03';
   el('stock-co').value=selected.co||'2027-01-05';
   for(const key of ['units','adults','kids','market'])el('stock-'+key).value=String(selected[key]);
   updateStockGuestSummary();
   drawStock();
 }
 if(updateUrl&&typeof history!=='undefined')history.replaceState(null,'',p==='hotel'?location.pathname:'#'+p);
}
for(const [i,key] of modules.entries()){
 const b=el('tab-'+key);
 b.addEventListener('click',()=>{leaveDetail(false);openPane(key,true);});
 b.addEventListener('keydown',e=>{if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;e.preventDefault();const k=modules[(i+(e.key==='ArrowRight'?1:2))%3];leaveDetail(false);openPane(k,true);el('tab-'+k).focus();});
}
function priceImageEligible(gid, p){
 // The conditions notice and price currently disagree for Dela Coupole's 08/02.
 if(Number(gid)===1741534198)return false;
 // A reference table with sensitive-looking source terms is not a shareable quote.
 const privateText=/(?:\bnett?\b|giá\s+(?:vốn|nhập)|hoa hồng nội bộ|số tài khoản|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu;
 return !!(p?.rows?.length&&p?.columns?.length>1&&
  p.rows.some(row=>row.slice(1).some(v=>Number.isSafeInteger(v)&&v>=100000))&&
  ![p.title,...p.columns,...p.rows.flat()].some(v=>typeof v==='string'&&privateText.test(v)));
}
(function priceImageClient(){
 const format=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:12});
 const text=v=>String(v??'').replace(/\u0000/g,'');
 const cell=v=>v===null||v===undefined||v===''?'—':typeof v==='number'?format.format(v):text(v);
 const make=(tag,attrs={})=>Object.assign(document.createElement(tag),attrs);
 const statusNodes=new WeakMap();
 const appleMobile=typeof navigator!=='undefined'&&(/iP(ad|hone|od)/i.test(navigator.userAgent||'')||
  /Mac/i.test(navigator.platform||'')&&navigator.maxTouchPoints>1);
 const safeShare=files=>{try{return !!(navigator.share&&navigator.canShare?.({files}));}catch{return false;}};
 function showImageLinks(button, blobs, label){
  status(button,label);
  const node=statusNodes.get(button);
  blobs.forEach((blob,i)=>{
   const address=URL.createObjectURL(blob);
   node.append(make('a',{href:address,target:'_blank',rel:'noopener',textContent:blobs.length===1?'Mở ảnh':'Ảnh '+(i+1)}));
   setTimeout(()=>URL.revokeObjectURL(address),300000);
  });
 }
 function status(button, message, url='', name=''){
  let line=statusNodes.get(button);
  if(!line){
   line=make('span',{className:'price-image-inline'});
   line.setAttribute('role','status');button.after(line);statusNodes.set(button,line);
  }
  line.textContent=message;
  if(url){line.append(make('a',{href:url,download:name,textContent:'Tải tệp'}));}
 }
 function startDownload(button, blob, name){
  const url=URL.createObjectURL(blob);
  const anchor=make('a'), supportsDownload='download' in anchor;
  Object.assign(anchor,{href:url,download:name,hidden:true});
  document.body.append(anchor);
  if(!supportsDownload){
   anchor.remove();status(button,'Trình duyệt này cần thêm một lần bấm.',url,name);
   setTimeout(()=>URL.revokeObjectURL(url),120000);
   return;
  }
  try{
   anchor.click();
   status(button,'Đang tải xuống…');
  }catch{
   status(button,'Chưa tự tải được.',url,name);
  }finally{
   anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),120000);
  }
 }
 function lines(ctx,value,width,size,weight=500){
  ctx.font=weight+' '+size+'px system-ui, sans-serif';
  return text(value).split(/\r?\n/).flatMap(paragraph=>{
   if(!paragraph.trim())return [];
   const result=[];let line='';
   for(const word of paragraph.trim().split(/\s+/)){
    const merged=line?line+' '+word:word;
    if(ctx.measureText(merged).width<=width){line=merged;continue;}
    if(line){result.push(line);line='';}
    for(const ch of word){
     if(line&&ctx.measureText(line+ch).width>width){result.push(line);line='';}
     line+=ch;
    }
   }
   if(line)result.push(line);
   return result;
  });
 }
 function build(meta){
  const plan=[];
  for(const [programIndex,program] of meta.programs.entries()){
   const capacity=program.columns.map((c,i)=>i&&/^(số khách|sức chứa|công suất|capacity|occupancy|pax)(?:$|\s|\()/i.test(c)?i:0).filter(Boolean);
   const dataCols=program.columns.map((c,i)=>i).slice(1).filter(i=>!capacity.includes(i));
   if(!dataCols.length)continue;
   for(let from=0;from<dataCols.length;from+=5){
    const ix=dataCols.slice(from,from+5), cw=235, widths=[345,...ix.map(()=>cw)], W=44+widths.reduce((a,b)=>a+b,0);
    const canvas=make('canvas');canvas.width=W;canvas.height=32;const c=canvas.getContext('2d');if(!c)throw Error('canvas');
    const wrap=(t,w,s,weight)=>lines(c,t,w,s,weight);
    const brand='GIÁ CTV TIMES TRAVEL';
    const hotel=wrap(meta.hotel,W-58,35,750), title=wrap(program.title||'Bảng giá',W-56,26,700);
    const tag=wrap([meta.place, meta.checkedAt?'Đối chiếu '+meta.checkedAt:'',meta.scope,'Đơn vị: VND',
      program.market,program.note].filter(Boolean).join(' · '),W-58,20);
    const headH=58+hotel.length*43+title.length*34+tag.length*26+28;
    const hdrs=[program.columns[0]+(capacity.length?' / '+capacity.map(i=>program.columns[i]).join(' · '):''),...ix.map(i=>program.columns[i])].map((v,i)=>wrap(v,widths[i]-23,22,700));
    const hdrH=24+Math.max(1,...hdrs.map(v=>v.length))*29;
    const rows=program.rows.map(r=>{
     const name=[r[0],...capacity.map(i=>cell(r[i]))].join(capacity.length?'\n':'');
     const x=[name,...ix.map(i=>cell(r[i]))].map((v,i)=>wrap(v,widths[i]-23,23,i===0?650:550));
     return {x,height:Math.max(56,22+Math.max(1,...x.map(v=>v.length))*29)};
    });
    for(let i=0;i<rows.length;){
     const start=i;let h=headH+hdrH+90;
     do{h+=rows[i++].height;}while(i<rows.length&&h+rows[i].height<=3450);
     if(h>3890)throw Error('text-too-long');
     plan.push({programIndex,from,count:ix.length,dataCols:dataCols.length,start,end:i,W,h,widths,brand,hotel,title,tag,headH,hdrs,hdrH,rows:rows.slice(start,i)});
     if(plan.length>45)throw Error('more-than-45');
    }
   }
  }
  return plan;
 }
 function raster(plan, i, total){
  const {W,h,widths,brand,hotel,title,tag,headH,hdrs,hdrH,rows}=plan;
  const canvas=make('canvas');canvas.width=W;canvas.height=h;const ctx=canvas.getContext('2d');
  const rect=(x,y,w,h,color)=>{ctx.fillStyle=color;ctx.fillRect(x,y,w,h);};
  const draw=(ls,x,y,size,weight,ink,step)=>{ctx.font=weight+' '+size+'px system-ui, sans-serif';ctx.fillStyle=ink;ctx.textBaseline='top';ls.forEach((l,j)=>ctx.fillText(l,x,y+j*step));};
  rect(0,0,W,h,'#fff');rect(0,0,W,headH,'#352034');
  draw([brand],28,18,21,750,'#fac4d7',25);
  let y=53;draw(hotel,28,y,35,750,'#fff',43);y+=hotel.length*43;
  draw(title,28,y,26,700,'#fff',34);y+=title.length*34;
  draw(tag,28,y,20,500,'#f8e5ee',26);
  y=headH;
  function drawRow(x,high,head,even){
   let left=22;
   x.forEach((ls,k)=>{
    rect(left,y,widths[k],high,head?'#f3e8ee':even?'#fbf8fa':'#fff');
    rect(left,y+high-1,widths[k],1,'#dacdd6');rect(left+widths[k]-1,y,1,high,'#dacdd6');
    draw(ls,left+11,y+10,head?22:23,head?700:k===0?650:550,'#302531',29);
    left+=widths[k];
   });
   y+=high;
  }
  drawRow(hdrs,hdrH,true,false);rows.forEach((r,j)=>drawRow(r.x,r.height,false,j%2===0));
  const warning=lines(ctx,'Giá tham khảo theo cột ngày và thị trường. Kiểm tra giá, điều kiện và quỹ trước khi chốt.',W-44,19,550);
  draw(warning,22,y+12,19,550,'#594354',24);
  const position='Ảnh '+(i+1)+'/'+total+'  ·  Dòng '+(plan.start+1)+'–'+plan.end+(plan.dataCols>5?'  ·  Cột giá '+(plan.from+1)+'–'+(plan.from+plan.count):'');
  draw([position],22,y+16+warning.length*24,19,600,'#76546b',24);
  return canvas;
 }
 function png(canvas){
  return new Promise((resolve,reject)=>{
   canvas.toBlob(blob=>{
    canvas.width=1;canvas.height=1;
    if(blob)resolve(blob);else reject(Error('png'));
   },'image/png');
  });
 }
 function joinImages(plan,W,H){
  const whole=make('canvas');whole.width=W;whole.height=H;
  const ctx=whole.getContext('2d');
  if(!ctx)throw Error('canvas');
  ctx.fillStyle='#f1e8ed';ctx.fillRect(0,0,W,H);let y=0;
  for(const [j,p] of plan.entries()){
   const tile=raster(p,j,plan.length);
   ctx.drawImage(tile,Math.floor((W-p.W)/2),y);
   tile.width=1;tile.height=1;y+=p.h+22;
  }
  return whole;
 }
 function pngFile(canvas,name){
  const raw=canvas.toDataURL('image/png');
  canvas.width=1;canvas.height=1;
  if(!raw.startsWith('data:image/png;base64,'))throw Error('png');
  const data=Uint8Array.from(atob(raw.slice(22)),c=>c.charCodeAt(0));
  return typeof File==='function'?new File([data],name,{type:'image/png'}):new Blob([data],{type:'image/png'});
 }
 // Store ZIP entries without recompressing PNG. A single file download works
 // even where a mobile browser blocks multiple programmatic file downloads.
 function zipPng(parts){
  const table=Uint32Array.from({length:256},(_,v)=>{
   for(let i=0;i<8;i++)v=v&1?(v>>>1)^0xedb88320:v>>>1;
   return v>>>0;
  });
  const items=[], central=[];let offset=0,centralBytes=0;
  for(const [i,bytes] of parts.entries()){
   const name=new TextEncoder().encode('Bang-gia-'+String(i+1).padStart(2,'0')+'.png');
   let crc=0xffffffff;for(const n of bytes)crc=(crc>>>8)^table[(crc^n)&255];
   crc=(crc^0xffffffff)>>>0;
   const local=new Uint8Array(30+name.length), l=new DataView(local.buffer);
   l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint16(12,33,true);
   l.setUint32(14,crc,true);l.setUint32(18,bytes.length,true);l.setUint32(22,bytes.length,true);l.setUint16(26,name.length,true);local.set(name,30);
   const entry=new Uint8Array(46+name.length), e=new DataView(entry.buffer);
   e.setUint32(0,0x02014b50,true);e.setUint16(4,20,true);e.setUint16(6,20,true);e.setUint16(14,33,true);
   e.setUint32(16,crc,true);e.setUint32(20,bytes.length,true);e.setUint32(24,bytes.length,true);e.setUint16(28,name.length,true);
   e.setUint32(42,offset,true);entry.set(name,46);central.push(entry);centralBytes+=entry.length;
   items.push(local,bytes);offset+=local.length+bytes.length;
  }
  const end=new Uint8Array(22), d=new DataView(end.buffer);
  d.setUint32(0,0x06054b50,true);d.setUint16(8,parts.length,true);d.setUint16(10,parts.length,true);
  d.setUint32(12,centralBytes,true);d.setUint32(16,offset,true);
  return new Blob([...items,...central,end],{type:'application/zip'});
 }
 async function save(button){
  if(button.disabled)return;
  button.disabled=true;
  status(button,'Đang tạo ảnh…');
  try{
   let model;
   if(button.dataset.priceImageSource==='voucher'){
    const p=button.closest('.special-product');
    const names=[...p.querySelectorAll('.special-program[data-image-safe]')];
    const programs=names.map(n=>{const t=n.querySelector('table');
     return {title:n.querySelector('summary').textContent,columns:[...t.tHead.rows[0].cells].map(x=>x.textContent),rows:[...t.tBodies[0].rows].map(r=>[...r.cells].map(x=>x.textContent))};
    });
    model={hotel:p.dataset.imageHotel,place:p.dataset.imagePlace,checkedAt:p.dataset.imageChecked,scope:'Voucher / Commit · Bảng giá tham khảo',programs};
   }else{
    model=JSON.parse(document.getElementById('price-image-data').textContent);
    if(button.dataset.priceImageSource!=='all')model.programs=model.programs.filter(p=>String(p.id)===button.dataset.priceImageSource);
   }
   const plan=build(model);
   if(!plan.length)throw Error('empty');
   const W=Math.max(...plan.map(p=>p.W)), H=plan.reduce((n,p)=>n+p.h,0)+(plan.length-1)*22;
   const label=text(model.hotel).normalize('NFD').replace(/\p{M}/gu,'').replace(/[Đđ]/g,'d').replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').slice(0,48);
   const name='Times-Travel-Bang-gia'+(label?'-'+label:'');
   const fits=H<=4000&&W*H<=6500000;
   if(appleMobile){
    let photos=[];
    if(plan.length===1)photos=[pngFile(raster(plan[0],0,1),name+'.png')];
    else if(fits)photos=[pngFile(joinImages(plan,W,H),name+'.png')];
    else if(plan.length<=8)photos=plan.map((p,i)=>pngFile(raster(p,i,plan.length),name+'-'+(i+1)+'.png'));
    else for(const [i,p] of plan.entries())photos.push(await png(raster(p,i,plan.length)));
    if(safeShare(photos)){
     // Build smaller batches synchronously so Safari still has the user gesture
     // needed by the system share sheet. Do not await it to re-enable the button.
     const shareRequest=navigator.share({files:photos});
     // iOS may not settle the share promise on Save Image. Keep the native
     // long-press fallback available when the sheet is closed.
     showImageLinks(button,photos,'Chọn Lưu hình ảnh. Nếu menu không có, mở ảnh và nhấn giữ.');
     shareRequest.catch(error=>{
      if(error?.name!=='AbortError')showImageLinks(button,photos,'Mở ảnh rồi nhấn giữ để lưu vào app Ảnh.');
     });
    }else showImageLinks(button,photos,'Mở ảnh rồi nhấn giữ để lưu vào app Ảnh.');
    return;
   }
   let blob, ext;
   if(plan.length===1){blob=await png(raster(plan[0],0,1));ext='.png';}
   else if(fits){blob=await png(joinImages(plan,W,H));ext='.png';}
   else{
    const parts=[];
    for(const [j,p] of plan.entries()){
     const image=await png(raster(p,j,plan.length));parts.push(new Uint8Array(await image.arrayBuffer()));
    }
    blob=zipPng(parts);ext='.zip';
   }
   startDownload(button,blob,name+ext);
  }catch(e){
   status(button,e?.message==='more-than-45'?'Bảng rất dài. Chị thử lưu riêng từng chương trình.':'Chưa tạo được ảnh. Chị bấm Lưu ảnh để thử lại.');
  }finally{button.disabled=false;}
 }
 document.addEventListener('click',e=>{const b=e.target.closest?.('button[data-price-image-source]');if(b)save(b);});
})();
let specialDirectory=null;
let loadingSpecial=false;
function specialText(s){return String(s??'').toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('đ','d').replace(/\s+/g,' ').trim();}
function drawSpecialDirectory(){
 if(!specialDirectory)return;
 const type=el('special-type').value, q=specialText(el('special-search').value), area=el('special-area').value;
 const items=specialDirectory.products.filter(p=>(!area||p.area===area)&&(!type||(type==='pending'?!p.categories.length:p.categories.includes(type)))&&(!q||specialText([p.name,p.displayName,p.region,p.city,p.area].filter(Boolean).join(' ')).includes(q)));
 el('special-status').textContent=items.length+' sản phẩm · Đối chiếu nguồn '+new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'}).format(new Date(specialDirectory.checkedAt));
 const card=p=>{
  const name=p.displayName||p.name;
  const programs=p.programs.filter(t=>!type||t.categories.includes(type));
  const imageOK=!p.hold&&programs.length>0&&programs.every(t=>priceImageEligible(p.gid,t));
  const body=programs.map(t=>'<details class="special-program"'+(imageOK?' data-image-safe':'')+'><summary>'+esc(t.title)+'</summary><div class="special-table-wrap"><table><thead><tr>'+t.columns.map(c=>'<th scope="col">'+esc(c)+'</th>').join('')+'</tr></thead><tbody>'+t.rows.map(row=>'<tr><th scope="row">'+esc(row[0])+'</th>'+row.slice(1).map(v=>'<td>'+(Number.isSafeInteger(v)?new Intl.NumberFormat('vi-VN').format(v)+'đ':'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></details>').join('');
  const status=p.categories.length?p.categories.join(' · '):'Chưa phân loại';
  const notes=p.hold||(programs.length?'Giá tham khảo theo đúng cột kỳ và thị trường. Kiểm tra điều kiện và quỹ trước khi báo.':p.isStrategic2027?'Chưa xác nhận giá Voucher, Commit hoặc Top Account cho kỳ 2027.':'Có trong nguồn đối chiếu; chưa đủ căn cứ để hiện giá của nhóm này.');
  const links=(p.gid?'<a class="action soft" href="./catalog.html?gid='+p.gid+'">Xem bảng giá đầy đủ</a>':'');
  return '<details class="special-product"'+(imageOK?' data-image-hotel="'+esc(name)+'" data-image-place="'+esc(p.city||p.region||'')+'" data-image-checked="'+esc(new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'}).format(new Date(specialDirectory.checkedAt)))+'"':'')+'><summary>'+esc(name)+'<span class="special-meta">'+esc(status)+(p.isStrategic2027?' · Chiến lược 2027':'')+(p.hasFund?' · Có trong file quỹ':'')+'</span></summary><div class="special-content"><p class="caption">'+esc(notes)+'</p>'+body+'<div class="special-actions">'+(imageOK?'<button class="price-image-action" type="button" data-price-image-source="voucher">Lưu ảnh bảng giá</button>':'')+links+'<button class="action soft" type="button" data-special-ask="'+esc(name)+'">Soạn yêu cầu</button></div></div></details>';
 };
 el('special-list').innerHTML=items.length?specialDirectory.areaOrder.map(a=>{
  const group=items.filter(p=>p.area===a);
  if(!group.length)return '';
  const cities=[...new Set(group.map(p=>p.city))];
  return '<section class="special-area"><h3>'+esc(a)+'</h3>'+cities.map(city=>'<section class="special-city"><h4>'+esc(city)+'</h4>'+group.filter(p=>p.city===city).map(card).join('')+'</section>').join('')+'</section>';
 }).join(''):'<p class="caption">Không tìm thấy sản phẩm phù hợp.</p>';
}
async function loadSpecialDirectory(){
 if(specialDirectory){drawSpecialDirectory();return;}
 if(loadingSpecial)return;
 loadingSpecial=true;el('special-status').textContent='Đang đọc danh mục chương trình…';
 try{
  const response=await siteFetch('/api/voucher-directory',{cache:'no-store'});
  if(response.status===404){el('special-status').textContent='Bảng giá mục này hiện chỉ chủ tài khoản được xem.';return;}
  if(!response.ok)throw Error('unavailable');
  const data=await response.json();
  if(!Array.isArray(data.products)||!Number.isFinite(Date.parse(data.checkedAt)))throw Error('invalid');
  specialDirectory=data;drawSpecialDirectory();
 }catch{el('special-status').textContent='Chưa tải được danh mục. ';el('special-list').innerHTML='<button class="action soft" type="button" id="special-retry">Thử lại</button>';}
 finally{loadingSpecial=false;}
}
el('special-search').addEventListener('input',drawSpecialDirectory);
el('special-type').addEventListener('change',drawSpecialDirectory);
el('special-area').addEventListener('change',drawSpecialDirectory);
el('special-list').addEventListener('click',event=>{
 const button=event.target.closest?.('button');
 if(!button)return;
 if(button.id==='special-retry')loadSpecialDirectory();
 if(button.dataset.specialAsk){const dest=el('voucher-name');dest.value=button.dataset.specialAsk;el('voucher-draft').textContent='';el('voucher-copy').hidden=true;dest.focus();}
});

function updateStockGuestSummary(){
 const unit=el('stock-hotel').value==='marriott'?' căn':' phòng';
 const kids=Number(el('stock-kids').value);
 el('stock-guest-summary').textContent=el('stock-units').value+unit+' · '+el('stock-adults').value+' người lớn'+(kids?' · '+kids+' trẻ em':'')+' · '+(el('stock-market').value==='inbound'?'Inbound':'Nội địa');
}

function chooseStockHotel(key){
 const select=el('stock-hotel');
 select.value=key;
 el('stock-hotel-heading').textContent=select.selectedOptions[0].textContent;
 for(const button of document.querySelectorAll('[data-stock-property]'))button.setAttribute('aria-pressed',String(button.dataset.stockProperty===key));
 updateStockGuestSummary();
 drawStock();
}
el('stock-hotel').addEventListener('change',e=>chooseStockHotel(e.target.value));
for(const button of document.querySelectorAll('[data-stock-property]'))button.addEventListener('click',()=>chooseStockHotel(button.dataset.stockProperty));
el('stock-form').addEventListener('change',updateStockGuestSummary);
function verifiedQuoteBenefit(notes){
 return [
  ['Giá Promotion gồm buffet sáng, thuế và phí dịch vụ.','buffet sáng, thuế và phí dịch vụ.'],
  ['gồm buffet sáng cho 2 khách, thuế và phí dịch vụ.','buffet sáng cho 2 khách/phòng, thuế và phí dịch vụ.'],
  ['Gồm bữa sáng cho 2 khách, thuế và phí dịch vụ.','bữa sáng cho 2 khách, thuế và phí dịch vụ.'],
  ['Gồm ăn sáng theo tiêu chuẩn.','bữa sáng theo tiêu chuẩn.'],
  ['Gồm ăn sáng cho tối đa 2 khách/phòng, thuế và phí dịch vụ.','bữa sáng cho tối đa 2 khách/phòng, thuế và phí dịch vụ.'],
  ['Gồm ăn sáng buffet, thuế và phí dịch vụ.','buffet sáng, thuế và phí dịch vụ.']
 ].find(([source])=>notes.includes(source))?.[1];
}
function drawStock(){
 const hotel=el('stock-hotel').value||'prince';
 const ci=el('stock-ci').value,co=el('stock-co').value;
 const units=Number(el('stock-units').value),adults=Number(el('stock-adults').value),kids=Number(el('stock-kids').value);
 const market=el('stock-market').value,n=nDays(ci,co);
 const output=el('stock-results'),summary=el('stock-count');
 if(!Number.isInteger(n)||n<1||n>31){
  summary.textContent='Chọn kỳ ở từ 1 đến 31 đêm.';output.replaceChildren();return;
 }
 const context=JSON.stringify([hotel,ci,co,units,adults,kids,market]);
 if(context!==stockPriceContext){stockPriceContext=context;stockSeenPrices.clear();}
 const now=Date.now(),partyKnown=Number.isInteger(units)&&units>0&&adults>0&&Number.isInteger(adults)&&Number.isInteger(kids)&&kids>=0&&['domestic','inbound'].includes(market);
 const v={ci,co,units,adults,kids,market};
 const items=stockIndex.filter(item=>quoteGroup(item)===hotel);
 const unit=items[0]?.unit||'phòng/căn';
 summary.textContent=fmt(ci)+' – '+fmt(co)+' · '+n+' đêm · '+units+' '+unit;
 const validSource=stockSourceAt>0&&!stockAccessDenied&&!sourceSessionLost&&now<stockExpires;
 output.innerHTML=items.map(item=>{
  const stock=validSource?checkStock(item,ci,co,units,now):null;
  const nights=stock?.nights??Array.from({length:n},(_,i)=>({date:dateAt(ci,i),qty:null}));
  const shortage=Boolean(stock?.missing.length),unknown=!stock||stock.unknown.length>0;
  const badge=shortage?stockPill('Thiếu quỹ trong kỳ','no'):unknown?'':stockPill('Đủ quỹ theo bảng','yes');
  const model=snapshot.find(r=>r.key===item.key);
  const quote=model&&partyKnown&&!stockAccessDenied?compute(model,v,now):null;
  const priced=Number.isSafeInteger(quote?.total)&&quote.total>0&&quote.nightItems.length===n&&quote.nightItems.every((x,i)=>x.date===nights[i].date&&Number.isSafeInteger(x.price)&&x.price>0);
  const signature=priced?JSON.stringify([quote.total,quote.nightItems.map(x=>x.price)]):'';
  if(priced&&!stockSeenPrices.has(item.key))stockSeenPrices.set(item.key,signature);
  const changed=priced&&stockSeenPrices.get(item.key)!==signature;
  const showPrice=priced&&!changed;
  const reason=changed?'Giá vừa thay đổi. Bấm Kiểm tra quỹ để xem giá mới.':quote?.reason||(!partyKnown?'Chọn số khách và thị trường để xem giá.':'Chưa có giá đã xác minh cho kỳ này.');
  const rows=nights.map((night,i)=>{
   const missing=night.qty!==null&&night.qty<units;
   const qty=night.qty===null?'Chưa xác minh':night.qty+' '+item.unit+(missing?' · thiếu '+(units-night.qty):'');
   const rate=showPrice?money(quote.nightItems[i].price):'—';
   return '<tr><th scope="row"><time datetime="'+night.date+'">'+fmt(night.date)+'</time></th><td class="'+(night.qty===null?'unknown':missing?'warn':'')+'">'+esc(qty)+'</td><td>'+rate+'</td></tr>';
  }).join('');
  const benefit=showPrice&&verifiedQuoteBenefit(quote.note||'');
  const progLabel=hotel==='prince'?'Hợp đồng':'Commit 2027';
  const stockVm=buildPublicQuoteViewModel({
   hotelName:hotel,
   roomName:item.room,
   programTitle:progLabel,
   programKind:hotel==='prince'?'contract':'commit',
   fromDate:ci,
   toDate:co,
   nights:n,
   rooms:units,
   adults,
   declaredChildren:kids,
   rawChildAges:[],
   rateStatus:showPrice&&!shortage?'EXACT':'NO_RATE_FOR_DATES',
   roomTotal:showPrice&&!shortage?quote.total:0,
   isVilla:item.unit==='căn'
  });
  const total=stockVm.showRoomTotal
   ?'<p class="stock-total">Tiền '+item.unit+' · '+n+' đêm × '+units+' '+item.unit+' <strong>'+money(stockVm.roomTotal)+'</strong>'+(stockVm.childSurchargeStatus==='UNCONFIRMED'?' <span class="quote-child-note">Chưa gồm phụ thu trẻ em, nếu có</span>':'')+(stockVm.needsSalesAllotmentCheck?' <span class="quote-sales-check">Liên hệ Sales kiểm quỹ</span>':'')+'</p>'
   :'';
  return '<article class="stock-room" data-stock-key="'+esc(item.key)+'"><header class="stock-room-head"><div><h3>'+esc(item.room)+'</h3><p class="caption">'+progLabel+'</p></div>'+badge+'</header><table class="stock-night-table" aria-label="Quỹ và giá bán từng đêm của '+esc(item.room)+'"><thead><tr><th scope="col">Đêm</th><th scope="col">Số '+item.unit+'</th><th scope="col">Giá bán / '+item.unit+'</th></tr></thead><tbody>'+rows+'</tbody></table>'+total+(showPrice?'':'<p class="caption">'+esc(reason)+'</p>')+(benefit?'<p class="stock-benefit"><b>Quyền lợi</b> · '+esc(benefit)+'</p>':'')+'</article>';
 }).join('');
}
el('stock-form').addEventListener('change',drawStock);
el('stock-form').addEventListener('submit',async e=>{
 e.preventDefault();
 const button=e.submitter;
 if(button?.disabled)return;
 if(button){button.disabled=true;button.textContent='Đang kiểm tra…';}
 el('stock-guests').open=false;
 const context=stockPriceContext;
 drawStock();
 try{
  await Promise.all([loadInventory(),loadRates(),checkCatalogGuard()]);
  if(context===stockPriceContext)stockSeenPrices.clear();
  drawStock();
 }finally{if(button){button.disabled=false;button.textContent='Kiểm tra quỹ';}}
});
let queryDraft='';
el('voucher-form').addEventListener('input',()=>{
 el('voucher-name').setCustomValidity('');
 queryDraft='';
 el('voucher-draft').textContent='';
 el('voucher-copy').hidden=true;
});
el('voucher-form').addEventListener('submit',e=>{
 e.preventDefault();const name=el('voucher-name').value.trim().replace(/\s+/g,' '),date=el('voucher-date').value,n=Number(el('voucher-qty').value);
 if(!name){el('voucher-name').setCustomValidity('Nhập tên khách sạn hoặc điểm đến.');el('voucher-name').reportValidity();return;}
 if(!Number.isInteger(n)||n<1||n>30)return;
 queryDraft='Chào team Times, nhờ kiểm tra '+n+' suất/phòng cho chương trình '+(el('special-type').value&&el('special-type').value!=='pending'?el('special-type').value:'Voucher / Commit / Top Account')+' tại '+name+(date?' cho ngày '+fmt(date):'')+'. Cho mình xin giá, hạn dùng, điều kiện áp dụng và tình trạng hiện tại nhé.';
 el('voucher-draft').textContent=queryDraft;el('voucher-copy').hidden=false;el('voucher-copy').textContent='Sao chép yêu cầu';
});
el('voucher-copy').addEventListener('click',async()=>{if(queryDraft)try{await navigator.clipboard.writeText(queryDraft);el('voucher-copy').textContent='Đã sao chép';}catch{el('voucher-copy').textContent='Chị có thể bôi đen nội dung để sao chép';}});
function savedHotelQuery(value){
 if(typeof value!=='string')return '';
 const query=value.trim().slice(0,160),key=norm(query);
 if(!key)return '';
 const found=hotelIndex.some(h=>[h.name,h.region].some(text=>norm(text).includes(key)))||
  allQuoteRows().some(r=>[r.hotel,r.region].some(text=>text&&norm(text).includes(key)));
 return found?query:'';
}
function rememberSearchPage(){
 if(sourceSessionLost)return;
 const safeForm=v=>({...v,query:savedHotelQuery(v.query)});
 const page={form:safeForm(vals()),applied:safeForm(selected),searched,
  priorHotelQuery:priorHotelQuery?{input:savedHotelQuery(priorHotelQuery.input),applied:savedHotelQuery(priorHotelQuery.applied)}:null,
  region:el('region').value,area:el('area').value,stars:el('stars').value,
  sort:el('sort').value,stock:el('only-stock').checked};
 try{history.replaceState({...history.state,ctvSearch:page},'');}catch{}
 try{sessionStorage.setItem('times-stay-search-v1',JSON.stringify(page));}catch{}
}
function restoreSearchPage(){
 let page=typeof history!=='undefined'&&history.state?.ctvSearch;
 if(!page&&typeof location!=='undefined'&&(location.hash==='#tinh-gia'||location.hash?.startsWith('#gia-gid/'))){
  try{page=JSON.parse(sessionStorage.getItem('times-stay-search-v1'));}catch{}
 }
 if(!page?.form||!page.applied)return;
 function valid(v){
  const iso=s=>typeof s==='string'&&(s===''||/^\d{4}-\d{2}-\d{2}$/.test(s));
  return typeof v?.query==='string'&&v.query.length<=160&&iso(v.ci)&&iso(v.co)&&
   ['domestic','inbound'].includes(v.market)&&Number.isInteger(v.units)&&v.units>=1&&v.units<=5&&
   Number.isInteger(v.adults)&&v.adults>=1&&v.adults<=8&&Number.isInteger(v.kids)&&v.kids>=0&&v.kids<=4&&
   Array.isArray(v.ages)&&v.ages.length===v.kids&&v.ages.every(age=>age===null||(Number.isInteger(age)&&age>=0&&age<=17));
 }
 if(!valid(page.form)||!valid(page.applied))return;
 for(const name of ['query','ci','co','units','adults','kids','market'])el(name).value=String(page.form[name]);
 updateAgeFields();
 page.form.ages.forEach((age,i)=>{if(age!==null)el('age-'+i).value=String(age);});
 selected=vals();searched=page.searched===true;
 if(page.priorHotelQuery&&typeof page.priorHotelQuery.input==='string'&&typeof page.priorHotelQuery.applied==='string')priorHotelQuery=page.priorHotelQuery;
 el('area').value=page.area;updateRegions();el('region').value=page.region;el('stars').value=page.stars;
 el('sort').value=page.sort;el('only-stock').checked=page.stock===true;
}
restoreSearchPage();
render();
readRoute();
if(typeof window!=='undefined'){
 window.addEventListener('hashchange',()=>{clearAvanaApproval();readRoute();});
 window.addEventListener('pagehide',()=>{clearAvanaApproval();rememberSearchPage();});
 window.addEventListener('pageshow',event=>{if(event.persisted){homeOfferState={revision:-1,offers:[]};render();refreshCatalogGuard();}});
 window.addEventListener('offline',()=>{homeOfferRequest++;homeOfferState={revision:-1,offers:[]};drawHomeOffers();});
 window.addEventListener('online',()=>{refreshCatalogGuard();if(!homeDirectoryReady)loadSourceDirectory(true);});
}
let rateRequest=false,rateLoadFailed=false,lastRateStatus='';
function reflectRates(force=false){
 const fresh=ratesFresh();
 const status=el('source-status');
 const message=!fresh?(loadedRateAt?'Nhóm 7 giá đã quá hạn cập nhật.':'Đang chờ xác minh nhóm 7 giá.'):
 (rateLoadFailed?'Nhóm 7 giá đang dùng bản hợp lệ gần nhất.':'');
 if(force||message!==lastRateStatus){lastRateStatus=message;status.textContent=message;if(el('season-dialog').open)drawSeason();render();}
}
async function readRateState(){
 const response=await siteFetch('/api/rates',{cache:'no-store'});
 if(!response.ok||response.redirected)throw Error();
 const state=await response.json(),stamp=Date.parse(state.source_timestamp);
 if(!state.prices||!Number.isFinite(stamp)||stamp>Date.now()+300000||!['synced','snapshot'].includes(state.mode)||stamp<loadedRateAt)throw Error();
 for(const row of snapshot){const n=state.prices[row.key];if(!Number.isSafeInteger(n)||n<100000||n>100000000)throw Error();}
 return {state,stamp};
}
function adoptRateState({state,stamp}){
 if(stamp<loadedRateAt)throw Error();
 const changed=stamp!==loadedRateAt||rateMode!==state.mode||snapshot.some(r=>r.price!==state.prices[r.key]);
 for(const row of snapshot)row.price=state.prices[row.key];
 currentRates=state.prices;loadedRateAt=stamp;rateMode=state.mode;rateLoadFailed=false;
 return changed;
}
async function loadRates(){
 if(rateRequest){reflectRates();return;}
 rateRequest=true;let changed=false;
 try{changed=adoptRateState(await readRateState());}catch{rateLoadFailed=true;}
 finally{rateRequest=false;reflectRates(changed);}
}

loadRates();
const refreshCatalogGuard=()=>checkCatalogGuard().then(()=>{
 loadHomeOffers();
 if(guardRevision>0&&guardRevision!==scopedListRevision&&sourceEntries.some(e=>Object.hasOwn(scopedKeys,e.id)))return refreshScopedOffers();
 render();
});
setInterval(refreshCatalogGuard,60000);
document.addEventListener?.('visibilitychange',()=>{if(!document.hidden)refreshCatalogGuard();});
setInterval(reflectRates,30*1000);
setInterval(loadRates,5*60*1000);
if(typeof document.addEventListener==='function')document.addEventListener('visibilitychange',()=>{if(!document.hidden){reflectRates();loadRates();}});
loadInventory();
setInterval(loadInventory,5*60*1000);

async function exportPortalQuotePdf(button,item){
 if(!item||nDays(selected.ci,selected.co)<=0)return;
 const initial=Object.hasOwn(item,'total')?item:compute(item,selected);
 if(!initial||initial.total==null||initial.stock?.missing?.length)return;
 const quoteVm=buildPublicQuoteViewModel({
  hotelName:initial.hotel,
  roomName:initial.customerRoom||initial.room,
  programTitle:initial.programTitle||initial.label||'',
  programKind:initial.rule?'promotion':(initial.key?.startsWith('marriott-')||initial.key?.startsWith('emp-')?'commit':''),
  fromDate:selected.ci,
  toDate:selected.co,
  nights:initial.nights,
  rooms:selected.units,
  adults:selected.adults,
  declaredChildren:selected.kids,
  rawChildAges:selected.ages,
  rateStatus:'EXACT',
  roomTotal:initial.total,
  isVilla:Boolean(initial.villa),
  structuredChildBands:Number.isInteger(initial.freeChildUnder)?[{minAge:0,maxAge:Math.max(0,initial.freeChildUnder-1),amount:0,unit:'VND/child/night',free:true}]:null
 });
 const benefit=verifiedQuoteBenefit(initial.note||'');
 const policies={
  includes:benefit?[benefit]:[],
  childrenAndSurcharges:[],
  conditions:initial.scoped&&initial.guestTerms?[initial.guestTerms]:[]
 };
 if(button)button.disabled=true;
 try{
  await exportStayQuotePdf({
   vm:quoteVm,
   policies,
   filename:formatQuotePdfFilename(initial.hotel),
   onStatus:msg=>{const live=el('copy-live');if(live)live.textContent=msg;}
  });
 }finally{
  if(button)button.disabled=false;
 }
}

(function mountPortalComboModeSwitcher(){
 const home=el('hotel-home');
 const searchSec=home?.querySelector?.('.search');
 if(!home||!searchSec||home.querySelector('[data-portal-combo-bar="1"]'))return;
 const bar=document.createElement('div');
 bar.className='tt-mode-switch-bar';
 bar.setAttribute('data-portal-combo-bar','1');
 bar.setAttribute('role','tablist');
 const stayBtn=document.createElement('button');
 stayBtn.type='button';
 stayBtn.className='tt-mode-switch-btn is-active';
 stayBtn.textContent='Tra kỳ nghỉ';
 const comboBtn=document.createElement('button');
 comboBtn.type='button';
 comboBtn.className='tt-mode-switch-btn';
 comboBtn.textContent='Tính combo';
 bar.append(stayBtn,comboBtn);
 searchSec.parentNode.insertBefore(bar,searchSec);
 const comboHost=document.createElement('div');
 comboHost.className='tt-inline-combo-host';
 comboHost.hidden=true;
 searchSec.parentNode.insertBefore(comboHost,searchSec.nextSibling);
 let comboInst=null;
 const setMode=mode=>{
  const isCombo=mode==='combo';
  stayBtn.classList.toggle('is-active',!isCombo);
  comboBtn.classList.toggle('is-active',isCombo);
  searchSec.hidden=isCombo;
  if(el('quote-results-section'))el('quote-results-section').hidden=isCombo||!searched;
  comboHost.hidden=!isCombo;
  if(isCombo&&!comboInst){
   const cur=vals();
   comboInst=mountComboQuoteView(comboHost,{
    hotels:hotelIndex.map((h,idx)=>({id:'portal-h-'+idx,hotelName:h.name,province:h.region,area:h.area})),
    initial:{
     hotelName:cur.query,
     fromDate:cur.ci,
     toDate:cur.co,
     roomCount:cur.units,
     adults:cur.adults,
     children:cur.kids,
     childAges:(cur.ages||[]).filter(a=>a!==null)
    },
    onAskSales:payload=>{
     if(el('room-request-text')&&el('room-request')){
      el('room-request-text').value='[Mã yêu cầu: '+payload.clientRequestId+']\n'+payload.quoteText;
      el('room-request').showModal();
     }
    },
    onSwitchToStay:()=>setMode('stay')
   });
  }
 };
 stayBtn.addEventListener('click',()=>setMode('stay'));
 comboBtn.addEventListener('click',()=>setMode('combo'));
})();
