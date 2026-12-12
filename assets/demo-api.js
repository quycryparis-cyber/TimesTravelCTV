/** Website preview only. Prices, names and inventory dates below are synthetic. */
const iso=d=>d.toISOString().slice(0,10);
const vn=x=>x.split('-').reverse().join('/');
const base=new Date();
const year=Math.max(2027,base.getUTCFullYear());
const from=year+'-01-01',until=year+'-12-31';
const asOf=()=>new Date().toISOString();
const title=['Promotion · khách nội địa','Hợp đồng · khách nội địa','Voucher · khách nội địa','Commit · khách nội địa','Top Account · khách nội địa'];
const groups=[
 [700000001,'Prince Đà Nẵng (mẫu)','ĐÀ NẴNG','Miền Trung',5,1234000,[0,1,3]],
 [700000002,'Khách sạn Mẫu Phú Quốc','PHÚ QUỐC','Miền Nam',5,1684000,[0,1,4]],
 [700000003,'Khách sạn Mẫu Sa Pa','SA PA','Miền Bắc',4,1444000,[1,2]],
];
function table(kind,price){
 return {title:title[kind],columns:['Hạng phòng','Số khách',vn(from)+' - '+vn(until)],
 rows:[['Superior (mẫu)','2 người lớn',price+kind*200000],['Deluxe (mẫu)','2 người lớn',price+kind*200000+300000],['Suite (mẫu)','2 người lớn',price+kind*200000+850000]]};
}
export function demoRecords(){
 return groups.map(([gid,name,region,area,stars,price,types],i)=>({
  gid,name,region,area,stars,directoryOrder:i,booking:'Đến khi có thông báo mới',stay:vn(from)+' - '+vn(until),market:'Khách nội địa',
  updated:'Dữ liệu minh họa',readAt:asOf(),sourceDigest:gid.toString(16).padStart(64,'0'),
  tables:types.map(k=>table(k,price)),offers:[],supplementNotes:[],copyPolicy:null,hasTable:true
 }));
}
export const demoHotelIndex=demoRecords().map(({name,region,area,stars})=>({name,region,area,stars}));
const cats={'Voucher':'Voucher','Commit':'Commit','Top Account':'Top Account'};
const rsp=(x,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}});
export async function siteFetch(path,opts={}){
 if(typeof path!=='string'||!['GET',undefined].includes(opts.method))return rsp({error:'demo_only'},405);
 const u=new URL(path,'https://demo.invalid/');if(u.origin!=='https://demo.invalid')return rsp({error:'demo_only'},404);
 const now=Date.now(), records=demoRecords(), record=records.find(r=>r.gid===Number(u.searchParams.get('gid')));
 switch(u.pathname){
 case '/api/catalog-guard':return rsp({revision:1,blocked:[]});
 case '/api/dated-offers':return rsp({revision:1,offers:[]});
 case '/api/home-offers':return rsp({revision:1,offers:records.slice(0,2).map(r=>({
   gid:r.gid,hotel:r.name,area:r.area,region:r.region,expiresAt:now+3*86400000,
   markets:['domestic'],maxUnits:5,minLead:0,stayFrom:from,stayThrough:until,excluded:[],
   title:'Giá phòng minh họa',bookingText:'Chỉ dùng để thử giao diện',stayText:'Không phải giá bán',conditionText:'',
   href:'./catalog.html?gid='+r.gid+'&sheet=1'
 }))});
 case '/api/standard-pricebook':return rsp({asOf:asOf(),entries:records.map(r=>({id:String(r.gid),tables:r.tables.length}))});
 case '/api/standard-pricebook/audit':{
  const start=new Date(Date.now()+2*86400000),end=new Date(Date.now()+3*86400000);
  const ci=iso(start)<from?from:iso(start),co=iso(end)<=ci?year+'-01-02':iso(end);
  return rsp({asOf:asOf(),items:records.map((r,i)=>({i,id:String(r.gid),tables:r.tables.length,state:'sample',sample:{ci,co},updated:r.updated}))});
 }
 case '/api/voucher-directory':return rsp({checkedAt:asOf(),areaOrder:['Miền Bắc','Miền Trung','Miền Nam'],products:records.map(r=>{
   const programs=r.tables.flatMap(t=>{const cat=cats[t.title.split(' · ')[0]];return cat?[{...t,categories:[cat]}]:[];});
   return {gid:r.gid,name:r.name,displayName:r.name,area:r.area,region:r.region,city:r.region,categories:programs.flatMap(t=>t.categories),programs};
 })});
 case '/api/rates':return rsp({revision:1,mode:'snapshot',prices:{},source_timestamp:asOf()});
 case '/api/inventory':return rsp({revision:1,mode:'snapshot',slots:{},checkedAt:asOf(),firstNight:'2027-01-01'});
 case '/catalog.html':return rsp({ok:false,reason:'Dữ liệu minh họa, không có chính sách xác nhận. Không báo khách.'});
 default:{
   const gid=Number(u.pathname.match(/^\/api\/standard-pricebook\/(\d+)$/)?.[1]);
   const item=records.find(r=>r.gid===gid);
   return item?rsp({asOf:asOf(),record:item}):rsp({error:'not_found'},404);
 }
 }
}
