const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
class E {
 constructor(tag){this.tag=tag;this.children=[];this.dataset={};this.value='';this.textContent='';}
 get childNodes(){return this.children;} append(...a){this.children.push(...a)} replaceChildren(...a){this.children=a;}
 querySelectorAll(){return [];} setAttribute(n,v){this[n]=v;}
}
const n={};const d={hidden:false,getElementById:id=>n[id]??=new E(id),createElement:t=>new E(t),createTextNode:x=>x};
vm.runInNewContext(fs.readFileSync('Index.html','utf8').split('<script>')[1].split('</script>')[0],{document:d});
assert.equal(n.hotel.children[0].label,'Miền Trung');assert.equal(n.hotel.value,'1');
const labels=()=>n.results.children.flatMap(x=>x.children.map(c=>c.textContent));
n.special.onclick();assert.equal(n['special-panel'].hidden,false);
assert(labels().includes('Voucher minh họa · 2 đêm')&&labels().includes('Top Account minh họa')&&!labels().includes('Hợp đồng'));
n['special-type'].value='top_account';n['special-type'].onchange();
assert(labels().includes('Top Account minh họa')&&!labels().includes('Voucher minh họa · 2 đêm'));
n.full.onclick();assert.equal(n['special-panel'].hidden,true);assert(labels().includes('Hợp đồng'));
console.log('PASS: menu Voucher / Commit, tách loại Top Account và quay về bảng đầy đủ.');
