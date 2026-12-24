/**
 * Times Travel CTV v6.8.7 — Email Preview & Send View (#1, #2, #26 + Pilot Persona Read-Only Lock)
 * - Displays OrderCode · Status, verified To + multiple CC from Supplier Catalog (blank for manual entry when unverified)
 * - Mandatory CC chips locked (founder@timestravel.vn, agm.timestravel@gmail.com, dieuhanh.timestravel@gmail.com)
 * - "Dung email lan truoc" scoped per Sales & Supplier (getLastSenderRecipient); ALWAYS previews before sending
 * - Editable Subject (+ Urgent toggle) & Editable Body ("Co the sua") reflecting:
 *   - "- Ma noi bo: TIMESBK..." right after opening sentence
 *   - Multiple room lines with bedType (Twin/Double) & extra bed
 *   - "- Tuoi tre em: Duoi 1 tuoi, 4 tuoi" when children ages exist
 *   - Live #Note highlight & quick verification strip
 * - Locks Send & Pilot Simulation buttons when ctx.actor?.isPilotPersonaReadOnly === true
 */
import { formatChildAgesForEmail } from '../../utils/OpsClient.js';
import { mountInlineOrderPaymentQr } from '../../utils/OpsVietQr.js';

const MANDATORY_CC = [
  'founder@timestravel.vn',
  'agm.timestravel@gmail.com',
  'dieuhanh.timestravel@gmail.com'
];

// v6.8.20 (#9): strip EVERY repeated "[GẤP] " prefix before re-attaching exactly one
const URGENT_PREFIX_RE = /^(?:\[GẤP\]\s*)+/u;
const LEGACY_URGENT_PREFIX_RE = /^\[URGENT\]\s*\|?\s*/i;

export function applyUrgentToSubject(subject, urgent) {
  const base = String(subject ?? '').trim().replace(LEGACY_URGENT_PREFIX_RE, '').replace(URGENT_PREFIX_RE, '').trim();
  return urgent === true ? `[GẤP] ${base}` : base;
}

const STATUS_LABELS = {
  draft_unsent: 'Chưa gửi',
  pilot_simulated_sent: 'Đã mô phỏng gửi (Pilot)',
  waiting_supplier: 'Chờ NCC',
  confirmed: 'Đã xác nhận',
  completed: 'Đã hoàn thành',
  send_error: 'Gửi lỗi · Cần gửi lại',
  cancelled: 'Đã hủy'
};

function extractNoteBlock(bodyText) {
  const text = String(bodyText || '');
  const idx = text.indexOf('#Note');
  if (idx < 0) return '';
  const after = text.slice(idx + 5);
  const stopIdx = after.indexOf('\n\n');
  const noteBody = (stopIdx >= 0 ? after.slice(0, stopIdx) : after).trim();
  return noteBody;
}

function parseExtraCc(raw, primaryTo = '') {
  const toNorm = String(primaryTo || '').trim().toLowerCase();
  const seen = new Set();
  const out = [];
  const parts = Array.isArray(raw)
    ? raw.flatMap((x) => String(x || '').split(/[;,\s]+/))
    : String(raw || '').split(/[;,\s]+/);
  for (const part of parts) {
    const clean = part.trim().toLowerCase();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) continue;
    if (toNorm && clean === toNorm) continue;
    if (MANDATORY_CC.includes(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function extractBodyBulletValue(bodyText, prefixRe) {
  const lines = String(bodyText || '').split(/\r?\n/);
  for (const line of lines) {
    const m = prefixRe.exec(line.trim());
    if (m && m[1]) return m[1].trim();
  }
  return '';
}

function buildFallbackBodyIfMissing(preview, orderCode) {
  const existing = String(preview?.bodyText || '');
  if (existing.trim()) return existing;
  const item = preview?.item || {};
  const guestName = String(preview?.guestRepName || preview?.order?.guestRepName || 'KHÁCH ĐẠI DIỆN').trim();
  const supplierName = String(item.supplierName || preview?.supplierName || 'KHÁCH SẠN').trim();
  const roomLines = Array.isArray(item.roomLines) && item.roomLines.length
    ? item.roomLines
    : [{ roomName: item.roomSummary || 'Theo yêu cầu', qty: item.roomsCount || 1 }];
  const roomDesc = roomLines.map((r) => {
    const details = [`${Math.max(1, Number(r.qty) || 1)} phòng`];
    const bt = String(r.bedType || '').toLowerCase();
    if (bt === 'twin') details.push('giường Twin');
    else if (bt === 'double') details.push('giường Double');
    const eb = (r.hasExtraBed === true || Number(r.extraBedQty || 0) > 0)
      ? Math.max(1, Math.floor(Number(r.extraBedQty) || 1))
      : 0;
    if (eb > 0) details.push(`+${eb} giường phụ`);
    return `${r.roomName || r.label || 'Hạng phòng'} (${details.join(' · ')})`;
  }).join('; ');
  const totalRooms = roomLines.reduce((s, r) => s + Math.max(1, Number(r.qty) || 1), 0);
  const nights = Math.max(1, Number(item.nights) || 1);
  const adults = Math.max(0, Number(item.adults) || 0);
  const children = Math.max(0, Number(item.children) || 0);
  const infants = Math.max(0, Number(item.infants) || 0);
  const totalPax = adults + children + infants;
  const paxText = totalPax > 0
    ? `${totalPax} (${[adults ? `${adults} NL` : '', children ? `${children} TE` : '', infants ? `${infants} EB` : ''].filter(Boolean).join(', ')})`
    : 'Theo danh sách';
  const childAgesFmt = children > 0 ? formatChildAgesForEmail(item.childAgesText ?? item.childAges ?? '') : '';
  const lines = [
    'Dear Team,',
    '',
    'Times Travel gửi booking như sau:',
    `- Mã nội bộ: ${orderCode}`,
    `- Tên khách sạn / dịch vụ: ${supplierName}`,
    `- Tên khách: ${guestName}`,
    `- Hạng phòng / dịch vụ: ${roomDesc}`,
    `- Số lượng phòng: ${totalRooms} · Số đêm: ${nights} · Số lượng khách: ${paxText}`
  ];
  if (childAgesFmt) lines.push(`- Tuổi trẻ em: ${childAgesFmt}`);
  lines.push('', 'Nhờ khách sạn kiểm tra và xác nhận sớm!', 'Trân trọng.');
  return lines.join('\n');
}

export function renderOpsEmailPreviewView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || hostEl.ownerDocument || document;
  hostEl.innerHTML = '';

  const orderCode = String(params.orderCode || '').trim();
  let currentItemId = String(params.itemId || '').trim();
  let orderItems = Array.isArray(params.items)
    ? params.items.filter((it) => it && typeof it === 'object' && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled')
    : [];
  const isThreadMode = params.mode === 'thread';
  // v6.8.20 (#9): urgent state isolated per orderCode::itemId (never shared across suppliers of one order)
  const urgentByItemId = Object.create(null);
  const urgentKey = (id) => `${orderCode}::${String(id || '').trim()}`;
  const isUrgentItem = (id) => urgentByItemId[urgentKey(id)] === true;
  const showQuickOrderQr = params.fromQuickOrder === true || params.allowOverRemainingQr === true;
  {
    const seedId = String(params.itemId || '').trim()
      || String((orderItems[0] && (orderItems[0].itemId || orderItems[0].id)) || '').trim();
    if (params.urgent === true && seedId) urgentByItemId[urgentKey(seedId)] = true;
  }
  let customNote = String(params.customNote || '');
  let destroyed = false;
  let loadSeq = 0;

  const actor = ctx?.actor || ctx?.bootstrap?.actor || {};
  const isPersonaReadOnly = Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'founder'
  );

  const wrap = doc.createElement('div');
  wrap.className = 'ops-narrow-wrap';

  const loading = doc.createElement('div');
  loading.className = 'ops-loading-box';
  loading.textContent = 'Đang tạo bản xem trước email booking...';
  wrap.appendChild(loading);
  hostEl.appendChild(wrap);

  function goBack() {
    if (orderCode) ctx.onOpenOrderDetail(orderCode);
    else ctx.navigate('orders');
  }

  function updateItemStatusLocal(targetId, nextStatus) {
    if (!targetId || !nextStatus) return;
    for (const it of orderItems) {
      const id = String(it.itemId || it.id || '').trim();
      if (id === targetId) {
        it.itemStatus = nextStatus;
        it.status = nextStatus;
      }
    }
  }

  function buildSupplierSwitcherBar(activeId) {
    if (!Array.isArray(orderItems) || orderItems.length < 2) return null;
    const bar = doc.createElement('div');
    bar.className = 'ops-inline-panel';
    bar.setAttribute('data-email-supplier-switcher', 'true');
    bar.style.marginBottom = '12px';
    bar.style.padding = '10px 12px';

    const lbl = doc.createElement('div');
    lbl.className = 'ops-meta-label';
    lbl.style.marginBottom = '8px';
    lbl.textContent = `Chuyển nhanh nhà cung cấp trong đơn (${orderItems.length} dịch vụ · bấm Gửi email chỉ gửi đúng thư đang xem)`;

    const tabs = doc.createElement('div');
    tabs.style.display = 'flex';
    tabs.style.flexWrap = 'wrap';
    tabs.style.gap = '6px';

    for (let i = 0; i < orderItems.length; i++) {
      const it = orderItems[i];
      const itId = String(it.itemId || it.id || '').trim();
      if (!itId) continue;
      const isActive = itId === activeId;
      const stKey = String(it.itemStatus || it.status || 'draft_unsent').toLowerCase();
      const stLabel = STATUS_LABELS[stKey] || 'Chưa gửi';
      const supTitle = String(it.supplierName || it.title || `Dịch vụ #${i + 1}`).trim();

      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `ops-btn ops-btn-sm ${isActive ? 'ops-btn-primary' : 'ops-btn-outline'}`;
      btn.setAttribute('data-switch-item-id', itId);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      btn.textContent = `${i + 1}. ${supTitle} · ${stLabel}`;
      btn.addEventListener('click', () => {
        if (currentItemId === itId) return;
        currentItemId = itId;
        customNote = String(it.supplierNote || '');
        loadAndRender();
      });
      tabs.appendChild(btn);
    }

    bar.append(lbl, tabs);
    return bar;
  }

  async function loadAndRender() {
    const mySeq = ++loadSeq;
    const itemId = currentItemId || String(orderItems[0]?.itemId || orderItems[0]?.id || '').trim();
    currentItemId = itemId;

    if (!orderCode || !itemId) {
      wrap.innerHTML = '';
      const err = doc.createElement('div');
      err.className = 'ops-alert ops-alert-red';
      err.textContent = 'Thiếu mã đơn hoặc mã dịch vụ để xem trước email.';
      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ops-btn ops-btn-outline';
      backBtn.textContent = 'Quay lại';
      backBtn.addEventListener('click', goBack);
      wrap.append(err, backBtn);
      return;
    }

    try {
      const shouldLoadOrderItems = (orderItems.length < 2 || showQuickOrderQr) && typeof ctx.client?.getOrderDetail === 'function';
      const [previewRes, threadRes, detailRes] = await Promise.all([
        ctx.client.previewBookingEmail({ orderCode, itemId, urgent: isUrgentItem(itemId), customNote }),
        isThreadMode ? ctx.client.getEmailThread(orderCode, itemId).catch(() => null) : Promise.resolve(null),
        shouldLoadOrderItems ? ctx.client.getOrderDetail(orderCode).catch(() => null) : Promise.resolve(null)
      ]);
      if (destroyed || mySeq !== loadSeq) return;

      if (detailRes) {
        const fetchedItems = Array.isArray(detailRes?.items)
          ? detailRes.items
          : (Array.isArray(detailRes?.order?.items) ? detailRes.order.items : []);
        const activeFetched = fetchedItems.filter((it) => it && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled');
        if (activeFetched.length > 0) {
          orderItems = activeFetched;
        }
      }

      const preview = previewRes?.preview || previewRes || {};
      const itemStatus = String(preview.itemStatus || params.itemStatus || 'draft_unsent').toLowerCase();
      const gmailSendMode = String(
        preview.gmailSendMode || ctx.bootstrap?.config?.gmailSendMode || 'preview_only'
      ).toLowerCase();
      const mailboxes = Array.isArray(preview.senderMailboxes)
        ? preview.senderMailboxes
        : (Array.isArray(ctx.bootstrap?.allowedMailboxes) ? ctx.bootstrap.allowedMailboxes : []);
      const templateApproved = preview.templateApproved !== false;
      const supplierCode = String(preview.supplierCode || params.supplierCode || '').trim().toUpperCase();
      const dataEnv = String(preview.dataEnv || ctx.bootstrap?.config?.activeDataEnv || 'pilot').toLowerCase();
      const isPilotEnv = dataEnv !== 'live';
      const isInitialPilotSim = isPilotEnv && (
        itemStatus === 'pilot_simulated_sent'
        || preview.pilotSimulated === true
        || String(preview.deliveryMode || '').toUpperCase() === 'PILOT_SIMULATED'
      );
      const statusText = isInitialPilotSim
        ? STATUS_LABELS.pilot_simulated_sent
        : (STATUS_LABELS[itemStatus] || 'Chưa gửi');
      const initialTo = String(preview.to || '').trim().toLowerCase();
      const serverCc = Array.isArray(preview.cc) ? preview.cc : MANDATORY_CC;
      const initialSupplierCc = parseExtraCc(
        Array.isArray(preview.supplierCc)
          ? preview.supplierCc
          : serverCc.filter((e) => !MANDATORY_CC.includes(String(e).toLowerCase())),
        initialTo
      );
      let cachedLastRecipient = preview.lastSenderRecipient || null;

      wrap.innerHTML = '';

      // Header matching Img 02
      const head = doc.createElement('div');
      head.style.marginBottom = '14px';
      const eyebrow = doc.createElement('p');
      eyebrow.className = 'ops-eyebrow';
      eyebrow.textContent = isThreadMode ? '02 / CHUỖI EMAIL' : '02 / XEM TRƯỚC';
      const title = doc.createElement('h1');
      title.className = 'ops-page-title';
      title.textContent = isThreadMode ? 'Xem & phản hồi email booking' : 'Xem trước email booking';
      const sub = doc.createElement('p');
      sub.className = 'ops-page-sub';
      sub.setAttribute('data-email-status-label', statusText);
      sub.textContent = `${orderCode} · ${statusText}`;
      head.append(eyebrow, title, sub);

      const card = doc.createElement('div');
      card.className = 'ops-card';

      // Mode & authorization notices
      const alertsWrap = doc.createElement('div');
      if (isPersonaReadOnly) {
        const a = doc.createElement('div');
        a.className = 'ops-alert ops-alert-amber';
        a.setAttribute('data-persona-readonly-banner', 'true');
        a.innerHTML = '<strong>Chế độ xem thử vai trò (chỉ đọc):</strong> Bạn chỉ được xem trước nội dung email; các nút <strong>Gửi email</strong> và <strong>Mô phỏng gửi</strong> đã được khóa an toàn.';
        alertsWrap.appendChild(a);
      }
      if (gmailSendMode === 'preview_only') {
        const a = doc.createElement('div');
        a.className = 'ops-alert ops-alert-amber';
        a.innerHTML = isPilotEnv
          ? '<strong>Chế độ Chạy thử Pilot (A\u2013Z):</strong> Bấm <strong>Gửi email</strong> sẽ ghi nhận gửi mô phỏng trên Pilot (chuyển trạng thái Chờ NCC) mà không gửi thư thật ra Gmail ngoài.'
          : '<strong>Chế độ Xem trước Email (Preview Only):</strong> Hệ thống chưa bật gửi email thật ra nhà cung cấp. Bấm <strong>Gửi email</strong> sẽ lưu bản nháp kiểm thử an toàn và không gửi thư thật.';
        alertsWrap.appendChild(a);
      } else if (gmailSendMode === 'pilot_allowlist') {
        const a = doc.createElement('div');
        a.className = 'ops-alert ops-alert-blue';
        a.innerHTML = '<strong>Chế độ Thử nghiệm nội bộ (Pilot Allowlist):</strong> Chỉ gửi được tới các hộp thư nằm trong danh sách cho phép thử nghiệm.';
        alertsWrap.appendChild(a);
      }

      if (!mailboxes.length) {
        const a = doc.createElement('div');
        a.className = 'ops-alert ops-alert-amber';
        a.innerHTML = '<strong>Tài khoản chưa gắn hộp thư @timestravel.vn được cấp quyền gửi:</strong> Bạn vẫn lưu và xem trước bình thường; để gửi thật cho nhà cung cấp cần chuyển Sales có hộp thư công ty được phân quyền.';
        alertsWrap.appendChild(a);
      }

      if (!templateApproved) {
        const a = doc.createElement('div');
        a.className = 'ops-alert ops-alert-blue';
        a.textContent = 'Mẫu email cho dịch vụ ngoài khách sạn đang ở trạng thái chờ Nguồn hàng duyệt bản chuẩn — vui lòng rà kỹ nội dung trước khi gửi.';
        alertsWrap.appendChild(a);
      }

      const feedbackBox = doc.createElement('div');
      feedbackBox.hidden = true;

      // Thread history if opened from "Xem email"
      const messages = Array.isArray(threadRes?.messages)
        ? threadRes.messages
        : (Array.isArray(threadRes?.thread?.messages) ? threadRes.thread.messages : []);
      const threadBox = doc.createElement('div');
      threadBox.className = 'ops-thread-box';
      threadBox.hidden = !messages.length;
      if (messages.length) {
        const thTitle = doc.createElement('div');
        thTitle.className = 'ops-meta-label';
        thTitle.textContent = `Lịch sử chuỗi thư đã trao đổi (${messages.length})`;
        threadBox.appendChild(thTitle);
        for (const msg of messages) {
          const mEl = doc.createElement('div');
          mEl.className = 'ops-thread-msg';
          const mHead = doc.createElement('div');
          mHead.className = 'ops-thread-msg-head';
          const fromSpan = doc.createElement('strong');
          fromSpan.textContent = msg.from || msg.senderCompanyEmail || 'Times Travel';
          const timeSpan = doc.createElement('span');
          timeSpan.textContent = msg.sentAt || msg.date || msg.createdAt || '';
          mHead.append(fromSpan, timeSpan);
          const mBody = doc.createElement('div');
          mBody.className = 'ops-thread-msg-body';
          mBody.textContent = msg.bodyText || msg.snippet || '';
          mEl.append(mHead, mBody);
          threadBox.appendChild(mEl);
        }
      }

      // Meta section matching Img 02
      const metaGroup = doc.createElement('div');
      metaGroup.className = 'ops-email-meta-group';

      // Nguoi nhan + Nut "Dung email lan truoc" (theo dung Sales + Ma NCC, giu CC cong ty, luon xem truoc)
      const toField = doc.createElement('div');
      toField.className = 'ops-field';
      const toHead = doc.createElement('div');
      toHead.className = 'ops-email-body-head';
      const toLabel = doc.createElement('label');
      toLabel.className = 'ops-label';
      toLabel.textContent = 'Người nhận (To)';
      toHead.appendChild(toLabel);

      const canUseLastRecipient = Boolean(supplierCode) && !(isThreadMode && messages.length > 0);
      const useLastBtn = doc.createElement('button');
      useLastBtn.type = 'button';
      useLastBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      useLastBtn.setAttribute('data-email-action', 'use-last-recipient');
      useLastBtn.textContent = 'Dùng email lần trước';
      useLastBtn.hidden = !canUseLastRecipient;
      useLastBtn.disabled = isPersonaReadOnly;
      toHead.appendChild(useLastBtn);

      const toInput = doc.createElement('input');
      toInput.type = 'email';
      toInput.className = 'ops-input';
      toInput.setAttribute('data-email-field', 'to');
      toInput.disabled = isPersonaReadOnly;
      toInput.placeholder = preview.supplierEmailVerified === false
        ? 'Cơ sở chưa có email xác minh — nhập tay email nhận booking'
        : 'Nhập email nhận booking của nhà cung cấp';
      toInput.value = initialTo;

      const toHelp = doc.createElement('p');
      toHelp.className = 'ops-help';
      if (isThreadMode && messages.length > 0) {
        toHelp.textContent = 'Đang trả lời trong luồng cũ: hệ thống giữ nguyên người nhận của luồng thư trước đó.';
      } else if (preview.supplierEmailVerified === true && initialTo) {
        const ccCountTxt = initialSupplierCc.length ? ` và ${initialSupplierCc.length} CC phía NCC` : '';
        toHelp.textContent = `Ưu tiên email đã xác minh mới nhất từ Danh mục NCC (${initialTo}${ccCountTxt}).`;
      } else {
        toHelp.textContent = 'Chưa có email xác minh từ Danh mục NCC — để trống cho Sales nhập tay hoặc bấm "Dùng email lần trước".';
      }
      toField.append(toHead, toInput, toHelp);

      // Sender mailbox (only shown if >= 1 mailbox)
      const senderField = doc.createElement('div');
      senderField.className = 'ops-field';
      senderField.hidden = !mailboxes.length;
      const senderLabel = doc.createElement('label');
      senderLabel.className = 'ops-label';
      senderLabel.textContent = 'Gửi từ hộp thư công ty (@timestravel.vn)';
      const senderSelect = doc.createElement('select');
      senderSelect.className = 'ops-select';
      senderSelect.disabled = isPersonaReadOnly;
      for (const mb of mailboxes) {
        const emailAddr = typeof mb === 'string' ? mb : (mb.companyEmail || mb.email || '');
        if (!emailAddr) continue;
        const opt = doc.createElement('option');
        opt.value = emailAddr;
        const scopeLabel = typeof mb === 'object' && mb.mailboxScope === 'shared_desk' ? ' (Hộp thư dùng chung)' : '';
        opt.textContent = `${emailAddr}${scopeLabel}`;
        senderSelect.appendChild(opt);
      }
      senderField.append(senderLabel, senderSelect);

      // CC (mandatory locked chips + supplier CC chips + editable multi CC input)
      const ccField = doc.createElement('div');
      ccField.className = 'ops-field';
      const ccLabel = doc.createElement('div');
      ccLabel.className = 'ops-meta-label';
      ccLabel.textContent = 'CC (cố định giữ Founder & Điều hành + nhiều CC phía NCC)';
      const ccList = doc.createElement('div');
      ccList.className = 'ops-cc-list';
      for (const addr of MANDATORY_CC) {
        const chip = doc.createElement('span');
        chip.className = 'ops-cc-chip is-locked';
        chip.textContent = addr;
        ccList.appendChild(chip);
      }
      const supplierCcChipsWrap = doc.createElement('div');
      supplierCcChipsWrap.className = 'ops-cc-list';
      supplierCcChipsWrap.style.marginTop = '4px';

      const extraCcInput = doc.createElement('input');
      extraCcInput.type = 'text';
      extraCcInput.className = 'ops-input';
      extraCcInput.setAttribute('data-email-field', 'supplierCc');
      extraCcInput.style.marginTop = '6px';
      extraCcInput.disabled = isPersonaReadOnly;
      extraCcInput.placeholder = 'CC phía nhà cung cấp (nhiều email cách nhau bằng dấu ;)';
      extraCcInput.value = initialSupplierCc.join('; ');

      function syncSupplierCcChips() {
        supplierCcChipsWrap.innerHTML = '';
        const list = parseExtraCc(extraCcInput.value, toInput.value);
        supplierCcChipsWrap.hidden = list.length === 0;
        for (const addr of list) {
          const chip = doc.createElement('span');
          chip.className = 'ops-cc-chip';
          chip.setAttribute('data-supplier-cc-chip', addr);
          chip.textContent = addr;
          supplierCcChipsWrap.appendChild(chip);
        }
      }
      extraCcInput.addEventListener('input', syncSupplierCcChips);
      toInput.addEventListener('input', syncSupplierCcChips);
      syncSupplierCcChips();

      ccField.append(ccLabel, ccList, supplierCcChipsWrap, extraCcInput);

      useLastBtn.addEventListener('click', async () => {
        if (isPersonaReadOnly || !supplierCode) return;
        feedbackBox.hidden = true;
        useLastBtn.disabled = true;
        try {
          let rec = cachedLastRecipient;
          if (typeof ctx.client.getLastSenderRecipient === 'function') {
            const res = await ctx.client.getLastSenderRecipient(supplierCode);
            if (destroyed) return;
            rec = res?.found ? res.recipient : null;
            cachedLastRecipient = rec;
          }
          if (!rec || !rec.to) {
            showFeedback('amber', `Chưa có lịch sử gửi thành công trước đó của bạn cho mã ${supplierCode}.`);
            if (typeof ctx.onToast === 'function') ctx.onToast('Chưa có lịch sử email lần trước cho cơ sở này.', 'warn');
            return;
          }
          toInput.value = rec.to;
          extraCcInput.value = Array.isArray(rec.supplierCc) ? rec.supplierCc.join('; ') : '';
          syncSupplierCcChips();
          showFeedback(
            'blue',
            `Đã điền email lần trước của bạn (${rec.to}${rec.supplierCc?.length ? ` · CC NCC: ${rec.supplierCc.join('; ')}` : ''}). CC nội bộ công ty vẫn được giữ nguyên và bạn có thể kiểm tra trước khi gửi.`
          );
          if (typeof ctx.onToast === 'function') ctx.onToast('Đã áp dụng email lần trước cho đơn này.', 'success');
        } catch (err) {
          if (!destroyed) showFeedback('red', err?.message || 'Không thể tải lịch sử email lần trước.');
        } finally {
          if (!destroyed) useLastBtn.disabled = isPersonaReadOnly;
        }
      });

      // Tieu de + Urgent toggle
      const subjField = doc.createElement('div');
      subjField.className = 'ops-field';
      const subjHead = doc.createElement('div');
      subjHead.className = 'ops-email-body-head';
      const subjLabel = doc.createElement('label');
      subjLabel.className = 'ops-label';
      subjLabel.textContent = 'Tiêu đề';
      subjHead.append(subjLabel);

      const subjInput = doc.createElement('input');
      subjInput.type = 'text';
      subjInput.className = 'ops-input ops-subject-input';
      subjInput.disabled = isPersonaReadOnly;
      const openedWithUrgentPrefix = URGENT_PREFIX_RE.test(String(preview.subject || '').trim());
      if (openedWithUrgentPrefix) urgentByItemId[urgentKey(itemId)] = true;
      subjInput.value = applyUrgentToSubject(String(preview.subject || ''), isUrgentItem(itemId));

      subjField.append(subjHead, subjInput);

      metaGroup.append(toField, senderField, ccField, subjField);

      // Noi dung email ("Co the sua") + live structured check strip
      const bodyField = doc.createElement('div');
      bodyField.className = 'ops-field';
      const bodyHead = doc.createElement('div');
      bodyHead.className = 'ops-email-body-head';
      const bodyLabel = doc.createElement('label');
      bodyLabel.className = 'ops-label';
      bodyLabel.textContent = 'Nội dung email';
      const editableTag = doc.createElement('span');
      editableTag.className = 'ops-editable-tag';
      editableTag.textContent = isPersonaReadOnly ? 'Chỉ đọc' : 'Có thể sửa';
      bodyHead.append(bodyLabel, editableTag);

      const checkStrip = doc.createElement('div');
      checkStrip.className = 'ops-cc-list';
      checkStrip.setAttribute('data-email-check-strip', 'true');
      checkStrip.style.marginBottom = '6px';

      const bodyEditor = doc.createElement('textarea');
      bodyEditor.className = 'ops-email-editor';
      bodyEditor.setAttribute('data-email-field', 'bodyText');
      bodyEditor.readOnly = isPersonaReadOnly;
      bodyEditor.value = buildFallbackBodyIfMissing(preview, orderCode);

      const noteHighlight = doc.createElement('div');
      noteHighlight.className = 'ops-email-note-preview';
      function syncBodyPreviews() {
        const text = bodyEditor.value;
        // 1. Live quick verification chips (Mã nội bộ, Hạng phòng/giường/giường phụ, Tuổi trẻ em)
        checkStrip.innerHTML = '';
        const codeInBody = extractBodyBulletValue(text, /^-\s*Mã nội bộ:\s*(.+)$/i);
        const roomInBody = extractBodyBulletValue(text, /^-\s*Hạng phòng\s*\/\s*dịch vụ:\s*(.+)$/i);
        const agesInBody = extractBodyBulletValue(text, /^-\s*(?:Tuổi trẻ em|Trẻ em):\s*(.+)$/i);

        const codeChip = doc.createElement('span');
        codeChip.className = `ops-cc-chip${codeInBody ? ' is-locked' : ''}`;
        codeChip.setAttribute('data-preview-check', 'order-code');
        codeChip.textContent = codeInBody
          ? `Mã nội bộ: ${codeInBody}`
          : `Thiếu dòng "- Mã nội bộ: ${orderCode}"`;
        checkStrip.appendChild(codeChip);

        if (roomInBody) {
          const roomChip = doc.createElement('span');
          roomChip.className = 'ops-cc-chip';
          roomChip.setAttribute('data-preview-check', 'room-summary');
          roomChip.textContent = roomInBody.length > 90 ? `${roomInBody.slice(0, 87)}...` : roomInBody;
          checkStrip.appendChild(roomChip);
        }

        if (agesInBody) {
          const ageChip = doc.createElement('span');
          ageChip.className = 'ops-cc-chip';
          ageChip.setAttribute('data-preview-check', 'child-ages');
          ageChip.textContent = `Trẻ em: ${agesInBody}`;
          checkStrip.appendChild(ageChip);
        }

        // 2. Live #Note highlight
        const noteText = extractNoteBlock(text);
        if (noteText) {
          noteHighlight.hidden = false;
          noteHighlight.innerHTML = '';
          const st = doc.createElement('strong');
          st.textContent = '#Note (sẽ gửi kèm cho nhà cung cấp)';
          const txt = doc.createTextNode(noteText);
          noteHighlight.append(st, txt);
        } else {
          noteHighlight.hidden = true;
        }
      }
      bodyEditor.addEventListener('input', syncBodyPreviews);
      syncBodyPreviews();
      bodyField.append(bodyHead, checkStrip, bodyEditor, noteHighlight);

      // 2 Buttons matching Img 02: "Quay lai" & "Gui email"
      const divider = doc.createElement('hr');
      divider.className = 'ops-action-divider';
      divider.style.marginTop = '14px';

      const actionRow = doc.createElement('div');
      actionRow.className = 'ops-action-row';

      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ops-btn ops-btn-outline';
      backBtn.textContent = 'Quay lại';
      backBtn.addEventListener('click', goBack);

      const sendBtn = doc.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'ops-btn ops-btn-primary';
      sendBtn.setAttribute('data-email-action', 'send');
      sendBtn.textContent = 'Gửi email';
      sendBtn.disabled = isPersonaReadOnly;

      // v6.8.20 (#9): single GAP switch right before "Gui email", isolated per itemId
      const urgentWrap = doc.createElement('label');
      urgentWrap.setAttribute('data-urgent-toggle', 'booking');
      urgentWrap.style.cssText = 'display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700;color:#9F1239;margin-left:auto;cursor:pointer;';
      const urgentChk = doc.createElement('input');
      urgentChk.type = 'checkbox';
      urgentChk.setAttribute('data-urgent-checkbox', 'true');
      urgentChk.disabled = isPersonaReadOnly;
      urgentChk.checked = isUrgentItem(itemId);
      urgentWrap.append(urgentChk, doc.createTextNode('Đánh dấu booking GẤP'));
      urgentChk.addEventListener('change', () => {
        if (isPersonaReadOnly) return;
        if (urgentChk.checked) urgentByItemId[urgentKey(itemId)] = true;
        else delete urgentByItemId[urgentKey(itemId)];
        subjInput.value = applyUrgentToSubject(subjInput.value, urgentChk.checked);
      });

      actionRow.append(backBtn, urgentWrap, sendBtn);

      // Pilot Simulation Bar (0 gửi Gmail thật)
      const pilotSimBar = doc.createElement('div');
      pilotSimBar.className = 'ops-inline-panel';
      pilotSimBar.setAttribute('data-pilot-sim-bar', 'true');
      pilotSimBar.style.marginTop = '12px';
      pilotSimBar.hidden = !isPilotEnv;

      const simTitle = doc.createElement('div');
      simTitle.className = 'ops-meta-label';
      simTitle.textContent = 'Kiểm thử Pilot (0 gửi email thật · chỉ lưu lịch sử trên Pilot khi mô phỏng thành công)';
      const simRow = doc.createElement('div');
      simRow.className = 'ops-action-row';
      simRow.style.marginTop = '8px';

      const simOkBtn = doc.createElement('button');
      simOkBtn.type = 'button';
      simOkBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      simOkBtn.setAttribute('data-email-action', 'simulate-pilot-success');
      simOkBtn.textContent = 'Mô phỏng gửi thành công';
      simOkBtn.disabled = isPersonaReadOnly;

      const simErrBtn = doc.createElement('button');
      simErrBtn.type = 'button';
      simErrBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      simErrBtn.setAttribute('data-email-action', 'simulate-pilot-error');
      simErrBtn.textContent = 'Mô phỏng gửi lỗi';
      simErrBtn.disabled = isPersonaReadOnly;

      simRow.append(simOkBtn, simErrBtn);
      pilotSimBar.append(simTitle, simRow);

      async function runPilotSimulation(outcome) {
        if (isPersonaReadOnly) return;
        feedbackBox.hidden = true;
        const to = toInput.value.trim().toLowerCase();
        if (outcome === 'success' && (!to || !to.includes('@'))) {
          showFeedback('red', 'Vui lòng nhập email người nhận (To) hợp lệ trước khi mô phỏng gửi thành công.');
          toInput.focus();
          return;
        }
        const supplierCc = parseExtraCc(extraCcInput.value, to);
        const cc = [...MANDATORY_CC, ...supplierCc];
        simOkBtn.disabled = true;
        simErrBtn.disabled = true;
        try {
          if (typeof ctx.client.simulatePilotEmailSend !== 'function') {
            throw new Error('OpsClient chưa hỗ trợ simulatePilotEmailSend.');
          }
          const res = await ctx.client.simulatePilotEmailSend({
            orderCode,
            itemId,
            supplierCode,
            to,
            supplierCc,
            cc,
            subject: applyUrgentToSubject(subjInput.value, isUrgentItem(itemId)),
            urgent: isUrgentItem(itemId),
            bodyText: bodyEditor.value.trim(),
            outcome
          });
          if (destroyed) return;
          if (outcome === 'success') {
            if (res?.savedHistory) {
              cachedLastRecipient = {
                to: res.to || to,
                supplierCc: Array.isArray(res.supplierCc) ? res.supplierCc : supplierCc,
                mode: 'pilot_simulation'
              };
            }
            const simLabel = STATUS_LABELS.pilot_simulated_sent;
            updateItemStatusLocal(itemId, 'pilot_simulated_sent');
            sub.textContent = `${orderCode} \u00b7 ${simLabel}`;
            sub.setAttribute('data-email-status-label', simLabel);
            feedbackBox.setAttribute('data-email-sent-banner', 'pilot_simulated');
            const activeSwitchBtn = wrap.querySelector(`[data-switch-item-id="${itemId}"]`);
            if (activeSwitchBtn) {
              activeSwitchBtn.textContent = activeSwitchBtn.textContent.replace(/·\s*[^·]+$/, `\u00b7 ${simLabel}`);
            }
            showFeedback(
              'blue',
              res?.message || 'Đã mô phỏng gửi (Pilot) thành công — 0 Gmail thật. Đã lưu lịch sử cho nút "Dùng email lần trước".',
              { showOpenDetail: true }
            );
            if (typeof ctx.onToast === 'function') ctx.onToast('Đã mô phỏng gửi (Pilot).', 'success');
          } else {
            showFeedback('amber', res?.message || 'Mô phỏng gửi lỗi (Pilot). Không lưu lịch sử người nhận.');
            if (typeof ctx.onToast === 'function') ctx.onToast('Mô phỏng gửi lỗi (không lưu lịch sử).', 'warn');
          }
        } catch (err) {
          if (!destroyed) showFeedback('red', err?.message || 'Không thể chạy mô phỏng Pilot.');
        } finally {
          if (!destroyed) {
            simOkBtn.disabled = isPersonaReadOnly;
            simErrBtn.disabled = isPersonaReadOnly;
          }
        }
      }

      simOkBtn.addEventListener('click', () => runPilotSimulation('success'));
      simErrBtn.addEventListener('click', () => runPilotSimulation('error'));

      const footnote = doc.createElement('p');
      footnote.className = 'ops-help';
      footnote.setAttribute('data-email-footnote', 'true');
      footnote.style.marginTop = '8px';
      footnote.textContent = isPersonaReadOnly
        ? 'Đang ở chế độ xem thử vai trò (chỉ đọc) — không thể gửi hoặc mô phỏng gửi email.'
        : (isPilotEnv
          ? 'Đang ở chế độ mô phỏng Pilot — thao tác gửi chỉ ghi nhận trạng thái kiểm thử trên Pilot, không gửi Gmail thật.'
          : (gmailSendMode === 'preview_only'
            ? 'Đang ở chế độ Xem trước (Preview Only) — bấm Gửi email chỉ lưu bản nháp kiểm thử, chưa gửi Gmail thật.'
            : 'Bấm Gửi email là gửi ngay cho nhà cung cấp.'));

      function showFeedback(kind, msg, { showOpenDetail = false } = {}) {
        feedbackBox.hidden = false;
        feedbackBox.className = `ops-alert ops-alert-${kind}`;
        feedbackBox.innerHTML = '';
        const textSpan = doc.createElement('div');
        textSpan.textContent = msg;
        feedbackBox.appendChild(textSpan);
        if (showOpenDetail && orderCode) {
          const openRow = doc.createElement('div');
          openRow.style.marginTop = '8px';
          openRow.style.display = 'flex';
          openRow.style.flexWrap = 'wrap';
          openRow.style.gap = '8px';
          const detailBtn = doc.createElement('button');
          detailBtn.type = 'button';
          detailBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
          detailBtn.setAttribute('data-action', 'open-order-detail-after-send');
          detailBtn.textContent = `Mở Chi tiết đơn ${orderCode}`;
          detailBtn.addEventListener('click', () => ctx.onOpenOrderDetail(orderCode));
          openRow.appendChild(detailBtn);
          feedbackBox.appendChild(openRow);
        }
      }

      sendBtn.addEventListener('click', async () => {
        if (isPersonaReadOnly) return;
        feedbackBox.hidden = true;
        const to = toInput.value.trim().toLowerCase();
        const subject = applyUrgentToSubject(subjInput.value, isUrgentItem(itemId));
        const bodyText = bodyEditor.value.trim();
        if (!to || !to.includes('@')) {
          showFeedback('red', 'Vui lòng nhập email người nhận hợp lệ trước khi gửi.');
          toInput.focus();
          return;
        }
        if (!subject) {
          showFeedback('red', 'Tiêu đề email không được để trống.');
          subjInput.focus();
          return;
        }
        if (!bodyText) {
          showFeedback('red', 'Nội dung email không được để trống.');
          bodyEditor.focus();
          return;
        }

        const supplierCc = parseExtraCc(extraCcInput.value, to);
        const cc = [...MANDATORY_CC, ...supplierCc];
        const senderCompanyEmail = senderSelect.value || '';

        sendBtn.disabled = true;
        backBtn.disabled = true;
        sendBtn.textContent = 'Đang gửi...';
        try {
          const res = await ctx.client.sendItemEmail({
            orderCode,
            itemId,
            to,
            cc,
            supplierCc,
            subject,
            urgent: isUrgentItem(itemId),
            bodyText,
            senderCompanyEmail
          });
          if (destroyed) return;
          const sendStatus = String(res?.sendStatus || res?.status || '').toLowerCase();
          const deliveryMode = String(res?.deliveryMode || '').toUpperCase();
          const isPilotSimulated = deliveryMode === 'PILOT_SIMULATED'
            || res?.simulated === true
            || sendStatus === 'pilot_simulated_sent';
          if (isPilotSimulated) {
            const simLabel = STATUS_LABELS.pilot_simulated_sent;
            updateItemStatusLocal(itemId, 'pilot_simulated_sent');
            sub.textContent = `${orderCode} \u00b7 ${simLabel}`;
            sub.setAttribute('data-email-status-label', simLabel);
            feedbackBox.setAttribute('data-email-sent-banner', 'pilot_simulated');
            showFeedback(
              'blue',
              res?.message || `Đã ghi nhận gửi email mô phỏng trên Pilot cho ${to} (chưa gửi Gmail thật).`,
              { showOpenDetail: true }
            );
            const activeSwitchBtn = wrap.querySelector(`[data-switch-item-id="${itemId}"]`);
            if (activeSwitchBtn) {
              activeSwitchBtn.textContent = activeSwitchBtn.textContent.replace(/·\s*[^·]+$/, `\u00b7 ${simLabel}`);
            }
            if (typeof ctx.onToast === 'function') ctx.onToast(`Đã mô phỏng gửi (Pilot) cho ${to}.`, 'success');
            return;
          }
          if (sendStatus === 'preview_blocked' || res?.previewOnly === true) {
            showFeedback(
              'amber',
              res?.message || 'Hệ thống đang ở chế độ Xem trước (chưa bật gửi Gmail thật). Bản nháp email đã được lưu vào hàng đợi kiểm thử.',
              { showOpenDetail: true }
            );
            ctx.onToast('Chưa bật gửi email thật (Chế độ Xem trước / Pilot).', 'warn');
            return;
          }
          updateItemStatusLocal(itemId, 'waiting_supplier');
          ctx.onToast(`Đã gửi email cho ${to}.`, 'success');
          if (orderItems.length >= 2) {
            sub.textContent = `${orderCode} \u00b7 ${STATUS_LABELS.waiting_supplier}`;
            showFeedback(
              'blue',
              `Đã gửi email cho ${to}. Bạn có thể chọn NCC tiếp theo ở thanh trên hoặc mở Chi tiết đơn.`,
              { showOpenDetail: true }
            );
            const activeSwitchBtn = wrap.querySelector(`[data-switch-item-id="${itemId}"]`);
            if (activeSwitchBtn) {
              activeSwitchBtn.textContent = activeSwitchBtn.textContent.replace(/·\s*[^·]+$/, `\u00b7 ${STATUS_LABELS.waiting_supplier}`);
            }
            return;
          }
          ctx.onOpenOrderDetail(orderCode);
        } catch (err) {
          if (destroyed) return;
          const code = String(err?.code || '');
          if (code === 'MAILBOX_NOT_AUTHORIZED') {
            showFeedback(
              'amber',
              'Tài khoản của bạn chưa được cấp quyền gửi từ hộp thư @timestravel.vn. Vui lòng chuyển Sales có quyền gửi xử lý.'
            );
          } else if (code === 'PILOT_ALLOWLIST_BLOCKED') {
            showFeedback(
              'amber',
              'Địa chỉ người nhận chưa nằm trong danh sách cho phép thử nghiệm (Pilot Allowlist).'
            );
          } else if (code === 'ORDER_LOCKED') {
            showFeedback('red', 'Đơn hàng đã bị Kế toán khóa sổ, không thể gửi lại email.');
          } else if (code === 'PERSONA_PREVIEW_READ_ONLY') {
            showFeedback('amber', 'Chế độ xem thử vai trò (chỉ đọc) không được phép gửi email.');
          } else {
            showFeedback('red', err?.message || 'Gửi email thất bại. Mã đơn và trạng thái các dịch vụ khác không bị ảnh hưởng.');
          }
        } finally {
          if (!destroyed) {
            sendBtn.disabled = isPersonaReadOnly;
            backBtn.disabled = false;
            sendBtn.textContent = 'Gửi email';
          }
        }
      });

      const switcherBar = buildSupplierSwitcherBar(itemId);
      card.append(alertsWrap, feedbackBox, threadBox, metaGroup, bodyField, divider, actionRow, pilotSimBar, footnote);
      if (switcherBar) wrap.append(head, switcherBar, card);
      else wrap.append(head, card);

      // v6.8.20 (#10): inline customer-payment QR directly BELOW the supplier email preview (Quick Order only).
      // NEVER attached to the supplier email body/files; no jump button at the top of the screen.
      if (showQuickOrderQr) {
        const qrHost = doc.createElement('div');
        qrHost.setAttribute('data-quick-order-qr-host', 'true');
        wrap.appendChild(qrHost);
        try {
          const detailOrder = detailRes?.order || (detailRes && detailRes.orderCode ? detailRes : null) || params.order || {};
          const qrOrderCode = String(detailOrder.orderCode || orderCode || '').trim().toUpperCase();
          const totalReceivable = Math.max(0, Math.round(Number(detailOrder.totalReceivable ?? params.totalReceivable ?? 0) || 0));
          const actualReceived = Math.max(0, Math.round(Number(detailOrder.actualReceived ?? params.actualReceived ?? 0) || 0));
          const bankAccounts = ctx?.bootstrap?.config?.financeLiveConfig?.bankAccounts
            || ctx?.bootstrap?.financeLiveConfig?.bankAccounts
            || [];
          mountInlineOrderPaymentQr({
            container: qrHost,
            order: {
              orderCode: qrOrderCode,
              totalReceivable,
              actualReceived,
              remainingReceivable: Math.max(0, Math.round(Number(detailOrder.remainingReceivable ?? params.remainingReceivable ?? (totalReceivable - actualReceived)) || 0)),
              pendingAttach: params.pendingAttach === true || detailOrder.pendingAttach === true
            },
            dataEnv,
            bankAccounts: Array.isArray(bankAccounts) ? bankAccounts : [],
            allowOverRemaining: true,
            pendingAttach: params.pendingAttach === true || detailOrder.pendingAttach === true || !qrOrderCode || /^PENDING/i.test(qrOrderCode),
            opsClient: ctx.client,
            payerType: String(detailOrder.customerType || '').trim().toUpperCase() === 'CTV' ? 'CTV' : 'CUSTOMER',
            touchpoint: 'quick_order_email_preview',
            doc,
            onToast: typeof ctx.onToast === 'function' ? ctx.onToast : null
          });
        } catch (qrErr) {
          qrHost.textContent = 'Không thể hiển thị khối QR thu tiền khách. Vẫn có thể gửi email nhà cung cấp bình thường.';
        }
      }
    } catch (err) {
      if (destroyed) return;
      wrap.innerHTML = '';
      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.textContent = `Không thể tải bản xem trước email: ${err?.message || 'Lỗi kết nối'}`;
      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ops-btn ops-btn-outline';
      backBtn.textContent = 'Quay lại';
      backBtn.addEventListener('click', goBack);
      wrap.append(errBox, backBtn);
    }
  }

  loadAndRender();

  return () => {
    destroyed = true;
  };
}
