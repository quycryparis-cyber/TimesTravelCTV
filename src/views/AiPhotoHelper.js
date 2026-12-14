/* TimesTravelCTV v3.5 | Trợ lý Tìm & Bổ sung Ảnh Khách sạn bằng AI (0đ)
 * - Tự phát hiện khách sạn thiếu ảnh (< 3 ảnh)
 * - Tự động sao chép Prompt Khung đã điền sẵn tên KS, tỉnh/TP, hạng sao, website
 * - Điều hướng 1 chạm tới Gemini (mặc định), ChatGPT, Claude, Perplexity, Google Ảnh
 * - Lưu nhanh danh sách link ảnh trực tiếp hoặc link thư mục Google Drive lên Web + Google Sheet */

import { normalizeMediaUrl } from '../FirestoreCatalog.js';

export function buildAiPhotoPrompt(hotel = {}) {
  const name = String(hotel.hotelName || 'Khách sạn').trim();
  const place = String(hotel.province || hotel.area || hotel.address || 'Việt Nam').trim();
  const stars = hotel.stars ? `${hotel.stars} sao` : 'Khách sạn / Resort';
  const website = hotel.website ? String(hotel.website).trim() : '';
  return [
    'Tôi đang bổ sung album ảnh thực tế cho khách sạn trên cổng đại lý du lịch Times Travel:',
    `- Tên khách sạn: ${name}`,
    `- Khu vực / Tỉnh thành: ${place}`,
    `- Hạng sao: ${stars}`,
    website ? `- Website chính thức tham khảo: ${website}` : null,
    '',
    'Yêu cầu:',
    '1. Tìm giúp tôi TỐI THIỂU 5–8 ẢNH THẬT độ phân giải cao của chính khách sạn này (không dùng ảnh vẽ AI, không dùng ảnh khách sạn khác), ưu tiên đủ các góc:',
    '   - Toàn cảnh khách sạn / mặt tiền / kiến trúc nổi bật',
    '   - Hồ bơi / bãi biển / cảnh quan check-in đẹp',
    '   - 2–3 hạng phòng ngủ hoặc villa tiêu biểu',
    '   - Sảnh / nhà hàng / tiện ích nổi bật',
    '2. Cách trả kết quả (để tôi dán thẳng vào hệ thống):',
    '   - Nếu bạn tìm được ảnh trực tiếp: trả về danh sách LINK ẢNH TRỰC TIẾP (đuôi .jpg/.png/.webp hoặc link ảnh gốc rõ nét), mỗi link 1 dòng kèm chú thích góc chụp.',
    '   - Nếu bạn không trích xuất được link ảnh trực tiếp: trả về link trang thư viện ảnh chính thức của khách sạn hoặc các nguồn ảnh thực tế uy tín (Website khách sạn, Agoda, Booking, Google Maps) kèm tên góc ảnh để tôi lưu nhanh.'
  ].filter(line => line !== null).join('\n');
}

export const AI_PHOTO_TARGETS = Object.freeze([
  {
    id: 'gemini',
    label: 'Mở Gemini (Khuyên dùng)',
    primary: true,
    note: 'Câu lệnh đã tự sao chép — mở Gemini rồi bấm dán (Ctrl+V) và Enter.',
    buildUrl: () => 'https://gemini.google.com/app'
  },
  {
    id: 'chatgpt',
    label: 'Mở ChatGPT',
    primary: false,
    note: 'Tự điền sẵn câu lệnh trên ChatGPT (đồng thời đã sao chép dự phòng).',
    buildUrl: (prompt) => 'https://chatgpt.com/?q=' + encodeURIComponent(prompt)
  },
  {
    id: 'claude',
    label: 'Mở Claude',
    primary: false,
    note: 'Tự điền sẵn câu lệnh trên Claude (đồng thời đã sao chép dự phòng).',
    buildUrl: (prompt) => 'https://claude.ai/new?q=' + encodeURIComponent(prompt)
  },
  {
    id: 'perplexity',
    label: 'Mở Perplexity',
    primary: false,
    note: 'Tự điền sẵn câu lệnh tìm ảnh web trực tiếp trên Perplexity.',
    buildUrl: (prompt) => 'https://www.perplexity.ai/?q=' + encodeURIComponent(prompt)
  },
  {
    id: 'google_images',
    label: 'Tìm trên Google Ảnh',
    primary: false,
    note: 'Mở thẳng kết quả hình ảnh thực tế trên Google.',
    buildUrl: (_prompt, hotel) => {
      const q = [hotel?.hotelName, hotel?.province, 'official hotel photos'].filter(Boolean).join(' ');
      return 'https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(q);
    }
  }
]);

export function isDriveFolderUrl(url) {
  return /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/[A-Za-z0-9_-]{12,}/i.test(String(url || '').trim());
}

export function parsePhotoUrlLines(rawText) {
  const lines = String(rawText || '').split(/[\r\n]+/).map(s => s.trim()).filter(Boolean);
  const urls = [];
  const seen = new Set();
  for (const line of lines) {
    const matches = line.match(/https?:\/\/[^\s"'<>)\]]+/gi) || [];
    for (const raw of matches) {
      const clean = raw.replace(/[.,;]+$/, '');
      if (isDriveFolderUrl(clean)) continue;
      const norm = normalizeMediaUrl(clean) || clean;
      if (!/^https?:\/\//i.test(norm) || seen.has(norm)) continue;
      seen.add(norm);
      urls.push(norm);
    }
  }
  return urls;
}

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};

export async function openAiPhotoModal({ hotel, currentCount = 0, existingAlbumUrl = '', onCopy, onSavePhotos }) {
  const dlg = document.getElementById('tt-ai-photo-modal');
  const body = document.getElementById('tt-ai-photo-body');
  const titleEl = document.getElementById('tt-ai-photo-title');
  if (!dlg || !body || !hotel) return;

  const promptText = buildAiPhotoPrompt(hotel);
  if (titleEl) titleEl.textContent = `Bổ sung ảnh bằng AI (0đ) · ${hotel.hotelName}`;
  body.replaceChildren();

  const statusLine = el('p', '', 'p4note tt-ai-photo-status');
  statusLine.setAttribute('role', 'status');

  const copyPromptNow = async (customMsg) => {
    const val = promptArea.value || promptText;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(val);
        copied = true;
      }
    } catch (_) {}
    if (!copied && typeof onCopy === 'function') {
      try { await onCopy(val); copied = true; } catch (_) {}
    }
    statusLine.textContent = customMsg || (copied
      ? 'Đã tự động sao chép câu lệnh tìm ảnh. Bấm chọn AI bên dưới rồi dán (Ctrl+V) và Enter.'
      : 'Chọn nút Sao chép câu lệnh bên dưới rồi dán sang AI bạn muốn dùng.');
  };

  const intro = el(
    'p',
    `Khách sạn hiện có ${currentCount}/3 ảnh. Chọn AI bạn muốn dùng — câu lệnh đã tự động điền thông tin khách sạn và sao chép sẵn vào bộ nhớ tạm.`,
    'tt-ai-photo-intro'
  );

  // 1. AI launcher buttons (Gemini first + ChatGPT + Claude + Perplexity + Google Images)
  const aiGrid = el('div', undefined, 'tt-ai-launcher-grid');
  for (const target of AI_PHOTO_TARGETS) {
    const b = el('button', target.label, target.primary ? 'action p4primary' : 'action soft');
    b.type = 'button';
    b.onclick = async () => {
      const val = promptArea.value || promptText;
      await copyPromptNow(target.note);
      window.open(target.buildUrl(val, hotel), '_blank', 'noopener');
    };
    aiGrid.append(b);
  }

  // 2. Editable prompt box + manual re-copy button
  const promptLabel = el('label', 'Câu lệnh tìm ảnh (tự điền theo khách sạn)');
  const promptArea = el('textarea');
  promptArea.rows = 8;
  promptArea.value = promptText;
  promptLabel.append(promptArea);

  const promptTools = el('div', undefined, 'p4controls');
  const btnRecopy = el('button', 'Sao chép lại câu lệnh', 'action soft');
  btnRecopy.type = 'button';
  btnRecopy.onclick = () => copyPromptNow('Đã sao chép lại câu lệnh tìm ảnh vào bộ nhớ tạm.');
  promptTools.append(btnRecopy);

  // 3. Quick Save Box (Drive folder link OR direct image URLs returned by AI)
  const saveBox = el('div', undefined, 'tt-ai-save-box');
  saveBox.append(el('h3', 'Bước 2 — Dán kết quả từ AI để lưu vào Album khách sạn'));

  const driveLabel = el('label', 'Link thư mục Google Drive (nếu đã tạo album trên Drive — tự lưu về Sheet 3)');
  const driveInput = el('input');
  driveInput.type = 'url';
  driveInput.placeholder = 'https://drive.google.com/drive/folders/...';
  driveInput.value = existingAlbumUrl || '';
  driveLabel.append(driveInput);

  const linksLabel = el('label', 'Hoặc dán danh sách link ảnh trực tiếp từ AI (mỗi dòng 1 link, khuyến nghị >= 5 ảnh)');
  const linksArea = el('textarea');
  linksArea.rows = 4;
  linksArea.placeholder = 'https://...\nhttps://...\nhttps://...';
  linksLabel.append(linksArea);

  const saveStat = el('p', '', 'p4note');
  saveStat.setAttribute('role', 'status');

  const saveBtn = el('button', 'Lưu vào Album khách sạn', 'action p4primary');
  saveBtn.type = 'button';
  saveBtn.onclick = async () => {
    const driveUrl = driveInput.value.trim();
    const photoUrls = parsePhotoUrlLines(linksArea.value);
    if (!driveUrl && !photoUrls.length) {
      saveStat.textContent = 'Vui lòng dán ít nhất 1 link thư mục Google Drive hoặc danh sách link ảnh trực tiếp.';
      return;
    }
    if (driveUrl && !/^https?:\/\//i.test(driveUrl)) {
      saveStat.textContent = 'Link thư mục Google Drive chưa hợp lệ (phải bắt đầu bằng https://).';
      return;
    }
    saveBtn.disabled = true;
    saveStat.textContent = 'Đang lưu ảnh vào Album khách sạn…';
    try {
      const res = await onSavePhotos?.({ hotel, driveUrl, photoUrls });
      saveStat.textContent = res?.message || `Đã lưu thành công ${photoUrls.length ? photoUrls.length + ' ảnh' : 'link Album Drive'} cho ${hotel.hotelName}.`;
      setTimeout(() => { if (dlg.open) dlg.close(); }, 900);
    } catch (e) {
      saveStat.textContent = 'Chưa lưu được: ' + (e?.message || 'Vui lòng kiểm tra quyền tài khoản.');
    } finally {
      saveBtn.disabled = false;
    }
  };

  saveBox.append(driveLabel, linksLabel, el('div', undefined, 'p4controls'), saveStat);
  saveBox.querySelector('.p4controls').append(saveBtn);

  body.append(intro, statusLine, aiGrid, promptLabel, promptTools, saveBox);
  if (!dlg.open) dlg.showModal();
  await copyPromptNow();
}
