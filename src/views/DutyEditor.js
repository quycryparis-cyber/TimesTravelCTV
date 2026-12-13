import {el,control,action} from './DashboardCommon.js';
const id=v=>/^[a-zA-Z0-9_-]{1,128}$/.test(v);
const dateOk=s=>/^20\d\d-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const clock=v=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)||v==='24:00';
const input=(type,value='')=>{const x=el('input');x.type=type;x.value=value;return x;};
const time=value=>{const x=input('text',value);x.placeholder='HH:mm';x.maxLength=5;return x;};
function validateSpans(spans){
 const p=spans.slice().sort((a,b)=>a[0].localeCompare(b[0]));
 if(p.length>10||p.some(([a,b],i)=>!clock(a)||!clock(b)||a>=b||i&&a<p[i-1][1]))throw Error('Giờ phải theo HH:mm, không chồng lấn và giờ kết thúc phải sau giờ bắt đầu.');
 return p;
}
export function makeDutyEditor(host,current={}){
 const all=el('section',undefined,'p4block');host.append(all);
 const closed=el('textarea');closed.value=(current.holidays??[]).join('\n');closed.rows=2;
 all.append(control('Ngày nghỉ, mỗi dòng YYYY-MM-DD',closed));
 const rows=[];
 const add=(kind,date='',team='',sales='',from='',to='')=>{
  const f=el('fieldset');f.append(el('legend',kind==='duty'?'Ca trực thay theo ngày':'Giờ làm riêng theo ngày'));
  const day=input('date',date),group=input('text',team),who=input('text',sales),start=time(from),end=time(to),off=input('checkbox');
  group.maxLength=128;who.maxLength=128;off.checked=kind==='override'&&!from&&!to&&Boolean(date);
  f.append(control('Ngày áp dụng',day));
  if(kind==='duty')f.append(control('Mã nhóm',group),control('Mã Sales trực thay',who));
  else {f.append(control('Nghỉ cả ngày',off));off.onchange=()=>{start.disabled=off.checked;end.disabled=off.checked;};off.onchange();}
  f.append(control('Giờ bắt đầu',start),control('Giờ kết thúc',end),action('Bỏ dòng',()=>{f.remove();r.removed=true;}));
  const r={kind,day,group,who,start,end,off,removed:false};rows.push(r);all.insertBefore(f,buttons);
 };
 const buttons=el('div',undefined,'p4controls');
 buttons.append(action('Thêm giờ riêng theo ngày',()=>add('override')),action('Thêm ca trực thay',()=>add('duty')));
 all.append(buttons);
 for(const [day,spans] of Object.entries(current.dateOverrides??{})){
  if(!spans.length)add('override',day);
  else for(const [from,to] of spans)add('override',day,'','',from,to);
 }
 for(const [day,groups] of Object.entries(current.duty??{}))for(const [team,shift] of Object.entries(groups))for(const [from,to] of shift.windows??[]){
  add('duty',day,team,shift.salesUid,from,to);
 }
 return ()=>{
  const holidays=closed.value.split(/\n/).map(x=>x.trim()).filter(Boolean);
  if(holidays.some(x=>!dateOk(x)))throw Error('Ngày nghỉ phải đúng định dạng YYYY-MM-DD.');
  const dateOverrides=Object.create(null),duty=Object.create(null),daysOff=new Set();
  for(const r of rows.filter(x=>!x.removed)){
   const day=r.day.value,from=r.start.value.trim(),to=r.end.value.trim();
   if(!dateOk(day))throw Error('Kiểm tra ngày của mỗi dòng lịch.');
   if(r.kind==='duty'){
    const team=r.group.value.trim(),salesUid=r.who.value.trim();
    if(!id(team)||!id(salesUid))throw Error('Điền đúng mã nhóm và mã Sales trực thay.');
    const groups=(duty[day]??=Object.create(null)), shift=(groups[team]??={salesUid,windows:[]});
    if(shift.salesUid!==salesUid)throw Error('Mỗi nhóm chỉ có một Sales trực thay trong cùng ngày.');
    shift.windows.push([from,to]);
   }else{
    const spans=(dateOverrides[day]??=[]);
    if(r.off.checked){if(spans.length)throw Error('Không thể vừa nghỉ cả ngày vừa có giờ riêng.');daysOff.add(day);}
    else {if(daysOff.has(day))throw Error('Không thể vừa nghỉ cả ngày vừa có giờ riêng.');spans.push([from,to]);}
   }
  }
  for(const d of Object.keys(dateOverrides))dateOverrides[d]=validateSpans(dateOverrides[d]);
  for(const groups of Object.values(duty))for(const sh of Object.values(groups))sh.windows=validateSpans(sh.windows);
  return {holidays:[...new Set(holidays)],dateOverrides,duty};
 };
}
