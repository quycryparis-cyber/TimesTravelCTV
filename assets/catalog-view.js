import {priceImageClient,priceImageCss,priceImageEligible,priceImagePayload} from './price-image.js';
import {companyFooter,companyFooterStyle} from './company-footer.js';
const salesHold=()=>null, policyGroups=[], sourceReferenceConditions={};
const referenceProgramNotes=()=>[], specialReferenceTerms=()=>[];
const escapeValue=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const byName=new Intl.Collator('vi',{sensitivity:'base',numeric:true});
const searchKey=v=>String(v).toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu,'').replaceAll('đ','d').trim();
const catalogAreas=['Miền Bắc','Miền Trung','Miền Nam','Chưa rõ miền'];
function listFilters(params,area=params.get('area')){
 const values=new URLSearchParams();
 for(const key of ['q','region']){
  const value=(params.get(key)||'').trim().slice(0,160);
  if(value)values.set(key,value);
 }
 if(/^[0-6]$/.test(params.get('stars')||''))values.set('stars',params.get('stars'));
 if(catalogAreas.includes(area))values.set('area',area);
 return values;
}
const hiddenInputs=params=>Array.from(params,([k,v])=>'<input type="hidden" name="'+escapeValue(k)+'" value="'+escapeValue(v)+'">').join('');
const catalogStyle=`
.ref-offers{margin:12px 0}.ref-offers h2{font-size:1rem;margin:12px 0 4px}.ref-offers summary{cursor:pointer;min-height:44px;padding:10px 0}.ref-offers p{margin:4px 0 8px}.ref-policy{margin:12px 0 18px;padding:0 0 10px;border-bottom:1px solid #d6dade}.ref-policy summary{cursor:pointer;color:#88204c;min-height:44px;padding:10px 0;font-weight:650}.ref-policy section{margin:12px 0 20px}.ref-policy p{margin:7px 0}.ref-policy form{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:8px 12px;margin:10px 0 14px}.ref-policy label{display:grid;font-size:.9rem}.ref-policy select,.ref-policy input{width:100%;min-width:0;min-height:44px;border:1px solid #c6cbd1;background:white;color:inherit;border-radius:6px;font:inherit;padding:6px}.ref-policy button{width:auto;min-height:44px;padding:6px 12px;font:inherit;border:1px solid #b3a9af;background:white;color:#862144;cursor:pointer}.ref-policy small{color:#56616b}.policy-draft{white-space:pre-line;user-select:text}.ref-policy [role=status]{display:block;margin:8px 0}
*{box-sizing:border-box}html{color-scheme:light}body{margin:0;background:#fff;color:#222a35;font:16px/1.45 system-ui,-apple-system,sans-serif}main{width:min(1240px,100%);margin:auto;padding:0 clamp(16px,4vw,52px) 60px}
nav{display:flex;gap:18px;align-items:center;min-height:66px;border-bottom:1px solid #dfe2e5;font-size:.88rem}a{color:inherit}nav a{text-decoration:none;color:#555e68}nav a:hover,a:hover{text-decoration:underline}h1{font-size:clamp(1.8rem,3.6vw,2.65rem);line-height:1.12;letter-spacing:-.035em;margin:30px 0 8px}p{margin:0 0 16px;color:#555e68}.filters{display:grid;grid-template-columns:2fr 1.25fr 1fr auto;align-items:end;gap:12px;margin:24px 0 12px}.filters label{font-size:.8rem;font-weight:650;color:#45505b}.filters input,.filters select,button{width:100%;min-width:0;min-height:44px;font:inherit;font-size:1rem;border-radius:6px}.filters input,.filters select{border:1px solid #c6cbd1;background:#fff;color:#202733;margin-top:4px;padding:8px 10px}.filters button{border:0;background:#a6214f;color:white;font-weight:650;padding:8px 18px;cursor:pointer}.stats{display:flex;gap:16px;align-items:center;flex-wrap:wrap;min-height:38px;font-size:.9rem}.stats p{margin:0}.regions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 24px;margin-top:16px}.region{min-width:0}.region h2{margin:0;border-top:2px solid #384651;border-bottom:1px solid #d6dade;padding:10px 0 9px;font-size:1.2rem}.region h2 span,.tabs span{font-weight:450;font-variant-numeric:tabular-nums;color:#626a74}.region h2 span{float:right;font-size:1rem}.region h3{margin:18px 0 3px;font-size:.78rem;letter-spacing:.045em;color:#536272}.listing{list-style:none;padding:0;margin:0}.listing li{border-bottom:1px solid #eceef0}.listing a{display:block;text-decoration:none;padding:10px 0;font-size:.9rem;font-weight:550;overflow-wrap:anywhere}.listing a:hover{text-decoration:underline;color:#a6214f}.listing small{display:block;color:#69727d;font-weight:400}.none{margin-top:14px}.tabs,.switch{display:none}.scroll-table{overflow:auto;margin:10px 0 24px}table{border-collapse:collapse;min-width:100%;font-size:.92rem}td,th{padding:9px 12px;text-align:left;border:1px solid #dfe2e5}th{background:#f5f6f7}a:focus-visible,button:focus-visible,select:focus-visible,input:focus-visible{outline:3px solid #a6214f;outline-offset:2px}
@media(max-width:760px){nav{min-height:50px}h1{margin-top:22px}.filters{grid-template-columns:1fr 1fr;margin-top:16px;gap:8px}.filters label:first-child{grid-column:span 2}.filters button{grid-column:span 2}.regions{display:block;position:relative}.region{display:none}.tabs{display:flex;flex-wrap:wrap;gap:3px;border-bottom:1px solid #d6dade}.tabs label{flex:1;min-width:0;text-align:center;padding:12px 2px;color:#485360;border-bottom:3px solid transparent;font-size:.88rem;cursor:pointer}.tabs span{font-size:.77rem}.switch{display:block;position:absolute;width:1px;height:1px;opacity:0}.region h2{border-top:0}.listing a{min-height:44px} }
.other-notes{margin:1.1rem 0}.other-notes h2{font-size:1.05rem}.other-notes h3{font-size:.97rem}.other-notes ul{padding-left:1.2rem;line-height:1.55}.other-notes li{margin:.35rem 0}.room-benefits{margin:1.2rem 0;border-block:1px solid #e3e8eb;padding:.65rem 0 .8rem;color:#293741}.room-benefits h3{margin:.5rem 0 .28rem;font-size:1.0625rem}.room-benefits p,.policy-summary p{margin:.25rem 0 .55rem;font-size:.9375rem;line-height:1.5}.room-benefits details{border-top:1px solid #edf0f2}.room-benefits summary,.ref-policy .policy-scope summary{cursor:pointer;padding:.65rem 0;font-weight:650;font-size:.9375rem;min-height:44px}.policy-scope{margin:.35rem 0}.policy-scope small{overflow-wrap:anywhere}.policy-warning{padding:.65rem .75rem;background:#fcf4e9;border-radius:.45rem;color:#604324}.policy-market{color:#536168}.ref-policy .policy-scope summary{color:#465763}

`;
function catalogLayout(title,body,links,extraStyle='',dailyPath='./#tinh-gia',detailHero=''){
 return '<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escapeValue(title)+' · Times Travel</title><style>'+catalogStyle+extraStyle+companyFooterStyle+'</style></head><body><main><nav aria-label="Điều hướng"><a href="./">Trang chủ</a>'+links+(dailyPath?'<a href="'+escapeValue(dailyPath)+'">Tính giá theo kỳ ở</a>':'')+'</nav>'+(detailHero||'<h1>'+escapeValue(title)+'</h1>')+body+companyFooter+'</main></body></html>';
}
export function renderCatalogDirectory(records,params){
 const filtersState=listFilters(params);
 const q=filtersState.get('q')||'';
 const region=filtersState.get('region')||'',stars=filtersState.get('stars')||'';
 const options=(values,selected,label)=>values.map(v=>'<option value="'+escapeValue(v)+'"'+(String(v)===selected?' selected':'')+'>'+escapeValue(label(v))+'</option>').join('');
 const sortedRegions=[...new Set(records.map(r=>r.region).filter(Boolean))].sort(byName.compare);
 const starOptions=[...new Set(records.map(r=>Number(r.stars)||0))].sort((a,b)=>b-a);
 const starLabel=v=>Number(v)?v+'★':'Chưa rõ hạng';
 const filters='<form class="filters" id="filters" method="get" action="./catalog.html"><label>Tên khách sạn<input type="search" name="q" maxlength="160" placeholder="Tìm tên khách sạn" value="'+escapeValue(q)+'"></label><label>Khu vực<select name="region"><option value="">Tất cả khu vực</option>'+options(sortedRegions,region,x=>x)+'</select></label><label>Hạng sao<select name="stars"><option value="">Tất cả hạng</option>'+options(starOptions,stars,starLabel)+'</select></label><button>Lọc danh mục</button></form>';
 const regionOrder=new Map();
 for(const r of records){
  const key=JSON.stringify([r.area,r.region]);
  if(!regionOrder.has(key))regionOrder.set(key,regionOrder.size);
 }
 const matches=records.filter(r=>searchKey(r.name).includes(searchKey(q))&&(!region||r.region===region)&&(stars===''||String(r.stars)===stars));
 const areas=catalogAreas.slice(0,3);
 const grouped=areas.map(area=>matches.filter(r=>r.area===area));
 const others=matches.filter(r=>!areas.includes(r.area));
 if(others.length){areas.push('Chưa rõ miền');grouped.push(others);}
 const requested=areas.indexOf(filtersState.get('area'));
 const active=grouped[requested]?.length?requested:Math.max(0,grouped.findIndex(a=>a.length));
 const switches=areas.map((a,i)=>'<input type="radio" class="switch" name="area" form="filters" id="area-'+i+'" value="'+escapeValue(a)+'"'+(active===i?' checked':'')+'>').join('');
 const tabs='<div class="tabs">'+areas.map((a,i)=>'<label for="area-'+i+'">'+escapeValue(a.replace(/^Miền /,''))+' <span>'+grouped[i].length+'</span></label>').join('')+'</div>';
 const displayName=r=>r.stars?String(r.name).replace(new RegExp('\\s*'+Number(r.stars)+'\\s*[*★]\\s*$'),'').trim()||r.name:r.name;
 const sections=grouped.map((items,i)=>{
  items.sort((a,b)=>regionOrder.get(JSON.stringify([a.area,a.region]))-regionOrder.get(JSON.stringify([b.area,b.region]))||b.stars-a.stars);
  let group='',rows='';
  const state=listFilters(filtersState,areas[i]);
  for(const r of items){
   const label=(r.region||'Chưa rõ khu vực')+' • '+starLabel(r.stars);
   if(label!==group){if(group)rows+='</ul>';rows+='<h3>'+escapeValue(label)+'</h3><ul class="listing">';group=label;}
   const gid=String(r.gid);
   const href=new URLSearchParams([['gid',gid],...state]);
   const focus=params.get('focus')===gid?' autofocus':'';
   rows+='<li><a id="hotel-'+Number(gid)+'" href="?'+escapeValue(href.toString())+'"'+focus+'>'+escapeValue(displayName(r))+(r.hasTable?'':'<small>Chưa có bảng giá</small>')+'</a></li>';
  }
  if(group)rows+='</ul>';
  return '<section class="region" id="region-'+i+'"><h2>'+escapeValue(areas[i])+' <span>'+items.length+'</span></h2>'+(rows||'<p class="none">Chưa có kết quả.</p>')+'</section>';
 }).join('');
 const styles='@media(max-width:760px){'+areas.map((a,i)=>'#area-'+i+':checked~#region-'+i+'{display:block}#area-'+i+':checked~.tabs label[for="area-'+i+'"]{border-color:#a6214f;color:#842045;font-weight:700}#area-'+i+':focus-visible~.tabs label[for="area-'+i+'"]{outline:2px solid #a6214f}').join('')+'}';
 const stats='<div class="stats"><p>'+matches.length+' khách sạn · '+matches.filter(r=>r.hasTable).length+' có bảng giá</p>'+(q||region||stars?'<a href="./catalog.html">Xóa bộ lọc</a>':'')+'</div>';
 return catalogLayout('Bảng giá đầy đủ',filters+stats+'<div class="regions">'+switches+tabs+sections+'</div>','',styles);
}
// The directory has no stay or party selection. Only these reviewed base-rate
// columns have a known market, unit and room scope. A new source digest falls
// back to the complete reference grid until its conditions have been checked.
const referencePeriods={
 'premier-bb':{
  2:[['2026-11-01','2026-11-30'],['2027-04-01','2027-10-31']],
  3:[['2026-12-01','2026-12-18'],['2027-01-05','2027-02-03'],['2027-02-15','2027-03-31']],
  4:[['2026-12-19','2027-01-04'],['2027-02-04','2027-02-14']]
 },
 'commit-2026':{3:[['2026-12-23','2026-12-25'],['2026-12-30','2026-12-31']]},
 'commit-2027':{
  2:[['2027-05-15','2027-08-31']],
  3:[['2027-02-05','2027-02-09'],['2027-04-30','2027-05-01'],['2027-12-23','2027-12-25'],['2027-12-30','2027-12-31']]
 },
 'wafaifo-all-2027':{
  1:[['2027-05-01','2027-06-30'],['2027-09-01','2027-10-31']],
  2:[['2027-07-01','2027-08-31']]
 }
};
const referenceDigests=new Set([
 '2fcad20f4bfb12ebf657d1a82923c44c87ac941a7942fa9be213c9d8e3d0fa6b',
 'fc77aa649d6626219cc72dc683a0599732c4f90620ffd5dd98dff69425ffe54b',
 'c97b007f14aa050218c4aa845e8316dbcbb9a35ef5c7085e5606c2a2b995ed66'
]);
function referenceComparison(r,seed,table,now,focusDay=''){
 if(!table)return null;
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(now));
 const promo=r.princePromotion;
 if(r.gid===963106010&&promo?.title===table.title&&seed?.sourceDigest===r.sourceDigest&&
    JSON.stringify(seed.tables.find(t=>t.title===table.title))===JSON.stringify(table)&&
    Math.abs(now-Date.parse(r.readAt))<7*86400000&&table.columns.length===4&&
    /^so khach$/.test(searchKey(table.columns[1]))&&today<=promo.end){
  const endEarly=new Date(Date.parse(promo.change)-86400000).toISOString().slice(0,10);
  const periods={2:[[promo.from,endEarly]],3:[[promo.change,promo.end]]};
  const match=/^\d{4}-\d{2}-\d{2}$/.test(focusDay)&&focusDay>=today?focusDay:today;
  const active=Object.entries(periods).find(([,windows])=>windows.some(([from,to])=>from<=match&&match<=to));
  return {program:{id:'prince-promo',rooms:table.rows.map(row=>row[0])},periods,today,activeColumn:active?Number(active[0]):null};
 }
 if(!referenceDigests.has(r.sourceDigest))return null;
 const program=verifiedPolicies(r,seed,now).find(p=>p.table===table.title&&Object.hasOwn(referencePeriods,p.id));
 if(!program)return null;
 const periods=referencePeriods[program.id];
 const active=Object.entries(periods).find(([,windows])=>windows.some(([from,to])=>from<=today&&today<=to));
 return {program,periods,today,activeColumn:active?Number(active[0]):null};
}
function referenceRoomGroups(table,column,comparison){
 const windows=comparison?.periods[column];
 if(!windows?.some(([,to])=>to>=comparison.today))return null;
 const {program}=comparison;
 const byOccupancy=['premier-bb','prince-promo'].includes(program.id);
 const occupancy=byOccupancy?table.columns.findIndex(v=>searchKey(v)==='so khach'):-1;
 if(byOccupancy&&occupancy<0)return null;
 const groups=new Map(),other=[];
 let inherited='';
 for(const row of table.rows){
  if(row[occupancy])inherited=row[occupancy];
  const group=program.id==='prince-promo'?inherited:byOccupancy?row[occupancy]:'';
  if(!program.rooms.includes(row[0])||(byOccupancy&&!group)||!Number.isSafeInteger(row[column])||row[column]<=0){other.push(row);continue;}
  if(!groups.has(group))groups.set(group,[]);
  groups.get(group).push(row);
 }
 if(![...groups.values()].some(rows=>rows.length>=2))return null;
 const result=[...groups].map(([label,rows])=>({label,rows:rows.sort((a,b)=>a[column]-b[column])}));
 if(other.length)result.push({label:'Các hạng khác · theo thứ tự bảng nguồn',rows:other});
 return result;
}
function renderReferenceTable(table,column,comparison,sortLink,nonce,idPrefix=""){
 const esc=escapeValue;
 const cols=table.columns.slice(1).map((label,i)=>({index:i+1,label}));
 // Only an explicitly named capacity field belongs beside the room name.
 // Duplicate capacity columns are retained, as some source tables split adults from children.
 const isCapacity=c=>/^(so khach|suc chua|cong suat|capacity|occupancy|pax)(?:$|\s|\()/.test(searchKey(c.label.split('\n')[0]));
 const capacity=cols.filter(isCapacity),others=cols.filter(c=>!isCapacity(c)).map(c=>({...c,hasPrice:table.rows.some(r=>Number.isSafeInteger(r[c.index])&&r[c.index]>=100000)}));
 const format=(value,empty)=>value===null||value===undefined||value===''?empty:typeof value==='number'?new Intl.NumberFormat('vi-VN',{maximumFractionDigits:12}).format(value):esc(value);
 const columnGroups=[];
 for(const c of others){
  // The approved importer uses " · " to join a merged parent and its leaf header.
  // Only coalesce adjacent identical prefixes; unmatched/standalone headers retain all text.
  const divider=c.label.lastIndexOf(' · ');
  const parent=divider<0?'':c.label.slice(0,divider);
  const previous=columnGroups.at(-1);
  const item={...c,leaf:divider<0?c.label:c.label.slice(divider+3)};
  if(parent&&previous?.parent===parent){previous.items.push(item);}
  else{columnGroups.push({parent,items:[item]});}
 }
 const grouped=columnGroups.some(g=>g.items.length>1);
 const spanning=grouped?' rowspan="2"':'';
 const sortable=c=>comparison?.periods[c.index]?.some(([,end])=>end>=comparison.today)&&referenceRoomGroups(table,c.index,comparison);
 const header=(c,spans,label)=>{
  const selected=c.index===column,sort=sortable(c);
  const content=sort?'<a href="'+esc(sortLink(c.index))+'" title="Xếp giá trong cùng kỳ và điều kiện">'+esc(label)+'</a>':esc(label);
  return '<th id="'+idPrefix+'ref-column-'+c.index+'" tabindex="-1" scope="col" data-column="'+c.index+'"'+(selected?' class="selected-column"':'')+spans+(selected&&sort?' aria-sort="ascending"':'')+'>'+content+'</th>';
 };
 const roomHead=esc(table.columns[0])+(capacity.length?'<small>'+capacity.map(c=>esc(c.label)).join(' · ')+'</small>':'');
 const top='<tr><th scope="col" class="room-heading"'+spanning+'>'+roomHead+'</th>'+columnGroups.map(({parent,items})=>items.length>1?'<th scope="colgroup" colspan="'+items.length+'">'+esc(parent)+'</th>':header(items[0],spanning,items[0].label)).join('')+'</tr>';
 const bottom=grouped?'<tr>'+columnGroups.filter(g=>g.items.length>1).flatMap(g=>g.items).map(c=>header(c,'',c.leaf)).join('')+'</tr>':'';
 const sections=referenceRoomGroups(table,column,comparison);
 const room=row=>'<th scope="row">'+esc(row[0])+capacity.map(c=>'<small>'+format(row[c.index],'Chưa có dữ liệu')+'</small>').join('')+'</th>';
 const rows=(sections??[{label:'',rows:table.rows}]).map(group=>'<tbody>'+(group.label?'<tr><th scope="rowgroup" colspan="'+(others.length+1)+'">'+esc(group.label)+'</th></tr>':'')+group.rows.map(row=>'<tr>'+room(row)+others.map(c=>{
  const v=row[c.index];
  const money=typeof v==='number'&&Number.isSafeInteger(v)&&v>=100000;
  return '<td'+(money?' class="price-cell"':'')+'>'+format(v,c.hasPrice?'Chưa có giá':'Chưa có dữ liệu')+'</td>';
 }).join('')+'</tr>').join('')+'</tbody>').join('');
 const periods=comparison?.periods[column];
 const note=sections?'Giá tham khảo tăng dần trong cùng kỳ và điều kiện.':periods&&periods.every(([,end])=>end<comparison.today)?'Kỳ giá đã kết thúc.':'';
 return (note?'<p class="ref-order">'+note+'</p>':'')+'<p class="swipe-note" data-swipe-hint hidden>Vuốt xem thêm giá</p><div class="scroll-table matrix" tabindex="0" role="region" aria-label="Ma trận bảng giá"><table><colgroup><col class="room-col">'+others.map(()=>'<col class="value-col">').join('')+'</colgroup><thead>'+top+bottom+'</thead>'+rows+'</table></div><script nonce="'+esc(nonce)+'">('+matrixOverflow.toString()+')()</script>';
}
function matrixOverflow(){
 const area=document.currentScript?.previousElementSibling??document.querySelector('.matrix');
 const hint=area?.previousElementSibling;
 if(!area||!hint)return;
 function measure(){hint.hidden=area.scrollWidth<=area.clientWidth+2;}
 measure();
 if(typeof ResizeObserver!=='undefined'){
  const observer=new ResizeObserver(measure);
  observer.observe(area);
  observer.observe(area.querySelector('table'));
 }else window.addEventListener('resize',measure);
}
const detailStyle=`
main{max-width:1180px;min-width:0}main>nav{min-height:44px;gap:14px;justify-content:space-between}h1{font-size:clamp(1.35rem,2.8vw,1.9rem);line-height:1.18;overflow-wrap:anywhere;margin:18px 0 10px}.detail-actions{display:flex;align-items:center;gap:14px;flex-wrap:wrap}.detail-actions a,.ref-policy summary,.ref-context summary,.program-nav a{font-size:.88rem;font-weight:590}.detail-actions a{display:inline-flex;align-items:center;min-height:40px;color:#8f2047}.program-nav{display:flex;flex-wrap:wrap;gap:5px 8px;align-items:stretch;min-height:0;border:0;margin:6px 0 12px}.program-nav a{display:flex;flex-direction:column;justify-content:center;min-height:40px;padding:4px 10px;border:1px solid #d8dde1;border-radius:6px;line-height:1.25;color:#384652;text-decoration:none}.program-nav a[aria-current=page]{background:#f8f3f5;border-color:#b18598;color:#72203f}.program-nav a small{font-weight:450;font-size:.8rem}.ref-table-title{font-size:1.08rem;white-space:pre-line;margin:9px 0 3px;line-height:1.38}.ref-market,.ref-order,.ref-meta,.swipe-note,.ref-context{font-size:.87rem;color:#52616c}.ref-market,.ref-order,.swipe-note{margin:3px 0}.ref-context{margin:12px 0}.ref-context summary,.ref-policy summary{cursor:pointer;min-height:42px;display:list-item;padding:10px 0}.ref-context p{margin:4px 0}.ref-policy{margin:8px 0 0}.ref-offers{margin:6px 0}.swipe-note{font-size:.8rem;text-align:right}.matrix{max-width:100%;max-height:72vh;max-height:72dvh;overscroll-behavior-x:contain;margin:6px 0 10px;isolation:isolate;border:1px solid #cdd4d8;border-radius:5px}.matrix:focus-visible{outline:2px solid #8f2047;outline-offset:2px}.matrix table{width:100%;table-layout:fixed;border-collapse:separate;border-spacing:0}.matrix .room-col{width:11rem}.matrix .value-col{width:9.5rem}.matrix th,.matrix td{white-space:pre-line;overflow-wrap:anywhere;font-size:.9rem;font-weight:420;padding:9px 10px;border:0;border-right:1px solid #dfe3e6;border-bottom:1px solid #dfe3e6;line-height:1.36;vertical-align:top}.matrix thead{position:sticky;top:0;z-index:3}.matrix thead th{background:#f2f5f6;color:#273642;font-weight:640;text-align:center;vertical-align:middle}.matrix thead th[scope=colgroup]{background:#eaf0f1}.matrix .room-heading,.matrix tbody th[scope=row]{position:sticky;left:0;z-index:2;text-align:left;box-shadow:1px 0 #cbd2d6}.matrix .room-heading{z-index:4}.matrix tbody th[scope=row]{background:white;font-weight:620}.matrix small{display:block;font-size:.82rem;font-weight:430;color:#4f606b}.matrix tbody td{text-align:right}.matrix tbody td:not(.price-cell){text-align:left}.matrix td.price-cell{font-variant-numeric:tabular-nums;font-weight:620;white-space:nowrap}.matrix th[scope=rowgroup]{background:#f4f6f7}.matrix th a{text-underline-offset:.18em}.matrix th.selected-column{box-shadow:inset 0 -2px #8b3755}.program-notes{margin:12px 0}.program-notes h3{font-size:.95rem;margin:8px 0 2px}.program-notes p{margin:0 0 5px;font-size:.9rem}.sales-hold{background:#fff7ee;color:#744822;padding:8px 10px;margin:4px 0 6px;border-left:3px solid #ad762d}
@media(max-width:760px){main{padding-inline:14px}h1{margin:13px 0 5px}.matrix .room-col{width:7rem}.matrix .value-col{width:7.05rem}.matrix th,.matrix td{font-size:.88rem;padding:7px 6px;line-height:1.3}.matrix thead th{font-size:.86rem}.program-nav{gap:4px;margin:2px 0 8px}.program-nav a{padding:4px 8px;font-size:.84rem}.program-nav a small{font-size:.78rem}.swipe-note{margin:1px 0}.ref-table-title{font-size:1rem}}

.program-selector{margin:16px 0 14px}.all-program{scroll-margin-top:64px;margin:0 0 1.4rem;padding:0 0 .8rem;border-bottom:1px solid #dce5eb}.all-program [id]{scroll-margin-top:64px}.all-program+.all-program{margin-top:1.2rem}.all-program .ref-order{padding-block:4px}.all-program-count{font-size:.88rem;color:#465c6b}
.program-selector h2{margin:0 0 7px;font-size:.9rem;letter-spacing:.01em;color:#233b4c}
.program-selector .program-nav{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),1fr));align-items:stretch;gap:8px;margin:0}
.program-selector .program-nav a{position:relative;justify-content:flex-start;min-width:0;min-height:58px;padding:9px 11px;border:1px solid #8aa5b7;border-radius:9px;background:#edf4f8;color:#21475e;line-height:1.22;text-decoration:none;overflow-wrap:anywhere}
.program-selector .program-nav a:hover{background:#dfeef5;border-color:#315f7b}
.program-selector .program-nav a:focus-visible{outline:3px solid #6aa2bf;outline-offset:2px}
.program-selector .program-nav a[aria-current=page]{background:#254e68;color:white;border-color:#254e68}
.program-selector .program-nav a[aria-current=page] small,.program-selector .program-nav a[aria-current=page] .program-choice-action{color:#eef6fa}
.program-choice-label{font-size:.93rem;font-weight:720}
.program-selector .program-nav small{padding-top:3px;color:#3e5969}
.program-choice-action{margin-top:auto;padding-top:6px;color:#225878;font-size:.75rem;font-weight:650}
@media(max-width:620px){
 .program-selector{margin:13px 0 12px}
 .program-selector .program-nav{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
 .program-selector .program-nav[data-program-count="3"]{grid-template-columns:repeat(3,minmax(0,1fr))}
 .program-selector .program-nav a{min-height:72px;padding:7px 6px}
 .program-choice-label{font-size:.82rem}
 .program-selector .program-nav small{font-size:.72rem}
}

.ref-jump{display:flex;flex-wrap:wrap;gap:.35rem;margin:0 0 12px;border:0;padding:0}
.ref-jump a{display:inline-flex;align-items:center;min-height:44px;text-decoration:none;padding:5px 9px;border-bottom:2px solid #b8cfdd;color:#244d66;font-size:.86rem;font-weight:650}
.ref-jump a:hover,.ref-jump a:focus-visible{border-color:#254e68;background:#eef5f9}
.ref-included h2{font-size:1.04rem;margin:0 0 5px}
.ref-included{margin:14px 0 10px}.ref-included p{font-size:.9rem}
#chon-chuong-trinh,#bang-gia,#bao-gom,#chinh-sach,#ghi-chu{scroll-margin-top:14px}
@media(max-width:380px){.ref-jump a{padding-inline:6px;font-size:.79rem}}

.detail-hero{margin:18px 0 0;padding:22px 24px;display:flex;align-items:flex-end;justify-content:space-between;gap:14px;border-radius:14px;background:#122f42;color:#f5f9fb;box-shadow:0 4px 14px #142d4020}
.detail-hero h1{margin:4px 0 5px;color:#fff;font-size:clamp(1.53rem,3.4vw,2.32rem);line-height:1.13;letter-spacing:-.035em;font-weight:695;overflow-wrap:anywhere}
.detail-hero .detail-eyebrow{margin:0;color:#c0d1d9;font-size:.78rem;line-height:1.25;letter-spacing:.02em}
.detail-eyebrow span{margin:0 .28rem;color:#c9ae82}.detail-place{color:#dce8ef;margin:0;font-size:.88rem}
.detail-hero>a{display:inline-flex;align-items:center;justify-content:center;min-height:44px;max-width:100%;padding:7px 13px;color:#17384e;background:#fff;border:1px solid #fff;border-radius:7px;text-decoration:none;font-weight:655;white-space:nowrap;font-size:.86rem}
.detail-hero>a:hover,.detail-hero>a:focus-visible{background:#e7f1f7;text-decoration:none}
.program-selector h2{font-weight:670}.program-selector .program-nav a{box-shadow:0 1px 2px #1934470c}
.ref-jump{position:sticky;z-index:5;top:0;padding:3px 0 5px;background:#fff;border-bottom:1px solid #dce5e9;margin-top:12px}
.ref-jump a{border-bottom:0;border-radius:8px;padding:5px 11px;color:#2b4a5b}
.ref-jump a:hover,.ref-jump a:focus-visible{background:#eef4f7}
.ref-price-panel{border:1px solid #dce5e9;border-radius:11px;padding:0 12px 8px;margin-top:12px;min-width:0}
.ref-price-head{padding:12px 3px 4px}.ref-price-kicker{font-size:.76rem;color:#506778;font-weight:640}
.ref-price-head .ref-table-title{margin:2px 0 3px;color:#14364a;font-weight:700}
.ref-date-scope{margin:0 0 4px;font-size:.83rem;line-height:1.42;color:#3f5663}
.ref-price-panel .matrix{margin:8px 0 3px;border:1px solid #d3dfe5;border-radius:7px;max-height:70dvh}
.ref-price-panel .matrix thead th{background:#eef4f7;color:#233e4e}
.ref-price-panel .matrix tbody tr:nth-child(even) th,.ref-price-panel .matrix tbody tr:nth-child(even) td{background:#f7fafb}
.ref-price-panel .matrix td.price-cell{color:#14354a}
.ref-included,.other-notes{margin-top:18px}
#bang-gia,#bao-gom,#chinh-sach,#ghi-chu{scroll-margin-top:64px}
@media(max-width:620px){.detail-hero{padding:15px 14px;align-items:flex-start;flex-direction:column;gap:.55rem;margin-top:13px}
 .detail-hero>a{background:#1c3e53;border-color:#88a4b4;color:#fff;min-height:44px;padding:5px 9px}
 .detail-hero>a:hover,.detail-hero>a:focus-visible{background:#31576d}
 .ref-jump{gap:.15rem;margin-top:9px}
 .ref-jump a{font-size:.78rem;padding-inline:6px}
 .ref-price-panel{padding:0 8px 6px}
 .ref-price-head{padding-top:9px}
}
`;
// Unchanged, explicitly labelled text read from the selected source programme.
function matchedSourceTerms(record,table,index,now){
 const found=sourceReferenceConditions[String(record?.gid)];
 const candidate=found?.programs?.[String(index)];
 const age=now-Date.parse(record?.readAt);
 return candidate&&found.digest===record.sourceDigest&&candidate.title===table?.title&&record.tables?.[index]===table&&age>=-300000&&age<7*86400000?candidate.entries:[];
}
function renderSourceTerms(terms,kind){
 const blocks=terms.filter(s=>s.kind===kind);
 const seen=new Set();const body=blocks.map(b=>{
  const lines=b.lines.filter(line=>{const k=line.trim().toLocaleLowerCase('vi');if(seen.has(k))return false;seen.add(k);return true;});
  if(!lines.length)return '';
  return '<h3>'+escapeValue(b.label)+'</h3><ul>'+lines.map(x=>'<li>'+escapeValue(x)+'</li>').join('')+'</ul>';
 }).join('');
 return body?'<section class="program-notes source-excerpt"><p><small>Trích file Chuẩn theo chương trình đang xem · '+(kind==='policy'?'chỉ tham khảo, chưa dùng để chốt phụ thu':'kiểm tra lại khi chốt')+'</small></p>'+body+'</section>':'';
}

export function renderCatalogRecord(r,seed,params,nonce){
 const notice=salesHold(r.gid);
 const esc=escapeValue;
 const filters=listFilters(params);
 const detailParams=new URLSearchParams([['gid',String(r.gid)],...filters]);
 const directoryParams=new URLSearchParams(filters);
 directoryParams.set('focus',String(r.gid));
 const back='./catalog.html?'+directoryParams.toString()+'#hotel-'+Number(r.gid);
 const oldVersion=params.get('refv');
 const sourceChanged=/^[a-f0-9]{64}$/.test(oldVersion||'')&&oldVersion!==r.sourceDigest;
 const allMode=(!params.has('sheet')||params.get('view')==='all')&&r.tables.length>1;
 const hasSelection=!sourceChanged&&params.has('sheet');
 const defaultTitle=seed?.copyPolicy?.table;
 const preferred=defaultTitle&&r.sourceDigest===seed.sourceDigest?r.tables.findIndex(t=>t.title===defaultTitle):-1;
 const year=params.get('year');
 const forYear=/^20[2-9]\d$/.test(year||'')?r.tables.flatMap((t,i)=>t.title.trim().split('\n')[0].split(/[^0-9]+/).includes(year)?[i]:[]):[];
 const quoteTitle=params.get('lead');
 const currentLead=!sourceChanged&&oldVersion===r.sourceDigest&&quoteTitle?.length<=500?r.tables.flatMap((t,i)=>t.title===quoteTitle?[i]:[]):[];
 const requested=hasSelection?Number(params.get('sheet'))-1:!notice&&currentLead.length===1?currentLead[0]:forYear.length===1?forYear[0]:Math.max(0,preferred);
 const active=Number.isSafeInteger(requested)?r.tables[requested]:null;
 const columnFor=(table,i,comparison)=>{
  const first=table?.columns.findIndex((label,k)=>k>0&&table.rows.some(row=>Number.isSafeInteger(row[k])&&row[k]>=100000));
  return !sourceChanged&&i===requested&&params.has('column')?Number(params.get('column')):comparison?.activeColumn??(first>0?first:0);
 };
 const columnOK=(table,col)=>col===0||(Number.isSafeInteger(col)&&col>0&&col<table?.columns.length);
 const focusDay=!notice&&currentLead.length===1?params.get('night')||'':'';
 const column=columnFor(active,requested,referenceComparison(r,seed,active,Date.now(),focusDay));
 const validColumn=columnOK(active,column);
 const idFor=(id,i)=>allMode&&i!==(active?requested:0)?id+'-'+(i+1):id;
 const stamp=new Date(r.readAt);
 const date=Number.isFinite(stamp.getTime())?'<p class="ref-meta">Đọc bảng lúc '+stamp.toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})+' (giờ Việt Nam)</p>':'';
 const context=[['Thị trường',r.market],['Thời gian đặt',r.booking],['Thời gian lưu trú',r.stay],['Ngày ghi trên nguồn',r.updated]].filter(([,v])=>v);
 const contextBox='<details class="ref-context"><summary>Điều kiện và nguồn</summary><p>Báo giá khách sạn toàn quốc (Chuẩn) · '+esc(r.name)+'</p>'+context.map(([key,v])=>'<p><b>'+key+'</b> '+esc(v)+'</p>').join('')+date+'</details>';
 const policies=verifiedPolicies(r,seed,Date.now());
 const programLabel=(table,i)=>{
  const approved=policies.find(p=>p.table===table.title);
  if(approved?.id==='premier-bb')return approved.label;
  return table.title?.trim().split('\n')[0]||table.columns?.[1]?.split('\n')[0]||('Bảng '+(i+1));
 };
 const hrefFor=(index,col,anchor)=>{
  const query=new URLSearchParams(detailParams);
  query.set('sheet',String(index+1));
  if(col!==null)query.set('column',String(col));
  if(/^[a-f0-9]{64}$/.test(r.sourceDigest))query.set('refv',r.sourceDigest);
  return './catalog.html?'+query.toString()+anchor;
 };
 const programOrder=r.tables.map((_,i)=>i);
 if(allMode&&active&&requested>0){programOrder.splice(requested,1);programOrder.unshift(requested);}
 const programs=programOrder.map(i=>{
  const table=r.tables[i];
  const lines=(table.title||'').trim().split('\n').map(v=>v.trim()).filter(Boolean);
  const original=programLabel(table,i);
  const label=/^CTKM$/i.test(original.trim())?'Khuyến mãi':original.replace(/^HỢP ĐỒNG/i,'Hợp đồng').replace(/^COMMITMENT/i,'Commitment');
  const scope=lines.slice(1).filter(v=>!/^update\b/i.test(v))[0]||'';
  const chosen=active===table;
  return '<a data-sheet="'+(i+1)+'" href="'+(allMode?'#chuong-trinh-'+(i+1):esc(hrefFor(i,null,'#chon-chuong-trinh')))+'"'+(chosen&&!allMode?' aria-current="page"':'')+'><span class="program-choice-label">'+esc(label)+'</span>'+(scope?'<small>'+esc(scope)+'</small>':'')+'<span class="program-choice-action">'+(allMode?(chosen&&currentLead.length===1&&!notice?'Kết quả vừa tra':'Đến bảng giá'):chosen?'Đang xem':'Xem giá')+'</span></a>';
 }).join('');
 const allLink=!allMode&&r.tables.length>1?'<p class="ref-order"><a href="?'+esc(detailParams.toString())+'#chon-chuong-trinh">Xem tất cả bảng giá</a></p>':'';
 const navigation=r.tables.length>1?'<section id="chon-chuong-trinh" class="program-selector" aria-label="Chọn chương trình"><h2>Chọn chương trình</h2>'+(allMode?'<p class="all-program-count">'+r.tables.length+' bảng giá trên cùng trang · điều kiện theo từng bảng</p>':'')+'<nav class="program-nav" data-program-count="'+r.tables.length+'" aria-label="Chương trình và kỳ áp dụng">'+programs+'</nav>'+allLink+'</section>':'';
 const shareable=table=>!notice&&!sourceChanged&&priceImageEligible(r.gid,table);
 const renderProgram=(active,requested,column,validColumn,comparison,primary)=>{
  let block='',endNotes='',policyNotes='',inclusions='';
 if(active){
  const canShowOffers=!sourceChanged&&active.title&&seed?.sourceDigest===r.sourceDigest&&
   Number.isFinite(Date.parse(r.readAt))&&Date.now()-Date.parse(r.readAt)<7*86400000&&Date.parse(r.readAt)<=Date.now()+300000&&
   JSON.stringify(seed?.tables?.[requested])===JSON.stringify(active);
  const today=new Date(Date.now()+7*3600000).toISOString().slice(0,10);
  const offers=canShowOffers?(seed.offers??[]).filter(o=>o.baseTitle===active.title&&o.title&&o.rule&&o.conditions&&(notice||o.coThrough>=today)):[];
  const offerList=offers.length?'<section class="ref-offers"><h2>'+(notice?'Ưu đãi chỉ tham khảo · Chương trình đã dừng':'Ưu đãi của chương trình')+'</h2>'+offers.map(o=>'<details><summary>'+esc(o.title)+'</summary><p>'+esc(o.rule)+'</p><p>'+esc(o.conditions)+'</p></details>').join('')+'</section>':'';
  const notes=canShowOffers&&!notice?referenceProgramNotes(r,seed,active,today):[];
  const specialTerms=!sourceChanged&&!notice&&validColumn?specialReferenceTerms(r,active,requested,column):[];
  const preferredKinds=new Set(specialTerms.map(n=>n.kind));
  const sourceTerms=!sourceChanged&&!notice?[...specialTerms,...matchedSourceTerms(r,active,requested,Date.now()).filter(n=>!preferredKinds.has(n.kind))]:[];
  const benefitNotes=notes.filter(n=>n.kind==='benefit');
  const otherNotes=notes.filter(n=>!n.kind);
  const renderNotes=items=>items.map(n=>'<h3'+(n.id==='uu-dai-dat-som'?' id="'+idFor('uu-dai-dat-som',requested)+'" tabindex="-1"':'')+'>'+esc(n.label)+'</h3><p>'+esc(n.text)+'</p>').join('');
  policyNotes=renderNotes(notes.filter(n=>n.kind==='policy'))||renderSourceTerms(sourceTerms,'policy');
  const benefits=benefitNotes.length?'<section class="room-benefits" aria-label="Bao gồm"><h3>Bao gồm</h3>'+renderNotes(benefitNotes)+'</section>':'';
  const shillaSameBlock=!sourceChanged&&!notice&&r.gid===768139490&&r.sourceDigest===shillaPromoDigest&&
   JSON.stringify(seed?.tables?.find(t=>t.title===shillaCommit2026))===JSON.stringify(active)&&
   Date.now()-Date.parse(r.readAt)<7*86400000&&Date.parse(r.readAt)<=Date.now()+300000;
  const roomBenefits=(canShowOffers&&!notice)||shillaSameBlock?reviewedRoomBenefits(r,active,today):'';
  if(shillaSameBlock&&roomBenefits)policyNotes='<p>Phần ăn sáng trẻ 6 đến dưới 12 tuổi trong file đang ghi hai cách. Cần Times xác nhận theo hạng và số trẻ; chưa dùng để chốt phụ thu.</p>';
  const fullSourceBenefits=sourceTerms.some(e=>e.kind==='benefit'&&e.literal===true);
  const sourceBenefits=fullSourceBenefits||(!roomBenefits&&!benefits)?renderSourceTerms(sourceTerms,'benefit'):'';
  endNotes=(((canShowOffers&&!notice)||shillaSameBlock)?reviewedRoomNotes(r,active,today):'')+renderNotes(otherNotes)+offerList+renderSourceTerms(sourceTerms,'note');
  const scopedMarket=policies.find(p=>p.table===active.title)?.market;
  const market=scopedMarket?policyMarkets[scopedMarket]:r.market;
  const meta=market?'<p class="ref-market">'+(scopedMarket?'Thị trường':'Phạm vi trên bảng nguồn')+' · '+esc(market)+'</p>':'';
  const columnNotice=!validColumn?'<p role="status">Chưa tìm thấy cột đã chọn trong bảng này.</p>':'';
  const title=active.title?.trim()||programLabel(active,requested);
  const titleLines=title.split('\n').map(s=>s.trim()).filter(s=>s&&!/^update\b/i.test(s));
  const headline=titleLines.shift()||'Bảng giá';
  block='<section class="ref-price-panel" id="'+idFor('bang-gia',requested)+'" data-active-sheet="'+(requested+1)+'"><header class="ref-price-head"><span class="ref-price-kicker">Bảng giá tham khảo</span><h2 class="ref-table-title">'+esc(headline)+'</h2>'+(titleLines.length?'<p class="ref-date-scope">'+titleLines.map(esc).join(' · ')+'</p>':'')+meta+columnNotice+(shareable(active)?'<button type="button" class="price-image-action" data-price-image-source="'+requested+'">Lưu ảnh bảng giá</button>':'')+'</header>'+renderReferenceTable(active,validColumn?column:0,comparison,c=>{
   const url=hrefFor(requested,c,'#bang-gia');
   return allMode?url.replace('#bang-gia','&view=all#bang-gia'):url;
  },nonce,primary?'':'s'+(requested+1)+'-')+ '</section>';
  inclusions=fullSourceBenefits?'<div class="room-benefits">'+sourceBenefits+'</div>':roomBenefits+benefits+(sourceBenefits?'<div class="room-benefits">'+sourceBenefits+'</div>':'');
 }else block='<p id="bang-gia">' +(r.tables.length?'Chưa tìm thấy bảng đã chọn. <a href="?'+esc(detailParams.toString())+'">Mở lại bảng giá</a>':'Khách sạn này chưa có bảng giá tham khảo.')+'</p>';
 const policyParams=new URLSearchParams(primary?params:filters);
 policyParams.set('sheet',String(requested+1));
 if(active&&validColumn)policyParams.set('column',String(column));else policyParams.delete('column');
 const policyId=idFor('chinh-sach',requested);
 const policy=sourceChanged?'<details class="ref-policy" id="'+policyId+'"><summary>Chính sách &amp; phụ thu</summary><p>Chọn lại chương trình trong bảng hiện hành để xem chính sách tương ứng.</p></details>':policyPanel(r,seed,policyParams,nonce,policyNotes,policyId);
 const includedSection='<section class="ref-included" id="'+idFor('bao-gom',requested)+'" aria-label="Bao gồm">'+(inclusions||'<h2>Bao gồm</h2><p>Chưa có quyền lợi được đối chiếu riêng cho chương trình này.</p>')+'</section>';
 const notesSection='<section id="'+idFor('ghi-chu',requested)+'" class="other-notes" aria-label="Ghi chú"><h2>Ghi chú</h2>'+endNotes+(primary?contextBox:'')+'</section>';
 return (allMode?'<article class="all-program" id="chuong-trinh-'+(requested+1)+'">':'')+block+includedSection+policy+notesSection+(allMode?'</article>':'');
 };
 const linked=seed&&r.name===seed.name&&r.region===seed.region;
 const scope=new URLSearchParams(detailParams);
 if(active)scope.set('sheet',String(requested+1));
 if(active&&validColumn)scope.set('column',String(column));
 const referenceVersion=linked&&active&&/^[a-f0-9]{64}$/.test(r.sourceDigest)?'&refv='+r.sourceDigest:'';
 const daily=linked?'./?from=catalog&'+scope.toString()+referenceVersion+'#gia-gid/'+Number(r.gid):'?'+scope.toString()+'&quote=check#tra-gia';
 const quoteNotice=!linked&&params.has('quote')?'<p role="status" id="tra-gia">Chưa có dữ liệu tra giá theo ngày cho '+esc(r.name)+'. Cần Times xác nhận cho kỳ ở.</p>':'';
 const plain=String(r.name).replace(/\s+[1-5]\s*[*★]\s*$/,'').trim();
 const isShilla=r.gid===768139490;const displayName=isShilla?'Shilla Monogram Đà Nẵng':plain||r.name;
 const location=r.region&&!isShilla?esc(r.region):'';
 const tier=Number.isInteger(r.stars)&&r.stars>0?r.stars+' sao':'';
 const metaLine=[location,tier].filter(Boolean).join(' · ');
 const hero='<header class="detail-hero"><div class="detail-identity"><p class="detail-eyebrow">Times Travel <span aria-hidden="true">/</span> Bảng giá khách sạn</p><h1>'+esc(displayName)+'</h1>'+(metaLine?'<p class="detail-place">'+metaLine+'</p>':'')+'</div><a href="'+esc(daily)+'">Tính giá theo kỳ ở</a></header>';
 const jump='<nav class="ref-jump" aria-label="Mục của chương trình"><a href="#bang-gia">Giá</a><a href="#bao-gom">Bao gồm</a><a href="#chinh-sach" data-open-policy>Chính sách &amp; phụ thu</a><a href="#ghi-chu">Ghi chú</a></nav>';
 const updateNote=notice?'<p role="status" class="sales-hold"><strong>'+esc(notice)+'</strong> Bảng bên dưới chỉ dùng để tham khảo.</p>':sourceChanged?'<p role="status">Bảng tham khảo đã thay đổi. Chọn lại chương trình và kỳ ở bảng hiện hành.</p>':'';
 const indices=allMode?[active?requested:0,...r.tables.map((_,i)=>i).filter(i=>i!==(active?requested:0))]:[requested];
 const sections=indices.map((i,k)=>{
  const table=r.tables[i],comparison=referenceComparison(r,seed,table,Date.now(),k===0?focusDay:''),col=columnFor(table,i,comparison);
  return renderProgram(table,i,col,columnOK(table,col),comparison,k===0);
 }).join('');
 const picturePrograms=indices.filter(i=>shareable(r.tables[i])).map((i,k)=>{
  const table=r.tables[i];
  const comparison=referenceComparison(r,seed,table,Date.now(),k===0?focusDay:'');
  const groups=referenceRoomGroups(table,columnFor(table,i,comparison),comparison);
  const capacity=table.columns.findIndex(label=>searchKey(label)==='so khach');
  const rows=groups?groups.flatMap(({label,rows})=>rows.map(row=>{
   if(capacity>0&&label&&label!=='Các hạng khác · theo thứ tự bảng nguồn'&&!row[capacity]){
    const copy=row.slice();copy[capacity]=label;return copy;
   }
   return row;
  })):table.rows;
  return {id:i,title:table.title||programLabel(table,i),
   market:policyMarkets[policies.find(p=>p.table===table.title)?.market]||'',
   columns:table.columns,rows};
 });
 const pictureTop=picturePrograms.length>1&&picturePrograms.length===indices.length?'<button type="button" class="price-image-action" data-price-image-source="all">Lưu ảnh tất cả bảng giá</button>':'';
 const pictureScript=picturePrograms.length?'<script type="application/json" nonce="'+esc(nonce)+'" id="price-image-data">'+priceImagePayload({hotel:displayName,place:r.region,checkedAt:Number.isFinite(stamp.getTime())?stamp.toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'',scope:'Bảng giá tham khảo',programs:picturePrograms})+'</script><script nonce="'+esc(nonce)+'">('+priceImageClient.toString()+')();</script>':'';
 const pictureHold=r.gid===1741534198?'<p class="price-image-warning">Chưa lưu ảnh bảng giá này: dừng bán đêm 08/02/2027, cần kiểm tra điều kiện theo kỳ ở.</p>':'';
 return catalogLayout(r.name,updateNote+quoteNotice+navigation+pictureTop+pictureHold+jump+sections+pictureScript+'<script nonce="'+esc(nonce)+'">const policyJump=document.querySelector("[data-open-policy]");const policyTarget=document.getElementById("chinh-sach");if(policyJump&&policyTarget){if(location.hash==="#chinh-sach")policyTarget.open=true;policyJump.addEventListener("click",function(){policyTarget.open=true;});}</script>','<a href="'+esc(back)+'">← Danh mục bảng giá</a>',detailStyle+priceImageCss,null,hero);
}
const policyPrograms=new Map(policyGroups.map(rule=>[rule.gid,rule]));
const policyMarkets={all:'Tất cả thị trường',domestic:'Khách nội địa','except-kr':'Tất cả thị trường trừ khách Hàn Quốc','asia-me':'Châu Á và Trung Đông theo phạm vi Promotion','program-terms':'Thị trường theo điều kiện hợp đồng'};
function viDay(iso){return iso.split('-').reverse().join('/');}
function verifiedPolicies(r,seed,now){
 const rule=policyPrograms.get(r.gid);
 const age=now-Date.parse(r.readAt);
 if(!rule||r.sourceDigest!==rule.digest||seed?.sourceDigest!==rule.digest||!(age>=-300000&&age<7*86400000))return [];
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(now));
 return rule.programs.flatMap(p=>{
  if((p.booking&&(today<p.booking[0]||today>p.booking[1]))||(p.bookBy&&today>p.bookBy))return [];
  if(r.tables.filter(t=>t.title===p.table).length!==1||seed.tables.filter(t=>t.title===p.table).length!==1)return [];
  const table=r.tables.find(t=>t.title===p.table);
  const packed=seed.tables.find(t=>t.title===p.table);
  if(!p.periods.some(([,end])=>end>=today)||!table||JSON.stringify(table)!==JSON.stringify(packed))return [];
  const rooms=table.rows.map(row=>row[0]).filter(name=>!p.rooms||p.rooms.includes(name));
  return rooms.length?[{...p,rooms}]:[];
 });
}
function policyStayIssue(p,params,now){
 const ci=params.get('ci'),co=params.get('co'),units=Number(params.get('units'));
 const validDay=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().startsWith(v);
 if(!validDay(ci)||!validDay(co)||ci>=co||ci<new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(now))return 'Nhờ team đối chiếu lại ngày nhận và ngày trả của kỳ ở.';
 const nights=(Date.parse(co)-Date.parse(ci))/86400000;
 if(!p.rooms.includes(params.get('room')))return 'Nhờ team xác nhận chính sách của đúng hạng phòng đã chọn.';
 if(p.market!==params.get('market'))return 'Nhờ team xác nhận chính sách cho thị trường đã chọn. Phạm vi đang có là '+policyMarkets[p.market]+'.';
 if(!Number.isSafeInteger(units)||units<1||units>(p.maxUnits??1))return 'Chính sách hiện được đối chiếu cho tối đa '+(p.maxUnits??1)+' phòng. Nhờ team xác nhận điều kiện cho số phòng đang tra.';
 if(nights<(p.minNights??1)||nights>366)return 'Nhờ team xác nhận chương trình cho kỳ '+nights+' đêm.'+(p.minNights?' Mức đang có yêu cầu ít nhất '+p.minNights+' đêm.':'');
 for(let t=Date.parse(ci);t<Date.parse(co);t+=86400000){
  const day=new Date(t).toISOString().slice(0,10);
  if(!p.periods.some(([start,end])=>start<=day&&day<=end))return 'Đêm '+viDay(day)+' nằm ngoài kỳ chính sách đã đối chiếu. Nhờ team xác nhận điều kiện của đêm này.';
  if(nights<3&&p.peak?.some(([start,end])=>start<=day&&day<=end))return 'Kỳ có đêm '+viDay(day)+' yêu cầu ít nhất 3 đêm. Nhờ team kiểm tra chính sách cho kỳ '+nights+' đêm đang tra.';
 }
 return '';
}
function validPolicyStay(p,params,now){return !policyStayIssue(p,params,now);}
function datedPolicyCopyText(r,p,scope){
 const booking=p.booking?'Đặt từ '+viDay(p.booking[0])+' đến '+viDay(p.booking[1]):p.bookBy?'Hạn nhận đặt: '+viDay(p.bookBy):'';
 return [r.name,p.label,scope,...(booking?[booking]:[]),policyMarkets[p.market],...p.sections.map(([label,text])=>label+': '+text),'Các phụ thu nêu trên chưa được cộng vào tổng tiền phòng.'].join('\n');
}
export function datedPolicy(r,seed,params,now=Date.now()){
 if(salesHold(r?.gid))return {question:salesHold(r.gid)};
 const unspecified={question:'Nhờ team xác nhận mức phụ thu bắt buộc, đơn vị tính và điều kiện đổi hủy cho đúng hạng, chương trình và kỳ ở này.'};
 if(!r||params.get('digest')!==r.sourceDigest)return {question:'Nhờ team đối chiếu lại phiên bản chính sách của hạng phòng và chương trình này.'};
 const candidates=verifiedPolicies(r,seed,now).filter(p=>p.table===params.get('table')&&p.rooms.includes(params.get('room')));
 if(!candidates.length)return unspecified;
 const market=params.get('market');
 if(!['domestic','inbound'].includes(market))return unspecified;
 const checked=candidates.map(p=>{
  const scoped=new URLSearchParams(params);
  if(p.market==='all')scoped.set('market','all');
  return {p,issue:policyStayIssue(p,scoped,now)};
 });
 const matches=checked.filter(item=>!item.issue);
 if(matches.length!==1)return {question:checked.length===1?checked[0].issue:'Nhờ team xác nhận chương trình và chính sách khớp hạng phòng cho kỳ đang tra.'};
 const p=matches[0].p;
 if(p.incomplete)return {label:p.label,sections:p.sections,question:p.blockedReason};
 const scope=params.get('room')+' · '+params.get('units')+' phòng · '+viDay(params.get('ci'))+' – '+viDay(params.get('co'));
 return {label:p.label,sections:p.sections,text:datedPolicyCopyText(r,p,scope)};
}
// One display block only when every verified policy term matches. Incomplete
// policies stay distinct, even if the visible text contains an identical price.
export function groupVerifiedPolicies(programs){
 const groups=[], byTerms=new Map();
 for(const p of programs){
  const {id,label,table,source,rooms,...conditions}=p;
  const key=p.incomplete?null:JSON.stringify([rooms.slice().sort(),Object.entries(conditions).sort(([a],[b])=>a.localeCompare(b))]);
  if(key!==null&&byTerms.has(key)){byTerms.get(key).push(p);continue;}
  const group=[p];groups.push(group);if(key!==null)byTerms.set(key,group);
 }
 return groups;
}
const shillaCommit2026='COMMITMENT 2026\nĐặt phòng: 1/10 - 31/12/2026\nLưu trú: 1/10 - 31/12/2026\nÁp khách nội địa';
const shillaPromoDigest='ce8a88d2493fd7101c44274a0b03fea8b3088acd492b2c09afd2ca96f613deb4';
function reviewedRoomBenefits(record,table,now){
 if(record.gid!==768139490||!['8d4a9506da4152de1882f45f08bf8421a1ecb8d62c91915b0fe4612aa4e07df2',shillaPromoDigest].includes(record.sourceDigest)||table.title!==shillaCommit2026||now>'2026-12-31')return '';
 return '<section class="room-benefits" aria-label="Quyền lợi phòng"><h3>Bao gồm</h3><p>Bữa sáng tại Dining M theo tiêu chuẩn hạng phòng, 1 lượt minibar, Wi-Fi, thuế và phí phục vụ.</p><details><summary>Tiện ích và xe đưa đón theo lịch</summary><p>Hồ bơi chung, phòng xông hơi, Healing Garden và phòng gym 24/7. Xe đến Hội An hoặc Đà Nẵng theo lịch khách sạn; cần đặt trước.</p></details><h3>Quyền lợi theo hạng</h3><details><summary>Từ Deluxe · Voucher 500.000đ khi ở ít nhất 2 đêm</summary><p>Mỗi phòng nhận 1 voucher ẩm thực cho cả kỳ ở. Dùng tại khách sạn, không áp dụng ăn tại phòng, không đổi tiền mặt, chuyển nhượng hoặc hoàn lại.</p></details><details><summary>Từ Corner Suite · Monogram Lounge</summary><p>Lounge mở 09:00–22:00. Trà chiều 14:30–16:30; canapés 17:30–19:00. Nhận và trả phòng tại Lounge 09:00–17:00; dùng Lounge đến 14:00 ngày trả phòng.</p></details><details><summary>Monogram Villa · đưa đón sân bay và quyền lợi riêng</summary><p>Hồ bơi riêng, đón tiếp VIP, bữa sáng tại Dining M, 1 phần trà chiều tại villa mỗi kỳ, minibar bổ sung hằng ngày, 1 lượt đưa đón khứ hồi sân bay Đà Nẵng và quyền dùng Monogram Lounge.</p></details></section>';
}
function reviewedRoomNotes(record,table,now){
 if(!reviewedRoomBenefits(record,table,now))return '';
 return '<ul><li>Giá khách lẻ tối đa 9 phòng, không áp dụng cho khách hội nghị. Từ 10 phòng cần hỏi giá riêng.</li><li>Không cộng gộp ưu đãi.</li><li>Đặt cọc chi phí phát sinh khi nhận phòng: 2.000.000đ/đêm bằng thẻ tín dụng hoặc tiền mặt.</li><li>Bữa sáng tại villa cần đặt trước ít nhất 24 giờ theo thực đơn.</li></ul>';
}
function policyPanel(r,seed,params,nonce,reviewedNotes='',panelId='chinh-sach'){
 const now=Date.now(),esc=escapeValue;
 const table=params.has('sheet')?r.tables[Number(params.get('sheet'))-1]:null;
 const programs=verifiedPolicies(r,seed,now).filter(p=>!params.has('sheet')||p.table===table?.title);
 const head='<details class="ref-policy" id="'+panelId+'"'+(params.has('program')||params.get('policy')==='1'?' open':'')+'><summary>Chính sách &amp; phụ thu</summary>';

 const marketLabel=market=>policyMarkets[market];
 const textSections=sections=>sections.map(([label,body])=>'<p><strong>'+esc(label)+'</strong> '+esc(body)+'</p>').join('');
 if(salesHold(r.gid)){
  const reference=programs.map(p=>'<section><h3>'+esc(p.label)+'</h3><p>'+esc(marketLabel(p.market))+' · '+esc(p.rooms.join(', '))+'</p>'+textSections(p.sections)+'</section>').join('');
  return head+'<p><strong>Chỉ tham khảo · Chương trình đã dừng</strong></p>'+reference+'</details>';
 }
 if(!programs.length&&reviewedNotes)return head+reviewedNotes+'</details>';
 if(!programs.length)return head+'<p>Chưa có chính sách đã xác minh. Cần Times xác nhận chính sách trẻ em, giường phụ và phụ thu cho bảng giá này.</p></details>';
 const ranges=p=>p.periods.map(([start,end])=>viDay(start)+' – '+viDay(end)).join(', ');
 const queryStay=['program','room','market','ci','co','units'].some(k=>params.has(k));
 const bookingLabel=p=>p.booking?'Đặt từ '+viDay(p.booking[0])+' đến '+viDay(p.booking[1]):p.bookBy?'Hạn nhận đặt: '+viDay(p.bookBy):'';
 const scopeCopy=(p,key,scope,hide)=>{
  const text=datedPolicyCopyText(r,p,scope);
  return '<div data-copy-block><p class="policy-draft" data-guest-policy="'+esc(key)+'"'+(hide?' hidden':'')+'>'+esc(text)+'</p><button type="button" data-guest-copy="'+esc(key)+'">Sao chép chính sách</button><span role="status" data-policy-status></span></div>';
 };
 const readMore=(p,group)=>{
  const dates=ranges(p),booking=bookingLabel(p);
  const same=p.booking?.length===2&&p.periods.length===1&&p.booking[0]===p.periods[0][0]&&p.booking[1]===p.periods[0][1];
  return '<details class="policy-scope"><summary>'+p.rooms.length+' hạng áp dụng · xem ngày và nguồn</summary><p>'+esc(p.rooms.join(', '))+'</p>'+(same?'<p>Đặt và lưu trú: '+esc(dates)+'</p>':(booking?'<p>'+esc(booking)+'</p>':'')+'<p>Đêm lưu trú đã đối chiếu: '+esc(dates)+'</p>')+'<small>'+esc([...new Set(group.map(item=>item.source))].join(' · '))+'</small></details>';
 };
 const available=groupVerifiedPolicies(programs).map(group=>{
  const p=group[0];
  const multiple=group.length>1;
  const names=group.map(item=>item.label).join(' · ');
  const display=multiple?{...p,label:'Áp dụng cho: '+names}:p;
  const scope='Hạng phòng: '+p.rooms.join(', ')+'\nĐêm lưu trú đã đối chiếu: '+ranges(p);
  const copy=p.incomplete?'<p class="policy-warning">'+esc(p.blockedReason)+'</p>':queryStay?'':scopeCopy(display,p.id,scope,true);
  return '<section class="policy-summary"><h3>'+esc(multiple?'Chính sách dùng chung':p.label)+'</h3>'+(multiple?'<p><strong>Áp dụng cho:</strong> '+esc(names)+'</p>':'')+'<p class="policy-market">'+esc(marketLabel(p.market))+'</p>'+textSections(r.gid===1741534198&&p.id==='dela-top-account'?p.sections.filter(([label])=>label!=='Ăn sáng'):p.sections)+copy+readMore(p,group)+'</section>';
 }).join('');
 const opt=(value,label,selected)=>'<option value="'+esc(value)+'"'+(value===selected?' selected':'')+'>'+esc(label)+'</option>';
 const list=(name,label,choices)=>'<label>'+label+'<select name="'+name+'" required><option value="">Chọn</option>'+choices.map(([v,l])=>opt(v,l,params.get(name))).join('')+'</select></label>';
 const roomNames=[...new Set(programs.flatMap(p=>p.rooms))];
 const fields=[list('program','Chương trình',programs.map(p=>[p.id,p.label])),list('room','Hạng phòng',roomNames.map(n=>[n,n])),list('market','Thị trường của khách',[...new Set(programs.map(p=>p.market))].map(v=>[v,marketLabel(v)])),'<label>Số phòng<input type="number" name="units" min="1" required value="'+esc(params.get('units')||'1')+'"></label>',...['ci','co'].map((key,i)=>'<label>'+['Ngày nhận','Ngày trả'][i]+'<input name="'+key+'" type="date" required value="'+esc(params.get(key))+'"></label>')].join('');
 const hidden=listFilters(params);
 hidden.set('gid',String(r.gid));
 if(table)hidden.set('sheet',params.get('sheet'));
 if(table&&/^[a-f0-9]{64}$/.test(r.sourceDigest))hidden.set('refv',r.sourceDigest);
 if(table&&params.has('column'))hidden.set('column',params.get('column'));
 const form='<form action="./catalog.html#chinh-sach" method="get">'+hiddenInputs(hidden)+fields+'<button>Kiểm tra chính sách áp dụng</button></form>';
 const chosen=programs.find(p=>p.id===params.get('program'));
 let draft='';
 if(chosen&&!chosen.incomplete&&validPolicyStay(chosen,params,now)){
  draft=scopeCopy(chosen,'stay-'+chosen.id,params.get('room')+' · '+params.get('units')+' phòng · '+viDay(params.get('ci'))+' – '+viDay(params.get('co')),false);
 }else if(params.has('program'))draft='<p role="status">Cần Times xác nhận chính sách cho hạng phòng, số phòng, thị trường và kỳ ở đã chọn.</p>';
 const script='<script nonce="'+esc(nonce)+'">('+verifyAndCopyPolicy.toString()+')()</script>';
 const filter=programs.some(p=>!p.incomplete)?'<details'+(queryStay?' open':'')+'><summary>Kiểm tra theo kỳ ở</summary>'+form+draft+'</details>':'';
 return head+available+reviewedNotes+filter+'</details>'+((available+draft).includes('data-guest-copy')?script:'');
}
function verifyAndCopyPolicy(){
 const panel=document.currentScript?.previousElementSibling;
 for(const button of panel?.querySelectorAll('[data-guest-copy]')??[]){
  const box=button.closest('[data-copy-block]'),body=box.querySelector('[data-guest-policy]'),status=box.querySelector('[data-policy-status]');
  const key=button.dataset.guestCopy;
  let changed=false;
  function invalidate(){changed=true;button.disabled=true;status.textContent='Kiểm tra lại kỳ ở đã thay đổi trước khi sao chép.';}
  const form=panel.querySelector('form');
  form?.addEventListener('input',invalidate);
  form?.addEventListener('change',invalidate);
  button.addEventListener('click',async()=>{
   button.disabled=true;
   try{
    const response=await fetch(location.href,{cache:'no-store',credentials:'same-origin'});
    if(!response.ok)throw Error();
    const doc=new DOMParser().parseFromString(await response.text(),'text/html');
    const next=Array.from(doc.getElementById(panel.id)?.querySelectorAll('[data-guest-policy]')??[]).find(p=>p.dataset.guestPolicy===key);
    if(changed)return;
    if(!next||next.textContent!==body.textContent){status.textContent='Chính sách đã thay đổi. Vui lòng tải lại trang để kiểm tra.';return;}
   }catch{if(!changed){status.textContent='Chưa kiểm tra được chính sách hiện tại. Vui lòng thử lại.';button.disabled=false;}return;}
   try{await navigator.clipboard.writeText(body.textContent);status.textContent='Đã sao chép chính sách.';}
   catch{
    if(changed)return;
    body.hidden=false;
    const range=document.createRange();range.selectNodeContents(body);
    const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);
    status.textContent='Đã chọn nội dung. Chạm và giữ rồi chọn Sao chép.';
   }
   button.disabled=changed;
  });
 }
}
