/* Pure parser. Reuse this module on the server when the TimesTravelCTV repo arrives. */
const TimesSheet = (() => {
  const schemaVersion = 'times-ctv.sheet-preview/v1';
  const defs = [
    ['identity','Thông tin chung'],['links','Tài liệu / liên kết'],['checkin','Nhận / trả phòng'],
    ['rooms','Hạng phòng / sức chứa'],['period','Mùa / ngày / ngày trong tuần'],['market','FIT / GIT / thị trường'],
    ['contract','Hợp đồng'],['promo','Promo / ưu đãi'],['commit','Commit / Top Account'],['package','Combo / gói'],
    ['early','Đặt sớm / ở dài / cộng gộp'],['includes','Bao gồm / quyền lợi'],['children','Trẻ em / giường phụ'],
    ['supplement','Phụ thu / bữa bắt buộc'],['voucher','Voucher / dịch vụ khác'],['validity','Đặt / ở / hạn hiệu lực'],
    ['terms','Điều khoản / điều kiện'],['cancel','Hoàn hủy / đổi / no-show'],['payment','Thanh toán / cọc / COD'],
    ['inventory','Quỹ / tình trạng bán'],['notes','Ghi chú / ngoại lệ khác']
  ];
  const norm = x => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[đĐ]/g,'D').toUpperCase().trim();
  const first = x => norm(String(x ?? '').split('\n')[0]).replace(/^[^A-Z0-9]+/,'');
  function col(n) { let s=''; for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s; return s; }
  const safeLink = x => typeof x==='string' && /^https?:\/\/[^\s]+$/i.test(x) ? x : null;
  const txt = (rows,r,c) => rows[r]?.[c]?.text ?? '';
  const detectedProgram = (head, row) => {
    if (/^COMMIT\s*\/\s*TOP ACCOUNT$/.test(head) && row.filter(c=>c.text.trim()).length === 1) return 'placeholder';
    if (/^(?:CHINH SACH|BAO GOM|GIA BAO GOM|QUYEN LOI|PHU THU|DIEU KIEN|GHI CHU|GIA NGOAI QUY)\b/.test(head)) return null;
    const special=[['voucher',/\bVOUCHER\b/],['commit',/\bCOMMIT(?:MENT)?\b/],['top_account',/\bTOP[ -]*ACC(?:OUNT)?\b/]].filter(([,p])=>p.test(head));
    if(special.length&&/^(?:TOP[ -]*ACC(?:OUNT)?|VOUCHER|COMMIT(?:MENT)?|HOP DONG|CHUONG TRINH|BANG GIA|GIA)\b/.test(head)&&
       !/^(?:VOUCHER (?:SPA|F\s*&\s*B|AN UONG)|GIA NGOAI QUY)\b/.test(head))
      return special.length!==1||/\b(?:PROMO|PROMOTION)\b/.test(head)?'untyped':special[0][0];
    if (/^(?:PROMO\b|PROMOTION RATES\b|OPENING OFFER\b|SPECIAL OFFER\b)/.test(head)) return 'promo';
    if (/^(?:HOP DONG\b|CONTRACT RATES\b|CHUONG TRINH BANG GIA 20\d\d\b)/.test(head)) return 'contract';
    if (/^COMMIT(?:MENT)?\b/.test(head)) return 'commit';
    if (/^(?:COMBO\b|PACKAGE\b|GOI PHONG\b)/.test(head)) return 'package';
    if (/^BANG GIA 20\d\d\b/.test(head)) return 'untyped';
    return null;
  };
  function classify(s) {
    if (/^(?:CHINH SACH\s*&\s*PHU THU|BANG PHU THU TRE EM)/.test(s)) return 'supplement';
    if (/^(?:CHINH SACH TRE EM|TRE EM|CHILD POLICY|GIUONG PHU|EXTRA BED)/.test(s)) return 'children';
    if (/^(?:GIA BAO GOM|QUYEN LOI BAO GOM|BAO GOM|QUYEN LOI|INCLUSIONS)/.test(s)) return 'includes';
    if (/^(?:PHU THU|BANG PHU THU|CHINH SACH PHU THU|BANG GIA BUA AN|BANG GIA TIEC TOI|GALA|MEAL RATES)/.test(s)) return 'supplement';
    if (/^(?:CAC NGAY LE|GIAI DOAN CAO DIEM|NGAY LE|MUA GIA|BLACKOUT)/.test(s)) return 'period';
    if (/^(?:DOI TUONG|THI TRUONG|TA FIT|TA GIT)/.test(s)) return 'market';
    if (/^(?:THOI GIAN DAT|THOI GIAN LUU TRU|THOI HAN|HIEU LUC)/.test(s)) return 'validity';
    if (/^(?:NHAN PHONG|TRA PHONG|THONG TIN LUU TRU|CHECK.IN|CHECK.OUT)/.test(s)) return 'checkin';
    if (/^(?:DAT SOM|O DAI|COMGOP|EARLY BIRD|CHUONG TRINH UU DAI DAC BIET|UU DAI DAC BIET)/.test(s)) return 'early';
    if (/^(?:DIEU KHOAN|DIEU KIEN|TERMS AND CONDITIONS)/.test(s)) return 'terms';
    if (/^(?:HUY PHONG|HOAN HUY|CHINH SACH HUY|NO.SHOW|DOI NGAY)/.test(s)) return 'cancel';
    if (/^(?:THANH TOAN|DAT COC|COD|CONG NO)/.test(s)) return 'payment';
    if (/^(?:QUY PHONG|ALLOTMENT|DUNG BAN|STOP SELL|TINH TRANG BAN)/.test(s)) return 'inventory';
    if (/^(?:ALBUM|TAI LIEU|LINK|WEBSITE)/.test(s)) return 'links';
    if (/^(?:VOUCHER|DICH VU KHAC|VE )/.test(s)) return 'voucher';
    if (/^(?:GHI CHU|LUU Y|DON VI)/.test(s)) return 'notes';
    return null;
  }
  function parse(input) {
    if (!input || !Number.isInteger(input.gid) || input.gid < 0 || input.hidden || !Array.isArray(input.rows) || !input.rows.every(Array.isArray)) throw Error('Tab không hợp lệ hoặc đã ẩn.');
    if (input.rows.length > 350 || input.rows.some(r => r.length > 32)) throw Error('Tab lớn hơn giới hạn bản thử.');
    const rows = input.rows.map(r => r.map((c,i) => {
      if(!c || typeof c.text !== 'string') throw Error('Ô thiếu trường text.');
      const links = Array.isArray(c.links) ? c.links.map(safeLink).filter(Boolean) : [];
      return { column:col(i), text:c.text, number:Number.isFinite(c.number)?c.number:null, links:[...new Set(links)] };
    }));
    const merges = [...new Set(input.merges || [])].sort();
    const key = input.gid;
    const prelude = rows.slice(0,10).map((items,i)=>({row:i+1,items:items.filter(c=>c.text.trim())})).filter(r=>r.items.length);
    let current=null, section=null, matrix=null;
    const programs=[], warnings=[], placeholders=[];
    const addProgram=(kind,row,label)=>{
      const p={id:key+':'+row, kind, headerRow:row, label, prices:[], slots:Object.fromEntries(defs.map(([k,label])=>[k,{label,rows:[]}]))};
      programs.push(p); current=p; section=null; matrix=null; return p;
    };
    const push=(k,r)=>{ if(current) current.slots[k].rows.push({row:r+1, cells:rows[r].filter(c=>c.text.trim()||c.number!==null)}); };
    const form04=/^DANH MUC KHACH SAN/.test(first(txt(rows,0,0)))&&/WEBSITE\s*:/.test(norm(txt(rows,4,1)));
    for(let r=form04?11:10;r<rows.length;r++) {
      const row=rows[r], text=txt(rows,r,0), h=first(text), pr=detectedProgram(h,row);
      if (!row.some(c=>c.text.trim()||c.number!==null)) {section=null;matrix=null;continue;}
      if(pr==='placeholder'){placeholders.push({kind:'commit',row:r+1,label:text});section=null;matrix=null;continue;}
      if(pr){ addProgram(pr,r+1,text); if(['contract','promo','commit','package','voucher','top_account'].includes(pr))push(pr==='top_account'?'commit':pr,r);continue; }
      if (/^(?:HANG PHONG|LOAI PHONG|ROOM (?:TYPE|CATEGORY))$/.test(h)) {
        if(!current)addProgram('untyped',r+1,'Bảng giá trước tiêu đề chương trình');
        matrix={headerRows:[r+1],columns:[],rows:[]}; current.prices.push(matrix); section=null; push('rooms',r); continue;
      }
      if(!current) { addProgram('untyped',r+1,'Cụm nguồn chưa nhận diện tên chương trình'); warnings.push('Có cụm trước tiêu đề chương trình: dòng '+(r+1)); }
      const k=section==='includes'&&/^VOUCHER (?:SPA|F\s*&\s*B|AN UONG)\b/.test(h)?null:classify(h);
      if (matrix && !k) {
        const pc=row.slice(1).filter(c=>Number.isSafeInteger(c.number)&&c.number>=100000&&c.number<=100000000);
        if(text.trim() && pc.length){
          matrix.rows.push({row:r+1,room:text,cells:pc.map(c=>({column:c.column,amount:c.number,source:c.column+(r+1)}))});push('rooms',r);continue;
        }
        if(!matrix.rows.length&&matrix.headerRows.length<4 && !pc.length) {matrix.headerRows.push(r+1);push('period',r);continue;}
        matrix=null;
      }
      if(k) {section=k;matrix=null;}
      push(section||'notes',r);
    }
    const sourceHeaders = ({headerRows}) => {
      const maxLength=Math.max(0,...headerRows.map(n=>rows[n-1].length));
      const covering=(range,p)=>{
        const m=/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(range);
        if(!m)return null;
        const idx=x=>[...x.toUpperCase()].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;
        const c0=idx(m[1]), c1=idx(m[3]);const r0=Number(m[2]),r1=Number(m[4]);
        return p.n>=r0&&p.n<=r1&&p.c>=c0&&p.c<=c1?{r:r0,c:c0}:null;
      };
      return Array.from({length:maxLength},(_,c)=>({column:col(c),labels:[...new Set(headerRows.map(n=>{
        const own=txt(rows,n-1,c);
        if(own)return own;
        const p=merges.map(a=>covering(a,{n,c})).find(Boolean);
        return p?txt(rows,p.r-1,p.c):'';
      }).filter(Boolean))]}));
    };
    for(const p of programs) {
      for(const m of p.prices) m.columns=sourceHeaders(m);
      p.prices=p.prices.filter(m=>m.rows.length);
      p.state='review_required';
      if(p.kind==='untyped')warnings.push('Chưa xác minh phạm vi chương trình ở dòng '+p.headerRow);
      if(!p.prices.length)warnings.push('Chưa nhận bảng giá phòng ở dòng '+p.headerRow);
    }
    return {schemaVersion,gid:key,title:String(input.title||''),hotelName:txt(rows,0,1)||String(input.title||''),
      source:{rows:rows.length,columns:Math.max(0,...rows.map(r=>r.length)),merges},prelude,programs,placeholders,
      warnings:[...new Set(warnings)],priceMode:'reference_only',publishAllowed:false};
  }
  return Object.freeze({parse,defs,schemaVersion});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = TimesSheet;
