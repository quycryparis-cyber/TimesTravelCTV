/* TimesTravelCTV v6.7.0 | Trợ lý Tìm & Bổ sung Ảnh Khách sạn bằng AI (0đ)
 * - Quy chuẩn 5 ảnh đầu của Times Travel (#1 Toàn cảnh/Flycam cấm chữ, #2 Tiện ích nổi bật,
 *   #3 Toàn cảnh phòng ngủ, #4 Bồn tắm/Khu thư giãn, #5 View ban công/cửa sổ, #6+ Mở rộng không trùng góc)
 * - Giữ nguyên 4 câu tiêu đề neo cho bộ test v3.5
 * - Điều hướng 1 chạm tới Gemini (mặc định), ChatGPT, Claude, Perplexity, Google Ảnh
 * - Bước Staging xem trước & đối chiếu 5 ảnh AI đề xuất cạnh thứ tự hiện tại để nhân sự duyệt trước khi áp dụng */

import { normalizeMediaUrl } from '../FirestoreCatalog.js';
import {
  HOTEL_PHOTO_SLOT_STANDARDS,
  canonicalPhotoDedupeKey,
  getPhotoSlotStandard
} from '../utils/HotelPhotoStandards.js';

export function buildAiPhotoPrompt(hotel = {}) {
  const name = String(hotel.hotelName || 'Khách sạn').trim();
  const place = String(hotel.province || hotel.area || hotel.address || 'Việt Nam').trim();
  const stars = hotel.stars ? `${hotel.stars} sao` : 'Khách sạn / Resort';
  const website = hotel.website ? String(hotel.website).trim() : '';
  const existingAlbum = hotel.albumUrl ? String(hotel.albumUrl).trim() : '';
  return [
    'QUY TẮC CHO AI CHỌN ẢNH HIỂN THỊ TRÊN WEB CTV TIMES TRAVEL:',
    `- Sản phẩm: ${name}`,
    `- Khu vực / Tỉnh thành: ${place}`,
    `- Hạng sao: ${stars}`,
    website ? `- Website chính thức tham khảo: ${website}` : null,
    existingAlbum ? `- Album đã gắn: ${existingAlbum}` : null,
    '',
    '1. Chọn đúng nguồn. Chỉ lấy ảnh thật từ album đã gắn với sản phẩm (hoặc nguồn chính thức của khách sạn nếu chưa có album). Bỏ ảnh mờ, vỡ nét, quá tối, chỉnh màu gắt, ảnh ghép khung hoặc có chữ quảng cáo/logo đè.',
    '2. Chọn ảnh bìa bằng cách so ở kích thước điện thoại (#1 Toàn cảnh / Flycam — CẤM chữ quảng cáo). Ưu tiên ảnh ngang độ phân giải cao, nhìn một giây nhận ra ngay vị trí và nhận diện khu nghỉ (toàn cảnh kiến trúc, flycam resort, hồ bơi nhìn ra biển hoặc toàn cảnh tòa nhà). Ánh sáng tự nhiên, bố cục thoáng, chủ thể nguyên vẹn khi cắt khung 1:1 hoặc 16:9 trên điện thoại.',
    '3. Chọn 4 ảnh phụ để kể tiếp câu chuyện theo đúng thứ tự #2 đến #5 (và #6+ mở rộng không trùng góc):',
    '   - #2 Tiện ích nổi bật: hồ bơi vô cực, bãi biển riêng, nhà hàng, spa hoặc tiện ích đặc trưng nhất của khu nghỉ.',
    '   - #3 Toàn cảnh phòng ngủ: góc rộng thấy rõ giường, bố cục không gian phòng và ánh sáng tự nhiên.',
    '   - #4 Bồn tắm / Khu ngồi thư giãn: phòng tắm có bồn tắm đẹp hoặc góc sofa thư giãn trong phòng.',
    '   - #5 Tầm nhìn ban công / cửa sổ thật: khung cảnh thực tế nhìn từ ban công hoặc cửa sổ phòng (biển, núi, vườn, hồ bơi, thành phố).',
    '   - #6+ Mở rộng: các hạng phòng hoặc tiện ích bổ sung khác, tuyệt đối không lặp lại góc chụp của 5 ảnh đầu.',
    '',
    'Trả về theo đúng thứ tự: 1 Ảnh Bìa (#1) + 4 Ảnh Phụ (#2 đến #5) và ảnh mở rộng (#6+ nếu có), kèm link ảnh gốc mỗi dòng một link để tôi đối chiếu và duyệt trên Web.'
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
      if (!/^https?:\/\//i.test(norm)) continue;
      const key = canonicalPhotoDedupeKey(norm) || norm;
      if (seen.has(key)) continue;
      seen.add(key);
      urls.push(norm);
    }
  }
  return urls;
}

/**
 * Builds a side-by-side staging comparison model for staff approval before applying AI-suggested photo order.
 */
export function buildAiPhotoStagingModel(currentPhotos = [], proposedUrls = []) {
  const curList = (Array.isArray(currentPhotos) ? currentPhotos : [])
    .map((item, idx) => {
      const rawUrl = typeof item === 'string' ? item : (item?.thumb || item?.url || '');
      const url = normalizeMediaUrl(rawUrl) || rawUrl;
      if (!url) return null;
      return {
        index: idx,
        url,
        slotStandard: getPhotoSlotStandard(idx)
      };
    })
    .filter(Boolean);

  const propList = (Array.isArray(proposedUrls) ? proposedUrls : [])
    .map((u, idx) => {
      const url = normalizeMediaUrl(u) || String(u || '').trim();
      if (!url) return null;
      return {
        index: idx,
        url,
        slotStandard: getPhotoSlotStandard(idx)
      };
    })
    .filter(Boolean);

  return {
    currentTop5: curList.slice(0, 5),
    proposedTop5: propList.slice(0, 5),
    proposedAllUrls: propList.map((x) => x.url),
    totalProposed: propList.length
  };
}

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};

export async function openAiPhotoModal({
  hotel,
  currentCount = 0,
  currentPhotos = [],
  existingAlbumUrl = '',
  onCopy,
  onSavePhotos
}) {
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
      ? 'Đã tự động sao chép câu lệnh tìm ảnh theo quy chuẩn 5 ảnh đầu. Bấm chọn AI bên dưới rồi dán (Ctrl+V) và Enter.'
      : 'Chọn nút Sao chép câu lệnh bên dưới rồi dán sang AI bạn muốn dùng.');
  };

  const intro = el(
    'p',
    `Khách sạn hiện có ${currentCount}/5 ảnh chuẩn. Chọn AI bạn muốn dùng — câu lệnh đã tự động điền thông tin khách sạn và sao chép sẵn vào bộ nhớ tạm.`,
    'tt-ai-photo-intro'
  );

  // Compact 5-slot standard summary strip
  const stdStrip = el('div', undefined, 'tt-ai-std-strip');
  for (const s of HOTEL_PHOTO_SLOT_STANDARDS.slice(0, 5)) {
    stdStrip.append(el('span', `#${s.slot} ${s.shortLabel}`, 'tt-ai-std-chip'));
  }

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
  const promptLabel = el('label', 'Câu lệnh tìm ảnh theo chuẩn 5 ảnh đầu (tự điền theo khách sạn)');
  const promptArea = el('textarea');
  promptArea.rows = 9;
  promptArea.value = promptText;
  promptLabel.append(promptArea);

  const promptTools = el('div', undefined, 'p4controls');
  const btnRecopy = el('button', 'Sao chép lại câu lệnh', 'action soft');
  btnRecopy.type = 'button';
  btnRecopy.onclick = () => copyPromptNow('Đã sao chép lại câu lệnh tìm ảnh vào bộ nhớ tạm.');
  promptTools.append(btnRecopy);

  // 3. Quick Save Box + Staging Preview & Approval (Step 2 & Step 3)
  const saveBox = el('div', undefined, 'tt-ai-save-box');
  saveBox.append(el('h3', 'Bước 2 — Dán kết quả từ AI để đối chiếu & duyệt trước khi lưu'));

  const driveLabel = el('label', 'Link thư mục Google Drive (nếu đã tạo album trên Drive — tự lưu về Sheet 3)');
  const driveInput = el('input');
  driveInput.type = 'url';
  driveInput.placeholder = 'https://drive.google.com/drive/folders/...';
  driveInput.value = existingAlbumUrl || '';
  driveLabel.append(driveInput);

  const linksLabel = el('label', 'Hoặc dán danh sách link ảnh trực tiếp từ AI (mỗi dòng 1 link theo thứ tự #1 → #5)');
  const linksArea = el('textarea');
  linksArea.rows = 4;
  linksArea.placeholder = 'https://...\nhttps://...\nhttps://...';
  linksLabel.append(linksArea);

  const stagingPanel = el('div', undefined, 'tt-ai-staging-panel');
  stagingPanel.setAttribute('data-tt-ai-staging', '1');
  stagingPanel.hidden = true;

  const saveStat = el('p', '', 'p4note');
  saveStat.setAttribute('role', 'status');

  let stagedPayload = null;

  const executeSave = async (driveUrl, photoUrls, triggerBtn) => {
    if (triggerBtn) triggerBtn.disabled = true;
    saveStat.textContent = 'Đang lưu ảnh vào Album khách sạn…';
    try {
      const res = await onSavePhotos?.({ hotel, driveUrl, photoUrls });
      saveStat.textContent = res?.message || `Đã lưu thành công ${photoUrls.length ? photoUrls.length + ' ảnh' : 'link Album Drive'} cho ${hotel.hotelName}.`;
      stagingPanel.hidden = true;
      stagedPayload = null;
      setTimeout(() => { if (dlg.open) dlg.close(); }, 900);
    } catch (e) {
      saveStat.textContent = 'Chưa lưu được: ' + (e?.message || 'Vui lòng kiểm tra quyền tài khoản.');
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  };

  const renderStagingPanel = (driveUrl, photoUrls) => {
    stagedPayload = { driveUrl, photoUrls };
    const model = buildAiPhotoStagingModel(currentPhotos, photoUrls);
    stagingPanel.replaceChildren();
    stagingPanel.hidden = false;

    stagingPanel.append(
      el('h4', `Bước 3 — Xem trước & Duyệt 5 ảnh đầu AI đề xuất (${model.totalProposed} ảnh)`),
      el('p', 'Kiểm tra đối chiếu 5 ảnh AI đề xuất cạnh thứ tự hiện tại trước khi áp dụng lên Web.', 'p4note')
    );

    const cols = el('div', undefined, 'tt-ai-staging-cols');

    const curCol = el('div', undefined, 'tt-ai-staging-col');
    curCol.setAttribute('data-ai-staging-col', 'current');
    curCol.append(el('strong', `Thứ tự hiện tại (${model.currentTop5.length} ảnh đầu)`));
    if (model.currentTop5.length) {
      const curGrid = el('div', undefined, 'tt-ai-staging-grid');
      for (const item of model.currentTop5) {
        const tile = el('div', undefined, 'tt-ai-staging-item');
        const img = el('img');
        img.src = item.url;
        img.alt = item.slotStandard.title;
        img.loading = 'lazy';
        tile.append(img, el('span', `#${item.index + 1} ${item.slotStandard.shortLabel}`, 'tt-ai-staging-cap'));
        curGrid.append(tile);
      }
      curCol.append(curGrid);
    } else {
      curCol.append(el('p', 'Khách sạn chưa có ảnh hiện tại.', 'p4note'));
    }

    const propCol = el('div', undefined, 'tt-ai-staging-col is-proposed');
    propCol.setAttribute('data-ai-staging-col', 'proposed');
    propCol.append(el('strong', `AI đề xuất mới (${model.proposedTop5.length} ảnh đầu)`));
    const propGrid = el('div', undefined, 'tt-ai-staging-grid');
    for (const item of model.proposedTop5) {
      const tile = el('div', undefined, 'tt-ai-staging-item');
      const img = el('img');
      img.src = item.url;
      img.alt = item.slotStandard.title;
      img.loading = 'lazy';
      tile.append(img, el('span', `#${item.index + 1} ${item.slotStandard.shortLabel}`, 'tt-ai-staging-cap'));
      propGrid.append(tile);
    }
    propCol.append(propGrid);

    cols.append(curCol, propCol);
    stagingPanel.append(cols);

    const stActs = el('div', undefined, 'p4controls tt-ai-staging-acts');
    const applyBtn = el('button', 'Áp dụng thứ tự này', 'action p4primary tt-ai-stage-apply');
    applyBtn.type = 'button';
    applyBtn.setAttribute('data-ai-stage-action', 'apply');
    applyBtn.onclick = async () => {
      if (!stagedPayload) return;
      await executeSave(stagedPayload.driveUrl, stagedPayload.photoUrls, applyBtn);
    };

    const cancelStageBtn = el('button', 'Hủy', 'action soft tt-ai-stage-cancel');
    cancelStageBtn.type = 'button';
    cancelStageBtn.setAttribute('data-ai-stage-action', 'cancel');
    cancelStageBtn.onclick = () => {
      stagedPayload = null;
      stagingPanel.hidden = true;
      stagingPanel.replaceChildren();
      saveStat.textContent = 'Đã hủy xem trước AI — giữ nguyên thứ tự ảnh hiện tại.';
    };

    stActs.append(applyBtn, cancelStageBtn);
    stagingPanel.append(stActs);
  };

  const previewBtn = el('button', 'Xem trước & Duyệt thứ tự', 'action p4primary tt-ai-preview-btn');
  previewBtn.type = 'button';
  previewBtn.setAttribute('data-ai-stage-action', 'preview');
  previewBtn.onclick = async () => {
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
    if (photoUrls.length) {
      saveStat.textContent = 'Đang hiển thị bản xem trước 5 ảnh đầu — bấm "Áp dụng thứ tự này" để xác nhận lưu.';
      renderStagingPanel(driveUrl, photoUrls);
      return;
    }
    // Only Drive folder URL provided (no direct photo list to reorder): save folder URL directly
    await executeSave(driveUrl, [], previewBtn);
  };

  const ctrlBar = el('div', undefined, 'p4controls');
  ctrlBar.append(previewBtn);
  saveBox.append(driveLabel, linksLabel, ctrlBar, stagingPanel, saveStat);

  body.append(intro, stdStrip, statusLine, aiGrid, promptLabel, promptTools, saveBox);
  if (!dlg.open) dlg.showModal();
  await copyPromptNow();
}
