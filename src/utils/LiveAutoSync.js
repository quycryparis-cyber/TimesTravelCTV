/* Times Travel CTV v6.10.3 — Smart Live Auto-Sync Controller (Edge Stamp Polling + Instant Tab-Return)
 * Pure Vanilla ESM, 0 external CDN, 0 Unicode emoji, 0 static Ops/VisualEditor imports.
 * - Polls unified Cloudflare Edge stamp (`GET /api/catalog-edge?type=stamp`, TTL 5s, ~150B) every 15s while visible.
 * - Re-checks immediately when user returns from Google Sheet / Zalo (`visibilitychange` / `focus`, min 4s debounce).
 * - Detects changes across all 3 data channels independently:
 *     1) `metaChanged`: hotel prices, mirror tables, hotel count, hidden tabs
 *     2) `publicChanged`: landtours, tickets, deals, stop sales, incentives, design, hotel media, directory
 *     3) `allotChanged`: allotment funds sync & CTV visibility map
 * - Edit-safety guard: NEVER interrupts open modals/dialogs, Visual Editor, login gate, or active form inputs;
 *   queues pending update and flushes automatically the moment the user finishes editing / closes modal.
 */

export const DEFAULT_POLL_INTERVAL_MS = 15_000;
export const DEFAULT_RESUME_MIN_GAP_MS = 4_000;
export const DEFAULT_DEFER_RETRY_MS = 2_500;

/**
 * Extracts a deterministic 3-channel fingerprint from `/api/catalog-edge?type=stamp` response.
 */
export function extractLiveStampSignature(uni) {
  if (!uni || typeof uni !== 'object') {
    return { metaSig: '', publicSig: '', allotSig: '', hasAny: false };
  }
  const ms = uni.metaStamp && typeof uni.metaStamp === 'object' ? uni.metaStamp : null;
  const ps = uni.publicStamp && typeof uni.publicStamp === 'object' ? uni.publicStamp : null;
  const al = uni.allotmentSync && typeof uni.allotmentSync === 'object' ? uni.allotmentSync : null;
  const hiddenTop = Array.isArray(uni.hiddenTabGids)
    ? uni.hiddenTabGids.map((g) => String(g).trim()).filter(Boolean).sort().join(',')
    : '';

  const metaSig = ms
    ? [
        String(ms.indexHash || ''),
        String(ms.metaUpdatedAt || 0),
        String(ms.hotelCount || 0),
        String(ms.updatedAt || ''),
        hiddenTop
      ].join('|')
    : '';

  const publicSig = ps
    ? [
        String(ps.publicHash || ''),
        String(ps.updatedAt || ''),
        hiddenTop
      ].join('|')
    : '';

  let visSig = '';
  if (uni.allotmentVisibility && typeof uni.allotmentVisibility === 'object') {
    visSig = Object.keys(uni.allotmentVisibility)
      .sort()
      .map((k) => `${k}:${uni.allotmentVisibility[k]?.ctvVisible ? 1 : 0}:${uni.allotmentVisibility[k]?.updatedAt || ''}`)
      .join(';');
  }
  const allotSig = (al || visSig)
    ? [
        String(al?.lastSuccessAt || ''),
        String(al?.fundCount ?? ''),
        visSig
      ].join('|')
    : '';

  return {
    metaSig,
    publicSig,
    allotSig,
    hasAny: Boolean(metaSig || publicSig || allotSig)
  };
}

/**
 * Compares previous vs next 3-channel signature.
 * First baseline observation (prev === null) never reports changes.
 */
export function diffLiveStampSignatures(prev, next) {
  if (!prev || !next || !next.hasAny) {
    return { changed: false, metaChanged: false, publicChanged: false, allotChanged: false };
  }
  const metaChanged = Boolean(prev.metaSig && next.metaSig && prev.metaSig !== next.metaSig);
  const publicChanged = Boolean(prev.publicSig && next.publicSig && prev.publicSig !== next.publicSig);
  const allotChanged = Boolean(prev.allotSig && next.allotSig && prev.allotSig !== next.allotSig);
  return {
    changed: metaChanged || publicChanged || allotChanged,
    metaChanged,
    publicChanged,
    allotChanged
  };
}

/**
 * Checks whether the user is currently typing in a form, editing in Visual Editor / Design Studio,
 * locked behind the auth gate, or viewing an open modal dialog.
 */
export function isUserActivelyEditing(doc = globalThis.document) {
  if (!doc) return false;
  try {
    if (doc.body?.classList?.contains('auth-locked')) return true;
    if (doc.body?.classList?.contains('tt-ve-editing') || doc.body?.classList?.contains('tt-ve-active')) return true;
    if (doc.querySelector?.('dialog[open], .tt-modal-backdrop[data-open="1"], #tt-ve-overlay:not([hidden]), .tt-ds-shell:not([hidden]), #tt-auth-gate:not([hidden])')) {
      return true;
    }
    const authGate = doc.getElementById?.('tt-auth-gate');
    if (authGate && !authGate.hidden) return true;
    const holdEls = doc.querySelectorAll?.('[data-tt-live-sync-hold="1"]');
    if (holdEls && holdEls.length) {
      for (const el of holdEls) {
        if (!el.hidden && !el.closest?.('[hidden]')) return true;
      }
    }
    const ae = doc.activeElement;
    if (ae && ae !== doc.body && ae !== doc.documentElement) {
      const tag = String(ae.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (ae.isContentEditable === true || ae.getAttribute?.('contenteditable') === 'true') return true;
    }
  } catch (_) {
    return false;
  }
  return false;
}

/**
 * Creates a lifecycle-managed live auto-sync controller.
 */
export function createLiveAutoSync({
  fetchStamp,
  onApplyUpdate,
  onDeferredNotice = null,
  isEnabled = () => true,
  isEditing = null,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  resumeMinGapMs = DEFAULT_RESUME_MIN_GAP_MS,
  deferRetryMs = DEFAULT_DEFER_RETRY_MS,
  doc = globalThis.document,
  win = globalThis.window,
  now = () => Date.now()
} = {}) {
  let running = false;
  let inFlight = false;
  let lastCheckAt = 0;
  let baseline = null;
  let pendingDiff = null;
  let pollTimer = null;
  let deferTimer = null;
  let lastError = null;

  const checkEditing = () => (typeof isEditing === 'function' ? Boolean(isEditing()) : isUserActivelyEditing(doc));

  const mergeDiff = (a, b) => ({
    changed: Boolean(a?.changed || b?.changed),
    metaChanged: Boolean(a?.metaChanged || b?.metaChanged),
    publicChanged: Boolean(a?.publicChanged || b?.publicChanged),
    allotChanged: Boolean(a?.allotChanged || b?.allotChanged)
  });

  const clearDeferTimer = () => {
    if (deferTimer) {
      clearTimeout(deferTimer);
      deferTimer = null;
    }
  };

  const scheduleDeferFlush = () => {
    clearDeferTimer();
    if (!running || !pendingDiff) return;
    deferTimer = setTimeout(() => {
      deferTimer = null;
      flushPendingIfSafe();
    }, Math.max(500, Number(deferRetryMs) || DEFAULT_DEFER_RETRY_MS));
  };

  async function flushPendingIfSafe() {
    if (!running || !pendingDiff || inFlight) return false;
    if (!isEnabled()) return false;
    if (checkEditing()) {
      scheduleDeferFlush();
      return false;
    }
    const diffToApply = pendingDiff;
    pendingDiff = null;
    clearDeferTimer();
    inFlight = true;
    try {
      await onApplyUpdate?.(diffToApply);
      return true;
    } catch (err) {
      lastError = err;
      return false;
    } finally {
      inFlight = false;
      if (pendingDiff) scheduleDeferFlush();
    }
  }

  async function checkNow({ reason = 'poll', force = false } = {}) {
    if (!running && !force) return { checked: false, reason: 'stopped' };
    if (inFlight) return { checked: false, reason: 'in_flight' };
    if (!isEnabled()) return { checked: false, reason: 'disabled' };
    if (doc && doc.visibilityState === 'hidden' && !force) {
      return { checked: false, reason: 'hidden' };
    }
    if (typeof globalThis.navigator !== 'undefined' && globalThis.navigator?.onLine === false) {
      return { checked: false, reason: 'offline' };
    }
    const t = now();
    if (!force && reason === 'resume' && lastCheckAt > 0 && (t - lastCheckAt) < resumeMinGapMs) {
      return { checked: false, reason: 'debounced' };
    }

    inFlight = true;
    lastCheckAt = t;
    try {
      const uni = await fetchStamp({ reason, force });
      const nextSig = extractLiveStampSignature(uni);
      if (!nextSig.hasAny) {
        return { checked: true, changed: false, reason: 'empty_stamp' };
      }
      if (!baseline) {
        baseline = nextSig;
        return { checked: true, changed: false, reason: 'baseline_set' };
      }
      const diff = diffLiveStampSignatures(baseline, nextSig);
      // Preserve non-empty baseline fields while advancing changed channels
      baseline = {
        metaSig: nextSig.metaSig || baseline.metaSig,
        publicSig: nextSig.publicSig || baseline.publicSig,
        allotSig: nextSig.allotSig || baseline.allotSig,
        hasAny: true
      };
      if (!diff.changed) {
        return { checked: true, changed: false, reason: 'unchanged' };
      }

      if (checkEditing()) {
        pendingDiff = pendingDiff ? mergeDiff(pendingDiff, diff) : diff;
        try { onDeferredNotice?.(pendingDiff); } catch (_) {}
        scheduleDeferFlush();
        return { checked: true, changed: true, deferred: true, diff: pendingDiff };
      }

      const appliedDiff = pendingDiff ? mergeDiff(pendingDiff, diff) : diff;
      pendingDiff = null;
      clearDeferTimer();
      await onApplyUpdate?.(appliedDiff);
      return { checked: true, changed: true, applied: true, diff: appliedDiff };
    } catch (err) {
      lastError = err;
      return { checked: true, changed: false, error: err };
    } finally {
      inFlight = false;
      if (pendingDiff && !deferTimer) scheduleDeferFlush();
    }
  }

  const onVisibilityChange = () => {
    if (!running) return;
    if (doc?.visibilityState === 'visible') {
      if (pendingDiff) {
        flushPendingIfSafe();
      } else {
        checkNow({ reason: 'resume' });
      }
    }
  };

  const onWindowFocus = () => {
    if (!running) return;
    if (pendingDiff) {
      flushPendingIfSafe();
    } else {
      checkNow({ reason: 'resume' });
    }
  };

  const onInteractionEnd = () => {
    if (!running || !pendingDiff) return;
    setTimeout(() => { flushPendingIfSafe(); }, 180);
  };

  function seedBaseline(uni) {
    const sig = extractLiveStampSignature(uni);
    if (sig.hasAny) baseline = sig;
  }

  function start() {
    if (running) return;
    running = true;
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(() => {
      if (pendingDiff) {
        flushPendingIfSafe();
      } else {
        checkNow({ reason: 'poll' });
      }
    }, Math.max(5_000, Number(pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS));

    doc?.addEventListener?.('visibilitychange', onVisibilityChange);
    doc?.addEventListener?.('focusout', onInteractionEnd, true);
    win?.addEventListener?.('focus', onWindowFocus);
  }

  function stop() {
    running = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    clearDeferTimer();
    doc?.removeEventListener?.('visibilitychange', onVisibilityChange);
    doc?.removeEventListener?.('focusout', onInteractionEnd, true);
    win?.removeEventListener?.('focus', onWindowFocus);
  }

  return {
    start,
    stop,
    checkNow,
    flushPendingIfSafe,
    seedBaseline,
    getState: () => ({
      running,
      inFlight,
      lastCheckAt,
      baseline,
      pendingDiff,
      lastError
    })
  };
}
