/**
 * Times Travel CTV v6.11.6 (The 27 Dot 2 - #2 T27-M02)
 * Restricted Staff Identity Mapping (ops_staff_identity_mapping) & Conflict Guard.
 * Pure zero-dependency ES module shared across Cloudflare Edge Functions & Node tests.
 *
 * Guarantees:
 *   - Canonical active staff ID strictly matches /^NV\d{3,}$/ (e.g. NV001, NV025, NV1000).
 *   - Binds active staffId to immutable webStaffUid (never mutates on email/name edits)
 *     plus verified company/support email (emailVerified === true).
 *   - Hard-locks departed historical code NV024 (NEVER reassigned, history untouched).
 *   - Preserves 4 historical Cashflow aliases as separate read-only records
 *     (LOCKED_HISTORICAL_CASHFLOW_ALIAS: readOnlyHistory = true, allowAutoMerge = false).
 *   - Fail-closed permission gate: missing/unverified email or duplicate active email
 *     ALWAYS sets canGrantPermission = false and records conflicts.
 */

export const STAFF_IDENTITY_MAPPING_COLLECTION = 'ops_staff_identity_mapping';

export const STAFF_ID_CANONICAL_REGEX = /^NV\d{3,}$/;

export const LOCKED_HISTORICAL_STAFF_IDS = Object.freeze(['NV024']);

/**
 * v6.11.8 (T28-M04 [4.1]): Founder-approved Composite Key split for NV024.
 * - Departed historical record Lê Thị Bích Mai stays immutable under HIST:NV024:29 (uid_hist_nv024_row29, readOnlyHistory=true, allowAutoMerge=false).
 * - Active staff Nguyễn Thị Thu Hiền keeps canonical code NV024 under distinct webStaffUid (staff_uid_nv024_active).
 * - Any other unauthorized active hire trying to take NV024 or overwrite HIST:NV024:29 remains hard-blocked with HISTORICAL_CODE_REASSIGN_FORBIDDEN.
 */
export const HISTORICAL_COMPOSITE_SPLIT_RULES = Object.freeze({
  NV024: Object.freeze({
    historicalStableKey: 'HIST:NV024:29',
    historicalWebStaffUid: 'uid_hist_nv024_row29',
    historicalDepartedNameNorm: 'le thi bich mai',
    approvedActiveNameNorm: 'nguyen thi thu hien',
    approvedActiveWebStaffUid: 'staff_uid_nv024_active'
  })
});

function foldStaffNameNorm(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isFounderApprovedCompositeActiveSplit(row = {}) {
  if (!row || typeof row !== 'object') return false;
  const sid = normalizeCanonicalStaffId(row.staffId ?? row.staff_id ?? row.maNv ?? row.code ?? '');
  if (!sid) return false;
  const rule = HISTORICAL_COMPOSITE_SPLIT_RULES[sid];
  if (!rule) return false;
  const stableKey = cleanText(row.stableKey || '', 64).toUpperCase();
  if (stableKey && stableKey === rule.historicalStableKey) return false;
  const uid = cleanText(row.webStaffUid ?? row.immutableStaffUid ?? row.staffUid ?? '', 80);
  if (uid && uid === rule.historicalWebStaffUid) return false;
  const nameNorm = foldStaffNameNorm(row.staffName ?? row.staff_name ?? row.fullName ?? row.name ?? '');
  if (!nameNorm || nameNorm === rule.historicalDepartedNameNorm) return false;
  return nameNorm === rule.approvedActiveNameNorm;
}

export const MAPPING_RECORD_STATUS = Object.freeze({
  ACTIVE_VERIFIED: 'ACTIVE_VERIFIED',
  LOCKED_HISTORICAL_DEPARTED: 'LOCKED_HISTORICAL_DEPARTED',
  LOCKED_HISTORICAL_CASHFLOW_ALIAS: 'LOCKED_HISTORICAL_CASHFLOW_ALIAS',
  BLOCKED_MISSING_EMAIL: 'BLOCKED_MISSING_EMAIL',
  CONFLICT_DUPLICATE_EMAIL: 'CONFLICT_DUPLICATE_EMAIL',
  CONFLICT_REASSIGNED_HISTORICAL: 'CONFLICT_REASSIGNED_HISTORICAL',
  INVALID_STAFF_ID_FORMAT: 'INVALID_STAFF_ID_FORMAT'
});

export const MAPPING_CONFLICT_CODES = Object.freeze({
  HISTORICAL_CODE_REASSIGN_FORBIDDEN: 'HISTORICAL_CODE_REASSIGN_FORBIDDEN',
  HISTORICAL_AUTO_MERGE_FORBIDDEN: 'HISTORICAL_AUTO_MERGE_FORBIDDEN',
  MISSING_VERIFIED_EMAIL: 'MISSING_VERIFIED_EMAIL',
  DUPLICATE_EMAIL_CONFLICT: 'DUPLICATE_EMAIL_CONFLICT',
  INVALID_STAFF_ID_FORMAT: 'INVALID_STAFF_ID_FORMAT',
  DUPLICATE_ACTIVE_STAFF_ID: 'DUPLICATE_ACTIVE_STAFF_ID',
  IMMUTABLE_WEB_UID_MISMATCH: 'IMMUTABLE_WEB_UID_MISMATCH'
});

const BASIC_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const COMPANY_EMAIL_DOMAIN_SUFFIX = '@timestravel.vn';

function cleanText(raw, maxLen = 120) {
  const s = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > maxLen ? s.slice(0, maxLen).trim() : s;
}

export function normalizeCanonicalStaffId(raw) {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s || s.includes('@') || /\s/.test(s)) return '';
  return STAFF_ID_CANONICAL_REGEX.test(s) ? s : '';
}

export function isValidCanonicalStaffId(raw) {
  return Boolean(normalizeCanonicalStaffId(raw));
}

export function normalizeMappingEmail(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s || !BASIC_EMAIL_REGEX.test(s)) return '';
  return s;
}

export function classifyVerifiedEmailType(email) {
  const clean = normalizeMappingEmail(email);
  if (!clean) return 'missing';
  if (clean.endsWith(COMPANY_EMAIL_DOMAIN_SUFFIX)) return 'company';
  return 'support';
}

function collectRowEmails(row = {}) {
  const candidates = [];
  const push = (val) => {
    const clean = normalizeMappingEmail(val);
    if (clean && !candidates.includes(clean)) candidates.push(clean);
  };
  push(row.email);
  push(row.companyEmail);
  push(row.workEmail);
  push(row.supportEmail);
  if (Array.isArray(row.linkedEmails)) {
    for (const item of row.linkedEmails) push(item);
  }
  return candidates;
}

function hasMultipleRawEmailsInPrimaryField(rawEmail) {
  const raw = String(rawEmail ?? '').trim();
  if (!raw) return false;
  const atMatches = raw.match(/@/g) || [];
  return atMatches.length > 1 || /[,;|\n\r]/.test(raw);
}

function isRowMarkedHistoricalDeparted(row = {}) {
  if (!row || typeof row !== 'object') return false;
  const status = cleanText(row.status || '', 48).toUpperCase();
  const recordType = cleanText(row.recordType || row.mappingType || '', 48).toLowerCase();
  const stableKey = cleanText(row.stableKey || '', 64);
  if (status === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED) return true;
  if (recordType === 'historical_departed' || recordType === 'locked_historical_departed') return true;
  if (row.isHistoricalDeparted === true || row.isHistoricalLock === true) return true;
  if (/^HIST:/i.test(stableKey) && row.allowReassign !== true && String(row.employmentStatus || '').toLowerCase() !== 'active') {
    return true;
  }
  return false;
}

function isRowMarkedHistoricalCashflowAlias(row = {}) {
  if (!row || typeof row !== 'object') return false;
  const status = cleanText(row.status || '', 48).toUpperCase();
  const recordType = cleanText(row.recordType || row.mappingType || '', 48).toLowerCase();
  if (status === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS) return true;
  if (recordType === 'historical_cashflow_alias' || recordType === 'locked_historical_cashflow_alias') return true;
  if (row.isHistoricalCashflowAlias === true) return true;
  if (cleanText(row.historicalCashflowCode || row.legacyCashflowCode || '', 48) && !row.isActiveStaffRecord) {
    return true;
  }
  return false;
}

function buildLockedHistoricalCodeSet(existingMappings = []) {
  const set = new Set(LOCKED_HISTORICAL_STAFF_IDS);
  for (const item of (Array.isArray(existingMappings) ? existingMappings : [])) {
    if (!item || typeof item !== 'object') continue;
    const st = cleanText(item.status || '', 48).toUpperCase();
    const isHistStatus = st === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED
      || st === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS
      || item.readOnlyHistory === true
      || item.isHistoricalDeparted === true
      || item.isHistoricalCashflowAlias === true;
    if (!isHistStatus) continue;
    const sid = cleanText(item.staffId || '', 32).toUpperCase();
    const hCode = cleanText(item.historicalCashflowCode || item.legacyCashflowCode || '', 48).toUpperCase();
    if (sid) set.add(sid);
    if (hCode) set.add(hCode);
  }
  return set;
}

export function isLockedHistoricalStaffId(staffId, existingMappings = []) {
  const code = cleanText(staffId || '', 48).toUpperCase();
  if (!code) return false;
  return buildLockedHistoricalCodeSet(existingMappings).has(code);
}

/**
 * Validate a batch of ops_staff_identity_mapping rows with strict Conflict Guard:
 *   - Enforces /^NV\d{3,}$/ for active staff records.
 *   - Binds active staffId to immutable webStaffUid + verified company/support email (emailVerified === true).
 *   - Blocks reassigning NV024 or any LOCKED_HISTORICAL_* code -> HISTORICAL_CODE_REASSIGN_FORBIDDEN.
 *   - Keeps historical Cashflow aliases separate (LOCKED_HISTORICAL_CASHFLOW_ALIAS, readOnlyHistory: true, allowAutoMerge: false).
 *   - Blocks permission grant on missing/unverified email (MISSING_VERIFIED_EMAIL) or duplicate active email (DUPLICATE_EMAIL_CONFLICT).
 */
export function validateStaffIdentityMappingBatch(rows = [], existingMappings = []) {
  const inputRows = Array.isArray(rows) ? rows : [];
  const existingList = Array.isArray(existingMappings) ? existingMappings : [];

  const existingActiveByStaffId = new Map();
  const existingActiveEmailOwners = new Map(); // email -> Set(staffId)
  const existingHistoricalByCode = new Map();
  const lockedHistoricalCodes = buildLockedHistoricalCodeSet(existingList);

  for (const ex of existingList) {
    if (!ex || typeof ex !== 'object') continue;
    const exStatus = cleanText(ex.status || '', 48).toUpperCase();
    const exSid = cleanText(ex.staffId || '', 32).toUpperCase();
    const exHistCode = cleanText(ex.historicalCashflowCode || ex.legacyCashflowCode || '', 48).toUpperCase();
    if (
      exStatus === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED
      || exStatus === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS
      || ex.readOnlyHistory === true
    ) {
      if (exSid) existingHistoricalByCode.set(exSid, ex);
      if (exHistCode) existingHistoricalByCode.set(exHistCode, ex);
      continue;
    }
    const canonSid = normalizeCanonicalStaffId(exSid);
    if (!canonSid) continue;
    existingActiveByStaffId.set(canonSid, ex);
    if (exStatus === MAPPING_RECORD_STATUS.ACTIVE_VERIFIED || ex.canGrantPermission === true) {
      for (const em of collectRowEmails(ex)) {
        if (!existingActiveEmailOwners.has(em)) existingActiveEmailOwners.set(em, new Set());
        existingActiveEmailOwners.get(em).add(canonSid);
      }
    }
  }

  // First pass: parse drafts and count active staffIds & emails inside the incoming batch
  const batchActiveStaffIdCounts = new Map();
  const batchActiveEmailOwners = new Map(); // email -> Set(rowKey)

  const drafts = inputRows.map((raw, idx) => {
    const r = raw && typeof raw === 'object' ? raw : {};
    const rawStaffId = cleanText(r.staffId ?? r.staff_id ?? r.maNv ?? r.code ?? '', 48);
    const upperStaffId = rawStaffId.toUpperCase();
    const canonicalStaffId = normalizeCanonicalStaffId(rawStaffId);
    const historicalCashflowCode = cleanText(r.historicalCashflowCode ?? r.legacyCashflowCode ?? '', 48).toUpperCase();
    const referenceCurrentStaffId = normalizeCanonicalStaffId(
      r.referenceCurrentStaffId ?? r.linkedCurrentStaffId ?? r.currentStaffId ?? ''
    );
    const isHistDeparted = isRowMarkedHistoricalDeparted(r);
    const isHistCashflowAlias = !isHistDeparted && isRowMarkedHistoricalCashflowAlias(r);
    const isActiveCandidate = !isHistDeparted && !isHistCashflowAlias;

    const primaryRawEmail = r.email ?? r.companyEmail ?? r.workEmail ?? r.supportEmail ?? '';
    const multipleInCell = hasMultipleRawEmailsInPrimaryField(primaryRawEmail);
    const primaryEmail = multipleInCell ? '' : normalizeMappingEmail(primaryRawEmail);
    const allEmails = multipleInCell ? [] : collectRowEmails(r);
    const effectiveEmail = primaryEmail || allEmails[0] || '';
    const emailVerified = r.emailVerified === true && !multipleInCell && r.isSharedMailbox !== true;

    const staffName = cleanText(r.staffName ?? r.staff_name ?? r.fullName ?? r.name ?? '', 120);
    const branchCode = cleanText(r.branchCode ?? r.branch_code ?? r.branch ?? '', 24).toUpperCase();
    const stableKey = cleanText(r.stableKey ?? '', 64);
    const suppliedWebUid = cleanText(r.webStaffUid ?? r.immutableStaffUid ?? r.staffUid ?? '', 80);

    const isApprovedCompositeSplit = isActiveCandidate && isFounderApprovedCompositeActiveSplit(r);
    if (isActiveCandidate && canonicalStaffId && (!lockedHistoricalCodes.has(canonicalStaffId) || isApprovedCompositeSplit)) {
      batchActiveStaffIdCounts.set(canonicalStaffId, (batchActiveStaffIdCounts.get(canonicalStaffId) || 0) + 1);
      for (const em of allEmails) {
        if (!batchActiveEmailOwners.has(em)) batchActiveEmailOwners.set(em, new Set());
        batchActiveEmailOwners.get(em).add(canonicalStaffId);
      }
    }

    return {
      rowIndex: idx,
      raw: r,
      rawStaffId,
      upperStaffId,
      canonicalStaffId,
      historicalCashflowCode,
      referenceCurrentStaffId,
      isHistDeparted,
      isHistCashflowAlias,
      isActiveCandidate,
      isApprovedCompositeSplit,
      multipleInCell,
      effectiveEmail,
      allEmails,
      emailVerified,
      staffName,
      branchCode,
      stableKey,
      suppliedWebUid
    };
  });

  const records = [];
  const activeVerifiedRecords = [];
  const lockedHistoricalRecords = [];
  const blockedRecords = [];
  const conflicts = [];

  for (const d of drafts) {
    // 1. Historical Departed Lock Record (e.g. NV024 preserved untouched, read-only, non-reassignable)
    if (d.isHistDeparted) {
      const targetCode = d.canonicalStaffId || d.upperStaffId;
      const existingHist = existingHistoricalByCode.get(targetCode);
      const wantsReassign = d.raw.allowReassign === true
        || d.raw.reassignToNewStaff === true
        || String(d.raw.employmentStatus || '').toLowerCase() === 'active';

      if (wantsReassign) {
        const rec = {
          collection: STAFF_IDENTITY_MAPPING_COLLECTION,
          rowIndex: d.rowIndex,
          staffId: targetCode,
          webStaffUid: existingHist?.webStaffUid || d.suppliedWebUid || `uid_hist_${targetCode.toLowerCase()}`,
          staffName: d.staffName,
          branchCode: d.branchCode,
          email: d.effectiveEmail,
          emailType: classifyVerifiedEmailType(d.effectiveEmail),
          emailVerified: false,
          stableKey: d.stableKey || existingHist?.stableKey || `HIST:${targetCode}`,
          status: MAPPING_RECORD_STATUS.CONFLICT_REASSIGNED_HISTORICAL,
          canGrantPermission: false,
          readOnlyHistory: true,
          allowReassign: false,
          allowAutoMerge: false,
          conflictCode: MAPPING_CONFLICT_CODES.HISTORICAL_CODE_REASSIGN_FORBIDDEN
        };
        records.push(rec);
        blockedRecords.push(rec);
        conflicts.push({
          rowIndex: d.rowIndex,
          staffId: targetCode,
          email: d.effectiveEmail,
          status: rec.status,
          code: MAPPING_CONFLICT_CODES.HISTORICAL_CODE_REASSIGN_FORBIDDEN,
          message: `Cam tai gan ma lich su da nghi viec ${targetCode} sang nhan su moi.`
        });
        continue;
      }

      const rec = {
        collection: STAFF_IDENTITY_MAPPING_COLLECTION,
        rowIndex: d.rowIndex,
        staffId: targetCode,
        webStaffUid: existingHist?.webStaffUid || d.suppliedWebUid || `uid_hist_${targetCode.toLowerCase()}_departed`,
        staffName: d.staffName || `Nhan su lich su ${targetCode}`,
        branchCode: d.branchCode,
        email: '',
        emailType: 'missing',
        emailVerified: false,
        stableKey: d.stableKey || existingHist?.stableKey || `HIST:${targetCode}:LOCKED`,
        status: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED,
        canGrantPermission: false,
        readOnlyHistory: true,
        allowReassign: false,
        allowAutoMerge: false,
        preserveHistoryUntouched: true
      };
      records.push(rec);
      lockedHistoricalRecords.push(rec);
      continue;
    }

    // 2. Historical Cashflow Alias Record (4 historical Cashflow codes different from current active codes)
    if (d.isHistCashflowAlias) {
      const aliasCode = d.historicalCashflowCode || d.upperStaffId;
      const requestedAutoMerge = d.raw.autoMerge === true
        || d.raw.allowAutoMerge === true
        || d.raw.mergeIntoCurrentStaff === true
        || d.raw.overwrite2026History === true;

      const rec = {
        collection: STAFF_IDENTITY_MAPPING_COLLECTION,
        rowIndex: d.rowIndex,
        staffId: aliasCode,
        historicalCashflowCode: aliasCode,
        referenceCurrentStaffId: d.referenceCurrentStaffId || (d.canonicalStaffId !== aliasCode ? d.canonicalStaffId : ''),
        webStaffUid: d.suppliedWebUid || `uid_hist_cf_${aliasCode.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        staffName: d.staffName || `Ma Dong tien lich su ${aliasCode}`,
        branchCode: d.branchCode,
        email: '',
        emailType: 'missing',
        emailVerified: false,
        stableKey: d.stableKey || `HIST_CF:${aliasCode}`,
        status: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS,
        canGrantPermission: false,
        readOnlyHistory: true,
        allowReassign: false,
        allowAutoMerge: false,
        preserve2026LedgerUntouched: true
      };
      records.push(rec);
      lockedHistoricalRecords.push(rec);
      if (requestedAutoMerge) {
        conflicts.push({
          rowIndex: d.rowIndex,
          staffId: aliasCode,
          referenceCurrentStaffId: rec.referenceCurrentStaffId,
          email: '',
          status: rec.status,
          code: MAPPING_CONFLICT_CODES.HISTORICAL_AUTO_MERGE_FORBIDDEN,
          message: `Cam tu hop nhat ma Dong tien lich su ${aliasCode} vao ma hien hanh; giu ban ghi rieng readOnlyHistory=true.`
        });
      }
      continue;
    }

    // 3. Active candidate attempting to reuse NV024 or any locked historical code -> HARD BLOCK
    //    (Exception: Founder-approved composite active split [4.1] for Nguyễn Thị Thu Hiền on NV024,
    //     kept strictly separate from Lê Thị Bích Mai's immutable HIST:NV024:29 record.)
    if (d.upperStaffId && lockedHistoricalCodes.has(d.upperStaffId) && !d.isApprovedCompositeSplit) {
      const existingHist = existingHistoricalByCode.get(d.upperStaffId);
      const rec = {
        collection: STAFF_IDENTITY_MAPPING_COLLECTION,
        rowIndex: d.rowIndex,
        staffId: d.upperStaffId,
        webStaffUid: existingHist?.webStaffUid || d.suppliedWebUid || '',
        staffName: d.staffName,
        branchCode: d.branchCode,
        email: d.effectiveEmail,
        emailType: classifyVerifiedEmailType(d.effectiveEmail),
        emailVerified: false,
        status: MAPPING_RECORD_STATUS.CONFLICT_REASSIGNED_HISTORICAL,
        canGrantPermission: false,
        readOnlyHistory: true,
        allowReassign: false,
        allowAutoMerge: false,
        conflictCode: MAPPING_CONFLICT_CODES.HISTORICAL_CODE_REASSIGN_FORBIDDEN
      };
      records.push(rec);
      blockedRecords.push(rec);
      conflicts.push({
        rowIndex: d.rowIndex,
        staffId: d.upperStaffId,
        email: d.effectiveEmail,
        status: rec.status,
        code: MAPPING_CONFLICT_CODES.HISTORICAL_CODE_REASSIGN_FORBIDDEN,
        message: `Ma nhan vien lich su ${d.upperStaffId} da bi khoa cung, tuyet doi khong tai gan cho nhan su moi.`
      });
      continue;
    }

    // 4. Canonical staffId format guard (/^NV\d{3,}$/)
    if (!d.canonicalStaffId) {
      const rec = {
        collection: STAFF_IDENTITY_MAPPING_COLLECTION,
        rowIndex: d.rowIndex,
        staffId: d.upperStaffId,
        webStaffUid: d.suppliedWebUid || '',
        staffName: d.staffName,
        branchCode: d.branchCode,
        email: d.effectiveEmail,
        emailType: classifyVerifiedEmailType(d.effectiveEmail),
        emailVerified: false,
        status: MAPPING_RECORD_STATUS.INVALID_STAFF_ID_FORMAT,
        canGrantPermission: false,
        readOnlyHistory: false,
        allowAutoMerge: false,
        conflictCode: MAPPING_CONFLICT_CODES.INVALID_STAFF_ID_FORMAT
      };
      records.push(rec);
      blockedRecords.push(rec);
      conflicts.push({
        rowIndex: d.rowIndex,
        staffId: d.rawStaffId,
        email: d.effectiveEmail,
        status: rec.status,
        code: MAPPING_CONFLICT_CODES.INVALID_STAFF_ID_FORMAT,
        message: `Ma NV "${d.rawStaffId}" khong dung chuan NV + toi thieu 3 chu so (/^NV\\d{3,}$/).`
      });
      continue;
    }

    // 5. Immutable webStaffUid resolution & tamper check
    const existingActive = existingActiveByStaffId.get(d.canonicalStaffId) || null;
    const existingUid = cleanText(existingActive?.webStaffUid || '', 80);
    const resolvedWebUid = existingUid || d.suppliedWebUid || `staff_uid_${d.canonicalStaffId.toLowerCase()}`;

    if (existingUid && d.suppliedWebUid && d.suppliedWebUid !== existingUid) {
      const rec = {
        collection: STAFF_IDENTITY_MAPPING_COLLECTION,
        rowIndex: d.rowIndex,
        staffId: d.canonicalStaffId,
        webStaffUid: existingUid,
        attemptedWebStaffUid: d.suppliedWebUid,
        staffName: d.staffName,
        branchCode: d.branchCode,
        email: d.effectiveEmail,
        emailType: classifyVerifiedEmailType(d.effectiveEmail),
        emailVerified: d.emailVerified,
        status: MAPPING_RECORD_STATUS.CONFLICT_REASSIGNED_HISTORICAL,
        canGrantPermission: false,
        readOnlyHistory: false,
        allowAutoMerge: false,
        conflictCode: MAPPING_CONFLICT_CODES.IMMUTABLE_WEB_UID_MISMATCH
      };
      records.push(rec);
      blockedRecords.push(rec);
      conflicts.push({
        rowIndex: d.rowIndex,
        staffId: d.canonicalStaffId,
        email: d.effectiveEmail,
        status: rec.status,
        code: MAPPING_CONFLICT_CODES.IMMUTABLE_WEB_UID_MISMATCH,
        message: `webStaffUid cua ${d.canonicalStaffId} la bat bien (${existingUid}), khong duoc phep thay doi thanh ${d.suppliedWebUid}.`
      });
      continue;
    }

    // 6. Duplicate active staffId inside the same batch
    if ((batchActiveStaffIdCounts.get(d.canonicalStaffId) || 0) > 1) {
      const rec = {
        collection: STAFF_IDENTITY_MAPPING_COLLECTION,
        rowIndex: d.rowIndex,
        staffId: d.canonicalStaffId,
        webStaffUid: resolvedWebUid,
        staffName: d.staffName,
        branchCode: d.branchCode,
        email: d.effectiveEmail,
        emailType: classifyVerifiedEmailType(d.effectiveEmail),
        emailVerified: d.emailVerified,
        status: MAPPING_RECORD_STATUS.CONFLICT_DUPLICATE_EMAIL,
        canGrantPermission: false,
        readOnlyHistory: false,
        allowAutoMerge: false,
        conflictCode: MAPPING_CONFLICT_CODES.DUPLICATE_ACTIVE_STAFF_ID
      };
      records.push(rec);
      blockedRecords.push(rec);
      conflicts.push({
        rowIndex: d.rowIndex,
        staffId: d.canonicalStaffId,
        email: d.effectiveEmail,
        status: rec.status,
        code: MAPPING_CONFLICT_CODES.DUPLICATE_ACTIVE_STAFF_ID,
        message: `Trung ma nhan vien dang hoat dong ${d.canonicalStaffId} trong cung lo nap.`
      });
      continue;
    }

    // 7. Missing or unverified email -> BLOCKED_MISSING_EMAIL (canGrantPermission: false)
    if (!d.effectiveEmail || !d.emailVerified || d.multipleInCell) {
      const rec = {
        collection: STAFF_IDENTITY_MAPPING_COLLECTION,
        rowIndex: d.rowIndex,
        staffId: d.canonicalStaffId,
        webStaffUid: resolvedWebUid,
        staffName: d.staffName,
        branchCode: d.branchCode,
        email: d.effectiveEmail,
        emailType: classifyVerifiedEmailType(d.effectiveEmail),
        emailVerified: false,
        status: MAPPING_RECORD_STATUS.BLOCKED_MISSING_EMAIL,
        canGrantPermission: false,
        readOnlyHistory: false,
        allowAutoMerge: false,
        conflictCode: MAPPING_CONFLICT_CODES.MISSING_VERIFIED_EMAIL
      };
      records.push(rec);
      blockedRecords.push(rec);
      conflicts.push({
        rowIndex: d.rowIndex,
        staffId: d.canonicalStaffId,
        email: d.effectiveEmail,
        status: rec.status,
        code: MAPPING_CONFLICT_CODES.MISSING_VERIFIED_EMAIL,
        message: `Ho so ${d.canonicalStaffId} thieu email cong ty/ho tro da xac minh (canGrantPermission=false).`
      });
      continue;
    }

    // 8. Duplicate email across 2 active staff (within batch or against existingMappings)
    const collidingStaffIds = new Set();
    for (const em of d.allEmails) {
      const batchOwners = batchActiveEmailOwners.get(em);
      if (batchOwners) {
        for (const ownerSid of batchOwners) {
          if (ownerSid !== d.canonicalStaffId) collidingStaffIds.add(ownerSid);
        }
      }
      const existingOwners = existingActiveEmailOwners.get(em);
      if (existingOwners) {
        for (const ownerSid of existingOwners) {
          if (ownerSid !== d.canonicalStaffId) collidingStaffIds.add(ownerSid);
        }
      }
    }

    if (collidingStaffIds.size > 0) {
      const otherIds = Array.from(collidingStaffIds).sort();
      const rec = {
        collection: STAFF_IDENTITY_MAPPING_COLLECTION,
        rowIndex: d.rowIndex,
        staffId: d.canonicalStaffId,
        webStaffUid: resolvedWebUid,
        staffName: d.staffName,
        branchCode: d.branchCode,
        email: d.effectiveEmail,
        linkedEmails: d.allEmails,
        emailType: classifyVerifiedEmailType(d.effectiveEmail),
        emailVerified: d.emailVerified,
        status: MAPPING_RECORD_STATUS.CONFLICT_DUPLICATE_EMAIL,
        canGrantPermission: false,
        readOnlyHistory: false,
        allowAutoMerge: false,
        collidingStaffIds: otherIds,
        conflictCode: MAPPING_CONFLICT_CODES.DUPLICATE_EMAIL_CONFLICT
      };
      records.push(rec);
      blockedRecords.push(rec);
      conflicts.push({
        rowIndex: d.rowIndex,
        staffId: d.canonicalStaffId,
        collidingStaffIds: otherIds,
        email: d.effectiveEmail,
        status: rec.status,
        code: MAPPING_CONFLICT_CODES.DUPLICATE_EMAIL_CONFLICT,
        message: `Email ${d.effectiveEmail} bi trung giua ${d.canonicalStaffId} va ${otherIds.join(', ')} (canGrantPermission=false).`
      });
      continue;
    }

    // 9. Clean ACTIVE_VERIFIED mapping record
    const rec = {
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      rowIndex: d.rowIndex,
      staffId: d.canonicalStaffId,
      webStaffUid: resolvedWebUid,
      staffName: d.staffName || d.canonicalStaffId,
      branchCode: d.branchCode,
      email: d.effectiveEmail,
      linkedEmails: d.allEmails,
      emailType: classifyVerifiedEmailType(d.effectiveEmail),
      emailVerified: true,
      status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true,
      readOnlyHistory: false,
      allowReassign: false,
      allowAutoMerge: false
    };
    records.push(rec);
    activeVerifiedRecords.push(rec);
  }

  const countByStatus = (status) => records.filter((r) => r.status === status).length;

  return {
    ok: conflicts.length === 0,
    collection: STAFF_IDENTITY_MAPPING_COLLECTION,
    totalRows: inputRows.length,
    records,
    activeVerifiedRecords,
    lockedHistoricalRecords,
    blockedRecords,
    conflicts,
    summary: {
      total: records.length,
      activeVerifiedCount: countByStatus(MAPPING_RECORD_STATUS.ACTIVE_VERIFIED),
      lockedHistoricalDepartedCount: countByStatus(MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED),
      lockedHistoricalCashflowAliasCount: countByStatus(MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS),
      blockedMissingEmailCount: countByStatus(MAPPING_RECORD_STATUS.BLOCKED_MISSING_EMAIL),
      conflictDuplicateEmailCount: countByStatus(MAPPING_RECORD_STATUS.CONFLICT_DUPLICATE_EMAIL),
      conflictReassignedHistoricalCount: countByStatus(MAPPING_RECORD_STATUS.CONFLICT_REASSIGNED_HISTORICAL),
      invalidStaffIdCount: countByStatus(MAPPING_RECORD_STATUS.INVALID_STAFF_ID_FORMAT),
      conflictCount: conflicts.length
    }
  };
}

/**
 * Fail-closed verified staff identity lookup by email, canonical staffId, or webStaffUid.
 * Rejects immediately if record is LOCKED_HISTORICAL_DEPARTED, LOCKED_HISTORICAL_CASHFLOW_ALIAS,
 * BLOCKED_MISSING_EMAIL, CONFLICT_*, INVALID_STAFF_ID_FORMAT, or emailVerified !== true.
 */
export function resolveVerifiedStaffIdentity(actorEmailOrId, mappings = []) {
  const list = Array.isArray(mappings) ? mappings : [];

  let queryEmail = '';
  let queryId = '';
  let queryUid = '';

  if (actorEmailOrId && typeof actorEmailOrId === 'object') {
    queryEmail = normalizeMappingEmail(actorEmailOrId.email || actorEmailOrId.companyEmail || actorEmailOrId.supportEmail || '');
    queryId = cleanText(actorEmailOrId.staffId || actorEmailOrId.staff_id || '', 48).toUpperCase();
    queryUid = cleanText(actorEmailOrId.webStaffUid || actorEmailOrId.uid || '', 80);
  } else {
    const raw = cleanText(actorEmailOrId || '', 160);
    if (raw.includes('@')) {
      queryEmail = normalizeMappingEmail(raw);
    } else if (raw) {
      queryId = raw.toUpperCase();
      queryUid = raw;
    }
  }

  if (!queryEmail && !queryId && !queryUid) {
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: null,
      reasonCode: 'EMPTY_IDENTITY_QUERY',
      staffId: '',
      webStaffUid: '',
      email: '',
      record: null
    };
  }

  // Hard deny locked historical codes (e.g. NV024) even before or without table lookup
  if (queryId && LOCKED_HISTORICAL_STAFF_IDS.includes(queryId)) {
    const histRec = list.find((m) => cleanText(m?.staffId || '', 48).toUpperCase() === queryId) || null;
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED,
      reasonCode: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED,
      staffId: queryId,
      webStaffUid: cleanText(histRec?.webStaffUid || '', 80),
      email: '',
      record: histRec
    };
  }

  const matched = [];
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const mSid = cleanText(m.staffId || m.staff_id || '', 48).toUpperCase();
    const mHistCode = cleanText(m.historicalCashflowCode || m.legacyCashflowCode || '', 48).toUpperCase();
    const mUid = cleanText(m.webStaffUid || '', 80);
    const mEmails = collectRowEmails(m);

    const hitByEmail = Boolean(queryEmail && mEmails.includes(queryEmail));
    const hitById = Boolean(queryId && (mSid === queryId || mHistCode === queryId));
    const hitByUid = Boolean(queryUid && mUid && mUid === queryUid);

    if (hitByEmail || hitById || hitByUid) {
      matched.push(m);
    }
  }

  if (matched.length === 0) {
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: null,
      reasonCode: 'IDENTITY_NOT_MAPPED',
      staffId: queryId,
      webStaffUid: '',
      email: queryEmail,
      record: null
    };
  }

  // Guard against duplicate active email across distinct staffIds in mappings table
  const distinctStaffIds = new Set(
    matched
      .map((m) => cleanText(m.staffId || m.staff_id || '', 48).toUpperCase())
      .filter(Boolean)
  );
  if (distinctStaffIds.size > 1) {
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: MAPPING_RECORD_STATUS.CONFLICT_DUPLICATE_EMAIL,
      reasonCode: MAPPING_CONFLICT_CODES.DUPLICATE_EMAIL_CONFLICT,
      staffId: '',
      webStaffUid: '',
      email: queryEmail,
      record: null
    };
  }

  const rec = matched.find(
    (m) => cleanText(m.status || '', 48).toUpperCase() === MAPPING_RECORD_STATUS.ACTIVE_VERIFIED
      && isFounderApprovedCompositeActiveSplit(m)
  ) || matched[0];
  const recStatus = cleanText(rec.status || '', 48).toUpperCase();
  const recSid = cleanText(rec.staffId || rec.staff_id || '', 48).toUpperCase();
  const recEmail = normalizeMappingEmail(rec.email || collectRowEmails(rec)[0] || '');
  const recUid = cleanText(rec.webStaffUid || '', 80);

  if (
    recStatus === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED
    || (LOCKED_HISTORICAL_STAFF_IDS.includes(recSid) && !isFounderApprovedCompositeActiveSplit(rec))
  ) {
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED,
      reasonCode: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED,
      staffId: recSid,
      webStaffUid: recUid,
      email: '',
      record: rec
    };
  }

  if (
    recStatus === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS
    || rec.readOnlyHistory === true
  ) {
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS,
      reasonCode: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS,
      staffId: recSid,
      webStaffUid: recUid,
      email: '',
      record: rec
    };
  }

  if (recStatus === MAPPING_RECORD_STATUS.BLOCKED_MISSING_EMAIL) {
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: MAPPING_RECORD_STATUS.BLOCKED_MISSING_EMAIL,
      reasonCode: MAPPING_CONFLICT_CODES.MISSING_VERIFIED_EMAIL,
      staffId: recSid,
      webStaffUid: recUid,
      email: recEmail,
      record: rec
    };
  }

  if (recStatus.startsWith('CONFLICT_')) {
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: recStatus,
      reasonCode: cleanText(rec.conflictCode || recStatus, 64),
      staffId: recSid,
      webStaffUid: recUid,
      email: recEmail,
      record: rec
    };
  }

  if (recStatus === MAPPING_RECORD_STATUS.INVALID_STAFF_ID_FORMAT || !isValidCanonicalStaffId(recSid)) {
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: MAPPING_RECORD_STATUS.INVALID_STAFF_ID_FORMAT,
      reasonCode: MAPPING_CONFLICT_CODES.INVALID_STAFF_ID_FORMAT,
      staffId: recSid,
      webStaffUid: recUid,
      email: recEmail,
      record: rec
    };
  }

  if (rec.emailVerified !== true || !recEmail) {
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: MAPPING_RECORD_STATUS.BLOCKED_MISSING_EMAIL,
      reasonCode: MAPPING_CONFLICT_CODES.MISSING_VERIFIED_EMAIL,
      staffId: recSid,
      webStaffUid: recUid,
      email: recEmail,
      record: rec
    };
  }

  if (rec.canGrantPermission === false || recStatus !== MAPPING_RECORD_STATUS.ACTIVE_VERIFIED) {
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: recStatus || null,
      reasonCode: 'IDENTITY_NOT_VERIFIED',
      staffId: recSid,
      webStaffUid: recUid,
      email: recEmail,
      record: rec
    };
  }

  return {
    ok: true,
    allowed: true,
    canGrantPermission: true,
    status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
    reasonCode: 'VERIFIED',
    staffId: recSid,
    webStaffUid: recUid,
    email: recEmail,
    emailType: classifyVerifiedEmailType(recEmail),
    record: rec
  };
}

/**
 * Returns 100% synthetic T27 historical-lock fixtures matching Thẻ 27 scope (ZERO real PII):
 *   - 1 locked departed staff: NV024 (LOCKED_HISTORICAL_DEPARTED)
 *   - 4 historical Cashflow aliases separate from current active staffIds (LOCKED_HISTORICAL_CASHFLOW_ALIAS)
 *   - 1 profile missing email (BLOCKED_MISSING_EMAIL, canGrantPermission: false)
 *   - Mock active verified staff mappings for synthetic acceptance matrix testing
 */
export function buildDefaultT27HistoricalLockFixtures() {
  const departedLocked = Object.freeze([
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV024',
      webStaffUid: 'uid_mock_hist_nv024_departed',
      staffName: 'Mock Nhan su nghi viec NV024',
      branchCode: 'VPĐN',
      stableKey: 'HIST:NV024:29',
      email: '',
      emailVerified: false,
      status: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED,
      recordType: 'historical_departed',
      canGrantPermission: false,
      readOnlyHistory: true,
      allowReassign: false,
      allowAutoMerge: false,
      preserveHistoryUntouched: true
    })
  ]);

  const cashflowHistoricalAliases = Object.freeze([
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'CF2026_HIST_01',
      historicalCashflowCode: 'CF2026_HIST_01',
      referenceCurrentStaffId: 'NV016',
      webStaffUid: 'uid_mock_hist_cf_01',
      staffName: 'Mock Ma Dong tien lich su 01 (doi chieu NV016)',
      branchCode: 'VPĐN',
      stableKey: 'HIST_CF:CF2026_HIST_01',
      email: '',
      emailVerified: false,
      status: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS,
      recordType: 'historical_cashflow_alias',
      canGrantPermission: false,
      readOnlyHistory: true,
      allowReassign: false,
      allowAutoMerge: false,
      preserve2026LedgerUntouched: true
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'CF2026_HIST_02',
      historicalCashflowCode: 'CF2026_HIST_02',
      referenceCurrentStaffId: 'NV019',
      webStaffUid: 'uid_mock_hist_cf_02',
      staffName: 'Mock Ma Dong tien lich su 02 (doi chieu NV019)',
      branchCode: 'VPHN',
      stableKey: 'HIST_CF:CF2026_HIST_02',
      email: '',
      emailVerified: false,
      status: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS,
      recordType: 'historical_cashflow_alias',
      canGrantPermission: false,
      readOnlyHistory: true,
      allowReassign: false,
      allowAutoMerge: false,
      preserve2026LedgerUntouched: true
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'CF2026_HIST_03',
      historicalCashflowCode: 'CF2026_HIST_03',
      referenceCurrentStaffId: 'NV021',
      webStaffUid: 'uid_mock_hist_cf_03',
      staffName: 'Mock Ma Dong tien lich su 03 (doi chieu NV021)',
      branchCode: 'VPPT',
      stableKey: 'HIST_CF:CF2026_HIST_03',
      email: '',
      emailVerified: false,
      status: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS,
      recordType: 'historical_cashflow_alias',
      canGrantPermission: false,
      readOnlyHistory: true,
      allowReassign: false,
      allowAutoMerge: false,
      preserve2026LedgerUntouched: true
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'CF2026_HIST_04',
      historicalCashflowCode: 'CF2026_HIST_04',
      referenceCurrentStaffId: 'NV023',
      webStaffUid: 'uid_mock_hist_cf_04',
      staffName: 'Mock Ma Dong tien lich su 04 (doi chieu NV023)',
      branchCode: 'VPĐN',
      stableKey: 'HIST_CF:CF2026_HIST_04',
      email: '',
      emailVerified: false,
      status: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS,
      recordType: 'historical_cashflow_alias',
      canGrantPermission: false,
      readOnlyHistory: true,
      allowReassign: false,
      allowAutoMerge: false,
      preserve2026LedgerUntouched: true
    })
  ]);

  const missingEmailProfiles = Object.freeze([
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV028',
      webStaffUid: 'uid_mock_nv028_missing_email',
      staffName: 'Mock Ho so thieu email NV028',
      branchCode: 'VPPT',
      email: '',
      emailVerified: false,
      status: MAPPING_RECORD_STATUS.BLOCKED_MISSING_EMAIL,
      canGrantPermission: false,
      readOnlyHistory: false,
      allowReassign: false,
      allowAutoMerge: false
    })
  ]);

  const activeVerifiedMockStaff = Object.freeze([
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV001',
      webStaffUid: 'uid_mock_nv001',
      staffName: 'Mock Founder NV001',
      branchCode: 'HQ',
      email: 'mock.nv001@pilot.timestravel.test',
      emailType: 'support',
      emailVerified: true,
      status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true,
      readOnlyHistory: false,
      allowAutoMerge: false
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV005',
      webStaffUid: 'uid_mock_nv005',
      staffName: 'Mock Ke toan tong hop NV005',
      branchCode: 'HQ',
      email: 'mock.nv005@pilot.timestravel.test',
      emailType: 'support',
      emailVerified: true,
      status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true,
      readOnlyHistory: false,
      allowAutoMerge: false
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV013',
      webStaffUid: 'uid_mock_nv013',
      staffName: 'Mock Quan ly VP NV013',
      branchCode: 'VPĐN',
      email: 'mock.nv013@pilot.timestravel.test',
      emailType: 'support',
      emailVerified: true,
      status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true,
      readOnlyHistory: false,
      allowAutoMerge: false
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV016',
      webStaffUid: 'uid_mock_nv016',
      staffName: 'Mock Sales NV016',
      branchCode: 'VPĐN',
      email: 'mock.nv016@pilot.timestravel.test',
      emailType: 'support',
      emailVerified: true,
      status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true,
      readOnlyHistory: false,
      allowAutoMerge: false
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV017',
      webStaffUid: 'uid_mock_nv017',
      staffName: 'Mock Sales NV017',
      branchCode: 'VPĐN',
      email: 'mock.nv017@pilot.timestravel.test',
      emailType: 'support',
      emailVerified: true,
      status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true,
      readOnlyHistory: false,
      allowAutoMerge: false
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV018',
      webStaffUid: 'uid_mock_nv018',
      staffName: 'Mock Sales NV018',
      branchCode: 'VPĐN',
      email: 'mock.nv018@pilot.timestravel.test',
      emailType: 'support',
      emailVerified: true,
      status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true,
      readOnlyHistory: false,
      allowAutoMerge: false
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV019',
      webStaffUid: 'uid_mock_nv019',
      staffName: 'Mock Sales NV019',
      branchCode: 'VPHN',
      email: 'mock.nv019@pilot.timestravel.test',
      emailType: 'support',
      emailVerified: true,
      status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true,
      readOnlyHistory: false,
      allowAutoMerge: false
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV021',
      webStaffUid: 'uid_mock_nv021',
      staffName: 'Mock Sales NV021',
      branchCode: 'VPPT',
      email: 'mock.nv021@pilot.timestravel.test',
      emailType: 'support',
      emailVerified: true,
      status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true,
      readOnlyHistory: false,
      allowAutoMerge: false
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV023',
      webStaffUid: 'uid_mock_nv023',
      staffName: 'Mock Sales NV023',
      branchCode: 'VPĐN',
      email: 'mock.nv023@pilot.timestravel.test',
      emailType: 'support',
      emailVerified: true,
      status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true,
      readOnlyHistory: false,
      allowAutoMerge: false
    }),
    Object.freeze({
      collection: STAFF_IDENTITY_MAPPING_COLLECTION,
      staffId: 'NV030',
      webStaffUid: 'uid_mock_nv030',
      staffName: 'Mock Mentee NV030',
      branchCode: 'VPĐN',
      email: 'mock.nv030@pilot.timestravel.test',
      emailType: 'support',
      emailVerified: true,
      status: MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      canGrantPermission: true,
      readOnlyHistory: false,
      allowAutoMerge: false
    })
  ]);

  return {
    collection: STAFF_IDENTITY_MAPPING_COLLECTION,
    mockOnly: true,
    departedLocked,
    cashflowHistoricalAliases,
    missingEmailProfiles,
    activeVerifiedMockStaff,
    allRecords: [
      ...activeVerifiedMockStaff,
      ...departedLocked,
      ...cashflowHistoricalAliases,
      ...missingEmailProfiles
    ]
  };
}
