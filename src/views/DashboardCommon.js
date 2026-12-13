export function el(type,text,cls){
 const d=document.createElement(type);if(text!==undefined)d.textContent=String(text);if(cls)d.className=cls;return d;
}
export const action=(text,fn,primary=false)=>{
 const b=el('button',text,primary?'action p4primary':'action soft');b.type='button';
 if(typeof fn==='function')b.onclick=fn;else b.disabled=true;
 return b;
};
export function control(label,input){
 const wrap=el('label',label,'field');wrap.append(input);return wrap;
}
export function select(options,onChange){
 const s=el('select');for(const [value,label] of options){const a=el('option',label);a.value=value;s.append(a);}
 if(onChange)s.onchange=onChange;return s;
}
export function tabs(host,items,initial=0){
 const nav=el('div',undefined,'p4controls'),content=el('section');
 nav.setAttribute('role','group');nav.setAttribute('aria-label','Các mục quản lý');
 const buttons=items.map(([label,_fn,badge,urgent],i)=>{
  const b=action(label,()=>open(i));
  if(Number.isInteger(badge)&&badge>0){
   const sp=el('span',String(badge),'tt-tab-badge'+(urgent?' urgent':''));
   sp.setAttribute('aria-hidden','true');
   b.append(' ',sp);
  }
  return b;
 });
 const open=i=>{
  for(let j=0;j<buttons.length;j++){buttons[j].setAttribute('aria-pressed',String(i===j));buttons[j].classList.toggle('p4primary',i===j);buttons[j].classList.toggle('soft',i!==j);}
  content.replaceChildren();items[i][1](content);
 };
 nav.append(...buttons);host.append(nav,content);open(initial);
}
export const date=s=>{
 if(typeof s!=='string')return '—';const x=/^(\d{4})-(\d\d)-(\d\d)/.exec(s);return x?x[3]+'/'+x[2]+'/'+x[1]:'—';
};
export const vnd=n=>Number.isSafeInteger(n)?new Intl.NumberFormat('vi-VN').format(n)+' ₫':'—';
export const count=n=>Number.isInteger(n)?new Intl.NumberFormat('vi-VN').format(n):'Chưa đủ dữ liệu';
export const pct=x=>typeof x==='number'&&Number.isFinite(x)?new Intl.NumberFormat('vi-VN',{style:'percent',maximumFractionDigits:1}).format(x):'Chưa đủ dữ liệu';
export function asyncButton(text,invoke,output,primary=false){
 const valid=typeof invoke==='function';
 const b=action(text,valid?async()=>{
  b.disabled=true;if(output)output.textContent='Đang thực hiện…';
  try{const result=await invoke();if(output)output.textContent=typeof result==='string'?result:'Đã ghi nhận.';}
  catch(err){if(output)output.textContent=err?.message&&!/^Error/.test(err.message)?err.message:'Chưa thực hiện được. Kiểm tra kết nối và quyền truy cập.';}
  finally{b.disabled=false;}
 }:null,primary);return b;
}
export function requestCard(r,actions={}){
 const a=el('article',undefined,'catalog-card');
 a.append(el('h3',r.requestCode||'Yêu cầu'),el('p',r.hotelName||'Khách sạn chưa có tên'));
 a.append(el('p',(r.status||'Chưa có trạng thái')+(r.overdue?' · Quá hạn':''),r.overdue?'quote-alert':'p4note'));
 if(r.roomName)a.append(el('p',r.roomName));
 if(r.checkIn&&r.checkOut)a.append(el('p','Nhận '+date(r.checkIn)+' · trả '+date(r.checkOut),'p4note'));
 if(Number.isSafeInteger(r.quotedEstimate))a.append(el('p','Báo giá Sales: '+vnd(r.quotedEstimate),'p4total'));
 if(actions.openRequest&&r.id)a.append(action('Mở yêu cầu',()=>actions.openRequest(r.id)));
 return a;
}
export function empty(host,message){host.append(el('p',message,'p4note'));}
export function outLabel(){
 const a=el('p','','p4note');a.setAttribute('role','status');return a;
}
export function fillList(host,rows,make,none){
 if(!rows.length){empty(host,none);return;}
 const grid=el('div',undefined,'catalog-grid');for(const r of rows)grid.append(make(r));host.append(grid);
}
