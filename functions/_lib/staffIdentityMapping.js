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
  CONFLICT_CROSS_TAB_STATUS: 'CONFLICT_CROSS_TAB_STATUS',
  INVALID_STAFF_ID_FORMAT: 'INVALID_STAFF_ID_FORMAT'
});

export const MAPPING_CONFLICT_CODES = Object.freeze({
  HISTORICAL_CODE_REASSIGN_FORBIDDEN: 'HISTORICAL_CODE_REASSIGN_FORBIDDEN',
  HISTORICAL_AUTO_MERGE_FORBIDDEN: 'HISTORICAL_AUTO_MERGE_FORBIDDEN',
  MISSING_VERIFIED_EMAIL: 'MISSING_VERIFIED_EMAIL',
  DUPLICATE_EMAIL_CONFLICT: 'DUPLICATE_EMAIL_CONFLICT',
  INVALID_STAFF_ID_FORMAT: 'INVALID_STAFF_ID_FORMAT',
  DUPLICATE_ACTIVE_STAFF_ID: 'DUPLICATE_ACTIVE_STAFF_ID',
  IMMUTABLE_WEB_UID_MISMATCH: 'IMMUTABLE_WEB_UID_MISMATCH',
  CROSS_TAB_STATUS_CONFLICT: 'CROSS_TAB_STATUS_CONFLICT',
  LEGACY_2026_CODE_COLLISION: 'LEGACY_2026_CODE_COLLISION',
  NAME_ONLY_MATCH_FORBIDDEN: 'NAME_ONLY_MATCH_FORBIDDEN'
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
  if (
    cleanText(row.historicalCashflowCode || row.legacyCashflowCode || row.legacy2026StaffId || '', 48)
    && !row.isActiveStaffRecord
  ) {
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
    // 2026 renumbered alias records (e.g. legacy2026StaffId='NV019' -> referenceCurrentStaffId='NV018')
    // stay read-only under their own alias key without blocking a distinct active 2027 employee on NV019.
    const isRenumbered2026Alias = Boolean(
      st === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS
      && (item.allowDistinctCurrentStaffId === true || cleanText(item.legacy2026StaffId || '', 48))
    );
    if (isRenumbered2026Alias) {
      if (sid && !STAFF_ID_CANONICAL_REGEX.test(sid)) set.add(sid);
      continue;
    }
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
    const historicalCashflowCode = cleanText(
      r.historicalCashflowCode ?? r.legacyCashflowCode ?? r.legacy2026StaffId ?? '',
      48
    ).toUpperCase();
    const legacy2026StaffId = cleanText(r.legacy2026StaffId ?? '', 48).toUpperCase();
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
      legacy2026StaffId,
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

    // 2. Historical Cashflow Alias Record (4 historical Cashflow codes or 2026 renumbered codes different from current active codes)
    if (d.isHistCashflowAlias) {
      const aliasCode = d.historicalCashflowCode || d.upperStaffId;
      const requestedAutoMerge = d.raw.autoMerge === true
        || d.raw.allowAutoMerge === true
        || d.raw.mergeIntoCurrentStaff === true
        || d.raw.overwrite2026History === true;
      const isRenumbered2026 = Boolean(d.legacy2026StaffId || d.raw.allowDistinctCurrentStaffId === true);
      const recordStaffId = isRenumbered2026
        ? (d.upperStaffId && !STAFF_ID_CANONICAL_REGEX.test(d.upperStaffId) ? d.upperStaffId : `HIST_CF_2026_${aliasCode}`)
        : aliasCode;
      const aliasRefEmail = normalizeMappingEmail(d.raw.referenceEmail || d.raw.email || '');

      const rec = {
        collection: STAFF_IDENTITY_MAPPING_COLLECTION,
        rowIndex: d.rowIndex,
        staffId: recordStaffId,
        historicalCashflowCode: aliasCode,
        ...(d.legacy2026StaffId ? { legacy2026StaffId: d.legacy2026StaffId } : {}),
        ...(isRenumbered2026 ? { allowDistinctCurrentStaffId: true } : {}),
        ...(aliasRefEmail ? { referenceEmail: aliasRefEmail } : {}),
        referenceCurrentStaffId: d.referenceCurrentStaffId || (d.canonicalStaffId !== aliasCode ? d.canonicalStaffId : ''),
        webStaffUid: d.suppliedWebUid || `uid_hist_cf_${aliasCode.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        staffName: d.staffName || `Ma Dong tien lich su ${aliasCode}`,
        branchCode: d.branchCode,
        email: '',
        emailType: 'missing',
        emailVerified: false,
        stableKey: d.stableKey || (isRenumbered2026 ? `HIST_CF_2026:${aliasCode}` : `HIST_CF:${aliasCode}`),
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

    // 8b. Cross-tab status conflict guard (M03 / M07): never mark conflicting staff ACTIVE_VERIFIED
    if (d.raw.crossTabStatusConflict === true || d.raw.hasStatusConflict === true) {
      const rawReconcileErrs = Array.isArray(d.raw.reconcileErrors)
        ? d.raw.reconcileErrors.map((x) => cleanText(x, 240)).filter(Boolean)
        : (cleanText(d.raw.reconcileErrors || '', 400) ? [cleanText(d.raw.reconcileErrors, 400)] : []);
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
        emailVerified: d.emailVerified,
        status: MAPPING_RECORD_STATUS.CONFLICT_CROSS_TAB_STATUS,
        canGrantPermission: false,
        crossTabStatusConflict: true,
        reconcileErrors: rawReconcileErrs,
        readOnlyHistory: false,
        allowReassign: false,
        allowAutoMerge: false,
        conflictCode: MAPPING_CONFLICT_CODES.CROSS_TAB_STATUS_CONFLICT
      };
      records.push(rec);
      blockedRecords.push(rec);
      conflicts.push({
        rowIndex: d.rowIndex,
        staffId: d.canonicalStaffId,
        email: d.effectiveEmail,
        status: rec.status,
        code: MAPPING_CONFLICT_CODES.CROSS_TAB_STATUS_CONFLICT,
        message: rawReconcileErrs[0] || `Ho so ${d.canonicalStaffId} dang co xung dot trang thai cheo tab (canGrantPermission=false).`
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
      crossTabStatusConflict: false,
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
      conflictCrossTabStatusCount: countByStatus(MAPPING_RECORD_STATUS.CONFLICT_CROSS_TAB_STATUS),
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
  let queryStableKey = '';
  let queryNameNorm = '';

  if (actorEmailOrId && typeof actorEmailOrId === 'object') {
    queryEmail = normalizeMappingEmail(actorEmailOrId.email || actorEmailOrId.companyEmail || actorEmailOrId.supportEmail || '');
    queryId = cleanText(actorEmailOrId.staffId || actorEmailOrId.staff_id || '', 48).toUpperCase();
    queryUid = cleanText(actorEmailOrId.webStaffUid || actorEmailOrId.uid || '', 80);
    queryStableKey = cleanText(actorEmailOrId.stableKey || '', 64).toUpperCase();
    queryNameNorm = foldStaffNameNorm(actorEmailOrId.fullName || actorEmailOrId.staffName || actorEmailOrId.name || '');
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
    const hasNameOnly = Boolean(
      actorEmailOrId
      && typeof actorEmailOrId === 'object'
      && cleanText(actorEmailOrId.fullName || actorEmailOrId.staffName || actorEmailOrId.name || '', 120)
    );
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: null,
      reasonCode: hasNameOnly ? MAPPING_CONFLICT_CODES.NAME_ONLY_MATCH_FORBIDDEN : 'EMPTY_IDENTITY_QUERY',
      staffId: '',
      webStaffUid: '',
      email: '',
      record: null
    };
  }

  // Hard deny locked historical codes (e.g. NV024) UNLESS mappings contain an ACTIVE_VERIFIED
  // Founder-approved composite-split record (e.g. NV024 Nguyễn Thị Thu Hiền) and the query
  // is not explicitly targeting the frozen departed record (HIST:NV024:29 / uid_hist_nv024_row29).
  if (queryId && LOCKED_HISTORICAL_STAFF_IDS.includes(queryId)) {
    const splitRule = HISTORICAL_COMPOSITE_SPLIT_RULES[queryId] || null;
    const isExplicitHistoricalQuery = Boolean(
      splitRule && (
        (queryStableKey && queryStableKey === splitRule.historicalStableKey)
        || (queryUid && queryUid === splitRule.historicalWebStaffUid)
        || (queryNameNorm && queryNameNorm === splitRule.historicalDepartedNameNorm)
      )
    );
    const activeCompositeSplitRec = !isExplicitHistoricalQuery
      ? list.find((m) => (
          m
          && typeof m === 'object'
          && cleanText(m.staffId || m.staff_id || '', 48).toUpperCase() === queryId
          && cleanText(m.status || '', 48).toUpperCase() === MAPPING_RECORD_STATUS.ACTIVE_VERIFIED
          && m.readOnlyHistory !== true
          && isFounderApprovedCompositeActiveSplit(m)
          && (!queryEmail || collectRowEmails(m).includes(queryEmail))
          && (!queryNameNorm || queryNameNorm === splitRule?.approvedActiveNameNorm)
        )) || null
      : null;

    if (!activeCompositeSplitRec) {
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
  }

  const matched = [];
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const mSid = cleanText(m.staffId || m.staff_id || '', 48).toUpperCase();
    const mHistCode = cleanText(m.historicalCashflowCode || m.legacyCashflowCode || '', 48).toUpperCase();
    const mUid = cleanText(m.webStaffUid || '', 80);
    const mStableKey = cleanText(m.stableKey || '', 64).toUpperCase();
    const mEmails = collectRowEmails(m);

    const hitByEmail = Boolean(queryEmail && mEmails.includes(queryEmail));
    const hitById = Boolean(queryId && (mSid === queryId || mHistCode === queryId));
    const hitByUid = Boolean(queryUid && mUid && mUid === queryUid);
    const hitByStableKey = Boolean(queryStableKey && mStableKey && mStableKey === queryStableKey);

    if (hitByEmail || hitById || hitByUid || hitByStableKey) {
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

  const isTargetingHistoricalSplit = Boolean(
    matched.some((m) => {
      const mSid = cleanText(m.staffId || m.staff_id || '', 48).toUpperCase();
      const splitRule = HISTORICAL_COMPOSITE_SPLIT_RULES[mSid];
      if (!splitRule) return false;
      return (
        (queryStableKey && queryStableKey === splitRule.historicalStableKey)
        || (queryUid && queryUid === splitRule.historicalWebStaffUid)
        || (queryNameNorm && queryNameNorm === splitRule.historicalDepartedNameNorm)
      );
    })
  );

  const rec = isTargetingHistoricalSplit
    ? (matched.find(
        (m) => cleanText(m.status || '', 48).toUpperCase() === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED
          || m.readOnlyHistory === true
      ) || matched[0])
    : (matched.find(
        (m) => cleanText(m.status || '', 48).toUpperCase() === MAPPING_RECORD_STATUS.ACTIVE_VERIFIED
          && m.readOnlyHistory !== true
          && isFounderApprovedCompositeActiveSplit(m)
          && (!queryEmail || collectRowEmails(m).includes(queryEmail))
      ) || matched[0]);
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

  if (rec.crossTabStatusConflict === true) {
    return {
      ok: false,
      allowed: false,
      canGrantPermission: false,
      status: MAPPING_RECORD_STATUS.CONFLICT_CROSS_TAB_STATUS,
      reasonCode: MAPPING_CONFLICT_CODES.CROSS_TAB_STATUS_CONFLICT,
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

const ACTIVE_EMPLOYMENT_TOKENS = new Set([
  'active',
  'working',
  'dang lam',
  'dang lam viec',
  'lam viec',
  'chinh thuc',
  'thu viec',
  'onboard',
  'hoat dong'
]);

const PAUSED_EMPLOYMENT_TOKENS = new Set([
  'paused',
  'tam nghi',
  'tam ngung',
  'nghi tam',
  'suspend',
  'suspended'
]);

const DEPARTED_EMPLOYMENT_TOKENS = new Set([
  'departed',
  'inactive',
  'nghi',
  'da nghi',
  'nghi viec',
  'da nghi viec',
  'offboard',
  'resigned',
  'left',
  'ngung hoat dong',
  'revoked'
]);

/**
 * Pure employment-status bucketer (0% hardcoded staff IDs):
 * Maps Vietnamese/English status text into 'active' | 'paused' | 'departed' | ''.
 */
export function normalizeEmploymentStatusBucket(rawStatus) {
  if (rawStatus === null || rawStatus === undefined) return '';
  const folded = foldStaffNameNorm(rawStatus);
  if (!folded) return '';
  if (PAUSED_EMPLOYMENT_TOKENS.has(folded) || folded.includes('tam nghi') || folded.includes('tam ngung')) {
    return 'paused';
  }
  if (
    DEPARTED_EMPLOYMENT_TOKENS.has(folded)
    || folded.includes('da nghi')
    || folded.includes('nghi viec')
    || folded === 'departed'
    || folded === 'inactive'
    || folded === 'resigned'
    || folded === 'revoked'
  ) {
    return 'departed';
  }
  if (
    ACTIVE_EMPLOYMENT_TOKENS.has(folded)
    || folded.includes('dang lam')
    || folded === 'active'
    || folded === 'working'
  ) {
    return 'active';
  }
  return '';
}

function collectNormalizedRecordEmails(row = {}) {
  const out = [];
  const push = (val) => {
    const clean = normalizeMappingEmail(val);
    if (clean && !out.includes(clean)) out.push(clean);
  };
  push(row.klvEmail);
  push(row.loginEmail);
  push(row.email);
  push(row.companyEmail);
  push(row.workEmail);
  push(row.verifiedWorkEmail);
  push(row.supportEmail);
  if (Array.isArray(row.linkedEmails)) {
    for (const item of row.linkedEmails) push(item);
  }
  if (Array.isArray(row.emails)) {
    for (const item of row.emails) push(item);
  }
  return out;
}

function isFrozenHistoricalEntry(row = {}) {
  if (!row || typeof row !== 'object') return false;
  const stableKey = cleanText(row.stableKey ?? row.AK ?? row.colAK ?? '', 80).toUpperCase();
  const sid = cleanText(row.staffId ?? row.staff_id ?? row.T ?? '', 48).toUpperCase();
  return Boolean(
    row.isFrozenHist === true
    || row.readOnlyHistory === true
    || row.isHistoricalDeparted === true
    || /^HIST:/i.test(stableKey)
    || /^HIST:/i.test(sid)
  );
}

/**
 * Resolve 2026 historical staff code vs canonical current staff code strictly by code/email (NEVER by name!).
 * Supports renumbered 2026 codes (e.g. NV019 -> NV018, NV021 -> NV022) and CF2026_* aliases while
 * guaranteeing preserve2026LedgerUntouched=true, allowAutoMerge=false, and ACTIVE_VERIFIED gate for M03.
 */
export function resolveHistorical2026StaffMapping(query, mappings = [], opts = {}) {
  const list = Array.isArray(mappings) ? mappings : [];
  const preferHistorical2026 = Boolean(
    opts?.preferHistorical2026 === true
    || Number(opts?.sourceYear) === 2026
    || String(opts?.sourceYear || '').trim() === '2026'
  );

  let rawCode = '';
  let historicalCodeInput = '';
  let queryEmail = '';
  let hasNameOnly = false;

  if (query && typeof query === 'object') {
    historicalCodeInput = cleanText(
      query.legacy2026StaffId ?? query.historicalCashflowCode ?? query.historicalCode ?? '',
      48
    ).toUpperCase();
    rawCode = cleanText(query.staffId ?? query.staff_id ?? query.code ?? '', 48).toUpperCase();
    queryEmail = normalizeMappingEmail(
      query.email ?? query.klvEmail ?? query.companyEmail ?? query.workEmail ?? query.supportEmail ?? ''
    );
    const suppliedName = cleanText(query.fullName ?? query.staffName ?? query.name ?? '', 120);
    if (!historicalCodeInput && !rawCode && !queryEmail && suppliedName) {
      hasNameOnly = true;
    }
  } else {
    const raw = cleanText(query || '', 160);
    if (raw.includes('@')) {
      queryEmail = normalizeMappingEmail(raw);
    } else if (raw) {
      if (STAFF_ID_CANONICAL_REGEX.test(raw.toUpperCase()) || /^[A-Z0-9_:-]{3,48}$/.test(raw.toUpperCase())) {
        rawCode = raw.toUpperCase();
      } else {
        hasNameOnly = true;
      }
    }
  }

  if (hasNameOnly) {
    return {
      ok: false,
      allowed: false,
      isActiveVerified: false,
      crossTabStatusConflict: false,
      conflict: false,
      matchedBy: null,
      reasonCode: MAPPING_CONFLICT_CODES.NAME_ONLY_MATCH_FORBIDDEN,
      historicalCode: '',
      canonicalStaffId: '',
      webStaffUid: '',
      email: '',
      isHistoricalRemapped: false,
      preserve2026LedgerUntouched: true,
      allowAutoMerge: false,
      record: null
    };
  }

  const lookupCode = historicalCodeInput || rawCode;
  if (!lookupCode && !queryEmail) {
    return {
      ok: false,
      allowed: false,
      isActiveVerified: false,
      crossTabStatusConflict: false,
      conflict: false,
      matchedBy: null,
      reasonCode: 'EMPTY_IDENTITY_QUERY',
      historicalCode: '',
      canonicalStaffId: '',
      webStaffUid: '',
      email: '',
      isHistoricalRemapped: false,
      preserve2026LedgerUntouched: true,
      allowAutoMerge: false,
      record: null
    };
  }

  // Index aliases and active records strictly by code/email (0 name indexing!)
  const aliasByHistoricalCode = new Map();
  const activeRecordsByStaffId = new Map();
  const activeRecordsByEmail = new Map();

  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const st = cleanText(m.status || '', 48).toUpperCase();
    if (st === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS || isRowMarkedHistoricalCashflowAlias(m)) {
      const codes = [
        cleanText(m.legacy2026StaffId || '', 48).toUpperCase(),
        cleanText(m.historicalCashflowCode || '', 48).toUpperCase(),
        cleanText(m.legacyCashflowCode || '', 48).toUpperCase(),
        cleanText(m.staffId || '', 48).toUpperCase()
      ].filter(Boolean);
      for (const c of codes) {
        if (!aliasByHistoricalCode.has(c)) aliasByHistoricalCode.set(c, m);
      }
      continue;
    }
    const sid = normalizeCanonicalStaffId(m.staffId || m.staff_id || '');
    if (!sid || isFrozenHistoricalEntry(m) || st === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED) {
      continue;
    }
    activeRecordsByStaffId.set(sid, m);
    for (const em of collectNormalizedRecordEmails(m)) {
      if (!activeRecordsByEmail.has(em)) activeRecordsByEmail.set(em, []);
      activeRecordsByEmail.get(em).push(m);
    }
  }

  // Step 1: Resolve email identity if email is provided
  let emailResolved = null;
  if (queryEmail) {
    const emailHits = activeRecordsByEmail.get(queryEmail) || [];
    const distinctSids = new Set(emailHits.map((r) => normalizeCanonicalStaffId(r.staffId || '')).filter(Boolean));
    if (distinctSids.size > 1) {
      return {
        ok: false,
        allowed: false,
        isActiveVerified: false,
        crossTabStatusConflict: false,
        conflict: true,
        matchedBy: 'email',
        reasonCode: MAPPING_CONFLICT_CODES.DUPLICATE_EMAIL_CONFLICT,
        historicalCode: historicalCodeInput || rawCode,
        canonicalStaffId: '',
        webStaffUid: '',
        email: queryEmail,
        isHistoricalRemapped: false,
        preserve2026LedgerUntouched: true,
        allowAutoMerge: false,
        record: null
      };
    }
    if (emailHits.length === 1) {
      emailResolved = emailHits[0];
    }
  }

  // Step 2: Check 2026 historical alias table when historical code supplied or preferHistorical2026=true
  const aliasRec = lookupCode ? (aliasByHistoricalCode.get(lookupCode) || null) : null;
  const directActiveRec = lookupCode ? (activeRecordsByStaffId.get(lookupCode) || null) : null;
  const wantsAliasResolution = Boolean(
    aliasRec
    && (Boolean(historicalCodeInput) || preferHistorical2026 || !directActiveRec)
  );

  // Ambiguous renumbered code without sourceYear=2026 and without disambiguating email
  if (aliasRec && directActiveRec && !historicalCodeInput && !preferHistorical2026 && !queryEmail) {
    const targetRef = normalizeCanonicalStaffId(aliasRec.referenceCurrentStaffId || '');
    if (targetRef && targetRef !== lookupCode) {
      return {
        ok: false,
        allowed: false,
        isActiveVerified: false,
        crossTabStatusConflict: false,
        conflict: true,
        matchedBy: null,
        reasonCode: MAPPING_CONFLICT_CODES.LEGACY_2026_CODE_COLLISION,
        historicalCode: lookupCode,
        canonicalStaffId: '',
        candidateCurrentStaffIds: [lookupCode, targetRef].sort(),
        webStaffUid: '',
        email: '',
        isHistoricalRemapped: false,
        preserve2026LedgerUntouched: true,
        allowAutoMerge: false,
        record: null
      };
    }
  }

  if (wantsAliasResolution && aliasRec) {
    const targetSid = normalizeCanonicalStaffId(
      aliasRec.referenceCurrentStaffId || aliasRec.linkedCurrentStaffId || aliasRec.currentStaffId || ''
    );
    if (!targetSid) {
      return {
        ok: false,
        allowed: false,
        isActiveVerified: false,
        crossTabStatusConflict: false,
        conflict: false,
        matchedBy: 'historical_code',
        reasonCode: MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_CASHFLOW_ALIAS,
        historicalCode: lookupCode,
        canonicalStaffId: '',
        webStaffUid: cleanText(aliasRec.webStaffUid || '', 80),
        email: queryEmail,
        isHistoricalRemapped: false,
        preserve2026LedgerUntouched: true,
        allowAutoMerge: false,
        record: aliasRec
      };
    }

    // Cross-check email vs alias target when email is also supplied
    if (emailResolved) {
      const emailSid = normalizeCanonicalStaffId(emailResolved.staffId || '');
      if (emailSid && emailSid !== targetSid) {
        return {
          ok: false,
          allowed: false,
          isActiveVerified: false,
          crossTabStatusConflict: false,
          conflict: true,
          matchedBy: 'historical_code_vs_email',
          reasonCode: MAPPING_CONFLICT_CODES.LEGACY_2026_CODE_COLLISION,
          historicalCode: lookupCode,
          canonicalStaffId: '',
          expectedAliasTargetStaffId: targetSid,
          emailMatchedStaffId: emailSid,
          webStaffUid: '',
          email: queryEmail,
          isHistoricalRemapped: false,
          preserve2026LedgerUntouched: true,
          allowAutoMerge: false,
          record: null
        };
      }
    }

    const targetVerified = resolveVerifiedStaffIdentity({ staffId: targetSid, email: queryEmail }, list);
    return {
      ok: targetVerified.ok,
      allowed: targetVerified.allowed,
      isActiveVerified: targetVerified.ok && targetVerified.status === MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
      crossTabStatusConflict: targetVerified.status === MAPPING_RECORD_STATUS.CONFLICT_CROSS_TAB_STATUS,
      conflict: !targetVerified.ok && String(targetVerified.status || '').startsWith('CONFLICT_'),
      matchedBy: queryEmail ? 'historical_code+email' : 'historical_code',
      reasonCode: targetVerified.reasonCode,
      status: targetVerified.status,
      historicalCode: lookupCode,
      canonicalStaffId: targetSid,
      webStaffUid: targetVerified.webStaffUid || '',
      email: targetVerified.email || queryEmail,
      isHistoricalRemapped: true,
      preserve2026LedgerUntouched: true,
      allowAutoMerge: false,
      aliasRecord: aliasRec,
      record: targetVerified.record
    };
  }

  // Step 3: Direct canonical lookup strictly by email or staffId
  if (emailResolved && lookupCode) {
    const emailSid = normalizeCanonicalStaffId(emailResolved.staffId || '');
    if (emailSid && emailSid !== lookupCode) {
      return {
        ok: false,
        allowed: false,
        isActiveVerified: false,
        crossTabStatusConflict: false,
        conflict: true,
        matchedBy: 'staffId_vs_email',
        reasonCode: MAPPING_CONFLICT_CODES.LEGACY_2026_CODE_COLLISION,
        historicalCode: '',
        canonicalStaffId: '',
        staffIdMatched: lookupCode,
        emailMatchedStaffId: emailSid,
        webStaffUid: '',
        email: queryEmail,
        isHistoricalRemapped: false,
        preserve2026LedgerUntouched: true,
        allowAutoMerge: false,
        record: null
      };
    }
  }

  const direct = resolveVerifiedStaffIdentity(
    emailResolved ? { email: queryEmail } : { staffId: lookupCode, email: queryEmail },
    list
  );
  return {
    ok: direct.ok,
    allowed: direct.allowed,
    isActiveVerified: direct.ok && direct.status === MAPPING_RECORD_STATUS.ACTIVE_VERIFIED,
    crossTabStatusConflict: direct.status === MAPPING_RECORD_STATUS.CONFLICT_CROSS_TAB_STATUS,
    conflict: !direct.ok && String(direct.status || '').startsWith('CONFLICT_'),
    matchedBy: emailResolved ? 'email' : (lookupCode ? 'staffId' : null),
    reasonCode: direct.reasonCode,
    status: direct.status,
    historicalCode: '',
    canonicalStaffId: direct.staffId || '',
    webStaffUid: direct.webStaffUid || '',
    email: direct.email || queryEmail,
    isHistoricalRemapped: false,
    preserve2026LedgerUntouched: true,
    allowAutoMerge: false,
    record: direct.record
  };
}

const SHEET_COL_AI_EXPLICIT_CONFLICT_RE =
  /(?:\b(?:lech|xung dot|mau thuan|sai lech)\s+(?:trang thai|cheo tab|giua cac tab|voi tab)\b|\b(?:lech|xung dot|mau thuan)\b[^.;|\r\n]{0,40}\b(?:trang thai|cheo tab|da nghi|tam nghi|dang lam|cach tinh hoa hong|phan quyen)\b|\btrang thai\b[^.;|\r\n]{0,30}\b(?:lech|xung dot|mau thuan|khong khop|khac nhau|khac voi)\b|\b(?:cross[\s_-]?tab[\s_-]?status|status[\s_-]?conflict|status[\s_-]?mismatch)\b)/;

const SHEET_COL_AI_NEGATED_RE =
  /\b(?:khong|ko|chua)\s+(?:co\s+)?(?:loi|lech|xung dot|mau thuan|sai lech)\b/;

const SHEET_COL_AI_CONFLICT_RE = SHEET_COL_AI_EXPLICIT_CONFLICT_RE;

/**
 * Strict Column AI cross-tab employment status conflict check.
 * Returns true ONLY for genuine cross-tab working/departed/paused status conflicts
 * (never for benign notes like "OK", "Đã đối soát", "Không có lỗi", "Thiếu SĐT").
 */
export function isCrossTabStatusConflictNote(rawText) {
  const str = String(rawText ?? '').trim();
  if (!str) return false;
  const fullFolded = foldStaffNameNorm(str);
  if (!fullFolded) return false;

  const hasWorking = /\bdang lam\b/.test(fullFolded);
  const hasDeparted = /\b(?:da nghi|nghi viec)\b/.test(fullFolded);
  const hasPaused = /\btam nghi\b/.test(fullFolded);
  if ((hasWorking && (hasDeparted || hasPaused)) || (hasDeparted && hasPaused)) {
    return true;
  }

  const clauses = str.split(/[;\r\n|]+/).map((c) => foldStaffNameNorm(c)).filter(Boolean);
  for (const clause of clauses) {
    if (SHEET_COL_AI_NEGATED_RE.test(clause)) continue;
    if (SHEET_COL_AI_CONFLICT_RE.test(clause)) return true;
  }
  return false;
}

function indexReferenceRowsByCodeAndEmail(rows = []) {
  const byStaffId = new Map();
  const byEmail = new Map();
  const emailOwners = new Map();

  for (const row of (Array.isArray(rows) ? rows : [])) {
    if (!row || typeof row !== 'object') continue;
    if (isFrozenHistoricalEntry(row)) continue;
    const sid = normalizeCanonicalStaffId(
      row.staffId ?? row.staff_id ?? row.maNV ?? row.maNv ?? row.T ?? ''
    );
    if (sid && !byStaffId.has(sid)) {
      byStaffId.set(sid, row);
    }
    for (const em of collectNormalizedRecordEmails(row)) {
      if (!emailOwners.has(em)) emailOwners.set(em, new Set());
      emailOwners.get(em).add(sid || `anon:${byEmail.size}`);
      if (!byEmail.has(em)) byEmail.set(em, row);
    }
  }
  // Remove ambiguous emails owned by >1 staffId so email fallback NEVER cross-matches!
  for (const [em, owners] of emailOwners.entries()) {
    if (owners.size > 1) byEmail.delete(em);
  }
  return { byStaffId, byEmail };
}

function findReferenceRowByCodeOrEmail(pqRow, idxObj) {
  const sid = normalizeCanonicalStaffId(pqRow?.staffId ?? pqRow?.T ?? '');
  if (sid && idxObj.byStaffId.has(sid)) {
    return { row: idxObj.byStaffId.get(sid), matchedBy: 'staffId' };
  }
  for (const em of collectNormalizedRecordEmails(pqRow)) {
    const candidate = idxObj.byEmail.get(em);
    if (!candidate) continue;
    const candSid = normalizeCanonicalStaffId(candidate.staffId ?? candidate.staff_id ?? '');
    // Never match across differing canonical staffIds!
    if (sid && candSid && candSid !== sid) continue;
    return { row: candidate, matchedBy: 'email' };
  }
  return { row: null, matchedBy: '' };
}

function resolvePeriodStartIsoSimple(periodYm) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(periodYm || '').trim());
  if (!m) return '';
  return `${m[1]}-${m[2]}-01`;
}

/**
 * Pure cross-tab staff status conflict detector (0% hardcoded staff IDs — Thẻ 32 M03/M07):
 * Compares PHÂN QUYỀN Column E against:
 *   - PHÂN QUYỀN Column AI (reconcileErrors)
 *   - NHÂN SỰ & PHÂN QUYỀN / THÔNG TIN (hrRows / nhanSuRows / thongTinRows, ONLY when explicit status present)
 *   - Cách tính hoa hồng / THONG_SO_HOA_HONG_2027 (commissionRows / commissionPolicies)
 *   - ops_staff_identity_mapping (identityMappings — verifies ACTIVE_VERIFIED & flags conflicts)
 * Matches STRICTLY by canonical staffId (Col T) or unique verified email (NEVER by name!).
 */
export function detectCrossTabStatusConflictsForStaff(pqRows = [], referenceSources = {}) {
  const rows = Array.isArray(pqRows) ? pqRows : [];
  const src = referenceSources && typeof referenceSources === 'object' ? referenceSources : {};
  const hrList = [
    ...(Array.isArray(src.hrRows) ? src.hrRows : []),
    ...(Array.isArray(src.nhanSuRows) ? src.nhanSuRows : []),
    ...(Array.isArray(src.thongTinRows) ? src.thongTinRows : [])
  ];
  const commList = [
    ...(Array.isArray(src.commissionRows) ? src.commissionRows : []),
    ...(Array.isArray(src.commissionPolicies) ? src.commissionPolicies : [])
  ];
  const mappingList = Array.isArray(src.identityMappings) ? src.identityMappings : [];
  const periodStartIso = resolvePeriodStartIsoSimple(src.periodYm || '');

  const hrIdx = indexReferenceRowsByCodeAndEmail(hrList);
  const commIdx = indexReferenceRowsByCodeAndEmail(commList);
  const mappingIdx = indexReferenceRowsByCodeAndEmail(mappingList);

  const byStaffId = {};
  const byRowIndex = {};
  const conflicts = [];
  const enrichedRows = [];

  for (let i = 0; i < rows.length; i += 1) {
    const pq = rows[i];
    if (!pq || typeof pq !== 'object') continue;
    const sid = normalizeCanonicalStaffId(pq.staffId ?? pq.T ?? '') || cleanText(pq.staffId ?? pq.T ?? '', 48).toUpperCase();
    const isFrozen = isFrozenHistoricalEntry(pq);
    const pqStatusRaw = cleanText(pq.status ?? pq.E ?? pq.employmentStatus ?? '', 80);
    const pqBucket = normalizeEmploymentStatusBucket(pqStatusRaw || pq.employmentStatus || '');

    const existingErrsRaw = Array.isArray(pq.reconcileErrorList)
      ? pq.reconcileErrorList
      : (Array.isArray(pq.reconcileErrors)
          ? pq.reconcileErrors
          : (cleanText(pq.reconcileErrors || '', 400) ? [cleanText(pq.reconcileErrors, 400)] : []));
    const errorSet = new Set(existingErrsRaw.map((x) => cleanText(x, 300)).filter(Boolean));
    const rowConflicts = [];
    let hasCrossTabConflict = pq.crossTabStatusConflict === true;

    // 1. Check Column AI (reconcileErrors on PHÂN QUYỀN itself — ONLY genuine cross-tab status conflicts)
    for (const errText of errorSet) {
      if (isCrossTabStatusConflictNote(errText)) {
        hasCrossTabConflict = true;
        rowConflicts.push({
          code: 'SHEET_COL_AI_STATUS_CONFLICT',
          sourceTab: 'PHÂN QUYỀN',
          detail: errText,
          phanQuyenStatus: pqStatusRaw || pqBucket,
          phanQuyenBucket: pqBucket
        });
      }
    }

    // 2. Check against NHÂN SỰ & PHÂN QUYỀN / THÔNG TIN (ONLY when explicit status exists, never frozen hist)
    if (!isFrozen && hrList.length > 0) {
      const { row: hrMatch, matchedBy } = findReferenceRowByCodeOrEmail(pq, hrIdx);
      if (hrMatch && hrMatch.hasExplicitStatus !== false) {
        const hrStatusRaw = cleanText(hrMatch.status ?? hrMatch.employmentStatus ?? '', 80);
        const hrBucket = normalizeEmploymentStatusBucket(hrStatusRaw);
        if (hrStatusRaw && hrBucket && pqBucket && hrBucket !== pqBucket) {
          hasCrossTabConflict = true;
          const msg = `Lech trang thai cheo tab [PHAN QUYEN: ${pqStatusRaw || pqBucket} vs NHAN SU: ${hrStatusRaw}]`;
          errorSet.add(msg);
          rowConflicts.push({
            code: 'CROSS_TAB_HR_STATUS_MISMATCH',
            sourceTab: 'NHÂN SỰ & PHÂN QUYỀN',
            matchedBy,
            phanQuyenStatus: pqStatusRaw || pqBucket,
            phanQuyenBucket: pqBucket,
            referenceStatus: hrStatusRaw,
            referenceBucket: hrBucket,
            detail: msg
          });
        }
      }
    }

    // 3. Check against Cách tính hoa hồng / THONG_SO_HOA_HONG_2027
    if (!isFrozen && commList.length > 0) {
      const { row: commMatch, matchedBy } = findReferenceRowByCodeOrEmail(pq, commIdx);
      if (commMatch) {
        const commStatusRaw = cleanText(
          commMatch.statusInCommissionSheet ?? commMatch.employmentStatus ?? commMatch.staffStatus ?? '',
          80
        );
        const commBucket = normalizeEmploymentStatusBucket(commStatusRaw);
        if (commStatusRaw && commBucket && pqBucket && commBucket !== pqBucket) {
          hasCrossTabConflict = true;
          const msg = `Lech trang thai cheo tab [PHAN QUYEN: ${pqStatusRaw || pqBucket} vs Cach tinh hoa hong: ${commStatusRaw}]`;
          errorSet.add(msg);
          rowConflicts.push({
            code: 'CROSS_TAB_COMMISSION_STATUS_MISMATCH',
            sourceTab: 'Cách tính hoa hồng',
            matchedBy,
            phanQuyenStatus: pqStatusRaw || pqBucket,
            phanQuyenBucket: pqBucket,
            referenceStatus: commStatusRaw,
            referenceBucket: commBucket,
            detail: msg
          });
        }

        const exc = cleanText(commMatch.exceptionCode ?? commMatch.exception_code ?? '', 48).toUpperCase();
        const ruleSt = cleanText(commMatch.ruleStatus ?? commMatch.status ?? '', 48).toUpperCase();
        const effTo = cleanText(commMatch.effectiveTo ?? commMatch.effective_to ?? '', 20).slice(0, 10);
        const isExpiredForPeriod = Boolean(periodStartIso && effTo && effTo < periodStartIso);
        const isUnapprovedPolicy = Boolean(
          commMatch.crossTabStatusConflict === true
          || commMatch.approved === false
          || exc === 'PENDING_APPROVAL'
          || exc === 'UNAPPROVED'
          || ruleSt === 'CONFLICT'
        );
        if (pqBucket === 'active' && (isUnapprovedPolicy || isExpiredForPeriod)) {
          hasCrossTabConflict = true;
          const reasonTag = isExpiredForPeriod ? `het hieu luc (${effTo})` : (exc || ruleSt || 'chua duyet');
          const msg = `Xung dot cheo tab [PHAN QUYEN: ${pqStatusRaw || 'DANG LAM'} vs Cach tinh hoa hong: ${reasonTag}]`;
          errorSet.add(msg);
          rowConflicts.push({
            code: isExpiredForPeriod ? 'CROSS_TAB_COMMISSION_POLICY_EXPIRED' : 'CROSS_TAB_COMMISSION_POLICY_CONFLICT',
            sourceTab: 'Cách tính hoa hồng',
            matchedBy,
            phanQuyenStatus: pqStatusRaw || pqBucket,
            phanQuyenBucket: pqBucket,
            referenceStatus: reasonTag,
            detail: msg
          });
        }
      }
    }

    // 4. Check against ops_staff_identity_mapping (ACTIVE_VERIFIED check)
    let identityMappingStatus = cleanText(pq.identityMappingStatus || '', 48).toUpperCase();
    let isActiveVerified = null;
    if (!isFrozen && mappingList.length > 0) {
      const { row: mpMatch, matchedBy } = findReferenceRowByCodeOrEmail(pq, mappingIdx);
      if (mpMatch) {
        identityMappingStatus = cleanText(mpMatch.status || '', 48).toUpperCase();
        const verified = resolveVerifiedStaffIdentity(
          { staffId: sid, email: collectNormalizedRecordEmails(pq)[0] || '' },
          mappingList
        );
        isActiveVerified = verified.ok && verified.status === MAPPING_RECORD_STATUS.ACTIVE_VERIFIED;
        if (pqBucket === 'active' && !isActiveVerified) {
          const isStatusConflict = identityMappingStatus === MAPPING_RECORD_STATUS.CONFLICT_CROSS_TAB_STATUS
            || identityMappingStatus === MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED
            || identityMappingStatus === MAPPING_RECORD_STATUS.CONFLICT_REASSIGNED_HISTORICAL
            || mpMatch.crossTabStatusConflict === true;
          if (isStatusConflict) {
            hasCrossTabConflict = true;
          }
          const msg = `Danh tinh chua ACTIVE_VERIFIED (${identityMappingStatus || verified.reasonCode})`;
          errorSet.add(msg);
          rowConflicts.push({
            code: isStatusConflict ? 'IDENTITY_MAPPING_STATUS_CONFLICT' : 'IDENTITY_MAPPING_NOT_ACTIVE_VERIFIED',
            sourceTab: STAFF_IDENTITY_MAPPING_COLLECTION,
            matchedBy,
            identityMappingStatus: identityMappingStatus || verified.reasonCode,
            detail: msg
          });
        }
      }
    }

    const reconcileErrorList = Array.from(errorSet);
    const reconcileErrors = reconcileErrorList.join(' | ');
    const summaryEntry = {
      staffId: sid,
      rowIndex: i,
      sheetRowNumber: pq.sheetRowNumber || pq.rowNumber || null,
      crossTabStatusConflict: hasCrossTabConflict,
      conflicts: rowConflicts,
      reconcileErrorList,
      reconcileErrors,
      identityMappingStatus,
      isActiveVerified
    };

    if (sid) byStaffId[sid] = summaryEntry;
    byRowIndex[i] = summaryEntry;
    if (hasCrossTabConflict) {
      conflicts.push(summaryEntry);
    }

    enrichedRows.push({
      ...pq,
      crossTabStatusConflict: hasCrossTabConflict,
      crossTabStatusConflicts: rowConflicts,
      reconcileErrorList,
      reconcileErrors,
      ...(identityMappingStatus ? { identityMappingStatus } : {}),
      ...(isActiveVerified !== null ? { isActiveVerified } : {})
    });
  }

  return {
    byStaffId,
    byRowIndex,
    conflicts,
    conflictCount: conflicts.length,
    enrichedRows
  };
}

/**
 * Single-staff identity & cross-tab conflict evaluator for M03 KPI Gate 2 (0% hardcode):
 * Checks canonical staffId, ACTIVE_VERIFIED status in ops_staff_identity_mapping (strictly by code/email),
 * and cross-tab status consistency against PHÂN QUYỀN / NHÂN SỰ / Cách tính hoa hồng.
 */
export function evaluateStaffIdentityForM03Kpi(staffProfile = {}, mappings = [], referenceStatusSources = {}) {
  const prof = staffProfile && typeof staffProfile === 'object' ? staffProfile : {};
  const sid = normalizeCanonicalStaffId(prof.staffId ?? prof.T ?? '');
  const isFrozen = isFrozenHistoricalEntry(prof);
  const emails = collectNormalizedRecordEmails(prof);

  if (!sid || isFrozen) {
    return {
      staffId: sid || cleanText(prof.staffId || prof.stableKey || '', 48).toUpperCase(),
      isActiveVerified: false,
      identityMappingStatus: isFrozen ? MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED : MAPPING_RECORD_STATUS.INVALID_STAFF_ID_FORMAT,
      crossTabStatusConflict: false,
      hasReconcileErrors: false,
      reconcileErrors: [],
      conflictCodes: [isFrozen ? MAPPING_RECORD_STATUS.LOCKED_HISTORICAL_DEPARTED : MAPPING_CONFLICT_CODES.INVALID_STAFF_ID_FORMAT],
      eligibleForKpiGate2: false
    };
  }

  const crossCheck = detectCrossTabStatusConflictsForStaff([prof], {
    ...referenceStatusSources,
    identityMappings: Array.isArray(mappings) ? mappings : []
  });
  const enriched = crossCheck.enrichedRows[0] || {};
  const conflictCodes = (enriched.crossTabStatusConflicts || []).map((c) => c.code).filter(Boolean);

  let isActiveVerified = true;
  let identityMappingStatus = enriched.identityMappingStatus || '';
  if (Array.isArray(mappings) && mappings.length > 0) {
    const resolved = resolveHistorical2026StaffMapping(
      { staffId: sid, email: emails[0] || '' },
      mappings,
      { preferHistorical2026: false }
    );
    isActiveVerified = resolved.isActiveVerified === true;
    identityMappingStatus = resolved.status || resolved.reasonCode || identityMappingStatus;
    if (!isActiveVerified && resolved.reasonCode && !conflictCodes.includes(resolved.reasonCode)) {
      conflictCodes.push(resolved.reasonCode);
    }
  }

  const reconcileErrors = Array.isArray(enriched.reconcileErrorList) ? enriched.reconcileErrorList : [];
  const crossTabStatusConflict = Boolean(
    enriched.crossTabStatusConflict === true
    || identityMappingStatus === MAPPING_RECORD_STATUS.CONFLICT_CROSS_TAB_STATUS
  );
  const hasReconcileErrors = reconcileErrors.length > 0;
  const eligibleForKpiGate2 = Boolean(isActiveVerified && !crossTabStatusConflict && !hasReconcileErrors);

  return {
    staffId: sid,
    isActiveVerified,
    identityMappingStatus: identityMappingStatus || (isActiveVerified ? MAPPING_RECORD_STATUS.ACTIVE_VERIFIED : ''),
    crossTabStatusConflict,
    hasReconcileErrors,
    reconcileErrors,
    conflictCodes,
    eligibleForKpiGate2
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
