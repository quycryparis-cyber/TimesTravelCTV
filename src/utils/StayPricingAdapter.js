/* TimesTravelCTV v6.11.5 (T27 Wave 0 Seam) — Stay Pricing Adapter
 * - Bridges current v6 stay pricing (LEGACY_V6) and upcoming Batch 2 Quy chuẩn Mẫu 04 engine (MODEL_04)
 * - Zero-DOM, Zero-Emoji, Zero-CDN, CTV-pure (0 KB Ops imports)
 * - Batch 2 (#1 T27-M01) plugs StayPricingEngine04 directly via registerModel04Evaluator() without rewriting UI.
 */

export const STAY_PRICING_ADAPTER_VER = '1.0.0';

export const STAY_PRICING_MODE = Object.freeze({
  LEGACY_V6: 'LEGACY_V6',
  MODEL_04: 'MODEL_04'
});

let registeredModel04Evaluator = null;

/**
 * Registers the Batch 2 Model 04 evaluator (idempotent; pass null to reset in unit tests).
 */
export function registerStayPricingModel04Evaluator(fn) {
  registeredModel04Evaluator = typeof fn === 'function' ? fn : null;
}

/**
 * Returns true only when a hotel/program explicitly declares structured Model 04 pricing records.
 * Per Founder decision [1.2 A], rollout is gradual — legacy 333 hotels remain on LEGACY_V6 unless opted in.
 */
export function isModel04StructuredProgram(hotel, program) {
  if (program && (program.pricingSchemaVersion === '04' || program.model04Enabled === true || Array.isArray(program.model04Rules))) {
    return true;
  }
  if (hotel && (hotel.pricingSchemaVersion === '04' || hotel.model04Enabled === true)) {
    return true;
  }
  return false;
}

/**
 * Evaluates a stay quote through the unified adapter seam.
 * - Uses MODEL_04 when hotel/program carries structured Model 04 records AND an evaluator is registered.
 * - Otherwise delegates transparently to legacyEvaluator so existing Tra kỳ nghỉ & Combo logic stays 100% intact.
 * - Enforces Fail-Closed blocking when a mandatory unstructured surcharge is flagged (BLOCK_UNSTRUCTURED_RULE).
 */
export function evaluateStayQuoteViaAdapter(params = {}) {
  const {
    hotel = null,
    program = null,
    legacyEvaluator = null,
    model04Evaluator = null
  } = params;

  const activeM04 = typeof model04Evaluator === 'function' ? model04Evaluator : registeredModel04Evaluator;
  if (activeM04 && isModel04StructuredProgram(hotel, program)) {
    const m04Result = activeM04(params) || {};
    return {
      mode: STAY_PRICING_MODE.MODEL_04,
      adapterVer: STAY_PRICING_ADAPTER_VER,
      blocked: Boolean(m04Result.blocked || m04Result.blockQuoteActions),
      blockCode: m04Result.blockCode || (m04Result.blocked ? 'BLOCK_UNSTRUCTURED_RULE' : null),
      blockReason: String(m04Result.blockReason || m04Result.unconfirmedReason || '').trim(),
      result: m04Result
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
    blockCode: hasUnconfirmed ? (legacyResult.blockCode || 'BLOCK_UNSTRUCTURED_RULE') : null,
    blockReason: String(legacyResult.unconfirmedReason || legacyResult.blockReason || '').trim(),
    result: legacyResult
  };
}
