/**
 * Times Travel CTV v6.8.4 — Internal Staff Directory, 4-Bucket HR Import & Pilot-Safe Login Lock API (functions/api/ops-staff.js)
 * Actions:
 *   - list: list ops_staff_profiles filtered by dataEnv, merged with ops_account_locks/{env}_registry
 *   - detail: get single ops_staff_profiles/{staffId} merged with lock status
 *   - upsert: create/update staff profile with immutable NV001..NV999 -> NV1000 counter (globalScope: true)
 *   - preview_import: classify HR import rows into 4 exact buckets (keep_code, issue_new, update_profile, needs_reconcile)
 *   - commit_import: commit safe buckets ONLY (STRICTLY skips needs_reconcile; never auto-merges/overwrites/grants permissions)
 *   - lock_login / unlock_login: Pilot dummy-only safety guard, blocks self/Founder lock, warns 409 on shared accounts,
 *     never mutates external Google auth accounts on Pilot, updates ops_account_locks/{env}_registry + minIatSec & invalidates Edge cache immediately.
 * Security & Privacy:
 *   - Rejects unauthorized callers with 401/403 (OPS_STAFF_FORBIDDEN if !actor.canViewStaff)
 *   - Always strips raw source spreadsheet links (sourceSheetUrl, driveFileUrl, rawImportLink)
 *   - Omits sensitive HR fields (cccd, idCardNumber, personalPhone, salary, bankAccountNumber, sensitiveNotes) at API level
 *     whenever !actor.canViewStaffSensitive
 */
import {
  EXPLICIT_STAFF_REFERRAL_CODE7_BY_EMAIL,
  deriveStaffCodeFromEmail,
  invalidateAccountLockCache,
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  cleanOpsDocId,
  formatCanonicalBranchCode,
  formatStaffInternalId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  SUPER_ADMIN_EMAIL,
  allocatePaddedCounterInTx,
  appendOpsAuditInTx,
  fsDocName,
  fsDrainCollection,
  fsGetDoc,
  loadOpsSystemConfig,
  resolveOpsActor,
  runFirestoreTransaction
} from '../_lib/opsFirestore.js';

const FOUNDER_EMAILS = new Set([
  SUPER_ADMIN_EMAIL.toLowerCase(),
  'founder@timestravel.vn'
]);

const STRIPPED_SOURCE_LINK_KEYS = Object.freeze([
  'sourceSheetUrl',
  'driveFileUrl',
  'rawImportLink',
  'sourceUrl',
  'sheetUrl',
  'rawSheetLink'
]);

const SENSITIVE_STAFF_KEYS = Object.freeze([
  'cccd',
  'idCardNumber',
  'personalPhone',
  'salary',
  'bankAccountNumber',
  'sensitiveNotes'
]);

const GENERIC_SHARED_LOCAL_PARTS = new Set([
  'info',
  'booking',
  'bookings',
  'sale',
  'sales',
  'contact',
  'support',
  'hotline',
  'cskh',
  'reservation',
  'reservations',
  'office',
  'general',
  'shared',
  'handover',
  'desk',
  'noreply',
  'no-reply'
]);

const BUCKET_LABELS = Object.freeze({
  keep_code: 'Giữ mã',
  issue_new: 'Cấp mới',
  update_profile: 'Cập nhật hồ sơ',
  needs_reconcile: 'Cần đối soát'
});

const ACTIVE_STATUS_TOKENS = new Set([
  'active',
  'dang lam',
  'dang lam viec',
  'lam viec',
  'chinh thuc',
  'thu viec',
  'working',
  'onboard',
  'hoat dong'
]);

const INACTIVE_STATUS_TOKENS = new Set([
  'inactive',
  'departed',
  'nghi',
  'da nghi',
  'nghi viec',
  'da nghi viec',
  'offboard',
  'resigned',
  'left',
  'tam nghi',
  'revoked'
]);

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin'
  };
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isBasicValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

export function isGenericSharedMailboxEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return false;
  const local = clean.slice(0, atIdx);
  return GENERIC_SHARED_LOCAL_PARTS.has(local);
}

function parseStaffIdNum(staffId) {
  const m = /^NV(\d{3,6})$/i.exec(String(staffId || '').trim());
  return m ? Number(m[1]) : 0;
}

function isValidStaffId(staffId) {
  return /^NV\d{3,6}$/.test(String(staffId || '').trim().toUpperCase());
}

function normalizeEmailArray(primaryEmail, linkedEmails) {
  const seen = new Set();
  const out = [];
  const pushOne = (raw) => {
    const clean = String(raw || '').trim().toLowerCase();
    if (!clean || !isBasicValidEmail(clean) || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  pushOne(primaryEmail);
  if (Array.isArray(linkedEmails)) {
    for (const item of linkedEmails) pushOne(item);
  } else if (typeof linkedEmails === 'string' && linkedEmails.trim()) {
    for (const part of linkedEmails.split(/[,;\n|]+/)) pushOne(part);
  }
  return out;
}

function normalizeUidArray(linkedUids) {
  const seen = new Set();
  const out = [];
  const list = Array.isArray(linkedUids)
    ? linkedUids
    : (typeof linkedUids === 'string' ? linkedUids.split(/[,;\n]+/) : []);
  for (const item of list) {
    const clean = sanitizeOpsText(item || '', 128);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function resolveReferralCode7(email, explicitCode = '') {
  const cleanOverride = sanitizeOpsText(explicitCode || '', 16).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^[A-Z0-9]{7}$/.test(cleanOverride)) return cleanOverride;
  const lower = String(email || '').trim().toLowerCase();
  if (EXPLICIT_STAFF_REFERRAL_CODE7_BY_EMAIL[lower]) {
    return EXPLICIT_STAFF_REFERRAL_CODE7_BY_EMAIL[lower];
  }
  return deriveStaffCodeFromEmail(lower) || '';
}

function parseImportStatus(rawRow) {
  const hasStatusKey = Boolean(
    rawRow
    && (Object.prototype.hasOwnProperty.call(rawRow, 'status')
      || Object.prototype.hasOwnProperty.call(rawRow, 'trangThai'))
  );
  const rawVal = rawRow?.status !== undefined ? rawRow.status : rawRow?.trangThai;
  if (!hasStatusKey) {
    return { valid: true, canonical: 'active', omitted: true, raw: '' };
  }
  if (rawVal === null || rawVal === undefined) {
    return { valid: false, canonical: '', omitted: false, raw: '' };
  }
  const text = String(rawVal).trim();
  if (!text) {
    return { valid: false, canonical: '', omitted: false, raw: '' };
  }
  const folded = foldVi(text);
  if (ACTIVE_STATUS_TOKENS.has(folded)) {
    return { valid: true, canonical: 'active', omitted: false, raw: text };
  }
  if (INACTIVE_STATUS_TOKENS.has(folded)) {
    return { valid: true, canonical: folded === 'departed' || folded.includes('nghi') || folded === 'resigned' || folded === 'left' ? 'departed' : 'inactive', omitted: false, raw: text };
  }
  return { valid: false, canonical: '', omitted: false, raw: text };
}

function extractEmailsFromRawCell(rawEmailVal) {
  const rawStr = String(rawEmailVal ?? '').trim();
  if (!rawStr) return { tokens: [], multipleInCell: false, raw: '' };
  const splitParts = rawStr
    .split(/[,;/|\n\r\t]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const tokens = [];
  for (const part of splitParts) {
    // Also split space-separated emails inside one cell
    const subParts = part.split(/\s+/).map((x) => x.trim()).filter(Boolean);
    for (const sp of subParts) {
      if (sp.includes('@')) tokens.push(sp.toLowerCase());
    }
  }
  const atCount = (rawStr.match(/@/g) || []).length;
  const uniqueTokens = Array.from(new Set(tokens));
  const multipleInCell = atCount > 1 || uniqueTokens.length > 1 || splitParts.length > 1;
  return { tokens: uniqueTokens, multipleInCell, raw: rawStr };
}

function parseBoolStrict(val, defaultVal = false) {
  if (typeof val === 'boolean') return val;
  if (val === null || val === undefined || val === '') return defaultVal;
  const s = String(val).trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'co', 'có'].includes(s)) return true;
  if (['false', '0', 'no', 'n', 'khong', 'không'].includes(s)) return false;
  return defaultVal;
}

function stripForbiddenSourceLinks(obj) {
  const out = { ...(obj && typeof obj === 'object' ? obj : {}) };
  for (const key of STRIPPED_SOURCE_LINK_KEYS) {
    delete out[key];
  }
  return out;
}

/**
 * Pure API-level sanitizer for staff profiles:
 * - ALWAYS strips raw source spreadsheet links (sourceSheetUrl, driveFileUrl, rawImportLink).
 * - When !actor?.canViewStaffSensitive, omits sensitive HR fields BEFORE JSON serialization.
 */
export function sanitizeStaffProfileForActor(profile = {}, actor = {}) {
  const src = profile && typeof profile === 'object' ? profile : {};
  const out = stripForbiddenSourceLinks(src);
  const canViewSensitive = Boolean(actor && actor.canViewStaffSensitive === true);

  if (!canViewSensitive) {
    for (const key of SENSITIVE_STAFF_KEYS) {
      delete out[key];
    }
    out.sensitiveRedacted = true;
  } else {
    out.sensitiveRedacted = false;
  }

  return out;
}

/**
 * Pure 4-bucket HR import classifier (Issue #10):
 *   - keep_code (Giữ mã): valid unique NVxxx matching existing profile with no changes (or clean preserved NVxxx on initial seed)
 *   - issue_new (Cấp mới): clean new staff row without NVxxx and with unique verified personal email
 *   - update_profile (Cập nhật hồ sơ): valid matching NVxxx with safe profile metadata updates
 *   - needs_reconcile (Cần đối soát): ANY anomaly (duplicate NVxxx, blank/ambiguous status, multiple emails in one cell,
 *     unverified email, shared/handover mailbox, missing/invalid email or name, or email colliding with another NVxxx)
 */
export function classifyStaffImportRows(inputRows = [], existingProfiles = []) {
  const rowsIn = Array.isArray(inputRows) ? inputRows : [];
  const existingList = Array.isArray(existingProfiles) ? existingProfiles : [];

  const existingByStaffId = new Map();
  const existingEmailToStaffIds = new Map();

  for (const prof of existingList) {
    if (!prof || typeof prof !== 'object') continue;
    const sid = String(prof.staffId || prof.id || '').trim().toUpperCase();
    if (!sid) continue;
    existingByStaffId.set(sid, prof);
    const emails = normalizeEmailArray(prof.email, prof.linkedEmails);
    for (const em of emails) {
      if (!existingEmailToStaffIds.has(em)) existingEmailToStaffIds.set(em, new Set());
      existingEmailToStaffIds.get(em).add(sid);
    }
  }

  // First pass: detect batch-wide duplicate staffIds and duplicate emails
  const batchStaffIdCounts = new Map();
  const batchEmailRowIndices = new Map();
  const parsedDrafts = rowsIn.map((raw, idx) => {
    const r = raw && typeof raw === 'object' ? raw : {};
    const rawStaffId = String(r.staffId ?? r.maNV ?? r.ma_nv ?? r.code ?? '').trim().toUpperCase();
    const fullName = sanitizeOpsText(r.fullName ?? r.name ?? r.hoTen ?? r.ho_ten ?? '', 120);
    const role = sanitizeOpsText(r.role ?? r.staffRole ?? r.chucVu ?? r.position ?? 'sales', 60).toLowerCase() || 'sales';
    const branchRaw = sanitizeOpsText(r.branch ?? r.office ?? r.chiNhanh ?? r.vanPhong ?? '', 60);
    const branchCode = formatCanonicalBranchCode(r.branchCode || branchRaw);
    const emailRaw = r.email ?? r.workEmail ?? r.emails ?? '';
    const emailCell = extractEmailsFromRawCell(emailRaw);
    const primaryEmail = emailCell.tokens.length === 1 && !emailCell.multipleInCell ? emailCell.tokens[0] : '';
    const statusInfo = parseImportStatus(r);
    const emailVerified = r.unverified === true ? false : parseBoolStrict(r.emailVerified, true);
    const isSharedMailbox = parseBoolStrict(r.isSharedMailbox, false)
      || emailCell.tokens.some((e) => isGenericSharedMailboxEmail(e));
    const isPilotDummy = parseBoolStrict(r.isPilotDummy, false)
      || Boolean(primaryEmail && primaryEmail.endsWith('@pilot.timestravel.test'));

    if (rawStaffId) {
      batchStaffIdCounts.set(rawStaffId, (batchStaffIdCounts.get(rawStaffId) || 0) + 1);
    }
    for (const em of emailCell.tokens) {
      if (!batchEmailRowIndices.has(em)) batchEmailRowIndices.set(em, []);
      batchEmailRowIndices.get(em).push({ idx, staffId: rawStaffId });
    }

    return {
      rowIndex: idx,
      raw: stripForbiddenSourceLinks(r),
      rawStaffId,
      fullName,
      role,
      branchRaw,
      branchCode,
      emailCell,
      primaryEmail,
      statusInfo,
      emailVerified,
      isSharedMailbox,
      isPilotDummy
    };
  });

  const buckets = {
    keep_code: [],
    issue_new: [],
    update_profile: [],
    needs_reconcile: []
  };
  const classifiedRows = [];

  for (const d of parsedDrafts) {
    const reasons = [];

    if (!d.fullName) {
      reasons.push('MISSING_FULL_NAME');
    }

    if (d.rawStaffId && !isValidStaffId(d.rawStaffId)) {
      reasons.push('INVALID_STAFF_ID_FORMAT');
    }

    if (d.rawStaffId && (batchStaffIdCounts.get(d.rawStaffId) || 0) > 1) {
      reasons.push('DUPLICATE_STAFF_ID');
    }

    if (!d.statusInfo.valid) {
      reasons.push('BLANK_OR_AMBIGUOUS_STATUS');
    }

    if (d.emailCell.multipleInCell) {
      reasons.push('MULTIPLE_EMAILS_IN_CELL');
    } else if (!d.primaryEmail || !isBasicValidEmail(d.primaryEmail)) {
      reasons.push('MISSING_OR_INVALID_EMAIL');
    }

    if (!d.emailVerified) {
      reasons.push('UNVERIFIED_EMAIL');
    }

    if (d.isSharedMailbox) {
      reasons.push('SHARED_OR_HANDOVER_MAILBOX');
    }

    // Check email collision against existing staff profiles
    if (d.primaryEmail) {
      const existingOwners = existingEmailToStaffIds.get(d.primaryEmail);
      if (existingOwners && existingOwners.size > 0) {
        if (!d.rawStaffId) {
          reasons.push('EMAIL_COLLIDES_WITH_EXISTING_STAFF');
        } else {
          for (const ownerSid of existingOwners) {
            if (ownerSid !== d.rawStaffId) {
              reasons.push('EMAIL_COLLIDES_WITH_OTHER_STAFF');
              break;
            }
          }
        }
      }
      // Check email collision inside the same import batch.
      // If this row's staffId is the sole existing owner of the email, keep it clean while the colliding row(s) go to needs_reconcile.
      const isSoleExistingOwner = Boolean(
        d.rawStaffId && existingOwners && existingOwners.size === 1 && existingOwners.has(d.rawStaffId)
      );
      const batchHits = batchEmailRowIndices.get(d.primaryEmail) || [];
      if (batchHits.length > 1 && !isSoleExistingOwner) {
        const otherHits = batchHits.filter((h) => h.idx !== d.rowIndex);
        if (otherHits.some((h) => !d.rawStaffId || !h.staffId || h.staffId !== d.rawStaffId)) {
          reasons.push('DUPLICATE_EMAIL_IN_BATCH');
        }
      }
    }

    const normalized = {
      staffId: d.rawStaffId,
      fullName: d.fullName,
      role: d.role,
      branch: d.branchRaw || d.branchCode,
      branchCode: d.branchCode,
      email: d.primaryEmail,
      linkedEmails: d.primaryEmail ? [d.primaryEmail] : [],
      referralCode: resolveReferralCode7(d.primaryEmail, d.raw.referralCode || d.raw.staffCode || ''),
      status: d.statusInfo.canonical || '',
      emailVerified: d.emailVerified,
      isSharedMailbox: d.isSharedMailbox,
      isPilotDummy: d.isPilotDummy
    };

    // Preserve optional sensitive fields ONLY on normalized import payload (redacted on responses)
    for (const sKey of SENSITIVE_STAFF_KEYS) {
      if (d.raw[sKey] !== undefined && d.raw[sKey] !== '') {
        normalized[sKey] = sanitizeOpsText(d.raw[sKey], 160);
      }
    }

    let bucket = 'needs_reconcile';
    let changedFields = [];
    let isNewWithPreservedCode = false;

    if (reasons.length === 0) {
      if (!d.rawStaffId) {
        bucket = 'issue_new';
      } else {
        const existing = existingByStaffId.get(d.rawStaffId);
        if (!existing) {
          bucket = 'keep_code';
          isNewWithPreservedCode = true;
        } else {
          const exName = sanitizeOpsText(existing.fullName || existing.name || '', 120);
          const exRole = sanitizeOpsText(existing.role || existing.staffRole || 'sales', 60).toLowerCase();
          const exBranchCode = formatCanonicalBranchCode(existing.branchCode || existing.branch || existing.office || '');
          const exEmail = String(existing.email || '').trim().toLowerCase();
          const exStatus = String(existing.status || 'active').trim().toLowerCase();

          if (normalized.fullName && normalized.fullName !== exName) changedFields.push('fullName');
          if (normalized.role && normalized.role !== exRole) changedFields.push('role');
          if (normalized.branchCode && normalized.branchCode !== exBranchCode) changedFields.push('branchCode');
          if (normalized.email && normalized.email !== exEmail) changedFields.push('email');
          if (!d.statusInfo.omitted && normalized.status && normalized.status !== exStatus) changedFields.push('status');

          bucket = changedFields.length > 0 ? 'update_profile' : 'keep_code';
        }
      }
    }

    const item = {
      rowIndex: d.rowIndex,
      bucket,
      bucketLabel: BUCKET_LABELS[bucket],
      reasons,
      changedFields,
      isNewWithPreservedCode,
      normalized
    };

    buckets[bucket].push(item);
    classifiedRows.push(item);
  }

  return {
    buckets,
    keep_code: buckets.keep_code,
    issue_new: buckets.issue_new,
    update_profile: buckets.update_profile,
    needs_reconcile: buckets.needs_reconcile,
    counts: {
      total: classifiedRows.length,
      keep_code: buckets.keep_code.length,
      issue_new: buckets.issue_new.length,
      update_profile: buckets.update_profile.length,
      needs_reconcile: buckets.needs_reconcile.length
    },
    rows: classifiedRows
  };
}

function mergeProfileWithLockRegistry(profile, lockRegistry) {
  const byEmail = lockRegistry?.byEmail && typeof lockRegistry.byEmail === 'object' ? lockRegistry.byEmail : {};
  const byUid = lockRegistry?.byUid && typeof lockRegistry.byUid === 'object' ? lockRegistry.byUid : {};
  const emails = normalizeEmailArray(profile.email, profile.linkedEmails);
  const uids = normalizeUidArray(profile.linkedUids);

  let matchedEntry = null;
  let isLocked = false;
  for (const em of emails) {
    const e = byEmail[em];
    if (e && typeof e === 'object') {
      if (!matchedEntry || e.locked === true) matchedEntry = e;
      if (e.locked === true) isLocked = true;
    }
  }
  for (const uid of uids) {
    const e = byUid[uid];
    if (e && typeof e === 'object') {
      if (!matchedEntry || e.locked === true) matchedEntry = e;
      if (e.locked === true) isLocked = true;
    }
  }

  return {
    ...profile,
    linkedEmails: emails,
    linkedUids: uids,
    branchCode: formatCanonicalBranchCode(profile.branchCode || profile.branch || profile.office || ''),
    referralCode: resolveReferralCode7(emails[0] || profile.email, profile.referralCode || profile.staffCode || ''),
    loginLocked: isLocked,
    lockInfo: matchedEntry
      ? {
          locked: Boolean(matchedEntry.locked === true),
          reason: String(matchedEntry.reason || ''),
          lockedBy: String(matchedEntry.lockedBy || ''),
          lockedAt: String(matchedEntry.lockedAt || ''),
          unlockedBy: String(matchedEntry.unlockedBy || ''),
          unlockedAt: String(matchedEntry.unlockedAt || ''),
          minIatSec: Number(matchedEntry.minIatSec || 0)
        }
      : {
          locked: false,
          reason: '',
          lockedBy: '',
          lockedAt: '',
          unlockedBy: '',
          unlockedAt: '',
          minIatSec: 0
        }
  };
}

function resolveTargetEnv(body, config) {
  if (body?.dataEnv === 'live') return 'live';
  if (body?.dataEnv === 'pilot') return 'pilot';
  return config?.activeDataEnv === 'live' ? 'live' : 'pilot';
}

function getLockRegistryDocId(dataEnv) {
  return dataEnv === 'live' ? 'live_registry' : 'pilot_registry';
}

function isProfilePilotDummySafe(profile) {
  if (profile?.isPilotDummy === true) return true;
  const emails = normalizeEmailArray(profile?.email, profile?.linkedEmails);
  return emails.length > 0 && emails.every((em) => em.endsWith('@pilot.timestravel.test'));
}

function isProfileFounderOrSelf(profile, actor) {
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const emails = normalizeEmailArray(profile?.email, profile?.linkedEmails);
  for (const em of emails) {
    if (em === actorEmail || FOUNDER_EMAILS.has(em)) return true;
  }
  const role = String(profile?.role || profile?.staffRole || '').trim().toLowerCase();
  if (role === 'super_admin' || role === 'founder') return true;
  if (actor?.staffId && profile?.staffId && String(actor.staffId).toUpperCase() === String(profile.staffId).toUpperCase()) {
    return true;
  }
  return false;
}

async function loadEnvStaffDocs(env, saToken, dataEnv, fetcher) {
  const docs = await fsDrainCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 250, maxDocs: 2000 }, fetcher)
    .catch(() => []);
  const out = [];
  for (const d of docs) {
    const rec = { ...(d.data || {}), staffId: String(d.data?.staffId || d.id || '').trim().toUpperCase() };
    const recEnv = rec.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== dataEnv) continue;
    if (!rec.staffId) continue;
    out.push(rec);
  }
  out.sort((a, b) => {
    const na = parseStaffIdNum(a.staffId);
    const nb = parseStaffIdNum(b.staffId);
    if (na !== nb) return na - nb;
    return a.staffId.localeCompare(b.staffId);
  });
  return out;
}

async function handleList(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const regDocId = getLockRegistryDocId(dataEnv);
  const [profiles, lockDoc] = await Promise.all([
    loadEnvStaffDocs(env, saToken, dataEnv, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId, fetcher).catch(() => null)
  ]);

  const lockRegistry = lockDoc?.data || { byEmail: {}, byUid: {} };
  const qFolded = foldVi(body?.q || '');
  const filterBranch = formatCanonicalBranchCode(body?.branchCode || body?.branch || '');
  const filterStatus = String(body?.status || '').trim().toLowerCase();
  const lockedOnly = body?.lockedOnly === true;

  const items = [];
  for (const prof of profiles) {
    const merged = mergeProfileWithLockRegistry(prof, lockRegistry);
    if (filterBranch && merged.branchCode !== filterBranch) continue;
    if (filterStatus && String(merged.status || 'active').toLowerCase() !== filterStatus) continue;
    if (lockedOnly && !merged.loginLocked) continue;
    if (qFolded) {
      const hay = foldVi([
        merged.staffId,
        merged.fullName,
        merged.role,
        merged.branchCode,
        merged.branch,
        merged.referralCode,
        ...(merged.linkedEmails || [])
      ].join(' '));
      if (!hay.includes(qFolded)) continue;
    }
    items.push(sanitizeStaffProfileForActor(merged, actor));
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    total: items.length,
    canViewStaffSensitive: actor.canViewStaffSensitive === true,
    items
  }, 200, corsHeaders);
}

async function handleDetail(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const staffId = cleanOpsDocId(body?.staffId || '', 24).toUpperCase();
  if (!staffId) {
    return jsonResponse({ ok: false, error: 'STAFF_ID_REQUIRED' }, 400, corsHeaders);
  }
  const regDocId = getLockRegistryDocId(dataEnv);
  const [profDoc, lockDoc] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, staffId, fetcher),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId, fetcher).catch(() => null)
  ]);
  if (!profDoc?.data) {
    return jsonResponse({ ok: false, error: 'STAFF_NOT_FOUND' }, 404, corsHeaders);
  }
  const recEnv = profDoc.data.dataEnv === 'live' ? 'live' : 'pilot';
  if (recEnv !== dataEnv) {
    return jsonResponse({ ok: false, error: 'STAFF_NOT_FOUND' }, 404, corsHeaders);
  }
  const merged = mergeProfileWithLockRegistry({ ...profDoc.data, staffId }, lockDoc?.data || {});
  return jsonResponse({
    ok: true,
    dataEnv,
    canViewStaffSensitive: actor.canViewStaffSensitive === true,
    staff: sanitizeStaffProfileForActor(merged, actor)
  }, 200, corsHeaders);
}

async function handleUpsert(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const rawInput = stripForbiddenSourceLinks(
    body?.profile && typeof body.profile === 'object' ? body.profile : (body || {})
  );
  const requestedStaffId = cleanOpsDocId(rawInput.staffId || '', 24).toUpperCase();
  const fullName = sanitizeOpsText(rawInput.fullName || rawInput.name || '', 120);
  if (!fullName) {
    return jsonResponse({ ok: false, error: 'FULL_NAME_REQUIRED', message: 'Vui long nhap ho ten nhan vien.' }, 400, corsHeaders);
  }

  const primaryEmailRaw = String(rawInput.email || '').trim().toLowerCase();
  const linkedEmails = normalizeEmailArray(primaryEmailRaw, rawInput.linkedEmails);
  const primaryEmail = linkedEmails[0] || '';
  if (!primaryEmail) {
    return jsonResponse({ ok: false, error: 'VALID_EMAIL_REQUIRED', message: 'Can toi thieu 1 email lam viec hop le.' }, 400, corsHeaders);
  }

  const linkedUids = normalizeUidArray(rawInput.linkedUids);
  const branchRaw = sanitizeOpsText(rawInput.branch || rawInput.office || 'Đà Nẵng', 60);
  const branchCode = formatCanonicalBranchCode(rawInput.branchCode || branchRaw) || 'VPĐN';
  const role = sanitizeOpsText(rawInput.role || rawInput.staffRole || 'sales', 60).toLowerCase() || 'sales';
  const statusRaw = String(rawInput.status || 'active').trim().toLowerCase();
  const status = ['active', 'inactive', 'departed'].includes(statusRaw) ? statusRaw : 'active';
  const emailVerified = rawInput.emailVerified !== false;
  const isSharedMailbox = rawInput.isSharedMailbox === true || linkedEmails.some((e) => isGenericSharedMailboxEmail(e));
  const nowIso = new Date().toISOString();

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    let staffId = requestedStaffId;
    let existing = null;

    if (staffId) {
      if (!isValidStaffId(staffId)) {
        throw Object.assign(new Error('INVALID_STAFF_ID'), { status: 400, code: 'INVALID_STAFF_ID' });
      }
      const docName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, staffId);
      const snapMap = await tx.batchGet([docName]);
      const found = snapMap.get(docName);
      if (!found?.exists) {
        throw Object.assign(new Error('STAFF_NOT_FOUND'), { status: 404, code: 'STAFF_NOT_FOUND' });
      }
      existing = found.data || {};
      if ((existing.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) {
        throw Object.assign(new Error('STAFF_ENV_MISMATCH'), { status: 404, code: 'STAFF_NOT_FOUND' });
      }
      // Immutable staffId — NEVER changes on profile edit
      staffId = String(existing.staffId || staffId).toUpperCase();
    } else {
      staffId = await allocatePaddedCounterInTx(tx, env, dataEnv, 'NV', {
        minDigits: 3,
        defaultStart: 1,
        globalScope: true
      });
    }

    const isPilotDummy = dataEnv === 'pilot'
      ? (rawInput.isPilotDummy !== undefined
          ? Boolean(rawInput.isPilotDummy)
          : (existing ? Boolean(existing.isPilotDummy) : linkedEmails.every((e) => e.endsWith('@pilot.timestravel.test'))))
      : false;

    const nextDoc = {
      ...(existing ? stripForbiddenSourceLinks(existing) : {}),
      staffId,
      dataEnv,
      fullName,
      role,
      staffRole: role,
      branch: branchRaw,
      office: branchRaw,
      branchCode,
      email: primaryEmail,
      linkedEmails,
      linkedUids: linkedUids.length ? linkedUids : (Array.isArray(existing?.linkedUids) ? existing.linkedUids : []),
      referralCode: resolveReferralCode7(primaryEmail, rawInput.referralCode || existing?.referralCode || ''),
      status,
      emailVerified,
      isSharedMailbox,
      isPilotDummy,
      createdAt: existing?.createdAt || nowIso,
      createdBy: existing?.createdBy || actor.email,
      updatedAt: nowIso,
      updatedBy: actor.email
    };

    // Only allow modifying sensitive HR fields when caller has canViewStaffSensitive
    if (actor.canViewStaffSensitive === true) {
      for (const sKey of SENSITIVE_STAFF_KEYS) {
        if (rawInput[sKey] !== undefined) {
          nextDoc[sKey] = sanitizeOpsText(rawInput[sKey], 200);
        }
      }
    }

    tx.set(OPS_COLLECTIONS.STAFF_PROFILES, staffId, nextDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: existing ? 'update_staff_profile' : 'create_staff_profile',
      entityType: 'staff_profile',
      entityId: staffId,
      dataEnv,
      detail: {
        staffId,
        role,
        branchCode,
        status,
        linkedEmailsCount: linkedEmails.length,
        isPilotDummy
      }
    });

    return nextDoc;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv,
    staff: sanitizeStaffProfileForActor(saved, actor)
  }, 200, corsHeaders);
}

async function handlePreviewImport(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const inputRows = Array.isArray(body?.rows) ? body.rows : [];
  const existingProfiles = await loadEnvStaffDocs(env, saToken, dataEnv, fetcher);
  const result = classifyStaffImportRows(inputRows, existingProfiles);

  // Sanitize normalized profiles inside preview rows so non-sensitive viewers never see sensitive fields
  const sanitizeRow = (row) => ({
    ...row,
    normalized: sanitizeStaffProfileForActor(row.normalized, actor)
  });

  const safeBuckets = {
    keep_code: result.buckets.keep_code.map(sanitizeRow),
    issue_new: result.buckets.issue_new.map(sanitizeRow),
    update_profile: result.buckets.update_profile.map(sanitizeRow),
    needs_reconcile: result.buckets.needs_reconcile.map(sanitizeRow)
  };

  return jsonResponse({
    ok: true,
    dataEnv,
    counts: result.counts,
    buckets: safeBuckets,
    rows: result.rows.map(sanitizeRow)
  }, 200, corsHeaders);
}

async function handleCommitImport(env, saToken, actor, config, body, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const inputRows = Array.isArray(body?.rows) ? body.rows : [];
  if (!inputRows.length) {
    return jsonResponse({ ok: false, error: 'EMPTY_IMPORT_ROWS' }, 400, corsHeaders);
  }

  const existingProfiles = await loadEnvStaffDocs(env, saToken, dataEnv, fetcher);
  const existingMap = new Map(existingProfiles.map((p) => [p.staffId, p]));
  const classified = classifyStaffImportRows(inputRows, existingProfiles);

  const safeKeepNew = classified.buckets.keep_code.filter((r) => r.isNewWithPreservedCode);
  const safeIssueNew = classified.buckets.issue_new;
  const safeUpdates = classified.buckets.update_profile;
  const skippedNeedsReconcile = classified.buckets.needs_reconcile;

  const totalWritesEstimate = safeKeepNew.length + safeIssueNew.length + safeUpdates.length + 3;
  if (totalWritesEstimate > 450) {
    return jsonResponse({
      ok: false,
      error: 'IMPORT_BATCH_TOO_LARGE',
      message: 'Moi dot nhap chi cho phep toi da 400 ho so an toan.'
    }, 400, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const committedIds = {
    keep_code: [],
    issue_new: [],
    update_profile: []
  };

  if (safeKeepNew.length > 0 || safeIssueNew.length > 0 || safeUpdates.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const counterId = 'global_NV';
      const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
      const snapMap = await tx.batchGet([counterName]);
      const counterData = snapMap.get(counterName)?.data || {};
      let maxSeq = Math.max(0, Number(counterData.currentSeq) || 0);
      for (const ex of existingProfiles) {
        maxSeq = Math.max(maxSeq, parseStaffIdNum(ex.staffId));
      }

      // 1. keep_code (new preserved HR codes only; existing unchanged keep_code rows remain untouched)
      for (const item of safeKeepNew) {
        const n = item.normalized;
        const sid = n.staffId;
        maxSeq = Math.max(maxSeq, parseStaffIdNum(sid));
        const doc = {
          staffId: sid,
          dataEnv,
          fullName: n.fullName,
          role: n.role,
          staffRole: n.role,
          branch: n.branch || n.branchCode || 'Đà Nẵng',
          office: n.branch || n.branchCode || 'Đà Nẵng',
          branchCode: n.branchCode || 'VPĐN',
          email: n.email,
          linkedEmails: n.linkedEmails,
          linkedUids: [],
          referralCode: n.referralCode,
          status: n.status || 'active',
          emailVerified: true,
          isSharedMailbox: false,
          isPilotDummy: dataEnv === 'pilot' ? Boolean(n.isPilotDummy) : false,
          createdAt: nowIso,
          createdBy: actor.email,
          updatedAt: nowIso,
          updatedBy: actor.email
        };
        if (actor.canViewStaffSensitive === true) {
          for (const sKey of SENSITIVE_STAFF_KEYS) {
            if (n[sKey] !== undefined) doc[sKey] = n[sKey];
          }
        }
        tx.set(OPS_COLLECTIONS.STAFF_PROFILES, sid, doc);
        committedIds.keep_code.push(sid);
      }

      // 2. issue_new (allocate monotonic global NV001..NV999 -> NV1000)
      for (const item of safeIssueNew) {
        const n = item.normalized;
        maxSeq += 1;
        const sid = formatStaffInternalId(maxSeq);
        const doc = {
          staffId: sid,
          dataEnv,
          fullName: n.fullName,
          role: n.role,
          staffRole: n.role,
          branch: n.branch || n.branchCode || 'Đà Nẵng',
          office: n.branch || n.branchCode || 'Đà Nẵng',
          branchCode: n.branchCode || 'VPĐN',
          email: n.email,
          linkedEmails: n.linkedEmails,
          linkedUids: [],
          referralCode: n.referralCode,
          status: n.status || 'active',
          emailVerified: true,
          isSharedMailbox: false,
          isPilotDummy: dataEnv === 'pilot' ? Boolean(n.isPilotDummy) : false,
          createdAt: nowIso,
          createdBy: actor.email,
          updatedAt: nowIso,
          updatedBy: actor.email
        };
        if (actor.canViewStaffSensitive === true) {
          for (const sKey of SENSITIVE_STAFF_KEYS) {
            if (n[sKey] !== undefined) doc[sKey] = n[sKey];
          }
        }
        tx.set(OPS_COLLECTIONS.STAFF_PROFILES, sid, doc);
        committedIds.issue_new.push(sid);
      }

      // 3. update_profile (safe metadata updates only; immutable staffId preserved)
      for (const item of safeUpdates) {
        const n = item.normalized;
        const existing = existingMap.get(n.staffId) || {};
        const mergedEmails = normalizeEmailArray(n.email, [...(existing.linkedEmails || []), n.email]);
        const doc = {
          ...stripForbiddenSourceLinks(existing),
          staffId: n.staffId,
          dataEnv,
          fullName: n.fullName || existing.fullName || '',
          role: n.role || existing.role || 'sales',
          staffRole: n.role || existing.staffRole || existing.role || 'sales',
          branch: n.branch || existing.branch || 'Đà Nẵng',
          office: n.branch || existing.office || existing.branch || 'Đà Nẵng',
          branchCode: n.branchCode || existing.branchCode || 'VPĐN',
          email: n.email || existing.email || '',
          linkedEmails: mergedEmails,
          referralCode: resolveReferralCode7(n.email || existing.email, existing.referralCode || n.referralCode || ''),
          status: n.status || existing.status || 'active',
          updatedAt: nowIso,
          updatedBy: actor.email
        };
        if (actor.canViewStaffSensitive === true) {
          for (const sKey of SENSITIVE_STAFF_KEYS) {
            if (n[sKey] !== undefined) doc[sKey] = n[sKey];
          }
        }
        tx.set(OPS_COLLECTIONS.STAFF_PROFILES, n.staffId, doc);
        committedIds.update_profile.push(n.staffId);
      }

      // Advance global NV counter monotonically so future allocations never reuse or collide
      if (safeKeepNew.length > 0 || safeIssueNew.length > 0) {
        tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
          counterId,
          dataEnv: 'global',
          prefix: 'NV',
          startNumber: Math.max(1, Number(counterData.startNumber) || 1),
          currentSeq: maxSeq,
          isLockedByAccountant: Boolean(counterData.isLockedByAccountant),
          updatedAt: nowIso
        });
      }

      appendOpsAuditInTx(tx, {
        actor,
        action: 'commit_staff_import',
        entityType: 'staff_import',
        entityId: `${dataEnv}_${Date.now()}`,
        dataEnv,
        detail: {
          keepCodeCreatedCount: committedIds.keep_code.length,
          keepCodeUnchangedCount: classified.buckets.keep_code.length - safeKeepNew.length,
          issueNewCount: committedIds.issue_new.length,
          updateProfileCount: committedIds.update_profile.length,
          skippedNeedsReconcileCount: skippedNeedsReconcile.length
        }
      });
    }, { fetcher });
  }

  return jsonResponse({
    ok: true,
    dataEnv,
    counts: classified.counts,
    committed: committedIds,
    skippedNeedsReconcileCount: skippedNeedsReconcile.length,
    needsReconcileRows: skippedNeedsReconcile.map((r) => ({
      ...r,
      normalized: sanitizeStaffProfileForActor(r.normalized, actor)
    }))
  }, 200, corsHeaders);
}

async function handleToggleLoginLock(env, saToken, actor, config, body, isLock, fetcher, corsHeaders) {
  const dataEnv = resolveTargetEnv(body, config);
  const staffId = cleanOpsDocId(body?.staffId || '', 24).toUpperCase();
  if (!staffId) {
    return jsonResponse({ ok: false, error: 'STAFF_ID_REQUIRED' }, 400, corsHeaders);
  }

  const allProfiles = await loadEnvStaffDocs(env, saToken, dataEnv, fetcher);
  const profile = allProfiles.find((p) => p.staffId === staffId) || null;
  if (!profile) {
    return jsonResponse({ ok: false, error: 'STAFF_NOT_FOUND' }, 404, corsHeaders);
  }

  // 1. Block self-locking or locking Founder
  if (isProfileFounderOrSelf(profile, actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'CANNOT_LOCK_SELF_OR_FOUNDER',
        message: 'Khong duoc phep tu khoa chinh minh hoac khoa tai khoan Founder / SuperAdmin.'
      },
      403,
      corsHeaders
    );
  }

  // 2. HARD PILOT SAFETY GUARD: Pilot lock/unlock ONLY allowed on dummy profiles (isPilotDummy === true or @pilot.timestravel.test)
  //    Strictly scoped to ops_account_locks/{env}_registry — never touches live Google auth accounts!
  if (dataEnv === 'pilot' && !isProfilePilotDummySafe(profile)) {
    return jsonResponse(
      {
        ok: false,
        error: 'PILOT_DUMMY_ONLY_GUARD',
        message: 'Tren moi truong Pilot chi duoc khoa/mo khoa ho so gia lap (isPilotDummy: true hoac email @pilot.timestravel.test) de bao ve 100% tai khoan nhan su that.'
      },
      403,
      corsHeaders
    );
  }

  const linkedEmails = normalizeEmailArray(profile.email, profile.linkedEmails);
  const linkedUids = normalizeUidArray(profile.linkedUids);

  // 3. Shared Account Warning (409) — never silently lock shared mailbox or email owned by multiple NVxxx
  const sharedEmails = [];
  const conflictingStaffIds = new Set();
  for (const em of linkedEmails) {
    if (isGenericSharedMailboxEmail(em)) sharedEmails.push(em);
    for (const other of allProfiles) {
      if (other.staffId === staffId) continue;
      const otherEmails = normalizeEmailArray(other.email, other.linkedEmails);
      if (otherEmails.includes(em)) {
        sharedEmails.push(em);
        conflictingStaffIds.add(other.staffId);
      }
    }
  }
  if (profile.isSharedMailbox === true || sharedEmails.length > 0 || conflictingStaffIds.size > 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'SHARED_ACCOUNT_WARNING',
        message: 'Email nay la hop thu dung chung hoac dang gan cho nhieu ma NV. Vui long tach email ca nhan va ra soat thu cong truoc khi khoa.',
        sharedEmails: Array.from(new Set(sharedEmails)),
        conflictingStaffIds: Array.from(conflictingStaffIds)
      },
      409,
      corsHeaders
    );
  }

  const regDocId = getLockRegistryDocId(dataEnv);
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const reason = sanitizeOpsText(
    body?.reason || (isLock ? 'Quản trị khóa đăng nhập' : 'Quản trị mở khóa đăng nhập (yêu cầu đăng nhập lại)'),
    240
  );

  const lockEntry = isLock
    ? {
        locked: true,
        staffId,
        reason,
        lockedBy: actor.email,
        lockedAt: nowIso,
        minIatSec: nowSec
      }
    : {
        locked: false,
        staffId,
        reason,
        unlockedBy: actor.email,
        unlockedAt: nowIso,
        minIatSec: nowSec
      };

  const updatedProfile = await runFirestoreTransaction(env, saToken, async (tx) => {
    const regName = fsDocName(env, OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId);
    const profName = fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, staffId);
    const snapMap = await tx.batchGet([regName, profName]);

    const prevReg = snapMap.get(regName)?.data || {};
    const byEmail = { ...(prevReg.byEmail && typeof prevReg.byEmail === 'object' ? prevReg.byEmail : {}) };
    const byUid = { ...(prevReg.byUid && typeof prevReg.byUid === 'object' ? prevReg.byUid : {}) };

    for (const em of linkedEmails) {
      byEmail[em] = lockEntry;
    }
    for (const uid of linkedUids) {
      byUid[uid] = lockEntry;
    }

    tx.set(OPS_COLLECTIONS.ACCOUNT_LOCKS, regDocId, {
      registryId: regDocId,
      dataEnv,
      byEmail,
      byUid,
      updatedAt: nowIso,
      updatedBy: actor.email
    });

    const latestProf = snapMap.get(profName)?.data || profile;
    const nextProf = {
      ...stripForbiddenSourceLinks(latestProf),
      staffId,
      loginLocked: isLock,
      lockReason: reason,
      lockMinIatSec: nowSec,
      lockUpdatedAt: nowIso,
      lockUpdatedBy: actor.email,
      updatedAt: nowIso,
      updatedBy: actor.email
    };
    tx.set(OPS_COLLECTIONS.STAFF_PROFILES, staffId, nextProf);

    // Privacy-safe audit log — NEVER logs CCCD, salary, personalPhone, bankAccountNumber
    appendOpsAuditInTx(tx, {
      actor,
      action: isLock ? 'lock_login' : 'unlock_login',
      entityType: 'staff_profile',
      entityId: staffId,
      dataEnv,
      detail: {
        staffId,
        locked: isLock,
        reason,
        minIatSec: nowSec,
        affectedEmailsCount: linkedEmails.length,
        affectedUidsCount: linkedUids.length,
        isPilotDummy: Boolean(nextProf.isPilotDummy)
      }
    });

    return { nextProf, regOut: { byEmail, byUid } };
  }, { fetcher });

  // Immediately invalidate local Edge lock cache so 0ms/2s caches refresh cleanly
  invalidateAccountLockCache(dataEnv);

  const merged = mergeProfileWithLockRegistry(updatedProfile.nextProf, updatedProfile.regOut);
  return jsonResponse({
    ok: true,
    dataEnv,
    staffId,
    locked: isLock,
    minIatSec: nowSec,
    lockEntry,
    staff: sanitizeStaffProfileForActor(merged, actor)
  }, 200, corsHeaders);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    const errHeaders = auth.clearCookieHeader
      ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader }
      : corsHeaders;
    return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
  }

  if (!auth.actor?.canViewStaff) {
    return jsonResponse(
      {
        ok: false,
        error: 'OPS_STAFF_FORBIDDEN',
        message: 'Tai khoan cua ban khong co quyen truy cap muc Nhan vien noi bo (ops_staff_view).'
      },
      403,
      corsHeaders
    );
  }

  const action = String(body?.action || '').trim().toLowerCase();
  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if (action === 'list') {
      return await handleList(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'detail') {
      return await handleDetail(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'upsert') {
      return await handleUpsert(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'preview_import') {
      return await handlePreviewImport(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'commit_import') {
      return await handleCommitImport(env, auth.saToken, auth.actor, config, body, fetcher, corsHeaders);
    }
    if (action === 'lock_login') {
      return await handleToggleLoginLock(env, auth.saToken, auth.actor, config, body, true, fetcher, corsHeaders);
    }
    if (action === 'unlock_login') {
      return await handleToggleLoginLock(env, auth.saToken, auth.actor, config, body, false, fetcher, corsHeaders);
    }
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
