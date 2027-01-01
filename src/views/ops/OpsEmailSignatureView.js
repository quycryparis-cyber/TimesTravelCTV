/**
 * Times Travel CTV v6.11.59 — Staff Personal Email Signature Editor (src/views/ops/OpsEmailSignatureView.js)
 * Lazy-loaded from Menu -> Cai dat ca nhan -> Chu ky email (0 KB impact on CTV portal).
 * Zero Emoji, Zero External CDN, shared 2-layer HTML sanitization, preserves Gmail 2-col table & borders,
 * max 2 images <= 300KB/image via R2 -> CID.
 */

import {
  MAX_RAW_SIGNATURE_HTML_CHARS,
  MAX_CLEAN_SIGNATURE_HTML_CHARS,
  sanitizeEmailSignatureHtml,
  sanitizeEmailSignatureHtmlWithMeta,
  buildTwoColSignatureTemplate
} from '../../utils/EmailSignatureSanitizer.js';

const MAX_SIGNATURE_IMAGE_BYTES = 300 * 1024;
const ALLOWED_UPLOAD_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const FONT_FAMILIES = [
  { value: 'Arial, Helvetica, sans-serif', label: 'Arial' },
  { value: 'Tahoma, Geneva, sans-serif', label: 'Tahoma' },
  { value: 'Verdana, Geneva, sans-serif', label: 'Verdana' },
  { value: 'Georgia, serif', label: 'Georgia' },
  { value: '"Times New Roman", Times, serif', label: 'Times New Roman' }
];
const FONT_SIZES = [
  { value: '12px', label: '12px' },
  { value: '13px', label: '13px' },
  { value: '14px', label: '14px' },
  { value: '16px', label: '16px' },
  { value: '18px', label: '18px' }
];

function ensureQuickV9Stylesheet(doc) {
  const head = doc?.head;
  if (!head) return;
  if (head.querySelector('link[data-tt-ops-css="ops-quick-v9"]') || head.querySelector('link[href="./assets/ops-quick-v9.css"]')) {
    return;
  }
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = './assets/ops-quick-v9.css';
  link.setAttribute('data-tt-ops-css', 'ops-quick-v9');
  head.appendChild(link);
}

/**
 * Client-side Layer-1 HTML sanitizer sharing 1:1 logic with server-side sanitizeEmailSignatureHtml.
 * Preserves Gmail table layouts, borders, colors, fonts, <hr>; strips XSS, flex/grid, position, url(), data:, svg.
 */
export function sanitizeSignatureHtmlClient(rawHtml) {
  return sanitizeEmailSignatureHtml(rawHtml);
}

function defaultSignatureHtmlForActor(actor = {}) {
  const name = String(actor.name || 'Nhân viên Times Travel').replace(/[<>&"]/g, '');
  const roleLabel = String(actor.publicTitle || actor.title || 'Sales Executive').replace(/[<>&"]/g, '');
  const email = String(actor.email || '').replace(/[<>&"]/g, '');
  const phone = String(actor.phone || '').replace(/[<>&"]/g, '');
  return [
    `<div style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; color: #0f172a; line-height: 1.5;">`,
    `<div><strong style="color: #9e1b43;">${name}</strong> · <span>${roleLabel}</span></div>`,
    `<div><strong>CÔNG TY TNHH TIMES TRAVEL VIỆT NAM</strong></div>`,
    email ? `<div>Email: <a href="mailto:${email}" style="color: #9e1b43; text-decoration: underline;">${email}</a>${phone ? ` · Điện thoại: ${phone}` : ''}</div>` : '',
    `<div>Website: <a href="https://timestravel.vn" target="_blank" rel="noopener noreferrer" style="color: #9e1b43; text-decoration: underline;">https://timestravel.vn</a></div>`,
    `</div>`
  ].filter(Boolean).join('');
}

function isSignatureImageReferenced(html, img) {
  if (!html || !img) return false;
  const hay = String(html);
  if (img.previewUrl && hay.includes(img.previewUrl)) return true;
  if (img.cid && hay.includes(img.cid)) return true;
  if (img.r2Key) {
    if (hay.includes(img.r2Key)) return true;
    const encoded = encodeURIComponent(img.r2Key);
    if (encoded && hay.includes(encoded)) return true;
  }
  return false;
}

function buildPasteWarningMessage(meta) {
  const notes = [];
  if (meta.strippedDataImagesCount > 0) {
    notes.push(`Đã gỡ ${meta.strippedDataImagesCount} ảnh dạng data: (copy trực tiếp từ Gmail/Word) vì lý do bảo mật — vui lòng tải logo lên ô Ảnh / Logo 1–2 bên dưới để nhúng CID ổn định.`);
  }
  if (meta.googleMailImagesCount > 0) {
    notes.push(`Phát hiện ${meta.googleMailImagesCount} ảnh dùng link nội bộ mail.google.com (có thể bị lỗi hiển thị với người nhận khác) — khuyến nghị tải logo lên ô Ảnh / Logo 1–2 bên dưới.`);
  }
  if (meta.truncated) {
    notes.push(`Nội dung HTML dài vượt giới hạn cho phép (${MAX_CLEAN_SIGNATURE_HTML_CHARS.toLocaleString('en-US')} ký tự sạch) và đã được rút gọn an toàn.`);
  }
  return notes.join(' ');
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader !== 'undefined') {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf('base64,');
        resolve(idx >= 0 ? res.slice(idx + 7) : res);
      };
      reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh.'));
      reader.readAsDataURL(file);
      return;
    }
    if (typeof file?.arrayBuffer === 'function') {
      file.arrayBuffer().then((buf) => {
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
        resolve(btoa(bin));
      }).catch(reject);
      return;
    }
    reject(new Error('Trình duyệt không hỗ trợ đọc tệp ảnh.'));
  });
}

async function prepareSignatureImageUpload(file, win) {
  const rawType = String(file?.type || '').toLowerCase().trim();
  const rawName = String(file?.name || '').toLowerCase();
  if (rawType === 'image/svg+xml' || rawName.endsWith('.svg')) {
    throw new Error('Không hỗ trợ tệp SVG vì lý do bảo mật. Vui lòng chọn PNG, JPG, WebP hoặc GIF.');
  }
  if (rawType && !ALLOWED_UPLOAD_MIMES.has(rawType)) {
    throw new Error('Chỉ chấp nhận ảnh PNG, JPG, WebP hoặc GIF.');
  }
  const base64Raw = await readFileAsBase64(file);
  const approxBytes = Math.floor((base64Raw.length * 3) / 4);

  // Best-effort client resize max 480px if browser supports Canvas + Image and file is large
  if (approxBytes > MAX_SIGNATURE_IMAGE_BYTES && win?.document && typeof win.Image === 'function' && typeof win.URL?.createObjectURL === 'function') {
    try {
      const url = win.URL.createObjectURL(file);
      const img = await new Promise((resolve, reject) => {
        const el = new win.Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Không thể giải mã ảnh để thu nhỏ.'));
        el.src = url;
      });
      win.URL.revokeObjectURL(url);
      const maxW = 480;
      const scale = img.naturalWidth > maxW ? (maxW / img.naturalWidth) : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = win.document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const c2d = canvas.getContext('2d');
      if (c2d) {
        c2d.drawImage(img, 0, 0, w, h);
        const outMime = rawType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
        const dataUrl = canvas.toDataURL(outMime, 0.85);
        const b64 = dataUrl.slice(dataUrl.indexOf('base64,') + 7);
        const resizedBytes = Math.floor((b64.length * 3) / 4);
        if (resizedBytes <= MAX_SIGNATURE_IMAGE_BYTES) {
          return { dataBase64: b64, mimeType: outMime, width: w, height: h };
        }
      }
    } catch (_) {
      // Fall through to strict size validation below
    }
  }

  if (approxBytes > MAX_SIGNATURE_IMAGE_BYTES) {
    throw new Error('Ảnh chữ ký vượt quá 300 KB. Vui lòng chọn ảnh nhỏ hơn (<= 300 KB).');
  }
  return {
    dataBase64: base64Raw,
    mimeType: rawType || 'image/png',
    width: 0,
    height: 0
  };
}

export function mountOpsEmailSignatureView(hostEl, ctx, params = {}) {
  const doc = ctx?.doc || hostEl.ownerDocument || document;
  const win = ctx?.window || doc.defaultView || globalThis.window;
  ensureQuickV9Stylesheet(doc);
  hostEl.innerHTML = '';

  const actor = ctx?.actor || ctx?.bootstrap?.actor || {};
  const isPersonaReadOnly = Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'founder'
  );
  const isCtvSession = Boolean(
    actor.isCtv === true
    || String(actor.staffRole || actor.role || '').toLowerCase() === 'ctv'
    || String(actor.pilotPersonaActive || '').toLowerCase() === 'ctv'
  );
  const canEditCompanyTemplate = Boolean(actor.isSuperAdmin || actor.isAdmin || actor.isFounder || actor.isFounderViewer);
  const readOnly = isPersonaReadOnly || isCtvSession;

  let destroyed = false;
  const state = {
    staffId: String(params.staffId || actor.staffId || '').trim(),
    enabled: true,
    html: '',
    images: [],
    companyTemplate: null,
    previewMode: 'desktop',
    saving: false,
    testing: false
  };

  const wrap = doc.createElement('div');
  wrap.className = 'ops-narrow-wrap ops-qv9-shell';
  wrap.setAttribute('data-email-signature-view', 'true');

  const head = doc.createElement('div');
  head.className = 'ops-qv9-header';
  const eyebrow = doc.createElement('p');
  eyebrow.className = 'ops-eyebrow';
  eyebrow.textContent = 'CÀI ĐẶT CÁ NHÂN / CHỮ KÝ EMAIL';
  const title = doc.createElement('h1');
  title.className = 'ops-page-title ops-qv9-title';
  title.textContent = 'Chữ ký email cá nhân';
  const sub = doc.createElement('p');
  sub.className = 'ops-page-sub ops-qv9-sub';
  sub.textContent = 'Tự động gắn đúng 1 lần theo tài khoản Sales đang đăng nhập (hỗ trợ tối đa 2 ảnh/logo CID <= 300 KB/ảnh).';
  head.append(eyebrow, title, sub);

  const feedbackBox = doc.createElement('div');
  feedbackBox.hidden = true;

  function showFeedback(kind, msg) {
    feedbackBox.hidden = !msg;
    feedbackBox.className = `ops-alert ops-alert-${kind}`;
    feedbackBox.textContent = msg || '';
  }

  if (isCtvSession) {
    const blocked = doc.createElement('div');
    blocked.className = 'ops-alert ops-alert-red';
    blocked.textContent = 'Tài khoản CTV không có quyền cấu hình chữ ký email nhân sự.';
    wrap.append(head, blocked);
    hostEl.appendChild(wrap);
    return () => { destroyed = true; };
  }

  const card = doc.createElement('div');
  card.className = 'ops-qv9-card';

  // Toggle auto-attach signature
  const enableRow = doc.createElement('label');
  enableRow.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:14px;font-weight:700;margin-bottom:12px;cursor:pointer;';
  const enableChk = doc.createElement('input');
  enableChk.type = 'checkbox';
  enableChk.setAttribute('data-sig-field', 'enabled');
  enableChk.checked = true;
  enableChk.disabled = readOnly;
  enableChk.addEventListener('change', () => {
    state.enabled = enableChk.checked;
  });
  enableRow.append(enableChk, doc.createTextNode('Tự động gắn chữ ký này vào email gửi NCC & gửi khách'));

  // Rich-text toolbar
  const toolbar = doc.createElement('div');
  toolbar.className = 'ops-sig-toolbar';
  toolbar.setAttribute('data-sig-toolbar', 'true');

  const fontSel = doc.createElement('select');
  fontSel.className = 'ops-sig-tool-select';
  fontSel.setAttribute('data-sig-tool', 'fontName');
  fontSel.setAttribute('aria-label', 'Phông chữ');
  for (const f of FONT_FAMILIES) {
    const o = doc.createElement('option');
    o.value = f.value;
    o.textContent = f.label;
    fontSel.appendChild(o);
  }
  const sizeSel = doc.createElement('select');
  sizeSel.className = 'ops-sig-tool-select';
  sizeSel.setAttribute('data-sig-tool', 'fontSize');
  sizeSel.setAttribute('aria-label', 'Cỡ chữ');
  for (const s of FONT_SIZES) {
    const o = doc.createElement('option');
    o.value = s.value;
    o.textContent = s.label;
    if (s.value === '14px') o.selected = true;
    sizeSel.appendChild(o);
  }
  const colorInp = doc.createElement('input');
  colorInp.type = 'color';
  colorInp.value = '#9e1b43';
  colorInp.setAttribute('data-sig-tool', 'foreColor');
  colorInp.setAttribute('aria-label', 'Màu chữ');
  colorInp.title = 'Màu chữ';
  colorInp.style.cssText = 'width:34px;height:32px;border:1px solid #cbd5e1;border-radius:7px;padding:2px;background:#fff;';

  const accentColorInp = doc.createElement('input');
  accentColorInp.type = 'color';
  accentColorInp.value = '#9e1b43';
  accentColorInp.setAttribute('data-sig-tool', 'accentColor');
  accentColorInp.setAttribute('aria-label', 'Màu đường kẻ');
  accentColorInp.title = 'Màu đường kẻ dọc / ngang cho mẫu 2 cột';
  accentColorInp.disabled = readOnly;
  accentColorInp.style.cssText = 'width:34px;height:32px;border:1px solid #cbd5e1;border-radius:7px;padding:2px;background:#fff;';

  function execCmd(cmd, value = null) {
    if (readOnly) return;
    editorEl.focus();
    try {
      if (typeof doc.execCommand === 'function') {
        doc.execCommand(cmd, false, value);
      }
    } catch (_) { /* happy-dom fallback */ }
    syncFromEditor();
  }

  function applyFontSizeToEditor(nextSize) {
    if (readOnly || !nextSize) return;
    let appliedToSelection = false;
    try {
      const sel = win?.getSelection?.();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        if (!range.collapsed && editorEl.contains(range.commonAncestorContainer)) {
          const span = doc.createElement('span');
          span.style.fontSize = nextSize;
          const frag = range.extractContents();
          span.appendChild(frag);
          range.insertNode(span);
          appliedToSelection = true;
        }
      }
    } catch (_) { /* fallback below */ }
    if (!appliedToSelection) {
      const children = Array.from(editorEl.children || []);
      if (children.length === 1 && (children[0].tagName === 'DIV' || children[0].tagName === 'TABLE' || children[0].tagName === 'P')) {
        children[0].style.fontSize = nextSize;
      } else if (editorEl.innerHTML.trim()) {
        editorEl.innerHTML = sanitizeSignatureHtmlClient(`<div style="font-size: ${nextSize};">${editorEl.innerHTML}</div>`);
      }
    }
    syncFromEditor();
  }

  fontSel.addEventListener('change', () => execCmd('fontName', fontSel.value));
  sizeSel.addEventListener('change', () => applyFontSizeToEditor(sizeSel.value));
  colorInp.addEventListener('input', () => execCmd('foreColor', colorInp.value));
  accentColorInp.addEventListener('input', () => {
    if (readOnly) return;
    const nextColor = accentColorInp.value;
    let updatedBorder = false;
    const borderNodes = editorEl.querySelectorAll('td, th, hr, table, div');
    for (const node of borderNodes) {
      if (node.tagName === 'HR') {
        if (node.getAttribute('color')) node.setAttribute('color', nextColor);
        if (node.style?.borderTopColor || node.style?.borderColor) {
          node.style.borderColor = nextColor;
        }
        updatedBorder = true;
        continue;
      }
      if (node.style?.borderRightWidth || (node.getAttribute('style') || '').includes('border-right')) {
        node.style.borderRightColor = nextColor;
        updatedBorder = true;
      }
      if (node.style?.borderLeftWidth || (node.getAttribute('style') || '').includes('border-left')) {
        node.style.borderLeftColor = nextColor;
        updatedBorder = true;
      }
      if (node.style?.borderBottomWidth || (node.getAttribute('style') || '').includes('border-bottom')) {
        node.style.borderBottomColor = nextColor;
        updatedBorder = true;
      }
    }
    if (updatedBorder) syncFromEditor();
  });

  const mkToolBtn = (label, toolId, onClick) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'ops-sig-tool-btn';
    b.setAttribute('data-sig-tool', toolId);
    b.textContent = label;
    b.disabled = readOnly;
    b.addEventListener('click', onClick);
    return b;
  };

  const boldBtn = mkToolBtn('B', 'bold', () => execCmd('bold'));
  const italicBtn = mkToolBtn('I', 'italic', () => execCmd('italic'));
  const underBtn = mkToolBtn('U', 'underline', () => execCmd('underline'));
  const alignLeftBtn = mkToolBtn('Trái', 'justifyLeft', () => execCmd('justifyLeft'));
  const alignCenterBtn = mkToolBtn('Giữa', 'justifyCenter', () => execCmd('justifyCenter'));
  const alignRightBtn = mkToolBtn('Phải', 'justifyRight', () => execCmd('justifyRight'));

  // Inline link bar (avoids window.prompt blocking)
  const linkRow = doc.createElement('div');
  linkRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;align-items:center;';
  linkRow.hidden = true;
  const linkTextInp = doc.createElement('input');
  linkTextInp.type = 'text';
  linkTextInp.className = 'ops-input';
  linkTextInp.style.flex = '1 1 140px';
  linkTextInp.placeholder = 'Nhãn hiển thị (VD: Website)';
  const linkUrlInp = doc.createElement('input');
  linkUrlInp.type = 'url';
  linkUrlInp.className = 'ops-input';
  linkUrlInp.style.flex = '1 1 200px';
  linkUrlInp.placeholder = 'https://timestravel.vn';
  const linkApplyBtn = doc.createElement('button');
  linkApplyBtn.type = 'button';
  linkApplyBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
  linkApplyBtn.textContent = 'Chèn';
  linkApplyBtn.addEventListener('click', () => {
    const rawUrl = linkUrlInp.value.trim();
    if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(rawUrl)) {
      showFeedback('amber', 'Đường dẫn phải bắt đầu bằng https://, http://, mailto: hoặc tel:.');
      return;
    }
    const label = (linkTextInp.value.trim() || rawUrl).replace(/[<>&"]/g, '');
    const safeUrl = rawUrl.replace(/"/g, '%22');
    const linkColor = accentColorInp.value || '#9e1b43';
    const anchorHtml = `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color: ${linkColor}; text-decoration: underline;">${label}</a>`;
    editorEl.innerHTML = sanitizeSignatureHtmlClient(`${editorEl.innerHTML} ${anchorHtml}`);
    linkRow.hidden = true;
    linkTextInp.value = '';
    linkUrlInp.value = '';
    syncFromEditor();
  });
  linkRow.append(linkTextInp, linkUrlInp, linkApplyBtn);

  const linkToggleBtn = mkToolBtn('Chèn link', 'createLink', () => {
    linkRow.hidden = !linkRow.hidden;
  });

  const applyTwoColBtn = mkToolBtn('Mẫu 2 cột', 'apply-two-col-template', () => {
    const firstImg = state.images.find((im) => Number(im.slot) === 1) || state.images[0] || null;
    const tplHtml = buildTwoColSignatureTemplate({
      name: actor.name || 'Nhân viên Times Travel',
      title: actor.publicTitle || actor.title || 'Sales Executive',
      company: 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM',
      phone: actor.phone || '',
      email: actor.email || '',
      website: 'https://timestravel.vn',
      accentColor: accentColorInp.value || '#9e1b43',
      logoSrc: firstImg?.previewUrl || ''
    });
    editorEl.innerHTML = sanitizeSignatureHtmlClient(tplHtml);
    syncFromEditor();
    showFeedback('blue', 'Đã áp dụng mẫu bảng 2 cột chuẩn Gmail ([LOGO] | [T/E/W/A]). Bạn có thể đổi màu đường kẻ và chỉnh sửa thông tin trước khi Lưu.');
  });

  const applyCompanyTplBtn = mkToolBtn('Dùng mẫu công ty', 'apply-company-template', () => {
    const tplHtml = state.companyTemplate?.html || defaultSignatureHtmlForActor(actor);
    editorEl.innerHTML = sanitizeSignatureHtmlClient(tplHtml);
    syncFromEditor();
    showFeedback('blue', 'Đã áp dụng mẫu chữ ký chuẩn Times Travel. Bạn có thể chỉnh sửa tên/SĐT trước khi bấm Lưu.');
  });

  // Raw HTML source panel (paste / inspect original Gmail HTML)
  const htmlPanel = doc.createElement('div');
  htmlPanel.className = 'ops-sig-html-box';
  htmlPanel.setAttribute('data-sig-html-panel', 'true');
  htmlPanel.hidden = true;
  const htmlPanelLbl = doc.createElement('div');
  htmlPanelLbl.className = 'ops-label';
  htmlPanelLbl.style.marginBottom = '6px';
  htmlPanelLbl.textContent = 'Mã HTML chữ ký gốc (dán nguyên bảng HTML từ Gmail / trình tạo chữ ký rồi bấm Áp dụng)';
  const htmlSourceArea = doc.createElement('textarea');
  htmlSourceArea.className = 'ops-sig-html-textarea';
  htmlSourceArea.setAttribute('data-sig-html-source', 'true');
  htmlSourceArea.placeholder = '<table><tr><td style="border-right: 2px solid #E879AD;">...</td><td>...</td></tr></table>';
  htmlSourceArea.readOnly = readOnly;
  const htmlPanelActions = doc.createElement('div');
  htmlPanelActions.style.cssText = 'display:flex;gap:8px;margin-top:8px;';
  const applyHtmlBtn = doc.createElement('button');
  applyHtmlBtn.type = 'button';
  applyHtmlBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
  applyHtmlBtn.setAttribute('data-sig-action', 'apply-html');
  applyHtmlBtn.textContent = 'Áp dụng HTML';
  applyHtmlBtn.disabled = readOnly;
  applyHtmlBtn.addEventListener('click', () => {
    if (readOnly) return;
    const meta = sanitizeEmailSignatureHtmlWithMeta(htmlSourceArea.value);
    editorEl.innerHTML = meta.html;
    syncFromEditor();
    const warn = buildPasteWarningMessage(meta);
    if (warn) {
      showFeedback('amber', warn);
    } else {
      showFeedback('blue', 'Đã nạp mã HTML chữ ký và giữ nguyên bố cục bảng/đường kẻ an toàn.');
    }
  });
  const closeHtmlBtn = doc.createElement('button');
  closeHtmlBtn.type = 'button';
  closeHtmlBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
  closeHtmlBtn.textContent = 'Đóng HTML';
  closeHtmlBtn.addEventListener('click', () => { htmlPanel.hidden = true; });
  htmlPanelActions.append(applyHtmlBtn, closeHtmlBtn);
  htmlPanel.append(htmlPanelLbl, htmlSourceArea, htmlPanelActions);

  const toggleHtmlBtn = mkToolBtn('HTML gốc', 'toggle-html', () => {
    htmlPanel.hidden = !htmlPanel.hidden;
    if (!htmlPanel.hidden) {
      htmlSourceArea.value = state.html || sanitizeSignatureHtmlClient(editorEl.innerHTML);
    }
  });

  toolbar.append(
    fontSel,
    sizeSel,
    colorInp,
    accentColorInp,
    boldBtn,
    italicBtn,
    underBtn,
    alignLeftBtn,
    alignCenterBtn,
    alignRightBtn,
    linkToggleBtn,
    applyTwoColBtn,
    applyCompanyTplBtn,
    toggleHtmlBtn
  );

  // Contenteditable rich-text editor
  const editorEl = doc.createElement('div');
  editorEl.className = 'ops-sig-editor';
  editorEl.setAttribute('data-sig-editor', 'true');
  editorEl.setAttribute('contenteditable', readOnly ? 'false' : 'true');
  editorEl.setAttribute('role', 'textbox');
  editorEl.setAttribute('aria-multiline', 'true');

  // 2 Image / Logo upload slots (max 2 images <= 300KB/image -> R2 slot_1 & slot_2)
  const slotsSection = doc.createElement('div');
  slotsSection.style.marginTop = '14px';
  const slotsTitle = doc.createElement('div');
  slotsTitle.className = 'ops-label';
  slotsTitle.textContent = 'Ảnh / Logo đính kèm chữ ký (tối đa 2 ảnh · mỗi ảnh <= 300 KB · PNG/JPG/WebP/GIF, cấm SVG)';
  const slotsGrid = doc.createElement('div');
  slotsGrid.className = 'ops-sig-slots';
  slotsGrid.setAttribute('data-sig-image-slots', 'true');
  slotsSection.append(slotsTitle, slotsGrid);

  // Live Preview Card (Desktop / Mobile toggle)
  const previewCard = doc.createElement('div');
  previewCard.className = 'ops-qv9-card';
  previewCard.style.marginTop = '14px';
  const previewHead = doc.createElement('div');
  previewHead.className = 'ops-qv9-card-head';
  const previewTitle = doc.createElement('h2');
  previewTitle.className = 'ops-qv9-card-title';
  previewTitle.textContent = 'Xem trước hiển thị chữ ký';
  const modeBtns = doc.createElement('div');
  modeBtns.style.cssText = 'display:flex;gap:6px;';
  const desktopModeBtn = doc.createElement('button');
  desktopModeBtn.type = 'button';
  desktopModeBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
  desktopModeBtn.setAttribute('data-sig-preview-mode', 'desktop');
  desktopModeBtn.textContent = 'Desktop';
  const mobileModeBtn = doc.createElement('button');
  mobileModeBtn.type = 'button';
  mobileModeBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
  mobileModeBtn.setAttribute('data-sig-preview-mode', 'mobile');
  mobileModeBtn.textContent = 'Mobile';
  modeBtns.append(desktopModeBtn, mobileModeBtn);
  previewHead.append(previewTitle, modeBtns);

  const previewFrame = doc.createElement('div');
  previewFrame.className = 'ops-sig-preview-frame';
  previewFrame.setAttribute('data-sig-preview', 'true');
  previewCard.append(previewHead, previewFrame);

  function syncPreviewMode() {
    const isMob = state.previewMode === 'mobile';
    previewFrame.classList.toggle('is-mobile', isMob);
    desktopModeBtn.className = `ops-btn ops-btn-sm ${isMob ? 'ops-btn-outline' : 'ops-btn-primary'}`;
    mobileModeBtn.className = `ops-btn ops-btn-sm ${isMob ? 'ops-btn-primary' : 'ops-btn-outline'}`;
  }
  desktopModeBtn.addEventListener('click', () => { state.previewMode = 'desktop'; syncPreviewMode(); });
  mobileModeBtn.addEventListener('click', () => { state.previewMode = 'mobile'; syncPreviewMode(); });

  function renderPreview() {
    const clean = sanitizeSignatureHtmlClient(state.html);
    let previewHtml = clean || '<span style="color:#64748b;">Chưa có nội dung chữ ký.</span>';
    for (const img of state.images) {
      if (img?.cid && img?.previewUrl && previewHtml.includes(`cid:${img.cid}`)) {
        previewHtml = previewHtml.split(`cid:${img.cid}`).join(img.previewUrl);
      }
      if (img?.previewUrl && !isSignatureImageReferenced(previewHtml, img)) {
        previewHtml += `<div style="margin-top:6px;"><img src="${img.previewUrl}" alt="${img.alt || 'Logo'}" style="max-width:200px;height:auto;display:block;"></div>`;
      }
    }
    previewFrame.innerHTML = previewHtml;
  }

  function syncFromEditor() {
    state.html = sanitizeSignatureHtmlClient(editorEl.innerHTML);
    if (!htmlPanel.hidden) {
      htmlSourceArea.value = state.html;
    }
    renderPreview();
  }
  editorEl.addEventListener('input', syncFromEditor);

  editorEl.addEventListener('paste', (e) => {
    if (readOnly) return;
    const htmlData = e?.clipboardData?.getData?.('text/html') || '';
    if (!htmlData) return;
    e.preventDefault();
    const meta = sanitizeEmailSignatureHtmlWithMeta(htmlData);
    const clean = meta.html;
    let inserted = false;
    try {
      const sel = win?.getSelection?.();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        if (editorEl.contains(range.commonAncestorContainer)) {
          range.deleteContents();
          if (typeof range.createContextualFragment === 'function') {
            const frag = range.createContextualFragment(clean);
            range.insertNode(frag);
            inserted = true;
          }
        }
      }
    } catch (_) { /* fallback below */ }
    if (!inserted) {
      try {
        if (typeof doc.execCommand === 'function') {
          inserted = doc.execCommand('insertHTML', false, clean);
        }
      } catch (_) { /* fallback below */ }
    }
    if (!inserted) {
      editorEl.innerHTML = clean;
    }
    syncFromEditor();
    const warn = buildPasteWarningMessage(meta);
    if (warn) {
      showFeedback('amber', warn);
    } else {
      showFeedback('blue', 'Đã dán chữ ký HTML và giữ nguyên bố cục bảng/đường kẻ.');
    }
  });

  function renderSlots() {
    slotsGrid.innerHTML = '';
    for (const slotNum of [1, 2]) {
      const existing = state.images.find((im) => Number(im.slot) === slotNum) || null;
      const box = doc.createElement('div');
      box.className = 'ops-sig-slot-card';
      box.setAttribute('data-sig-slot', String(slotNum));

      const sHead = doc.createElement('div');
      sHead.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;';
      const sLbl = doc.createElement('strong');
      sLbl.style.fontSize = '13px';
      sLbl.textContent = slotNum === 1 ? 'Ảnh / Logo 1 (chính)' : 'Ảnh / Logo 2 (phụ / banner)';
      sHead.appendChild(sLbl);

      if (existing) {
        const rmBtn = doc.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'ops-back-link';
        rmBtn.style.color = '#B91C1C';
        rmBtn.setAttribute('data-sig-remove-slot', String(slotNum));
        rmBtn.textContent = 'Xóa ảnh';
        rmBtn.disabled = readOnly;
        rmBtn.addEventListener('click', () => {
          state.images = state.images.filter((im) => Number(im.slot) !== slotNum);
          renderSlots();
          renderPreview();
        });
        sHead.appendChild(rmBtn);
      }

      const fileInp = doc.createElement('input');
      fileInp.type = 'file';
      fileInp.accept = 'image/png,image/jpeg,image/webp,image/gif';
      fileInp.setAttribute('data-sig-file-input', String(slotNum));
      fileInp.disabled = readOnly;
      fileInp.style.width = '100%';

      const statusEl = doc.createElement('div');
      statusEl.className = 'ops-help';
      statusEl.style.marginTop = '4px';
      statusEl.textContent = existing
        ? `Đã tải: ${existing.r2Key} (nhúng CID tự động)`
        : 'Chưa có ảnh · chọn PNG/JPG/WebP/GIF <= 300 KB';

      fileInp.addEventListener('change', async () => {
        const f = fileInp.files && fileInp.files[0];
        if (!f || readOnly) return;
        showFeedback('blue', `Đang tải ảnh slot ${slotNum}...`);
        try {
          const prepared = await prepareSignatureImageUpload(f, win);
          const upRes = await ctx.client.uploadSignatureImage({
            staffId: state.staffId,
            slot: slotNum,
            mimeType: prepared.mimeType,
            dataBase64: prepared.dataBase64
          });
          if (destroyed) return;
          const nextImg = {
            slot: slotNum,
            r2Key: upRes.r2Key,
            mimeType: upRes.mimeType || prepared.mimeType,
            cid: upRes.cid || `tt-sig-${slotNum}@timestravel.vn`,
            alt: `Logo ${slotNum}`,
            width: prepared.width || 180,
            height: prepared.height || 0,
            previewUrl: upRes.previewUrl || `/api/media-img?k=${encodeURIComponent(upRes.r2Key)}&v=${Date.now()}`
          };
          state.images = [...state.images.filter((im) => Number(im.slot) !== slotNum), nextImg].sort((a, b) => a.slot - b.slot);
          renderSlots();
          renderPreview();
          showFeedback('blue', `Đã tải ảnh slot ${slotNum} thành công (${Math.round((upRes.byteLength || 0) / 1024)} KB). Bấm "Lưu chữ ký" để chốt.`);
        } catch (err) {
          if (!destroyed) showFeedback('red', err?.message || `Tải ảnh slot ${slotNum} thất bại.`);
        } finally {
          fileInp.value = '';
        }
      });

      box.append(sHead, fileInp, statusEl);
      slotsGrid.appendChild(box);
    }
  }

  // Action bar: Save + Save Company Template (Founder/Admin) + Send Test Email on Pilot
  const saveRow = doc.createElement('div');
  saveRow.className = 'ops-action-row';
  saveRow.style.marginTop = '14px';

  const saveBtn = doc.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'ops-btn ops-btn-primary';
  saveBtn.setAttribute('data-sig-action', 'save');
  saveBtn.textContent = 'Lưu chữ ký';
  saveBtn.disabled = readOnly;

  saveRow.appendChild(saveBtn);

  if (canEditCompanyTemplate) {
    const saveCompanyBtn = doc.createElement('button');
    saveCompanyBtn.type = 'button';
    saveCompanyBtn.className = 'ops-btn ops-btn-outline';
    saveCompanyBtn.setAttribute('data-sig-action', 'save-company-template');
    saveCompanyBtn.textContent = 'Lưu làm mẫu công ty';
    saveCompanyBtn.disabled = readOnly;
    saveCompanyBtn.addEventListener('click', async () => {
      if (readOnly || state.saving) return;
      state.saving = true;
      saveCompanyBtn.disabled = true;
      try {
        await ctx.client.saveEmailSignature({
          staffId: 'COMPANY',
          saveAsCompanyTemplate: true,
          enabled: true,
          html: sanitizeSignatureHtmlClient(editorEl.innerHTML),
          images: []
        });
        if (destroyed) return;
        showFeedback('blue', 'Đã lưu mẫu chữ ký công ty chung cho toàn bộ nhân sự.');
        ctx.onToast?.('Đã lưu mẫu chữ ký công ty.', 'success');
      } catch (err) {
        if (!destroyed) showFeedback('red', err?.message || 'Không thể lưu mẫu chữ ký công ty.');
      } finally {
        if (!destroyed) {
          state.saving = false;
          saveCompanyBtn.disabled = readOnly;
        }
      }
    });
    saveRow.appendChild(saveCompanyBtn);
  }

  saveBtn.addEventListener('click', async () => {
    if (readOnly || state.saving) return;
    const rawEditorHtml = String(editorEl.innerHTML || '');
    if (rawEditorHtml.length > MAX_RAW_SIGNATURE_HTML_CHARS) {
      showFeedback('red', `Nội dung chữ ký HTML vượt quá ${MAX_RAW_SIGNATURE_HTML_CHARS.toLocaleString('en-US')} ký tự.`);
      return;
    }
    const cleanMeta = sanitizeEmailSignatureHtmlWithMeta(rawEditorHtml);
    if (cleanMeta.truncated || cleanMeta.html.length > MAX_CLEAN_SIGNATURE_HTML_CHARS) {
      showFeedback('red', `Nội dung chữ ký HTML sau khi làm sạch vượt quá ${MAX_CLEAN_SIGNATURE_HTML_CHARS.toLocaleString('en-US')} ký tự.`);
      return;
    }
    state.saving = true;
    saveBtn.disabled = true;
    saveBtn.textContent = 'Đang lưu...';
    try {
      const cleanHtml = cleanMeta.html;
      const res = await ctx.client.saveEmailSignature({
        staffId: state.staffId,
        enabled: state.enabled,
        html: cleanHtml,
        images: state.images
      });
      if (destroyed) return;
      state.enabled = res?.signature?.explicitlyDisabled === true ? false : (res?.signature?.enabled !== false);
      enableChk.checked = state.enabled;
      state.html = res?.signature?.html ?? cleanHtml;
      if (Array.isArray(res?.signature?.images)) state.images = res.signature.images;
      editorEl.innerHTML = sanitizeSignatureHtmlClient(state.html);
      if (!htmlPanel.hidden) {
        htmlSourceArea.value = state.html;
      }
      renderSlots();
      renderPreview();
      showFeedback('blue', 'Đã lưu chữ ký email cá nhân thành công.');
      ctx.onToast?.('Đã lưu chữ ký email cá nhân.', 'success');
    } catch (err) {
      if (!destroyed) showFeedback('red', err?.message || 'Lưu chữ ký thất bại.');
    } finally {
      if (!destroyed) {
        state.saving = false;
        saveBtn.disabled = readOnly;
        saveBtn.textContent = 'Lưu chữ ký';
      }
    }
  });

  // Pilot test send strip
  const testCard = doc.createElement('div');
  testCard.className = 'ops-qv9-card';
  testCard.style.marginTop = '14px';
  const testTitle = doc.createElement('h2');
  testTitle.className = 'ops-qv9-card-title';
  testTitle.textContent = 'Gửi thử chữ ký trên Pilot';
  const testRow = doc.createElement('div');
  testRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;';
  const testEmailInp = doc.createElement('input');
  testEmailInp.type = 'email';
  testEmailInp.className = 'ops-input';
  testEmailInp.style.flex = '1 1 220px';
  testEmailInp.setAttribute('data-sig-field', 'testEmail');
  testEmailInp.placeholder = 'Email nhận thư thử (thuộc pilotEmailAllowlist)';
  testEmailInp.value = String(actor.email || '').trim().toLowerCase();
  testEmailInp.disabled = readOnly;
  const testSendBtn = doc.createElement('button');
  testSendBtn.type = 'button';
  testSendBtn.className = 'ops-btn ops-btn-outline';
  testSendBtn.setAttribute('data-sig-action', 'send-test');
  testSendBtn.textContent = 'Gửi thử Pilot';
  testSendBtn.disabled = readOnly;

  testSendBtn.addEventListener('click', async () => {
    if (readOnly || state.testing) return;
    const to = testEmailInp.value.trim().toLowerCase();
    if (!to || !to.includes('@')) {
      showFeedback('red', 'Vui lòng nhập email nhận thư thử hợp lệ.');
      testEmailInp.focus();
      return;
    }
    state.testing = true;
    testSendBtn.disabled = true;
    testSendBtn.textContent = 'Đang gửi thử...';
    try {
      const res = await ctx.client.sendTestSignatureEmail({ staffId: state.staffId, to });
      if (destroyed) return;
      showFeedback(
        'blue',
        res?.message || `Đã gửi thử chữ ký tới ${to} (ảnh CID: ${res?.inlineImageCount || 0}, Reply-To: ${res?.replyTo || actor.email || ''}).`
      );
      ctx.onToast?.('Đã chạy gửi thử chữ ký.', 'success');
    } catch (err) {
      if (!destroyed) showFeedback('red', err?.message || 'Gửi thử chữ ký thất bại.');
    } finally {
      if (!destroyed) {
        state.testing = false;
        testSendBtn.disabled = readOnly;
        testSendBtn.textContent = 'Gửi thử Pilot';
      }
    }
  });

  testRow.append(testEmailInp, testSendBtn);
  testCard.append(testTitle, testRow);

  card.append(enableRow, toolbar, editorEl, htmlPanel, linkRow, slotsSection, saveRow);
  wrap.append(head, feedbackBox, card, previewCard, testCard);
  hostEl.appendChild(wrap);

  // Initial load
  (async () => {
    try {
      if (typeof ctx?.client?.getEmailSignature === 'function') {
        const res = await ctx.client.getEmailSignature({ staffId: state.staffId });
        if (destroyed) return;
        if (res?.staffId) state.staffId = res.staffId;
        state.companyTemplate = res?.companyTemplate || null;
        if (res?.signature) {
          state.enabled = res.signature.explicitlyDisabled === true ? false : true;
          state.html = res.signature.html || defaultSignatureHtmlForActor(actor);
          state.images = Array.isArray(res.signature.images) ? res.signature.images : [];
        } else {
          state.enabled = true;
          state.html = defaultSignatureHtmlForActor(actor);
        }
      } else {
        state.html = defaultSignatureHtmlForActor(actor);
      }
    } catch (_) {
      if (!destroyed) state.html = defaultSignatureHtmlForActor(actor);
    }
    if (destroyed) return;
    enableChk.checked = state.enabled;
    editorEl.innerHTML = sanitizeSignatureHtmlClient(state.html);
    renderSlots();
    syncPreviewMode();
    renderPreview();
  })();

  return () => {
    destroyed = true;
  };
}

export const renderOpsEmailSignatureView = mountOpsEmailSignatureView;
export default mountOpsEmailSignatureView;
