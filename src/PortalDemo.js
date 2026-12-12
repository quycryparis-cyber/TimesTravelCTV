/* Synthetic data for P0/P1 acceptance; never a route to real rates. */
const month={from:'2027-01-01',to:'2027-01-31'};
const spring={from:'2027-02-01',to:'2027-05-30'};
const stay={from:'2027-01-01',to:'2027-12-31'};
const unit='VND/room/night';
const rate=(amount,spans=[month],extra={})=>({amount,unit,market:'domestic',segment:'FIT',cellStatus:'PRICE',period:{periods:spans,blackouts:[],weekdayCodes:[0,1,2,3,4,5,6]},...extra});
const benefit=text=>({text,scope:'COMMON'});
const kid=amount=>[{minAge:0,maxAge:5,amount:0,unit:'VND/child/night'},{minAge:6,maxAge:11,amount,unit:'VND/child/night'}];
function demoProgram(id,kind,title,base,fee,extra={}){
 const {rates= [rate(base,[{from:'2027-01-01',to:'2027-01-03'}]),rate(base+135000,[{from:'2027-01-04',to:'2027-01-31'}])],room='Superior',...rest}=extra;
 return {id,kind,title,quoteMode:'verified',minRooms:1,maxRooms:4,market:'domestic',segment:'FIT',childFee:{unit:'VND/child/night',bands:kid(fee)},reviewLocks:[],
   includes:[benefit('Ăn sáng cho số khách tiêu chuẩn. '+(kind==='contract'?'Bao gồm quyền lợi Hợp đồng mẫu.':'Áp dụng đúng chương trình đang xem.'))],
   children:[benefit('Trẻ 6–11 tuổi: '+new Intl.NumberFormat('vi-VN').format(fee)+' ₫/trẻ/đêm.')],surcharges:[],conditions:[benefit('Giá và điều kiện chỉ dùng để thử cổng.')],
   notes:['Bảng minh họa không dùng để báo khách.'],
   prices:[{rows:[{room,occupancy:{minAdults:1,maxAdults:2,maxChildren:1,maxGuests:3},occupancyLabel:'Tối đa 2 người lớn + 1 trẻ',rates}]}],...rest};
}
const properties=[
 ['prince','Prince Đà Nẵng (mẫu)','Đà Nẵng','Miền Trung',5,8,[
    demoProgram('promo','promo','Promotion · Mẫu 04',1253000,200000),
    demoProgram('hd','contract','Hợp đồng · Mẫu 04',1564000,250000,{rates:[rate(1564000,[stay])]})]],
 ['shilla','Shilla Monogram Đà Nẵng (mẫu)','Đà Nẵng','Miền Trung',5,1,[
    demoProgram('commit','commit','Commit · Mẫu 04',2153000,300000,{reviewLocks:['CHILD_BF_CONFLICT'],room:'Deluxe'}),
    demoProgram('hd','contract','Hợp đồng · Mẫu 04',2564000,300000,{rates:[rate(2564000,[stay])],room:'Deluxe'})]],
 ['premier','Premier Residences Phú Quốc (mẫu)','Phú Quốc','Miền Nam',5,null,[
    demoProgram('top','top_account','Top Account · Mẫu 04',3333000,245000,{rates:[rate(3333000,[stay])]}),
    demoProgram('voucher','voucher','Voucher minh họa 2 đêm',0,300000,{packageNights:2,packagePrice:5281000,rates:[rate(5281000,[stay],{unit:'VND/package'})]}),
    demoProgram('hd','contract','Hợp đồng · cần kiểm tra năm',0,300000,{rates:[rate(4123000,[spring])],reviewLocks:['CONFLICT_END_YEAR']})]],
 ['garrya','Garrya Đà Nẵng (mẫu)','Đà Nẵng','Miền Trung',5,null,[
    demoProgram('opening','promo','Opening Offer · Mẫu 04',3412000,275000,{rates:[rate(3412000,[spring]),rate(3999000,[{from:'2027-05-02',to:'2027-05-02'}])]}),
    demoProgram('hd','contract','Hợp đồng · Gala cần Sales xác nhận',4879000,425000,{rates:[rate(4879000,[stay])],reviewLocks:['GALA_REQUIRED']})]],
 ['tra-co','Trà Cổ Long Beach (mục danh mục mẫu)','Quảng Ninh','Miền Bắc',null,null,[]]
];
export const SAMPLE_UPDATED='2026-12-12T15:00:00.000Z';
const synthetic=properties.map(([id,hotelName,province,area,stars,strategicRank,programs])=>({
 id,hotelName,province,area,stars,strategicRank,programs,address:'Địa chỉ minh họa · '+province,status:'PUBLISHED',updatedAt:SAMPLE_UPDATED,
 specialTypes:[...new Set(programs.map(p=>p.kind).filter(k=>['voucher','commit','top_account'].includes(k)))],
 hasVerifiedInventory:id==='prince',demo:true
}));
export class DemoSource {
 constructor(){this.cache=new Map();this.rev='synthetic-p4-rc1';}
 async catalog(){return synthetic.map(({programs,...h})=>h);}
 async detail(id){const h=synthetic.find(x=>x.id===id);if(!h)throw Error('NOT_FOUND');this.cache.set(id,h);return h;}
 async changed(){return false;}
 async inventory(id,{dates}){if(id!=='prince')return {hasSource:false};return {hasSource:true,nights:dates.map(date=>({date,available:date==='2027-01-04'?1:3,stopSell:date==='2027-01-06'}))};}
}
