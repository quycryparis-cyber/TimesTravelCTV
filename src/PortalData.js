import {sha256Hex} from './FirestoreCatalog.js';
import {createCacheStore,CACHE_SCHEMA_VERSION} from './CacheStore.js';
import {healHotelProgramsV68} from './PricingEngine.js';
import {
 normalizeTicketsCatalogV68,
 pickTicketCardFromPrice,
 stripDateTokensBeforePriceParse,
 isDateMasqueradingAsPrice,
 canonicalParkGroupKey,
 countTicketsByDestination
} from './utils/TicketCatalogNormalizer.js';
export {
 normalizeTicketsCatalogV68,
 pickTicketCardFromPrice,
 stripDateTokensBeforePriceParse,
 isDateMasqueradingAsPrice,
 canonicalParkGroupKey,
 countTicketsByDestination
};
export function normalizeTicketsCatalog(rawTickets=[]){
 return normalizeTicketsCatalogV68(rawTickets);
}
export function healHotelDetailV68(product){
 return healHotelProgramsV68(product);
}
/* Prompt 4 data boundary. The unauthenticated static shell never contains account data. */
export const normalize=s=>String(s??'').normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export const AREAS=['Miền Bắc','Miền Trung','Miền Nam','Chưa phân vùng'];
const cmp=new Intl.Collator('vi',{numeric:true,sensitivity:'base'}).compare;
export const specialKind=k=>['voucher','commit','top_account'].includes(k);
export const publicId=s=>typeof s==='string'&&/^[a-z0-9_-]{1,80}$/i.test(s);
const endpointValid=s=>typeof s==='string'&&/^https:\/\/script\.google\.com\/macros\/s\/[a-z0-9_-]{32,}\/exec$/i.test(s);
const privatePattern=/(?:\bnett?\b|giá\s*(?:vốn|nhập)|chứng từ|nội bộ|hoa hồng|số tài khoản|https?:|www\.|\S+@\S+)/iu;
export const publicText=s=>typeof s==='string'&&!privatePattern.test(s)?s:'';
const PROVINCE_ALIASES={pq:'phu quoc',dn:'da nang',dng:'da nang',hl:'ha long',qni:'quang ninh',hn:'ha noi',hp:'hai phong',cb:'cat ba',nb:'ninh binh',sp:'sa pa',pt:'phan thiet|phu tho',vp:'vinh phuc',hb:'hoa binh',mc:'moc chau|mai chau',yb:'yen bai',tq:'tuyen quang',th:'thanh hoa',qb:'quang binh',hue:'hue',ha:'hoi an',qnh:'quy nhon',py:'phu yen',nt:'nha trang',dl:'da lat',ld:'lam dong',cd:'con dao',vt:'vung tau|ho tram',ks:'vung tau|ho tram',sg:'ho chi minh',hcm:'ho chi minh'};
const expandPhrases=q=>{const k=normalize(q);return PROVINCE_ALIASES[k]?PROVINCE_ALIASES[k].split('|'):[k];};
export function parseHotelStars(hotel) {
 const raw = hotel?.stars ?? hotel?.starRating ?? hotel?.star;
 if (typeof raw === 'number' && Number.isFinite(raw)) {
  const r = Math.round(raw);
  return r >= 1 && r <= 5 ? r : 0;
 }
 const m = String(raw ?? '').match(/\b([1-5])\b/);
 if (m) return Number(m[1]);
 const nameM = String(hotel?.hotelName || hotel?.fullHotelName || '').match(/\b([1-5])\s*(?:\*|(?:sao|star)\b)/i);
 return nameM ? Number(nameM[1]) : 0;
}

export function compareCommitVoucherHotels(a, b) {
 const rank = area => AREAS.includes(area) ? AREAS.indexOf(area) : 3;
 const areaDiff = rank(a?.area) - rank(b?.area);
 if (areaDiff !== 0) return areaDiff;
 const provA = String(a?.province || '').trim();
 const provB = String(b?.province || '').trim();
 if (Boolean(provA) !== Boolean(provB)) return provA ? -1 : 1;
 const provDiff = cmp(provA, provB);
 if (provDiff !== 0) return provDiff;
 const starA = parseHotelStars(a);
 const starB = parseHotelStars(b);
 // Hạng sao cao -> thấp; chưa có sao (0) xếp cuối cùng
 if (starA !== starB) return starB - starA;
 return cmp(a?.hotelName ?? '', b?.hotelName ?? '');
}

export function catalogView(items, {q='',area='',region='',stars='',kind='',special=false}={}){
 const rank=a=>AREAS.includes(a)?AREAS.indexOf(a):3;
 const key=normalize(q), phrases=expandPhrases(q);
 const filtered=items.filter(x=>publicId(x.id)&&['PUBLISHED','PAUSED_ERROR'].includes(x.status)&&
  (!area||x.area===area)&&(!region||x.province===region)&&(!stars||String(x.stars)===String(stars))&&
  (!special||(Array.isArray(x.specialTypes)&&x.specialTypes.some(k=>specialKind(k)&&(!kind||k===kind))))&&
  (!key||(()=>{const hay=normalize([x.hotelName,x.fullHotelName,x.province,x.address].filter(Boolean).join(' '));return hay.includes(key)||phrases.some(p=>p&&hay.includes(p));})()));
 if(special)return filtered.sort(compareCommitVoucherHotels);
 return filtered.sort((a,b)=>rank(a.area)-rank(b.area)||cmp(a.province??'',b.province??'')||(a.strategicRank??999)-(b.strategicRank??999)||cmp(a.hotelName,b.hotelName));
}
export function suggestCatalog(items, query='', {maxProvinces=50, maxHotels=40}={}){
 const key=normalize(query), phrases=expandPhrases(query);
 const valid=Array.isArray(items)?items.filter(x=>publicId(x?.id)&&['PUBLISHED','PAUSED_ERROR'].includes(x.status)):[];
 const scoreText=(raw)=>{
  if(!key)return 10;
  const n=normalize(raw);
  if(!n)return 0;
  if(n.startsWith(key)||phrases.some(p=>p!==key&&n.startsWith(p)))return 300;
  if((' '+n).includes(' '+key)||phrases.some(p=>p!==key&&(' '+n).includes(' '+p)))return 200;
  if(n.includes(key)||phrases.some(p=>p!==key&&n.includes(p)))return 100;
  return 0;
 };
 const provCounts=new Map();
 for(const h of valid){
  const p=h.province;
  if(!p)continue;
  const s=scoreText(p);
  if(s>0){
   const cur=provCounts.get(p)||{name:p,count:0,score:s};
   cur.count++;cur.score=Math.max(cur.score,s);
   provCounts.set(p,cur);
  }
 }
 const provinces=[...provCounts.values()]
  .sort((a,b)=>b.score-a.score||b.count-a.count||cmp(a.name,b.name))
  .slice(0,maxProvinces);
 const hotels=valid.map(h=>{
  const sName=Math.max(scoreText(h.hotelName),scoreText(h.fullHotelName));
  const sProv=scoreText(h.province);
  const sAddr=scoreText(h.address);
  const score=Math.max(sName*2,sProv,sAddr);
  return {h,score};
 }).filter(x=>x.score>0)
  .sort((a,b)=>b.score-a.score||(a.h.strategicRank??999)-(b.h.strategicRank??999)||cmp(a.h.hotelName,b.h.hotelName))
  .slice(0,maxHotels)
  .map(x=>x.h);
 return {provinces,hotels};
}
export function validConfig(raw){
 if(!raw||typeof raw!=='object'||typeof raw.WEB_APP_URL!=='string'||typeof raw.ACCESS_GATE_ENABLED!=='boolean')throw Error('CONFIG_INVALID');
 const url=raw.WEB_APP_URL.trim();
 if(url&&!endpointValid(url))throw Error('CONFIG_INVALID');
 if(url&&!raw.ACCESS_GATE_ENABLED)throw Error('CONFIG_GATE_REQUIRED');
 const turnstileSiteKey=typeof raw.TURNSTILE_SITE_KEY==='string'?raw.TURNSTILE_SITE_KEY.trim():'';
 return {url,gate:Boolean(url),mode:url?'live':'demo',turnstileSiteKey};
}
export class PortalSource {
 constructor({endpoint,fetcher=(...args)=>globalThis.fetch(...args),storage,cacheStorage,idbCache=null,firestore=null,signalMs=25000}){
  if(!endpointValid(endpoint))throw Error('CONFIG_INVALID');
  this.url=endpoint;this.fetcher=fetcher;this.storage=storage;this.signalMs=signalMs;this.key='tt-ctv-session-v4:'+endpoint;
  this.cacheKey='tt-ctv-cache-v5:'+endpoint;
  this.detailPrefix='tt-ctv-d5:';
  this.firestore=firestore;
  this.vaultKey=null;
  this.indexHash=null;
  this.mediaCache=new Map();
  this.idbCache=idbCache||createCacheStore();
  this.cacheStorage=cacheStorage!==undefined?cacheStorage:(()=>{try{return globalThis.localStorage||null;}catch{return null;}})();
  this.code=null;try{this.code=storage?.getItem(this.key)||null;}catch{}
  this.reset();
 }
 reset(){this.rev=null;this.indexHash=null;this.items=null;this.cache=new Map();this.mediaCache=new Map();this.epoch=(this.epoch||0)+1;}
 setVaultKey(v){this.vaultKey=v||null;}
 async _resolveVaultKey(){
  if(this.vaultKey)return this.vaultKey;
  if(this.code&&this.firestore&&globalThis.crypto?.subtle){
   this.vaultKey=await sha256Hex(this.code);
   return this.vaultKey;
  }
  return null;
 }
 _normalizeCatalogItems(rawItems){
  return rawItems.flatMap(x=>{
   const id=x?.publicId??x?.id,hotelName=publicText(x?.hotelName);
   if(!publicId(id)||!hotelName||!['PUBLISHED','PAUSED_ERROR'].includes(x.status))return [];
   const albumCount=Number.isInteger(x.ac)?x.ac:(Number.isInteger(x.albumCount)?x.albumCount:0);
   const updatedAt=x.updatedAt||(Number.isFinite(x.u)&&x.u>0?new Date(x.u*1000).toISOString():null);
   const fullHotelName=publicText(x?.fullHotelName)||hotelName;
   const pw=Array.isArray(x.pw)?x.pw.filter(w=>w&&Number.isSafeInteger(w.p)&&w.p>0).map(w=>({p:w.p,f:typeof w.f==='string'?w.f:'',t:typeof w.t==='string'?w.t:'',...(typeof w.k==='string'&&w.k?{k:w.k}:{})})) :[];
   return [{id,gid:x.gid?String(x.gid):'',hotelName,fullHotelName,area:AREAS.includes(x.area)?x.area:AREAS[3],province:publicText(x.province),address:publicText(x.address),
     stars:Number.isInteger(x.stars)&&x.stars>=1&&x.stars<=6?x.stars:null,strategicRank:Number.isInteger(x.strategicRank)?x.strategicRank:null,
     status:x.status,pricingStatus:x.pricingStatus||'READY',minPrice:Number.isSafeInteger(x.minPrice)?x.minPrice:null,pw,
     stayPeriod:publicText(x.stayPeriod)||null,
     thumbnail:typeof x.thumbnail==='string'?x.thumbnail:null,albumCount,ac:albumCount,hasAlbum:x.hasAlbum===true||albumCount>0,
     h:typeof x.h==='string'?x.h:'',mh:typeof x.mh==='string'?x.mh:'',ms:typeof x.ms==='string'?x.ms:'',u:Number(x.u||0),
     updatedAt,specialTypes:(Array.isArray(x.specialTypes)?x.specialTypes:[]).filter(specialKind),
     programBadges:Array.isArray(x.programBadges)?x.programBadges:[],hasVerifiedInventory:x.hasVerifiedInventory===true}];
  });
 }
 clearPersistentCache(){
  try{
   this.cacheStorage?.removeItem(this.cacheKey);
   if(this.cacheStorage&&typeof this.cacheStorage.length==='number'){
    const drop=[];
    for(let i=0;i<this.cacheStorage.length;i++){
     const k=this.cacheStorage.key(i);
     if(k&&k.startsWith(this.detailPrefix))drop.push(k);
    }
    for(const k of drop)this.cacheStorage.removeItem(k);
   }
  }catch{}
 }
 hydrateFromCache(){
  if((!this.code&&!this.vaultKey)||!this.cacheStorage)return false;
  try{
   const raw=this.cacheStorage.getItem(this.cacheKey);
   if(!raw)return false;
   const parsed=JSON.parse(raw);
   if(!parsed||typeof parsed.rev!=='string'||!Array.isArray(parsed.items)||!parsed.items.length)return false;
   // v6.8.15: Auto-evict legacy localStorage JSON missing current CACHE_SCHEMA_VERSION so fast-login never sticks on stale schema
   if(!Number.isFinite(Number(parsed.schemaVersion))||Number(parsed.schemaVersion)<CACHE_SCHEMA_VERSION){
    this.clearPersistentCache();
    return false;
   }
   this.rev=parsed.rev;
   this.indexHash=typeof parsed.indexHash==='string'&&parsed.indexHash?parsed.indexHash:null;
   this.items=parsed.items;
   if(!this.vaultKey&&typeof parsed.vaultKey==='string'&&/^[a-f0-9]{64}$/i.test(parsed.vaultKey))this.vaultKey=parsed.vaultKey;
   this.hydratedAt=parsed.savedAt||null;
   return true;
  }catch{return false;}
 }
 _saveCatalogCache(){
  if(!this.cacheStorage||!this.rev||!Array.isArray(this.items))return;
  try{this.cacheStorage.setItem(this.cacheKey,JSON.stringify({schemaVersion:CACHE_SCHEMA_VERSION,rev:this.rev,indexHash:this.indexHash||null,vaultKey:this.vaultKey||null,items:this.items,savedAt:Date.now()}));}catch{}
 }
 _readDetailCache(id){
  if(!this.cacheStorage||!this.rev)return null;
  try{
   const k=this.detailPrefix+this.rev+':'+id;
   const raw=this.cacheStorage.getItem(k);
   if(!raw)return null;
   const p=JSON.parse(raw);
   if(!p||p.id!==id||!Array.isArray(p.programs))return null;
   if(!Number.isFinite(Number(p._cacheSchemaVer))||Number(p._cacheSchemaVer)<CACHE_SCHEMA_VERSION){
    this.cacheStorage.removeItem(k);
    return null;
   }
   return p;
  }catch{return null;}
 }
 _writeDetailCache(id,product){
  if(!this.cacheStorage||!this.rev||!product)return;
  try{this.cacheStorage.setItem(this.detailPrefix+this.rev+':'+id,JSON.stringify({...product,_cacheSchemaVer:CACHE_SCHEMA_VERSION}));}catch{}
 }
 _purgeOldDetailCaches(keepRev){
  if(!this.cacheStorage||typeof this.cacheStorage.length!=='number')return;
  try{
   const drop=[];
   for(let i=0;i<this.cacheStorage.length;i++){
    const k=this.cacheStorage.key(i);
    if(k&&k.startsWith(this.detailPrefix)&&!k.startsWith(this.detailPrefix+keepRev+':'))drop.push(k);
   }
   for(const k of drop)this.cacheStorage.removeItem(k);
  }catch{}
 }
 setCode(code){
  this.reset();this.vaultKey=null;this.code=code?.trim()||null;
  if(!this.code)this.clearPersistentCache();
  try{if(this.code)this.storage?.setItem(this.key,this.code);else this.storage?.removeItem(this.key);}catch{}
 }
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
  if(this.firestore){
   const vk=await this._resolveVaultKey();
   if(vk){
    try{
     const idbIdx=await this.idbCache.get('meta','index:'+vk);
     let stamp=null;
     if((idbIdx||this.items)&&typeof this.firestore.fetchMetaStamp==='function'){
      try{stamp=await this.firestore.fetchMetaStamp(vk);}catch(_){}
     }
     if(idbIdx&&idbIdx.hash&&Array.isArray(idbIdx.payload)&&idbIdx.payload.length&&stamp&&stamp.indexHash&&idbIdx.hash===stamp.indexHash){
      this.rev=idbIdx.rev||stamp.indexHash;
      this.indexHash=stamp.indexHash;
      this.items=this._normalizeCatalogItems(idbIdx.payload);
      this.fastMode=true;
      return this.items;
     }
     const fsRes=await this.firestore.fetchIndex(vk,stamp?.indexHash?{rev:stamp.indexHash}:{});
     if(fsRes&&Array.isArray(fsRes.items)){
      const prevById=new Map((this.items||[]).map(it=>[it.id,it]));
      const nextItems=this._normalizeCatalogItems(fsRes.items);
      for(const it of nextItems){
       const prev=prevById.get(it.id);
       const hotelChanged=Boolean(prev&&(
        (it.h&&prev.h&&it.h!==prev.h)
        ||(it.h&&!prev.h)
        ||(it.updatedAt&&prev.updatedAt&&it.updatedAt!==prev.updatedAt)
        ||(it.pricingStatus!==prev.pricingStatus)
       ));
       if(hotelChanged){
        this.cache.delete(it.id);
        this.idbCache.del('hotels',it.id).catch(()=>{});
       }
       if(prev&&it.mh&&prev.mh&&it.mh!==prev.mh)this.mediaCache.delete(it.id);
      }
      this.rev=fsRes.revision;
      this.indexHash=fsRes.indexHash||fsRes.revision;
      this.items=nextItems;
      this._saveCatalogCache();
      this.idbCache.put('meta',{key:'index:'+vk,hash:this.indexHash,rev:this.rev,schemaVersion:CACHE_SCHEMA_VERSION,payload:fsRes.items}).catch(()=>{});
      this.fastMode=true;
      return this.items;
     }
    }catch(e){
     if(!this.code)throw e;
    }
   }
  }
  this.fastMode=false;
  const d=await this.rpc('catalog',this.items&&this.rev?{rev:this.rev}:{});
  if(d.unchanged===true&&this.items&&d.revision===this.rev)return this.items;
  if(typeof d.revision!=='string'||!Array.isArray(d.items))throw Error('CATALOG_INVALID');
  if(this.rev!==d.revision){this.cache.clear();this._purgeOldDetailCaches(d.revision);}
  this.rev=d.revision;
  this.items=this._normalizeCatalogItems(d.items);
  this._saveCatalogCache();
  return this.items;
 }
 async media(id,{fresh=false}={}){
  const base=this.items?.find(h=>h.id===id);
  if(!base||!this.firestore||typeof this.firestore.fetchMedia!=='function')return null;
  const wantMh=base.mh||'';
  if(!fresh&&this.mediaCache.has(id)){
   const c=this.mediaCache.get(id);
   if(!wantMh||c?.mediaHash===wantMh)return c;
  }
  if(!fresh){
   const saved=await this.idbCache.get('media',id);
   if(saved&&saved.payload&&(!wantMh||saved.mh===wantMh)){
    this.mediaCache.set(id,saved.payload);
    return saved.payload;
   }
  }
  const remote=await this.firestore.fetchMedia(id);
  if(remote){
   this.mediaCache.set(id,remote);
   this.idbCache.put('media',{id,mh:remote.mediaHash||wantMh,schemaVersion:CACHE_SCHEMA_VERSION,payload:remote}).catch(()=>{});
  }
  return remote;
 }
 normalizeTickets(rawTickets){
  return normalizeTicketsCatalogV68(rawTickets);
 }
 async detail(id,{fresh=false}={}){
  const base=this.items?.find(h=>h.id===id);
  if(!base)throw Object.assign(Error('NOT_FOUND'),{status:404});
  const wantH=base.h||'';
  const allowRevFallback=!this.firestore&&Boolean(this.rev);
  if(!fresh&&this.cache.has(id)){
   const mem=healHotelProgramsV68(this.cache.get(id));
   const memH=mem?.h||String(mem?.contentHash||'').slice(0,8);
   if((wantH&&memH&&memH===wantH)||allowRevFallback){
    if(mem!==this.cache.get(id))this.cache.set(id,mem);
    return mem;
   }
  }
  if(!fresh){
   const idbRec=await this.idbCache.get('hotels',id);
   if(idbRec&&idbRec.payload&&Array.isArray(idbRec.payload.programs)){
    const hashMatch=Boolean((wantH&&idbRec.h&&idbRec.h===wantH)||(allowRevFallback&&idbRec.rev===this.rev));
    if(hashMatch){
     const healed=healHotelProgramsV68(idbRec.payload);
     this.cache.set(id,healed);
     return healed;
    }
   }
   const saved=this._readDetailCache(id);
   if(saved&&((wantH&&saved.h&&saved.h===wantH)||allowRevFallback)){
    const healed=healHotelProgramsV68(saved);
    this.cache.set(id,healed);
    return healed;
   }
  }
   if(this.firestore){
   const vk=this.vaultKey||await this._resolveVaultKey();
   if(vk){
    try{
     const wantMh=base.mh||'';
     const edgeFull=typeof this.firestore.fetchHotelFullEdge==='function'
      ? await this.firestore.fetchHotelFullEdge(id,{h:wantH,mh:wantMh,fresh:fresh||!wantH})
      : null;
     if(edgeFull&&edgeFull.product&&Array.isArray(edgeFull.product.programs)){
      const prodH=wantH||String(edgeFull.product.contentHash||'').slice(0,8);
      const product=healHotelProgramsV68({
       ...base,
       ...edgeFull.product,
       h:prodH,
       pricingStatus:edgeFull.product.pricingStatus||base.pricingStatus||'READY',
       minPrice:edgeFull.product.minPrice??base.minPrice??null,
       address:publicText(edgeFull.product.address)||base.address,
       updatedAt:edgeFull.product.updatedAt||base.updatedAt
      });
      this.cache.set(id,product);
      this.idbCache.put('hotels',{id,h:prodH,rev:this.rev||'',schemaVersion:CACHE_SCHEMA_VERSION,payload:product}).catch(()=>{});
      if(edgeFull.media){
       this.mediaCache.set(id,edgeFull.media);
       this.idbCache.put('media',{id,mh:edgeFull.media.mediaHash||wantMh,schemaVersion:CACHE_SCHEMA_VERSION,payload:edgeFull.media}).catch(()=>{});
      }
      return product;
     }
     const fsDet=await this.firestore.fetchHotel(vk,id,{h:wantH});
     if(fsDet&&fsDet.product&&Array.isArray(fsDet.product.programs)){
      const prodH=wantH||String(fsDet.product.contentHash||'').slice(0,8);
      const product=healHotelProgramsV68({
       ...base,
       ...fsDet.product,
       h:prodH,
       pricingStatus:fsDet.product.pricingStatus||base.pricingStatus||'READY',
       minPrice:fsDet.product.minPrice??base.minPrice??null,
       address:publicText(fsDet.product.address)||base.address,
       updatedAt:fsDet.product.updatedAt||base.updatedAt
      });
      this.cache.set(id,product);
      this.idbCache.put('hotels',{id,h:prodH,rev:this.rev||'',schemaVersion:CACHE_SCHEMA_VERSION,payload:product}).catch(()=>{});
      return product;
     }
    }catch(_){if(!this.code)throw Object.assign(Error('NOT_FOUND'),{status:404});}
   }
  }
  const d=await this.rpc('detail',{publicId:id});
  if(d.revision!==this.rev)throw Error('REV_CHANGED');
  if(d.product?.id!==id||!Array.isArray(d.product.programs))throw Error('DETAIL_INVALID');
  const product=healHotelProgramsV68({...d.product,...base,address:publicText(d.product.address)||base.address,updatedAt:d.product.updatedAt||base.updatedAt});
  this.cache.set(id,product);
  this.idbCache.put('hotels',{id,h:wantH,rev:this.rev||'',schemaVersion:CACHE_SCHEMA_VERSION,payload:product}).catch(()=>{});
  this._writeDetailCache(id,product);
  return product;
 }
 async batchDetail(ids){
  const listIds=[...new Set((ids||[]).filter(id=>this.items?.some(h=>h.id===id)))];
  const out=new Map(), needIdb=[];
  const allowRevFallback=!this.firestore&&Boolean(this.rev);
  for(const id of listIds){
   const base=this.items.find(h=>h.id===id);
   const wantH=base?.h||'';
   if(this.cache.has(id)){
    const mem=this.cache.get(id);
    const memH=mem?.h||String(mem?.contentHash||'').slice(0,8);
    if((wantH&&memH&&memH===wantH)||allowRevFallback){out.set(id,mem);continue;}
   }
   needIdb.push(id);
  }
  const missing=[];
  if(needIdb.length){
   const idbMap=await this.idbCache.getMany('hotels',needIdb);
   for(const id of needIdb){
    const base=this.items.find(h=>h.id===id);
    const wantH=base?.h||'';
    const rec=idbMap.get(id);
    if(rec&&rec.payload&&Array.isArray(rec.payload.programs)&&((wantH&&rec.h&&rec.h===wantH)||(allowRevFallback&&rec.rev===this.rev))){
     this.cache.set(id,rec.payload);
     out.set(id,rec.payload);
     continue;
    }
    const saved=this._readDetailCache(id);
    if(saved&&((wantH&&saved.h&&saved.h===wantH)||allowRevFallback)){this.cache.set(id,saved);out.set(id,saved);continue;}
    missing.push(id);
   }
  }
  if(!missing.length)return out;
  if(this.firestore&&this.vaultKey){
   const fetched=await Promise.all(missing.map(async id=>{
    try{return [id,await this.detail(id)];}catch{return [id,null];}
   }));
   for(const [id,p] of fetched)if(p)out.set(id,p);
   return out;
  }
  try{
   for(let i=0;i<missing.length;i+=15){
    const slice=missing.slice(i,i+15);
    const d=await this.rpc('batchDetail',{publicIds:slice});
    if(d.revision&&this.rev&&d.revision!==this.rev)throw Error('REV_CHANGED');
    if(!Array.isArray(d.products))throw Error('BATCH_UNSUPPORTED');
    for(const p of d.products){
     const base=this.items?.find(h=>h.id===p?.id);
     if(!base||!Array.isArray(p.programs))continue;
     const product=healHotelProgramsV68({...base,...p,pricingStatus:p.pricingStatus||base.pricingStatus||'READY',minPrice:p.minPrice??base.minPrice??null,address:publicText(p.address)||base.address,updatedAt:p.updatedAt||base.updatedAt});
     this.cache.set(product.id,product);
     this._writeDetailCache(product.id,product);
     out.set(product.id,product);
    }
   }
   return out;
  }catch(err){
   if(err?.status===401||err?.message==='REV_CHANGED')throw err;
   for(let i=0;i<missing.length;i+=4){
    const settled=await Promise.all(missing.slice(i,i+4).map(async id=>{
     try{return [id,await this.detail(id)];}catch(e){if(e?.status===401)throw e;return [id,null];}
    }));
    for(const [id,p] of settled)if(p)out.set(id,p);
   }
   return out;
  }
 }
 async changed(){
  if(this.firestore&&this.vaultKey){
   try{
    if(typeof this.firestore.fetchMetaStamp==='function'){
     const stamp=await this.firestore.fetchMetaStamp(this.vaultKey,{force:true});
     if(stamp&&stamp.indexHash){
      if(!this.indexHash||stamp.indexHash!==this.indexHash)return true;
      return false;
     }
    }
    const fsRes=await this.firestore.fetchIndex(this.vaultKey,{fresh:true});
    if(fsRes)return fsRes.revision!==this.rev||(Boolean(fsRes.indexHash)&&fsRes.indexHash!==this.indexHash);
   }catch(_){if(!this.code)return false;}
  }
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
