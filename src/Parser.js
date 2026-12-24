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

  const validIso = (d, m, y) => {
    const u = new Date(Date.UTC(y, m - 1, d));
    return y >= 2000 && y <= 2100 && u.getUTCFullYear() === y && u.getUTCMonth() === m - 1 && u.getUTCDate() === d
      ? u.toISOString().slice(0, 10)
      : null;
  };
  const expandYear = (yRaw) => {
    const n = Number(yRaw);
    return n >= 20 && n <= 99 ? 2000 + n : n;
  };
  function normalizeViDateText(raw) {
    let s = String(raw ?? '').replace(/[\u2010-\u2015\u2212]/g, '-');
    s = s.replace(
      /(?:\bngày\s+)?(\d{1,2})\s*tháng\s*(\d{1,2})(?:\s*(?:năm|[/.])\s*(20\d{2}|2\d|3\d))?(?!\d)/giu,
      (_, d, mo, y) => (y ? `${d}/${mo}/${expandYear(y)}` : `${d}/${mo}`)
    );
    s = s.replace(/\bngày\s+(\d{1,2}[/.]\d{1,2})/giu, '$1');
    return s;
  }
  function filterStayWindowsForYear(stayWindows, defaultYear) {
    if (!Array.isArray(stayWindows) || !stayWindows.length) return [];
    if (!defaultYear) return stayWindows;
    return stayWindows.filter(w => {
      if (!w || !w.from || !w.to) return false;
      const yA = Number(String(w.from).slice(0, 4));
      const yB = Number(String(w.to).slice(0, 4));
      return yA <= defaultYear && yB >= defaultYear;
    });
  }
  function fitYearlessSpanToWindows(d1, m1, d2, m2, stayWindows) {
    if (!Array.isArray(stayWindows) || !stayWindows.length) return null;
    const years = new Set();
    for (const w of stayWindows) {
      if (!w || !w.from || !w.to) continue;
      const yA = Number(String(w.from).slice(0, 4));
      const yB = Number(String(w.to).slice(0, 4));
      if (yA >= 2000 && yB >= yA && yB <= 2100) {
        for (let y = yA; y <= yB; y++) years.add(y);
      }
    }
    const hits = [];
    for (const y of [...years].sort((a, b) => a - b)) {
      const yEnd = (m2 < m1 || (m2 === m1 && d2 < d1)) ? y + 1 : y;
      const start = validIso(d1, m1, y), end = validIso(d2, m2, yEnd);
      if (!start || !end) continue;
      if (stayWindows.some(w => w && w.from && w.to && start >= w.from && end <= w.to)) {
        hits.push({ from: start, to: end, conflict: false });
      }
    }
    return hits.length === 1 ? hits[0] : null;
  }
  function parseFlexibleDateSpans(source, defaultYear = null, stayWindows = null, seqState = null) {
    const s = normalizeViDateText(source);
    const spans = [];
    const used = [];
    const effStayWindows = filterStayWindowsForYear(stayWindows, defaultYear);
    const range = /(?<!\d)(\d{1,2})(?:[/.](\d{1,2})(?:[/.](20\d{2}|2\d|3\d))?)?\s*(?:-|đến|tới|to)\s*(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|2\d|3\d)(?!\d)/giu;
    let m;
    while ((m = range.exec(s))) {
      const y = expandYear(m[6]), mEnd = +m[5], mStart = +(m[2] || mEnd);
      const yStart = m[3] ? expandYear(m[3]) : (m[2] && mStart > mEnd ? y - 1 : y);
      const end = validIso(+m[4], mEnd, y), start = validIso(+m[1], mStart, yStart);
      if (start && end) {
        spans.push({ from: start, to: end, conflict: start > end });
        if (seqState) { seqState.lastYear = y; seqState.lastMonth = mEnd; }
      }
      used.push([m.index, range.lastIndex]);
    }
    const shortRange = /(?<![\d/.])(\d{1,2})(?:[/.](\d{1,2}))?(?![/.]\d)\s*(?:-|đến|tới|to)\s*(\d{1,2})[/.](\d{1,2})(?![/.]\d)/giu;
    while ((m = shortRange.exec(s))) {
      if (used.some(([l, u]) => m.index >= l && m.index < u)) continue;
      const d1 = +m[1], m2 = +m[4], m1 = m[2] ? +m[2] : m2, d2 = +m[3];
      if (d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31 || m1 < 1 || m1 > 12 || m2 < 1 || m2 > 12 || (!m[2] && d2 < d1)) continue;
      let resolved = fitYearlessSpanToWindows(d1, m1, d2, m2, effStayWindows);
      if (!resolved) {
        let yStart = defaultYear;
        if (!yStart && seqState && seqState.lastYear) {
          yStart = (m1 < seqState.lastMonth) ? seqState.lastYear + 1 : seqState.lastYear;
        }
        if (yStart) {
          const yEnd = (m2 < m1 || (m2 === m1 && d2 < d1)) ? yStart + 1 : yStart;
          const start = validIso(d1, m1, yStart), end = validIso(d2, m2, yEnd);
          if (start && end) resolved = { from: start, to: end, conflict: false };
        }
      }
      if (resolved) {
        spans.push(resolved);
        if (seqState) { seqState.lastYear = Number(resolved.to.slice(0, 4)); seqState.lastMonth = Number(resolved.to.slice(5, 7)); }
        used.push([m.index, shortRange.lastIndex]);
      }
    }
    const nowOrUntil = /(?:(?:từ\s+nay|nay|hiện\s*tại|now)\s*(?:-|đến|tới|to)\s*(?:hết\s*)?|(?:hiệu\s*lực\s*(?:đến|tới)|áp\s*dụng\s*(?:đến|tới)|đến\s*(?:hết)?|tới\s*(?:hết)?|until|through)\s*(?:ngày\s*)?)(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|2\d|3\d)(?!\d)/giu;
    while ((m = nowOrUntil.exec(s))) {
      if (used.some(([l, u]) => m.index >= l && m.index < u)) continue;
      const yy = expandYear(m[3]), end = validIso(+m[1], +m[2], yy), start = validIso(1, 1, Math.min(yy, 2026));
      if (start && end && start <= end) {
        spans.push({ from: start, to: end, conflict: false });
        if (seqState) { seqState.lastYear = yy; seqState.lastMonth = +m[2]; }
        used.push([m.index, nowOrUntil.lastIndex]);
      }
    }
    const mRange = /(?:THANG|T)\s*(\d{1,2})\s*(?:-|DEN|TOI|TO)\s*(?:THANG|T)?\s*(\d{1,2})(?:\s*(?:NAM|[/.]|,|\()\s*(20\d{2}|2\d|3\d)\)?)?(?!\d)/g;
    const sNormLine = norm(s);
    while ((m = mRange.exec(sNormLine))) {
      const mo1 = +m[1], mo2 = +m[2], yy = m[3] ? expandYear(m[3]) : defaultYear;
      if (yy && mo1 >= 1 && mo1 <= 12 && mo2 >= 1 && mo2 <= 12 && mo1 <= mo2) {
        const lastDay = new Date(Date.UTC(yy, mo2, 0)).getUTCDate();
        const start = validIso(1, mo1, yy), end = validIso(lastDay, mo2, yy);
        if (start && end) {
          spans.push({ from: start, to: end, conflict: false });
          if (seqState) { seqState.lastYear = yy; seqState.lastMonth = mo2; }
        }
      }
    }
    const exact = /(?<!\d)(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|2\d|3\d)(?!\d)/g;
    while ((m = exact.exec(s))) {
      if (used.some(([l, u]) => m.index >= l && m.index < u)) continue;
      const yy = expandYear(m[3]);
      const dt = validIso(+m[1], +m[2], yy);
      if (dt) {
        spans.push({ from: dt, to: dt, conflict: false });
        if (seqState) { seqState.lastYear = yy; seqState.lastMonth = +m[2]; }
        used.push([m.index, exact.lastIndex]);
      }
    }
    const shortSingle = /(?<![\d/.])(\d{1,2})[/.](\d{1,2})(?![/.]\d)/g;
    while ((m = shortSingle.exec(s))) {
      if (used.some(([l, u]) => m.index >= l && m.index < u)) continue;
      const d1 = +m[1], m1 = +m[2];
      if (d1 < 1 || d1 > 31 || m1 < 1 || m1 > 12) continue;
      let resolved = fitYearlessSpanToWindows(d1, m1, d1, m1, effStayWindows);
      if (!resolved) {
        let yStart = defaultYear;
        if (!yStart && seqState && seqState.lastYear) {
          yStart = (m1 < seqState.lastMonth) ? seqState.lastYear + 1 : seqState.lastYear;
        }
        if (yStart) {
          const dt = validIso(d1, m1, yStart);
          if (dt) resolved = { from: dt, to: dt, conflict: false };
        }
      }
      if (resolved) {
        spans.push(resolved);
        if (seqState) { seqState.lastYear = Number(resolved.to.slice(0, 4)); seqState.lastMonth = Number(resolved.to.slice(5, 7)); }
        used.push([m.index, shortSingle.lastIndex]);
      }
    }
    const seen = new Set();
    return spans.filter(sp => {
      const k = sp.from + '..' + sp.to + ':' + sp.conflict;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  const BLACKOUT_MARKER_RE = /(?:không\s+áp\s+dụng(?:\s+cho)?(?:\s+trong)?(?:\s+(?:giai\s+đoạn|các\s+đêm|các\s+ngày|đêm|dịp|kỳ|ngày|từ|lễ|tết))*|ngoại\s+trừ(?:\s+(?:giai\s+đoạn|các\s+đêm|các\s+ngày|dịp|ngày))?|loại\s+trừ(?:\s+(?:giai\s+đoạn|các\s+đêm|các\s+ngày|dịp|ngày))?|trừ\s+(?:giai\s+đoạn|các\s+đêm|các\s+ngày|dịp|ngày)|ngày\s+loại\s+trừ|giai\s+đoạn\s+loại\s+trừ|blackout(?:\s*dates?)?|stop[\s-]*sell|dừng\s+bán|ngưng\s+bán|except|excluding)\b/giu;
  function extractSemanticBlackouts(text, opts = {}) {
    const fallbackYear = typeof opts === 'number' ? opts : (opts?.fallbackYear ?? null);
    const stayWindows = Array.isArray(opts) ? opts : (opts?.stayWindows ?? null);
    const out = [];
    const seen = new Set();
    for (const rawLine of String(text ?? '').split(/\r?\n/)) {
      const line = normalizeViDateText(rawLine);
      if (!line.trim()) continue;
      BLACKOUT_MARKER_RE.lastIndex = 0;
      const matches = [...line.matchAll(BLACKOUT_MARKER_RE)];
      for (let i = 0; i < matches.length; i++) {
        const idx = matches[i].index;
        const nextIdx = i + 1 < matches.length ? matches[i + 1].index : line.length;
        const leftPart = line.slice(0, idx);
        let endIdx = nextIdx;
        const subRight = line.slice(idx, nextIdx);
        if (leftPart.lastIndexOf('(') > leftPart.lastIndexOf(')')) {
          const closePos = subRight.indexOf(')');
          if (closePos >= 0) endIdx = idx + closePos + 1;
        }
        const leftWins = parseFlexibleDateSpans(leftPart, fallbackYear, stayWindows);
        const spans = parseFlexibleDateSpans(line.slice(idx, endIdx), fallbackYear, leftWins.length ? leftWins : stayWindows);
        for (const sp of spans) {
          if (!sp || sp.conflict) continue;
          const k = sp.from + '..' + sp.to;
          if (!seen.has(k)) { seen.add(k); out.push(sp); }
        }
      }
    }
    return out;
  }
  function parseRateColumnCondition(colLabel) {
    const s = norm(normalizeViDateText(colLabel || '')).replace(/\s+/g, ' ');
    if (!s) return { minRooms: null, maxRooms: null, minLeadDays: null, maxLeadDays: null, mode: 'AND', hasCondition: false };
    let minRooms = null, maxRooms = null, minLeadDays = null, maxLeadDays = null;
    const mRoomRange = /(?:TU\s*)?(\d{1,2})\s*(?:-|DEN|TO)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)\b/.exec(s);
    const mRoomUnder = /(?:DUOI|UNDER|<)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)\b/.exec(s);
    const mRoomMax = /(?:TOI\s*DA|<=)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)\b|\b(\d{1,2})\s*(?:PHONG|ROOMS?)\s*TRO\s*XUONG\b/.exec(s);
    const mRoomMin = /(?:TU|IT\s*NHAT|TOI\s*THIEU|AT\s*LEAST|>=)\s*(\d{1,2})\s*(?:PHONG|ROOMS?)(?!\s*TRO\s*XUONG)\b|\b(\d{1,2})\s*(?:PHONG|ROOMS?)\s*TRO\s*LEN\b/.exec(s);
    if (mRoomRange) {
      minRooms = Number(mRoomRange[1]);
      maxRooms = Number(mRoomRange[2]);
    } else {
      if (mRoomUnder) maxRooms = Math.max(1, Number(mRoomUnder[1]) - 1);
      else if (mRoomMax) maxRooms = Number(mRoomMax[1] || mRoomMax[2]);
      if (mRoomMin) minRooms = Number(mRoomMin[1] || mRoomMin[2]);
    }
    const mLeadRange = /(?:DAT(?:\s*TU)?|TRONG\s*VONG|BOOK(?:ING)?)?\s*(\d{1,3})\s*(?:-|DEN|TO)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\s*(?:TRUOC|BEFORE)\b|(?:DAT\s*TRUOC)\s*(\d{1,3})\s*(?:-|DEN|TO)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\b/.exec(s);
    if (mLeadRange) {
      minLeadDays = Number(mLeadRange[1] ?? mLeadRange[3]);
      maxLeadDays = Number(mLeadRange[2] ?? mLeadRange[4]);
    } else {
      const hasBookingCue = /\b(?:DAT|TRUOC|SOM|EARLY|ADVANCE|CHECK[\s-]*IN|NGAY\s*DEN|ARRIVAL)\b/.test(s);
      const mLeadUnder = hasBookingCue ? /(?:DAT(?:\s*TRUOC)?\s*(?:DUOI|<)|(?:DUOI|<))\s*(\d{1,3})\s*(?:NGAY|DAYS?)\b/.exec(s) : null;
      const mLeadMax = /(?:TRONG\s*VONG|TOI\s*DA|<=)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\s*(?:TRUOC|BEFORE)\b/.exec(s);
      const mLeadMin1 = /(?:DAT\s*(?:SOM\s*)?(?:DAT\s*)?TRUOC(?:\s*(?:IT\s*NHAT|TOI\s*THIEU|TU|>=))?|EARLY\s*BIRD(?:\s*TRUOC)?)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\b/.exec(s);
      const mLeadMin2 = /(?:IT\s*NHAT|TOI\s*THIEU|TU|AT\s*LEAST|>=)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\s*(?:TRUOC|BEFORE)\b/.exec(s);
      if (mLeadUnder) { minLeadDays = 0; maxLeadDays = Math.max(0, Number(mLeadUnder[1]) - 1); }
      else if (mLeadMax) { minLeadDays = 0; maxLeadDays = Number(mLeadMax[1]); }
      if (mLeadMin1) minLeadDays = Number(mLeadMin1[1]);
      else if (mLeadMin2) minLeadDays = Number(mLeadMin2[1]);
    }
    const hasRoom = minRooms !== null || maxRooms !== null;
    const hasLead = minLeadDays !== null || maxLeadDays !== null;
    const hasCondition = hasRoom || hasLead;
    const mode = /\b(?:HOAC|OR)\b/.test(s) ? 'OR' : 'AND';
    return { minRooms, maxRooms, minLeadDays, maxLeadDays, mode, hasCondition };
  }

  function stripBlackoutClausesForRule_(raw) {
    const out = [];
    for (const rawLine of String(raw ?? '').split(/\r?\n/)) {
      const line = normalizeViDateText(rawLine);
      if (!line.trim()) continue;
      BLACKOUT_MARKER_RE.lastIndex = 0;
      const matches = [...line.matchAll(BLACKOUT_MARKER_RE)];
      if (!matches.length) { out.push(line); continue; }
      let cursor = 0;
      const keep = [];
      for (let i = 0; i < matches.length; i++) {
        const idx = matches[i].index;
        const nextIdx = i + 1 < matches.length ? matches[i + 1].index : line.length;
        const leftPart = line.slice(cursor, idx);
        if (leftPart) keep.push(leftPart);
        let endIdx = nextIdx;
        if (leftPart.lastIndexOf('(') > leftPart.lastIndexOf(')')) {
          const closePos = line.slice(idx, nextIdx).indexOf(')');
          if (closePos >= 0) endIdx = idx + closePos + 1;
        }
        cursor = endIdx;
      }
      if (cursor < line.length) keep.push(line.slice(cursor));
      out.push(keep.join(' '));
    }
    return out.join(' ');
  }

  function parseStayNightsRule(colLabel) {
    const pos = stripBlackoutClausesForRule_(colLabel || '');
    const s = norm(pos)
      .replace(/\b\d{1,2}\s*N\s*\d{1,2}\s*D\b/g, ' ')
      .replace(/\(\s*\d{1,2}\s*(?:DEM|NIGHTS?)\s*\)(?=\s*$)/g, (m) => {
        // Keep standalone "(2 đêm)" / "(3 đêm)" if it's a rate-tier cue, not attached to a blackout date range
        return m;
      })
      .replace(/\s+/g, ' ')
      .trim();
    if (!s) return null;

    // 1. Explicit MINIMUM stay rules ("từ 3 đêm", "từ 3 đêm trở lên", "tối thiểu 3 đêm", "ít nhất 3 đêm", ">= 3 đêm", "3+ đêm", "3 đêm trở lên", "min 3 nights")
    const minPatterns = [
      /(?:TU|TOI\s*THIEU|IT\s*NHAT|MIN(?:IMUM)?(?:\s*STAY)?|AT\s*LEAST|FROM|>=)\s*0?(\d{1,2})\s*\+?\s*(?:DEM|NIGHTS?)(?:\s*(?:LIEN\s*TIEP|CONSECUTIVE))?(?:\s*TRO\s*LEN|\s*OR\s*MORE)?\b/,
      /\b0?(\d{1,2})\s*\+\s*(?:DEM|NIGHTS?)\b/,
      /\b0?(\d{1,2})\s*(?:DEM|NIGHTS?)(?:\s*(?:LIEN\s*TIEP|CONSECUTIVE))?\s*(?:TRO\s*LEN|OR\s*MORE|\+)/
    ];
    for (const rx of minPatterns) {
      const m = rx.exec(s);
      if (m) {
        const n = Number(m[1]);
        if (Number.isSafeInteger(n) && n >= 1 && n <= 31) {
          return { kind: 'min', minNights: n };
        }
      }
    }

    // 2. Explicit EXACT stay rules ("1 đêm", "2 đêm liên tiếp", "3 đêm liên tiếp", "ở 2 đêm", "2 consecutive nights")
    const exactPatterns = [
      /(?:^|[\s(·•|–—:,-])(?:O|LUU\s*TRU|STAY|AP\s*DUNG(?:\s*CHO)?|GIA)?\s*0?(\d{1,2})\s*(?:DEM|NIGHTS?)\s*(?:LIEN\s*TIEP|CONSECUTIVE)\b/,
      /(?:^|[\s(·•|–—:,-])(?:O|LUU\s*TRU|STAY|AP\s*DUNG(?:\s*CHO)?)\s*0?(\d{1,2})\s*(?:DEM|NIGHTS?)\b(?!\s*(?:TRO\s*LEN|TRO\s*XUONG|OR\s*MORE|\+))/,
      /(?:^|[\s(·•|–—:,-])0?(\d{1,2})\s*(?:DEM|NIGHTS?)\b(?!\s*(?:TRO\s*LEN|TRO\s*XUONG|OR\s*MORE|\+))/
    ];
    for (const rx of exactPatterns) {
      const m = rx.exec(s);
      if (m) {
        const prefix = s.slice(0, m.index).trim();
        if (/\/$/.test(prefix)) continue;
        const n = Number(m[1]);
        if (Number.isSafeInteger(n) && n >= 1 && n <= 31) {
          return { kind: 'exact', nights: n };
        }
      }
    }
    return null;
  }

  const isPolicyStatementHeading = (rawText) => {
    const s = norm(rawText || '').replace(/\s+/g, ' ').trim();
    if (!s) return false;
    if (/^(?:CHUONG\s+TRINH\s+DICH\s+VU\s+BAO\s+GOM|CHUONG\s+TRINH\s+(?:BAO\s+GOM|CHINH\s+SACH|UU\s+DAI\s+VA\s+CHINH\s+SACH)|DICH\s+VU\s+BAO\s+GOM(?:\s+VA\s+CHINH\s+SACH)?|CHINH\s+SACH(?:\s+NHU\s+HD|\s+NHU\s+HOP\s+DONG|\s+BAO\s+GOM|\s+AP\s+DUNG|\s+CHUNG|\s+HUY|\s+TRE\s+EM|\s+PHU\s+THU|\s+HOAN\s+HUY))\b/.test(s)) {
      return true;
    }
    if (/\b(?:DICH\s+VU\s+BAO\s+GOM\s+VA\s+CHINH\s+SACH|CHINH\s+SACH\s+NHU\s+(?:HD|HOP\s+DONG))\b/.test(s) && !/\b(?:BANG\s+GIA|GIA\s+PHONG|PROMO(?:TION)?|COMMIT(?:MENT)?|PACKAGE|COMBO)\b/.test(s)) {
      return true;
    }
    return false;
  };

  const detectedProgram = (head, row) => {
    if (isPolicyStatementHeading(head)) return null;
    const cleanHead = String(head || '')
      .replace(/^(?:(?:[IVX]+|\d+)[.)]\s*|PHAN\s+\d+\s*[:–—-]\s*)/, '')
      .replace(/^CHUONG\s+TRINH\s+(?:GIA\s+)?/, '')
      .trim();
    if (isPolicyStatementHeading(cleanHead)) return null;
    if (/^COMMIT\s*\/\s*TOP ACCOUNT$/.test(cleanHead) && row.filter(c=>c.text.trim()).length === 1) return 'placeholder';
    if (/^(?:(?:BANG GIA\s+|GIA PHONG\s+|GIA\s+)?(?:PROMO\b|PROMOTION\b|CTKM\b|OPENING OFFER\b|SPECIAL OFFER\b))/.test(cleanHead)) return 'promo';
    if (/(?:^|[-–—:|]\s*)(?:BANG GIA\s+|GIA PHONG\s+)?(?:PROMO\b|PROMOTION\b)\s*20\d\d\b/.test(cleanHead)) return 'promo';
    if (/^(?:(?:BANG GIA\s+|GIA PHONG\s+|GIA\s+)?(?:HOP DONG\b|CONTRACT RATES\b)|CHUONG TRINH BANG GIA 20\d\d\b)/.test(cleanHead)) return 'contract';
    if (/(?:^|[-–—:|]\s*)(?:BANG GIA\s+|GIA PHONG\s+)?(?:HOP DONG|CONTRACT)\s*20\d\d\b/.test(cleanHead)) return 'contract';
    if (/^(?:(?:BANG GIA\s+|GIA PHONG\s+|GIA\s+)?COMMIT(?:MENT)?\b)/.test(cleanHead)) return 'commit';
    if (/(?:^|[-–—:|]\s*)(?:BANG GIA\s+|GIA PHONG\s+)?COMMIT(?:MENT)?\s*20\d\d\b/.test(cleanHead)) return 'commit';
    if (/^(?:COMBO\b|PACKAGE\b|GOI PHONG\b)/.test(cleanHead)) return 'package';
    if (/^BANG GIA 20\d\d\b/.test(cleanHead)) return 'untyped';
    return null;
  };
  function classify(s) {
    if (isPolicyStatementHeading(s)) return /\b(?:BAO\s+GOM|DICH\s+VU\s+BAO\s+GOM)\b/.test(s) ? 'includes' : 'terms';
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
  function extractActiveHiddenPriceRowNumbers(input = {}, maybeRowGroups = null) {
    const isArrayInput = Array.isArray(input);
    const metaList = isArrayInput
      ? input
      : (Array.isArray(input?.rowMetadata)
        ? input.rowMetadata
        : (Array.isArray(input?.rows)
          ? input.rows.map((r) => (r && typeof r === 'object' && !Array.isArray(r) ? r : {}))
          : []));
    const groups = isArrayInput
      ? (Array.isArray(maybeRowGroups) ? maybeRowGroups : [])
      : (Array.isArray(input?.rowGroups) ? input.rowGroups : []);

    const groupedZeroBased = new Set();
    for (const grp of groups) {
      if (!grp || typeof grp !== 'object') continue;
      const range = grp.range && typeof grp.range === 'object' ? grp.range : grp;
      const dim = String(range.dimension || grp.dimension || 'ROWS').trim().toUpperCase();
      if (dim && dim !== 'ROWS') continue;
      const depthRaw = grp.depth !== undefined ? Number(grp.depth) : undefined;
      if (depthRaw !== undefined && (!Number.isFinite(depthRaw) || depthRaw <= 0)) continue;
      const startIdx = Number(range.startIndex);
      const endIdx = Number(range.endIndex);
      if (!Number.isFinite(startIdx) || !Number.isFinite(endIdx) || endIdx <= startIdx) continue;
      const safeStart = Math.max(0, Math.floor(startIdx));
      const safeEnd = Math.floor(endIdx);
      for (let r = safeStart; r < safeEnd; r += 1) {
        groupedZeroBased.add(r);
      }
    }

    const activeHiddenSet = new Set();
    const groupedRowSet = new Set();
    const filterHiddenSet = new Set();

    for (const r of groupedZeroBased) {
      groupedRowSet.add(r + 1);
    }

    for (let r = 0; r < metaList.length; r += 1) {
      const meta = metaList[r];
      if (!meta || typeof meta !== 'object') continue;
      const rowNum = r + 1;
      const metaDepth = Number(meta.depth ?? meta.rowGroupDepth ?? 0);
      const isInRowGroup = groupedZeroBased.has(r) || (Number.isFinite(metaDepth) && metaDepth > 0);
      if (isInRowGroup) {
        groupedRowSet.add(rowNum);
      }
      if (meta.hiddenByFilter === true) {
        filterHiddenSet.add(rowNum);
      }
      if (meta.hiddenByUser === true && meta.hiddenByFilter !== true && !isInRowGroup) {
        activeHiddenSet.add(rowNum);
      }
    }

    const sortAsc = (a, b) => a - b;
    return {
      activeHiddenRows: Array.from(activeHiddenSet).sort(sortAsc),
      groupedCollapsedRows: Array.from(groupedRowSet).sort(sortAsc),
      filterHiddenRows: Array.from(filterHiddenSet).sort(sortAsc)
    };
  }

  function extractCellPriceNumber(c) {
    if (!c) return null;
    if (Number.isSafeInteger(c.number) && c.number >= 100000 && c.number <= 100000000) return c.number;
    if (c.number !== null && c.number !== undefined) return null;
    const raw = String(c.text || '').trim();
    if (!raw) return null;
    const cleaned = raw.replace(/(?:vnđ|vnd|đ|d)\s*$/iu, '').trim();
    if (!/^\d{1,3}(?:[.,]\d{3}){1,2}$/.test(cleaned)) return null;
    const val = Number(cleaned.replace(/[.,]/g, ''));
    return Number.isSafeInteger(val) && val >= 100000 && val <= 100000000 ? val : null;
  }

  function extractRawMarketInfo(text) {
    const raw = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!raw) return { market: '', marketCode: '', rawMarketLabel: '', marketLabel: '' };
    const segments = raw
      .split(/\s*[·•|–—\n]\s*|\s+-\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const orderedCandidates = segments.length ? [...segments, raw] : [raw];
    const specificRules = [
      { code: 'korea', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:hàn\s*quốc|korean?(?:\s*market)?)/iu },
      { code: 'china', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:trung\s*quốc|chinese(?:\s*market)?)/iu },
      { code: 'taiwan', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:đài\s*loan|taiwan(?:ese)?(?:\s*market)?)/iu },
      { code: 'japan', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:nhật\s*bản|japanese(?:\s*market)?)/iu },
      { code: 'india', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:ấn\s*độ|indian?(?:\s*market)?)/iu },
      { code: 'other_markets', coarse: 'inbound', rx: /(?:tất\s*cả\s*)?(?:các\s*)?thị\s*trường\s*khác|(?:all\s*)?other\s*markets?/iu },
      { code: 'domestic', coarse: 'domestic', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:quốc\s*tịch\s*)?(?:việt\s*nam|nội\s*địa|khách\s*việt)|domestic(?:\s*market)?|local\s*market/iu },
      { code: 'inbound', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:quốc\s*tế|nước\s*ngoài)|inbound(?:\s*market)?|international(?:\s*market)?|foreign(?:ers?)?|expats?/iu }
    ];
    for (const seg of orderedCandidates) {
      const segNorm = norm(seg);
      const hasDom = /\b(?:NOI\s*DIA|VIET\s*NAM|QUOC\s*TICH\s*VIET\s*NAM|KHACH\s*VIET|DOMESTIC|LOCAL\s*MARKET)\b/.test(segNorm);
      const hasInb = /\b(?:CAC\s*THI\s*TRUONG\s*KHAC|THI\s*TRUONG\s*KHAC|OTHER\s*MARKETS?|ALL\s*OTHER\s*MARKETS?|QUOC\s*TE|NUOC\s*NGOAI|INBOUND|FOREIGN(?:ER)?|INTERNATIONAL|EXPATS?|KOREAN?|CHINESE|TAIWAN(?:ESE)?|JAPANESE|INDIAN?|HAN\s*QUOC|TRUNG\s*QUOC|DAI\s*LOAN|NHAT\s*BAN|AN\s*DO)\b/.test(segNorm);
      if (hasDom && hasInb) continue;
      for (const rule of specificRules) {
        const m = rule.rx.exec(seg);
        if (m) {
          const rawLabel = String(m[0] || '').replace(/^[:–—-\s]+|[:–—-\s]+$/g, '').trim();
          const marketLabel = rule.coarse === 'domestic'
            ? 'Nội địa'
            : (rule.code === 'other_markets' ? 'Các thị trường khác / Inbound' : (rawLabel || 'Inbound'));
          return {
            market: rule.coarse,
            marketCode: rule.code,
            rawMarketLabel: rawLabel || marketLabel,
            marketLabel
          };
        }
      }
    }
    return { market: '', marketCode: '', rawMarketLabel: '', marketLabel: '' };
  }

  const STOP_SALE_CUE_RE = /\b(?:STOP[\s-]*SELL|STOP[\s-]*SALE|DUNG\s*BAN|NGUNG\s*BAN|HET\s*PHONG|FULL\s*PHONG|SOLD\s*OUT|CLOSE[\s-]*OUT)\b/;
  const VILLA_SCOPE_RE = /\b(?:VILLA|VILLAS|BIET\s*THU|POOL\s*VILLA|BEACHFRONT\s*VILLA|GARDEN\s*VILLA|OCEAN\s*VILLA)\b/;

  function normalizeRoomMatcherToken(raw) {
    return norm(raw)
      .replace(/\([^)]*\)/g, ' ')
      .replace(/[^A-Z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function extractStopSalesFromText(text, {
    hotelId = '',
    programId = '',
    knownRooms = [],
    defaultYear = null,
    stayWindows = null,
    defaultScope = 'hotel'
  } = {}) {
    const out = [];
    const seen = new Set();
    const roomKeys = (Array.isArray(knownRooms) ? knownRooms : [])
      .map((r) => ({ raw: String(r || '').trim(), key: normalizeRoomMatcherToken(r) }))
      .filter((x) => x.key && x.key.length >= 3);

    for (const rawLine of String(text ?? '').split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const folded = norm(trimmed);
      if (!STOP_SALE_CUE_RE.test(folded)) continue;
      const spans = parseFlexibleDateSpans(trimmed, defaultYear, stayWindows);
      const validSpans = spans.filter((sp) => sp && !sp.conflict && sp.from && sp.to);
      if (!validSpans.length) continue;

      const matchedPatterns = [];
      for (const rk of roomKeys) {
        if (normalizeRoomMatcherToken(trimmed).includes(rk.key)) {
          matchedPatterns.push(rk.key);
        }
      }

      let roomTypeScope = 'all';
      const hasVillaCue = VILLA_SCOPE_RE.test(folded);
      if (hasVillaCue) {
        const brMatch = /\b(\d)\s*(?:PN|PHONG\s*NGU|BR|BEDROOM|BEDROOMS)\b/.exec(folded);
        if (brMatch) {
          roomTypeScope = 'room_specific';
          const n = brMatch[1];
          matchedPatterns.push(`${n}pn villa`, `villa ${n}pn`, `${n} bedroom villa`, `${n}br villa`, `${n} bedroom pool villa`, `${n}pn pool villa`);
        } else if (!matchedPatterns.length || /\b(?:TAT\s*CA|ALL|CAC\s*HANG)\s*(?:CAC\s*HANG\s*)?(?:VILLA|BIET\s*THU)\b/.test(folded) || /\bVILLAS?\b/.test(folded)) {
          roomTypeScope = 'villa';
          matchedPatterns.push('villa', 'biet thu');
        } else {
          roomTypeScope = 'room_specific';
        }
      } else if (matchedPatterns.length) {
        roomTypeScope = 'room_specific';
      } else {
        const explicitRoomMatch = /(?:STOP[\s-]*(?:SELL|SALE)|DUNG\s*BAN|NGUNG\s*BAN|HET\s*PHONG|FULL\s*PHONG)\s*(?:HANG\s*(?:PHONG\s*)?|PHONG\s*)?([A-Z0-9][A-Z0-9\s/-]{2,36}?)(?=\s+(?:TU|FROM|NGAY|GIAI\s*DOAN|\d{1,2}[/.]\d{1,2})|$)/.exec(folded);
        if (explicitRoomMatch) {
          const cand = normalizeRoomMatcherToken(explicitRoomMatch[1]);
          if (cand && !/^(?:TOAN\s*(?:BO|KHACH\s*SAN|KS|RESORT)|ALL|TAT\s*CA|PHONG|KHACH\s*SAN|CHUONG\s*TRINH)$/.test(cand)) {
            roomTypeScope = 'room_specific';
            matchedPatterns.push(cand);
          }
        }
      }

      const uniquePatterns = [...new Set(matchedPatterns.filter(Boolean))];
      const scope = uniquePatterns.length ? 'room' : (programId ? 'program' : defaultScope);

      for (const sp of validSpans) {
        const dedupeKey = `${programId}|${scope}|${roomTypeScope}|${uniquePatterns.join(',')}|${sp.from}..${sp.to}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        out.push({
          hotelId: String(hotelId || ''),
          programId: String(programId || ''),
          scope,
          roomTypeScope,
          roomPatterns: uniquePatterns,
          fromDate: sp.from,
          toDate: sp.to,
          rawText: trimmed,
          reason: 'Dừng bán (Stop Sale) theo thông báo KS'
        });
      }
    }
    return out;
  }

  function parse(input) {
    if (!input || !Number.isInteger(input.gid) || input.gid < 0 || input.hidden || !Array.isArray(input.rows) || !input.rows.every(Array.isArray)) throw Error('Tab không hợp lệ hoặc đã ẩn.');
    if (input.rows.length > 350 || input.rows.some(r => r.length > 32)) throw Error('Tab lớn hơn giới hạn bản thử.');
    const hasRowVisibilityMeta = Array.isArray(input.rowMetadata) || Array.isArray(input.rowGroups);
    const hiddenRowAudit = hasRowVisibilityMeta
      ? extractActiveHiddenPriceRowNumbers({ rowMetadata: input.rowMetadata, rowGroups: input.rowGroups })
      : null;
    const activeHiddenRowSet = new Set(hiddenRowAudit ? hiddenRowAudit.activeHiddenRows : []);
    const rows = input.rows.map(r => r.map((c,i) => {
      if(!c || typeof c.text !== 'string') throw Error('Ô thiếu trường text.');
      const links = Array.isArray(c.links) ? c.links.map(safeLink).filter(Boolean) : [];
      return { column:col(i), text:c.text, number:Number.isFinite(c.number)?c.number:null, links:[...new Set(links)] };
    }));
    const merges = [...new Set(input.merges || [])].sort();
    const key = input.gid;
    const prelude = rows.slice(0,10).map((items,i)=>({row:i+1,items:items.filter(c=>c.text.trim())})).filter(r=>r.items.length);
    let current=null, section=null, matrix=null, lastMatrix=null;
    const programs=[], warnings=[], placeholders=[];
    const addProgram=(kind,row,label)=>{
      const p={id:key+':'+row, kind, headerRow:row, label, prices:[], stopSales:[], slots:Object.fromEntries(defs.map(([k,lbl])=>[k,{label:lbl,rows:[]}]))};
      programs.push(p); current=p; section=null; matrix=null; lastMatrix=null; return p;
    };
    const push=(k,r)=>{ if(current) current.slots[k].rows.push({row:r+1, cells:rows[r].filter(c=>c.text.trim()||c.number!==null)}); };
    for(let r=10;r<rows.length;r++) {
      if (activeHiddenRowSet.has(r + 1)) continue;
      const row=rows[r], text=txt(rows,r,0), h=first(text), pr=detectedProgram(h,row);
      if (!row.some(c=>c.text.trim()||c.number!==null)) {section=null;matrix=null;continue;}
      if(pr==='placeholder'){placeholders.push({kind:'commit',row:r+1,label:text});section=null;matrix=null;lastMatrix=null;continue;}
      if(pr){ addProgram(pr,r+1,text); if(['contract','promo','commit','package'].includes(pr))push(pr,r);continue; }
      if (/^(?:HANG PHONG|LOAI PHONG|ROOM (?:TYPE|CATEGORY))(?:\s*(?:\/|\(|[-–—:])\s*[^0-9\n]{1,40}\)?)?(?:\s*[:–—-])?$/.test(h)) {
        if(!current)addProgram('untyped',r+1,'Bảng giá trước tiêu đề chương trình');
        matrix={headerRows:[r+1],columns:[],rows:[]}; lastMatrix=matrix; current.prices.push(matrix); section=null; push('rooms',r); continue;
      }
      if(!current) { addProgram('untyped',r+1,'Cụm nguồn chưa nhận diện tên chương trình'); warnings.push('Có cụm trước tiêu đề chương trình: dòng '+(r+1)); }
      const k=classify(h);
      const targetMatrix = matrix || (!section && !k ? lastMatrix : null);
      if (targetMatrix && !k) {
        const pc=row.slice(1)
          .map(c=>({ ...c, resolvedNumber: extractCellPriceNumber(c) }))
          .filter(c=>c.resolvedNumber !== null);
        const sc=row.slice(1).filter(c=>extractCellPriceNumber(c)===null&&/\b(?:CASE\s*BY\s*CASE|AP\s*GIA\s*HOP\s*DONG|THEO\s*GIA\s*HOP\s*DONG|STOP\s*SELL|STOP\s*SALE|DUNG\s*BAN|NGUNG\s*BAN|KHONG\s*AP\s*DUNG|LIEN\s*HE)\b/.test(norm(c.text)));
        if(text.trim() && (pc.length || sc.length)){
          matrix = targetMatrix;
          const rowOut={row:r+1,room:text,cells:pc.map(c=>({column:c.column,amount:c.resolvedNumber,source:c.column+(r+1)}))};
          if(sc.length){
            rowOut.specialCells=sc.map(c=>({
              column:c.column,
              amount:null,
              cellStatus:/\bCASE\s*BY\s*CASE\b/.test(norm(c.text))?'CASE_BY_CASE':(/\b(?:STOP\s*SELL|STOP\s*SALE|DUNG\s*BAN|NGUNG\s*BAN)\b/.test(norm(c.text))?'STOP_SELL':'NOT_APPLICABLE'),
              displayText:c.text.trim(),
              source:c.column+(r+1)
            }));
          }
          matrix.rows.push(rowOut);push('rooms',r);continue;
        }
        if(matrix && !matrix.rows.length&&matrix.headerRows.length<4 && !pc.length) {matrix.headerRows.push(r+1);push('period',r);continue;}
        matrix=null;
      }
      if(k) {section=k;matrix=null;lastMatrix=null;}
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
      return Array.from({length:maxLength},(_,c)=>{
        const labels=[...new Set(headerRows.map(n=>{
          const own=txt(rows,n-1,c);
          if(own)return own;
          const p=merges.map(a=>covering(a,{n,c})).find(Boolean);
          return p?txt(rows,p.r-1,p.c):'';
        }).filter(Boolean))];
        const joinedLabels = labels.join(' · ');
        const marketInfo = extractRawMarketInfo(joinedLabels);
        return {
          column: col(c),
          labels,
          stayNightsRule: parseStayNightsRule(joinedLabels),
          ...(marketInfo.market ? {
            market: marketInfo.market,
            marketCode: marketInfo.marketCode,
            rawMarketLabel: marketInfo.rawMarketLabel,
            marketLabel: marketInfo.marketLabel
          } : {})
        };
      });
    };
    const preludeText = prelude.flatMap(p => p.items.map(c => c.text)).join('\n');
    const preludeStayWindows = parseFlexibleDateSpans(preludeText, null, null);
    const allKnownRooms = [];
    for(const p of programs) {
      for(const m of p.prices) {
        m.columns=sourceHeaders(m);
        for (const rm of m.rows) {
          if (rm?.room) allKnownRooms.push(rm.room);
        }
      }
      p.prices=p.prices.filter(m=>m.rows.length);
      p.state='review_required';
      if(p.kind==='untyped')warnings.push('Chưa xác minh phạm vi chương trình ở dòng '+p.headerRow);
      if(!p.prices.length)warnings.push('Chưa nhận bảng giá phòng ở dòng '+p.headerRow);
    }

    const hotelStopSales = extractStopSalesFromText(preludeText, {
      hotelId: String(key),
      programId: '',
      knownRooms: allKnownRooms,
      stayWindows: preludeStayWindows,
      defaultScope: 'hotel'
    });
    const seenAllSs = new Set(hotelStopSales.map(s => `${s.programId}|${s.scope}|${s.roomPatterns.join(',')}|${s.fromDate}..${s.toDate}`));
    const pushUniqueSs = (target, item) => {
      const k2 = `${item.programId}|${item.scope}|${item.roomPatterns.join(',')}|${item.fromDate}..${item.toDate}`;
      if (seenAllSs.has(k2)) return;
      seenAllSs.add(k2);
      target.push(item);
    };
    for (const p of programs) {
      const progYears = [...String(p.label || '').matchAll(/\b(20\d{2})\b/g)].map(m => Number(m[1]));
      const progDefaultYear = progYears.length === 1 ? progYears[0] : null;
      const slotLines = ['inventory', 'notes', 'terms', 'period']
        .flatMap(sk => (p.slots?.[sk]?.rows || []).map(rw => rw.cells.map(c => c.text).filter(Boolean).join(' ')))
        .filter(Boolean)
        .join('\n');
      const progRooms = p.prices.flatMap(m => m.rows.map(rw => rw.room).filter(Boolean));
      const progExtracted = extractStopSalesFromText(slotLines, {
        hotelId: String(key),
        programId: p.id,
        knownRooms: progRooms.length ? progRooms : allKnownRooms,
        defaultYear: progDefaultYear,
        stayWindows: preludeStayWindows,
        defaultScope: 'program'
      });
      p.stopSales = [...progExtracted];
      // Also extract cell-level STOP_SELL from price matrices
      for (const m of p.prices) {
        const colByLetter = new Map((m.columns || []).map(c => [c.column, c]));
        for (const rw of m.rows) {
          for (const sc of (rw.specialCells || [])) {
            if (sc.cellStatus !== 'STOP_SELL') continue;
            const colDef = colByLetter.get(sc.column);
            const colText = (colDef?.labels || []).join(' ');
            const spans = parseFlexibleDateSpans(`${colText} ${sc.displayText || ''}`, progDefaultYear, preludeStayWindows);
            for (const sp of spans.filter(x => x && !x.conflict)) {
              const ssObj = {
                hotelId: String(key),
                programId: p.id,
                scope: 'room',
                roomTypeScope: VILLA_SCOPE_RE.test(norm(rw.room)) ? 'villa' : 'room_specific',
                roomPatterns: [normalizeRoomMatcherToken(rw.room)].filter(Boolean),
                fromDate: sp.from,
                toDate: sp.to,
                rawText: `${rw.room}: ${sc.displayText || 'Stop Sale'} (${colText})`.trim(),
                reason: 'Dừng bán (Stop Sale) theo thông báo KS'
              };
              p.stopSales.push(ssObj);
            }
          }
        }
      }
      for (const ss of p.stopSales) {
        const hotelScopedSs = ss.scope === 'room' ? { ...ss, programId: '' } : ss;
        pushUniqueSs(hotelStopSales, hotelScopedSs);
      }
    }

    return {schemaVersion,gid:key,title:String(input.title||''),hotelName:txt(rows,0,1)||String(input.title||''),
      source:{rows:rows.length,columns:Math.max(0,...rows.map(r=>r.length)),merges},prelude,programs,placeholders,
      stopSales: hotelStopSales,
      warnings:[...new Set(warnings)],priceMode:'reference_only',publishAllowed:false,
      ...(hiddenRowAudit ? { hiddenRowAudit } : {})};
  }
  return Object.freeze({
    parse,
    defs,
    schemaVersion,
    isPolicyStatementHeading,
    normalizeViDateText,
    parseFlexibleDateSpans,
    extractSemanticBlackouts,
    parseRateColumnCondition,
    parseStayNightsRule,
    extractActiveHiddenPriceRowNumbers,
    extractRawMarketInfo,
    extractStopSalesFromText
  });
})();
if (typeof module !== 'undefined' && module.exports) module.exports = TimesSheet;
