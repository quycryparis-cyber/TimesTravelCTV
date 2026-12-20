/**
 * Times Travel CTV v6.8.9 — Shared Customer Quote Link Client & Share Sheet (src/utils/QuoteShareClient.js)
 * Implements Issue #17 & #16:
 * - Share Sheet UI: Xem trước -> Tạo link (double-click locked with stable clientRequestId) -> Sao chép link | Chia sẻ | Tải PDF
 * - Tracks frozen published snapshot vs live draft -> shows "Có thay đổi chưa gửi" & "Cập nhật báo giá"
 * - Supports explicit "Gia hạn +7 ngày" & "Tắt link sớm" (opening link NEVER auto-extends)
 * - Strictly 0 CTV/NET/profit leakage, 0 Emoji, 0 CDN
 */

function defaultGetAuthToken() {
  try {
    const u = globalThis?.window?.__ttCurrentAuthUser || globalThis?.window?.firebaseAuth?.currentUser || null;
    if (u && typeof u.getIdToken === 'function') return u.getIdToken();
  } catch (_) {}
  try {
    const fn = globalThis?.window?.__ttGetFirebaseIdToken;
    if (typeof fn === 'function') return fn();
  } catch (_) {}
  return Promise.resolve('');
}

async function callQuoteShareApi(payload, { getToken = defaultGetAuthToken, transport = (...a) => globalThis.fetch(...a), baseUrl = '' } = {}) {
  const token = await getToken();
  if (!token) {
    throw Object.assign(new Error('Vui lòng đăng nhập để tạo hoặc quản lý link báo giá.'), { status: 401, code: 'AUTH_REQUIRED' });
  }
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json'
  };
  try {
    const persona = String(globalThis?.sessionStorage?.getItem('tt_ops_pilot_persona') || '').trim().toLowerCase();
    if (persona) headers['X-TT-Pilot-Persona'] = persona;
  } catch (_) {}
  const res = await transport(`${String(baseUrl || '').replace(/\/$/, '')}/api/quote-share`, {
    method: 'POST',
    headers,
    credentials: 'omit',
    cache: 'no-store',
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw Object.assign(new Error(data?.message || data?.error || `HTTP_${res.status}`), {
      status: res.status,
      code: data?.error || `HTTP_${res.status}`,
      payload: data
    });
  }
  return data;
}

export function createQuoteDraftFingerprint(snapshot = {}) {
  return JSON.stringify({
    quoteType: snapshot.quoteType || 'combo',
    hotelName: snapshot.hotelName || '',
    dateRangeLabel: snapshot.dateRangeLabel || '',
    paxSummary: snapshot.paxSummary || '',
    displayGrandTotal: snapshot.displayGrandTotal || '',
    quoteText: snapshot.quoteText || ''
  });
}

function formatViDateShort(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/**
 * Open the unified Share Quote Sheet modal (Xem trước -> Tạo link -> Sao chép link | Chia sẻ | Tải PDF).
 * Prevents double-click duplicate links via in-flight lock + stable clientRequestId per draft.
 */
export function openQuoteShareSheet({
  doc = globalThis.document,
  getSnapshot,
  onDownloadPdf = null,
  stateRef = null,
  getToken = defaultGetAuthToken,
  transport = (...a) => globalThis.fetch(...a),
  baseUrl = ''
} = {}) {
  if (!doc || typeof getSnapshot !== 'function') return null;

  const existing = doc.getElementById('tt-quote-share-sheet-backdrop');
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

  const shareState = stateRef && typeof stateRef === 'object' ? stateRef : {
    shareToken: '',
    quoteCode: '',
    shareUrl: '',
    status: '',
    version: 0,
    expiresAt: '',
    publishedFingerprint: '',
    pendingClientRequestId: ''
  };

  const snapNow = getSnapshot() || {};
  const curFp = createQuoteDraftFingerprint(snapNow);
  if (!shareState.pendingClientRequestId) {
    shareState.pendingClientRequestId = `qs_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  let busy = false;

  const backdrop = doc.createElement('div');
  backdrop.id = 'tt-quote-share-sheet-backdrop';
  backdrop.setAttribute('data-quote-share-sheet', '1');
  backdrop.style.cssText = 'position:fixed;inset:0;z-index:99992;background:rgba(15,23,42,0.58);display:flex;align-items:center;justify-content:center;padding:16px;';

  const panel = doc.createElement('div');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Gửi link báo giá cho khách');
  panel.style.cssText = 'width:100%;max-width:560px;max-height:90dvh;overflow-y:auto;background:#FFFFFF;color:#111827;border-radius:16px;padding:18px 20px;box-shadow:0 24px 60px rgba(15,23,42,0.28);font-family:inherit;';

  const head = doc.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;';
  const title = doc.createElement('h3');
  title.textContent = 'Gửi link báo giá cho khách';
  title.style.cssText = 'margin:0;font-size:17px;font-weight:800;color:#111827;';
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = 'Đóng';
  closeBtn.style.cssText = 'min-height:36px;padding:6px 12px;border-radius:8px;border:1px solid #D1D5DB;background:#FFFFFF;color:#374151;font-weight:600;cursor:pointer;';
  closeBtn.addEventListener('click', closeSheet);
  head.append(title, closeBtn);

  const statusBox = doc.createElement('div');
  statusBox.setAttribute('data-share-status', '1');
  statusBox.style.cssText = 'font-size:13px;margin-bottom:10px;';

  const previewBox = doc.createElement('pre');
  previewBox.setAttribute('data-share-preview', '1');
  previewBox.style.cssText = 'margin:0 0 12px;padding:12px 14px;background:#FAF8F5;border:1px solid #E5E0D8;border-radius:10px;white-space:pre-wrap;word-break:break-word;font-family:inherit;font-size:13px;line-height:1.5;max-height:220px;overflow-y:auto;';
  previewBox.textContent = String(snapNow.quoteText || '');

  const linkRow = doc.createElement('div');
  linkRow.setAttribute('data-share-link-row', '1');
  linkRow.style.cssText = 'margin-bottom:12px;';

  const actionRow = doc.createElement('div');
  actionRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;';

  const manageRow = doc.createElement('div');
  manageRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;padding-top:10px;border-top:1px solid #E5E7EB;';

  const msgLine = doc.createElement('div');
  msgLine.setAttribute('data-share-message', '1');
  msgLine.style.cssText = 'margin-top:10px;font-size:13px;font-weight:600;color:#047857;min-height:18px;';

  function closeSheet() {
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
  }

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeSheet();
  });

  function mkBtn(label, primary = false, extraAttr = '') {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (extraAttr) b.setAttribute('data-share-action', extraAttr);
    b.style.cssText = primary
      ? 'min-height:44px;padding:8px 16px;border-radius:10px;border:1px solid #7A1638;background:#7A1638;color:#FFFFFF;font-weight:700;font-size:13.5px;cursor:pointer;flex:1 1 auto;'
      : 'min-height:44px;padding:8px 14px;border-radius:10px;border:1px solid #D1D5DB;background:#FFFFFF;color:#111827;font-weight:600;font-size:13.5px;cursor:pointer;flex:1 1 auto;';
    return b;
  }

  function renderBody() {
    const latestSnap = getSnapshot() || {};
    const latestFp = createQuoteDraftFingerprint(latestSnap);
    previewBox.textContent = String(latestSnap.quoteText || '');

    const hasLink = Boolean(shareState.shareToken && shareState.shareUrl);
    const isDisabled = shareState.status === 'disabled';
    const hasUnpublishedChanges = Boolean(hasLink && shareState.publishedFingerprint && latestFp !== shareState.publishedFingerprint);

    statusBox.innerHTML = '';
    if (!hasLink) {
      statusBox.textContent = 'Kiểm tra kỹ nội dung gửi khách (đã ẩn hoàn toàn giá CTV / giá vốn / lãi) rồi bấm Tạo link (hiệu lực mặc định 7 ngày trên Pilot).';
      statusBox.style.color = '#4B5563';
    } else if (isDisabled) {
      statusBox.textContent = `Mã nội bộ ${shareState.quoteCode} · Link đã tắt sớm (khách mở sẽ thấy thông báo không còn khả dụng).`;
      statusBox.style.color = '#B91C1C';
    } else {
      const expTxt = formatViDateShort(shareState.expiresAt);
      statusBox.textContent = `Mã nội bộ ${shareState.quoteCode} · Phiên bản v${shareState.version || 1}${expTxt ? ` · Hiệu lực đến ${expTxt}` : ''}${hasUnpublishedChanges ? ' · Có thay đổi chưa gửi' : ''}`;
      statusBox.style.color = hasUnpublishedChanges ? '#B45309' : '#047857';
    }

    linkRow.innerHTML = '';
    if (hasLink) {
      const urlInp = doc.createElement('input');
      urlInp.type = 'text';
      urlInp.readOnly = true;
      urlInp.value = shareState.shareUrl;
      urlInp.setAttribute('data-share-url-input', '1');
      urlInp.style.cssText = 'width:100%;padding:10px 12px;border-radius:10px;border:1px solid #D1D5DB;background:#F9FAFB;font-size:13px;color:#111827;';
      linkRow.appendChild(urlInp);
    }

    actionRow.innerHTML = '';
    manageRow.innerHTML = '';
    manageRow.hidden = !hasLink;

    if (!hasLink) {
      const createBtn = mkBtn(busy ? 'Đang tạo link...' : 'Tạo link báo giá', true, 'create-link');
      createBtn.disabled = busy;
      createBtn.addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        msgLine.textContent = '';
        renderBody();
        try {
          const snap = getSnapshot() || {};
          const res = await callQuoteShareApi({
            action: 'create_or_publish',
            clientRequestId: shareState.pendingClientRequestId,
            ttlDays: 7,
            snapshot: snap
          }, { getToken, transport, baseUrl });
          shareState.shareToken = res.shareToken;
          shareState.quoteCode = res.quoteCode;
          shareState.shareUrl = res.shareUrl;
          shareState.status = res.status || 'active';
          shareState.version = res.version || 1;
          shareState.expiresAt = res.expiresAt || '';
          shareState.publishedFingerprint = createQuoteDraftFingerprint(snap);
          msgLine.style.color = '#047857';
          msgLine.textContent = `Đã tạo link báo giá ${res.quoteCode} thành công.`;
        } catch (err) {
          msgLine.style.color = '#B91C1C';
          msgLine.textContent = err?.message || 'Không thể tạo link báo giá.';
        } finally {
          busy = false;
          renderBody();
        }
      });
      actionRow.appendChild(createBtn);

      if (typeof onDownloadPdf === 'function') {
        const pdfBtn = mkBtn('Tải PDF', false, 'download-pdf');
        pdfBtn.addEventListener('click', () => onDownloadPdf());
        actionRow.appendChild(pdfBtn);
      }
    } else {
      const copyBtn = mkBtn('Sao chép link', true, 'copy-link');
      copyBtn.disabled = isDisabled;
      copyBtn.addEventListener('click', async () => {
        try {
          if (globalThis.navigator?.clipboard?.writeText) {
            await globalThis.navigator.clipboard.writeText(shareState.shareUrl);
          }
          msgLine.style.color = '#047857';
          msgLine.textContent = 'Đã sao chép link báo giá để gửi Zalo / Messenger.';
        } catch (_) {
          msgLine.style.color = '#047857';
          msgLine.textContent = `Link báo giá: ${shareState.shareUrl}`;
        }
      });

      const nativeShareBtn = mkBtn('Chia sẻ', false, 'native-share');
      nativeShareBtn.disabled = isDisabled;
      nativeShareBtn.addEventListener('click', async () => {
        try {
          if (globalThis.navigator && typeof globalThis.navigator.share === 'function') {
            await globalThis.navigator.share({
              title: latestSnap.previewTitle || 'Báo giá du lịch',
              url: shareState.shareUrl
            });
            msgLine.style.color = '#047857';
            msgLine.textContent = 'Đã mở hộp thoại chia sẻ.';
            return;
          }
          if (globalThis.navigator?.clipboard?.writeText) {
            await globalThis.navigator.clipboard.writeText(shareState.shareUrl);
          }
          msgLine.style.color = '#047857';
          msgLine.textContent = 'Đã sao chép link báo giá để chia sẻ.';
        } catch (_) {}
      });

      actionRow.append(copyBtn, nativeShareBtn);
      if (typeof onDownloadPdf === 'function') {
        const pdfBtn = mkBtn('Tải PDF', false, 'download-pdf');
        pdfBtn.addEventListener('click', () => onDownloadPdf());
        actionRow.appendChild(pdfBtn);
      }

      if (hasUnpublishedChanges && !isDisabled) {
        const updBtn = mkBtn(busy ? 'Đang cập nhật...' : 'Cập nhật báo giá', true, 'update-published');
        updBtn.disabled = busy;
        updBtn.addEventListener('click', async () => {
          if (busy) return;
          busy = true;
          renderBody();
          try {
            const snap = getSnapshot() || {};
            const res = await callQuoteShareApi({
              action: 'update_published',
              shareToken: shareState.shareToken,
              snapshot: snap
            }, { getToken, transport, baseUrl });
            shareState.version = res.version || (shareState.version + 1);
            shareState.publishedFingerprint = createQuoteDraftFingerprint(snap);
            msgLine.style.color = '#047857';
            msgLine.textContent = `Đã cập nhật link báo giá lên phiên bản v${shareState.version}.`;
          } catch (err) {
            msgLine.style.color = '#B91C1C';
            msgLine.textContent = err?.message || 'Không thể cập nhật báo giá.';
          } finally {
            busy = false;
            renderBody();
          }
        });
        manageRow.appendChild(updBtn);
      }

      const extendBtn = mkBtn('Gia hạn +7 ngày', false, 'extend-link');
      extendBtn.disabled = busy;
      extendBtn.addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        renderBody();
        try {
          const res = await callQuoteShareApi({
            action: 'extend_or_disable',
            shareToken: shareState.shareToken,
            mode: 'extend',
            days: 7
          }, { getToken, transport, baseUrl });
          shareState.status = res.status || 'active';
          shareState.expiresAt = res.expiresAt || '';
          msgLine.style.color = '#047857';
          msgLine.textContent = `Đã gia hạn link đến ${formatViDateShort(shareState.expiresAt)}.`;
        } catch (err) {
          msgLine.style.color = '#B91C1C';
          msgLine.textContent = err?.message || 'Không thể gia hạn link.';
        } finally {
          busy = false;
          renderBody();
        }
      });

      const disableBtn = mkBtn('Tắt link sớm', false, 'disable-link');
      disableBtn.disabled = busy || isDisabled;
      disableBtn.addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        renderBody();
        try {
          await callQuoteShareApi({
            action: 'extend_or_disable',
            shareToken: shareState.shareToken,
            mode: 'disable'
          }, { getToken, transport, baseUrl });
          shareState.status = 'disabled';
          msgLine.style.color = '#B91C1C';
          msgLine.textContent = 'Đã tắt link báo giá. Khách truy cập sẽ thấy thông báo không còn khả dụng.';
        } catch (err) {
          msgLine.style.color = '#B91C1C';
          msgLine.textContent = err?.message || 'Không thể tắt link.';
        } finally {
          busy = false;
          renderBody();
        }
      });

      manageRow.append(extendBtn, disableBtn);
    }
  }

  panel.append(head, statusBox, previewBox, linkRow, actionRow, manageRow, msgLine);
  backdrop.appendChild(panel);
  doc.body.appendChild(backdrop);
  renderBody();

  return {
    close: closeSheet,
    state: shareState,
    initialFingerprint: curFp
  };
}
