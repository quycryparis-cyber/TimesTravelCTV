// Prompt 4: PNG only, browser-local. Never consume the source spreadsheet grid.
export const STAMP='GIÁ CTV TIMES TRAVEL';
const restricted=/(?:\bnett?\b|giá\s+(?:vốn|nhập)|nội bộ|hoa hồng|chứng từ|số tài khoản|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu;
const cellOk=x=>x==null||Number.isSafeInteger(x)&&x>=0||typeof x==='string'&&x.length<=500&&!restricted.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0||typeof x==='string'&&/^[1-9]\d{0,2}(?:[., ]\d{3})+(?:\s*(?:₫|đ|vnd))?$/i.test(x.trim());
const money=new Intl.NumberFormat('vi-VN');
const isOccupancy=(label,i)=>i>0&&/^(?:số khách|sức chứa|công suất|capacity|occupancy|pax)(?:\s|$)/i.test(label);
const display=x=>x===null||x===undefined||x===''?'—':typeof x==='number'?money.format(x):String(x);
export function canExportTable(model){
 return model?.approved===true&&model.stale!==true&&model.stopped!==true&&typeof model.hotel==='string'&&model.hotel.trim()&&cellOk(model.hotel)
 &&model.updatedAt!=null&&typeof model.updatedAt==='string'&&model.updatedAt.trim()&&cellOk(model.updatedAt)
 &&Array.isArray(model.programs)&&model.programs.length>0&&model.programs.every(p=>p?.approved===true&&p.stopped!==true&&p.stale!==true
 &&typeof p.title==='string'&&p.title.trim()&&cellOk(p.title)&&cellOk(p.market)&&cellOk(p.unit)
 &&Array.isArray(p.columns)&&p.columns.length>=2&&p.columns.length<=64&&p.columns.every(x=>typeof x==='string'&&x.trim()&&cellOk(x))
 &&Array.isArray(p.rows)&&p.rows.length>0&&p.rows.length<=1500&&p.rows.every(row=>Array.isArray(row)&&row.length===p.columns.length&&row.every(cellOk))
 &&p.rows.some(row=>row.some((entry,i)=>i>0&&!isOccupancy(p.columns[i],i)&&positive(entry))))===true;
}
function wrapText(measure,value,max){
 return String(value).split(/\r?\n/).flatMap(line=>{
  const output=[];let s='';
  for(const word of line.trim().split(/\s+/)){
   if(!word)continue;
   const next=s?s+' '+word:word;
   if(measure(next)<=max){s=next;continue;}
   if(s){output.push(s);s='';}
   for(const ch of word){if(s&&measure(s+ch)>max){output.push(s);s='';}s+=ch;}
  }
  if(s)output.push(s);
  return output.length?output:[''];
 });
}
export function planTableImages(model,{maxHeight=2500,maxPriceColumns=5,measure=s=>[...s].length*11,maxParts=64}={}){
 if(!canExportTable(model))return [];
 if(!Number.isInteger(maxHeight)||maxHeight<300||maxHeight>2800||!Number.isInteger(maxPriceColumns)||maxPriceColumns<1||maxPriceColumns>6)throw Error('invalid-plan');
 const pages=[];
 for(const [programIndex,p] of model.programs.entries()){
  const extras=p.columns.map((label,i)=>isOccupancy(label,i)?i:0).filter(Boolean);
  const prices=p.columns.map((_,i)=>i).slice(1).filter(i=>!extras.includes(i));
  for(let start=0;start<prices.length;start+=maxPriceColumns){
   const fields=prices.slice(start,start+maxPriceColumns),colIndices=[0,...fields], widths=[255,...fields.map(()=>185)];
   const W=widths.reduce((a,v)=>a+v,0)+32;
   const roomLabel=[p.columns[0],...extras.map(i=>p.columns[i])].join(' / ');
   const lines=(x,limit)=>wrapText(measure,x,limit);
   const hdr=[roomLabel,...fields.map(i=>p.columns[i])].map((x,j)=>lines(x,widths[j]-18));
   const details=[Number.isInteger(model.stars)&&model.stars>=1&&model.stars<=6?'★'.repeat(model.stars):null,
    p.market||'Thị trường: xem từng cột',p.unit?'Đơn vị: '+p.unit:'Đơn vị: theo cột bảng giá','Cập nhật: '+model.updatedAt].filter(Boolean).join(' · ');
   const hero=[model.hotel,p.title,details].map(t=>lines(t,W-32));
   const heroH=48+24*hero.reduce((sum,x)=>sum+x.length,0), headerH=Math.max(...hdr.map(x=>x.length))*21+20, footH=32;
   let batch=[],h=heroH+headerH+footH,first=0;
   function emit(end){if(!batch.length)return;pages.push({stamp:STAMP,programIndex,colIndices,occupancyColumns:extras,width:W,height:h,widths,hero,heroH,headerH,hdr,first,end,rows:batch});}
   for(const [i,row] of p.rows.entries()){
    const values=[[display(row[0]),...extras.map(j=>display(row[j]))].join('\n'),...fields.map(j=>display(row[j]))].map((x,j)=>lines(x,widths[j]-18));
    const size=Math.max(42,21*Math.max(...values.map(x=>x.length))+18);
    if(heroH+headerH+footH+size>maxHeight)throw Error('row-too-tall');
    if(batch.length&&h+size>maxHeight){emit(i);batch=[];first=i;h=heroH+headerH+footH;}
    batch.push({values,height:size,sourceRow:i});h+=size;
   }
   emit(p.rows.length);
   if(pages.length>maxParts)throw Error('too-many-parts');
  }
 }
 return pages.map((p,i)=>({...p,part:i+1,total:pages.length}));
}
function canvasFor(doc){const c=doc.createElement('canvas');if(!c.getContext('2d'))throw Error('canvas');return c;}
export async function createTableImageFiles(model,{document:doc=globalThis.document,FileClass=globalThis.File,...options}={}){
 if(!canExportTable(model))return [];
 const scratch=canvasFor(doc),m=scratch.getContext('2d');m.font='750 20px system-ui, sans-serif';
 const pages=planTableImages(model,{measure:s=>m.measureText(s).width,...options});scratch.width=scratch.height=1;
 const result=[];
 for(const p of pages){
  const c=canvasFor(doc);c.width=p.width*2;c.height=p.height*2;const ctx=c.getContext('2d');ctx.scale(2,2);
  function box(color,x,y,w,h){ctx.fillStyle=color;ctx.fillRect(x,y,w,h);}
  function draw(ls,x,y,size,weight,color,step){ctx.fillStyle=color;ctx.font=weight+' '+size+'px system-ui, sans-serif';ctx.textBaseline='top';ls.forEach((l,j)=>ctx.fillText(l,x,y+j*step));}
  box('#fff',0,0,p.width,p.height);box('#8F1D4E',0,0,p.width,p.heroH);
  box('#F0629E',0,0,p.width,5);
  draw([p.stamp],16,12,17,750,'#FFD4E5',21);
  let y=38;
  p.hero.forEach((ls,i)=>{draw(ls,16,y,i===0?20:17,700,'#fff',24);y+=ls.length*24;});
  y=p.heroH;
  function row(ls,h,head,odd){
   let x=16;
   ls.forEach((lines,i)=>{box(head?'#FCE7F0':odd?'#FFF7FA':'#fff',x,y,p.widths[i],h);
    box('#ECCBD9',x,y+h-1,p.widths[i],1);box('#ECCBD9',x+p.widths[i]-1,y,1,h);
    draw(lines,x+9,y+8,head?16:17,head?700:500,'#2D1B28',21);x+=p.widths[i];});
   y+=h;
  }
  row(p.hdr,p.headerH,true,false);p.rows.forEach((r,i)=>row(r.values,r.height,false,i%2===0));
  draw(['Phần '+p.part+'/'+p.total],16,y+8,15,650,'#B82361',20);
  try{
   const blob=await new Promise((resolve,reject)=>c.toBlob(v=>v?resolve(v):reject(Error('png')),'image/png'));
   if(blob.type!=='image/png')throw Error('png');
   const slug=String(model.hotel).normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d')
    .toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48);
   const name='TimesTravel-bang-gia-'+(slug?slug+'-':'')+String(p.part).padStart(2,'0')+'.png';
   result.push(typeof FileClass==='function'?new FileClass([blob],name,{type:'image/png'}):Object.assign(blob,{name}));
  }finally{c.width=c.height=1;}
 }
 return result;
}
export function isAppleMobile(nav){
 return /iPhone|iPad|iPod/i.test(nav?.userAgent??'')||(/Mac/i.test(nav?.platform??'')&&nav?.maxTouchPoints>1);
}
export function deliverTableImages(files,{navigator:nav=globalThis.navigator,apple=isAppleMobile(nav),openImage,downloadFiles}={}){
 if(!files.length||files.some(f=>f.type!=='image/png'))return 'empty';
 if(!apple){downloadFiles?.(files);return 'download';}
 try{
  if(nav?.share&&nav.canShare?.({files})){
   // Call synchronously while Safari still has transient user activation.
   Promise.resolve(nav.share({files,title:'Bảng giá CTV Times Travel'})).catch(()=>openImage?.(files));
   return 'share';
  }
 }catch{}
 openImage?.(files);return 'fallback';
}
export function bindTableImageButton(button,model,{statusNode,document:doc=globalThis.document,navigator:nav=globalThis.navigator,window:win=globalThis.window,prime=false,...renderOptions}={}){
 const status=statusNode??doc.createElement('span');
 if(!statusNode){status.className='price-image-inline';status.setAttribute('role','status');button.after(status);}
 const original=button.textContent;
 let good=!!canExportTable(model),files=null,pending=null,closed=false;
 const urls=new Set();const show=s=>{if(!closed)status.textContent=s;};
 const makeUrl=f=>{const url=URL.createObjectURL(f);urls.add(url);setTimeout(()=>{URL.revokeObjectURL(url);urls.delete(url);},300000);return url;};
 const links=(items,s,download=false,openFirst=false)=>{
  if(closed)return;
  show(s);
  for(const [i,f] of items.entries()){
   const a=doc.createElement('a');a.href=makeUrl(f);a.textContent='Ảnh '+(i+1);a.target='_blank';a.rel='noopener noreferrer';
   if(download)a.download=f.name;
   status.append(doc.createTextNode(' '),a);
   if(openFirst&&i===0)win?.open(a.href,'_blank','noopener,noreferrer');
  }
 };
 function prepare(){
  if(!good||closed||files||pending)return;
  pending=createTableImageFiles(model,{document:doc,...renderOptions}).then(fs=>{if(!closed)files=fs;return fs;}).catch(e=>{show(e?.message==='too-many-parts'?'Bảng rất dài. Hãy lưu riêng từng chương trình.':'Chưa tạo được ảnh. Bấm để thử lại.');}).finally(()=>{pending=null;});
 }
 const apple=isAppleMobile(nav);
 const click=()=>{
  if(!good||closed)return;
  if(!files){
   show('Đang tạo ảnh…');prepare();
   pending?.then(()=>{if(!closed&&files?.length){if(apple)show('Ảnh đã sẵn sàng. Bấm Lưu ảnh lần nữa để mở menu iPhone.');
    else deliverTableImages(files,{navigator:nav,apple:false,downloadFiles:save});}});
   return;
  }
  if(apple)show('Trong menu iPhone, chọn Lưu hình ảnh.');
  deliverTableImages(files,{navigator:nav,apple,downloadFiles:save,openImage:fs=>links(fs,'Mở từng ảnh và nhấn giữ để lưu vào app Ảnh.',false,true)});
 };
 function save(fs){
  // Browsers may ask permission for multiple downloads; keep each PNG individually available.
  links(fs,'Đang tải ảnh. Nếu trình duyệt chặn, bấm từng ảnh để tải.',true);
  for(const a of status.querySelectorAll('a[download]'))a.click();
 }
 button.disabled=!good;
 if(!good)show('Chưa có bảng giá đủ căn cứ để lưu ảnh.');
 button.addEventListener('click',click);
 for(const type of ['focus','pointerenter','pointerdown'])button.addEventListener(type,prepare,{passive:true});
 if(prime&&good)prepare();
 return ()=>{closed=true;good=false;button.textContent=original;button.removeEventListener('click',click);for(const type of ['focus','pointerenter','pointerdown'])button.removeEventListener(type,prepare);for(const url of urls)URL.revokeObjectURL(url);urls.clear();};
}
