/* TimesTravelCTV v6.11.6 (T27 Batch 2 — #1 T27-M01) — Stay Pricing Adapter
 * - Bridges legacy v6 stay pricing (LEGACY_V6) and Quy chuan Mau 04 single engine (MODEL_04)
 * - Default-wires createModel04AdapterEvaluator() from StayPricingEngine04.js for opted-in Model 04 programs
 * - Preserves 100% LEGACY_V6 passthrough for all existing 333 hotels without Model 04 schema flags ([1.2 A])
 * - Enforces Fail-Closed blocking & zero NET leakage for CTV/Client roles
 * - Zero-DOM, Zero-Emoji, Zero-CDN, CTV-pure (0 KB Ops/VisualEditor imports)
 */

import {
  MODEL04_BLOCK_CODES,
  MODEL04_QUOTE_STATUS,
  createModel04AdapterEvaluator,
  pickModel04CardFromPrice,
  sanitizeModel04QuoteForRole
} from '../StayPricingEngine04.js';

export const STAY_PRICING_ADAPTER_VER = '2.0.0';

export const STAY_PRICING_MODE = Object.freeze({
  LEGACY_V6: 'LEGACY_V6',
  MODEL_04: 'MODEL_04'
});

const defaultModel04Evaluator = createModel04AdapterEvaluator();
let customModel04Evaluator = null;

/**
 * Registers a custom Model 04 evaluator override (used by unit tests & harnesses).
 * Passing null/undefined cleanly resets back to the default StayPricingEngine04 evaluator.
 */
export function registerStayPricingModel04Evaluator(fn) {
  customModel04Evaluator = typeof fn === 'function' ? fn : null;
}

/**
 * Returns the currently active Model 04 evaluator (custom override if set, otherwise default engine).
 */
export function getActiveStayPricingModel04Evaluator() {
  return customModel04Evaluator || defaultModel04Evaluator;
}

/**
 * Returns true ONLY when a hotel/program explicitly declares structured Model 04 pricing records.
 * Per Founder decision [1.2 A], rollout is gradual — legacy 333 hotels remain on LEGACY_V6 unless opted in.
 */
export function isModel04StructuredProgram(hotel, program) {
  if (
    program
    && (
      program.pricingSchemaVersion === '04'
      || program.schemaVersion === '04'
      || program.model04Enabled === true
      || Array.isArray(program.model04Rules)
      || Array.isArray(program.model04Records)
    )
  ) {
    return true;
  }
  if (
    hotel
    && (
      hotel.pricingSchemaVersion === '04'
      || hotel.schemaVersion === '04'
      || hotel.model04Enabled === true
      || Array.isArray(hotel.model04Rules)
      || Array.isArray(hotel.model04Records)
    )
  ) {
    return true;
  }
  return false;
}

function isPlainOptionsArg(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const hasProgramShape = (
    'pricingSchemaVersion' in obj
    || 'schemaVersion' in obj
    || 'model04Enabled' in obj
    || 'model04Rules' in obj
    || 'model04Records' in obj
    || 'prices' in obj
    || 'title' in obj
    || 'kind' in obj
    || 'id' in obj
  );
  if (hasProgramShape) return false;
  return (
    'asOfDate' in obj
    || 'bookingDate' in obj
    || 'today' in obj
    || 'market' in obj
    || 'segment' in obj
    || 'programId' in obj
    || 'program_id' in obj
    || 'roomId' in obj
    || 'room_id' in obj
    || 'includeExpired' in obj
    || 'role' in obj
  );
}

/**
 * Evaluates a stay quote through the unified adapter seam.
 * - Uses MODEL_04 (wired by default to StayPricingEngine04) whenever hotel/program carries Model 04 schema flags.
 * - Otherwise delegates transparently to legacyEvaluator so existing 333 hotels stay 100% on LEGACY_V6.
 * - Enforces Fail-Closed blocking and strips any NET / internal fields for CTV/client roles.
 */
export function evaluateStayQuoteViaAdapter(params = {}) {
  const {
    hotel = null,
    program = null,
    legacyEvaluator = null,
    model04Evaluator = null,
    role = 'ctv'
  } = params;

  const activeM04 = typeof model04Evaluator === 'function'
    ? model04Evaluator
    : (customModel04Evaluator || defaultModel04Evaluator);

  if (activeM04 && isModel04StructuredProgram(hotel, program)) {
    const rawM04Result = activeM04(params) || {};
    const safeM04 = sanitizeModel04QuoteForRole(rawM04Result, role) || {};
    const blocked = Boolean(safeM04.blocked || safeM04.blockQuoteActions);
    const blockCode = safeM04.blockCode || (blocked ? MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE : null);
    const blockReason = String(safeM04.blockReason || safeM04.unconfirmedReason || '').trim();
    const revisionId = safeM04.revisionId
      ?? program?.revision_id
      ?? program?.revisionId
      ?? hotel?.revision_id
      ?? hotel?.revisionId
      ?? null;
    const status = safeM04.status
      || (blocked ? MODEL04_QUOTE_STATUS.CONTACT_SALES : MODEL04_QUOTE_STATUS.PRICED);
    const galaNotes = Array.isArray(safeM04.galaNotes) ? safeM04.galaNotes : [];
    const benefits = Array.isArray(safeM04.benefits) ? safeM04.benefits : [];
    const nightsBreakdown = Array.isArray(safeM04.nightsBreakdown)
      ? safeM04.nightsBreakdown
      : (Array.isArray(safeM04.nights) ? safeM04.nights : []);

    const normalizedResult = {
      ...safeM04,
      status,
      revisionId,
      blocked,
      blockQuoteActions: blocked,
      blockCode,
      blockReason,
      galaNotes,
      benefits,
      nightsBreakdown
    };

    return {
      mode: STAY_PRICING_MODE.MODEL_04,
      adapterVer: STAY_PRICING_ADAPTER_VER,
      status,
      revisionId,
      blocked,
      blockCode,
      blockReason,
      galaNotes,
      benefits,
      nightsBreakdown,
      result: normalizedResult
    };
  }

  const legacyResult = typeof legacyEvaluator === 'function' ? (legacyEvaluator(params) || {}) : {};
  const hasUnconfirmed = Boolean(
    legacyResult.hasUnconfirmedMandatorySurcharge
    || legacyResult.blockQuoteActions
    || legacyResult.blocked
  );
  return {
    mode: STAY_PRICING_MODE.LEGACY_V6,
    adapterVer: STAY_PRICING_ADAPTER_VER,
    blocked: hasUnconfirmed,
    blockCode: hasUnconfirmed ? (legacyResult.blockCode || MODEL04_BLOCK_CODES.BLOCK_UNSTRUCTURED_RULE) : null,
    blockReason: String(legacyResult.unconfirmedReason || legacyResult.blockReason || '').trim(),
    result: legacyResult
  };
}

/**
 * Picks the representative "From" price for catalog cards via the adapter seam.
 * - For Model 04 structured programs/hotels: delegates strictly to pickModel04CardFromPrice()
 *   so child/holiday surcharges (e.g. 500.000đ) are NEVER picked as room "From" prices.
 * - For legacy 333 hotels: returns null so callers cleanly fall back to existing legacy minPrice logic.
 */
export function pickStayCardFromPriceViaAdapter(hotel, program = null, opts = {}) {
  let resolvedProgram = program;
  let resolvedOpts = opts && typeof opts === 'object' ? { ...opts } : {};

  if (isPlainOptionsArg(program) && (!opts || Object.keys(opts).length === 0)) {
    resolvedProgram = null;
    resolvedOpts = { ...program };
  }

  if (!isModel04StructuredProgram(hotel, resolvedProgram)) {
    return null;
  }

  const collectedRecords = [];
  if (Array.isArray(resolvedProgram?.model04Rules)) {
    collectedRecords.push(...resolvedProgram.model04Rules);
  } else if (Array.isArray(resolvedProgram?.model04Records)) {
    collectedRecords.push(...resolvedProgram.model04Records);
  } else if (Array.isArray(hotel?.model04Rules)) {
    collectedRecords.push(...hotel.model04Rules);
  } else if (Array.isArray(hotel?.model04Records)) {
    collectedRecords.push(...hotel.model04Records);
  } else if (Array.isArray(hotel?.records)) {
    collectedRecords.push(...hotel.records);
  } else if (Array.isArray(hotel?.programs)) {
    for (const pr of hotel.programs) {
      if (Array.isArray(pr?.model04Rules)) collectedRecords.push(...pr.model04Rules);
      else if (Array.isArray(pr?.model04Records)) collectedRecords.push(...pr.model04Records);
    }
  }

  const programs = resolvedProgram
    ? [resolvedProgram]
    : (Array.isArray(hotel?.programs) ? hotel.programs : []);

  const catalog = {
    hotel_id: hotel?.hotel_id ?? hotel?.id ?? null,
    revision_id: resolvedProgram?.revision_id
      ?? resolvedProgram?.revisionId
      ?? hotel?.revision_id
      ?? hotel?.revisionId
      ?? null,
    programs,
    records: collectedRecords
  };

  if (resolvedProgram && !resolvedOpts.programId && !resolvedOpts.program_id) {
    const pid = resolvedProgram.program_id ?? resolvedProgram.programId ?? resolvedProgram.id ?? null;
    if (pid) resolvedOpts.programId = pid;
  }

  const picked = pickModel04CardFromPrice(catalog, resolvedOpts);
  const safePicked = sanitizeModel04QuoteForRole(picked, resolvedOpts.role || 'ctv') || picked;

  return {
    ...safePicked,
    mode: STAY_PRICING_MODE.MODEL_04,
    adapterVer: STAY_PRICING_ADAPTER_VER
  };
}
