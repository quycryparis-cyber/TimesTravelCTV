/**
 * Times Travel CTV v6.8.1 — Email Preview & Send View (Img 02)
 * - Displays OrderCode · Status, To, mandatory CC (founder@timestravel.vn, agm.timestravel@gmail.com, dieuhanh.timestravel@gmail.com)
 * - Editable Subject (+ Urgent toggle) & Editable Body ("Co the sua") with live #Note highlight
 * - Two buttons: "Quay lai" (does NOT send) & "Gui email" (sends immediately for THIS single itemId)
 * - Clear banner when gmailSendMode === 'preview_only' or account lacks authorized @timestravel.vn mailbox
 */

const MANDATORY_CC = [
  'founder@timestravel.vn',
  'agm.timestravel@gmail.com',
  'dieuhanh.timestravel@gmail.com'
];

const STATUS_LABELS = {
  draft_unsent: 'Chưa gửi',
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
  for (const part of String(raw || '').split(/[;,\s]+/)) {
    const clean = part.trim().toLowerCase();
    if (!clean || !clean.includes('@')) continue;
    if (toNorm && clean === toNorm) continue;
    if (MANDATORY_CC.includes(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function renderOpsEmailPreviewView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || hostEl.ownerDocument || document;
  hostEl.innerHTML = '';

  const orderCode = String(params.orderCode || '').trim();
  const itemId = String(params.itemId || '').trim();
  const isThreadMode = params.mode === 'thread';
  let urgent = params.urgent === true;
  let customNote = String(params.customNote || '');
  let destroyed = false;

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

  async function loadAndRender() {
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
      const [previewRes, threadRes] = await Promise.all([
        ctx.client.previewBookingEmail({ orderCode, itemId, urgent, customNote }),
        isThreadMode ? ctx.client.getEmailThread(orderCode, itemId).catch(() => null) : Promise.resolve(null)
      ]);
      if (destroyed) return;

      const preview = previewRes?.preview || previewRes || {};
      const itemStatus = preview.itemStatus || params.itemStatus || 'draft_unsent';
      const statusText = STATUS_LABELS[itemStatus] || 'Chưa gửi';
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
      const serverCc = Array.isArray(preview.cc) ? preview.cc : MANDATORY_CC;
      const initialSupplierCc = Array.isArray(preview.supplierCc)
        ? preview.supplierCc
        : serverCc.filter((e) => !MANDATORY_CC.includes(String(e).toLowerCase()));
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
      sub.textContent = `${orderCode} · ${statusText}`;
      head.append(eyebrow, title, sub);

      const card = doc.createElement('div');
      card.className = 'ops-card';

      // Mode & authorization notices
      const alertsWrap = doc.createElement('div');
      if (gmailSendMode === 'preview_only') {
        const a = doc.createElement('div');
        a.className = 'ops-alert ops-alert-amber';
        a.innerHTML = '<strong>Chế độ Xem trước Email (Preview Only):</strong> Hệ thống chưa bật gửi email thật ra nhà cung cấp. Bấm <strong>Gửi email</strong> sẽ lưu bản nháp kiểm thử an toàn và không gửi thư thật.';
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

      // Nguoi nhan + Nut "Dung email lan truoc" (Phuong an A — theo dung Sales + Ma NCC, giu CC cong ty)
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
      toHead.appendChild(useLastBtn);

      const toInput = doc.createElement('input');
      toInput.type = 'email';
      toInput.className = 'ops-input';
      toInput.setAttribute('data-email-field', 'to');
      toInput.placeholder = preview.supplierEmailVerified === false
        ? 'Cơ sở chưa có email xác minh — nhập tay email nhận booking'
        : 'Nhập email nhận booking của nhà cung cấp';
      toInput.value = String(preview.to || '');

      const toHelp = doc.createElement('p');
      toHelp.className = 'ops-help';
      if (isThreadMode && messages.length > 0) {
        toHelp.textContent = 'Đang trả lời trong luồng cũ: hệ thống giữ nguyên người nhận của luồng thư trước đó.';
      } else if (preview.supplierEmailVerified === true && preview.to) {
        toHelp.textContent = 'Email mặc định đã xác minh theo Mã NCC từ danh mục công ty.';
      } else {
        toHelp.textContent = 'Chưa có email xác minh theo Mã NCC — để trống cho Sales nhập tay hoặc bấm "Dùng email lần trước".';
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

      // CC (mandatory locked chips + optional extra CC)
      const ccField = doc.createElement('div');
      ccField.className = 'ops-field';
      const ccLabel = doc.createElement('div');
      ccLabel.className = 'ops-meta-label';
      ccLabel.textContent = 'CC (cố định giữ Founder & Điều hành)';
      const ccList = doc.createElement('div');
      ccList.className = 'ops-cc-list';
      for (const addr of MANDATORY_CC) {
        const chip = doc.createElement('span');
        chip.className = 'ops-cc-chip is-locked';
        chip.textContent = addr;
        ccList.appendChild(chip);
      }
      const extraCcInput = doc.createElement('input');
      extraCcInput.type = 'text';
      extraCcInput.className = 'ops-input';
      extraCcInput.setAttribute('data-email-field', 'supplierCc');
      extraCcInput.style.marginTop = '6px';
      extraCcInput.placeholder = 'CC phía nhà cung cấp (nhiều email cách nhau bằng dấu ;)';
      extraCcInput.value = initialSupplierCc.join('; ');
      ccField.append(ccLabel, ccList, extraCcInput);

      useLastBtn.addEventListener('click', async () => {
        if (!supplierCode) return;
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
          showFeedback(
            'blue',
            `Đã điền email lần trước của bạn (${rec.to}${rec.supplierCc?.length ? ` · CC NCC: ${rec.supplierCc.join('; ')}` : ''}). CC nội bộ công ty vẫn được giữ nguyên và bạn có thể sửa lại trước khi gửi.`
          );
          if (typeof ctx.onToast === 'function') ctx.onToast('Đã áp dụng email lần trước cho đơn này.', 'success');
        } catch (err) {
          if (!destroyed) showFeedback('red', err?.message || 'Không thể tải lịch sử email lần trước.');
        } finally {
          if (!destroyed) useLastBtn.disabled = false;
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
      const urgentWrap = doc.createElement('label');
      urgentWrap.style.display = 'inline-flex';
      urgentWrap.style.alignItems = 'center';
      urgentWrap.style.gap = '6px';
      urgentWrap.style.fontSize = '12px';
      urgentWrap.style.fontWeight = '700';
      urgentWrap.style.color = '#9F1239';
      const urgentChk = doc.createElement('input');
      urgentChk.type = 'checkbox';
      urgentChk.checked = urgent || /^\[?(GẤP|URGENT)\]?/i.test(String(preview.subject || ''));
      urgentWrap.append(urgentChk, doc.createTextNode('Gắn nhãn GẤP'));
      subjHead.append(subjLabel, urgentWrap);

      const subjInput = doc.createElement('input');
      subjInput.type = 'text';
      subjInput.className = 'ops-input ops-subject-input';
      subjInput.value = String(preview.subject || '');

      urgentChk.addEventListener('change', () => {
        urgent = urgentChk.checked;
        const cur = subjInput.value.replace(/^\[?(?:GẤP|URGENT)\]?\s*\|?\s*/i, '').trim();
        subjInput.value = urgent ? `[GẤP] ${cur}` : cur;
      });
      subjField.append(subjHead, subjInput);

      metaGroup.append(toField, senderField, ccField, subjField);

      // Noi dung email ("Co the sua")
      const bodyField = doc.createElement('div');
      bodyField.className = 'ops-field';
      const bodyHead = doc.createElement('div');
      bodyHead.className = 'ops-email-body-head';
      const bodyLabel = doc.createElement('label');
      bodyLabel.className = 'ops-label';
      bodyLabel.textContent = 'Nội dung email';
      const editableTag = doc.createElement('span');
      editableTag.className = 'ops-editable-tag';
      editableTag.textContent = 'Có thể sửa';
      bodyHead.append(bodyLabel, editableTag);

      const bodyEditor = doc.createElement('textarea');
      bodyEditor.className = 'ops-email-editor';
      bodyEditor.value = String(preview.bodyText || '');

      const noteHighlight = doc.createElement('div');
      noteHighlight.className = 'ops-email-note-preview';
      function syncNoteHighlight() {
        const noteText = extractNoteBlock(bodyEditor.value);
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
      bodyEditor.addEventListener('input', syncNoteHighlight);
      syncNoteHighlight();
      bodyField.append(bodyHead, bodyEditor, noteHighlight);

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
      sendBtn.textContent = 'Gửi email';

      actionRow.append(backBtn, sendBtn);

      // Pilot Simulation Bar (Issue #1: Mô phỏng gửi thành công / Mô phỏng gửi lỗi — 0 gửi Gmail thật)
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

      const simErrBtn = doc.createElement('button');
      simErrBtn.type = 'button';
      simErrBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      simErrBtn.setAttribute('data-email-action', 'simulate-pilot-error');
      simErrBtn.textContent = 'Mô phỏng gửi lỗi';

      simRow.append(simOkBtn, simErrBtn);
      pilotSimBar.append(simTitle, simRow);

      async function runPilotSimulation(outcome) {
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
            subject: subjInput.value.trim(),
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
            showFeedback('blue', res?.message || 'Mô phỏng gửi thành công (Pilot). Đã lưu lịch sử cho nút "Dùng email lần trước".');
            if (typeof ctx.onToast === 'function') ctx.onToast('Mô phỏng gửi thành công (Pilot).', 'success');
          } else {
            showFeedback('amber', res?.message || 'Mô phỏng gửi lỗi (Pilot). Không lưu lịch sử người nhận.');
            if (typeof ctx.onToast === 'function') ctx.onToast('Mô phỏng gửi lỗi (không lưu lịch sử).', 'warn');
          }
        } catch (err) {
          if (!destroyed) showFeedback('red', err?.message || 'Không thể chạy mô phỏng Pilot.');
        } finally {
          if (!destroyed) {
            simOkBtn.disabled = false;
            simErrBtn.disabled = false;
          }
        }
      }

      simOkBtn.addEventListener('click', () => runPilotSimulation('success'));
      simErrBtn.addEventListener('click', () => runPilotSimulation('error'));

      const footnote = doc.createElement('p');
      footnote.className = 'ops-help';
      footnote.style.marginTop = '8px';
      footnote.textContent = 'Bấm Gửi email là gửi ngay cho nhà cung cấp.';

      function showFeedback(kind, msg) {
        feedbackBox.hidden = false;
        feedbackBox.className = `ops-alert ops-alert-${kind}`;
        feedbackBox.textContent = msg;
      }

      sendBtn.addEventListener('click', async () => {
        feedbackBox.hidden = true;
        const to = toInput.value.trim().toLowerCase();
        const subject = subjInput.value.trim();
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

        const cc = [...MANDATORY_CC, ...parseExtraCc(extraCcInput.value, to)];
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
            subject,
            bodyText,
            senderCompanyEmail
          });
          if (destroyed) return;
          const sendStatus = String(res?.sendStatus || res?.status || '').toLowerCase();
          if (sendStatus === 'preview_blocked' || res?.previewOnly === true) {
            showFeedback(
              'amber',
              res?.message || 'Hệ thống đang ở chế độ Xem trước (chưa bật gửi Gmail thật). Bản nháp email đã được lưu vào hàng đợi kiểm thử.'
            );
            ctx.onToast('Chưa bật gửi email thật (Chế độ Xem trước / Pilot).', 'warn');
            return;
          }
          ctx.onToast(`Đã gửi email cho ${to}.`, 'success');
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
          } else {
            showFeedback('red', err?.message || 'Gửi email thất bại. Mã đơn và trạng thái các dịch vụ khác không bị ảnh hưởng.');
          }
        } finally {
          if (!destroyed) {
            sendBtn.disabled = false;
            backBtn.disabled = false;
            sendBtn.textContent = 'Gửi email';
          }
        }
      });

      card.append(alertsWrap, feedbackBox, threadBox, metaGroup, bodyField, divider, actionRow, pilotSimBar, footnote);
      wrap.append(head, card);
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
