/**
 * Times Travel CTV — Tet Email Header (Chao Xuan Dinh Mui 2027)
 * Pure Edge/ESM zero-dependency module for Cloudflare Pages Functions & Node 20+.
 * Applies ONLY the festive brand header row to the 3 approved email flows:
 *   01. Gui booking NCC (send_item_email / send_pending_attach_email)
 *   02. Phan hoi NCC (reply_supplier_thread)
 *   03. Gui khach / Xac nhan dat phong (buildCustomerConfirmationEmail / send_customer_email)
 *
 * Guarantees:
 *   - Exact client HTML markup from Header-Tet-Times-Travel.html
 *   - Embedded lossless 400x210 PNG inline CID (cid:timestravel-tet-mai-2027, 20257 bytes)
 *   - Zero external remote IT assets; solid red (#85172B) + gold (#D6AB61) fallback if images are blocked
 */

export const TET_EMAIL_HEADER_CID = 'timestravel-tet-mai-2027';
export const TET_EMAIL_HEADER_FILENAME = 'Mai-vang-tet.png';
export const TET_EMAIL_HEADER_MIME = 'image/png';
export const TET_EMAIL_HEADER_PNG_BYTE_LENGTH = 20257;

// Exact client festive header HTML (Header-Tet-Times-Travel.html)
export const TET_EMAIL_HEADER_HTML = "<table role=\"presentation\" width=\"100%\" border=\"0\" cellspacing=\"0\" cellpadding=\"0\" bgcolor=\"#85172B\" style=\"width:100%;max-width:640px;border-collapse:separate;border-spacing:0;background-color:#85172B;background-image:linear-gradient(115deg,#761426,#9a1f35);border:1px solid #D6AB61;border-top:3px solid #D6AB61;border-radius:8px 8px 0 0;font-family:Arial,Helvetica,sans-serif;\"><tr><td valign=\"middle\" style=\"padding:16px 12px 16px 22px;color:#FFF8E9;\"><b style=\"font-size:22px;line-height:1.1;letter-spacing:.3px;color:#FFF8E9;\">TIMES TRAVEL</b><br><span style=\"font-size:11px;line-height:1.7;color:#F6D992;font-weight:bold;letter-spacing:.7px;\">CHÀO XUÂN ĐINH MÙI · 2027</span><br><a href=\"https://timestravel.vn\" style=\"font-size:11px;color:#FFF3D7;text-decoration:none;\">timestravel.vn</a></td><td width=\"100\" align=\"right\" valign=\"middle\" style=\"width:100px;padding:0 5px 0 0;\"><img src=\"cid:timestravel-tet-mai-2027\" width=\"100\" height=\"53\" alt=\"\" style=\"display:block;width:100px;height:53px;border:0;\"/></td></tr></table>";

// Exact lossless base64 of assets/tet-mai-vang-header.png (400x210 RGBA, 20257 bytes)
export const TET_EMAIL_HEADER_PNG_BASE64 = [
  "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",
  "RU5ErkJggg=="
].join('');

function escapeHtmlText(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Returns the exact Tet header table HTML.
 * Default imageSrc is cid:timestravel-tet-mai-2027 (for sent emails via MIME multipart/related).
 * Pass imageSrc="./assets/tet-mai-vang-header.png" or a data URI for browser/standalone preview.
 */
export function buildTetEmailHeaderHtml({ imageSrc = `cid:${TET_EMAIL_HEADER_CID}` } = {}) {
  const srcVal = String(imageSrc || `cid:${TET_EMAIL_HEADER_CID}`).trim();
  if (srcVal === `cid:${TET_EMAIL_HEADER_CID}`) {
    return TET_EMAIL_HEADER_HTML;
  }
  return TET_EMAIL_HEADER_HTML.replace(
    `src="cid:${TET_EMAIL_HEADER_CID}"`,
    `src="${escapeHtmlText(srcVal)}"`
  );
}

/**
 * Returns inline CID image object ready for opsGmailAdapter.buildRfc2822RawEmail().
 */
export function getTetEmailHeaderInlineImage() {
  return {
    cid: TET_EMAIL_HEADER_CID,
    mimeType: TET_EMAIL_HEADER_MIME,
    bytesBase64: TET_EMAIL_HEADER_PNG_BASE64,
    contentBase64: TET_EMAIL_HEADER_PNG_BASE64,
    filename: TET_EMAIL_HEADER_FILENAME
  };
}

/**
 * Wraps supplier booking / reply plain-text body under the exact Tet header row.
 * Preserves 100% of original body text verbatim (lines, bullets, vouchers, #Note).
 * Leaves outer wrapper minimal so composeEmailWithSalesSignature appends Sales signature cleanly.
 */
export function wrapPlainEmailWithTetHeaderHtml(plainText, { imageSrc = `cid:${TET_EMAIL_HEADER_CID}` } = {}) {
  const headerHtml = buildTetEmailHeaderHtml({ imageSrc });
  const normalized = String(plainText ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const bodyHtmlContent = escapeHtmlText(normalized).replace(/\n/g, '<br>');
  return [
    '<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="width:100%;max-width:640px;border-collapse:separate;border-spacing:0;font-family:Arial,Helvetica,sans-serif;">',
    `<tr><td style="padding:0;">${headerHtml}</td></tr>`,
    `<tr><td style="background:#FFFFFF;border:1px solid #E5E7EB;border-top:0;border-radius:0 0 8px 8px;padding:20px 22px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.58;color:#111827;">${bodyHtmlContent}</td></tr>`,
    '</table>'
  ].join('');
}
