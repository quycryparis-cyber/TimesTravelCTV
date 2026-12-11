/* Review only. No rates, stock, hidden tabs or private hyperlinks are exported by this projection. */
const TimesRegions=(()=>{
 const areaOrder=Object.freeze(['Miền Bắc','Miền Trung','Miền Nam','Chưa phân vùng']);
 const normal=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[đĐ]/g,'D').toUpperCase().trim();
 const prefixGroups=['HN HL QNI HP VP PT PHU THO SP YB HB NB MC TQ','QB HUE DN HA QNH PY NT TH','CD PQ SG HCM TPVT VT BD LD DL TP. HO CHI MINH'];
 function areaOf(name) {
   const t=normal(name), k=t.split('_')[0].trim();
   if(k==='PT')return /MUI NE|PHAN THIET|CENTARA MIRAGE|THE ANAM|THE CLIFF/.test(t)?'Miền Nam':/PHU THO|THANH THUY|VIET TRI|VUON VUA/.test(t)?'Miền Bắc':'Chưa phân vùng';
   if(k==='TP. HO CHI MINH')return 'Miền Nam';
   const i=prefixGroups.findIndex((group,j)=>j===0&&k==='PHU THO'||group.split(' ').includes(k));
   return i<0?areaOrder[3]:areaOrder[i];
 }
 function makeIndex(items){
   const seen=new Set();
   return items.filter(it=>it&&!it.hidden&&Number.isSafeInteger(it.gid)&&it.gid>0).map(it=>{
     if(seen.has(it.gid))throw Error('Danh mục trùng gid.');seen.add(it.gid);
     const area=areaOrder.includes(it.area)?it.area:areaOf(it.title);
     const labels=[...new Set((it.model?.programs??[]).filter(p=>['voucher','commit','top_account'].includes(p.kind)).map(p=>p.kind))];
     const city=String(it.city??'').trim();
     return {gid:it.gid,title:String(it.title??''),area,city,types:labels,publication:'private_review'};
   }).sort((a,b)=>areaOrder.indexOf(a.area)-areaOrder.indexOf(b.area)||a.city.localeCompare(b.city,'vi')||a.title.localeCompare(b.title,'vi'));
 }
 return {areaOrder,areaOf,makeIndex};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=TimesRegions;
