/**
 * Times Travel CTV v6.8.9 — Shared Customer Quote Link Client & Share Sheet (src/utils/QuoteShareClient.js)
 * Implements Issue #17 & #16:
 * - Share Sheet UI: Xem trước -> Tạo link (double-click locked with stable clientRequestId) -> Sao chép link | Chia sẻ | Tải PDF
 * - Tracks frozen published snapshot vs live draft -> shows "Có thay đổi chưa gửi" & "Cập nhật báo giá"
 * - Supports explicit "Gia hạn +7 ngày" & "Tắt link sớm" (opening link NEVER auto-extends)
 * - Strictly 0 CTV/NET/profit leakage, 0 Emoji, 0 CDN
 */

export const OFFLINE_COPY_NOTICE = 'Đã sao chép nội dung sạch (chưa có mã BG do mất mạng — có mạng bấm lại để cấp mã)';
export const BG_CODE_TRACEABILITY_NOTE = 'Mã báo giá này gắn trực tiếp khi tạo đơn để đối chiếu 1-1';

async function createServerTingeeQrViaFetch({ amount, refCode, maxPayableAmount, replaceIntentId, touchpoint }, { getToken, transport, baseUrl }) {
  let token = '';
  try { token = String((await getToken()) || '').trim(); } catch (_) {}
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const isOrderCode = /^(?:TIMESBK|TIMESDVL|TIMESTD)/i.test(String(refCode || ''));
  const res = await transport(`${String(baseUrl || '').replace(/\/$/, '')}/api/tingee-payment`, {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    body: JSON.stringify({
      action: 'create_dynamic_qr',
      ...(isOrderCode ? { orderCode: refCode } : { quoteCode: refCode }),
      amount,
      maxPayableAmount,
      ...(replaceIntentId ? { replaceIntentId } : {}),
      touchpoint: touchpoint || 'quote_share'
    })
  });
  return res.json().catch(() => null);
}

const CLIENT_QUOTE_ADVISORY_LINE_RE = /^\s*(?:tư\s*vấn\s*(?:và|&)\s*đặt\s*dịch\s*vụ|liên\s*hệ\s*tư\s*vấn|hotline\s*(?:\/|&)?\s*zalo|zalo\s*\/\s*hotline|điện\s*thoại\s*liên\s*hệ|sđt\s*liên\s*hệ|(?:liên\s*hệ\s*)?zalo\s*oa|nhóm\s*zalo(?:\s*\d+)?)\s*(?:[:：\-|]|$)/iu;
const CLIENT_QUOTE_PHONE_INLINE_RE = /(?:\+?\s*84[\s.\-()]*(?:\(0\)[\s.\-]*)?[1-9](?:[\s.\-]*\d){7,9}|(?<![\d.,:/-])0[1-9](?:[\s.\-]*\d){8,9}(?![\dđ₫%])|(?<![\d.,:/-])1[89]00[\s.\-]*\d{4,6}(?![\dđ₫%]))/giu;
const CLIENT_QUOTE_ZALO_LINK_INLINE_RE = /https?:\/\/(?:www\.)?zalo\.me\/\S+/giu;
const CLIENT_QUOTE_LOCAL_TZ_INLINE_RE = /\s*(?:\(\s*giờ\s+địa\s+phương\s*\)|[,;–\-]\s*giờ\s+địa\s+phương\b|\bgiờ\s+địa\s+phương\b)/giu;
const CLIENT_QUOTE_CONTACT_PREFIX_RE = /(?:hotline|zalo\s*oa|nhóm\s*zalo(?:\s*\d+)?|zalo|sđt|đt|tel|phone|liên\s*hệ|tư\s*vấn\s*(?:và|&)\s*đặt\s*dịch\s*vụ)\s*[:：\-|]?\s*$/iu;

export function stripPhonesFromQuoteText(raw) {
  const input = String(raw ?? '').replace(/\r\n/g, '\n');
  if (!input) return '';
  const out = [];
  for (const rawLine of input.split('\n')) {
    if (CLIENT_QUOTE_ADVISORY_LINE_RE.test(rawLine)) continue;
    let line = rawLine
      .replace(CLIENT_QUOTE_ZALO_LINK_INLINE_RE, ' ')
      .replace(CLIENT_QUOTE_LOCAL_TZ_INLINE_RE, '')
      .replace(CLIENT_QUOTE_PHONE_INLINE_RE, ' ');
    const hadZaloOrPhone = line !== rawLine.replace(CLIENT_QUOTE_LOCAL_TZ_INLINE_RE, '');
    if (hadZaloOrPhone) {
      line = line
        .replace(/\b(?:hotline|zalo\s*oa|nhóm\s*zalo(?:\s*\d+)?|zalo|sđt|điện\s*thoại|tel|phone|tư\s*vấn\s*(?:và|&)\s*đặt\s*dịch\s*vụ)\s*[:：\-|]?\s*(?:[·|•/\-]\s*)*/giu, '')
        .replace(/\s*[·|•\-]\s*(?=$)/gu, '')
        .replace(/^\s*[·|•\-:/]+\s*/gu, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      if (!line || CLIENT_QUOTE_CONTACT_PREFIX_RE.test(line)) continue;
    } else if (line !== rawLine) {
      line = line.replace(/\s{2,}/g, ' ').trimEnd();
    }
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function isValidBgQuoteCode(raw) {
  return /^BG\d{6,}$/.test(String(raw || '').trim().toUpperCase());
}

export function injectQuoteCodeIntoText(text, quoteCode) {
  const clean = String(text || '');
  const code = String(quoteCode || '').trim().toUpperCase();
  if (!isValidBgQuoteCode(code)) return clean;
  if (/^Mã báo giá:\s*BG\d{6,}/im.test(clean)) {
    return clean.replace(/^Mã báo giá:\s*BG\d{6,}[^\r\n]*/im, `Mã báo giá: ${code}`);
  }
  const trimmed = clean.trimEnd();
  return trimmed ? `${trimmed}\nMã báo giá: ${code}` : `Mã báo giá: ${code}`;
}

export function createQuoteCodeIdempotencyKey(fingerprint) {
  const str = String(fingerprint || '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (ch + i);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `bg_${hex1}_${hex2}`;
}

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

function hasClientCookieSessionHint() {
  try {
    if (globalThis?.window?.__ttHasEdgeSession === true) return true;
    const role = String(globalThis?.window?.__ttSessionRole || globalThis?.sessionStorage?.getItem('tt_access_mode') || '').trim();
    if (role) return true;
    const loc = globalThis?.window?.location;
    if (loc && /^https?:$/i.test(String(loc.protocol || ''))) return true;
  } catch (_) {}
  return false;
}

async function callQuoteShareApi(payload, { getToken = defaultGetAuthToken, transport = (...a) => globalThis.fetch(...a), baseUrl = '', allowCookieAuth = true } = {}) {
  let token = '';
  try {
    token = String((await getToken()) || '').trim();
  } catch (_) {
    token = '';
  }
  const canUseCookie = Boolean(allowCookieAuth && hasClientCookieSessionHint());
  if (!token && !canUseCookie) {
    throw Object.assign(new Error('Vui lòng đăng nhập để tạo hoặc quản lý link báo giá.'), { status: 401, code: 'AUTH_REQUIRED' });
  }
  const headers = {
    'Content-Type': 'application/json'
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const persona = String(globalThis?.sessionStorage?.getItem('tt_ops_pilot_persona') || '').trim().toLowerCase();
    if (persona) headers['X-TT-Pilot-Persona'] = persona;
  } catch (_) {}
  const res = await transport(`${String(baseUrl || '').replace(/\/$/, '')}/api/quote-share`, {
    method: 'POST',
    headers,
    credentials: 'same-origin',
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

/**
 * Issue or reuse an official server-allocated BG quote code (BG000001..BG999999) via /api/quote-share.
 * Edge Case (#7.1 A): On offline / network / timeout error, returns { ok: false, offline: true, quoteCode: '' }
 * and NEVER fabricates a fake client-side BG code.
 */
export async function issueQuoteCode({
  snapshot = {},
  internalMeta = null,
  idempotencyKey = '',
  existingQuoteCode = '',
  existingShareToken = '',
  draftFingerprint = '',
  ttlDays = 7,
  getToken = defaultGetAuthToken,
  transport = (...a) => globalThis.fetch(...a),
  baseUrl = '',
  timeoutMs = 4500,
  allowCookieAuth = true
} = {}) {
  let token = '';
  try {
    token = String((await getToken()) || '').trim();
  } catch (_) {
    token = '';
  }
  const canUseCookie = Boolean(allowCookieAuth && hasClientCookieSessionHint());
  if (!token && !canUseCookie) {
    return { ok: false, offline: false, unauthenticated: true, quoteCode: '', shareToken: '', quoteVersion: 0, error: 'AUTH_REQUIRED' };
  }
  if (globalThis?.navigator && globalThis.navigator.onLine === false) {
    return { ok: false, offline: true, quoteCode: '', shareToken: '', quoteVersion: 0, error: 'OFFLINE' };
  }

  const headers = {
    'Content-Type': 'application/json'
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const persona = String(globalThis?.sessionStorage?.getItem('tt_ops_pilot_persona') || '').trim().toLowerCase();
    if (persona) headers['X-TT-Pilot-Persona'] = persona;
  } catch (_) {}

  const controller = typeof globalThis.AbortController === 'function' ? new globalThis.AbortController() : null;
  let timer = null;
  if (controller && timeoutMs > 0 && typeof globalThis.setTimeout === 'function') {
    timer = globalThis.setTimeout(() => {
      try { controller.abort(); } catch (_) {}
    }, timeoutMs);
  }

  try {
    const res = await transport(`${String(baseUrl || '').replace(/\/$/, '')}/api/quote-share`, {
      method: 'POST',
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
      body: JSON.stringify({
        action: 'issue_code',
        idempotencyKey: String(idempotencyKey || ''),
        existingQuoteCode: String(existingQuoteCode || ''),
        existingShareToken: String(existingShareToken || ''),
        draftFingerprint: String(draftFingerprint || ''),
        ttlDays,
        snapshot,
        ...(internalMeta && typeof internalMeta === 'object' ? { internalMeta } : {})
      })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok || !isValidBgQuoteCode(data.quoteCode)) {
      const isServerOrNet = !res || Number(res.status) === 0 || Number(res.status) >= 500;
      return {
        ok: false,
        offline: isServerOrNet,
        quoteCode: '',
        shareToken: '',
        quoteVersion: 0,
        status: Number(res?.status || 0),
        error: data?.error || `HTTP_${res?.status || 0}`,
        message: data?.message || ''
      };
    }
    return {
      ok: true,
      offline: false,
      quoteCode: String(data.quoteCode).trim().toUpperCase(),
      shareToken: String(data.shareToken || ''),
      quoteVersion: Math.max(1, Math.floor(Number(data.quoteVersion || data.version || 1))),
      idempotentReplay: Boolean(data.idempotentReplay),
      data
    };
  } catch (err) {
    return {
      ok: false,
      offline: true,
      quoteCode: '',
      shareToken: '',
      quoteVersion: 0,
      error: err?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR'
    };
  } finally {
    if (timer !== null && typeof globalThis.clearTimeout === 'function') {
      globalThis.clearTimeout(timer);
    }
  }
}

/**
 * Safari iOS gesture-safe clipboard copy that asynchronously awaits BG code issuance
 * without blocking or fabricating fake BG codes when offline.
 */
export async function copyQuoteWithBgCode({
  getCleanText,
  ensureCode,
  onCopy = null
} = {}) {
  const safeClean = () => String(typeof getCleanText === 'function' ? getCleanText() : '');
  const runEnsure = async () => {
    try {
      return typeof ensureCode === 'function'
        ? await ensureCode()
        : { ok: false, offline: false, quoteCode: '' };
    } catch (_) {
      return { ok: false, offline: true, quoteCode: '' };
    }
  };

  if (typeof onCopy === 'function') {
    const codeRes = await runEnsure();
    const cleanText = safeClean();
    const finalText = codeRes?.ok && isValidBgQuoteCode(codeRes.quoteCode)
      ? injectQuoteCodeIntoText(cleanText, codeRes.quoteCode)
      : cleanText;
    await onCopy(finalText);
    return { copied: true, finalText, codeRes };
  }

  // Safari iOS preserves user activation when ClipboardItem wraps a Promise<Blob> created synchronously inside click
  const canClipboardItem = Boolean(
    globalThis.navigator?.clipboard
    && typeof globalThis.navigator.clipboard.write === 'function'
    && typeof globalThis.ClipboardItem === 'function'
    && typeof globalThis.Blob === 'function'
  );
  if (canClipboardItem) {
    const codePromise = runEnsure();
    let resolvedFinalText = safeClean();
    const blobPromise = codePromise.then((codeRes) => {
      const cleanText = safeClean();
      resolvedFinalText = codeRes?.ok && isValidBgQuoteCode(codeRes.quoteCode)
        ? injectQuoteCodeIntoText(cleanText, codeRes.quoteCode)
        : cleanText;
      return new globalThis.Blob([resolvedFinalText], { type: 'text/plain' });
    });
    try {
      await globalThis.navigator.clipboard.write([new globalThis.ClipboardItem({ 'text/plain': blobPromise })]);
      const codeRes = await codePromise;
      return { copied: true, finalText: resolvedFinalText, codeRes };
    } catch (_) {
      const codeRes = await codePromise;
      try {
        if (globalThis.navigator?.clipboard?.writeText) {
          await globalThis.navigator.clipboard.writeText(resolvedFinalText);
          return { copied: true, finalText: resolvedFinalText, codeRes };
        }
      } catch (_err2) {}
      return { copied: false, finalText: resolvedFinalText, codeRes };
    }
  }

  const codeRes = await runEnsure();
  const cleanText = safeClean();
  const finalText = codeRes?.ok && isValidBgQuoteCode(codeRes.quoteCode)
    ? injectQuoteCodeIntoText(cleanText, codeRes.quoteCode)
    : cleanText;
  let copied = false;
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(finalText);
      copied = true;
    }
  } catch (_) {}
  return { copied, finalText, codeRes };
}

export function createQuoteDraftFingerprint(snapshot = {}) {
  return JSON.stringify({
    quoteType: snapshot.quoteType || 'combo',
    hotelName: snapshot.hotelName || '',
    programTitle: snapshot.programTitle || snapshot.programDisplayTitle || '',
    marketLabel: snapshot.rawMarketLabel || snapshot.marketLabel || '',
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

export function hasValidQuotePriceForShare(snapshot = {}) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  if (snapshot.canFinalizeClientQuote === false) return false;
  const grand = Number(snapshot.grandTotal);
  if (Number.isFinite(grand) && grand > 0) return true;
  if (String(snapshot.displayGrandTotal || '').trim() && /\d/.test(String(snapshot.displayGrandTotal))) return true;
  if (Array.isArray(snapshot.perPersonLines) && snapshot.perPersonLines.some((r) => Number(r?.count || 0) > 0 && (Number(r?.unitPrice || 0) > 0 || /\d/.test(String(r?.displayUnitPrice || ''))))) {
    return true;
  }
  if (Array.isArray(snapshot.pricingLines) && snapshot.pricingLines.some((ln) => /\d/.test(String(ln || '')))) {
    return true;
  }
  const qt = String(snapshot.quoteText || '').trim();
  if (qt && /(?:tổng|giá\s*(?:phòng|combo)|phương\s*án)[^:\n]*:\s*[\d.,]+\s*đ/i.test(qt)) {
    return true;
  }
  return false;
}

async function copyTextWithIosFallback(doc, text) {
  const val = String(text || '');
  if (!val) return false;
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(val);
      return true;
    }
  } catch (_) {}
  try {
    if (doc && typeof doc.createElement === 'function' && doc.body) {
      const ta = doc.createElement('textarea');
      ta.value = val;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      doc.body.appendChild(ta);
      ta.focus?.();
      ta.select?.();
      ta.setSelectionRange?.(0, val.length);
      const ok = typeof doc.execCommand === 'function' ? Boolean(doc.execCommand('copy')) : false;
      ta.parentNode?.removeChild(ta);
      return ok;
    }
  } catch (_) {}
  return false;
}

/**
 * Open the unified Share Quote Sheet modal (Xem trước -> Tạo link -> Sao chép link | Chia sẻ | Tải PDF).
 * Prevents double-click duplicate links via in-flight lock + stable clientRequestId per draft.
 */
export function openQuoteShareSheet({
  doc = globalThis.document,
  getSnapshot,
  getInternalMeta = null,
  onDownloadPdf = null,
  stateRef = null,
  staffRole = '',
  getToken = defaultGetAuthToken,
  transport = (...a) => globalThis.fetch(...a),
  baseUrl = ''
} = {}) {
  if (!doc || typeof getSnapshot !== 'function') return null;

  const existing = doc.getElementById('tt-quote-share-sheet-backdrop');
  if (existing) {
    try { if (typeof existing.close === 'function' && existing.open) existing.close(); } catch (_) {}
    if (existing.parentNode) existing.parentNode.removeChild(existing);
  }

  const safeShowModal = (dlg) => {
    if (!dlg) return;
    if (typeof dlg.showModal === 'function') {
      try {
        if (!dlg.open) dlg.showModal();
        return;
      } catch (_) {}
    }
    try { dlg.setAttribute('open', ''); } catch (_) {}
  };

  const safeCloseModal = (dlg) => {
    if (!dlg) return;
    if (typeof dlg.close === 'function') {
      try { if (dlg.open) dlg.close(); } catch (_) {}
    }
    try { dlg.removeAttribute('open'); } catch (_) {}
  };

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

  const backdrop = doc.createElement('dialog');
  backdrop.id = 'tt-quote-share-sheet-backdrop';
  backdrop.className = 'tt-quote-share-dialog';
  backdrop.setAttribute('data-quote-share-sheet', '1');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Gửi link báo giá cho khách');
  backdrop.style.cssText = 'position:fixed;inset:0;z-index:1000010;width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;margin:0;border:0;background:rgba(15,23,42,0.58);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;';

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

  const bgCodeBox = doc.createElement('div');
  bgCodeBox.setAttribute('data-share-bg-code-banner', '1');
  bgCodeBox.style.cssText = 'margin-bottom:10px;padding:8px 12px;border-radius:10px;background:#EEF6F2;border:1px solid #C5DDD3;color:#163A32;font-size:12.5px;display:flex;flex-direction:column;gap:2px;';
  bgCodeBox.hidden = true;

  const salesQrHost = doc.createElement('div');
  salesQrHost.setAttribute('data-share-sales-qr-host', '1');
  let salesQrCtrl = null;

  const getEffectiveSnapshot = () => {
    const base = getSnapshot() || {};
    const optInQr = salesQrCtrl?.getPaymentQr?.() || base.paymentQr || null;
    if (optInQr && optInQr.enabled === true && optInQr.qrCode) {
      return { ...base, paymentQr: optInQr };
    }
    const { paymentQr: _omit, ...rest } = base;
    return rest;
  };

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
    try { salesQrCtrl?.destroy?.(); } catch (_) {}
    safeCloseModal(backdrop);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
  }

  backdrop.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    closeSheet();
  });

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
    const latestSnap = getEffectiveSnapshot();
    const latestFp = createQuoteDraftFingerprint(latestSnap);
    const snapProg = String(latestSnap.programDisplayTitle || latestSnap.programTitle || '').trim();
    const snapText = String(latestSnap.quoteText || '');
    const previewHasProg = snapProg && snapText.toLowerCase().includes(snapProg.toLowerCase());
    previewBox.textContent = (snapProg && latestSnap.rawMarketLabel && !previewHasProg && snapText)
      ? `Chương trình: ${snapProg}\n${snapText}`
      : snapText;

    const hasLink = Boolean(shareState.shareToken && shareState.shareUrl);
    const isDisabled = shareState.status === 'disabled';
    const hasUnpublishedChanges = Boolean(hasLink && shareState.publishedFingerprint && latestFp !== shareState.publishedFingerprint);
    const hasValidPrice = hasValidQuotePriceForShare(latestSnap);

    statusBox.innerHTML = '';
    if (!hasLink) {
      if (!hasValidPrice) {
        statusBox.textContent = 'Báo giá chưa đủ dữ liệu giá hợp lệ để tạo link gửi khách. Vui lòng hoàn tất chọn phòng/giá trước khi tạo link.';
        statusBox.style.color = '#B91C1C';
      } else {
        statusBox.textContent = 'Kiểm tra kỹ nội dung gửi khách (đã ẩn hoàn toàn giá CTV / giá vốn / lãi) rồi bấm Tạo link (hiệu lực mặc định 7 ngày).';
        statusBox.style.color = '#4B5563';
      }
    } else if (isDisabled) {
      statusBox.textContent = `Mã nội bộ ${shareState.quoteCode} · Link đã tắt sớm (khách mở sẽ thấy thông báo không còn khả dụng).`;
      statusBox.style.color = '#B91C1C';
    } else {
      const expTxt = formatViDateShort(shareState.expiresAt);
      statusBox.textContent = `Mã nội bộ ${shareState.quoteCode} · Phiên bản v${shareState.version || 1}${expTxt ? ` · Hiệu lực đến ${expTxt}` : ''}${hasUnpublishedChanges ? ' · Có thay đổi chưa gửi' : ''}`;
      statusBox.style.color = hasUnpublishedChanges ? '#B45309' : '#047857';
    }

    bgCodeBox.innerHTML = '';
    if (isValidBgQuoteCode(shareState.quoteCode)) {
      const bgCodeTitle = doc.createElement('strong');
      bgCodeTitle.setAttribute('data-share-bg-code', '1');
      bgCodeTitle.textContent = `Mã báo giá: ${String(shareState.quoteCode).trim().toUpperCase()}`;
      const bgCodeNote = doc.createElement('span');
      bgCodeNote.setAttribute('data-share-bg-note', '1');
      bgCodeNote.style.cssText = 'font-size:12px;color:#355248;font-weight:400;';
      bgCodeNote.textContent = BG_CODE_TRACEABILITY_NOTE;
      bgCodeBox.append(bgCodeTitle, bgCodeNote);
      bgCodeBox.hidden = false;
    } else {
      bgCodeBox.hidden = true;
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
      createBtn.disabled = busy || !hasValidPrice;
      if (!hasValidPrice) {
        createBtn.title = 'Cần đủ dữ liệu giá hợp lệ trước khi tạo link báo giá.';
      }
      createBtn.addEventListener('click', async () => {
        if (busy) return;
        const snap = getEffectiveSnapshot();
        if (!hasValidQuotePriceForShare(snap)) {
          msgLine.style.color = '#B91C1C';
          msgLine.textContent = 'Chưa đủ dữ liệu giá hợp lệ để tạo link báo giá.';
          renderBody();
          return;
        }
        busy = true;
        msgLine.textContent = '';
        renderBody();
        try {
          const internalMeta = typeof getInternalMeta === 'function' ? getInternalMeta() : null;
          const res = await callQuoteShareApi({
            action: 'create_or_publish',
            clientRequestId: shareState.pendingClientRequestId,
            existingQuoteCode: shareState.quoteCode || '',
            existingShareToken: shareState.codeShareToken || '',
            ttlDays: 7,
            snapshot: snap,
            ...(internalMeta && typeof internalMeta === 'object' ? { internalMeta } : {})
          }, { getToken, transport, baseUrl });
          shareState.shareToken = res.shareToken;
          shareState.codeShareToken = res.shareToken;
          shareState.quoteCode = res.quoteCode;
          shareState.shareUrl = res.shareUrl;
          shareState.status = res.status || 'active';
          shareState.version = res.version || 1;
          shareState.quoteVersion = res.quoteVersion || res.version || 1;
          shareState.expiresAt = res.expiresAt || '';
          shareState.publishedFingerprint = createQuoteDraftFingerprint(snap);
          shareState.issuedFingerprint = shareState.publishedFingerprint;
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
        pdfBtn.addEventListener('click', () => {
          const qr = getEffectiveSnapshot().paymentQr || null;
          closeSheet();
          onDownloadPdf(qr);
        });
        actionRow.appendChild(pdfBtn);
      }
    } else {
      const copyBtn = mkBtn('Sao chép link', true, 'copy-link');
      copyBtn.disabled = isDisabled;
      copyBtn.addEventListener('click', async () => {
        const copied = await copyTextWithIosFallback(doc, shareState.shareUrl);
        msgLine.style.color = '#047857';
        msgLine.textContent = copied
          ? 'Đã sao chép link báo giá để gửi Zalo / Messenger.'
          : `Link báo giá (chạm giữ để sao chép): ${shareState.shareUrl}`;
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
          const copied = await copyTextWithIosFallback(doc, shareState.shareUrl);
          msgLine.style.color = '#047857';
          msgLine.textContent = copied
            ? 'Đã sao chép link báo giá để chia sẻ.'
            : `Link báo giá: ${shareState.shareUrl}`;
        } catch (_) {}
      });

      actionRow.append(copyBtn, nativeShareBtn);
      if (typeof onDownloadPdf === 'function') {
        const pdfBtn = mkBtn('Tải PDF', false, 'download-pdf');
        pdfBtn.addEventListener('click', () => {
          const qr = getEffectiveSnapshot().paymentQr || null;
          closeSheet();
          onDownloadPdf(qr);
        });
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
            const snap = getEffectiveSnapshot();
            const internalMeta = typeof getInternalMeta === 'function' ? getInternalMeta() : null;
            const res = await callQuoteShareApi({
              action: 'update_published',
              shareToken: shareState.shareToken,
              snapshot: snap,
              ...(internalMeta && typeof internalMeta === 'object' ? { internalMeta } : {})
            }, { getToken, transport, baseUrl });
            shareState.version = res.version || (shareState.version + 1);
            shareState.quoteVersion = res.quoteVersion || shareState.version;
            shareState.publishedFingerprint = createQuoteDraftFingerprint(snap);
            shareState.issuedFingerprint = shareState.publishedFingerprint;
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

  panel.append(head, statusBox, bgCodeBox, salesQrHost, previewBox, linkRow, actionRow, manageRow, msgLine);
  backdrop.appendChild(panel);
  doc.body.appendChild(backdrop);
  safeShowModal(backdrop);

  // Lazy-mount Sales-only opt-in Tingee QR toggle above quote preview (0 KB for CTV, hidden for CTV)
  import('./OpsVietQr.js')
    .then(({ mountSalesOptInQrControl }) => {
      if (!backdrop.parentNode) return;
      salesQrCtrl = mountSalesOptInQrControl({
        container: salesQrHost,
        doc,
        staffRole,
        touchpoint: 'quote_share',
        getReferenceCode: () => shareState.quoteCode || '',
        getMaxAmount: () => {
          const s = getSnapshot() || {};
          return Math.max(0, Math.round(Number(s.grandTotal) || 0));
        },
        onCreateServerQr: (p) => createServerTingeeQrViaFetch(p, { getToken, transport, baseUrl }),
        onChange: () => renderBody()
      });
    })
    .catch(() => {});

  renderBody();

  return {
    close: closeSheet,
    state: shareState,
    initialFingerprint: curFp
  };
}
