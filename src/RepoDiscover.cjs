'use strict';
const EXCLUDED = new Set([424309547,1000840973]);
// Caller obtains a stable, authorised product manifest. Do not infer "hotel" from a title alone.
function planDiscovery(previous, next) {
  if(!next || next.stable!==true || !Array.isArray(next.products)) throw Error('Chưa có mục lục nguồn ổn định');
  const valid=rows=>{
    const map=new Map();
    for(const row of rows) {
      if(!row || !Number.isInteger(row.gid) || row.gid<0 || typeof row.title!=='string' || typeof row.hidden!=='boolean' || map.has(row.gid)) throw Error('Mục lục có mục thiếu hoặc gid trùng');
      map.set(row.gid,row);
    }
    return map;
  };
  const a=valid(previous||[]),b=valid(next.products);
  const enqueue=[], retainReview=[];
  for(const [id,row] of b){
    const old=a.get(id);
    if(EXCLUDED.has(id))continue;
    if(row.hidden){if(old&&!old.hidden)retainReview.push({gid:id,reason:'hidden'});continue;}
    if(!old || old.hidden || old.title!==row.title || old.sourceDigest==null || row.sourceDigest==null || old.sourceDigest!==row.sourceDigest) 
      enqueue.push({gid:id,reason:!old?'new_tab':old.title!==row.title?'renamed':'content_check'});
  }
  for(const [id,old] of a)if(!EXCLUDED.has(id)&&!old.hidden&&!b.has(id))retainReview.push({gid:id,reason:'missing'});
  return {enqueue,retainReview};
}
module.exports={planDiscovery};
