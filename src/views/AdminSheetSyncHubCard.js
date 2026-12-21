/**
 * Times Travel CTV v6.8.16 — Admin-Only 8 Google Sheets Sync Status & Action Center (mounted on #hub)
 * - Strictly visible ONLY to Admin / SuperAdmin (returns null for CTV / anonymous users)
 * - Zero Emoji/Dingbats, Zero external CDN, Zero secrets
 * - Displays live stats from catalog & /api/catalog-edge (stamp + index fresh check),
 *   all 8 Google Sheets with direct Apps Script links, copyable setup functions, and 1-click local JSON cache reset.
 */

export const SHEET_SYNC_REGISTRY_V6816 = Object.freeze([
  Object.freeze({
    no: 1,
    key: 'price_master',
    name: 'BÁO GIÁ TOÀN QUỐC (328+ KS, Landtour, Vé, Liên hệ)',
    sheetIdShort: '1pTQ6C0h…',
    scriptFile: '1_SheetBangGia_MergedCode_v6.8.15.gs',
    defaultStatus: 'LIVE',
    defaultTone: 'ok',
    syncMechanism: 'onEdit + onChange + Reconcile V4 + 1:1 Mirror Fallback + Edge Invalidate (chống timeout 150s)',
    actionText: 'Dán MergedCode.gs đè lên dự án Apps Script → chạy SETUP_PHASE1_INIT_AND_AUTH (xóa timesHourlySync_ cũ) + RUN_FULL_SYNC_V6_NOW.',
    copyCmd: 'SETUP_PHASE1_INIT_AND_AUTH\nRUN_FULL_SYNC_V6_NOW',
    copyLabel: 'Copy tên 2 hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Apps Script', url: 'https://script.google.com/u/5/home/projects/1QtEJfUOPaJFXSOCdMM1weHbzPPGMpkPv75BuQvJtr_SIJxvl-xtzImO5/edit' }),
      Object.freeze({ label: 'Nhật ký chạy', url: 'https://script.google.com/u/5/home/projects/1QtEJfUOPaJFXSOCdMM1weHbzPPGMpkPv75BuQvJtr_SIJxvl-xtzImO5/executions' })
    ])
  }),
  Object.freeze({
    no: 2,
    key: 'allotment_sheet4',
    name: 'Sheet 4 — QUỸ ÔM TIMES TRAVEL',
    sheetIdShort: 'Sheet 4 Quỹ Ôm',
    scriptFile: '2_SheetQuyOm_Sheet4Standalone_v6.8.15.gs',
    defaultStatus: 'CHỜ KIỂM TRA',
    defaultTone: 'warn',
    syncMechanism: 'onEdit + onChange (mới v6.8.15) + 15 phút + Edge Invalidate',
    actionText: 'Dán script v6.8.15 vào Apps Script của Sheet 4 Quỹ Ôm → chạy SETUP_SHEET4_ALLOTMENT_TRIGGERS và kiểm quyền chia sẻ file cho tài khoản chạy script.',
    copyCmd: 'SETUP_SHEET4_ALLOTMENT_TRIGGERS',
    copyLabel: 'Copy tên hàm',
    links: Object.freeze([])
  }),
  Object.freeze({
    no: 3,
    key: 'ops_staff',
    name: 'Ops #1 — Nhân sự & Phân quyền',
    sheetIdShort: '1juM5OYR…',
    scriptFile: '3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs',
    defaultStatus: 'LIVE_READ_OK · CHỜ BẬT TRIGGER',
    defaultTone: 'warn',
    syncMechanism: 'onBridgeEdit + onBridgeChange (HMAC 4 lớp → /api/ops-sheet-bridge; cấm đọc tab THÔNG TIN)',
    actionText: 'Mở Triggers và chạy setupBridgeTriggers() (hoặc thêm Trigger onBridgeEdit + onBridgeChange) rồi duyệt quyền 1 lần.',
    copyCmd: 'setupBridgeTriggers',
    copyLabel: 'Copy tên hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Triggers', url: 'https://script.google.com/u/0/home/projects/18iBOMxJqDwRBve5V8xl-OEpSIJrZeCf9jXVteBYOeTjovesbeYWYZizJ/triggers' })
    ])
  }),
  Object.freeze({
    no: 4,
    key: 'ops_suppliers',
    name: 'Ops #2 — Email Nhà cung cấp (Cột A..I)',
    sheetIdShort: '1q7UoFMx…',
    scriptFile: '3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs',
    defaultStatus: 'LIVE_READ_OK · CHỜ LƯU PROPERTIES & TRIGGER',
    defaultTone: 'warn',
    syncMechanism: 'onBridgeEdit + onBridgeChange (chỉ đọc A..I, khóa chặn J..L)',
    actionText: 'Vào Settings xóa hoặc điền NONE vào ô trống TTNH3_INSTALL_BACKUP_ERROR → Lưu 2 Script Properties → vào Triggers chạy setupBridgeTriggers().',
    copyCmd: 'setupBridgeTriggers',
    copyLabel: 'Copy tên hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Settings', url: 'https://script.google.com/u/0/home/projects/17aXnUSkOqlgVIjZKqDLfByYTY_xcEzKvdeDezaSPhKc2o2zN9xbOagLR/settings' }),
      Object.freeze({ label: 'Mở Triggers', url: 'https://script.google.com/u/0/home/projects/17aXnUSkOqlgVIjZKqDLfByYTY_xcEzKvdeDezaSPhKc2o2zN9xbOagLR/triggers' })
    ])
  }),
  Object.freeze({
    no: 5,
    key: 'ops_commit2027',
    name: 'Ops #3 — Commit / Voucher 2027 (3 tab)',
    sheetIdShort: '10lXnOzD…',
    scriptFile: '3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs',
    defaultStatus: 'LIVE_READ_OK · CHỜ BẬT TRIGGER',
    defaultTone: 'warn',
    syncMechanism: 'onBridgeEdit + onBridgeChange (Tổng hợp / Theo tháng / Mốc HĐ; bỏ qua iPhone & Máy tính)',
    actionText: 'Mở Triggers và chạy setupBridgeTriggers() để tự đẩy 3 tab Commit/Voucher 2027 sang /KLV.',
    copyCmd: 'setupBridgeTriggers',
    copyLabel: 'Copy tên hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Triggers', url: 'https://script.google.com/u/0/home/projects/1aeGQNCYVYtg6u6NTvnYzccBWj-D6YdQSWZ9hTsfhrcRRPoR-1KkmKZ_N/triggers' })
    ])
  }),
  Object.freeze({
    no: 6,
    key: 'ops_kpi',
    name: 'Ops #4 — KPI giao theo tháng (Nguồn IT)',
    sheetIdShort: '1LmMi5qy…',
    scriptFile: '3_BonSheetOps_OpsEdgeSheetBridge_v6.8.15.gs',
    defaultStatus: 'LIVE_READ_OK · CHỜ BẬT TRIGGER',
    defaultTone: 'warn',
    syncMechanism: 'onBridgeEdit + onBridgeChange (giữ nguyên số 0 đầu mã nhân viên)',
    actionText: 'Mở Triggers và chạy setupBridgeTriggers() để đồng bộ KPI tháng tự động sang Dashboard /KLV.',
    copyCmd: 'setupBridgeTriggers',
    copyLabel: 'Copy tên hàm',
    links: Object.freeze([
      Object.freeze({ label: 'Mở Triggers', url: 'https://script.google.com/u/0/home/projects/1UR1gWvFAZZ-SIQttV-q5dwi-Cs3mPaiMh7c6qYwwG90vXPJWoBXxrr-A/triggers' })
    ])
  }),
  Object.freeze({
    no: 7,
    key: 'template_export',
    name: 'File mẫu #5 — Xuất đơn Kiều Giang (23 cột)',
    sheetIdShort: '1Va-ROpy…',
    scriptFile: 'Chỉ tham chiếu bố cục (FORBIDDEN_INBOUND)',
    defaultStatus: 'KHÓA CHẶN INBOUND',
    defaultTone: 'muted',
    syncMechanism: 'Chỉ làm mẫu xuất Excel/Sheet 23 cột A..W — không đồng bộ ngược vào hệ thống',
    actionText: 'Giữ nguyên trạng thái khóa an toàn; không cần cài đặt thêm.',
    copyCmd: '',
    copyLabel: '',
    links: Object.freeze([])
  }),
  Object.freeze({
    no: 8,
    key: 'template_reconcile',
    name: 'File mẫu #6 — Đối soát Thanh toán Pilot (9 tab)',
    sheetIdShort: '1XWUPvPu…',
    scriptFile: 'Chỉ tham chiếu bố cục (FORBIDDEN_INBOUND)',
    defaultStatus: 'KHÓA CHẶN INBOUND',
    defaultTone: 'muted',
    syncMechanism: 'Chỉ làm mẫu đối soát Pilot — chờ file sao kê ngân hàng & vé máy bay thật',
    actionText: 'Giữ nguyên trạng thái khóa an toàn cho tới khi chốt file sao kê thật.',
    copyCmd: '',
    copyLabel: '',
    links: Object.freeze([])
  })
]);

export function canViewAdminSheetHub(userState) {
  if (!userState || typeof userState !== 'object') return false;
  return Boolean(userState.isSuperAdmin === true || userState.isAdmin === true);
}

export function summarizeCatalogSyncHealth(hotels = [], liveDiag = null) {
  const list = Array.isArray(hotels) ? hotels : [];
  const total = list.length;
  const contactSales = list.filter((h) => h && h.pricingStatus === 'CONTACT_SALES');
  const ready = total - contactSales.length;
  const readyNoMin = list.filter((h) => h && h.pricingStatus !== 'CONTACT_SALES' && !Number.isSafeInteger(h.minPrice));
  const stampHash = String(liveDiag?.stamp?.metaStamp?.indexHash || '');
  const indexHash = String(liveDiag?.index?.indexHash || '');
  const hashSynced = Boolean(stampHash && indexHash && stampHash === indexHash);
  const allotmentSync = liveDiag?.stamp?.allotmentSync || null;
  return {
    total,
    ready,
    contactSalesCount: contactSales.length,
    contactSalesNames: contactSales.map((h) => h.hotelName || h.id).slice(0, 10),
    readyNoMinCount: readyNoMin.length,
    stampHash,
    indexHash,
    hashSynced,
    metaUpdatedAt: liveDiag?.stamp?.metaStamp?.updatedAt || liveDiag?.index?.updatedAt || '',
    allotmentSync
  };
}

function formatShortVnTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    }).format(d);
  } catch {
    return String(iso).slice(0, 16).replace('T', ' ');
  }
}

function ensureAdminSheetHubStyles(doc) {
  if (!doc || !doc.head || doc.getElementById('tt-admin-sheet-hub-css')) return;
  const st = doc.createElement('style');
  st.id = 'tt-admin-sheet-hub-css';
  st.textContent = `
.tt-ash-card{margin:18px 0 12px;border:1px solid #d5e2dc;border-radius:14px;background:#ffffff;box-shadow:0 4px 16px rgba(19,60,49,.06);overflow:hidden;font-family:"Be Vietnam Pro",system-ui,sans-serif}
.tt-ash-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px;background:linear-gradient(135deg,#133c31,#1b5445);color:#f8f7f3}
.tt-ash-title{margin:0;font-size:15px;font-weight:700;letter-spacing:-.01em}
.tt-ash-sub{margin:2px 0 0;font-size:12.5px;color:rgba(248,247,243,.86)}
.tt-ash-head-acts{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.tt-ash-btn{appearance:none;border:1px solid rgba(255,255,255,.32);background:rgba(255,255,255,.14);color:#fff;border-radius:8px;padding:7px 11px;font:600 12.5px/1.2 "Be Vietnam Pro",system-ui,sans-serif;cursor:pointer}
.tt-ash-btn:hover{background:rgba(255,255,255,.24)}
.tt-ash-btn.is-solid{background:#c47b5b;border-color:#c47b5b;color:#fff}
.tt-ash-btn:disabled{opacity:.6;cursor:wait}
.tt-ash-body{padding:14px 16px}
.tt-ash-summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:14px}
.tt-ash-kpi{background:#f8faf9;border:1px solid #e2ebe6;border-radius:10px;padding:10px 12px}
.tt-ash-kpi-lbl{display:block;font-size:11.5px;color:#4b635b;font-weight:600;margin-bottom:3px}
.tt-ash-kpi-val{display:block;font-size:15px;font-weight:700;color:#102a22}
.tt-ash-note{margin:0 0 12px;padding:9px 12px;border-radius:8px;background:#fffbeb;border:1px solid #fde68a;color:#92400e;font-size:12.5px;line-height:1.5}
.tt-ash-list{display:flex;flex-direction:column;gap:10px}
.tt-ash-row{border:1px solid #e2ebe6;border-radius:10px;padding:12px 14px;background:#fcfdfd}
.tt-ash-row-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.tt-ash-row-name{font-size:13.5px;font-weight:700;color:#102a22}
.tt-ash-badge{display:inline-flex;align-items:center;padding:3px 8px;border-radius:999px;font-size:11.5px;font-weight:700}
.tt-ash-badge.ok{background:#dcfce7;color:#166534}
.tt-ash-badge.warn{background:#fef3c7;color:#92400e}
.tt-ash-badge.err{background:#fee2e2;color:#991b1b}
.tt-ash-badge.muted{background:#e2e8f0;color:#475569}
.tt-ash-meta{font-size:12px;color:#475569;margin:0 0 4px;line-height:1.45}
.tt-ash-act-line{font-size:12.5px;color:#1e293b;margin:0 0 8px;line-height:1.5}
.tt-ash-row-acts{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.tt-ash-link{display:inline-flex;align-items:center;padding:5px 10px;border-radius:7px;background:#133c31;color:#fff;text-decoration:none;font:600 12px/1.2 "Be Vietnam Pro",system-ui,sans-serif}
.tt-ash-link:hover{background:#1b5445}
.tt-ash-link.soft{background:#eef4f1;color:#133c31;border:1px solid #c9dcd3}
.tt-ash-copy{appearance:none;border:1px solid #cbd5e1;background:#fff;color:#0f172a;border-radius:7px;padding:5px 10px;font:600 12px/1.2 "Be Vietnam Pro",system-ui,sans-serif;cursor:pointer}
.tt-ash-copy:hover{background:#f1f5f9}
.tt-ash-status-msg{font-size:12px;color:#0f766e;font-weight:600;margin:0 0 10px}
@media(max-width:680px){.tt-ash-head{padding:12px}.tt-ash-body{padding:12px}.tt-ash-row{padding:10px 12px}}
`;
  doc.head.appendChild(st);
}

let persistedExpanded = true;
let persistedLiveDiag = null;
let persistedStatusMessage = '';

export function renderAdminSheetSyncHubCard({
  doc = (typeof document !== 'undefined' ? document : null),
  userState = null,
  hotels = [],
  onCheckLive = null,
  onClearLocalCache = null,
  onCopy = null
} = {}) {
  if (!doc || !canViewAdminSheetHub(userState)) return null;
  ensureAdminSheetHubStyles(doc);

  let expanded = persistedExpanded;
  let checking = false;
  let liveDiag = persistedLiveDiag;
  let statusMessage = persistedStatusMessage;

  const sec = doc.createElement('section');
  sec.className = 'tt-ash-card';
  sec.setAttribute('data-tt-admin-sheet-hub', '1');

  const mk = (tag, text, cls) => {
    const n = doc.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (cls) n.className = cls;
    return n;
  };

  const render = () => {
    sec.replaceChildren();
    const activeHotels = Array.isArray(liveDiag?.index?.items) ? liveDiag.index.items : hotels;
    const stats = summarizeCatalogSyncHealth(activeHotels, liveDiag);

    const head = mk('div', undefined, 'tt-ash-head');
    const titleWrap = mk('div');
    titleWrap.append(
      mk('h3', 'Trung tâm Trạng thái & Hành động 8 Google Sheet (Chỉ Quản trị)', 'tt-ash-title'),
      mk('p', 'Theo dõi đồng bộ 1:1 tất cả Sheet database, đối chiếu cache JSON/Edge và mở nhanh từng dự án Apps Script.', 'tt-ash-sub')
    );

    const headActs = mk('div', undefined, 'tt-ash-head-acts');
    const checkBtn = mk('button', checking ? 'Đang kiểm tra live...' : 'Kiểm tra live ngay', 'tt-ash-btn is-solid');
    checkBtn.type = 'button';
    checkBtn.disabled = checking;
    checkBtn.onclick = async () => {
      if (checking || typeof onCheckLive !== 'function') return;
      checking = true;
      statusMessage = 'Đang gọi /api/catalog-edge (stamp + index fresh=1)...';
      render();
      try {
        const res = await onCheckLive();
        liveDiag = res || null;
        persistedLiveDiag = liveDiag;
        const freshStats = summarizeCatalogSyncHealth(Array.isArray(res?.index?.items) ? res.index.items : hotels, liveDiag);
        statusMessage = freshStats.hashSynced
          ? `Đã kiểm tra live: ${freshStats.total} KS (${freshStats.ready} READY · ${freshStats.contactSalesCount} CONTACT_SALES) — Hash Edge khớp 100% (${freshStats.stampHash}).`
          : `Đã kiểm tra live: ${freshStats.total} KS (${freshStats.ready} READY · ${freshStats.contactSalesCount} CONTACT_SALES).`;
        persistedStatusMessage = statusMessage;
      } catch (err) {
        statusMessage = 'Chưa kiểm tra được trạng thái live: ' + (err?.message || 'Vui lòng thử lại');
        persistedStatusMessage = statusMessage;
      } finally {
        checking = false;
        render();
      }
    };

    const clearBtn = mk('button', 'Xóa cache JSON máy này', 'tt-ash-btn');
    clearBtn.type = 'button';
    clearBtn.onclick = async () => {
      if (typeof onClearLocalCache !== 'function') return;
      clearBtn.disabled = true;
      statusMessage = 'Đang dọn sạch cache JSON (localStorage + IndexedDB) và tải lại từ server...';
      persistedStatusMessage = statusMessage;
      render();
      try {
        await onClearLocalCache();
        statusMessage = 'Đã dọn sạch cache JSON máy này và nạp mới thành công.';
        persistedStatusMessage = statusMessage;
      } catch (err) {
        statusMessage = 'Chưa xóa được cache: ' + (err?.message || 'Vui lòng thử lại');
        persistedStatusMessage = statusMessage;
      } finally {
        render();
      }
    };

    const toggleBtn = mk('button', expanded ? 'Thu gọn' : 'Mở rộng (8 Sheet)', 'tt-ash-btn');
    toggleBtn.type = 'button';
    toggleBtn.onclick = () => { expanded = !expanded; persistedExpanded = expanded; render(); };

    headActs.append(checkBtn, clearBtn, toggleBtn);
    head.append(titleWrap, headActs);
    sec.append(head);

    if (!expanded) return;

    const body = mk('div', undefined, 'tt-ash-body');
    if (statusMessage) body.append(mk('p', statusMessage, 'tt-ash-status-msg'));

    // Live Summary KPIs
    const kpiGrid = mk('div', undefined, 'tt-ash-summary');
    const addKpi = (lbl, val) => {
      const box = mk('div', undefined, 'tt-ash-kpi');
      box.append(mk('span', lbl, 'tt-ash-kpi-lbl'), mk('span', val, 'tt-ash-kpi-val'));
      kpiGrid.append(box);
    };
    addKpi('Tổng khách sạn trên Web', `${stats.total} KS (${stats.ready} có giá)`);
    addKpi('Đang kẹt Hỏi Sales / Thiếu minPrice', `${stats.contactSalesCount} Hỏi Sales · ${stats.readyNoMinCount} thiếu giá sàn`);
    addKpi('Đối chiếu Hash Edge (Stamp = Index)', liveDiag ? (stats.hashSynced ? `Khớp 100% (${stats.stampHash})` : `Stamp ${stats.stampHash || '—'} / Index ${stats.indexHash || '—'}`) : 'Bấm "Kiểm tra live ngay"');
    addKpi('Cập nhật gần nhất (Giờ VN)', formatShortVnTime(stats.metaUpdatedAt));
    body.append(kpiGrid);

    if (stats.contactSalesCount > 0) {
      body.append(mk(
        'p',
        `Các khách sạn đang ở trạng thái Hỏi Sales (${stats.contactSalesCount}): ${stats.contactSalesNames.join(', ')}. Sau khi dán file #1 (MergedCode.gs) và chạy RUN_FULL_SYNC_V6_NOW, toàn bộ sẽ tự động đồng bộ 1:1 lên Web.`,
        'tt-ash-note'
      ));
    }

    const listEl = mk('div', undefined, 'tt-ash-list');
    for (const item of SHEET_SYNC_REGISTRY_V6816) {
      const row = mk('article', undefined, 'tt-ash-row');
      row.setAttribute('data-sheet-key', item.key);

      let badgeText = item.defaultStatus;
      let badgeTone = item.defaultTone;
      let dynamicDetail = '';

      if (item.key === 'price_master') {
        if (stats.contactSalesCount > 0) {
          badgeText = `${stats.ready}/${stats.total} READY · ${stats.contactSalesCount} CẦN DÁN SCRIPT`;
          badgeTone = 'warn';
        } else if (stats.total > 0) {
          badgeText = `${stats.total}/${stats.total} ĐỒNG BỘ 1:1 OK`;
          badgeTone = 'ok';
        }
      } else if (item.key === 'allotment_sheet4' && stats.allotmentSync) {
        if (stats.allotmentSync.ok === true) {
          badgeText = `LIVE OK (${stats.allotmentSync.fundCount || 0} quỹ)`;
          badgeTone = 'ok';
        } else if (stats.allotmentSync.ok === false) {
          badgeText = 'LỖI ĐỒNG BỘ / QUYỀN FILE';
          badgeTone = 'err';
          if (stats.allotmentSync.lastError) {
            dynamicDetail = `Lỗi live ghi nhận: "${stats.allotmentSync.lastError}" (lần thử: ${formatShortVnTime(stats.allotmentSync.lastAttemptAt)}).`;
          }
        }
      }

      const top = mk('div', undefined, 'tt-ash-row-top');
      top.append(
        mk('div', `#${item.no}. ${item.name}`, 'tt-ash-row-name'),
        mk('span', badgeText, `tt-ash-badge ${badgeTone}`)
      );
      row.append(top);

      row.append(
        mk('p', `Nguồn: ${item.sheetIdShort} · Tệp script: ${item.scriptFile} · Cơ chế: ${item.syncMechanism}`, 'tt-ash-meta'),
        mk('p', `Hành động: ${item.actionText}`, 'tt-ash-act-line')
      );
      if (dynamicDetail) {
        row.append(mk('p', dynamicDetail, 'tt-ash-note'));
      }

      const acts = mk('div', undefined, 'tt-ash-row-acts');
      for (let i = 0; i < item.links.length; i++) {
        const lk = item.links[i];
        const a = mk('a', lk.label, i === 0 ? 'tt-ash-link' : 'tt-ash-link soft');
        a.href = lk.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        acts.append(a);
      }
      if (item.copyCmd) {
        const cp = mk('button', item.copyLabel || 'Copy hàm', 'tt-ash-copy');
        cp.type = 'button';
        cp.onclick = async () => {
          try {
            if (typeof onCopy === 'function') await onCopy(item.copyCmd);
            else if (typeof navigator !== 'undefined' && navigator.clipboard) await navigator.clipboard.writeText(item.copyCmd);
            cp.textContent = 'Đã copy';
            setTimeout(() => { cp.textContent = item.copyLabel || 'Copy hàm'; }, 1800);
          } catch (_) {}
        };
        acts.append(cp);
      }
      if (acts.childNodes.length) row.append(acts);
      listEl.append(row);
    }

    body.append(listEl);
    sec.append(body);
  };

  render();
  return sec;
}
