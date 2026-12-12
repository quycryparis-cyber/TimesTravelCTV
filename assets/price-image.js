// Render the already-visible CTV tables locally. No upload or new data request.
export const priceImageCss = `
.price-image-action{display:inline-flex;align-items:center;justify-content:center;border:1px solid #9a5473;border-radius:8px;color:#81204e;background:#fff;width:auto;min-height:44px;padding:8px 13px;cursor:pointer;font:inherit;font-weight:700;margin:.35rem 0}
.price-image-inline{display:inline-block;margin:.15rem .45rem;color:#744859;font-size:.85rem}.price-image-inline a{font-weight:700;margin-left:.4rem}.price-image-action:disabled{opacity:.65}
`;
export function priceImagePayload(model){
 return JSON.stringify(model).replaceAll('<','\\u003c').replaceAll('\u2028','\\u2028').replaceAll('\u2029','\\u2029');
}
export function priceImageEligible(gid, p){
 // The conditions notice and price currently disagree for Dela Coupole's 08/02.
 if(Number(gid)===1741534198)return false;
 // A reference table with sensitive-looking source terms is not a shareable quote.
 const privateText=/(?:\bnett?\b|giá\s+(?:vốn|nhập)|hoa hồng nội bộ|số tài khoản|https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,})/iu;
 return !!(p?.rows?.length&&p?.columns?.length>1&&
  p.rows.some(row=>row.slice(1).some(v=>Number.isSafeInteger(v)&&v>=100000))&&
  ![p.title,...p.columns,...p.rows.flat()].some(v=>typeof v==='string'&&privateText.test(v)));
}
export function priceImageClient(){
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
}
