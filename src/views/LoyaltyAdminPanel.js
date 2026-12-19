/* TimesTravelCTV v6.8.0 — Lazy-Loaded Loyalty, Sales Milestones, CTVAdmin Roleplay & Internal Sheet Export Panel
 * Zero-KB CTV Isolation: NEVER statically imported by CTV bundle (only dynamic import() from DesignStudio.js).
 * Zero-Emoji, Zero-CDN, ESLint clean.
 */
import { DEFAULT_LOYALTY_CONFIG, computeRoomNights } from '../FirestoreCatalog.js';
import { formatVndDot } from '../utils/CurrencyMarkupInput.js';

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};

const btn = (label, onClick, cls = 'action soft') => {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = onClick;
  return b;
};

export function isOrderTestCtvAdmin(ord) {
  if (!ord || typeof ord !== 'object') return false;
  if (ord.isTestCtvAdmin === true || ord.isTestOrder === true) return true;
  if (String(ord.ctvUid || '').trim() === 'ctv_roleplay_admin') return true;
  if (String(ord.ctvEmail || '').trim().toLowerCase() === 'ctvadmin@timestravel.vn') return true;
  return false;
}

export function filterOrdersForLoyaltyPanel(orders = [], { includeCtvAdmin = false } = {}) {
  const arr = Array.isArray(orders) ? orders : [];
  if (includeCtvAdmin) return arr;
  return arr.filter((o) => !isOrderTestCtvAdmin(o));
}

function downloadCsvFile(csvText, fileName = 'danh-sach-ctv-timestravel.csv') {
  try {
    const raw = String(csvText || '');
    const payload = raw.startsWith('\uFEFF') ? raw : ('\uFEFF' + raw);
    const blob = new Blob([payload], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 1500);
    return true;
  } catch (_) {
    return false;
  }
}

export function renderLoyaltyAdminPanel(host, ctx = {}) {
  if (!host) return;
  const isSuper = Boolean(ctx.isSuperAdmin);
  const canReconcile = isSuper || Boolean(ctx.canReconcileOrders || ctx.permissions?.manage_ctv_vouchers);

  const state = {
    loading: false,
    loaded: false,
    includeCtvAdmin: false,
    statusMsg: '',
    config: structuredClone(DEFAULT_LOYALTY_CONFIG),
    orders: [],
    salesRewards: [],
    ctvSummaries: []
  };

  const setStatus = (msg) => {
    state.statusMsg = String(msg || '');
    const stNode = host.querySelector('.tt-la-status');
    if (stNode) stNode.textContent = state.statusMsg;
  };

  const loadOverview = async () => {
    if (state.loading) return;
    state.loading = true;
    draw();
    try {
      const tok = typeof ctx.getAdminToken === 'function' ? await ctx.getAdminToken() : null;
      if (tok && typeof ctx.firestore?.fetchLoyaltyAdminOverview === 'function') {
        const res = await ctx.firestore.fetchLoyaltyAdminOverview(tok, {
          includeRoleplayTest: Boolean(state.includeCtvAdmin)
        });
        if (res?.config && typeof res.config === 'object') {
          state.config = {
            ...structuredClone(DEFAULT_LOYALTY_CONFIG),
            ...res.config,
            tiers: Array.isArray(res.config.tiers) && res.config.tiers.length
              ? structuredClone(res.config.tiers)
              : structuredClone(DEFAULT_LOYALTY_CONFIG.tiers),
            salesMilestones: {
              ...structuredClone(DEFAULT_LOYALTY_CONFIG.salesMilestones),
              ...(res.config.salesMilestones || {})
            }
          };
        }
        state.orders = Array.isArray(res?.orders) ? res.orders : [];
        state.salesRewards = Array.isArray(res?.salesRewards) ? res.salesRewards : [];
        state.ctvSummaries = Array.isArray(res?.ctvSummaries) ? res.ctvSummaries : [];
      } else if (tok && typeof ctx.firestore?.listPortalOrders === 'function') {
        state.orders = await ctx.firestore.listPortalOrders(tok).catch(() => []);
      }
      state.loaded = true;
    } catch (err) {
      state.statusMsg = 'Chưa tải được dữ liệu điểm thưởng: ' + (err?.message || 'Kiểm tra kết nối hoặc quyền quản trị.');
      state.loaded = true;
    } finally {
      state.loading = false;
      draw();
    }
  };

  const draw = () => {
    host.replaceChildren();
    const root = el('div', undefined, 'p4input ds-section tt-loyalty-admin-panel');
    root.setAttribute('data-loyalty-admin-panel', '1');

    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      el('h2', 'Quản trị Điểm thưởng CTV (1 điểm/đêm phòng), Thưởng Sales & CTVAdmin'),
      (() => {
        const g = el('div', undefined, 'p4controls');
        g.append(btn('Tải lại dữ liệu', () => { state.loaded = false; loadOverview(); }, 'action soft'));
        return g;
      })()
    );
    root.append(head);

    const statusEl = el('p', state.statusMsg, 'p4note tt-la-status');
    statusEl.setAttribute('role', 'status');
    root.append(statusEl);

    if (state.loading && !state.loaded) {
      root.append(el('p', 'Đang tải cấu hình điểm thưởng, đơn hàng và sổ cái…', 'p4note'));
      host.append(root);
      return;
    }

    // 1. Roleplay CTVAdmin & Internal SuperAdmin Sheet / CSV Export Action Bar
    if (isSuper) {
      const toolsCard = el('article', undefined, 'tt-admin-card tt-la-tools-card');
      toolsCard.append(
        el('h3', 'Công cụ SuperAdmin: Đóng vai CTVAdmin & Đồng bộ Sheet CTV nội bộ'),
        el('p', 'Chế độ đóng vai CTVAdmin mở ở tab riêng hoàn toàn tách biệt (0 ghi đè cookie hay cache Tab Quản trị viên). Xuất Sheet CTV nội bộ chỉ ghi 1 chiều sang Sheet riêng của SuperAdmin, tuyệt đối khóa ghi vào BÁO GIÁ TOÀN QUỐC.', 'p4note')
      );
      const actRow = el('div', undefined, 'p4controls');

      const rpBtn = btn('Đóng vai CTVAdmin (Tab riêng)', async () => {
        rpBtn.disabled = true;
        setStatus('Đang cấp phiên đóng vai CTVAdmin tách biệt…');
        try {
          const tok = await ctx.getAdminToken?.();
          const res = await ctx.firestore.provisionRoleplayCtvAdminEdge({}, tok);
          const customToken = String(res?.customToken || '');
          const rpNonce = String(res?.rpNonce || '');
          const staffCode = String(res?.staffCode || '');
          if (typeof document !== 'undefined') {
            document.dispatchEvent(new CustomEvent('times-open-roleplay-ctvadmin', {
              detail: { customToken, rpNonce, staffCode }
            }));
          }
          const qs = new URLSearchParams();
          qs.set('roleplay', '1');
          if (rpNonce) qs.set('rpNonce', rpNonce);
          else if (customToken) {
            try {
              localStorage.setItem('tt_roleplay_handoff_v1', JSON.stringify({ customToken, staffCode, ts: Date.now() }));
            } catch (_) {}
          }
          const targetUrl = `./?${qs.toString()}#hub`;
          if (typeof window !== 'undefined' && typeof window.open === 'function') {
            window.open(targetUrl, '_blank', 'noopener');
          }
          setStatus('Đã mở Tab riêng ở chế độ đóng vai CTVAdmin.');
        } catch (err) {
          setStatus('Chưa mở được CTVAdmin: ' + (err?.message || 'Kiểm tra quyền SuperAdmin.'));
        } finally {
          rpBtn.disabled = false;
        }
      }, 'action p4primary');
      rpBtn.setAttribute('data-loyalty-roleplay-btn', '1');

      const syncSheetBtn = btn('Đồng bộ Google Sheet CTV nội bộ', async () => {
        syncSheetBtn.disabled = true;
        setStatus('Đang đồng bộ danh sách CTV sang Google Sheet nội bộ riêng…');
        try {
          const tok = await ctx.getAdminToken?.();
          const res = await ctx.firestore.exportCtvDirectoryEdge({ format: 'sheet' }, tok);
          const cnt = res?.exportedCount ?? res?.exported ?? 0;
          setStatus(`Đã đồng bộ ${cnt} CTV sang Google Sheet nội bộ riêng.`);
        } catch (err) {
          setStatus('Chưa đồng bộ được Sheet CTV: ' + (err?.message || 'Kiểm tra biến CTV_INTERNAL_SHEET_ID.'));
        } finally {
          syncSheetBtn.disabled = false;
        }
      }, 'action soft');
      syncSheetBtn.setAttribute('data-loyalty-sync-sheet', '1');

      const csvBtn = btn('Tải CSV danh sách CTV an toàn', async () => {
        csvBtn.disabled = true;
        setStatus('Đang xuất tệp CSV an toàn (đã lọc OWASP formula & loại CTVAdmin)…');
        try {
          const tok = await ctx.getAdminToken?.();
          const res = await ctx.firestore.exportCtvDirectoryEdge({ format: 'csv' }, tok);
          if (res?.csv) {
            downloadCsvFile(res.csv, res.fileName || 'danh-sach-ctv-timestravel.csv');
            const cnt = res?.exportedCount ?? res?.exported ?? 0;
            setStatus(`Đã tải CSV an toàn (${cnt} CTV).`);
          } else {
            setStatus('API không trả dữ liệu CSV.');
          }
        } catch (err) {
          setStatus('Chưa xuất được CSV: ' + (err?.message || 'Lỗi kết nối.'));
        } finally {
          csvBtn.disabled = false;
        }
      }, 'action soft');
      csvBtn.setAttribute('data-loyalty-export-csv', '1');

      actRow.append(rpBtn, syncSheetBtn, csvBtn);
      toolsCard.append(actRow);
      root.append(toolsCard);
    }

    // 2. Loyalty Tiers & 3 Sales Milestones Config Form (default amountVnd: 0 for Admin to configure)
    if (isSuper) {
      const cfgCard = el('form', undefined, 'tt-admin-card tt-la-config-card');
      cfgCard.setAttribute('data-loyalty-config-form', '1');
      cfgCard.append(
        el('h3', 'Cấu hình Hạng CTV & 3 Mốc thưởng Sales'),
        el('p', 'Cố định: 1 điểm / đêm phòng · 1 điểm = 1.000đ. Ba mốc thưởng Sales mặc định 0đ (chờ Quản trị viên tự điền mức tiền và bật kích hoạt).', 'p4note')
      );

      const tierGrid = el('div', undefined, 'p4grid');
      const tiers = state.config.tiers || [];
      for (const tier of tiers) {
        const lbl = el('label', `${tier.label || tier.key} — Điểm tối thiểu`);
        const inp = el('input');
        inp.type = 'number';
        inp.min = '0';
        inp.value = String(tier.minPoints ?? 0);
        inp.setAttribute('data-tier-min', String(tier.key || ''));
        inp.oninput = () => { tier.minPoints = Math.max(0, Math.round(Number(inp.value || 0))); };
        lbl.append(inp);
        tierGrid.append(lbl);
      }
      cfgCard.append(tierGrid);

      const msDefs = [
        ['ctv_activated', 'Mốc 1: Kích hoạt CTV mới (VNĐ)'],
        ['first_completed_order', 'Mốc 2: Đơn hoàn tất đầu tiên của CTV (VNĐ)'],
        ['subsequent_completed_order', 'Mốc 3: Mỗi đơn hoàn tất tiếp theo (VNĐ)']
      ];
      const msGrid = el('div', undefined, 'p4grid');
      for (const [msKey, msLabel] of msDefs) {
        state.config.salesMilestones ||= {};
        state.config.salesMilestones[msKey] ||= { amountVnd: 0, configured: false };
        const msObj = state.config.salesMilestones[msKey];
        const wrap = el('div', undefined, 'tt-la-ms-box');
        const lbl = el('label', msLabel);
        const inp = el('input');
        inp.type = 'number';
        inp.min = '0';
        inp.step = '1000';
        inp.value = String(msObj.amountVnd ?? 0);
        inp.setAttribute('data-milestone-amount', msKey);
        inp.oninput = () => {
          msObj.amountVnd = Math.max(0, Math.round(Number(inp.value || 0)));
          if (msObj.amountVnd > 0) msObj.configured = true;
        };
        lbl.append(inp);

        const chkLbl = el('label', undefined, 'tt-check-row');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = Boolean(msObj.configured);
        cb.setAttribute('data-milestone-configured', msKey);
        cb.onchange = () => { msObj.configured = cb.checked; };
        chkLbl.append(cb, el('span', 'Đã chốt mức chi'));
        wrap.append(lbl, chkLbl);
        msGrid.append(wrap);
      }
      cfgCard.append(msGrid);

      const saveCfgBtn = el('button', 'Lưu cấu hình hạng & mốc thưởng Sales', 'action p4primary');
      saveCfgBtn.type = 'submit';
      cfgCard.append(el('div', undefined, 'p4controls'));
      cfgCard.lastChild.append(saveCfgBtn);
      cfgCard.onsubmit = async (ev) => {
        ev.preventDefault();
        saveCfgBtn.disabled = true;
        setStatus('Đang lưu cấu hình điểm thưởng & mốc Sales…');
        try {
          const tok = await ctx.getAdminToken?.();
          await ctx.firestore.saveLoyaltyConfigEdge(state.config, tok);
          setStatus('Đã lưu cấu hình hạng CTV và 3 mốc thưởng Sales.');
        } catch (err) {
          setStatus('Chưa lưu được cấu hình: ' + (err?.message || 'Lỗi kết nối.'));
        } finally {
          saveCfgBtn.disabled = false;
        }
      };
      root.append(cfgCard);
    }

    // 3. Order Reconciliation & Atomic Point Credit / Reversal Table (hides CTVAdmin by default)
    const ordSec = el('article', undefined, 'tt-admin-card tt-la-orders-card');
    const ordHead = el('div', undefined, 'ds-sec-head');
    const visibleOrders = filterOrdersForLoyaltyPanel(state.orders, { includeCtvAdmin: state.includeCtvAdmin });
    ordHead.append(el('h3', `Đối soát đơn hàng & Cộng / Hoàn điểm (${visibleOrders.length})`));

    const incChkLbl = el('label', undefined, 'tt-check-row');
    const incCb = el('input');
    incCb.type = 'checkbox';
    incCb.checked = state.includeCtvAdmin;
    incCb.setAttribute('data-loyalty-include-ctvadmin', '1');
    incCb.onchange = () => {
      state.includeCtvAdmin = incCb.checked;
      draw();
      if (state.loaded && typeof ctx.firestore?.fetchLoyaltyAdminOverview === 'function') {
        loadOverview();
      }
    };
    incChkLbl.append(incCb, el('span', 'Bao gồm CTVAdmin'));
    ordHead.append(incChkLbl);
    ordSec.append(ordHead);

    if (!visibleOrders.length) {
      ordSec.append(el('p', 'Không có đơn hàng nào khớp bộ lọc hiện tại.', 'p4note'));
    } else {
      const wrap = el('div', undefined, 'p4scroll');
      const tbl = el('table', undefined, 'p4table tt-la-orders-tbl');
      const th = el('thead'), hr = el('tr');
      for (const hTxt of ['Mã đơn / KS', 'CTV', 'Số đêm phòng', 'Trạng thái / Điểm', 'Thao tác đối soát']) {
        hr.append(el('th', hTxt));
      }
      th.append(hr);
      tbl.append(th);
      const tb = el('tbody');
      for (const ord of visibleOrders) {
        const tr = el('tr');
        tr.setAttribute('data-loyalty-order-id', String(ord.orderId || ''));
        if (isOrderTestCtvAdmin(ord)) tr.setAttribute('data-is-ctvadmin-order', '1');
        const rn = Number(ord.verifiedRoomNights || ord.quotedRoomNights || computeRoomNights(ord.checkIn, ord.checkOut, ord.roomsCount || 1) || 1);
        const tdOrd = el('td');
        tdOrd.append(
          el('strong', `${ord.orderCode || ord.orderId || 'Đơn'}${isOrderTestCtvAdmin(ord) ? ' [CTVAdmin]' : ''}`),
          el('div', ord.hotelName || '', 'p4note')
        );
        const tdCtv = el('td', [ord.ctvName, ord.ctvEmail].filter(Boolean).join(' · ') || 'CTV');
        const tdRn = el('td', `${rn} đêm phòng`);
        const credited = Boolean(ord.loyaltyCredited === true || ord.paymentReconciled === true || ord.loyaltyLedgerId);
        const reversed = ord.loyaltyReversed === true;
        const statusText = reversed
          ? 'Đã hoàn điểm (REVERSAL)'
          : (credited ? `Đã cộng +${rn} điểm` : `${ord.status || 'Mới nhận'} · Chưa cộng điểm`);
        const tdSt = el('td', statusText);
        const tdAct = el('td');
        const acts = el('div', undefined, 'p4controls');
        if (canReconcile && !credited) {
          const creditBtn = btn('Đối soát & Cộng điểm', async () => {
            creditBtn.disabled = true;
            setStatus(`Đang đối soát & cộng ${rn} điểm cho đơn ${ord.orderCode || ord.orderId}…`);
            try {
              const tok = await ctx.getAdminToken?.();
              const res = await ctx.firestore.reconcileAndCreditOrderEdge({
                orderId: ord.orderId,
                verifiedRoomNights: rn
              }, tok);
              ord.status = 'Hoàn tất';
              ord.paymentReconciled = true;
              ord.loyaltyCredited = true;
              ord.loyaltyReversed = false;
              setStatus(`Đã đối soát & cộng điểm cho đơn ${ord.orderCode || ord.orderId}.`);
              if (typeof document !== 'undefined') {
                document.dispatchEvent(new CustomEvent('times-loyalty-updated', { detail: { summary: res?.summary || null, source: 'admin_reconcile' } }));
              }
              draw();
            } catch (err) {
              setStatus('Chưa đối soát được: ' + (err?.message || 'Kiểm tra quyền đối soát.'));
              creditBtn.disabled = false;
            }
          }, 'action p4primary');
          creditBtn.setAttribute('data-loyalty-action', 'reconcile');
          acts.append(creditBtn);
        }
        if (isSuper && credited && !reversed) {
          const revBtn = btn('Đảo điểm (Hủy/Hoàn)', async () => {
            revBtn.disabled = true;
            setStatus(`Đang đảo điểm đơn ${ord.orderCode || ord.orderId}…`);
            try {
              const tok = await ctx.getAdminToken?.();
              await ctx.firestore.reverseOrderLoyaltyEdge({
                orderId: ord.orderId,
                reason: 'Điều chỉnh sau đối soát'
              }, tok);
              ord.loyaltyReversed = true;
              setStatus(`Đã đảo điểm đơn ${ord.orderCode || ord.orderId}.`);
              draw();
            } catch (err) {
              setStatus('Chưa đảo được điểm: ' + (err?.message || 'Lỗi kết nối.'));
              revBtn.disabled = false;
            }
          }, 'action soft');
          revBtn.setAttribute('data-loyalty-action', 'reverse');
          acts.append(revBtn);
        }
        tdAct.append(acts);
        tr.append(tdOrd, tdCtv, tdRn, tdSt, tdAct);
        tb.append(tr);
      }
      tbl.append(tb);
      wrap.append(tbl);
      ordSec.append(wrap);
    }
    root.append(ordSec);

    // 4. Sales Rewards Approval List (SuperAdmin)
    if (isSuper && state.salesRewards.length) {
      const rwCard = el('article', undefined, 'tt-admin-card tt-la-sales-rewards');
      rwCard.append(el('h3', `Khoản thưởng Sales theo 3 mốc (${state.salesRewards.length})`));
      for (const rw of state.salesRewards) {
        const row = el('div', undefined, 'tt-la-rw-row');
        row.append(
          el('strong', `${rw.milestone || rw.rewardId || rw.id} · Sales: ${rw.beneficiarySalesEmail || rw.salesEmail || rw.assignedSalesEmail || rw.referredBySalesEmail || ''}`),
          el('span', `${formatVndDot(rw.amountVnd || 0)} · ${rw.status || 'PENDING_CONFIG'}`, 'p4note')
        );
        if (rw.status !== 'APPROVED') {
          const rewardKey = rw.rewardId || rw.id;
          const appBtn = btn('Duyệt chi thưởng', async () => {
            appBtn.disabled = true;
            setStatus(`Đang duyệt thưởng ${rewardKey}…`);
            try {
              const tok = await ctx.getAdminToken?.();
              await ctx.firestore.approveSalesRewardEdge({ rewardId: rewardKey }, tok);
              rw.status = 'APPROVED';
              setStatus(`Đã duyệt chi thưởng ${rewardKey}.`);
              draw();
            } catch (err) {
              setStatus('Chưa duyệt được thưởng: ' + (err?.message || 'Mốc thưởng chưa cấu hình số tiền > 0.'));
              appBtn.disabled = false;
            }
          }, 'action soft');
          row.append(appBtn);
        }
        rwCard.append(row);
      }
      root.append(rwCard);
    }

    host.append(root);
  };

  if (!state.loaded) {
    loadOverview();
  } else {
    draw();
  }
}
