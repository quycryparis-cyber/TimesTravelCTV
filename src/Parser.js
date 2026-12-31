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
  function extractYearsFromText(raw) {
    const ys = [];
    const s = normalizeViDateText(raw);
    for (const m of s.matchAll(/\b(202[4-9]|203\d)\b/g)) ys.push(Number(m[1]));
    for (const m of s.matchAll(/(?<!\d)\d{1,2}[/.]\d{1,2}[/.](20\d{2}|2[4-9]|3\d)(?!\d)/g)) {
      ys.push(expandYear(m[1]));
    }
    return [...new Set(ys)];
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
  function splitDateContextSegments(rawNorm) {
    const nfc = String(rawNorm ?? '').normalize('NFC');
    const rawLines = nfc.split(/\r?\n/);
    const mergedBlocks = [];
    const hasDateHint = (s) => /(?:\d{1,2}[/.]\d{1,2}|\b(?:THANG|T)\s*\d{1,2}\b|\b(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEPT?|OCT|NOV|DEC)\b)/i.test(norm(s));
    const startsWithNewLabel = (s) => /^\s*(?:[•\-*+]\s*)?[A-Za-zÀ-ỹ][^:\n]{1,55}[:：]/.test(s)
      || /^\s*(?:thời\s*gian\s*(?:đặt|lưu\s*trú|ở)|booking\s*period|stay\s*period)\b/iu.test(s);

    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        mergedBlocks.push('');
        continue;
      }
      const prev = mergedBlocks.length ? mergedBlocks[mergedBlocks.length - 1] : '';
      const canMerge = Boolean(
        prev
        && hasDateHint(prev)
        && hasDateHint(trimmed)
        && !startsWithNewLabel(trimmed)
        && !/\.\s*$/.test(prev)
      );
      if (canMerge) {
        mergedBlocks[mergedBlocks.length - 1] = `${prev}; ${trimmed}`;
      } else {
        mergedBlocks.push(trimmed);
      }
    }

    const segments = [];
    for (const block of mergedBlocks) {
      if (!block) continue;
      // Split at sentence boundary (". <Letter>"), semicolon before new label ("; <Label>:"), or booking/stay boundary
      const parts = block
        .split(/(?<=\.)\s+(?=[A-ZÀ-Ỹa-zà-ỹ])|;\s+(?=[A-Za-zÀ-ỹ][^;:\n]{1,55}[:：])|(?=\b(?:thời\s*gian\s*(?:đặt|lưu\s*trú|ở)|booking\s*period|stay\s*period)\b)/iu)
        .map(s => s.trim())
        .filter(Boolean);
      segments.push(...parts);
    }
    return segments;
  }

  function parseFlexibleDateSpans(source, defaultYear = null, stayWindows = null, seqState = null) {
    const rawNorm = normalizeViDateText(source);
    if (!rawNorm.trim()) return [];
    const spans = [];
    const seq = seqState || { lastYear: null, lastMonth: 0 };
    const segments = splitDateContextSegments(rawNorm);

    const isWeekdayTokenNotMonth = (prefix, bodyText, hasExplicitYear, matchIdx, fullNorm) => {
      if (prefix !== 'T') return false;
      const before = fullNorm.slice(Math.max(0, matchIdx - 6), matchIdx);
      if (/(?:CN|CHU\s*NHAT)\s*[-/&,]\s*$/.test(before)) return true;
      const nums = [...String(bodyText || '').matchAll(/\d{1,2}/g)].map(x => Number(x[0]));
      if (!nums.length) return true;
      const allInWeekdayRange = nums.every(n => n >= 2 && n <= 7);
      const hasZeroPad = /\b0\d\b/.test(String(bodyText || ''));
      if (allInWeekdayRange && !hasZeroPad) {
        if (!hasExplicitYear) return true;
        if (nums.length === 2 && nums[0] >= 2 && nums[1] <= 7) return true;
      }
      return false;
    };

    for (let si = 0; si < segments.length; si++) {
      const s = segments[si];
      if (!s) continue;
      const used = [];
      const overlapsUsed = (a, b) => used.some(([l, u]) => a < u && b > l);
      const tokens = [];

      const segYears = extractYearsFromText(s);
      const remainingYears = segYears.length ? [] : extractYearsFromText(segments.slice(si + 1).join('\n'));
      const trailingYear = remainingYears.length === 1 && (!seq.lastYear || seq.lastYear === remainingYears[0])
        ? remainingYears[0]
        : null;
      const effDefaultYear = defaultYear ?? (segYears.length === 1 ? segYears[0] : trailingYear);
      const effStayWindows = filterStayWindowsForYear(stayWindows, effDefaultYear);

      let m;
      // 1. Explicit full ranges: dd[/mm[/yy|yyyy]] - dd/mm/(yy|yyyy)
      const range = /(?<!\d)(\d{1,2})(?:[/.](\d{1,2})(?:[/.](20\d{2}|2\d|3\d))?)?\s*(?:-|đến|tới|to)\s*(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|2\d|3\d)(?!\d)/giu;
      while ((m = range.exec(s))) {
        if (overlapsUsed(m.index, range.lastIndex)) continue;
        const yEnd = expandYear(m[6]), mEnd = +m[5], mStart = +(m[2] || mEnd);
        const yStart = m[3] ? expandYear(m[3]) : (m[2] && mStart > mEnd ? yEnd - 1 : yEnd);
        const end = validIso(+m[4], mEnd, yEnd), start = validIso(+m[1], mStart, yStart);
        if (start && end) {
          tokens.push({
            start: m.index,
            end: range.lastIndex,
            kind: 'full_range',
            d1: +m[1], m1: mStart, y1: yStart,
            d2: +m[4], m2: mEnd, y2: yEnd,
            explicitYear: yStart,
            anchorYear: yEnd,
            resolvedSpans: [{ from: start, to: end, conflict: start > end }]
          });
          used.push([m.index, range.lastIndex]);
        }
      }

      // 2. Open-ended "Từ nay / đến [hết] dd/mm/(yy|yyyy)"
      const nowOrUntil = /(?:(?:từ\s+nay|nay|hiện\s*tại|now)\s*(?:-|đến|tới|to)\s*(?:hết\s*)?|(?:hiệu\s*lực\s*(?:đến|tới)|áp\s*dụng\s*(?:đến|tới)|đến\s*(?:hết)?|tới\s*(?:hết)?|until|through)\s*(?:ngày\s*)?)(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|2\d|3\d)(?!\d)/giu;
      while ((m = nowOrUntil.exec(s))) {
        if (overlapsUsed(m.index, nowOrUntil.lastIndex)) continue;
        const yy = expandYear(m[3]), end = validIso(+m[1], +m[2], yy), start = validIso(1, 1, Math.min(yy, 2026));
        if (start && end && start <= end) {
          tokens.push({
            start: m.index,
            end: nowOrUntil.lastIndex,
            kind: 'now_until',
            d1: 1, m1: 1, y1: Math.min(yy, 2026),
            d2: +m[1], m2: +m[2], y2: yy,
            explicitYear: yy,
            anchorYear: yy,
            resolvedSpans: [{ from: start, to: end, conflict: false }]
          });
          used.push([m.index, nowOrUntil.lastIndex]);
        }
      }

      // 3. Year-less ranges: dd[/mm] - dd/mm
      const shortRange = /(?<![\d/.])(\d{1,2})(?:[/.](\d{1,2}))?(?![/.]\d)\s*(?:-|đến|tới|to)\s*(\d{1,2})[/.](\d{1,2})(?![/.]\d)/giu;
      while ((m = shortRange.exec(s))) {
        if (overlapsUsed(m.index, shortRange.lastIndex)) continue;
        const d1 = +m[1], m2 = +m[4], m1 = m[2] ? +m[2] : m2, d2 = +m[3];
        if (d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31 || m1 < 1 || m1 > 12 || m2 < 1 || m2 > 12 || (!m[2] && d2 < d1)) continue;
        tokens.push({
          start: m.index,
          end: shortRange.lastIndex,
          kind: 'short_range',
          d1, m1, d2, m2,
          explicitYear: null,
          anchorYear: null
        });
        used.push([m.index, shortRange.lastIndex]);
      }

      // 4. Month lists & month ranges ("THANG 1-5, 12", "THANG 6 - 8/2027")
      const sNormLine = norm(s);
      const mListRx = /\b(THANG|T)\s*((?:\d{1,2}(?:\s*(?:-|DEN|TOI|TO)\s*\d{1,2})?(?:\s*[,&]\s*|\s+VA\s+))+\d{1,2}(?:\s*(?:-|DEN|TOI|TO)\s*\d{1,2})?)(?:\s*(?:NAM|[/.]|,|\()\s*(20\d{2}|2\d|3\d)\)?)?(?!\d)/g;
      while ((m = mListRx.exec(sNormLine))) {
        if (overlapsUsed(m.index, mListRx.lastIndex)) continue;
        if (isWeekdayTokenNotMonth(m[1], m[2], Boolean(m[3]), m.index, sNormLine)) continue;
        const parts = String(m[2]).split(/\s*(?:[,&]|VA)\s*/).map(x => x.trim()).filter(Boolean);
        const monthPairs = [];
        for (const part of parts) {
          const rm = /^(\d{1,2})(?:\s*(?:-|DEN|TOI|TO)\s*(\d{1,2}))?$/.exec(part);
          if (!rm) continue;
          const mo1 = +rm[1], mo2 = rm[2] ? +rm[2] : mo1;
          if (mo1 >= 1 && mo1 <= 12 && mo2 >= 1 && mo2 <= 12 && mo1 <= mo2) monthPairs.push([mo1, mo2]);
        }
        if (monthPairs.length) {
          const yy = m[3] ? expandYear(m[3]) : null;
          tokens.push({
            start: m.index,
            end: mListRx.lastIndex,
            kind: 'month_list',
            monthPairs,
            m1: monthPairs[0][0],
            m2: monthPairs[monthPairs.length - 1][1],
            explicitYear: yy,
            anchorYear: yy
          });
          used.push([m.index, mListRx.lastIndex]);
        }
      }

      const mRange = /\b(THANG|T)\s*(\d{1,2})\s*(?:-|DEN|TOI|TO)\s*(?:THANG|T)?\s*(\d{1,2})(?:\s*(?:NAM|[/.]|,|\()\s*(20\d{2}|2\d|3\d)\)?)?(?!\d)/g;
      while ((m = mRange.exec(sNormLine))) {
        if (overlapsUsed(m.index, mRange.lastIndex)) continue;
        if (isWeekdayTokenNotMonth(m[1], `${m[2]}-${m[3]}`, Boolean(m[4]), m.index, sNormLine)) continue;
        const mo1 = +m[2], mo2 = +m[3];
        if (mo1 >= 1 && mo1 <= 12 && mo2 >= 1 && mo2 <= 12 && mo1 <= mo2) {
          const yy = m[4] ? expandYear(m[4]) : null;
          tokens.push({
            start: m.index,
            end: mRange.lastIndex,
            kind: 'month_list',
            monthPairs: [[mo1, mo2]],
            m1: mo1,
            m2: mo2,
            explicitYear: yy,
            anchorYear: yy
          });
          used.push([m.index, mRange.lastIndex]);
        }
      }

      // 5. Explicit day lists: "01,02/09/2026" and "29+30+31/8"
      const dayList = /(?<![\d/.])((?:\d{1,2}\s*[,+]\s*)+\d{1,2})[/.](\d{1,2})(?:[/.](20\d{2}|2\d|3\d))?(?!\d)/g;
      while ((m = dayList.exec(s))) {
        if (overlapsUsed(m.index, dayList.lastIndex)) continue;
        const mo = +m[2];
        if (mo < 1 || mo > 12) continue;
        const daysArr = m[1].split(/[,+]/).map(x => Number(x.trim())).filter(d => d >= 1 && d <= 31);
        if (!daysArr.length) continue;
        const yy = m[3] ? expandYear(m[3]) : null;
        tokens.push({
          start: m.index,
          end: dayList.lastIndex,
          kind: 'day_list',
          daysArr,
          d1: daysArr[0],
          d2: daysArr[daysArr.length - 1],
          m1: mo,
          m2: mo,
          explicitYear: yy,
          anchorYear: yy
        });
        used.push([m.index, dayList.lastIndex]);
      }

      // 6. Single explicit dates: dd/mm/yyyy
      const exact = /(?<!\d)(\d{1,2})[/.](\d{1,2})[/.](20\d{2}|2\d|3\d)(?!\d)/g;
      while ((m = exact.exec(s))) {
        if (overlapsUsed(m.index, exact.lastIndex)) continue;
        const yy = expandYear(m[3]);
        const dt = validIso(+m[1], +m[2], yy);
        if (dt) {
          tokens.push({
            start: m.index,
            end: exact.lastIndex,
            kind: 'exact_single',
            d1: +m[1], m1: +m[2], y1: yy,
            d2: +m[1], m2: +m[2], y2: yy,
            explicitYear: yy,
            anchorYear: yy,
            resolvedSpans: [{ from: dt, to: dt, conflict: false }]
          });
          used.push([m.index, exact.lastIndex]);
        }
      }

      // 7. Standalone year-less single dates: dd/mm
      const shortSingle = /(?<![\d/.])(\d{1,2})[/.](\d{1,2})(?![/.]\d)/g;
      while ((m = shortSingle.exec(s))) {
        if (overlapsUsed(m.index, shortSingle.lastIndex)) continue;
        const d1 = +m[1], m1 = +m[2];
        if (d1 < 1 || d1 > 31 || m1 < 1 || m1 > 12) continue;
        tokens.push({
          start: m.index,
          end: shortSingle.lastIndex,
          kind: 'short_single',
          d1, m1, d2: d1, m2: m1,
          explicitYear: null,
          anchorYear: null
        });
        used.push([m.index, shortSingle.lastIndex]);
      }

      // Position-Ordered Resolution (Left-to-Right)
      tokens.sort((a, b) => a.start - b.start);
      const segHasExplicitAnchor = tokens.some(tk => tk.explicitYear !== null);
      let prevYear = null;
      let prevMonth = 0;

      for (let ti = 0; ti < tokens.length; ti++) {
        const tk = tokens[ti];
        if (tk.resolvedSpans) {
          for (const sp of tk.resolvedSpans) spans.push(sp);
          prevYear = tk.y2 ?? tk.explicitYear;
          prevMonth = tk.m2 ?? tk.m1;
          seq.lastYear = prevYear;
          seq.lastMonth = prevMonth;
          continue;
        }

        let resolvedYear = tk.explicitYear;
        if (resolvedYear === null) {
          const nextAnchor = tokens.slice(ti + 1).find(x => x.explicitYear !== null) || null;
          // Priority 1 when no explicit anchor in segment: unique stayWindow fit
          if (!segHasExplicitAnchor && effStayWindows.length && (tk.kind === 'short_range' || tk.kind === 'short_single' || tk.kind === 'day_list')) {
            const fit = fitYearlessSpanToWindows(tk.d1, tk.m1, tk.d2, tk.m2, effStayWindows);
            if (fit) resolvedYear = Number(fit.from.slice(0, 4));
          }
          // Priority 2: nearest explicit anchor in same List-Segment (Forward rollover + Backward lookahead)
          if (resolvedYear === null && segHasExplicitAnchor) {
            if (prevYear !== null) {
              let cand = (tk.m1 < prevMonth) ? prevYear + 1 : prevYear;
              if (nextAnchor) {
                const ny = nextAnchor.explicitYear;
                const nm = nextAnchor.m1;
                if (cand > ny || (cand === ny && tk.m2 > nm && tk.m1 >= tk.m2)) {
                  cand = tk.m1 > nm ? ny - 1 : ny;
                }
              }
              resolvedYear = cand;
            } else if (nextAnchor) {
              const ny = nextAnchor.explicitYear;
              const nm = nextAnchor.m1;
              resolvedYear = (tk.m1 > nm) ? (ny - 1) : ny;
            }
          }
          // Priority 1 fallback when segment had anchor but didn't resolve
          if (resolvedYear === null && effStayWindows.length && (tk.kind === 'short_range' || tk.kind === 'short_single' || tk.kind === 'day_list')) {
            const fit = fitYearlessSpanToWindows(tk.d1, tk.m1, tk.d2, tk.m2, effStayWindows);
            if (fit) resolvedYear = Number(fit.from.slice(0, 4));
          }
          // Priority 3: effDefaultYear / cross-segment seqState rollover
          if (resolvedYear === null) {
            if (effDefaultYear) {
              resolvedYear = effDefaultYear;
            } else if (seq.lastYear) {
              resolvedYear = (tk.m1 < seq.lastMonth) ? seq.lastYear + 1 : seq.lastYear;
            }
          }
        }

        if (!resolvedYear) continue;

        if (tk.kind === 'short_range') {
          const yEnd = (tk.m2 < tk.m1 || (tk.m2 === tk.m1 && tk.d2 < tk.d1)) ? resolvedYear + 1 : resolvedYear;
          const start = validIso(tk.d1, tk.m1, resolvedYear);
          const end = validIso(tk.d2, tk.m2, yEnd);
          if (start && end) {
            spans.push({ from: start, to: end, conflict: false });
            prevYear = yEnd; prevMonth = tk.m2;
            seq.lastYear = yEnd; seq.lastMonth = tk.m2;
          }
        } else if (tk.kind === 'short_single') {
          const dt = validIso(tk.d1, tk.m1, resolvedYear);
          if (dt) {
            spans.push({ from: dt, to: dt, conflict: false });
            prevYear = resolvedYear; prevMonth = tk.m1;
            seq.lastYear = resolvedYear; seq.lastMonth = tk.m1;
          }
        } else if (tk.kind === 'day_list') {
          let addedAny = false;
          for (const dNum of tk.daysArr) {
            const dt = validIso(dNum, tk.m1, resolvedYear);
            if (dt) { spans.push({ from: dt, to: dt, conflict: false }); addedAny = true; }
          }
          if (addedAny) {
            prevYear = resolvedYear; prevMonth = tk.m1;
            seq.lastYear = resolvedYear; seq.lastMonth = tk.m1;
          }
        } else if (tk.kind === 'month_list') {
          let lastMo = prevMonth;
          let addedAny = false;
          for (const [mo1, mo2] of tk.monthPairs) {
            const lastDay = new Date(Date.UTC(resolvedYear, mo2, 0)).getUTCDate();
            const start = validIso(1, mo1, resolvedYear), end = validIso(lastDay, mo2, resolvedYear);
            if (start && end) {
              spans.push({ from: start, to: end, conflict: false });
              lastMo = mo2;
              addedAny = true;
            }
          }
          if (addedAny) {
            prevYear = resolvedYear; prevMonth = lastMo;
            seq.lastYear = resolvedYear; seq.lastMonth = lastMo;
          }
        }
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

  function parseAgeBandSpec(text, opts = {}) {
    const inAgeContext = Boolean(opts && opts.inAgeContext);
    const raw = String(text ?? '').trim();
    if (!raw) return null;
    const pre = raw
      .replace(/≥/g, '>=')
      .replace(/≤/g, '<=')
      .replace(/[\u2010-\u2015\u2212]/g, '-')
      .replace(/\b\d{1,3}(?:[.,]\d{3})+\s*(?:vnđ|vnd|đ|d)?\b/giu, ' ')
      .replace(/\b\d{2,4}\s*k\b/giu, ' ');
    const f = norm(pre).replace(/\s+/g, ' ').trim();
    if (!f) return null;

    const isExtraBedHint = /\b(?:GIUONG\s*PHU|EXTRA\s*BED|EX+E*TRABED|KE\s*GIUONG|SOFA\s*BED)\b/.test(f);
    const FORBIDDEN_UNIT_RE = /^\s*(?:PHONG|ROOMS?|DEM|NIGHTS?|NGAY|DAYS?|THANG|MONTHS?|NAM|%|M2|SQM|KM|KG|GIUONG|BEDS?|VND|USD|TRIEU|NGAN|K\b)/;

    const toHeightCm = (numPart, unitPart) => {
      const u = String(unitPart || '').toUpperCase().trim();
      if (/^CM$/.test(u)) {
        const v = Number(String(numPart).replace(',', '.'));
        return Number.isFinite(v) && v >= 30 && v <= 220 ? Math.round(v) : null;
      }
      const mCompact = /^M(\d{1,2})$/.exec(u);
      if (mCompact) {
        const meters = Number(numPart);
        const fracStr = mCompact[1].length === 1 ? `${mCompact[1]}0` : mCompact[1];
        const cm = meters * 100 + Number(fracStr);
        return cm >= 30 && cm <= 220 ? Math.round(cm) : null;
      }
      if (/^M$/.test(u)) {
        const v = Number(String(numPart).replace(',', '.'));
        const cm = Math.round(v * 100);
        return cm >= 30 && cm <= 220 ? cm : null;
      }
      return null;
    };

    // 1. Height band detection (< 1m, 1m - 1m4, 1.0m - 1.4m, >= 1m4, 100cm - 140cm)
    const hTok = '(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*(CM|M\\d{0,2})(?!\\d|2\\b)';
    const hRangeRx = new RegExp(`(?:TU\\s*)?(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*(CM|M\\d{0,2})?(?!\\d|2\\b)\\s*(?:-|DEN|TOI|TO)\\s*(?:(DUOI|<|<=)\\s*)?${hTok}`);
    const mHRange = hRangeRx.exec(f);
    if (mHRange) {
      const uRight = mHRange[5];
      const uLeft = mHRange[2] || uRight;
      const h1 = toHeightCm(mHRange[1], uLeft);
      const h2 = toHeightCm(mHRange[4], uRight);
      if (h1 !== null && h2 !== null && h2 >= h1) {
        const excl = Boolean(mHRange[3] && /^(?:DUOI|<)$/.test(mHRange[3]));
        return {
          kind: 'height_band',
          minAge: null,
          maxAge: null,
          minInclusive: true,
          maxInclusive: !excl,
          minHeightCm: h1,
          maxHeightCm: excl ? h2 - 1 : h2,
          isExtraBedHint
        };
      }
    }
    const hUpToRx = new RegExp(`(?:<=|TOI\\s*DA|UP\\s*TO|DEN|TOI)\\s*${hTok}`);
    const mHUpTo = hUpToRx.exec(f);
    if (mHUpTo) {
      const h = toHeightCm(mHUpTo[1], mHUpTo[2]);
      if (h !== null) {
        return { kind: 'height_band', minAge: null, maxAge: null, minInclusive: true, maxInclusive: true, minHeightCm: 0, maxHeightCm: h, isExtraBedHint };
      }
    }
    const hUnderRx = new RegExp(`(?:DUOI|NHO\\s*HON|UNDER|BELOW|<)\\s*${hTok}`);
    const mHUnder = hUnderRx.exec(f);
    if (mHUnder) {
      const h = toHeightCm(mHUnder[1], mHUnder[2]);
      if (h !== null) {
        return { kind: 'height_band', minAge: null, maxAge: null, minInclusive: true, maxInclusive: false, minHeightCm: 0, maxHeightCm: Math.max(0, h - 1), isExtraBedHint };
      }
    }
    const hGeRx = new RegExp(`(?:>=|TU|FROM)\\s*${hTok}(?:\\s*(?:TRO\\s*LEN|\\+))?|${hTok}\\s*(?:TRO\\s*LEN|\\+)`);
    const mHGe = hGeRx.exec(f);
    if (mHGe) {
      const h = toHeightCm(mHGe[1] || mHGe[3], mHGe[2] || mHGe[4]);
      if (h !== null) {
        return { kind: 'height_band', minAge: null, maxAge: null, minInclusive: true, maxInclusive: false, minHeightCm: h, maxHeightCm: null, isExtraBedHint };
      }
    }
    const hGtRx = new RegExp(`(?:TREN|LON\\s*HON|OVER|ABOVE|>)\\s*${hTok}`);
    const mHGt = hGtRx.exec(f);
    if (mHGt) {
      const h = toHeightCm(mHGt[1], mHGt[2]);
      if (h !== null) {
        return { kind: 'height_band', minAge: null, maxAge: null, minInclusive: false, maxInclusive: false, minHeightCm: h + 1, maxHeightCm: null, isExtraBedHint };
      }
    }

    const hasAgeCue = inAgeContext
      || /\b(?:TUOI|TRE(?:\s*EM)?|TE\b|EM\s*BE|BE\b|INFANT|CHILD(?:REN)?|KID|NGUOI\s*LON|NL\b|ADULT|YEARS?|YRS?|AGE)\b/.test(f)
      || /\b\d{1,2}\s*T\b/.test(f);
    if (!hasAgeCue) return null;

    const classifyKind = (minAge, maxAge) => {
      if (minAge !== null && minAge >= 12) return 'adult';
      if (maxAge !== null && maxAge <= 2) return 'infant';
      if (/\b(?:EM\s*BE|SO\s*SINH|INFANT|BABY)\b/.test(f) && (maxAge === null || maxAge <= 3)) return 'infant';
      return 'child';
    };
    const isForbiddenAfter = (idxEnd) => FORBIDDEN_UNIT_RE.test(f.slice(idxEnd));

    // 2. Double inequality: "6 <= tuổi < 12", "6 < age <= 11"
    const mDbl = /(?<![\d/.])(\d{1,2}(?:[.,]\d{1,2})?)\s*(<=|<)\s*(?:TUOI|AGE|T|TRE|TE)\s*(<=|<)\s*(\d{1,2}(?:[.,]\d{1,2})?)(?![\d/.])/.exec(f);
    if (mDbl && !isForbiddenAfter(mDbl.index + mDbl[0].length)) {
      const a = Number(mDbl[1].replace(',', '.'));
      const b = Number(mDbl[4].replace(',', '.'));
      const minAge = mDbl[2] === '<=' ? Math.ceil(a) : Math.floor(a) + 1;
      const exclMax = mDbl[3] === '<';
      const maxAge = exclMax ? Math.ceil(b) - 1 : Math.floor(b);
      if (minAge >= 0 && maxAge >= minAge && maxAge <= 25) {
        return { kind: classifyKind(minAge, maxAge), minAge, maxAge, minInclusive: true, maxInclusive: !exclMax, rawMaxAge: b, isExtraBedHint };
      }
    }

    // 3. Age range: "6–dưới 12 tuổi", "6 - <12", "0-5.99", "6-11", "từ 6 - dưới 12 tuổi", "TE 6-11t"
    const rangeRx = /(?<![\d/.])(?:TU\s*)?(\d{1,2}(?:[.,]\d{1,2})?)\s*(?:TUOI|T\b)?\s*(?:-|DEN|TOI|TO)\s*(?:(DUOI|NHO\s*HON|UNDER|BELOW|<|<=)\s*)?(\d{1,2}(?:[.,]\d{1,2})?)(?:\s*(TUOI|T\b|YEARS?|YRS?|Y\.O\.?))?(?![/.]\d)/g;
    let mr;
    while ((mr = rangeRx.exec(f))) {
      const endIdx = mr.index + mr[0].length;
      if (isForbiddenAfter(endIdx)) continue;
      if (!inAgeContext && !mr[4] && !/\b(?:TRE(?:\s*EM)?|TE\b|BE\b|CHILD|KID|TUOI|AGE)\b/.test(f)) continue;
      const a = Number(mr[1].replace(',', '.'));
      const b = Number(mr[3].replace(',', '.'));
      if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || a > 25 || b < a || b > 25) continue;
      const excl = Boolean(mr[2] && /^(?:DUOI|NHO\s*HON|UNDER|BELOW|<)$/.test(mr[2]));
      const minAge = Math.floor(a);
      const maxAge = excl ? Math.ceil(b) - 1 : Math.floor(b);
      if (maxAge >= minAge) {
        return { kind: classifyKind(minAge, maxAge), minAge, maxAge, minInclusive: true, maxInclusive: !excl, rawMaxAge: b, isExtraBedHint };
      }
    }

    // 4. Upper-bound inclusive (<= 6, ≤ 5, đến 5 tuổi, 5 tuổi trở xuống)
    const upIncRx = /(?<![\d/.])(?:<=|TOI\s*DA|UP\s*TO|DEN|TOI)\s*(\d{1,2}(?:[.,]\d{1,2})?)(?:\s*(TUOI|T\b|YEARS?|YRS?))?(?![/.]\d)|(?<![\d/.])(\d{1,2}(?:[.,]\d{1,2})?)\s*(TUOI|T\b)\s*TRO\s*XUONG/g;
    while ((mr = upIncRx.exec(f))) {
      const endIdx = mr.index + mr[0].length;
      if (isForbiddenAfter(endIdx)) continue;
      const rawV = Number((mr[1] || mr[3]).replace(',', '.'));
      const hasUnit = Boolean(mr[2] || mr[4]);
      if (!inAgeContext && !hasUnit && !/\b(?:TRE(?:\s*EM)?|TE\b|BE\b|CHILD|KID|TUOI|AGE)\b/.test(f)) continue;
      if (rawV >= 0 && rawV <= 25) {
        const maxAge = Math.floor(rawV);
        return { kind: classifyKind(0, maxAge), minAge: 0, maxAge, minInclusive: true, maxInclusive: true, rawMaxAge: rawV, isExtraBedHint };
      }
    }

    // 5. Upper-bound exclusive (< 6, dưới 6 tuổi, nhỏ hơn 6t)
    const upExcRx = /(?<![\d/.])(?:DUOI|NHO\s*HON|UNDER|BELOW|<)\s*(\d{1,2}(?:[.,]\d{1,2})?)(?:\s*(TUOI|T\b|YEARS?|YRS?))?(?![/.]\d)/g;
    while ((mr = upExcRx.exec(f))) {
      const endIdx = mr.index + mr[0].length;
      if (isForbiddenAfter(endIdx)) continue;
      const rawV = Number(mr[1].replace(',', '.'));
      const hasUnit = Boolean(mr[2]);
      if (!inAgeContext && !hasUnit && !/\b(?:TRE(?:\s*EM)?|TE\b|BE\b|CHILD|KID|TUOI|AGE)\b/.test(f)) continue;
      if (rawV >= 1 && rawV <= 25) {
        const maxAge = Math.ceil(rawV) - 1;
        return { kind: classifyKind(0, maxAge), minAge: 0, maxAge, minInclusive: true, maxInclusive: false, rawMaxAge: rawV, isExtraBedHint };
      }
    }

    // 6. Lower-bound inclusive (>= 12, ≥ 12, 12+, từ 12 tuổi trở lên, từ 12 tuổi)
    const loIncRx = /(?<![\d/.])(?:>=|TU|FROM)\s*(\d{1,2})(?:\s*(TUOI|T\b|YEARS?|YRS?))?(?:\s*(?:TRO\s*LEN|AND\s*ABOVE|UP|\+))?(?![/.]\d)|(?<![\d/.])(\d{1,2})(?:\s*(TUOI|T\b))?\s*\+(?!\d)|(?<![\d/.])(\d{1,2})\s*(TUOI|T\b)\s*(?:TRO\s*LEN|AND\s*ABOVE)/g;
    while ((mr = loIncRx.exec(f))) {
      const endIdx = mr.index + mr[0].length;
      if (isForbiddenAfter(endIdx)) continue;
      const rawV = Number(mr[1] || mr[3] || mr[5]);
      const hasUnit = Boolean(mr[2] || mr[4] || mr[6]);
      if (!inAgeContext && !hasUnit && !/\b(?:TRE(?:\s*EM)?|TE\b|BE\b|CHILD|KID|NGUOI\s*LON|NL\b|ADULT|TUOI|AGE)\b/.test(f)) continue;
      if (rawV >= 1 && rawV <= 25) {
        return { kind: classifyKind(rawV, null), minAge: rawV, maxAge: null, minInclusive: true, maxInclusive: false, rawMaxAge: null, isExtraBedHint };
      }
    }

    // 7. Lower-bound strict (> 11, trên 11 tuổi)
    const loExcRx = /(?<![\d/.])(?:TREN|LON\s*HON|OVER|ABOVE|>)\s*(\d{1,2})(?:\s*(TUOI|T\b|YEARS?|YRS?))?(?![/.]\d)/g;
    while ((mr = loExcRx.exec(f))) {
      const endIdx = mr.index + mr[0].length;
      if (isForbiddenAfter(endIdx)) continue;
      const rawV = Number(mr[1]);
      const hasUnit = Boolean(mr[2]);
      if (!inAgeContext && !hasUnit && !/\b(?:TRE(?:\s*EM)?|TE\b|BE\b|CHILD|KID|NGUOI\s*LON|NL\b|ADULT|TUOI|AGE)\b/.test(f)) continue;
      if (rawV >= 0 && rawV <= 24) {
        const minAge = rawV + 1;
        return { kind: classifyKind(minAge, null), minAge, maxAge: null, minInclusive: true, maxInclusive: false, rawMaxAge: null, isExtraBedHint };
      }
    }

    // 8. Keyword-only bands
    if (/\b(?:MOI\s*DO\s*TUOI|ALL\s*AGES|TAT\s*CA\s*DO\s*TUOI)\b/.test(f)) {
      return { kind: 'all_ages', minAge: 0, maxAge: null, minInclusive: true, maxInclusive: false, rawMaxAge: null, isExtraBedHint };
    }
    if (/\b(?:EM\s*BE|SO\s*SINH|INFANT|BABY)\b/.test(f)) {
      return { kind: 'infant', minAge: 0, maxAge: 1, minInclusive: true, maxInclusive: true, rawMaxAge: 1, isExtraBedHint };
    }
    if (/\b(?:NGUOI\s*LON|NL\s*THEM|NL\s*THU\s*3|ADULT|EXTRA\s*ADULT)\b/.test(f)) {
      return { kind: 'adult', minAge: 12, maxAge: null, minInclusive: true, maxInclusive: false, rawMaxAge: null, isExtraBedHint };
    }
    return null;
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
    const s = norm(normalizeViDateText(String(colLabel || '').replace(/≥/g, '>=').replace(/≤/g, '<='))).replace(/\s+/g, ' ');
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
    const mLeadRange = /(?:DAT(?:\s*TU)?|TRONG\s*VONG|BOOK(?:ING)?)?\s*(\d{1,3})\s*(?:-|DEN|TO)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\s*(?:TRUOC|BEFORE)\b|(?:DAT\s*TRUOC|TRUOC)\s*(\d{1,3})\s*(?:-|DEN|TO)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\b/.exec(s);
    if (mLeadRange) {
      minLeadDays = Number(mLeadRange[1] ?? mLeadRange[3]);
      maxLeadDays = Number(mLeadRange[2] ?? mLeadRange[4]);
    } else {
      const hasBookingCue = /\b(?:DAT|TRUOC|SOM|EARLY|ADVANCE|CHECK[\s-]*IN|NGAY\s*DEN|ARRIVAL)\b/.test(s);
      const mLeadUnder = hasBookingCue ? /(?:DAT(?:\s*TRUOC)?\s*(?:DUOI|<)|TRUOC\s*(?:DUOI|<)|(?:DUOI|<))\s*(\d{1,3})\s*(?:NGAY|DAYS?)\b/.exec(s) : null;
      const mLeadMax = /(?:TRONG\s*VONG|TOI\s*DA|<=)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\s*(?:TRUOC|BEFORE)\b/.exec(s);
      const mLeadMin1 = /(?:DAT\s*(?:SOM\s*)?(?:DAT\s*)?TRUOC(?:\s*(?:IT\s*NHAT|TOI\s*THIEU|TU|>=))?|DAT\s*SOM(?:\s*(?:IT\s*NHAT|TOI\s*THIEU|TU|>=))?|EARLY\s*BIRD(?:\s*(?:TRUOC|IT\s*NHAT|TOI\s*THIEU|TU|>=))?|TRUOC\s*(?:IT\s*NHAT|TOI\s*THIEU|TU|>=))\s*(\d{1,3})\s*(?:NGAY|DAYS?)\b/.exec(s);
      const mLeadMin2 = /(?:IT\s*NHAT|TOI\s*THIEU|TU|AT\s*LEAST|>=)\s*(\d{1,3})\s*(?:NGAY|DAYS?)\s*(?:TRUOC|BEFORE)\b/.exec(s);
      const mLeadMin3 = /\bTRUOC\s*(\d{1,3})\s*(?:NGAY|DAYS?)(?:\s*TRO\s*LEN)?\b/.exec(s);
      const mLeadEb = /\bEB\s*[-–—]?\s*(\d{1,3})(?:\s*(?:NGAY|DAYS?|N|D))?\b/.exec(s);
      if (mLeadUnder) { minLeadDays = 0; maxLeadDays = Math.max(0, Number(mLeadUnder[1]) - 1); }
      else if (mLeadMax) { minLeadDays = 0; maxLeadDays = Number(mLeadMax[1]); }
      if (mLeadMin1) minLeadDays = Number(mLeadMin1[1]);
      else if (mLeadMin2) minLeadDays = Number(mLeadMin2[1]);
      else if (mLeadMin3 && !mLeadUnder && !mLeadMax) minLeadDays = Number(mLeadMin3[1]);
      else if (mLeadEb && !mLeadUnder && !mLeadMax) minLeadDays = Number(mLeadEb[1]);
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
    const s = norm(rawText || '').replace(/^[^A-Z0-9]+/, '').replace(/\s+/g, ' ').trim();
    if (!s) return false;
    if (/^(?:CHUONG\s+TRINH\s+)?(?:KHUYEN\s+MAI|UU\s+DAI|PROMO(?:TION)?)\s+(?:KHONG\s+AP\s+DUNG|KHONG\s+DONG\s+THOI|KHONG\s+CONG\s+DON|KHONG\s+KET\s+HOP|CHI\s+AP\s+DUNG)\b/.test(s)) {
      return true;
    }
    if (/^(?:CHUONG\s+TRINH\s+DICH\s+VU\s+BAO\s+GOM|CHUONG\s+TRINH\s+(?:BAO\s+GOM|CHINH\s+SACH|UU\s+DAI\s+VA\s+CHINH\s+SACH)|DICH\s+VU\s+BAO\s+GOM(?:\s+VA\s+CHINH\s+SACH)?|GIA\s+BAO\s+GOM|DIEU\s+KIEN\s+AP\s+DUNG|CHINH\s+SACH\s+DOAN|THONG\s+TIN\s+LUU\s+TRU|GHI\s+CHU|CHINH\s+SACH(?:\s+NHU\s+HD|\s+NHU\s+HOP\s+DONG|\s+BAO\s+GOM|\s+AP\s+DUNG|\s+CHUNG|\s+HUY|\s+TRE\s+EM|\s+PHU\s+THU|\s+HOAN\s+HUY))\b/.test(s)) {
      return true;
    }
    if (/^UU\s+DAI\b/.test(s) && !/\b(?:BANG\s+GIA|GIA\s+PHONG|PROMO(?:TION)?|COMMIT(?:MENT)?|PACKAGE|COMBO)\b/.test(s)) {
      return true;
    }
    if (/\b(?:DICH\s+VU\s+BAO\s+GOM\s+VA\s+CHINH\s+SACH|CHINH\s+SACH\s+NHU\s+(?:HD|HOP\s+DONG))\b/.test(s) && !/\b(?:BANG\s+GIA|GIA\s+PHONG|PROMO(?:TION)?|COMMIT(?:MENT)?|PACKAGE|COMBO)\b/.test(s)) {
      return true;
    }
    return false;
  };

  const SURCHARGE_OR_ADDON_PRICE_ANCHOR_RE = /^BANG\s+GIA\s+(?:PHU\s+THU|CHINH\s+SACH\s+TRE\s+EM|TRE\s+EM|GIUONG\s+PHU|EXTRA\s*BED|BUA\s+AN|AN\s+UONG|AM\s+THUC|BUFFET|TIEC\s+TOI|GALA|SPA|XE\s+DUA\s+DON|DICH\s+VU\s+(?:BO\s+SUNG|DAT\s+THEM|KHAC|AN\s+UONG|SPA))\b/;

  const detectedProgram = (head, row) => {
    if (isPolicyStatementHeading(head)) return null;
    const cleanHead = String(head || '')
      .replace(/^(?:(?:[IVX]+|\d+)[.)]\s*|PHAN\s+\d+\s*[:–—-]\s*)/, '')
      .replace(/^CHUONG\s+TRINH\s+(?:GIA\s+)?/, '')
      .trim();
    if (isPolicyStatementHeading(cleanHead)) return null;
    if (SURCHARGE_OR_ADDON_PRICE_ANCHOR_RE.test(cleanHead)) return null;
    if (/^(?:PHU\s+THU\s+LE[\s/&-]*TET|BANG\s+PHU\s+THU|GIOI\s+HAN\s+PHU\s+THU|BANG\s+GIOI\s+HAN\s+PHU\s+THU)\b/.test(cleanHead)) return null;
    if (/^BANG\s+GIA\s+LE[\s/&-]*TET\b/.test(cleanHead) && /\bPHU\s+THU\b/.test(cleanHead)) return null;
    if (/^COMMIT\s*\/\s*TOP ACCOUNT$/.test(cleanHead) && row.filter(c=>c.text.trim()).length === 1) return 'placeholder';
    // Universal BẢNG GIÁ table-anchor rule (non-surcharge): cleanly splits a new program
    if (/^BANG\s+GIA\b/.test(cleanHead)) {
      if (/\b(?:COMMIT(?:MENT)?|TOP\s*ACCOUNT)\b/.test(cleanHead)) return 'commit';
      if (/^BANG\s+GIA\s+GOI\b/.test(cleanHead) || /\b(?:COMBO|PACKAGE|GOI)\b/.test(cleanHead)) return 'package';
      if (/\b(?:PROMO|PROMOTION|CTKM|KHUYEN\s+MAI|UU\s+DAI|TACTICAL|OFFER|EARLY\s+BIRD|FLASH\s+SALE)\b/.test(cleanHead)) return 'promo';
      if (/^BANG\s+GIA\s+LE[\s/&-]*TET\b/.test(cleanHead)) return 'holiday';
      if (/\b(?:HOP\s+DONG|CONTRACT|WHOLESALES?|KHACH\s+SAN|PHONG|TARIFF)\b/.test(cleanHead)) return 'contract';
      if (/^BANG\s+GIA\s+20\d\d\s*$/.test(cleanHead)) return 'untyped';
      return 'contract';
    }
    if (/^(?:(?:BANG GIA\s+|GIA PHONG\s+|GIA\s+)?(?:PROMO\b|PROMOTION\b|CTKM\b|KHUYEN\s+MAI\b|OPENING OFFER\b|SPECIAL OFFER\b|WHOLESALES?\s+TACTICAL\s+OFFER\b|TACTICAL\s+OFFER\b))/.test(cleanHead)) return 'promo';
    if (/^[A-Z0-9\s]{2,20}\s+PROMOTION\s+20\d\d\b/.test(cleanHead)) return 'promo';
    if (/(?:^|[-–—:|]\s*)(?:BANG GIA\s+|GIA PHONG\s+)?(?:PROMO\b|PROMOTION\b|KHUYEN\s+MAI\b|WHOLESALES?\s+TACTICAL\s+OFFER\b)\s*(?:20\d\d)?\b/.test(cleanHead)) return 'promo';
    if (/^CHUONG\s+TRINH\s+BANG\s+GIA\b/.test(head)) return 'contract';
    if (/^(?:(?:BANG GIA\s+|GIA PHONG\s+|GIA\s+)?(?:HOP DONG\b|CONTRACT RATES?\b|TARIFF\b)|WHOLESALES?\s+(?:20\d\d|FIT|GIT)\b|CHUONG TRINH BANG GIA 20\d\d\b|THI\s+TRUONG\s+(?:QUOC\s+TE|NOI\s+DIA)\s+KHACH\s+(?:LE|DOAN)\b)/.test(cleanHead)) return 'contract';
    if (/(?:^|[-–—:|]\s*)(?:BANG GIA\s+|GIA PHONG\s+)?(?:HOP DONG|CONTRACT|TARIFF)\s*(?:20\d\d)?\b/.test(cleanHead)) return 'contract';
    if (/^(?:(?:BANG GIA\s+|GIA PHONG\s+|GIA\s+)?(?:COMMIT(?:MENT)?\b|TOP\s*ACCOUNT\b))/.test(cleanHead)) return 'commit';
    if (/(?:^|[-–—:|]\s*)(?:BANG GIA\s+|GIA PHONG\s+)?(?:COMMIT(?:MENT)?|TOP\s*ACCOUNT)\s*20\d\d\b/.test(cleanHead)) return 'commit';
    if (/^(?:COMBO\b|PACKAGE\b|GOI\s+(?:PHONG|HALF\s*BOARD|FULL\s*BOARD|COMBO|TRON\s*GOI|NGHI\s*DUONG)\b)/.test(cleanHead)) return 'package';
    return null;
  };
  function classify(s) {
    if (isPolicyStatementHeading(s)) {
      if (/^THONG\s+TIN\s+LUU\s+TRU\b/.test(s)) return 'checkin';
      if (/^CHINH\s+SACH\s+DOAN\b/.test(s)) return 'market';
      if (/^(?:CHUONG\s+TRINH\s+)?(?:KHUYEN\s+MAI|UU\s+DAI|PROMO(?:TION)?)\s+(?:KHONG\s+AP\s+DUNG|KHONG\s+DONG\s+THOI|KHONG\s+CONG\s+DON|KHONG\s+KET\s+HOP|CHI\s+AP\s+DUNG)\b/.test(s)) return 'terms';
      if (/^UU\s+DAI\b/.test(s)) return 'early';
      if (/^GHI\s+CHU\b/.test(s)) return 'notes';
      return /\b(?:BAO\s+GOM|DICH\s+VU\s+BAO\s+GOM)\b/.test(s) ? 'includes' : 'terms';
    }
    const stripped = String(s || '').replace(/^(?:(?:[IVX]+|\d+)[.)]\s*|PHAN\s+\d+\s*[:–—-]\s*)/, '').trim();
    if (/^BANG\s+GIA\s+(?:CHINH\s+SACH\s+TRE\s+EM|TRE\s+EM|GIUONG\s+PHU|EXTRA\s*BED)\b/.test(stripped)) return 'children';
    if (/^(?:BANG\s+GIA\s+(?:PHU\s+THU|BUA\s+AN|AN\s+UONG|AM\s+THUC|BUFFET|TIEC\s+TOI|GALA|SPA|XE\s+DUA\s+DON|DICH\s+VU\s+(?:BO\s+SUNG|DAT\s+THEM|KHAC|AN\s+UONG|SPA))|BANG\s+GIA\s+LE[\s/&-]*TET\s*[-–—:]?\s*PHU\s+THU|CHINH SACH\s*&\s*PHU THU|BANG PHU THU TRE EM)/.test(stripped)) return 'supplement';
    if (/^(?:GIOI\s+HAN\s+PHU\s+THU|BANG\s+GIOI\s+HAN\s+PHU\s+THU|GIOI\s+HAN\s+SUC\s+CHUA|GIOI\s+HAN\s+KHACH)/.test(stripped)) return 'rooms';
    if (/^(?:CHINH SACH TRE EM|TRE EM|CHILD POLICY|GIUONG PHU|EXTRA BED)/.test(s)) return 'children';
    if (/^(?:GIA BAO GOM|QUYEN LOI BAO GOM|BAO GOM|QUYEN LOI|INCLUSIONS)/.test(s)) return 'includes';
    if (/^(?:PHU THU|BANG PHU THU|CHINH SACH PHU THU|BANG GIA BUA AN|BANG GIA TIEC TOI|GALA|MEAL RATES)/.test(s)) return 'supplement';
    if (/^(?:CAC NGAY LE|GIAI DOAN CAO DIEM|GIAI DOAN TET|THOI GIAN (?:NGAY )?LE TET|QUY DINH (?:NGAY )?LE TET|NGAY LE|MUA GIA|BLACKOUT)/.test(s)) return 'period';
    if (/^(?:DOI TUONG|THI TRUONG|TA FIT|TA GIT|CHINH SACH DOAN)/.test(s)) return 'market';
    if (/^(?:THOI GIAN DAT|THOI GIAN LUU TRU|THOI HAN|HIEU LUC)/.test(s)) return 'validity';
    if (/^(?:NHAN PHONG|TRA PHONG|THONG TIN LUU TRU|CHECK.IN|CHECK.OUT)/.test(s)) return 'checkin';
    if (/^(?:DAT SOM|O DAI|COMGOP|EARLY BIRD|CHUONG TRINH UU DAI DAC BIET|UU DAI DAC BIET|UU DAI)/.test(s)) return 'early';
    if (/^(?:DIEU KHOAN|DIEU KIEN|TERMS AND CONDITIONS)/.test(s)) return 'terms';
    if (/^(?:HUY PHONG|HOAN HUY|CHINH SACH HUY|NO.SHOW|DOI NGAY)/.test(s)) return 'cancel';
    if (/^(?:THANH TOAN|DAT COC|COD|CONG NO)/.test(s)) return 'payment';
    if (/^(?:QUY PHONG|ALLOTMENT|DUNG BAN|STOP SELL|TINH TRANG BAN)/.test(s)) return 'inventory';
    if (/^(?:ALBUM|TAI LIEU|LINK|WEBSITE)/.test(s)) return 'links';
    if (/^(?:VOUCHER|DICH VU KHAC|VE )/.test(s)) return 'voucher';
    if (/^(?:GHI CHU|LUU Y|DON VI)/.test(s)) return 'notes';
    return null;
  }

  function classifySurchargeLimitTarget(rawTarget) {
    const f = norm(rawTarget || '').replace(/\s+/g, ' ');
    if (!f) return 'other';
    if (/\b(?:GIUONG\s*PHU|EXTRA\s*BED|SOFA\s*BED|KE\s*GIUONG)\b/.test(f)) return 'extra_bed';
    if (/\b(?:TONG\s*(?:SO\s*)?(?:KHACH|NGUOI)(?!\s*LON)|SUC\s*CHUA\s*TOI\s*DA)\b/.test(f)) return 'total_guests';
    if (/\b(?:TONG\s*(?:SO\s*)?(?:NL|NGUOI\s*LON|ADULTS?))\b/.test(f)) return 'total_adults';
    if (/\b(?:TONG\s*(?:SO\s*)?(?:TE|TRE\s*EM|TRE|BE|CHILDREN))\b/.test(f)) return 'total_children';
    if (/\b(?:NL\s*THEM|NGUOI\s*LON\s*THEM|NGUOI\s*THU\s*3|EXTRA\s*ADULTS?|THEM\s*(?:NL|NGUOI\s*LON))\b/.test(f)) return 'extra_adults';
    if (/\b(?:TE\s*THEM|TRE(?:\s*EM)?\s*(?:THEM|NGU\s*CHUNG|PHU\s*THU)|EXTRA\s*CHILD(?:REN)?|THEM\s*(?:TE|TRE))\b/.test(f)) return 'extra_children';
    if (/\b(?:KHACH\s*THEM|NGUOI\s*THEM|SO\s*NGUOI\s*THEM|KHACH\s*PHU\s*THU|EXTRA\s*(?:GUESTS?|PAX|PERSONS?)|THEM\s*(?:KHACH|NGUOI))\b/.test(f)) return 'extra_guests';
    if (/\b(?:TRE\s*EM|TE\b|TRE\b|CHILD(?:REN)?)\b/.test(f)) return 'extra_children';
    if (/\b(?:NGUOI\s*LON|NL\b|ADULT)\b/.test(f)) return 'total_adults';
    return 'other';
  }

  function parseExclusiveOccupancyPlan(conditionText) {
    const raw = String(conditionText || '').trim();
    const f = norm(raw).replace(/\s+/g, ' ');
    if (!f) return null;
    const mPlan = /\b(PA\s*\d+|PHUONG\s*AN\s*\d+|OPTION\s*\d+|OPT\s*\d+|TH\s*\d+|TRUONG\s*HOP\s*\d+)\b/.exec(f);
    const planCode = mPlan ? mPlan[1].replace(/\s+/g, '') : null;

    const readCap = (rx) => {
      const m = rx.exec(f);
      return m ? Number(m[1]) : null;
    };
    const maxTotalAdults = readCap(/\bTONG\s*(?:NL|NGUOI\s*LON|ADULTS?)\s*[:=<≤]?\s*(\d{1,2})\b/);
    const maxTotalChildren = readCap(/\bTONG\s*(?:TE|TRE(?:\s*EM)?|CHILDREN)\s*[:=<≤]?\s*(\d{1,2})\b/);
    const maxTotalGuests = readCap(/\bTONG\s*(?:KHACH|NGUOI|PAX)(?!\s*LON)\s*[:=<≤]?\s*(\d{1,2})\b/);
    const maxExtraAdults = readCap(/\b(?:NL\s*THEM|NGUOI\s*LON\s*THEM|THEM\s*NL)\s*[:=<≤]?\s*(\d{1,2})\b/);
    const maxExtraChildren = readCap(/\b(?:TE\s*THEM|TRE(?:\s*EM)?\s*THEM|THEM\s*TE)\s*[:=<≤]?\s*(\d{1,2})\b/);
    const maxExtraGuests = readCap(/\b(?:KHACH\s*THEM|NGUOI\s*THEM)\s*[:=<≤]?\s*(\d{1,2})\b/);
    const maxExtraBeds = readCap(/\b(?:GIUONG\s*PHU|EXTRA\s*BED)\s*[:=<≤]?\s*(\d{1,2})\b/);

    const hasInlineCaps = [maxTotalAdults, maxTotalChildren, maxTotalGuests, maxExtraAdults, maxExtraChildren, maxExtraGuests, maxExtraBeds].some((v) => v !== null);
    if (!planCode && !hasInlineCaps) return null;
    return {
      planCode,
      maxTotalAdults,
      maxTotalChildren,
      maxTotalGuests,
      maxExtraAdults,
      maxExtraChildren,
      maxExtraGuests,
      maxExtraBeds
    };
  }

  function isSurchargeLimitTableHeader(row) {
    if (!Array.isArray(row) || row.length < 3) return false;
    const c0 = norm(row[0]?.text || '');
    const joined = row.slice(0, 6).map((c) => norm(c?.text || '')).join(' | ');
    return /^(?:PHAM\s*VI(?:\s*AP\s*DUNG)?|HANG\s*PHONG\s*\/\s*PHAM\s*VI)\b/.test(c0)
      && /\b(?:DOI\s*TUONG|LOAI)\b/.test(joined)
      && /\b(?:SO\s*LUONG\s*TOI\s*DA|TOI\s*DA|GIOI\s*HAN)\b/.test(joined);
  }

  function parseSurchargeLimitRow(row, rowNum, colMap, getMergedText) {
    const scopeRaw = String(getMergedText(rowNum, colMap.scope) || '').trim();
    const targetRaw = String(getMergedText(rowNum, colMap.target) || '').trim();
    const maxRaw = String(getMergedText(rowNum, colMap.maxQty) || '').trim();
    const unitRaw = colMap.unit >= 0 ? String(getMergedText(rowNum, colMap.unit) || '').trim() : '';
    const condRaw = colMap.condition >= 0 ? String(getMergedText(rowNum, colMap.condition) || '').trim() : '';
    if (!scopeRaw && !targetRaw && !maxRaw && !condRaw) return null;

    const maxNorm = norm(maxRaw);
    let maxQty = null;
    if (maxRaw !== '' && !/^(?:-|—|–|LIEN\s*HE(?:\s*SALES)?|TBA|CHUA\s*RO|N\/A|NA|NONE)$/.test(maxNorm)) {
      const mNum = /^(\d{1,2})\b/.exec(maxNorm);
      if (mNum) {
        maxQty = Number(mNum[1]);
      } else if (/^KHONG(?:\s*CHO\s*PHEP|\s*KE|\s*NHAN)?$/.test(maxNorm)) {
        maxQty = 0;
      }
    }

    const scopeNorm = norm(scopeRaw);
    const isAllRooms = !scopeRaw || /^(?:TAT\s*CA(?:\s*CAC)?\s*HANG(?:\s*PHONG)?|ALL(?:\s*ROOMS?)?|TOAN\s*BO(?:\s*HANG)?)$/.test(scopeNorm);
    const plan = parseExclusiveOccupancyPlan(condRaw);
    return {
      row: rowNum,
      scope: scopeRaw || '',
      isAllRooms,
      target: targetRaw,
      targetKind: classifySurchargeLimitTarget(targetRaw),
      maxQty,
      unit: unitRaw,
      condition: condRaw,
      planCode: plan?.planCode || null,
      planCaps: plan || null
    };
  }

  function parseHeaderUnit(joinedLabels) {
    const f = norm(joinedLabels || '').replace(/\s+/g, ' ');
    if (!f) return null;
    if (/(?:PHONG\s*NGU\s*\/\s*DEM|PN\s*\/\s*DEM|BEDROOM\s*\/\s*NIGHT|BR\s*\/\s*NIGHT)/.test(f)) return 'VND/bedroom/night';
    if (/(?:VILLA\s*\/\s*DEM|CAN\s*\/\s*DEM|VILLA\s*\/\s*NIGHT)/.test(f)) return 'VND/villa/night';
    if (/(?:GIUONG(?:\s*PHU)?\s*\/\s*DEM|BED\s*\/\s*NIGHT)/.test(f)) return 'VND/bed/night';
    if (/(?:TRE(?:\s*EM)?\s*\/\s*DEM|BE\s*\/\s*DEM|CHILD\s*\/\s*NIGHT)/.test(f)) return 'VND/child/night';
    if (/(?:NGUOI\s*\/\s*DEM|KHACH\s*\/\s*DEM|PAX\s*\/\s*NIGHT|PERSON\s*\/\s*NIGHT)/.test(f)) return 'VND/person/night';
    if (/(?:PHONG\s*\/\s*DEM|ROOM\s*\/\s*NIGHT)/.test(f)) return 'VND/room/night';
    if (/(?:GOI\s*\/\s*KY|PACKAGE\s*\/\s*STAY|TRON\s*GOI)/.test(f)) return 'VND/package';
    return null;
  }

  function isOccupancyHeaderText(label) {
    const f = norm(label || '').replace(/\s+/g, ' ');
    return /^(?:SO\s*KHACH(?:\s*TIEU\s*CHUAN)?|SUC\s*CHUA(?:\s*TOI\s*DA)?|MAX\s*OCCUPANCY|STANDARD\s*OCCUPANCY|SO\s*NGUOI|PAX)\b/.test(f);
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

  function stripMarketExclusionTail(text) {
    return String(text ?? '')
      .replace(/(?:ngoại\s*trừ|ngoai\s*tru|trừ\s*(?:thị\s*trường|khách)?|tru\s*(?:thi\s*truong|khach)?|except(?:\s*for)?|excluding)\b[^.\n;]*/giu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractRawMarketInfo(text) {
    const raw = stripMarketExclusionTail(String(text ?? '').replace(/\s+/g, ' ').trim());
    if (!raw) return { market: '', marketCode: '', rawMarketLabel: '', marketLabel: '' };
    const segments = raw
      .split(/\s*[·•|–—\n]\s*|\s+-\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const orderedCandidates = segments.length ? [...segments, raw] : [raw];
    const specificRules = [
      { code: 'cis_rus', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:\bCIS\b|\bPOLAND\b|\bBA\s*LAN\b|\bRUSSIA\b|\bRUS\b|\bNGA\b|\bMONGOLIA(?:N)?\b|\bMONG\s*CO\b)/iu },
      { code: 'korea', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:hàn\s*quốc|korean?(?:\s*market)?)/iu },
      { code: 'china', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:nói\s*tiếng\s*trung|tiếng\s*trung|trung\s*quốc|chinese(?:\s*market)?|china\s*mainland|hong\s*kong|hongkong|macau)/iu },
      { code: 'taiwan', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:đài\s*loan|taiwan(?:ese)?(?:\s*market)?)/iu },
      { code: 'japan', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:nhật\s*bản|japanese(?:\s*market)?)/iu },
      { code: 'india', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:ấn\s*độ|indian?(?:\s*market)?)/iu },
      { code: 'other_markets', coarse: 'inbound', rx: /(?:tất\s*cả\s*)?(?:các\s*)?thị\s*trường\s*khác|(?:all\s*)?other\s*markets?/iu },
      { code: 'domestic', coarse: 'domestic', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:quốc\s*tịch\s*)?(?:việt\s*nam|nội\s*địa|khách\s*việt)|domestic(?:\s*market)?|local\s*market/iu },
      { code: 'inbound', coarse: 'inbound', rx: /(?:thị\s*trường\s*)?(?:khách\s*)?(?:quốc\s*tế|nước\s*ngoài)|inbound(?:\s*market)?|international(?:\s*market)?|foreign(?:ers?)?|expats?/iu }
    ];
    for (const seg of orderedCandidates) {
      const segNorm = norm(seg);
      if (/\b(?:ALL\s*MARKETS?|TAT\s*CA\s*(?:CAC\s*)?THI\s*TRUONG|THI\s*TRUONG\s*CHUNG|TAT\s*CA\s*(?:CAC\s*)?QUOC\s*TICH|CHAU\s*A)\b/.test(segNorm)) continue;
      const hasDom = /\b(?:NOI\s*DIA|VIET\s*NAM|QUOC\s*TICH\s*VIET\s*NAM|KHACH\s*VIET|DOMESTIC|LOCAL\s*MARKET)\b/.test(segNorm);
      const hasInb = /\b(?:CAC\s*THI\s*TRUONG\s*KHAC|THI\s*TRUONG\s*KHAC|OTHER\s*MARKETS?|ALL\s*OTHER\s*MARKETS?|QUOC\s*TE|NUOC\s*NGOAI|INBOUND|FOREIGN(?:ER)?|INTERNATIONAL|EXPATS?|KOREAN?|CHINESE|CHINA\s*MAINLAND|TIENG\s*TRUNG|HONG\s*KONG|HONGKONG|MACAU|TAIWAN(?:ESE)?|JAPANESE|INDIAN?|HAN\s*QUOC|TRUNG\s*QUOC|DAI\s*LOAN|NHAT\s*BAN|AN\s*DO|CIS|POLAND|BA\s*LAN|RUSSIA|RUS|NGA|MONGOLIA(?:N)?|MONG\s*CO)\b/.test(segNorm);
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
    if (input.rows.length > 1200 || input.rows.some(r => r.length > 64)) throw Error('Tab lớn hơn giới hạn bản thử.');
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
    const covering = (range, p) => {
      const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(range);
      if (!m) return null;
      const idx = x => [...x.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
      const c0 = idx(m[1]), c1 = idx(m[3]);
      const r0 = Number(m[2]), r1 = Number(m[4]);
      return p.n >= r0 && p.n <= r1 && p.c >= c0 && p.c <= c1 ? { r: r0, c: c0 } : null;
    };
    const getMergedCellText = (rowNum, colIdx) => {
      const own = txt(rows, rowNum - 1, colIdx);
      if (own.trim()) return own;
      const p = merges.map(a => covering(a, { n: rowNum, c: colIdx })).find(Boolean);
      return p ? txt(rows, p.r - 1, p.c) : '';
    };
    const getVertMergedCellText = (rowNum, colIdx, minStartRow = 1) => {
      const own = txt(rows, rowNum - 1, colIdx);
      if (own.trim()) return own;
      const p = merges.map(a => covering(a, { n: rowNum, c: colIdx })).find(Boolean);
      return (p && p.c === colIdx && p.r >= minStartRow) ? txt(rows, p.r - 1, p.c) : '';
    };
    const key = input.gid;
    const prelude = rows.slice(0,10).map((items,i)=>({row:i+1,items:items.filter(c=>c.text.trim())})).filter(r=>r.items.length);
    const isSurcharge5ColHeader = (row) => {
      if (!Array.isArray(row) || row.length < 3) return false;
      const c0 = norm(row[0]?.text || '');
      const joined = row.slice(0, 6).map(c => norm(c?.text || '')).join(' | ');
      return /^(?:DOI\s*TUONG|LOAI\s*PHU\s*THU)\b/.test(c0)
        && /\b(?:KHOAN\s*PHU\s*THU|NOI\s*DUNG|MUC\s*AP\s*DUNG)\b/.test(joined)
        && /\b(?:DON\s*GIA|MUC\s*PHU\s*THU|GIA\s*\(VND\))\b/.test(joined);
    };
    const isChildPolicy5ColRow = (subj, item, unit, note) => {
      const f = norm(`${subj} ${item} ${unit} ${note}`);
      return /\b(?:TRE\s*EM|TRE\s*DUOI|DUOI\s*\d+\s*TUOI|\d+\s*[-–—]\s*(?:(?:DUOI|<)\s*)?\d+\s*TUOI|TU\s*\d+\s*TUOI|TRE\s*\/\s*DEM|BE\s*THU|GIUONG\s*PHU|EXTRA\s*BED)\b/.test(f);
    };
    const isTbaOrContactText = (s) => /\b(?:DUOC\s*CAP\s*NHAP?\s*SAU|CHUA\s*CONG\s*BO|THONG\s*BAO\s*SAU|LIEN\s*HE\s*SALES|TBA|CHUA\s*TU\s*AP\s*DUNG)\b/.test(norm(s || ''));
    let current=null, section=null, sectionHeading='', matrix=null, lastMatrix=null, limitTable=null, surchargeTable=null;
    const programs=[], warnings=[], placeholders=[], hotelSurchargeLimits=[], sharedPolicySections=[];
    const addProgram=(kind,row,label)=>{
      const p={id:key+':'+row, kind, headerRow:row, label, prices:[], stopSales:[], surchargeLimits:[], slots:Object.fromEntries(defs.map(([k,lbl])=>[k,{label:lbl,rows:[]}]))};
      programs.push(p); current=p; section=null; sectionHeading=''; matrix=null; lastMatrix=null; limitTable=null; surchargeTable=null; return p;
    };
    const push=(k,r,customCells=null)=>{
      if(!current) return;
      const rowObj = {row:r+1, cells: customCells || rows[r].filter(c=>c.text.trim()||c.number!==null)};
      current.slots[k].rows.push(rowObj);
      if (sectionHeading && (k === 'supplement' || k === 'children' || k === 'includes')) {
        let bucket = sharedPolicySections.find(b => b.sourceProgramId === current.id && b.heading === sectionHeading);
        if (!bucket) {
          bucket = { sourceProgramId: current.id, heading: sectionHeading, rowsBySlot: {} };
          sharedPolicySections.push(bucket);
        }
        if (!bucket.rowsBySlot[k]) bucket.rowsBySlot[k] = [];
        bucket.rowsBySlot[k].push(rowObj);
      }
    };
    for(let r=10;r<rows.length;r++) {
      if (activeHiddenRowSet.has(r + 1)) continue;
      const row=rows[r], text=txt(rows,r,0), h=first(text), pr=detectedProgram(h,row);
      if (!row.some(c=>c.text.trim()||c.number!==null)) {
        // BUG-02: Allow 1-2 blank rows right after table header if the next non-empty row has priced room data
        if (matrix && !matrix.rows.length) {
          let keepMatrix = false;
          for (let look = r + 1; look <= Math.min(rows.length - 1, r + 2); look++) {
            const nr = rows[look];
            if (!nr.some(c => c.text.trim() || c.number !== null)) continue;
            const nh = first(txt(rows, look, 0));
            const hasPrices = nr.slice(1).some(c => extractCellPriceNumber(c) !== null);
            if (hasPrices && !detectedProgram(nh, nr) && !classify(nh)) keepMatrix = true;
            break;
          }
          if (keepMatrix) continue;
        }
        section=null;sectionHeading='';matrix=null;limitTable=null;surchargeTable=null;continue;
      }
      if(pr==='placeholder'){placeholders.push({kind:'commit',row:r+1,label:text});section=null;sectionHeading='';matrix=null;lastMatrix=null;limitTable=null;surchargeTable=null;continue;}
      if(pr){ addProgram(pr,r+1,text); if(['contract','promo','commit','package'].includes(pr))push(pr,r);continue; }
      if (isSurchargeLimitTableHeader(row)) {
        const colMap = { scope: 0, target: 1, maxQty: 2, unit: 3, condition: 4 };
        for (let ci = 0; ci < row.length; ci += 1) {
          const ch = norm(row[ci]?.text || '');
          if (/^(?:PHAM\s*VI|HANG\s*PHONG\s*\/\s*PHAM\s*VI)/.test(ch)) colMap.scope = ci;
          else if (/\b(?:DOI\s*TUONG|LOAI)\b/.test(ch)) colMap.target = ci;
          else if (/\b(?:SO\s*LUONG\s*TOI\s*DA|TOI\s*DA|GIOI\s*HAN)\b/.test(ch)) colMap.maxQty = ci;
          else if (/\bDON\s*VI\b/.test(ch)) colMap.unit = ci;
          else if (/\bDIEU\s*KIEN\b/.test(ch)) colMap.condition = ci;
        }
        limitTable = { headerRow: r + 1, colMap };
        surchargeTable = null;
        matrix = null;
        section = 'rooms';
        push('rooms', r);
        continue;
      }
      if (isSurcharge5ColHeader(row)) {
        const colMap = { subject: 0, item: 1, price: 2, unit: 3, note: 4 };
        for (let ci = 0; ci < row.length; ci += 1) {
          const ch = norm(row[ci]?.text || '');
          if (/^(?:DOI\s*TUONG|LOAI\s*PHU\s*THU)\b/.test(ch)) colMap.subject = ci;
          else if (/\b(?:KHOAN\s*PHU\s*THU|NOI\s*DUNG|MUC\s*AP\s*DUNG)\b/.test(ch)) colMap.item = ci;
          else if (/\b(?:DON\s*GIA|MUC\s*PHU\s*THU|GIA\s*\(VND\))\b/.test(ch)) colMap.price = ci;
          else if (/\bDON\s*VI\b/.test(ch)) colMap.unit = ci;
          else if (/\b(?:CHINH\s*SACH|NGAY\s*AP\s*DUNG|GHI\s*CHU)\b/.test(ch)) colMap.note = ci;
        }
        surchargeTable = { headerRow: r + 1, colMap, lastSubject: '', lastPrice: '', lastUnit: '', lastNote: '' };
        limitTable = null;
        matrix = null;
        if (!section) section = 'supplement';
        push(section, r);
        continue;
      }
      const isSurchargeSubMatrix = section === 'supplement'
        && row.slice(1).some((c) => /\b(?:MUC\s*PHU\s*THU|PHU\s*THU)\b/.test(norm(c?.text || '')));
      if (!isSurchargeSubMatrix && /^(?:HANG (?:PHONG|VILLA)|LOAI (?:PHONG|VILLA)|(?:ROOM|VILLA) (?:TYPE|CATEGORY))(?:\s*(?:\/|\(|[-–—:])\s*[^0-9\n]{1,40}\)?)?(?:\s*[:–—-])?$/.test(h)) {
        if(!current)addProgram('untyped',r+1,'Bảng giá trước tiêu đề chương trình');
        // Capture up to 3 non-empty context/subtitle rows immediately above this matrix within the same program
        const preHeaderRows = [];
        const minPreRow = Math.max(10, current.headerRow, lastMatrix && lastMatrix.rows.length ? lastMatrix.rows[lastMatrix.rows.length - 1].row : current.headerRow);
        for (let prIdx = r - 1; prIdx >= minPreRow && preHeaderRows.length < 3; prIdx--) {
          if (activeHiddenRowSet.has(prIdx + 1)) continue;
          const prow = rows[prIdx];
          if (!prow || !prow.some(c => c.text.trim())) continue;
          const pText = prow.map(c => c.text.trim()).filter(Boolean).join(' ');
          const ph = first(txt(rows, prIdx, 0));
          if (detectedProgram(ph, prow)) break;
          preHeaderRows.unshift(pText);
        }
        matrix={headerRows:[r+1],preHeaderRows,columns:[],rows:[]}; lastMatrix=matrix; limitTable=null; surchargeTable=null; current.prices.push(matrix); section=null; sectionHeading=''; push('rooms',r); continue;
      }
      if(!current) { addProgram('untyped',r+1,'Cụm nguồn chưa nhận diện tên chương trình'); warnings.push('Có cụm trước tiêu đề chương trình: dòng '+(r+1)); }
      const k=classify(h);
      if (limitTable && !k) {
        const parsedLim = parseSurchargeLimitRow(row, r + 1, limitTable.colMap, getMergedCellText);
        if (parsedLim && (parsedLim.target || parsedLim.scope || parsedLim.condition)) {
          if (current) current.surchargeLimits.push(parsedLim);
          hotelSurchargeLimits.push({ ...parsedLim, programId: current?.id || '' });
          push('rooms', r);
          continue;
        }
        limitTable = null;
      }
      if (surchargeTable) {
        const cm = surchargeTable.colMap;
        const hasRightColsData = row.slice(1).some(c => c.text.trim() || c.number !== null);
        const isSurchargeBannerBreak = Boolean(k) && !hasRightColsData;
        if (!isSurchargeBannerBreak && (hasRightColsData || !k)) {
          const rawSubj = String(getVertMergedCellText(r + 1, cm.subject, surchargeTable.headerRow) || getMergedCellText(r + 1, cm.subject) || '').trim();
          const rawItem = String(getVertMergedCellText(r + 1, cm.item, surchargeTable.headerRow) || '').trim();
          const rawPrice = String(getVertMergedCellText(r + 1, cm.price, surchargeTable.headerRow) || '').trim();
          const rawUnit = String(getVertMergedCellText(r + 1, cm.unit, surchargeTable.headerRow) || '').trim();
          const rawNote = String(getVertMergedCellText(r + 1, cm.note, surchargeTable.headerRow) || getMergedCellText(r + 1, cm.note) || '').trim();
          const isRowTba = isTbaOrContactText(rawItem) || isTbaOrContactText(rawPrice) || isTbaOrContactText(rawNote);
          const ownSubjEmpty = !txt(rows, r, cm.subject).trim();
          const effSubj = rawSubj || ((rawItem && !isRowTba) ? surchargeTable.lastSubject : '');
          const effPrice = rawPrice || ((!rawSubj && rawItem && !isRowTba) ? surchargeTable.lastPrice : '');
          const effUnit = rawUnit || ((!rawSubj && rawItem && !isRowTba) ? surchargeTable.lastUnit : '');
          const effNote = rawNote || ((ownSubjEmpty && !merges.length && rawItem && !isRowTba) ? surchargeTable.lastNote : '');
          if (rawSubj) surchargeTable.lastSubject = rawSubj;
          if (rawPrice && !isRowTba) surchargeTable.lastPrice = rawPrice;
          if (rawUnit && !isRowTba) surchargeTable.lastUnit = rawUnit;
          if (rawNote && !isRowTba) surchargeTable.lastNote = rawNote;
          const synthCells = [
            effSubj ? { column: col(cm.subject), text: effSubj, number: null, links: [] } : null,
            rawItem ? { column: col(cm.item), text: rawItem, number: null, links: [] } : null,
            effPrice ? { column: col(cm.price), text: effPrice, number: null, links: [] } : null,
            effUnit ? { column: col(cm.unit), text: effUnit, number: null, links: [] } : null,
            effNote ? { column: col(cm.note), text: effNote, number: null, links: [] } : null
          ].filter(Boolean);
          if (synthCells.length) {
            push('supplement', r, synthCells);
            if (isChildPolicy5ColRow(effSubj, rawItem, effUnit, effNote)) {
              push('children', r, synthCells);
            }
            continue;
          }
        }
        surchargeTable = null;
      }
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
      if(k) {section=k;sectionHeading=text.trim();matrix=null;lastMatrix=null;limitTable=null;surchargeTable=null;}
      push(section||'notes',r);
    }

    // Distribute shared surcharge/child/includes sections (e.g. "BẢNG GIÁ PHỤ THU – SPRING SALE VÀ COMMIT 2027", "PHỤ THU LỄ TẾT 2027")
    for (const sec of sharedPolicySections) {
      const hNorm = norm(sec.heading);
      const secYears = [...hNorm.matchAll(/\b(20\d{2})\b/g)].map(m => Number(m[1]));
      const isExplicitMulti = /\b(?:HAI\s+CHUONG\s+TRINH|CAC\s+CHUONG\s+TRINH|TAT\s+CA\s+CHUONG\s+TRINH|SPRING\s+SALE\s+VA\s+COMMIT|VA\s+COMMIT)\b/.test(hNorm)
        || (/^(?:PHU\s+THU\s+LE[\s/&-]*TET|BANG\s+GIA\s+PHU\s+THU)\b/.test(hNorm) && secYears.length > 0 && !/\b(?:TACTICAL|OFFER|HOP\s+DONG|CONTRACT)\b/.test(hNorm));
      if (!isExplicitMulti) continue;
      const mentionsSpring = /\bSPRING\b/.test(hNorm);
      const mentionsCommit = /\bCOMMIT\b/.test(hNorm);
      for (const target of programs) {
        if (!target || target.id === sec.sourceProgramId) continue;
        const tNorm = norm(target.label || '');
        const tYears = [...tNorm.matchAll(/\b(20\d{2})\b/g)].map(m => Number(m[1]));
        const yearOk = !secYears.length || tYears.some(y => secYears.includes(y));
        if (!yearOk) continue;
        const kwOk = (!mentionsSpring && !mentionsCommit)
          || (mentionsSpring && /\bSPRING\b/.test(tNorm))
          || (mentionsCommit && /\bCOMMIT\b/.test(tNorm));
        if (!kwOk) continue;
        for (const [slotKey, secRows] of Object.entries(sec.rowsBySlot)) {
          if (!target.slots[slotKey]) continue;
          const existingRowNums = new Set(target.slots[slotKey].rows.map(rw => rw.row));
          for (const rw of secRows) {
            if (!existingRowNums.has(rw.row)) {
              target.slots[slotKey].rows.push(rw);
              existingRowNums.add(rw.row);
            }
          }
        }
      }
    }

    const extractStaySpansFromContext = (rawText, defaultYear = null, fallbackWins = null) => {
      const txtStr = String(rawText || '').trim();
      if (!txtStr) return [];
      // If both booking & stay clauses appear on the same line, parse ONLY the stay clause
      const mStayClause = /(?:thời\s*gian\s*(?:lưu\s*trú|ở)|lưu\s*trú|(?<=^|[·•;|.,\s])ở)\s*[:：]?\s*([^·•|\n]+)/iu.exec(txtStr);
      const hasBookClause = /(?:thời\s*gian\s*đặt|đặt\s*phòng|(?<=^|[·•;|.,\s])đặt\s*[:：])/iu.test(txtStr);
      const targetStr = (hasBookClause && mStayClause) ? mStayClause[1] : txtStr;
      let spans = parseFlexibleDateSpans(targetStr, defaultYear, fallbackWins).filter(sp => sp && !sp.conflict);
      if (!spans.length) {
        const mNam = /\b(?:NAM|BANG\s*GIA\s*NAM)\s*(20\d{2})\b/.exec(norm(targetStr));
        if (mNam) {
          const yy = Number(mNam[1]);
          spans = [{ from: `${yy}-01-01`, to: `${yy}-12-31`, conflict: false }];
        }
      }
      return spans;
    };

    const sourceHeaders = (matrixObj, defaultYear = null, stayWins = null) => {
      const { headerRows, rows: matrixRows = [] } = matrixObj;
      const maxLength = Math.max(0, ...headerRows.map(n => rows[n - 1].length));
      // Build effective header grid with safe horizontal group-header carry-forward ONLY for upper rows of multi-row room-price headers
      const effectiveGrid = headerRows.map(n => Array.from({ length: maxLength }, (_, c) => getMergedCellText(n, c)));
      if (headerRows.length >= 2) {
        const colsWithData = new Set();
        for (const rm of matrixRows) {
          for (const cell of (rm.cells || [])) colsWithData.add(cell.column);
          for (const sc of (rm.specialCells || [])) colsWithData.add(sc.column);
        }
        for (let hi = 0; hi < headerRows.length - 1; hi++) {
          let carry = '';
          for (let c = 1; c < maxLength; c++) {
            const own = effectiveGrid[hi][c];
            if (own) {
              if (!isOccupancyHeaderText(own)) carry = own;
            } else if (carry) {
              const hasLowerSub = effectiveGrid.slice(hi + 1).some(rArr => Boolean(rArr[c]));
              const hasColData = colsWithData.has(col(c));
              if (hasLowerSub || hasColData) {
                effectiveGrid[hi][c] = carry;
              }
            }
          }
        }
      }
      return Array.from({length:maxLength},(_,c)=>{
        const labels=[...new Set(effectiveGrid.map(rArr => rArr[c]).filter(Boolean))];
        const joinedLabels = labels.join(' · ');
        const marketInfo = extractRawMarketInfo(joinedLabels);
        const colBlackouts = extractSemanticBlackouts(joinedLabels, { fallbackYear: defaultYear, stayWindows: stayWins });
        const positiveLabels = colBlackouts.length ? stripBlackoutClausesForRule_(joinedLabels) : joinedLabels;
        const dateSpans = parseFlexibleDateSpans(positiveLabels, defaultYear, stayWins);
        const unit = parseHeaderUnit(joinedLabels);
        const colCondition = parseRateColumnCondition(joinedLabels);
        return {
          column: col(c),
          labels,
          stayNightsRule: parseStayNightsRule(joinedLabels),
          ...(dateSpans.length ? { dateSpans } : {}),
          ...(colBlackouts.length ? { blackouts: colBlackouts } : {}),
          ...(unit ? { unit } : {}),
          ...(colCondition.hasCondition ? { condition: colCondition } : {}),
          ...(isOccupancyHeaderText(joinedLabels) ? { isOccupancyColumn: true } : {}),
          ...(marketInfo.market ? {
            market: marketInfo.market,
            marketCode: marketInfo.marketCode,
            rawMarketLabel: marketInfo.rawMarketLabel,
            marketLabel: marketInfo.marketLabel
          } : {})
        };
      });
    };
    const extractTableLevelStayNightsRule = (preHeaderRows) => {
      if (!Array.isArray(preHeaderRows) || !preHeaderRows.length) return null;
      let bestMin = 0;
      for (const rawRow of preHeaderRows) {
        for (const clause of String(rawRow || '').split(/\r?\n|(?<=[.!?;])\s+/)) {
          const trimmed = clause.trim();
          if (!trimmed) continue;
          const folded = norm(trimmed);
          // Skip sentences scoping min-nights only to holidays, weekends, or specific sub-events
          if (/\b(?:LE[\s/&-]*TET|NGAY\s*LE|CUOI\s*TUAN|WEEKEND|PHAO\s*HOA|DIFF|GALA|CHI\s*AP\s*DUNG|VOI\s*GIAI\s*DOAN\s*LE|TRONG\s*(?:DIP|CAC\s*GIAI\s*DOAN)\s*(?:CUOI\s*TUAN|LE))\b/.test(folded)) {
            continue;
          }
          const rule = parseStayNightsRule(trimmed);
          if (rule?.kind === 'min' && rule.minNights >= 2 && rule.minNights > bestMin) {
            bestMin = rule.minNights;
          }
        }
      }
      return bestMin >= 2 ? { kind: 'min', minNights: bestMin } : null;
    };

    const preludeBookRow = prelude.find(p => p.items.some(c => /THOI\s*GIAN\s*DAT/.test(norm(c.text))));
    const preludeBookText = preludeBookRow
      ? preludeBookRow.items.filter(c => !/THOI\s*GIAN\s*DAT/.test(norm(c.text))).map(c => c.text.trim()).filter(Boolean).join(' ')
      : '';
    const preludeMarketRow = prelude.find(p => p.items.some(c => /DOI\s*TUONG\s*AP\s*DUNG/.test(norm(c.text))));
    const preludeMarketText = preludeMarketRow
      ? preludeMarketRow.items.filter(c => !/DOI\s*TUONG\s*AP\s*DUNG/.test(norm(c.text))).map(c => c.text.trim()).filter(Boolean).join(' ')
      : '';
    const preludeStayRow = prelude.find(p => p.items.some(c => /THOI\s*GIAN\s*LUU\s*TRU/.test(norm(c.text))));
    const preludeStayText = preludeStayRow ? preludeStayRow.items.map(c => c.text).join(' ') : '';
    const preludeStayValue = preludeStayRow
      ? preludeStayRow.items.filter(c => !/THOI\s*GIAN\s*LUU\s*TRU/.test(norm(c.text))).map(c => c.text.trim()).filter(Boolean).join(' ')
      : '';
    const preludeText = prelude.flatMap(p => p.items.map(c => c.text)).join('\n');
    const preludeStaySpansRaw = extractStaySpansFromContext(preludeStayText, null, null);
    const preludeStayWindows = preludeStaySpansRaw.length ? preludeStaySpansRaw : parseFlexibleDateSpans(preludeText, null, null);
    const preludeStayYears = [...new Set(preludeStayWindows.flatMap(w => [Number(String(w.from).slice(0, 4)), Number(String(w.to).slice(0, 4))]).filter(y => y >= 2020 && y <= 2100))];
    const preludeDefaultYear = preludeStayYears.length === 1 ? preludeStayYears[0] : null;
    const isDedicatedHolidayColumn = (joinedNorm) => /\b(?:CAC\s*NGAY\s*LE|NGAY\s*LE|LE[\s/&-]*TET|GIA\s*LE|HOLIDAYS?|FESTIVE)\b/.test(joinedNorm) && !/\bTRU\s+(?:CAC\s+)?(?:NGAY\s*)?(?:LE|LE[\s/&-]*TET)\b/.test(joinedNorm);
    const isHolidayExcludedColumn = (joinedNorm) => /\b(?:TRU|NGOAI\s*TRU|LOAI\s*TRU|EXCEPT|EXCLUDING)\s+(?:CAC\s+)?(?:NGAY\s*)?(?:LE[\s/&-]*TET|LE|HOLIDAYS?)\b/.test(joinedNorm);
    const allKnownRooms = [];
    for(const p of programs) {
      const progYears = [...new Set([...String(p.label || '').matchAll(/\b(20\d{2})\b/g)].map(m => Number(m[1])))];
      const progDefaultYear = progYears.length === 1 ? progYears[0] : (progYears.length === 0 ? preludeDefaultYear : null);
      const yearSafePreludeWins = progDefaultYear
        ? filterStayWindowsForYear(preludeStayWindows, progDefaultYear)
        : preludeStayWindows;
      const progLabelSpans = extractStaySpansFromContext(p.label || '', progDefaultYear, yearSafePreludeWins);
      const progSlotTexts = ['period', 'notes', 'terms', 'validity', 'rooms', 'supplement', 'includes']
        .flatMap(sk => (p.slots?.[sk]?.rows || []).map(rw => rw.cells.map(c => c.text).filter(Boolean).join(' ')));
      const progValiditySpans = (p.slots?.validity?.rows || [])
        .flatMap(rw => extractStaySpansFromContext(rw.cells.map(c => c.text).filter(Boolean).join(' '), progDefaultYear, yearSafePreludeWins));
      const progCombinedNotes = norm(progSlotTexts.join('\n'));
      const hasCapacityOnlyCue = /\bSO\s*KHACH\s*(?:LA|CHI\s*LA)\s*SUC\s*CHUA\b|\bSUC\s*CHUA\s*TOI\s*DA\s*KHONG\s*BAO\s*GOM\b/.test(progCombinedNotes);

      // Extract footer date legends below table (e.g. TMS: "Kỳ A: ...", "Lễ/Tết kỳ A: ... . Kỳ B: ...", Hải An HN: "• Lễ/Tết: ...")
      const footerDateLegends = [];
      const programHolidaySpans = [];
      const seenHol = new Set();
      for (const rawBlock of progSlotTexts) {
        for (const rawLine of String(rawBlock || '').split(/\r?\n/)) {
          const cleanedLine = rawLine.replace(/^[•\-*+\s]+/, '').trim();
          if (!cleanedLine) continue;
          // Split compound legend sentences like "Lễ/Tết kỳ A: 01/01, 05–09/02, 31/12. Kỳ B: 30/04–01/05."
          const subParts = cleanedLine.split(/(?<=\.)\s+(?=(?:Kỳ|Lễ|Giai\s*đoạn|Mùa)\b)/iu);
          let prevPrefix = '';
          for (const sub of subParts) {
            const mLeg = /^([^:：]{2,56})[:：]\s*(.+)$/.exec(sub.trim());
            if (!mLeg) continue;
            let keyNorm = norm(mLeg[1]).replace(/\s+/g, ' ').trim();
            const spans = parseFlexibleDateSpans(mLeg[2], progDefaultYear, yearSafePreludeWins).filter(sp => sp && !sp.conflict);
            if (keyNorm && spans.length) {
              if (/^LE[\s/&-]*TET\b/.test(keyNorm)) prevPrefix = 'LE/TET ';
              else if (prevPrefix && /^KY\s+[A-Z0-9]\b/.test(keyNorm)) keyNorm = (prevPrefix + keyNorm).replace(/\s+/g, ' ').trim();
              footerDateLegends.push({ keyNorm, rawKey: mLeg[1].trim(), spans });
              if (/\b(?:LE[\s/&-]*TET|GIAI\s*DOAN\s*TET|NGAY\s*LE|TET\s*DUONG|TET\s*AM|TET\s*NGUYEN|GIO\s*TO|QUOC\s*KHANH|GIANG\s*SINH|NAM\s*MOI|GIAI\s*PHONG|CHIEN\s*THANG)\b/.test(keyNorm)) {
                for (const sp of spans) {
                  const hk = `${sp.from}..${sp.to}`;
                  if (!seenHol.has(hk)) { seenHol.add(hk); programHolidaySpans.push(sp); }
                }
              }
            }
          }
          // Also harvest tabular holiday rows (e.g. VOCO Scenia: "Tết Dương lịch Tất cả hạng 01/01/2026 ...")
          const lnNorm = norm(cleanedLine);
          if (/^(?:TET\s*DUONG|TET\s*AM|TET\s*NGUYEN|GIO\s*TO|GIAI\s*PHONG|QUOC\s*KHANH|GIANG\s*SINH|NAM\s*MOI|NGAY\s*CHIEN\s*THANG|NGAY\s*QUOC\s*KHANH)\b/.test(lnNorm)) {
            const hSpans = parseFlexibleDateSpans(cleanedLine, progDefaultYear, yearSafePreludeWins).filter(sp => sp && !sp.conflict);
            for (const sp of hSpans) {
              const hk = `${sp.from}..${sp.to}`;
              if (!seenHol.has(hk)) { seenHol.add(hk); programHolidaySpans.push(sp); }
            }
          }
        }
      }

      for(const m of p.prices) {
        const matrixPreText = Array.isArray(m.preHeaderRows) ? m.preHeaderRows.join('\n') : '';
        const matrixStaySpans = extractStaySpansFromContext(matrixPreText, progDefaultYear, yearSafePreludeWins);
        const effStayWins = matrixStaySpans.length
          ? matrixStaySpans
          : (progLabelSpans.length
            ? progLabelSpans
            : (progValiditySpans.length ? progValiditySpans : yearSafePreludeWins));
        m.columns=sourceHeaders(m, progDefaultYear, effStayWins);
        const tableRule = extractTableLevelStayNightsRule(m.preHeaderRows);
        if (tableRule) {
          m.tableStayNightsRule = tableRule;
          for (let ci = 1; ci < m.columns.length; ci++) {
            const colDef = m.columns[ci];
            if (!colDef || colDef.isOccupancyColumn) continue;
            if (!colDef.stayNightsRule) {
              colDef.stayNightsRule = { ...tableRule };
            } else if (colDef.stayNightsRule.kind === 'min' && tableRule.minNights > colDef.stayNightsRule.minNights) {
              colDef.stayNightsRule = { kind: 'min', minNights: tableRule.minNights };
            }
          }
        }
        // Resolve footer date legends and inherited stayWindow onto columns missing explicit header dateSpans
        for (let ci = 0; ci < m.columns.length; ci++) {
          const colDef = m.columns[ci];
          if (ci === 0 || colDef.isOccupancyColumn) continue;
          if (Array.isArray(colDef.dateSpans) && colDef.dateSpans.length) continue;
          const colNorm = norm((colDef.labels || []).join(' ')).replace(/\s+/g, ' ').trim();
          if (!colNorm) continue;
          if (footerDateLegends.length) {
            const matchedLeg = footerDateLegends.find((leg) => colNorm === leg.keyNorm)
              || footerDateLegends
                .filter((leg) => colNorm.includes(leg.keyNorm))
                .sort((a, b) => b.keyNorm.length - a.keyNorm.length)[0];
            if (matchedLeg) {
              colDef.dateSpans = matchedLeg.spans;
              colDef.dateLegendKey = matchedLeg.rawKey;
              continue;
            }
          }
          if (isDedicatedHolidayColumn(colNorm)) {
            if (programHolidaySpans.length) {
              colDef.dateSpans = programHolidaySpans;
            }
            continue;
          }
          if (effStayWins.length) {
            colDef.dateSpans = effStayWins;
            colDef.inheritedStayWindow = true;
          }
        }
        // Inherit sibling dedicated holiday column dateSpans into "(trừ ngày lễ)" columns' blackouts
        const siblingHolSpans = [];
        const seenSibHol = new Set();
        for (let ci = 1; ci < m.columns.length; ci++) {
          const colDef = m.columns[ci];
          if (!colDef || colDef.isOccupancyColumn || !Array.isArray(colDef.dateSpans) || !colDef.dateSpans.length) continue;
          const colNorm = norm((colDef.labels || []).join(' ')).replace(/\s+/g, ' ').trim();
          if (!isDedicatedHolidayColumn(colNorm)) continue;
          for (const sp of colDef.dateSpans) {
            if (!sp?.from || !sp?.to || sp.conflict) continue;
            const hk = `${sp.from}..${sp.to}`;
            if (!seenSibHol.has(hk)) {
              seenSibHol.add(hk);
              siblingHolSpans.push({ from: sp.from, to: sp.to, conflict: false });
            }
          }
        }
        if (siblingHolSpans.length) {
          for (let ci = 1; ci < m.columns.length; ci++) {
            const colDef = m.columns[ci];
            if (!colDef || colDef.isOccupancyColumn) continue;
            const colNorm = norm((colDef.labels || []).join(' ')).replace(/\s+/g, ' ').trim();
            if (!isHolidayExcludedColumn(colNorm)) continue;
            const curBo = Array.isArray(colDef.blackouts) ? [...colDef.blackouts] : [];
            const seenBo = new Set(curBo.map(x => `${x.from}..${x.to}`));
            for (const hs of siblingHolSpans) {
              const hk = `${hs.from}..${hs.to}`;
              if (!seenBo.has(hk)) { seenBo.add(hk); curBo.push({ ...hs }); }
            }
            colDef.blackouts = curBo;
          }
        }
        // Extract occupancy column values (SỐ KHÁCH / SỐ KHÁCH TIÊU CHUẨN)
        const occColIdx = m.columns.findIndex((c) => c.isOccupancyColumn === true);
        const occColHeader = occColIdx >= 0 ? (m.columns[occColIdx].labels || []).join(' ') : '';
        const isStandardOccHeader = /\bSO\s*KHACH\s*TIEU\s*CHUAN\b/.test(norm(occColHeader));
        for (const rm of m.rows) {
          if (rm?.room) allKnownRooms.push(rm.room);
          if (occColIdx >= 0) {
            const rawOcc = String(getMergedCellText(rm.row, occColIdx) || '').trim();
            const occNorm = norm(rawOcc);
            const isMissing = !rawOcc || /^(?:-|—|–|LIEN\s*HE(?:\s*SALES)?|TBA|N\/A)$/.test(occNorm);
            const hasExplicitChildAge = !isMissing && /\b(?:TE|TRE(?:\s*EM)?|BE|CHILD)\b/.test(occNorm) && /(?:DUOI|<|<=|\d+\s*[-–—]\s*\d+|\d+\s*TUOI)/.test(occNorm);
            rm.occupancyColumnHeader = occColHeader;
            rm.occupancyRaw = isMissing ? null : rawOcc;
            rm.occupancySourceType = isMissing
              ? 'MISSING'
              : (hasCapacityOnlyCue ? 'CAPACITY_ONLY' : (isStandardOccHeader ? 'INCLUDED_STANDARD' : 'UNVERIFIED_SO_KHACH'));
            rm.sourceOccupancyOnly = hasCapacityOnlyCue;
            rm.includedChildrenVerified = !hasCapacityOnlyCue && hasExplicitChildAge;
          }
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
      bookingPeriod: preludeBookText, stayPeriod: preludeStayValue, marketText: preludeMarketText,
      source:{rows:rows.length,columns:Math.max(0,...rows.map(r=>r.length)),merges},prelude,programs,placeholders,
      stopSales: hotelStopSales,
      surchargeLimits: hotelSurchargeLimits,
      warnings:[...new Set(warnings)],priceMode:'reference_only',publishAllowed:false,
      ...(hiddenRowAudit ? { hiddenRowAudit } : {})};
  }
  return Object.freeze({
    parse,
    defs,
    schemaVersion,
    isPolicyStatementHeading,
    normalizeViDateText,
    extractYearsFromText,
    parseFlexibleDateSpans,
    parseAgeBandSpec,
    extractSemanticBlackouts,
    parseRateColumnCondition,
    parseStayNightsRule,
    extractActiveHiddenPriceRowNumbers,
    extractRawMarketInfo,
    extractStopSalesFromText,
    classifySurchargeLimitTarget,
    parseExclusiveOccupancyPlan
  });
})();
if (typeof module !== 'undefined' && module.exports) module.exports = TimesSheet;
