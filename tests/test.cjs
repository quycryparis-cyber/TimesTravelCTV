'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {parse,defs}=require('../src/Parser.js');
const {createRefresh}=require('../src/RepoRefresh.cjs');
const make=(gid=1975807301)=>{const rows=Array.from({length:33},()=>Array.from({length:8},()=>({text:'',number:null,links:[]})));const set=(r,c,v,links=[])=>rows[r-1][c-1]={text:String(v),number:typeof v==='number'?v:null,links};set(1,2,'PRINCE HOTEL');set(11,1,'PROMO / ƯU ĐÃI\nThị trường: Châu Á/Trung Đông');set(12,1,'HẠNG PHÒNG');set(12,2,'SỐ KHÁCH');set(12,3,'20/10 - 15/12/2026');set(12,5,'16/12 - 20/12/2026');set(13,1,'Superior City View');set(13,3,1550000);set(13,5,1700000);set(22,1,'CÁC NGÀY LỄ');set(23,1,'QUYỀN LỢI BAO GỒM\nBuffet sáng', ['https://example.test/album','javascript:alert(1)']);set(24,1,'CHÍNH SÁCH & PHỤ THU');set(27,1,'Trẻ em từ 6–11 tuổi');set(27,4,200000);set(29,1,'COMMIT / TOP ACCOUNT');set(30,1,'HỢP ĐỒNG | BẢNG GIÁ 2026');set(31,1,'HẠNG PHÒNG');set(31,3,'MÙA THƯỜNG');set(32,3,'01/01–31/03/2027');set(33,1,'Superior City View');set(33,3,2100000);return{gid,title:'MẪU QUY CHUẨN - PRINCE HOTEL',rows,merges:['C12:D12'],stable:true};};
test('tách Promo/HĐ, giữ khung 21 mục, Commit rỗng',()=>{
  const m=parse(make());assert.deepEqual(m.programs.map(p=>p.kind),['promo','contract']);assert.equal(defs.length,21);
  assert.equal(Object.keys(m.programs[0].slots).length,21);assert.equal(m.placeholders[0].row,29);
  assert.deepEqual(m.programs[0].slots.commit.rows,[]);assert.equal(m.publishAllowed,false);
});
test('đọc giá số và phạm vi nguồn; không biến phụ thu thành giá phòng',()=>{
  const m=parse(make());assert.deepEqual(m.programs[0].prices[0].rows[0].cells.map(x=>[x.source,x.amount]),[['C13',1550000],['E13',1700000]]);
  assert.equal(m.programs[0].prices[0].rows.length,1);
  assert.equal(m.programs[1].prices[0].rows[0].cells[0].amount,2100000);
});
test('cụm gộp giữ tên mùa và nguồn; hyperlink từ chối scheme trái phép',()=>{
  const m=parse(make()); assert.deepEqual(m.programs[0].prices[0].columns[3].labels,['20/10 - 15/12/2026']);
  assert.deepEqual(m.programs[0].slots.includes.rows[0].cells[0].links,['https://example.test/album']);
});
test('tab ẩn không vào parser; dịch vụ tạo tiền bằng chuỗi không tự đoán',()=>{
  assert.throws(()=>parse({...make(),hidden:true}));
  const q=make();q.rows[12][2].number=null;
  assert.equal(parse(q).programs[0].prices[0].rows[0].cells.length,1);
});
test('trộn gói hay cột không được trả giá cả kỳ',()=>{
  const m=parse(make());assert.equal(m.priceMode,'reference_only');
  assert(m.programs.every(p=>p.state==='review_required'));
});
test('adapter: sửa một giá, thêm tab, cách ly lỗi, không ghi lùi CAS',async()=>{
  let rows=new Map([[1,make(1)],[2,make(2)]]);const snapshots=new Map();let race=false;
  const store={get:async g=>snapshots.get(g),putIfCurrent:async(g,rev,x)=>{if(race)return false;if((snapshots.get(g)?.revision??null)!==rev)return false;snapshots.set(g,x);return true;}};
  const refresh=createRefresh({parse,readGrid:async id=>rows.get(id),store});
  assert.equal((await refresh(1)).status,'review_ready');const before=snapshots.get(1).revision;
  assert.equal((await refresh(1)).status,'unchanged');
  rows.get(1).rows[12][2]={text:'1600000',number:1600000,links:[]};
  assert.equal((await refresh(1)).status,'review_ready');assert.notEqual(snapshots.get(1).revision,before);
  assert.equal((await refresh(2)).status,'review_ready');
  const last=snapshots.get(1).revision;rows.delete(1);
  assert.equal((await refresh(1)).status,'kept_previous');assert.equal(snapshots.get(1).revision,last);
  assert.equal((await refresh(2)).status,'unchanged');
  assert.equal((await refresh(424309547)).status,'excluded');assert.equal((await refresh(1000840973)).status,'excluded');
  race=true;rows.set(3,make(3));assert.equal((await refresh(3)).status,'concurrent_change');assert(!snapshots.has(3));
  assert(![...snapshots.values()].some(x=>x.model.publishAllowed||x.publication!=='private_review'));
});
test('mục lục: phát hiện tab mới/đổi tên theo gid, không tự xóa tab bị ẩn',()=>{
  const {planDiscovery}=require('../src/RepoDiscover.cjs');
  const row=(gid,title,hidden=false)=>({gid,title,hidden,sourceDigest:'a'});
  const p=planDiscovery([row(1,'Cũ'),row(2,'Đang xem')],{stable:true,products:[row(1,'Mới'),row(2,'Đang xem',true),row(3,'Thêm mới'),row(424309547,'Loại trừ')]});
  assert.deepEqual(p.enqueue,[{gid:1,reason:'renamed'},{gid:3,reason:'new_tab'}]);
  assert.deepEqual(p.retainReview,[{gid:2,reason:'hidden'}]);
  assert.throws(()=>planDiscovery([],{stable:true,products:[row(1,'a'),row(1,'b')]}),/trùng/);
  assert.throws(()=>planDiscovery([],{stable:false,products:[]}),/ổn định/);
});
test('Mẫu 04 tách voucher, commit, top account; không biến quyền lợi F&B thành giá',()=>{
 const rows=Array.from({length:36},()=>Array.from({length:5},()=>({text:'',number:null,links:[]})));
 const set=(r,c,v)=>rows[r-1][c-1]={text:String(v),number:typeof v==='number'?v:null,links:[]};
 set(1,1,'← Danh mục khách sạn');set(1,2,'Khách sạn kiểm thử');
 set(5,2,'🌐 Website: https://example.test');set(11,1,'Đối tượng áp dụng');set(11,2,'Khách nội địa');
 for(const [r,label,v] of [[12,'CHƯƠNG TRÌNH GIÁ VOUCHER 2027',2400000],[19,'HỢP ĐỒNG COMMIT 2027',1400000],[26,'HỢP ĐỒNG TOP ACC 2027',1900000]]){
   set(r,1,label);set(r+1,1,'HẠNG PHÒNG');set(r+1,3,'01/01/2027 – 31/03/2027');set(r+2,1,'Superior');set(r+2,3,v);
 }
 set(15,1,'BAO GỒM');set(16,1,'Voucher F&B tặng kèm');set(16,3,200000);
 set(31,1,'HỢP ĐỒNG 2027');set(32,1,'HẠNG PHÒNG');set(32,3,'Ngày thường');set(33,1,'Superior');set(33,3,3100000);
 const m=parse({gid:99,title:'ĐN_KIỂM THỬ',rows,merges:[]});
 assert.deepEqual(m.programs.map(p=>p.kind),['voucher','commit','top_account','contract']);
 assert.deepEqual(m.programs.map(p=>p.prices[0].rows.flatMap(r=>r.cells.map(x=>x.amount))),[[2400000],[1400000],[1900000],[3100000]]);
 assert.equal(m.programs[0].slots.includes.rows[1].cells[0].text,'Voucher F&B tặng kèm');
 assert.equal(m.publishAllowed,false);
});
test('mục lục dùng thứ tự Bắc/Trung/Nam, loại tab ẩn, không xuất giá hay link',()=>{
 const {makeIndex,areaOf}=require('../src/VoucherDirectory.js');
 const a=makeIndex([
  {gid:1,title:'PQ_MẪU'}, {gid:2,title:'ĐN_MẪU',model:{programs:[{kind:'top_account',prices:[{internal:'example'}]}]}},
  {gid:3,title:'HN_MẪU'}, {gid:4,title:'QN_MẪU',hidden:true},
 ]);
 assert.deepEqual(a.map(x=>x.gid),[3,2,1]);assert.deepEqual(a[1].types,['top_account']);
 assert.doesNotMatch(JSON.stringify(a),/internal|prices/);assert(a.every(x=>x.publication==='private_review'));
 assert.equal(areaOf('PT_TÊN MƠ HỒ'),'Chưa phân vùng');assert.equal(areaOf('PT_LYNN TIMES THANH THỦY'),'Miền Bắc');
});
