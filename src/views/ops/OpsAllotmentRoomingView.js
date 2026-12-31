/**
 * Times Travel CTV v6.8.31 — Batch 4 (The 19 #5) KLV Quy Om & Clean Rooming List View
 * (src/views/ops/OpsAllotmentRoomingView.js)
 * Export: renderOpsAllotmentRoomingView(hostEl, ctx, params = {})
 *
 * Features:
 *   - Hotel selector, Fund Batch selector (distinguishing Ngay thuong / 30/4 / Phao hoa by composite key
 *     supplierCode + batchId + parentCode), Stay Date Range filter, Room Type filter (Case 17)
 *   - Displays matching bookings with Connecting room grouping (Cases 4 & 15), explicit CHO / TBA /
 *     'Dang cho NCC xac nhan huy' warnings (Cases 10, 11, 16), and optimistic-lock version badge
 *   - Inline guest name editor enforcing expectedVersion optimistic lock (Case 19)
 *   - Button 'Sao chep danh sach gui khach san' opens Preview Modal verifying latest versionHash,
 *     rendering clean 7-column supplier table (0 NET / 0 TIMESBK / 0 CTV PII), and recording honest
 *     COPIED_NO_EMAIL_PROOF status (NEVER auto-sends supplier email — Case 18)
 *   - 0 Unicode Emoji, clean inline SVG only, strictly safe DOM construction
 */
import {
  QUY_OM_COPY_STATUSES,
  QUY_OM_DISPLAY_MISSING,
  QUY_OM_SPLIT_STATUSES,
  ROOMING_LIST_SUPPLIER_COLUMNS,
  evaluateRoomingCopyAttempt,
  formatCleanRoomingListForSupplier,
  validateQuyOmGuestPolicy
} from '../../AllotmentEngine.js';

const SVG_COPY_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
const SVG_WARN_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>';
const SVG_LINK_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>';
const SVG_REFRESH_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>';

function makeSvgEl(doc, htmlStr) {
  const wrap = doc.createElement('span');
  wrap.className = 'ops-quyom-svg-icon';
  wrap.innerHTML = htmlStr;
  return wrap;
}

async function callAllotmentApi(ctx, payload) {
  if (ctx?.allotmentApi && typeof ctx.allotmentApi.request === 'function') {
    return ctx.allotmentApi.request(payload);
  }
  if (ctx?.client && typeof ctx.client._request === 'function') {
    return ctx.client._request('/api/ops-allotment-splits', { method: 'POST', body: payload });
  }
  const res = await fetch('/api/ops-allotment-splits', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({ ok: false, error: 'PARSE_ERROR' }));
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `HTTP_${res.status}`);
    err.status = res.status;
    err.code = data?.error || '';
    err.data = data;
    throw err;
  }
  return data;
}

function formatStatusBadge(split) {
  const st = String(split?.status || '');
  if (st === QUY_OM_SPLIT_STATUSES.PENDING_CANCEL_CONFIRMATION) {
    return { cls: 'ops-badge-amber', text: 'Đang chờ NCC xác nhận hủy (chưa nhả quỹ)' };
  }
  if (st === QUY_OM_SPLIT_STATUSES.CONFIRMED_CANCELLED) {
    return { cls: 'ops-badge-muted', text: 'Đã hủy & trả quỹ về nguồn gốc' };
  }
  if (st === QUY_OM_SPLIT_STATUSES.PROPOSED) {
    return { cls: 'ops-badge-blue', text: 'Đề nghị tách (chưa trừ quỹ)' };
  }
  if (st === QUY_OM_SPLIT_STATUSES.PENDING_INCOMPLETE) {
    return { cls: 'ops-badge-amber', text: 'Thiếu dữ kiện (CHỜ — chưa trừ quỹ)' };
  }
  if (st === QUY_OM_SPLIT_STATUSES.CONFIRMED) {
    return { cls: 'ops-badge-green', text: 'NCC đã xác nhận' };
  }
  return { cls: 'ops-badge-muted', text: st || QUY_OM_DISPLAY_MISSING };
}

function ensureAllotmentCompactStyles(doc) {
  const head = doc.head || doc.getElementsByTagName('head')[0];
  if (!head || head.querySelector('style[data-tt-ops-quyom-css="1"]')) return;
  const style = doc.createElement('style');
  style.setAttribute('data-tt-ops-quyom-css', '1');
  style.textContent = `
#tt-ops-root .ops-quyom-rooming-view { display: flex; flex-direction: column; gap: 7px; width: 100%; max-width: 100%; }
#tt-ops-root .ops-quyom-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
#tt-ops-root .ops-quyom-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
#tt-ops-root .ops-quyom-header h2 { margin: 0; font-size: 19px; font-weight: 800; line-height: 1.25; }
#tt-ops-root .ops-quyom-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
#tt-ops-root .ops-quyom-filters { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; padding: 8px 10px; background: var(--ops-card, #fff); border: 1px solid var(--ops-border, #e5e7eb); border-radius: 12px; }
#tt-ops-root .ops-quyom-field { display: flex; flex-direction: column; gap: 3px; font-size: 12px; font-weight: 700; color: var(--ops-muted, #64748b); }
#tt-ops-root .ops-quyom-bookings-table th, #tt-ops-root .ops-quyom-bookings-table td { padding: 6px 8px; }
`;
  head.appendChild(style);
}

export async function renderOpsAllotmentRoomingView(hostEl, ctx = {}, params = {}) {
  const doc = ctx.doc || document;
  ensureAllotmentCompactStyles(doc);
  let destroyed = false;

  const filters = {
    supplierCode: String(params.supplierCode || ''),
    batchId: String(params.batchId || ''),
    roomType: String(params.roomType || ''),
    fromDate: String(params.fromDate || ''),
    toDate: String(params.toDate || '')
  };

  let stateData = {
    versionHash: '',
    roomingVersionMax: 0,
    hotels: [],
    batches: [],
    roomTypes: [],
    nights: [],
    splits: [],
    cleanRoomingList: formatCleanRoomingListForSupplier([]),
    auditLog: []
  };

  let lastCopyStatus = QUY_OM_COPY_STATUSES.NOT_COPIED;
  let lastCopyMessage = '';
  let lastCopiedSnapshotRows = null;
  let previewOpen = false;
  let previewStaleAlert = null;
  let editingSplitId = '';
  let editErrorBanner = '';
  let loading = false;
  let loadError = '';

  const policyBySupplier = (params.policyBySupplier && typeof params.policyBySupplier === 'object')
    ? params.policyBySupplier
    : (ctx.policyBySupplier || {});

  hostEl.innerHTML = '';
  const root = doc.createElement('section');
  root.className = 'ops-quyom-rooming-view';
  root.setAttribute('data-quyom-view', '1');
  hostEl.appendChild(root);

  async function fetchRoomingData() {
    if (destroyed) return null;
    loading = true;
    loadError = '';
    render();
    try {
      const res = await callAllotmentApi(ctx, {
        action: 'get_rooming_list',
        ...filters,
        policyBySupplier
      });
      if (destroyed) return null;
      const cleanList = res.cleanRoomingList || formatCleanRoomingListForSupplier(res.splits || [], { policyBySupplier });
      stateData = {
        versionHash: res.versionHash || cleanList.versionHash || '',
        roomingVersionMax: Number(res.roomingVersionMax || cleanList.roomingVersionMax || 0),
        hotels: Array.isArray(res.hotels) ? res.hotels : [],
        batches: Array.isArray(res.batches) ? res.batches : [],
        roomTypes: Array.isArray(res.roomTypes) ? res.roomTypes : [],
        nights: Array.isArray(res.nights) ? res.nights : [],
        splits: Array.isArray(res.splits) ? res.splits : [],
        cleanRoomingList: cleanList,
        auditLog: Array.isArray(res.auditLog) ? res.auditLog : []
      };
      loading = false;
      render();
      return stateData;
    } catch (err) {
      if (destroyed) return null;
      loading = false;
      loadError = err?.message || 'Không thể tải danh sách Quỹ Ôm & Rooming List.';
      render();
      return null;
    }
  }

  async function openCleanCopyPreview() {
    const clientHashBeforeCheck = stateData.versionHash;
    const prevRows = stateData.cleanRoomingList?.rows || [];
    previewStaleAlert = null;

    // Live version verification before opening preview (Case 18!)
    try {
      const latest = await callAllotmentApi(ctx, {
        action: 'get_rooming_list',
        ...filters,
        policyBySupplier
      });
      const latestClean = latest.cleanRoomingList || formatCleanRoomingListForSupplier(latest.splits || [], { policyBySupplier });
      const latestHash = latest.versionHash || latestClean.versionHash || '';
      if (clientHashBeforeCheck && latestHash && clientHashBeforeCheck !== latestHash) {
        const check = evaluateRoomingCopyAttempt({
          currentVersionHash: latestHash,
          clientVersionHash: clientHashBeforeCheck,
          hasRealEmailProof: false,
          previousSnapshotRows: prevRows,
          currentSnapshotRows: latestClean.rows
        });
        previewStaleAlert = check;
        stateData = {
          ...stateData,
          versionHash: latestHash,
          roomingVersionMax: Number(latest.roomingVersionMax || latestClean.roomingVersionMax || 0),
          splits: Array.isArray(latest.splits) ? latest.splits : stateData.splits,
          nights: Array.isArray(latest.nights) ? latest.nights : stateData.nights,
          cleanRoomingList: latestClean
        };
      }
    } catch (_) {
      // Keep local snapshot if refresh fails
    }

    previewOpen = true;
    render();
  }

  async function confirmCopyCleanList() {
    const clean = stateData.cleanRoomingList || formatCleanRoomingListForSupplier(stateData.splits, { policyBySupplier });
    const hashToVerify = stateData.versionHash || clean.versionHash;

    // Copy plain clean supplier text to clipboard (NEVER auto-sends supplier email!)
    try {
      if (ctx.clipboard && typeof ctx.clipboard.writeText === 'function') {
        await ctx.clipboard.writeText(clean.plainText);
      } else if (typeof navigator !== 'undefined' && navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(clean.plainText);
      }
    } catch (_) {
      // Clipboard may be unavailable in headless test environments
    }

    try {
      const res = await callAllotmentApi(ctx, {
        action: 'record_rooming_copy',
        ...filters,
        clientVersionHash: hashToVerify,
        previousSnapshotRows: lastCopiedSnapshotRows || clean.rows,
        policyBySupplier
      });
      lastCopyStatus = res?.copyStatus || QUY_OM_COPY_STATUSES.COPIED_NO_EMAIL_PROOF;
      lastCopyMessage = res?.message || 'Đã sao chép danh sách sạch (chưa có bằng chứng email gửi NCC).';
      lastCopiedSnapshotRows = clean.rows;
      previewStaleAlert = null;
      ctx.onToast?.(lastCopyMessage, 'success');
    } catch (err) {
      if (err?.status === 409 || err?.code === 'STALE_VERSION_WARNING' || err?.data?.stale) {
        lastCopyStatus = QUY_OM_COPY_STATUSES.STALE_VERSION_BLOCKED;
        previewStaleAlert = {
          stale: true,
          message: err?.data?.message || 'Danh sách đã có phiên bản mới, vui lòng làm mới và kiểm tra thay đổi trước khi sao chép.',
          diff: err?.data?.diff || []
        };
        if (err?.data?.cleanRoomingList) {
          stateData.cleanRoomingList = err.data.cleanRoomingList;
          stateData.versionHash = err.data.currentVersionHash || err.data.cleanRoomingList.versionHash;
        }
        ctx.onToast?.(previewStaleAlert.message, 'warning');
      } else {
        lastCopyStatus = QUY_OM_COPY_STATUSES.COPIED_NO_EMAIL_PROOF;
        lastCopyMessage = 'Đã sao chép cục bộ (chưa ghi được nhật ký máy chủ — chưa có bằng chứng gửi email).';
      }
    }
    render();
  }

  async function saveEditedGuestNames(split, rawGuestNamesText) {
    editErrorBanner = '';
    const names = String(rawGuestNamesText || '')
      .split(/[\n,;]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    const updatedGuests = names.map((fullName, idx) => ({
      guestSlotId: split.guests?.[idx]?.guestSlotId || `G${idx + 1}`,
      fullName
    }));
    try {
      await callAllotmentApi(ctx, {
        action: 'update_guest_names',
        splitId: split.splitId,
        expectedVersion: Number(split.roomingVersion || 1),
        guests: updatedGuests
      });
      editingSplitId = '';
      ctx.onToast?.('Đã cập nhật tên khách (không trừ thêm tồn quỹ).', 'success');
      await fetchRoomingData();
    } catch (err) {
      if (err?.status === 409 || err?.code === 'VERSION_CONFLICT') {
        editErrorBanner = `Xung đột phiên bản (hiện tại v${err?.data?.currentVersion || '?'}). Người khác vừa sửa bản ghi này — vui lòng tải lại trước khi lưu.`;
      } else {
        editErrorBanner = err?.message || 'Không thể lưu tên khách.';
      }
      render();
    }
  }

  function renderFilterBar() {
    const bar = doc.createElement('div');
    bar.className = 'ops-quyom-filters';

    // 1. Hotel selector
    const hotelWrap = doc.createElement('label');
    hotelWrap.className = 'ops-quyom-field';
    hotelWrap.textContent = 'Khách sạn ';
    const hotelSel = doc.createElement('select');
    hotelSel.setAttribute('data-quyom-filter', 'hotel');
    const optAllH = doc.createElement('option');
    optAllH.value = '';
    optAllH.textContent = 'Tất cả khách sạn Quỹ Ôm';
    hotelSel.appendChild(optAllH);
    for (const h of stateData.hotels) {
      const opt = doc.createElement('option');
      opt.value = h.supplierCode;
      opt.textContent = `${h.hotelName} (${h.supplierCode})`;
      if (filters.supplierCode === h.supplierCode) opt.selected = true;
      hotelSel.appendChild(opt);
    }
    hotelSel.addEventListener('change', () => {
      filters.supplierCode = hotelSel.value;
      filters.batchId = '';
      fetchRoomingData();
    });
    hotelWrap.appendChild(hotelSel);

    // 2. Fund Batch selector (distinguishing Ngay thuong / 30/4 / Phao hoa by composite key)
    const batchWrap = doc.createElement('label');
    batchWrap.className = 'ops-quyom-field';
    batchWrap.textContent = 'Đợt quỹ (Khóa ghép) ';
    const batchSel = doc.createElement('select');
    batchSel.setAttribute('data-quyom-filter', 'batch');
    const optAllB = doc.createElement('option');
    optAllB.value = '';
    optAllB.textContent = 'Tất cả đợt quỹ';
    batchSel.appendChild(optAllB);
    const visibleBatches = stateData.batches.filter((b) => !filters.supplierCode || b.supplierCode === filters.supplierCode);
    for (const b of visibleBatches) {
      const opt = doc.createElement('option');
      opt.value = b.batchId;
      opt.setAttribute('data-composite-key', b.compositeBatchKey || `${b.supplierCode}__${b.batchId}__${b.parentCode || ''}`);
      opt.textContent = `${b.batchLabel} [${b.supplierCode} · ${b.batchId}${b.parentCode ? ` · CODE ${b.parentCode}` : ''}]`;
      if (filters.batchId === b.batchId) opt.selected = true;
      batchSel.appendChild(opt);
    }
    batchSel.addEventListener('change', () => {
      filters.batchId = batchSel.value;
      fetchRoomingData();
    });
    batchWrap.appendChild(batchSel);

    // 3. Stay Date Range
    const fromWrap = doc.createElement('label');
    fromWrap.className = 'ops-quyom-field';
    fromWrap.textContent = 'Từ ngày ';
    const fromIn = doc.createElement('input');
    fromIn.type = 'date';
    fromIn.value = filters.fromDate;
    fromIn.setAttribute('data-quyom-filter', 'fromDate');
    fromIn.addEventListener('change', () => {
      filters.fromDate = fromIn.value;
      fetchRoomingData();
    });
    fromWrap.appendChild(fromIn);

    const toWrap = doc.createElement('label');
    toWrap.className = 'ops-quyom-field';
    toWrap.textContent = 'Đến ngày ';
    const toIn = doc.createElement('input');
    toIn.type = 'date';
    toIn.value = filters.toDate;
    toIn.setAttribute('data-quyom-filter', 'toDate');
    toIn.addEventListener('change', () => {
      filters.toDate = toIn.value;
      fetchRoomingData();
    });
    toWrap.appendChild(toIn);

    // 4. Room Type selector
    const roomWrap = doc.createElement('label');
    roomWrap.className = 'ops-quyom-field';
    roomWrap.textContent = 'Hạng phòng ';
    const roomSel = doc.createElement('select');
    roomSel.setAttribute('data-quyom-filter', 'roomType');
    const optAllR = doc.createElement('option');
    optAllR.value = '';
    optAllR.textContent = 'Tất cả hạng phòng';
    roomSel.appendChild(optAllR);
    for (const rt of stateData.roomTypes) {
      const opt = doc.createElement('option');
      opt.value = rt;
      opt.textContent = rt;
      if (filters.roomType === rt) opt.selected = true;
      roomSel.appendChild(opt);
    }
    roomSel.addEventListener('change', () => {
      filters.roomType = roomSel.value;
      fetchRoomingData();
    });
    roomWrap.appendChild(roomSel);

    bar.append(hotelWrap, batchWrap, fromWrap, toWrap, roomWrap);
    return bar;
  }

  function renderBookingRow(split) {
    const tr = doc.createElement('tr');
    tr.setAttribute('data-quyom-split-row', String(split.splitId || ''));

    // Col 1: CODE & Composite Source
    const tdCode = doc.createElement('td');
    const codeStrong = doc.createElement('strong');
    codeStrong.textContent = split.childCode || QUY_OM_DISPLAY_MISSING;
    tdCode.appendChild(codeStrong);
    if (split.parentCode) {
      const sub = doc.createElement('div');
      sub.className = 'ops-quyom-sub';
      sub.textContent = `Nguồn cha: ${split.parentCode} · Đợt: ${split.batchLabel || split.batchId || QUY_OM_DISPLAY_MISSING}`;
      tdCode.appendChild(sub);
    }
    if (Array.isArray(split.nightSources) && split.nightSources.some((ns) => !ns.parentCode || ns.verified === false)) {
      const unv = doc.createElement('div');
      unv.className = 'ops-quyom-warn-inline';
      unv.setAttribute('data-quyom-unverified-warn', '1');
      unv.append(makeSvgEl(doc, SVG_WARN_ICON), doc.createTextNode(' Có đêm chưa xác minh nguồn cha (CHỜ)'));
      tdCode.appendChild(unv);
    }

    // Col 2: Room & Connecting grouping
    const tdRoom = doc.createElement('td');
    if (Array.isArray(split.physicalRooms) && split.physicalRooms.length > 0) {
      const groups = new Map();
      const singles = [];
      for (const pr of split.physicalRooms) {
        if (pr.isConnecting && pr.connectingGroupId) {
          if (!groups.has(pr.connectingGroupId)) groups.set(pr.connectingGroupId, []);
          groups.get(pr.connectingGroupId).push(pr);
        } else {
          singles.push(pr);
        }
      }
      for (const [gid, rooms] of groups.entries()) {
        const box = doc.createElement('div');
        box.className = 'ops-quyom-connecting-box';
        box.setAttribute('data-quyom-connecting-group', gid);
        box.append(
          makeSvgEl(doc, SVG_LINK_ICON),
          doc.createTextNode(` Connecting (${gid}): ${rooms.map((r) => r.roomType || QUY_OM_DISPLAY_MISSING).join(' + ')} (cửa thông nhau)`)
        );
        tdRoom.appendChild(box);
      }
      for (const sr of singles) {
        const singleDiv = doc.createElement('div');
        singleDiv.className = 'ops-quyom-single-room';
        singleDiv.textContent = `Phòng riêng: ${sr.roomType || QUY_OM_DISPLAY_MISSING}`;
        tdRoom.appendChild(singleDiv);
      }
    } else {
      tdRoom.textContent = split.roomType || QUY_OM_DISPLAY_MISSING;
    }

    // Col 3: Guests & TBA / Policy check
    const tdGuests = doc.createElement('td');
    const supPol = policyBySupplier[split.supplierCode] || split.supplierPolicy || {};
    const polEval = validateQuyOmGuestPolicy(split, supPol);
    const guestNamesList = Array.isArray(split.guests) && split.guests.length
      ? split.guests.map((g) => g.fullName || 'TBA')
      : ['TBA'];

    if (editingSplitId === split.splitId) {
      const ta = doc.createElement('textarea');
      ta.className = 'ops-quyom-guest-edit';
      ta.setAttribute('data-quyom-guest-input', split.splitId);
      ta.value = guestNamesList.join('\n');
      const saveBtn = doc.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'ops-btn ops-btn-primary ops-btn-xs';
      saveBtn.setAttribute('data-quyom-guest-save', split.splitId);
      saveBtn.textContent = `Lưu (v${Number(split.roomingVersion || 1)})`;
      saveBtn.addEventListener('click', () => saveEditedGuestNames(split, ta.value));
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-btn ops-btn-outline ops-btn-xs';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', () => {
        editingSplitId = '';
        editErrorBanner = '';
        render();
      });
      tdGuests.append(ta, saveBtn, cancelBtn);
    } else {
      const gTxt = doc.createElement('div');
      gTxt.textContent = guestNamesList.join(', ');
      tdGuests.appendChild(gTxt);
      if (polEval.hasTba) {
        const tbaBadge = doc.createElement('div');
        tbaBadge.className = polEval.allowed ? 'ops-quyom-tba-soft' : 'ops-quyom-tba-block';
        tbaBadge.setAttribute('data-quyom-tba-warn', '1');
        tbaBadge.append(
          makeSvgEl(doc, SVG_WARN_ICON),
          doc.createTextNode(polEval.allowed ? ' Có khách TBA' : ` ${polEval.statusLabel}`)
        );
        tdGuests.appendChild(tbaBadge);
      }
      const editBtn = doc.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'ops-btn ops-btn-link ops-btn-xs';
      editBtn.setAttribute('data-quyom-edit-guests', split.splitId);
      editBtn.textContent = 'Đổi tên khách';
      editBtn.addEventListener('click', () => {
        editingSplitId = split.splitId;
        editErrorBanner = '';
        render();
      });
      tdGuests.appendChild(editBtn);
    }

    // Col 4: Stay & Qty
    const tdStay = doc.createElement('td');
    tdStay.textContent = `${split.checkIn || QUY_OM_DISPLAY_MISSING} -> ${split.checkOut || QUY_OM_DISPLAY_MISSING} | ${split.roomsCount ?? QUY_OM_DISPLAY_MISSING} phòng`;

    // Col 5: Status & Version Badge
    const tdStatus = doc.createElement('td');
    const stInfo = formatStatusBadge(split);
    const badge = doc.createElement('span');
    badge.className = `ops-badge ${stInfo.cls}`;
    badge.textContent = stInfo.text;
    const verSpan = doc.createElement('div');
    verSpan.className = 'ops-quyom-sub';
    verSpan.setAttribute('data-quyom-row-version', String(split.roomingVersion || 1));
    verSpan.textContent = `Phiên bản: v${Number(split.roomingVersion || 1)}`;
    tdStatus.append(badge, verSpan);

    tr.append(tdCode, tdRoom, tdGuests, tdStay, tdStatus);
    return tr;
  }

  function renderPreviewModal() {
    const clean = stateData.cleanRoomingList || formatCleanRoomingListForSupplier(stateData.splits, { policyBySupplier });
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-modal-backdrop';
    backdrop.setAttribute('data-quyom-preview-modal', '1');

    const modal = doc.createElement('div');
    modal.className = 'ops-modal-card ops-quyom-preview-card';

    const hdr = doc.createElement('div');
    hdr.className = 'ops-modal-header';
    const title = doc.createElement('h3');
    title.textContent = 'Xem trước danh sách sạch gửi khách sạn (0 giá NET · 0 mã nội bộ · 0 thông tin CTV)';
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
    closeBtn.setAttribute('data-quyom-preview-close', '1');
    closeBtn.textContent = 'Đóng';
    closeBtn.addEventListener('click', () => {
      previewOpen = false;
      render();
    });
    hdr.append(title, closeBtn);
    modal.appendChild(hdr);

    // Version & honest-copy disclaimer
    const meta = doc.createElement('div');
    meta.className = 'ops-quyom-preview-meta';
    meta.setAttribute('data-quyom-preview-version', stateData.versionHash || clean.versionHash);
    meta.textContent = `Mã phiên bản mới nhất: ${stateData.versionHash || clean.versionHash} (v${stateData.roomingVersionMax || clean.roomingVersionMax}) — Hệ thống KHÔNG tự gửi email sang khách sạn; thao tác sao chép được ghi nhận trạng thái COPIED_NO_EMAIL_PROOF.`;
    modal.appendChild(meta);

    if (previewStaleAlert && previewStaleAlert.stale) {
      const staleBox = doc.createElement('div');
      staleBox.className = 'ops-alert ops-alert-amber';
      staleBox.setAttribute('data-quyom-stale-warning', '1');
      staleBox.append(makeSvgEl(doc, SVG_WARN_ICON), doc.createTextNode(` ${previewStaleAlert.message}`));
      modal.appendChild(staleBox);
    }

    // Clean 7-column supplier table
    const table = doc.createElement('table');
    table.className = 'ops-table ops-quyom-clean-table';
    table.setAttribute('data-quyom-clean-table', '1');
    const thead = doc.createElement('thead');
    const headRow = doc.createElement('tr');
    for (const col of ROOMING_LIST_SUPPLIER_COLUMNS) {
      const th = doc.createElement('th');
      th.textContent = col;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    for (const r of clean.rows) {
      const tr = doc.createElement('tr');
      const cells = [r.stt, r.codeConCha, r.guestNames, r.roomAndConnecting, r.stayAndNights, r.roomsAndPax, r.note];
      for (const val of cells) {
        const td = doc.createElement('td');
        td.textContent = String(val ?? '');
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    modal.appendChild(table);

    // Raw clean copyable textarea preview
    const pre = doc.createElement('pre');
    pre.className = 'ops-quyom-clean-text';
    pre.setAttribute('data-quyom-clean-text', '1');
    pre.textContent = clean.plainText;
    modal.appendChild(pre);

    const footer = doc.createElement('div');
    footer.className = 'ops-modal-footer';
    const copyConfirmBtn = doc.createElement('button');
    copyConfirmBtn.type = 'button';
    copyConfirmBtn.className = 'ops-btn ops-btn-primary';
    copyConfirmBtn.setAttribute('data-quyom-confirm-copy', '1');
    copyConfirmBtn.append(makeSvgEl(doc, SVG_COPY_ICON), doc.createTextNode(' Xác nhận sao chép danh sách sạch'));
    copyConfirmBtn.addEventListener('click', () => confirmCopyCleanList());
    footer.appendChild(copyConfirmBtn);

    if (lastCopyStatus === QUY_OM_COPY_STATUSES.COPIED_NO_EMAIL_PROOF) {
      const honestTag = doc.createElement('span');
      honestTag.className = 'ops-badge ops-badge-blue';
      honestTag.setAttribute('data-quyom-copy-status', QUY_OM_COPY_STATUSES.COPIED_NO_EMAIL_PROOF);
      honestTag.textContent = lastCopyMessage || 'Đã sao chép (chưa có bằng chứng email gửi NCC)';
      footer.appendChild(honestTag);
    }

    modal.appendChild(footer);
    backdrop.appendChild(modal);
    return backdrop;
  }

  function render() {
    if (destroyed) return;
    root.innerHTML = '';

    // Header
    const header = doc.createElement('div');
    header.className = 'ops-quyom-header';
    const titleWrap = doc.createElement('div');
    titleWrap.className = 'ops-quyom-title-row';
    const h2 = doc.createElement('h2');
    h2.textContent = 'Quỹ Ôm — Tách CODE & Danh sách khách (Rooming List)';
    const livePillSlot = doc.createElement('span');
    livePillSlot.className = 'ops-quyom-live-pill-slot';
    livePillSlot.setAttribute('data-ops-live-pill-slot', '1');
    if (typeof ctx.renderLiveStatusPill === 'function') {
      const initialPill = ctx.renderLiveStatusPill({ alignRight: false });
      if (initialPill) livePillSlot.appendChild(initialPill);
    }
    const verBadge = doc.createElement('span');
    verBadge.className = 'ops-badge ops-badge-outline';
    verBadge.setAttribute('data-quyom-version-badge', '1');
    verBadge.textContent = `Phiên bản: v${stateData.roomingVersionMax || 1} · ${stateData.versionHash || 'chưa có dữ liệu'}`;
    titleWrap.append(h2, livePillSlot, verBadge);

    const actionsWrap = doc.createElement('div');
    actionsWrap.className = 'ops-quyom-actions';

    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
    refreshBtn.setAttribute('data-quyom-refresh-btn', '1');
    refreshBtn.append(makeSvgEl(doc, SVG_REFRESH_ICON), doc.createTextNode(' Làm mới'));
    refreshBtn.addEventListener('click', () => fetchRoomingData());

    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
    copyBtn.setAttribute('data-quyom-copy-btn', '1');
    copyBtn.append(makeSvgEl(doc, SVG_COPY_ICON), doc.createTextNode(' Sao chép danh sách gửi khách sạn'));
    copyBtn.addEventListener('click', () => openCleanCopyPreview());

    actionsWrap.append(refreshBtn, copyBtn);
    header.append(titleWrap, actionsWrap);
    root.appendChild(header);

    // Filter bar
    root.appendChild(renderFilterBar());

    if (loadError) {
      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.textContent = loadError;
      root.appendChild(errBox);
    }
    if (editErrorBanner) {
      const conflictBox = doc.createElement('div');
      conflictBox.className = 'ops-alert ops-alert-red';
      conflictBox.setAttribute('data-quyom-conflict-banner', '1');
      conflictBox.textContent = editErrorBanner;
      root.appendChild(conflictBox);
    }

    // Active warnings summary
    const clean = stateData.cleanRoomingList;
    if (clean?.warnings?.length) {
      const warnBox = doc.createElement('div');
      warnBox.className = 'ops-alert ops-alert-amber';
      warnBox.setAttribute('data-quyom-warnings-box', '1');
      for (const w of clean.warnings) {
        const line = doc.createElement('div');
        line.append(makeSvgEl(doc, SVG_WARN_ICON), doc.createTextNode(` ${w.message}`));
        warnBox.appendChild(line);
      }
      root.appendChild(warnBox);
    }

    if (loading) {
      const ld = doc.createElement('div');
      ld.className = 'ops-loading-box';
      ld.textContent = 'Đang tải tồn Quỹ Ôm & danh sách khách...';
      root.appendChild(ld);
    } else {
      const table = doc.createElement('table');
      table.className = 'ops-table ops-quyom-bookings-table';
      const thead = doc.createElement('thead');
      const htr = doc.createElement('tr');
      for (const lbl of ['CODE con / Nguồn cha', 'Hạng phòng & Connecting', 'Danh sách khách / TBA', 'Lưu trú & Số phòng', 'Trạng thái & Phiên bản']) {
        const th = doc.createElement('th');
        th.textContent = lbl;
        htr.appendChild(th);
      }
      thead.appendChild(htr);
      table.appendChild(thead);

      const tbody = doc.createElement('tbody');
      if (!stateData.splits.length) {
        const emptyTr = doc.createElement('tr');
        const emptyTd = doc.createElement('td');
        emptyTd.colSpan = 5;
        emptyTd.textContent = 'Không có booking Quỹ Ôm nào khớp bộ lọc đã chọn.';
        emptyTr.appendChild(emptyTd);
        tbody.appendChild(emptyTr);
      } else {
        for (const sp of stateData.splits) {
          tbody.appendChild(renderBookingRow(sp));
        }
      }
      table.appendChild(tbody);
      root.appendChild(table);
    }

    if (previewOpen) {
      root.appendChild(renderPreviewModal());
    }

    if (typeof ctx.syncLiveStatusPill === 'function') {
      ctx.syncLiveStatusPill();
    }
  }

  await fetchRoomingData();

  return {
    refresh: fetchRoomingData,
    openPreview: openCleanCopyPreview,
    getState: () => stateData,
    destroy: () => {
      destroyed = true;
      hostEl.innerHTML = '';
    }
  };
}
