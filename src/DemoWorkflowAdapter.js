/* Local UI preview adapter for when firebase-client-config.json has enabled:false.
 * Uses synthetic sample data only; never handles real customer, booking or sheet records. */
const STORE_KEY='tt_demo_auth_v1';
const ROLE_PROFILES={
 ctv:{uid:'demo-ctv-001',role:'ctv',fullName:'Minh Anh (CTV mẫu)',email:'ctv@demo.timestravel.vn',phone:'0901000111',area:'Hà Nội',assignedSales:{uid:'demo-sales-001',name:'Thu Trang · Sales phụ trách (mẫu)',phone:'0969024222'}},
 sales:{uid:'demo-sales-001',role:'sales',fullName:'Thu Trang (Sales mẫu)',email:'sales@demo.timestravel.vn',phone:'0969024222',area:'Văn phòng Hà Nội'},
 cskh:{uid:'demo-cskh-001',role:'cskh',fullName:'Lan Hương (CSKH mẫu)',email:'cskh@demo.timestravel.vn',phone:'0969024223',area:'Văn phòng Đà Nẵng'},
 team_lead:{uid:'demo-lead-001',role:'team_lead',fullName:'Quốc Bảo (Trưởng nhóm mẫu)',email:'lead@demo.timestravel.vn',phone:'0969024224',area:'Nhóm Miền Trung'},
 admin:{uid:'demo-admin-001',role:'admin',fullName:'Founder / Admin (mẫu)',email:'admin@demo.timestravel.vn',phone:'0969024222',area:'Toàn hệ thống'}
};

function initialState(){
 return {
  requests:[
   {id:'demo_req_000001',requestCode:'TT-202701-0001',hotelPublicId:'prince',hotelName:'Prince Đà Nẵng (mẫu)',roomName:'Superior City View',
    checkIn:'2027-01-03',checkOut:'2027-01-05',roomCount:1,adults:2,childrenAges:[7],notes:'Cần phòng tầng cao, không hút thuốc.',
    status:'Mới nhận',overdue:false,bookingConfirmed:false,assignmentStatus:'ASSIGNED',assignedSalesUid:'demo-sales-001',ctvUid:'demo-ctv-001',
    createdAt:'2026-12-13T01:10:00Z',updatedAt:'2026-12-13T01:10:00Z',
    activityLogs:[{at:'2026-12-13T01:10:00Z',event:'Tạo yêu cầu mới và tự động chuyển đúng Sales phụ trách'}]},
   {id:'demo_req_000002',requestCode:'TT-202701-0002',hotelPublicId:'shilla',hotelName:'Shilla Monogram Đà Nẵng (mẫu)',roomName:'Superior Ocean View',
    checkIn:'2027-01-10',checkOut:'2027-01-12',roomCount:2,adults:4,childrenAges:[],notes:'Kiểm tra quỹ Commit cuối tuần.',
    status:'Đang xử lý',overdue:true,bookingConfirmed:false,assignmentStatus:'ASSIGNED',assignedSalesUid:'demo-sales-001',ctvUid:'demo-ctv-001',
    createdAt:'2026-12-12T23:40:00Z',updatedAt:'2026-12-13T00:05:00Z',
    activityLogs:[{at:'2026-12-12T23:40:00Z',event:'CTV gửi yêu cầu'},{at:'2026-12-13T00:05:00Z',event:'Sales đã tiếp nhận · Đang chờ phản hồi quá 30 phút'}]},
   {id:'demo_req_000003',requestCode:'TT-202701-0003',hotelPublicId:'premier',hotelName:'Premier Residences Phú Quốc (mẫu)',roomName:'Standard Balcony',
    checkIn:'2027-01-18',checkOut:'2027-01-20',roomCount:1,adults:2,childrenAges:[],notes:'Gói Voucher 2 đêm.',
    status:'Đã báo giá',quotedEstimate:5281000,quoteNote:'Đã kiểm quỹ Voucher, giữ giá theo thời điểm hiện tại.',
    overdue:false,bookingConfirmed:false,assignmentStatus:'ASSIGNED',assignedSalesUid:'demo-sales-001',ctvUid:'demo-ctv-001',
    createdAt:'2026-12-12T08:00:00Z',updatedAt:'2026-12-12T08:25:00Z',
    activityLogs:[{at:'2026-12-12T08:00:00Z',event:'CTV gửi yêu cầu'},{at:'2026-12-12T08:25:00Z',event:'Sales đã báo giá 5.281.000 ₫'}]},
   {id:'demo_req_000004',requestCode:'TT-202701-0004',hotelPublicId:'prince',hotelName:'Prince Đà Nẵng (mẫu)',roomName:'Deluxe Ocean',
    checkIn:'2026-12-15',checkOut:'2026-12-17',roomCount:1,adults:2,childrenAges:[],notes:'Đoàn gia đình check-in sớm.',
    status:'Đã xác nhận',quotedEstimate:3450000,quoteNote:'Đã có xác nhận nhà cung cấp.',tourkitBookingCode:'TIMES2026DEMO01',tourkitSyncStatus:'VERIFIED',
    overdue:false,bookingConfirmed:true,assignmentStatus:'ASSIGNED',assignedSalesUid:'demo-sales-001',ctvUid:'demo-ctv-001',
    customerConsent:{directContact:false,evidenceRef:null},
    createdAt:'2026-12-10T04:00:00Z',updatedAt:'2026-12-11T09:15:00Z',
    activityLogs:[{at:'2026-12-10T04:00:00Z',event:'CTV gửi yêu cầu'},{at:'2026-12-11T09:15:00Z',event:'Xác nhận booking · Tourkit TIMES2026DEMO01'}]},
   {id:'demo_req_000005',requestCode:'TT-202701-0005',hotelPublicId:'shilla',hotelName:'Shilla Monogram Đà Nẵng (mẫu)',roomName:'Premier Deluxe',
    checkIn:'2027-01-22',checkOut:'2027-01-24',roomCount:1,adults:2,childrenAges:[],notes:'CTV vãng lai chưa gắn Sales.',
    status:'Mới nhận',overdue:false,bookingConfirmed:false,assignmentStatus:'UNASSIGNED_QUEUE',assignedSalesUid:null,ctvUid:null,
    createdAt:'2026-12-13T01:20:00Z',updatedAt:'2026-12-13T01:20:00Z',
    activityLogs:[{at:'2026-12-13T01:20:00Z',event:'Đưa vào hàng Chờ phân công'}]}
  ],
  vouchers:[
   {id:'demo_v_01',title:'Voucher chào mừng CTV mới (mẫu)',code:'TTU-WELCOME-200K',state:'ACTIVE',discountValue:200000,
    expiresAt:'2027-01-12T23:59:59Z',conditions:'Áp dụng cho booking đầu tiên đủ điều kiện Tourkit. Không cộng dồn ưu đãi khác.'},
   {id:'demo_v_02',title:'Thưởng đơn hoàn tất tháng 12 (mẫu)',code:'TTU-REWARD-150K',state:'ACTIVE',discountValue:150000,
    expiresAt:'2026-12-18T23:59:59Z',conditions:'Sắp hết hạn · Áp dụng cho khách sạn miền Trung.'}
  ],
  tickets:[
   {id:'demo_tk_01',requestId:'demo_req_000004',title:'Yêu cầu đón sân bay sớm (mẫu)',description:'Khách đến Đà Nẵng lúc 11h, nhờ hỗ trợ giữ hành lý và báo khách sạn.',
    priority:'URGENT',status:'OPEN',state:'OPEN',contact:'VIA_CTV',createdAt:'2026-12-12T10:30:00Z'}
  ],
  people:[
   {uid:'demo-ctv-001',name:'Minh Anh (CTV mẫu)',area:'Hà Nội · 4 đơn gần đây'},
   {uid:'demo-ctv-002',name:'Hải Đăng (CTV mẫu)',area:'Đà Nẵng · 2 đơn gần đây'}
  ],
  settings:{
   source:'saved',enabled:true,timezone:'Asia/Ho_Chi_Minh',milestones:[0,5,15,30,60],
   weekly:{1:[['08:00','21:00']],2:[['08:00','21:00']],3:[['08:00','21:00']],4:[['08:00','21:00']],5:[['08:00','21:00']],6:[['08:30','17:30']]},
   holidays:['2027-01-01'],dateOverrides:{},duty:{}
  },
  campaigns:[
   {campaignId:'welcome-2027',kind:'WELCOME',name:'Ưu đãi CTV mới 200.000đ (mẫu)',discountType:'FIXED',discountValue:200000,validDays:30,active:true,stackable:false}
  ]
 };
}

function readSaved(){
 for(const box of [globalThis.localStorage,globalThis.sessionStorage]){
  try{
   const raw=box?.getItem(STORE_KEY);
   if(!raw)continue;
   const parsed=JSON.parse(raw);
   if(parsed?.role&&ROLE_PROFILES[parsed.role])return parsed;
  }catch{}
 }
 return null;
}

function writeSaved(session,remember){
 try{globalThis.localStorage?.removeItem(STORE_KEY);}catch{}
 try{globalThis.sessionStorage?.removeItem(STORE_KEY);}catch{}
 if(!session)return;
 const box=remember?globalThis.localStorage:globalThis.sessionStorage;
 try{box?.setItem(STORE_KEY,JSON.stringify(session));}catch{}
}

function roleFromEmail(email){
 const s=String(email||'').toLowerCase();
 if(s==='book.timestravel@gmail.com'||s.startsWith('admin')||s.startsWith('founder'))return 'admin';
 if(s.startsWith('lead')||s.startsWith('truongnhom'))return 'team_lead';
 if(s.startsWith('cskh'))return 'cskh';
 if(s.startsWith('sales')||s.startsWith('sale'))return 'sales';
 return 'ctv';
}

export class DemoWorkflowClient {
 constructor(){
  this.isDemo=true;
  this.config={workflow:true,vapidKey:'demo-preview-mode'};
  this.state=initialState();
  this.remember=true;
  this.auth={currentUser:null};
  this._session=null;
  this._listeners=new Set();
 }
 async boot(){
  const saved=readSaved();
  if(saved){
   this._session=saved;
   this.auth.currentUser={uid:saved.uid,email:saved.email,emailVerified:true,getIdToken:async()=>'demo-token'};
  }
 }
 setRemember(v){this.remember=v!==false;}
 onAuthChange(fn){this._listeners.add(fn);return ()=>this._listeners.delete(fn);}
 _emit(){for(const fn of this._listeners)try{fn(this.auth.currentUser);}catch{}}
 async signInAsRole(role,{remember=true,email}={}){
  const base=ROLE_PROFILES[role]||ROLE_PROFILES.ctv;
  this.remember=remember!==false;
  const session={uid:base.uid,role:base.role,email:email||base.email,fullName:base.fullName,phone:base.phone,area:base.area,assignedSales:base.assignedSales||null};
  this._session=session;
  this.auth.currentUser={uid:session.uid,email:session.email,emailVerified:true,getIdToken:async()=>'demo-token'};
  writeSaved(session,this.remember);
  this._emit();
  return this.auth.currentUser;
 }
 async signIn(email,_password,{remember}={}){
  return this.signInAsRole(roleFromEmail(email),{remember:remember??this.remember,email});
 }
 async signUp(email,_password,{remember}={}){
  return this.signInAsRole('ctv',{remember:remember??this.remember,email});
 }
 async signInWithGoogle({remember=true,role='admin'}={}){
  return this.signInAsRole(role,{remember});
 }
 async finishGoogleRedirect(){return null;}
 async resetPassword(email){return {ok:true,email};}
 async resend(){return {ok:true};}
 async verify(){return Boolean(this.auth.currentUser);}
 async logout(){
  this._session=null;this.auth.currentUser=null;
  writeSaved(null,false);this._emit();
 }
 async create(request){
  const num=this.state.requests.length+1;
  const id='demo_req_'+String(num).padStart(6,'0');
  const code='TT-202701-'+String(num).padStart(4,'0');
  const assigned=this._session?.role==='ctv';
  const row={
   id,requestCode:code,hotelPublicId:request.hotelPublicId||'prince',hotelName:request.hotelName||'Khách sạn (mẫu)',
   roomName:request.roomName||'Hạng phòng đã chọn',checkIn:request.checkIn||'2027-01-03',checkOut:request.checkOut||'2027-01-05',
   roomCount:request.roomCount||1,adults:request.adults||2,childrenAges:request.childrenAges||[],notes:request.notes||'',
   status:'Mới nhận',overdue:false,bookingConfirmed:false,
   assignmentStatus:assigned?'ASSIGNED':'UNASSIGNED_QUEUE',
   assignedSalesUid:assigned?'demo-sales-001':null,ctvUid:this._session?.uid||null,
   createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),
   activityLogs:[{at:new Date().toISOString(),event:assigned?'Tạo yêu cầu (mẫu) · Tự chuyển đúng Sales phụ trách':'Tạo yêu cầu (mẫu) · Đưa vào hàng Chờ phân công'}]
  };
  this.state.requests.unshift(row);
  return {ok:true,requestId:id,requestCode:code,message:'[Chế độ mẫu] Đã lưu yêu cầu '+code+(assigned?' và chuyển đúng Sales phụ trách.':' vào danh sách Chờ phân công.')};
 }
 async rpc(action,body={}){
  const s=this._session;
  if(action==='chatbot'){
   const q=String(body.question||'').toLowerCase();
   return {
    ok:true,
    message:'[Chế độ mẫu] Kết quả tra cứu từ bảng giá minh họa (không dùng báo khách thật).',
    hotels:[{
     publicId:q.includes('shilla')?'shilla':q.includes('phu quoc')||q.includes('phú quốc')||q.includes('premier')?'premier':'prince',
     hotelName:q.includes('shilla')?'Shilla Monogram Đà Nẵng (mẫu)':q.includes('phu quoc')||q.includes('phú quốc')||q.includes('premier')?'Premier Residences Phú Quốc (mẫu)':'Prince Đà Nẵng (mẫu)',
     province:q.includes('phu quoc')||q.includes('phú quốc')?'Phú Quốc':'Đà Nẵng',
     programs:[{title:'Promotion · Mẫu 04',kind:'promo',includes:['Buffet sáng hàng ngày','Miễn phí hồ bơi và phòng gym'],children:['Trẻ dưới 6 tuổi miễn phí ngủ chung','Trẻ 6–11 tuổi phụ thu ăn sáng theo chương trình'],prices:[{room:'Superior',nights:[{date:'2027-01-03',amount:1253000,unit:'VNĐ/phòng/đêm'},{date:'2027-01-04',amount:1388000,unit:'VNĐ/phòng/đêm'}]}]}]
    }],
    draft:{hotelPublicId:q.includes('shilla')?'shilla':'prince',checkIn:'2027-01-03',checkOut:'2027-01-05',roomCount:1,adults:2,childrenAges:[7],market:'domestic',segment:'FIT',notes:'Tạo nháp từ Trợ lý AI: '+String(body.question||'').slice(0,120)}
   };
  }
  if(!s)throw Object.assign(Error('REQUEST_DENIED'),{status:401});
  if(action==='selfProfile')return {ok:true,profile:s,role:s.role,uid:s.uid};
  if(action==='registerCtv')return {ok:true,profile:s};
  if(action==='registerPush')return {ok:true,message:'[Chế độ mẫu] Đã mô phỏng đăng ký nhận thông báo đẩy PWA. Khi nối Firebase thật sẽ đăng ký token FCM.'};
  if(action==='listRequests')return {ok:true,items:this.state.requests};
  if(action==='getRequest'){
   const row=this.state.requests.find(x=>x.id===body.requestId);
   if(!row)throw Object.assign(Error('REQUEST_DENIED'),{status:404});
   return {ok:true,request:row};
  }
  if(action==='editRequest'){
   const row=this.state.requests.find(x=>x.id===body.requestId);
   if(!row)throw Object.assign(Error('REQUEST_DENIED'),{status:404});
   Object.assign(row,body.request,{updatedAt:new Date().toISOString()});
   row.activityLogs.push({at:row.updatedAt,event:'CTV cập nhật thông tin yêu cầu (báo Sales phụ trách)'});
   return {ok:true,request:row};
  }
  if(action==='acknowledgeRequest'){
   const row=this.state.requests.find(x=>x.id===body.requestId);
   if(row){row.status='Đang xử lý';row.overdue=false;row.updatedAt=new Date().toISOString();row.activityLogs.push({at:row.updatedAt,event:'Sales đã tiếp nhận xử lý'});}
   return {ok:true,request:row};
  }
  if(action==='updateRequest'){
   const row=this.state.requests.find(x=>x.id===body.requestId);
   if(row){
    if(body.status)row.status=body.status;
    if(body.quotedEstimate)row.quotedEstimate=body.quotedEstimate;
    if(body.quoteNote!==undefined)row.quoteNote=body.quoteNote;
    if(body.tourkitBookingCode){row.tourkitBookingCode=body.tourkitBookingCode;row.tourkitSyncStatus='PENDING_REVIEW';}
    if(body.status==='Đã xác nhận'||body.status==='Hoàn tất'){row.bookingConfirmed=true;row.overdue=false;}
    row.updatedAt=new Date().toISOString();
    row.activityLogs.push({at:row.updatedAt,event:'Chuyển trạng thái sang: '+row.status});
   }
   return {ok:true,request:row};
  }
  if(action==='assignRequest'){
   const row=this.state.requests.find(x=>x.id===body.requestId);
   if(row){row.assignedSalesUid=body.salesUid;row.assignmentStatus='ASSIGNED';row.updatedAt=new Date().toISOString();row.activityLogs.push({at:row.updatedAt,event:'Bàn giao cho Sales '+body.salesUid+': '+(body.reason||'')});}
   return {ok:true,request:row};
  }
  if(action==='recordTourkit'){
   const row=this.state.requests.find(x=>x.id===body.requestId);
   if(row){row.tourkitBookingCode=body.code;row.tourkitSyncStatus='PENDING_REVIEW';row.activityLogs.push({at:new Date().toISOString(),event:'Cập nhật mã Tourkit: '+body.code});}
   return {ok:true,request:row};
  }
  if(action==='setCustomerConsent'){
   const row=this.state.requests.find(x=>x.id===body.requestId);
   if(row){row.customerConsent={directContact:Boolean(body.directContact),evidenceRef:body.evidenceRef||null};row.activityLogs.push({at:new Date().toISOString(),event:body.directContact?'Ghi nhận khách đồng ý CSKH liên hệ trực tiếp':'Giữ mặc định chăm sóc qua CTV'});}
   return {ok:true,contact:body.directContact?'DIRECT_AGREEMENT':'VIA_CTV'};
  }
  if(action==='redeemVoucher'){
   const v=this.state.vouchers.find(x=>x.id===body.voucherId||x.code===body.voucherId);
   if(v){v.state='USED';}
   const row=this.state.requests.find(x=>x.id===body.requestId);
   if(row)row.activityLogs.push({at:new Date().toISOString(),event:'Áp dụng voucher '+(v?.code||body.voucherId)});
   return {ok:true,redeemed:true};
  }
  if(action==='createSupportTicket'){
   const tk={id:'demo_tk_'+(this.state.tickets.length+1),requestId:body.requestId,title:body.topic,description:body.description,priority:body.priority||'NORMAL',status:'OPEN',state:'OPEN',createdAt:new Date().toISOString()};
   this.state.tickets.unshift(tk);
   return {ok:true,created:true,ticket:tk};
  }
  if(action==='updateSupportTicket'){
   const tk=this.state.tickets.find(x=>x.id===body.ticketId);
   if(tk){tk.state=body.state;tk.status=body.state;}
   return {ok:true,ticket:tk};
  }
  if(action==='saveReminders'){this.state.settings={...body.settings,source:'saved'};return {ok:true};}
  if(action==='saveSalesAvailability')return {ok:true};
  if(action==='setVoucherCampaign'){this.state.campaigns.push(body);return {ok:true,campaignId:body.campaignId};}
  if(action==='manageAccessCode')return {ok:true,revoked:body.operation==='revoke',accessCode:body.operation==='issue'?'TTDEMO-PREVIEW-CODE-ONLY-NOT-LIVE':null};
  if(action==='assignCtv'||action==='revokeStaffAccess')return {ok:true};
  if(action==='backupStatus')return {ok:true,backupAcceptedAt:'2026-12-13 02:00 (mẫu)'};
  if(action==='dashboard'){
   const reqs=this.state.requests;
   const bookings=reqs.filter(r=>r.bookingConfirmed).length;
   const overdue=reqs.filter(r=>r.overdue).length;
   return {
    ok:true,role:s.role,assignedSales:s.assignedSales,
    range:{type:body.range||'today',from:'2026-12-01',to:'2026-12-13'},
    requests:s.role==='ctv'?reqs.filter(r=>r.ctvUid===s.uid):reqs,
    vouchers:this.state.vouchers,
    tickets:this.state.tickets,
    people:this.state.people,
    settings:this.state.settings,
    campaigns:this.state.campaigns,
    coverage:{activityIsRequestOnly:true},
    metrics:{
     requestPeriodComplete:true,requests:reqs.length,bookings,conversion:reqs.length?bookings/reqs.length:0,
     responseAverageMinutes:11,ctvNew:6,ctvActive:4,vouchersGranted:this.state.vouchers.length,
     vouchersRedeemed:this.state.vouchers.filter(v=>v.state==='USED').length,
     openSupport:this.state.tickets.filter(t=>t.state!=='RESOLVED').length,overdueInRecent:overdue,
     byChannel:[{label:'Web PWA CTV',requests:reqs.length,bookings,conversion:reqs.length?bookings/reqs.length:0,responseAverageMinutes:11,overdue}],
     bySales:[
      {label:'Thu Trang (Sales mẫu)',requests:4,bookings:1,conversion:0.25,responseAverageMinutes:10,overdue:1},
      {label:'Chờ phân công',requests:1,bookings:0,conversion:0,responseAverageMinutes:null,overdue:0}
     ],
     byOffice:[
      {label:'Văn phòng Hà Nội',requests:3,bookings:1,conversion:0.333,responseAverageMinutes:9,overdue:0},
      {label:'Văn phòng Đà Nẵng',requests:2,bookings:0,conversion:0,responseAverageMinutes:14,overdue:1}
     ]
    }
   };
  }
  return {ok:true};
 }
}
