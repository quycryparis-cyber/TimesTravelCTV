/**
 * Times Travel CTV v6.11.11 (T29-M07 & T29-M04) — Unified Shared Directory Component
 * Single UI component across ALL directory call-sites on the Web:
 *   - Compact horizontal row (~58–62px on iPhone 375–430px, 4–5 visible contacts per screen)
 *   - Left: bold Name, Role · Office (1:1 from PHÂN QUYỀN, never "thử việc", never fallback "Sales · Phú Thọ"),
 *     verified Phone text ("SĐT: ...") and verified Work Email text ("Email: ...", hidden when absent)
 *   - Right: thin-stroke SVG icon + label pastel pills (Gọi / Zalo / Email), >= 44x44px touch target
 *   - Automatically hides Call/Zalo when phone is missing, hides Email text & pill when verified work email is missing
 *   - Zero Unicode Emoji, Zero CDN, Zero auto-send on click
 */
import {
  DIRECTORY_GROUP_ORDER,
  foldViName,
  normalizeDirectoryStaffList
} from './StaffDirectoryRules.js';

const LEGACY_HQ_FALLBACK_BY_NAME = Object.freeze({
  'mai khanh linh': Object.freeze({ branch: 'Trụ sở', branchCode: 'HQ', branchShort: 'Trụ sở', roleFallback: 'Founder & DOS' }),
  'pham quang huy': Object.freeze({ branch: 'Trụ sở', branchCode: 'HQ', branchShort: 'Trụ sở', roleFallback: 'CEO' }),
  'nguyen thi lan anh': Object.freeze({ branch: 'Trụ sở', branchCode: 'HQ', branchShort: 'Trụ sở', roleFallback: 'Kế toán tổng hợp' }),
  'do thi bich thom': Object.freeze({ branch: 'Trụ sở', branchCode: 'HQ', branchShort: 'Trụ sở', roleFallback: 'Kế toán thuế' })
});

function sanitizeLegacyFallbackStaffList(staffList = []) {
  if (!Array.isArray(staffList)) return [];
  return staffList.map((item) => {
    if (!item || typeof item !== 'object') return item;
    if (item.fromPhanQuyen === true || String(item.sourceTab || '').trim().toUpperCase() === 'PHÂN QUYỀN') {
      return item;
    }
    const nk = foldViName(item.name || item.fullName || item.staffName || '');
    const hqDef = LEGACY_HQ_FALLBACK_BY_NAME[nk];
    if (!hqDef) return item;
    const rawBranchFold = foldViName(`${item.branch || ''} ${item.branchCode || ''}`);
    const isLegacyVppt = !rawBranchFold || rawBranchFold.includes('phu tho') || rawBranchFold === 'vppt';
    const rawRoleFold = foldViName(item.role || item.roleDisplay || item.title || '');
    const isGenericAccountant = rawRoleFold === 'accountant' || rawRoleFold === 'ke toan';
    return {
      ...item,
      ...(isLegacyVppt ? { branch: hqDef.branch, branchCode: hqDef.branchCode } : {}),
      ...((!rawRoleFold || isGenericAccountant) ? { role: hqDef.roleFallback } : {})
    };
  });
}

export function formatDirectoryRoleOfficeLabel(person = {}) {
  const baseRole = String(person.roleDisplay || person.role || '').replace(/\s+/g, ' ').trim();
  const branchShort = String(person.branchShort || '').replace(/\s+/g, ' ').trim();
  if (!baseRole) {
    return branchShort ? `Nhân sự · ${branchShort}` : 'Nhân sự';
  }
  if (!branchShort) return baseRole;
  const roleFold = foldViName(baseRole);
  const branchFold = foldViName(branchShort);
  if (branchFold && roleFold.includes(branchFold)) {
    return baseRole;
  }
  return `${baseRole} · ${branchShort}`;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createIconSvg(doc, kind) {
  const svg = doc.createElementNS
    ? doc.createElementNS(SVG_NS, 'svg')
    : doc.createElement('svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const addPath = (d) => {
    const p = doc.createElementNS ? doc.createElementNS(SVG_NS, 'path') : doc.createElement('path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };

  if (kind === 'call') {
    addPath('M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z');
  } else if (kind === 'zalo') {
    addPath('M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z');
    addPath('M9 9.5h6l-6 5h6');
  } else {
    addPath('M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z');
    addPath('M22 6l-10 7L2 6');
  }
  return svg;
}

function createActionPill(doc, { kind, label, href, external = false, ariaLabel = '' }) {
  const a = doc.createElement('a');
  a.className = `tt-dir-act tt-dir-act-${kind}`;
  a.setAttribute('data-dir-action', kind);
  a.href = href;
  if (external) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  if (ariaLabel) a.setAttribute('aria-label', ariaLabel);

  const iconBox = doc.createElement('span');
  iconBox.className = 'tt-dir-act-ico';
  iconBox.appendChild(createIconSvg(doc, kind));

  const txt = doc.createElement('span');
  txt.className = 'tt-dir-act-lbl';
  txt.textContent = label;

  a.append(iconBox, txt);
  return a;
}

export function filterDirectoryContacts(contacts = [], query = '') {
  const q = foldViName(query);
  const qDigits = String(query || '').replace(/\D/g, '');
  if (!q && !qDigits) return contacts;
  return contacts.filter((c) => {
    const hay = foldViName(`${c.name} ${c.roleDisplay} ${c.branchShort} ${c.branch} ${c.email} ${c.staffId}`);
    if (q && hay.includes(q)) return true;
    if (qDigits && c.phoneRaw && c.phoneRaw.includes(qDigits)) return true;
    return false;
  });
}

export function renderSharedDirectoryList({
  container,
  staffList = [],
  query = '',
  canReorder = false,
  onMove = null,
  onSelectContact = null,
  doc = globalThis.document
} = {}) {
  if (!container || !doc) return { count: 0, groups: 0, items: [] };

  const normalized = normalizeDirectoryStaffList(sanitizeLegacyFallbackStaffList(staffList), {
    includeInactive: false,
    ensureVerifiedActiveStaff: true
  });
  const filtered = filterDirectoryContacts(normalized, query);

  container.replaceChildren();
  container.setAttribute('data-shared-directory', 'v6118');

  if (!filtered.length) {
    const empty = doc.createElement('div');
    empty.className = 'tt-dir-empty';
    empty.textContent = 'Không tìm thấy nhân sự phù hợp.';
    container.appendChild(empty);
    return { count: 0, groups: 0, items: [] };
  }

  const useExactSheetOrder = filtered.some(
    (m) => m.fromPhanQuyen === true && Number.isFinite(Number(m.sheetOrder)) && Number(m.sheetOrder) > 0
  );
  const sectionsToRender = useExactSheetOrder
    ? [{
      key: 'sheet_order',
      label: 'DANH BẠ NHÂN SỰ TIMES TRAVEL',
      members: [...filtered].sort((a, b) => {
        const oa = Number.isFinite(Number(a.sheetOrder)) && Number(a.sheetOrder) > 0 ? Number(a.sheetOrder) : 999999;
        const ob = Number.isFinite(Number(b.sheetOrder)) && Number(b.sheetOrder) > 0 ? Number(b.sheetOrder) : 999999;
        return oa - ob;
      })
    }]
    : DIRECTORY_GROUP_ORDER.map((grp) => ({
      key: grp.key,
      label: grp.label,
      members: filtered.filter((m) => m.groupKey === grp.key)
    })).filter((s) => s.members.length > 0);

  let renderedGroups = 0;
  for (const grp of sectionsToRender) {
    const members = grp.members;
    if (!members.length) continue;
    renderedGroups += 1;

    const section = doc.createElement('section');
    section.className = 'tt-dir-group';
    section.setAttribute('data-dir-group', grp.key);

    const heading = doc.createElement('h4');
    heading.className = 'tt-dir-group-title';
    heading.textContent = grp.label;
    section.appendChild(heading);

    const listEl = doc.createElement('div');
    listEl.className = 'tt-dir-list';

    members.forEach((person, localIdx) => {
      const row = doc.createElement('div');
      row.className = 'tt-contact-row tt-dir-row';
      row.setAttribute('data-dir-staff-id', person.staffId || '');
      row.setAttribute('data-dir-name', person.name);

      const left = doc.createElement('div');
      left.className = 'tt-dir-info';

      const nameEl = doc.createElement('div');
      nameEl.className = 'tt-dir-name';
      nameEl.textContent = person.name;

      const roleEl = doc.createElement('div');
      roleEl.className = 'tt-dir-role';
      roleEl.textContent = formatDirectoryRoleOfficeLabel(person);

      left.append(nameEl, roleEl);

      if (person.phone) {
        const phoneEl = doc.createElement('div');
        phoneEl.className = 'tt-dir-phone';
        phoneEl.setAttribute('data-dir-phone-text', person.phone);
        phoneEl.textContent = `SĐT: ${person.phone}`;
        left.appendChild(phoneEl);
      }

      if (person.canEmail && person.email) {
        const emailEl = doc.createElement('div');
        emailEl.className = 'tt-dir-email';
        emailEl.setAttribute('data-dir-email-text', person.email);
        emailEl.style.fontSize = '0.78rem';
        emailEl.style.color = 'var(--tt-muted, #5d6f69)';
        emailEl.style.overflowWrap = 'anywhere';
        emailEl.textContent = `Email: ${person.email}`;
        left.appendChild(emailEl);
      }

      const right = doc.createElement('div');
      right.className = 'tt-dir-acts';

      if (canReorder && typeof onMove === 'function') {
        const upBtn = doc.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'tt-dir-move-btn';
        upBtn.setAttribute('aria-label', `Đẩy ${person.name} lên`);
        upBtn.textContent = '↑';
        upBtn.disabled = localIdx === 0;
        upBtn.addEventListener('click', () => onMove(person, -1));

        const dnBtn = doc.createElement('button');
        dnBtn.type = 'button';
        dnBtn.className = 'tt-dir-move-btn';
        dnBtn.setAttribute('aria-label', `Đẩy ${person.name} xuống`);
        dnBtn.textContent = '↓';
        dnBtn.disabled = localIdx === members.length - 1;
        dnBtn.addEventListener('click', () => onMove(person, 1));

        right.append(upBtn, dnBtn);
      }

      if (person.canCall && person.telHref) {
        const callEl = createActionPill(doc, {
          kind: 'call',
          label: 'Gọi',
          href: person.telHref,
          ariaLabel: `Gọi ${person.name} (${person.phone})`
        });
        if (typeof onSelectContact === 'function') {
          callEl.addEventListener('click', () => onSelectContact(person, 'call'));
        }
        right.appendChild(callEl);
      }

      if (person.canZalo && person.zaloUrl) {
        const zaloEl = createActionPill(doc, {
          kind: 'zalo',
          label: 'Zalo',
          href: person.zaloUrl,
          external: true,
          ariaLabel: `Nhắn Zalo ${person.name}`
        });
        if (typeof onSelectContact === 'function') {
          zaloEl.addEventListener('click', () => onSelectContact(person, 'zalo'));
        }
        right.appendChild(zaloEl);
      }

      if (person.canEmail && person.mailtoHref) {
        const mailEl = createActionPill(doc, {
          kind: 'email',
          label: 'Email',
          href: person.mailtoHref,
          ariaLabel: `Gửi Email ${person.name} (${person.email})`
        });
        if (typeof onSelectContact === 'function') {
          mailEl.addEventListener('click', () => onSelectContact(person, 'email'));
        }
        right.appendChild(mailEl);
      }

      row.append(left, right);
      listEl.appendChild(row);
    });

    section.appendChild(listEl);
    container.appendChild(section);
  }

  return { count: filtered.length, groups: renderedGroups, items: filtered };
}
