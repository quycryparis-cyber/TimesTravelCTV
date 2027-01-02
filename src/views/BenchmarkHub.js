/* TimesTravelCTV v2.0 | Giao diện 2 cột Benchmark (Master-Detail tức thì <0,1s):
 * - 4 tab màu có số lượng: Khách sạn · Quỹ phòng/Commit · Voucher/Top Acc · Vé đoàn/Combo
 * - Cột trái: Tìm kiếm D/Đ + Dropdown Điểm đến (kèm số lượng) + Thẻ KS có ảnh & giá "từ Xđ"
 * - Cột phải: Slider Ảnh/Video (Slide/Fade/Ken Burns) + Khuyến mãi hot & Stop Sales | Chi tiết KS với 6 nút nhanh & Thanh Cộng phí CTV 1 chạm. */
import { normalize, publicText, formatPrice, viDate, CLOSING, specialKind, compareCommitVoucherHotels, parseHotelStars } from '../PortalData.js';
import { FirestoreCatalog, normalizeMediaUrl, youtubeEmbedUrl, canManageVoucherCatalog, normalizeVoucherCatalogConfig } from '../FirestoreCatalog.js';
import { bindTableImageButton, bindMirrorTableImageButton } from '../TableImageExporter.js';
import { sanitizeRichHtml, buildLandtourPostText } from './LandtourEditor.js';
import { matchingProductBonuses, openIncentiveDetailModal, formatHotelTitleOnce } from './CtvTools.js';
import { renderSupportHomeBlock } from './SupportIntake.js';
import {
  PILOT_HOTEL_MAP,
  ALLOTMENT_STATUS_LABELS,
  evaluateMultiNightStay,
  sanitizeCtvAllotmentExport,
  buildAllotmentVisibilityDocId,
  normalizeAllotmentOccasion,
  resolveAllotmentVisibilityEntry,
  buildAllotmentCardsV2,
  extractAllotmentOccasions,
  filterCtvSellableAllotment
} from '../AllotmentEngine.js';
import { computeSafeMinRoomPrice, computeActiveMinRoomPrice, resolveEffectiveFromPriceForCard as resolveEffectiveFromPriceForCardEngine, normalizeRoomKey, resolveRoomRatesForStay } from '../PricingEngine.js';
import { compressImageFile, packImageBatches } from '../utils/ImageCompressor.js';
import { compressAndUploadMedia, importDriveImageToMedia, deleteUploadedR2Media, localizeMediaError } from '../utils/MediaUploader.js';
import { runWithConcurrency } from '../utils/MediaUploader.js';
import { enhanceDomTableAutoFit } from '../utils/tableAutoFit.js';
import {
  normalizeSheetMirrorPayload,
  renderSheetMirrorTable,
  applyMarkupToMirrorContainer,
  cleanMultiline,
  renderMirrorTextBlock,
  resolveReadableFg,
  resolveMirrorFontFamily
} from '../utils/sheetMirrorRenderer.js';
import { loadSortable } from '../utils/lazyVendor.js';
import { mountLandtourDocViewer } from './LandtourDocViewer.js';
import {
  openSharedBookingRequestModal,
  normalizeBookingTextNfc
} from './SharedBookingRequestModal.js';
import { getSharedServiceCart } from '../utils/ServiceCartStore.js';
import {
  mountServiceCartHeaderButton,
  mountServiceCartSubtotalBar,
  addServiceToSharedCart,
  resolveServiceCartScopeKey
} from './ServiceCartDrawer.js';
import { renderHomeBannerGrid, resolveBannerImage4Tier, FALLBACK_BANNER_IMAGES, canManageHomeBanners, ensureHomeBannerEditStyles, classifyHeroSlideHyatt, applyBannerFieldStyle } from './HomeBannerGrid.js';
import { mountHotelSearchPicker, filterHotelsByQuery, resolveHotelRegionLabel } from '../utils/HotelSearchPicker.js';
import { createZoneContainer, renderZoneInto } from '../utils/ZoneRenderer.js';
import { applyStructuralOverrides } from '../utils/LayerOverrides.js';
import { createDynamicAnchor, renderDynamicAnchorInto, preDisposeMediaInPane } from '../utils/MediaZoneRuntime.js';
import { buildCanonicalProductUrl } from '../utils/ProductShareLinks.js';
import { formatVndDot, MARKUP_PRESETS_ROOM, mountCurrencyMarkupInput } from '../utils/CurrencyMarkupInput.js';
import {
  normalizeTicketsCatalogV68,
  isTicketHeaderRowTitle
} from '../utils/TicketCatalogNormalizer.js';
import { renderTicketsViewV25 } from './TicketsViewV25.js';
import { collectDesignFontTokens, ensureFontsLoaded } from '../utils/FontRegistry.js';
import {
  filterVoucherCatalogHotels,
  isHotelExpiredOrPausedForCtv,
  hasNativeVoucherSpecialType,
  VOUCHER_COMMIT_SECTION_TITLE,
  matchFixed12VoucherCommitHotel,
  hasRealVoucherTableInSource,
  evaluateVoucherCommitCatalogV6826
} from '../utils/VoucherCatalogManager.js';
import {
  COVER_POSITION_PRESETS,
  canonicalPhotoDedupeKey,
  dedupePhotoUrls,
  resolveOrderedHotelPhotos,
  normalizeCoverFocal,
  getVerifiedRoomLabel,
  findPhotoMetaEntry,
  getPhotoSlotStandard
} from '../utils/HotelPhotoStandards.js';
import {
  getCompanyHotline,
  getCompanyZaloGroups,
  getCompanyZaloOa,
  buildZaloGroupsCompactMarkup,
  buildZaloOaLinkMarkup
} from '../utils/CompanyContactsConfig.js';
import {
  filterDuplicateLandtourRows,
  normalizeLandtourPriceRow,
  formatLandtourCellPrice,
  normalizeCanonicalLandtourBlocks
} from '../utils/LandtourPricingSchema.js';
import {
  shouldShowGuestPromoSlide,
  renderGuestHeroPromoSlide
} from '../utils/AuthGatePromoCard.js';
import {
  isCtvTetThemeActive,
  renderCtvTetHeroSlide,
  CTV_TET_SLIDE_ID
} from '../utils/CtvTetTheme.js';
import {
  openHotelCompareModal,
  buildHotelCompareMatrix,
  detectHotelMarketScope,
  matchesHotelMarketFilter,
  HOTEL_COMPARE_MAX
} from './HotelCompareModal.js';

export const MOBILE_HOME_HOTEL_LIMIT = 5;
export const COMBO_HANDOFF_STORAGE_KEY = 'tt_combo_handoff_v694';

export {
  detectHotelMarketScope,
  matchesHotelMarketFilter,
  openHotelCompareModal,
  buildHotelCompareMatrix
};

const HUB_V694_STYLE_ID = 'tt-hub-v694-styles';
const HUB_V694_CSS = `
.tt-hub-contact-strip {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 12px;
  margin-bottom: 8px;
  border-radius: 10px;
  background: #FAF8F3;
  border: 1px solid #E5DFD3;
  font-size: 0.8rem;
  line-height: 1.25;
  flex-wrap: nowrap;
  overflow: visible;
  box-sizing: border-box;
}
.tt-hub-contact-left,
.tt-hub-contact-right {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-wrap: nowrap;
}
.tt-hub-hotline-link {
  color: #114B3C;
  font-weight: 800;
  text-decoration: none;
  white-space: nowrap;
}
.tt-company-strip:not([data-tt-strip-layout="v6105"]) .tt-company-strip-inner {
  flex-wrap: nowrap;
  overflow: visible;
}
.tt-cs-zalo-oa,
.tt-zalo-oa-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 8px;
  min-height: 24px;
  border-radius: 999px;
  border: 1px solid #0B66C3;
  background: #EFF6FF;
  color: #0B57A4;
  font-size: 0.74rem;
  font-weight: 750;
  text-decoration: none;
  white-space: nowrap;
  line-height: 1.15;
}
.tt-cs-zalo-oa:hover,
.tt-zalo-oa-btn:hover {
  background: #DBEAFE;
  text-decoration: none;
}
.tt-hub-zalo-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.tt-zalo-groups-inline {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.tt-zalo-group-link {
  color: #114B3C;
  font-weight: 700;
  font-size: 0.76rem;
  text-decoration: none;
  white-space: nowrap;
}
.tt-zalo-group-link:hover {
  text-decoration: underline;
}
.tt-zalo-sep {
  color: #94A3B8;
  font-size: 0.72rem;
}
.tt-zalo-groups-toggle-btn {
  display: none;
  align-items: center;
  justify-content: center;
  padding: 2px 8px;
  min-height: 24px;
  border-radius: 999px;
  border: 1px solid #BFD2C8;
  background: #FFFFFF;
  color: #114B3C;
  font: inherit;
  font-size: 0.74rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
@media (max-width: 767px) {
  .tt-company-strip:not([data-tt-strip-layout="v6105"]) .tt-hub-zalo-wrap .tt-zalo-groups-toggle-btn,
  .tt-hub-contact-strip .tt-hub-zalo-wrap .tt-zalo-groups-toggle-btn {
    display: inline-flex;
  }
  .tt-company-strip:not([data-tt-strip-layout="v6105"]) .tt-hub-zalo-wrap .tt-zalo-groups-inline,
  .tt-hub-contact-strip .tt-hub-zalo-wrap .tt-zalo-groups-inline {
    display: none;
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 980;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    padding: 8px 10px;
    border-radius: 10px;
    background: #FFFFFF;
    border: 1px solid #CBD9D2;
    box-shadow: 0 10px 24px rgba(15, 36, 30, 0.18);
  }
  .tt-company-strip:not([data-tt-strip-layout="v6105"]) .tt-hub-zalo-wrap.is-open .tt-zalo-groups-inline,
  .tt-hub-contact-strip .tt-hub-zalo-wrap.is-open .tt-zalo-groups-inline {
    display: flex;
  }
  .tt-company-strip:not([data-tt-strip-layout="v6105"]) .tt-hub-zalo-wrap .tt-zalo-sep,
  .tt-hub-contact-strip .tt-hub-zalo-wrap .tt-zalo-sep {
    display: none;
  }
}
.tt-tkv2-search-date-row {
  display: flex;
  flex-wrap: nowrap;
  align-items: flex-end;
  gap: 8px;
  width: 100%;
  box-sizing: border-box;
}
.tt-tkv2-search-col {
  flex: 1.6 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.tt-tkv2-date-col {
  flex: 1 1 0;
  min-width: 124px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.tt-tkv2-top-date-lbl {
  font-size: 0.76rem;
  font-weight: 750;
  color: #163A32;
  white-space: nowrap;
}
.tt-req-star {
  color: #DC2626;
  font-weight: 800;
}
.tt-tkv2-top-date-input {
  width: 100%;
  min-height: 38px;
  box-sizing: border-box;
}
.tt-tkv2-date-input.is-missing-date {
  border-color: #DC2626 !important;
  box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.22);
  background: #FEF2F2;
}
.tt-tkv2-date-remind {
  margin: 4px 0 0;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid #FCA5A5;
  background: #FEF2F2;
  color: #991B1B;
  font-size: 0.8rem;
  font-weight: 650;
}
.tt-tkv2-markup-step {
  min-width: 30px;
  min-height: 30px;
  padding: 2px 8px;
  border-radius: 8px;
  border: 1px solid #C6D7CF;
  background: #FFFFFF;
  color: #133C31;
  font: inherit;
  font-weight: 800;
  cursor: pointer;
}
.tt-tkv2-root.has-sticky-bar {
  padding-bottom: calc(88px + env(safe-area-inset-bottom, 0px));
}
.tt-ticket-sticky-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 950;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 16px calc(10px + env(safe-area-inset-bottom, 0px));
  background: #114B3C;
  color: #FAF8F3;
  box-shadow: 0 -8px 24px rgba(17, 75, 60, 0.26);
  box-sizing: border-box;
}
`;

export function ensureHubV694Styles(doc = globalThis.document) {
  if (!doc || !doc.head || doc.getElementById(HUB_V694_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = HUB_V694_STYLE_ID;
  st.textContent = HUB_V694_CSS;
  doc.head.appendChild(st);
}

function parseTrustedContactMarkup(doc, htmlStr) {
  const holder = doc.createElement('span');
  holder.innerHTML = String(htmlStr || '');
  return holder.firstElementChild || null;
}

function bindHubZaloToggleOnce(zaloWrap, toggleBtn, doc) {
  if (!zaloWrap || !toggleBtn) return;
  if (!toggleBtn.dataset.ttZaloToggleBound) {
    toggleBtn.dataset.ttZaloToggleBound = '1';
    toggleBtn.onclick = (ev) => {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      const nextOpen = !zaloWrap.classList.contains('is-open');
      zaloWrap.classList.toggle('is-open', nextOpen);
      toggleBtn.setAttribute('aria-expanded', String(nextOpen));
      if (nextOpen && doc) {
        const win = doc.defaultView || globalThis;
        const closer = win?.__ttCloseHeaderNotiPop || globalThis.__ttCloseHeaderNotiPop;
        if (typeof closer === 'function') {
          try { closer(); } catch (_) {}
        } else {
          const notiPop = doc.getElementById?.('tt-hdr-noti-pop');
          if (notiPop && !notiPop.hidden) {
            notiPop.hidden = true;
            notiPop.classList.remove('is-portaled');
            notiPop.removeAttribute('data-noti-portaled');
            const homeWrap = doc.querySelector?.('.tt-hdr-noti-wrap');
            if (homeWrap && notiPop.parentElement !== homeWrap) {
              homeWrap.appendChild(notiPop);
            }
          }
          const notiBtn = doc.getElementById?.('tt-hdr-noti-btn');
          if (notiBtn) notiBtn.setAttribute('aria-expanded', 'false');
        }
      }
    };
  }
  if (doc && typeof doc.addEventListener === 'function' && !doc.__ttZaloOutsideCloseBound) {
    doc.__ttZaloOutsideCloseBound = true;
    doc.addEventListener('click', (ev) => {
      for (const openWrap of [...(doc.querySelectorAll?.('[data-tt-hub-zalo-wrap="1"].is-open') || [])]) {
        if (ev?.target && openWrap.contains(ev.target)) continue;
        openWrap.classList.remove('is-open');
        const btnEl = openWrap.querySelector?.('[data-tt-zalo-groups-toggle="1"]');
        if (btnEl) btnEl.setAttribute('aria-expanded', 'false');
      }
    });
  }
}

function buildHubZaloGroupsWidget(doc, directory = null, isMobile = false) {
  const groups = getCompanyZaloGroups(directory);
  const wrap = doc.createElement('span');
  wrap.className = 'tt-hub-zalo-wrap';
  wrap.setAttribute('data-tt-hub-zalo-wrap', '1');
  wrap.setAttribute('data-tt-zalo-groups-count', String(groups.length));

  const toggleBtn = doc.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'tt-zalo-groups-toggle-btn';
  toggleBtn.setAttribute('data-tt-zalo-groups-toggle', '1');
  toggleBtn.setAttribute('aria-expanded', 'false');
  toggleBtn.setAttribute('aria-haspopup', 'menu');
  toggleBtn.textContent = 'Nhóm Zalo';
  bindHubZaloToggleOnce(wrap, toggleBtn, doc);

  const inlineNode = parseTrustedContactMarkup(
    doc,
    buildZaloGroupsCompactMarkup(directory, { className: 'tt-zalo-groups-inline' })
  );
  if (inlineNode) {
    [...inlineNode.querySelectorAll('a[data-tt-zalo-group]')].forEach((a, idx) => {
      a.setAttribute('data-zalo-group-direct', String(idx + 1));
    });
  }
  if (isMobile) wrap.setAttribute('data-mobile-compact', '1');
  wrap.append(toggleBtn);
  if (inlineNode) wrap.append(inlineNode);
  return wrap;
}

/**
 * T23-M15 + T24-M08:
 * Syncs the Hub top contact strip (#tt-company-strip) while preserving the v6.10.5 semantic grid layout
 * (Mobile 3 lines / Desktop 2 lines with 3 direct Zalo groups + right-aligned Zalo OA under website)
 * and remaining 100% idempotent when invoked in either order with pilot5.syncCompanyContactsUi.
 */
export function syncHubHeaderContactStrip({
  doc = globalThis.document,
  directory = null,
  isMobile = false
} = {}) {
  if (!doc) return null;
  ensureHubV694Styles(doc);
  const groups = getCompanyZaloGroups(directory);
  const oa = getCompanyZaloOa(directory);
  const hotline = getCompanyHotline(directory);
  const strip = doc.getElementById?.('tt-company-strip') || null;
  if (!strip) {
    return { hydrated: false, groups, oa, hotline, strip: null };
  }

  const inner = strip.querySelector?.('.tt-company-strip-inner') || strip;
  const isV6105Layout = strip.getAttribute?.('data-tt-strip-layout') === 'v6105';

  if (isV6105Layout) {
    // 1. Sync hotline link & defensive compact label on #tt-cs-dir-open without disturbing grid placement
    const hotlineLink = doc.getElementById?.('tt-cs-hotline') || inner.querySelector?.('a[href^="tel:"]') || null;
    if (hotlineLink && hotline) {
      hotlineLink.href = hotline.href;
      hotlineLink.textContent = hotline.display;
    }
    const dirBtn = doc.getElementById?.('tt-cs-dir-open') || inner.querySelector?.('.tt-cs-dir-btn') || null;
    if (dirBtn && typeof dirBtn.textContent === 'string') {
      const mDir = dirBtn.textContent.trim().match(/^Danh\s+sách\s+liên\s+hệ\s*(\(\d+\))$/i);
      if (mDir) dirBtn.textContent = `Liên hệ ${mDir[1]}`;
    }

    // 2. Sync right-aligned Zalo OA under website ([data-tt-cs-part="zalo-oa"]), deduplicating any extras
    const allOa = [...(inner.querySelectorAll?.('[data-tt-zalo-oa="1"]') || [])];
    let oaEl = allOa[0] || null;
    for (let i = 1; i < allOa.length; i++) allOa[i].remove();
    if (oaEl) {
      oaEl.href = oa.url;
      oaEl.textContent = oa.label;
      if (!oaEl.getAttribute('data-tt-cs-part')) oaEl.setAttribute('data-tt-cs-part', 'zalo-oa');
    } else {
      const createdOa = parseTrustedContactMarkup(
        doc,
        buildZaloOaLinkMarkup(directory, { className: 'tt-cs-link tt-zalo-oa-btn tt-cs-zalo-oa-right', label: oa.label })
      );
      if (createdOa) {
        createdOa.id = 'tt-cs-zalo-oa';
        createdOa.setAttribute('data-tt-cs-part', 'zalo-oa');
        inner.appendChild(createdOa);
        oaEl = createdOa;
      }
    }

    // 3. Sync 3 direct Zalo groups + Mobile dropdown toggle inside [data-tt-cs-part="actions"]
    const actionsBox = inner.querySelector?.('[data-tt-cs-part="actions"]') || inner;
    let zaloWrap = actionsBox.querySelector?.('[data-tt-hub-zalo-wrap="1"]')
      || inner.querySelector?.('[data-tt-hub-zalo-wrap="1"]')
      || null;
    if (!zaloWrap) {
      zaloWrap = buildHubZaloGroupsWidget(doc, directory, isMobile);
      actionsBox.appendChild(zaloWrap);
    } else {
      zaloWrap.setAttribute('data-tt-zalo-groups-count', String(groups.length));
      if (isMobile) zaloWrap.setAttribute('data-mobile-compact', '1');
      else zaloWrap.removeAttribute('data-mobile-compact');

      let inlineEl = zaloWrap.querySelector?.('.tt-zalo-groups-inline, [data-tt-zalo-groups]') || null;
      if (!inlineEl) {
        inlineEl = doc.createElement('span');
        inlineEl.className = 'tt-zalo-groups-inline';
        zaloWrap.appendChild(inlineEl);
      }
      inlineEl.setAttribute('data-tt-zalo-groups', String(groups.length));
      const existingLinks = [...inlineEl.querySelectorAll('a[data-tt-zalo-group]')];
      if (existingLinks.length !== groups.length) {
        inlineEl.replaceChildren();
        groups.forEach((g, idx) => {
          const a = doc.createElement('a');
          a.className = 'tt-cs-link tt-zalo-group-link';
          if (idx === 0) {
            a.id = 'tt-cs-zalo';
            a.setAttribute('data-tt-slot', 'strip-zalo');
          }
          a.setAttribute('data-tt-zalo-group', String(idx + 1));
          a.setAttribute('data-zalo-group-direct', String(idx + 1));
          a.href = g.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = g.label;
          inlineEl.appendChild(a);
        });
      } else {
        groups.forEach((g, idx) => {
          const a = existingLinks[idx];
          if (!a) return;
          if (idx === 0) {
            a.id = 'tt-cs-zalo';
            a.setAttribute('data-tt-slot', 'strip-zalo');
          }
          a.setAttribute('data-tt-zalo-group', String(idx + 1));
          a.setAttribute('data-zalo-group-direct', String(idx + 1));
          a.href = g.url;
          a.textContent = g.label;
        });
      }
      for (const sep of [...inlineEl.querySelectorAll('.tt-zalo-sep')]) sep.remove();
      const toggleBtn = zaloWrap.querySelector?.('[data-tt-zalo-groups-toggle="1"]') || null;
      bindHubZaloToggleOnce(zaloWrap, toggleBtn, doc);
    }

    for (const extra of [...(inner.querySelectorAll?.('[data-tt-zalo-groups]') || [])]) {
      if (!zaloWrap.contains(extra)) extra.remove();
    }
    for (const extraLink of [...(inner.querySelectorAll?.('a[data-tt-zalo-group]') || [])]) {
      if (!zaloWrap.contains(extraLink)) extraLink.remove();
    }

    return {
      hydrated: true,
      layout: 'v6105',
      groups,
      oa,
      hotline,
      strip,
      zaloOaEl: oaEl,
      zaloWrapEl: zaloWrap
    };
  }

  // Legacy strip fallback (non-v6105 fixtures)
  const hotlineLink = doc.getElementById?.('tt-cs-hotline') || inner.querySelector?.('a[href^="tel:"]') || null;
  const existingOa = inner.querySelector?.('[data-tt-zalo-oa="1"]') || null;
  const oaNode = parseTrustedContactMarkup(
    doc,
    buildZaloOaLinkMarkup(directory, { className: 'tt-cs-zalo-oa tt-zalo-oa-btn', label: oa.label })
  );
  if (existingOa) {
    existingOa.href = oa.url;
    existingOa.textContent = oa.label;
  } else if (oaNode) {
    if (hotlineLink && hotlineLink.parentElement) {
      hotlineLink.insertAdjacentElement?.('afterend', oaNode) || hotlineLink.parentElement.appendChild(oaNode);
    } else {
      inner.insertBefore(oaNode, inner.firstChild || null);
    }
  }

  const oldWrap = inner.querySelector?.('[data-tt-hub-zalo-wrap="1"]') || null;
  const nextWrap = buildHubZaloGroupsWidget(doc, directory, isMobile);
  const firstGroupLink = nextWrap.querySelector?.('a[data-tt-zalo-group="1"]') || nextWrap.querySelector?.('a') || null;
  if (firstGroupLink) {
    firstGroupLink.id = 'tt-cs-zalo';
    firstGroupLink.setAttribute('data-tt-slot', 'strip-zalo');
  }
  const legacyZalo = doc.getElementById?.('tt-cs-zalo') || null;
  const legacyGroupContainer = (legacyZalo && legacyZalo.closest?.('[data-tt-zalo-groups]'))
    || inner.querySelector?.('[data-tt-zalo-groups]')
    || null;
  if (oldWrap) {
    oldWrap.replaceWith(nextWrap);
  } else if (legacyGroupContainer && legacyGroupContainer.parentNode) {
    legacyGroupContainer.replaceWith(nextWrap);
  } else if (legacyZalo && legacyZalo.parentNode) {
    legacyZalo.replaceWith(nextWrap);
  } else {
    const dirBtn = doc.getElementById?.('tt-cs-dir-open') || null;
    if (dirBtn && dirBtn.parentNode === inner) {
      inner.insertBefore(nextWrap, dirBtn);
    } else {
      inner.appendChild(nextWrap);
    }
  }
  for (const extra of [...(inner.querySelectorAll?.('[data-tt-zalo-groups]') || [])]) {
    if (!nextWrap.contains(extra)) extra.remove();
  }

  return {
    hydrated: true,
    layout: 'legacy',
    groups,
    oa,
    hotline,
    strip,
    zaloOaEl: inner.querySelector?.('[data-tt-zalo-oa="1"]') || null,
    zaloWrapEl: inner.querySelector?.('[data-tt-hub-zalo-wrap="1"]') || null
  };
}

export function renderHubContactStripElement({
  doc = globalThis.document,
  directory = null,
  isMobile = false
} = {}) {
  ensureHubV694Styles(doc);
  const hotline = getCompanyHotline(directory);
  const oa = getCompanyZaloOa(directory);
  const bar = doc.createElement('div');
  bar.className = 'tt-hub-contact-strip';
  bar.setAttribute('data-tt-hub-contact-strip', '1');
  bar.setAttribute('aria-label', 'Thanh liên hệ Times Travel');

  const left = doc.createElement('div');
  left.className = 'tt-hub-contact-left';
  const hlLbl = doc.createElement('strong');
  hlLbl.textContent = 'Hotline:';
  const hlLink = doc.createElement('a');
  hlLink.className = 'tt-hub-hotline-link';
  hlLink.href = hotline.href;
  hlLink.textContent = hotline.display;
  hlLink.setAttribute('data-tt-hub-hotline', '1');
  left.append(hlLbl, hlLink);

  const oaNode = parseTrustedContactMarkup(
    doc,
    buildZaloOaLinkMarkup(directory, { className: 'tt-cs-zalo-oa tt-zalo-oa-btn', label: oa.label })
  );
  if (oaNode) left.append(oaNode);

  const right = doc.createElement('div');
  right.className = 'tt-hub-contact-right';
  right.append(buildHubZaloGroupsWidget(doc, directory, isMobile));

  bar.append(left, right);
  return bar;
}

function parseAgesList(raw) {
  if (Array.isArray(raw)) {
    return raw
      .map((x) => (typeof x === 'object' && x !== null ? Number(x.age) : Number(x)))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 17)
      .map((n) => Math.floor(n));
  }
  const s = String(raw || '').trim();
  if (!s) return [];
  return s
    .split(/[,;\s/|]+/)
    .map((tok) => Number(tok.replace(/[^\d]/g, '')))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 17)
    .map((n) => Math.floor(n));
}

/**
 * T23-M11.04: Builds a full Stay-to-Combo handoff payload from explicit stayContext,
 * current hotel/detail, and fallback DOM Stay inputs (#ci/#co/#units/#adults/#kids/#age-fields).
 */
export function buildComboHandoffPayload({
  hotel = null,
  detail = null,
  stayContext = null,
  doc = globalThis.document,
  markup = 0
} = {}) {
  const ctx = (stayContext && typeof stayContext === 'object') ? stayContext : {};
  const h = (hotel && typeof hotel === 'object') ? hotel : {};
  const d = (detail && typeof detail === 'object') ? detail : null;

  const readVal = (ids) => {
    if (!doc || typeof doc.getElementById !== 'function') return '';
    for (const id of ids) {
      const node = doc.getElementById(id);
      if (node && String(node.value || '').trim()) return String(node.value).trim();
    }
    return '';
  };

  const domAgeInputs = doc?.querySelectorAll
    ? [...doc.querySelectorAll('#age-fields input, [data-stay-child-age]')]
      .map((inp) => String(inp.value || '').trim())
      .filter(Boolean)
    : [];
  const domAgesStr = domAgeInputs.length ? domAgeInputs.join(', ') : readVal(['p4-ages']);

  const hotelId = String(ctx.hotelId || h.id || d?.id || '').trim();
  const hotelName = String(
    ctx.hotelName || d?.fullHotelName || h.fullHotelName || h.hotelName || d?.hotelName || ''
  ).trim();
  const province = String(ctx.province || h.province || d?.province || '').trim();
  const fromDate = String(ctx.fromDate || ctx.checkIn || readVal(['ci', 'p4-from']) || '').trim().slice(0, 10);
  const toDate = String(ctx.toDate || ctx.checkOut || readVal(['co', 'p4-to']) || '').trim().slice(0, 10);
  const roomsNum = Math.max(1, Math.floor(Number(ctx.rooms ?? ctx.roomCount ?? (readVal(['units', 'p4-rooms']) || 1)) || 1));
  const adultsNum = Math.max(1, Math.floor(Number(ctx.adults ?? (readVal(['adults', 'p4-adults']) || 2)) || 2));
  const childAges = parseAgesList(ctx.childAges ?? ctx.childrenAges ?? ctx.childAgesRaw ?? domAgesStr);
  const rawChildren = ctx.children ?? ctx.kids ?? readVal(['kids']);
  const parsedChildren = rawChildren !== '' && rawChildren !== undefined && rawChildren !== null
    ? Math.max(0, Math.floor(Number(rawChildren) || 0))
    : childAges.filter((a) => a >= 2).length;
  const rawInfants = ctx.infants ?? readVal(['infants']);
  const parsedInfants = rawInfants !== '' && rawInfants !== undefined && rawInfants !== null
    ? Math.max(0, Math.floor(Number(rawInfants) || 0))
    : childAges.filter((a) => a < 2).length;
  const market = String(ctx.market || readVal(['market', 'p4-market']) || 'domestic').trim() || 'domestic';
  const roomName = String(ctx.roomName || '').trim();

  return {
    version: 'v6.9.4',
    source: 'benchmark_hub',
    hotelId,
    hotelName,
    province,
    fromDate,
    toDate,
    rooms: roomsNum,
    roomCount: roomsNum,
    adults: adultsNum,
    children: Math.max(parsedChildren, childAges.length > 0 && parsedInfants === 0 ? childAges.length : parsedChildren),
    infants: parsedInfants,
    childAges,
    childAgesRaw: childAges.join(', '),
    roomName,
    market,
    markup: Math.max(0, Math.round(Number(ctx.markup ?? markup ?? 0) || 0)),
    createdAt: new Date().toISOString()
  };
}

export function saveComboHandoffPayload(payload, { storage = null, win = globalThis.window } = {}) {
  if (!payload || typeof payload !== 'object') return null;
  const targetStorage = storage
    || (win && win.sessionStorage ? win.sessionStorage : null)
    || (typeof globalThis !== 'undefined' && globalThis.sessionStorage ? globalThis.sessionStorage : null);
  try {
    if (targetStorage && typeof targetStorage.setItem === 'function') {
      targetStorage.setItem(COMBO_HANDOFF_STORAGE_KEY, JSON.stringify(payload));
    }
  } catch (_) {}
  try {
    if (win && typeof win.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      win.dispatchEvent(new CustomEvent('tt-combo-handoff', { detail: payload }));
    }
  } catch (_) {}
  return payload;
}

export function readComboHandoffPayload({ storage = null, win = globalThis.window } = {}) {
  const targetStorage = storage
    || (win && win.sessionStorage ? win.sessionStorage : null)
    || (typeof globalThis !== 'undefined' && globalThis.sessionStorage ? globalThis.sessionStorage : null);
  try {
    if (!targetStorage || typeof targetStorage.getItem !== 'function') return null;
    const raw = targetStorage.getItem(COMBO_HANDOFF_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object') ? parsed : null;
  } catch {
    return null;
  }
}

const ISO_DAY_RX = /^\d{4}-\d{2}-\d{2}$/;
const UNIFIED_PRICE_LIMIT = 500000000;
const UNIFIED_CARD_PRICE_MEMO = new WeakMap();

let _w1cStopSalesMod = null;
let _w1cLandtourGridMod = null;
let _w3cDealHotMod = null;
function loadStopSalesBannerModule(injected = null) {
  if (injected && typeof injected === 'object') return Promise.resolve(injected);
  if (_w1cStopSalesMod !== null) return Promise.resolve(_w1cStopSalesMod);
  return import('./StopSalesBannerView.js')
    .then((m) => { _w1cStopSalesMod = m || false; return _w1cStopSalesMod; })
    .catch(() => { _w1cStopSalesMod = false; return false; });
}
function loadLandtourGridModule(injected = null) {
  if (injected && typeof injected === 'object') return Promise.resolve(injected);
  if (_w1cLandtourGridMod !== null) return Promise.resolve(_w1cLandtourGridMod);
  return import('./LandtourGridView.js')
    .then((m) => { _w1cLandtourGridMod = m || false; return _w1cLandtourGridMod; })
    .catch(() => { _w1cLandtourGridMod = false; return false; });
}
function loadDealHotBannerModule(injected = null) {
  if (injected && typeof injected === 'object') return Promise.resolve(injected);
  if (_w3cDealHotMod !== null) return Promise.resolve(_w3cDealHotMod);
  return import('./DealHotBannerView.js')
    .then((m) => { _w3cDealHotMod = m || false; return _w3cDealHotMod; })
    .catch(() => { _w3cDealHotMod = false; return false; });
}

/**
 * v6.8.30 (#16.3): Formats & syncs CTV Header Tier + Points pill next to the notification bell
 * on Desktop, and shortens the Mobile compact header bar to 'Liên hệ (23)' with the Tier+Points
 * pill right-aligned on the same row so it stays visible even when collapsed.
 */
export function formatCtvHeaderTierPoints(loyaltySummary = {}) {
  const usable = Math.max(0, Math.floor(Number(loyaltySummary?.usablePoints ?? loyaltySummary?.points ?? 0) || 0));
  const tierLabel = String(loyaltySummary?.tierLabel || 'Hạng Bạc').trim() || 'Hạng Bạc';
  return `${tierLabel} · ${usable} điểm`;
}

export function syncCtvHeaderLoyaltyAndMobileBar({
  doc = globalThis.document,
  loyaltySummary = null,
  staffCount = 23,
  isMobile = false,
  onOpenRewards = null,
  onOpenContacts = null
} = {}) {
  if (!doc || !loyaltySummary || typeof loyaltySummary !== 'object') return null;
  const pillText = formatCtvHeaderTierPoints(loyaltySummary);
  const safeCount = Math.max(0, Math.floor(Number(staffCount ?? 23) || 0));

  // 1. Desktop header pill next to notification bell (#tt-ctv-header-bar / #tt-hdr-points-btn)
  let desktopPill = doc.getElementById?.('tt-hdr-points-btn') || null;
  if (desktopPill) {
    desktopPill.textContent = pillText;
    desktopPill.setAttribute('data-ctv-tier-points-pill', '1');
    if (typeof onOpenRewards === 'function') desktopPill.onclick = onOpenRewards;
  }

  // Mount compact Service Cart icon + badge right next to Bell icon in portal header
  const headerBar = doc.getElementById?.('tt-ctv-header-bar') || null;
  if (headerBar) {
    mountServiceCartHeaderButton({ doc, container: headerBar });
  }
  syncHubHeaderContactStrip({ doc, directory: null, isMobile });

  // 2. Mobile compact header bar: shorten contact label to 'Liên hệ (23)' + right-aligned Tier+Points pill on same row
  let mobileContactBtn = doc.getElementById?.('tt-cs-dir-open') || null;
  let mobilePill = null;
  if (mobileContactBtn) {
    if (isMobile) {
      mobileContactBtn.textContent = `Liên hệ (${safeCount})`;
      mobileContactBtn.setAttribute('data-mobile-contact-compact', '1');
      if (typeof onOpenContacts === 'function') mobileContactBtn.onclick = onOpenContacts;
      const stripRow = mobileContactBtn.parentElement;
      if (stripRow) {
        stripRow.style.display = 'flex';
        stripRow.style.alignItems = 'center';
        stripRow.style.justifyContent = 'space-between';
        mobilePill = stripRow.querySelector('[data-ctv-mobile-tier-pill="1"]');
        if (!mobilePill) {
          mobilePill = doc.createElement('button');
          mobilePill.type = 'button';
          mobilePill.className = 'tt-hdr-chip tt-hdr-points-btn tt-mobile-tier-pill';
          mobilePill.setAttribute('data-ctv-tier-points-pill', '1');
          mobilePill.setAttribute('data-ctv-mobile-tier-pill', '1');
          mobilePill.style.marginLeft = 'auto';
          stripRow.appendChild(mobilePill);
        }
        mobilePill.hidden = false;
        mobilePill.textContent = pillText;
        if (typeof onOpenRewards === 'function') mobilePill.onclick = onOpenRewards;
      }
    } else {
      const stripRow = mobileContactBtn.parentElement;
      const existingMobPill = stripRow?.querySelector?.('[data-ctv-mobile-tier-pill="1"]');
      if (existingMobPill) existingMobPill.hidden = true;
    }
  }

  return { pillText, desktopPill, mobileContactBtn, mobilePill };
}

export function renderCtvCompactHeaderBar({
  doc = globalThis.document,
  loyaltySummary = {},
  staffCount = 23,
  isMobile = false,
  onOpenRewards = null,
  onOpenContacts = null,
  onOpenNotifications = null
} = {}) {
  const pillText = formatCtvHeaderTierPoints(loyaltySummary);
  const safeCount = Math.max(0, Math.floor(Number(staffCount ?? 23) || 0));
  const bar = doc.createElement('div');
  bar.className = isMobile ? 'tt-hub-compact-header is-mobile' : 'tt-hub-compact-header is-desktop';
  bar.setAttribute('data-tt-slot', 'ctv-header-compact');
  bar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border:1px solid #e8e2da;border-radius:10px;background:#faf8f5;margin-bottom:10px';

  if (isMobile) {
    const contactBtn = doc.createElement('button');
    contactBtn.type = 'button';
    contactBtn.className = 'action soft tt-mobile-contact-btn';
    contactBtn.textContent = `Liên hệ (${safeCount})`;
    contactBtn.setAttribute('data-mobile-contact-compact', '1');
    if (typeof onOpenContacts === 'function') contactBtn.onclick = onOpenContacts;

    const pill = doc.createElement('button');
    pill.type = 'button';
    pill.className = 'action soft tt-hdr-points-btn';
    pill.textContent = pillText;
    pill.setAttribute('data-ctv-tier-points-pill', '1');
    pill.setAttribute('data-ctv-mobile-tier-pill', '1');
    pill.style.marginLeft = 'auto';
    if (typeof onOpenRewards === 'function') pill.onclick = onOpenRewards;

    bar.append(contactBtn, pill);
    return bar;
  }

  const bellBtn = doc.createElement('button');
  bellBtn.type = 'button';
  bellBtn.className = 'action soft tt-hdr-bell-btn';
  bellBtn.setAttribute('data-ctv-noti-bell', 'true');
  bellBtn.setAttribute('aria-label', 'Thông báo CTV');
  bellBtn.textContent = 'Thông báo';
  if (typeof onOpenNotifications === 'function') bellBtn.onclick = onOpenNotifications;

  const pill = doc.createElement('button');
  pill.type = 'button';
  pill.className = 'action soft tt-hdr-points-btn';
  pill.textContent = pillText;
  pill.setAttribute('data-ctv-tier-points-pill', '1');
  if (typeof onOpenRewards === 'function') pill.onclick = onOpenRewards;

  const rightGroup = doc.createElement('div');
  rightGroup.style.cssText = 'display:flex;align-items:center;gap:8px;margin-left:auto';
  rightGroup.append(bellBtn, pill);
  mountServiceCartHeaderButton({ doc, container: rightGroup, anchorBefore: bellBtn });
  bar.append(rightGroup);
  return bar;
}

function getDefaultVnTodayIso() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

function filterProgramsByBookTo(hotelObj, todayIso) {
  if (!hotelObj || !Array.isArray(hotelObj.programs) || !hotelObj.programs.length) return hotelObj;
  let hasBookTo = false;
  for (const p of hotelObj.programs) {
    if (p && (p.bookTo || p.bookingTo || p.stayTo)) { hasBookTo = true; break; }
  }
  if (!hasBookTo) return hotelObj;
  let hadExpired = false;
  const activeProgs = [];
  for (const p of hotelObj.programs) {
    if (!p) continue;
    const bt = String(p.bookTo || p.bookingTo || '').slice(0, 10);
    const st = String(p.stayTo || '').slice(0, 10);
    if ((ISO_DAY_RX.test(bt) && bt < todayIso) || (ISO_DAY_RX.test(st) && st < todayIso)) {
      hadExpired = true;
      continue;
    }
    activeProgs.push(p);
  }
  if (!hadExpired) return hotelObj;
  return { ...hotelObj, programs: activeProgs, _hadBookToExpired: true };
}

export function formatCardMinNightsLabel(priceEval) {
  if (!priceEval || typeof priceEval !== 'object') return '';
  const mn = Number(priceEval.fromPriceMinNights ?? priceEval.minNights ?? 0);
  if (Number.isSafeInteger(mn) && mn >= 2) {
    return String(priceEval.minNightsLabel || `Tối thiểu ${mn} đêm`).trim();
  }
  return '';
}

/**
 * The 19 (#18 P1) + The 32 (#12 M12): Unified O(N) memoized hotel card/detail price resolver.
 * Delegates to PricingEngine.resolveEffectiveFromPriceForCard across programs / effectiveRateWindows / pw / minPrice
 * so Catalog, Recommended Products, Favorites, Voucher, and Detail match identically (all open periods including future 2027,
 * Min-Nights Rule A, and FIT domestic exclusions).
 */
export function computeUnifiedCardPrice(hotel, todayIsoArg = '', { detailCache = null, skipMemo = false } = {}) {
  if (!hotel || typeof hotel !== 'object') {
    return { price: null, amount: null, status: 'CONTACT', kind: null, fromPriceMinNights: null, minNights: null, minNightsLabel: '' };
  }
  const todayIso = ISO_DAY_RX.test(String(todayIsoArg || '').slice(0, 10))
    ? String(todayIsoArg).slice(0, 10)
    : getDefaultVnTodayIso();
  const cachedDetail = (detailCache && hotel.id && typeof detailCache.get === 'function')
    ? detailCache.get(hotel.id)
    : null;
  const target = (cachedDetail && typeof cachedDetail === 'object') ? cachedDetail : hotel;

  const erwArr = Array.isArray(target.effectiveRateWindows) && target.effectiveRateWindows.length
    ? target.effectiveRateWindows
    : (Array.isArray(hotel.effectiveRateWindows) && hotel.effectiveRateWindows.length
      ? hotel.effectiveRateWindows
      : (Array.isArray(target.erw) && target.erw.length ? target.erw : null));
  const memoKey = `${todayIso}|${cachedDetail ? 1 : 0}|${erwArr ? erwArr.length : 0}|${target.updatedAt || ''}|${target.minPrice ?? ''}`;
  if (!skipMemo) {
    const prev = UNIFIED_CARD_PRICE_MEMO.get(hotel);
    if (prev && prev.key === memoKey) return prev.val;
  }

  let res = null;
  const hasPrograms = Array.isArray(target.programs) && target.programs.length > 0;
  if (hasPrograms) {
    const filtered = filterProgramsByBookTo(target, todayIso);
    if (filtered.programs.length > 0) {
      res = computeActiveMinRoomPrice(filtered, todayIso);
    } else if (filtered._hadBookToExpired) {
      res = { price: null, amount: null, status: 'EXPIRED', kind: null, fromPriceMinNights: null, minNights: null, minNightsLabel: '' };
    }
  }

  if (!res) {
    const summaryObj = erwArr && !Array.isArray(target.effectiveRateWindows)
      ? { ...target, effectiveRateWindows: erwArr }
      : target;
    res = resolveEffectiveFromPriceForCardEngine(summaryObj, todayIso);
  }
  if (!skipMemo) {
    UNIFIED_CARD_PRICE_MEMO.set(hotel, { key: memoKey, val: res });
  }
  return res;
}

export { computeUnifiedCardPrice as resolveEffectiveFromPriceForCard };

function isValidCardImageUrl(url) {
  const s = String(url || '').trim();
  if (!s) return false;
  return /^https?:\/\//i.test(s) || /^data:image\//i.test(s) || /^\.?\/assets\//i.test(s);
}

/**
 * Mục #7: Clean 4-level fallback for hotel list card thumbnail:
 *   1. cardThumbUrl (hm / mediaDoc / hotel)
 *   2. Valid cover photo (orderedUrls[0] / thumbnail)
 *   3. First valid album photo (gallery / customUploads / drivePhotos / albumPhotos)
 *   4. Empty (caller shows 5★ monogram only when truly no usable photo exists)
 */
export function resolveHotelCardThumbCandidates(h = {}, hm = {}, mediaDoc = null) {
  const safeH = (h && typeof h === 'object') ? h : {};
  const safeHm = (hm && typeof hm === 'object') ? hm : {};
  const safeMedia = (mediaDoc && typeof mediaDoc === 'object') ? mediaDoc : {};
  const rawList = [
    safeHm.cardThumbUrl,
    safeMedia.cardThumbUrl,
    safeH.cardThumbUrl,
    Array.isArray(safeHm.orderedUrls) ? safeHm.orderedUrls[0] : '',
    Array.isArray(safeMedia.orderedUrls) ? safeMedia.orderedUrls[0] : '',
    safeHm.thumbnail,
    safeH.thumbnail,
    ...(Array.isArray(safeHm.gallery) ? safeHm.gallery : []),
    ...(Array.isArray(safeMedia.customUploads) ? safeMedia.customUploads.map((p) => (typeof p === 'string' ? p : (p?.thumb || p?.url || ''))) : []),
    ...(Array.isArray(safeMedia.drivePhotos) ? safeMedia.drivePhotos.map((p) => (typeof p === 'string' ? p : (p?.thumb || p?.url || ''))) : []),
    ...(Array.isArray(safeH.albumPhotos) ? safeH.albumPhotos.map((p) => (typeof p === 'string' ? p : (p?.thumb || p?.url || ''))) : [])
  ];
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    const raw = String(item || '').trim();
    if (!raw) continue;
    const norm = normalizeMediaUrl(raw) || raw;
    if (!isValidCardImageUrl(norm)) continue;
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

export function resolveHotelCardThumbUrl(h = {}, hm = {}, mediaDoc = null) {
  return resolveHotelCardThumbCandidates(h, hm, mediaDoc)[0] || '';
}

function normalizePhotoMetaKey(rawKey) {
  const s = String(rawKey || '').trim();
  if (!s) return '';
  if (/^gdrive:[A-Za-z0-9_-]{12,}$/i.test(s)) return `gdrive:${s.slice(7)}`;
  return canonicalPhotoDedupeKey(s) || s;
}

/**
 * T24-M01 (v6.10.4): Merge hotel photoMeta from slimmed design.hotelMedia (hm)
 * and authoritative portal_media/{hotelId} (mediaDoc), prioritizing mediaDoc
 * so room labels survive Auto-Spillover Slimming & repeated modal saves.
 */
export function mergeHotelPhotoMeta(hmObj = null, mediaDocObj = null) {
  const merged = {};
  const applySource = (src) => {
    if (!src || typeof src !== 'object' || Array.isArray(src)) return;
    for (const [rawKey, rawVal] of Object.entries(src)) {
      if (!rawVal || typeof rawVal !== 'object' || Array.isArray(rawVal)) continue;
      const cleanKey = normalizePhotoMetaKey(rawKey);
      if (!cleanKey) continue;
      for (const existingKey of Object.keys(merged)) {
        if (existingKey !== cleanKey && normalizePhotoMetaKey(existingKey) === cleanKey) {
          delete merged[existingKey];
        }
      }
      const prev = merged[cleanKey] && typeof merged[cleanKey] === 'object' ? merged[cleanKey] : {};
      const roomLabel = rawVal.roomLabel !== undefined
        ? String(rawVal.roomLabel || '').trim()
        : String(prev.roomLabel || '').trim();
      const roomLabelVerified = rawVal.roomLabelVerified !== undefined
        ? rawVal.roomLabelVerified === true
        : prev.roomLabelVerified === true;
      const fit = rawVal.fit !== undefined
        ? (String(rawVal.fit || '').trim().toLowerCase() === 'contain' ? 'contain' : 'cover')
        : prev.fit;
      const position = rawVal.position !== undefined
        ? String(rawVal.position || '').trim()
        : prev.position;
      merged[cleanKey] = {
        ...prev,
        ...rawVal,
        roomLabel,
        roomLabelVerified,
        ...(fit ? { fit } : {}),
        ...(position ? { position } : {})
      };
    }
  };
  applySource(hmObj?.photoMeta);
  applySource(mediaDocObj?.photoMeta);
  return merged;
}

/**
 * v6.11.77 (M22): Resolve per-photo crop (fit/position) strictly bound to photoKey in photoMeta.
 * Prevents an old cover's focal/crop from leaking onto a newly prepended or reordered cover #1.
 */
export function resolvePerPhotoFocal(photoUrl, photoMeta = {}, legacyHm = null, legacyCoverUrl = '') {
  const meta = photoUrl ? findPhotoMetaEntry(photoMeta, photoUrl) : null;
  if (meta && (meta.fit || meta.position)) {
    return normalizeCoverFocal({ coverFit: meta.fit, coverPosition: meta.position });
  }
  const hasLegacy = Boolean(legacyHm && (legacyHm.coverFit || legacyHm.coverPosition));
  if (hasLegacy) {
    const pKey = canonicalPhotoDedupeKey(photoUrl);
    const legKey = canonicalPhotoDedupeKey(legacyCoverUrl);
    if (!legKey || !pKey || pKey === legKey) {
      return normalizeCoverFocal({ coverFit: legacyHm.coverFit, coverPosition: legacyHm.coverPosition });
    }
  }
  return normalizeCoverFocal({});
}

const TRI_AN_SLIDE_RX = /tri\s*ân\s*cuối\s*năm/iu;
const TANG_500K_LINE_RX = /^\s*tặng\s*500(?:\s*k|\.?000\s*(?:đ|vnd)?)\b/iu;
const HYATT_GOLD_LINE_RX = /tặng\s*500(?:\.?000|k)\s*(?:đ|vnd)?(?:\s*tín\s*dụng\s*ẩm\s*thực)?/iu;

const LANDTOUR_FREE_STRING_RE = /^(?:0\s*(?:đ|₫|vnđ|vnd)|mi[ễe]n\s*ph[íi]|free|foc)$/iu;
const LANDTOUR_EXPLICIT_FREE_LABEL_RE = /(?:(?:^|[^\p{L}\p{N}_])mi[ễe]n\s*ph[íi](?=$|[^\p{L}\p{N}_])|\bfree\b|(?:em\s*b[ée]|tr[ẻe]\s*(?:em\s*)?)\s*d[ưu][ớo]i\s*1\s*m\s*\(\s*li[êe]n\s*h[ệe]\s*\))/iu;

function resolveLandtourDisplayRow(rawRow) {
  const src = rawRow && typeof rawRow === 'object' ? rawRow : {};
  const norm = normalizeLandtourPriceRow(src);
  const rawLabel = String(src.label || src.item || src.name || '').normalize('NFC').trim();
  const rawRetailStr = typeof src.retailPrice === 'string' ? src.retailPrice.normalize('NFC').trim() : '';
  const rawAgencyStr = typeof src.agencyPrice === 'string' ? src.agencyPrice.normalize('NFC').trim() : '';
  const hasExplicitFreeSignal = src.isFree === true
    || (rawRetailStr !== '' && LANDTOUR_FREE_STRING_RE.test(rawRetailStr))
    || (rawAgencyStr !== '' && LANDTOUR_FREE_STRING_RE.test(rawAgencyStr))
    || (rawLabel !== '' && LANDTOUR_EXPLICIT_FREE_LABEL_RE.test(rawLabel));

  if (norm.isFree && hasExplicitFreeSignal) {
    return norm;
  }
  if (norm.isFree && !hasExplicitFreeSignal) {
    // Preserve v6.9.3 compatibility for legacy unflagged sentinel rows ({ label: 'Em bé dưới 1m', retailPrice: 0, agencyPrice: 0 })
    return {
      ...norm,
      retailPrice: null,
      agencyPrice: null,
      isFree: false
    };
  }
  return norm;
}

let sharedFirebaseUserState = null;
if (typeof globalThis.document !== 'undefined' && typeof globalThis.document.addEventListener === 'function') {
  globalThis.document.addEventListener('times-firebase-user', (ev) => {
    sharedFirebaseUserState = ev?.detail || null;
  });
}

// v6.11.98 (Item #16): Retired hardcoded 5 static pins in favor of selectDailyRotatedHomeHotels.
export function matchMobileVoucherPinIndex() {
  return -1;
}

const DAILY_ROTATION_AREAS = Object.freeze(['Miền Bắc', 'Miền Trung', 'Miền Nam', 'other']);

function fnv1a32Hub(input) {
  let h = 0x811c9dc5;
  const s = String(input || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function dayOrdinalHub(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').slice(0, 10));
  if (!m) return 0;
  const days = Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000);
  return Number.isFinite(days) ? Math.abs(days) : 0;
}

function resolveVnTodayIsoHub(todayIso = '') {
  const clean = String(todayIso || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

function normalizeAreaBucketHub(hotel) {
  const a = normalize(hotel?.area || '');
  if (a === 'mien bac') return 'Miền Bắc';
  if (a === 'mien trung') return 'Miền Trung';
  if (a === 'mien nam') return 'Miền Nam';
  return 'other';
}

function isEligibleDailyHomeHotel(hotel, effToday, detailCache = null) {
  if (!hotel || typeof hotel !== 'object') return false;
  const id = String(hotel.id || '').trim();
  if (!id) return false;
  if (hotel.ctvVisible === false || hotel.active === false || hotel.hidden === true || hotel.expired === true) {
    return false;
  }
  const st = String(hotel.status || '').trim().toUpperCase();
  if (st && (INACTIVE_CTV_FUND_STATUSES.has(st) || st === 'CONTACT_SALES')) {
    return false;
  }
  const pSt = String(hotel.pricingStatus || '').trim().toUpperCase();
  if (pSt === 'CONTACT_SALES' || pSt === 'PAUSED_ERROR' || pSt === 'EXPIRED') {
    return false;
  }
  const exp = String(hotel.expiresAt || '').trim();
  if (exp && /^\d{4}-\d{2}-\d{2}/.test(exp) && effToday && effToday > exp.slice(0, 10)) {
    return false;
  }
  const evalPrice = computeUnifiedCardPrice(hotel, effToday, { detailCache });
  if (!evalPrice || evalPrice.status !== 'ACTIVE' || !(Number(evalPrice.amount) > 0)) {
    return false;
  }
  return true;
}

function pickDailyRegionDiverseHotels(pool, effToday, count, pickedIds, pickedProvinces) {
  if (!Array.isArray(pool) || !pool.length || count <= 0) return [];
  const bucketsMap = new Map(DAILY_ROTATION_AREAS.map((k) => [k, []]));
  for (const h of pool) {
    const id = String(h?.id || '').trim();
    if (!id || pickedIds.has(id)) continue;
    bucketsMap.get(normalizeAreaBucketHub(h)).push(h);
  }
  const buckets = [];
  for (const areaKey of DAILY_ROTATION_AREAS) {
    const items = bucketsMap.get(areaKey);
    if (!items || !items.length) continue;
    items.sort((a, b) => {
      const idA = String(a.id || '').trim();
      const idB = String(b.id || '').trim();
      const ha = fnv1a32Hub(`${effToday}|${idA}`);
      const hb = fnv1a32Hub(`${effToday}|${idB}`);
      if (ha !== hb) return ha - hb;
      return idA.localeCompare(idB);
    });
    buckets.push(items);
  }
  if (!buckets.length) return [];

  const startIdx = dayOrdinalHub(effToday) % buckets.length;
  const out = [];
  const provKeyOf = (h) => normalize(h?.province || h?.city || '');

  // Pass 1: Round-robin across region buckets preferring distinct provinces
  while (out.length < count) {
    let addedInRound = false;
    for (let offset = 0; offset < buckets.length && out.length < count; offset += 1) {
      const bucket = buckets[(startIdx + offset) % buckets.length];
      const match = bucket.find((h) => {
        const id = String(h.id || '').trim();
        if (pickedIds.has(id)) return false;
        const pk = provKeyOf(h);
        return !pk || !pickedProvinces.has(pk);
      });
      if (match) {
        const id = String(match.id || '').trim();
        const pk = provKeyOf(match);
        pickedIds.add(id);
        if (pk) pickedProvinces.add(pk);
        out.push(match);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
  }

  // Pass 2: If fewer than count due to shared provinces, fill remaining slots via round-robin
  while (out.length < count) {
    let addedInRound = false;
    for (let offset = 0; offset < buckets.length && out.length < count; offset += 1) {
      const bucket = buckets[(startIdx + offset) % buckets.length];
      const match = bucket.find((h) => !pickedIds.has(String(h.id || '').trim()));
      if (match) {
        const id = String(match.id || '').trim();
        const pk = provKeyOf(match);
        pickedIds.add(id);
        if (pk) pickedProvinces.add(pk);
        out.push(match);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
  }

  return out;
}

export function selectDailyRotatedHomeHotels(hotels = [], {
  voucherCatalogHotels = null,
  todayIso = '',
  limit = MOBILE_HOME_HOTEL_LIMIT,
  membershipMap = null,
  detailCache = null
} = {}) {
  const cap = Math.max(0, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : MOBILE_HOME_HOTEL_LIMIT);
  if (cap === 0) return [];
  const effToday = resolveVnTodayIsoHub(todayIso);
  const allArr = Array.isArray(hotels) ? hotels : [];

  const dedupeEligible = (list) => {
    const seen = new Set();
    const res = [];
    for (const h of (Array.isArray(list) ? list : [])) {
      if (!isEligibleDailyHomeHotel(h, effToday, detailCache)) continue;
      const id = String(h.id || '').trim();
      if (seen.has(id)) continue;
      seen.add(id);
      res.push(h);
    }
    return res;
  };

  let tier1 = [];
  let tier2 = [];
  if (Array.isArray(voucherCatalogHotels)) {
    tier1 = dedupeEligible(voucherCatalogHotels);
    const t1Ids = new Set(tier1.map((h) => String(h.id || '').trim()));
    tier2 = dedupeEligible(allArr).filter((h) => !t1Ids.has(String(h.id || '').trim()));
  } else {
    const eligibleAll = dedupeEligible(allArr);
    for (const h of eligibleAll) {
      if (hasPublicFundGroupMembership(h, membershipMap)) tier1.push(h);
      else tier2.push(h);
    }
  }

  const pickedIds = new Set();
  const pickedProvinces = new Set();
  const pickedTier1 = pickDailyRegionDiverseHotels(tier1, effToday, cap, pickedIds, pickedProvinces);
  if (pickedTier1.length >= cap) return pickedTier1.slice(0, cap);

  const pickedTier2 = pickDailyRegionDiverseHotels(tier2, effToday, cap - pickedTier1.length, pickedIds, pickedProvinces);
  return [...pickedTier1, ...pickedTier2].slice(0, cap);
}

const PUBLIC_FUND_GROUP_KEYS = Object.freeze(['commit', 'voucher', 'top_account']);

const PUBLIC_FUND_GROUP_META = Object.freeze([
  { key: 'commit', label: 'Commit', cls: 'tt-mini-green tt-fund-badge tt-fund-badge-commit' },
  { key: 'voucher', label: 'Voucher', cls: 'tt-mini-gold tt-fund-badge tt-fund-badge-voucher' },
  { key: 'top_account', label: 'Top Account', cls: 'tt-fund-badge tt-fund-badge-top-account' }
]);

const CTV_SENSITIVE_HOTEL_KEY_RX = /^(?:net(?:[A-Z0-9_].*)?$|costVnd$|cost(?:Price|Rate|Amount|Total|Vnd)|buyPrice|purchasePrice|fundBalance|fund_balance|balanceVnd|creditLimit|credit_limit|creditOpening|credit_opening|openingBalance|walletBalance|bankAccount|bank_account|bankNumber|stk$|internalEmail|internal_email|internalNote|internal_note|staffEmail|staff_email|supplierEmail|supplier_email|actualPaid|actual_paid|payableVnd|netPayable|marginVnd|profitVnd)/i;
const INACTIVE_CTV_FUND_STATUSES = new Set([
  'PAUSED_ERROR',
  'DRAFT',
  'HIDDEN',
  'ARCHIVED',
  'DELETED',
  'INACTIVE',
  'EXPIRED',
  'UNPUBLISHED',
  'PRIVATE',
  'INTERNAL_ONLY'
]);

function normalizeFundGroupTokenHub(raw) {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (s === 'commit') return 'commit';
  if (s === 'voucher') return 'voucher';
  if (s === 'top_account' || s === 'topaccount') return 'top_account';
  return '';
}

function normalizeFundGroupFilterKeyHub(raw) {
  const s = String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!s || s === 'all' || s === 'tat_ca' || s === 'tất_cả') return 'all';
  return normalizeFundGroupTokenHub(s);
}

function normalizePublicFundGroupsListHub(raw) {
  const set = new Set();
  const collect = (val) => {
    if (!val) return;
    if (val instanceof Set || Array.isArray(val)) {
      for (const item of val) collect(item);
      return;
    }
    if (typeof val === 'string') {
      const k = normalizeFundGroupTokenHub(val);
      if (k) set.add(k);
      return;
    }
    if (typeof val === 'object') {
      if (Array.isArray(val.fundGroups)) collect(val.fundGroups);
      if (Array.isArray(val.supplierFundGroups)) collect(val.supplierFundGroups);
      if (typeof val.fundGroup === 'string') collect(val.fundGroup);
      if (val.commit === true || val.hasCommit === true || val.isCommit === true) set.add('commit');
      if (val.voucher === true || val.hasVoucher === true || val.isVoucher === true) set.add('voucher');
      if (val.top_account === true || val.topAccount === true || val.hasTopAccount === true || val.isTopAccount === true) set.add('top_account');
    }
  };
  collect(raw);
  return PUBLIC_FUND_GROUP_KEYS.filter((k) => set.has(k));
}

function resolveCanonicalFacilityKeyHub(hotel) {
  if (!hotel || typeof hotel !== 'object') return '';
  return String(hotel.facilityId || hotel.catalogHotelId || hotel.id || hotel.hotelId || '').trim();
}

function resolveTodayIsoHubValue(nowDate) {
  if (typeof nowDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(nowDate.trim())) {
    return nowDate.trim().slice(0, 10);
  }
  if (nowDate instanceof Date && Number.isFinite(nowDate.getTime())) {
    return new Date(nowDate.getTime() + 7 * 3600000).toISOString().slice(0, 10);
  }
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

function stripSensitiveHotelFieldsForCtv(hotel) {
  if (!hotel || typeof hotel !== 'object' || Array.isArray(hotel)) return hotel;
  let dirty = false;
  for (const k of Object.keys(hotel)) {
    if (CTV_SENSITIVE_HOTEL_KEY_RX.test(k)) {
      dirty = true;
      break;
    }
  }
  if (!dirty) return hotel;
  const clean = {};
  for (const [k, v] of Object.entries(hotel)) {
    if (CTV_SENSITIVE_HOTEL_KEY_RX.test(k)) continue;
    clean[k] = v;
  }
  return clean;
}

function lookupOfficialMembershipEntryHub(hotel, membershipMap) {
  if (!hotel || typeof hotel !== 'object' || !membershipMap || typeof membershipMap !== 'object') return null;

  const containers = [];
  if (membershipMap instanceof Map) {
    containers.push(membershipMap);
  } else {
    if (membershipMap.byFacilityId && typeof membershipMap.byFacilityId === 'object') containers.push(membershipMap.byFacilityId);
    if (membershipMap.bySupplierCode && typeof membershipMap.bySupplierCode === 'object') containers.push(membershipMap.bySupplierCode);
    if (membershipMap.memberships && typeof membershipMap.memberships === 'object') containers.push(membershipMap.memberships);
    containers.push(membershipMap);
  }

  const candidateKeys = [];
  const pushKey = (val) => {
    const s = String(val || '').trim();
    if (s && !candidateKeys.includes(s)) candidateKeys.push(s);
  };
  pushKey(hotel.facilityId);
  pushKey(hotel.catalogHotelId);
  pushKey(hotel.id);
  pushKey(hotel.hotelId);
  if (hotel.supplierCode) {
    const sc = String(hotel.supplierCode).trim();
    pushKey(sc);
    pushKey(sc.toUpperCase());
    pushKey(sc.toLowerCase());
  }

  let matchedRaw = null;
  for (const box of containers) {
    for (const key of candidateKeys) {
      const hit = box instanceof Map ? box.get(key) : box[key];
      if (hit && typeof hit === 'object' && !Array.isArray(hit)) {
        matchedRaw = hit;
        break;
      }
    }
    if (matchedRaw) break;
  }

  if (!matchedRaw && candidateKeys.length) {
    const keySet = new Set(candidateKeys.map((k) => k.toLowerCase()));
    for (const box of containers) {
      const entries = box instanceof Map ? Array.from(box.values()) : Object.values(box);
      for (const val of entries) {
        if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
        const fId = String(val.facilityId || val.catalogHotelId || '').trim().toLowerCase();
        const sCode = String(val.supplierCode || '').trim().toLowerCase();
        if ((fId && keySet.has(fId)) || (sCode && keySet.has(sCode))) {
          matchedRaw = val;
          break;
        }
      }
      if (matchedRaw) break;
    }
  }

  if (!matchedRaw) return null;
  if (matchedRaw.legacyCommitVoucherPending === true && (!Array.isArray(matchedRaw.fundGroups) || matchedRaw.fundGroups.length === 0)) {
    return null;
  }

  const groups = normalizePublicFundGroupsListHub(
    matchedRaw.fundGroups !== undefined
      ? matchedRaw.fundGroups
      : (matchedRaw.supplierFundGroups !== undefined ? matchedRaw.supplierFundGroups : matchedRaw)
  );
  let publicEligible = null;
  if (typeof matchedRaw.publicEligible === 'boolean') {
    publicEligible = matchedRaw.publicEligible;
  } else if (
    matchedRaw.ctvVisible === false
    || matchedRaw.published === false
    || matchedRaw.isPublished === false
    || matchedRaw.active === false
    || matchedRaw.hidden === true
  ) {
    publicEligible = false;
  }

  return {
    fundGroups: groups,
    publicEligible,
    updatedAt: typeof matchedRaw.updatedAt === 'string' ? matchedRaw.updatedAt : '',
    managed: true
  };
}

function extractRawFundTokens(hotel) {
  if (!hotel || typeof hotel !== 'object') return [];
  const raw = [];
  if (Array.isArray(hotel.supplierFundGroups)) raw.push(...hotel.supplierFundGroups);
  if (Array.isArray(hotel.specialTypes)) raw.push(...hotel.specialTypes);
  if (Array.isArray(hotel.fundGroups)) raw.push(...hotel.fundGroups);
  if (typeof hotel.fundGroup === 'string' && hotel.fundGroup.trim()) raw.push(hotel.fundGroup);
  const flags = hotel.fundFlags && typeof hotel.fundFlags === 'object' ? hotel.fundFlags : null;
  if (hotel.isCommit === true || flags?.commit === true) raw.push('commit');
  if (hotel.isVoucher === true || flags?.voucher === true) raw.push('voucher');
  if (hotel.isTopAccount === true || flags?.top_account === true) raw.push('top_account');
  if (hotel.isQuyOm === true || flags?.quy_om === true) raw.push('quy_om');
  return raw
    .map((x) => String(x || '').trim().toLowerCase())
    .filter(Boolean);
}

/**
 * T30-M07 (Chốt 23:40 ICT): Single source of truth for Commit / Voucher / Top Account membership.
 * - If official `membershipMap` has an entry for `hotel.facilityId` / `hotel.id` / `hotel.supplierCode`,
 *   strictly returns that exact membership Set (NEVER guesses from hotel name, NEVER merges stale flags).
 * - Otherwise uses `hotel.supplierFundGroups` (when present/managed) or explicit public tokens on `hotel`.
 * - Strictly excludes `quy_om` and legacy `commit_voucher`.
 */
export function resolveHotelFundGroupSet(hotel, membershipMap = null) {
  if (!hotel || typeof hotel !== 'object') return new Set();
  const official = lookupOfficialMembershipEntryHub(hotel, membershipMap);
  if (official) {
    return new Set(official.fundGroups);
  }
  if (hotel.supplierMembershipManaged === true || Array.isArray(hotel.supplierFundGroups)) {
    return new Set(normalizePublicFundGroupsListHub(hotel.supplierFundGroups));
  }
  const tokens = extractRawFundTokens(hotel);
  const resolved = new Set();
  for (const tok of tokens) {
    const clean = normalizeFundGroupTokenHub(tok);
    if (clean) resolved.add(clean);
  }
  return new Set(PUBLIC_FUND_GROUP_KEYS.filter((k) => resolved.has(k)));
}

/**
 * T30-M07 CTV publication & sellability gate:
 * - Ticking Commit / Voucher / Top Account NEVER auto-publishes an unpublished/draft/hidden hotel
 *   or a hotel without a valid current selling price / active sellable fund.
 */
export function isHotelEligibleForCtvFundDisplay(hotel, membershipMap = null, { isStaff = false, nowDate } = {}) {
  if (!hotel || typeof hotel !== 'object') return false;
  const canonicalKey = resolveCanonicalFacilityKeyHub(hotel);
  if (!canonicalKey) return false;
  if (isStaff === true) return true;

  const official = lookupOfficialMembershipEntryHub(hotel, membershipMap);
  if (official && official.publicEligible === false) return false;
  if (hotel.supplierPublicEligible === false) return false;

  if (
    hotel.publicEligible === false
    || hotel.published === false
    || hotel.isPublished === false
    || hotel.isPublic === false
    || hotel.ctvVisible === false
    || hotel.active === false
    || hotel.hidden === true
    || hotel.isHidden === true
    || hotel.sheetHidden === true
    || hotel.catalogHidden === true
    || hotel.expired === true
  ) {
    return false;
  }

  const st = String(hotel.status || '').trim().toUpperCase();
  if (st && INACTIVE_CTV_FUND_STATUSES.has(st)) return false;

  const effToday = resolveTodayIsoHubValue(nowDate);
  if (isHotelExpiredOrPausedForCtv(hotel, effToday)) return false;

  const priceEval = computeUnifiedCardPrice(hotel, effToday);
  const hasActivePrice = Boolean(priceEval && priceEval.status === 'ACTIVE' && Number.isSafeInteger(priceEval.amount) && priceEval.amount > 0);
  const hasValidFund = Boolean(
    hotel.hasActiveFund === true
    || hotel.hasValidFund === true
    || hotel.hasSellableAllotment === true
    || hotel.hasActivePricing === true
    || Number(hotel.activeFundCount || 0) > 0
  );
  const hasActiveProgram = Array.isArray(hotel.programs) && hotel.programs.some((p) => {
    if (!p || typeof p !== 'object') return false;
    if (p.expired === true) return false;
    const pSt = String(p.status || '').trim().toUpperCase();
    return !INACTIVE_CTV_FUND_STATUSES.has(pSt);
  });

  return hasActivePrice || hasValidFund || hasActiveProgram;
}

/**
 * T30-M07 (Chốt 23:40 ICT): Filter hotels by fund group ('all' | 'commit' | 'voucher' | 'top_account')
 * from the unified membershipMap:
 * - Multi-group hotel appears in each ticked group, and appears EXACTLY ONCE in 'all' (deduped by facilityId/id).
 * - Enforces CTV publication + valid current price/fund eligibility and strips any accidental sensitive fields.
 */
export function filterHotelsByFundGroup(hotels = [], groupKey = 'all', membershipMap = null, { isStaff = false, nowDate } = {}) {
  const arr = Array.isArray(hotels) ? hotels : [];
  if (!arr.length) return [];
  const targetGroup = normalizeFundGroupFilterKeyHub(groupKey);
  if (!targetGroup) return [];

  const seenFacilityKeys = new Set();
  const out = [];
  for (const rawHotel of arr) {
    if (!rawHotel || typeof rawHotel !== 'object') continue;
    const facKey = resolveCanonicalFacilityKeyHub(rawHotel);
    if (!facKey || seenFacilityKeys.has(facKey)) continue;

    const groupSet = resolveHotelFundGroupSet(rawHotel, membershipMap);
    const matchesGroup = targetGroup === 'all'
      ? groupSet.size > 0
      : groupSet.has(targetGroup);
    if (!matchesGroup) continue;

    if (!isHotelEligibleForCtvFundDisplay(rawHotel, membershipMap, { isStaff, nowDate })) {
      continue;
    }

    seenFacilityKeys.add(facKey);
    out.push(isStaff ? rawHotel : stripSensitiveHotelFieldsForCtv(rawHotel));
  }
  return out;
}

/**
 * #5 Multi-badge resolver (Truthful & Backward-Compatible):
 * - Returns independent public badges ('Commit', 'Voucher', 'Top Account') without duplicating cards.
 * - Strictly excludes 'quy_om' (Quỹ Ôm does NOT enter Commit/Voucher) and NEVER fabricates labels for
 *   legacyCommitVoucherPending / legacy 'commit_voucher' / manually included hotels.
 */
export function resolveHotelFundBadges(hotel, membershipMap = null) {
  const tokenSet = resolveHotelFundGroupSet(hotel, membershipMap);
  return PUBLIC_FUND_GROUP_META.filter((m) => tokenSet.has(m.key));
}

export function hasPublicFundGroupMembership(hotel, membershipMap = null) {
  if (!hotel || typeof hotel !== 'object') return false;
  const official = lookupOfficialMembershipEntryHub(hotel, membershipMap);
  if (official || hotel.supplierMembershipManaged === true) {
    return resolveHotelFundGroupSet(hotel, membershipMap).size > 0;
  }
  if (resolveHotelFundBadges(hotel, membershipMap).length > 0) return true;
  if (hotel.legacyCommitVoucherPending === true) return true;
  const tokens = extractRawFundTokens(hotel);
  return tokens.includes('commit_voucher');
}

export { VOUCHER_COMMIT_SECTION_TITLE };

export function resolveVoucherCommitQuotaMeta(hotel) {
  if (!hotel || typeof hotel !== 'object') {
    return {
      fixedSpec: null,
      group: '',
      countsTowardCommitQuota: false,
      quotaLabel: ''
    };
  }
  const fixed = matchFixed12VoucherCommitHotel(hotel);
  if (!fixed) {
    return {
      fixedSpec: null,
      group: hasRealVoucherTableInSource(hotel) ? 'voucher' : '',
      countsTowardCommitQuota: false,
      quotaLabel: ''
    };
  }
  if (fixed.group === 'top_account') {
    return {
      fixedSpec: fixed,
      group: 'top_account',
      countsTowardCommitQuota: false,
      quotaLabel: ''
    };
  }
  const verifiedQuota = Number(hotel.commitQuotaTarget ?? hotel.commitQuota ?? hotel.verifiedCommitQuota);
  const hasVerifiedQuota = Number.isFinite(verifiedQuota) && verifiedQuota > 0 && hotel.commitQuotaVerified !== false;
  return {
    fixedSpec: fixed,
    group: 'commit',
    countsTowardCommitQuota: true,
    quotaLabel: hasVerifiedQuota ? '' : (fixed.unverifiedQuotaLabel || 'Chưa có chỉ tiêu')
  };
}

export function resolveVoucherCatalogHotelsWithFundGroups(hotels = [], voucherCatalog = null, { isStaff = false, nowDate, membershipMap = null } = {}) {
  const arr = Array.isArray(hotels) ? hotels : [];
  if (!arr.length) return [];
  const cfg = normalizeVoucherCatalogConfig(voucherCatalog);
  const excludedSet = new Set(cfg.excludedIds);
  const v6826List = evaluateVoucherCommitCatalogV6826(arr, cfg, { isStaff: Boolean(isStaff), nowDate });
  const v6826ById = new Map(v6826List.map((h) => [String(h?.id || '').trim(), h]));
  const baseList = filterVoucherCatalogHotels(arr, cfg, { isStaff: Boolean(isStaff), nowDate });
  const baseIds = new Set(baseList.map((h) => String(h?.id || '').trim()).filter(Boolean));
  const seenFacKeys = new Set();
  const out = [];
  for (const h of arr) {
    if (!h || typeof h !== 'object') continue;
    const id = String(h.id || '').trim();
    const facKey = resolveCanonicalFacilityKeyHub(h);
    if (!facKey || seenFacKeys.has(facKey) || (id && excludedSet.has(id))) continue;

    const officialEntry = lookupOfficialMembershipEntryHub(h, membershipMap);
    if (officialEntry || h.supplierMembershipManaged === true) {
      const groupSet = resolveHotelFundGroupSet(h, membershipMap);
      if (groupSet.size === 0) continue;
      if (!isHotelEligibleForCtvFundDisplay(h, membershipMap, { isStaff: Boolean(isStaff), nowDate })) continue;
      seenFacKeys.add(facKey);
      out.push(isStaff ? h : stripSensitiveHotelFieldsForCtv(h));
      continue;
    }

    const v6826Match = id ? v6826ById.get(id) : null;
    if (v6826Match) {
      seenFacKeys.add(facKey);
      out.push(isStaff ? v6826Match : stripSensitiveHotelFieldsForCtv(v6826Match));
      continue;
    }
    if (id && baseIds.has(id)) {
      seenFacKeys.add(facKey);
      out.push(isStaff ? h : stripSensitiveHotelFieldsForCtv(h));
      continue;
    }
    if (!hasPublicFundGroupMembership(h, membershipMap)) continue;
    if (!isStaff && isHotelExpiredOrPausedForCtv(h, nowDate)) continue;
    seenFacKeys.add(facKey);
    out.push(isStaff ? h : stripSensitiveHotelFieldsForCtv(h));
  }
  return out;
}

export function normalizeStayInfoItems(stayInfo) {
  const rawList = Array.isArray(stayInfo)
    ? stayInfo
    : (typeof stayInfo === 'string' && stayInfo.trim() ? [stayInfo] : []);
  const out = [];
  const seen = new Set();
  for (const entry of rawList) {
    const parts = String(entry ?? '').normalize('NFC').split(/\r?\n/);
    for (const part of parts) {
      const cleaned = stripLeadingBullet(part);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

export function applyMobileVoucherPriority(list = [], { isMobile = false, todayIso = '', limit = MOBILE_HOME_HOTEL_LIMIT, membershipMap = null } = {}) {
  const arr = Array.isArray(list) ? [...list] : [];
  if (!isMobile || arr.length <= 1) return arr;
  const effToday = resolveVnTodayIsoHub(todayIso);
  const rotatedTop = selectDailyRotatedHomeHotels(arr, {
    voucherCatalogHotels: arr,
    todayIso: effToday,
    limit,
    membershipMap
  });
  if (!rotatedTop.length) return arr;
  const topIds = new Set(rotatedTop.map((h) => String(h.id || '').trim()));
  const rest = arr.filter((h) => !topIds.has(String(h?.id || '').trim()));
  return [...rotatedTop, ...rest];
}

export function mergeEditedHotDeals(originalAllDeals = [], nextHotDeals = []) {
  const preserved = (Array.isArray(originalAllDeals) ? originalAllDeals : []).filter(
    (d) => d && (d.kind === 'STOP_SALES' || d.active === false)
  );
  const cleanedHot = (Array.isArray(nextHotDeals) ? nextHotDeals : []).map((d, idx) => ({
    ...d,
    id: String(d?.id || `deal_${Date.now()}_${idx}`),
    kind: d?.kind && d.kind !== 'STOP_SALES' ? d.kind : 'HOT_DEAL',
    active: d?.active === false ? false : true
  }));
  return [...cleanedHot, ...preserved];
}

export function classifyHeroSlideTriAn(slideObj) {
  if (!slideObj || typeof slideObj !== 'object') return false;
  if (String(slideObj.slug || '').trim().toLowerCase() === 'tri-an-cuoi-nam') return true;
  const hayRaw = [slideObj.badge, slideObj.title, slideObj.subtitle].filter(Boolean).join(' ');
  const hay = typeof hayRaw.normalize === 'function' ? hayRaw.normalize('NFC') : hayRaw;
  return TRI_AN_SLIDE_RX.test(hay);
}

export function computeVisibleHotels(hotels = [], { isMobile = false, showAll = false, tab = 'hotels', q = '', province = '', market = 'all', voucherCatalogHotels = null, todayIso = '', membershipMap = null, detailCache = null } = {}) {
  const arr = Array.isArray(hotels) ? hotels : [];
  const hasMarketFilter = Boolean(market && market !== 'all');
  const hasFilter = Boolean(String(q || '').trim() || String(province || '').trim() || hasMarketFilter);
  const shouldCap = Boolean(isMobile && !showAll && tab === 'hotels' && !hasFilter && arr.length > MOBILE_HOME_HOTEL_LIMIT);
  if (shouldCap) {
    // v6.11.98 (Item #16): Daily VN-time rotated Top-5 active-priced hotels (Tier 1 Commit/Voucher/Top Account -> backfill Tier 2)
    const rotated = selectDailyRotatedHomeHotels(arr, {
      voucherCatalogHotels,
      todayIso,
      limit: MOBILE_HOME_HOTEL_LIMIT,
      membershipMap,
      detailCache
    });
    return {
      visible: rotated,
      capped: true,
      total: arr.length
    };
  }
  return {
    visible: arr,
    capped: false,
    total: arr.length
  };
}

export function splitHotlineAndWebsite(rawHotline, rawWebsite) {
  const normSite = (val) => {
    const s = String(val || '').trim().replace(/^WEBSITE\s*[:：]?\s*/i, '').trim();
    if (!s || /^(?:ĐANG CẬP NHẬT|DANG CAP NHAT|CHƯA CÓ|CHUA CO|N\/A|-+|—+)$/i.test(s)) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s]*)?$/i.test(s)) return 'https://' + s;
    return '';
  };
  let website = normSite(rawWebsite);
  let hotline = String(rawHotline || '').trim().replace(/^[^a-z0-9+]*HOTLINE\s*[:：]?\s*/i, '').trim();
  if (/\bWEBSITE\s*[:：]?/i.test(hotline)) {
    const parts = hotline.split(/\s*\bWEBSITE\s*[:：]?\s*/i);
    hotline = String(parts[0] || '').replace(/[|·•\-–—\s]+$/, '').trim();
    if (!website && parts[1]) website = normSite(parts[1]);
  }
  if (/^(?:ĐANG CẬP NHẬT|DANG CAP NHAT|N\/A|-+|—+)$/i.test(hotline)) hotline = '';
  return { hotline, website };
}

export function formatChildPolicyLine(rawText) {
  let s = stripLeadingBullet(rawText);
  if (!s) return '';
  s = s.replace(/—\s*(Miễn\s*phí|Free|FOC)\s*:\s*(\d[\d.,]*(?:\s*\([^)]+\))?)/gi, '— Ngủ chung (ăn sáng): $1 · Giường phụ kèm sáng: $2');
  s = s.replace(/—\s*(\d{2,3}[.,]\d{3})\s*:\s*(\d{2,3}[.,]\d{3}(?:\s*\([^)]+\))?)/g, '— Ngủ chung (ăn sáng): $1 · Giường phụ kèm sáng: $2');
  return s;
}

export function categorizeBenefitLines(lines) {
  const groups = [
    { key: 'stay', label: 'Lưu trú & bữa ăn', items: [] },
    { key: 'play', label: 'Vé vui chơi', items: [] },
    { key: 'amenity', label: 'Tiện ích', items: [] }
  ];
  const offers = [];
  const seen = new Set();
  for (const raw of lines) {
    const t = stripLeadingBullet(raw);
    if (!t) continue;
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    if (/^(?:ưu\s*đãi|khuyến\s*mãi|tặng\s*kèm|giảm\s+\d+%)/i.test(t) || /\bưu\s*đãi\s+giảm\s+\d+%/i.test(t)) {
      offers.push(t);
      continue;
    }
    if (/vé\s*vui\s*chơi|vinwonder|safari|sun\s*world|cáp\s*treo|công\s*viên|game|vui\s*chơi/i.test(t)) {
      groups[1].items.push(t);
    } else if (/đêm\s*lưu\s*trú|lưu\s*trú|bữa\s*sáng|bữa\s*ăn|bữa\s*trưa|bữa\s*tối|ăn\s*sáng|buffet|bếp\s*trưởng|thực\s*đơn|phòng\s*nghỉ/i.test(t)) {
      groups[0].items.push(t);
    } else {
      groups[2].items.push(t);
    }
  }
  return { groups: groups.filter(g => g.items.length > 0), offers };
}

export function extractStructuredIncludesAndOffers(prog) {
  const rawIncludes = Array.isArray(prog?.includes) ? prog.includes : [];
  const rawOffers = Array.isArray(prog?.offers) ? prog.offers : [];
  const pkgMap = new Map();
  const extraOffers = [];
  const pushToPkg = (pkgName, text) => {
    const key = pkgName || '';
    if (!pkgMap.has(key)) pkgMap.set(key, []);
    pkgMap.get(key).push(text);
  };
  for (const entry of rawIncludes) {
    const txt = lineText(entry);
    if (!txt) continue;
    const pkgLabel = typeof entry === 'object' && entry?.packageLabel ? String(entry.packageLabel).trim() : '';
    if (pkgLabel) {
      pushToPkg(pkgLabel, txt);
      continue;
    }
    const glued = txt.match(/^(?:QUYỀN LỢI THEO GÓI|QUYỀN LỢI GÓI)\s*[—–-]\s*(.+?)\s*:\s*(0?1\s*đêm\s*lưu\s*trú.+)$/i);
    if (glued) {
      const rateCols = [...new Set((prog.prices || []).flatMap(t => (t.rows || []).flatMap(r => (r.rates || []).map(x => x.colLabel).filter(Boolean))))];
      const lbl1 = rateCols[0] || 'Gói 01';
      const lbl2 = rateCols[1] || 'Gói 02';
      for (const part of glued[1].split(/\s*[·•]\s*|\r?\n/).map(stripLeadingBullet).filter(Boolean)) pushToPkg(lbl1, part);
      for (const part of glued[2].split(/\s*[·•]\s*|\r?\n/).map(stripLeadingBullet).filter(Boolean)) pushToPkg(lbl2, part);
      continue;
    }
    if (txt.includes(' · ') && txt.length > 140) {
      const cleaned = txt.replace(/^(?:QUYỀN LỢI THEO GÓI|QUYỀN LỢI)\s*[—–:-]\s*/i, '');
      for (const part of cleaned.split(/\s*[·•]\s*/).map(stripLeadingBullet).filter(Boolean)) pushToPkg('', part);
    } else {
      pushToPkg('', txt);
    }
  }
  for (const ofItem of rawOffers) {
    const t = stripLeadingBullet(lineText(ofItem));
    if (!t) continue;
    const pkgLabel = typeof ofItem === 'object' && ofItem?.packageLabel ? String(ofItem.packageLabel).trim() : '';
    extraOffers.push({ pkgLabel, text: t });
  }
  const packages = [];
  const commonOffers = [];
  for (const [pkgName, lines] of pkgMap.entries()) {
    const { groups, offers } = categorizeBenefitLines(lines);
    const pkgExtraOffers = extraOffers.filter(o => o.pkgLabel && o.pkgLabel === pkgName).map(o => o.text);
    const allPkgOffers = [...new Set([...offers, ...pkgExtraOffers])];
    if (pkgName) {
      packages.push({ pkgName, groups, offers: allPkgOffers });
    } else {
      packages.push({ pkgName: '', groups, offers: [] });
      commonOffers.push(...allPkgOffers);
    }
  }
  for (const o of extraOffers) {
    if (!o.pkgLabel) commonOffers.push(o.text);
  }
  return { packages: packages.filter(p => p.groups.length || p.offers.length), commonOffers: [...new Set(commonOffers)] };
}

export function normalizeHotelPromoTextNfc(raw) {
  return normalizeBookingTextNfc(raw)
    .replace(/đưọc/g, 'được')
    .replace(/Đưọc/g, 'Được');
}

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = normalizeHotelPromoTextNfc(text);
  if (cls) n.className = cls;
  return n;
};
const btn = (label, onClick, cls = 'action soft') => {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = onClick;
  return b;
};
const tagSlot = (node, slotName, entityId) => {
  if (!node) return node;
  if (slotName) node.setAttribute('data-tt-slot', slotName);
  if (entityId !== undefined && entityId !== null && entityId !== '') {
    node.setAttribute('data-tt-entity-id', String(entityId));
  }
  return node;
};
const guardPrice = (node) => {
  if (node) node.setAttribute('data-tt-price-guard', '1');
  return node;
};
const shortMoney = (n) => Number.isSafeInteger(n) ? new Intl.NumberFormat('vi-VN').format(n) : '';
const unitLabel = u => ({ 'VND/room/night': 'VNĐ/phòng/đêm', 'VND/villa/night': 'VNĐ/villa/đêm', 'VND/room/package': 'VNĐ/gói', 'VND/child/night': 'VNĐ/trẻ/đêm', 'VND/package': 'VNĐ/gói', 'VND/person/night': 'VNĐ/khách/đêm', 'VND/person/meal': 'VNĐ/khách/bữa' })[u] || publicText(u) || 'VNĐ/phòng/đêm';
const lineText = x => normalizeHotelPromoTextNfc(publicText(typeof x === 'string' ? x : x?.text));
const stripLeadingBullet = s => normalizeHotelPromoTextNfc(s).replace(/^(?:\s*(?:[\u2022\u25AA\u25AB\u25CF\u25E6\u25C6\u25C7\u25A0\u25A1\u2713\u2714\u27A4\u27A2\u25B8\u25BA*]+|[-–—]+|\+(?=\s))\s*)+/, '').trim();

function periodLabel(r) {
  const q = r.period || {};
  const spans = (q.periods || []).map(s => viDate(s.from) + '–' + viDate(s.to)).join('\n');
  const blackout = (q.blackouts || []).map(s => viDate(s.from) + (s.to === s.from ? '' : '–' + viDate(s.to))).join(', ');
  return [spans, q.days || ((q.weekdayCodes || []).length > 0 && q.weekdayCodes.length !== 7 ? q.weekdayCodes.map(x => x === 0 ? 'CN' : 'T' + (x + 1)).join(', ') : ''), blackout ? 'Loại trừ: ' + blackout : '', unitLabel(r.unit)].filter(Boolean).join('\n');
}

export function buildCustomerPostText(hotel, detail, markupPerNight = 0) {
  const lines = [];
  if (hotel.demo) lines.push('BẢN THỬ · KHÔNG GỬI KHÁCH');
  lines.push(formatHotelTitleOnce(hotel.hotelName, hotel.stars));
  if (hotel.province || hotel.address) lines.push(`Địa chỉ: ${[hotel.province, hotel.address].filter(Boolean).join(' · ')}`);
  lines.push('');
  const progs = (detail?.programs || []).filter(p => p && Array.isArray(p.prices) && p.prices.length);
  if (progs.length) {
    const p = progs[0];
    lines.push(`${p.title || 'Bảng giá ưu đãi'}:`);
    for (const tbl of p.prices.slice(0, 2)) {
      for (const row of (tbl.rows || []).slice(0, 8)) {
        const nums = (row.rates || []).map(r => r.amount).filter(a => Number.isSafeInteger(a) && a > 0);
        if (!nums.length) continue;
        const minR = Math.min(...nums) + markupPerNight;
        const maxR = Math.max(...nums) + markupPerNight;
        const priceStr = minR === maxR ? formatPrice(minR) : `${formatPrice(minR)} – ${formatPrice(maxR)}`;
        const isVilla = /\b(?:villa|biệt\s*thự|căn\s*\d)/i.test(row.room || '');
        lines.push(`- ${row.room}: từ ${priceStr}/${isVilla ? 'villa/đêm' : 'phòng/đêm'}`);
      }
    }
    const inc = (p.includes || []).map(lineText).filter(Boolean).slice(0, 4);
    if (inc.length) {
      lines.push('', 'Bao gồm:');
      for (const item of inc) lines.push('  - ' + item);
    }
  } else {
    const unified = computeUnifiedCardPrice(hotel);
    if (unified.status === 'ACTIVE' && Number.isSafeInteger(unified.amount)) {
      const mnLbl = formatCardMinNightsLabel(unified);
      lines.push(`Giá tham khảo từ ${formatPrice(unified.amount + markupPerNight)}/phòng/đêm${mnLbl ? ` (${mnLbl})` : ''}`);
    } else {
      lines.push('Nhắn em ngày nhận/trả phòng và số khách để em kiểm quỹ & báo giá tốt nhất ạ.');
    }
  }
  lines.push('', CLOSING);
  return lines.join('\n');
}

export function buildFlightPostText(route, markupPerPax = 0) {
  const lines = [`VÉ MÁY BAY ĐOÀN KHỨ HỒI: ${route.route}`, route.airline ? `Hãng: ${route.airline}` : '', ''].filter(x => x !== null);
  const rows = parsePipeRows(route.rowsText);
  for (const r of rows.slice(0, 10)) {
    const price = Number(String(r[5] || '').replace(/[^\d]/g, ''));
    const finalPrice = Number.isSafeInteger(price) && price > 0 ? formatPrice(price + markupPerPax) : (r[5] || 'Liên hệ');
    lines.push(`- ${r[0] || ''} (${r[1] || ''}) - ${r[2] || ''} (${r[3] || ''}): ${finalPrice}/khách (còn ${r[4] || '—'} chỗ)`);
  }
  lines.push('', CLOSING);
  return lines.join('\n');
}

export function parsePipeRows(text) {
  return String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => l.split('|').map(c => c.trim()));
}

export function applyMarkupToTables(tables, markup) {
  if (!markup) return tables;
  return tables.map(t => ({
    ...t,
    rows: t.rows.map(row => row.map((cell, idx) => idx >= 2 && Number.isSafeInteger(cell) && cell > 0 ? cell + markup : cell))
  }));
}

const cleanUi = s => normalizeHotelPromoTextNfc(s).replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/gu, '').replace(/\s+/g, ' ').trim();
const colHeaderLabel = r => {
  const raw = cleanUi(r.colLabel || '');
  if (raw) {
    // Strip trailing unit so Rooms (VNĐ/phòng/đêm) & Villas (VNĐ/villa/đêm) in the SAME table NEVER split 1 column into 2!
    return raw.replace(/\s*(?:VNĐ|VND)\s*\/\s*(?:phòng|villa|khách|gói|trẻ)\s*(?:\/\s*(?:đêm|bữa))?/gi, '').trim() || raw;
  }
  return periodLabel(r) || 'Kỳ giá';
};
const fmtCellMoney = v => typeof v === 'number' ? formatPrice(v) : v;

export function shortenPeriodHeader(rawHeader, fallbackIdx = 0) {
  const full = String(rawHeader || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!full) return `Kỳ ${fallbackIdx + 1}`;
  // Mục #17 & #19: Giữ ĐẦY ĐỦ ngày/tháng và ngày Lễ/Tết đúng nguyên văn cột trên Sheet, chỉ lược đơn vị lặp cuối
  return full.replace(/\s*(?:VNĐ|VND)\s*\/\s*(?:phòng|villa|khách|gói|trẻ)\s*(?:\/\s*(?:đêm|bữa))?/gi, '').trim() || full;
}

export function splitRoomAndDescription(rawRoom, rawOccupancy) {
  const room = cleanUi(publicText(rawRoom));
  const occ = cleanUi(publicText(rawOccupancy));
  // If occupancy cell contains both guest count & room specs (or if room string has trailing specs), present cleanly under room name
  const subParts = [];
  if (occ) subParts.push(occ);
  return { room, sub: subParts.join(' · ') };
}

export function buildRateTables(part) {
  return (part.prices || []).flatMap(t => {
    const columns = [], m = new Map(), colIsTextOnly = [], colUnits = [];
    for (const row of t.rows || []) for (const q of row.rates || []) {
      const k = colHeaderLabel(q);
      if (!m.has(k)) {
        m.set(k, columns.length);
        columns.push(k);
        colIsTextOnly.push(q.cellStatus === 'TEXT_BENEFIT');
        colUnits.push(q.cellStatus === 'TEXT_BENEFIT' ? '' : unitLabel(q.unit));
      } else {
        const idx = m.get(k);
        if (q.cellStatus !== 'TEXT_BENEFIT') colIsTextOnly[idx] = false;
      }
    }
    if (!columns.length) return [];
    // Ensure short column labels remain unique (never merge two distinct columns even if short labels match!)
    const usedShort = new Map();
    const shortRateCols = columns.map((fullCol, idx) => {
      let sh = shortenPeriodHeader(fullCol, idx);
      const key = sh.toLowerCase();
      if (usedShort.has(key)) {
        // Append first date token to disambiguate identical short titles (e.g. "Mùa thường (01/01)")
        const dm = fullCol.match(/\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?/);
        sh = dm ? `${sh} (${dm[0]})` : `${sh} (${idx + 1})`;
      }
      usedShort.set(sh.toLowerCase(), true);
      return sh;
    });
    const fullFootnotes = columns.map((fullCol, idx) => ({
      short: shortRateCols[idx],
      full: fullCol.replace(/\n+/g, ' · ').trim(),
      isText: colIsTextOnly[idx],
      unit: colUnits[idx]
    }));
    return [{
      title: cleanUi(part.title),
      market: [...new Set(t.rows.flatMap(x => x.rates || []).map(x => x.market === 'domestic' ? 'Nội địa' : x.market === 'inbound' ? 'Inbound' : '').filter(Boolean))].join(' / '),
      unit: [...new Set(t.rows.flatMap(x => x.rates || []).filter(x => x.cellStatus !== 'TEXT_BENEFIT').map(x => unitLabel(x.unit)).filter(Boolean))].join(' / '),
      columns: ['Hạng phòng', 'Số khách', ...columns],
      shortColumns: ['Hạng phòng', ...shortRateCols],
      footnotes: fullFootnotes,
      textColumns: [false, false, ...colIsTextOnly],
      rows: t.rows.map(row => {
        const amounts = Array(columns.length).fill(null);
        for (const q of row.rates || []) {
          const n = m.get(colHeaderLabel(q));
          if (!Number.isInteger(n)) continue;
          const value = q.cellStatus === 'TEXT_BENEFIT'
            ? cleanUi(publicText(q.displayText || '')) || null
            : q.cellStatus === 'FREE'
              ? (cleanUi(publicText(q.displayText || '')) || 'Miễn phí')
              : Number.isSafeInteger(q.amount) ? q.amount : null;
          if (value === null) continue;
          amounts[n] = amounts[n] === null ? value : fmtCellMoney(amounts[n]) + ' / ' + fmtCellMoney(value);
        }
        return [cleanUi(publicText(row.room)), cleanUi(publicText(row.occupancyLabel || row.occupancy)), ...amounts];
      }),
      approved: true,
      stopped: part.stopped === true
    }];
  });
}

const PROGRAM_JUMP_EXCLUDE_RE = /\b(?:khong\s+ap\s+dung|ap\s+dung\s+dong\s+thoi|khong\s+cong\s+don|khong\s+ket\s+hop|luu\s+y|ghi\s+chu|dieu\s+kien\s+ap\s+dung|chinh\s+sach|hoan\s+huy)\b/i;
const PROGRAM_JUMP_SUB_HINT_RE = /\d|\b(?:update|cap\s+nhat|ap\s+dung|hieu\s+luc|tu\s+ngay|giai\s+doan)\b/i;

function isProgramBannerTitleCandidate(blk) {
  if (!blk || blk.type !== 'program_banner') return false;
  const raw = String(blk.text ?? '').trim();
  if (!raw) return false;
  if (/^[-•+*]\s/.test(raw)) return false;
  const singleLine = raw.replace(/\s+/g, ' ').trim();
  if (!singleLine || singleLine.length > 90) return false;
  const folded = normalize(singleLine);
  if (!folded || PROGRAM_JUMP_EXCLUDE_RE.test(folded)) return false;
  return true;
}

function isRateDataTableBlock(blk) {
  if (!blk || blk.type !== 'table') return false;
  if (blk.isRoomRateTable === true) return true;
  if (blk.isRoomRateTable === false) return false;
  const rows = Array.isArray(blk.rows) ? blk.rows : [];
  const hr = Number.isInteger(blk.hr) && blk.hr >= 0 ? blk.hr : 1;
  if (rows.length <= hr) return false;
  for (let r = hr; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    for (const cell of row) {
      if (!cell) continue;
      if (cell.m === 1) return true;
      if (typeof cell.n === 'number' && Number.isFinite(cell.n) && cell.n >= 100000) return true;
      if (/\b\d{1,3}(?:[.,]\d{3}){2,}\b/.test(String(cell.t || ''))) return true;
    }
  }
  return false;
}

export function isRealProgramBannerForJumpBar(mirrorBlocks, bi) {
  if (!Array.isArray(mirrorBlocks) || !Number.isInteger(bi) || bi < 0 || bi >= mirrorBlocks.length) {
    return false;
  }
  if (!isProgramBannerTitleCandidate(mirrorBlocks[bi])) return false;
  for (let k = bi + 1; k < mirrorBlocks.length; k++) {
    const nxt = mirrorBlocks[k];
    if (!nxt || !nxt.type) continue;
    if (nxt.type === 'program_banner') {
      if (isProgramBannerTitleCandidate(nxt)) return false;
      continue;
    }
    if (nxt.type === 'table' && isRateDataTableBlock(nxt)) return true;
  }
  return false;
}

export function splitProgramJumpLabel(rawText) {
  const cleanRaw = String(rawText ?? '').normalize('NFC').replace(/\r/g, '').trim();
  if (!cleanRaw) return { main: '', sub: '' };

  const lines = cleanRaw.split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (lines.length === 2 && lines[0].length >= 4 && lines[0].length <= 56) {
    const subCand = lines[1].replace(/^\((.+)\)$/, '$1').trim();
    if (subCand.length >= 3 && subCand.length <= 42 && PROGRAM_JUMP_SUB_HINT_RE.test(normalize(subCand))) {
      return { main: lines[0], sub: subCand };
    }
  }

  const single = lines.join(' ').trim();
  const parenMatch = /^(.+?)\s*\(([^()]{2,42})\)\s*$/.exec(single);
  if (parenMatch) {
    const main = parenMatch[1].trim();
    const sub = parenMatch[2].trim();
    if (main.length >= 4 && PROGRAM_JUMP_SUB_HINT_RE.test(normalize(sub))) {
      return { main, sub };
    }
  }

  const sepMatch = /^(.+?)\s*(?:[·•—–|]| - )\s*(.+)$/.exec(single);
  if (sepMatch) {
    const main = sepMatch[1].trim();
    const sub = sepMatch[2].trim();
    if (main.length >= 4 && sub.length >= 3 && sub.length <= 42 && PROGRAM_JUMP_SUB_HINT_RE.test(normalize(sub))) {
      return { main, sub };
    }
  }

  return { main: single, sub: '' };
}

export function measureFixedHeaderOffset(doc = globalThis.document, win = globalThis.window) {
  let maxStickyBottom = 0;
  let fallbackHeightSum = 0;
  if (doc && typeof doc.querySelectorAll === 'function') {
    const bars = doc.querySelectorAll(
      '.tt-roleplay-banner:not([hidden]), .prompt4 .mast, header.mast, .tt-mast-ql, header.tt-mast-ql, .tt-sticky-backbar, .tt-topbar, [data-tt-sticky-header="1"]'
    );
    for (const node of bars) {
      if (!node || node.hidden || node.getAttribute?.('aria-hidden') === 'true') continue;
      const style = win && typeof win.getComputedStyle === 'function'
        ? win.getComputedStyle(node)
        : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden')) continue;
      const pos = String(style?.position || '').trim().toLowerCase();
      if (pos && pos !== 'sticky' && pos !== 'fixed') continue;
      const rect = typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null;
      const rectH = rect && Number.isFinite(rect.height) ? rect.height : 0;
      const offsetH = Number(node.offsetHeight || 0);
      const h = rectH > 0 ? rectH : offsetH;
      if (h <= 0 || h > 240) continue;
      if (rect && rectH > 0) {
        if (Number.isFinite(rect.top) && Number.isFinite(rect.bottom) && rect.top >= -4 && rect.bottom > 0 && rect.bottom <= 260) {
          maxStickyBottom = Math.max(maxStickyBottom, rect.bottom);
        }
      } else {
        fallbackHeightSum += h;
      }
    }
  }
  const headerHeight = maxStickyBottom > 0 ? maxStickyBottom : fallbackHeightSum;
  return Math.round(headerHeight + 12);
}

export function scrollToProgramTarget(targetEl, scrollHost = null, { doc = globalThis.document, win = globalThis.window } = {}) {
  if (!targetEl) return;
  const offset = measureFixedHeaderOffset(doc, win);

  let scrolledHost = false;
  try {
    if (
      scrollHost &&
      scrollHost.scrollHeight > scrollHost.clientHeight + 8 &&
      typeof scrollHost.getBoundingClientRect === 'function' &&
      typeof targetEl.getBoundingClientRect === 'function'
    ) {
      const hostStyle = win && typeof win.getComputedStyle === 'function'
        ? win.getComputedStyle(scrollHost)
        : null;
      const ovY = String(hostStyle?.overflowY || scrollHost.style?.overflowY || '').trim().toLowerCase();
      if (!hostStyle || ovY === 'auto' || ovY === 'scroll') {
        const hostRect = scrollHost.getBoundingClientRect();
        const targetRect = targetEl.getBoundingClientRect();
        const padInsideHost = Math.max(12, offset - Math.max(0, hostRect.top));
        const relTop = Math.max(
          0,
          Math.round((Number(scrollHost.scrollTop) || 0) + (targetRect.top - hostRect.top) - padInsideHost)
        );
        if (typeof scrollHost.scrollTo === 'function') {
          scrollHost.scrollTo({ top: relTop, behavior: 'smooth' });
        } else {
          scrollHost.scrollTop = relTop;
        }
        scrolledHost = true;
      }
    }
  } catch (_) {
    scrolledHost = false;
  }

  let scrolledByWindow = false;
  try {
    if (
      !scrolledHost &&
      win &&
      typeof win.scrollTo === 'function' &&
      typeof targetEl.getBoundingClientRect === 'function'
    ) {
      const rect = targetEl.getBoundingClientRect();
      const currentY = Number(win.scrollY ?? win.pageYOffset ?? doc?.documentElement?.scrollTop ?? 0) || 0;
      const targetTop = Math.max(0, Math.round(rect.top + currentY - offset));
      win.scrollTo({ top: targetTop, behavior: 'smooth' });
      scrolledByWindow = true;
    }
  } catch (_) {
    scrolledByWindow = false;
  }

  if (!scrolledHost && !scrolledByWindow && typeof targetEl.scrollIntoView === 'function') {
    try {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (_) {
      try { targetEl.scrollIntoView(true); } catch (_) {}
    }
  }
}

export function createBenchmarkHub(host, opts) {
  const resolveHubSalesContext = () => {
    const u = (typeof opts.getUser === 'function' ? opts.getUser() : null) || {};
    const assignedSalesEmail = String(
      (typeof opts.getAssignedSalesEmail === 'function' ? opts.getAssignedSalesEmail() : '')
      || opts.assignedSalesEmail
      || u.assignedSalesEmail
      || u.ctvAccount?.assignedSalesEmail
      || ''
    ).trim();
    const fromGetter = typeof opts.getActiveSalesList === 'function' ? opts.getActiveSalesList() : null;
    const winSales = globalThis?.window?.__ttActiveSalesList;
    const dirStaff = state?.siteContent?.directory?.staff
      || state?.siteContent?.publicSales
      || globalThis?.window?.__ttSiteContent?.directory?.staff
      || globalThis?.window?.__ttSiteContent?.publicSales;
    const activeSalesList = (Array.isArray(opts.activeSalesList) && opts.activeSalesList.length)
      ? opts.activeSalesList
      : ((Array.isArray(fromGetter) && fromGetter.length)
        ? fromGetter
        : ((Array.isArray(u.activeSalesList) && u.activeSalesList.length)
          ? u.activeSalesList
          : ((Array.isArray(dirStaff) && dirStaff.length)
            ? dirStaff
            : (Array.isArray(winSales) ? winSales : []))));
    const quoteCode = typeof opts.getQuoteCode === 'function' ? String(opts.getQuoteCode() || '').trim() : '';
    return { assignedSalesEmail, activeSalesList, quoteCode };
  };

  const openHubBookingModal = (ctx = {}, fallbackHandler = null) => {
    const salesCtx = resolveHubSalesContext();
    const effUser = (typeof opts.getUser === 'function' ? opts.getUser() : null) || {};
    const modalOpener = typeof opts.openBookingModal === 'function'
      ? opts.openBookingModal
      : openSharedBookingRequestModal;
    let invoked = false;
    const runFallbackOnce = async (payload) => {
      if (invoked) return;
      invoked = true;
      if (typeof fallbackHandler === 'function') return fallbackHandler(payload);
      return payload;
    };
    return modalOpener({
      quoteCode: salesCtx.quoteCode,
      assignedSalesEmail: salesCtx.assignedSalesEmail,
      activeSalesList: salesCtx.activeSalesList,
      directory: state?.siteContent?.directory || null,
      siteContent: state?.siteContent || null,
      getAuthToken: async () => {
        if (typeof opts.getToken === 'function') return String((await opts.getToken()) || '');
        if (typeof effUser?.getToken === 'function') return String((await effUser.getToken()) || '');
        return '';
      },
      ...ctx,
      productTitle: normalizeHotelPromoTextNfc(ctx.productTitle || ''),
      stayDates: normalizeHotelPromoTextNfc(ctx.stayDates || ''),
      useDate: normalizeHotelPromoTextNfc(ctx.useDate || ''),
      paxSummary: normalizeHotelPromoTextNfc(ctx.paxSummary || ''),
      extraBody: normalizeHotelPromoTextNfc(ctx.extraBody || ''),
      onSuccess: (result, payload) => runFallbackOnce(payload || result),
      onFallback: runFallbackOnce
    });
  };

  let state = {
    tab: 'hotels', // hotels | inventory | voucher | landtours | tickets | flights_link
    voucherGroupFilter: 'all', // all | commit | voucher | top_account
    landtourFilter: 'all', // all | landtour | package
    q: '',
    province: '',
    market: 'all', // all | domestic | inbound
    compareIds: [],
    stayContext: null,
    selectedId: null,
    selectedItemKind: null, // hotel | inv | landtour
    detailView: 'rates', // rates | album
    markup: 0,
    customMarkup: '',
    slideIndex: 0,
    homeFavPage: 0,
    hotels: [],
    supplierMemberships: null,
    mobileShowAllHotels: false,
    siteContent: { design: { heroEnabled: true, heroEffect: 'slide', heroAutoplayMs: 5000, heroSlides: [], hotelMedia: {}, homeBanners: [], zones: {}, dynamicZones: {}, layerOverrides: { groups: {}, items: {} }, voucherCatalog: { includedIds: [], excludedIds: [] } }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {}, flights: [] },
    detailCache: new Map(),
    mediaCache: new Map(),
    albumFolderFilter: new Map(),
    albumSyncNotice: new Map(),
    ticketMirrorCache: new Map(),
    detailLoading: false
  };
  let slideTimer = null;
  let sliderUserInteracted = false;
  let sliderAutoplayTicked = false;
  let lastShowCtvTet = false;
  let detailRenderSeq = 0;
  let lastLeftScrollTop = 0;
  const detachImg = [];
  const favMediaRequested = new Set();

  const clearImgDetachers = () => { while (detachImg.length) detachImg.pop()(); };
  const stopSlider = () => { if (slideTimer) { clearInterval(slideTimer); slideTimer = null; } };

  const normalizeHubTab = (rawTab) => {
    const t = String(rawTab || '').trim();
    if (t === 'flights') return 'flights_link';
    if (t === 'home') return 'hotels';
    return t || 'hotels';
  };

  function preparePaneClear(paneEl) {
    if (!paneEl) return;
    preDisposeMediaInPane(paneEl);
    try {
      const ownerDoc = paneEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
      ownerDoc?.body?.classList?.remove?.('tt-has-bottom-bar');
    } catch (_) {}
  }

  function hydratePaneOverrides(paneEl, scopeId, { notifyZones = true } = {}) {
    if (!paneEl) return;
    if (scopeId) paneEl.setAttribute('data-tt-scope', scopeId);
    applyStructuralOverrides(paneEl, state.siteContent?.design?.layerOverrides || {}, { scope: scopeId || '' });
    if (notifyZones) opts.onRenderedZones?.();
  }

  function openTicketById(tkId) {
    if (!tkId) {
      lastLeftScrollTop = 0;
      state.tab = 'tickets';
      state.selectedId = null;
      state.selectedItemKind = null;
      ticketViewState.selectedId = null;
      ticketViewState.markup = 0;
      draw();
      return true;
    }
    const tk = getNormalizedTickets().find(x => x && x.id === tkId)
      || (state.siteContent.tickets || []).find(x =>
        x && x.active !== false && x.id === tkId
        && !isTicketHeaderRowTitle(x.title || x.name || '')
        && ((Array.isArray(x.prices) && x.prices.length > 0) || Boolean(x.mirrorDocId))
      );
    if (!tk) return false;
    lastLeftScrollTop = 0;
    state.tab = 'tickets';
    state.selectedId = null;
    state.selectedItemKind = null;
    ticketViewState.selectedId = tk.id;
    ticketViewState.markup = 0;
    draw();
    return true;
  }

  function openLandtourById(ltId) {
    if (!ltId) {
      lastLeftScrollTop = 0;
      state.tab = 'landtours';
      state.selectedId = null;
      state.selectedItemKind = null;
      state.markup = 0;
      state.customMarkup = '';
      draw();
      return true;
    }
    const lt = getDedupedLandtours().find(x => x && x.active !== false && x.id === ltId);
    if (!lt) return false;
    lastLeftScrollTop = 0;
    state.tab = 'landtours';
    state.selectedId = lt.id;
    state.selectedItemKind = 'landtour';
    state.markup = 0;
    state.customMarkup = '';
    draw();
    return true;
  }

  function dynAnchorOpts() {
    return {
      editMode: Boolean(opts.isVisualEditing?.()),
      onSelectHotel: (id) => selectHotel(id),
      onSelectTab: (tab) => { state.tab = normalizeHubTab(tab); state.selectedId = null; draw(); },
      onSelectTicket: (tkId) => openTicketById(tkId),
      onSelectLandtour: (ltId) => openLandtourById(ltId)
    };
  }

  function makeDynAnchor(anchorId) {
    return createDynamicAnchor(anchorId, state.siteContent?.design?.dynamicZones || {}, dynAnchorOpts());
  }

  let fallbackFsCatalog = null;
  const getHubCatalog = () => opts?.catalog || opts?.firestore || (fallbackFsCatalog ||= new FirestoreCatalog({ projectId: 'timestravelctv' }));
  const getEffectiveUser = () => (typeof opts?.getUser === 'function' ? opts.getUser() : null) || opts?.user || opts?.authState || sharedFirebaseUserState || null;
  const getEffectiveToken = async () => {
    if (typeof opts?.getAdminToken === 'function') return opts.getAdminToken();
    const u = getEffectiveUser();
    if (typeof u?.getToken === 'function') return u.getToken();
    return null;
  };
  const canEditHomeCluster1 = () => {
    if (typeof opts?.canEditHomeBanners === 'function') return Boolean(opts.canEditHomeBanners());
    if (typeof opts?.canEditBanners === 'function') return Boolean(opts.canEditBanners());
    if (typeof opts?.canEditHomeBanners === 'boolean') return opts.canEditHomeBanners;
    return canManageHomeBanners(getEffectiveUser());
  };
  const canEditHomeCluster2 = () => {
    if (typeof opts?.canEditDeals === 'function') return Boolean(opts.canEditDeals());
    if (typeof opts?.canEditHomeBanners === 'function') return Boolean(opts.canEditHomeBanners());
    if (typeof opts?.canEditBanners === 'function') return Boolean(opts.canEditBanners());
    if (typeof opts?.canEditDeals === 'boolean') return opts.canEditDeals;
    if (typeof opts?.canEditHomeBanners === 'boolean') return opts.canEditHomeBanners;
    return canManageHomeBanners(getEffectiveUser());
  };

  function isHubMobileViewport() {
    if (typeof opts?.isMobileViewport === 'function') {
      return Boolean(opts.isMobileViewport());
    }
    if (typeof document !== 'undefined' && document.body?.classList?.contains('tt-ve-preview-mobile')) {
      return true;
    }
    if (typeof window !== 'undefined') {
      const w = Number(window.innerWidth);
      if (Number.isFinite(w) && w > 0) {
        if (w <= 768) return true;
        if (w === 1024 && typeof window.matchMedia === 'function') {
          try {
            if (window.matchMedia('(max-width: 768px)')?.matches === true) return true;
          } catch (_) {}
        }
        return false;
      }
      if (typeof window.matchMedia === 'function') {
        try {
          return Boolean(window.matchMedia('(max-width: 768px)')?.matches);
        } catch (_) {}
      }
    }
    return false;
  }

  function annotateHomeBannerGridSlots(bannerSec) {
    if (!bannerSec || typeof bannerSec.querySelectorAll !== 'function') return bannerSec;
    tagSlot(bannerSec.querySelector('.tt-hb-head h2'), 'sec-title', 'home-banners-head');
    tagSlot(bannerSec.querySelector('.tt-hb-head .tt-hb-sub'), 'sec-sub', 'home-banners-head');
    for (const card of bannerSec.querySelectorAll('.tt-hb-card')) {
      const slotId = card.getAttribute('data-tt-banner-slot') || '';
      tagSlot(card, 'banner-card', slotId);
      tagSlot(card.querySelector('.tt-hb-img'), 'banner-thumb');
      tagSlot(card.querySelector('.tt-hb-badge'), 'banner-badge');
      tagSlot(card.querySelector('.tt-hb-pin-tag'), 'banner-pin');
      tagSlot(card.querySelector('.tt-hb-title'), 'banner-title');
      tagSlot(card.querySelector('.tt-hb-desc'), 'banner-desc');
      tagSlot(card.querySelector('.tt-hb-cta'), 'banner-cta');
    }
    return bannerSec;
  }

  function buildHomeBannerGridProps() {
    return {
      hotels: state.hotels,
      siteContent: state.siteContent,
      canEdit: canEditHomeCluster1,
      user: getEffectiveUser(),
      catalog: getHubCatalog(),
      getAdminToken: getEffectiveToken,
      onSaveHomeBanners: async (patchPayload) => {
        if (typeof opts?.onSaveHomeBanners === 'function') {
          await opts.onSaveHomeBanners(patchPayload);
        } else {
          const tok = await getEffectiveToken();
          await getHubCatalog().patchDesignSection(patchPayload, null, tok);
        }
        state.siteContent = {
          ...state.siteContent,
          design: {
            ...(state.siteContent.design || {}),
            ...patchPayload
          }
        };
        opts?.onSiteContentUpdated?.(state.siteContent);
      },
      onAfterDomUpdate: (secNode) => annotateHomeBannerGridSlots(secNode),
      onSelectHotel: (id) => selectHotel(id),
      onSelectTab: (tab) => { state.tab = normalizeHubTab(tab); state.selectedId = null; draw(); },
      onOpenCtvHub: (t) => opts.onOpenCtvHub?.(t)
    };
  }

  const stopAlertForHotel = (hotelId) => {
    const hm = state.siteContent.design?.hotelMedia?.[hotelId];
    if (hm?.stopNote) return hm.stopNote;
    const deal = (state.siteContent.deals || []).find(d => d.active !== false && d.kind === 'STOP_SALES' && d.hotelId === hotelId);
    return deal ? (deal.stopDates ? `Stop Sales: ${deal.stopDates}` : deal.title) : '';
  };

  const isStaffForVoucher = () => {
    if (typeof opts?.isStaff === 'function') return Boolean(opts.isStaff());
    if (typeof opts?.isStaff === 'boolean') return opts.isStaff;
    if (typeof opts?.canViewPilotAllotment === 'function') return Boolean(opts.canViewPilotAllotment());
    const u = getEffectiveUser();
    if (u && (u.isSuperAdmin || u.isAdmin || ['super_admin', 'admin', 'product_staff', 'sales'].includes(String(u.staffRole || u.role || '')))) {
      return true;
    }
    return false;
  };
  const canManageVoucher = () => {
    if (typeof opts?.canManageVoucherCatalog === 'function') return Boolean(opts.canManageVoucherCatalog());
    if (typeof opts?.canManageVoucherCatalog === 'boolean') return opts.canManageVoucherCatalog;
    return canManageVoucherCatalog(getEffectiveUser());
  };
  const getVoucherCatalogConfig = () => normalizeVoucherCatalogConfig(state.siteContent?.design?.voucherCatalog);
  const getActiveSupplierMembershipMap = () => {
    const explicit = state.supplierMemberships
      || state.siteContent?.supplierMemberships
      || state.siteContent?.design?.supplierMemberships
      || null;
    if (explicit && typeof explicit === 'object' && Object.keys(explicit).length > 0) {
      return explicit;
    }
    const legacyBadges = state.siteContent?.design?.fundBadgesByHotelId || null;
    if (legacyBadges && typeof legacyBadges === 'object' && Object.keys(legacyBadges).length > 0) {
      return legacyBadges;
    }
    return explicit || null;
  };
  const getAllVoucherCatalogHotels = () => resolveVoucherCatalogHotelsWithFundGroups(
    state.hotels,
    getVoucherCatalogConfig(),
    { isStaff: isStaffForVoucher(), nowDate: todayVnIsoHub(), membershipMap: getActiveSupplierMembershipMap() }
  );
  const createFundBadgePill = (badge, isDetail = false) => {
    const cls = isDetail
      ? (badge.key === 'voucher' ? 'tt-pill-gold' : badge.key === 'commit' ? 'tt-pill-green' : 'tt-pill-top-account')
      : badge.cls;
    const pill = el('span', badge.label, cls);
    pill.setAttribute('data-tt-fund-badge', badge.key);
    if (badge.key === 'top_account') {
      pill.style.backgroundColor = '#1E3A8A';
      pill.style.color = '#FFFFFF';
      pill.style.display = 'inline-flex';
      pill.style.alignItems = 'center';
      pill.style.borderRadius = '999px';
      pill.style.fontWeight = '800';
      pill.style.fontSize = isDetail ? '0.78rem' : '0.66rem';
      pill.style.padding = isDetail ? '0.2rem 0.65rem' : '0.1rem 0.4rem';
    }
    return pill;
  };
  const getDedupedLandtours = () => filterDuplicateLandtourRows(state.siteContent.landtours || []);
  const getNormalizedTickets = (customRaw = null) => normalizeTicketsCatalogV68(Array.isArray(customRaw) ? customRaw : (state.siteContent.tickets || []));
  const computeNavCounts = () => ({
    hotels: state.hotels.length,
    inventory: (state.siteContent.inventory || []).length + allotmentFundCount,
    voucher: getAllVoucherCatalogHotels().length,
    landtours: getDedupedLandtours().filter(x => x && x.active !== false).length,
    tickets: getNormalizedTickets().length
  });
  const resolveSelectedTitle = () => {
    if (state.selectedId) {
      if (state.selectedItemKind === 'inv') return (state.siteContent.inventory || []).find(x => x.id === state.selectedId)?.title || 'Quỹ phòng';
      if (state.selectedItemKind === 'landtour') return getDedupedLandtours().find(x => x.id === state.selectedId)?.title || 'Landtour / Tour';
      return state.hotels.find(x => x.id === state.selectedId)?.hotelName || 'Khách sạn';
    }
    if (state.tab === 'tickets' && ticketViewState.selectedId) {
      return (state.siteContent.tickets || []).find(x => x.id === ticketViewState.selectedId)?.title || 'Vé vui chơi';
    }
    return '';
  };
  const emitStateChange = () => {
    opts.onStateChange?.({
      tab: state.tab,
      selectedId: state.selectedId,
      selectedItemKind: state.selectedItemKind,
      ticketSelectedId: ticketViewState.selectedId,
      detailView: state.detailView,
      q: state.q,
      province: state.province,
      market: state.market,
      compareIds: [...state.compareIds],
      selectedTitle: resolveSelectedTitle(),
      allotmentLoading: !allotmentLoaded,
      counts: computeNavCounts()
    });
  };

  function resolveActiveStayContext(extra = null) {
    const fromOpt = typeof opts.getStayContext === 'function' ? opts.getStayContext() : opts.stayContext;
    return {
      ...(fromOpt && typeof fromOpt === 'object' ? fromOpt : {}),
      ...(state.stayContext && typeof state.stayContext === 'object' ? state.stayContext : {}),
      ...(extra && typeof extra === 'object' ? extra : {})
    };
  }

  function dispatchComboHandoff({ hotel = null, detail = null, stayContextOverride = null, openTarget = 'combo' } = {}) {
    const targetHotel = hotel || (state.selectedId && state.selectedItemKind === 'hotel'
      ? state.hotels.find((x) => x.id === state.selectedId) || null
      : null);
    const targetDetail = detail || (targetHotel ? state.detailCache.get(targetHotel.id) || null : null);
    const payload = buildComboHandoffPayload({
      hotel: targetHotel,
      detail: targetDetail,
      stayContext: resolveActiveStayContext(stayContextOverride),
      doc: document,
      markup: state.markup
    });
    saveComboHandoffPayload(payload, { win: globalThis.window });
    if (openTarget === 'combo') {
      if (typeof opts.onOpenCombo === 'function') {
        opts.onOpenCombo(payload);
      } else if (typeof opts.onOpenClientQuote === 'function' && targetHotel) {
        opts.onOpenClientQuote({
          hotel: { ...targetHotel, fullHotelName: targetDetail?.fullHotelName || targetHotel.fullHotelName || targetHotel.hotelName },
          detail: targetDetail,
          mediaDoc: state.mediaCache.get(targetHotel.id) || null,
          markup: state.markup,
          initialMode: 'combo',
          initial: payload,
          stayContext: payload
        });
      } else if (typeof opts.onGoStay === 'function') {
        opts.onGoStay(targetHotel?.id || '', payload);
      }
    }
    return payload;
  }

  function toggleCompareHotel(hotelId) {
    const id = String(hotelId || '').trim();
    if (!id) return { selected: false, ids: [...state.compareIds], limitReached: false };
    if (state.compareIds.includes(id)) {
      state.compareIds = state.compareIds.filter((x) => x !== id);
      emitStateChange();
      return { selected: false, ids: [...state.compareIds], limitReached: false };
    }
    if (state.compareIds.length >= HOTEL_COMPARE_MAX) {
      return { selected: false, ids: [...state.compareIds], limitReached: true };
    }
    state.compareIds = [...state.compareIds, id];
    emitStateChange();
    return { selected: true, ids: [...state.compareIds], limitReached: false };
  }

  function openHubCompareModal(explicitIds = null) {
    const ids = Array.isArray(explicitIds) && explicitIds.length
      ? explicitIds
      : [...state.compareIds];
    return openHotelCompareModal({
      doc: document,
      window: globalThis.window,
      hotels: state.hotels.map((h) => ({
        ...h,
        detail: state.detailCache.get(h.id) || h.detail || null
      })),
      selectedIds: ids,
      stayContext: resolveActiveStayContext(),
      onSelectHotel: (id) => selectHotel(id),
      onChangeSelection: (nextIds) => {
        state.compareIds = Array.isArray(nextIds) ? nextIds.slice(0, HOTEL_COMPARE_MAX) : [];
        emitStateChange();
        draw();
      }
    });
  }

  function getFilteredHotels({ ignoreVoucherGroupFilter = false } = {}) {
    if (['inventory', 'landtours', 'tickets', 'flights_link'].includes(state.tab)) return [];
    const qk = normalize(state.q);
    const membershipMap = getActiveSupplierMembershipMap();
    const sourceList = state.tab === 'voucher' ? getAllVoucherCatalogHotels() : state.hotels;
    const out = sourceList.filter(h => {
      if (state.province && h.province !== state.province) return false;
      if (qk && !normalize([h.hotelName, h.province, h.address].filter(Boolean).join(' ')).includes(qk)) return false;
      if (state.tab === 'voucher' && !ignoreVoucherGroupFilter && state.voucherGroupFilter && state.voucherGroupFilter !== 'all') {
        const gSet = resolveHotelFundGroupSet(h, membershipMap);
        if (!gSet.has(state.voucherGroupFilter)) return false;
      }
      return true;
    });
    if (state.tab === 'voucher') {
      out.sort(compareCommitVoucherHotels);
    }
    if (state.tab === 'voucher' && isHubMobileViewport()) {
      return applyMobileVoucherPriority(out, { isMobile: true, todayIso: todayVnIsoHub() });
    }
    return out;
  }

  function openLightbox(images, videoUrl = '', startIdx = 0) {
    const dlg = document.getElementById('tt-lightbox');
    const body = document.getElementById('tt-lightbox-body');
    if (!dlg || !body) return;
    let idx = startIdx;
    const drawLb = () => {
      preparePaneClear(body);
      body.replaceChildren();
      if (videoUrl && idx === images.length) {
        const yt = youtubeEmbedUrl(videoUrl);
        if (yt) {
          const ifr = el('iframe', undefined, 'tt-lb-video');
          ifr.src = yt; ifr.allowFullscreen = true; ifr.frameBorder = '0';
          body.append(ifr);
        } else {
          const v = el('video', undefined, 'tt-lb-video');
          v.src = videoUrl; v.controls = true;
          body.append(v);
        }
      } else if (images[idx]) {
        const im = el('img', undefined, 'tt-lb-img');
        im.src = images[idx]; im.alt = 'Ảnh khách sạn ' + (idx + 1);
        body.append(im);
      } else {
        body.append(el('p', 'Chưa có ảnh cho khách sạn này.', 'p4note'));
      }
      const total = images.length + (videoUrl ? 1 : 0);
      if (total > 1) {
        const nav = el('div', undefined, 'p4controls tt-lb-nav');
        nav.append(
          btn('← Trước', () => { idx = (idx - 1 + total) % total; drawLb(); }),
          el('span', `${idx + 1} / ${total}`, 'p4note'),
          btn('Sau →', () => { idx = (idx + 1) % total; drawLb(); })
        );
        body.append(nav);
      }
    };
    drawLb();
    if (!dlg.open) dlg.showModal();
  }

  function openPostModal(title, textContent) {
    const dlg = document.getElementById('tt-post-modal');
    const ta = document.getElementById('tt-post-text');
    const heading = document.getElementById('tt-post-title');
    if (!dlg || !ta) { opts.onCopy(textContent); return; }
    if (heading) heading.textContent = title;
    ta.value = textContent;
    const copyBtn = document.getElementById('tt-post-copy');
    if (copyBtn) copyBtn.onclick = () => opts.onCopy(ta.value);
    if (!dlg.open) dlg.showModal();
  }

  function renderMarkupBar(unitSuffix, onChange, { presets = MARKUP_PRESETS_ROOM, showPresets = true } = {}) {
    const bar = el('div', undefined, 'tt-markup-bar tt-markup-compact');
    const row = el('div', undefined, 'tt-markup-row');
    row.append(el('strong', 'Cộng lãi:', 'tt-markup-lbl'));
    const cmiHost = el('div', undefined, 'tt-markup-pills tt-markup-cmi-host');
    cmiHost.setAttribute('role', 'group');
    cmiHost.setAttribute('aria-label', 'Chọn hoặc nhập mức cộng lãi CTV');
    const cmi = mountCurrencyMarkupInput(cmiHost, {
      value: state.markup || 0,
      presets,
      showPresets,
      placeholder: '0đ',
      ariaLabel: 'Cộng lãi CTV',
      inputAttrs: { class: 'tt-markup-pill tt-markup-custom' },
      onChange: (nextVal) => {
        const val = Math.max(0, Number(nextVal || 0));
        state.markup = val;
        state.customMarkup = val > 0 ? String(Math.round(val / 1000)) : '';
        onChange();
      }
    });
    detachImg.push(() => cmi.destroy());
    const displaySuffix = unitSuffix || '/phòng/đêm';
    row.append(cmiHost, el('span', displaySuffix, 'tt-markup-unit'));
    bar.append(row);
    return bar;
  }

  function isGuestCodePromoSlideEnabled() {
    if (typeof opts.shouldShowGuestPromoSlide === 'function') {
      return Boolean(opts.shouldShowGuestPromoSlide());
    }
    const effUser = getEffectiveUser();
    const pilotGate = globalThis.window?.__ttPilotGate;
    const explicitOptsCtx = opts.codeUnlocked !== undefined
      || opts.hasFirebaseUser !== undefined
      || opts.isRoleplayActive !== undefined
      || opts.isDemoMode !== undefined
      || typeof opts.getAudienceContext === 'function';

    const isQuickCodeUidUser = (u) => Boolean(
      u && typeof u === 'object'
      && String(u.uid || '').trim().toLowerCase().startsWith('ctv_code_')
      && !String(u.email || '').trim()
      && !u.isAdmin && !u.isSuperAdmin && !u.isStaff
    );
    const effQuickCode = isQuickCodeUidUser(effUser);

    if (!explicitOptsCtx && typeof pilotGate?.shouldShowGuestPromoSlide === 'function') {
      if (!pilotGate.shouldShowGuestPromoSlide()) return false;
      const hasExplicitOptUser = Boolean(opts.user || typeof opts.getUser === 'function');
      if (!hasExplicitOptUser || !effUser) return true;
      return shouldShowGuestPromoSlide({
        codeUnlocked: true,
        hasFirebaseUser: Boolean((effUser?.uid && !effQuickCode) || effUser?.email || (effUser?.logged && !effUser?.isGuestCodeSession && !effQuickCode)),
        isRoleplayActive: Boolean(effUser?.isRoleplay || effUser?.isPilotCtvPersona),
        isDemoMode: Boolean(effUser?.isDemo),
        user: effUser
      });
    }

    const extraCtx = typeof opts.getAudienceContext === 'function' ? (opts.getAudienceContext() || {}) : {};
    const isRoleplay = Boolean(
      extraCtx.isRoleplayActive
      ?? opts.isRoleplayActive
      ?? effUser?.isRoleplay
      ?? effUser?.isPilotCtvPersona
      ?? (typeof globalThis.sessionStorage?.getItem === 'function'
        && (globalThis.sessionStorage.getItem('tt_ops_pilot_persona') || globalThis.sessionStorage.getItem('tt_ctv_roleplay_v1')))
    );
    const isDemo = Boolean(
      extraCtx.isDemoMode
      ?? opts.isDemoMode
      ?? effUser?.isDemo
      ?? (typeof document !== 'undefined' && document.getElementById('demo-banner') && !document.getElementById('demo-banner').hidden)
    );
    const hasFirebaseUser = Boolean(
      extraCtx.hasFirebaseUser
      ?? opts.hasFirebaseUser
      ?? (effUser && ((effUser.uid && !effQuickCode) || effUser.email || (effUser.logged && !effUser.isGuestCodeSession && !effQuickCode)))
    );
    const codeUnlocked = Boolean(
      extraCtx.codeUnlocked
      ?? opts.codeUnlocked
      ?? effUser?.codeUnlocked
      ?? effUser?.isGuestCodeSession
      ?? effQuickCode
      ?? false
    );
    const userForCheck = effUser && (effUser.isGuestCodeSession || effQuickCode)
      && (!effUser.uid || effQuickCode) && !effUser.email && !effUser.isAdmin && !effUser.isSuperAdmin && !effUser.isStaff
      ? null
      : effUser;

    return shouldShowGuestPromoSlide({
      codeUnlocked,
      hasFirebaseUser,
      isRoleplayActive: isRoleplay,
      isDemoMode: isDemo,
      user: userForCheck
    });
  }

  function renderHeroSlider() {
    const design = state.siteContent.design || {};
    const baseSlides = (design.heroSlides || []).filter(Boolean);
    const showCtvTet = isCtvTetThemeActive();
    const showGuestPromo = isGuestCodePromoSlideEnabled();
    if (showCtvTet && !lastShowCtvTet) {
      sliderUserInteracted = false;
      sliderAutoplayTicked = false;
      state.slideIndex = 0;
    }
    lastShowCtvTet = showCtvTet;
    const slides = [
      ...(showCtvTet ? [{ __ctvTet2027Slide: true, id: CTV_TET_SLIDE_ID }] : []),
      ...(showGuestPromo ? [{ __guestPromoSlide: true, id: 'guest-member-promo' }] : []),
      ...baseSlides
    ];
    if (design.heroEnabled === false || !slides.length) return null;
    if (showCtvTet && !sliderUserInteracted && !sliderAutoplayTicked) {
      state.slideIndex = 0;
    } else if (!Number.isInteger(state.slideIndex) || state.slideIndex < 0 || state.slideIndex >= slides.length) {
      state.slideIndex = 0;
    }

    const wrap = tagSlot(el('section', undefined, `tt-slider effect-${design.heroEffect || 'slide'}`), 'hero-slider');
    const stage = el('div', undefined, 'tt-slider-stage');

    const drawSlide = () => {
      preparePaneClear(stage);
      stage.replaceChildren();
      ensureFontsLoaded(['be_vietnam_pro', ...collectDesignFontTokens(design)], document);
      const s = slides[state.slideIndex] || slides[0];
      if (s && s.__ctvTet2027Slide) {
        const tetSlide = renderCtvTetHeroSlide({ doc: document });
        if (tetSlide) {
          tagSlot(tetSlide, 'hero-slide', CTV_TET_SLIDE_ID);
          stage.append(tetSlide);
        }
        applyStructuralOverrides(stage, state.siteContent?.design?.layerOverrides || {}, { scope: 'home' });
        return;
      }
      if (s && s.__guestPromoSlide) {
        const promoSlide = renderGuestHeroPromoSlide({
          doc: document,
          onOpenSignup: () => {
            if (typeof opts.onOpenSignupFromGuestHero === 'function') {
              opts.onOpenSignupFromGuestHero();
            } else if (typeof globalThis.window?.__ttPilotGate?.openSignupFromGuestHero === 'function') {
              globalThis.window.__ttPilotGate.openSignupFromGuestHero();
            }
          }
        });
        if (promoSlide) {
          tagSlot(promoSlide, 'hero-slide', 'guest-member-promo');
          stage.append(promoSlide);
        }
        applyStructuralOverrides(stage, state.siteContent?.design?.layerOverrides || {}, { scope: 'home' });
        return;
      }
      const isTriAn = classifyHeroSlideTriAn(s);
      const isHyatt = !isTriAn && classifyHeroSlideHyatt(s);
      const slide = tagSlot(el('div', undefined, 'tt-slide active'), 'hero-slide', s.id || ('slide_' + state.slideIndex));
      if (isTriAn) {
        slide.classList.add('tt-slide-tri-an');
        slide.setAttribute('data-slide-slug', 'tri-an-cuoi-nam');
        ensureHomeBannerEditStyles(document);
      } else if (isHyatt) {
        slide.classList.add('tt-slide-hyatt');
        slide.setAttribute('data-hyatt-opening', '1');
        ensureHomeBannerEditStyles(document);
      }
      const mediaUrl = normalizeMediaUrl(s.mediaUrl) || s.mediaUrl || '';
      if (s.mediaType === 'video' && mediaUrl) {
        const yt = youtubeEmbedUrl(mediaUrl);
        if (yt) {
          const ifr = el('iframe', undefined, 'tt-slide-video'); ifr.src = yt; ifr.allowFullscreen = true; ifr.frameBorder = '0';
          slide.append(ifr);
        } else {
          const v = el('video', undefined, 'tt-slide-video'); v.src = mediaUrl; v.controls = true; v.muted = true; v.playsInline = true;
          slide.append(v);
        }
      } else if (mediaUrl) {
        const img = tagSlot(el('img', undefined, 'tt-slide-img'), 'hero-thumb'); img.src = mediaUrl; img.alt = s.title || 'Times Travel';
        slide.append(img);
      } else {
        slide.style.background = s.accent || 'linear-gradient(125deg,#7D1643 0%,#B82463 52%,#EB669B 100%)';
      }
      const applySlideTypographyHooks = (nodeEl, rawText, { defaultHeading = false } = {}) => {
        if (!nodeEl) return nodeEl;
        const txtStr = String(rawText || '');
        const txt = typeof txtStr.normalize === 'function' ? txtStr.normalize('NFC') : txtStr;
        if (!isTriAn && !isHyatt) {
          if (txt && nodeEl.textContent !== txt) nodeEl.textContent = txt;
          return nodeEl;
        }
        const lines = txt.split('\n');
        const goldRx = isHyatt ? HYATT_GOLD_LINE_RX : TANG_500K_LINE_RX;
        const goldCls = isHyatt ? 'tt-hyatt-gold-line' : 'tt-tri-an-gold-line';
        const headCls = isHyatt ? 'tt-hyatt-heading' : 'tt-tri-an-heading';
        if (lines.length <= 1) {
          if (txt && nodeEl.textContent !== txt) nodeEl.textContent = txt;
          if (goldRx.test(txt)) nodeEl.classList.add(goldCls);
          else if ((isTriAn && TRI_AN_SLIDE_RX.test(txt)) || defaultHeading) nodeEl.classList.add(headCls);
          return nodeEl;
        }
        nodeEl.textContent = '';
        if (nodeEl.style) nodeEl.style.whiteSpace = 'pre-line';
        lines.forEach((ln, idx) => {
          if (idx > 0) nodeEl.appendChild(document.createTextNode('\n'));
          if (goldRx.test(ln)) {
            nodeEl.appendChild(el('span', ln, goldCls));
          } else if ((isTriAn && TRI_AN_SLIDE_RX.test(ln)) || (isHyatt && idx === 0 && defaultHeading)) {
            nodeEl.appendChild(el('span', ln, headCls));
          } else {
            nodeEl.appendChild(document.createTextNode(ln));
          }
        });
        return nodeEl;
      };
      const overlay = el('div', undefined, 'tt-slide-overlay');
      const fs = s.fieldStyles && typeof s.fieldStyles === 'object' ? s.fieldStyles : null;
      if (s.badge) {
        const badgeEl = applySlideTypographyHooks(el('span', s.badge, 'tt-slide-badge'), s.badge);
        applyBannerFieldStyle(badgeEl, fs?.badge, { allowBg: true });
        overlay.append(tagSlot(badgeEl, 'hero-badge'));
      }
      if (s.title) {
        const titleEl = applySlideTypographyHooks(el('h2', s.title), s.title, { defaultHeading: true });
        applyBannerFieldStyle(titleEl, fs?.title);
        overlay.append(tagSlot(titleEl, 'hero-title'));
      }
      if (s.subtitle) {
        const subEl = applySlideTypographyHooks(el('p', s.subtitle), s.subtitle);
        applyBannerFieldStyle(subEl, fs?.subtitle);
        overlay.append(tagSlot(subEl, 'hero-desc'));
      }
      if (s.hotelId) {
        const ctaEl = btn((s.ctaText || 'Xem bảng giá') + ' →', () => selectHotel(s.hotelId), 'action p4primary tt-slide-cta');
        applyBannerFieldStyle(ctaEl, fs?.ctaText || fs?.cta);
        overlay.append(tagSlot(ctaEl, 'hero-cta'));
      }
      slide.append(overlay);
      stage.append(slide);
      applyStructuralOverrides(stage, state.siteContent?.design?.layerOverrides || {}, { scope: 'home' });
    };

    drawSlide();
    wrap.append(stage);

    if (slides.length > 1) {
      const dots = el('div', undefined, 'tt-slider-dots');
      const syncDots = () => {
        dots.replaceChildren();
        slides.forEach((_, i) => {
          const d = btn('', () => { sliderUserInteracted = true; state.slideIndex = i; drawSlide(); syncDots(); }, i === state.slideIndex ? 'tt-dot active' : 'tt-dot');
          d.setAttribute('aria-label', 'Slide ' + (i + 1));
          dots.append(d);
        });
      };
      syncDots();
      wrap.append(
        btn('‹', () => { sliderUserInteracted = true; state.slideIndex = (state.slideIndex - 1 + slides.length) % slides.length; drawSlide(); syncDots(); }, 'tt-slide-arrow prev'),
        btn('›', () => { sliderUserInteracted = true; state.slideIndex = (state.slideIndex + 1) % slides.length; drawSlide(); syncDots(); }, 'tt-slide-arrow next'),
        dots
      );
      stopSlider();
      const ms = Number(design.heroAutoplayMs ?? 5000);
      if (ms >= 2000) {
        slideTimer = setInterval(() => {
          if (document.visibilityState !== 'visible' || state.selectedId) return;
          sliderAutoplayTicked = true;
          state.slideIndex = (state.slideIndex + 1) % slides.length;
          drawSlide(); syncDots();
        }, ms);
      }
    }
    return wrap;
  }

  function zoneRenderOpts() {
    return {
      editMode: Boolean(opts.isVisualEditing?.()),
      onSelectHotel: (id) => selectHotel(id),
      onSelectTab: (tab) => { state.tab = normalizeHubTab(tab); state.selectedId = null; draw(); }
    };
  }

  function renderHomeRight(rightPane) {
    preparePaneClear(rightPane);
    rightPane.replaceChildren();
    rightPane.setAttribute('data-tt-scope', 'home');
    const zonesData = state.siteContent.design?.zones || {};
    const zOpts = zoneRenderOpts();

    // Zone 1: home_top + dynamic anchor home:top
    rightPane.append(createZoneContainer('home_top', zonesData, zOpts), makeDynAnchor('home:top'));

    // v6.8.30 (#16.3): Sync CTV Header Tier+Points pill & Mobile 'Liên hệ (23)' compact bar when loyaltySummary is present
    const effLoyalty = state.loyaltySummary || opts.loyaltySummary || null;
    if (effLoyalty && typeof effLoyalty === 'object') {
      const mobileNow = isHubMobileViewport();
      const staffCountNow = opts.staffCount ?? 23;
      const synced = syncCtvHeaderLoyaltyAndMobileBar({
        doc: document,
        loyaltySummary: effLoyalty,
        staffCount: staffCountNow,
        isMobile: mobileNow,
        onOpenRewards: () => opts.onOpenCtvHub?.('rewards'),
        onOpenContacts: () => opts.onOpenContacts?.()
      });
      if (!synced?.desktopPill && !synced?.mobileContactBtn) {
        rightPane.append(renderCtvCompactHeaderBar({
          doc: document,
          loyaltySummary: effLoyalty,
          staffCount: staffCountNow,
          isMobile: mobileNow,
          onOpenRewards: () => opts.onOpenCtvHub?.('rewards'),
          onOpenContacts: () => opts.onOpenContacts?.(),
          onOpenNotifications: () => opts.onOpenNotifications?.()
        }));
      }
    }

    const slider = renderHeroSlider();
    if (slider) rightPane.append(slider);

    // Zone 2: home_after_hero + dynamic anchor home:after-hero
    rightPane.append(createZoneContainer('home_after_hero', zonesData, zOpts), makeDynAnchor('home:after-hero'));

    // Stop Sales banner (StopSalesBannerView) placed directly below Hero Slider
    const deals = (state.siteContent.deals || []).filter(d => d && d.active !== false);
    const stopAlerts = deals.filter(d => d.kind === 'STOP_SALES');

    if (stopAlerts.length) {
      const alertBox = tagSlot(el('section', undefined, 'tt-stop-strip'), 'stop-strip');
      const stopFacadeOpts = {
        onSelectHotel: (id) => selectHotel(id),
        tagSlot,
        el,
        btn
      };
      const renderStopFallback = (expanded = false) => {
        alertBox.replaceChildren();
        alertBox.append(tagSlot(el('h3', 'Cảnh báo Stop Sales / Dừng bán mới nhất'), 'sec-title', 'home-stop-head'));
        const showList = (!expanded && stopAlerts.length >= 3) ? stopAlerts.slice(0, 2) : stopAlerts;
        for (const st of showList) {
          const row = tagSlot(el('div', undefined, 'tt-stop-row'), 'stop-row', st.id || st.hotelId || '');
          row.append(
            tagSlot(el('strong', st.title || 'Thông báo Stop Sales'), 'stop-title'),
            tagSlot(el('span', st.stopDates ? `Ngày: ${st.stopDates}` : (st.summary || ''), 'p4note'), 'stop-desc'),
            st.hotelId ? tagSlot(btn('Xem khách sạn', () => selectHotel(st.hotelId), 'action soft'), 'deal-cta') : el('span', '')
          );
          alertBox.append(row);
        }
        if (!expanded && stopAlerts.length >= 3) {
          const moreBtn = btn(`Xem thêm (+${stopAlerts.length - 2})`, () => renderStopFallback(true), 'action soft tt-stop-more-btn');
          moreBtn.setAttribute('data-tt-stop-more', '1');
          alertBox.append(moreBtn);
        }
      };
      const applyStopModule = (mod) => {
        const fn = mod && (mod.renderStopSalesBannerCompact || mod.renderStopSalesBanner);
        if (typeof fn !== 'function') return false;
        alertBox.replaceChildren();
        fn(alertBox, stopAlerts, stopFacadeOpts);
        tagSlot(alertBox, 'stop-strip');
        return true;
      };
      const syncMod = opts.stopSalesBannerView || (_w1cStopSalesMod && _w1cStopSalesMod !== false ? _w1cStopSalesMod : null);
      if (!applyStopModule(syncMod)) {
        renderStopFallback(false);
        loadStopSalesBannerModule(opts.stopSalesBannerView).then((mod) => {
          if (typeof document !== 'undefined' && alertBox.isConnected && applyStopModule(mod)) {
            hydratePaneOverrides(alertBox, 'home', { notifyZones: false });
          }
        }).catch(() => {});
      }
      rightPane.append(alertBox);
    }

    // v6.8.30 (#17): Deal Hot Banner container STRICTLY BELOW Stop Sales & ABOVE Home Banner Grid / Featured Promotions
    const dealHotBox = tagSlot(el('section', undefined, 'tt-dealhot-host'), 'deal-hot-below-stop-sales');
    dealHotBox.hidden = true;
    const dealPrograms = Array.isArray(state.siteContent?.design?.dealPrograms)
      ? state.siteContent.design.dealPrograms
      : (Array.isArray(state.siteContent?.dealPrograms) ? state.siteContent.dealPrograms : []);
    const dealHotNowMs = typeof opts.getNowMs === 'function'
      ? Number(opts.getNowMs())
      : (Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now());
    const dealHotOpts = {
      nowMs: dealHotNowMs,
      isMobile: isHubMobileViewport(),
      onSelectHotel: (id) => selectHotel(id),
      onBookDeal: (product, program) => {
        const title = normalizeHotelPromoTextNfc(product?.title || product?.hotelName || program?.title || 'Deal Hot');
        const priceNum = Number(product?.priceVnd ?? product?.dealPriceVnd ?? 0);
        return openHubBookingModal({
          entryPoint: 'deal_hot',
          productTitle: title,
          totalVnd: Number.isFinite(priceNum) && priceNum > 0 ? Math.round(priceNum) : null,
          extraBody: `Chương trình: ${program?.title || 'Deal Hot'}\nSản phẩm: ${title}${product?.rateValidTo ? `\nHSD giá: ${product.rateValidTo}` : ''}`
        }, (payload) => opts.onAskSales?.({ entryPoint: 'deal_hot', product, program, ...(payload || {}) }));
      }
    };
    const applyDealHotMod = (mod) => {
      if (!mod || typeof mod.renderDealHotBanner !== 'function') return false;
      mod.renderDealHotBanner(dealHotBox, dealPrograms, dealHotOpts);
      return true;
    };
    const syncDealHotMod = opts.dealHotBannerView || (_w3cDealHotMod && _w3cDealHotMod !== false ? _w3cDealHotMod : null);
    if (!applyDealHotMod(syncDealHotMod) && dealPrograms.some((p) => p && p.enabled === true)) {
      loadDealHotBannerModule(opts.dealHotBannerView).then((mod) => {
        if (typeof document !== 'undefined' && dealHotBox.isConnected && applyDealHotMod(mod)) {
          hydratePaneOverrides(dealHotBox, 'home', { notifyZones: false });
        }
      }).catch(() => {});
    }
    rightPane.append(dealHotBox);

    // v6.2 + v6.6: 6 Fixed Hybrid Home Banners (Cluster 1) with 4-tier Image Auto-Fallback & Inline Draft Editor
    rightPane.append(annotateHomeBannerGridSlots(renderHomeBannerGrid(buildHomeBannerGridProps())));

    // Zone 3: home_after_banners + dynamic anchor home:after-banners
    rightPane.append(createZoneContainer('home_after_banners', zonesData, zOpts), makeDynAnchor('home:after-banners'));

    // Active product push bonuses strip (Incentive Engine)
    const activeBonuses = (state.siteContent.incentives?.pushBonuses || []).filter(b => b && b.active !== false);
    if (activeBonuses.length) {
      const bSec = tagSlot(el('section', undefined, 'tt-bonus-strip'), 'bonus-strip');
      bSec.append(tagSlot(el('h3', `Sản phẩm đang có thưởng thêm cho CTV (${activeBonuses.length})`), 'sec-title', 'home-bonus-head'));
      const bGrid = el('div', undefined, 'tt-bonus-grid');
      for (const b of activeBonuses.slice(0, 6)) {
        const c = tagSlot(el('article', undefined, 'tt-bonus-card'), 'deal-card', b.id || b.hotelId || '');
        c.append(
          tagSlot(el('span', 'Có thưởng thêm', 'tt-bonus-pill'), 'deal-badge'),
          tagSlot(el('strong', b.title || b.hotelName || 'Chương trình đẩy bán'), 'deal-title'),
          tagSlot(el('p', b.reward || b.conditions || '', 'p4note'), 'deal-desc')
        );
        if (b.hotelId) c.append(tagSlot(btn('Xem bảng giá', () => selectHotel(b.hotelId), 'action soft'), 'deal-cta'));
        bGrid.append(c);
      }
      bSec.append(bGrid);
      rightPane.append(bSec);
    }

    rightPane.append(renderDealsClusterSection());

    // M35.07 (v6.11.62): Favorite Hotels block directly above "Muốn Times làm gì cho bạn?"
    const favSec = renderHomeFavoritesSection();
    if (favSec) rightPane.append(favSec);

    // Compact "Muốn Times làm gì cho bạn?" block right on Home (T21-M05)
    if (typeof opts.onOpenSupport === 'function') {
      const supBlk = renderSupportHomeBlock(opts.onOpenSupport, {
        onOpenMyRequests: () => opts.onOpenCtvHub?.('requests')
      });
      if (supBlk) {
        tagSlot(supBlk, 'support-strip', 'home-support');
        tagSlot(supBlk.querySelector?.('h2, h3, strong'), 'support-title');
        tagSlot(supBlk.querySelector?.('button'), 'support-cta');
        rightPane.append(supBlk);
      }
    }

    // Zone 4: home_bottom + dynamic anchor home:bottom
    rightPane.append(createZoneContainer('home_bottom', zonesData, zOpts), makeDynAnchor('home:bottom'));
    hydratePaneOverrides(rightPane, 'home');
  }

  function createFavSvgIcon(pathD, { width = 16, height = 16, filled = false, strokeWidth = '2.2' } = {}) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute('fill', filled ? 'currentColor' : 'none');
    svg.setAttribute('stroke', filled ? 'none' : 'currentColor');
    if (!filled) {
      svg.setAttribute('stroke-width', strokeWidth);
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
    }
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', pathD);
    svg.appendChild(p);
    return svg;
  }

  function resolveFavHotelThumbCandidates(fh) {
    const hm = state.siteContent.design?.hotelMedia?.[fh.id] || {};
    const mediaDoc = state.mediaCache.get(fh.id) || null;
    const detailDoc = state.detailCache.get(fh.id) || null;
    const ordered = resolveOrderedHotelPhotos({
      hm,
      mediaDoc,
      fallbackThumbnail: fh.cardThumbUrl || fh.thumbnail || detailDoc?.thumbnail || '',
      legacyAlbumPhotos: Array.isArray(detailDoc?.albumPhotos)
        ? detailDoc.albumPhotos
        : (Array.isArray(fh.albumPhotos) ? fh.albumPhotos : []),
      manualImgs: Array.isArray(hm.gallery) ? hm.gallery : [],
      hotelName: fh.hotelName || ''
    });
    const orderedUrls = ordered
      .map((item) => String(item?.thumb || item?.url || '').trim())
      .filter(Boolean);
    const fallbackUrls = resolveHotelCardThumbCandidates(fh, hm, mediaDoc);
    const merged = [];
    const seen = new Set();
    for (const raw of [...orderedUrls, ...fallbackUrls]) {
      const norm = normalizeMediaUrl(raw) || raw;
      if (!norm || !isValidCardImageUrl(norm) || seen.has(norm)) continue;
      seen.add(norm);
      merged.push(norm);
    }
    return { candidates: merged, hm };
  }

  function renderHomeFavoritesSection() {
    const readFavHotels = () => {
      const ids = opts.ctvStore?.favoriteIds?.() || [];
      const seenIds = new Set();
      const list = [];
      for (const id of ids) {
        if (!id || seenIds.has(id)) continue;
        const found = state.hotels.find((h) => h && h.id === id);
        if (!found) continue;
        seenIds.add(id);
        list.push(found);
      }
      return list;
    };

    const initialHotels = readFavHotels();
    if (!initialHotels.length) return null;

    const HEART_PATH = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';
    const CHEV_LEFT_PATH = 'M15 18l-6-6 6-6';
    const CHEV_RIGHT_PATH = 'M9 18l6-6-6-6';

    const fSec = tagSlot(el('section', undefined, 'tt-home-fav-strip tt-home-fav-v2'), 'fav-strip');
    fSec.setAttribute('data-tt-home-fav', '1');
    fSec.setAttribute('aria-label', 'Khách sạn yêu thích của bạn');

    const renderFavContent = () => {
      const favHotels = readFavHotels();
      if (!favHotels.length) {
        fSec.remove();
        return;
      }

      const mobileMode = isHubMobileViewport();
      const total = favHotels.length;
      const pageSize = mobileMode ? 2 : 3;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const curPage = Math.min(Math.max(0, Number(state.homeFavPage) || 0), totalPages - 1);
      state.homeFavPage = curPage;

      const startIdx = curPage * pageSize;
      const endIdx = Math.min(total, startIdx + pageSize);
      const pageItems = favHotels.slice(startIdx, endIdx);
      const isSingleDesktop = !mobileMode && total === 1;
      const rangeCore = (startIdx + 1 === endIdx)
        ? `${endIdx} / ${total}`
        : `${startIdx + 1}–${endIdx} / ${total}`;
      const canPrev = curPage > 0;
      const canNext = curPage < totalPages - 1;

      fSec.setAttribute('data-fav-count', String(total));
      fSec.setAttribute('data-fav-device', mobileMode ? 'mobile' : 'desktop');
      fSec.setAttribute('data-fav-layout', isSingleDesktop ? 'single' : 'grid');
      fSec.setAttribute('data-fav-page', String(curPage));
      fSec.setAttribute('data-fav-pages', String(totalPages));
      fSec.replaceChildren();

      const buildNavButtons = () => {
        const prevBtn = el('button', undefined, 'tt-home-fav-nav prev');
        prevBtn.type = 'button';
        prevBtn.setAttribute('data-fav-nav', 'prev');
        prevBtn.setAttribute('aria-label', 'Xem các khách sạn yêu thích trước');
        prevBtn.disabled = !canPrev;
        prevBtn.append(createFavSvgIcon(CHEV_LEFT_PATH, { width: 16, height: 16, filled: false }));
        prevBtn.onclick = () => {
          if (state.homeFavPage > 0) {
            state.homeFavPage -= 1;
            renderFavContent();
          }
        };

        const nextBtn = el('button', undefined, 'tt-home-fav-nav next');
        nextBtn.type = 'button';
        nextBtn.setAttribute('data-fav-nav', 'next');
        nextBtn.setAttribute('aria-label', 'Xem các khách sạn yêu thích tiếp theo');
        nextBtn.disabled = !canNext;
        nextBtn.append(createFavSvgIcon(CHEV_RIGHT_PATH, { width: 16, height: 16, filled: false }));
        nextBtn.onclick = () => {
          if (state.homeFavPage < totalPages - 1) {
            state.homeFavPage += 1;
            renderFavContent();
          }
        };
        return { prevBtn, nextBtn };
      };

      // Row 1: Header (Icon + Title + Count badge | Desktop controls + Action button)
      const head = el('div', undefined, 'tt-home-fav-head');
      const headLeft = el('div', undefined, 'tt-home-fav-head-left');
      const iconBox = el('span', undefined, 'tt-home-fav-icon-box');
      iconBox.setAttribute('aria-hidden', 'true');
      iconBox.append(createFavSvgIcon(HEART_PATH, { width: 18, height: 18, filled: true }));

      const heading = el('h2', undefined, 'tt-home-fav-title');
      heading.append(
        document.createTextNode('Khách sạn yêu thích'),
        el('span', ' của bạn', 'tt-fav-title-suffix')
      );
      tagSlot(heading, 'sec-title', 'home-fav-head');

      const countBadge = el('span', String(total), 'tt-home-fav-count');
      countBadge.setAttribute('data-fav-count-badge', String(total));
      headLeft.append(iconBox, heading, countBadge);

      const headRight = el('div', undefined, 'tt-home-fav-head-right');
      if (!mobileMode && total >= 2) {
        const rangeEl = el('span', rangeCore, 'tt-home-fav-range');
        rangeEl.setAttribute('data-fav-range', '1');
        const { prevBtn, nextBtn } = buildNavButtons();
        const navGrp = el('div', undefined, 'tt-home-fav-nav-group');
        navGrp.append(prevBtn, nextBtn);
        headRight.append(rangeEl, navGrp);
      }
      const openBtn = tagSlot(
        btn(mobileMode ? 'Xem tất cả' : 'Mở Góc CTV', () => opts.onOpenCtvHub?.('favorites'), 'tt-home-fav-open-btn'),
        'fav-open-btn',
        'home-fav-head'
      );
      openBtn.setAttribute('data-fav-open-hub', '1');
      headRight.append(openBtn);
      head.append(headLeft, headRight);
      fSec.append(head);

      // Row 2 (Mobile >= 2 hotels): Range counter + Prev/Next buttons
      if (mobileMode && total >= 2) {
        const subNav = el('div', undefined, 'tt-home-fav-subnav');
        const rangeEl = el('span', `${rangeCore} khách sạn`, 'tt-home-fav-range');
        rangeEl.setAttribute('data-fav-range', '1');
        const { prevBtn, nextBtn } = buildNavButtons();
        const navGrp = el('div', undefined, 'tt-home-fav-nav-group');
        navGrp.append(prevBtn, nextBtn);
        subNav.append(rangeEl, navGrp);
        fSec.append(subNav);
      }

      const activeMembershipMap = getActiveSupplierMembershipMap();
      const todayIso = todayVnIsoHub();

      const buildThumbNode = (fh, clsName) => {
        const wrap = el('div', undefined, clsName);
        const { candidates, hm } = resolveFavHotelThumbCandidates(fh);
        const favMediaDoc = state.mediaCache.get(fh.id) || null;
        const favMeta = mergeHotelPhotoMeta(hm, favMediaDoc);
        const focal = resolvePerPhotoFocal(candidates[0] || '', favMeta, hm, hm?.orderedUrls?.[0] || hm?.thumbnail || '');
        if (candidates.length) {
          let idx = 0;
          const img = el('img', undefined, 'tt-home-fav-img');
          img.src = candidates[0];
          img.alt = fh.hotelName || 'Khách sạn yêu thích';
          img.loading = 'lazy';
          img.style.objectFit = focal.coverFit;
          img.style.objectPosition = focal.coverPosition;
          img.onerror = () => {
            idx += 1;
            if (idx < candidates.length) {
              img.src = candidates[idx];
            } else {
              img.remove();
              wrap.classList.add('is-monogram');
              const starsFb = parseHotelStars(fh);
              wrap.append(el('span', starsFb ? `${starsFb} sao` : 'TT', 'tt-home-fav-monogram'));
            }
          };
          wrap.append(img);
        } else {
          wrap.classList.add('is-monogram');
          const starsFb = parseHotelStars(fh);
          wrap.append(el('span', starsFb ? `${starsFb} sao` : 'TT', 'tt-home-fav-monogram'));
          if (typeof opts.loadMedia === 'function' && !state.mediaCache.has(fh.id) && !favMediaRequested.has(fh.id)) {
            favMediaRequested.add(fh.id);
            Promise.resolve(opts.loadMedia(fh.id)).then((mDoc) => {
              if (mDoc) {
                state.mediaCache.set(fh.id, mDoc);
                if (fSec.isConnected) renderFavContent();
              }
            }).catch(() => {});
          }
        }
        return wrap;
      };

      const buildUnheartBtn = (fh, extraCls) => {
        const heartBtn = el('button', undefined, `tt-home-fav-heart ${extraCls}`);
        heartBtn.type = 'button';
        heartBtn.setAttribute('data-fav-unheart', fh.id);
        heartBtn.setAttribute('aria-label', `Bỏ yêu thích ${fh.hotelName || 'khách sạn'}`);
        heartBtn.setAttribute('aria-pressed', 'true');
        heartBtn.title = 'Bỏ khỏi danh sách yêu thích';
        heartBtn.append(createFavSvgIcon(HEART_PATH, { width: 16, height: 16, filled: true }));
        heartBtn.onclick = (ev) => {
          ev.stopPropagation();
          opts.onToggleFavorite?.(fh);
          if (fSec.isConnected) renderFavContent();
        };
        return heartBtn;
      };

      const resolveFavPriceText = (fh) => {
        const fhEval = computeUnifiedCardPrice(fh, todayIso, { detailCache: state.detailCache });
        if (fhEval.status === 'ACTIVE' && Number.isSafeInteger(fhEval.amount) && fhEval.amount > 0) {
          return `từ ${shortMoney(fhEval.amount)}đ`;
        }
        return 'Liên hệ Sales';
      };

      const openHotelFromFav = (fh) => {
        opts.ctvStore?.markHotelRead?.(fh);
        selectHotel(fh.id);
      };

      const buildProgramBadges = (fh) => {
        const badges = resolveHotelFundBadges(fh, activeMembershipMap);
        if (!badges.length) return null;
        const row = el('div', undefined, 'tt-home-fav-badges');
        for (const fb of badges) {
          const pill = el('span', fb.label, `tt-home-fav-prog-badge is-${fb.key}`);
          pill.setAttribute('data-tt-fund-badge', fb.key);
          row.append(pill);
        }
        return row;
      };

      const viewport = el('div', undefined, 'tt-home-fav-viewport');
      viewport.setAttribute('data-fav-viewport', '1');

      // Touch swipe navigation strictly inside the favorites viewport
      let touchStartX = 0;
      let touchStartY = 0;
      let touchActive = false;
      viewport.addEventListener('touchstart', (ev) => {
        const t = ev.touches?.[0];
        if (!t || totalPages <= 1) return;
        touchStartX = t.clientX;
        touchStartY = t.clientY;
        touchActive = true;
      }, { passive: true });
      viewport.addEventListener('touchend', (ev) => {
        if (!touchActive || totalPages <= 1) return;
        touchActive = false;
        const t = ev.changedTouches?.[0];
        if (!t) return;
        const dx = t.clientX - touchStartX;
        const dy = t.clientY - touchStartY;
        if (Math.abs(dx) < 36 || Math.abs(dx) <= Math.abs(dy)) return;
        if (dx < 0 && state.homeFavPage < totalPages - 1) {
          state.homeFavPage += 1;
          renderFavContent();
        } else if (dx > 0 && state.homeFavPage > 0) {
          state.homeFavPage -= 1;
          renderFavContent();
        }
      }, { passive: true });

      if (isSingleDesktop) {
        // IMG_01: Desktop 1-hotel horizontal card
        const fh = pageItems[0];
        const card = tagSlot(el('article', undefined, 'tt-home-fav-card is-single'), 'fav-chip', fh.id);
        card.setAttribute('data-fav-card', fh.id);
        card.setAttribute('data-fav-card-mode', 'horizontal');

        const thumb = buildThumbNode(fh, 'tt-home-fav-thumb');
        thumb.onclick = () => openHotelFromFav(fh);

        const mid = el('div', undefined, 'tt-home-fav-info');
        const titleEl = tagSlot(el('strong', fh.hotelName || 'Khách sạn', 'tt-home-fav-name'), 'fav-title');
        titleEl.onclick = () => openHotelFromFav(fh);
        const starsNum = parseHotelStars(fh);
        const metaStr = [fh.province || fh.area, starsNum > 0 ? `${starsNum} sao` : null].filter(Boolean).join(' · ');
        const metaEl = el('div', metaStr, 'tt-home-fav-meta');
        mid.append(titleEl, metaEl);
        const badgeRow = buildProgramBadges(fh);
        if (badgeRow) mid.append(badgeRow);

        const side = el('div', undefined, 'tt-home-fav-side');
        const heartBtn = buildUnheartBtn(fh, 'is-inline');
        const priceEl = guardPrice(el('div', resolveFavPriceText(fh), 'tt-home-fav-price'));
        priceEl.setAttribute('data-fav-price', '1');
        const ctaBtn = btn('Xem bảng giá', () => openHotelFromFav(fh), 'tt-home-fav-cta');
        ctaBtn.setAttribute('data-fav-cta', fh.id);
        side.append(heartBtn, priceEl, ctaBtn);

        card.append(thumb, mid, side);
        viewport.append(card);
      } else {
        // IMG_02 (Desktop >=2: max 3 cols, 2 cols when total===2) & IMG_03 (Mobile: 1 full-width or 2 cols)
        const gridCols = mobileMode ? (total === 1 ? 1 : 2) : (total === 2 ? 2 : 3);
        const grid = el('div', undefined, 'tt-home-fav-grid');
        grid.setAttribute('data-fav-cols', String(gridCols));

        for (const fh of pageItems) {
          const cardCls = `tt-home-fav-card is-grid${mobileMode ? ' is-mobile' : ''}${mobileMode && total === 1 ? ' is-mobile-single' : ''}`;
          const card = tagSlot(el('article', undefined, cardCls), 'fav-chip', fh.id);
          card.setAttribute('data-fav-card', fh.id);
          card.setAttribute('data-fav-card-mode', mobileMode ? (total === 1 ? 'mobile-single' : 'mobile-grid') : 'desktop-grid');

          const mediaWrap = el('div', undefined, 'tt-home-fav-media');
          const thumb = buildThumbNode(fh, 'tt-home-fav-thumb');
          thumb.onclick = () => openHotelFromFav(fh);
          const heartBtn = buildUnheartBtn(fh, 'is-overlay');
          mediaWrap.append(thumb, heartBtn);

          const body = el('div', undefined, 'tt-home-fav-body');
          const titleEl = tagSlot(el('strong', fh.hotelName || 'Khách sạn', 'tt-home-fav-name'), 'fav-title');
          titleEl.onclick = () => openHotelFromFav(fh);
          const starsNum = parseHotelStars(fh);
          const metaStr = [fh.province || fh.area, starsNum > 0 ? `${starsNum} sao` : null].filter(Boolean).join(' · ');
          const metaEl = el('div', metaStr, 'tt-home-fav-meta');
          body.append(titleEl, metaEl);
          const badgeRow = buildProgramBadges(fh);
          if (badgeRow) body.append(badgeRow);

          const foot = el('div', undefined, 'tt-home-fav-foot');
          const priceEl = guardPrice(el('div', resolveFavPriceText(fh), 'tt-home-fav-price'));
          priceEl.setAttribute('data-fav-price', '1');
          foot.append(priceEl);

          if (mobileMode) {
            const ctaLink = el('button', undefined, 'tt-home-fav-link-cta');
            ctaLink.type = 'button';
            ctaLink.setAttribute('data-fav-cta', fh.id);
            ctaLink.append(
              document.createTextNode('Xem bảng giá'),
              createFavSvgIcon(CHEV_RIGHT_PATH, { width: 14, height: 14, filled: false, strokeWidth: '2.4' })
            );
            ctaLink.onclick = () => openHotelFromFav(fh);
            foot.append(ctaLink);
          } else {
            const ctaBtn = btn('Xem giá', () => openHotelFromFav(fh), 'tt-home-fav-cta');
            ctaBtn.setAttribute('data-fav-cta', fh.id);
            foot.append(ctaBtn);
          }

          body.append(foot);
          card.append(mediaWrap, body);
          grid.append(card);
        }
        viewport.append(grid);
      }

      fSec.append(viewport);
    };

    renderFavContent();

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        const mq = window.matchMedia('(max-width: 768px)');
        const onViewportChange = () => {
          if (fSec.isConnected) renderFavContent();
        };
        if (typeof mq.addEventListener === 'function') {
          mq.addEventListener('change', onViewportChange);
          detachImg.push(() => mq.removeEventListener('change', onViewportChange));
        } else if (typeof mq.addListener === 'function') {
          mq.addListener(onViewportChange);
          detachImg.push(() => mq.removeListener(onViewportChange));
        }
      } catch (_) {}
    }

    return fSec;
  }

  function renderDealsClusterSection() {
    ensureHomeBannerEditStyles(document);
    const allowEdit = canEditHomeCluster2();
    const sec = tagSlot(el('section', undefined, 'tt-hot-section'), 'deals-section');
    sec.setAttribute('data-tt-deals-cluster', '2');

    const dealsState = {
      isEditing: false,
      saving: false,
      statusMsg: '',
      draftHotDeals: [],
      editingDealId: null,
      pendingFormValues: null,
      confirmDeleteDealId: null
    };

    let activeSortable = null;
    let activePicker = null;

    const cleanupInteractive = () => {
      if (activeSortable) {
        try { activeSortable.destroy?.(); } catch (_) {}
        activeSortable = null;
      }
      if (activePicker) {
        try { activePicker.destroy?.(); } catch (_) {}
        activePicker = null;
      }
    };
    detachImg.push(cleanupInteractive);

    const readCommittedHotDeals = () => (state.siteContent.deals || [])
      .filter((d) => d && d.active !== false && d.kind !== 'STOP_SALES');

    const flushOpenDealForm = () => {
      if (!dealsState.editingDealId || !dealsState.pendingFormValues) return;
      const targetId = dealsState.editingDealId;
      const vals = dealsState.pendingFormValues;
      dealsState.draftHotDeals = dealsState.draftHotDeals.map((item) => {
        if (item.id !== targetId) return item;
        return {
          ...item,
          title: String(vals.title || '').trim() || 'Ưu đãi nổi bật',
          badge: String(vals.badge || '').trim() || 'GIÁ HOT',
          summary: String(vals.summary || '').trim(),
          validUntil: String(vals.validUntil || '').trim(),
          imageUrl: String(vals.imageUrl || '').trim(),
          hotelId: String(vals.hotelId || '').trim()
        };
      });
    };

    const enterDealsEdit = () => {
      dealsState.isEditing = true;
      dealsState.saving = false;
      dealsState.statusMsg = '';
      dealsState.draftHotDeals = structuredClone(
        readCommittedHotDeals().map((d, idx) => ({
          ...d,
          id: String(d.id || `deal_${Date.now()}_${idx}`)
        }))
      );
      dealsState.editingDealId = null;
      dealsState.pendingFormValues = null;
      dealsState.confirmDeleteDealId = null;
      drawDealsContent();
    };

    const cancelDealsEdit = () => {
      cleanupInteractive();
      dealsState.isEditing = false;
      dealsState.saving = false;
      dealsState.statusMsg = '';
      dealsState.draftHotDeals = [];
      dealsState.editingDealId = null;
      dealsState.pendingFormValues = null;
      dealsState.confirmDeleteDealId = null;
      drawDealsContent();
    };

    const saveDealsEdit = async () => {
      if (dealsState.saving) return;
      flushOpenDealForm();
      dealsState.saving = true;
      dealsState.statusMsg = 'Đang lưu ưu đãi...';
      drawDealsContent();

      const mergedAllDeals = mergeEditedHotDeals(state.siteContent.deals || [], dealsState.draftHotDeals);
      try {
        if (typeof opts?.onSaveDeals === 'function') {
          await opts.onSaveDeals(mergedAllDeals);
        } else {
          const tok = await getEffectiveToken();
          await getHubCatalog().saveDeals(mergedAllDeals, tok);
        }
        state.siteContent = {
          ...state.siteContent,
          deals: mergedAllDeals
        };
        opts?.onSiteContentUpdated?.(state.siteContent);
        cleanupInteractive();
        dealsState.isEditing = false;
        dealsState.saving = false;
        dealsState.statusMsg = '';
        dealsState.editingDealId = null;
        dealsState.pendingFormValues = null;
        dealsState.confirmDeleteDealId = null;
        drawDealsContent();
      } catch (err) {
        dealsState.saving = false;
        dealsState.statusMsg = 'Chưa lưu được: ' + (err?.message || 'Vui lòng thử lại');
        drawDealsContent();
      }
    };

    const moveDealInDraft = (dealId, delta) => {
      flushOpenDealForm();
      const list = [...dealsState.draftHotDeals];
      const curIdx = list.findIndex((x) => x.id === dealId);
      if (curIdx < 0) return;
      const nextIdx = curIdx + delta;
      if (nextIdx < 0 || nextIdx >= list.length) return;
      const [moved] = list.splice(curIdx, 1);
      list.splice(nextIdx, 0, moved);
      dealsState.draftHotDeals = list;
      drawDealsContent();
    };

    const executeDeleteDeal = (dealId) => {
      dealsState.draftHotDeals = dealsState.draftHotDeals.filter((x) => x.id !== dealId);
      if (dealsState.editingDealId === dealId) {
        dealsState.editingDealId = null;
        dealsState.pendingFormValues = null;
      }
      dealsState.confirmDeleteDealId = null;
      drawDealsContent();
    };

    const requestDeleteDeal = (dealItem) => {
      const confirmMsg = `Xác nhận xóa thẻ ưu đãi "${dealItem.title || 'Ưu đãi nổi bật'}" khỏi cụm khuyến mãi?`;
      if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
        if (!window.confirm(confirmMsg)) return;
        executeDeleteDeal(dealItem.id);
        return;
      }
      dealsState.confirmDeleteDealId = dealItem.id;
      drawDealsContent();
    };

    const addNewDealDraft = () => {
      flushOpenDealForm();
      const newId = `deal_${Date.now()}_${dealsState.draftHotDeals.length + 1}`;
      const blankDeal = {
        id: newId,
        kind: 'HOT_DEAL',
        active: true,
        title: 'Ưu đãi mới',
        badge: 'GIÁ HOT',
        summary: '',
        validUntil: '',
        imageUrl: '',
        hotelId: ''
      };
      dealsState.draftHotDeals = [...dealsState.draftHotDeals, blankDeal];
      dealsState.editingDealId = newId;
      dealsState.confirmDeleteDealId = null;
      dealsState.pendingFormValues = {
        title: blankDeal.title,
        badge: blankDeal.badge,
        summary: '',
        validUntil: '',
        imageUrl: '',
        hotelId: ''
      };
      drawDealsContent();
    };

    const drawDealsContent = () => {
      cleanupInteractive();
      sec.replaceChildren();
      sec.classList.toggle('is-banner-cluster-editing', dealsState.isEditing);

      const head = el('div', undefined, 'tt-deals-sec-head');
      head.append(tagSlot(el('h2', 'Khuyến mãi nổi bật & Ưu đãi đang bán'), 'sec-title', 'home-deals-head'));
      if (allowEdit && !dealsState.isEditing) {
        const editBtn = el('button', 'Chỉnh sửa', 'action soft tt-banner-edit-toggle');
        editBtn.type = 'button';
        editBtn.setAttribute('data-banner-ctrl', '1');
        editBtn.setAttribute('data-banner-action', 'enter-edit');
        editBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          enterDealsEdit();
        };
        head.append(editBtn);
      }
      sec.append(head);

      if (allowEdit && dealsState.isEditing) {
        const draftBar = el('div', undefined, 'tt-banner-draft-bar');
        draftBar.setAttribute('data-banner-ctrl', '1');
        const hint = el('span', 'Chế độ chỉnh sửa cụm ưu đãi đang bán: Kéo thả đổi vị trí, Sửa hoặc Xóa thẻ (giữ nguyên Stop Sales khi bấm Lưu).');
        const acts = el('div', undefined, 'tt-banner-draft-acts');

        if (dealsState.statusMsg) {
          acts.append(el('span', dealsState.statusMsg, 'tt-banner-draft-status'));
        }

        const addBtn = el('button', '+ Thêm ưu đãi', 'action soft');
        addBtn.type = 'button';
        addBtn.disabled = dealsState.saving;
        addBtn.setAttribute('data-banner-ctrl', '1');
        addBtn.setAttribute('data-banner-action', 'add-deal');
        addBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          addNewDealDraft();
        };

        const saveBtn = el('button', dealsState.saving ? 'Đang lưu...' : 'Lưu', 'action p4primary');
        saveBtn.type = 'button';
        saveBtn.disabled = dealsState.saving;
        saveBtn.setAttribute('data-banner-ctrl', '1');
        saveBtn.setAttribute('data-banner-action', 'save-draft');
        saveBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          saveDealsEdit();
        };

        const cancelBtn = el('button', 'Hủy', 'action soft');
        cancelBtn.type = 'button';
        cancelBtn.disabled = dealsState.saving;
        cancelBtn.setAttribute('data-banner-ctrl', '1');
        cancelBtn.setAttribute('data-banner-action', 'cancel-draft');
        cancelBtn.onclick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          cancelDealsEdit();
        };

        acts.append(addBtn, saveBtn, cancelBtn);
        draftBar.append(hint, acts);
        sec.append(draftBar);
      }

      const activeList = dealsState.isEditing ? dealsState.draftHotDeals : readCommittedHotDeals();
      const grid = el('div', undefined, 'tt-deals-grid');

      activeList.forEach((d, idx) => {
        const draftId = String(d.id || d.hotelId || `deal_idx_${idx}`);
        const isFormOpen = dealsState.isEditing && dealsState.editingDealId === draftId;
        const cardCls = 'tt-deal-card'
          + (dealsState.isEditing ? ' is-banner-editing' : '')
          + (isFormOpen ? ' is-form-open' : '');
        const card = tagSlot(el('article', undefined, cardCls), 'deal-card', d.id || d.hotelId || '');
        card.setAttribute('data-deal-draft-id', draftId);

        if (dealsState.isEditing) {
          const ctrls = el('div', undefined, 'tt-banner-card-ctrls');
          ctrls.setAttribute('data-banner-ctrl', '1');
          ctrls.onclick = (ev) => ev.stopPropagation();

          const leftCtrls = el('div', undefined, 'tt-banner-card-ctrls-left');
          const dragBtn = el('button', '::', 'tt-drag-handle');
          dragBtn.type = 'button';
          dragBtn.setAttribute('data-banner-ctrl', '1');
          dragBtn.setAttribute('aria-label', 'Kéo thả đổi vị trí ưu đãi');
          dragBtn.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); };

          const prevBtn = el('button', 'Trước', 'tt-banner-ctrl-btn');
          prevBtn.type = 'button';
          prevBtn.disabled = idx === 0;
          prevBtn.setAttribute('data-banner-ctrl', '1');
          prevBtn.setAttribute('data-banner-action', 'move-prev');
          prevBtn.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); moveDealInDraft(draftId, -1); };

          const nextBtn = el('button', 'Sau', 'tt-banner-ctrl-btn');
          nextBtn.type = 'button';
          nextBtn.disabled = idx === activeList.length - 1;
          nextBtn.setAttribute('data-banner-ctrl', '1');
          nextBtn.setAttribute('data-banner-action', 'move-next');
          nextBtn.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); moveDealInDraft(draftId, 1); };

          leftCtrls.append(dragBtn, prevBtn, nextBtn);

          const rightCtrls = el('div', undefined, 'tt-banner-card-ctrls-right');
          const editCardBtn = el('button', 'Sửa', 'tt-banner-ctrl-btn is-edit');
          editCardBtn.type = 'button';
          editCardBtn.setAttribute('data-banner-ctrl', '1');
          editCardBtn.setAttribute('data-banner-action', 'edit-card');
          editCardBtn.onclick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            flushOpenDealForm();
            if (dealsState.editingDealId === draftId) {
              dealsState.editingDealId = null;
              dealsState.pendingFormValues = null;
            } else {
              dealsState.editingDealId = draftId;
              dealsState.confirmDeleteDealId = null;
              dealsState.pendingFormValues = {
                title: d.title || '',
                badge: d.badge || 'GIÁ HOT',
                summary: d.summary || '',
                validUntil: d.validUntil || '',
                imageUrl: d.imageUrl || '',
                hotelId: d.hotelId || ''
              };
            }
            drawDealsContent();
          };

          const delCardBtn = el('button', 'Xóa', 'tt-banner-ctrl-btn is-delete');
          delCardBtn.type = 'button';
          delCardBtn.setAttribute('data-banner-ctrl', '1');
          delCardBtn.setAttribute('data-banner-action', 'delete-card');
          delCardBtn.onclick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            requestDeleteDeal({ ...d, id: draftId });
          };

          rightCtrls.append(editCardBtn, delCardBtn);
          ctrls.append(leftCtrls, rightCtrls);
          card.append(ctrls);
        }

        const media = el('div', undefined, 'tt-deal-cover');
        const linkedHotel = d.hotelId ? state.hotels.find(x => x.id === d.hotelId) : null;
        const resolvedImg = resolveBannerImage4Tier({
          explicitUrl: d.imageUrl,
          hotel: linkedHotel,
          hotels: state.hotels,
          hotelMedia: state.siteContent.design?.hotelMedia || {},
          provinceHint: linkedHotel?.province || d.title || '',
          slotKind: 'hot_deal'
        });
        const im = tagSlot(el('img'), 'deal-thumb');
        im.src = resolvedImg.url;
        im.alt = d.title || 'Ưu đãi';
        im.loading = 'lazy';
        im.onerror = () => {
          if (im.dataset.fbApplied) return;
          im.dataset.fbApplied = '1';
          im.src = resolvedImg.fallbackUrl || FALLBACK_BANNER_IMAGES.luxury;
        };
        media.append(im);
        media.append(tagSlot(el('span', d.badge || 'GIÁ HOT', 'tt-deal-badge'), 'deal-badge'));
        const copy = el('div', undefined, 'tt-deal-body');
        copy.append(tagSlot(el('h3', d.title || 'Ưu đãi nổi bật'), 'deal-title'));
        if (d.validUntil) copy.append(tagSlot(el('p', 'Hiệu lực: ' + d.validUntil, 'tt-deal-date'), 'deal-date'));
        if (d.summary) copy.append(tagSlot(el('p', d.summary, 'tt-deal-desc'), 'deal-desc'));
        if (d.hotelId) {
          copy.append(tagSlot(btn('Xem bảng giá →', (ev) => {
            if (dealsState.isEditing || ev?.target?.closest?.('[data-banner-ctrl]')) return;
            selectHotel(d.hotelId);
          }, 'tt-deal-link'), 'deal-cta'));
        }
        card.append(media, copy);

        if (dealsState.isEditing && dealsState.confirmDeleteDealId === draftId) {
          const confirmBox = el('div', undefined, 'tt-banner-inline-confirm');
          confirmBox.setAttribute('data-banner-ctrl', '1');
          confirmBox.setAttribute('data-banner-confirm', draftId);
          confirmBox.onclick = (ev) => ev.stopPropagation();
          confirmBox.append(el('span', `Xác nhận xóa thẻ ưu đãi "${d.title || 'Ưu đãi nổi bật'}"?`));
          const cActs = el('div', undefined, 'tt-banner-inline-confirm-acts');
          const yesBtn = el('button', 'Xác nhận xóa', 'action p4primary');
          yesBtn.type = 'button';
          yesBtn.setAttribute('data-banner-ctrl', '1');
          yesBtn.setAttribute('data-banner-action', 'confirm-delete');
          yesBtn.onclick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            executeDeleteDeal(draftId);
          };
          const noBtn = el('button', 'Giữ lại', 'action soft');
          noBtn.type = 'button';
          noBtn.setAttribute('data-banner-ctrl', '1');
          noBtn.setAttribute('data-banner-action', 'cancel-delete');
          noBtn.onclick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            dealsState.confirmDeleteDealId = null;
            drawDealsContent();
          };
          cActs.append(yesBtn, noBtn);
          confirmBox.append(cActs);
          card.append(confirmBox);
        }

        if (isFormOpen && dealsState.pendingFormValues) {
          const formBox = el('div', undefined, 'tt-banner-inline-editor');
          formBox.setAttribute('data-banner-ctrl', '1');
          formBox.setAttribute('data-editing-deal', draftId);
          formBox.onclick = (ev) => ev.stopPropagation();

          const mkField = (labelTxt, fieldKey, placeholder = '') => {
            const wrap = el('label', undefined, 'tt-banner-field');
            wrap.append(el('span', labelTxt));
            const inp = document.createElement('input');
            inp.type = 'text';
            inp.name = fieldKey;
            inp.setAttribute('data-banner-ctrl', '1');
            inp.setAttribute('data-banner-field', fieldKey);
            inp.placeholder = placeholder;
            inp.value = String(dealsState.pendingFormValues[fieldKey] || '');
            inp.addEventListener('input', () => {
              if (dealsState.pendingFormValues) {
                dealsState.pendingFormValues[fieldKey] = inp.value;
              }
            });
            wrap.append(inp);
            return { wrap, inp };
          };

          const fTitle = mkField('Tiêu đề ưu đãi', 'title', 'Nhập tiêu đề ưu đãi...');
          const fBadge = mkField('Nhãn góc trên', 'badge', 'GIÁ HOT');
          const fSummary = mkField('Mô tả ngắn', 'summary', 'Tóm tắt điều kiện hoặc giá ưu đãi...');
          const fValid = mkField('Thời hạn hiệu lực (tùy chọn)', 'validUntil', 'Ví dụ: 31/12/2026');
          const fImg = mkField('URL ảnh (tùy chọn)', 'imageUrl', 'https://... (để trống tự lấy ảnh khách sạn)');

          const pickerField = el('div', undefined, 'tt-banner-field');
          pickerField.append(el('span', 'Khách sạn gắn kết'));
          const pickerHost = el('div', undefined, 'tt-banner-picker-host');
          pickerHost.setAttribute('data-banner-ctrl', '1');
          pickerField.append(pickerHost);

          activePicker = mountHotelSearchPicker(pickerHost, {
            hotels: state.hotels,
            value: dealsState.pendingFormValues.hotelId || '',
            emptyLabel: 'Không gắn khách sạn',
            onChange: (nextHotelId, hotelObj) => {
              if (!dealsState.pendingFormValues) return;
              dealsState.pendingFormValues.hotelId = nextHotelId || '';
              if (hotelObj && (!dealsState.pendingFormValues.title || dealsState.pendingFormValues.title === 'Ưu đãi mới')) {
                dealsState.pendingFormValues.title = hotelObj.hotelName || '';
                fTitle.inp.value = dealsState.pendingFormValues.title;
              }
            }
          });

          const fActs = el('div', undefined, 'tt-banner-editor-acts');
          const applyBtn = el('button', 'Áp dụng vào nháp', 'action p4primary');
          applyBtn.type = 'button';
          applyBtn.setAttribute('data-banner-ctrl', '1');
          applyBtn.setAttribute('data-banner-action', 'apply-card-edit');
          applyBtn.onclick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            flushOpenDealForm();
            dealsState.editingDealId = null;
            dealsState.pendingFormValues = null;
            drawDealsContent();
          };

          const closeFormBtn = el('button', 'Đóng', 'action soft');
          closeFormBtn.type = 'button';
          closeFormBtn.setAttribute('data-banner-ctrl', '1');
          closeFormBtn.setAttribute('data-banner-action', 'cancel-card-edit');
          closeFormBtn.onclick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            dealsState.editingDealId = null;
            dealsState.pendingFormValues = null;
            drawDealsContent();
          };

          fActs.append(applyBtn, closeFormBtn);
          formBox.append(fTitle.wrap, fBadge.wrap, fSummary.wrap, fValid.wrap, fImg.wrap, pickerField, fActs);
          card.append(formBox);
        }

        grid.append(card);
      });

      if (!activeList.length) {
        grid.append(el('p', dealsState.isEditing ? 'Chưa có thẻ ưu đãi đang bán. Bấm "+ Thêm ưu đãi" để tạo mới.' : 'Chọn khách sạn ở danh sách bên trái để xem bảng giá.', 'p4note'));
      }
      sec.append(grid);

      if (dealsState.isEditing) {
        loadSortable().then((SortableMod) => {
          if (!dealsState.isEditing || (!grid.isConnected && !sec.contains(grid))) return;
          const SortableCls = SortableMod?.create ? SortableMod : (SortableMod?.Sortable || SortableMod?.default);
          if (!SortableCls || typeof SortableCls.create !== 'function') return;
          activeSortable = SortableCls.create(grid, {
            handle: '.tt-drag-handle',
            animation: 150,
            delay: 80,
            delayOnTouchOnly: true,
            fallbackOnBody: false,
            ghostClass: 'tt-sortable-ghost',
            chosenClass: 'tt-sortable-chosen',
            onEnd: (evt) => {
              if (!dealsState.isEditing) return;
              flushOpenDealForm();
              const domIds = [...grid.querySelectorAll('[data-deal-draft-id]')]
                .map((node) => node.getAttribute('data-deal-draft-id'))
                .filter(Boolean);
              const curList = [...dealsState.draftHotDeals];
              const domChanged = domIds.length === curList.length && domIds.some((id, i) => id !== curList[i].id);
              if (domChanged) {
                const byId = new Map(curList.map((item) => [item.id, item]));
                dealsState.draftHotDeals = domIds.map((id) => byId.get(id)).filter(Boolean);
                drawDealsContent();
                return;
              }
              if (Number.isInteger(evt?.oldIndex) && Number.isInteger(evt?.newIndex) && evt.oldIndex !== evt.newIndex) {
                if (evt.oldIndex >= 0 && evt.oldIndex < curList.length && evt.newIndex >= 0 && evt.newIndex < curList.length) {
                  const [moved] = curList.splice(evt.oldIndex, 1);
                  curList.splice(evt.newIndex, 0, moved);
                  dealsState.draftHotDeals = curList;
                  drawDealsContent();
                }
              }
            }
          });
        }).catch(() => {});
      }
    };

    drawDealsContent();
    return sec;
  }

  const ticketViewState = {
    selectedId: null,
    markup: 0,
    query: '',
    chipGroup: '',
    globalUseDate: '',
    cart: new Map(),
    parkUseDate: new Map(),
    mirrorRowsCache: new Map(),
    expandedDetails: new Set(),
    expandedQuickNotes: new Set(),
    showPreview: false,
    inquiryInFlight: false
  };

  async function openGenericPdfExport({ kind = 'ticket', title = '', subtitle = '', destination = '', validPeriod = '', rows = [], notes = [], statusEl = null } = {}) {
    if (statusEl) statusEl.textContent = 'Đang chuẩn bị xem trước PDF…';
    try {
      const pdfMod = await import('./QuotePdfBuilder.js');
      const catalog = getHubCatalog();
      const user = getEffectiveUser();
      const uid = String(user?.uid || '').trim();
      const tok = await getEffectiveToken().catch(() => null);
      const initialBranding = typeof catalog?.getCtvBrandingProfile === 'function'
        ? await catalog.getCtvBrandingProfile(uid, tok).catch(() => null)
        : null;
      const saveBranding = async (nextBranding) => {
        if (typeof catalog?.saveCtvBrandingProfile === 'function') {
          await catalog.saveCtvBrandingProfile(uid, nextBranding, tok).catch(() => {});
        }
      };
      const exportService = async (branding) => {
        if (typeof pdfMod?.exportGenericServiceQuotePdf === 'function') {
          return pdfMod.exportGenericServiceQuotePdf({
            kind,
            title,
            subtitle,
            destination,
            validPeriod,
            rows,
            notes,
            branding,
            createdAt: new Date(),
            onStatus: (m) => { if (statusEl) statusEl.textContent = m; }
          });
        }
        throw Error('PDF_BUILDER_UNAVAILABLE');
      };
      if (typeof pdfMod?.openPdfBrandPreviewModal === 'function') {
        pdfMod.openPdfBrandPreviewModal({
          title: `Xuất PDF · ${title}`,
          initialBranding,
          onSaveBranding: saveBranding,
          exportFn: exportService,
          doc: document
        });
        if (statusEl) statusEl.textContent = '';
      } else {
        await exportService(initialBranding);
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = 'Chưa xuất được PDF: ' + (err?.message || 'Vui lòng thử lại.');
    }
  }

  function renderTicketsPane(rightPane) {
    const activePersona = (() => {
      if (typeof opts.getPilotPersona === 'function') {
        const fromOpt = String(opts.getPilotPersona() || '').trim().toLowerCase();
        if (fromOpt) return fromOpt;
      }
      if (typeof opts.pilotPersona === 'string' && opts.pilotPersona.trim()) {
        return opts.pilotPersona.trim().toLowerCase();
      }
      try {
        return String(globalThis?.sessionStorage?.getItem?.('tt_ops_pilot_persona') || '').trim().toLowerCase();
      } catch (_) {
        return '';
      }
    })();
    const effectiveUser = getEffectiveUser();
    const effectiveRole = String(
      effectiveUser?.staffRole
      || effectiveUser?.role
      || (effectiveUser?.isSuperAdmin ? 'superadmin' : (effectiveUser?.isAdmin ? 'admin' : ''))
      || ''
    ).trim().toLowerCase();
    const hubDirectory = state.siteContent?.directory
      || state.siteContent?.companyDirectory
      || opts.directory
      || opts.companyDirectory
      || null;
    const directoryContacts = Array.isArray(opts.directoryContacts)
      ? opts.directoryContacts
      : (Array.isArray(hubDirectory?.staff) ? hubDirectory.staff : null);
    const ticketsOpts = {
      ...opts,
      pilotPersona: activePersona,
      role: effectiveRole,
      user: effectiveUser,
      directory: hubDirectory,
      directoryContacts
    };
    return renderTicketsViewV25(rightPane, {
      doc: document,
      state,
      ticketState: ticketViewState,
      opts: ticketsOpts,
      pilotPersona: activePersona,
      role: effectiveRole,
      user: effectiveUser,
      directory: hubDirectory,
      directoryContacts,
      domContracts: {
        pricePairClass: 'tt-ticket-price-pair',
        pricePairAttr: 'data-ticket-price-pair',
        parkThumbClass: 'tt-tkv2-park-thumb'
      },
      preparePaneClear,
      hydratePaneOverrides,
      ensureHubV694Styles,
      getNormalizedTickets,
      getEffectiveUser,
      isHubMobileViewport,
      openHubBookingModal,
      openGenericPdfExport,
      renderMirrorTextBlock: (targetDoc, lines, boxOpts) => renderMirrorTextBlock(targetDoc || document, lines, boxOpts),
      tagSlot,
      makeDynAnchor,
      guardPrice,
      detachImg,
      emitStateChange
    });
  }

  function renderFlightsPane(rightPane) {
    preparePaneClear(rightPane);
    rightPane.replaceChildren();
    const sec = el('section', undefined, 'tt-hot-section tt-flight-card-wrap');
    sec.setAttribute('data-tt-scope', 'flights');
    sec.append(
      tagSlot(el('h2', 'Vé máy bay · combovere.net'), 'sec-title')
    );
    const acts = tagSlot(el('div', undefined, 'p4controls'), 'callout-bar');
    const openWeb = tagSlot(el('a', 'Mở hệ thống combovere.net', 'action p4primary'), 'flight-web-cta');
    openWeb.href = 'https://combovere.net'; openWeb.target = '_blank'; openWeb.rel = 'noopener';
    const flightReqBtn = tagSlot(btn('Gửi yêu cầu Vé máy bay nội bộ', () => openHubBookingModal({
      entryPoint: 'flight',
      productTitle: 'Yêu cầu báo giá / đặt Vé máy bay nội bộ',
      extraBody: 'Đầu mối Ticketing nội bộ: Ms. Hoa (0356.529.628) · Hệ thống combovere.net'
    }, () => opts.onAskSales?.({
      entryPoint: 'flight',
      id: 'flight-internal',
      hotelName: '[Vé máy bay] Yêu cầu báo giá / xuất vé nội bộ',
      province: ''
    })), 'action p4primary tt-flight-booking-cta'), 'flight-book-cta');
    flightReqBtn.setAttribute('data-tt-flight-booking-cta', '1');
    flightReqBtn.setAttribute('data-tt-booking-entry', 'flight');
    const zaloHoa = tagSlot(el('a', 'Chat Zalo Ms. Hoa (Ticketing)', 'action soft'), 'callout-zalo');
    zaloHoa.href = 'https://zalo.me/0356529628'; zaloHoa.target = '_blank'; zaloHoa.rel = 'noopener';
    const callHoa = tagSlot(el('a', 'Gọi Ms. Hoa · 0356.529.628', 'action soft'), 'callout-phone');
    callHoa.href = 'tel:0356529628';
    acts.append(openWeb, flightReqBtn, zaloHoa, callHoa);
    sec.append(acts, makeDynAnchor('flights:top'));
    rightPane.append(sec);
    hydratePaneOverrides(rightPane, 'flights');
  }

  function openVoucherCatalogModal() {
    const prevDlg = document.getElementById('tt-voucher-catalog-dialog');
    if (prevDlg) prevDlg.remove();

    const initialCfg = getVoucherCatalogConfig();
    const draftIncluded = new Set(initialCfg.includedIds);
    const draftExcluded = new Set(initialCfg.excludedIds);
    let searchQuery = '';
    let filterMode = 'all'; // all | active | included | excluded

    const dlg = el('dialog', undefined, 'compare-dialog tt-vc-mgr-dialog');
    dlg.id = 'tt-voucher-catalog-dialog';
    const hd = el('header', undefined, 'dialog-head');
    hd.append(el('h2', `Chỉnh danh mục khách sạn ${VOUCHER_COMMIT_SECTION_TITLE}`));
    const topCloseBtn = btn('Đóng', () => dlg.close(), 'action soft');
    hd.append(topCloseBtn);
    dlg.append(hd);

    const body = el('div', undefined, 'compare-body tt-vc-mgr-body');
    const note = el(
      'p',
      'Thêm khách sạn vào danh mục hiển thị hoặc ẩn tạm thời khách sạn đã có. Quy tắc trung thực: khách sạn thêm thủ công chưa có nhãn Commit/Voucher sẽ không tự gắn nhãn giả; khách sạn tạm dừng hoặc hết hạn luôn tự động ẩn với CTV.',
      'p4note'
    );

    const controls = el('div', undefined, 'tt-vc-mgr-controls');
    const searchIn = el('input', undefined, 'tt-vc-mgr-search');
    searchIn.type = 'search';
    searchIn.placeholder = 'Tìm khách sạn theo tên hoặc tỉnh/thành (có dấu hoặc không dấu)...';
    searchIn.setAttribute('aria-label', `Tìm khách sạn để chỉnh danh mục ${VOUCHER_COMMIT_SECTION_TITLE}`);

    const filterBar = el('div', undefined, 'tt-vc-mgr-filters');
    const filterModes = [
      ['all', 'Tất cả'],
      ['active', 'Đang hiện trong danh mục'],
      ['included', 'Thêm thủ công'],
      ['excluded', 'Đang ẩn']
    ];
    const filterBtns = [];
    for (const [mKey, mLbl] of filterModes) {
      const fb = btn(mLbl, () => {
        filterMode = mKey;
        filterBtns.forEach((x) => x.classList.toggle('p4primary', x.dataset.mode === filterMode));
        filterBtns.forEach((x) => x.classList.toggle('soft', x.dataset.mode !== filterMode));
        renderRows();
      }, mKey === filterMode ? 'action p4primary' : 'action soft');
      fb.dataset.mode = mKey;
      filterBtns.push(fb);
      filterBar.append(fb);
    }
    controls.append(searchIn, filterBar);

    const summaryEl = el('p', '', 'p4note tt-vc-mgr-summary');
    const listWrap = el('div', undefined, 'tt-vc-mgr-list');
    const statEl = el('p', '', 'p4note tt-vc-mgr-status');
    statEl.setAttribute('role', 'status');

    const todayIso = todayVnIsoHub();

    const activeMembershipMap = getActiveSupplierMembershipMap();
    const isNativeVoucherEntry = (h) => (
      hasNativeVoucherSpecialType(h)
      || hasPublicFundGroupMembership(h, activeMembershipMap)
      || Boolean(matchFixed12VoucherCommitHotel(h))
      || hasRealVoucherTableInSource(h)
    );

    const isDraftShown = (h) => {
      if (draftExcluded.has(h.id)) return false;
      return isNativeVoucherEntry(h) || draftIncluded.has(h.id);
    };

    const renderRows = () => {
      listWrap.replaceChildren();
      const matched = filterHotelsByQuery(state.hotels, searchQuery);
      const filtered = matched.filter((h) => {
        if (filterMode === 'active') return isDraftShown(h);
        if (filterMode === 'included') return draftIncluded.has(h.id);
        if (filterMode === 'excluded') return draftExcluded.has(h.id);
        return true;
      });

      const activeTotal = state.hotels.filter(isDraftShown).length;
      summaryEl.textContent = `Tổng đang chọn: ${activeTotal} khách sạn · Thêm thủ công: ${draftIncluded.size} · Đang ẩn: ${draftExcluded.size}`;

      if (!filtered.length) {
        listWrap.append(el('p', 'Không tìm thấy khách sạn khớp bộ lọc hiện tại.', 'p4note'));
        return;
      }

      for (const h of filtered) {
        const isNative = isNativeVoucherEntry(h);
        const isInc = draftIncluded.has(h.id);
        const isExc = draftExcluded.has(h.id);
        const isShown = isDraftShown(h);
        const hiddenForCtv = isHotelExpiredOrPausedForCtv(h, todayIso);
        const realBadge = resolveHotelFundBadges(h, activeMembershipMap).map((b) => b.label).join(' · ');

        const row = el('div', undefined, 'tt-vc-mgr-row' + (isShown ? ' is-shown' : '') + (isExc ? ' is-excluded' : ''));
        row.setAttribute('data-vc-hotel-id', h.id);

        const info = el('div', undefined, 'tt-vc-mgr-info');
        const region = resolveHotelRegionLabel(h);
        info.append(el('strong', h.hotelName || h.id));
        const metaParts = [region || h.area || 'Khu vực khác'];
        if (realBadge) metaParts.push(realBadge);
        else if (h.legacyCommitVoucherPending === true) metaParts.push('Danh mục cũ — chờ đối chiếu (chưa gắn nhãn)');
        else if (isInc) metaParts.push('Thêm thủ công (không gắn nhãn Commit/Voucher)');
        info.append(el('small', metaParts.join(' · ')));
        if (hiddenForCtv) {
          info.append(el('small', 'Lưu ý: KS đang tạm dừng hoặc hết hạn — tự động ẩn trên giao diện CTV.', 'tt-vc-mgr-warn'));
        }

        const actWrap = el('div', undefined, 'tt-vc-mgr-acts');
        if (isNative) {
          const toggleBtn = btn(
            isExc ? 'Hiện lại' : 'Ẩn khỏi danh mục',
            () => {
              if (draftExcluded.has(h.id)) draftExcluded.delete(h.id);
              else {
                draftIncluded.delete(h.id);
                draftExcluded.add(h.id);
              }
              renderRows();
            },
            isExc ? 'action p4primary' : 'action soft'
          );
          toggleBtn.setAttribute('data-vc-toggle', h.id);
          actWrap.append(toggleBtn);
        } else {
          const toggleBtn = btn(
            isInc ? 'Bỏ thêm' : 'Thêm vào danh mục',
            () => {
              if (draftIncluded.has(h.id)) {
                draftIncluded.delete(h.id);
              } else {
                draftExcluded.delete(h.id);
                draftIncluded.add(h.id);
              }
              renderRows();
            },
            isInc ? 'action soft' : 'action p4primary'
          );
          toggleBtn.setAttribute('data-vc-toggle', h.id);
          actWrap.append(toggleBtn);
        }

        row.append(info, actWrap);
        listWrap.append(row);
      }
    };

    searchIn.oninput = () => {
      searchQuery = searchIn.value || '';
      renderRows();
    };

    const foot = el('div', undefined, 'p4controls tt-vc-mgr-foot');
    const cancelBtn = btn('Hủy', () => dlg.close(), 'action soft');
    cancelBtn.setAttribute('data-vc-action', 'cancel');

    const saveBtn = btn('Lưu danh mục', async () => {
      const payload = normalizeVoucherCatalogConfig({
        includedIds: [...draftIncluded],
        excludedIds: [...draftExcluded]
      });
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      statEl.textContent = `Đang lưu cấu hình danh mục ${VOUCHER_COMMIT_SECTION_TITLE}…`;
      try {
        let savedRes = null;
        if (typeof opts.onSaveVoucherCatalog === 'function') {
          savedRes = await opts.onSaveVoucherCatalog({
            includedIds: payload.includedIds,
            excludedIds: payload.excludedIds
          });
        } else {
          const tok = await getEffectiveToken();
          savedRes = await getHubCatalog().saveVoucherCatalog({
            includedIds: payload.includedIds,
            excludedIds: payload.excludedIds
          }, tok);
        }
        const finalCfg = normalizeVoucherCatalogConfig(savedRes?.voucherCatalog || payload);
        state.siteContent = {
          ...state.siteContent,
          design: {
            ...(state.siteContent.design || {}),
            voucherCatalog: finalCfg
          }
        };
        opts.onSiteContentUpdated?.(state.siteContent);
        dlg.close();
        draw();
      } catch (err) {
        statEl.textContent = 'Chưa lưu được danh mục: ' + (err?.message || 'Vui lòng kiểm tra quyền và thử lại.');
        saveBtn.disabled = false;
        cancelBtn.disabled = false;
      }
    }, 'action p4primary');
    saveBtn.setAttribute('data-vc-action', 'save');

    foot.append(saveBtn, cancelBtn);
    body.append(note, controls, summaryEl, listWrap, statEl, foot);
    dlg.append(body);
    document.body.append(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    renderRows();
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', 'open');
  }

  function renderVoucherSummaryPane(rightPane) {
    preparePaneClear(rightPane);
    rightPane.replaceChildren();
    const membershipMap = getActiveSupplierMembershipMap();
    const allGroupList = getFilteredHotels({ ignoreVoucherGroupFilter: true });
    const list = getFilteredHotels();
    const isMobile = isHubMobileViewport();
    const todayIso = todayVnIsoHub();
    const sec = el('section', undefined, 'tt-hot-section');
    sec.setAttribute('data-tt-scope', 'voucher');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(tagSlot(el('h2', `${VOUCHER_COMMIT_SECTION_TITLE} (${list.length} khách sạn)`), 'sec-title'));
    const headActs = el('div', undefined, 'p4controls');
    const voucherBookBtn = tagSlot(btn('Yêu cầu đặt Commit / Voucher', () => openHubBookingModal({
      entryPoint: 'commit_voucher',
      productTitle: VOUCHER_COMMIT_SECTION_TITLE,
      extraBody: `Yêu cầu kiểm tra quỹ & đặt phòng nhóm ${VOUCHER_COMMIT_SECTION_TITLE} (${list.length} khách sạn đang mở bán).`
    }, () => opts.onAskSales?.({
      entryPoint: 'commit_voucher',
      id: 'commit-voucher',
      hotelName: `[Commit / Voucher] ${VOUCHER_COMMIT_SECTION_TITLE}`,
      province: ''
    })), 'action soft tt-vc-book-cta'), 'voucher-book-cta');
    voucherBookBtn.setAttribute('data-tt-voucher-booking-cta', '1');
    voucherBookBtn.setAttribute('data-tt-booking-entry', 'commit_voucher');
    headActs.append(voucherBookBtn);
    if (canManageVoucher()) {
      const manageBtn = tagSlot(btn('Chỉnh danh mục', () => openVoucherCatalogModal(), 'action p4primary tt-vc-manage-btn'), 'sec-admin-btn');
      manageBtn.setAttribute('data-tt-voucher-manage', '1');
      headActs.append(manageBtn);
    }
    head.append(headActs);
    sec.append(head);

    const groupCounts = {
      all: allGroupList.length,
      commit: allGroupList.filter((h) => resolveHotelFundGroupSet(h, membershipMap).has('commit')).length,
      voucher: allGroupList.filter((h) => resolveHotelFundGroupSet(h, membershipMap).has('voucher')).length,
      top_account: allGroupList.filter((h) => resolveHotelFundGroupSet(h, membershipMap).has('top_account')).length
    };
    const groupBar = el('div', undefined, 'p4controls tt-vc-group-bar');
    groupBar.setAttribute('data-tt-voucher-group-bar', '1');
    groupBar.setAttribute('role', 'tablist');
    groupBar.setAttribute('aria-label', 'Lọc nhóm Commit, Voucher và Top Account');
    const groupDefs = [
      { key: 'all', label: `Tất cả (${groupCounts.all})` },
      { key: 'commit', label: `Commit (${groupCounts.commit})` },
      { key: 'voucher', label: `Voucher (${groupCounts.voucher})` },
      { key: 'top_account', label: `Top Account (${groupCounts.top_account})` }
    ];
    for (const gd of groupDefs) {
      const active = (state.voucherGroupFilter || 'all') === gd.key;
      const gBtn = btn(gd.label, () => {
        if ((state.voucherGroupFilter || 'all') === gd.key) return;
        state.voucherGroupFilter = gd.key;
        draw();
      }, active ? 'action p4primary tt-vc-group-btn active' : 'action soft tt-vc-group-btn');
      gBtn.setAttribute('data-tt-voucher-group', gd.key);
      gBtn.setAttribute('aria-selected', String(active));
      groupBar.append(gBtn);
    }
    sec.append(groupBar, makeDynAnchor('voucher:top'));

    const buildVoucherRow = (h) => {
      const row = el('button', undefined, 'tt-vc-row');
      row.type = 'button';
      row.setAttribute('data-tt-entity-id', String(h.id || ''));
      row.setAttribute('data-tt-slot', 'card');
      const leftBox = el('div', undefined, 'tt-vc-left');
      // Rule [4.4] & #5: Multi-badge truthful rendering — never fabricate labels for legacy/manual items
      const fundBadges = resolveHotelFundBadges(h, membershipMap);
      const quotaMeta = resolveVoucherCommitQuotaMeta(h);
      row.setAttribute('data-tt-commit-quota-counted', quotaMeta.countsTowardCommitQuota ? '1' : '0');
      const regionLabel = h.province || h.area || '';
      leftBox.append(
        tagSlot(el('strong', h.hotelName), 'card-title'),
        tagSlot(el('small', regionLabel), 'card-desc')
      );
      if (fundBadges.length || quotaMeta.quotaLabel) {
        const badgeRow = el('div', undefined, 'tt-lc-tags tt-vc-fund-badges');
        badgeRow.setAttribute('data-tt-fund-badges', '1');
        for (const fb of fundBadges) {
          badgeRow.append(createFundBadgePill(fb, false));
        }
        if (quotaMeta.quotaLabel) {
          const qTag = el('span', quotaMeta.quotaLabel, 'tt-vc-quota-note');
          qTag.setAttribute('data-tt-commit-quota-status', 'unverified');
          badgeRow.append(qTag);
        }
        leftBox.append(badgeRow);
      }
      let statusLbl = 'Có bảng giá';
      let statusCls = 'tt-vc-stat ok';
      if (h.pricingStatus === 'CONTACT_SALES') {
        statusLbl = 'Chưa hiện bảng giá';
        statusCls = 'tt-vc-stat muted';
      } else if (h.status === 'PAUSED_ERROR') {
        statusLbl = 'Tạm dừng báo giá';
        statusCls = 'tt-vc-stat warn';
      } else {
        const ev = computeUnifiedCardPrice(h, todayIso, { detailCache: state.detailCache });
        if (ev?.status === 'ACTIVE' && Number.isSafeInteger(ev.amount)) {
          const mnLbl = formatCardMinNightsLabel(ev);
          statusLbl = mnLbl ? `Từ ${shortMoney(ev.amount)}đ · ${mnLbl}` : `Từ ${shortMoney(ev.amount)}đ`;
          statusCls = 'tt-vc-stat ok';
        } else if (ev?.status === 'EXPIRED') {
          statusLbl = 'Giá cũ đã hết hạn';
          statusCls = 'tt-vc-stat warn';
        }
      }
      row.append(leftBox, guardPrice(tagSlot(el('span', statusLbl, statusCls), 'card-badge')));
      row.onclick = () => selectHotel(h.id);
      return row;
    };
    const areas = ['Miền Bắc', 'Miền Trung', 'Miền Nam'];
    const areaSet = new Set(areas);
    const wrap = el('div', undefined, 'tt-voucher-regions');
    const pinnedOnMobile = isMobile
      ? selectDailyRotatedHomeHotels(list, {
        voucherCatalogHotels: list,
        todayIso,
        limit: MOBILE_HOME_HOTEL_LIMIT,
        membershipMap,
        detailCache: state.detailCache
      })
      : [];
    const pinnedIdSet = new Set(pinnedOnMobile.map((h) => h.id));
    if (pinnedOnMobile.length) {
      const pBox = tagSlot(el('div', undefined, 'p4block tt-vc-region-box tt-vc-priority-box'), 'region-box', 'region-mobile-priority');
      pBox.append(tagSlot(el('h3', `ĐỀ XUẤT ƯU TIÊN (${pinnedOnMobile.length})`, 'tt-vc-region-head'), 'region-title'));
      for (const h of pinnedOnMobile) {
        pBox.append(buildVoucherRow(h));
      }
      wrap.append(pBox);
    }
    for (const area of areas) {
      const sub = list.filter(h => !pinnedIdSet.has(h.id) && (h.area || '') === area);
      if (!sub.length) continue;
      const box = tagSlot(el('div', undefined, 'p4block tt-vc-region-box'), 'region-box', 'region-' + normalize(area));
      box.append(tagSlot(el('h3', `${area.toUpperCase()} (${sub.length})`, 'tt-vc-region-head'), 'region-title'));
      for (const h of sub) {
        box.append(buildVoucherRow(h));
      }
      wrap.append(box);
    }
    const otherHotels = list.filter(h => !pinnedIdSet.has(h.id) && !areaSet.has(h.area || ''));
    if (otherHotels.length) {
      const otherBox = tagSlot(el('div', undefined, 'p4block tt-vc-region-box'), 'region-box', 'region-khac');
      otherBox.append(tagSlot(el('h3', `KHU VỰC KHÁC (${otherHotels.length})`, 'tt-vc-region-head'), 'region-title'));
      for (const h of otherHotels) {
        otherBox.append(buildVoucherRow(h));
      }
      wrap.append(otherBox);
    }
    if (!wrap.childElementCount) {
      wrap.append(el('p', `Không có khách sạn ${VOUCHER_COMMIT_SECTION_TITLE} khớp bộ lọc hiện tại.`, 'p4note'));
    }
    sec.append(wrap, makeDynAnchor('voucher:bottom'));
    rightPane.append(sec);
    hydratePaneOverrides(rightPane, 'voucher');
  }

  function formatViTimestamp(iso) {
    if (!iso) return 'Chưa có dữ liệu';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
  }

  let allotmentHubCache = null;
  let allotmentFilter = { from: '', to: '', rooms: 1, markup: 0, occasion: 'all' };
  let allotmentFundCount = 0;
  let allotmentLoaded = false;
  const allotmentExpandedFunds = new Set();
  const allotmentNotesOpenMap = new Map();

  const CTV_ALLOTMENT_EMPTY_MSG = 'Hiện chưa có quỹ phòng giữ chỗ phù hợp trong khoảng ngày bạn chọn. Bạn có thể tra giá đặt phòng trực tiếp tại mục Khách sạn hoặc bấm Hỏi Sales để được kiểm tra quỹ mới nhất';

  function todayVnIsoHub() {
    const vnNow = new Date(Date.now() + 7 * 3600000);
    return vnNow.toISOString().slice(0, 10);
  }

  function lookupAllotmentPriceFromHotel(hotelDetail, roomType, nightDate) {
    if (!hotelDetail || !Array.isArray(hotelDetail.programs) || !nightDate) return { price: null, benefits: '' };
    const wantKey = normalizeRoomKey(roomType);
    const nextIso = new Date(Date.parse(nightDate + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    let bestPrice = null;
    let bestBenefits = '';
    for (const p of hotelDetail.programs) {
      if (!p || p.expired === true) continue;
      for (const tbl of (p.prices || [])) {
        for (const r of (tbl.rows || [])) {
          const rk = normalizeRoomKey(r.room);
          if (!rk || !wantKey) continue;
          const match = rk === wantKey || rk.includes(wantKey) || wantKey.includes(rk);
          if (!match) continue;
          const ev = resolveRoomRatesForStay(r.rates || [], nightDate, nextIso, { programTitle: p.title, stayPeriod: hotelDetail.stayPeriod });
          if (ev.status === 'EXACT' && Number.isSafeInteger(ev.minNightRate) && ev.minNightRate > 0) {
            if (bestPrice === null || ev.minNightRate < bestPrice) {
              bestPrice = ev.minNightRate;
              const incs = (p.includes || []).map(lineText).filter(Boolean).slice(0, 2);
              bestBenefits = incs.join(' · ');
            }
          }
        }
      }
    }
    return { price: bestPrice, benefits: bestBenefits };
  }

  const ALLOTMENT_OCCASION_PRESETS = Object.freeze([
    'Ngày thường',
    'Tết Dương',
    'Tết Âm',
    '30/4',
    '2/9',
    'Hè'
  ]);

  function renderAllotmentHubPane(rightPane) {
    preparePaneClear(rightPane);
    rightPane.replaceChildren();
    const isStaff = Boolean(opts.canViewPilotAllotment?.());
    const canToggleCtv = Boolean(isStaff && opts.canManageAllotmentVisibility?.());
    const todayIso = todayVnIsoHub();
    const sec = el('section', undefined, 'tt-hot-section tt-allotment-hub tt-allotv2-root');
    sec.setAttribute('data-tt-scope', 'inventory');
    sec.setAttribute('data-tt-allotment-v2', '1');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(
      tagSlot(el('h2', isStaff ? 'Quỹ phòng sẵn (Toàn hệ thống)' : 'Quỹ phòng sẵn đang mở bán'), 'sec-title'),
      tagSlot(btn('Làm mới quỹ', () => { allotmentHubCache = null; renderAllotmentHubPane(rightPane); }, 'action soft'), 'sec-refresh-btn')
    );
    sec.append(head, makeDynAnchor('inventory:top'));

    const statusBar = el('div', undefined, 'tt-allot-sync-bar');
    const body = el('div', undefined, 'tt-allot-hub-body');
    if (!allotmentHubCache) {
      const loadingLbl = el('strong', 'Đang tải...');
      loadingLbl.setAttribute('data-tt-allot-loading', '1');
      statusBar.append(loadingLbl);
      body.append(el('p', 'Đang tải...', 'p4note'));
    }
    sec.append(statusBar, body, makeDynAnchor('inventory:bottom'));
    rightPane.append(sec);
    hydratePaneOverrides(rightPane, 'inventory', { notifyZones: false });

    const renderCtvAllotmentEmptyState = (targetEl) => {
      const emptyBox = el('div', undefined, 'tt-allotv2-empty');
      emptyBox.setAttribute('data-tt-allot-empty', '1');
      emptyBox.append(el('p', CTV_ALLOTMENT_EMPTY_MSG, 'p4note'));
      const emptyActs = el('div', undefined, 'p4controls');
      const gotoHotelsBtn = btn('Tra giá Khách sạn', () => {
        state.tab = 'hotels';
        state.selectedId = null;
        state.selectedItemKind = null;
        draw();
      }, 'action soft');
      gotoHotelsBtn.setAttribute('data-tt-allot-goto-hotels', '1');
      const askSalesBtn = tagSlot(btn('Hỏi Sales', () => openHubBookingModal({
        entryPoint: 'allotment',
        productTitle: 'Kiểm quỹ phòng Times Travel',
        stayDates: '',
        paxSummary: '1 phòng',
        extraBody: ''
      }, () => opts.onAskSales?.({
        id: 'allotment',
        hotelName: 'Kiểm quỹ phòng Times Travel',
        province: ''
      })), 'action p4primary'), 'card-ask');
      askSalesBtn.setAttribute('data-tt-allot-empty-ask', '1');
      askSalesBtn.setAttribute('data-tt-booking-entry', 'allotment');
      emptyActs.append(gotoHotelsBtn, askSalesBtn);
      emptyBox.append(emptyActs);
      targetEl.append(emptyBox);
    };

    const loadAllotmentBundleV2 = async () => {
      const catalog = (typeof opts.getCatalog === 'function' ? opts.getCatalog() : null) || getHubCatalog();
      if (typeof catalog?.fetchAllotmentFundsV2 === 'function') {
        try {
          const tok = await (typeof opts.getIdToken === 'function' ? opts.getIdToken() : getEffectiveToken()).catch(() => null);
          const v2 = await catalog.fetchAllotmentFundsV2(tok);
          if (v2 && Array.isArray(v2.funds)) {
            return {
              roleScope: v2.roleScope || (isStaff ? 'staff' : 'ctv'),
              syncStatus: v2.syncStatus || { ok: true },
              funds: v2.funds,
              visibility: {}
            };
          }
        } catch (_) {}
      }
      if (typeof opts.loadAllotmentHub === 'function') {
        return opts.loadAllotmentHub();
      }
      return { syncStatus: { ok: false }, funds: [], visibility: {} };
    };

    const saveAllotmentConfig = async (fund, patch) => {
      const ctvSafe = sanitizeCtvAllotmentExport(fund);
      if (typeof opts.onUpdateAllotmentConfig === 'function') {
        return opts.onUpdateAllotmentConfig(fund, patch, ctvSafe);
      }
      if (typeof patch?.ctvVisible === 'boolean' && patch?.occasionLabel === undefined && typeof opts.onToggleAllotmentCtvVisibility === 'function') {
        return opts.onToggleAllotmentCtvVisibility(fund, patch.ctvVisible, ctvSafe);
      }
      const catalog = (typeof opts.getCatalog === 'function' ? opts.getCatalog() : null) || getHubCatalog();
      const tok = await (typeof opts.getIdToken === 'function' ? opts.getIdToken() : getEffectiveToken()).catch(() => null);
      if (typeof catalog?.updateAllotmentVisibilityEdge === 'function') {
        return catalog.updateAllotmentVisibilityEdge({
          fundId: fund.fundId,
          hotelId: fund.hotelId || '',
          hotelName: fund.hotelName || '',
          fundName: fund.fundName || fund.hotelName || fund.fundId,
          ...patch,
          ctvSafeDoc: ctvSafe
        }, tok);
      }
      if (!tok) throw Error('MISSING_AUTH');
      const res = await fetch('/api/catalog-writeback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
        body: JSON.stringify({
          action: 'update_allotment_visibility',
          fundId: fund.fundId,
          hotelId: fund.hotelId || '',
          hotelName: fund.hotelName || '',
          fundName: fund.fundName || fund.hotelName || fund.fundId,
          ...patch,
          ctvSafeDoc: ctvSafe
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) {
        throw Object.assign(Error(json.message || json.error || `HTTP_${res.status}`), { status: res.status, code: json.error });
      }
      return json;
    };

    const saveAllotmentNotesAction = async (fund, payload) => {
      if (typeof opts.onSaveAllotmentNotes === 'function') {
        return opts.onSaveAllotmentNotes(fund.fundId, payload, fund);
      }
      const catalog = (typeof opts.getCatalog === 'function' ? opts.getCatalog() : null) || getHubCatalog();
      const tok = await (typeof opts.getIdToken === 'function' ? opts.getIdToken() : getEffectiveToken()).catch(() => null);
      const user = (typeof opts.getUser === 'function' ? opts.getUser() : null) || getEffectiveUser();
      if (typeof catalog?.updateAllotmentNotesEdge === 'function') {
        return catalog.updateAllotmentNotesEdge({
          fundId: fund.fundId,
          hotelId: fund.hotelId || '',
          internalNote: payload.internalNote,
          ctvNote: payload.ctvNote
        }, tok);
      }
      if (typeof catalog?.saveAllotmentNotes === 'function') {
        return catalog.saveAllotmentNotes(fund.fundId, payload, tok, user?.email || '');
      }
      if (!tok) throw Error('SAVE_NOTES_UNAVAILABLE');
      const res = await fetch('/api/catalog-writeback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
        body: JSON.stringify({
          action: 'update_allotment_notes',
          fundId: fund.fundId,
          hotelId: fund.hotelId || '',
          internalNote: payload.internalNote,
          ctvNote: payload.ctvNote
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) {
        throw Object.assign(Error(json.message || json.error || `HTTP_${res.status}`), { status: res.status, code: json.error });
      }
      return json;
    };

    const drawFunds = (bundle) => {
      if (typeof document === 'undefined' || !rightPane.isConnected) return;
      const syncStatus = bundle?.syncStatus || { ok: null, lastSuccessAt: '', lastError: '' };
      const rawFunds = Array.isArray(bundle?.funds) ? bundle.funds : [];
      const visMap = bundle?.visibility || {};

      const mergedFunds = rawFunds.map((f) => {
        const vis = resolveAllotmentVisibilityEntry(f, visMap, rawFunds);
        if (!vis || !vis.found) return { ...f };
        const effectiveOcc = vis.occasionLabel ? vis.occasionLabel : (f.occasionLabel || f.occasion || '');
        return {
          ...f,
          ctvVisible: vis.ctvVisible === true,
          occasionLabel: effectiveOcc,
          ctvNote: vis.ctvNote !== undefined && vis.ctvNote !== '' ? vis.ctvNote : (f.ctvNote || '')
        };
      });

      const computeAllCards = () => {
        const rawAll = buildAllotmentCardsV2(mergedFunds, { isStaff, filterOccasion: 'all', todayIso });
        return isStaff
          ? rawAll
          : (syncStatus.ok === false
            ? []
            : filterCtvSellableAllotment(rawAll, { todayIso, roomsNeeded: 1, keepInquiryOnly: false }));
      };

      const allCardsInitial = computeAllCards();

      statusBar.replaceChildren();
      if (syncStatus.ok === false) {
        statusBar.className = 'tt-allot-sync-bar warn';
        statusBar.append(
          el('strong', 'Dữ liệu quỹ chưa cập nhật mới nhất — liên hệ Sales xác nhận trước khi chốt.'),
          el('span', syncStatus.lastSuccessAt ? 'Đồng bộ gần nhất: ' + formatViTimestamp(syncStatus.lastSuccessAt) : '')
        );
      } else {
        statusBar.className = 'tt-allot-sync-bar ok';
        statusBar.append(
          el('strong', 'Đồng bộ quỹ gần nhất: ' + formatViTimestamp(syncStatus.lastSuccessAt || mergedFunds[0]?.updatedAt || '')),
          el('span', `${allCardsInitial.length} quỹ đang hiển thị`)
        );
      }

      body.replaceChildren();
      if (!allCardsInitial.length) {
        if (isStaff) {
          const staffAskBtn = tagSlot(btn('Hỏi Sales', () => openHubBookingModal({
            entryPoint: 'allotment',
            productTitle: 'Kiểm quỹ phòng Times Travel'
          }, () => opts.onAskSales?.({ id: 'allotment', hotelName: 'Kiểm quỹ phòng Times Travel', province: '' })), 'action p4primary'), 'card-ask');
          staffAskBtn.setAttribute('data-tt-booking-entry', 'allotment');
          body.append(
            el('p', 'Chưa có dữ liệu quỹ đồng bộ từ Sheet QUỸ ÔM TIMES TRAVEL.', 'p4note'),
            staffAskBtn
          );
        } else {
          renderCtvAllotmentEmptyState(body);
        }
        hydratePaneOverrides(rightPane, 'inventory');
        return;
      }

      // Occasion filter bar shown IMMEDIATELY (no pre-date-selection bar on CTV view!)
      const occBar = el('div', undefined, 'tt-allotv2-occ-bar');
      occBar.setAttribute('data-tt-allot-occasion-bar', '1');
      const renderOccBar = () => {
        const occSource = isStaff ? mergedFunds : computeAllCards();
        const occasionOpts = extractAllotmentOccasions(occSource, { isStaff });
        if (!occasionOpts.some((o) => o.key === allotmentFilter.occasion)) {
          allotmentFilter.occasion = 'all';
        }
        occBar.replaceChildren();
        for (const opt of occasionOpts) {
          const active = allotmentFilter.occasion === opt.key;
          const ob = btn(opt.label, () => {
            allotmentFilter.occasion = opt.key;
            renderOccBar();
            renderCards();
          }, active ? 'tt-allotv2-pill active' : 'tt-allotv2-pill');
          ob.setAttribute('data-tt-allot-occ', opt.key);
          occBar.append(ob);
        }
      };
      renderOccBar();
      body.append(occBar);

      const mkBar = el('div', undefined, 'tt-markup-bar');
      mkBar.append(el('span', 'Cộng lãi CTV (/phòng/đêm):', 'tt-markup-lbl'));
      const mkBtns = [];
      for (const [val, lbl] of [[0, 'Giá gốc'], [100000, '+100k'], [200000, '+200k'], [300000, '+300k'], [500000, '+500k']]) {
        const mb = btn(lbl, () => {
          allotmentFilter.markup = val;
          mkBtns.forEach(x => x.classList.toggle('active', Number(x.dataset.val) === allotmentFilter.markup));
          renderCards();
        }, allotmentFilter.markup === val ? 'tt-mpill active' : 'tt-mpill');
        mb.dataset.val = String(val);
        mkBtns.push(mb);
        mkBar.append(mb);
      }
      body.append(mkBar);

      const listWrap = el('div', undefined, 'tt-allot-cards tt-allotv2-cards');
      body.append(listWrap);

      const renderCards = () => {
        listWrap.replaceChildren();
        const qk = normalize(state.q);
        const builtCards = buildAllotmentCardsV2(mergedFunds, {
          isStaff,
          filterOccasion: allotmentFilter.occasion || 'all',
          todayIso
        });
        const scopedCards = isStaff
          ? builtCards
          : filterCtvSellableAllotment(builtCards, {
            todayIso,
            roomsNeeded: 1,
            keepInquiryOnly: false
          });
        const filteredCards = scopedCards.filter((c) => {
          if (qk && !normalize([c.fundName, c.hotelName, c.occasionLabel, ...(c.roomTypes || [])].filter(Boolean).join(' ')).includes(qk)) return false;
          return true;
        });

        if (!filteredCards.length) {
          if (isStaff) {
            listWrap.append(el('p', 'Không có quỹ khớp bộ lọc hiện tại.', 'p4note'));
          } else {
            renderCtvAllotmentEmptyState(listWrap);
          }
          hydratePaneOverrides(rightPane, 'inventory');
          return;
        }

        for (const fund of filteredCards) {
          const cardKey = fund.compositeKey || buildAllotmentVisibilityDocId(fund.hotelId, fund.fundId) || fund.fundId;
          const card = el('article', undefined, 'p4block tt-allot-fund-card tt-allotv2-card');
          card.setAttribute('data-tt-entity-id', String(cardKey || ''));
          card.setAttribute('data-tt-allot-fund', String(fund.fundId || ''));
          card.setAttribute('data-tt-allot-composite-key', String(cardKey || ''));
          card.setAttribute('data-tt-slot', 'card');

          const cHead = el('div', undefined, 'ds-sec-head tt-allotv2-head');
          const titleBox = el('div', undefined, 'tt-allotv2-title-box');
          // Hotel name shown ONCE per (hotelId + fundId) card
          titleBox.append(tagSlot(el('strong', fund.hotelName || fund.fundName || fund.fundId, 'tt-allotv2-hotel'), 'card-title'));
          const badgeRow = el('div', undefined, 'tt-allotv2-badges');
          if (fund.occasionLabel) {
            const occCls = fund.occasionType === 'holiday'
              ? 'tt-allotv2-occ-badge holiday'
              : (fund.occasionType === 'other' ? 'tt-allotv2-occ-badge other' : 'tt-allotv2-occ-badge');
            const occBadge = el('span', fund.occasionLabel, occCls);
            occBadge.setAttribute('data-tt-allot-occ-badge', String(fund.fundId));
            badgeRow.append(occBadge);
          }
          if (isStaff) {
            badgeRow.append(el('span', fund.ctvVisible ? 'Đang mở CTV' : 'Chưa mở CTV', fund.ctvVisible ? 'tt-allotv2-vis on' : 'tt-allotv2-vis off'));
          }
          if (badgeRow.childElementCount) titleBox.append(badgeRow);

          const headActs = el('div', undefined, 'p4controls tt-allotv2-admin-controls');
          // ONLY Founder / Phòng Sản phẩm sees the CTV visibility toggle + Dịp áp dụng editor
          if (canToggleCtv) {
            headActs.setAttribute('data-tt-allot-visibility-controls', String(fund.fundId));
            const isCtvOn = fund.ctvVisible === true;
            const tBtn = btn(isCtvOn ? 'Cho CTV xem: Đang BẬT' : 'Cho CTV xem: Đang TẮT', async () => {
              tBtn.disabled = true;
              const nextVal = !fund.ctvVisible;
              try {
                const res = await saveAllotmentConfig(fund, { ctvVisible: nextVal });
                if (res) {
                  for (const orig of mergedFunds) {
                    const origKey = buildAllotmentVisibilityDocId(orig.hotelId, orig.fundId) || orig.fundId;
                    if (origKey === cardKey || (orig.fundId === fund.fundId && (!orig.hotelId || orig.hotelId === fund.hotelId))) {
                      orig.ctvVisible = nextVal;
                    }
                  }
                  renderOccBar();
                  renderCards();
                }
              } catch (_) {
                tBtn.textContent = 'Lỗi cập nhật quyền';
              } finally {
                tBtn.disabled = false;
              }
            }, isCtvOn ? 'action p4primary' : 'action soft');
            tBtn.setAttribute('data-tt-allot-vis-toggle', String(fund.fundId));
            tBtn.setAttribute('aria-pressed', String(isCtvOn));
            headActs.append(tBtn);

            // Dịp áp dụng control right next to Hiển thị CTV toggle ([7.2])
            const occCtrl = el('div', undefined, 'tt-allotv2-occ-ctrl');
            occCtrl.setAttribute('data-tt-allot-occasion-control', String(fund.fundId));
            const occLbl = el('label', 'Dịp áp dụng:', 'tt-allotv2-occ-ctrl-lbl');
            const occSel = el('select', undefined, 'tt-allotv2-occ-select');
            occSel.setAttribute('aria-label', 'Dịp áp dụng');
            occSel.setAttribute('data-tt-allot-occasion-select', String(fund.fundId));

            const curOcc = fund.occasionLabel && fund.occasionLabel !== 'Khác' ? fund.occasionLabel : '';
            const presetOptions = [
              { value: '', label: 'Khác (Chưa gắn dịp)' },
              ...ALLOTMENT_OCCASION_PRESETS.map((p) => ({ value: p, label: p }))
            ];
            if (curOcc && !ALLOTMENT_OCCASION_PRESETS.includes(curOcc)) {
              presetOptions.push({ value: curOcc, label: curOcc });
            }
            presetOptions.push({ value: '__custom__', label: 'Nhập dịp khác...' });
            for (const po of presetOptions) {
              const op = el('option', po.label);
              op.value = po.value;
              if (po.value === curOcc) op.selected = true;
              occSel.append(op);
            }

            const occInput = el('input', undefined, 'tt-allotv2-occ-input');
            occInput.type = 'text';
            occInput.placeholder = 'Nhập tên dịp...';
            occInput.value = curOcc;
            occInput.hidden = true;
            occInput.setAttribute('data-tt-allot-occasion-input', String(fund.fundId));

            const occStat = el('span', '', 'tt-allotv2-occ-stat');
            const applyOccasionSave = async (nextLabelRaw) => {
              const cleanOcc = String(nextLabelRaw || '').trim();
              const normalized = normalizeAllotmentOccasion(cleanOcc);
              // Persist explicit 'Khác' so reload overrides any Sheet default occasion instead of falling back
              const persistedLabel = normalized.occasionType === 'other' ? 'Khác' : normalized.occasionLabel;
              occSel.disabled = true;
              occInput.disabled = true;
              occSaveBtn.disabled = true;
              occStat.textContent = 'Đang lưu…';
              try {
                await saveAllotmentConfig(fund, { occasionLabel: persistedLabel });
                for (const orig of mergedFunds) {
                  const origKey = buildAllotmentVisibilityDocId(orig.hotelId, orig.fundId) || orig.fundId;
                  if (origKey === cardKey || (orig.fundId === fund.fundId && (!orig.hotelId || orig.hotelId === fund.hotelId))) {
                    orig.occasionLabel = persistedLabel;
                  }
                }
                renderOccBar();
                renderCards();
              } catch (_) {
                occStat.textContent = 'Lỗi lưu dịp';
              } finally {
                occSel.disabled = false;
                occInput.disabled = false;
                occSaveBtn.disabled = false;
              }
            };

            const occSaveBtn = btn('Lưu dịp', () => {
              const chosen = occSel.value === '__custom__' ? occInput.value : occSel.value;
              return applyOccasionSave(chosen);
            }, 'action soft tt-allotv2-occ-save');
            occSaveBtn.setAttribute('data-tt-allot-occasion-save', String(fund.fundId));

            occSel.onchange = () => {
              if (occSel.value === '__custom__') {
                occInput.hidden = false;
                occInput.focus?.();
                return;
              }
              occInput.hidden = true;
              occInput.value = occSel.value;
              applyOccasionSave(occSel.value);
            };

            occCtrl.append(occLbl, occSel, occInput, occSaveBtn, occStat);
            headActs.append(occCtrl);
          }

          cHead.append(titleBox);
          if (headActs.childElementCount) cHead.append(headActs);
          card.append(cHead);

          // Staff operational summary (strictly hidden for CTV)
          if (isStaff) {
            const opsParts = [];
            if (fund.totalQuota !== null) opsParts.push(`Tổng quỹ: ${fund.totalQuota}`);
            if (fund.sold !== null) opsParts.push(`Đã bán: ${fund.sold}`);
            if (fund.held !== null) opsParts.push(`Đang giữ: ${fund.held}`);
            if (fund.releaseDate) opsParts.push(`Hạn nhả: ${viDate(fund.releaseDate)}`);
            if (fund.netPrice !== null) opsParts.push(`Giá NET: ${formatVndDot(fund.netPrice)}`);
            if (opsParts.length) {
              card.append(el('div', opsParts.join(' · '), 'tt-allotv2-staff-ops'));
            }
          }

          const cachedHotel = fund.hotelId ? state.detailCache.get(fund.hotelId) : null;
          if (!cachedHotel && fund.hotelId && typeof opts.loadDetail === 'function') {
            Promise.resolve(opts.loadDetail(fund.hotelId)).then(d => {
              if (d) { state.detailCache.set(fund.hotelId, d); renderCards(); }
            }).catch(() => {});
          }

          // Vertical roomGroups[] inside this single (hotelId + fundId) card
          const roomGroups = Array.isArray(fund.roomGroups) && fund.roomGroups.length
            ? fund.roomGroups
            : (fund.nights.length ? [{
                roomType: fund.roomType || 'Hạng phòng tiêu chuẩn',
                dateRangeText: fund.nights.length > 1
                  ? `${viDate(fund.nights[0].date)} – ${viDate(fund.nights[fund.nights.length - 1].date)}`
                  : viDate(fund.nights[0].date),
                nights: fund.nights,
                visibleNights: fund.visibleNights,
                hiddenNightsCount: fund.hiddenNightsCount,
                hasMoreNights: fund.hasMoreNights,
                directSellable: fund.directSellable !== false,
                inquiryOnly: fund.inquiryOnly === true
              }] : []);

          if (!roomGroups.length) {
            card.append(el('p', 'Chưa có đêm lưu trú trống.', 'p4note'));
          } else {
            const groupsHost = guardPrice(el('div', undefined, 'tt-allotv2-room-groups'));
            groupsHost.setAttribute('data-tt-allot-room-groups', String(fund.fundId));
            groupsHost.setAttribute('data-tt-allot-nights', String(fund.fundId));

            for (const rg of roomGroups) {
              const rgExpandKey = `${cardKey}::${rg.roomType}`;
              const isRgExpanded = allotmentExpandedFunds.has(rgExpandKey);
              const rgNightsToRender = isRgExpanded ? rg.nights : rg.visibleNights;

              const rgBox = el('div', undefined, 'tt-allotv2-room-group' + (rg.inquiryOnly ? ' is-inquiry' : ''));
              rgBox.setAttribute('data-tt-allot-room-group', String(rg.roomType || ''));
              rgBox.setAttribute('data-tt-allot-direct-sellable', rg.directSellable ? '1' : '0');
              rgBox.setAttribute('data-tt-allot-inquiry-only', rg.inquiryOnly ? '1' : '0');

              const rgHead = el('div', undefined, 'tt-allotv2-rg-head');
              const rgTitle = el('h3', rg.roomType || 'Hạng phòng tiêu chuẩn', 'tt-allotv2-rg-title');
              rgHead.append(rgTitle);
              if (rg.inquiryOnly) {
                const inqBadge = el('span', 'Chỉ Hỏi Sales', 'tt-allotv2-rg-badge-inquiry');
                inqBadge.setAttribute('data-tt-allot-rg-inquiry-badge', '1');
                rgHead.append(inqBadge);
              }
              rgBox.append(rgHead);

              if (rg.dateRangeText) {
                rgBox.append(el('div', rg.dateRangeText, 'tt-allotv2-rg-dates'));
              }

              const tblHead = el('div', undefined, isStaff ? 'tt-allotv2-table-head staff' : 'tt-allotv2-table-head ctv');
              if (isStaff) {
                tblHead.append(
                  el('span', 'Đêm'),
                  el('span', 'Quỹ'),
                  el('span', 'Đã bán'),
                  el('span', 'Đang giữ'),
                  el('span', 'Còn bán'),
                  el('span', 'Giá CTV/đêm')
                );
              } else {
                tblHead.append(
                  el('span', 'Đêm lưu trú'),
                  el('span', 'Còn'),
                  el('span', 'Giá CTV/đêm')
                );
              }
              rgBox.append(tblHead);

              const nightsList = el('div', undefined, 'tt-allotv2-nights');
              nightsList.setAttribute('data-tt-allot-rg-nights', String(rg.roomType || ''));

              for (const n of rgNightsToRender) {
                const sheetRef = (n.ctvPriceVnd == null && cachedHotel)
                  ? lookupAllotmentPriceFromHotel(cachedHotel, n.roomType || rg.roomType, n.date)
                  : { price: null };
                const basePrice = Number.isSafeInteger(n.ctvPriceVnd) && n.ctvPriceVnd > 0 ? n.ctvPriceVnd : sheetRef.price;
                const finalPrice = Number.isSafeInteger(basePrice) && basePrice > 0 ? basePrice + allotmentFilter.markup : null;

                if (isStaff) {
                  const nRow = el('div', undefined, 'tt-allotv2-night-row tt-allotv2-staff-row');
                  nRow.setAttribute('data-tt-allot-staff-night', String(n.date || ''));
                  const dateCol = el('div', undefined, 'tt-allotv2-n-date');
                  dateCol.append(el('strong', viDate(n.date)));
                  if (n.releaseDate) dateCol.append(el('small', `Hạn nhả: ${viDate(n.releaseDate)}`));
                  const quotaVal = n.totalQuota !== undefined && n.totalQuota !== null ? String(n.totalQuota) : (fund.totalQuota !== null ? String(fund.totalQuota) : '—');
                  const soldVal = n.sold !== undefined && n.sold !== null ? String(n.sold) : (fund.sold !== null ? String(fund.sold) : '—');
                  const heldVal = n.held !== undefined && n.held !== null ? String(n.held) : (fund.held !== null ? String(fund.held) : '—');
                  const isUnverifiedAvail = n.status === 'NEED_SALES_CHECK' || n.available === null || n.available === undefined;
                  const statCls = isUnverifiedAvail ? 'check' : (n.status === 'AVAILABLE' ? 'avail' : (n.status === 'SOLD_OUT' ? 'sold' : 'check'));
                  const availVal = isUnverifiedAvail ? 'Cần kiểm' : String(n.available);
                  const priceEl = el('strong', finalPrice ? `${formatVndDot(finalPrice)}/đêm` : '—', 'tt-allotv2-n-price');

                  const makeMetricCell = (metricKey, labelText, valNode, extraCls = '') => {
                    const cell = el('div', undefined, `tt-allotv2-s-cell${extraCls ? ' ' + extraCls : ''}`);
                    cell.setAttribute('data-tt-allot-metric', metricKey);
                    cell.append(el('span', labelText, 'tt-allotv2-m-lbl'), valNode);
                    return cell;
                  };

                  nRow.append(
                    dateCol,
                    makeMetricCell('quota', 'Quỹ', el('span', quotaVal, 'tt-allotv2-s-num')),
                    makeMetricCell('sold', 'Đã bán', el('span', soldVal, 'tt-allotv2-s-num')),
                    makeMetricCell('held', 'Đang giữ', el('span', heldVal, 'tt-allotv2-s-num')),
                    makeMetricCell('avail', 'Còn bán', el('span', availVal, `tt-allotv2-n-status ${statCls}`), 'is-avail'),
                    priceEl
                  );
                  nightsList.append(nRow);
                } else {
                  const nRow = el('div', undefined, 'tt-allotv2-night-row');
                  const dateCol = el('div', undefined, 'tt-allotv2-n-date');
                  dateCol.append(el('strong', viDate(n.date)));
                  const isNightInquiry = n.status === 'NEED_SALES_CHECK' || n.inquiryOnly === true;
                  const statCls = n.status === 'AVAILABLE' && !isNightInquiry
                    ? 'avail'
                    : (n.status === 'SOLD_OUT' ? 'sold' : 'check');
                  const statText = isNightInquiry
                    ? 'Hỏi Sales'
                    : (n.status === 'AVAILABLE' ? `Còn ${n.available} phòng` : n.statusLabel);
                  const priceText = (n.status === 'AVAILABLE' && !isNightInquiry && finalPrice)
                    ? `${formatVndDot(finalPrice)}/đêm`
                    : 'Hỏi Sales';
                  nRow.append(
                    dateCol,
                    el('span', statText, `tt-allotv2-n-status ${statCls}`),
                    el('strong', priceText, 'tt-allotv2-n-price')
                  );
                  nightsList.append(nRow);
                }
              }
              rgBox.append(nightsList);

              if (rg.hiddenNightsCount > 0) {
                const expandBtn = btn(
                  isRgExpanded ? 'Thu gọn' : `Xem thêm ${rg.hiddenNightsCount} đêm`,
                  () => {
                    if (allotmentExpandedFunds.has(rgExpandKey)) allotmentExpandedFunds.delete(rgExpandKey);
                    else allotmentExpandedFunds.add(rgExpandKey);
                    renderCards();
                  },
                  'action soft tt-allotv2-expand-btn'
                );
                expandBtn.setAttribute('data-tt-allot-toggle-nights', String(fund.fundId));
                expandBtn.setAttribute('data-tt-allot-toggle-rg', String(rg.roomType || ''));
                rgBox.append(expandBtn);
              }

              groupsHost.append(rgBox);
            }
            card.append(groupsHost);
          }

          // CTV note: strictly hidden if blank!
          if (!isStaff && fund.showCtvNote && fund.ctvNote) {
            const noteEl = el('p', `Lưu ý: ${fund.ctvNote}`, 'tt-allotv2-ctv-note');
            noteEl.setAttribute('data-tt-allot-ctv-note-view', String(fund.fundId));
            card.append(noteEl);
          }

          // Staff/Sales dual note editor wrapped in accordion (open by default on Desktop, collapsed on Mobile <= 640px)
          if (isStaff) {
            const notesAcc = el('details', undefined, 'tt-allotv2-notes-accordion tt-allotv2-notes-acc');
            notesAcc.setAttribute('data-tt-allot-notes-accordion', String(fund.fundId));
            const winW = Number(globalThis?.window?.innerWidth || document?.defaultView?.innerWidth || 1280);
            const isCompactMob = Number.isFinite(winW) && winW > 0 && winW <= 640;
            const defaultOpen = allotmentNotesOpenMap.has(cardKey) ? allotmentNotesOpenMap.get(cardKey) : !isCompactMob;
            notesAcc.open = Boolean(defaultOpen);
            notesAcc.addEventListener('toggle', () => {
              allotmentNotesOpenMap.set(cardKey, Boolean(notesAcc.open));
            });

            const notesSummary = el('summary', undefined, 'tt-allotv2-notes-summary');
            const summaryTitle = el('span', 'Ghi chú nội bộ & Lưu ý CTV', 'tt-allotv2-notes-summary-title');
            const hasAnyNote = Boolean((fund.internalNote || '').trim() || (fund.ctvNote || '').trim());
            const summaryMeta = el('span', hasAnyNote ? 'Đã có ghi chú' : 'Chưa có ghi chú', 'tt-allotv2-notes-summary-meta');
            notesSummary.append(summaryTitle, summaryMeta);
            notesAcc.append(notesSummary);

            const notesEditor = el('div', undefined, 'tt-allotv2-notes-editor');
            notesEditor.setAttribute('data-tt-allot-notes-editor', String(fund.fundId));
            const intLbl = el('label', 'Ghi chú nội bộ · CTV không thấy', 'tt-allotv2-note-lbl');
            const intIn = el('textarea', undefined, 'tt-allotv2-note-ta');
            intIn.rows = 2;
            intIn.value = fund.internalNote || '';
            intIn.placeholder = 'Nhập ghi chú nội bộ cho Sales…';
            intIn.setAttribute('data-tt-allot-internal-note', String(fund.fundId));

            const ctvLbl = el('label', 'Lưu ý cho CTV · Không bắt buộc', 'tt-allotv2-note-lbl');
            const ctvIn = el('textarea', undefined, 'tt-allotv2-note-ta');
            ctvIn.rows = 2;
            ctvIn.value = fund.ctvNote || '';
            ctvIn.placeholder = 'Để trống sẽ tự ẩn trên giao diện CTV…';
            ctvIn.setAttribute('data-tt-allot-ctv-note', String(fund.fundId));

            const saveNoteStat = el('span', '', 'p4note');
            const saveNoteBtn = btn('Lưu ghi chú', async () => {
              saveNoteBtn.disabled = true;
              saveNoteStat.textContent = 'Đang lưu ghi chú…';
              try {
                const payload = { internalNote: intIn.value.trim(), ctvNote: ctvIn.value.trim() };
                await saveAllotmentNotesAction(fund, payload);
                for (const orig of mergedFunds) {
                  const origKey = buildAllotmentVisibilityDocId(orig.hotelId, orig.fundId) || orig.fundId;
                  if (origKey === cardKey || (orig.fundId === fund.fundId && (!orig.hotelId || orig.hotelId === fund.hotelId))) {
                    orig.internalNote = payload.internalNote;
                    orig.ctvNote = payload.ctvNote;
                  }
                }
                summaryMeta.textContent = (payload.internalNote || payload.ctvNote) ? 'Đã có ghi chú' : 'Chưa có ghi chú';
                saveNoteStat.textContent = 'Đã lưu ghi chú.';
              } catch (err) {
                saveNoteStat.textContent = 'Lỗi lưu ghi chú: ' + (err?.message || 'Vui lòng thử lại.');
              } finally {
                saveNoteBtn.disabled = false;
              }
            }, 'action soft tt-allotv2-save-notes');
            saveNoteBtn.setAttribute('data-tt-allot-save-notes', String(fund.fundId));
            notesEditor.append(intLbl, intIn, ctvLbl, ctvIn, saveNoteBtn, saveNoteStat);
            notesAcc.append(notesEditor);
            card.append(notesAcc);
          }

          // Footer: 'Hỏi Sales' always keeps full fund context; 'Thêm giỏ hàng' ONLY when directSellable!
          const footActs = el('div', undefined, 'p4controls tt-allot-foot-acts');
          if (fund.directSellable) {
            const addAllotCartBtn = btn('Thêm giỏ hàng', () => {
              const verifiedGroups = roomGroups.filter((g) => g.directSellable);
              const targetRg = verifiedGroups[0] || roomGroups[0];
              const availNights = (targetRg?.nights || []).filter((n) => n.status === 'AVAILABLE' && !n.inquiryOnly);
              const minPrice = availNights
                .map((n) => Number(n.ctvPriceVnd || 0))
                .filter((p) => Number.isFinite(p) && p > 0);
              const unitPrice = minPrice.length ? Math.min(...minPrice) + allotmentFilter.markup : null;
              const fundTitle = `${fund.hotelName || fund.fundName || 'Quỹ phòng sẵn'}${fund.occasionLabel ? ` · ${fund.occasionLabel}` : ''}`;
              const scopeKey = resolveServiceCartScopeKey(getEffectiveUser());
              addServiceToSharedCart({
                serviceType: 'allotment',
                productId: String(fund.hotelId || fund.fundId || ''),
                productName: fundTitle,
                roomOrVariant: targetRg?.roomType || fund.roomType || '',
                checkIn: availNights[0]?.date || '',
                checkOut: availNights.length > 1 ? availNights[availNights.length - 1].date : '',
                qty: 1,
                paxSummary: '1 phòng',
                unitPriceVnd: unitPrice,
                totalVnd: unitPrice,
                priceConfirmed: Boolean(unitPrice && unitPrice > 0),
                priceStatusLabel: unitPrice ? '' : 'Cần Sales kiểm'
              }, { scopeKey });
              addAllotCartBtn.textContent = 'Đã thêm giỏ';
              setTimeout(() => { addAllotCartBtn.textContent = 'Thêm giỏ hàng'; }, 1400);
            }, 'action soft tt-add-to-cart-btn');
            addAllotCartBtn.setAttribute('data-tt-add-to-cart', 'allotment');
            addAllotCartBtn.setAttribute('data-tt-allot-add-cart', String(fund.fundId));
            footActs.append(addAllotCartBtn);
          }

          const askBtn = tagSlot(btn('Hỏi Sales', () => {
            const availNights = (fund.nights || []).filter((n) => n.status === 'AVAILABLE' && !n.inquiryOnly);
            const allNightsSorted = fund.nights || [];
            const stayStr = availNights.length
              ? `${viDate(availNights[0].date)}${availNights.length > 1 ? ` – ${viDate(availNights[availNights.length - 1].date)}` : ''}`
              : (allNightsSorted.length
                ? `${viDate(allNightsSorted[0].date)}${allNightsSorted.length > 1 ? ` – ${viDate(allNightsSorted[allNightsSorted.length - 1].date)}` : ''}`
                : '');
            const minPrice = availNights
              .map((n) => Number(n.ctvPriceVnd || 0))
              .filter((p) => Number.isFinite(p) && p > 0);
            const unitPrice = minPrice.length ? Math.min(...minPrice) + allotmentFilter.markup : null;
            const roomsSummary = (fund.roomTypes || []).filter(Boolean).join(', ') || fund.roomType || '';
            const fundTitle = `[Quỹ sẵn${fund.occasionLabel ? ` · ${fund.occasionLabel}` : ''}] ${fund.hotelName || fund.fundName || ''}`;
            return openHubBookingModal({
              entryPoint: 'allotment',
              productTitle: fundTitle,
              stayDates: stayStr,
              paxSummary: `1 phòng${roomsSummary ? ` · ${roomsSummary}` : ''}`,
              totalVnd: unitPrice,
              extraBody: [
                roomsSummary ? `Hạng phòng: ${roomsSummary}` : '',
                fund.occasionLabel ? `Dịp quỹ: ${fund.occasionLabel}` : '',
                stayStr ? `Giai đoạn: ${stayStr}` : ''
              ].filter(Boolean).join('\n')
            }, () => opts.onAskSales?.({
              id: fund.hotelId || fund.fundId,
              hotelName: fundTitle,
              province: ''
            }));
          }, 'action p4primary'), 'card-ask');
          askBtn.setAttribute('data-tt-allot-ask-sales', String(fund.fundId));
          askBtn.setAttribute('data-tt-booking-entry', 'allotment');
          footActs.append(askBtn);
          card.append(footActs);

          listWrap.append(card);
        }
        hydratePaneOverrides(rightPane, 'inventory');
      };

      renderCards();
    };

    if (allotmentHubCache) {
      allotmentLoaded = true;
      drawFunds(allotmentHubCache);
      return;
    }
    Promise.resolve(loadAllotmentBundleV2()).then(bundle => {
      allotmentLoaded = true;
      allotmentHubCache = bundle || { syncStatus: { ok: false }, funds: [], visibility: {} };
      const rawCntList = Array.isArray(allotmentHubCache.funds) ? allotmentHubCache.funds : [];
      const cnt = isStaff
        ? buildAllotmentCardsV2(rawCntList, { isStaff: true, filterOccasion: 'all', todayIso }).length
        : filterCtvSellableAllotment(buildAllotmentCardsV2(rawCntList, { isStaff: false, filterOccasion: 'all', todayIso }), { todayIso, roomsNeeded: 1, keepInquiryOnly: false }).length;
      if (cnt !== allotmentFundCount) {
        allotmentFundCount = cnt;
        emitStateChange();
      }
      drawFunds(allotmentHubCache);
    }).catch(() => {
      allotmentLoaded = true;
      drawFunds({ syncStatus: { ok: false, lastError: 'LOAD_ERROR' }, funds: [], visibility: {} });
    });
  }

  function renderInventoryDetail(rightPane, inv) {
    preparePaneClear(rightPane);
    rightPane.replaceChildren();
    const card = el('article', undefined, 'p4block tt-detail-card');
    card.setAttribute('data-tt-scope', 'inventory');
    card.setAttribute('data-tt-entity-id', String(inv.id || ''));
    card.setAttribute('data-tt-slot', 'detail-card');
    card.append(
      tagSlot(el('p', inv.province || 'QUỸ PHÒNG SẴN', 'tt-eyebrow-dark'), 'detail-badge'),
      tagSlot(el('h1', inv.title || 'Quỹ phòng sẵn'), 'sec-title')
    );
    card.append(renderMarkupBar('/phòng/đêm', () => renderInventoryDetail(rightPane, inv)));
    const rows = parsePipeRows(inv.rowsText);
    const w = el('div', undefined, 'p4scroll');
    const tbl = guardPrice(el('table', undefined, 'p4table tt-inv-table'));
    const thead = el('thead'), hr = el('tr');
    for (const h of ['Hạng phòng', 'Đêm', 'Số lượng phòng', 'Giá bán', 'Quyền lợi']) { const th = el('th', h); th.scope = 'col'; hr.append(th); }
    thead.append(hr); tbl.append(thead);
    const tb = el('tbody');
    rows.forEach((r, idx) => {
      const tr = el('tr');
      const rawP = Number(String(r[2] || '').replace(/[^\d]/g, ''));
      const showP = Number.isSafeInteger(rawP) && rawP > 0 ? formatPrice(rawP + state.markup) : (r[2] || '—');
      if (idx === 0) {
        const tdRoom = el('td', inv.roomType || 'Tiêu chuẩn'); tdRoom.rowSpan = rows.length; tdRoom.style.fontWeight = '750';
        tr.append(tdRoom);
      }
      tr.append(el('td', r[0] || '—'), el('td', r[1] || '—'), el('td', showP, 'tt-price-cell'));
      if (idx === 0) {
        const tdPerk = el('td', inv.perks || 'Theo quy định khách sạn'); tdPerk.rowSpan = rows.length; tdPerk.className = 'tt-perk-cell';
        tr.append(tdPerk);
      }
      tb.append(tr);
    });
    tbl.append(tb); w.append(tbl); card.append(w);
    enhanceDomTableAutoFit(tbl);
    rightPane.append(makeDynAnchor('inventory:top'), card, makeDynAnchor('inventory:bottom'));
    hydratePaneOverrides(rightPane, 'inventory');
  }

  function getFilteredLandtours() {
    const qk = normalize(state.q);
    return getDedupedLandtours().filter(lt => {
      if (!lt || lt.active === false) return false;
      if (state.tab === 'landtours' && state.landtourFilter !== 'all' && lt.kind !== state.landtourFilter) return false;
      if (state.province && lt.destination && normalize(lt.destination) !== normalize(state.province)) return false;
      if (qk) {
        const hay = normalize([lt.title, lt.destination, lt.keywords, lt.shortDesc, lt.departure].filter(Boolean).join(' '));
        if (!hay.includes(qk)) return false;
      }
      return true;
    });
  }

  function renderLandtoursGrid(rightPane) {
    preparePaneClear(rightPane);
    rightPane.replaceChildren();
    const sec = el('section', undefined, 'tt-hot-section');
    sec.setAttribute('data-tt-scope', 'landtours');
    const head = el('div', undefined, 'ds-sec-head');
    head.append(tagSlot(el('h2', 'Landtour khởi hành hằng ngày & Tour trọn gói'), 'sec-title'));
    if (opts.canWriteContent?.()) {
      head.append(tagSlot(btn('Viết bài mới', () => opts.onOpenLandtourEditor?.(null), 'action p4primary'), 'sec-admin-btn'));
    }
    sec.append(head);

    const fbar = tagSlot(el('div', undefined, 'tt-lt-filters'), 'filter-bar');
    for (const [k, lbl] of [['all', 'Tất cả'], ['landtour', 'Landtour khởi hành hằng ngày'], ['package', 'Tour trọn gói']]) {
      fbar.append(tagSlot(btn(lbl, () => { state.landtourFilter = k; draw(); }, state.landtourFilter === k ? 'action p4primary' : 'action soft'), 'filter-pill', 'lt-filter-' + k));
    }
    sec.append(fbar, makeDynAnchor('landtours:top'));

    const items = getFilteredLandtours();
    const grid = el('div', undefined, 'tt-lt-grid');
    const ltSelectHandler = (ltOrId) => {
      const targetId = typeof ltOrId === 'string' ? ltOrId : ltOrId?.id;
      if (!targetId) return;
      state.selectedItemKind = 'landtour';
      state.selectedId = targetId;
      state.markup = 0;
      state.customMarkup = '';
      draw();
    };
    const renderLtFallback = () => {
      grid.replaceChildren();
      for (const lt of items) {
        const card = el('article', undefined, 'tt-lt-card');
        card.setAttribute('data-tt-entity-id', String(lt.id || ''));
        card.setAttribute('data-tt-slot', 'card');
        const thumb = el('div', undefined, 'tt-lt-thumb');
        const imgUrl = normalizeMediaUrl(lt.coverUrl || lt.thumbnail);
        if (imgUrl) {
          const im = tagSlot(el('img'), 'card-thumb'); im.src = imgUrl; im.alt = lt.title || 'Landtour'; im.loading = 'lazy';
          im.onerror = () => { im.remove(); thumb.prepend(el('span', 'TIMES TRAVEL', 'tt-deal-wm')); };
          thumb.append(im);
        } else {
          thumb.append(el('span', 'TIMES TRAVEL', 'tt-deal-wm'));
        }
        thumb.append(tagSlot(el('span', lt.kind === 'package' ? 'TOUR TRỌN GÓI' : 'LANDTOUR', 'tt-lt-kind' + (lt.kind === 'package' ? ' package' : '')), 'card-badge'));

        const body = el('div', undefined, 'tt-lt-body');
        body.append(tagSlot(el('h3', lt.title || 'Chương trình tour'), 'card-title'));
        const meta = [lt.destination, lt.departure].filter(Boolean).join(' · ');
        if (meta) body.append(tagSlot(el('p', meta, 'tt-lt-meta'), 'card-meta'));
        if (lt.shortDesc && lt.canonicalSource !== 'LANDTOUR_DN_CHUAN_MOI') body.append(tagSlot(el('p', lt.shortDesc, 'tt-lt-desc'), 'card-desc'));
        const prices = (lt.prices || []).map(p => Number(p.agencyPrice || p.retailPrice || 0)).filter(n => n > 0);
        const foot = el('div', undefined, 'tt-lt-foot');
        foot.append(
          guardPrice(el('span', prices.length ? 'Đại lý từ ' + formatPrice(Math.min(...prices)) : 'Liên hệ báo giá', 'tt-lt-price')),
          tagSlot(el('span', 'Xem chi tiết →', 'tt-deal-link'), 'card-cta')
        );
        body.append(foot);
        card.append(thumb, body);
        card.onclick = () => ltSelectHandler(lt);
        grid.append(card);
      }
      if (!items.length) {
        grid.append(el('p', 'Chưa có bài viết Landtour / Tour trọn gói nào khớp bộ lọc.', 'p4note'));
      }
    };
    const hubSales = resolveHubSalesContext();
    const activePersona = (() => {
      try { return String(globalThis?.sessionStorage?.getItem?.('tt_ops_pilot_persona') || '').trim().toLowerCase(); } catch (_) { return ''; }
    })();
    const effectiveUser = getEffectiveUser();
    const canEditLandtourContent = Boolean(
      opts.canWriteContent?.()
      && !['ctv', 'sales', 'accountant', 'ctv_pilot', 'pilot_ctv'].includes(activePersona)
    );
    const ltFacadeOpts = {
      onSelect: ltSelectHandler,
      onSelectLandtour: ltSelectHandler,
      onEditLandtour: (id) => opts.onOpenLandtourEditor?.(id),
      onEditCover: opts.onEditLandtourCover || ((item) => opts.onOpenLandtourEditor?.(item?.id)),
      onCopy: opts.onCopy,
      onAskSales: opts.onAskSales,
      openBookingModal: opts.openBookingModal,
      assignedSalesEmail: hubSales.assignedSalesEmail,
      activeSalesList: hubSales.activeSalesList,
      quoteCode: hubSales.quoteCode,
      user: effectiveUser,
      pilotPersona: activePersona,
      canWriteContent: canEditLandtourContent,
      canEditCover: canEditLandtourContent,
      normalizeMediaUrl,
      formatPrice,
      tagSlot,
      guardPrice,
      el,
      btn
    };
    const applyLtModule = (mod) => {
      const fn = mod && (mod.renderLandtourGridV2 || mod.renderLandtourGridCompact);
      if (typeof fn !== 'function') return false;
      // T21-M04.1: Avoid nesting .tt-ltv2-grid inside an outer .tt-lt-grid CSS grid column (caused 1/3 width squeeze!)
      grid.className = 'tt-ltv2-host';
      grid.replaceChildren();
      fn(grid, items, ltFacadeOpts);
      return true;
    };
    const syncLtMod = opts.landtourGridView || (_w1cLandtourGridMod && _w1cLandtourGridMod !== false ? _w1cLandtourGridMod : null);
    if (!applyLtModule(syncLtMod)) {
      renderLtFallback();
      loadLandtourGridModule(opts.landtourGridView).then((mod) => {
        if (typeof document !== 'undefined' && grid.isConnected && applyLtModule(mod)) {
          hydratePaneOverrides(rightPane, 'landtours', { notifyZones: false });
        }
      }).catch(() => {});
    }
    sec.append(grid, makeDynAnchor('landtours:bottom'));
    rightPane.append(sec);
    hydratePaneOverrides(rightPane, 'landtours');
  }

  function renderLandtourDetail(rightPane, lt) {
    preparePaneClear(rightPane);
    rightPane.replaceChildren();

    const formatIsoToVi = (iso) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
      return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
    };
    const toValidIso = (y, m, d) => {
      const yr = y < 100 ? 2000 + y : y;
      if (yr < 2000 || yr > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return '';
      const dt = new Date(Date.UTC(yr, m - 1, d));
      if (dt.getUTCFullYear() !== yr || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
      return `${String(yr).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    };
    const parseValidPeriodInfo = (tourObj, todayIso) => {
      const placeholderRe = /^cập nhật từ google sheet$/i;
      const rawPeriod = String(tourObj?.validPeriod || tourObj?.validity || '').trim();
      const hasRealPeriod = Boolean(rawPeriod && !placeholderRe.test(rawPeriod));
      let fromIso = ISO_DAY_RX.test(String(tourObj?.validFrom || '').trim()) ? String(tourObj.validFrom).trim() : '';
      let toIso = ISO_DAY_RX.test(String(tourObj?.validTo || '').trim()) ? String(tourObj.validTo).trim() : '';

      if ((!fromIso || !toIso) && hasRealPeriod) {
        const extracted = [];
        const rx = /(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/g;
        let match;
        while ((match = rx.exec(rawPeriod)) !== null) {
          const iso = match[1]
            ? toValidIso(Number(match[1]), Number(match[2]), Number(match[3]))
            : toValidIso(Number(match[6]), Number(match[5]), Number(match[4]));
          if (iso) extracted.push(iso);
        }
        if (extracted.length >= 2) {
          if (!fromIso) fromIso = extracted[0];
          if (!toIso) toIso = extracted[extracted.length - 1];
        } else if (extracted.length === 1) {
          if (/(?:đến|tới|hết|hạn|until|to)\b/i.test(rawPeriod) && !/^(?:từ|from)\b/i.test(rawPeriod)) {
            if (!toIso) toIso = extracted[0];
          } else if (/^(?:từ|from)\b/i.test(rawPeriod)) {
            if (!fromIso) fromIso = extracted[0];
          } else if (!toIso) {
            toIso = extracted[0];
          }
        }
      }

      let display = hasRealPeriod ? rawPeriod : '';
      if (!display) {
        const fv = formatIsoToVi(fromIso);
        const tv = formatIsoToVi(toIso);
        if (fv && tv) display = `${fv} – ${tv}`;
        else if (tv) display = `Đến ${tv}`;
        else if (fv) display = `Từ ${fv}`;
        else display = 'Đang cập nhật';
      }
      const isExpired = Boolean(toIso && todayIso && toIso < todayIso);
      return { display, fromIso, toIso, isExpired };
    };

    const todayIso = todayVnIsoHub();
    const validInfo = parseValidPeriodInfo(lt, todayIso);
    const activePersona = (() => {
      try { return String(globalThis?.sessionStorage?.getItem?.('tt_ops_pilot_persona') || '').trim().toLowerCase(); } catch (_) { return ''; }
    })();
    const effectiveUser = getEffectiveUser();
    const effRole = String(effectiveUser?.staffRole || effectiveUser?.role || '').trim().toLowerCase();
    const effEmail = String(effectiveUser?.email || '').trim().toLowerCase();
    const isBlockedPersona = Boolean(activePersona && !['super_admin', 'founder', 'admin', 'product_staff', 'product', 'ops_product'].includes(activePersona));
    const isBlockedRole = ['ctv', 'sales', 'accountant', 'viewer', 'guest', 'ctv_pilot', 'pilot_ctv'].includes(effRole);
    const isFounderOrProduct = Boolean(
      effectiveUser?.isSuperAdmin === true
      || effEmail === 'book.timestravel@gmail.com'
      || effRole === 'super_admin'
      || effRole === 'founder'
      || (['admin', 'product_staff', 'product', 'ops_product'].includes(effRole)
        && (effectiveUser?.permissions?.write_content === true
          || effectiveUser?.permissions?.inventory_flights === true
          || effectiveUser?.isAdmin === true
          || opts.canWriteContent?.() === true
          || effRole === 'product_staff'))
      || (effectiveUser?.isAdmin === true && !effRole)
      || (!effectiveUser && opts.canWriteContent?.() === true)
    );
    const canEditValidPeriod = !isBlockedPersona && !isBlockedRole && isFounderOrProduct;

    const openValidPeriodEditor = () => {
      const existingDlg = document.querySelector('[data-tt-valid-period-modal="1"]');
      if (existingDlg) existingDlg.remove();

      const dlg = el('dialog', undefined, 'tt-lt-valid-modal');
      dlg.setAttribute('data-tt-valid-period-modal', '1');
      dlg.style.cssText = 'max-width:460px;width:calc(100% - 24px);border:1px solid #d5dfd9;border-radius:14px;padding:18px;background:#ffffff;color:#142620;';

      const closeDlg = () => {
        try { if (typeof dlg.close === 'function' && dlg.open) dlg.close(); } catch (_) {}
        dlg.remove();
      };

      const titleEl = el('h3', 'Chỉnh sửa Hiệu lực áp dụng');
      const subEl = el('p', lt.title || 'Chương trình tour', 'p4note');
      const formGrid = el('div', undefined, 'p4grid');

      const lFrom = el('label', 'Từ ngày');
      const iFrom = el('input');
      iFrom.type = 'date';
      iFrom.value = validInfo.fromIso || '';
      iFrom.setAttribute('data-tt-valid-from-input', '1');
      lFrom.append(iFrom);

      const lTo = el('label', 'Đến ngày');
      const iTo = el('input');
      iTo.type = 'date';
      iTo.value = validInfo.toIso || '';
      iTo.setAttribute('data-tt-valid-to-input', '1');
      lTo.append(iTo);
      formGrid.append(lFrom, lTo);

      const previewEl = el('p', '', 'p4note');
      previewEl.setAttribute('data-tt-valid-preview', '1');
      const statusEl = el('p', '', 'p4note');
      statusEl.setAttribute('role', 'status');
      statusEl.setAttribute('data-tt-valid-status', '1');

      const confirmBox = el('div', undefined, 'p4block');
      confirmBox.hidden = true;
      confirmBox.setAttribute('data-tt-valid-confirm-box', '1');
      const confirmMsg = el('p', '', 'p4note');
      const confirmBtns = el('div', undefined, 'p4controls');
      const btnConfirmSave = btn('Xác nhận lưu', null, 'action p4primary');
      btnConfirmSave.setAttribute('data-tt-valid-confirm-save', '1');
      const btnBackEdit = btn('Quay lại sửa ngày', () => {
        confirmBox.hidden = true;
        step1Btns.hidden = false;
        statusEl.textContent = '';
      }, 'action soft');
      btnBackEdit.setAttribute('data-tt-valid-back-btn', '1');
      confirmBtns.append(btnBackEdit, btnConfirmSave);
      confirmBox.append(confirmMsg, confirmBtns);

      const buildPreviewPeriod = () => {
        const f = String(iFrom.value || '').trim();
        const t = String(iTo.value || '').trim();
        const fv = formatIsoToVi(f);
        const tv = formatIsoToVi(t);
        return (fv && tv) ? `${fv} – ${tv}` : '';
      };

      const refreshPreview = () => {
        const p = buildPreviewPeriod();
        previewEl.textContent = p ? `Hiệu lực mới: ${p}` : 'Chọn đủ Từ ngày và Đến ngày để xem trước kỳ hiệu lực.';
        confirmBox.hidden = true;
        step1Btns.hidden = false;
      };
      iFrom.oninput = refreshPreview;
      iTo.oninput = refreshPreview;

      const step1Btns = el('div', undefined, 'p4controls');
      const btnCancel = btn('Hủy', closeDlg, 'action soft');
      btnCancel.setAttribute('data-tt-valid-cancel-btn', '1');
      const btnNext = btn('Tiếp tục xác nhận', () => {
        const f = String(iFrom.value || '').trim();
        const t = String(iTo.value || '').trim();
        if (!ISO_DAY_RX.test(f) || !ISO_DAY_RX.test(t)) {
          statusEl.textContent = 'Vui lòng chọn đầy đủ Từ ngày và Đến ngày hợp lệ.';
          return;
        }
        if (f > t) {
          statusEl.textContent = 'Ngày bắt đầu không được lớn hơn ngày kết thúc.';
          return;
        }
        const nextPeriod = buildPreviewPeriod();
        confirmMsg.textContent = `Xác nhận cập nhật Hiệu lực áp dụng cho "${lt.title || 'Landtour'}" thành "${nextPeriod}" và đồng bộ 2 chiều về Google Sheet?`;
        statusEl.textContent = '';
        step1Btns.hidden = true;
        confirmBox.hidden = false;
      }, 'action p4primary');
      btnNext.setAttribute('data-tt-valid-next-btn', '1');
      step1Btns.append(btnCancel, btnNext);

      btnConfirmSave.onclick = async () => {
        const f = String(iFrom.value || '').trim();
        const t = String(iTo.value || '').trim();
        const nextPeriod = buildPreviewPeriod();
        if (!ISO_DAY_RX.test(f) || !ISO_DAY_RX.test(t) || f > t || !nextPeriod) {
          statusEl.textContent = 'Khoảng ngày hiệu lực không hợp lệ.';
          return;
        }
        btnConfirmSave.disabled = true;
        btnBackEdit.disabled = true;
        statusEl.textContent = 'Đang lưu Hiệu lực áp dụng & đồng bộ 2 chiều…';
        try {
          let res = null;
          const reqPayload = {
            tourId: String(lt.id || ''),
            validFrom: f,
            validTo: t,
            validPeriod: nextPeriod
          };
          if (typeof opts.onUpdateLandtourValidPeriod === 'function') {
            res = await opts.onUpdateLandtourValidPeriod(reqPayload);
          } else {
            const tok = await getEffectiveToken().catch(() => null);
            const catalog = getHubCatalog();
            if (catalog && typeof catalog.syncCatalogWriteback === 'function') {
              res = await catalog.syncCatalogWriteback('update_landtour_valid_period', reqPayload, tok);
            } else {
              const headers = { 'Content-Type': 'application/json' };
              if (tok) headers.Authorization = 'Bearer ' + tok;
              const resp = await fetch('/api/catalog-writeback', {
                method: 'POST',
                headers,
                credentials: 'include',
                body: JSON.stringify({ action: 'update_landtour_valid_period', ...reqPayload })
              });
              res = await resp.json().catch(() => ({ ok: false, status: resp.status }));
              if (!resp.ok) res = { ...(res || {}), ok: false, status: resp.status };
            }
          }
          if (!res || res.ok !== true) {
            const errMsg = res?.status === 403
              ? 'Chỉ Founder hoặc Phòng Sản phẩm có quyền mới được sửa Hiệu lực áp dụng.'
              : (res?.message || res?.error || 'Không thể lưu Hiệu lực áp dụng. Vui lòng thử lại.');
            statusEl.textContent = errMsg;
            btnConfirmSave.disabled = false;
            btnBackEdit.disabled = false;
            return;
          }
          const appliedPatch = {
            validFrom: res.validFrom || f,
            validTo: res.validTo || t,
            validPeriod: res.validPeriod || nextPeriod,
            validPeriodUpdatedBy: res.validPeriodUpdatedBy || effEmail,
            validPeriodUpdatedAt: res.validPeriodUpdatedAt || new Date().toISOString(),
            sheetSyncStatus: res.sheetSyncStatus || 'synced'
          };
          Object.assign(lt, appliedPatch);
          if (Array.isArray(state.siteContent.landtours)) {
            const target = state.siteContent.landtours.find((x) => x && x.id === lt.id);
            if (target && target !== lt) Object.assign(target, appliedPatch);
          }
          opts.onSiteContentUpdated?.(state.siteContent);
          closeDlg();
          renderLandtourDetail(rightPane, lt);
        } catch (err) {
          statusEl.textContent = 'Lỗi lưu Hiệu lực áp dụng: ' + (err?.message || 'Lỗi kết nối.');
          btnConfirmSave.disabled = false;
          btnBackEdit.disabled = false;
        }
      };

      refreshPreview();
      dlg.append(titleEl, subEl, formGrid, previewEl, statusEl, step1Btns, confirmBox);
      document.body.append(dlg);
      if (typeof dlg.showModal === 'function') {
        try { dlg.showModal(); } catch (_) { dlg.setAttribute('open', ''); }
      } else {
        dlg.setAttribute('open', '');
      }
    };

    const card = el('article', undefined, 'tt-lt-article');
    card.setAttribute('data-tt-scope', 'landtours');
    card.setAttribute('data-tt-entity-id', String(lt.id || ''));
    card.setAttribute('data-tt-slot', 'detail-card');
    card.append(
      tagSlot(el('p', [lt.kind === 'package' ? 'TOUR TRỌN GÓI' : 'LANDTOUR KHỞI HÀNH HẰNG NGÀY', lt.destination, lt.departure].filter(Boolean).join(' · '), 'tt-eyebrow-dark'), 'detail-badge'),
      tagSlot(el('h1', lt.title || 'Chương trình tour'), 'detail-title')
    );

    const validRow = tagSlot(el('div', undefined, 'tt-lt-valid-row'), 'detail-valid');
    validRow.setAttribute('data-tt-landtour-valid-row', '1');
    if (lt.sheetSyncStatus) validRow.setAttribute('data-tt-sheet-sync-status', String(lt.sheetSyncStatus));
    const validText = el('span', 'Hiệu lực áp dụng: ' + validInfo.display, 'p4note tt-lt-valid-text');
    validText.setAttribute('data-tt-landtour-valid-text', '1');
    validRow.append(validText);
    if (validInfo.isExpired) {
      const expBadge = el('span', 'Hết hiệu lực', 'tt-pill-red tt-lt-expired-badge');
      expBadge.setAttribute('data-tt-landtour-expired-badge', '1');
      validRow.append(expBadge);
    }
    if (canEditValidPeriod) {
      const editValidBtn = btn('Sửa hiệu lực', openValidPeriodEditor, 'action soft tt-lt-edit-valid-btn');
      editValidBtn.setAttribute('data-tt-edit-valid-period', '1');
      editValidBtn.setAttribute('aria-label', 'Sửa hiệu lực áp dụng');
      validRow.append(editValidBtn);
    }
    card.append(validRow);

    if (validInfo.isExpired) {
      const expAlert = el(
        'p',
        'Hết hiệu lực — Bảng giá này đã qua ngày kết thúc áp dụng. Hệ thống đã khóa chốt đơn theo giá cũ; anh/chị vẫn có thể xem thông tin và bấm "Hỏi Sales kiểm tra giá mới".',
        'p4note tt-lt-expired-alert'
      );
      expAlert.setAttribute('role', 'alert');
      expAlert.setAttribute('data-tt-landtour-expired-alert', '1');
      card.append(expAlert);
    }
    const ltDetailBlocks = normalizeCanonicalLandtourBlocks(lt);
    if (lt.shortDesc && !ltDetailBlocks.isCanonicalSource) card.append(tagSlot(el('p', lt.shortDesc), 'detail-desc'));

    const acts = el('div', undefined, 'tt-quick-actions');
    const ltPdfStatus = el('span', '', 'p4note');
    const btnLtPdf = tagSlot(btn('Xuất PDF', () => {
      const safeMarkup = Math.max(0, Number(state.markup || 0) || 0);
      const rows = (Array.isArray(lt.prices) ? lt.prices : []).map((r) => {
        const norm = resolveLandtourDisplayRow(r);
        return {
          label: norm.label,
          sellingPrice: norm.isFree ? 0 : (norm.retailPrice !== null && norm.retailPrice > 0 ? norm.retailPrice + safeMarkup : null),
          isFree: norm.isFree,
          unit: norm.unit
        };
      });
      const notes = [`Hiệu lực áp dụng: ${validInfo.display}`];
      if (validInfo.isExpired) {
        notes.push('Bảng giá đã hết hiệu lực — vui lòng liên hệ Sales kiểm tra giá mới trước khi đặt.');
      }
      const pdfBlocks = normalizeCanonicalLandtourBlocks(lt);
      if (lt.shortDesc && !pdfBlocks.isCanonicalSource) notes.push(lt.shortDesc);
      const pdfBlockOrder = pdfBlocks.isCanonicalSource
        ? [pdfBlocks.includes, pdfBlocks.excludes, pdfBlocks.notes]
        : [pdfBlocks.includes, pdfBlocks.excludes, pdfBlocks.childPolicy, pdfBlocks.surcharges, pdfBlocks.notes];
      for (const lines of pdfBlockOrder) {
        if (Array.isArray(lines) && lines.length) notes.push(...lines);
      }
      openGenericPdfExport({
        kind: 'landtour',
        title: lt.title || 'Chương trình tour',
        subtitle: [lt.destination, lt.departure].filter(Boolean).join(' · '),
        destination: lt.destination || '',
        validPeriod: validInfo.display,
        rows,
        notes,
        statusEl: ltPdfStatus
      });
    }, 'action soft'), 'detail-pdf-btn');
    btnLtPdf.setAttribute('data-tt-export-landtour-pdf', '1');
    const ltAskLabel = validInfo.isExpired ? 'Hỏi Sales kiểm tra giá mới' : 'Hỏi Sales / Đặt tour';
    const ltAskBtn = tagSlot(btn(ltAskLabel, () => openHubBookingModal({
      entryPoint: 'landtour',
      productTitle: '[Tour] ' + (lt.title || ''),
      stayDates: lt.departure || '',
      extraBody: [
        lt.destination ? `Điểm đến: ${lt.destination}` : '',
        lt.departure ? `Khởi hành: ${lt.departure}` : '',
        validInfo.isExpired ? `Lưu ý: Bảng giá hiệu lực "${validInfo.display}" đã hết hạn — nhờ Sales kiểm tra giá mới.` : ''
      ].filter(Boolean).join('\n')
    }, () => opts.onAskSales?.({ id: lt.id, hotelName: '[Tour] ' + lt.title, province: lt.destination || '' })), 'action p4primary'), 'card-ask');
    ltAskBtn.setAttribute('data-tt-booking-entry', 'landtour');
    if (validInfo.isExpired) ltAskBtn.setAttribute('data-tt-ask-sales-new-price', '1');
    // T28-M02 [2.1]: Secondary actions (Sao chép liên kết / PDF / Bài gửi khách) on LEFT, primary CTA (Hỏi Sales / Đặt tour) on RIGHT
    acts.append(
      tagSlot(btn('Sao chép liên kết', () => {
        const url = buildCanonicalProductUrl('landtours', lt.id) || location.href;
        opts.onCopy?.(url);
      }, 'action soft'), 'detail-link-btn'),
      btnLtPdf,
      tagSlot(btn('Tạo bài gửi khách', () => {
        const postTour = Array.isArray(lt.prices)
          ? { ...lt, prices: lt.prices.map(resolveLandtourDisplayRow) }
          : lt;
        openPostModal('Bài gửi khách · ' + lt.title, buildLandtourPostText(postTour, state.markup));
      }, 'action soft'), 'detail-post-btn')
    );
    const ltAddCartBtn = btn(validInfo.isExpired ? 'Đã khóa chốt đơn (Hết hiệu lực)' : 'Thêm giỏ hàng', () => {
      if (validInfo.isExpired) return;
      const prices = (lt.prices || []).map((p) => Number(p.agencyPrice || p.retailPrice || 0)).filter((n) => n > 0);
      const minP = prices.length ? Math.min(...prices) : null;
      const scopeKey = resolveServiceCartScopeKey(getEffectiveUser());
      addServiceToSharedCart({
        serviceType: 'landtour',
        productId: String(lt.id || ''),
        productName: lt.title || 'Landtour',
        roomOrVariant: lt.departure || '',
        validFrom: lt.validFrom || '',
        validTo: lt.validTo || '',
        qty: 1,
        paxSummary: '1 khách',
        unitPriceVnd: minP,
        totalVnd: minP,
        priceConfirmed: Boolean(minP && minP > 0),
        priceStatusLabel: minP ? '' : 'Cần Sales kiểm'
      }, { scopeKey });
      ltAddCartBtn.textContent = 'Đã thêm giỏ';
      setTimeout(() => { ltAddCartBtn.textContent = 'Thêm giỏ hàng'; }, 1400);
    }, 'action soft tt-add-to-cart-btn');
    ltAddCartBtn.setAttribute('data-tt-add-to-cart', 'landtour');
    if (validInfo.isExpired) {
      ltAddCartBtn.disabled = true;
      ltAddCartBtn.setAttribute('aria-disabled', 'true');
      ltAddCartBtn.setAttribute('data-tt-expired-locked', '1');
    }
    if (opts.canWriteContent?.()) {
      acts.append(tagSlot(btn('Sửa bài viết', () => opts.onOpenLandtourEditor?.(lt.id), 'action soft'), 'sec-admin-btn'));
    }
    acts.append(ltAddCartBtn, ltAskBtn);
    card.append(acts, ltPdfStatus);

    // T28-M02 IMG_05: Compact 2-row Cộng lãi/khách (Row 1: label + stepper - | 0đ | +; Row 2: 6 quick chips 0đ..+500k; NO duplicate /khách)
    const ltMarkupBar = el('div', undefined, 'tt-markup-bar tt-markup-compact tt-lt-markup-2row');
    ltMarkupBar.setAttribute('data-tt-lt-markup-bar', '1');
    const ltMkRow1 = el('div', undefined, 'tt-markup-row tt-lt-markup-row1');
    ltMkRow1.setAttribute('data-tt-lt-markup-row', '1');
    const ltMkLbl = el('strong', 'Cộng lãi/khách', 'tt-markup-lbl tt-lt-markup-lbl');
    ltMkLbl.setAttribute('data-tt-lt-markup-label', '1');

    const ltPresets = MARKUP_PRESETS_ROOM;
    const ltCmiHost = el('div', undefined, 'tt-markup-pills tt-markup-cmi-host tt-lt-markup-cmi-host');
    ltCmiHost.setAttribute('role', 'group');
    ltCmiHost.setAttribute('aria-label', 'Chọn hoặc nhập mức cộng lãi mỗi khách');
    const ltCmi = mountCurrencyMarkupInput(ltCmiHost, {
      value: state.markup || 0,
      presets: ltPresets,
      showPresets: true,
      placeholder: '0đ',
      ariaLabel: 'Cộng lãi mỗi khách',
      inputAttrs: { class: 'tt-markup-pill tt-markup-custom' },
      onChange: (nextVal) => {
        const val = Math.max(0, Number(nextVal || 0));
        state.markup = val;
        state.customMarkup = val > 0 ? String(Math.round(val / 1000)) : '';
        renderLandtourDetail(rightPane, lt);
      }
    });
    detachImg.push(() => ltCmi.destroy());

    const stepLandtourMarkup = (dir) => {
      const cur = Math.max(0, Number(state.markup || 0));
      let next = cur;
      if (dir > 0) {
        const higher = ltPresets.find((p) => p > cur);
        next = higher !== undefined ? higher : cur + 50000;
      } else {
        const lower = [...ltPresets].reverse().find((p) => p < cur);
        next = lower !== undefined ? lower : 0;
      }
      ltCmi.setValue(next, { silent: false });
    };
    const ltMkDec = btn('−', () => stepLandtourMarkup(-1), 'tt-tkv2-markup-step tt-lt-markup-step');
    ltMkDec.setAttribute('aria-label', 'Giảm mức cộng lãi');
    ltMkDec.setAttribute('data-tt-lt-markup-dec', '1');
    const ltMkInc = btn('+', () => stepLandtourMarkup(1), 'tt-tkv2-markup-step tt-lt-markup-step');
    ltMkInc.setAttribute('aria-label', 'Tăng mức cộng lãi');
    ltMkInc.setAttribute('data-tt-lt-markup-inc', '1');

    const ltMkCluster = el('div', undefined, 'tt-lt-markup-cluster');
    ltMkCluster.append(ltMkDec, ltCmiHost, ltMkInc);
    ltMkRow1.append(ltMkLbl, ltMkCluster);
    ltMarkupBar.append(ltMkRow1);

    const ltPresetsEl = ltCmiHost.querySelector('[data-tt-cmi-presets="1"]');
    if (ltPresetsEl) {
      ltPresetsEl.className = 'tt-cmi-presets tt-lt-markup-row2';
      ltPresetsEl.setAttribute('data-tt-lt-markup-row', '2');
      ltPresetsEl.style.display = 'grid';
      ltPresetsEl.style.gridTemplateColumns = 'repeat(6, minmax(0, 1fr))';
      ltPresetsEl.style.gap = '4px';
      ltPresetsEl.style.width = '100%';
      for (const chipBtn of ltPresetsEl.querySelectorAll('[data-cmi-chip]')) {
        const pVal = Number(chipBtn.getAttribute('data-cmi-chip') || 0);
        chipBtn.textContent = pVal <= 0 ? '0đ' : `+${Math.round(pVal / 1000)}k`;
      }
      ltMarkupBar.append(ltPresetsEl);
    }
    card.append(ltMarkupBar);

    const imgUrl = normalizeMediaUrl(lt.thumbnail);
    if (imgUrl) {
      const hero = tagSlot(el('img', undefined, 'tt-lt-hero'), 'detail-thumb');
      hero.src = imgUrl; hero.alt = lt.title || 'Landtour';
      card.append(hero);
    }

    if (Array.isArray(lt.prices) && lt.prices.length) {
      const safeMarkup = Math.max(0, Number(state.markup || 0) || 0);
      const w = el('div', undefined, 'p4scroll');
      const tbl = guardPrice(el('table', undefined, 'p4table tt-lt-price-table'));
      tbl.setAttribute('data-tt-lt-price-table-expanded', '1');
      const thead = el('thead'), hr = el('tr');
      for (const h of ['Đối tượng / Tùy chọn', 'Giá khách lẻ', 'Giá Đại lý / CTV', 'Đơn vị']) { const th = el('th', h); th.scope = 'col'; hr.append(th); }
      thead.append(hr); tbl.append(thead);
      const tb = el('tbody');
      for (const r of lt.prices) {
        const norm = resolveLandtourDisplayRow(r);
        const tr = el('tr');
        const retailVal = norm.isFree ? 0 : (norm.retailPrice !== null && norm.retailPrice > 0 ? norm.retailPrice + safeMarkup : 0);
        const agencyVal = norm.isFree ? 0 : (norm.agencyPrice !== null && norm.agencyPrice > 0 ? norm.agencyPrice : 0);
        const retailText = formatLandtourCellPrice(norm.retailPrice, { isFree: norm.isFree, markup: safeMarkup, missingLabel: 'Liên hệ' });
        const agencyText = formatLandtourCellPrice(norm.agencyPrice, { isFree: norm.isFree, markup: 0, missingLabel: 'Liên hệ' });
        const tdRetail = el('td', retailText, 'tt-price-cell tt-lt-retail-cell' + (norm.isFree ? ' tt-lt-free-cell' : ''));
        tdRetail.setAttribute('data-tt-lt-retail-price', String(retailVal));
        const tdAgency = el('td', agencyText, 'tt-lt-agency-cell' + (norm.isFree ? ' tt-lt-free-cell' : ''));
        tdAgency.setAttribute('data-tt-lt-agency-price', String(agencyVal));
        if (norm.isFree) {
          tdRetail.setAttribute('data-tt-lt-free', '1');
          tdAgency.setAttribute('data-tt-lt-free', '1');
        }
        const thLabel = el('th');
        thLabel.scope = 'row';
        thLabel.append(el('span', norm.label, 'tt-lt-row-label'));
        const condText = String(norm.condition || '').trim();
        if (condText && !norm.label.toLowerCase().includes(condText.toLowerCase())) {
          const condEl = el('span', condText, 'tt-lt-row-cond');
          condEl.setAttribute('data-tt-lt-row-cond', '1');
          thLabel.append(document.createTextNode(' '), condEl);
        }
        tr.append(
          thLabel,
          tdRetail,
          tdAgency,
          el('td', norm.unit, 'tt-lt-unit-cell')
        );
        tb.append(tr);
      }
      tbl.append(tb); w.append(tbl); card.append(w);
      enhanceDomTableAutoFit(tbl);
    }

    // Embedded 1:1 Google Doc / Itinerary Image Viewer open 100% by default immediately below Landtour rate table
    const docHost = el('div', undefined, 'tt-lt-doc-host');
    docHost.setAttribute('data-tt-lt-itinerary-host', '1');
    card.append(docHost);
    const ltSales = resolveHubSalesContext();
    mountLandtourDocViewer(docHost, lt, {
      gasExecUrl: opts.gasExecUrl || '',
      markup: state.markup,
      isExpired: validInfo.isExpired,
      useItineraryImage: opts.useItineraryImage !== false,
      quoteCode: ltSales.quoteCode,
      assignedSalesEmail: ltSales.assignedSalesEmail,
      activeSalesList: ltSales.activeSalesList,
      openBookingModal: opts.openBookingModal,
      onAskSales: opts.onAskSales
    });

    if (lt.contentHtml) {
      const rich = el('div', undefined, 'tt-lt-richtext');
      rich.innerHTML = sanitizeRichHtml(lt.contentHtml);
      card.append(rich);
    }

    const policyBlocks = normalizeCanonicalLandtourBlocks(lt);
    const tourPolWrap = el('div', undefined, 'tt-sheet-policies tt-tour-open-policies');
    tourPolWrap.setAttribute('data-tt-lt-policies-open', '1');
    const blockDefs = policyBlocks.isCanonicalSource
      ? [
          ['includes', 'GIÁ BAO GỒM', policyBlocks.includes],
          ['excludes', 'KHÔNG BAO GỒM', policyBlocks.excludes],
          ['notes', 'GHI CHÚ & LƯU Ý', policyBlocks.notes]
        ]
      : [
          ['includes', 'GIÁ BAO GỒM', policyBlocks.includes],
          ['excludes', 'KHÔNG BAO GỒM', policyBlocks.excludes],
          ['childPolicy', 'CHÍNH SÁCH TRẺ EM', policyBlocks.childPolicy],
          ['surcharges', 'PHỤ THU', policyBlocks.surcharges],
          ['notes', 'GHI CHÚ & LƯU Ý', policyBlocks.notes]
        ];
    for (const [blockKey, title, lines] of blockDefs) {
      if (!Array.isArray(lines) || !lines.length) continue;
      const bar = el('div', title, 'tt-sheet-sec-bar');
      bar.setAttribute('data-tt-lt-policy-block', blockKey);
      tourPolWrap.append(bar);
      const ul = el('ul', undefined, 'tt-sheet-sec-rows tt-policy-list');
      ul.setAttribute('data-tt-lt-policy-list', blockKey);
      for (const ln of lines) ul.append(el('li', ln));
      tourPolWrap.append(ul);
    }
    if (tourPolWrap.childElementCount) card.append(tourPolWrap);
    rightPane.append(card);
    hydratePaneOverrides(rightPane, 'landtours');
  }

  function createFavHeartSvg(liked) {
    const svgNs = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const path = document.createElementNS(svgNs, 'path');
    path.setAttribute('d', 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z');
    path.setAttribute('fill', liked ? 'currentColor' : 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', liked ? '1.8' : '2');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return { svg, path };
  }

  function expandCollapsedRatesIn(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return;
    for (const det of container.querySelectorAll('details')) {
      det.open = true;
    }
    for (const node of container.querySelectorAll('.collapsed, .is-collapsed, [data-collapsed="true"]')) {
      node.classList.remove('collapsed', 'is-collapsed');
      node.removeAttribute('data-collapsed');
      if (node.hidden) node.hidden = false;
    }
  }

  function scrollToHotelRatesAnchor(detailBody, scrollHost = null) {
    const runScroll = () => {
      const anchor = (detailBody && typeof detailBody.querySelector === 'function'
        ? detailBody.querySelector('#tt-hotel-rates-anchor, [data-hotel-rates-anchor="1"]')
        : null) || (typeof document !== 'undefined' ? document.getElementById('tt-hotel-rates-anchor') : null);
      if (!anchor) return;
      expandCollapsedRatesIn(detailBody || anchor.parentElement);
      const offset = measureFixedHeaderOffset();

      // If desktop split rightPane is the active inner scroll container, scroll it cleanly
      try {
        if (scrollHost && scrollHost.scrollHeight > scrollHost.clientHeight + 8 && typeof scrollHost.getBoundingClientRect === 'function' && typeof anchor.getBoundingClientRect === 'function') {
          const hostStyle = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
            ? window.getComputedStyle(scrollHost)
            : null;
          if (!hostStyle || hostStyle.overflowY === 'auto' || hostStyle.overflowY === 'scroll') {
            const hostRect = scrollHost.getBoundingClientRect();
            const anchorRect = anchor.getBoundingClientRect();
            const relTop = Math.max(0, Math.round(scrollHost.scrollTop + (anchorRect.top - hostRect.top) - 12));
            if (typeof scrollHost.scrollTo === 'function') {
              scrollHost.scrollTo({ top: relTop, behavior: 'smooth' });
            } else {
              scrollHost.scrollTop = relTop;
            }
          }
        }
      } catch (_) {}

      let scrolledByWindow = false;
      try {
        if (typeof window !== 'undefined' && typeof window.scrollTo === 'function' && typeof anchor.getBoundingClientRect === 'function') {
          const rect = anchor.getBoundingClientRect();
          const currentY = Number(window.scrollY ?? window.pageYOffset ?? document.documentElement?.scrollTop ?? 0) || 0;
          const targetTop = Math.max(0, Math.round(rect.top + currentY - offset));
          window.scrollTo({ top: targetTop, behavior: 'smooth' });
          scrolledByWindow = true;
        }
      } catch (_) {
        scrolledByWindow = false;
      }

      if (!scrolledByWindow && typeof anchor.scrollIntoView === 'function') {
        try {
          anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch (_) {
          try { anchor.scrollIntoView(true); } catch (_) {}
        }
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => runScroll());
    } else {
      runScroll();
    }
  }

  async function renderHotelDetail(rightPane, hotel, { scrollToRates = false } = {}) {
    const mySeq = ++detailRenderSeq;
    clearImgDetachers();
    preparePaneClear(rightPane);
    rightPane.replaceChildren();
    rightPane.setAttribute('data-tt-scope', 'hotel-detail');
    opts.ctvStore?.markHotelRead?.(hotel);
    const hm = state.siteContent.design?.hotelMedia?.[hotel.id] || {};
    const stopNote = stopAlertForHotel(hotel.id);
    const manualImgs = [...new Set([hm.thumbnail, ...(hm.gallery || [])].map(normalizeMediaUrl).filter(Boolean))];
    const hotelBonuses = matchingProductBonuses(state.siteContent.incentives, hotel.id);
    const isLiked = Boolean(opts.ctvStore?.isFavorite?.(hotel.id));

    const card = el('article', undefined, 'p4block tt-detail-card');
    card.setAttribute('data-tt-scope', 'hotel-detail');
    card.setAttribute('data-tt-entity-id', String(hotel.id || ''));
    card.setAttribute('data-tt-slot', 'detail-card');

    const header = el('div', undefined, 'tt-hd-top');
    header.append(tagSlot(el('p', [hotel.province || hotel.area, hotel.stars ? '★'.repeat(Math.min(5, hotel.stars)) : null].filter(Boolean).join(' · '), 'tt-eyebrow-dark'), 'detail-eyebrow'));
    const titleRow = el('div', undefined, 'tt-hd-title-row');
    const hdH1 = tagSlot(el('h1', hotel.fullHotelName || hotel.hotelName), 'sec-title');
    titleRow.append(hdH1);

    let favLiked = isLiked;
    const favBtn = tagSlot(btn(favLiked ? 'Đã yêu thích' : 'Yêu thích', null, favLiked ? 'tt-fav-btn tt-hotel-fav-legacy-row liked' : 'tt-fav-btn tt-hotel-fav-legacy-row'), 'fav-btn');
    favBtn.setAttribute('aria-pressed', String(favLiked));
    favBtn.setAttribute('data-tt-fav-legacy', '1');
    titleRow.append(favBtn);
    header.append(titleRow);

    const detailMembershipMap = getActiveSupplierMembershipMap();
    const badgeStrip = el('div', undefined, 'tt-hd-badges');
    for (const fb of resolveHotelFundBadges(hotel, detailMembershipMap)) {
      badgeStrip.append(createFundBadgePill(fb, true));
    }
    if (hotelBonuses.length) {
      badgeStrip.append(tagSlot(btn('Có thưởng thêm', () => openIncentiveDetailModal(hotel, hotelBonuses), 'tt-bonus-pill-btn'), 'badge-bonus'));
    }
    if (hm.bestSeller) badgeStrip.append(tagSlot(el('span', 'BEST SELLER', 'tt-pill-gold'), 'card-badge'));
    if (hm.isNew) badgeStrip.append(tagSlot(el('span', 'Mới cập nhật', 'tt-pill-green'), 'badge-new'));
    if (stopNote) badgeStrip.append(tagSlot(el('span', stopNote, 'tt-pill-red'), 'badge-stop'));
    if (badgeStrip.childElementCount) header.append(badgeStrip);

    const isVillaHotel = /\b(?:villa|biệt\s*thự)\b/i.test(hotel.hotelName || '');
    const startUnit = isVillaHotel ? 'VNĐ/villa/đêm' : 'VNĐ/phòng/đêm';
    const cachedDetail = state.detailCache.get(hotel.id) || null;
    const todayIso = todayVnIsoHub();
    const initialEval = cachedDetail
      ? computeUnifiedCardPrice(cachedDetail, todayIso)
      : ((Array.isArray(hotel.effectiveRateWindows) && hotel.effectiveRateWindows.length)
        ? computeUnifiedCardPrice(hotel, todayIso, { detailCache: state.detailCache })
        : null);
    const formatStartLabel = (ev) => {
      if (!ev) return 'Đang kiểm tra giá…';
      if (ev.status === 'ACTIVE' && Number.isSafeInteger(ev.amount)) {
        const mnLbl = formatCardMinNightsLabel(ev);
        return `Giá CTV từ ${shortMoney(ev.amount + state.markup)} ${startUnit}${mnLbl ? ` · ${mnLbl}` : ''}${state.markup > 0 ? ' (đã cộng ' + shortMoney(state.markup) + 'đ)' : ''}`;
      }
      if (ev.status === 'EXPIRED') return 'Giá cũ đã hết hạn · Liên hệ Sales';
      return 'Liên hệ Sales kiểm giá';
    };
    const formatShortStart = (ev) => {
      if (!ev) return 'Đang kiểm tra…';
      if (ev.status === 'ACTIVE' && Number.isSafeInteger(ev.amount)) {
        const mnLbl = formatCardMinNightsLabel(ev);
        return `${shortMoney(ev.amount + state.markup)} ${startUnit}${mnLbl ? ` · ${mnLbl}` : ''}`;
      }
      if (ev.status === 'EXPIRED') return 'Giá cũ đã hết hạn';
      return 'Liên hệ Sales';
    };
    const hdStartEl = guardPrice(el('p', formatStartLabel(initialEval), 'tt-hd-start'));
    const formatUpdatedStamp = (raw) => {
      if (!raw) return '';
      let dt = null;
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        dt = new Date(raw > 1e12 ? raw : raw * 1000);
      } else {
        const parsed = Date.parse(String(raw));
        if (Number.isFinite(parsed)) dt = new Date(parsed);
      }
      if (!dt || !Number.isFinite(dt.getTime())) return '';
      try {
        const parts = new Intl.DateTimeFormat('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
        }).formatToParts(dt);
        const get = (t) => parts.find(p => p.type === t)?.value || '';
        const d = get('day'), m = get('month'), hh = get('hour'), mm = get('minute');
        if (d && m && hh && mm) return `Cập nhật: ${d}/${m} • ${hh}:${mm}`;
      } catch (_) {}
      return `Cập nhật: ${viDate(dt.toISOString().slice(0, 10))}`;
    };
    const initialStamp = formatUpdatedStamp(cachedDetail?.updatedAt || hotel.updatedAt);
    const hdUpdatedEl = el('p', initialStamp, 'tt-hd-updated p4note');
    if (!initialStamp) hdUpdatedEl.hidden = true;
    header.append(hdStartEl, hdUpdatedEl);
    card.append(header);

    // v6.8.10 (#11): Unified Quick Action Row — Mobile single line: Hỏi phòng Sales | Thao tác khác | [Tim Yêu thích]
    const actionsRow = el('div', undefined, 'tt-quick-actions tt-quick-compact tt-hotel-actions-row');
    actionsRow.setAttribute('data-hotel-actions-row', '1');
    const btnClientQuote = btn('Tra kỳ nghỉ & Tạo báo giá', () => {
      const det = state.detailCache.get(hotel.id);
      const handoff = dispatchComboHandoff({ hotel, detail: det, openTarget: 'stay' });
      opts.onOpenClientQuote?.({
        hotel: { ...hotel, fullHotelName: det?.fullHotelName || hotel.fullHotelName || hotel.hotelName },
        detail: det,
        mediaDoc: state.mediaCache.get(hotel.id) || null,
        markup: state.markup,
        stayContext: handoff
      });
    }, 'action p4primary tt-desktop-quote-btn');
    tagSlot(btnClientQuote, 'quote-cta');
    const btnOpenCombo = btn('Tính Combo', () => {
      const det = state.detailCache.get(hotel.id);
      dispatchComboHandoff({ hotel, detail: det, openTarget: 'combo' });
    }, 'action soft tt-btn-combo-handoff');
    btnOpenCombo.setAttribute('data-tt-open-combo', '1');
    const hotelFundBadges = resolveHotelFundBadges(hotel, detailMembershipMap);
    const isCommitOrVoucherHotel = state.tab === 'voucher'
      || hotelFundBadges.some((b) => b.key === 'commit' || b.key === 'voucher');
    const hotelAskEntryPoint = isCommitOrVoucherHotel ? 'commit_voucher' : 'hotel';
    const btnAsk = tagSlot(btn('Hỏi phòng Sales', () => {
      const resolvedName = normalizeHotelPromoTextNfc(state.detailCache.get(hotel.id)?.fullHotelName || hotel.fullHotelName || hotel.hotelName);
      return openHubBookingModal({
        entryPoint: hotelAskEntryPoint,
        productTitle: resolvedName,
        extraBody: hotelFundBadges.length ? `Nhóm sản phẩm: ${hotelFundBadges.map((b) => b.label).join(' · ')}` : ''
      }, () => opts.onAskSales?.({ ...hotel, hotelName: resolvedName }));
    }, 'action soft tt-btn-ask-compact'), 'ask-cta');
    btnAsk.setAttribute('data-tt-booking-entry', hotelAskEntryPoint);

    const moreDet = el('details', undefined, 'tt-more-actions tt-more-wrap');
    const moreSum = tagSlot(el('summary', 'Thao tác khác', 'action soft tt-more-sum'), 'more-cta');
    const moreMenu = el('div', undefined, 'tt-more-menu tt-more-menu-right');
    const closeMore = () => { moreDet.open = false; };
    const btnMultiStay = btn('So sánh nhiều khách sạn theo ngày', () => {
      closeMore();
      const det = state.detailCache.get(hotel.id);
      dispatchComboHandoff({ hotel, detail: det, openTarget: 'stay' });
      opts.onGoStay?.(hotel.id);
    }, 'tt-more-item');
    const btnCompareHotel = btn('So sánh 2–3 khách sạn', () => {
      closeMore();
      if (!state.compareIds.includes(hotel.id) && state.compareIds.length < HOTEL_COMPARE_MAX) {
        state.compareIds = [...state.compareIds, hotel.id];
      }
      openHubCompareModal();
    }, 'tt-more-item');
    btnCompareHotel.setAttribute('data-tt-detail-compare', '1');
    const btnFb = btn('Đăng bài Facebook', () => {
      closeMore();
      const det = state.detailCache.get(hotel.id);
      const photos = [...(det?.albumPhotos || []), ...manualImgs.map(u => ({ url: u, thumb: u }))];
      opts.onOpenFbPost?.({ hotel: { ...hotel, fullHotelName: det?.fullHotelName || hotel.fullHotelName || hotel.hotelName }, detail: det, photos, markup: state.markup });
    }, 'tt-more-item');
    const btnShot = btn('Lưu ảnh bảng giá (PNG)', null, 'tt-more-item');
    const shotStat = el('span', '', 'p4note');
    const btnCond = btn('Điều kiện & phụ thu', () => {
      closeMore();
      if (state.detailView !== 'rates') { state.detailView = 'rates'; renderHotelDetail(rightPane, hotel, { scrollToRates: true }); return; }
      const target = card.querySelector('.tt-policies-anchor');
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 'tt-more-item');
    const btnLink = btn('Sao chép liên kết', () => {
      closeMore();
      const url = buildCanonicalProductUrl('hotel', hotel.id) || location.href;
      opts.onCopy?.(url);
    }, 'tt-more-item');
    const btnSupport = btn('Muốn Times làm gì cho bạn?', () => {
      closeMore();
      opts.onOpenSupport?.({ typeId: 'better_price', hotel });
    }, 'tt-more-item');
    moreMenu.append(btnShot, btnFb, btnCompareHotel, btnMultiStay, btnCond, btnLink, btnSupport);
    if (opts.canEditHotel?.()) {
      moreMenu.append(btn('Sửa giá & Thời gian đặt', () => {
        closeMore();
        opts.onEditHotel?.(state.detailCache.get(hotel.id) || hotel);
      }, 'tt-more-item'));
    }
    moreDet.append(moreSum, moreMenu);

    const favHeartBtn = el('button', undefined, favLiked ? 'action soft tt-btn-fav-heart is-liked liked' : 'action soft tt-btn-fav-heart');
    favHeartBtn.type = 'button';
    favHeartBtn.setAttribute('data-tt-fav-inline', '1');
    favHeartBtn.setAttribute('aria-pressed', String(favLiked));
    favHeartBtn.setAttribute('aria-label', favLiked ? 'Bỏ yêu thích' : 'Yêu thích');
    favHeartBtn.title = favLiked ? 'Bỏ yêu thích' : 'Yêu thích';
    const { svg: favHeartSvg, path: favHeartPath } = createFavHeartSvg(favLiked);
    favHeartBtn.append(favHeartSvg);

    const syncFavoriteUi = (nextLiked) => {
      favLiked = Boolean(nextLiked);
      favBtn.textContent = favLiked ? 'Đã yêu thích' : 'Yêu thích';
      favBtn.className = favLiked ? 'tt-fav-btn tt-hotel-fav-legacy-row liked' : 'tt-fav-btn tt-hotel-fav-legacy-row';
      favBtn.setAttribute('aria-pressed', String(favLiked));
      favHeartBtn.className = favLiked ? 'action soft tt-btn-fav-heart is-liked liked' : 'action soft tt-btn-fav-heart';
      favHeartBtn.setAttribute('aria-pressed', String(favLiked));
      favHeartBtn.setAttribute('aria-label', favLiked ? 'Bỏ yêu thích' : 'Yêu thích');
      favHeartBtn.title = favLiked ? 'Bỏ yêu thích' : 'Yêu thích';
      favHeartPath.setAttribute('fill', favLiked ? 'currentColor' : 'none');
      favHeartPath.setAttribute('stroke-width', favLiked ? '1.8' : '2');
    };
    const handleToggleFavorite = () => {
      opts.onToggleFavorite?.(hotel);
      const nextLiked = typeof opts.ctvStore?.isFavorite === 'function'
        ? Boolean(opts.ctvStore.isFavorite(hotel.id))
        : !favLiked;
      syncFavoriteUi(nextLiked);
    };
    favBtn.onclick = handleToggleFavorite;
    favHeartBtn.onclick = handleToggleFavorite;

    actionsRow.append(btnClientQuote, btnOpenCombo, btnAsk, moreDet, favHeartBtn);
    card.append(actionsRow, shotStat);

    const innerTabBar = el('div', undefined, 'tt-detail-tabs');
    innerTabBar.hidden = true;
    card.append(innerTabBar);

    const detailBody = el('div', undefined, 'tt-detail-programs');
    card.append(detailBody);

    // Sticky mobile bottom action bar (Price + "Tra kỳ nghỉ & Báo giá")
    const mobBar = el('div', undefined, 'tt-mobile-quote-bar');
    const mobLeft = el('div', undefined, 'tt-mqb-price');
    const mobPriceStrong = guardPrice(el('strong', formatShortStart(initialEval)));
    mobLeft.append(el('small', initialEval?.status === 'ACTIVE' ? 'Giá CTV từ' : 'Giá phòng'), mobPriceStrong);
    mobBar.append(
      mobLeft,
      btn('Tra kỳ nghỉ & Tạo báo giá', () => {
        const det = state.detailCache.get(hotel.id);
        const handoff = dispatchComboHandoff({ hotel, detail: det, openTarget: 'stay' });
        opts.onOpenClientQuote?.({
          hotel: { ...hotel, fullHotelName: det?.fullHotelName || hotel.fullHotelName || hotel.hotelName },
          detail: det,
          mediaDoc: state.mediaCache.get(hotel.id) || null,
          markup: state.markup,
          stayContext: handoff
        });
      }, 'action p4primary')
    );
    tagSlot(mobBar.lastElementChild, 'mob-quote-cta');
    card.append(mobBar);
    rightPane.append(card);
    hydratePaneOverrides(rightPane, 'hotel-detail', { notifyZones: false });

    let detailLoadFailed = false;
    let lastLoadError = null;

    const retryHotelDetail = () => {
      state.detailCache.delete(hotel.id);
      renderHotelDetail(rightPane, hotel, { scrollToRates: true });
    };

    const renderHotelErrorFallback = (container, err, onRetry) => {
      preparePaneClear(container);
      const errBox = el('div', undefined, 'p4block tt-render-error-fallback');
      errBox.id = 'tt-hotel-rates-anchor';
      errBox.setAttribute('data-hotel-rates-anchor', '1');
      const retryBtn = btn('Thử lại', onRetry, 'action p4primary');
      retryBtn.setAttribute('data-hotel-rates-retry', '1');
      errBox.append(
        el('p', 'Chưa tải được bảng giá', 'tt-err-title'),
        el('p', String(err?.message || 'Lỗi tải dữ liệu bảng giá. Vui lòng thử lại.'), 'p4note'),
        retryBtn
      );
      container.replaceChildren(errBox);
    };

    const handleOpenRatesTab = () => {
      const wasAlbum = state.detailView === 'album';
      state.detailView = 'rates';
      if (detailLoadFailed || (!state.detailCache.get(hotel.id) && detailBody.getAttribute('aria-busy') !== 'true')) {
        if (!detailBody.querySelector('.tt-render-error-fallback')) {
          renderHotelErrorFallback(detailBody, lastLoadError, retryHotelDetail);
        }
        scrollToHotelRatesAnchor(detailBody, rightPane);
        return;
      }
      if (wasAlbum) {
        renderHotelDetail(rightPane, hotel, { scrollToRates: true });
        return;
      }
      for (const tabBtn of innerTabBar.querySelectorAll('.tt-dtab')) {
        tabBtn.classList.toggle('active', tabBtn.getAttribute('data-tt-slot') === 'tab-rates');
      }
      expandCollapsedRatesIn(detailBody);
      scrollToHotelRatesAnchor(detailBody, rightPane);
    };

    const buildHotelViewContext = (hotelObj, fullObj, mediaDoc = null) => {
      const canManagePhotos = Boolean(opts.canManagePhotos?.());
      const canEditDirect = Boolean(opts.canEditHotel?.());
      const isStaffViewer = Boolean(opts.canViewPilotAllotment?.());
      const albumPhotos = resolveOrderedHotelPhotos({
        hm,
        mediaDoc,
        fallbackThumbnail: hotelObj.thumbnail || fullObj?.thumbnail || '',
        legacyAlbumPhotos: Array.isArray(fullObj?.albumPhotos) ? fullObj.albumPhotos : [],
        manualImgs,
        hotelName: hotelObj.hotelName || ''
      });
      const effectiveAlbumUrl = String(mediaDoc?.sourceUrl || fullObj?.albumUrl || '').trim();
      let mediaStatus = String(mediaDoc?.mediaStatus || hotelObj?.ms || '').trim();
      if (!mediaStatus) {
        if (albumPhotos.length > 0) mediaStatus = 'READY';
        else if (effectiveAlbumUrl && !/drive\.google\.com/i.test(effectiveAlbumUrl)) mediaStatus = 'EXTERNAL_WEB';
        else if (effectiveAlbumUrl) mediaStatus = 'DRIVE_EMPTY';
        else mediaStatus = 'NO_LINK';
      }
      if (albumPhotos.length > 0) mediaStatus = 'READY';
      const hasAlbum = albumPhotos.length > 0 || (mediaStatus === 'EXTERNAL_WEB' && Boolean(effectiveAlbumUrl)) || (canManagePhotos && Boolean(effectiveAlbumUrl));
      const updatedStamp = formatUpdatedStamp(fullObj?.updatedAt || hotelObj?.updatedAt);
      return {
        hotel: hotelObj,
        full: fullObj,
        mediaDoc,
        mediaStatus,
        effectiveAlbumUrl,
        canManagePhotos,
        canEditDirect,
        isStaffViewer,
        albumPhotos,
        hasAlbum,
        updatedStamp
      };
    };

    detailBody.setAttribute('aria-busy', 'true');
    let full = cachedDetail;
    let mediaDoc = null;
    try {
      const mediaPromise = typeof opts.loadMedia === 'function'
        ? Promise.resolve(opts.loadMedia(hotel.id)).catch(() => null)
        : Promise.resolve(null);
      if (!full) {
        detailBody.append(el('p', 'Đang tải…', 'p4note'));
        const detailPromise = opts.runWithLoader
          ? opts.runWithLoader(() => opts.loadDetail(hotel.id), 'Đang tải bảng giá…')
          : opts.loadDetail(hotel.id);
        [full, mediaDoc] = await Promise.all([detailPromise, mediaPromise]);
        if (full) state.detailCache.set(hotel.id, full);
        if (mediaDoc) state.mediaCache.set(hotel.id, mediaDoc);
        if (mySeq !== detailRenderSeq || state.selectedId !== hotel.id) return;
      } else {
        mediaDoc = await mediaPromise;
        if (mediaDoc) state.mediaCache.set(hotel.id, mediaDoc);
        if (mySeq !== detailRenderSeq || state.selectedId !== hotel.id) return;
      }
      if (!full || typeof full !== 'object') throw Error('EMPTY_HOTEL_DETAIL');

      const effectiveMediaDoc = mediaDoc || state.mediaCache.get(hotel.id) || null;
      const viewCtx = buildHotelViewContext(hotel, full, effectiveMediaDoc);
      const mergedHotelPhotoMeta = mergeHotelPhotoMeta(hm, effectiveMediaDoc);
      const { canManagePhotos, isStaffViewer, albumPhotos, hasAlbum, mediaStatus, effectiveAlbumUrl, updatedStamp } = viewCtx;

      const normalizedFullHotelName = normalizeHotelPromoTextNfc(full.fullHotelName || '');
      if (normalizedFullHotelName && normalizedFullHotelName !== hdH1.textContent) {
        hdH1.textContent = normalizedFullHotelName;
      }
      const verifiedEval = computeUnifiedCardPrice(full, todayIso, { skipMemo: true });
      const verifiedMin = verifiedEval.status === 'ACTIVE' ? verifiedEval.amount : null;
      if (verifiedMin !== hotel.minPrice) hotel.minPrice = verifiedMin;
      UNIFIED_CARD_PRICE_MEMO.delete(hotel);
      hdStartEl.textContent = formatStartLabel(verifiedEval);
      mobPriceStrong.textContent = formatShortStart(verifiedEval);
      if (mobLeft.firstChild) mobLeft.firstChild.textContent = verifiedEval.status === 'ACTIVE' ? 'Giá CTV từ' : 'Giá phòng';
      if (updatedStamp) {
        hdUpdatedEl.textContent = updatedStamp;
        hdUpdatedEl.hidden = false;
      }

    const readAndCompressImage = (file) => new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onerror = () => reject(Error('READ_FAIL'));
      fr.onload = () => {
        const rawUrl = String(fr.result || '');
        const mimeLower = String(file.type || '').toLowerCase();
        if (!mimeLower.startsWith('image/') || mimeLower === 'image/gif') { resolve(rawUrl); return; }
        if (mimeLower === 'image/webp' && rawUrl.length <= 1400000) { resolve(rawUrl); return; }
        const img = new Image();
        img.onload = () => {
          const maxDim = 1600;
          const sc = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(img.width * sc));
          cv.height = Math.max(1, Math.round(img.height * sc));
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          const webpUrl = cv.toDataURL('image/webp', 0.84);
          if (webpUrl && webpUrl.startsWith('data:image/webp')) {
            resolve(webpUrl);
          } else {
            resolve(cv.toDataURL('image/jpeg', 0.86));
          }
        };
        img.onerror = () => resolve(rawUrl);
        img.src = rawUrl;
      };
      fr.readAsDataURL(file);
    });

    const openHotelPhotoEditorModal = (hotelObj, fullObj, currentList) => {
      const prevDlg = document.getElementById('tt-photo-mgr-dialog');
      if (prevDlg) prevDlg.remove();
      const dlg = el('dialog', undefined, 'compare-dialog tt-photo-mgr-dialog');
      dlg.id = 'tt-photo-mgr-dialog';
      const hd = el('header', undefined, 'dialog-head');
      hd.append(el('h2', `Sửa ảnh khách sạn — ${hotelObj.hotelName}`));
      const closeBtn = btn('Đóng', () => dlg.close(), 'action soft');
      hd.append(closeBtn);
      dlg.append(hd);

      const body = el('div', undefined, 'compare-body tt-photo-mgr-body');
      let working = currentList.map(p => ({ ...p }));
      const hmInit = state.siteContent.design?.hotelMedia?.[hotelObj.id] || {};
      const mediaDocInit = state.mediaCache.get(hotelObj.id) || effectiveMediaDoc || null;
      const initialFirstUrl = normalizeMediaUrl(working[0]?.url || '') || String(working[0]?.url || '').trim();
      let initialFirstKey = canonicalPhotoDedupeKey(initialFirstUrl);
      let draftCardThumbUrl = normalizeMediaUrl(hmInit.cardThumbUrl || mediaDocInit?.cardThumbUrl || hotelObj.cardThumbUrl || '') || '';
      let cardThumbExplicitlyEdited = false;
      const legacyCoverFocal = normalizeCoverFocal({
        coverFit: hmInit.coverFit || mediaDocInit?.coverFit,
        coverPosition: hmInit.coverPosition || mediaDocInit?.coverPosition
      });
      const draftPhotoMeta = {};
      const mergedInitMeta = mergeHotelPhotoMeta(hmInit, mediaDocInit);
      for (const [k, v] of Object.entries(mergedInitMeta)) {
        if (v && typeof v === 'object') {
          const cleanLabel = String(v.roomLabel || '').trim();
          const isVerified = v.roomLabelVerified === true;
          const cleanFit = v.fit ? (String(v.fit).toLowerCase() === 'contain' ? 'contain' : 'cover') : '';
          const cleanPos = String(v.position || '').trim();
          const hasCustomCrop = Boolean((cleanFit && cleanFit !== 'cover') || (cleanPos && cleanPos !== '50% 50%'));
          if (cleanLabel || isVerified || hasCustomCrop) {
            draftPhotoMeta[k] = {
              ...(cleanLabel ? { roomLabel: cleanLabel } : {}),
              ...(isVerified ? { roomLabelVerified: true } : {}),
              ...(hasCustomCrop ? { fit: cleanFit || 'cover', position: cleanPos || '50% 50%' } : {})
            };
          }
        }
      }
      // Bind any legacy hotel-level non-default crop strictly to the initial cover photo's key (never to index 0!)
      if (initialFirstUrl && initialFirstKey && (legacyCoverFocal.coverFit !== 'cover' || legacyCoverFocal.coverPosition !== '50% 50%')) {
        const initCoverMeta = findPhotoMetaEntry(draftPhotoMeta, initialFirstUrl);
        if (!initCoverMeta.fit && !initCoverMeta.position) {
          const mk = normalizePhotoMetaKey(initialFirstUrl);
          draftPhotoMeta[mk] = {
            ...(draftPhotoMeta[mk] || {}),
            fit: legacyCoverFocal.coverFit,
            position: legacyCoverFocal.coverPosition
          };
        }
      }

      const readDraftMeta = (url) => findPhotoMetaEntry(draftPhotoMeta, url);
      const writeDraftMeta = (url, nextMeta) => {
        const key = normalizePhotoMetaKey(url);
        if (!key) return;
        const prev = findPhotoMetaEntry(draftPhotoMeta, url) || {};
        // Remove any legacy duplicate key pointing to the same photo
        for (const existingKey of Object.keys(draftPhotoMeta)) {
          if (existingKey !== key && normalizePhotoMetaKey(existingKey) === key) {
            delete draftPhotoMeta[existingKey];
          }
        }
        const label = nextMeta?.roomLabel !== undefined
          ? String(nextMeta.roomLabel || '').trim()
          : String(prev.roomLabel || '').trim();
        const verified = nextMeta?.roomLabelVerified !== undefined
          ? nextMeta.roomLabelVerified === true
          : prev.roomLabelVerified === true;
        const fit = nextMeta?.fit !== undefined
          ? (String(nextMeta.fit || '').toLowerCase() === 'contain' ? 'contain' : 'cover')
          : (prev.fit || '');
        const position = nextMeta?.position !== undefined
          ? String(nextMeta.position || '').trim()
          : String(prev.position || '').trim();
        const hasCustomCrop = Boolean((fit && fit !== 'cover') || (position && position !== '50% 50%'));
        if (!label && !verified && !hasCustomCrop) {
          delete draftPhotoMeta[key];
        } else {
          draftPhotoMeta[key] = {
            ...(label ? { roomLabel: label } : {}),
            ...(verified ? { roomLabelVerified: true } : {}),
            ...(hasCustomCrop ? { fit: fit || 'cover', position: position || '50% 50%' } : {})
          };
        }
      };

      const getActiveCoverFocal = () => {
        const coverUrl = working[0]?.url || working[0]?.thumb || '';
        if (!coverUrl) return normalizeCoverFocal({});
        const m = readDraftMeta(coverUrl);
        if (m && (m.fit || m.position)) {
          return normalizeCoverFocal({ coverFit: m.fit, coverPosition: m.position });
        }
        return normalizeCoverFocal({});
      };

      const setActiveCoverFocal = (nextFocal) => {
        const normalized = normalizeCoverFocal(nextFocal);
        focal = normalized;
        const coverUrl = working[0]?.url || working[0]?.thumb || '';
        if (coverUrl) {
          writeDraftMeta(coverUrl, {
            fit: normalized.coverFit,
            position: normalized.coverPosition
          });
        }
      };

      let focal = getActiveCoverFocal();
      const sessionNewKeys = new Set();

      const resolveEffectiveCardThumbForDraft = (orderedList = []) => {
        const firstUrl = (Array.isArray(orderedList) && orderedList[0]) ? String(orderedList[0]).trim() : '';
        const firstKey = canonicalPhotoDedupeKey(firstUrl);
        if (!cardThumbExplicitlyEdited && firstUrl && firstKey && firstKey !== initialFirstKey) {
          return firstUrl;
        }
        const cleanDraft = normalizeMediaUrl(draftCardThumbUrl) || String(draftCardThumbUrl || '').trim();
        return /^https?:\/\//i.test(cleanDraft) ? cleanDraft : '';
      };

      const buildEntryPatch = () => {
        const orderedUrls = dedupePhotoUrls(working.map(x => x.url))
          .filter((u) => /^https?:\/\//i.test(u));
        const cleanMeta = {};
        for (const u of orderedUrls) {
          const entry = readDraftMeta(u);
          const cleanLabel = String(entry.roomLabel || '').trim();
          const cleanFit = entry.fit ? (String(entry.fit).toLowerCase() === 'contain' ? 'contain' : 'cover') : '';
          const cleanPos = String(entry.position || '').trim();
          const hasCustomCrop = Boolean((cleanFit && cleanFit !== 'cover') || (cleanPos && cleanPos !== '50% 50%'));
          if (cleanLabel || hasCustomCrop) {
            cleanMeta[canonicalPhotoDedupeKey(u) || u] = {
              ...(cleanLabel ? { roomLabel: cleanLabel } : {}),
              ...(cleanLabel && entry.roomLabelVerified === true ? { roomLabelVerified: true } : {}),
              ...(hasCustomCrop ? { fit: cleanFit || 'cover', position: cleanPos || '50% 50%' } : {})
            };
          }
        }
        const activeCoverFocal = getActiveCoverFocal();
        focal = activeCoverFocal;
        const effectiveCardThumb = resolveEffectiveCardThumbForDraft(orderedUrls);
        return {
          orderedUrls,
          thumbnail: orderedUrls[0] || '',
          cardThumbUrl: effectiveCardThumb,
          coverFit: activeCoverFocal.coverFit,
          coverPosition: activeCoverFocal.coverPosition,
          photoMeta: cleanMeta
        };
      };

      const commitLocalHotelMedia = (entryPatch) => {
        if (!entryPatch || typeof entryPatch !== 'object') return;
        state.siteContent.design ||= {};
        state.siteContent.design.hotelMedia ||= {};
        const prevEntry = state.siteContent.design.hotelMedia[hotelObj.id] || {};
        state.siteContent.design.hotelMedia[hotelObj.id] = {
          ...prevEntry,
          ...entryPatch
        };
        const prevMedia = state.mediaCache.get(hotelObj.id) || mediaDocInit || null;
        const nextMediaDoc = {
          ...(prevMedia && typeof prevMedia === 'object' ? prevMedia : { hotelId: hotelObj.id }),
          ...(Array.isArray(entryPatch.orderedUrls) ? { orderedUrls: entryPatch.orderedUrls.slice() } : {}),
          ...(entryPatch.photoMeta && typeof entryPatch.photoMeta === 'object' ? { photoMeta: { ...entryPatch.photoMeta } } : {}),
          ...(entryPatch.cardThumbUrl !== undefined ? { cardThumbUrl: entryPatch.cardThumbUrl } : {}),
          ...(entryPatch.thumbnail !== undefined ? { thumbnail: entryPatch.thumbnail } : {}),
          ...(entryPatch.coverFit !== undefined ? { coverFit: entryPatch.coverFit } : {}),
          ...(entryPatch.coverPosition !== undefined ? { coverPosition: entryPatch.coverPosition } : {}),
          ...(entryPatch.mediaRev ? { mediaRev: String(entryPatch.mediaRev) } : {})
        };
        state.mediaCache.set(hotelObj.id, nextMediaDoc);

        const listHit = state.hotels.find(x => x.id === hotelObj.id);
        if (entryPatch.thumbnail) {
          hotelObj.thumbnail = entryPatch.thumbnail;
          if (listHit) listHit.thumbnail = entryPatch.thumbnail;
        }
        if (entryPatch.cardThumbUrl !== undefined) {
          hotelObj.cardThumbUrl = entryPatch.cardThumbUrl;
          if (listHit) listHit.cardThumbUrl = entryPatch.cardThumbUrl;
        }
        if (entryPatch.mediaRev) {
          hotelObj.mh = String(entryPatch.mediaRev);
          if (listHit) listHit.mh = String(entryPatch.mediaRev);
        }
      };

      const formatMediaSaveError = (err) => {
        const code = String(err?.code || err?.message || '').trim();
        const status = Number(err?.status || 0);
        if (status === 409 || /DESIGN_CAS_CONFLICT/i.test(code)) {
          return 'Dữ liệu vừa được người khác cập nhật cùng lúc (409). Vui lòng bấm Lưu thứ tự ảnh để thử lại.';
        }
        if (status === 413 || /PAYLOAD_TOO_LARGE/i.test(code)) {
          return 'Gói dữ liệu ảnh vượt giới hạn máy chủ (413). Vui lòng rút gọn nhãn phòng hoặc bớt ảnh dư và thử lại.';
        }
        if (/BASE64_FORBIDDEN/i.test(code)) {
          return 'Phát hiện dữ liệu ảnh nội tuyến không hợp lệ (BASE64_FORBIDDEN).';
        }
        return String(err?.message || 'Lỗi kết nối.');
      };

      const assertSaveConfirmed = (savedRes) => {
        if (savedRes === false || (savedRes && typeof savedRes === 'object' && savedRes.ok === false)) {
          throw Object.assign(
            Error(savedRes?.message || savedRes?.error || 'Máy chủ chưa xác nhận lưu thành công.'),
            { status: Number(savedRes?.status || 0), code: String(savedRes?.error || '') }
          );
        }
      };

      const measureJsonPayloadBytes = (obj) => {
        const str = JSON.stringify(obj || {});
        try {
          if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).length;
        } catch (_) {}
        return str.length;
      };

      const stat = el('p', '', 'p4note');
      stat.setAttribute('role', 'status');

      const topBar = el('div', undefined, 'tt-pm-topbar');
      const fileIn = el('input');
      fileIn.type = 'file';
      fileIn.accept = 'image/*';
      fileIn.multiple = true;
      fileIn.hidden = true;
      const uploadBtn = btn('Thêm ảnh từ máy', () => fileIn.click(), 'action p4primary');
      const aiBtn = btn('Tìm ảnh AI (0đ)', () => {
        dlg.close();
        opts.onOpenAiPhotoHelper?.({
          hotel: { ...hotelObj, website: fullObj.website || hotelObj.website || '', address: fullObj.address || hotelObj.address || '' },
          currentCount: working.length,
          currentPhotos: working.map(x => ({ ...x })),
          existingAlbumUrl: fullObj.albumUrl || ''
        });
      }, 'action soft');

      let isMediaMutationInFlight = false;
      let driveImportBtn = null;
      let changeCardThumbBtn = null;
      const setMediaMutationBusy = (busy) => {
        isMediaMutationInFlight = Boolean(busy);
        saveOrderBtn.disabled = isMediaMutationInFlight;
        uploadBtn.disabled = isMediaMutationInFlight;
        if (driveImportBtn) driveImportBtn.disabled = isMediaMutationInFlight;
        if (changeCardThumbBtn) changeCardThumbBtn.disabled = isMediaMutationInFlight;
        for (const b of dlg.querySelectorAll('.tt-pm-del')) {
          b.disabled = isMediaMutationInFlight;
        }
      };

      const saveOrderBtn = btn('Lưu thứ tự ảnh', async () => {
        if (typeof opts.onSaveHotelPhotoOrder !== 'function') return;
        if (isMediaMutationInFlight) return;
        setMediaMutationBusy(true);
        stat.textContent = 'Đang lưu thứ tự ảnh, tâm ảnh bìa & nhãn phòng lên Web…';
        try {
          const entryPatch = buildEntryPatch();
          const payloadBytes = measureJsonPayloadBytes({ hotelId: hotelObj.id, ...entryPatch });
          if (payloadBytes > 262_144) {
            throw Object.assign(
              Error(`Gói dữ liệu vượt giới hạn 256 KB (${Math.round(payloadBytes / 1024)} KB).`),
              { status: 413, code: 'PAYLOAD_TOO_LARGE' }
            );
          }
          const savedRes = await opts.onSaveHotelPhotoOrder(hotelObj.id, entryPatch);
          assertSaveConfirmed(savedRes);
          const mergedPatch = savedRes && typeof savedRes === 'object'
            ? { ...entryPatch, ...(savedRes.mediaRev ? { mediaRev: String(savedRes.mediaRev) } : {}) }
            : entryPatch;
          draftCardThumbUrl = mergedPatch.cardThumbUrl || '';
          initialFirstKey = canonicalPhotoDedupeKey(mergedPatch.orderedUrls?.[0] || '');
          commitLocalHotelMedia(mergedPatch);
          stat.textContent = 'Đã lưu thứ tự ảnh và cài đặt hiển thị.';
          draw();
          dlg.close();
        } catch (err) {
          // Mục 16 + T24-M01: Giữ nguyên 100% trạng thái đang chỉnh trên màn hình nếu mạng/server lỗi để lưu lại ngay
          stat.textContent = 'Chưa lưu được thứ tự ảnh: ' + formatMediaSaveError(err) + ' (Các thay đổi của bạn vẫn được giữ nguyên — bấm Lưu thứ tự ảnh để thử lại.)';
        } finally {
          setMediaMutationBusy(false);
        }
      }, 'action p4primary');
      topBar.append(fileIn, uploadBtn, aiBtn, saveOrderBtn);

      // v6.8.32: Direct Drive / HTTPS image import into Cloudflare R2 right inside Hotel Photo Editor
      const driveImportBar = el('div', undefined, 'p4controls tt-pm-drive-import');
      driveImportBar.style.marginTop = '8px';
      const driveLinkIn = el('input');
      driveLinkIn.type = 'url';
      driveLinkIn.placeholder = 'Dán link file ảnh Google Drive hoặc link ảnh HTTPS để nhập trực tiếp vào kho R2…';
      driveLinkIn.setAttribute('data-tt-pm-drive-input', '1');
      driveLinkIn.style.flex = '1';
      driveLinkIn.style.minWidth = '240px';
      driveImportBtn = btn('Nhập link Drive vào R2', async () => {
        if (isMediaMutationInFlight) return;
        const rawLink = String(driveLinkIn.value || '').trim();
        if (!rawLink) {
          stat.textContent = 'Vui lòng dán đường dẫn file ảnh Google Drive hoặc HTTPS.';
          return;
        }
        setMediaMutationBusy(true);
        stat.textContent = 'Đang kéo ảnh từ Google Drive / HTTPS lưu vào Cloudflare R2…';
        try {
          const imported = await importDriveImageToMedia(rawLink, {
            folder: `hotels_${String(hotelObj.id || '').slice(0, 12) || 'misc'}`,
            fileName: hotelObj.hotelName || 'hotel',
            getAdminToken: opts.getAdminToken
          });
          const importedUrl = imported?.url || '';
          if (!importedUrl) throw new Error('Không nhận được đường dẫn ảnh R2 sau khi nhập.');
          const prevWorkingBeforeDrive = working.slice();
          const aKey = canonicalPhotoDedupeKey(importedUrl);
          const newDriveItem = {
            id: imported.key || importedUrl,
            url: importedUrl,
            thumb: importedUrl,
            name: imported.driveId ? `Drive ${imported.driveId.slice(0, 8)}` : 'Ảnh nhập R2',
            group: 'Ảnh nhập R2'
          };
          // M22: Prepend newly imported Drive/URL photo to TOP (#1), preserving relative order of old photos
          working = [
            newDriveItem,
            ...working.filter((w) => !aKey || canonicalPhotoDedupeKey(w.url || w.id) !== aKey)
          ];
          if (aKey) sessionNewKeys.add(aKey);
          const entryPatch = buildEntryPatch();
          if (typeof opts.onSaveHotelPhotoOrder === 'function') {
            try {
              const savedRes = await opts.onSaveHotelPhotoOrder(hotelObj.id, entryPatch);
              assertSaveConfirmed(savedRes);
              const mergedPatch = savedRes && typeof savedRes === 'object'
                ? { ...entryPatch, ...(savedRes.mediaRev ? { mediaRev: String(savedRes.mediaRev) } : {}) }
                : entryPatch;
              draftCardThumbUrl = mergedPatch.cardThumbUrl || '';
              initialFirstKey = canonicalPhotoDedupeKey(mergedPatch.orderedUrls?.[0] || '');
              commitLocalHotelMedia(mergedPatch);
            } catch (saveErr) {
              working = prevWorkingBeforeDrive;
              if (aKey) sessionNewKeys.delete(aKey);
              throw saveErr;
            }
          }
          driveLinkIn.value = '';
          stat.textContent = `Đã nhập ảnh từ Drive vào Cloudflare R2 (${Math.round((imported.byteSize || 0) / 1024)} KB) và đưa lên vị trí đầu (#1) của Album.`;
          drawGrid();
          scrollPhotoListToTop();
          renderHotelDetail(rightPane, hotelObj);
        } catch (err) {
          stat.textContent = 'Chưa nhập được ảnh Drive: ' + localizeMediaError(err?.message || err?.code || '', Number(err?.status || 0));
        } finally {
          setMediaMutationBusy(false);
        }
      }, 'action soft');
      driveImportBtn.setAttribute('data-tt-pm-drive-import-btn', '1');
      driveImportBar.append(driveLinkIn, driveImportBtn);
      topBar.append(driveImportBar);

      // Mobile Preview 2 Frames + Cover Focal Point Controls
      const previewSec = el('section', undefined, 'tt-pm-preview-section');
      previewSec.setAttribute('data-tt-mobile-preview', '1');
      const previewHead = el('div', undefined, 'tt-pm-preview-head');
      previewHead.append(
        el('strong', 'Xem trước hiển thị Mobile (cập nhật tức thì) & Chỉnh khung Ảnh Bìa #1'),
        el('small', 'Tùy chỉnh cắt khung chỉ áp dụng cho thẻ danh sách & ô bìa #1; khi CTV bấm phóng to Lightbox vẫn giữ nguyên ảnh gốc không cắt.', 'p4note')
      );
      const previewGrid = el('div', undefined, 'tt-pm-prev-grid');
      const prevCardHost = el('div', undefined, 'tt-pm-prev-card-frame');
      prevCardHost.setAttribute('data-tt-mobile-preview-card', '1');
      const prevBentoHost = el('div', undefined, 'tt-pm-prev-bento-frame');
      prevBentoHost.setAttribute('data-tt-mobile-preview-bento', '1');

      // Mục #7: Separate square "Ảnh nhỏ trên thẻ" preview + "Thay ảnh" button (does NOT overwrite cover or album order)
      const cardThumbSection = el('div', undefined, 'tt-pm-cardthumb-box');
      cardThumbSection.setAttribute('data-tt-card-thumb-editor', '1');
      const cardThumbHead = el('div', undefined, 'tt-pm-cardthumb-head');
      cardThumbHead.append(
        el('strong', 'Ảnh nhỏ trên thẻ'),
        el('small', 'Hiển thị riêng trên danh sách khách sạn (khung vuông). Không làm đổi ảnh bìa #1 hay thứ tự album.', 'p4note')
      );
      const cardThumbRow = el('div', undefined, 'tt-pm-cardthumb-row');
      const cardThumbSquare = el('div', undefined, 'tt-pm-cardthumb-square');
      cardThumbSquare.setAttribute('data-tt-card-thumb-preview', '1');
      const cardThumbFileIn = el('input');
      cardThumbFileIn.type = 'file';
      cardThumbFileIn.accept = 'image/*';
      cardThumbFileIn.hidden = true;
      const cardThumbPicker = el('div', undefined, 'tt-pm-cardthumb-picker');
      cardThumbPicker.hidden = true;
      const cardThumbStatus = el('p', '', 'p4note');

      const saveCardThumbOnly = async (nextUrl) => {
        if (isMediaMutationInFlight) return;
        const cleanUrl = normalizeMediaUrl(nextUrl) || String(nextUrl || '').trim();
        const prevCardThumb = draftCardThumbUrl;
        const prevExplicit = cardThumbExplicitlyEdited;
        cardThumbExplicitlyEdited = true;
        draftCardThumbUrl = cleanUrl;
        renderCardThumbPreview();
        renderMobilePreview();
        if (typeof opts.onSaveHotelPhotoOrder !== 'function') return;
        setMediaMutationBusy(true);
        cardThumbStatus.textContent = 'Đang lưu ảnh nhỏ trên thẻ…';
        try {
          const savedRes = await opts.onSaveHotelPhotoOrder(hotelObj.id, { cardThumbUrl: cleanUrl });
          assertSaveConfirmed(savedRes);
          commitLocalHotelMedia({
            cardThumbUrl: cleanUrl,
            ...(savedRes?.mediaRev ? { mediaRev: String(savedRes.mediaRev) } : {})
          });
          cardThumbStatus.textContent = cleanUrl ? 'Đã lưu ảnh nhỏ trên thẻ (không đổi ảnh bìa).' : 'Đã khôi phục về ảnh bìa mặc định.';
        } catch (err) {
          draftCardThumbUrl = prevCardThumb;
          cardThumbExplicitlyEdited = prevExplicit;
          renderCardThumbPreview();
          renderMobilePreview();
          cardThumbStatus.textContent = 'Chưa lưu được ảnh nhỏ: ' + formatMediaSaveError(err);
        } finally {
          setMediaMutationBusy(false);
        }
      };

      const renderCardThumbPreview = () => {
        cardThumbSquare.replaceChildren();
        const firstDraftUrl = normalizeMediaUrl(working[0]?.url || working[0]?.thumb || '') || String(working[0]?.url || working[0]?.thumb || '').trim();
        const effectiveUrl = resolveEffectiveCardThumbForDraft([firstDraftUrl]) || firstDraftUrl;
        if (effectiveUrl) {
          const im = el('img');
          im.src = effectiveUrl;
          im.alt = 'Ảnh nhỏ trên thẻ';
          cardThumbSquare.append(im);
        } else {
          cardThumbSquare.append(el('span', hotelObj.stars ? hotelObj.stars + '★' : 'TT'));
        }
      };

      const renderCardThumbPicker = () => {
        cardThumbPicker.replaceChildren();
        const pkHead = el('div', undefined, 'tt-pm-cardthumb-pk-acts');
        pkHead.append(
          btn('Tải ảnh mới từ máy', () => cardThumbFileIn.click(), 'action p4primary'),
          btn('Dùng ảnh bìa mặc định', () => { cardThumbPicker.hidden = true; saveCardThumbOnly(''); }, 'action soft'),
          btn('Đóng chọn', () => { cardThumbPicker.hidden = true; }, 'action soft')
        );
        cardThumbPicker.append(pkHead);
        const pkGrid = el('div', undefined, 'tt-pm-cardthumb-pk-grid');
        working.forEach((p, idx) => {
          const pickBtn = el('button', undefined, 'tt-pm-cardthumb-pk-item');
          pickBtn.type = 'button';
          pickBtn.setAttribute('data-tt-pick-card-thumb', String(idx));
          const im = el('img');
          im.src = p.thumb || p.url;
          im.alt = `Chọn ảnh #${idx + 1}`;
          pickBtn.append(im);
          pickBtn.onclick = () => {
            cardThumbPicker.hidden = true;
            saveCardThumbOnly(p.url || p.thumb);
          };
          pkGrid.append(pickBtn);
        });
        cardThumbPicker.append(pkGrid);
      };

      cardThumbFileIn.onchange = async () => {
        const file = cardThumbFileIn.files?.[0];
        cardThumbFileIn.value = '';
        if (!file) return;
        cardThumbStatus.textContent = 'Đang nén WebP và tải ảnh nhỏ lên Cloudflare R2…';
        try {
          if (typeof opts.getAdminToken === 'function') {
            const uploaded = await compressAndUploadMedia(file, {
              preset: 'card',
              folder: `hotels_${String(hotelObj.id || '').slice(0, 12) || 'misc'}`,
              getAdminToken: opts.getAdminToken,
              webhookUrl: opts.webhookUrl || '',
              firestore: opts.firestore || null,
              allowTinyInlineFallback: false,
              onProgress: (m) => { cardThumbStatus.textContent = m; }
            });
            if (uploaded?.url && !/^data:/i.test(uploaded.url)) {
              cardThumbPicker.hidden = true;
              await saveCardThumbOnly(uploaded.url);
              return;
            }
          }
          const compressed = await compressImageFile(file, { maxDim: 900, quality: 0.84 });
          if (typeof opts.onManageHotelPhoto === 'function') {
            const up = await opts.onManageHotelPhoto({
              mode: 'upload_batch',
              hotelId: hotelObj.id,
              files: [{ fileName: compressed.fileName, dataUrl: compressed.dataUrl }]
            });
            const uploadedUrl = up?.uploadedFile?.url || up?.uploaded?.[0]?.url || up?.albumPhotos?.[0]?.url || '';
            if (uploadedUrl) {
              cardThumbPicker.hidden = true;
              await saveCardThumbOnly(uploadedUrl);
              return;
            }
          }
          throw new Error('Không tải được ảnh lên máy chủ lưu trữ (R2/Drive). Vui lòng thử lại.');
        } catch (err) {
          cardThumbStatus.textContent = 'Chưa tải được ảnh nhỏ: ' + localizeMediaError(err?.message || err?.code || '', Number(err?.status || 0));
        }
      };

      changeCardThumbBtn = btn('Thay ảnh', () => {
        cardThumbPicker.hidden = !cardThumbPicker.hidden;
        if (!cardThumbPicker.hidden) renderCardThumbPicker();
      }, 'action soft tt-pm-change-cardthumb');
      changeCardThumbBtn.setAttribute('data-tt-change-card-thumb', '1');

      cardThumbRow.append(cardThumbSquare, changeCardThumbBtn, cardThumbFileIn);
      cardThumbSection.append(cardThumbHead, cardThumbRow, cardThumbPicker, cardThumbStatus);
      renderCardThumbPreview();

      const focalBox = el('div', undefined, 'tt-pm-focal-box');
      focalBox.setAttribute('data-tt-focal-controls', '1');
      const fitRow = el('div', undefined, 'tt-pm-fit-row');
      fitRow.append(el('span', 'Chế độ ảnh bìa:', 'tt-pm-focal-lbl'));
      const fitBtns = [];
      for (const [fVal, fLbl] of [['cover', 'Lấp đầy khung (cover)'], ['contain', 'Hiện trọn ảnh (contain)']]) {
        const fb = btn(fLbl, () => {
          setActiveCoverFocal({ coverFit: fVal, coverPosition: focal.coverPosition });
          syncFocalButtons();
          renderMobilePreview();
          drawGrid();
        }, 'action soft tt-pm-fit-btn');
        fb.dataset.coverFit = fVal;
        fitBtns.push(fb);
        fitRow.append(fb);
      }

      const posLabel = el('span', 'Điểm neo ảnh bìa (9 vùng):', 'tt-pm-focal-lbl');
      const posGrid = el('div', undefined, 'tt-pm-focal-grid');
      const posBtns = [];
      for (const preset of COVER_POSITION_PRESETS) {
        const pb = btn(preset.label, () => {
          setActiveCoverFocal({ coverFit: focal.coverFit, coverPosition: preset.value });
          syncFocalButtons();
          renderMobilePreview();
          drawGrid();
        }, 'tt-pm-pos-btn');
        pb.dataset.coverPos = preset.value;
        pb.title = preset.label;
        posBtns.push(pb);
        posGrid.append(pb);
      }
      focalBox.append(fitRow, posLabel, posGrid);
      previewGrid.append(prevCardHost, prevBentoHost, cardThumbSection, focalBox);
      previewSec.append(previewHead, previewGrid);

      const syncFocalButtons = () => {
        for (const fb of fitBtns) {
          const act = fb.dataset.coverFit === focal.coverFit;
          fb.classList.toggle('p4primary', act);
          fb.classList.toggle('soft', !act);
          fb.setAttribute('aria-pressed', act ? 'true' : 'false');
        }
        for (const pb of posBtns) {
          const act = pb.dataset.coverPos === focal.coverPosition;
          pb.classList.toggle('active', act);
          pb.setAttribute('aria-pressed', act ? 'true' : 'false');
        }
      };

      const renderMobilePreview = () => {
        prevCardHost.replaceChildren();
        prevCardHost.append(el('span', 'Khung 1 · Thẻ danh sách Mobile', 'tt-pm-prev-label'));
        const mockCard = el('div', undefined, 'tt-pm-mock-card');
        const mockThumb = el('div', undefined, 'tt-lc-thumb tt-pm-mock-thumb');
        const firstDraftUrl = normalizeMediaUrl(working[0]?.url || working[0]?.thumb || '') || String(working[0]?.url || working[0]?.thumb || '').trim();
        const effectiveCardThumb = resolveEffectiveCardThumbForDraft([firstDraftUrl]) || firstDraftUrl;
        if (effectiveCardThumb) {
          const im = el('img');
          im.src = effectiveCardThumb;
          im.alt = hotelObj.hotelName || 'Ảnh nhỏ trên thẻ';
          im.style.objectFit = focal.coverFit;
          im.style.objectPosition = focal.coverPosition;
          mockThumb.append(im);
        } else {
          mockThumb.classList.add('monogram');
          mockThumb.append(el('span', hotelObj.stars ? hotelObj.stars + '★' : 'TT'));
        }
        const mockInfo = el('div', undefined, 'tt-lc-info');
        mockInfo.append(
          el('strong', hotelObj.hotelName || 'Khách sạn'),
          el('small', [hotelObj.province || hotelObj.area, hotelObj.stars ? hotelObj.stars + '★' : null].filter(Boolean).join(' · '))
        );
        mockCard.append(mockThumb, mockInfo);
        prevCardHost.append(mockCard);

        prevBentoHost.replaceChildren();
        prevBentoHost.append(el('span', 'Khung 2 · Bento 5 ảnh đầu', 'tt-pm-prev-label'));
        const top5 = working.slice(0, 5);
        if (!top5.length) {
          prevBentoHost.append(el('p', 'Chưa có ảnh để xem trước Bento.', 'p4note'));
          return;
        }
        const mockBento = el('div', undefined, `tt-pm-mock-bento tt-bento-n${top5.length}`);
        top5.forEach((p, idx) => {
          const tile = el('div', undefined, 'tt-pm-mock-tile' + (idx === 0 ? ' main' : ''));
          const im = el('img');
          im.src = p.thumb || p.url;
          im.alt = `Ảnh #${idx + 1}`;
          if (idx === 0) {
            im.style.objectFit = focal.coverFit;
            im.style.objectPosition = focal.coverPosition;
          }
          tile.append(im);
          tile.append(el('span', `#${idx + 1}`, 'tt-pm-mock-idx'));
          if (idx >= 2 && idx <= 4) {
            const verifiedLbl = getVerifiedRoomLabel(draftPhotoMeta, p.url);
            if (verifiedLbl) {
              tile.append(el('span', verifiedLbl, 'tt-photo-room-chip'));
            }
          }
          mockBento.append(tile);
        });
        prevBentoHost.append(mockBento);
      };

      const grid = el('div', undefined, 'tt-pm-grid');
      const scrollPhotoListToTop = () => {
        try {
          if (typeof grid.scrollTo === 'function') grid.scrollTo({ top: 0, behavior: 'smooth' });
          else grid.scrollTop = 0;
          const firstCard = grid.querySelector('[data-pm-slot-idx="0"]');
          if (firstCard && typeof firstCard.scrollIntoView === 'function') {
            firstCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          } else if (typeof grid.scrollIntoView === 'function') {
            grid.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        } catch (_) {}
      };
      let sortableInst = null;
      let modalClosed = false;
      const destroySortable = () => {
        if (sortableInst && typeof sortableInst.destroy === 'function') {
          try { sortableInst.destroy(); } catch (_) {}
        }
        sortableInst = null;
      };
      const drawGrid = () => {
        destroySortable();
        grid.replaceChildren();
        // M22: Always read per-photo focal for current cover #1 (never carry over previous cover's crop!)
        focal = getActiveCoverFocal();
        syncFocalButtons();
        renderCardThumbPreview();
        renderMobilePreview();
        if (!working.length) {
          grid.append(el('p', 'Khách sạn chưa có ảnh nào. Bấm "Thêm ảnh từ máy" để tải ảnh lên.', 'p4note'));
          return;
        }
        working.forEach((p, idx) => {
          const slotStd = getPhotoSlotStandard(idx);
          const pKey = canonicalPhotoDedupeKey(p.url || p.id);
          const isSessionNew = Boolean(pKey && sessionNewKeys.has(pKey));
          const item = el('div', undefined, 'tt-pm-card' + (idx === 0 ? ' cover' : '') + (isSessionNew ? ' is-new-upload' : ''));
          item.setAttribute('data-pm-slot-idx', String(idx));
          if (isSessionNew) item.setAttribute('data-tt-pm-new-card', '1');
          const thumb = el('img', undefined, 'tt-pm-img');
          thumb.src = p.thumb || p.url;
          thumb.alt = p.name || `Ảnh ${idx + 1}`;
          if (idx === 0) {
            thumb.style.objectFit = focal.coverFit;
            thumb.style.objectPosition = focal.coverPosition;
          }
          const meta = el('div', undefined, 'tt-pm-meta');
          meta.append(
            el('span', idx < 5 ? slotStd.title : `#${idx + 1} · ${slotStd.shortLabel}`, 'tt-pm-slot-badge' + (idx === 0 ? ' is-cover' : ''))
          );
          if (isSessionNew) {
            const newPill = el('span', 'Ảnh mới', 'tt-pm-new-badge');
            newPill.setAttribute('data-tt-pm-new-badge', '1');
            newPill.style.cssText = 'display:inline-block;margin-left:6px;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:700;background:#E6F4EE;color:#134E3A;border:1px solid #B7DEC9;';
            meta.append(newPill);
          }
          meta.append(
            el('small', idx < 5 ? slotStd.rule : (p.group || 'Ảnh mở rộng không trùng góc'))
          );

          // Room label + verification checkbox for slots #3-#5 (indices 2, 3, 4)
          let roomBox = null;
          if (idx >= 2 && idx <= 4) {
            const curMeta = readDraftMeta(p.url);
            roomBox = el('div', undefined, 'tt-pm-room-box');
            const roomIn = el('input', undefined, 'tt-pm-room-input');
            roomIn.type = 'text';
            roomIn.placeholder = 'Tên hạng phòng (vd: Deluxe Ocean View)';
            roomIn.value = curMeta.roomLabel;
            roomIn.setAttribute('data-photo-room-label', String(idx + 1));

            const verifyLbl = el('label', undefined, 'tt-pm-room-verify');
            const verifyCb = el('input');
            verifyCb.type = 'checkbox';
            verifyCb.checked = curMeta.roomLabelVerified === true;
            verifyCb.setAttribute('data-photo-room-verified', String(idx + 1));
            verifyLbl.append(verifyCb, el('span', 'Đã xác minh đúng hạng phòng (hiện cho CTV)'));

            const syncMetaChange = () => {
              writeDraftMeta(p.url, {
                roomLabel: roomIn.value.trim(),
                roomLabelVerified: verifyCb.checked
              });
              renderMobilePreview();
            };
            roomIn.oninput = syncMetaChange;
            verifyCb.onchange = syncMetaChange;
            roomBox.append(roomIn, verifyLbl);
          }

          const acts = el('div', undefined, 'tt-pm-acts');
          const dragHandle = el('button', '::', 'tt-drag-handle');
          dragHandle.type = 'button';
          dragHandle.setAttribute('aria-label', 'Kéo để sắp xếp ảnh');
          acts.append(dragHandle);
          if (idx > 0) {
            acts.append(
              btn('Đặt bìa', () => {
                const picked = working.splice(idx, 1)[0];
                working.unshift(picked);
                drawGrid();
              }, 'action soft')
            );
          }
          const delBtn = btn('Xóa', async () => {
            if (isMediaMutationInFlight) return;
            if (!window.confirm('Xóa ảnh này khỏi Web (và xóa file trên R2 / chuyển Thùng rác Drive nếu có)?')) return;
            setMediaMutationBusy(true);
            stat.textContent = 'Đang xóa ảnh trên Web & kho lưu trữ…';
            const prevWorkingBeforeDel = working.slice();
            try {
              const isR2Photo = /\/api\/media-img\?(?:[^#]*&)?k=/i.test(String(p.url || ''));
              if (isR2Photo) {
                await deleteUploadedR2Media(p.url, { getAdminToken: opts.getAdminToken }).catch(() => {});
              } else {
                const isDriveOrUrl = Boolean(p.id || p.url);
                if (isDriveOrUrl && typeof opts.onManageHotelPhoto === 'function') {
                  try {
                    const res = await opts.onManageHotelPhoto({
                      hotelId: hotelObj.id,
                      mode: 'delete',
                      fileId: p.id || '',
                      photoUrl: p.url || ''
                    });
                    if (Array.isArray(res?.albumPhotos)) {
                      fullObj.albumPhotos = res.albumPhotos;
                      fullObj.thumbnail = res.thumbnail || res.albumPhotos[0]?.thumb || null;
                    }
                  } catch (_) {
                    // Do not block removing photo from Web order if Drive file is viewer-only
                  }
                }
              }
              working = working.filter((_, wi) => wi !== idx);
              const hmCur = state.siteContent.design?.hotelMedia?.[hotelObj.id];
              if (hmCur && Array.isArray(hmCur.gallery)) {
                hmCur.gallery = hmCur.gallery.filter(u => canonicalPhotoDedupeKey(u) !== canonicalPhotoDedupeKey(p.url));
              }
              const entryPatch = buildEntryPatch();
              if (typeof opts.onSaveHotelPhotoOrder === 'function') {
                const savedRes = await opts.onSaveHotelPhotoOrder(hotelObj.id, entryPatch);
                assertSaveConfirmed(savedRes);
                const mergedPatch = savedRes && typeof savedRes === 'object'
                  ? { ...entryPatch, ...(savedRes.mediaRev ? { mediaRev: String(savedRes.mediaRev) } : {}) }
                  : entryPatch;
                draftCardThumbUrl = mergedPatch.cardThumbUrl || '';
                initialFirstKey = canonicalPhotoDedupeKey(mergedPatch.orderedUrls?.[0] || '');
                commitLocalHotelMedia(mergedPatch);
              }
              stat.textContent = isR2Photo ? 'Đã xóa ảnh khỏi Web và kho Cloudflare R2.' : 'Đã xóa ảnh khỏi Web (file Drive đã chuyển vào Thùng rác nếu có quyền).';
              drawGrid();
              renderHotelDetail(rightPane, hotelObj);
            } catch (err) {
              working = prevWorkingBeforeDel;
              stat.textContent = 'Không xóa được ảnh: ' + formatMediaSaveError(err);
            } finally {
              setMediaMutationBusy(false);
            }
          }, 'action tt-pm-del');
          acts.append(delBtn);
          if (idx > 0 || idx < working.length - 1) {
            const moreDet = el('details', undefined, 'tt-pm-more');
            const moreSum = el('summary', '...', 'action soft');
            moreSum.setAttribute('aria-label', 'Thao tác sắp xếp dự phòng');
            const moreMenu = el('div', undefined, 'tt-pm-more-menu');
            if (idx > 0) {
              moreMenu.append(btn('Đưa lên', () => {
                const tmp = working[idx - 1];
                working[idx - 1] = working[idx];
                working[idx] = tmp;
                drawGrid();
              }, 'action soft'));
            }
            if (idx < working.length - 1) {
              moreMenu.append(btn('Đưa xuống', () => {
                const tmp = working[idx + 1];
                working[idx + 1] = working[idx];
                working[idx] = tmp;
                drawGrid();
              }, 'action soft'));
            }
            moreDet.append(moreSum, moreMenu);
            acts.append(moreDet);
          }
          item.append(thumb, meta);
          if (roomBox) item.append(roomBox);
          item.append(acts);
          grid.append(item);
        });
        if (working.length > 1) {
          loadSortable().then((Sortable) => {
            if (modalClosed || !Sortable || typeof Sortable.create !== 'function') return;
            destroySortable();
            sortableInst = Sortable.create(grid, {
              handle: '.tt-drag-handle',
              animation: 150,
              delay: 80,
              delayOnTouchOnly: true,
              fallbackOnBody: false,
              ghostClass: 'tt-sortable-ghost',
              chosenClass: 'tt-sortable-chosen',
              onEnd(evt) {
                const oldIdx = evt?.oldIndex;
                const newIdx = evt?.newIndex;
                if (!Number.isInteger(oldIdx) || !Number.isInteger(newIdx) || oldIdx === newIdx) return;
                if (oldIdx < 0 || oldIdx >= working.length || newIdx < 0 || newIdx >= working.length) return;
                const [moved] = working.splice(oldIdx, 1);
                working.splice(newIdx, 0, moved);
                drawGrid();
              }
            });
          }).catch(() => {});
        }
      };

      // v6.11.77 (M22): Partial-success resilient batch upload (stopOnError: false) + per-file Retry + prepend to TOP (#1)
      const uploadRetryRow = el('div', undefined, 'p4controls tt-pm-upload-retry');
      uploadRetryRow.hidden = true;
      let failedUploadItems = []; // Array<{ file, errorMsg }>
      let uploadInFlight = false;
      const stagedUploads = new Map();
      const getFileSignature = (f) => `${String(f?.name || 'img')}|${Number(f?.size || 0)}|${Number(f?.lastModified || 0)}`;

      const syncUploadRetryUi = () => {
        uploadRetryRow.replaceChildren();
        if (!failedUploadItems.length) {
          uploadRetryRow.hidden = true;
          return;
        }
        uploadRetryRow.hidden = false;
        const listWrap = el('div', undefined, 'tt-pm-failed-list');
        listWrap.style.cssText = 'display:flex;flex-direction:column;gap:6px;width:100%;';
        failedUploadItems.forEach((entry, fIdx) => {
          const row = el('div', undefined, 'tt-pm-failed-item');
          row.setAttribute('data-tt-pm-failed-file', String(entry.file?.name || `file_${fIdx}`));
          row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-radius:8px;background:#FEF2F2;border:1px solid #FECACA;font-size:12.5px;color:#991B1B;';
          const lbl = el('span', `${entry.file?.name || 'Ảnh'}: ${entry.errorMsg}`);
          const singleRetryBtn = btn('Thử lại', () => {
            if (uploadInFlight) return;
            const targetFile = entry.file;
            failedUploadItems = failedUploadItems.filter((_, i) => i !== fIdx);
            runStagedBatchUpload([targetFile], { keepExistingFailed: true });
          }, 'action soft');
          singleRetryBtn.setAttribute('data-tt-pm-retry-single', String(entry.file?.name || fIdx));
          singleRetryBtn.disabled = uploadInFlight;
          row.append(lbl, singleRetryBtn);
          listWrap.append(row);
        });
        const actBar = el('div', undefined, 'p4controls');
        actBar.style.cssText = 'display:flex;gap:8px;margin-top:4px;';
        const retryAllBtn = btn(
          uploadInFlight ? 'Đang thử lại...' : `Thử lại ${failedUploadItems.length} ảnh lỗi`,
          () => {
            const retryFiles = failedUploadItems.map((x) => x.file);
            failedUploadItems = [];
            runStagedBatchUpload(retryFiles, { keepExistingFailed: false });
          },
          'action p4primary'
        );
        retryAllBtn.setAttribute('data-tt-pm-retry-upload', '1');
        retryAllBtn.disabled = uploadInFlight;
        const dismissBtn = btn('Bỏ qua ảnh lỗi', () => {
          if (uploadInFlight) return;
          failedUploadItems = [];
          syncUploadRetryUi();
          stat.textContent = 'Đã bỏ qua các ảnh lỗi (các ảnh đã tải thành công vẫn được giữ nguyên).';
        }, 'action soft');
        dismissBtn.disabled = uploadInFlight;
        actBar.append(retryAllBtn, dismissBtn);
        uploadRetryRow.append(listWrap, actBar);
      };

      const runStagedBatchUpload = async (inputFiles, { keepExistingFailed = false } = {}) => {
        if (uploadInFlight || isMediaMutationInFlight) return;
        const files = [...(inputFiles || [])].slice(0, 12);
        if (!files.length) return;
        uploadInFlight = true;
        if (!keepExistingFailed) failedUploadItems = [];
        setMediaMutationBusy(true);
        syncUploadRetryUi();

        const prevWorkingSnapshot = working.slice();
        const batchFailures = [];
        try {
          const existingKeys = new Set(working.map(w => canonicalPhotoDedupeKey(w.url || w.id)));
          const stagedItems = [];
          let uploadedTotal = 0;

          if (typeof opts.getAdminToken === 'function') {
            // v6.11.77 Primary path: Parallel (concurrency=3) binary WebP upload with stopOnError: false so partial successes are NEVER lost!
            const folder = `hotels_${String(hotelObj.id || '').slice(0, 12) || 'misc'}`;
            let doneCount = 0;
            stat.textContent = `Đang tải 0/${files.length} ảnh lên Cloudflare R2…`;
            const settledEntries = await runWithConcurrency(files, 3, async (f) => {
              const sig = getFileSignature(f);
              let up = stagedUploads.get(sig);
              if (!up) {
                up = await compressAndUploadMedia(f, {
                  preset: 'hotel',
                  folder,
                  getAdminToken: opts.getAdminToken,
                  webhookUrl: opts.webhookUrl || '',
                  firestore: opts.firestore || null,
                  allowTinyInlineFallback: false
                });
                if (!up?.url || /^data:/i.test(String(up.url))) {
                  throw new Error('Máy chủ không trả về đường dẫn ảnh hợp lệ.');
                }
                stagedUploads.set(sig, up);
              }
              doneCount++;
              stat.textContent = `Đang tải ${doneCount}/${files.length} ảnh lên Cloudflare R2…`;
              return { ok: true, f, up };
            }, { stopOnError: false });

            // Preserve selected order within the new batch while collecting any failed files separately
            settledEntries.forEach((entry, idx) => {
              if (!entry || entry.ok === false || !entry.up?.url) {
                const errObj = entry?.error;
                const viErr = localizeMediaError(errObj?.message || errObj?.code || 'Lỗi tải ảnh', Number(errObj?.status || 0));
                batchFailures.push({ file: files[idx], errorMsg: viErr });
                return;
              }
              const { f, up } = entry;
              const aKey = canonicalPhotoDedupeKey(up.url);
              if (!aKey || !existingKeys.has(aKey)) {
                if (aKey) existingKeys.add(aKey);
                stagedItems.push({
                  id: up.url,
                  url: up.url,
                  thumb: up.url,
                  name: String(f.name || hotelObj.hotelName || 'Ảnh khách sạn').replace(/\.[^.]+$/, '').slice(0, 80),
                  group: 'Ảnh tải lên R2'
                });
                uploadedTotal++;
              }
            });
          } else {
            // Legacy/mock fallback when getAdminToken is absent (e.g. unit test mocks)
            stat.textContent = `Đang nén ${files.length} ảnh sang WebP (<=1600px)…`;
            const compressed = [];
            for (let fi = 0; fi < files.length; fi++) {
              stat.textContent = `Đang nén ảnh ${fi + 1}/${files.length}…`;
              try {
                compressed.push({ file: files[fi], data: await compressImageFile(files[fi], { maxDim: 1600, quality: 0.82 }) });
              } catch (_) {
                try {
                  const fallbackUrl = await readAndCompressImage(files[fi]);
                  compressed.push({ file: files[fi], data: { fileName: files[fi].name || hotelObj.hotelName, dataUrl: fallbackUrl, byteSize: Math.round((fallbackUrl.length * 3) / 4) } });
                } catch (readErr) {
                  batchFailures.push({ file: files[fi], errorMsg: localizeMediaError(readErr?.message || 'Không đọc được ảnh', 0) });
                }
              }
            }
            const batches = packImageBatches(compressed.map((c) => c.data), { maxPerBatch: 3, maxRawBytes: 800 * 1024 });
            for (let bi = 0; bi < batches.length; bi++) {
              const batch = batches[bi];
              stat.textContent = `Đang tải lô ${bi + 1}/${batches.length} (${batch.length} ảnh) vào kho TimesTravel_Web_Media…`;
              try {
                const out = await opts.onManageHotelPhoto?.({
                  hotelId: hotelObj.id,
                  mode: 'upload_batch',
                  files: batch.map(b => ({ dataUrl: b.dataUrl, fileName: b.fileName })),
                  albumUrl: fullObj.albumUrl || ''
                });
                const rawAdded = Array.isArray(out?.albumPhotos) && out.albumPhotos.length
                  ? out.albumPhotos
                  : (out?.uploadedFile?.url ? [out.uploadedFile] : []);
                for (const added of rawAdded) {
                  if (!added || !added.url) continue;
                  const aKey = canonicalPhotoDedupeKey(added.url || added.id);
                  if (aKey && existingKeys.has(aKey)) continue;
                  if (aKey) existingKeys.add(aKey);
                  stagedItems.push(added);
                  uploadedTotal++;
                }
                if (Array.isArray(out?.albumPhotos)) {
                  fullObj.albumPhotos = out.albumPhotos;
                }
              } catch (batchErr) {
                const viErr = localizeMediaError(batchErr?.message || batchErr?.code || '', Number(batchErr?.status || 0));
                for (const bItem of batch) {
                  const matched = compressed.find((c) => c.data.fileName === bItem.fileName);
                  if (matched) batchFailures.push({ file: matched.file, errorMsg: viErr });
                }
              }
            }
          }

          // M22: Prepend succeeded photos to the TOP (#1) preserving selected order within new batch & relative order of old photos!
          if (stagedItems.length > 0) {
            const nextWorking = [...stagedItems, ...prevWorkingSnapshot];
            working = nextWorking;
            for (const itemAdded of stagedItems) {
              const k = canonicalPhotoDedupeKey(itemAdded.url || itemAdded.id);
              if (k) sessionNewKeys.add(k);
            }
            const entryPatch = buildEntryPatch();
            if (typeof opts.onSaveHotelPhotoOrder === 'function') {
              try {
                const savedRes = await opts.onSaveHotelPhotoOrder(hotelObj.id, entryPatch);
                assertSaveConfirmed(savedRes);
                const mergedPatch = savedRes && typeof savedRes === 'object'
                  ? { ...entryPatch, ...(savedRes.mediaRev ? { mediaRev: String(savedRes.mediaRev) } : {}) }
                  : entryPatch;
                draftCardThumbUrl = mergedPatch.cardThumbUrl || '';
                initialFirstKey = canonicalPhotoDedupeKey(mergedPatch.orderedUrls?.[0] || '');
                commitLocalHotelMedia(mergedPatch);
              } catch (saveErr) {
                // Keep newly uploaded photos at top of working so user can hit "Lưu thứ tự ảnh" without losing uploads!
                stat.textContent = `Đã thêm ${uploadedTotal} ảnh lên đầu danh sách nhưng chưa lưu được lên Web: ${formatMediaSaveError(saveErr)} (Bấm "Lưu thứ tự ảnh" để thử lại.)`;
              }
            }
          }

          if (batchFailures.length > 0) {
            failedUploadItems = keepExistingFailed
              ? [...failedUploadItems, ...batchFailures]
              : batchFailures;
          }

          if (stagedItems.length > 0 && failedUploadItems.length === 0) {
            stagedUploads.clear();
            stat.textContent = `Đã tải xong ${uploadedTotal} ảnh WebP lên Cloudflare R2 & đưa lên đầu Album (#1).`;
          } else if (stagedItems.length > 0 && failedUploadItems.length > 0) {
            stat.textContent = `Đã thêm ${uploadedTotal} ảnh lên đầu Album (#1). Có ${failedUploadItems.length} ảnh lỗi — bấm "Thử lại" để tải lại ảnh lỗi (các ảnh thành công vẫn được giữ nguyên).`;
          } else if (failedUploadItems.length > 0) {
            stat.textContent = `Chưa tải được ${failedUploadItems.length} ảnh lỗi (Album cũ vẫn được giữ nguyên — bấm "Thử lại" để tiếp tục.)`;
          }

          syncUploadRetryUi();
          drawGrid();
          if (stagedItems.length > 0) {
            scrollPhotoListToTop();
            renderHotelDetail(rightPane, hotelObj);
          }
        } catch (err) {
          working = prevWorkingSnapshot;
          const viErr = localizeMediaError(err?.message || err?.code || '', Number(err?.status || 0));
          failedUploadItems = files.map((f) => ({ file: f, errorMsg: viErr }));
          stat.textContent = 'Chưa tải được ảnh: ' + viErr + ' (Album cũ vẫn được giữ nguyên — bấm "Thử lại" để tiếp tục.)';
          syncUploadRetryUi();
        } finally {
          fileIn.value = '';
          uploadInFlight = false;
          setMediaMutationBusy(false);
          syncUploadRetryUi();
        }
      };

      fileIn.onchange = () => {
        const files = [...(fileIn.files || [])].slice(0, 12);
        if (!files.length) return;
        stagedUploads.clear();
        runStagedBatchUpload(files);
      };

      body.append(topBar, uploadRetryRow, stat, grid, previewSec);
      dlg.append(body);
      document.body.append(dlg);
      dlg.addEventListener('close', () => { modalClosed = true; destroySortable(); dlg.remove(); });
      drawGrid();
      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', 'open');
    };

    // Unified photo album list already normalized in viewCtx (buildHotelViewContext)
    const isExternalOnly = albumPhotos.length === 0 && mediaStatus === 'EXTERNAL_WEB' && Boolean(effectiveAlbumUrl);
    if (!hasAlbum || isExternalOnly) state.detailView = 'rates';

    if (hasAlbum || canManagePhotos) {
      innerTabBar.hidden = false;
      const tabEls = [];
      tabEls.push(tagSlot(btn('Bảng giá & Chính sách', handleOpenRatesTab, state.detailView === 'rates' ? 'tt-dtab active' : 'tt-dtab'), 'tab-rates'));
      if (albumPhotos.length > 0 || (canManagePhotos && Boolean(effectiveAlbumUrl) && !isExternalOnly)) {
        tabEls.push(tagSlot(btn(albumPhotos.length ? `Album ảnh (${albumPhotos.length})` : 'Album ảnh', () => { state.detailView = 'album'; renderHotelDetail(rightPane, hotel); }, state.detailView === 'album' ? 'tt-dtab active' : 'tt-dtab'), 'tab-album'));
      } else if (isExternalOnly) {
        const extA = tagSlot(el('a', 'Xem ảnh trên website khách sạn', 'tt-dtab tt-dtab-ext'), 'tab-album-ext');
        extA.href = effectiveAlbumUrl;
        extA.target = '_blank';
        extA.rel = 'noopener noreferrer';
        tabEls.push(extA);
      }
      if (canManagePhotos) {
        const editPhotoLabel = isHubMobileViewport() ? 'Sửa ảnh' : 'Sửa ảnh khách sạn';
        tabEls.push(tagSlot(btn(editPhotoLabel, () => openHotelPhotoEditorModal(hotel, full, albumPhotos), 'action p4primary tt-dtab-edit-photo'), 'edit-photo-btn'));
      }
      innerTabBar.replaceChildren(...tabEls);
    }

    const frag = document.createDocumentFragment();
    const detailZonesData = state.siteContent.design?.zones || {};
    const detailZOpts = zoneRenderOpts();

    // Zone 5: hotel_top + dynamic anchor hotel:top above Sheet tables
    frag.append(createZoneContainer('hotel_top', detailZonesData, detailZOpts), makeDynAnchor('hotel:top'));

    // Live Sheet 4 Allotment & Quỹ Ôm Panel (Matches ALL funds for Staff; CTV sees only Admin-enabled funds; fail-closed -> "Cần Sales kiểm quỹ")
    if (typeof opts.loadAllotmentHub === 'function') {
      const allotBox = el('section', undefined, 'tt-allotment-pilot-box');
      allotBox.hidden = true;
      frag.append(allotBox);
      const matchHotelFunds = (bundle) => {
        const funds = Array.isArray(bundle?.funds) ? bundle.funds : [];
        const hNorm = normalize(hotel.hotelName || '');
        const pilotDef = Object.entries(PILOT_HOTEL_MAP).find(([, v]) => v.hotelId === hotel.id);
        return funds.filter(f => {
          if (!f) return false;
          if (f.hotelId && f.hotelId === hotel.id) return true;
          if (pilotDef && f.hotelCode && f.hotelCode === pilotDef[0]) return true;
          const fn = normalize(f.hotelName || f.fundName || '');
          return fn && hNorm && (fn.includes(hNorm) || hNorm.includes(fn));
        });
      };
      const renderHotelAllotmentBox = (bundle) => {
        if (mySeq !== detailRenderSeq || state.selectedId !== hotel.id) return;
        const rawMatched = matchHotelFunds(bundle);
        const syncStatus = bundle?.syncStatus || null;
        const matched = isStaffViewer
          ? rawMatched
          : (syncStatus?.ok === false ? [] : filterCtvSellableAllotment(rawMatched, { todayIso }));
        if (!matched.length) {
          allotBox.hidden = true;
          return;
        }
        allotBox.hidden = false;
        allotBox.replaceChildren();
        const fund = matched[0];
        const titleTxt = isStaffViewer
          ? `Kiểm quỹ phòng nội bộ (${fund.fundName || fund.hotelName || fund.hotelCode || 'Quỹ Ôm'})`
          : `Quỹ phòng đang mở (${fund.fundName || fund.hotelName || ''})`;
        allotBox.append(el('div', titleTxt, 'tt-allotment-pilot-head'));
        if (syncStatus && syncStatus.ok === false) {
          allotBox.append(el('p', 'Đồng bộ quỹ đang gặp lỗi — Cần Sales kiểm quỹ trước khi xác nhận phòng.', 'tt-al-badge warn'));
          return;
        }
        const recTxt = (fund.reconciledAt || syncStatus?.lastSuccessAt)
          ? `Cập nhật quỹ lúc: ${String(fund.reconciledAt || syncStatus.lastSuccessAt).slice(0, 16).replace('T', ' ')}`
          : '';
        if (recTxt) allotBox.append(el('p', recTxt, 'p4note'));

        const ctrl = el('div', undefined, 'tt-allotment-ctrl p4input');
        const selRoom = el('select');
        const roomTypes = (fund.roomTypes && fund.roomTypes.length) ? fund.roomTypes : [...new Set((fund.nights || []).map(n => n.roomType).filter(Boolean))];
        for (const rt of roomTypes) { const o = el('option', rt); o.value = rt; selRoom.append(o); }
        const firstDate = (fund.nights || []).find(n => n.status === 'AVAILABLE')?.date || fund.nights?.[0]?.date || '2027-01-01';
        const nextIso = iso => new Date(Date.parse(iso + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
        const iFrom = el('input'); iFrom.type = 'date'; iFrom.value = firstDate;
        const iTo = el('input'); iTo.type = 'date'; iTo.value = nextIso(nextIso(firstDate));
        const iRooms = el('input'); iRooms.type = 'number'; iRooms.min = '1'; iRooms.max = '20'; iRooms.value = '1'; iRooms.style.maxWidth = '76px';
        ctrl.append(selRoom, iFrom, iTo, iRooms);
        const resultHost = el('div', undefined, 'tt-allotment-res');
        const evalNow = () => {
          const ev = evaluateMultiNightStay(fund, {
            roomType: selRoom.value,
            fromDate: iFrom.value,
            toDate: iTo.value,
            roomsNeeded: Math.max(1, Number(iRooms.value) || 1),
            syncStatus
          });
          resultHost.replaceChildren();
          const badgeCls = ev.status === 'AVAILABLE' ? 'tt-al-badge ok' : (ev.status === 'SOLD_OUT' ? 'tt-al-badge out' : 'tt-al-badge warn');
          resultHost.append(el('p', ev.label, badgeCls));
          if (ev.nights.length) {
            const w = el('div', undefined, 'p4scroll');
            const tbl = el('table', undefined, 'p4table tt-sheet-rate-table');
            const th = el('thead'), hr = el('tr');
            for (const c of (isStaffViewer ? ['Đêm ở', 'Trạng thái', 'Còn bán', 'Mã quỹ / Loại'] : ['Đêm ở', 'Trạng thái', 'Còn bán'])) hr.append(el('th', c));
            th.append(hr); tbl.append(th);
            const tb = el('tbody');
            for (const n of ev.nights) {
              const tr = el('tr');
              tr.append(
                el('td', viDate(n.date)),
                el('td', ALLOTMENT_STATUS_LABELS[n.status] || n.status),
                el('td', Number.isInteger(n.available) ? String(n.available) : '—')
              );
              if (isStaffViewer) {
                const poolStr = (n.pools || []).map(p => `${p.poolCode} (${p.poolKind === 'lock' ? 'Lock' : 'HĐ'}${p.releaseDate ? ', nhả ' + viDate(p.releaseDate) : ''})`).join('; ') || '—';
                tr.append(el('td', poolStr));
              }
              tb.append(tr);
            }
            tbl.append(tb); w.append(tbl); resultHost.append(w);
            enhanceDomTableAutoFit(tbl);
          }
        };
        selRoom.onchange = evalNow; iFrom.onchange = evalNow; iTo.onchange = evalNow; iRooms.oninput = evalNow;
        allotBox.append(ctrl, resultHost);
        evalNow();
      };
      if (allotmentHubCache) {
        renderHotelAllotmentBox(allotmentHubCache);
      } else {
        Promise.resolve(opts.loadAllotmentHub()).then(bundle => {
          allotmentHubCache = bundle || { syncStatus: { ok: false }, funds: [], visibility: {} };
          if (Array.isArray(allotmentHubCache.funds)) allotmentFundCount = allotmentHubCache.funds.length;
          renderHotelAllotmentBox(allotmentHubCache);
        }).catch(() => {});
      }
    }

    // ALBUM TAB VIEW (isolated try/catch so media error never breaks view)
    if (state.detailView === 'album' && hasAlbum) {
      try {
        const albumSec = el('section', undefined, 'tt-album-section');
        const albumHead = el('div', undefined, 'tt-album-head');
        albumHead.append(el('h2', `Album ảnh ${hotel.hotelName}${albumPhotos.length ? ` (${albumPhotos.length} ảnh)` : ''}`));
        const albumHeadActs = el('div', undefined, 'p4controls');
        if (canManagePhotos) {
          albumHeadActs.append(btn('Tìm & thêm ảnh bằng AI (0đ)', () => {
            opts.onOpenAiPhotoHelper?.({
              hotel: { ...hotel, website: full.website || hotel.website || '', address: full.address || hotel.address || '' },
              currentCount: albumPhotos.length,
              currentPhotos: albumPhotos.map(x => ({ ...x })),
              existingAlbumUrl: full.albumUrl || ''
            });
          }, 'action soft'));
        }
        const albumDriveUrl = (full.albumUrl && /drive\.google\.com/i.test(full.albumUrl))
          ? full.albumUrl
          : ((effectiveAlbumUrl && /drive\.google\.com/i.test(effectiveAlbumUrl)) ? effectiveAlbumUrl : '');
        const existingSyncMsg = String(state.albumSyncNotice.get(hotel.id) || '').trim();
        const r2SyncStatus = el('p', existingSyncMsg, 'p4note tt-album-r2-sync-status');
        r2SyncStatus.setAttribute('data-tt-album-r2-status', '1');
        r2SyncStatus.setAttribute('role', 'status');
        if (!existingSyncMsg) r2SyncStatus.hidden = true;

        if (canManagePhotos && albumDriveUrl) {
          const syncDriveBtn = btn('Đồng bộ đủ ảnh Drive → R2', async () => {
            syncDriveBtn.disabled = true;
            r2SyncStatus.hidden = false;
            r2SyncStatus.textContent = 'Đang quét toàn bộ thư mục con Google Drive…';
            try {
              const tok = await (typeof opts.getIdToken === 'function' ? opts.getIdToken() : getEffectiveToken()).catch(() => null);
              if (!tok) throw new Error('Vui lòng đăng nhập Quản trị viên / Sản phẩm để đồng bộ ảnh.');
              const callApi = async (payload) => {
                const res = await fetch('/api/media-migrate-r2', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
                  body: JSON.stringify(payload)
                });
                const j = await res.json().catch(() => null);
                if (!res.ok || !j?.ok) throw new Error(j?.error || `HTTP ${res.status}`);
                return j;
              };
              const crawl = await callApi({
                action: 'crawl_drive_folder',
                hotelId: hotel.id,
                driveUrl: albumDriveUrl
              });
              if (crawl.mediaStatus === 'DRIVE_PRIVATE_403') {
                const saHint = crawl.serviceAccountEmail
                  ? ` Chia sẻ quyền Người xem cho ${crawl.serviceAccountEmail} rồi thử lại.`
                  : '';
                const msg = `Thư mục Drive đang riêng tư (403).${saHint}`;
                r2SyncStatus.textContent = msg;
                state.albumSyncNotice.set(hotel.id, msg);
                return;
              }
              const discovered = Array.isArray(crawl.discoveredPhotos) ? crawl.discoveredPhotos : [];
              const totalFolders = Number(crawl.totalFolders || (Array.isArray(crawl.folderSummary) ? crawl.folderSummary.length : 0));
              if (!discovered.length) {
                const msg = `Quét thấy ${totalFolders} thư mục · 0 ảnh hợp lệ (${crawl.mediaStatus || 'DRIVE_EMPTY'}).`;
                r2SyncStatus.textContent = msg;
                state.albumSyncNotice.set(hotel.id, msg);
                return;
              }
              const CHUNK_SIZE = 20;
              const totalChunks = Math.ceil(discovered.length / CHUNK_SIZE);
              let pushedCount = 0;
              for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
                const chunk = discovered.slice(chunkIdx * CHUNK_SIZE, (chunkIdx + 1) * CHUNK_SIZE);
                r2SyncStatus.textContent = `Quét thấy ${totalFolders} thư mục · ${discovered.length} ảnh -> Đang đẩy R2 ${pushedCount}/${discovered.length}…`;
                const ing = await callApi({
                  action: 'ingest_hotel_drive',
                  hotelId: hotel.id,
                  sourceUrl: albumDriveUrl,
                  trackedFolderIds: crawl.trackedFolderIds || [],
                  drivePhotos: chunk,
                  persistToFirestore: true,
                  mode: chunkIdx === 0 ? 'replace' : 'append',
                  chunkIndex: chunkIdx,
                  totalChunks,
                  isFinalChunk: chunkIdx === totalChunks - 1
                });
                const okChunk = Number(ing.migratedCount || 0) + Number(ing.reusedR2Count || 0);
                pushedCount += okChunk > 0 ? okChunk : chunk.length;
                r2SyncStatus.textContent = `Quét thấy ${totalFolders} thư mục · ${discovered.length} ảnh -> Đã đẩy R2 ${Math.min(pushedCount, discovered.length)}/${discovered.length}`;
              }
              const finalMsg = `Quét thấy ${totalFolders} thư mục · ${discovered.length} ảnh -> Đã đẩy R2 ${Math.min(pushedCount, discovered.length)}/${discovered.length}`;
              state.albumSyncNotice.set(hotel.id, finalMsg);
              state.mediaCache.delete(hotel.id);
              await renderHotelDetail(rightPane, hotel);
            } catch (err) {
              r2SyncStatus.textContent = `Lỗi đồng bộ Drive → R2: ${err?.message || 'Không thể kết nối máy chủ.'}`;
            } finally {
              syncDriveBtn.disabled = false;
            }
          }, 'action soft');
          syncDriveBtn.setAttribute('data-tt-album-r2-sync-btn', '1');
          albumHeadActs.append(syncDriveBtn);
        }
        if (full.albumUrl && /^https?:\/\//i.test(full.albumUrl)) {
          const isDriveUrl = /drive\.google\.com/i.test(full.albumUrl);
          const driveLink = el('a', isDriveUrl ? 'Mở toàn bộ thư mục Drive gốc' : 'Mở thư viện ảnh Website khách sạn', 'action p4primary');
          driveLink.href = full.albumUrl; driveLink.target = '_blank'; driveLink.rel = 'noopener noreferrer';
          albumHeadActs.append(driveLink);
        }
        if (albumHeadActs.childElementCount) albumHead.append(albumHeadActs);
        albumSec.append(albumHead);
        if (canManagePhotos && albumDriveUrl) albumSec.append(r2SyncStatus);

        if (albumPhotos.length) {
          const allUrls = albumPhotos.map(p => p.url);
          const groups = new Map();
          albumPhotos.forEach((p, idx) => {
            const g = p.group || 'Ảnh khách sạn';
            if (!groups.has(g)) groups.set(g, []);
            groups.get(g).push({ ...p, flatIdx: idx });
          });

          const savedFilter = state.albumFolderFilter.get(hotel.id) || '__ALL__';
          let activeGroup = (savedFilter === '__ALL__' || groups.has(savedFilter)) ? savedFilter : '__ALL__';
          const pillButtons = [];
          const groupsHost = el('div', undefined, 'tt-album-groups-host');

          const renderAlbumGroups = () => {
            groupsHost.replaceChildren();
            for (const pb of pillButtons) {
              const isAct = pb.getAttribute('data-tt-album-folder') === activeGroup;
              pb.classList.toggle('is-active', isAct);
              pb.setAttribute('aria-selected', isAct ? 'true' : 'false');
            }
            const entriesToRender = activeGroup === '__ALL__'
              ? [...groups.entries()]
              : (groups.has(activeGroup) ? [[activeGroup, groups.get(activeGroup)]] : [...groups.entries()]);

            for (const [groupName, items] of entriesToRender) {
              const gWrap = el('div', undefined, 'tt-album-group');
              gWrap.setAttribute('data-tt-album-group', groupName);
              gWrap.append(el('h3', `${groupName} (${items.length})`, 'tt-album-group-title'));
              const grid = el('div', undefined, 'tt-album-grid');
              const groupUrls = items.map(x => x.url);
              items.forEach((item, localIdx) => {
                const tile = el('button', undefined, 'tt-album-tile');
                tile.type = 'button';
                const im = el('img');
                im.src = item.thumb || item.url;
                im.alt = item.name || groupName;
                im.loading = 'lazy';
                tile.append(im);
                const verifiedRoom = getVerifiedRoomLabel(mergedHotelPhotoMeta, item.url);
                if (verifiedRoom) tile.append(el('span', verifiedRoom, 'tt-photo-room-chip'));
                else if (item.name && item.name !== hotel.hotelName) tile.append(el('span', item.name, 'tt-album-cap'));
                tile.onclick = () => {
                  if (activeGroup === '__ALL__') {
                    openLightbox(allUrls, hm.videoUrl || '', item.flatIdx);
                  } else {
                    openLightbox(groupUrls, hm.videoUrl || '', localIdx);
                  }
                };
                grid.append(tile);
              });
              gWrap.append(grid);
              groupsHost.append(gWrap);
            }
          };

          if (groups.size >= 2) {
            const filterBar = el('div', undefined, 'tt-album-filter-bar');
            filterBar.setAttribute('role', 'tablist');
            filterBar.setAttribute('aria-label', 'Lọc ảnh theo thư mục');
            filterBar.style.display = 'flex';
            filterBar.style.flexWrap = 'wrap';
            filterBar.style.gap = '6px';
            filterBar.style.margin = '0 0 14px';

            const makePill = (label, folderKey) => {
              const b = el('button', label, 'tt-album-pill');
              b.type = 'button';
              b.setAttribute('role', 'tab');
              b.setAttribute('data-tt-album-folder', folderKey);
              b.onclick = () => {
                activeGroup = folderKey;
                state.albumFolderFilter.set(hotel.id, folderKey);
                renderAlbumGroups();
              };
              pillButtons.push(b);
              return b;
            };

            filterBar.append(makePill(`Tất cả (${albumPhotos.length})`, '__ALL__'));
            for (const [groupName, items] of groups.entries()) {
              filterBar.append(makePill(`${groupName} (${items.length})`, groupName));
            }
            albumSec.append(filterBar);
          }

          renderAlbumGroups();
          albumSec.append(groupsHost);
        } else if (full.albumUrl) {
          const isDriveUrl = /drive\.google\.com/i.test(full.albumUrl);
          albumSec.append(el('p', isDriveUrl ? 'Mở thư mục Drive ở trên để xem ảnh.' : 'Mở thư viện ảnh chính thức trên Website khách sạn ở nút phía trên.', 'p4note'));
        }
        frag.append(albumSec);
      } catch (_) {
        frag.append(el('p', 'Tạm ẩn thư viện ảnh.', 'p4note'));
      }
      preparePaneClear(detailBody);
      detailBody.replaceChildren(frag);
      hydratePaneOverrides(rightPane, 'hotel-detail');
      btnShot.disabled = true;
      opts.onDetailSettled?.();
      return;
    }

    // RATES & POLICIES TAB VIEW
    // 1. Compact CTV Markup Bar (live recalculates every table cell below in <2ms for Mirror 1:1!)
    let onMarkupFastUpdate = null;
    frag.append(renderMarkupBar('/phòng/đêm', () => {
      if (typeof onMarkupFastUpdate === 'function') {
        onMarkupFastUpdate();
      } else {
        renderHotelDetail(rightPane, hotel);
      }
    }, { presets: MARKUP_PRESETS_ROOM, showPresets: true }));

    // 2. 5-Photo Bento Gallery Strip (isolated try/catch so broken media never blocks rate tables!)
    try {
      if (albumPhotos.length > 0) {
        const allUrls = albumPhotos.map(p => p.url);
        const previewList = albumPhotos.slice(0, 5);
        const coverFocal = resolvePerPhotoFocal(
          previewList[0]?.url || previewList[0]?.thumb || '',
          mergedHotelPhotoMeta,
          { coverFit: hm.coverFit || effectiveMediaDoc?.coverFit, coverPosition: hm.coverPosition || effectiveMediaDoc?.coverPosition },
          hm.orderedUrls?.[0] || effectiveMediaDoc?.orderedUrls?.[0] || hm.thumbnail || ''
        );
        const bento = tagSlot(el('div', undefined, `tt-bento-gallery tt-bento-n${previewList.length}`), 'bento-gallery');
        previewList.forEach((photo, idx) => {
          const tile = el('button', undefined, 'tt-bento-tile' + (idx === 0 ? ' main' : ''));
          tile.type = 'button';
          const im = tagSlot(el('img'), idx === 0 ? 'cover-thumb' : `gallery-thumb-${idx}`);
          im.src = photo.thumb || photo.url;
          im.alt = photo.name || `${hotel.hotelName} - Ảnh ${idx + 1}`;
          im.loading = idx === 0 ? 'eager' : 'lazy';
          if (idx === 0) {
            im.style.objectFit = coverFocal.coverFit;
            im.style.objectPosition = coverFocal.coverPosition;
          }
          tile.append(im);
          if (idx >= 2 && idx <= 4) {
            const verifiedRoom = getVerifiedRoomLabel(mergedHotelPhotoMeta, photo.url);
            if (verifiedRoom) {
              tile.append(el('span', verifiedRoom, 'tt-photo-room-chip'));
            }
          }
          if (idx === previewList.length - 1 && albumPhotos.length > 5) {
            const more = el('span', `+${albumPhotos.length - 5} ảnh · Xem tất cả`, 'tt-bento-more');
            tile.append(more);
            tile.onclick = () => { state.detailView = 'album'; renderHotelDetail(rightPane, hotel); };
          } else if (idx === 2 && albumPhotos.length > 3) {
            const mobMore = el('span', `+${albumPhotos.length - 3} ảnh · Xem tất cả`, 'tt-bento-more tt-bento-more-mob');
            tile.append(mobMore);
            tile.onclick = () => {
              if (window.innerWidth <= 720) { state.detailView = 'album'; renderHotelDetail(rightPane, hotel); }
              else openLightbox(allUrls, hm.videoUrl || '', idx);
            };
          } else {
            tile.onclick = () => openLightbox(allUrls, hm.videoUrl || '', idx);
          }
          bento.append(tile);
        });
        frag.append(bento);
      }
    } catch (_) {
      frag.append(el('p', 'Tạm ẩn thư viện ảnh.', 'p4note'));
    }

    // 3. Google Sheet Mẫu 04 Frame (exact Ville De Mont style from Địa chỉ/Hotline downwards!)
    const sheetFrame = el('div', undefined, 'tt-sheet-frame');
    sheetFrame.id = 'tt-hotel-rates-anchor';
    sheetFrame.setAttribute('data-hotel-rates-anchor', '1');

    // 3a. Top 2-column Metadata Sheet Grid
    // Mục 7: Remove "Người phụ trách" from CTV portal (still kept in Sheet & QTV Quick Edit dialog!)
    // Mục 8: Remove duplicate "Album ảnh" row (keep single "Album ảnh (số ảnh)" tab button + Bento strip!)
    // Mục 13: Cleanly split Hotline vs Website
    const metaRows = [];
    const { hotline: cleanHotline, website: cleanWebsite } = splitHotlineAndWebsite(full.hotline, full.website);
    if (full.address || hotel.address) metaRows.push({ lbl: 'Địa chỉ', val: full.address || hotel.address });
    if (cleanHotline) metaRows.push({ lbl: 'Hotline KS', val: cleanHotline, href: 'tel:' + cleanHotline.replace(/[^\d+]/g, '') });
    if (cleanWebsite && /^https?:\/\//i.test(cleanWebsite)) metaRows.push({ lbl: 'Website', val: cleanWebsite, href: cleanWebsite, ext: true });
    if (full.bookingPeriod) metaRows.push({ lbl: 'Thời gian đặt', val: full.bookingPeriod });
    if (full.stayPeriod) metaRows.push({ lbl: 'Thời gian lưu trú', val: full.stayPeriod });
    const updDisplay = full.sheetUpdatedDate || (full.updatedAt ? (/^\d{4}-\d{2}-\d{2}/.test(String(full.updatedAt)) ? viDate(String(full.updatedAt).slice(0, 10)) : String(full.updatedAt)) : '');
    if (updDisplay) metaRows.push({ lbl: 'Ngày cập nhật', val: updDisplay });
    if (full.targetAudience) metaRows.push({ lbl: 'Đối tượng áp dụng', val: full.targetAudience });
    if (metaRows.length) {
      const metaTbl = el('table', undefined, 'tt-sheet-meta-table');
      const mtb = el('tbody');
      for (const mr of metaRows) {
        const tr = el('tr');
        const th = el('th', String(mr.lbl ?? '').normalize('NFC')); th.scope = 'row';
        const td = el('td');
        const safeVal = String(mr.val ?? '').normalize('NFC');
        if (mr.onClick) {
          const lb = btn(safeVal, mr.onClick, 'tt-sheet-link-btn');
          td.append(lb);
        } else if (mr.href) {
          const a = el('a', safeVal); a.href = mr.href;
          if (mr.ext) { a.target = '_blank'; a.rel = 'noopener'; }
          td.append(a);
        } else {
          td.textContent = safeVal;
        }
        tr.append(th, td);
        mtb.append(tr);
      }
      metaTbl.append(mtb);
      sheetFrame.append(metaTbl);
    }

    const allExportTables = [];
    const rawProgs = (full.programs || []).filter(p => p && publicText(p.title) && p.expired !== true);
    const progs = (state.market && state.market !== 'all')
      ? (() => {
        const matched = rawProgs.filter((p) => matchesHotelMarketFilter(p, state.market));
        return matched.length ? matched : rawProgs;
      })()
      : rawProgs;
    if (!progs.length) {
      const emptyRow = el('div', 'Chưa có bảng giá số tự động. Vui lòng bấm "Hỏi phòng Sale" để nhận báo giá mới nhất.', 'tt-sheet-empty');
      sheetFrame.append(emptyRow);
    }

    // Mục 3 & 9: Program jump bar — shows ONLY program types this hotel has; clicking smoothly jumps to that section WITHOUT hiding other tables!
    const progKindLabels = {
      promo: 'Khuyến mãi',
      promotion: 'Khuyến mãi',
      commit: 'Commit',
      contract: 'Hợp đồng',
      voucher: 'Voucher',
      top_account: 'Commit / Voucher',
      package: 'Gói / Combo',
      addon_service: 'Dịch vụ thêm',
      other: 'Bảng giá'
    };
    const progAnchors = [];
    const jumpBar = el('div', undefined, 'tt-prog-jump-bar');
    sheetFrame.append(jumpBar);

    const buildMergedRateTableEl = (t, isFullscreen = false) => {
      const rateColCount = Math.max(1, (t.shortColumns ? t.shortColumns.length - 1 : t.columns.length - 2));
      const tbl = el('table', undefined, `p4table tt-sheet-rate-table tt-merged-room-table${rateColCount >= 5 ? ' tt-many-cols' : ''}${isFullscreen ? ' tt-ft-table' : ''}`);
      const th = el('thead'), hr = el('tr');
      const hdrCols = t.shortColumns && t.shortColumns.length ? t.shortColumns : ['Hạng phòng', ...t.columns.slice(2)];
      hdrCols.forEach((c, cIdx) => {
        const fullTitle = String(cIdx === 0 ? 'Hạng phòng & Số khách' : (t.footnotes?.[cIdx - 1]?.full || c)).normalize('NFC');
        const x = el('th', String(c ?? '').normalize('NFC'), cIdx === 0 ? 'tt-sheet-col-room' : 'tt-sheet-col-rate');
        x.scope = 'col';
        if (fullTitle) x.title = fullTitle;
        hr.append(x);
      });
      th.append(hr); tbl.append(th);
      const tb = el('tbody');
      for (const rr of t.rows) {
        const tr = el('tr');
        // Col 0: Room Name + Occupancy / Description stacked cleanly underneath (A1: both Desktop & Mobile!)
        const roomCell = el('th', undefined, 'tt-sheet-room-cell');
        roomCell.scope = 'row';
        const { room: roomTitle, sub: roomSub } = splitRoomAndDescription(rr[0], rr[1]);
        roomCell.append(el('span', (roomTitle || '—').normalize('NFC'), 'tt-room-name'));
        if (roomSub) roomCell.append(el('small', roomSub.normalize('NFC'), 'tt-room-sub'));
        tr.append(roomCell);
        // Rate columns (from index 2 onwards in rr)
        for (let i = 2; i < rr.length; i++) {
          const cell = rr[i];
          const isNum = typeof cell === 'number';
          const isTextCol = Boolean(t.textColumns?.[i]) || (typeof cell === 'string' && cell !== '—' && cell.length > 10);
          const text = isNum ? shortMoney(cell) : String(cell ?? '—').normalize('NFC');
          const cls = isTextCol ? 'tt-sheet-benefit-cell' : 'tt-price-cell tt-sheet-num';
          tr.append(el('td', text, cls));
        }
        tb.append(tr);
      }
      tbl.append(tb);
      const vpMode = isFullscreen ? 'fullscreen' : ((globalThis.innerWidth || 1024) <= 720 ? 'mobile' : 'desktop');
      const boxW = isFullscreen
        ? Math.max(760, (globalThis.innerWidth || 1280) - 48)
        : Math.max(320, detailPaneWidth());
      enhanceDomTableAutoFit(tbl, { viewportMode: vpMode, containerWidth: boxW });
      return tbl;
    };

    const buildTableFootnoteEl = (t) => {
      const fns = Array.isArray(t.footnotes) ? t.footnotes : [];
      if (!fns.length && !t.unit) return null;
      const box = el('div', undefined, 'tt-table-footnote');
      if (t.unit) box.append(el('p', `Đơn vị tính: ${t.unit}${t.market ? ' · Thị trường: ' + t.market : ''}`, 'tt-tf-unit'));
      const detailed = fns.filter(f => f && f.full && normalize(f.full) !== normalize(f.short));
      if (detailed.length) {
        const ul = el('ul', undefined, 'tt-tf-list');
        for (const f of detailed) {
          ul.append(el('li', `${f.short}: ${f.full}`));
        }
        box.append(ul);
      }
      return box;
    };

    const detailPaneWidth = () => {
      const w = rightPane?.clientWidth || 0;
      if (w >= 280) return Math.max(280, w - 36);
      const vw = globalThis.innerWidth || 1024;
      return vw <= 720 ? Math.max(320, vw - 28) : Math.max(680, Math.min(920, vw - 440));
    };

    const mirrorPayload = normalizeSheetMirrorPayload(full.sheetMirror);
    const hasSheetMirror = mirrorPayload.blocks.length > 0;
    let firstPolicyAnchorSet = false;

    if (hasSheetMirror) {
      // Still collect export tables from structured programs for PNG screenshot button
      for (const p of progs) {
        allExportTables.push(...applyMarkupToTables(buildRateTables(p), state.markup));
      }
      const mirrorWrap = el('div', undefined, 'tt-sheet-mirror-wrap');
      let curTitle = hotel.hotelName || 'Bảng giá';
      let mirrorAnchorIdx = 0;
      const mirrorBlocks = Array.isArray(mirrorPayload.blocks) ? mirrorPayload.blocks : [];
      const MIRROR_POLICY_HDR_RE = /\b(?:CHINH\s*SACH|PHU\s*THU|SURCHARGE|GIA\s*BAO\s*GOM|BAO\s*GOM|INCLUSION|KHONG\s*BAO\s*GOM|TRE\s*EM|CHILD|GIUONG\s*PHU|EXTRA\s*BED|BUA\s*AN|HOAN\s*HUY|HUY\s*PHONG|CANCEL|DIEU\s*KIEN|QUY\s*DINH|LUU\s*Y|GHI\s*CHU|POLICY|UU\s*DAI|OFFER)\b/i;

      const applySheetBannerStyle = (boxEl, blkObj, textEl = null) => {
        if (!boxEl || !blkObj || typeof blkObj !== 'object') return;
        const txtTarget = textEl || boxEl;
        boxEl.setAttribute('data-tt-mirror-exact', '1');
        if (txtTarget.style) txtTarget.style.textTransform = 'none';
        const rawBg = typeof blkObj.bg === 'string' ? blkObj.bg.trim() : '';
        const hasBg = /^#[0-9a-fA-F]{3,6}$/.test(rawBg) && rawBg.toLowerCase() !== '#ffffff';
        const rawFg = typeof blkObj.fg === 'string' ? blkObj.fg.trim() : '';
        const hasFg = /^#[0-9a-fA-F]{3,6}$/.test(rawFg);
        if (hasBg && boxEl.style) {
          boxEl.style.backgroundColor = rawBg;
          boxEl.style.borderColor = 'rgba(15, 23, 42, 0.14)';
        }
        if ((hasFg || hasBg) && txtTarget.style) {
          const effBg = hasBg ? rawBg : '#ffffff';
          txtTarget.style.color = resolveReadableFg(effBg, hasFg ? rawFg : '#1E293B');
        }
        const rawA = String(blkObj.a || '').trim().toLowerCase();
        if (rawA === 'l' || rawA === 'left') boxEl.style.textAlign = 'left';
        else if (rawA === 'c' || rawA === 'center') boxEl.style.textAlign = 'center';
        else if (rawA === 'r' || rawA === 'right') boxEl.style.textAlign = 'right';
        const fsNum = Number(blkObj.fs);
        if (Number.isFinite(fsNum) && fsNum > 0 && txtTarget.style) {
          txtTarget.style.fontSize = `${fsNum}pt`;
        }
        const mappedFont = resolveMirrorFontFamily(blkObj.ff || blkObj.fontFamily);
        if (mappedFont && txtTarget.style) {
          txtTarget.style.fontFamily = mappedFont;
        }
        if (blkObj.i && txtTarget.style) txtTarget.style.fontStyle = 'italic';
        if (blkObj.b === 0 || blkObj.b === false) txtTarget.style.fontWeight = '400';
        else if (blkObj.b === 1 || blkObj.b === true) txtTarget.style.fontWeight = '700';
      };

      const hasFollowingRoomRateTableInProgram = (startIdx) => {
        for (let k = startIdx + 1; k < mirrorBlocks.length; k++) {
          const nxt = mirrorBlocks[k];
          if (!nxt || !nxt.type) continue;
          if (nxt.type === 'program_banner') return false;
          if (nxt.type === 'text_block') {
            const lines = Array.isArray(nxt.lines) ? nxt.lines : [];
            const txt0 = typeof lines[0] === 'string' ? lines[0] : String(lines[0]?.t || '');
            const firstLine = txt0.split('\n')[0].trim();
            if (lines.length <= 2 && firstLine && firstLine.length <= 85 && !/^[-•+*]\s/.test(firstLine) && !MIRROR_POLICY_HDR_RE.test(normalize(firstLine))) {
              continue;
            }
            return false;
          }
          if (nxt.type === 'section_header') {
            const folded = normalize((nxt.text || '').split('\n')[0] || '');
            if (MIRROR_POLICY_HDR_RE.test(folded)) return false;
            continue;
          }
          if (nxt.type === 'table') {
            return Boolean(nxt.isRoomRateTable);
          }
        }
        return false;
      };

      const pendingProgramUnits = new Set();
      const flushProgramUnitFootnote = () => {
        if (!pendingProgramUnits.size) return;
        const fnBox = el('div', undefined, 'tt-table-footnote');
        const baseUnitTxt = `Đơn vị tính: ${[...pendingProgramUnits].join(' / ')}`;
        const pUnit = el('p', state.markup > 0 ? `${baseUnitTxt} · Đã cộng ${shortMoney(state.markup)}đ/đêm` : baseUnitTxt, 'tt-tf-unit');
        pUnit.setAttribute('data-unit-base', baseUnitTxt);
        fnBox.append(pUnit);
        mirrorWrap.append(fnBox);
        pendingProgramUnits.clear();
      };

      for (let bi = 0; bi < mirrorBlocks.length; bi++) {
        const blk = mirrorBlocks[bi];
        if (!blk || !blk.type) continue;
        if (blk.type === 'program_banner') {
          flushProgramUnitFootnote();
          const banner = el('div', undefined, 'tt-sheet-prog-banner tt-mirror-prog-banner');
          const secId = `tt-mirror-prog-${hotel.id.slice(0, 8)}-${mirrorAnchorIdx++}`;
          banner.id = secId;
          const bannerTxt = cleanMultiline(blk.text);
          const h2 = el('h2', bannerTxt);
          banner.append(h2);
          applySheetBannerStyle(banner, blk, h2);
          mirrorWrap.append(banner);
          const singleTitle = cleanUi(blk.text);
          curTitle = singleTitle || curTitle;
          if (isRealProgramBannerForJumpBar(mirrorBlocks, bi)) {
            const labelParts = splitProgramJumpLabel(bannerTxt || singleTitle || curTitle);
            progAnchors.push({
              sec: banner,
              secId,
              kindKey: 'mirror',
              label: labelParts.main || singleTitle || curTitle,
              subLabel: labelParts.sub || '',
              title: singleTitle || curTitle
            });
          }
        } else if (blk.type === 'section_header') {
          const barCls = !firstPolicyAnchorSet ? 'tt-policies-anchor tt-sheet-sec-bar tt-mirror-sec-bar' : 'tt-sheet-sec-bar tt-mirror-sec-bar';
          firstPolicyAnchorSet = true;
          const hdrTxt = cleanMultiline(blk.text);
          const bar = el('div', hdrTxt, barCls);
          if (/\b(?:ƯU ĐÃI|UU DAI|OFFER|LONG STAY|EARLY BIRD)\b/i.test(hdrTxt)) bar.classList.add('tt-sheet-offer-bar');
          applySheetBannerStyle(bar, blk);
          mirrorWrap.append(bar);
          curTitle = cleanUi(blk.text) || curTitle;
        } else if (blk.type === 'table') {
          const rendered = renderSheetMirrorTable(blk, mirrorPayload.sp, {
            markup: state.markup,
            containerWidth: detailPaneWidth()
          });
          mirrorWrap.append(rendered.frame);
          detachImg.push(rendered.destroy);
          if (blk.isRoomRateTable) {
            const units = [...new Set((blk.rows || []).flatMap(r => (r || []).map(c => c?.u ? unitLabel(c.u) : '')).filter(Boolean))];
            for (const u of units) pendingProgramUnits.add(u);
            if (!hasFollowingRoomRateTableInProgram(bi)) {
              flushProgramUnitFootnote();
            }
          }
        } else if (blk.type === 'text_block' && Array.isArray(blk.lines) && blk.lines.length) {
          flushProgramUnitFootnote();
          const tbBox = renderMirrorTextBlock(document, blk.lines, {
            className: !firstPolicyAnchorSet ? 'tt-policies-anchor tt-mirror-text-block' : 'tt-mirror-text-block'
          });
          firstPolicyAnchorSet = true;
          mirrorWrap.append(tbBox);
        }
      }
      flushProgramUnitFootnote();
      sheetFrame.append(mirrorWrap);
      onMarkupFastUpdate = () => {
        applyMarkupToMirrorContainer(mirrorWrap, state.markup);
        for (const fnEl of mirrorWrap.querySelectorAll('.tt-tf-unit[data-unit-base]')) {
          const baseTxt = fnEl.getAttribute('data-unit-base') || '';
          fnEl.textContent = state.markup > 0
            ? `${baseTxt} · Đã cộng ${shortMoney(state.markup)}đ/đêm`
            : baseTxt;
        }
        allExportTables.length = 0;
        for (const p of progs) {
          allExportTables.push(...applyMarkupToTables(buildRateTables(p), state.markup));
        }
      };
    } else {
      for (const [progIdx, p] of progs.entries()) {
        const tables = applyMarkupToTables(buildRateTables(p), state.markup);
        allExportTables.push(...tables);
        const { packages: incPackages, commonOffers } = extractStructuredIncludesAndOffers(p);
        const childrenVals = (Array.isArray(p.children) ? p.children : []).map(lineText).map(formatChildPolicyLine).filter(Boolean);
        const surchargeVals = (Array.isArray(p.surcharges) ? p.surcharges : []).map(lineText).map(stripLeadingBullet).filter(Boolean);
        const condSeen = new Set();
        const condVals = (Array.isArray(p.conditions) ? p.conditions : []).map(lineText).map(stripLeadingBullet).filter(v => {
          if (!v) return false;
          const k = normalize(v);
          if (condSeen.has(k)) return false;
          condSeen.add(k);
          return true;
        });
        const noteVals = (Array.isArray(p.notes) ? p.notes : []).map(lineText).map(stripLeadingBullet).filter(Boolean);
        const hasAnyPolicy = incPackages.length || commonOffers.length || childrenVals.length || surchargeVals.length || condVals.length || noteVals.length;

        if (!tables.length && !hasAnyPolicy) continue;

        const sec = el('section', undefined, 'tt-sheet-prog-sec');
        const secId = `tt-prog-${hotel.id.slice(0, 8)}-${progIdx}`;
        sec.id = secId;
        if (tables.length) {
          const kindKey = String(p.kind || 'other').toLowerCase();
          const cleanTitle = cleanUi(p.title);
          const baseTitle = cleanTitle || progKindLabels[kindKey] || 'Bảng giá';
          if (!PROGRAM_JUMP_EXCLUDE_RE.test(normalize(baseTitle))) {
            const labelParts = splitProgramJumpLabel(baseTitle);
            progAnchors.push({
              sec,
              secId,
              kindKey,
              label: labelParts.main || baseTitle,
              subLabel: labelParts.sub || '',
              title: baseTitle
            });
          }
        }

        if (tables.length) {
          const banner = el('div', undefined, 'tt-sheet-prog-banner');
          banner.append(el('h2', cleanUi(p.title)));
          sec.append(banner);
        } else {
          const bar = el('div', cleanUi(p.title).toUpperCase(), 'tt-sheet-sec-bar tt-sheet-prog-policy-bar');
          sec.append(bar);
        }

        for (const t of tables) {
          const w = el('div', undefined, 'p4scroll tt-sheet-table-wrap');
          w.append(buildMergedRateTableEl(t, false));
          sec.append(w);

          const fnEl = buildTableFootnoteEl(t);
          if (fnEl) sec.append(fnEl);
        }

        if (hasAnyPolicy) {
          const polWrap = el('div', undefined, !firstPolicyAnchorSet ? 'tt-policies-anchor tt-sheet-policies' : 'tt-sheet-policies');
          firstPolicyAnchorSet = true;
          if (incPackages.length) {
            for (const pkg of incPackages) {
              const pkgBarTitle = pkg.pkgName ? `GIÁ BAO GỒM · ${pkg.pkgName}` : 'GIÁ BAO GỒM';
              const rawIncLines = pkg.groups.flatMap(g => g.items || []);
              // Keep Regency Club / Lounge privileges cleanly separated from general Giá bao gồm!
              const baseInc = [], clubInc = [];
              let inClub = false;
              for (const ln of rawIncLines) {
                if (/^(?:ĐẶC QUYỀN|QUYỀN LỢI).*?(?:REGENCY CLUB|CLUB LOUNGE|EXECUTIVE LOUNGE)/i.test(ln)) { inClub = true; continue; }
                if (inClub) clubInc.push(ln);
                else baseInc.push(ln);
              }
              if (baseInc.length) {
                polWrap.append(el('div', pkgBarTitle, 'tt-sheet-sec-bar'));
                const ul = el('ul', undefined, 'tt-sheet-sec-rows tt-policy-list');
                for (const v of baseInc) ul.append(el('li', v));
                polWrap.append(ul);
              }
              if (clubInc.length) {
                polWrap.append(el('div', 'ĐẶC QUYỀN SỬ DỤNG REGENCY CLUB / LOUNGE', 'tt-sheet-sec-bar'));
                const ul = el('ul', undefined, 'tt-sheet-sec-rows tt-policy-list');
                for (const v of clubInc) ul.append(el('li', v));
                polWrap.append(ul);
              }
              if (pkg.offers.length) {
                polWrap.append(el('div', pkg.pkgName ? `ƯU ĐÃI · ${pkg.pkgName}` : 'ƯU ĐÃI', 'tt-sheet-sec-bar tt-sheet-offer-bar'));
                const ul = el('ul', undefined, 'tt-sheet-sec-rows tt-policy-list');
                for (const v of pkg.offers) ul.append(el('li', v));
                polWrap.append(ul);
              }
            }
          }
          if (commonOffers.length) {
            polWrap.append(el('div', 'ƯU ĐÃI', 'tt-sheet-sec-bar tt-sheet-offer-bar'));
            const ul = el('ul', undefined, 'tt-sheet-sec-rows tt-policy-list');
            for (const v of commonOffers) ul.append(el('li', v));
            polWrap.append(ul);
          }
          const tailBlocks = [
            ['CHÍNH SÁCH TRẺ EM', childrenVals],
            ['PHỤ THU / PHỤ PHÍ NGOÀI GÓI', surchargeVals],
            ['ĐIỀU KIỆN ÁP DỤNG & LƯU TRÚ', condVals],
            ['LƯU Ý / GHI CHÚ', noteVals]
          ];
          for (const [label, vals] of tailBlocks) {
            if (!vals.length) continue;
            polWrap.append(el('div', label, 'tt-sheet-sec-bar'));
            const ul = el('ul', undefined, 'tt-sheet-sec-rows tt-policy-list');
            for (const v of vals) ul.append(el('li', v));
            polWrap.append(ul);
          }
          sec.append(polWrap);
        }
        sheetFrame.append(sec);
      }
    }

    if (progAnchors.length >= 2) {
      jumpBar.setAttribute('role', 'region');
      jumpBar.setAttribute('aria-label', 'Chọn chương trình');
      const jumpTitle = el('div', 'CHỌN CHƯƠNG TRÌNH', 'tt-prog-jump-title');
      const jumpList = el('div', undefined, 'tt-prog-jump-list');
      jumpBar.append(jumpTitle, jumpList);

      const seenLabels = new Map();
      progAnchors.forEach((a, idx) => {
        const dedupeKey = `${a.label}||${a.subLabel || ''}`;
        const cnt = (seenLabels.get(dedupeKey) || 0) + 1;
        seenLabels.set(dedupeKey, cnt);
        const mainText = cnt > 1 ? `${a.label} (${cnt})` : a.label;
        const jb = btn(undefined, () => {
          jumpList.querySelectorAll('.tt-prog-jump-btn').forEach(b => {
            b.classList.remove('active');
            b.setAttribute('aria-pressed', 'false');
          });
          jb.classList.add('active');
          jb.setAttribute('aria-pressed', 'true');
          scrollToProgramTarget(a.sec, rightPane);
        }, idx === 0 ? 'tt-prog-jump-btn active' : 'tt-prog-jump-btn');
        jb.setAttribute('aria-pressed', idx === 0 ? 'true' : 'false');
        jb.title = a.title;
        jb.append(el('span', mainText, 'tt-prog-jump-main'));
        if (a.subLabel) {
          jb.append(el('span', a.subLabel, 'tt-prog-jump-sub'));
        }
        jumpList.append(jb);
      });
    } else {
      jumpBar.remove();
    }

    sheetFrame.setAttribute('data-tt-sheet-locked', hotel.id);
    if (full.sheetGid || hotel.sheetGid) sheetFrame.setAttribute('data-tt-sheet-gid', String(full.sheetGid || hotel.sheetGid));
    frag.append(sheetFrame);

    // Zone 6: hotel_after_tables + dynamic anchor hotel:after-tables below Sheet tables
    frag.append(createZoneContainer('hotel_after_tables', detailZonesData, detailZOpts), makeDynAnchor('hotel:after-tables'));

    if (mySeq !== detailRenderSeq || state.selectedId !== hotel.id) return;
    preparePaneClear(detailBody);
    detailBody.replaceChildren(frag);
    hydratePaneOverrides(rightPane, 'hotel-detail');

    // Bind 1:1 Screenshot PNG button (prefers modern-screenshot on sheetMirror, falls back to legacy canvas)
    const legacyExportModel = (allExportTables.length && full.updatedAt) ? {
      hotel: (full.fullHotelName || hotel.fullHotelName || hotel.hotelName) + (state.markup > 0 ? ' (Giá báo khách)' : ''),
      stars: hotel.stars,
      updatedAt: full.updatedAt,
      programs: allExportTables,
      approved: true,
      stale: false
    } : null;
    detachImg.push(bindMirrorTableImageButton(btnShot, legacyExportModel, full.sheetMirror, {
      statusNode: shotStat,
      getMarkup: () => state.markup,
      hotelName: full.fullHotelName || hotel.fullHotelName || hotel.hotelName,
      updatedAt: full.updatedAt || hotel.updatedAt || ''
    }));
    if (scrollToRates) {
      expandCollapsedRatesIn(detailBody);
      scrollToHotelRatesAnchor(detailBody, rightPane);
    }
    opts.onDetailSettled?.();
    } catch (renderErr) {
      if (mySeq !== detailRenderSeq || state.selectedId !== hotel.id) return;
      detailLoadFailed = true;
      lastLoadError = renderErr;
      try { window.__ttRecordRuntimeError?.('renderHotelDetail', renderErr, { hotelId: hotel?.id }); } catch (_) {}
      innerTabBar.hidden = false;
      innerTabBar.replaceChildren(
        tagSlot(btn('Bảng giá & Chính sách', handleOpenRatesTab, 'tt-dtab active'), 'tab-rates')
      );
      renderHotelErrorFallback(detailBody, renderErr, retryHotelDetail);
      btnShot.disabled = true;
      if (scrollToRates) {
        scrollToHotelRatesAnchor(detailBody, rightPane);
      }
    } finally {
      if (mySeq === detailRenderSeq) detailBody.removeAttribute('aria-busy');
    }
  }

  function selectHotel(hotelId) {
    const h = state.hotels.find(x => x.id === hotelId);
    if (!h) return false;
    if (state.selectedId !== hotelId) { state.markup = 0; state.customMarkup = ''; state.detailView = 'rates'; }
    state.selectedId = hotelId;
    state.selectedItemKind = 'hotel';
    const existingLeft = host.querySelector('.tt-split-left');
    const existingRight = host.querySelector('.tt-split-right');
    const existingSplit = host.querySelector('.tt-split');
    if (existingLeft && !existingLeft.hidden && existingRight && existingSplit) {
      lastLeftScrollTop = existingLeft.scrollTop;
      existingSplit.classList.add('has-selection');
      existingLeft.querySelectorAll('.tt-left-card').forEach(c => {
        c.classList.toggle('active', c.dataset.itemId === hotelId);
      });
      emitStateChange();
      renderHotelDetail(existingRight, h);
      existingLeft.scrollTop = lastLeftScrollTop;
      return true;
    }
    draw();
    return true;
  }

  function draw() {
    stopSlider();
    const prevLeft = host.querySelector('.tt-split-left');
    if (prevLeft) lastLeftScrollTop = prevLeft.scrollTop;
    preparePaneClear(host);
    host.replaceChildren();
    ensureHubV694Styles(document);

    emitStateChange();

    // T23-M15 + [15.1] & T23-M17 + [17.1]: Sync #tt-company-strip (3 Zalo groups + Zalo OA beside Hotline)
    // or mount a compact single-row contact bar when running standalone without #tt-company-strip.
    const hubDirectory = state.siteContent?.directory || state.siteContent?.companyDirectory || opts.directory || opts.companyDirectory || null;
    const contactSync = syncHubHeaderContactStrip({
      doc: document,
      directory: hubDirectory,
      isMobile: isHubMobileViewport()
    });
    if (!contactSync?.hydrated) {
      host.append(renderHubContactStripElement({
        doc: document,
        directory: hubDirectory,
        isMobile: isHubMobileViewport()
      }));
    }

    // Mount compact Service Cart icon button in portal header next to Bell icon + slim subtotal bar
    const effUser = getEffectiveUser();
    const cartScopeKey = resolveServiceCartScopeKey(effUser);
    const sharedCart = getSharedServiceCart(cartScopeKey);
    const salesCtxForCart = resolveHubSalesContext();
    const cartModalOpts = {
      assignedSalesEmail: salesCtxForCart.assignedSalesEmail,
      activeSalesList: salesCtxForCart.activeSalesList,
      directory: state?.siteContent?.directory || null,
      siteContent: state?.siteContent || null,
      quoteCode: salesCtxForCart.quoteCode,
      ctvUid: String(effUser?.uid || '').trim(),
      ctvCode: String(effUser?.ctvCode || '').trim(),
      ctvEmail: String(effUser?.email || '').trim(),
      ctvName: String(effUser?.displayName || effUser?.name || '').trim(),
      ctvPhone: String(effUser?.phone || effUser?.ctvPhone || '').trim(),
      isInternalSalesCheckoutActor: opts.isInternalSalesCheckoutActor,
      onSalesCheckoutToKlv: opts.onSalesCheckoutToKlv,
      getAuthToken: async () => {
        if (typeof opts.getToken === 'function') return String(await opts.getToken() || '');
        if (typeof effUser?.getToken === 'function') return String(await effUser.getToken() || '');
        return '';
      },
      onSubmit: typeof opts.onSubmitBooking === 'function' ? opts.onSubmitBooking : undefined
    };
    const hdrBar = document.getElementById?.('tt-ctv-header-bar') || null;
    if (hdrBar) {
      mountServiceCartHeaderButton({
        doc: document,
        container: hdrBar,
        cart: sharedCart,
        modalOptions: cartModalOpts,
        isInternalSalesCheckoutActor: opts.isInternalSalesCheckoutActor,
        onSalesCheckoutToKlv: opts.onSalesCheckoutToKlv
      });
    }
    mountServiceCartSubtotalBar({
      doc: document,
      host,
      cart: sharedCart,
      modalOptions: cartModalOpts,
      isInternalSalesCheckoutActor: opts.isInternalSalesCheckoutActor,
      onSalesCheckoutToKlv: opts.onSalesCheckoutToKlv
    });

    // 1. Unified Search + Destination Dropdown Bar (Single top navigation lives in #p4nav!)
    const isLandtourTab = state.tab === 'landtours';
    const bar = el('div', undefined, 'tt-bm-searchbar p4input' + (isLandtourTab ? ' tt-bm-searchbar-landtour' : ''));
    bar.setAttribute('data-tt-home-searchbar', '1');
    if (isLandtourTab) {
      bar.setAttribute('data-tt-lt-searchbar', '1');
      bar.style.display = 'flex';
      bar.style.flexWrap = 'nowrap';
      bar.style.alignItems = 'stretch';
      bar.style.gap = '8px';
    }
    const searchIn = el('input', undefined, 'tt-bm-search');
    searchIn.type = 'search';
    searchIn.setAttribute('aria-label', isLandtourTab ? 'Tìm tour' : 'Tìm khách sạn hoặc điểm đến');
    searchIn.placeholder = isLandtourTab
      ? 'Tìm tour...'
      : state.tab === 'inventory'
        ? 'Tìm quỹ phòng sẵn theo tên khách sạn hoặc tỉnh thành…'
        : 'Tìm tên khách sạn, Landtour hoặc tỉnh thành (vd: Phú Quốc, PQ, Đà Nẵng, D)…';
    if (isLandtourTab) {
      searchIn.style.flex = '1.35 1 0';
      searchIn.style.minWidth = '0';
      searchIn.style.height = '46px';
      searchIn.style.minHeight = '44px';
      searchIn.style.maxHeight = '48px';
    }
    searchIn.value = state.q;
    searchIn.oninput = () => {
      state.q = searchIn.value;
      if (!hideHotelSearch) {
      renderLeftList();
      if (lastLeftScrollTop > 0) {
        left.scrollTop = lastLeftScrollTop;
        requestAnimationFrame(() => { left.scrollTop = lastLeftScrollTop; });
      }
    }
      if (state.tab === 'landtours' && !state.selectedId) renderLandtoursGrid(right);
      opts.onFilterChange?.({ q: state.q, province: state.province });
    };

    const provSel = el('select', undefined, 'tt-bm-prov');
    provSel.setAttribute('aria-label', 'Điểm đến');
    const provMap = new Map();
    if (isLandtourTab) {
      for (const lt of getDedupedLandtours()) {
        if (!lt || lt.active === false) continue;
        const dest = String(lt.destination || '').trim();
        if (!dest) continue;
        provMap.set(dest, (provMap.get(dest) || 0) + 1);
      }
      if (!provMap.size) {
        for (const h of state.hotels) {
          if (!h.province) continue;
          provMap.set(h.province, (provMap.get(h.province) || 0) + 1);
        }
      }
      provSel.style.flex = '0.95 1 0';
      provSel.style.minWidth = '116px';
      provSel.style.height = '46px';
      provSel.style.minHeight = '44px';
      provSel.style.maxHeight = '48px';
    } else {
      for (const h of state.hotels) {
        if (!h.province) continue;
        provMap.set(h.province, (provMap.get(h.province) || 0) + 1);
      }
    }
    const allOpt = el('option', isLandtourTab ? `Tất cả (${provMap.size})` : `Tất cả điểm đến (${provMap.size})`);
    allOpt.value = '';
    provSel.append(allOpt);
    for (const [p, c] of [...provMap.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi'))) {
      const o = el('option', `${p} (${c})`); o.value = p; provSel.append(o);
    }
    provSel.value = state.province;
    provSel.onchange = () => {
      state.province = provSel.value;
      if (!hideHotelSearch) {
      renderLeftList();
      if (lastLeftScrollTop > 0) {
        left.scrollTop = lastLeftScrollTop;
        requestAnimationFrame(() => { left.scrollTop = lastLeftScrollTop; });
      }
    }
      if (state.tab === 'landtours' && !state.selectedId) renderLandtoursGrid(right);
      opts.onFilterChange?.({ q: state.q, province: state.province });
    };
    // v4.10: Ẩn hoàn toàn khung tìm kiếm khách sạn & cột trái "0 khách sạn" khi mở tab Vé máy bay hoặc Vé vui chơi!
    const hideHotelSearch = state.tab === 'tickets' || state.tab === 'flights_link';
    if (!hideHotelSearch) {
      bar.setAttribute('data-tt-scope', 'left-list');
      tagSlot(searchIn, 'search-input');
      tagSlot(provSel, 'province-select');
      bar.append(searchIn, provSel);
      host.append(bar);
      hydratePaneOverrides(bar, 'left-list', { notifyZones: false });
    }

    // 3. 2-Column Split Master-Detail Body
    const split = el('div', undefined, 'tt-split' + (state.selectedId ? ' has-selection' : '') + (hideHotelSearch ? ' tt-split-full' : ''));
    const left = el('aside', undefined, 'tt-split-left');
    left.setAttribute('data-tt-scope', 'left-list');
    if (hideHotelSearch) left.hidden = true;
    const right = el('section', undefined, 'tt-split-right');
    split.append(left, right);
    host.append(split);

    function renderLeftList() {
      preparePaneClear(left);
      left.replaceChildren();
      const qk = normalize(state.q);

      const matchedLandtours = getFilteredLandtours();
      if ((state.tab === 'landtours' || (qk && matchedLandtours.length)) && matchedLandtours.length) {
        left.append(tagSlot(el('p', `${matchedLandtours.length} chương trình Landtour / Tour trọn gói`, 'tt-list-meta'), 'list-meta'));
        for (const lt of matchedLandtours) {
          const prices = (lt.prices || []).map(p => Number(p.agencyPrice || p.retailPrice || 0)).filter(n => n > 0);
          const minP = prices.length ? Math.min(...prices) : null;
          const item = el('button', undefined, 'tt-left-card' + (state.selectedItemKind === 'landtour' && state.selectedId === lt.id ? ' active' : ''));
          item.type = 'button';
          item.dataset.itemId = lt.id;
          item.setAttribute('data-tt-entity-id', String(lt.id || ''));
          item.setAttribute('data-tt-slot', 'card');
          const thumb = el('div', undefined, 'tt-lc-thumb');
          const imgUrl = normalizeMediaUrl(lt.thumbnail);
          if (imgUrl) { const im = tagSlot(el('img'), 'card-thumb'); im.src = imgUrl; im.alt = lt.title || ''; im.loading = 'lazy'; thumb.append(im); }
          else { thumb.classList.add('monogram'); thumb.append(el('span', lt.kind === 'package' ? 'TG' : 'LT')); }
          const info = el('div', undefined, 'tt-lc-info');
          info.append(
            tagSlot(el('strong', lt.title), 'card-title'),
            tagSlot(el('small', [lt.kind === 'package' ? 'Tour trọn gói' : 'Landtour', lt.destination, lt.departure].filter(Boolean).join(' · ')), 'card-desc')
          );
          const pr = guardPrice(el('div', undefined, 'tt-lc-price'));
          if (minP) pr.append(el('small', 'từ'), el('strong', shortMoney(minP)));
          item.append(thumb, info, pr);
          item.onclick = () => { state.selectedItemKind = 'landtour'; state.selectedId = lt.id; state.markup = 0; state.customMarkup = ''; draw(); };
          left.append(item);
        }
      }

      if (state.tab === 'inventory' && (state.siteContent.inventory || []).length) {
        const invs = state.siteContent.inventory.filter(x => (!state.province || x.province === state.province) && (!qk || normalize(x.title + ' ' + x.province).includes(qk)));
        if (invs.length) {
          left.append(tagSlot(el('p', `${invs.length} quỹ phòng sẵn`, 'tt-list-meta'), 'list-meta'));
          for (const inv of invs) {
            const rows = parsePipeRows(inv.rowsText);
            const prices = rows.map(r => Number(String(r[2] || '').replace(/[^\d]/g, ''))).filter(n => n > 100000);
            const minP = prices.length ? Math.min(...prices) : null;
            const item = el('button', undefined, 'tt-left-card' + (state.selectedItemKind === 'inv' && state.selectedId === inv.id ? ' active' : ''));
            item.type = 'button';
            item.dataset.itemId = inv.id;
            item.setAttribute('data-tt-entity-id', String(inv.id || ''));
            item.setAttribute('data-tt-slot', 'card');
            const info = el('div', undefined, 'tt-lc-info');
            info.append(
              tagSlot(el('strong', inv.title), 'card-title'),
              tagSlot(el('small', [inv.province, inv.roomType].filter(Boolean).join(' · ')), 'card-desc')
            );
            const pr = guardPrice(el('div', undefined, 'tt-lc-price'));
            if (minP) pr.append(el('small', 'từ'), el('strong', shortMoney(minP)));
            item.append(info, pr);
            item.onclick = () => { state.selectedItemKind = 'inv'; state.selectedId = inv.id; state.markup = 0; state.customMarkup = ''; draw(); };
            left.append(item);
          }
        }
      }

      const hotels = getFilteredHotels();
      const isMobileViewport = isHubMobileViewport();
      const todayIso = todayVnIsoHub();
      const activeMembershipMap = getActiveSupplierMembershipMap();
      const activeVoucherCatalogForMobileHome = (isMobileViewport && !state.mobileShowAllHotels && state.tab === 'hotels' && !qk && !state.province)
        ? resolveVoucherCatalogHotelsWithFundGroups(state.hotels, getVoucherCatalogConfig(), { isStaff: false, nowDate: todayIso, membershipMap: activeMembershipMap })
        : null;
      const { visible: displayHotels, capped: isMobileCapped, total: totalHotelsCount } = computeVisibleHotels(hotels, {
        isMobile: isMobileViewport,
        showAll: state.mobileShowAllHotels,
        tab: state.tab,
        q: state.q,
        province: state.province,
        market: 'all',
        voucherCatalogHotels: activeVoucherCatalogForMobileHome,
        todayIso,
        membershipMap: activeMembershipMap,
        detailCache: state.detailCache
      });
      if (state.tab !== 'landtours' && state.tab !== 'inventory') {
        const metaTxt = isMobileCapped
          ? `Hiển thị ${displayHotels.length} / ${totalHotelsCount} khách sạn đầu tiên`
          : `${hotels.length} khách sạn${state.province ? ' · ' + state.province : ''}`;
        left.append(tagSlot(el('p', metaTxt, 'tt-list-meta'), 'list-meta'));
      }
      if (state.tab === 'inventory' && !(state.siteContent.inventory || []).length) {
        left.append(el('p', 'Xem bảng Quỹ phòng Ôm & Allotment ở khung bên phải.', 'p4note'));
      }
      let curProv = null;
      for (const h of displayHotels) {
        if (curProv !== (h.province || h.area)) {
          curProv = h.province || h.area;
          left.append(tagSlot(el('div', (curProv || 'Toàn quốc').toUpperCase(), 'tt-list-prov'), 'prov-heading', 'prov-' + normalize(curProv || 'all')));
        }
        const hm = state.siteContent.design?.hotelMedia?.[h.id] || {};
        const mediaDoc = state.mediaCache.get(h.id) || null;
        const thumbCandidates = resolveHotelCardThumbCandidates(h, hm, mediaDoc);
        const cardPhotoMeta = mergeHotelPhotoMeta(hm, mediaDoc);
        const cardFocal = resolvePerPhotoFocal(
          thumbCandidates[0] || '',
          cardPhotoMeta,
          { coverFit: hm.coverFit || mediaDoc?.coverFit, coverPosition: hm.coverPosition || mediaDoc?.coverPosition },
          hm.orderedUrls?.[0] || mediaDoc?.orderedUrls?.[0] || hm.thumbnail || ''
        );
        const hasStop = Boolean(stopAlertForHotel(h.id));

        const card = el('button', undefined, 'tt-left-card' + (state.selectedItemKind === 'hotel' && state.selectedId === h.id ? ' active' : ''));
        card.type = 'button';
        card.dataset.itemId = h.id;
        card.setAttribute('data-tt-hotel-card', h.id);
        card.setAttribute('data-tt-entity-id', String(h.id || ''));
        card.setAttribute('data-tt-slot', 'card');

        const thumb = el('div', undefined, 'tt-lc-thumb');
        if (thumbCandidates.length) {
          let candIdx = 0;
          const im = tagSlot(el('img'), 'card-thumb');
          im.src = thumbCandidates[0];
          im.alt = h.hotelName;
          im.loading = 'lazy';
          im.style.objectFit = cardFocal.coverFit;
          im.style.objectPosition = cardFocal.coverPosition;
          im.onerror = () => {
            candIdx += 1;
            if (candIdx < thumbCandidates.length) {
              im.src = thumbCandidates[candIdx];
            } else {
              im.remove();
              thumb.classList.add('monogram');
              thumb.append(el('span', h.stars ? h.stars + '★' : 'TT'));
            }
          };
          thumb.append(im);
        } else {
          thumb.classList.add('monogram');
          thumb.append(el('span', h.stars ? h.stars + '★' : 'TT'));
        }

        const info = el('div', undefined, 'tt-lc-info');
        info.append(tagSlot(el('strong', h.hotelName), 'card-title'));
        const sub = [h.province, h.stars ? h.stars + '★' : null].filter(Boolean).join(' · ');
        info.append(tagSlot(el('small', sub), 'card-desc'));
        const tags = el('div', undefined, 'tt-lc-tags');
        const hFundBadges = resolveHotelFundBadges(h, activeMembershipMap);
        for (const fb of hFundBadges) {
          tags.append(createFundBadgePill(fb, false));
        }
        if (state.tab === 'voucher') {
          const cardQuotaMeta = resolveVoucherCommitQuotaMeta(h);
          card.setAttribute('data-tt-commit-quota-counted', cardQuotaMeta.countsTowardCommitQuota ? '1' : '0');
          if (cardQuotaMeta.quotaLabel) {
            const qTag = el('span', cardQuotaMeta.quotaLabel, 'tt-vc-quota-note');
            qTag.setAttribute('data-tt-commit-quota-status', 'unverified');
            tags.append(qTag);
          }
        }
        const hBonuses = matchingProductBonuses(state.siteContent.incentives, h.id);
        if (hBonuses.length) tags.append(tagSlot(el('span', 'Có thưởng thêm', 'tt-mini-bonus'), 'badge-bonus'));
        if (opts.ctvStore?.hasUnreadUpdate?.(h.id)) tags.append(tagSlot(el('span', 'Có cập nhật mới', 'tt-mini-green'), 'badge-update'));
        if (hm.bestSeller) tags.append(tagSlot(el('span', 'BEST SELLER', 'tt-mini-gold'), 'card-badge'));
        if (hm.isNew) tags.append(tagSlot(el('span', 'Mới', 'tt-mini-green'), 'badge-new'));
        if (hasStop) tags.append(tagSlot(el('span', 'STOP SALES', 'tt-mini-red'), 'badge-stop'));
        if (tags.childElementCount) info.append(tags);

        const priceCol = el('div', undefined, 'tt-lc-price');
        const cardPriceEval = computeUnifiedCardPrice(h, todayIso, { detailCache: state.detailCache });
        if (cardPriceEval.status === 'ACTIVE' && Number.isSafeInteger(cardPriceEval.amount)) {
          priceCol.append(guardPrice(el('small', 'từ')), guardPrice(el('strong', shortMoney(cardPriceEval.amount))));
          const mnLbl = formatCardMinNightsLabel(cardPriceEval);
          if (mnLbl) {
            const mnEl = el('small', mnLbl, 'tt-lc-min-nights');
            mnEl.setAttribute('data-tt-min-nights', String(cardPriceEval.fromPriceMinNights || cardPriceEval.minNights || ''));
            priceCol.append(guardPrice(mnEl));
          }
        } else if (cardPriceEval.status === 'EXPIRED') {
          priceCol.append(guardPrice(el('small', 'Hết hạn', 'tt-lc-expired')));
        } else {
          priceCol.append(guardPrice(el('small', 'Liên hệ')));
        }
        const likedCard = Boolean(opts.ctvStore?.isFavorite?.(h.id));
        const heartMini = tagSlot(el('span', likedCard ? 'Đã thích' : 'Thích', likedCard ? 'tt-card-fav liked' : 'tt-card-fav'), 'card-fav');
        heartMini.setAttribute('role', 'button');
        heartMini.setAttribute('aria-label', likedCard ? 'Bỏ yêu thích' : 'Yêu thích khách sạn');
        heartMini.onclick = (ev) => { ev.stopPropagation(); opts.onToggleFavorite?.(h); };
        priceCol.append(heartMini);

        card.append(thumb, info, priceCol);
        card.onclick = () => selectHotel(h.id);
        left.append(card);
      }
      if (isMobileCapped) {
        const showAllBtn = tagSlot(btn(`Xem tất cả ${totalHotelsCount} khách sạn →`, () => {
          state.mobileShowAllHotels = true;
          renderLeftList();
        }, 'action p4primary tt-mob-show-all-btn'), 'show-all-btn');
        showAllBtn.setAttribute('data-tt-show-all-hotels', String(totalHotelsCount));
        left.append(showAllBtn);
      } else if (isMobileViewport && state.mobileShowAllHotels && state.tab === 'hotels' && !qk && !state.province && hotels.length > MOBILE_HOME_HOTEL_LIMIT) {
        const collapseBtn = tagSlot(btn(`Thu gọn về ${MOBILE_HOME_HOTEL_LIMIT} khách sạn đầu`, () => {
          state.mobileShowAllHotels = false;
          renderLeftList();
        }, 'action soft tt-mob-show-all-btn'), 'show-all-btn');
        left.append(collapseBtn);
      }
      if (!hotels.length && !left.querySelector('.tt-left-card')) {
        left.append(el('p', 'Không tìm thấy mục nào phù hợp.', 'p4note'));
      }
      hydratePaneOverrides(left, 'left-list', { notifyZones: false });
    }

    if (!hideHotelSearch) {
      renderLeftList();
      if (lastLeftScrollTop > 0) {
        left.scrollTop = lastLeftScrollTop;
        requestAnimationFrame(() => { left.scrollTop = lastLeftScrollTop; });
      }
    }

    // Render Right Pane
    if (state.selectedId && state.selectedItemKind === 'inv') {
      const inv = (state.siteContent.inventory || []).find(x => x.id === state.selectedId);
      if (inv) renderInventoryDetail(right, inv); else renderHomeRight(right);
    } else if (state.selectedId && state.selectedItemKind === 'landtour') {
      const lt = getDedupedLandtours().find(x => x.id === state.selectedId);
      if (lt) renderLandtourDetail(right, lt); else renderLandtoursGrid(right);
    } else if (state.selectedId) {
      const h = state.hotels.find(x => x.id === state.selectedId);
      if (h) renderHotelDetail(right, h); else renderHomeRight(right);
    } else if (state.tab === 'inventory') {
      renderAllotmentHubPane(right);
    } else if (state.tab === 'landtours') {
      renderLandtoursGrid(right);
    } else if (state.tab === 'tickets') {
      renderTicketsPane(right);
    } else if (state.tab === 'flights_link') {
      renderFlightsPane(right);
    } else if (state.tab === 'voucher') {
      renderVoucherSummaryPane(right);
    } else {
      renderHomeRight(right);
    }
  }

  return {
    setData({ hotels, siteContent, allotmentCount, supplierMemberships }) {
      const preservedSlideIndex = state.slideIndex;
      if (Array.isArray(hotels)) {
        const todayIsoNow = todayVnIsoHub();
        for (const h of hotels) {
          if (!h || typeof h !== 'object') continue;
          if (Array.isArray(h.effectiveRateWindows) && h.effectiveRateWindows.length) {
            const ev = computeUnifiedCardPrice(h, todayIsoNow, { detailCache: state.detailCache });
            h.minPrice = ev.status === 'ACTIVE' ? ev.amount : null;
          }
        }
        state.hotels = hotels;
      }
      if (siteContent) {
        state.siteContent = Array.isArray(siteContent.landtours)
          ? { ...siteContent, landtours: filterDuplicateLandtourRows(siteContent.landtours) }
          : siteContent;
      }
      if (supplierMemberships !== undefined) {
        state.supplierMemberships = (supplierMemberships && typeof supplierMemberships === 'object') ? supplierMemberships : null;
      }
      if (Number.isInteger(allotmentCount) && allotmentCount >= 0) {
        allotmentFundCount = allotmentCount;
        allotmentLoaded = true;
      }
      state.slideIndex = (isCtvTetThemeActive() && !sliderUserInteracted && !sliderAutoplayTicked) ? 0 : preservedSlideIndex;
      draw();
    },
    refreshTetSlide() {
      sliderUserInteracted = false;
      sliderAutoplayTicked = false;
      state.slideIndex = 0;
      draw();
    },
    setVoucherGroupFilter(groupKey) {
      const nextKey = normalizeFundGroupFilterKeyHub(groupKey) || 'all';
      state.voucherGroupFilter = nextKey;
      draw();
      return nextKey;
    },
    setAllotmentCount(n) {
      if (Number.isInteger(n) && n >= 0) {
        allotmentLoaded = true;
        if (n !== allotmentFundCount) {
          allotmentFundCount = n;
          emitStateChange();
        }
      }
    },
    openHotel(id) {
      if (!id) {
        state.selectedId = null;
        state.selectedItemKind = null;
        draw();
        return true;
      }
      const found = state.hotels.find(x => x && x.id === id);
      if (!found) return false;
      if (['inventory', 'landtours', 'tickets', 'flights_link'].includes(state.tab)) {
        state.tab = 'hotels';
      }
      ticketViewState.selectedId = null;
      return selectHotel(id);
    },
    openTicket(ticketId) {
      return openTicketById(ticketId);
    },
    openLandtour(tourId) {
      return openLandtourById(tourId);
    },
    setTab(tab) {
      lastLeftScrollTop = 0;
      state.tab = normalizeHubTab(tab);
      state.selectedId = null;
      if (state.tab !== 'tickets') ticketViewState.selectedId = null;
      state.detailView = 'rates';
      draw();
    },
    goBack() {
      if (state.tab === 'tickets' && ticketViewState.selectedId) {
        ticketViewState.selectedId = null;
        ticketViewState.markup = 0;
        draw();
        return;
      }
      state.selectedId = null;
      state.selectedItemKind = null;
      state.markup = 0;
      state.customMarkup = '';
      state.detailView = 'rates';
      draw();
    },
    goHome() { lastLeftScrollTop = 0; state.selectedId = null; state.selectedItemKind = null; ticketViewState.selectedId = null; state.tab = 'hotels'; state.q = ''; state.province = ''; state.market = 'all'; state.mobileShowAllHotels = false; state.markup = 0; state.customMarkup = ''; state.detailView = 'rates'; draw(); },
    setMarketFilter(market) {
      const m = String(market || 'all').trim().toLowerCase();
      state.market = ['all', 'domestic', 'inbound'].includes(m) ? m : 'all';
      draw();
    },
    setStayContext(ctx) {
      state.stayContext = (ctx && typeof ctx === 'object') ? { ...ctx } : null;
    },
    openComboWithContext(overrideCtx = null) {
      return dispatchComboHandoff({ stayContextOverride: overrideCtx, openTarget: 'combo' });
    },
    toggleCompareHotel(hotelId) {
      const res = toggleCompareHotel(hotelId);
      draw();
      return res;
    },
    openCompareModal(ids = null) {
      return openHubCompareModal(ids);
    },
    renderZoneLocal(zoneId, zonesData) {
      const target = host.querySelector(`[data-tt-zone="${zoneId}"]`);
      if (!target) return false;
      renderZoneInto(target, zoneId, zonesData || state.siteContent.design?.zones || {}, zoneRenderOpts());
      return true;
    },
    renderDynamicAnchorLocal(anchorId, dynamicZones) {
      if (!anchorId) return false;
      const target = host.querySelector(`[data-tt-anchor="${anchorId}"]`);
      if (!target) return false;
      if (dynamicZones && state.siteContent?.design) {
        state.siteContent.design.dynamicZones = dynamicZones;
      }
      renderDynamicAnchorInto(target, anchorId, dynamicZones || state.siteContent.design?.dynamicZones || {}, dynAnchorOpts());
      return true;
    },
    applyLayerOverridesLocal(layerOverrides) {
      const eff = layerOverrides || state.siteContent?.design?.layerOverrides || {};
      if (layerOverrides && state.siteContent?.design) {
        state.siteContent.design.layerOverrides = layerOverrides;
      }
      const scopedNodes = host.querySelectorAll('[data-tt-scope]');
      if (scopedNodes.length) {
        for (const scNode of scopedNodes) {
          const parentScoped = scNode !== host ? scNode.parentElement?.closest?.('[data-tt-scope]') : null;
          if (parentScoped && host.contains(parentScoped)) continue;
          const sc = scNode.getAttribute('data-tt-scope') || '';
          applyStructuralOverrides(scNode, eff, { scope: sc });
        }
      } else {
        applyStructuralOverrides(host, eff);
      }
      return true;
    },
    refreshHomeBannersLocal(nextSiteContent) {
      if (nextSiteContent) state.siteContent = nextSiteContent;
      const existing = host.querySelector('[data-tt-banner-grid="6"]');
      if (!existing) return false;
      const nextGrid = annotateHomeBannerGridSlots(renderHomeBannerGrid(buildHomeBannerGridProps()));
      existing.replaceWith(nextGrid);
      applyStructuralOverrides(nextGrid, state.siteContent?.design?.layerOverrides || {}, { scope: 'home' });
      return true;
    },
    restoreSnapshot(snap) {
      if (!snap || typeof snap !== 'object') return false;
      const validTabs = ['hotels', 'inventory', 'voucher', 'landtours', 'tickets', 'flights_link'];
      if (snap.hubTab && validTabs.includes(snap.hubTab)) state.tab = snap.hubTab;
      if (typeof snap.q === 'string') state.q = snap.q;
      if (typeof snap.province === 'string') state.province = snap.province;
      state.market = 'all';
      if (snap.detailView === 'album' || snap.detailView === 'rates') state.detailView = snap.detailView;
      if (snap.ticketSelectedId && (state.siteContent.tickets || []).some(x => x && x.active !== false && x.id === snap.ticketSelectedId)) {
        state.tab = 'tickets';
        ticketViewState.selectedId = snap.ticketSelectedId;
        state.selectedId = null;
        state.selectedItemKind = null;
      } else if (snap.selectedId) {
        if (snap.selectedItemKind === 'landtour' && getDedupedLandtours().some(x => x.id === snap.selectedId)) {
          state.selectedId = snap.selectedId;
          state.selectedItemKind = 'landtour';
        } else if (snap.selectedItemKind === 'inv' && (state.siteContent.inventory || []).some(x => x.id === snap.selectedId)) {
          state.selectedId = snap.selectedId;
          state.selectedItemKind = 'inv';
        } else if (state.hotels.some(x => x.id === snap.selectedId)) {
          state.selectedId = snap.selectedId;
          state.selectedItemKind = 'hotel';
        }
      }
      draw();
      return true;
    },
    setLoyaltySummary(summary) {
      state.loyaltySummary = summary && typeof summary === 'object' ? summary : null;
      if (state.loyaltySummary) {
        syncCtvHeaderLoyaltyAndMobileBar({
          doc: document,
          loyaltySummary: state.loyaltySummary,
          staffCount: opts.staffCount ?? 23,
          isMobile: isHubMobileViewport(),
          onOpenRewards: () => opts.onOpenCtvHub?.('rewards'),
          onOpenContacts: () => opts.onOpenContacts?.()
        });
      }
      draw();
    },
    getState() { return { tab: state.tab, voucherGroupFilter: state.voucherGroupFilter, selectedId: state.selectedId, selectedItemKind: state.selectedItemKind, ticketSelectedId: ticketViewState.selectedId, detailView: state.detailView, q: state.q, province: state.province, market: state.market, slideIndex: state.slideIndex, compareIds: [...state.compareIds] }; },
    clearCache() { state.detailCache.clear(); state.mediaCache.clear(); state.ticketMirrorCache.clear(); },
    redraw: draw
  };
}
