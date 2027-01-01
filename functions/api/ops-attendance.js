/**
 * Times Travel CTV v6.11.92 (Thẻ 37 — Đợt 1/4 KT37.02)
 * Cloudflare Pages Function: /api/ops-attendance
 *
 * Actions (Batch 1 — Live):
 *   - GET  action=bootstrap      : Actor strict attendance capabilities, tabs, and duty schedule for `ym`
 *   - GET  action=duty_schedule  : Duty schedule + Day-Set standardWorkdaysByOffice + month closure status (requires BB=true)
 *   - POST action=save_duty_schedule : ACID save of Saturday duty matrix + company events (HOLIDAY/COMP_OFF_PAID/COMPANY_SWAP_OFF/MAKEUP_WORK)
 *                                      STRICTLY BS=true (Phương Linh) ONLY — NEVER bypassed by isSuperAdmin; blocked on isPersonaReadOnly.
 *                                      Uses runFirestoreTransaction reading ops_attendance_closures & ops_duty_schedules together:
 *                                      returns 409 ATTENDANCE_MONTH_LOCKED if closed, 409 DUTY_SCHEDULE_STALE_VERSION on version mismatch.
 *
 * Actions (Batch 2 — Scaffolded RBAC-first):
 *   - POST action=save_daily_batch | save_leave_adjustment | flag_mismatch | close_company_attendance
 *
 * INVARIANTS:
 *   - NV006 (Kế toán thuế) & CTV persona ALWAYS blocked with HTTP 403 ATTENDANCE_FORBIDDEN.
 *   - Zero auto-copy from previous month when a duty schedule doc does not exist yet.
 *   - Zero Unicode emoji, zero external CDN.
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  resolveLiveSafetyGates,
  getVnDateParts,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  fsBatchGetDocs,
  fsDocName,
  runFirestoreTransaction,
  appendOpsAuditInTx,
  isPilotPersonaReadOnly
} from '../_lib/opsFirestore.js';
import {
  ATTENDANCE_OFFICES,
  ATTENDANCE_OFFICE_LABELS,
  ATTENDANCE_TAB_SPECS,
  COMPANY_EVENT_TYPES,
  ATTENDANCE_ERROR_CODES,
  isValidYearMonth,
  isValidIsoDate,
  normalizeAttendanceViewScope,
  normalizeAttendanceOfficeCode,
  normalizeAttendanceMarkOfficeCode,
  normalizeDutyScheduleInput,
  computeStandardWorkdaysByOffice,
  buildDutyScheduleDocId,
  buildAttendanceClosureDocId,
  canAccessAttendanceModuleStrict,
  canEditDutyScheduleStrict,
  canMarkOfficeAttendanceStrict,
  canReconcileAttendanceStrict,
  canCloseAttendanceStrict,
  canAdjustAnnualLeaveStrict,
  resolveAttendanceTabsForActor
} from '../_lib/opsAttendanceCore.js';

const NO_STORE_CACHE_CONTROL = 'no-store, private, max-age=0';

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona, X-TT-Pilot-Test-Mode',
    Vary: 'Origin'
  };
}

function attJson(payload, status = 200, corsHeaders = {}, extraHeaders = {}) {
  return jsonResponse(payload, status, {
    ...(corsHeaders || {}),
    ...(extraHeaders || {}),
    'Cache-Control': NO_STORE_CACHE_CONTROL
  });
}

function getDefaultYearMonth() {
  const vn = getVnDateParts(new Date());
  const y = Number(vn?.year) || 2027;
  const m = Number(vn?.month) || 1;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
}

function isAttendanceMonthClosed(closureEntry) {
  if (!closureEntry) return false;
  if (closureEntry.exists === false) return false;
  const data = closureEntry.data && typeof closureEntry.data === 'object' ? closureEntry.data : null;
  if (!data) return false;
  if (data.closed === false || data.locked === false) return false;
  const status = String(data.status || '').trim().toLowerCase();
  if (status === 'open' || status === 'reopened') return false;
  return true;
}

function hasDutyViewRightStrict(actor) {
  if (!canAccessAttendanceModuleStrict(actor)) return false;
  if (canEditDutyScheduleStrict(actor)) return true;
  if (actor.canViewDutySchedule === true) return true;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(perms.canViewDutySchedule === true || perms.col_BB === true);
}

function computeSaturdayCountsByOffice(saturdays = []) {
  const counts = { VPHN: 0, VPPT: 0, 'VPĐN': 0 };
  for (const row of Array.isArray(saturdays) ? saturdays : []) {
    const offices = Array.isArray(row?.offices) ? row.offices : [];
    for (const office of ATTENDANCE_OFFICES) {
      if (offices.includes(office)) counts[office] += 1;
    }
  }
  return counts;
}

function buildActorAttendanceCapabilities(actor) {
  const perms = actor?.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  const isReadOnlyPersona = Boolean(actor?.isPersonaReadOnly === true || isPilotPersonaReadOnly(actor));
  const tabs = resolveAttendanceTabsForActor(actor);
  const canEditDuty = !isReadOnlyPersona && canEditDutyScheduleStrict(actor);
  const canViewDuty = hasDutyViewRightStrict(actor);
  const markOffice = normalizeAttendanceMarkOfficeCode(
    actor?.attendanceMarkOffice ?? perms.attendanceMarkOffice ?? perms.col_CC
  );
  const canMarkAny = Boolean(markOffice && !isReadOnlyPersona && canMarkOfficeAttendanceStrict(actor, markOffice));

  return {
    staffId: String(actor?.staffId || '').trim().toUpperCase(),
    name: sanitizeOpsText(actor?.name || actor?.email || '', 80),
    email: String(actor?.email || '').trim().toLowerCase(),
    branch: sanitizeOpsText(actor?.branch || '', 40),
    branchCode: String(actor?.branchCode || '').trim(),
    attendanceViewScope: normalizeAttendanceViewScope(
      actor?.attendanceViewScope ?? perms.attendanceViewScope ?? perms.col_CA
    ),
    attendanceOffice: normalizeAttendanceOfficeCode(
      actor?.attendanceOffice ?? perms.attendanceOffice ?? perms.col_CG
    ),
    attendanceMarkOffice: markOffice,
    canViewDutySchedule: canViewDuty,
    canEditDutySchedule: canEditDuty,
    canManageDutySchedule: canEditDuty,
    canMarkAttendance: canMarkAny,
    canReconcileAttendance: !isReadOnlyPersona && canReconcileAttendanceStrict(actor),
    canCloseCompanyAttendance: !isReadOnlyPersona && canCloseAttendanceStrict(actor),
    canAdjustAnnualLeave: !isReadOnlyPersona && canAdjustAnnualLeaveStrict(actor),
    isPersonaReadOnly: isReadOnlyPersona,
    tabs,
    tabSpecs: ATTENDANCE_TAB_SPECS.filter((spec) => tabs.includes(spec.key)),
    // Batch 1 (b1): default tab opens Lịch trực directly (active 100% real API)
    defaultTab: tabs.includes('duty') ? 'duty' : (tabs[0] || '')
  };
}

function buildDutySchedulePayload(dataEnv, ym, scheduleEntry, closureEntry) {
  const exists = Boolean(scheduleEntry && (scheduleEntry.exists === true || (scheduleEntry.exists !== false && scheduleEntry.data)));
  const rawData = exists && scheduleEntry.data && typeof scheduleEntry.data === 'object' ? scheduleEntry.data : {};
  // Zero auto-copy from previous month: blank month returns empty unchecked Saturdays & empty companyEvents
  const norm = normalizeDutyScheduleInput(ym, rawData);
  const standardWorkdaysByOffice = computeStandardWorkdaysByOffice(ym, norm);
  const saturdayCountsByOffice = computeSaturdayCountsByOffice(norm.saturdays);
  const locked = isAttendanceMonthClosed(closureEntry);
  const closureData = locked && closureEntry?.data ? closureEntry.data : {};

  return {
    ym,
    dataEnv,
    docId: buildDutyScheduleDocId(dataEnv, ym),
    exists,
    version: exists ? (Number(rawData.version) || 0) : 0,
    saturdays: norm.saturdays,
    saturdaysByDate: norm.saturdaysByDate,
    companyEvents: norm.companyEvents,
    note: norm.note,
    saturdayCountsByOffice,
    standardWorkdaysByOffice,
    updatedAt: String(rawData.updatedAt || ''),
    updatedByEmail: String(rawData.updatedByEmail || ''),
    updatedByName: String(rawData.updatedByName || ''),
    updatedByStaffId: String(rawData.updatedByStaffId || ''),
    monthClosure: {
      locked,
      closedAt: String(closureData.closedAt || ''),
      closedByName: String(closureData.closedByName || ''),
      closedByEmail: String(closureData.closedByEmail || '')
    }
  };
}

async function readDutyAndClosureDocs(env, saToken, dataEnv, ym, fetcher) {
  const dutyDocId = buildDutyScheduleDocId(dataEnv, ym);
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const dutyDocName = fsDocName(env, OPS_COLLECTIONS.DUTY_SCHEDULES, dutyDocId);
  const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);

  try {
    const map = await fsBatchGetDocs(env, saToken, [dutyDocName, closureDocName], null, fetcher);
    const dutySnap = map.get(dutyDocName) || { exists: false, data: null };
    const closureSnap = map.get(closureDocName) || { exists: false, data: null };
    return { dutySnap, closureSnap };
  } catch {
    const [dutyDoc, closureDoc] = await Promise.all([
      fsGetDoc(env, saToken, OPS_COLLECTIONS.DUTY_SCHEDULES, dutyDocId, fetcher).catch(() => null),
      fsGetDoc(env, saToken, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId, fetcher).catch(() => null)
    ]);
    return {
      dutySnap: dutyDoc ? { exists: true, data: dutyDoc.data } : { exists: false, data: null },
      closureSnap: closureDoc ? { exists: true, data: closureDoc.data } : { exists: false, data: null }
    };
  }
}

function validateRawDutySavePayload(ym, body = {}) {
  if (!isValidYearMonth(ym)) {
    return {
      ok: false,
      error: 'INVALID_YM',
      message: 'Định dạng tháng không hợp lệ (cần YYYY-MM).'
    };
  }
  if (body.saturdays !== undefined && !Array.isArray(body.saturdays) && (typeof body.saturdays !== 'object' || body.saturdays === null)) {
    return {
      ok: false,
      error: 'INVALID_DUTY_PAYLOAD',
      message: 'Danh sách lịch trực thứ Bảy không hợp lệ.'
    };
  }
  if (body.companyEvents !== undefined) {
    if (!Array.isArray(body.companyEvents)) {
      return {
        ok: false,
        error: 'INVALID_DUTY_PAYLOAD',
        message: 'Danh sách ngày lễ / nghỉ bù / làm bù phải là mảng hợp lệ.'
      };
    }
    if (body.companyEvents.length > 40) {
      return {
        ok: false,
        error: 'INVALID_DUTY_PAYLOAD',
        message: 'Số sự kiện toàn công ty trong tháng vượt quá giới hạn cho phép.'
      };
    }
    for (const ev of body.companyEvents) {
      if (!ev || typeof ev !== 'object') {
        return {
          ok: false,
          error: 'INVALID_DUTY_PAYLOAD',
          message: 'Mục sự kiện toàn công ty không hợp lệ.'
        };
      }
      const evDate = String(ev.date || '').trim();
      const evType = String(ev.type || '').trim().toUpperCase();
      if (!isValidIsoDate(evDate) || !evDate.startsWith(`${ym}-`)) {
        return {
          ok: false,
          error: 'INVALID_DUTY_PAYLOAD',
          message: `Ngày sự kiện "${evDate || '(trống)'}" không thuộc tháng ${ym}.`
        };
      }
      if (!COMPANY_EVENT_TYPES.includes(evType)) {
        return {
          ok: false,
          error: 'INVALID_DUTY_PAYLOAD',
          message: `Loại sự kiện "${evType || '(trống)'}" không được hỗ trợ.`
        };
      }
    }
  }
  const hasExpectedVersion = body.expectedVersion !== undefined && body.expectedVersion !== null && body.expectedVersion !== '';
  let expectedVersion = null;
  if (hasExpectedVersion) {
    const parsedVer = Number(body.expectedVersion);
    if (!Number.isInteger(parsedVer) || parsedVer < 0) {
      return {
        ok: false,
        error: 'INVALID_DUTY_PAYLOAD',
        message: 'Phiên bản expectedVersion không hợp lệ.'
      };
    }
    expectedVersion = parsedVer;
  }

  const normalized = normalizeDutyScheduleInput(ym, body);
  if (!normalized.ok) {
    return {
      ok: false,
      error: normalized.error || 'INVALID_DUTY_PAYLOAD',
      message: 'Dữ liệu lịch trực không hợp lệ.'
    };
  }
  return {
    ok: true,
    normalized,
    hasExpectedVersion,
    expectedVersion
  };
}

async function resolveAuthenticatedAttendanceContext(request, env, fetcher, corsHeaders) {
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return {
      ok: false,
      response: attJson({ ok: false, error: 'ORIGIN_FORBIDDEN', message: 'Nguồn truy cập không hợp lệ.' }, 403, corsHeaders)
    };
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    const extraHdrs = auth.clearCookieHeader ? { 'Set-Cookie': auth.clearCookieHeader } : {};
    return {
      ok: false,
      response: attJson({
        ok: false,
        error: auth.error || 'AUTH_REQUIRED',
        message: auth.message || 'Vui lòng đăng nhập tài khoản nội bộ.'
      }, auth.status || 401, corsHeaders, extraHdrs)
    };
  }

  const sysCfg = await loadOpsSystemConfig(env, auth.saToken, fetcher);
  const dataEnv = sysCfg.activeDataEnv === 'live' ? 'live' : 'pilot';
  let liveGateSource = sysCfg;
  if (dataEnv === 'live' && typeof sysCfg.attendanceEnabledLive !== 'boolean') {
    const rawCfgDoc = await fsGetDoc(env, auth.saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
    if (rawCfgDoc?.data && typeof rawCfgDoc.data === 'object') {
      liveGateSource = { ...sysCfg, ...rawCfgDoc.data };
    }
  }
  const gates = resolveLiveSafetyGates(liveGateSource, dataEnv);

  if (liveGateSource.attendanceEnabledEffective === false || gates.attendanceEnabledEffective === false) {
    return {
      ok: false,
      response: attJson({
        ok: false,
        error: ATTENDANCE_ERROR_CODES.LIVE_PAUSED,
        message: 'Phân hệ Chấm công & Lịch trực đang tạm tắt trên môi trường Live.'
      }, 503, corsHeaders)
    };
  }

  if (!canAccessAttendanceModuleStrict(auth.actor)) {
    return {
      ok: false,
      response: attJson({
        ok: false,
        error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
        message: 'Tài khoản không có quyền truy cập phân hệ Chấm công & Lịch trực.'
      }, 403, corsHeaders)
    };
  }

  return {
    ok: true,
    actor: auth.actor,
    saToken: auth.saToken,
    sysCfg,
    dataEnv,
    gates
  };
}

async function handleBootstrapAction(ctx, ym, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv, gates } = ctx;
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }
  const capabilities = buildActorAttendanceCapabilities(actor);
  let dutySchedule = null;
  if (capabilities.canViewDutySchedule) {
    const { dutySnap, closureSnap } = await readDutyAndClosureDocs(env, saToken, dataEnv, ym, fetcher);
    dutySchedule = buildDutySchedulePayload(dataEnv, ym, dutySnap, closureSnap);
  }

  return attJson({
    ok: true,
    dataEnv,
    ym,
    batchPhase: 'b1',
    offices: ATTENDANCE_OFFICES.map((code) => ({ code, label: ATTENDANCE_OFFICE_LABELS[code] || code })),
    companyEventTypes: COMPANY_EVENT_TYPES,
    gates: {
      attendanceEnabledLive: gates.attendanceEnabledLive,
      attendanceEnabledEffective: gates.attendanceEnabledEffective
    },
    actor: capabilities,
    capabilities,
    dutySchedule
  }, 200, corsHeaders);
}

async function handleDutyScheduleGetAction(ctx, ym, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;
  if (!hasDutyViewRightStrict(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
      message: 'Tài khoản chưa được cấp quyền xem Lịch trực (cột BB).'
    }, 403, corsHeaders);
  }
  if (!isValidYearMonth(ym)) {
    return attJson({ ok: false, error: 'INVALID_YM', message: 'Định dạng tháng không hợp lệ (YYYY-MM).' }, 400, corsHeaders);
  }

  const { dutySnap, closureSnap } = await readDutyAndClosureDocs(env, saToken, dataEnv, ym, fetcher);
  const schedule = buildDutySchedulePayload(dataEnv, ym, dutySnap, closureSnap);

  return attJson({
    ok: true,
    dataEnv,
    ym,
    canEditDutySchedule: !isPilotPersonaReadOnly(actor) && canEditDutyScheduleStrict(actor),
    schedule,
    standardWorkdaysByOffice: schedule.standardWorkdaysByOffice
  }, 200, corsHeaders);
}

async function handleSaveDutyScheduleAction(ctx, body, corsHeaders) {
  const { env, fetcher, actor, saToken, dataEnv } = ctx;

  // Non-bypassable BS=true check (Founder isSuperAdmin CANNOT bypass; read-only persona blocked)
  if (isPilotPersonaReadOnly(actor) || !canEditDutyScheduleStrict(actor)) {
    return attJson({
      ok: false,
      error: ATTENDANCE_ERROR_CODES.DUTY_WRITE_FORBIDDEN,
      message: 'Chỉ người được phân quyền sửa Lịch trực (cột BS — Phương Linh) mới được lưu thay đổi.'
    }, 403, corsHeaders);
  }

  const ym = String(body?.ym || '').trim();
  const validated = validateRawDutySavePayload(ym, body);
  if (!validated.ok) {
    return attJson({
      ok: false,
      error: validated.error,
      message: validated.message
    }, 400, corsHeaders);
  }

  const { normalized, hasExpectedVersion, expectedVersion } = validated;
  const dutyDocId = buildDutyScheduleDocId(dataEnv, ym);
  const closureDocId = buildAttendanceClosureDocId(dataEnv, ym);
  const dutyDocName = fsDocName(env, OPS_COLLECTIONS.DUTY_SCHEDULES, dutyDocId);
  const closureDocName = fsDocName(env, OPS_COLLECTIONS.ATTENDANCE_CLOSURES, closureDocId);

  try {
    const txOut = await runFirestoreTransaction(env, saToken, async (tx) => {
      const snap = await tx.batchGet([closureDocName, dutyDocName]);
      const closureEntry = snap.get(closureDocName);
      if (isAttendanceMonthClosed(closureEntry)) {
        throw Object.assign(
          new Error('Tháng này đã chốt công toàn công ty nên không thể chỉnh sửa Lịch trực.'),
          { status: 409, code: ATTENDANCE_ERROR_CODES.MONTH_LOCKED }
        );
      }

      const existingEntry = snap.get(dutyDocName);
      const currentVersion = existingEntry?.exists ? (Number(existingEntry.data?.version) || 0) : 0;
      if (hasExpectedVersion && expectedVersion !== currentVersion) {
        throw Object.assign(
          new Error('Lịch trực đã được cập nhật từ phiên khác. Vui lòng tải lại trước khi lưu.'),
          { status: 409, code: ATTENDANCE_ERROR_CODES.STALE_VERSION, currentVersion }
        );
      }

      const standardWorkdaysByOffice = computeStandardWorkdaysByOffice(ym, normalized);
      const saturdayCountsByOffice = computeSaturdayCountsByOffice(normalized.saturdays);
      const nextVersion = currentVersion + 1;
      const nowIso = new Date().toISOString();

      const nextDoc = {
        docId: dutyDocId,
        dataEnv,
        ym,
        version: nextVersion,
        saturdays: normalized.saturdays,
        saturdaysByDate: normalized.saturdaysByDate,
        companyEvents: normalized.companyEvents,
        note: normalized.note,
        saturdayCountsByOffice,
        standardWorkdaysByOffice,
        createdAt: String(existingEntry?.data?.createdAt || nowIso),
        updatedAt: nowIso,
        updatedByEmail: String(actor.email || '').trim().toLowerCase(),
        updatedByName: sanitizeOpsText(actor.name || actor.email || '', 80),
        updatedByStaffId: String(actor.staffId || '').trim().toUpperCase()
      };

      tx.set(OPS_COLLECTIONS.DUTY_SCHEDULES, dutyDocId, nextDoc);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'save_duty_schedule',
        entityType: 'duty_schedule',
        entityId: dutyDocId,
        dataEnv,
        detail: {
          ym,
          version: nextVersion,
          saturdayCountsByOffice,
          companyEventsCount: normalized.companyEvents.length,
          standardWorkdaysByOffice
        }
      });

      return { savedDoc: nextDoc };
    }, { fetcher });

    const schedule = buildDutySchedulePayload(dataEnv, ym, { exists: true, data: txOut.savedDoc }, { exists: false, data: null });
    return attJson({
      ok: true,
      dataEnv,
      ym,
      schedule,
      standardWorkdaysByOffice: schedule.standardWorkdaysByOffice
    }, 200, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    const code = String(err?.code || 'DUTY_SCHEDULE_SAVE_FAILED');
    if (status === 409) {
      return attJson({
        ok: false,
        error: code,
        message: err?.message || 'Xung đột phiên bản hoặc kỳ chấm công đã bị khóa.',
        ...(err?.currentVersion !== undefined ? { currentVersion: err.currentVersion } : {})
      }, 409, corsHeaders);
    }
    return attJson({
      ok: false,
      error: code,
      message: err?.message || 'Không thể lưu Lịch trực. Vui lòng thử lại.'
    }, status >= 400 && status < 600 ? status : 500, corsHeaders);
  }
}

function handleBatch2ScaffoldAction(action, actor, body, corsHeaders) {
  const isRo = isPilotPersonaReadOnly(actor);
  if (action === 'save_daily_batch') {
    const officeCode = normalizeAttendanceOfficeCode(body?.officeCode || body?.office || '');
    if (isRo || !canMarkOfficeAttendanceStrict(actor, officeCode)) {
      return attJson({
        ok: false,
        error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
        message: 'Chỉ người phụ trách chấm công đúng văn phòng mới được lưu công ngày.'
      }, 403, corsHeaders);
    }
  } else if (action === 'save_leave_adjustment') {
    if (isRo || !canAdjustAnnualLeaveStrict(actor)) {
      return attJson({
        ok: false,
        error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
        message: 'Chỉ người có quyền điều chỉnh phép năm (cột CF) mới được thực hiện.'
      }, 403, corsHeaders);
    }
  } else if (action === 'flag_mismatch') {
    if (isRo || !canReconcileAttendanceStrict(actor)) {
      return attJson({
        ok: false,
        error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
        message: 'Chỉ người có quyền đối soát công (cột CD) mới được đánh dấu chưa khớp.'
      }, 403, corsHeaders);
    }
  } else if (action === 'close_company_attendance') {
    if (isRo || !canCloseAttendanceStrict(actor)) {
      return attJson({
        ok: false,
        error: ATTENDANCE_ERROR_CODES.FORBIDDEN,
        message: 'Chỉ người có quyền chốt công toàn công ty (cột CE) mới được thực hiện.'
      }, 403, corsHeaders);
    }
  }
  return attJson({
    ok: false,
    error: 'ATTENDANCE_BATCH2_PENDING',
    message: 'Thao tác này thuộc Đợt 2/4 và chưa mở ghi dữ liệu ở Đợt 1/4.'
  }, 501, corsHeaders);
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

export async function onRequestGet(context) {
  const { request, env } = context || {};
  const fetcher = context?.fetcher || fetch;
  const origin = request?.headers?.get('Origin') || '';
  const corsHeaders = buildCorsHeaders(origin);

  try {
    const ctx = await resolveAuthenticatedAttendanceContext(request, env, fetcher, corsHeaders);
    if (!ctx.ok) return ctx.response;

    const url = new URL(request.url);
    const action = String(url.searchParams.get('action') || 'bootstrap').trim().toLowerCase();
    const ym = String(url.searchParams.get('ym') || '').trim() || getDefaultYearMonth();

    const fullCtx = { ...ctx, env, fetcher };
    if (action === 'bootstrap') {
      return handleBootstrapAction(fullCtx, ym, corsHeaders);
    }
    if (action === 'duty_schedule') {
      return handleDutyScheduleGetAction(fullCtx, ym, corsHeaders);
    }
    return attJson({
      ok: false,
      error: 'UNKNOWN_ATTENDANCE_ACTION',
      message: `Không hỗ trợ hành động GET "${action}".`
    }, 400, corsHeaders);
  } catch (err) {
    return attJson({
      ok: false,
      error: err?.code || 'ATTENDANCE_INTERNAL_ERROR',
      message: err?.message || 'Lỗi xử lý yêu cầu Chấm công & Lịch trực.'
    }, Number(err?.status) >= 400 && Number(err?.status) < 600 ? Number(err.status) : 500, corsHeaders);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context || {};
  const fetcher = context?.fetcher || fetch;
  const origin = request?.headers?.get('Origin') || '';
  const corsHeaders = buildCorsHeaders(origin);

  try {
    const ctx = await resolveAuthenticatedAttendanceContext(request, env, fetcher, corsHeaders);
    if (!ctx.ok) return ctx.response;

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return attJson({
        ok: false,
        error: 'INVALID_JSON',
        message: 'Nội dung yêu cầu không phải JSON hợp lệ.'
      }, 400, corsHeaders);
    }

    const action = String(body.action || '').trim().toLowerCase();
    const fullCtx = { ...ctx, env, fetcher };

    if (action === 'bootstrap') {
      const ym = String(body.ym || '').trim() || getDefaultYearMonth();
      return handleBootstrapAction(fullCtx, ym, corsHeaders);
    }
    if (action === 'duty_schedule') {
      const ym = String(body.ym || '').trim() || getDefaultYearMonth();
      return handleDutyScheduleGetAction(fullCtx, ym, corsHeaders);
    }
    if (action === 'save_duty_schedule') {
      return handleSaveDutyScheduleAction(fullCtx, body, corsHeaders);
    }
    if (['save_daily_batch', 'save_leave_adjustment', 'flag_mismatch', 'close_company_attendance'].includes(action)) {
      return handleBatch2ScaffoldAction(action, ctx.actor, body, corsHeaders);
    }

    return attJson({
      ok: false,
      error: 'UNKNOWN_ATTENDANCE_ACTION',
      message: `Không hỗ trợ hành động POST "${action}".`
    }, 400, corsHeaders);
  } catch (err) {
    return attJson({
      ok: false,
      error: err?.code || 'ATTENDANCE_INTERNAL_ERROR',
      message: err?.message || 'Lỗi xử lý yêu cầu Chấm công & Lịch trực.'
    }, Number(err?.status) >= 400 && Number(err?.status) < 600 ? Number(err.status) : 500, corsHeaders);
  }
}
