// Prompt 4 + v6.0: PNG only, browser-local. Supports both structured model & 1:1 sheetMirror via modern-screenshot + Zero-Active-RowSpan Slicer.
import { loadModernScreenshot } from './utils/lazyVendor.js';
import { buildSafeExportPages, renderSheetMirrorTable, normalizeSheetMirrorPayload } from './utils/sheetMirrorRenderer.js';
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

export function isZaloWebView(nav=globalThis.navigator){
 return /Zalo/i.test(nav?.userAgent??'');
}

export function canExportMirror(mirrorPayload){
 const norm=normalizeSheetMirrorPayload(mirrorPayload);
 return Array.isArray(norm?.blocks)&&norm.blocks.some(b=>b?.type==='table'&&Array.isArray(b.rows)&&b.rows.length>0);
}

function makeSlug(name){
 return String(name||'bang-gia').normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d')
  .toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48);
}

function openZaloLongPressModal(files,doc,makeUrl){
 const existing=doc.querySelector('.tt-png-preview-modal');
 if(existing)existing.remove();
 const overlay=doc.createElement('div');
 overlay.className='tt-png-preview-modal';
 overlay.setAttribute('role','dialog');
 overlay.setAttribute('aria-modal','true');
 const box=doc.createElement('div');
 box.className='tt-png-preview-box';
 const head=doc.createElement('div');
 head.className='tt-png-preview-head';
 const title=doc.createElement('strong');
 title.textContent=`Ảnh bảng giá (${files.length} trang) — Nhấn giữ vào ảnh để Lưu`;
 const closeBtn=doc.createElement('button');
 closeBtn.type='button';
 closeBtn.className='tt-png-preview-close';
 closeBtn.textContent='Đóng';
 closeBtn.addEventListener('click',()=>overlay.remove());
 head.append(title,closeBtn);
 const body=doc.createElement('div');
 body.className='tt-png-preview-body';
 files.forEach((f,idx)=>{
  const fig=doc.createElement('figure');
  fig.className='tt-png-preview-fig';
  const img=doc.createElement('img');
  img.src=makeUrl(f);
  img.alt=`Bảng giá trang ${idx+1}`;
  const cap=doc.createElement('figcaption');
  cap.textContent=`Trang ${idx+1}/${files.length} — Nhấn giữ ảnh để lưu về máy`;
  fig.append(img,cap);
  body.append(fig);
 });
 box.append(head,body);
 overlay.append(box);
 overlay.addEventListener('click',e=>{if(e.target===overlay)overlay.remove();});
 doc.body.append(overlay);
}

/**
 * v6.0 True 1:1 PNG Exporter using modern-screenshot + Zero-Active-RowSpan Slicer.
 * Safe for Wyndham Grand (rs=7), Angsana (42 rows), and iOS WebKit canvas ceiling (12M px).
 */
export async function exportMirrorTablesAsPng({
 mirrorPayload,
 hotelName='Bảng giá Times Travel',
 updatedAt='',
 markup=0,
 maxRowsPerPage=16,
 exportWidth=920,
 document:doc=globalThis.document,
 FileClass=globalThis.File
}={}){
 const norm=normalizeSheetMirrorPayload(mirrorPayload);
 if(!norm||!Array.isArray(norm.blocks)||!norm.blocks.length)return [];
 const sp=norm.sp||[];
 const ms=await loadModernScreenshot();
 const domToBlob=ms?.domToBlob||ms?.default?.domToBlob;
 if(typeof domToBlob!=='function')throw Error('modern-screenshot-unavailable');

 const pageSpecs=[];
 let currentBanner='';
 for(const blk of norm.blocks){
  if(blk.type==='program_banner'&&blk.text){currentBanner=String(blk.text).trim();continue;}
  if(blk.type!=='table'||!Array.isArray(blk.rows)||!blk.rows.length)continue;
  const slices=buildSafeExportPages(blk.rows,blk.hr||0,{maxBodyPx:Math.max(400,maxRowsPerPage*44)});
  for(const sl of slices){
   const hdrRows=Array.isArray(sl.headerRange)?blk.rows.slice(sl.headerRange[0],sl.headerRange[1]):[];
   const bodyRows=blk.rows.slice(sl.bodyStart,sl.bodyEnd);
   const sliceRows=sl.bodyStart<(sl.headerRange?.[1]||0)?bodyRows:[...hdrRows,...bodyRows];
   const sliceHr=sl.bodyStart<(sl.headerRange?.[1]||0)?(blk.hr||0):hdrRows.length;
   pageSpecs.push({banner:currentBanner,block:{...blk,rows:sliceRows,hr:sliceHr}});
  }
 }
 if(!pageSpecs.length)return [];

 const host=doc.createElement('div');
 host.style.cssText='position:fixed;left:-10000px;top:0;width:'+exportWidth+'px;pointer-events:none;z-index:-1;background:#ffffff;';
 doc.body.append(host);

 const slug=makeSlug(hotelName);
 const results=[];
 const total=pageSpecs.length;
 const mkNum=Number(markup)||0;
 try{
  for(let i=0;i<pageSpecs.length;i++){
   const spec=pageSpecs[i];
   const stage=doc.createElement('div');
   stage.className='tt-export-stage';
   stage.style.cssText=`width:${exportWidth}px;padding:18px 20px 14px;background:#ffffff;color:#111827;font-family:"Be Vietnam Pro",system-ui,-apple-system,sans-serif;box-sizing:border-box;`;

   const hdr=doc.createElement('div');
   hdr.style.cssText='display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;background:#114B3C;color:#ffffff;border-radius:10px 10px 0 0;border-bottom:3px solid #C89B54;';
   const left=doc.createElement('div');
   const brand=doc.createElement('div');
   brand.style.cssText='font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#F3DFC1;';
   brand.textContent=STAMP;
   const hTitle=doc.createElement('div');
   hTitle.style.cssText='font-size:18px;font-weight:700;line-height:1.25;margin-top:2px;color:#ffffff;';
   hTitle.textContent=String(hotelName);
   left.append(brand,hTitle);
   if(spec.banner){
    const bSub=doc.createElement('div');
    bSub.style.cssText='font-size:12px;font-weight:500;color:#E6F2EE;margin-top:4px;white-space:pre-line;';
    bSub.textContent=spec.banner;
    left.append(bSub);
   }
   const right=doc.createElement('div');
   right.style.cssText='text-align:right;font-size:11px;color:#E6F2EE;flex-shrink:0;';
   const metaLines=[];
   if(mkNum>0)metaLines.push(`Giá bán (+${money.format(mkNum)}đ)`);
   if(updatedAt)metaLines.push(`Cập nhật: ${String(updatedAt).slice(0,10)}`);
   metaLines.push(`Trang ${i+1}/${total}`);
   right.style.whiteSpace='pre-line';
   right.textContent=metaLines.join('\n');
   hdr.append(left,right);
   stage.append(hdr);

   const tblWrap=doc.createElement('div');
   tblWrap.style.cssText='margin-top:10px;';
   const tblDom=renderSheetMirrorTable(spec.block,sp,{
    markup:mkNum,
    document:doc,
    containerWidth:exportWidth-40,
    disableResizeObserver:true
   });
   tblWrap.append(tblDom);
   stage.append(tblWrap);

   const foot=doc.createElement('div');
   foot.style.cssText='display:flex;justify-content:space-between;align-items:center;margin-top:10px;padding-top:8px;border-top:1px solid #E5E7EB;font-size:11px;color:#6B7280;';
   const fL=doc.createElement('span');
   fL.textContent='Times Travel · Giá tham khảo tại thời điểm báo giá, vui lòng kiểm tra tình trạng phòng trước khi chốt.';
   const fR=doc.createElement('strong');
   fR.style.color='#114B3C';
   fR.textContent=`Trang ${i+1}/${total}`;
   foot.append(fL,fR);
   stage.append(foot);

   host.replaceChildren(stage);
   const rectH=Math.max(240,Math.ceil(stage.scrollHeight||stage.getBoundingClientRect().height||600));
   const maxScale=Math.sqrt(11_500_000/Math.max(1,exportWidth*rectH));
   const scale=Math.max(1,Math.min(2,Number.isFinite(maxScale)?maxScale:2));

   const veFilter=(node)=>!(node?.hasAttribute?.('data-tt-ve-chrome')||node?.hasAttribute?.('data-tt-ve-ghost'));
   const blob=await domToBlob(stage,{type:'image/png',scale,backgroundColor:'#ffffff',width:exportWidth,height:rectH,filter:veFilter});
   if(!blob)throw Error('png-blob-empty');
   const name=`TimesTravel-${slug}-${String(i+1).padStart(2,'0')}.png`;
   results.push(typeof FileClass==='function'?new FileClass([blob],name,{type:'image/png'}):Object.assign(blob,{name,type:'image/png'}));
  }
 }finally{
  host.remove();
 }
 return results;
}

/**
 * v6.0 unified button binder: prefers 1:1 sheetMirror PNG capture via modern-screenshot,
 * falls back to legacy structured canvas only when mirror is absent.
 */
export function bindMirrorTableImageButton(button,model,mirrorPayload,{
 statusNode,
 getMarkup=()=>0,
 hotelName='',
 updatedAt='',
 document:doc=globalThis.document,
 navigator:nav=globalThis.navigator,
 window:win=globalThis.window
}={}){
 const hasMirror=canExportMirror(mirrorPayload);
 const hasLegacy=canExportTable(model);
 if(!hasMirror&&hasLegacy){
  return bindTableImageButton(button,model,{statusNode,document:doc,navigator:nav,window:win});
 }
 const status=statusNode??doc.createElement('span');
 if(!statusNode){status.className='price-image-inline';status.setAttribute('role','status');button.after(status);}
 const original=button.textContent;
 let closed=false,busy=false;
 const urls=new Set();
 const show=s=>{if(!closed)status.textContent=s;};
 const makeUrl=f=>{const url=URL.createObjectURL(f);urls.add(url);setTimeout(()=>{URL.revokeObjectURL(url);urls.delete(url);},300000);return url;};
 const apple=isAppleMobile(nav);
 const zalo=isZaloWebView(nav);

 const saveFiles=fs=>{
  if(closed||!fs.length)return;
  if(zalo){
   show(`Đã tạo ${fs.length} ảnh. Nhấn giữ ảnh trong khung để lưu.`);
   openZaloLongPressModal(fs,doc,makeUrl);
   return;
  }
  const mode=deliverTableImages(fs,{
   navigator:nav,
   apple,
   downloadFiles:items=>{
    show(`Đã tạo ${items.length} ảnh bảng giá.`);
    for(const [i,f] of items.entries()){
     const a=doc.createElement('a');
     a.href=makeUrl(f);
     a.download=f.name;
     a.textContent='Ảnh '+(i+1);
     a.target='_blank';
     a.rel='noopener noreferrer';
     status.append(doc.createTextNode(' '),a);
     a.click();
    }
   },
   openImage:items=>{
    show(`Đã tạo ${items.length} ảnh. Nhấn giữ từng ảnh để lưu vào máy.`);
    openZaloLongPressModal(items,doc,makeUrl);
   }
  });
  if(mode==='share')show('Đã mở menu chia sẻ — chọn Lưu hình ảnh.');
 };

 const onClick=async()=>{
  if(closed||busy||!hasMirror)return;
  busy=true;
  button.disabled=true;
  show('Đang chụp ảnh bảng giá 1:1…');
  try{
   const mk=Number(getMarkup?.()??0)||0;
   const fs=await exportMirrorTablesAsPng({
    mirrorPayload,
    hotelName:hotelName||model?.hotel||'Bảng giá Times Travel',
    updatedAt:updatedAt||model?.updatedAt||'',
    markup:mk,
    document:doc
   });
   if(!fs.length){
    show('Chưa có bảng giá để lưu ảnh.');
   }else{
    saveFiles(fs);
   }
  }catch(err){
   if(hasLegacy){
    try{
     const fs=await createTableImageFiles(model,{document:doc});
     if(fs.length){saveFiles(fs);return;}
    }catch(_){}
   }
   show('Chưa tạo được ảnh. Bấm để thử lại.');
  }finally{
   busy=false;
   if(!closed)button.disabled=!hasMirror&&!hasLegacy;
  }
 };

 button.disabled=!hasMirror&&!hasLegacy;
 if(!hasMirror&&!hasLegacy)show('Chưa có bảng giá để lưu ảnh.');
 button.addEventListener('click',onClick);
 return ()=>{
  closed=true;
  button.textContent=original;
  button.removeEventListener('click',onClick);
  for(const url of urls)URL.revokeObjectURL(url);
  urls.clear();
 };
}
