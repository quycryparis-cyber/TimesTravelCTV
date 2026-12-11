'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
class Element{
 constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.value='';this.textContent='';}
 get childNodes(){return this.children}
 append(...ns){this.children.push(...ns)}
 replaceChildren(...ns){this.children=ns;if(this.tag==='select')this.value=''}
 setAttribute(){}
 querySelectorAll(){return this.children.flatMap(n=>typeof n==='string'?[]:[...(n.tag==='details'&&n.open&&n.dataset.key?[n]:[]),...n.querySelectorAll()]);}
}
const root=path.join(__dirname,'..'); const a=fs.readFileSync(path.join(root,'Code.js'),'utf8'),html=fs.readFileSync(path.join(root,'Index.html'),'utf8');
let items=[{gid:1,title:'Prince'}],readVersion='one',hit=0,broken=false;
const srv=vm.createContext({});vm.runInContext(a,srv);srv.timesList=()=>items;
srv.timesPreview=(gid,requested)=>{if(broken)throw Error('test read error');const readAt='2026-12-11T13:00:00Z';if(gid===1&&requested===readVersion)return {unchanged:true,gid,readAt};return {unchanged:false,gid,revision:gid===1?readVersion:'s',readAt,model:{hotelName:gid===1?'Prince':'Shilla',programs:[{id:'test',label:'Promo',prices:[],slots:{includes:{label:'Bao gồm',rows:[{cells:[{text:readVersion,links:[]}]}]}}}],placeholders:[]}};};
const n={};const d={hidden:false,getElementById:id=>n[id]??=new Element(id==='hotel'?'select':id),createElement:t=>new Element(t),createTextNode:x=>String(x)};
let tick;
const api={withSuccessHandler(f){this.ok=f;return this},withFailureHandler(f){this.err=f;return this},timesCheck(...args){hit++;this.ok(srv.timesCheck(...args));}};
vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{document:d,google:{script:{run:api}},setInterval:f=>{tick=f}});
assert.equal(hit,1);assert.equal(n.hotel.value,'1');
const details=n.results.children[1].children.find(x=>x.tag==='details');details.open=true;
items=[{gid:1,title:'Prince đổi tên'},{gid:2,title:'Shilla'}];readVersion='two';tick();
assert.equal(hit,2);assert.equal(n.hotel.value,'1');assert.deepEqual(n.hotel.children.map(x=>x.textContent),['Prince đổi tên','Shilla']);
assert.equal(n.results.querySelectorAll().length,1);assert.equal(n.results.querySelectorAll()[0].children[1].children[0],'two');
broken=true;n.refresh.onclick();assert.match(n.status.textContent,/kết quả đã đọc trước/);assert.equal(n.results.querySelectorAll().length,1);
broken=false;items=[{gid:2,title:'Shilla'}];tick();assert.equal(n.hotel.value,'2');assert.equal(n.results.children[0].children[0].textContent,'Shilla');
items=[];tick();assert.equal(n.results.children.length,0);assert.match(n.status.textContent,/Không có tab/);
console.log('PASS: open page refresh, add/rename/hide with stable selection, price refresh, stale fallback, preserve expanded policies; one RPC per check.');
