/* Times Travel CTV v6.10.5 — Auth Gate Promo Card & Guest Hero Slide #1 (T24-M02)
 * Pure Vanilla ESM CTV module: 0 Ops/VisualEditor imports, 0 Unicode Emoji, 0 External CDN.
 * - Pure display & callback wiring ONLY (never self-issues vouchers or points from UI).
 * - Audience resolution strictly gates Hero Slide #1 to 'guest_code' sessions only.
 */

export const AUTH_GATE_PROMO_STYLE_ID = 'tt-auth-gate-promo-style';

export const GATE_PROMO_COPY = Object.freeze({
  kicker: 'ĐĂNG KÝ THÀNH VIÊN',
  title: 'Mở khóa đặc quyền',
  offerLabel: 'Voucher',
  offerAmount: '200.000đ',
  offerNoteGate: 'cho đơn đầu tiên',
  offerNoteHero: 'Cho đơn đầu tiên',
  subGate: 'Tích điểm · Đổi ưu đãi',
  subHero: 'Tích điểm · Đổi ưu đãi · Nâng hạng',
  ctaGate: 'Đăng ký miễn phí',
  ctaHero: 'Đăng ký miễn phí →'
});

const STAFF_ROLE_SET = new Set([
  'super_admin',
  'admin',
  'product_staff',
  'sales',
  'cskh',
  'team_lead',
  'founder',
  'it',
  'accountant',
  'branch_manager',
  'staff'
]);

const AUTH_GATE_PROMO_CSS = `
.tt-gate-promo-slot {
  margin: 0.85rem 0 0.7rem;
}
.tt-gate-promo-slot[hidden] {
  display: none !important;
}
.tt-gate-promo-card {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1.18fr) minmax(112px, 0.88fr);
  align-items: stretch;
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid #E4D8C4;
  background: linear-gradient(128deg, #FAF6EE 0%, #F3EAD9 62%, #EFE2CC 100%);
  box-shadow: 0 8px 22px rgba(19, 60, 49, 0.09);
  color: #133C31;
}
.tt-gate-promo-copy {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 0.22rem;
  padding: 0.95rem 0.75rem 0.95rem 1rem;
  min-width: 0;
}
.tt-gpc-kicker {
  margin: 0;
  font-size: 0.66rem;
  font-weight: 800;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: #B25D3D;
}
.tt-gpc-title {
  margin: 0;
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 1.24rem;
  font-weight: 700;
  line-height: 1.15;
  color: #133C31;
}
.tt-gpc-offer {
  display: flex;
  flex-direction: column;
  gap: 0.04rem;
  margin-top: 0.22rem;
}
.tt-gpc-offer-kicker {
  font-size: 0.74rem;
  font-weight: 600;
  color: #5D5344;
}
.tt-gpc-offer-amount {
  font-size: 1.45rem;
  font-weight: 850;
  line-height: 1.08;
  letter-spacing: -0.02em;
  color: #133C31;
}
.tt-gpc-offer-desc {
  font-size: 0.78rem;
  font-weight: 650;
  color: #2A4B40;
}
.tt-gpc-sub {
  margin: 0.14rem 0 0.45rem;
  font-size: 0.72rem;
  font-weight: 600;
  color: #55665F;
}
.tt-gpc-cta {
  align-self: flex-start;
  min-height: 36px;
  padding: 0.44rem 1rem;
  border: 0;
  border-radius: 9px;
  background: #133C31;
  color: #FAF8F3;
  font: inherit;
  font-size: 0.84rem;
  font-weight: 750;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 0 4px 12px rgba(19, 60, 49, 0.22);
  transition: background-color 0.15s ease, transform 0.12s ease;
}
.tt-gpc-cta:hover {
  background: #0E2E26;
}
.tt-gate-promo-visual {
  position: relative;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  overflow: hidden;
  min-height: 182px;
  background: linear-gradient(155deg, #1B4A3D 0%, #133C31 60%, #0D2B23 100%);
  clip-path: polygon(16% 0%, 100% 0%, 100% 100%, 0% 100%);
  padding: 10px 8px 0 18px;
  pointer-events: none;
  user-select: none;
}
.tt-gpc-phone {
  position: relative;
  width: 118px;
  min-height: 174px;
  border-radius: 18px 18px 6px 6px;
  padding: 4px;
  background: #10251F;
  box-shadow: 0 12px 26px rgba(6, 20, 16, 0.42);
  transform: rotate(10deg) translateY(10px);
  transform-origin: bottom center;
  overflow: hidden;
}
.tt-gpc-phone-screen {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  height: 100%;
  border-radius: 14px 14px 4px 4px;
  background: #FAF7F0;
  overflow: hidden;
  padding-bottom: 6px;
}
.tt-gpc-phone-top {
  background: #133C31;
  color: #FAF8F3;
  text-align: center;
  padding: 7px 6px 5px;
}
.tt-gpc-phone-notch {
  display: block;
  width: 28px;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.25);
  margin: 0 auto 4px;
}
.tt-gpc-phone-brand {
  display: block;
  font-size: 0.62rem;
  font-weight: 800;
  letter-spacing: 0.01em;
  line-height: 1.1;
}
.tt-gpc-phone-brand-sub {
  display: block;
  margin-top: 1px;
  font-size: 0.44rem;
  letter-spacing: 0.1em;
  color: rgba(250, 248, 243, 0.78);
}
.tt-gpc-phone-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 3px 6px 2px;
  color: #133C31;
}
.tt-gpc-phone-member {
  font-size: 0.46rem;
  font-weight: 700;
  color: #466057;
}
.tt-gpc-phone-tier {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  padding: 4px 5px;
  border-radius: 6px;
  background: #FFFFFF;
  border: 1px solid #E5DFD2;
}
.tt-gpc-phone-tier strong {
  display: block;
  font-size: 0.5rem;
  font-weight: 850;
  color: #133C31;
  line-height: 1.15;
}
.tt-gpc-phone-tier small {
  display: block;
  font-size: 0.42rem;
  color: #6B7B74;
  line-height: 1.15;
}
.tt-gpc-phone-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border-radius: 4px;
  background: #DCE4E0;
  color: #133C31;
  flex-shrink: 0;
}
.tt-gpc-phone-sec {
  font-size: 0.46rem;
  font-weight: 800;
  color: #214037;
  margin-top: 1px;
}
.tt-gpc-phone-voucher {
  padding: 4px 5px;
  border-radius: 6px;
  background: linear-gradient(135deg, #F6E6CE 0%, #ECD3AF 100%);
  border: 1px solid #DEC095;
}
.tt-gpc-phone-v-tag {
  display: block;
  font-size: 0.4rem;
  font-weight: 800;
  letter-spacing: 0.04em;
  color: #9A4E31;
}
.tt-gpc-phone-v-val {
  display: block;
  font-size: 0.64rem;
  font-weight: 850;
  color: #133C31;
  line-height: 1.15;
}
.tt-gpc-phone-v-sub {
  display: block;
  font-size: 0.4rem;
  color: #4D6259;
}
.tt-gpc-phone-perks {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding-top: 1px;
  font-size: 0.41rem;
  color: #546860;
}
.tt-gpc-phone-perks strong {
  font-size: 0.44rem;
  color: #133C31;
}

/* Guest Hero Slide #1 — preserves exact var(--tt-hero-grad) pink/magenta gradient, zero left accent bar */
.tt-hero-guest-promo {
  position: relative;
  width: 100%;
  box-sizing: border-box;
  background: var(--tt-hero-grad, linear-gradient(125deg, #7D1643 0%, #B82463 52%, #EB669B 100%));
  color: #FFF8F0;
  padding: 12px;
  overflow: hidden;
  border-left: 0 !important;
}
.tt-hero-guest-promo::before {
  display: none !important;
}
.tt-hgp-inner {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1.32fr) 1px minmax(0, 1fr);
  grid-template-areas:
    "kicker kicker kicker"
    "title divider offer"
    "sub divider offer"
    "cta cta cta";
  align-items: center;
  column-gap: 20px;
  row-gap: 8px;
  padding: 18px 28px 22px;
  border-radius: 14px;
  border: 1px solid rgba(255, 248, 240, 0.24);
  background: rgba(93, 14, 49, 0.08);
  box-sizing: border-box;
}
.tt-hgp-kicker {
  grid-area: kicker;
  margin: 0;
  font-size: 0.78rem;
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #FFEBF3;
}
.tt-hgp-title {
  grid-area: title;
  margin: 0;
  font-family: Georgia, 'Times New Roman', serif;
  font-size: clamp(1.55rem, 3.2vw, 2.3rem);
  font-weight: 700;
  line-height: 1.12;
  color: #FFF8F0;
}
.tt-hgp-sub {
  grid-area: sub;
  margin: 2px 0 4px;
  font-size: 0.94rem;
  font-weight: 500;
  color: rgba(255, 248, 240, 0.92);
}
.tt-hgp-divider {
  grid-area: divider;
  display: block;
  width: 1px;
  align-self: stretch;
  min-height: 76px;
  background: rgba(255, 248, 240, 0.34);
}
.tt-hgp-right {
  grid-area: offer;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}
.tt-hgp-offer-lbl {
  font-size: 0.96rem;
  font-weight: 500;
  color: #FFEBF3;
}
.tt-hgp-offer-val {
  font-size: clamp(1.72rem, 3.5vw, 2.45rem);
  font-weight: 850;
  line-height: 1.06;
  letter-spacing: -0.02em;
  color: #F6D28B;
}
.tt-hgp-offer-note {
  font-size: 0.9rem;
  font-weight: 500;
  color: rgba(255, 248, 240, 0.92);
}
.tt-hgp-cta {
  grid-area: cta;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  position: relative;
  width: 100%;
  min-height: 44px;
  margin-top: 8px;
  padding: 10px 42px;
  border: 0;
  border-radius: 10px;
  background: #FFF9EF;
  color: #7D1643;
  font: inherit;
  font-size: 0.98rem;
  font-weight: 800;
  cursor: pointer;
  box-shadow: 0 6px 18px rgba(72, 9, 37, 0.22);
  transition: background-color 0.15s ease, transform 0.12s ease;
}
.tt-hgp-cta:hover {
  background: #FFFFFF;
}
.tt-hgp-cta-arrow {
  position: absolute;
  right: 16px;
  font-size: 1.08rem;
  line-height: 1;
}
@media (max-width: 639px) {
  .tt-gate-promo-card {
    grid-template-columns: minmax(0, 1.15fr) minmax(104px, 0.85fr);
  }
  .tt-gate-promo-copy {
    padding: 0.85rem 0.55rem 0.85rem 0.85rem;
  }
  .tt-gpc-title {
    font-size: 1.12rem;
  }
  .tt-gpc-offer-amount {
    font-size: 1.32rem;
  }
  .tt-gpc-phone {
    width: 104px;
    min-height: 162px;
  }
  .tt-hgp-inner {
    grid-template-columns: minmax(0, 1.06fr) 1px minmax(0, 1fr);
    grid-template-areas:
      "kicker kicker kicker"
      "title divider offer"
      "sub sub sub"
      "cta cta cta";
    column-gap: 12px;
    row-gap: 10px;
    padding: 16px 26px 24px;
  }
  .tt-hgp-sub {
    font-size: 0.84rem;
    margin-top: 2px;
  }
  .tt-hgp-cta {
    min-height: 42px;
    font-size: 0.94rem;
    margin-top: 2px;
  }
}
`;

export function ensureAuthGatePromoStyles(doc = globalThis.document) {
  if (!doc || !doc.head || doc.getElementById(AUTH_GATE_PROMO_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = AUTH_GATE_PROMO_STYLE_ID;
  st.textContent = AUTH_GATE_PROMO_CSS;
  doc.head.appendChild(st);
}

/**
 * Classifies the active portal audience.
 * Returns 'guest_code' ONLY when unlocked via shared access code without any Firebase user,
 * roleplay, demo mode, or member/staff identity.
 *
 * @returns {'guest_code' | 'member' | 'staff' | 'roleplay' | 'demo' | 'anonymous'}
 */
export function resolvePortalAudienceType({
  codeUnlocked = false,
  hasFirebaseUser = false,
  isRoleplayActive = false,
  isDemoMode = false,
  user = null
} = {}) {
  if (Boolean(isRoleplayActive) || Boolean(user?.isRoleplay)) {
    return 'roleplay';
  }
  if (Boolean(isDemoMode) || Boolean(user?.isDemo)) {
    return 'demo';
  }
  const roleStr = String(user?.role || '').trim().toLowerCase();
  const staffRoleStr = String(user?.staffRole || '').trim().toLowerCase();
  const isStaff = Boolean(
    user?.isSuperAdmin
    || user?.isAdmin
    || user?.isStaff
    || STAFF_ROLE_SET.has(roleStr)
    || STAFF_ROLE_SET.has(staffRoleStr)
  );
  if (isStaff) {
    return 'staff';
  }
  const uidStr = String(user?.uid || '').trim();
  const emailStr = String(user?.email || '').trim();
  const isQuickCodeUid = uidStr.toLowerCase().startsWith('ctv_code_') && !emailStr;
  const hasRealMemberUid = Boolean(uidStr) && !isQuickCodeUid;
  const hasRealMemberAuth = (Boolean(hasFirebaseUser) && !isQuickCodeUid)
    || hasRealMemberUid
    || Boolean(emailStr);
  if (hasRealMemberAuth) {
    return 'member';
  }
  if (
    (Boolean(codeUnlocked) || isQuickCodeUid)
    && !hasRealMemberAuth
    && !isRoleplayActive
    && !isDemoMode
    && !isStaff
  ) {
    return 'guest_code';
  }
  return 'anonymous';
}

/**
 * Hero Slide #1 ("Mở khóa đặc quyền") is shown ONLY to 'guest_code' visitors.
 */
export function shouldShowGuestPromoSlide(ctx = {}) {
  return resolvePortalAudienceType(ctx) === 'guest_code';
}

/**
 * Auth Gate Promo Card is shown ONLY on 'code' and 'signin' tabs
 * (hidden completely on 'signup' and 'admin').
 */
export function shouldShowGatePromoCard(activeTab) {
  const tab = String(activeTab || '').trim().toLowerCase();
  return tab === 'code' || tab === 'signin';
}

function createCheckSvg(doc) {
  const wrap = doc.createElement('span');
  wrap.className = 'tt-gpc-phone-check';
  wrap.innerHTML = '<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 8.5 6.5 12 13 4.5"/></svg>';
  return wrap;
}

/**
 * Renders the champagne-cream & Times Travel moss-green membership invitation card
 * for the Auth Gate (IMG_02). Contains a tilted phone visual built in pure HTML/CSS/SVG
 * with ZERO floating voucher overlays overlapping the phone bezel.
 */
export function renderAuthGatePromoCard({ onOpenSignup, doc = globalThis.document } = {}) {
  const d = doc || globalThis.document;
  if (!d) return null;
  ensureAuthGatePromoStyles(d);

  const card = d.createElement('section');
  card.className = 'tt-gate-promo-card';
  card.setAttribute('data-tt-gate-promo-card', '1');
  card.setAttribute('aria-label', `${GATE_PROMO_COPY.kicker} — ${GATE_PROMO_COPY.title}`);

  const copyCol = d.createElement('div');
  copyCol.className = 'tt-gate-promo-copy';

  const kicker = d.createElement('p');
  kicker.className = 'tt-gpc-kicker';
  kicker.textContent = GATE_PROMO_COPY.kicker;

  const title = d.createElement('h2');
  title.className = 'tt-gpc-title';
  title.textContent = GATE_PROMO_COPY.title;

  const offer = d.createElement('div');
  offer.className = 'tt-gpc-offer';
  const offerLbl = d.createElement('span');
  offerLbl.className = 'tt-gpc-offer-kicker';
  offerLbl.textContent = GATE_PROMO_COPY.offerLabel;
  const offerVal = d.createElement('strong');
  offerVal.className = 'tt-gpc-offer-amount';
  offerVal.textContent = GATE_PROMO_COPY.offerAmount;
  const offerDesc = d.createElement('span');
  offerDesc.className = 'tt-gpc-offer-desc';
  offerDesc.textContent = GATE_PROMO_COPY.offerNoteGate;
  offer.append(offerLbl, d.createTextNode(' '), offerVal, d.createTextNode(' '), offerDesc);

  const sub = d.createElement('p');
  sub.className = 'tt-gpc-sub';
  sub.textContent = GATE_PROMO_COPY.subGate;

  const cta = d.createElement('button');
  cta.type = 'button';
  cta.className = 'tt-gpc-cta';
  cta.setAttribute('data-tt-gate-promo-cta', '1');
  cta.textContent = GATE_PROMO_COPY.ctaGate;
  cta.onclick = (ev) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    if (typeof onOpenSignup === 'function') {
      onOpenSignup(ev);
    } else if (typeof globalThis.window?.__ttPilotGate?.showGateTab === 'function') {
      globalThis.window.__ttPilotGate.showGateTab('signup');
    }
  };

  copyCol.append(kicker, title, offer, sub, cta);

  // Right column: tilted "Kho ưu đãi" phone mockup strictly self-contained inside screen (0 floating voucher cards)
  const visual = d.createElement('div');
  visual.className = 'tt-gate-promo-visual';
  visual.setAttribute('aria-hidden', 'true');

  const phone = d.createElement('div');
  phone.className = 'tt-gpc-phone';
  phone.setAttribute('data-tt-gate-promo-phone', '1');

  const screen = d.createElement('div');
  screen.className = 'tt-gpc-phone-screen';

  const phoneTop = d.createElement('div');
  phoneTop.className = 'tt-gpc-phone-top';
  const notch = d.createElement('span');
  notch.className = 'tt-gpc-phone-notch';
  const brand = d.createElement('span');
  brand.className = 'tt-gpc-phone-brand';
  brand.textContent = 'times travel.';
  const brandSub = d.createElement('span');
  brandSub.className = 'tt-gpc-phone-brand-sub';
  brandSub.textContent = 'KHO ƯU ĐÃI';
  phoneTop.append(notch, brand, brandSub);

  const phoneBody = d.createElement('div');
  phoneBody.className = 'tt-gpc-phone-body';

  const memberLbl = d.createElement('span');
  memberLbl.className = 'tt-gpc-phone-member';
  memberLbl.textContent = 'Thành viên Times Travel';

  const tierBox = d.createElement('div');
  tierBox.className = 'tt-gpc-phone-tier';
  const tierCopy = d.createElement('div');
  const tierTitle = d.createElement('strong');
  tierTitle.textContent = 'HẠNG BẠC';
  const tierLine1 = d.createElement('small');
  tierLine1.textContent = 'Điểm thưởng';
  const tierLine2 = d.createElement('small');
  tierLine2.textContent = 'Xem điểm tích lũy';
  tierCopy.append(tierTitle, tierLine1, tierLine2);
  tierBox.append(tierCopy, createCheckSvg(d));

  const voucherSec = d.createElement('span');
  voucherSec.className = 'tt-gpc-phone-sec';
  voucherSec.textContent = 'Voucher của bạn';

  const voucherInScreen = d.createElement('div');
  voucherInScreen.className = 'tt-gpc-phone-voucher';
  const vTag = d.createElement('span');
  vTag.className = 'tt-gpc-phone-v-tag';
  vTag.textContent = 'ƯU ĐÃI ĐƠN ĐẦU TIÊN';
  const vVal = d.createElement('strong');
  vVal.className = 'tt-gpc-phone-v-val';
  vVal.textContent = GATE_PROMO_COPY.offerAmount;
  const vSub = d.createElement('span');
  vSub.className = 'tt-gpc-phone-v-sub';
  vSub.textContent = 'Xem ưu đãi';
  voucherInScreen.append(vTag, vVal, vSub);

  const perks = d.createElement('div');
  perks.className = 'tt-gpc-phone-perks';
  const perksHead = d.createElement('strong');
  perksHead.textContent = 'Quyền lợi thành viên';
  const perk1 = d.createElement('span');
  perk1.textContent = 'Tích điểm đặt phòng';
  const perk2 = d.createElement('span');
  perk2.textContent = 'Đổi voucher';
  perks.append(perksHead, perk1, perk2);

  phoneBody.append(memberLbl, tierBox, voucherSec, voucherInScreen, perks);
  screen.append(phoneTop, phoneBody);
  phone.append(screen);
  visual.append(phone);

  card.append(copyCol, visual);
  return card;
}

/**
 * Renders Hero Carousel Slide #1 for 'guest_code' visitors (IMG_03 Mobile & IMG_04 Desktop).
 * Reuses the exact existing var(--tt-hero-grad) pink/magenta gradient, keeps the center thin
 * divider (.tt-hgp-divider), and omits any outer left vertical accent bar.
 */
export function renderGuestHeroPromoSlide({ onOpenSignup, doc = globalThis.document } = {}) {
  const d = doc || globalThis.document;
  if (!d) return null;
  ensureAuthGatePromoStyles(d);

  const slide = d.createElement('div');
  slide.className = 'tt-slide active tt-hero-guest-promo';
  slide.setAttribute('data-tt-hero-guest-promo', '1');
  slide.setAttribute('data-slide-slug', 'guest-member-promo');
  slide.style.background = 'var(--tt-hero-grad, linear-gradient(125deg,#7D1643 0%,#B82463 52%,#EB669B 100%))';

  const inner = d.createElement('div');
  inner.className = 'tt-hgp-inner';

  const kicker = d.createElement('p');
  kicker.className = 'tt-hgp-kicker';
  kicker.textContent = GATE_PROMO_COPY.kicker;

  const title = d.createElement('h2');
  title.className = 'tt-hgp-title';
  title.textContent = GATE_PROMO_COPY.title;

  const sub = d.createElement('p');
  sub.className = 'tt-hgp-sub';
  sub.textContent = GATE_PROMO_COPY.subHero;

  const divider = d.createElement('span');
  divider.className = 'tt-hgp-divider';
  divider.setAttribute('aria-hidden', 'true');

  const right = d.createElement('div');
  right.className = 'tt-hgp-right';
  const offerLbl = d.createElement('span');
  offerLbl.className = 'tt-hgp-offer-lbl';
  offerLbl.textContent = GATE_PROMO_COPY.offerLabel;
  const offerVal = d.createElement('strong');
  offerVal.className = 'tt-hgp-offer-val';
  offerVal.textContent = GATE_PROMO_COPY.offerAmount;
  const offerNote = d.createElement('span');
  offerNote.className = 'tt-hgp-offer-note';
  offerNote.textContent = GATE_PROMO_COPY.offerNoteHero;
  right.append(offerLbl, offerVal, offerNote);

  const cta = d.createElement('button');
  cta.type = 'button';
  cta.className = 'tt-hgp-cta';
  cta.setAttribute('data-tt-hero-promo-cta', '1');
  const ctaText = d.createElement('span');
  ctaText.textContent = GATE_PROMO_COPY.ctaGate;
  const ctaArrow = d.createElement('span');
  ctaArrow.className = 'tt-hgp-cta-arrow';
  ctaArrow.setAttribute('aria-hidden', 'true');
  ctaArrow.textContent = '→';
  cta.append(ctaText, d.createTextNode(' '), ctaArrow);
  cta.onclick = (ev) => {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    if (typeof onOpenSignup === 'function') {
      onOpenSignup(ev);
    } else if (typeof globalThis.window?.__ttPilotGate?.openSignupFromGuestHero === 'function') {
      globalThis.window.__ttPilotGate.openSignupFromGuestHero();
    }
  };

  inner.append(kicker, title, sub, divider, right, cta);
  slide.append(inner);
  return slide;
}
