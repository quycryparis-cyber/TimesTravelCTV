/* TimesTravelCTV v6.8.0 — Single-Box Date Range Picker (Mục 1)
 * - Keeps 2 hidden proxy <input type="date" class="sr-only" tabindex="-1" aria-hidden="true"> for v6.6 test compatibility
 * - Prevents toDate <= fromDate; tap 1 = check-in, tap 2 = check-out + highlight + auto-close
 * - Cancel / outside click / Escape restores prior range without firing onChange
 * - Mobile vertical month scroll, Desktop 2-month horizontal view with prev/next arrows
 * - Zero-Emoji, Zero-CDN, ESLint clean
 */

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function parseIsoUtc(iso) {
  const m = ISO_RE.exec(String(iso || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

function toIsoUtc(y, mo0, d) {
  return `${String(y).padStart(4, '0')}-${String(mo0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function todayIso() {
  const now = new Date();
  return toIsoUtc(now.getFullYear(), now.getMonth(), now.getDate());
}

function addDaysIso(iso, delta) {
  const dt = parseIsoUtc(iso);
  if (!dt) return '';
  dt.setUTCDate(dt.getUTCDate() + delta);
  return toIsoUtc(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
}

function formatDayMonth(iso) {
  const m = ISO_RE.exec(String(iso || '').trim());
  if (!m) return '';
  return `${m[3]}/${m[2]}`;
}

function formatDayMonthYear(iso) {
  const m = ISO_RE.exec(String(iso || '').trim());
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function diffCalendarNights(fromIso, toIso) {
  const a = parseIsoUtc(fromIso);
  const b = parseIsoUtc(toIso);
  if (!a || !b) return 0;
  const diff = Math.round((b.getTime() - a.getTime()) / 86400000);
  return diff > 0 ? diff : 0;
}

export function formatCompactRangeLabel(fromIso, toIso, { singleDate = false, allowSameDay = false, placeholder = '' } = {}) {
  const f = parseIsoUtc(fromIso) ? String(fromIso).trim() : '';
  const t = parseIsoUtc(toIso) ? String(toIso).trim() : '';
  if (singleDate) {
    return f ? formatDayMonthYear(f) : (placeholder || 'Chọn ngày đi');
  }
  if (allowSameDay) {
    if (!f && !t) return placeholder || 'Chọn khoảng ngày';
    const start = f || t;
    const end = t || f;
    if (start === end) return formatDayMonthYear(start);
    const a = start <= end ? start : end;
    const b = start <= end ? end : start;
    return `${formatDayMonthYear(a)} → ${formatDayMonthYear(b)}`;
  }
  if (!f || !t) return placeholder || 'Chọn ngày nhận – trả phòng';
  const nights = diffCalendarNights(f, t);
  if (nights <= 0) return placeholder || 'Chọn ngày nhận – trả phòng';
  return `${formatDayMonth(f)} → ${formatDayMonth(t)} · ${nights} đêm`;
}

function applyAttrs(el, attrs, { stripRequired = false } = {}) {
  if (!el || !attrs || typeof attrs !== 'object') return;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    if (stripRequired && k.toLowerCase() === 'required') continue;
    if (k === 'className' || k === 'class') {
      const extra = String(v).trim();
      if (extra) el.className = `${el.className} ${extra}`.trim();
    } else {
      el.setAttribute(k, String(v));
    }
  }
}

function dispatchInputEvents(input, doc) {
  if (!input) return;
  const EventCtor = doc?.defaultView?.Event || Event;
  try {
    input.dispatchEvent(new EventCtor('input', { bubbles: true }));
    input.dispatchEvent(new EventCtor('change', { bubbles: true }));
  } catch (_) {}
}

export function mountDateRangePicker(hostEl, opts = {}) {
  const doc = opts.doc || hostEl?.ownerDocument || globalThis.document;
  if (!hostEl || !doc) throw new Error('DATE_RANGE_PICKER_HOST_REQUIRED');

  const singleDate = opts.singleDate === true;
  const allowSameDay = !singleDate && opts.allowSameDay === true;
  const clearCommits = opts.clearCommits !== undefined ? opts.clearCommits === true : allowSameDay;
  const placeholder = String(opts.placeholder || '').trim();
  const minDate = parseIsoUtc(opts.minDate) ? String(opts.minDate).trim() : '';
  const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;

  let committedFrom = parseIsoUtc(opts.fromDate) ? String(opts.fromDate).trim() : '';
  let committedTo = singleDate
    ? committedFrom
    : (parseIsoUtc(opts.toDate) ? String(opts.toDate).trim() : '');
  if (!singleDate && committedFrom && committedTo) {
    if (allowSameDay) {
      if (committedTo < committedFrom) {
        const tmp = committedFrom;
        committedFrom = committedTo;
        committedTo = tmp;
      }
    } else if (diffCalendarNights(committedFrom, committedTo) <= 0) {
      committedTo = addDaysIso(committedFrom, 1);
    }
  } else if (allowSameDay && committedFrom && !committedTo) {
    committedTo = committedFrom;
  } else if (allowSameDay && !committedFrom && committedTo) {
    committedFrom = committedTo;
  }

  let draftFrom = committedFrom;
  let draftTo = committedTo;
  let pickingSecond = false;
  let isOpen = false;
  let isDispatchingInternal = false;
  let destroyed = false;

  const initBase = parseIsoUtc(committedFrom || minDate || todayIso()) || new Date();
  let viewYear = initBase.getUTCFullYear();
  let viewMonth0 = initBase.getUTCMonth();

  const root = doc.createElement('div');
  root.className = 'tt-drp';
  root.setAttribute('data-tt-drp', singleDate ? 'single' : (allowSameDay ? 'filter-range' : 'range'));

  // Preserve 2 proxy <input type="date" class="sr-only" tabindex="-1" aria-hidden="true"> for v6.6 compatibility.
  // Never keep native `required` on sr-only proxy inputs (iOS Safari / Zalo WebView blocks form submit silently on hidden controls).
  const fromInput = doc.createElement('input');
  fromInput.type = 'date';
  fromInput.className = 'sr-only';
  fromInput.tabIndex = -1;
  fromInput.setAttribute('aria-hidden', 'true');
  applyAttrs(fromInput, opts.fromInputAttrs, { stripRequired: true });
  fromInput.required = false;
  fromInput.removeAttribute('required');
  fromInput.value = committedFrom;

  const toInput = doc.createElement('input');
  toInput.type = 'date';
  toInput.className = 'sr-only';
  toInput.tabIndex = -1;
  toInput.setAttribute('aria-hidden', 'true');
  applyAttrs(toInput, opts.toInputAttrs, { stripRequired: true });
  toInput.required = false;
  toInput.removeAttribute('required');
  toInput.value = singleDate ? committedFrom : committedTo;

  const triggerBtn = doc.createElement('button');
  triggerBtn.type = 'button';
  triggerBtn.className = 'tt-drp-trigger';
  triggerBtn.setAttribute('aria-haspopup', 'dialog');
  triggerBtn.setAttribute('aria-expanded', 'false');

  const triggerText = doc.createElement('span');
  triggerText.className = 'tt-drp-label';
  triggerBtn.appendChild(triggerText);

  const popover = doc.createElement('div');
  popover.className = 'tt-drp-popover';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', singleDate ? 'Chọn ngày' : (allowSameDay ? 'Chọn khoảng ngày lọc' : 'Chọn ngày nhận và trả phòng'));
  popover.hidden = true;

  const header = doc.createElement('div');
  header.className = 'tt-drp-header';

  const prevBtn = doc.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'tt-drp-nav tt-drp-prev';
  prevBtn.setAttribute('aria-label', 'Tháng trước');
  prevBtn.textContent = '‹';

  const hintEl = doc.createElement('div');
  hintEl.className = 'tt-drp-hint';

  const nextBtn = doc.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'tt-drp-nav tt-drp-next';
  nextBtn.setAttribute('aria-label', 'Tháng sau');
  nextBtn.textContent = '›';

  header.append(prevBtn, hintEl, nextBtn);

  const monthsWrap = doc.createElement('div');
  monthsWrap.className = 'tt-drp-months';

  const footer = doc.createElement('div');
  footer.className = 'tt-drp-footer';

  const clearBtn = doc.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'tt-drp-clear';
  clearBtn.setAttribute('data-tt-drp-clear', '1');
  clearBtn.textContent = 'Xóa ngày';

  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'tt-drp-cancel';
  cancelBtn.textContent = 'Hủy';

  footer.append(clearBtn, cancelBtn);
  popover.append(header, monthsWrap, footer);
  root.append(fromInput, toInput, triggerBtn, popover);
  hostEl.appendChild(root);

  function isMobileLayout() {
    const w = Number(doc?.defaultView?.innerWidth || globalThis.window?.innerWidth || 1024);
    return w > 0 && w < 700;
  }

  function updateTriggerLabel() {
    triggerText.textContent = formatCompactRangeLabel(committedFrom, committedTo, { singleDate, allowSameDay, placeholder });
    triggerBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  }

  function syncInputsFromCommitted({ emitDom = false } = {}) {
    fromInput.value = committedFrom;
    toInput.value = singleDate ? committedFrom : committedTo;
    if (emitDom) {
      isDispatchingInternal = true;
      try {
        dispatchInputEvents(fromInput, doc);
        if (!singleDate) dispatchInputEvents(toInput, doc);
      } finally {
        isDispatchingInternal = false;
      }
    }
  }

  function buildMonthEl(year, month0) {
    const box = doc.createElement('div');
    box.className = 'tt-drp-month';

    const title = doc.createElement('div');
    title.className = 'tt-drp-month-title';
    title.textContent = `Tháng ${month0 + 1} / ${year}`;
    box.appendChild(title);

    const wkRow = doc.createElement('div');
    wkRow.className = 'tt-drp-weekdays';
    for (const w of WEEKDAY_LABELS) {
      const sp = doc.createElement('span');
      sp.textContent = w;
      wkRow.appendChild(sp);
    }
    box.appendChild(wkRow);

    const grid = doc.createElement('div');
    grid.className = 'tt-drp-grid';

    const firstDay = new Date(Date.UTC(year, month0, 1));
    const offset = (firstDay.getUTCDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();

    for (let i = 0; i < offset; i++) {
      const pad = doc.createElement('span');
      pad.className = 'tt-drp-empty';
      grid.appendChild(pad);
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const iso = toIsoUtc(year, month0, d);
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'tt-drp-day';
      btn.setAttribute('data-date', iso);
      btn.textContent = String(d);

      const disabled = Boolean(minDate && iso < minDate);
      if (disabled) {
        btn.disabled = true;
        btn.classList.add('is-disabled');
      }
      if (draftFrom && iso === draftFrom) btn.classList.add('is-start');
      if (!singleDate && draftTo && iso === draftTo) btn.classList.add('is-end');
      if (!singleDate && draftFrom && draftTo && iso > draftFrom && iso < draftTo) {
        btn.classList.add('is-in-range');
      }

      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (disabled) return;
        handleDayTap(iso);
      });
      grid.appendChild(btn);
    }

    box.appendChild(grid);
    return box;
  }

  function renderCalendar() {
    const mobile = isMobileLayout();
    popover.classList.toggle('is-mobile', mobile);
    monthsWrap.classList.toggle('is-vertical', mobile);
    monthsWrap.innerHTML = '';

    if (singleDate) {
      hintEl.textContent = draftFrom ? `Ngày đã chọn: ${formatDayMonthYear(draftFrom)}` : 'Chọn 1 ngày';
    } else if (allowSameDay) {
      if (pickingSecond && draftFrom) {
        hintEl.textContent = `Từ ${formatDayMonthYear(draftFrom)} · Chọn ngày kết thúc (chạm lại để lọc 1 ngày)`;
      } else if (draftFrom && draftTo) {
        hintEl.textContent = formatCompactRangeLabel(draftFrom, draftTo, { allowSameDay: true, placeholder });
      } else {
        hintEl.textContent = 'Chọn ngày bắt đầu';
      }
    } else if (pickingSecond && draftFrom) {
      hintEl.textContent = `Nhận ${formatDayMonth(draftFrom)} · Chọn ngày trả phòng`;
    } else if (draftFrom && draftTo) {
      hintEl.textContent = formatCompactRangeLabel(draftFrom, draftTo);
    } else {
      hintEl.textContent = 'Chọn ngày nhận phòng';
    }

    const monthCount = mobile ? 6 : 2;
    for (let i = 0; i < monthCount; i++) {
      const d = new Date(Date.UTC(viewYear, viewMonth0 + i, 1));
      monthsWrap.appendChild(buildMonthEl(d.getUTCFullYear(), d.getUTCMonth()));
    }
  }

  function commitRange(nextFrom, nextTo, { silent = false, emitDom = true } = {}) {
    committedFrom = nextFrom;
    committedTo = singleDate ? nextFrom : nextTo;
    draftFrom = committedFrom;
    draftTo = committedTo;
    pickingSecond = false;
    // Set BOTH proxy inputs synchronously BEFORE calling onChange or dispatching DOM events
    // so callers reading either input or onChange always see the atomic new (fromDate, toDate) pair.
    syncInputsFromCommitted({ emitDom: false });
    updateTriggerLabel();
    if (!silent && onChange) {
      onChange(getRange());
    }
    if (emitDom) {
      syncInputsFromCommitted({ emitDom: true });
    }
  }

  function handleDayTap(iso) {
    if (singleDate) {
      commitRange(iso, iso, { silent: false, emitDom: true });
      close({ restore: false });
      return;
    }
    if (allowSameDay) {
      if (!pickingSecond || !draftFrom || iso < draftFrom) {
        draftFrom = iso;
        draftTo = '';
        pickingSecond = true;
        renderCalendar();
        return;
      }
      // Second tap >= draftFrom (including iso === draftFrom for single-day filter) -> commit & auto-close
      draftTo = iso;
      pickingSecond = false;
      commitRange(draftFrom, draftTo, { silent: false, emitDom: true });
      close({ restore: false });
      return;
    }
    if (!pickingSecond || !draftFrom || iso <= draftFrom) {
      // First tap (or tapping date <= check-in restarts check-in, strictly forbidding toDate <= fromDate)
      draftFrom = iso;
      draftTo = '';
      pickingSecond = true;
      renderCalendar();
      return;
    }
    // Second tap strictly after draftFrom -> highlight, commit & auto-close
    draftTo = iso;
    pickingSecond = false;
    commitRange(draftFrom, draftTo, { silent: false, emitDom: true });
    close({ restore: false });
  }

  function open() {
    if (destroyed) return;
    draftFrom = committedFrom;
    draftTo = committedTo;
    pickingSecond = false;
    const base = parseIsoUtc(committedFrom || minDate || todayIso());
    if (base) {
      viewYear = base.getUTCFullYear();
      viewMonth0 = base.getUTCMonth();
    }
    isOpen = true;
    popover.hidden = false;
    renderCalendar();
    updateTriggerLabel();
  }

  function close({ restore = true } = {}) {
    if (!isOpen) return;
    if (restore) {
      draftFrom = committedFrom;
      draftTo = committedTo;
      pickingSecond = false;
    }
    isOpen = false;
    popover.hidden = true;
    updateTriggerLabel();
  }

  function getRange() {
    const proxyFrom = parseIsoUtc(fromInput.value) ? String(fromInput.value).trim() : '';
    const proxyTo = singleDate
      ? proxyFrom
      : (parseIsoUtc(toInput.value) ? String(toInput.value).trim() : '');

    // Reconcile if proxy inputs were populated programmatically without firing change/input events
    if (!committedFrom && proxyFrom) {
      committedFrom = proxyFrom;
      committedTo = singleDate ? proxyFrom : proxyTo;
      if (!singleDate && committedFrom) {
        if (allowSameDay) {
          if (!committedTo) committedTo = committedFrom;
          else if (committedTo < committedFrom) {
            const tmp = committedFrom;
            committedFrom = committedTo;
            committedTo = tmp;
          }
        } else if (!committedTo || diffCalendarNights(committedFrom, committedTo) <= 0) {
          committedTo = addDaysIso(committedFrom, 1);
        }
      }
      draftFrom = committedFrom;
      draftTo = committedTo;
      syncInputsFromCommitted({ emitDom: false });
      updateTriggerLabel();
    } else if (committedFrom) {
      // Auto-heal check-out if invalid and re-sync proxy inputs if cleared (e.g., form.reset())
      if (!singleDate && !allowSameDay && (!committedTo || diffCalendarNights(committedFrom, committedTo) <= 0)) {
        committedTo = addDaysIso(committedFrom, 1);
        draftTo = committedTo;
        updateTriggerLabel();
      }
      const expectedTo = singleDate ? committedFrom : committedTo;
      if (fromInput.value !== committedFrom || toInput.value !== expectedTo) {
        syncInputsFromCommitted({ emitDom: false });
      }
    }

    return {
      fromDate: committedFrom,
      toDate: singleDate ? committedFrom : committedTo,
      nights: singleDate ? 0 : diffCalendarNights(committedFrom, committedTo)
    };
  }

  function setRange(from, to, { silent = false } = {}) {
    if (isDispatchingInternal) return;
    let f = parseIsoUtc(from) ? String(from).trim() : '';
    let t = singleDate ? f : (parseIsoUtc(to) ? String(to).trim() : '');
    if (!singleDate && f && t) {
      if (allowSameDay) {
        if (t < f) {
          const tmp = f;
          f = t;
          t = tmp;
        }
      } else if (diffCalendarNights(f, t) <= 0) {
        t = addDaysIso(f, 1);
      }
    } else if (allowSameDay && f && !t) {
      t = f;
    } else if (allowSameDay && !f && t) {
      f = t;
    }
    commitRange(f, t, { silent, emitDom: false });
    if (isOpen) renderCalendar();
  }

  const onTriggerClick = (ev) => {
    ev.stopPropagation();
    if (isOpen) close({ restore: true });
    else open();
  };

  const onPrevClick = (ev) => {
    ev.stopPropagation();
    const d = new Date(Date.UTC(viewYear, viewMonth0 - 1, 1));
    viewYear = d.getUTCFullYear();
    viewMonth0 = d.getUTCMonth();
    renderCalendar();
  };

  const onNextClick = (ev) => {
    ev.stopPropagation();
    const d = new Date(Date.UTC(viewYear, viewMonth0 + 1, 1));
    viewYear = d.getUTCFullYear();
    viewMonth0 = d.getUTCMonth();
    renderCalendar();
  };

  const onClearClick = (ev) => {
    ev.stopPropagation();
    draftFrom = '';
    draftTo = '';
    pickingSecond = false;
    if (clearCommits) {
      commitRange('', '', { silent: false, emitDom: true });
      close({ restore: false });
      return;
    }
    renderCalendar();
  };

  const onCancelClick = (ev) => {
    ev.stopPropagation();
    close({ restore: true });
  };

  const onDocClick = (ev) => {
    if (!isOpen) return;
    const target = ev?.target;
    if (!target) return;
    if (root.contains(target)) return;
    if (typeof ev.composedPath === 'function' && ev.composedPath().includes(root)) return;
    if (!doc.contains(target)) return;
    close({ restore: true });
  };

  const onDocKeyDown = (ev) => {
    if (isOpen && ev.key === 'Escape') {
      close({ restore: true });
    }
  };

  const syncFromProxyInputs = () => {
    if (isDispatchingInternal) return;
    let f = parseIsoUtc(fromInput.value) ? String(fromInput.value).trim() : '';
    let t = singleDate ? f : (parseIsoUtc(toInput.value) ? String(toInput.value).trim() : '');
    if (!singleDate && f && t) {
      if (allowSameDay) {
        if (t < f) {
          const tmp = f;
          f = t;
          t = tmp;
          fromInput.value = f;
          toInput.value = t;
        }
      } else if (diffCalendarNights(f, t) <= 0) {
        t = addDaysIso(f, 1);
        toInput.value = t;
      }
    } else if (allowSameDay && f && !t) {
      t = f;
      toInput.value = t;
    } else if (allowSameDay && !f && t) {
      f = t;
      fromInput.value = f;
    }
    if (f === committedFrom && t === committedTo) return;
    committedFrom = f;
    committedTo = t;
    draftFrom = f;
    draftTo = t;
    updateTriggerLabel();
    if (isOpen) renderCalendar();
    if (onChange) onChange(getRange());
  };

  triggerBtn.addEventListener('click', onTriggerClick);
  prevBtn.addEventListener('click', onPrevClick);
  nextBtn.addEventListener('click', onNextClick);
  clearBtn.addEventListener('click', onClearClick);
  cancelBtn.addEventListener('click', onCancelClick);
  fromInput.addEventListener('input', syncFromProxyInputs);
  toInput.addEventListener('input', syncFromProxyInputs);
  fromInput.addEventListener('change', syncFromProxyInputs);
  toInput.addEventListener('change', syncFromProxyInputs);
  doc.addEventListener('click', onDocClick);
  doc.addEventListener('keydown', onDocKeyDown);

  updateTriggerLabel();

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    triggerBtn.removeEventListener('click', onTriggerClick);
    prevBtn.removeEventListener('click', onPrevClick);
    nextBtn.removeEventListener('click', onNextClick);
    clearBtn.removeEventListener('click', onClearClick);
    cancelBtn.removeEventListener('click', onCancelClick);
    fromInput.removeEventListener('input', syncFromProxyInputs);
    toInput.removeEventListener('input', syncFromProxyInputs);
    fromInput.removeEventListener('change', syncFromProxyInputs);
    toInput.removeEventListener('change', syncFromProxyInputs);
    doc.removeEventListener('click', onDocClick);
    doc.removeEventListener('keydown', onDocKeyDown);
    if (root.parentNode) root.parentNode.removeChild(root);
  }

  return {
    el: root,
    fromInput,
    toInput,
    getRange,
    setRange,
    open,
    close: () => close({ restore: true }),
    destroy
  };
}
