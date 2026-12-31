/**
 * Times Travel CTV v6.11.51 (Thẻ 33 — Wave 0 Core)
 * Pure 0-I/O Tax Accountant Projection, Queue Bucketing, Deadline, Dashboard & 4-Tab Excel Payload Engine.
 * Strict Allowlist: NEVER exposes NET, supplier cost, disbursement/payment vouchers, profit, commission, KPI or CRM data.
 * Zero-Emoji & Zero-Hardcoded-Staff-ID compliant.
 */
import {
  getVnDateParts,
  isRecordTestData,
  parseIsoDateParts,
  sanitizeOpsText
} from './opsSchema.js';
import {
  TAX_INPUT_INVOICE_DOC_STATUSES,
  TAX_INPUT_INVOICE_DOC_STATUS_LABELS,
  VOUCHER_TYPES,
  normalizeAccountGroup,
  normalizeFundAccountGroupFilter,
  normalizeVoucherType
} from './opsFinanceSchema.js';

const VAT_BUCKET_LABELS = Object.freeze({
  unaccepted: 'Chờ tiếp nhận',
  sales_updated: 'Sales đã bổ sung',
  processing: 'Đang xử lý',
  waiting_sales: 'Chờ Sales',
  issued: 'Đã xuất',
  unrequested: 'Chưa yêu cầu',
  cancelled_order: 'Chưa yêu cầu\nDừng xuất'
});

export const TAX_ORDER_STATUS_19_HEADERS = Object.freeze([
  'Mã đơn',
  'CODE NCC',
  'Nhân viên phụ trách',
  'Check-in',
  'Check-out',
  'Dịch vụ / NCC',
  'Hạng phòng',
  'Số phòng',
  'Tổng thu khách',
  'Đã thu',
  'Nguồn thu',
  'Tên khách / đơn vị',
  'Tên người / đơn vị chuyển tiền',
  'Trạng thái VAT',
  'Tiền yêu cầu VAT',
  'Số hóa đơn',
  'Ghi chú',
  'Tên đơn hàng',
  'Trạng thái đơn'
]);

const INACTIVE_VAT_STATUSES = new Set(['withdrawn', 'rejected', 'cancelled', 'canceled', 'cancelled_order', 'voided', 'deleted']);
const UNVERIFIED_RECEIPT_STATUSES = new Set([
  'void',
  'voided',
  'cancelled',
  'canceled',
  'deleted',
  'pending',
  'pending_verify',
  'pending_confirm',
  'pending_approval',
  'unverified',
  'draft',
  'returned',
  'rejected',
  'waiting_statement'
]);
const NON_HOTEL_SERVICE_TYPES = new Set([
  'ticket',
  'tour',
  'landtour',
  'flight',
  'car',
  'restaurant',
  'cruise',
  'other',
  'combo',
  'visa',
  'transfer',
  'payment'
]);

function normalizeIsoDateOnly(rawVal) {
  if (rawVal === null || rawVal === undefined || rawVal === '') return '';
  if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) {
    return getVnDateParts(rawVal).isoDate;
  }
  const s = String(rawVal).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const p = parseIsoDateParts(s);
    return p ? p.iso : '';
  }
  if (/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/.test(s)) {
    const ts = Date.parse(s);
    if (Number.isFinite(ts)) return getVnDateParts(ts).isoDate;
    const p = parseIsoDateParts(s.slice(0, 10));
    return p ? p.iso : '';
  }
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/.exec(s);
  if (dmy) {
    const dd = String(Number(dmy[1])).padStart(2, '0');
    const mm = String(Number(dmy[2])).padStart(2, '0');
    const yyyy = dmy[3];
    const p = parseIsoDateParts(`${yyyy}-${mm}-${dd}`);
    return p ? p.iso : '';
  }
  return '';
}

function foldSearchText(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function buildPeriodSlug(periodLabel = '') {
  const clean = String(periodLabel || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return clean || 'TatCa';
}

function toOptionalFiniteNumber(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function normalizeVatRateDecimal(raw) {
  const n = toOptionalFiniteNumber(raw);
  if (n === null || n < 0) return null;
  if (n > 1 && n <= 100) return Number((n / 100).toFixed(4));
  if (n >= 0 && n <= 1) return Number(n.toFixed(4));
  return null;
}

function resolveBranchLabelVi(rawBranch) {
  const raw = String(rawBranch || '').trim();
  if (!raw) return '';
  const folded = foldSearchText(raw);
  if (folded === 'vphn' || folded === 'hn' || folded === 'ha noi') return 'Hà Nội';
  if (folded === 'vpdn' || folded === 'dn' || folded === 'da nang') return 'Đà Nẵng';
  if (folded === 'vppt' || folded === 'pt' || folded === 'phu tho') return 'Phú Thọ';
  if (folded === 'hq' || folded === 'tru so') return 'Trụ sở';
  return sanitizeOpsText(raw, 60);
}

function resolvePaymentSourceLabel(voucher) {
  if (!voucher || typeof voucher !== 'object') return '';
  const rawTab = String(voucher.sheetTab || voucher.paymentSourceLabel || voucher.accountLabel || '').trim();
  const groupCode = normalizeFundAccountGroupFilter(
    voucher.fundAccountGroup || voucher.reconcileAccountGroup || voucher.accountGroup || rawTab
  );
  if (groupCode === 'COMPANY_BANK') return 'TK công ty';
  if (groupCode === 'PL_ACCOUNT') return 'TK PL';
  if (groupCode === 'NTS_ACCOUNT') return 'TK NTS';
  if (groupCode === 'OTHER_SOURCE') {
    const acc = normalizeAccountGroup(voucher.accountGroup);
    if (acc === 'CASH') return 'Tiền mặt';
    return 'Nguồn khác';
  }
  const acc = normalizeAccountGroup(voucher.accountGroup);
  if (acc === 'COMPANY_ACCOUNT') return 'TK công ty';
  if (acc === 'PERSONAL_ACCOUNT') return 'TK cá nhân';
  if (acc === 'CASH') return 'Tiền mặt';
  if (rawTab) return sanitizeOpsText(rawTab, 60);
  return '';
}

function isOrderStatusCancelled(rawStatus) {
  const st = String(rawStatus || '').trim().toLowerCase();
  return st === 'cancelled' || st === 'canceled';
}

export function resolveOrderStatusLabelVi(order = {}) {
  const ord = order && typeof order === 'object' ? order : {};
  const st = String(ord.status || '').trim().toLowerCase();
  if (isOrderStatusCancelled(st)) return 'Đã hủy';
  const cancelReqSt = String(ord.cancelRequestStatus || '').trim().toLowerCase();
  if (
    ord.hasPendingCancelRequest === true
    || cancelReqSt === 'pending_approval'
    || cancelReqSt === 'pending_confirmation'
  ) {
    return 'Chờ duyệt hủy';
  }
  if (st === 'partially_cancelled') return 'Hủy một phần';
  if (st === 'completed') return 'Hoàn tất';
  if (st === 'confirmed' || st === 'active') return 'Đã xác nhận';
  if (st === 'waiting_supplier' || st === 'pending' || st === 'pending_confirm') return 'Chờ xác nhận';
  if (st === 'draft' || st === 'draft_unsent') return 'Nháp';
  return 'Đã xác nhận';
}

const COMPANY_PAYER_KEYWORD_RE = /(?:^|[\s.,/\-_(])(?:CONG\s+TY|CTY|TNHH|CO\s+PHAN|CO\s*\.?\s*,?\s*LTD|JSC|DNTN|COMPANY|ENTERPRISE|TRAVEL|TRADING|GROUP|CORP|CORPORATION|HOLDINGS|TOURISM|RESORT|HOTEL|INVESTMENT|LOGISTICS|DOANH\s+NGHIEP|CHI\s+NHANH|VAN\s+PHONG\s+DAI\s+DIEN|VPDD|HTX|CP)(?:$|[\s.,/\-_)])/i;

export function isCompanyPayerName(rawName) {
  const folded = foldSearchText(rawName).toUpperCase();
  if (!folded) return false;
  return COMPANY_PAYER_KEYWORD_RE.test(folded);
}

/**
 * Classify verified bank payer/remitter entity for Tax Export Col M (`Tên người / đơn vị chuyển tiền`)
 * and Col N/Q warning (`Chưa yêu cầu\nCần xuất VAT` / `Công ty đã chuyển`).
 * Warning ONLY — NEVER auto-creates VAT requests!
 */
export function classifyPayerEntity({
  actualReceived = 0,
  confirmedReceipts = [],
  payerNames = [],
  order = null
} = {}) {
  const paid = Math.max(0, Math.round(Number(actualReceived) || 0));
  if (paid <= 0) {
    return {
      entityType: 'unpaid',
      typeLabel: 'Chưa thu',
      displayName: '',
      displayText: 'Chưa thu',
      bankRef: '',
      isCompany: false,
      isPersonal: false,
      isUnverified: false,
      isQrUnverified: false
    };
  }

  const verifiedNames = [];
  const seenFolded = new Set();
  const bankRefs = [];
  let sawQrUnverified = false;
  let sawAnyReceipt = false;

  const pushVerifiedName = (raw) => {
    const clean = sanitizeOpsText(raw || '', 160);
    if (!clean) return;
    const key = foldSearchText(clean);
    if (!key || seenFolded.has(key)) return;
    seenFolded.add(key);
    verifiedNames.push(clean);
  };

  for (const v of (Array.isArray(confirmedReceipts) ? confirmedReceipts : [])) {
    if (!v || typeof v !== 'object') continue;
    sawAnyReceipt = true;
    const verSt = String(v.payerVerificationStatus || '').trim().toLowerCase();
    const isQrTx = Boolean(
      v.isVerifiedDynamicQr === true
      || v.sourceType === 'mb_vietqr_webhook'
      || v.sourceTag === 'QR_AUTO_RECEIPT'
      || verSt === 'unverified_qr'
      || verSt === 'verified_qr'
    );
    const refVal = sanitizeOpsText(v.bankRef || v.txRef || v.bankTxRef || '', 80);
    if (refVal && !bankRefs.includes(refVal)) bankRefs.push(refVal);

    const bankPayer = sanitizeOpsText(v.bankPayerName || v.bankCounterpartyName || '', 160);
    if (bankPayer) {
      pushVerifiedName(bankPayer);
      continue;
    }
    if (verSt === 'unverified_qr' || verSt === 'unverified_statement') {
      if (isQrTx || verSt === 'unverified_qr') sawQrUnverified = true;
      continue;
    }
    const legacyPayer = sanitizeOpsText(
      v.senderName || v.payerName || v.remitterName || v.counterpartyName || v.partnerName || '',
      160
    );
    if (legacyPayer) {
      pushVerifiedName(legacyPayer);
    } else if (isQrTx) {
      sawQrUnverified = true;
    }
  }

  if (!sawAnyReceipt && Array.isArray(payerNames) && payerNames.length > 0) {
    for (const nm of payerNames) pushVerifiedName(nm);
  }

  const primaryBankRef = bankRefs[0] || sanitizeOpsText(order?.lastQrBankRef || '', 80);

  if (verifiedNames.length === 0) {
    const isQrUnverified = Boolean(sawQrUnverified || order?.paidViaQr === true || primaryBankRef);
    const displayText = primaryBankRef
      ? `Chưa xác minh người chuyển\nRef: ${primaryBankRef}`
      : 'Chưa xác minh\nngười chuyển';
    return {
      entityType: 'unverified',
      typeLabel: 'Chưa xác minh người chuyển',
      displayName: '',
      displayText,
      bankRef: primaryBankRef,
      isCompany: false,
      isPersonal: false,
      isUnverified: true,
      isQrUnverified
    };
  }

  let anyCompany = false;
  const formattedLines = verifiedNames.map((nm) => {
    const isComp = isCompanyPayerName(nm);
    if (isComp) anyCompany = true;
    return verifiedNames.length > 1
      ? `${isComp ? 'Công ty' : 'Cá nhân'}: ${nm}`
      : `${isComp ? 'Công ty' : 'Cá nhân'}\n${nm}`;
  });

  return {
    entityType: anyCompany ? 'company' : 'personal',
    typeLabel: anyCompany ? 'Công ty' : 'Cá nhân',
    displayName: verifiedNames.join(', '),
    displayText: formattedLines.join('\n'),
    bankRef: primaryBankRef,
    isCompany: anyCompany,
    isPersonal: !anyCompany,
    isUnverified: false,
    isQrUnverified: false
  };
}

const INTERNATIONAL_FOLDED_KEYWORDS_RE = /\b(?:singapore|thai lan|thailand|bangkok|phuket|pattaya|chiang mai|krabi|han quoc|south korea|korea|seoul|busan|jeju|nhat ban|japan|tokyo|osaka|kyoto|hokkaido|fukuoka|trung quoc|china|bac kinh|beijing|thuong hai|shanghai|quang chau|guangzhou|tham quyen|shenzhen|le giang|lijiang|truong gia gioi|zhangjiajie|phuong hoang co tran|dai loan|taiwan|taipei|dai bac|hong kong|hongkong|macau|ma cao|malaysia|kuala lumpur|penang|langkawi|indonesia|bali|jakarta|philippines|manila|cebu|boracay|campuchia|cambodia|phnom penh|siem reap|vientiane|luang prabang|myanmar|brunei|chau au|europe|paris|italy|rome|milan|venice|thuy si|switzerland|zurich|germany|berlin|munich|london|england|ha lan|netherlands|amsterdam|tay ban nha|spain|madrid|barcelona|usa|united states|hoa ky|new york|los angeles|las vegas|san francisco|canada|toronto|vancouver|australia|sydney|melbourne|new zealand|dubai|abu dhabi|uae|maldives|an do|india|tho nhi ky|turkey|istanbul|ai cap|egypt|russia|moscow|outbound|nuoc ngoai|quoc te|international)\b/i;

const INTERNATIONAL_CONTEXTUAL_VI_RE = /(?:(?:tour|du lịch|vé|visa|đi|nước|bay|khách sạn|landtour)\s+(?:mỹ|úc|pháp|ý|đức|anh|lào|nga)(?=$|[\s,.;:!?()/\-])|\b(?:châu\s+mỹ|châu\s+úc|châu\s+âu|nước\s+mỹ|nước\s+úc|nước\s+pháp|nước\s+ý|nước\s+đức|nước\s+anh|nước\s+lào|nước\s+nga)(?=$|[\s,.;:!?()/\-]))/iu;

const VIETNAM_COUNTRY_RE = /^(?:vn|vnm|viet\s*nam|việt\s*nam|noi dia|nội địa|domestic)$/i;

export function isInternationalOrderForTax(order = {}, items = [], serviceSummary = '') {
  const ord = order && typeof order === 'object' ? order : {};
  if (ord.isInternational === true || ord.isOutbound === true) return true;
  const market = foldSearchText(ord.market || ord.tourScope || ord.regionScope || '');
  if (market === 'outbound' || market === 'international' || market === 'nuoc ngoai') return true;

  const explicitCountries = [
    ord.country,
    ord.countryCode,
    ...(Array.isArray(items) ? items.map((it) => it?.country || it?.countryCode || '') : [])
  ].map((x) => String(x || '').trim()).filter(Boolean);
  for (const c of explicitCountries) {
    if (!VIETNAM_COUNTRY_RE.test(c)) return true;
  }

  const rawTexts = [
    ord.orderName,
    ord.title,
    ord.destination,
    ord.area,
    ord.region,
    ord.primaryServiceName,
    ord.serviceName,
    serviceSummary,
    ...(Array.isArray(items)
      ? items.flatMap((it) => [it?.serviceName, it?.supplierName, it?.hotelName, it?.title, it?.destination, it?.area])
      : [])
  ].filter(Boolean).join(' ');

  if (!rawTexts) return false;
  if (INTERNATIONAL_FOLDED_KEYWORDS_RE.test(foldSearchText(rawTexts))) return true;
  if (INTERNATIONAL_CONTEXTUAL_VI_RE.test(rawTexts)) return true;
  return false;
}

export function formatTaxOrderDisplayName(order = {}, items = [], serviceSummary = '') {
  const ord = order && typeof order === 'object' ? order : {};
  const isInternational = isInternationalOrderForTax(ord, items, serviceSummary);
  let baseName = sanitizeOpsText(
    ord.orderName || ord.title || serviceSummary || ord.primaryServiceName || ord.serviceName || ord.hotelName || '',
    220
  );
  if (!baseName) baseName = sanitizeOpsText(ord.orderCode || ord.id || '', 64);
  if (isInternational && baseName && !/^nước ngoài\b|^nuoc ngoai\b/i.test(foldSearchText(baseName))) {
    baseName = `NƯỚC NGOÀI - ${baseName}`;
  }
  return { isInternational, orderDisplayName: baseName };
}

function extractOrderSupplierCodesDisplay(ord = {}, items = []) {
  const codes = [];
  const seen = new Set();
  const pushCode = (raw) => {
    const s = sanitizeOpsText(raw || '', 80);
    if (!s) return;
    const key = s.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      codes.push(s);
    }
  };
  if (Array.isArray(ord.supplierCodes)) {
    for (const c of ord.supplierCodes) pushCode(c);
  }
  pushCode(ord.supplierCodeRef || ord.confirmationCode || ord.supplierBookingCode || '');
  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it || typeof it !== 'object') continue;
    pushCode(it.supplierCodeRef || it.confirmationCode || it.supplierBookingCode || '');
  }
  return codes.length > 0 ? codes.join('\n') : 'Chờ CODE';
}

function extractOrderMultilineSummaries(ord = {}, items = []) {
  const serviceLines = [];
  const roomLinesOut = [];
  const seenSvc = new Set();
  const seenRoom = new Set();
  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it || typeof it !== 'object') continue;
    const svc = sanitizeOpsText(
      it.supplierName || it.serviceName || it.hotelName || it.title || it.productName || '',
      140
    );
    if (svc && !seenSvc.has(foldSearchText(svc))) {
      seenSvc.add(foldSearchText(svc));
      serviceLines.push(svc);
    }
    if (it.roomSummary) {
      const rLbl = sanitizeOpsText(it.roomSummary, 140);
      if (rLbl && !seenRoom.has(foldSearchText(rLbl))) {
        seenRoom.add(foldSearchText(rLbl));
        roomLinesOut.push(rLbl);
      }
    } else if (Array.isArray(it.roomLines) && it.roomLines.length > 0) {
      for (const rl of it.roomLines) {
        const rLbl = sanitizeOpsText(rl?.roomName || rl?.roomTypeName || rl?.roomType || rl?.name || '', 140);
        if (rLbl && !seenRoom.has(foldSearchText(rLbl))) {
          seenRoom.add(foldSearchText(rLbl));
          roomLinesOut.push(rLbl);
        }
      }
    } else if (it.roomName || it.roomTypeName) {
      const rLbl = sanitizeOpsText(it.roomName || it.roomTypeName, 140);
      if (rLbl && !seenRoom.has(foldSearchText(rLbl))) {
        seenRoom.add(foldSearchText(rLbl));
        roomLinesOut.push(rLbl);
      }
    }
  }
  return {
    serviceSummaryMultiline: serviceLines.length > 0 ? serviceLines.join('\n') : extractOrderServiceSummary(ord, items),
    roomSummaryMultiline: roomLinesOut.length > 0 ? roomLinesOut.join('\n') : extractOrderRoomSummary(ord, items)
  };
}

function expandVoucherReceiptAllocations(v, targetOrderCode = '') {
  if (!v || typeof v !== 'object') return [];
  const want = String(targetOrderCode || '').trim().toUpperCase();
  const allocList = Array.isArray(v.allocations)
    ? v.allocations
    : (Array.isArray(v.orderAllocations)
      ? v.orderAllocations
      : (Array.isArray(v.matchedOrders) ? v.matchedOrders : null));
  if (allocList && allocList.length > 0) {
    const { allocations: _a, orderAllocations: _oa, matchedOrders: _mo, ...baseV } = v;
    const out = [];
    for (const a of allocList) {
      if (!a || typeof a !== 'object') continue;
      const aSt = String(a.status || '').trim().toLowerCase();
      if (aSt === 'void' || aSt === 'voided' || aSt === 'cancelled' || aSt === 'canceled' || aSt === 'deleted' || aSt === 'reversed' || aSt === 'rejected') {
        continue;
      }
      const aCode = String(a.orderCode || '').trim().toUpperCase();
      if (!aCode) continue;
      if (want && aCode !== want) continue;
      out.push({
        ...baseV,
        orderCode: aCode,
        amount: a.amount ?? a.allocatedAmount ?? a.amountVnd ?? baseV.amount,
        bankPayerName: a.bankPayerName || baseV.bankPayerName || baseV.bankCounterpartyName || '',
        payerVerificationStatus: a.payerVerificationStatus || baseV.payerVerificationStatus || ''
      });
    }
    return out;
  }
  const directCode = String(v.orderCode || '').trim().toUpperCase();
  if (!directCode) {
    return want ? [] : [];
  }
  if (want && directCode !== want) return [];
  return [v];
}

export function isConfirmedReceiptForTax(v) {
  if (!v || typeof v !== 'object') return false;
  if (
    v.isDeleted === true
    || v.isVerified === false
    || v.isReconciled === false
    || v.waitingBankStatement === true
    || v.isFundTransfer === true
  ) {
    return false;
  }
  const st = String(v.status || '').trim().toLowerCase();
  if (st && UNVERIFIED_RECEIPT_STATUSES.has(st)) return false;
  const verSt = String(v.verificationStatus || '').trim().toLowerCase();
  if (verSt && UNVERIFIED_RECEIPT_STATUSES.has(verSt)) return false;
  const recSt = String(v.reconcileStatus || '').trim().toLowerCase();
  if (recSt && (UNVERIFIED_RECEIPT_STATUSES.has(recSt) || recSt === 'unreconciled' || recSt === 'unmatched')) {
    return false;
  }

  const voucherNo = String(v.voucherNo || v.voucherId || '').trim().toUpperCase();
  if (/^(?:PTC|CQ|DNC|PC|PAYREQ|ADV)/i.test(voucherNo)) return false;

  const dir = String(v.direction || '').trim().toUpperCase();
  if (dir === 'OUT') return false;

  const vt = normalizeVoucherType(v.voucherType);
  if (vt && vt !== VOUCHER_TYPES.RECEIPT) return false;
  if (!vt && dir !== 'IN' && v.isConfirmedReceipt !== true && v.isVerified !== true) return false;

  const acctNorm = String(v.fundAccountGroup || v.accountGroup || '').trim().toUpperCase().replace(/[\s/-]+/g, '_');
  if (acctNorm === 'SUPPLIER_FUND_OFFSET' || acctNorm === 'BU_TRU_QUY') return false;

  return true;
}

function isReceiptVoucherRecordForOrder(v) {
  if (!v || typeof v !== 'object') return false;
  const dir = String(v.direction || '').trim().toUpperCase();
  if (dir === 'OUT') return false;
  const voucherNo = String(v.voucherNo || v.voucherId || '').trim().toUpperCase();
  if (/^(?:CQ|DNC|PC|PAYREQ|ADV)/i.test(voucherNo)) return false;
  const vt = normalizeVoucherType(v.voucherType);
  if (vt === VOUCHER_TYPES.PAYMENT) return false;
  return Boolean(
    vt === VOUCHER_TYPES.RECEIPT
    || /^PTC/i.test(voucherNo)
    || dir === 'IN'
    || String(v.voucherType || '').trim().toUpperCase() === 'PTC'
    || String(v.voucherType || '').trim().toUpperCase() === 'PENDING_RECEIPT'
  );
}

function hasOrderReconciledReceiptSignal(ord) {
  if (!ord || typeof ord !== 'object') return false;
  if (Number(ord.confirmedAccountMask) > 0) return true;
  if (ord.paymentReconciled === true || ord.isReconciled === true || ord.receiptVerified === true || ord.actualReceivedConfirmed === true) {
    return true;
  }
  if (Number(ord.confirmedReceiptCount || ord.verifiedReceiptCount || 0) > 0) return true;
  if (Boolean(ord.lastReconciledAt || ord.reconciledAt || ord.lastReceiptVerifiedAt)) return true;
  const ps = String(ord.paymentStatus || '').trim().toLowerCase();
  if (ps === 'paid' || ps === 'partial_paid' || ps === 'reconciled') return true;
  return false;
}

function extractOrderServiceSummary(ord, items) {
  const explicitSummary = sanitizeOpsText(ord.serviceSummary || '', 240);
  if (explicitSummary) return explicitSummary;

  const itemLabels = [];
  const seen = new Set();
  for (const it of items) {
    const lbl = sanitizeOpsText(
      it.supplierName || it.serviceName || it.hotelName || it.title || it.productName || '',
      140
    );
    if (!lbl) continue;
    const key = foldSearchText(lbl);
    if (!seen.has(key)) {
      seen.add(key);
      itemLabels.push(lbl);
    }
  }
  if (itemLabels.length > 1) {
    return sanitizeOpsText(itemLabels.join('; '), 240);
  }

  const firstItem = items.length > 0 ? items[0] : null;
  return sanitizeOpsText(
    ord.primaryServiceName
    || ord.primarySupplierName
    || ord.orderName
    || ord.serviceName
    || ord.hotelName
    || firstItem?.supplierName
    || firstItem?.serviceName
    || firstItem?.hotelName
    || firstItem?.title
    || itemLabels[0]
    || '',
    240
  );
}

function extractOrderRoomSummary(ord, items) {
  const explicitRoom = sanitizeOpsText(ord.roomSummary || ord.roomName || ord.roomTypeName || '', 240);
  if (explicitRoom) return explicitRoom;

  const roomLabels = [];
  const seen = new Set();
  const pushLabel = (raw) => {
    const lbl = sanitizeOpsText(raw || '', 140);
    if (!lbl) return;
    const key = foldSearchText(lbl);
    if (!seen.has(key)) {
      seen.add(key);
      roomLabels.push(lbl);
    }
  };

  for (const it of items) {
    if (it.roomSummary) {
      pushLabel(it.roomSummary);
      continue;
    }
    if (it.roomName || it.roomTypeName) {
      pushLabel(it.roomName || it.roomTypeName);
    }
    if (Array.isArray(it.roomLines) && it.roomLines.length > 0) {
      for (const rl of it.roomLines) {
        if (!rl || typeof rl !== 'object') continue;
        pushLabel(rl.roomName || rl.roomTypeName || rl.roomType || rl.name || '');
      }
    }
  }
  return sanitizeOpsText(roomLabels.join('; '), 240);
}

function extractOrderRoomCountDisplay(ord, items, orderServiceType) {
  const isHotelType = (t) => !t || t === 'hotel' || t === 'room' || t === 'resort' || t === 'villa' || t === 'homestay' || t === 'accommodation';
  const hasHotelItem = items.some((it) => {
    const t = String(it?.serviceType || '').trim().toLowerCase();
    return (!NON_HOTEL_SERVICE_TYPES.has(t) && isHotelType(t))
      || (Array.isArray(it?.roomLines) && it.roomLines.length > 0)
      || toOptionalFiniteNumber(it?.roomQty) !== null;
  });

  if (NON_HOTEL_SERVICE_TYPES.has(orderServiceType) && !hasHotelItem) {
    return '';
  }

  const ordRooms = toOptionalFiniteNumber(ord.totalRooms ?? ord.roomsCount ?? ord.roomCount ?? null);
  if (ordRooms !== null && Math.floor(ordRooms) > 0 && (isHotelType(orderServiceType) || hasHotelItem)) {
    return Math.floor(ordRooms);
  }

  let summedRooms = 0;
  for (const it of items) {
    const itType = String(it?.serviceType || orderServiceType || '').trim().toLowerCase();
    const hasLines = Array.isArray(it?.roomLines) && it.roomLines.length > 0;
    if (NON_HOTEL_SERVICE_TYPES.has(itType) && !hasLines && toOptionalFiniteNumber(it?.roomQty) === null) {
      continue;
    }
    if (hasLines) {
      for (const rl of it.roomLines) {
        if (!rl || typeof rl !== 'object') continue;
        const q = toOptionalFiniteNumber(rl.qty ?? rl.roomQty ?? rl.roomsCount ?? rl.roomCount ?? null);
        if (q !== null && q > 0) summedRooms += Math.floor(q);
      }
      continue;
    }
    const itemRooms = toOptionalFiniteNumber(
      it?.roomQty ?? it?.roomsCount ?? it?.roomCount ?? it?.totalRooms ?? (isHotelType(itType) ? it?.qty : null)
    );
    if (itemRooms !== null && itemRooms > 0) {
      summedRooms += Math.floor(itemRooms);
    }
  }

  return summedRooms > 0 ? Math.floor(summedRooms) : '';
}

function isOrderActiveForTax(order, includeTestData = false) {
  if (!order || typeof order !== 'object') return false;
  if (!includeTestData && isRecordTestData(order)) return false;
  const st = String(order.status || '').trim().toLowerCase();
  if (st === 'cancelled' || st === 'canceled' || st === 'deleted' || order.isDeleted === true) return false;
  return Boolean(String(order.orderCode || order.id || '').trim());
}

function isOrderIncludedInTaxStatusExport(order, includeTestData = false) {
  if (!order || typeof order !== 'object') return false;
  if (!includeTestData && isRecordTestData(order)) return false;
  const st = String(order.status || '').trim().toLowerCase();
  if (st === 'deleted' || order.isDeleted === true) return false;
  return Boolean(String(order.orderCode || order.id || '').trim());
}

/**
 * 1. Resolve canonical VAT queue bucket matching OpsVatShared.js 100%.
 */
export function resolveVatOpenQueueBucket(req, order = null) {
  const hasReq = Boolean(req && typeof req === 'object');
  const reqStatus = hasReq ? String(req.status || req.vatStatus || '').trim().toLowerCase() : '';
  const ordStatus = order && typeof order === 'object'
    ? String(order.vatStatus || order.invoiceStatus || '').trim().toLowerCase()
    : '';
  const st = reqStatus || ordStatus;
  const orderIsCancelled = Boolean(
    isOrderStatusCancelled(order?.status)
    || (hasReq && (req.orderCancelled === true || isOrderStatusCancelled(req.orderStatus) || reqStatus === 'cancelled_order'))
  );

  if (
    st === 'issued'
    || (hasReq && Boolean(req.vatConfirmedAt) && !INACTIVE_VAT_STATUSES.has(st))
    || (!hasReq && Boolean(order?.vatConfirmedAt) && !INACTIVE_VAT_STATUSES.has(st))
  ) {
    return { bucket: 'issued', labelVi: VAT_BUCKET_LABELS.issued, isOpen: false };
  }
  if (orderIsCancelled) {
    return { bucket: 'cancelled_order', labelVi: VAT_BUCKET_LABELS.cancelled_order, isOpen: false };
  }
  if (!st || INACTIVE_VAT_STATUSES.has(st)) {
    return { bucket: 'unrequested', labelVi: VAT_BUCKET_LABELS.unrequested, isOpen: false };
  }
  if (st === 'returned') {
    return { bucket: 'waiting_sales', labelVi: VAT_BUCKET_LABELS.waiting_sales, isOpen: true };
  }
  if (st === 'processing' || st === 'verified') {
    return { bucket: 'processing', labelVi: VAT_BUCKET_LABELS.processing, isOpen: true };
  }
  if (st === 'requested' || st === 'pending') {
    if (hasReq && req.resubmittedAfterReturn === true) {
      return { bucket: 'sales_updated', labelVi: VAT_BUCKET_LABELS.sales_updated, isOpen: true };
    }
    return { bucket: 'unaccepted', labelVi: VAT_BUCKET_LABELS.unaccepted, isOpen: true };
  }
  return { bucket: 'unrequested', labelVi: VAT_BUCKET_LABELS.unrequested, isOpen: false };
}

/**
 * 2. Resolve effective internal VAT deadline without EVER fabricating today's date when all source dates are empty.
 * Priority: req.internalDeadline || req.dueDate || order?.checkOut || order?.serviceDate || ''
 */
export function resolveEffectiveInternalDeadline(req, order = null, opts = {}) {
  const todayIso = normalizeIsoDateOnly(
    typeof opts === 'string' ? opts : (opts?.vnTodayIso || '')
  ) || getVnDateParts(Date.now()).isoDate;

  let isoDate = '';
  let source = 'none';

  const manualRaw = req?.internalDeadline || req?.dueDate || '';
  const manualIso = normalizeIsoDateOnly(manualRaw);
  if (manualIso) {
    isoDate = manualIso;
    source = 'manual';
  } else {
    const checkoutIso = normalizeIsoDateOnly(order?.checkOut || req?.checkOut || '');
    if (checkoutIso) {
      isoDate = checkoutIso;
      source = 'checkout';
    } else {
      const svcIso = normalizeIsoDateOnly(order?.serviceDate || req?.serviceDate || '');
      if (svcIso) {
        isoDate = svcIso;
        source = 'service_date';
      }
    }
  }

  if (!isoDate) {
    return { isoDate: '', source: 'none', dueState: 'none', daysDiff: null };
  }

  const targetParts = parseIsoDateParts(isoDate);
  const todayParts = parseIsoDateParts(todayIso);
  if (!targetParts || !todayParts) {
    return { isoDate, source, dueState: 'none', daysDiff: null };
  }

  const daysDiff = Math.round((targetParts.ms - todayParts.ms) / 86400000);
  let dueState = 'upcoming';
  if (daysDiff < 0) dueState = 'overdue';
  else if (daysDiff === 0) dueState = 'due_today';

  return { isoDate, source, dueState, daysDiff };
}

/**
 * 3. Project a single order into the strict Tax-Safe Allowlist shape.
 * Guarantees 0 NET, 0 supplier cost/payable/paid, 0 profit, 0 commission, 0 CRM/bank-raw leakage.
 */
export function projectTaxSafeOrderRow(
  order,
  { vatRequest = null, confirmedReceipts = [], hasAnyReceiptRecord = false, vnTodayIso = '' } = {}
) {
  const ord = order && typeof order === 'object' ? order : {};
  const req = vatRequest && typeof vatRequest === 'object' ? vatRequest : null;
  const orderCode = sanitizeOpsText(ord.orderCode || ord.id || '', 64);

  const items = Array.isArray(ord.items)
    ? ord.items.filter((it) => it && typeof it === 'object')
    : [];
  const firstItem = items.length > 0 ? items[0] : null;
  const serviceType = String(ord.serviceType || firstItem?.serviceType || '').trim().toLowerCase();

  const serviceSummary = extractOrderServiceSummary(ord, items);
  const roomSummary = extractOrderRoomSummary(ord, items);
  const { serviceSummaryMultiline, roomSummaryMultiline } = extractOrderMultilineSummaries(ord, items);
  const roomCountDisplay = extractOrderRoomCountDisplay(ord, items, serviceType);
  const supplierCodeDisplay = extractOrderSupplierCodesDisplay(ord, items);
  const { isInternational, orderDisplayName } = formatTaxOrderDisplayName(ord, items, serviceSummary);
  const isOrderCancelled = Boolean(isOrderStatusCancelled(ord.status) || req?.orderCancelled === true || String(req?.status || '').toLowerCase() === 'cancelled_order');
  const orderStatus = isOrderCancelled ? 'cancelled' : String(ord.status || 'confirmed').trim().toLowerCase();
  const orderStatusLabelVi = resolveOrderStatusLabelVi({ ...ord, status: orderStatus });

  let derivedCheckIn = normalizeIsoDateOnly(ord.checkIn || firstItem?.checkIn || '');
  let derivedCheckOut = normalizeIsoDateOnly(ord.checkOut || firstItem?.checkOut || '');
  let derivedServiceDate = normalizeIsoDateOnly(ord.serviceDate || firstItem?.serviceDate || '');
  if ((!derivedCheckIn || !derivedCheckOut || !derivedServiceDate) && items.length > 0) {
    for (const it of items) {
      const ci = normalizeIsoDateOnly(it.checkIn || '');
      const co = normalizeIsoDateOnly(it.checkOut || '');
      const sd = normalizeIsoDateOnly(it.serviceDate || '');
      if (ci && (!derivedCheckIn || ci < derivedCheckIn)) derivedCheckIn = ci;
      if (co && (!derivedCheckOut || co > derivedCheckOut)) derivedCheckOut = co;
      if (sd && (!derivedServiceDate || sd < derivedServiceDate)) derivedServiceDate = sd;
    }
  }

  const totalReceivable = Math.max(0, Math.round(Number(ord.totalReceivable) || 0));

  const paymentSources = [];
  const paymentSourceSet = new Set();
  const payerNames = [];
  const payerNameSet = new Set();
  const matchedConfirmedReceipts = [];

  const voucherList = Array.isArray(confirmedReceipts) ? confirmedReceipts : [];
  let sawAnyOrderReceiptVoucher = Boolean(hasAnyReceiptRecord);
  let confirmedReceiptCount = 0;
  let confirmedReceiptSum = 0;

  for (const rawV of voucherList) {
    if (!rawV || typeof rawV !== 'object') continue;
    const expandedList = (rawV.orderCode || Array.isArray(rawV.allocations) || Array.isArray(rawV.orderAllocations) || Array.isArray(rawV.matchedOrders))
      ? expandVoucherReceiptAllocations(rawV, orderCode)
      : [rawV];
    for (const v of expandedList) {
      if (isReceiptVoucherRecordForOrder(v)) {
        sawAnyOrderReceiptVoucher = true;
      }
      if (!isConfirmedReceiptForTax(v)) continue;
      matchedConfirmedReceipts.push(v);
      confirmedReceiptCount += 1;
      const vAmt = toOptionalFiniteNumber(v.amount ?? v.allocatedAmount ?? v.amountVnd);
      if (vAmt !== null && vAmt > 0) {
        confirmedReceiptSum += Math.round(vAmt);
      }
      const srcLabel = resolvePaymentSourceLabel(v);
      if (srcLabel && !paymentSourceSet.has(srcLabel)) {
        paymentSourceSet.add(srcLabel);
        paymentSources.push(srcLabel);
      }
      const verSt = String(v.payerVerificationStatus || '').trim().toLowerCase();
      const payer = sanitizeOpsText(
        v.bankPayerName
          || v.bankCounterpartyName
          || (verSt === 'unverified_qr' || verSt === 'unverified_statement'
            ? ''
            : (v.senderName || v.payerName || v.remitterName || v.counterpartyName || v.partnerName || '')),
        140
      );
      if (payer && !payerNameSet.has(payer)) {
        payerNameSet.add(payer);
        payerNames.push(payer);
      }
    }
  }

  // Strictly sum confirmed receipts ONLY; fallback to ord.actualReceived ONLY when no voucher records exist AND reconciled signal is present
  let actualReceived = 0;
  if (confirmedReceiptCount > 0) {
    actualReceived = Math.max(0, confirmedReceiptSum);
  } else if (!sawAnyOrderReceiptVoucher && hasOrderReconciledReceiptSignal(ord)) {
    const fallbackRec = toOptionalFiniteNumber(ord.actualReceived);
    if (fallbackRec !== null && fallbackRec > 0) {
      actualReceived = Math.round(fallbackRec);
    }
  }

  const payerEntity = classifyPayerEntity({
    actualReceived,
    confirmedReceipts: matchedConfirmedReceipts,
    payerNames,
    order: ord
  });

  const reqStatus = req ? String(req.status || req.vatStatus || '').trim().toLowerCase() : '';
  const vatBucket = resolveVatOpenQueueBucket(req, ord);
  let vatStatus = 'none';
  if (vatBucket.bucket === 'issued') vatStatus = 'issued';
  else if (vatBucket.bucket === 'cancelled_order') vatStatus = 'cancelled_order';
  else if (vatBucket.bucket === 'processing') vatStatus = 'processing';
  else if (vatBucket.bucket === 'waiting_sales') vatStatus = 'returned';
  else if (vatBucket.bucket === 'unaccepted' || vatBucket.bucket === 'sales_updated') vatStatus = 'requested';

  const orderCancelledAfterIssue = Boolean(isOrderCancelled && vatStatus === 'issued');
  const canIssueNewVat = !isOrderCancelled && vatStatus !== 'issued';

  const hasVatRequest = Boolean(
    req
    && req.requestedBySales !== false
    && !INACTIVE_VAT_STATUSES.has(reqStatus)
    && !(isOrderCancelled && vatStatus !== 'issued')
  );
  const vatRequestLabel = hasVatRequest ? 'Có' : 'Không';

  const rawRequestedAmt = hasVatRequest
    ? toOptionalFiniteNumber(req.requestedInvoiceAmount ?? req.requestedAmount ?? req.invoiceAmount ?? req.totalAmount ?? req.amount)
    : null;
  const requestedInvoiceAmount = rawRequestedAmt !== null && rawRequestedAmt >= 0
    ? Math.round(rawRequestedAmt)
    : null;

  const customerOrCompanyName = sanitizeOpsText(
    hasVatRequest
      ? (req.companyName || req.buyerName || ord.guestRepName || ord.customerName || '')
      : (ord.guestRepName || ord.customerName || req?.buyerName || req?.companyName || ''),
    200
  );

  const needsVatWarning = Boolean(
    payerEntity.isCompany
    && !hasVatRequest
    && !isOrderCancelled
    && vatStatus !== 'issued'
  );

  const vatStatusDisplay = isOrderCancelled && vatStatus !== 'issued'
    ? 'Chưa yêu cầu\nDừng xuất'
    : (needsVatWarning ? 'Chưa yêu cầu\nCần xuất VAT' : vatBucket.labelVi);

  const rawEffectiveNote = sanitizeOpsText(
    hasVatRequest
      ? (req.note ?? req.salesNote ?? req.vatNote ?? '')
      : (ord.note || ord.orderNote || req?.note || ''),
    400
  );
  let taxNote = rawEffectiveNote;
  if (orderCancelledAfterIssue) {
    taxNote = taxNote
      ? (taxNote.includes('Đơn đã hủy sau khi xuất HĐ') ? taxNote : `${taxNote} · Đơn đã hủy sau khi xuất HĐ`)
      : 'Đơn đã hủy sau khi xuất HĐ';
  } else if (isOrderCancelled) {
    taxNote = taxNote || 'Không xuất mới';
  } else if (needsVatWarning) {
    taxNote = taxNote
      ? (foldSearchText(taxNote).includes('cong ty da chuyen') ? taxNote : `${taxNote} · Công ty đã chuyển`)
      : 'Công ty đã chuyển';
  } else if (payerEntity.isQrUnverified) {
    taxNote = taxNote || 'QR chưa có tên';
  } else if (isInternational && !taxNote) {
    taxNote = 'Dịch vụ quốc tế';
  }

  const deadline = resolveEffectiveInternalDeadline(req, ord, { vnTodayIso });
  const resolvedInvoiceNumber = sanitizeOpsText(req?.invoiceNumber || ord.invoiceNumber || '', 80);
  const missingInvoiceNumber = Boolean(vatStatus === 'issued' && !resolvedInvoiceNumber);
  const invoiceNumberDisplay = resolvedInvoiceNumber || (missingInvoiceNumber ? 'Chưa nhập số HĐ' : '');

  return {
    orderCode,
    supplierCodeDisplay,
    createdBy: sanitizeOpsText(ord.createdBy || ord.salesEmail || ord.creatorEmail || '', 120),
    createdByName: sanitizeOpsText(
      ord.createdByName || ord.salesName || ord.creatorName || ord.createdBy || '',
      120
    ),
    branchCode: sanitizeOpsText(ord.branchCode || ord.branch || '', 40),
    bookedDate: normalizeIsoDateOnly(ord.bookedDate || ord.bookingDate || ord.createdAt || ''),
    checkIn: derivedCheckIn,
    checkOut: derivedCheckOut,
    serviceDate: derivedServiceDate,
    serviceType,
    serviceSummary,
    serviceSummaryMultiline,
    roomSummary,
    roomSummaryMultiline,
    roomCountDisplay,
    totalReceivable,
    actualReceived,
    paymentSources,
    paymentSourcesLabel: paymentSources.join(', '),
    payerNames,
    payerNamesLabel: payerNames.join(', '),
    payerEntity,
    payerEntityDisplay: payerEntity.displayText,
    payerBankRef: payerEntity.bankRef,
    needsVatWarning,
    customerOrCompanyName,
    hasVatRequest,
    vatRequestLabel,
    requestedInvoiceAmount,
    effectiveNote: taxNote,
    vatBucket,
    vatStatus,
    vatStatusLabel: vatStatusDisplay,
    vatConfirmedAt: sanitizeOpsText(req?.vatConfirmedAt || req?.issuedAt || ord.vatConfirmedAt || '', 64),
    vatConfirmedByName: sanitizeOpsText(req?.vatConfirmedByName || req?.issuedByName || ord.vatConfirmedByName || '', 120),
    invoiceNumber: resolvedInvoiceNumber,
    invoiceNumberDisplay,
    missingInvoiceNumber,
    taxCode: sanitizeOpsText(req?.taxCode || req?.mst || ord.taxCode || '', 32),
    isInternational,
    orderDisplayName,
    orderStatus,
    orderStatusLabelVi,
    isOrderCancelled,
    orderCancelledAfterIssue,
    canIssueNewVat,
    internalDeadline: deadline.isoDate,
    dueState: deadline.dueState
  };
}

function indexInvoiceRequestsByOrder(invoiceRequests = []) {
  const map = new Map();
  const rank = (req) => {
    const st = String(req?.status || '').trim().toLowerCase();
    if (st === 'issued') return 5;
    if (st === 'processing' || st === 'verified') return 4;
    if (st === 'requested' || st === 'pending') return 3;
    if (st === 'returned') return 2;
    return 1;
  };
  for (const r of (Array.isArray(invoiceRequests) ? invoiceRequests : [])) {
    if (!r || typeof r !== 'object') continue;
    const code = String(r.orderCode || '').trim().toUpperCase();
    if (!code) continue;
    const prev = map.get(code);
    if (!prev) {
      map.set(code, r);
      continue;
    }
    const rDiff = rank(r) - rank(prev);
    if (rDiff > 0) {
      map.set(code, r);
    } else if (rDiff === 0) {
      const prevTs = String(prev.updatedAt || prev.createdAt || '');
      const curTs = String(r.updatedAt || r.createdAt || '');
      if (curTs >= prevTs) map.set(code, r);
    }
  }
  return map;
}

function indexConfirmedReceiptsByOrder(confirmedVouchers = []) {
  const confirmedMap = new Map();
  const anyReceiptOrderSet = new Set();
  for (const rawV of (Array.isArray(confirmedVouchers) ? confirmedVouchers : [])) {
    if (!rawV || typeof rawV !== 'object') continue;
    const expanded = expandVoucherReceiptAllocations(rawV, '');
    for (const v of expanded) {
      const code = String(v.orderCode || '').trim().toUpperCase();
      if (!code) continue;
      if (isReceiptVoucherRecordForOrder(v)) {
        anyReceiptOrderSet.add(code);
      }
      if (!isConfirmedReceiptForTax(v)) continue;
      if (!confirmedMap.has(code)) confirmedMap.set(code, []);
      confirmedMap.get(code).push(v);
    }
  }
  confirmedMap._anyReceiptOrderSet = anyReceiptOrderSet;
  return confirmedMap;
}

function matchesTaxRowFilters(row, filters = {}) {
  const f = filters && typeof filters === 'object' ? filters : {};
  if (f.branchCode && f.branchCode !== 'ALL') {
    const want = foldSearchText(f.branchCode);
    const got = foldSearchText(row.branchCode);
    const gotVi = foldSearchText(resolveBranchLabelVi(row.branchCode));
    const wantVi = foldSearchText(resolveBranchLabelVi(f.branchCode));
    if (got !== want && gotVi !== wantVi) return false;
  }
  if (f.createdBy && f.createdBy !== 'ALL') {
    if (foldSearchText(row.createdBy) !== foldSearchText(f.createdBy)) return false;
  }
  if (f.serviceType && f.serviceType !== 'ALL') {
    if (String(row.serviceType || '').toLowerCase() !== String(f.serviceType).trim().toLowerCase()) return false;
  }
  if (f.hasVatRequest === true || f.hasVatRequest === 'yes' || f.hasVatRequest === 'Có') {
    if (!row.hasVatRequest) return false;
  } else if (f.hasVatRequest === false || f.hasVatRequest === 'no' || f.hasVatRequest === 'Không') {
    if (row.hasVatRequest) return false;
  }
  if (f.vatStatus && f.vatStatus !== 'ALL') {
    const wantSt = String(f.vatStatus).trim().toLowerCase();
    if (row.vatStatus !== wantSt && row.vatBucket?.bucket !== wantSt) return false;
  }
  if (f.vatBucket && f.vatBucket !== 'ALL') {
    if (row.vatBucket?.bucket !== String(f.vatBucket).trim().toLowerCase()) return false;
  }
  if (f.paymentSource && f.paymentSource !== 'ALL') {
    const wantSrc = foldSearchText(f.paymentSource);
    const hasMatch = row.paymentSources.some((s) => foldSearchText(s) === wantSrc);
    if (!hasMatch) return false;
  }
  if (f.bookedFrom && (!row.bookedDate || row.bookedDate < f.bookedFrom)) return false;
  if (f.bookedTo && (!row.bookedDate || row.bookedDate > f.bookedTo)) return false;
  if (f.checkInFrom && (!row.checkIn || row.checkIn < f.checkInFrom)) return false;
  if (f.checkInTo && (!row.checkIn || row.checkIn > f.checkInTo)) return false;
  if (f.checkOutFrom && (!row.checkOut || row.checkOut < f.checkOutFrom)) return false;
  if (f.checkOutTo && (!row.checkOut || row.checkOut > f.checkOutTo)) return false;
  if (f.ym && /^\d{4}-\d{2}$/.test(String(f.ym).trim())) {
    const ym = String(f.ym).trim();
    const refDate = row.checkOut || row.checkIn || row.serviceDate || row.bookedDate || '';
    if (!refDate.startsWith(ym)) return false;
  }
  const amtField = f.amountMode === 'requestedInvoiceAmount' ? row.requestedInvoiceAmount : row.totalReceivable;
  const minAmt = toOptionalFiniteNumber(f.minAmount);
  const maxAmt = toOptionalFiniteNumber(f.maxAmount);
  if (minAmt !== null && (amtField === null || amtField < minAmt)) return false;
  if (maxAmt !== null && (amtField === null || amtField > maxAmt)) return false;

  if (f.q) {
    const qNorm = foldSearchText(f.q);
    if (qNorm) {
      const hay = foldSearchText([
        row.orderCode,
        row.customerOrCompanyName,
        row.taxCode,
        row.serviceSummary,
        row.payerNamesLabel,
        row.createdByName,
        row.invoiceNumber
      ].join(' '));
      if (!hay.includes(qNorm)) return false;
    }
  }
  return true;
}

/**
 * 4. Build 1-tab Tax Order Status payload (used by Danh sách đơn & Yêu cầu VAT exports).
 */
export function buildTaxOrderStatus1TabPayload({
  orders = [],
  invoiceRequests = [],
  confirmedVouchers = [],
  filters = {},
  periodLabel = '',
  onlyVatRequested = false,
  vnTodayIso = ''
} = {}) {
  const f = filters && typeof filters === 'object' ? filters : {};
  const includeTestData = f.includeTestData === true;
  const reqMap = indexInvoiceRequestsByOrder(invoiceRequests);
  const receiptMap = indexConfirmedReceiptsByOrder(confirmedVouchers);
  const anyReceiptOrderSet = receiptMap._anyReceiptOrderSet || new Set();

  const rows = [];
  for (const order of (Array.isArray(orders) ? orders : [])) {
    if (!isOrderIncludedInTaxStatusExport(order, includeTestData)) continue;
    const codeKey = String(order.orderCode || order.id || '').trim().toUpperCase();
    const row = projectTaxSafeOrderRow(order, {
      vatRequest: reqMap.get(codeKey) || null,
      confirmedReceipts: receiptMap.get(codeKey) || [],
      hasAnyReceiptRecord: anyReceiptOrderSet.has(codeKey),
      vnTodayIso
    });
    if (onlyVatRequested === true && !row.hasVatRequest) continue;
    if (!matchesTaxRowFilters(row, f)) continue;
    rows.push(row);
  }

  const slug = buildPeriodSlug(periodLabel || f.ym || '');
  const prefix = onlyVatRequested ? 'YeuCauVAT_TimesTravel' : 'TinhTrangDon_TimesTravel';

  return {
    ok: true,
    fileName: `${prefix}_${slug}.xlsx`,
    periodLabel: sanitizeOpsText(periodLabel || '', 80),
    sheetName: 'Tình trạng đơn',
    headers: TAX_ORDER_STATUS_19_HEADERS,
    rows
  };
}

/**
 * 5. Build complete 4-tab Tax Report payload matching Mau-Bao-cao-thue-Times-Travel.xlsx:
 *    Tab 1: Tình trạng đơn (16 cols B7:Q7)
 *    Tab 2: Tổng hợp (5 open/unissued status rows B13:F17 + total B18:F18)
 *    Tab 3: Đầu vào (13 cols B7:N7 — 0..N rows/order, NEVER pre-filled from NET/actualPaid)
 *    Tab 4: Đầu ra (13 cols B7:N7 — supports 1-click & retail requestedBySales:false; 0 reverse-divided VAT rate)
 */
export function buildTaxReport4TabsPayload({
  orders = [],
  invoiceRequests = [],
  inputInvoices = [],
  confirmedVouchers = [],
  filters = {},
  periodLabel = '',
  vnTodayIso = ''
} = {}) {
  const f = filters && typeof filters === 'object' ? filters : {};
  const includeTestData = f.includeTestData === true;

  const tab1 = buildTaxOrderStatus1TabPayload({
    orders,
    invoiceRequests,
    confirmedVouchers,
    filters: f,
    periodLabel,
    onlyVatRequested: false,
    vnTodayIso
  });
  const orderStatusRows = tab1.rows;
  const orderByCode = new Map();
  for (const o of (Array.isArray(orders) ? orders : [])) {
    if (!isOrderIncludedInTaxStatusExport(o, includeTestData)) continue;
    const code = String(o.orderCode || o.id || '').trim().toUpperCase();
    if (code) orderByCode.set(code, o);
  }
  const orderRowByCode = new Map(orderStatusRows.map((r) => [r.orderCode.toUpperCase(), r]));

  // Tab 3: Input invoices (0..N rows per order, including orders without output VAT request)
  const inputInvoiceRows = [];
  for (const inv of (Array.isArray(inputInvoices) ? inputInvoices : [])) {
    if (!inv || typeof inv !== 'object') continue;
    if (inv.isDeleted === true || String(inv.status || '').toLowerCase() === 'deleted') continue;
    if (!includeTestData && isRecordTestData(inv)) continue;

    const orderCode = sanitizeOpsText(inv.orderCode || '', 64);
    const linkedOrder = orderByCode.get(orderCode.toUpperCase()) || null;
    const branchRaw = inv.branchName || inv.branchCode || inv.branch || linkedOrder?.branchCode || linkedOrder?.branch || '';
    const branchName = resolveBranchLabelVi(branchRaw);

    if (f.branchCode && f.branchCode !== 'ALL') {
      if (foldSearchText(branchName) !== foldSearchText(resolveBranchLabelVi(f.branchCode))) continue;
    }

    const docStatusRaw = String(inv.docStatus || '').trim().toLowerCase();
    const isReceived = docStatusRaw === TAX_INPUT_INVOICE_DOC_STATUSES.RECEIVED
      || (!docStatusRaw && Boolean(String(inv.invoiceNumber || '').trim()));
    const docStatus = isReceived ? TAX_INPUT_INVOICE_DOC_STATUSES.RECEIVED : TAX_INPUT_INVOICE_DOC_STATUSES.MISSING;
    const docStatusLabel = TAX_INPUT_INVOICE_DOC_STATUS_LABELS[docStatus];

    // STRICT: Only use explicit input invoice amounts — NEVER fallback to order.totalNet / actualPaid!
    const rawBeforeVat = toOptionalFiniteNumber(inv.amountBeforeVat ?? inv.preTaxAmount);
    const amountBeforeVat = rawBeforeVat !== null && rawBeforeVat >= 0 ? Math.round(rawBeforeVat) : null;
    const vatRate = normalizeVatRateDecimal(inv.vatRate);
    const vatAmount = (amountBeforeVat !== null && vatRate !== null)
      ? Math.round(amountBeforeVat * vatRate)
      : null;
    const totalAmount = (amountBeforeVat !== null && vatAmount !== null)
      ? amountBeforeVat + vatAmount
      : null;

    inputInvoiceRows.push({
      inputInvoiceId: sanitizeOpsText(inv.inputInvoiceId || inv.id || '', 80),
      orderCode,
      branchName,
      supplierName: sanitizeOpsText(inv.supplierName || inv.vendorName || '', 200),
      invoiceNumber: sanitizeOpsText(inv.invoiceNumber || '', 64),
      invoiceDate: normalizeIsoDateOnly(inv.invoiceDate || ''),
      supplierTaxCode: sanitizeOpsText(inv.supplierTaxCode || inv.taxCode || '', 32),
      description: sanitizeOpsText(inv.description || inv.content || '', 240),
      amountBeforeVat,
      vatRate,
      vatAmount,
      totalAmount,
      docStatus,
      docStatusLabel,
      note: sanitizeOpsText(inv.note || '', 400)
    });
  }

  // Tab 4: Output invoices (issued requests including 1-click & retail requestedBySales:false; ZERO reverse VAT math)
  const outputInvoiceRows = [];
  const emittedOutputOrderCodes = new Set();

  for (const req of (Array.isArray(invoiceRequests) ? invoiceRequests : [])) {
    if (!req || typeof req !== 'object') continue;
    if (!includeTestData && isRecordTestData(req)) continue;

    const orderCode = sanitizeOpsText(req.orderCode || '', 64);
    const codeKey = orderCode.toUpperCase();
    const linkedOrder = orderByCode.get(codeKey) || null;
    const linkedRow = orderRowByCode.get(codeKey) || null;
    const bucket = resolveVatOpenQueueBucket(req, linkedOrder);
    if (bucket.bucket !== 'issued') continue;

    const isLinkedCancelled = Boolean(
      isOrderStatusCancelled(linkedOrder?.status)
      || req.orderCancelled === true
      || req.orderCancelledAfterIssue === true
    );
    if (orderByCode.size > 0 && codeKey && !linkedRow && Object.keys(f).length > 0 && !f.includeUnmatchedOutput) {
      // Respect active filters when orders were filtered out
      if (f.branchCode && f.branchCode !== 'ALL') {
        const bName = resolveBranchLabelVi(req.branchName || req.branchCode || linkedOrder?.branchCode || '');
        if (foldSearchText(bName) !== foldSearchText(resolveBranchLabelVi(f.branchCode))) continue;
      }
    }

    // NEVER reverse-divide VAT rate for 1-click confirmed invoices!
    const rawBeforeVat = toOptionalFiniteNumber(req.amountBeforeVat ?? req.preTaxAmount);
    const amountBeforeVat = rawBeforeVat !== null && rawBeforeVat >= 0 ? Math.round(rawBeforeVat) : null;
    const vatRate = normalizeVatRateDecimal(req.vatRate);
    const vatAmount = (amountBeforeVat !== null && vatRate !== null)
      ? Math.round(amountBeforeVat * vatRate)
      : null;

    const explicitTotal = toOptionalFiniteNumber(
      req.confirmedAmount ?? req.issuedAmount ?? req.totalAmount ?? req.requestedAmount ?? req.invoiceAmount ?? linkedRow?.totalReceivable
    );
    const totalAmount = (amountBeforeVat !== null && vatAmount !== null)
      ? (amountBeforeVat + vatAmount)
      : (explicitTotal !== null && explicitTotal >= 0 ? Math.round(explicitTotal) : null);

    const baseOutNote = sanitizeOpsText(req.note || req.salesNote || (req.requestedBySales === false ? 'Khách lẻ' : ''), 400);
    const outNote = isLinkedCancelled
      ? (baseOutNote ? (baseOutNote.includes('Đơn đã hủy sau khi xuất HĐ') ? baseOutNote : `${baseOutNote} · Đơn đã hủy sau khi xuất HĐ`) : 'Đơn đã hủy sau khi xuất HĐ')
      : baseOutNote;

    outputInvoiceRows.push({
      requestId: sanitizeOpsText(req.requestId || req.id || '', 80),
      orderCode,
      branchName: resolveBranchLabelVi(req.branchName || req.branchCode || linkedOrder?.branchCode || linkedOrder?.branch || ''),
      invoiceNumber: sanitizeOpsText(req.invoiceNumber || linkedOrder?.invoiceNumber || '', 80),
      issuedDate: normalizeIsoDateOnly(req.invoiceDate || req.issuedDate || req.vatConfirmedAt || req.issuedAt || ''),
      buyerName: sanitizeOpsText(
        req.companyName || req.buyerName || linkedOrder?.guestRepName || linkedOrder?.customerName || '',
        200
      ),
      taxCode: sanitizeOpsText(req.taxCode || req.mst || '', 32),
      description: sanitizeOpsText(req.invoiceContent || req.description || linkedRow?.serviceSummary || '', 240),
      amountBeforeVat,
      vatRate,
      vatAmount,
      totalAmount,
      statusLabel: 'Đã xuất',
      orderCancelledAfterIssue: isLinkedCancelled,
      note: outNote,
      requestedBySales: req.requestedBySales !== false
    });
    if (codeKey) emittedOutputOrderCodes.add(codeKey);
  }

  // Also include orders marked vatStatus='issued' (e.g. 1-click confirmed directly on order) if not yet emitted
  for (const row of orderStatusRows) {
    const codeKey = row.orderCode.toUpperCase();
    if (row.vatStatus !== 'issued' || emittedOutputOrderCodes.has(codeKey)) continue;
    outputInvoiceRows.push({
      requestId: '',
      orderCode: row.orderCode,
      branchName: resolveBranchLabelVi(row.branchCode),
      invoiceNumber: row.invoiceNumber,
      issuedDate: normalizeIsoDateOnly(row.vatConfirmedAt || ''),
      buyerName: row.customerOrCompanyName,
      taxCode: row.taxCode,
      description: row.serviceSummary,
      amountBeforeVat: null,
      vatRate: null,
      vatAmount: null,
      totalAmount: row.requestedInvoiceAmount !== null ? row.requestedInvoiceAmount : row.totalReceivable,
      statusLabel: 'Đã xuất',
      orderCancelledAfterIssue: row.orderCancelledAfterIssue === true,
      note: row.effectiveNote,
      requestedBySales: row.hasVatRequest
    });
    emittedOutputOrderCodes.add(codeKey);
  }

  // Tab 2: Summary Meta matching 5 open/unissued rows B13:F17 + total B18:F18 (excludes cancelled orders!)
  const unissuedBuckets = [
    { key: 'unaccepted', statusLabel: VAT_BUCKET_LABELS.unaccepted, rowLabel: 'Chờ tiếp nhận (có yêu cầu)', note: 'Chưa khóa sửa yêu cầu Sales' },
    { key: 'sales_updated', statusLabel: VAT_BUCKET_LABELS.sales_updated, rowLabel: 'Sales đã bổ sung (có yêu cầu)', note: 'Sales đã cập nhật sau khi trả lại' },
    { key: 'processing', statusLabel: VAT_BUCKET_LABELS.processing, rowLabel: 'Đang xử lý (có yêu cầu)', note: 'Kế toán đã tiếp nhận' },
    { key: 'waiting_sales', statusLabel: VAT_BUCKET_LABELS.waiting_sales, rowLabel: 'Chờ Sales bổ sung', note: 'Đã trả lại yêu cầu cho Sales' },
    { key: 'unrequested', statusLabel: VAT_BUCKET_LABELS.unrequested, rowLabel: 'Chưa yêu cầu VAT', note: 'Rà thông tin, không tự phát hành' }
  ];

  const unissuedBreakdown = unissuedBuckets.map((spec) => {
    const matched = orderStatusRows.filter((r) => (
      !r.isOrderCancelled
      && (r.vatBucket?.bucket === spec.key || r.vatStatusLabel === spec.statusLabel)
    ));
    const totalReceivable = matched.reduce((s, r) => s + (Number(r.totalReceivable) || 0), 0);
    const requestedInvoiceAmount = spec.key === 'unrequested'
      ? null
      : matched.reduce((s, r) => s + (Number.isFinite(r.requestedInvoiceAmount) ? r.requestedInvoiceAmount : 0), 0);
    return {
      bucket: spec.key,
      statusLabel: spec.statusLabel,
      rowLabel: spec.rowLabel,
      count: matched.length,
      totalReceivable,
      requestedInvoiceAmount,
      note: spec.note
    };
  });

  const totalUnissuedCount = unissuedBreakdown.reduce((s, x) => s + x.count, 0);
  const totalUnissuedReceivable = unissuedBreakdown.reduce((s, x) => s + x.totalReceivable, 0);
  const totalUnissuedRequestedVat = unissuedBreakdown.reduce(
    (s, x) => s + (Number.isFinite(x.requestedInvoiceAmount) ? x.requestedInvoiceAmount : 0),
    0
  );

  const summaryMeta = {
    outputIssuedCount: outputInvoiceRows.filter((r) => r.statusLabel === 'Đã xuất').length,
    outputBeforeVatTotal: outputInvoiceRows.reduce((s, r) => s + (Number.isFinite(r.amountBeforeVat) ? r.amountBeforeVat : 0), 0),
    outputVatTotal: outputInvoiceRows.reduce((s, r) => s + (Number.isFinite(r.vatAmount) ? r.vatAmount : 0), 0),
    inputReceivedCount: inputInvoiceRows.filter((r) => r.docStatusLabel === TAX_INPUT_INVOICE_DOC_STATUS_LABELS.received).length,
    inputBeforeVatTotal: inputInvoiceRows.reduce((s, r) => s + (Number.isFinite(r.amountBeforeVat) ? r.amountBeforeVat : 0), 0),
    inputVatTotal: inputInvoiceRows.reduce((s, r) => s + (Number.isFinite(r.vatAmount) ? r.vatAmount : 0), 0),
    inputMissingCount: inputInvoiceRows.filter((r) => r.docStatusLabel === TAX_INPUT_INVOICE_DOC_STATUS_LABELS.missing).length,
    unissuedBreakdown,
    totalUnissuedCount,
    totalUnissuedReceivable,
    totalUnissuedRequestedVat
  };

  const slug = buildPeriodSlug(periodLabel || f.ym || '');

  return {
    ok: true,
    fileName: `BaoCaoThue_TimesTravel_${slug}.xlsx`,
    periodLabel: sanitizeOpsText(periodLabel || '', 80),
    tabs: {
      orderStatusRows,
      summaryMeta,
      inputInvoiceRows,
      outputInvoiceRows
    }
  };
}

/**
 * 6. Build Tax Accountant Dashboard Overview (IMG_12/13):
 *    - kpiCards (4 counters across ALL open periods)
 *    - priorityToday (top 20 prioritized open items, tax-safe projected)
 *    - orderReconciliation (period reconciliation summary + top 20 items, 0 NET/NCC)
 */
export function buildTaxDashboardOverview({
  orders = [],
  invoiceRequests = [],
  confirmedVouchers = [],
  filters = {},
  vnTodayIso = ''
} = {}) {
  const f = filters && typeof filters === 'object' ? filters : {};
  const includeTestData = f.includeTestData === true;
  const todayIso = normalizeIsoDateOnly(vnTodayIso) || getVnDateParts(Date.now()).isoDate;

  const reqMap = indexInvoiceRequestsByOrder(invoiceRequests);
  const receiptMap = indexConfirmedReceiptsByOrder(confirmedVouchers);
  const anyReceiptOrderSet = receiptMap._anyReceiptOrderSet || new Set();

  const allProjected = [];
  for (const order of (Array.isArray(orders) ? orders : [])) {
    if (!isOrderActiveForTax(order, includeTestData)) continue;
    const codeKey = String(order.orderCode || order.id || '').trim().toUpperCase();
    const req = reqMap.get(codeKey) || null;
    const row = projectTaxSafeOrderRow(order, {
      vatRequest: req,
      confirmedReceipts: receiptMap.get(codeKey) || [],
      hasAnyReceiptRecord: anyReceiptOrderSet.has(codeKey),
      vnTodayIso: todayIso
    });
    allProjected.push({ row, req });
  }

  // Open queue across ALL periods (ignoring period/ym filter for KPI cards & Priority Today)
  const openItems = allProjected.filter(({ row }) => row.vatBucket?.isOpen === true);
  let overdueCount = 0;
  let dueTodayCount = 0;
  let salesUpdatedCount = 0;

  for (const { row } of openItems) {
    if (row.dueState === 'overdue') overdueCount += 1;
    else if (row.dueState === 'due_today') dueTodayCount += 1;
    if (row.vatBucket.bucket === 'sales_updated') salesUpdatedCount += 1;
  }

  const priorityRank = (row) => {
    if (row.dueState === 'overdue') return 1;
    if (row.dueState === 'due_today') return 2;
    if (row.vatBucket.bucket === 'sales_updated') return 3;
    if (row.vatBucket.bucket === 'unaccepted') return 4;
    if (row.vatBucket.bucket === 'processing') return 5;
    return 6;
  };

  const priorityToday = openItems
    .slice()
    .sort((a, b) => {
      const rDiff = priorityRank(a.row) - priorityRank(b.row);
      if (rDiff !== 0) return rDiff;
      const dA = a.row.internalDeadline || '9999-12-31';
      const dB = b.row.internalDeadline || '9999-12-31';
      if (dA !== dB) return dA.localeCompare(dB);
      return a.row.orderCode.localeCompare(b.row.orderCode);
    })
    .slice(0, 20)
    .map(({ row, req }) => ({
      ...row,
      requestId: sanitizeOpsText(req?.requestId || req?.id || '', 80),
      resubmittedAfterReturn: req?.resubmittedAfterReturn === true,
      diffReasonChecked: req?.diffReasonChecked === true,
      hasAmountDiff: Boolean(
        row.hasVatRequest
        && row.requestedInvoiceAmount !== null
        && row.requestedInvoiceAmount !== row.totalReceivable
      ),
      priorityRank: priorityRank(row)
    }));

  // Period reconciliation block (respects period/branch filters)
  const periodItems = allProjected.filter(({ row }) => matchesTaxRowFilters(row, f));
  let companyBankUnrequestedCount = 0;
  let companyBankUnissuedCount = 0;
  let pendingDiffCheckCount = 0;
  const reconcileNotable = [];

  for (const { row, req } of periodItems) {
    const hasCompanyBank = row.paymentSources.some((s) => foldSearchText(s) === 'tk cong ty');
    const isUnissued = row.vatStatus !== 'issued';
    const isCompanyUnrequested = hasCompanyBank && !row.hasVatRequest && isUnissued;
    const isCompanyUnissued = hasCompanyBank && isUnissued;
    const hasPendingDiff = Boolean(
      row.hasVatRequest
      && isUnissued
      && row.requestedInvoiceAmount !== null
      && row.requestedInvoiceAmount !== row.totalReceivable
      && req?.diffReasonChecked !== true
    );

    if (isCompanyUnrequested) companyBankUnrequestedCount += 1;
    if (isCompanyUnissued) companyBankUnissuedCount += 1;
    if (hasPendingDiff) pendingDiffCheckCount += 1;

    if (isCompanyUnrequested || isCompanyUnissued || hasPendingDiff) {
      reconcileNotable.push({
        ...row,
        requestId: sanitizeOpsText(req?.requestId || req?.id || '', 80),
        companyBankUnrequested: isCompanyUnrequested,
        companyBankUnissued: isCompanyUnissued,
        pendingDiffCheck: hasPendingDiff
      });
    }
  }

  reconcileNotable.sort((a, b) => {
    const scoreA = (a.pendingDiffCheck ? 4 : 0) + (a.companyBankUnrequested ? 2 : 0) + (a.companyBankUnissued ? 1 : 0);
    const scoreB = (b.pendingDiffCheck ? 4 : 0) + (b.companyBankUnrequested ? 2 : 0) + (b.companyBankUnissued ? 1 : 0);
    if (scoreB !== scoreA) return scoreB - scoreA;
    return (b.totalReceivable || 0) - (a.totalReceivable || 0);
  });

  return {
    kpiCards: {
      openAllPeriodsCount: openItems.length,
      overdueCount,
      dueTodayCount,
      salesUpdatedCount
    },
    priorityToday,
    orderReconciliation: {
      totalOrdersInPeriod: periodItems.length,
      companyBankUnrequestedCount,
      companyBankUnissuedCount,
      pendingDiffCheckCount,
      items: reconcileNotable.slice(0, 20)
    }
  };
}
