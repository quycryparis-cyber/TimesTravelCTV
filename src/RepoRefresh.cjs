'use strict';
const {createHash}=require('node:crypto');
const EXCLUDED=new Set([424309547,1000840973]);
// Infrastructure interfaces only: source Google read and persistent CAS live in the future repo.
// This is an INTERNAL store: policy, links, and source evidence must never be returned to CTV.
function createRefresh({parse,readGrid,store,now=()=>new Date().toISOString()}) {
  if([parse,readGrid,store?.get,store?.putIfCurrent].some(x=>typeof x!=='function'))throw Error('Thiếu parser, nguồn hoặc kho phiên bản CAS.');
  return async function refresh(gid){
    if(!Number.isInteger(gid)||gid<0||EXCLUDED.has(gid))return {status:'excluded',gid};
    const prior=await store.get(gid);
    try {
      const grid=await readGrid(gid);
      if(!grid||grid.gid!==gid||grid.hidden||grid.stable!==true)throw Error('Nguồn thiếu, ẩn hoặc chưa ổn định');
      const model=parse(grid);
      if(!model.programs.some(p=>p.prices.length))throw Error('Chưa nhận được bảng giá phòng');
      const revision=createHash('sha256').update(JSON.stringify(model)).digest('hex');
      if(prior?.revision===revision) return {status:'unchanged',gid,revision,readAt:now()};
      const candidate={gid,revision,readAt:now(),model,publication:'private_review'};
      const inserted=await store.putIfCurrent(gid,prior?.revision??null,candidate);
      return {status:inserted?'review_ready':'concurrent_change',gid,revision:inserted?revision:undefined};
    } catch(err) {
      return {status:prior?'kept_previous':'blocked',gid,revision:prior?.revision??null,reason:String(err.message||err)};
    }
  };
}
module.exports={createRefresh};
