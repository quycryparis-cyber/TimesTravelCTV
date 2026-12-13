/* Prompt 4 data boundary. The unauthenticated static shell never contains account data. */
export const normalize=s=>String(s??'').normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export const AREAS=['Miền Bắc','Miền Trung','Miền Nam','Chưa phân vùng'];
const cmp=new Intl.Collator('vi',{numeric:true,sensitivity:'base'}).compare;
export const specialKind=k=>['voucher','commit','top_account'].includes(k);
export const publicId=s=>typeof s==='string'&&/^[a-z0-9_-]{1,80}$/i.test(s);
const endpointValid=s=>typeof s==='string'&&/^https:\/\/script\.google\.com\/macros\/s\/[a-z0-9_-]{32,}\/exec$/i.test(s);
const privatePattern=/(?:\bnett?\b|giá\s*(?:vốn|nhập)|chứng từ|nội bộ|hoa hồng|số tài khoản|https?:|www\.|\S+@\S+)/iu;
export const publicText=s=>typeof s==='string'&&!privatePattern.test(s)?s:'';
export function catalogView(items, {q='',area='',region='',stars='',kind='',special=false}={}){
 const rank=a=>AREAS.includes(a)?AREAS.indexOf(a):3;
 const key=normalize(q);
 return items.filter(x=>publicId(x.id)&&['PUBLISHED','PAUSED_ERROR'].includes(x.status)&&
  (!area||x.area===area)&&(!region||x.province===region)&&(!stars||String(x.stars)===String(stars))&&
  (!special||(Array.isArray(x.specialTypes)&&x.specialTypes.some(k=>specialKind(k)&&(!kind||k===kind))))&&
  (!key||normalize([x.hotelName,x.province,x.address].filter(Boolean).join(' ')).includes(key)))
  .sort((a,b)=>rank(a.area)-rank(b.area)||cmp(a.province??'',b.province??'')||(a.strategicRank??999)-(b.strategicRank??999)||cmp(a.hotelName,b.hotelName));
}
export function validConfig(raw){
 if(!raw||typeof raw!=='object'||typeof raw.WEB_APP_URL!=='string'||typeof raw.ACCESS_GATE_ENABLED!=='boolean')throw Error('CONFIG_INVALID');
 const url=raw.WEB_APP_URL.trim();
 if(url&&!endpointValid(url))throw Error('CONFIG_INVALID');
 if(url&&!raw.ACCESS_GATE_ENABLED)throw Error('CONFIG_GATE_REQUIRED');
 return {url,gate:Boolean(url),mode:url?'live':'demo'};
}
export class PortalSource {
 constructor({endpoint,fetcher=(...args)=>globalThis.fetch(...args),storage,signalMs=25000}){
  if(!endpointValid(endpoint))throw Error('CONFIG_INVALID');
  this.url=endpoint;this.fetcher=fetcher;this.storage=storage;this.signalMs=signalMs;this.key='tt-ctv-session-v4:'+endpoint;
  this.code=null;try{this.code=storage?.getItem(this.key)||null;}catch{}
  this.reset();
 }
 reset(){this.rev=null;this.items=null;this.cache=new Map();this.epoch=(this.epoch||0)+1;}
 setCode(code){this.reset();this.code=code?.trim()||null;try{if(this.code)this.storage?.setItem(this.key,this.code);else this.storage?.removeItem(this.key);}catch{}}
 async rpc(action,body={}){
  if(!this.code)throw Object.assign(Error('AUTH_REQUIRED'),{status:401});
  const epoch=this.epoch;
  const res=await this.fetcher(this.url,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},mode:'cors',credentials:'omit',cache:'no-store',
   body:JSON.stringify({...body,action,accessCode:this.code}),signal:AbortSignal.timeout(this.signalMs)});
  if(epoch!==this.epoch)throw Error('SESSION_CHANGED');
  let data;try{data=await res.json();}catch{throw Error('RESPONSE_INVALID');}
  if(epoch!==this.epoch)throw Error('SESSION_CHANGED');
  if(!res.ok||data?.ok!==true){const status=data?.status??res.status;throw Object.assign(Error(status===401?'AUTH_REQUIRED':'SOURCE_ERROR'),{status});}
  return data;
 }
 async catalog(){
  const d=await this.rpc('catalog',this.items&&this.rev?{rev:this.rev}:{});
  if(d.unchanged===true&&this.items&&d.revision===this.rev)return this.items;
  if(typeof d.revision!=='string'||!Array.isArray(d.items))throw Error('CATALOG_INVALID');
  if(this.rev!==d.revision)this.cache.clear();
  this.rev=d.revision;
  this.items=d.items.flatMap(x=>{
   const id=x?.publicId??x?.id,hotelName=publicText(x?.hotelName);
   if(!publicId(id)||!hotelName||!['PUBLISHED','PAUSED_ERROR'].includes(x.status))return [];
   return [{id,hotelName,area:AREAS.includes(x.area)?x.area:AREAS[3],province:publicText(x.province),address:publicText(x.address),
     stars:Number.isInteger(x.stars)&&x.stars>=1&&x.stars<=6?x.stars:null,strategicRank:Number.isInteger(x.strategicRank)?x.strategicRank:null,
     status:x.status,updatedAt:x.updatedAt||null,specialTypes:(Array.isArray(x.specialTypes)?x.specialTypes:[]).filter(specialKind),hasVerifiedInventory:x.hasVerifiedInventory===true}];
  });
  return this.items;
 }
 async detail(id,{fresh=false}={}){
  const base=this.items?.find(h=>h.id===id);
  if(!base)throw Object.assign(Error('NOT_FOUND'),{status:404});
  if(this.cache.has(id)&&!fresh)return this.cache.get(id);
  const d=await this.rpc('detail',{publicId:id});
  if(d.revision!==this.rev)throw Error('REV_CHANGED');
  if(d.product?.id!==id||!Array.isArray(d.product.programs))throw Error('DETAIL_INVALID');
  const product={...d.product,...base,address:publicText(d.product.address)||base.address,updatedAt:d.product.updatedAt||base.updatedAt};
  this.cache.set(id,product);
  return product;
 }
 async changed(){
  const d=await this.rpc('ping');if(typeof d.activeCatalogRevision!=='string')throw Error('PING_INVALID');
  return d.activeCatalogRevision!==this.rev;
 }
 async inventory(id,request){
  if(!this.items?.some(h=>h.id===id&&h.hasVerifiedInventory))return {hasSource:false};
  const x=await this.rpc('inventory',{publicId:id,from:request.from,to:request.to,rooms:request.rooms,room:request.room});
  if(x.revision!==this.rev)throw Error('REV_CHANGED');
  return x.inventory?.hasSource===true?x.inventory:{hasSource:false};
 }
}
export function inventoryState(payload,nights,rooms) {
 if(payload?.hasSource!==true)return {status:'hidden',nights:[]};
 if(!Array.isArray(nights)||!nights.length||!Number.isInteger(rooms)||rooms<1)return {status:'unknown',nights:[]};
 const r=nights.map(date=>{
  const hits=Array.isArray(payload.nights)?payload.nights.filter(x=>x?.date===date):[];
  const v=hits[0];const status=hits.length!==1?'unknown':v.stopSell===true?'stop':v.stopSell!==false||!Number.isInteger(v.available)||v.available<0?'unknown':v.available<rooms?'short':'available';
  return {date,status};
 });
 return {status:['stop','short','unknown'].find(flag=>r.some(x=>x.status===flag))||'available',nights:r};
}
export const CLOSING='Giá báo thời điểm hiện tại, check lại trước khi chuyển khoản ạ.';
export const formatPrice=n=>Number.isSafeInteger(n)?new Intl.NumberFormat('vi-VN').format(n)+' ₫':'—';
export const viDate=x=>/^\d{4}-\d\d-\d\d$/.test(x||'')?x.split('-').reverse().join('/'):x;
export function draftRequest(h,job,room,issues=[]){
 return ['Nhờ Sales Times kiểm tra phòng:',h.hotelName,`Nhận ${viDate(job.from)} · trả ${viDate(job.to)}`,`Hạng: ${room||'nhờ Sales tư vấn'} · ${job.rooms} phòng/căn`,
  `${job.adults} người lớn · ${job.ages?.length||0} trẻ em${job.ages?.length?' ('+job.ages.join(', ')+' tuổi)':''}`,...issues.map(i=>'Cần kiểm: '+i),'Yêu cầu kiểm tra, chưa giữ phòng.'].join('\n');
}
