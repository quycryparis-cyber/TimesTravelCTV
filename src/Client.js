'use strict';
const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const gas=typeof google!=='undefined'&&google.script&&google.script.run;
const amount=new Intl.NumberFormat('vi-VN');
const sample={gid:1,title:'Prince · dữ liệu minh họa',readAt:'',revision:'sample',model:{hotelName:'Prince Hotel Đà Nẵng',publishAllowed:false,programs:[
  {kind:'promo',label:'Promo / ưu đãi',prices:[{columns:[{column:'C',labels:['20/10 – 15/12/2026']},{column:'E',labels:['16–20/12/2026 · kiểm kỳ thực tế']}],rows:[{room:'Superior City View',cells:[{column:'C',amount:1550000},{column:'E',amount:1700000}]}]}],
   slots:{includes:{label:'Bao gồm',rows:[{cells:[{text:'Buffet sáng cho số khách tiêu chuẩn/phòng.',links:[]}]}]},supplement:{label:'Chính sách & phụ thu',rows:[{cells:[{text:'Ăn sáng trẻ 6–11 tuổi: 200.000đ theo Promo.',links:[]}]}]}}},
  {kind:'voucher',label:'Voucher minh họa · 2 đêm',prices:[{columns:[{column:'C',labels:['Ví dụ / 2 đêm']}],rows:[{room:'Superior',cells:[{column:'C',amount:2400000}]}]}],slots:{}},
  {kind:'commit',label:'Commit minh họa',prices:[],slots:{}},
  {kind:'top_account',label:'Top Account minh họa',prices:[],slots:{}},
  {kind:'contract',label:'Hợp đồng',prices:[],slots:{supplement:{label:'Chính sách & phụ thu',rows:[{cells:[{text:'Ăn sáng trẻ 6–11 tuổi: 250.000đ theo Hợp đồng.',links:[]}]}]}}}],placeholders:[{label:'Commit / Top Account'}],warnings:[]}};
const cache=new Map(); let pending=false, generation=0, catalog=null, view='full', latest=null;
const safeHref=u=>typeof u==='string'&&/^https?:\/\/[^\s]+$/i.test(u);
function status(text,warn=false) { $('status').textContent=text;$('status').className=warn?'status warn':'status'; }
function renderTable(m) {
  const ids=[...new Set(m.rows.flatMap(r=>r.cells.map(c=>c.column)))];if(!ids.length)return null;
  const wrap=el('div',undefined,'table-wrap'),t=el('table'),tr=el('tr');tr.append(el('th','Hạng phòng'));
  for(const id of ids)tr.append(el('th',m.columns.find(c=>c.column===id)?.labels.join('\n')||'Cột '+id,'num'));
  const thead=el('thead');thead.append(tr);t.append(thead);
  const tbody=el('tbody');for(const r of m.rows) { const line=el('tr');line.append(el('td',r.room)); for(const id of ids){const c=r.cells.find(x=>x.column===id);line.append(el('td',c?amount.format(c.amount)+'đ':'','num'));} tbody.append(line);}
  t.append(tbody);wrap.append(t);return wrap;
}
function appendRows(details, slot) {
  for(const r of slot.rows) {
    const p=el('p',undefined,'line');
    for(const c of r.cells) {
      if(p.childNodes.length)p.append(document.createTextNode(' · '));
      p.append(document.createTextNode(c.text||''));
      for(const link of c.links||[])if(safeHref(link)){const a=el('a',' Mở liên kết');a.href=link;a.target='_blank';a.rel='noopener noreferrer';p.append(a);}
    }
    details.append(p);
  }
}
function draw(data) {
  latest=data; const m=data.model, target=$('results');
  const expanded=new Set([...target.querySelectorAll('details[open][data-key]')].map(d=>d.dataset.key));
  target.replaceChildren();
  const h=el('div',undefined,'panel');h.append(el('h2',m.hotelName),el('p',gas?'Chỉ dùng để đối chiếu nội bộ. Không phải báo giá đã chốt.':'Đang xem ví dụ có sẵn, chưa nối Google Sheets.','muted'));target.append(h);
  const preferred=['includes','children','supplement','terms','notes'];
  const visible=view==='special'?m.programs.filter(p=>['voucher','commit','top_account'].includes(p.kind)&&(!$('special-type').value||p.kind===$('special-type').value)):m.programs;
  if(view==='special'&&!visible.length)target.append(el('p','Chưa có chương trình phù hợp ở tab này.','muted'));
  for(const p of visible) {
    const box=el('article',undefined,'panel');box.append(el('h3',p.label.split('\n')[0]));
    const conditions=p.label.split('\n').slice(1).join('\n');if(conditions)box.append(el('p',conditions,'line muted'));
    for(const x of p.prices) {const t=renderTable(x);if(t)box.append(t);}
    if(!p.prices.length)box.append(el('p','Chưa nhận diện bảng giá phòng trong phần này.','muted'));
    const keys=[...preferred,...Object.keys(p.slots).filter(k=>!preferred.includes(k)&&!['rooms','contract','promo','commit','package'].includes(k))];
    for(const k of keys){const slot=p.slots[k];if(!slot?.rows.length)continue;const details=el('details');details.dataset.key=data.gid+':'+(p.id||p.kind)+':'+k;details.open=expanded.has(details.dataset.key);details.append(el('summary',slot.label));appendRows(details,slot);box.append(details);}
    target.append(box);
  }
  for(const p of (view==='special'?[]:m.placeholders||[])){const empty=el('article',undefined,'panel');empty.append(el('h3',p.label),el('p','Chưa có dữ liệu trong mục này.','muted'));target.append(empty);}
  if(m.warnings?.length){const d=el('details',undefined,'panel');d.append(el('summary','Mục cần đối chiếu'));for(const s of m.warnings)d.append(el('p',s));target.append(d);}
}
function fill(items, gid){
  const hotel=$('hotel');hotel.replaceChildren();
  const ordered=['Miền Bắc','Miền Trung','Miền Nam','Chưa phân vùng'];
  if(!items.some(p=>p.area))for(const p of items){const o=el('option',p.title);o.value=String(p.gid);hotel.append(o);}
  else for(const area of ordered){
    const subset=items.filter(p=>(p.area||'Chưa phân vùng')===area); if(!subset.length)continue;
    const group=el('optgroup');group.label=area;
    for(const p of subset){const o=el('option',p.title);o.value=String(p.gid);group.append(o);}hotel.append(group);
  }
  if(gid!==null)hotel.value=String(gid);
}
function update(manual=false){
  if(pending||document.hidden)return;
  const picked=$('hotel').value, id=picked===''?null:Number(picked);
  if(!gas){draw(sample);status('Ví dụ minh họa • không đọc dữ liệu trực tiếp');return;}
  const mine=++generation, old=cache.get(id);pending=true;$('refresh').disabled=true;
  if(manual||!old)status('Đang đọc trực tiếp danh mục và tab nguồn…');
  const done=()=>{pending=false;$('refresh').disabled=false;};
  google.script.run.withSuccessHandler(x=>{
    done(); if(mine!==generation){update(true);return;}
    const switched=x.gid!==id;
    if(Array.isArray(x.items)){
      const shown=new Set(x.items.map(i=>i.gid));
      for(const k of cache.keys())if(!shown.has(k))cache.delete(k);
      fill(x.items,x.gid); catalog=x.catalog;
    }
    if(x.gid===null){$('results').replaceChildren();status('Không có tab được phép xem.',true);return;}
    if(switched)$('results').replaceChildren();
    if(x.readError||!x.preview){
      const last=cache.get(x.gid);
      if(switched&&last)draw(last);
      status(last?'Chưa đọc được lần mới. Đang giữ kết quả đã đọc trước; chưa phải giá hiện tại.':'Chưa đọc được tab. Thử lại hoặc kiểm tra quyền.',true);
      return;
    }
    const v=x.preview;
    if(!v.unchanged){cache.set(x.gid,v);draw(v);}
    status('Đã đọc lúc '+new Intl.DateTimeFormat('vi-VN',{timeStyle:'medium',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(v.readAt)));
  }).withFailureHandler(()=>{
    done(); if(mine!==generation){update(true);return;}
    status(old?'Chưa đọc được lần mới. Đang giữ kết quả đã đọc trước; chưa phải giá hiện tại.':'Chưa mở được danh sách tab thử.',true);
  }).timesCheck(id,old?.revision??null,catalog);
}
function pick(next){view=next; for(const k of ['full','stay','special'])$(k).setAttribute('aria-pressed',String(k===view));$('trip').hidden=view!=='stay';$('special-panel').hidden=view!=='special';if(latest&&String(latest.gid)===$('hotel').value)draw(latest);}
$('catalog-jump').onclick=()=>{$('hotel').focus?.();};
$('refresh').onclick=()=>update(true);$('hotel').onchange=()=>{generation++;const saved=cache.get(Number($('hotel').value));if(saved)draw(saved);else $('results').replaceChildren();update(true);};
$('full').onclick=()=>pick('full');$('stay').onclick=()=>pick('stay');$('special').onclick=()=>pick('special');$('special-type').onchange=()=>{if(latest&&String(latest.gid)===$('hotel').value)draw(latest);};
$('check-period').onclick=()=>{const f=$('from').value,t=$('to').value;$('period-note').textContent=(!f||!t||t<=f)?'Chọn ngày trả sau ngày nhận phòng.':'Đã chọn '+f+' đến '+t+'. Chưa tự tính: dùng bảng bên dưới để đối chiếu kỳ và chương trình.';};
if(gas){update(true);setInterval(update,30000);}
else {fill([{gid:1,title:sample.title,area:'Miền Trung'}],1);update(true);}
