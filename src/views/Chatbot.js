/* Grounded lookup UI only: assistant returns a draft, never dispatches it. */
const html=(doc,tag,text,cls)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;};
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(x);
const safeDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
const band={promo:'Promotion',promotion:'Promotion',contract:'Hợp đồng',top_account:'Top Account',voucher:'Voucher',commit:'Commit',package:'Combo'};
const format=new Intl.NumberFormat('vi-VN');
const QUICK_PROMPTS=[
 '2 đêm ở Đà Nẵng, 2 người lớn và 1 bé 7 tuổi',
 'Giá Prince Đà Nẵng ngày 03–05/01/2027',
 'Voucher Phú Quốc 2 đêm có bao gồm ăn sáng không?',
 'Chính sách trẻ em của Shilla Đà Nẵng'
];
export function renderChatbot(host,{ask,onDraft}={}){
 if(!host||typeof ask!=='function'||typeof onDraft!=='function')throw Error('CHAT_UI_NOT_CONFIGURED');
 const d=host.ownerDocument, area=html(d,'section',undefined,'p4block'), label=html(d,'h2','Trợ lý tra cứu đã duyệt');
 const chips=html(d,'div',undefined,'tt-chat-chips');
 const form=html(d,'form'), input=html(d,'textarea');input.maxLength=650;input.minLength=4;input.required=true;input.rows=3;
 input.placeholder='Ví dụ: 2 đêm ở Đà Nẵng, 2 người lớn và 1 bé 7 tuổi';
 const l=html(d,'label','Câu hỏi');l.append(input);
 const submit=html(d,'button','Tra cứu','action p4primary');submit.type='submit';
 const status=html(d,'p','Chỉ tra dữ liệu được phép xem. Không tự gửi hoặc giữ phòng.','p4note');status.setAttribute('role','status');
 const box=html(d,'div',undefined,'tt-chat-feed');box.setAttribute('aria-live','polite');
 for(const prompt of QUICK_PROMPTS){
  const c=html(d,'button',prompt,'action soft');c.type='button';
  c.onclick=()=>{input.value=prompt;search(prompt);};
  chips.append(c);
 }
 form.append(l,submit);area.append(label,status,chips,form,box);host.replaceChildren(area);
 let running=false,closed=false,seq=0;
 function button(text,fn,primary=false){const b=html(d,'button',text,primary?'action p4primary':'action soft');b.type='button';b.onclick=fn;return b;}
 function present(r,q){
  box.replaceChildren();
  box.append(html(d,'div',q,'tt-chat-bubble user'));
  const bot=html(d,'div',undefined,'tt-chat-bubble bot');
  if(!r||r.ok!==true){status.textContent='Chưa tra được nguồn đã duyệt.';bot.append(html(d,'p','Chưa tìm thấy thông tin phù hợp trong nguồn đã duyệt. Chị có thể gửi bản nháp để Sales kiểm tra trực tiếp.'));box.append(bot);return;}
  status.textContent=String(r.message??'Chỉ dùng để đối chiếu, chưa xác nhận phòng.');
  bot.append(html(d,'p',status.textContent,'p4note'));
  for(const h of Array.isArray(r.hotels)?r.hotels.slice(0,4):[]){
   if(!validId(h.publicId))continue;
   const panel=html(d,'article',undefined,'p4block');
   panel.append(html(d,'h3',h.hotelName??'Khách sạn'));
   if(h.province)panel.append(html(d,'p',h.province,'p4note'));
   for(const p of Array.isArray(h.programs)?h.programs.slice(0,5):[]){
    const detail=html(d,'details'); detail.append(html(d,'summary',p.title||band[p.kind]||'Chương trình'));
    for(const [field,title] of [['includes','Bao gồm'],['children','Chính sách trẻ em'],['surcharges','Phụ thu'],['conditions','Điều kiện']]){
     const xs=Array.isArray(p[field])?p[field].slice(0,8):[];
     if(!xs.length)continue;
     detail.append(html(d,'h4',title));
     const list=html(d,'ul');for(const x of xs)if(typeof x==='string')list.append(html(d,'li',x));detail.append(list);
    }
    for(const price of Array.isArray(p.prices)?p.prices.slice(0,4):[]){
     const nights=(price.nights||[]).filter(n=>safeDate(n.date)&&Number.isSafeInteger(n.amount));
     if(nights.length)detail.append(html(d,'p',price.room+' · '+nights.map(n=>n.date+': '+format.format(n.amount)+' ₫ ('+n.unit+')').join('; ')));
    }
    panel.append(detail);
   }
   if(!r.draft&&r.hotels.length>1)panel.append(button('Chọn khách sạn này',()=>search(q,h.publicId)));
   bot.append(panel);
  }
  const f=r.draft;
  if(f&&validId(f.hotelPublicId)){
   bot.append(button('Điền bản nháp vào form tra / gửi yêu cầu',()=>{
    if(closed)return;
    const draft={hotelPublicId:f.hotelPublicId,checkIn:safeDate(f.checkIn)?f.checkIn:null,checkOut:safeDate(f.checkOut)?f.checkOut:null,
     roomCount:Number.isInteger(f.roomCount)&&f.roomCount>=1&&f.roomCount<=30?f.roomCount:1,adults:Number.isInteger(f.adults)&&f.adults>=1&&f.adults<=99?f.adults:null,
     childrenAges:Array.isArray(f.childrenAges)&&f.childrenAges.length<=9&&f.childrenAges.every(x=>Number.isInteger(x)&&x>=0&&x<=17)?f.childrenAges:null,
     market:['domestic','inbound'].includes(f.market)?f.market:null,segment:['FIT','GIT'].includes(f.segment)?f.segment:null,
     tentativeDates:f.tentativeDates===true,notes:typeof f.notes==='string'?f.notes.slice(0,180):''};
    onDraft(draft);status.textContent='Đã điền bản nháp. Kiểm tra lại ngày và số khách trước khi tự gửi.';
   },true));
  }
  box.append(bot);
 }
 async function search(question,hotelPublicId){
  if(running||closed)return;
  const token=++seq;running=true;submit.disabled=true;box.replaceChildren();status.textContent='Đang kiểm dữ liệu đã duyệt…';
  try{const r=await ask({question,...(hotelPublicId?{hotelPublicId}:{})});if(!closed&&seq===token)present(r,question);}
  catch{if(!closed&&seq===token)status.textContent='Chưa tra được dữ liệu theo quyền hiện có. Vui lòng thử lại hoặc gửi bản nháp cho Sales.';}
  finally{if(!closed&&seq===token){running=false;submit.disabled=false;}}
 }
 form.onsubmit=e=>{e.preventDefault();const q=input.value.trim();if(q.length>=4)search(q);};
 return ()=>{closed=true;seq++;host.replaceChildren();};
}
