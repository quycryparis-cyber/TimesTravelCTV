/* TimesTravelCTV v3.0 | Trình soạn bài Landtour & Tour trọn gói kiểu Word (chèn bảng, chèn ảnh, thumbnail, từ khóa tìm kiếm & ánh xạ ngược về Sheet).
 * Chuẩn giao diện chữ thuần — 0 icon emoji. */
import { formatPrice, CLOSING } from '../PortalData.js';
import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import { loadDomPurify } from '../utils/lazyVendor.js';

let _domPurify = null;
if (typeof window !== 'undefined') {
  loadDomPurify().then(dp => {
    const inst = dp?.default || dp;
    if (inst && typeof inst.sanitize === 'function') _domPurify = inst;
  }).catch(() => {});
}

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};
const btn = (label, onClick, cls = 'action soft') => {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = onClick;
  return b;
};

const ALLOWED_TAGS = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'H3', 'H4', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'IMG', 'HR', 'SPAN', 'DIV']);
const DOMPURIFY_TAGS = [...ALLOWED_TAGS].map(t => t.toLowerCase());
const DOMPURIFY_ATTR = ['src', 'alt', 'colspan', 'rowspan'];

/** Strict allowlist sanitizer (DOMPurify + DOMParser fallback) preventing XSS/script injection in rich articles */
export function sanitizeRichHtml(rawHtml) {
  const src = String(rawHtml || '');
  if (!src.trim()) return '';
  if (_domPurify && typeof _domPurify.sanitize === 'function') {
    const cleaned = _domPurify.sanitize(src, {
      ALLOWED_TAGS: DOMPURIFY_TAGS,
      ALLOWED_ATTR: DOMPURIFY_ATTR,
      ALLOW_DATA_ATTR: false,
      FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'link', 'meta']
    });
    if (typeof DOMParser === 'undefined') return cleaned;
    const checkDoc = new DOMParser().parseFromString('<div>' + cleaned + '</div>', 'text/html');
    const checkRoot = checkDoc.body.firstElementChild;
    if (checkRoot) {
      for (const img of checkRoot.querySelectorAll('img')) {
        const safeUrl = normalizeMediaUrl(img.getAttribute('src') || '');
        if (!safeUrl) img.removeAttribute('src');
        else img.setAttribute('src', safeUrl);
      }
      return checkRoot.innerHTML;
    }
    return cleaned;
  }
  if (typeof DOMParser === 'undefined') {
    // Node/test fallback sanitizer
    return src
      .replace(/<\s*(?:script|style|iframe|object|embed|form)[^>]*>[\s\S]*?<\s*\/\s*(?:script|style|iframe|object|embed|form)\s*>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/javascript\s*:/gi, '');
  }
  const doc = new DOMParser().parseFromString('<div>' + src + '</div>', 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';
  const walk = (node) => {
    const children = [...node.childNodes];
    for (const child of children) {
      if (child.nodeType === 3) continue; // Text node
      if (child.nodeType !== 1) { child.remove(); continue; }
      const tag = child.tagName.toUpperCase();
      if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META', 'FORM'].includes(tag)) {
        child.remove();
        continue;
      }
      if (!ALLOWED_TAGS.has(tag)) {
        walk(child);
        const frag = doc.createDocumentFragment();
        while (child.firstChild) frag.appendChild(child.firstChild);
        child.replaceWith(frag);
        continue;
      }
      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase();
        const val = attr.value || '';
        if (name.startsWith('on')) { child.removeAttribute(attr.name); continue; }
        if (tag === 'IMG' && name === 'src') {
          const safeUrl = normalizeMediaUrl(val);
          if (!safeUrl) child.removeAttribute('src');
          else child.setAttribute('src', safeUrl);
        } else if (tag === 'IMG' && name === 'alt') {
          child.setAttribute('alt', val.slice(0, 200));
        } else if ((tag === 'TD' || tag === 'TH') && (name === 'colspan' || name === 'rowspan')) {
          const n = Math.min(12, Math.max(1, parseInt(val, 10) || 1));
          child.setAttribute(name, String(n));
        } else {
          child.removeAttribute(attr.name);
        }
      }
      walk(child);
    }
  };
  walk(root);
  return root.innerHTML;
}

export function buildLandtourPostText(item, markup = 0) {
  const lines = [];
  const kindLabel = item.kind === 'package' ? 'TOUR TRỌN GÓI' : 'LANDTOUR KHỞI HÀNH HẰNG NGÀY';
  lines.push(`${kindLabel}: ${item.title || ''}`);
  if (item.destination) lines.push(`Điểm đến: ${item.destination}`);
  if (item.departure) lines.push(`Thời gian / Khởi hành: ${item.departure}`);
  if (item.validPeriod) lines.push(`Hiệu lực: ${item.validPeriod}`);
  if (item.shortDesc) lines.push('', item.shortDesc);
  if (Array.isArray(item.prices) && item.prices.length) {
    lines.push('', 'Bảng giá tham khảo:');
    for (const r of item.prices) {
      const base = Number(r.agencyPrice || r.retailPrice || 0);
      const finalPrice = base > 0 ? formatPrice(base + markup) : 'Liên hệ';
      lines.push(`- ${r.label || 'Tiêu chuẩn'}: ${finalPrice}/${r.unit || 'khách'}`);
    }
  }
  if (item.includes) lines.push('', 'Bao gồm:', item.includes);
  if (item.childPolicy) lines.push('', 'Chính sách trẻ em:', item.childPolicy);
  if (item.surcharges) lines.push('', 'Phụ thu:', item.surcharges);
  if (item.notes) lines.push('', 'Lưu ý:', item.notes);
  lines.push('', CLOSING);
  return lines.join('\n');
}

async function compressImageFile(file, maxW = 900, quality = 0.76, maxBytes = 0) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error('Không đọc được ảnh.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(Error('Định dạng ảnh không hợp lệ (hãy dùng JPG, PNG hoặc WebP).'));
      img.onload = () => {
        const renderAt = (wLimit, q) => {
          const scale = Math.min(1, wLimit / Math.max(img.width || 1, 1));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          return canvas.toDataURL('image/jpeg', q);
        };
        let out = renderAt(maxW, quality);
        if (maxBytes > 0) {
          const steps = [[720, 0.68], [600, 0.62], [480, 0.56], [400, 0.5]];
          for (const [wl, q] of steps) {
            if (out.length <= maxBytes) break;
            out = renderAt(wl, q);
          }
        }
        resolve(out);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function makeEmptyTour() {
  return {
    id: 'lt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    kind: 'landtour',
    title: '',
    destination: 'Đà Nẵng',
    keywords: '',
    thumbnail: '',
    shortDesc: '',
    departure: '',
    validPeriod: '',
    prices: [{ label: 'Người lớn', retailPrice: 0, agencyPrice: 0, unit: 'khách' }],
    contentHtml: '<p>Nhập lịch trình chi tiết từng chặng tại đây. Có thể in đậm, thêm danh sách, chèn bảng lịch trình hoặc chèn ảnh minh họa.</p>',
    includes: '',
    childPolicy: '',
    surcharges: '',
    notes: '',
    active: true
  };
}

export function renderLandtourEditor(container, ctx) {
  container.replaceChildren();
  let items = structuredClone(ctx.landtours || []);
  let editing = ctx.editTourId ? structuredClone(items.find(x => x.id === ctx.editTourId) || makeEmptyTour()) : null;
  let filterKind = 'all';

  const statusBar = el('p', '', 'p4note');
  statusBar.setAttribute('role', 'status');
  const setStatus = (msg) => { statusBar.textContent = msg; };

  const body = el('div');
  container.append(statusBar, body);

  async function saveTour(tour, operation = 'upsert') {
    setStatus('Đang lưu bài viết lên hệ thống và ánh xạ ngược về Google Sheet…');
    try {
      const tok = await ctx.getAdminToken();
      if (!tok) throw Error('Vui lòng đăng nhập bằng tài khoản được cấp quyền viết bài.');
      const cleanTour = {
        ...tour,
        title: String(tour.title || '').trim(),
        destination: String(tour.destination || '').trim(),
        keywords: String(tour.keywords || '').trim(),
        thumbnail: normalizeMediaUrl(tour.thumbnail) || String(tour.thumbnail || '').trim(),
        shortDesc: String(tour.shortDesc || '').trim(),
        departure: String(tour.departure || '').trim(),
        validPeriod: String(tour.validPeriod || '').trim(),
        contentHtml: sanitizeRichHtml(tour.contentHtml || ''),
        prices: (tour.prices || []).filter(r => r.label || r.retailPrice || r.agencyPrice).map(r => ({
          label: String(r.label || '').trim(),
          retailPrice: Math.max(0, Math.round(Number(r.retailPrice || 0))),
          agencyPrice: Math.max(0, Math.round(Number(r.agencyPrice || 0))),
          unit: String(r.unit || 'khách').trim()
        })),
        updatedAt: new Date().toISOString()
      };
      if (operation === 'delete') {
        items = items.filter(x => x.id !== cleanTour.id);
      } else {
        if (!cleanTour.title) throw Error('Vui lòng nhập tiêu đề bài viết.');
        const idx = items.findIndex(x => x.id === cleanTour.id);
        if (idx >= 0) items[idx] = cleanTour;
        else items.unshift(cleanTour);
      }
      const payloadSize = JSON.stringify(items).length;
      if (payloadSize > 900000) {
        throw Error('Tổng dung lượng ảnh nhúng vượt quá giới hạn 900KB của Firestore. Hãy bấm "Tải ảnh từ máy" lại để đẩy lên Google Drive hoặc dán đường dẫn ảnh Drive.');
      }
      await ctx.firestore.saveLandtours(items, tok);
      ctx.onUpdatedLandtours?.(items);
      let sheetNote = '';
      if (ctx.webhookUrl) {
        const res = await ctx.firestore.syncBackToSheet(ctx.webhookUrl, {
          action: 'webSyncBackTour',
          idToken: tok,
          operation,
          tour: cleanTour
        });
        sheetNote = res?.ok ? ' Đã ánh xạ ngược về Google Sheet.' : ' (Đã lưu trực tuyến lên web; cập nhật Apps Script v3.0 trên Sheet để bật ghi ngược tự động.)';
      }
      setStatus((operation === 'delete' ? 'Đã xóa bài viết.' : 'Đã lưu bài viết "' + cleanTour.title + '".') + sheetNote);
      editing = null;
      draw();
    } catch (e) {
      setStatus('Chưa lưu được: ' + (e?.status === 403 ? 'Tài khoản chưa có quyền viết bài (write_content).' : (e?.message || 'Lỗi kết nối.')));
    }
  }

  function renderList() {
    const box = el('div', undefined, 'p4input');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', `Quản lý bài viết Landtour & Tour trọn gói (${items.length})`),
      btn('Viết bài mới', () => { editing = makeEmptyTour(); draw(); }, 'action p4primary')
    );
    box.append(head);

    const fbar = el('div', undefined, 'tt-lt-filters');
    for (const [k, lbl] of [['all', 'Tất cả'], ['landtour', 'Landtour khởi hành hằng ngày'], ['package', 'Tour trọn gói']]) {
      fbar.append(btn(lbl, () => { filterKind = k; draw(); }, filterKind === k ? 'action p4primary' : 'action soft'));
    }
    box.append(fbar);

    const shown = items.filter(x => filterKind === 'all' || x.kind === filterKind);
    if (!shown.length) {
      box.append(el('p', 'Chưa có bài viết nào trong nhóm này. Bấm "Viết bài mới" để bắt đầu soạn thảo.', 'p4note'));
      return box;
    }

    for (const it of shown) {
      const card = el('div', undefined, 'tt-admin-card');
      const ch = el('div', undefined, 'ds-sec-head');
      const titleWrap = el('div');
      titleWrap.append(
        el('span', it.kind === 'package' ? 'Tour trọn gói' : 'Landtour', 'tt-role-pill'),
        el('strong', ' ' + (it.title || 'Chưa đặt tên'))
      );
      const acts = el('div', undefined, 'p4controls');
      acts.append(
        btn('Chỉnh sửa', () => { editing = structuredClone(it); draw(); }, 'action p4primary'),
        btn('Xóa bài', () => { if (confirm('Xóa bài viết "' + it.title + '"?')) saveTour(it, 'delete'); })
      );
      ch.append(titleWrap, acts);
      card.append(ch);
      const minAgency = (it.prices || []).map(p => Number(p.agencyPrice || p.retailPrice || 0)).filter(n => n > 0);
      const meta = [it.destination, it.departure, minAgency.length ? 'Giá đại lý từ ' + formatPrice(Math.min(...minAgency)) : ''].filter(Boolean).join(' · ');
      if (meta) card.append(el('p', meta, 'p4note'));
      if (it.shortDesc) card.append(el('p', it.shortDesc));
      box.append(card);
    }
    return box;
  }

  function renderEditorForm() {
    const form = el('div', undefined, 'p4input tt-admin-card');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', editing.title ? 'Chỉnh sửa bài viết' : 'Soạn bài viết Landtour / Tour trọn gói mới'),
      btn('Quay lại danh sách', () => { editing = null; draw(); })
    );
    form.append(head);

    const g1 = el('div', undefined, 'p4grid');
    const lKind = el('label', 'Phân loại bài viết');
    const sKind = el('select');
    for (const [v, t] of [['landtour', 'Landtour (khởi hành hằng ngày / ghép khách lẻ)'], ['package', 'Tour trọn gói (thiết kế đoàn đi riêng)']]) {
      const o = el('option', t); o.value = v; sKind.append(o);
    }
    sKind.value = editing.kind || 'landtour';
    sKind.onchange = () => { editing.kind = sKind.value; };
    lKind.append(sKind);

    const lTitle = el('label', 'Tiêu đề bài viết');
    const iTitle = el('input'); iTitle.value = editing.title || ''; iTitle.placeholder = 'Ví dụ: Bà Nà Hills 1 ngày · Khởi hành hằng ngày';
    iTitle.oninput = () => { editing.title = iTitle.value; };
    lTitle.append(iTitle);

    const lDest = el('label', 'Điểm đến / Tỉnh thành');
    const iDest = el('input'); iDest.value = editing.destination || ''; iDest.placeholder = 'Ví dụ: Đà Nẵng, Phú Quốc, Hạ Long';
    iDest.oninput = () => { editing.destination = iDest.value; };
    lDest.append(iDest);

    const lKw = el('label', 'Từ khóa tra cứu trên thanh tìm kiếm');
    const iKw = el('input'); iKw.value = editing.keywords || ''; iKw.placeholder = 'Ví dụ: ba na, cau vang, da nang, landtour';
    iKw.oninput = () => { editing.keywords = iKw.value; };
    lKw.append(iKw);

    const lDep = el('label', 'Giờ khởi hành / Thời lượng');
    const iDep = el('input'); iDep.value = editing.departure || ''; iDep.placeholder = 'Ví dụ: 07h30 – 17h00 hoặc 3N2Đ';
    iDep.oninput = () => { editing.departure = iDep.value; };
    lDep.append(iDep);

    const lVal = el('label', 'Hiệu lực áp dụng');
    const iVal = el('input'); iVal.value = editing.validPeriod || ''; iVal.placeholder = 'Ví dụ: 20/09/2026 – 31/12/2026';
    iVal.oninput = () => { editing.validPeriod = iVal.value; };
    lVal.append(iVal);

    g1.append(lKind, lTitle, lDest, lKw, lDep, lVal);
    form.append(g1);

    // Thumbnail picker (auto-uploads HD cover to Drive when webhook available, else adaptive <=34KB JPEG!)
    const lThumb = el('label', 'Ảnh bìa bài viết (Thumbnail hiển thị ngoài danh sách & đầu bài)');
    const tRow = el('div', undefined, 'ds-media-row');
    const iThumb = el('input'); iThumb.type = 'text'; iThumb.value = editing.thumbnail || ''; iThumb.placeholder = 'Dán đường dẫn ảnh, link Google Drive hoặc bấm Tải ảnh từ máy…';
    const thumbPreview = el('img', undefined, 'ds-thumb-preview');
    thumbPreview.alt = 'Ảnh bìa bài viết';
    thumbPreview.onerror = () => {
      thumbPreview.hidden = true;
      setStatus('Đường dẫn ảnh bìa không tải được (nếu là link Google Drive, hãy chia sẻ chế độ "Bất kỳ ai có đường liên kết").');
    };
    const refreshThumb = () => {
      const u = normalizeMediaUrl(editing.thumbnail);
      thumbPreview.hidden = !u;
      if (u) thumbPreview.src = u;
    };
    iThumb.oninput = () => { editing.thumbnail = iThumb.value.trim(); refreshThumb(); };
    const tFile = el('input'); tFile.type = 'file'; tFile.accept = 'image/*'; tFile.hidden = true;
    const tBtn = btn('Tải ảnh từ máy', () => tFile.click(), 'action p4primary');
    const tClear = btn('Xóa ảnh bìa', () => { editing.thumbnail = ''; iThumb.value = ''; refreshThumb(); }, 'action soft');
    tFile.onchange = async () => {
      const f = tFile.files?.[0]; if (!f) return;
      tBtn.disabled = true; tBtn.textContent = 'Đang tải ảnh bìa…';
      try {
        const hdDataUrl = await compressImageFile(f, 1100, 0.8);
        let finalUrl = '';
        if (ctx.webhookUrl && typeof ctx.firestore?.uploadWebMedia === 'function') {
          const tok = await ctx.getAdminToken?.().catch(() => null);
          if (tok) {
            const up = await ctx.firestore.uploadWebMedia(ctx.webhookUrl, tok, hdDataUrl, 'tour_cover');
            if (up?.ok && up.url) finalUrl = up.url;
          }
        }
        if (!finalUrl) {
          finalUrl = await compressImageFile(f, 640, 0.68, 36000);
        }
        editing.thumbnail = finalUrl; iThumb.value = finalUrl; refreshThumb();
        setStatus(finalUrl.startsWith('http') ? 'Đã tải ảnh bìa HD lên Google Drive thành công. Bấm "Lưu & Đăng lên web" để hoàn tất.' : 'Đã nén ảnh bìa gọn nhẹ thành công. Bấm "Lưu & Đăng lên web" để hoàn tất.');
      } catch (e) { setStatus(e.message || 'Không đọc được ảnh.'); }
      finally { tBtn.disabled = false; tBtn.textContent = 'Tải ảnh từ máy'; tFile.value = ''; }
    };
    tRow.append(iThumb, tBtn, tClear, tFile);
    lThumb.append(tRow);
    refreshThumb();
    form.append(lThumb, thumbPreview);

    // Short description
    const lShort = el('label', 'Mô tả ngắn gọn (hiển thị trên thẻ bài viết)');
    const iShort = el('textarea'); iShort.rows = 2; iShort.value = editing.shortDesc || '';
    iShort.placeholder = 'Tóm tắt điểm nhấn hấp dẫn nhất trong 1–2 câu…';
    iShort.oninput = () => { editing.shortDesc = iShort.value; };
    lShort.append(iShort);
    form.append(lShort);

    // Dynamic Price Table
    const priceSec = el('div', undefined, 'tt-admin-card');
    const pHead = el('div', undefined, 'ds-sec-head');
    pHead.append(
      el('h3', 'Bảng giá khách lẻ & giá đại lý / CTV'),
      btn('Thêm dòng giá', () => {
        editing.prices.push({ label: '', retailPrice: 0, agencyPrice: 0, unit: 'khách' });
        renderPriceRows();
      })
    );
    priceSec.append(pHead);
    const priceList = el('div');
    const renderPriceRows = () => {
      priceList.replaceChildren();
      editing.prices.forEach((row, idx) => {
        const rGrid = el('div', undefined, 'p4grid');
        const la = el('label', 'Đối tượng / Tùy chọn');
        const ia = el('input'); ia.value = row.label || ''; ia.placeholder = 'Vd: Có Buffet trưa / Không Buffet';
        ia.oninput = () => { row.label = ia.value; }; la.append(ia);

        const lb = el('label', 'Giá khách lẻ (VNĐ)');
        const ib = el('input'); ib.type = 'number'; ib.min = '0'; ib.step = '1000'; ib.value = String(row.retailPrice || 0);
        ib.oninput = () => { row.retailPrice = Number(ib.value || 0); }; lb.append(ib);

        const lc = el('label', 'Giá Đại lý / CTV (VNĐ)');
        const ic = el('input'); ic.type = 'number'; ic.min = '0'; ic.step = '1000'; ic.value = String(row.agencyPrice || 0);
        ic.oninput = () => { row.agencyPrice = Number(ic.value || 0); }; lc.append(ic);

        const ld = el('label', 'Đơn vị');
        const id = el('input'); id.value = row.unit || 'khách';
        id.oninput = () => { row.unit = id.value; }; ld.append(id);

        rGrid.append(la, lb, lc, ld);
        const wrap = el('div', undefined, 'p4block');
        wrap.append(rGrid);
        if (editing.prices.length > 1) {
          wrap.append(btn('Xóa dòng này', () => { editing.prices.splice(idx, 1); renderPriceRows(); }));
        }
        priceList.append(wrap);
      });
    };
    renderPriceRows();
    priceSec.append(priceList);
    form.append(priceSec);

    // Word-like Rich Text Editor (Bold, Italic, Underline, H3, List, Insert Table, Insert Image)
    form.append(el('h3', 'Nội dung chi tiết & Lịch trình chương trình (trình soạn thảo kiểu Word)'));
    const rteWrap = el('div', undefined, 'tt-rte-wrap');
    const toolbar = el('div', undefined, 'tt-rte-toolbar');
    const rteBody = el('div', undefined, 'tt-rte-body');
    rteBody.contentEditable = 'true';
    rteBody.innerHTML = sanitizeRichHtml(editing.contentHtml || '');
    const syncHtml = () => { editing.contentHtml = rteBody.innerHTML; };
    rteBody.addEventListener('input', syncHtml);

    const exec = (cmd, val = null) => {
      rteBody.focus();
      try { document.execCommand(cmd, false, val); } catch (_) {}
      syncHtml();
    };
    const inlineFile = el('input'); inlineFile.type = 'file'; inlineFile.accept = 'image/*'; inlineFile.hidden = true;
    inlineFile.onchange = async () => {
      const f = inlineFile.files?.[0]; if (!f) return;
      setStatus('Đang tải ảnh minh họa vào bài…');
      try {
        const hdDataUrl = await compressImageFile(f, 1000, 0.78);
        let finalUrl = '';
        if (ctx.webhookUrl && typeof ctx.firestore?.uploadWebMedia === 'function') {
          const tok = await ctx.getAdminToken?.().catch(() => null);
          if (tok) {
            const up = await ctx.firestore.uploadWebMedia(ctx.webhookUrl, tok, hdDataUrl, 'tour_body');
            if (up?.ok && up.url) finalUrl = up.url;
          }
        }
        if (!finalUrl) finalUrl = await compressImageFile(f, 600, 0.65, 34000);
        exec('insertHTML', `<p><img src="${finalUrl}" alt="Ảnh minh họa"></p>`);
        setStatus('Đã chèn ảnh vào bài viết.');
      } catch (e) { setStatus(e.message || 'Không chèn được ảnh.'); }
      finally { inlineFile.value = ''; }
    };

    toolbar.append(
      btn('In đậm', () => exec('bold')),
      btn('In nghiêng', () => exec('italic')),
      btn('Gạch chân', () => exec('underline')),
      btn('Tiêu đề mục', () => exec('formatBlock', 'H3')),
      btn('Đoạn văn', () => exec('formatBlock', 'P')),
      btn('Danh sách chấm', () => exec('insertUnorderedList')),
      btn('Danh sách số', () => exec('insertOrderedList')),
      btn('Chèn bảng', () => {
        const rows = Math.min(20, Math.max(2, parseInt(prompt('Số dòng của bảng (gồm tiêu đề):', '4') || '4', 10) || 4));
        const cols = Math.min(8, Math.max(2, parseInt(prompt('Số cột của bảng:', '3') || '3', 10) || 3));
        let html = '<table><thead><tr>' + Array.from({ length: cols }, (_, i) => `<th>Cột ${i + 1}</th>`).join('') + '</tr></thead><tbody>';
        for (let r = 1; r < rows; r++) html += '<tr>' + Array.from({ length: cols }, () => '<td>Nội dung</td>').join('') + '</tr>';
        html += '</tbody></table><p></p>';
        exec('insertHTML', html);
      }),
      btn('Chèn ảnh URL', () => {
        const rawUrl = prompt('Dán đường dẫn ảnh hoặc link Google Drive:');
        const safe = normalizeMediaUrl(rawUrl || '');
        if (!safe) { setStatus('Đường dẫn ảnh chưa hợp lệ.'); return; }
        exec('insertHTML', `<p><img src="${safe}" alt="Ảnh chương trình"></p>`);
      }),
      btn('Tải ảnh vào bài', () => inlineFile.click()),
      btn('Xóa định dạng', () => exec('removeFormat')),
      inlineFile
    );
    rteWrap.append(toolbar, rteBody);
    form.append(rteWrap);

    // Structured sections suggested from LAND TOUR DA NANG
    const g2 = el('div', undefined, 'p4grid');
    for (const [key, lbl, ph] of [
      ['includes', 'Giá bao gồm', 'Xe đưa đón, HDV, vé tham quan, ăn trưa, nước suối, VAT…'],
      ['childPolicy', 'Chính sách trẻ em', 'Trẻ dưới 1m miễn phí; 1m–1m4 tính 75%; trên 1m4 tính như người lớn…'],
      ['surcharges', 'Phụ thu (nước ngoài / ngoài trung tâm / Lễ Tết)', 'Phụ thu khách nước ngoài +100.000đ/khách…'],
      ['notes', 'Ghi chú & Điều kiện đặt tour', 'Chốt danh sách trước 17h ngày hôm trước…']
    ]) {
      const l = el('label', lbl);
      const ta = el('textarea'); ta.rows = 3; ta.value = editing[key] || ''; ta.placeholder = ph;
      ta.oninput = () => { editing[key] = ta.value; };
      l.append(ta);
      g2.append(l);
    }
    form.append(g2);

    const foot = el('div', undefined, 'p4controls');
    foot.append(
      btn('Lưu & Đăng lên web (ánh xạ về Sheet)', () => { syncHtml(); saveTour(editing, 'upsert'); }, 'action p4primary'),
      btn('Hủy bỏ', () => { editing = null; draw(); })
    );
    form.append(foot);
    return form;
  }

  function draw() {
    body.replaceChildren(editing ? renderEditorForm() : renderList());
  }
  draw();
}
