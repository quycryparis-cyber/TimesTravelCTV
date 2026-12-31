/**
 * Times Travel CTV v6.11.8 (T28-M04) — Single Source of Truth for Staff Directory Normalization
 * Pure zero-DOM ES module shared across Browser UI (DirectoryComponent, prompt4, BenchmarkHub)
 * and Cloudflare Edge Functions (functions/api/ops-staff.js, functions/api/catalog-edge.js).
 *
 * Enforces Founder's locked decisions [4.1]–[4.3]:
 *   - [4.1] Keep NV024 active for Nguyễn Thị Thu Hiền; isolate Lê Thị Bích Mai at HIST:NV024:29 (never merge/overwrite);
 *           hide all ĐÃ NGHỈ / TẠM NGHỈ personnel from public CTV Directory without deleting historical records.
 *   - [4.2] Display Huỳnh Thị Hà Nhân (NV015) as "Sales · Đà Nẵng" (visible); display active probationary Sales as
 *           "Sales · [Văn phòng]" with ZERO "thử việc" text on Web; hide Email button when company email is absent.
 *   - [4.3] Nguyễn Thị Phương Linh (NV007) uses 0342.973.982 (0342973982) for Call/Zalo;
 *           Nguyễn Thị Lệ Trinh (NV014) uses sales12@timestravel.vn;
 *           Leading-zero normalization ONLY for verified 9-digit numbers from the official Staff Sheet audit.
 */

export const DIRECTORY_GROUP_ORDER = Object.freeze([
  { key: 'leadership', label: 'CEO / FOUNDER' },
  { key: 'sales_product', label: 'ĐỘI NGŨ SALES & SẢN PHẨM' },
  { key: 'back_office', label: 'BACK OFFICE' }
]);

// Verified 9-digit numbers that lost leading '0' due to Google Sheets numeric formatting (T28-M04 [4.3])
export const VERIFIED_MISSING_ZERO_PHONES = Object.freeze({
  '705234229': '0705234229', // NV012 Nguyễn Minh Thắng
  '947438418': '0947438418', // NV023 Đỗ Hải Anh
  '339322453': '0339322453'  // NV024 Nguyễn Thị Thu Hiền
});

export function foldViName(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export const DEPARTED_OR_PAUSED_STAFF_NAMES = new Set([
  'le thi bich mai',
  'chu ngoc quynh linh',
  'dang thi xuan',
  'do ngoc son',
  'vu thi linh'
]);

export const VERIFIED_DIRECTORY_OVERRIDES_BY_NAME = Object.freeze({
  // v6.11.65 (Item #13): Never hardcode-merge ados@timestravel.vn with NV007 / AGM / Kế toán thanh toán!
  // Preserve verified phone & branch; email/role/group stay strictly separated per account (ados@ = Sales, agm.* = AGM / KTTT).
  'nguyen thi phuong linh': Object.freeze({
    phoneRaw: '0342973982',
    branchShort: 'Phú Thọ'
  }),
  'nguyen thi le trinh': Object.freeze({
    staffId: 'NV014',
    email: 'sales12@timestravel.vn',
    branchShort: 'Đà Nẵng',
    groupKey: 'sales_product'
  }),
  'nguyen minh thang': Object.freeze({
    staffId: 'NV012',
    phoneRaw: '0705234229',
    email: 'sales10@timestravel.vn',
    branchShort: 'Đà Nẵng',
    groupKey: 'sales_product'
  }),
  'huynh thi ha nhan': Object.freeze({
    staffId: 'NV015',
    phoneRaw: '0707366570',
    email: '',
    roleDisplay: 'Sales · Đà Nẵng',
    branchShort: 'Đà Nẵng',
    groupKey: 'sales_product',
    forceActiveVisible: true
  }),
  'do hai anh': Object.freeze({
    staffId: 'NV023',
    phoneRaw: '0947438418',
    email: '',
    roleDisplay: 'Sales · Hà Nội',
    branchShort: 'Hà Nội',
    groupKey: 'sales_product',
    forceActiveVisible: true
  }),
  'nguyen thi thu hien': Object.freeze({
    staffId: 'NV024',
    phoneRaw: '0339322453',
    email: '',
    roleDisplay: 'Sales · Hà Nội',
    branchShort: 'Hà Nội',
    groupKey: 'sales_product',
    forceActiveVisible: true
  })
});

export const VERIFIED_ACTIVE_SEED_RECORDS = Object.freeze([
  Object.freeze({
    stt: 15,
    staffId: 'NV015',
    name: 'Huỳnh Thị Hà Nhân',
    role: 'Sales · Đà Nẵng',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    phone: '0707.366.570',
    zaloPhone: '0707366570',
    email: '',
    employmentStatus: 'active'
  }),
  Object.freeze({
    stt: 23,
    staffId: 'NV023',
    name: 'Đỗ Hải Anh',
    role: 'Sales · Hà Nội',
    branch: 'VP Hà Nội',
    branchCode: 'VPHN',
    phone: '0947.438.418',
    zaloPhone: '0947438418',
    email: '',
    employmentStatus: 'active'
  }),
  Object.freeze({
    stt: 24,
    staffId: 'NV024',
    name: 'Nguyễn Thị Thu Hiền',
    role: 'Sales · Hà Nội',
    branch: 'VP Hà Nội',
    branchCode: 'VPHN',
    phone: '0339.322.453',
    zaloPhone: '0339322453',
    email: '',
    employmentStatus: 'active'
  })
]);

export function formatVnPhoneDisplay(digitsRaw) {
  const digits = String(digitsRaw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 7)}.${digits.slice(7)}`;
  }
  if (digits.length === 11) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 7)}.${digits.slice(7)}`;
  }
  return digits;
}

export function normalizeVerifiedPhone(rawPhone, nameKey = '') {
  const override = VERIFIED_DIRECTORY_OVERRIDES_BY_NAME[nameKey];
  if (override && override.phoneRaw) {
    return {
      raw: override.phoneRaw,
      display: formatVnPhoneDisplay(override.phoneRaw)
    };
  }
  const src = String(rawPhone || '').trim();
  if (!src) return { raw: '', display: '' };
  const parts = src.split(/[\r\n,;/|]+/).map((p) => p.replace(/\D/g, '')).filter(Boolean);
  let chosen = parts[0] || '';
  if (chosen && chosen.length === 9 && VERIFIED_MISSING_ZERO_PHONES[chosen]) {
    chosen = VERIFIED_MISSING_ZERO_PHONES[chosen];
  }
  if (!chosen || chosen.length < 9 || chosen.length > 12) {
    return { raw: '', display: '' };
  }
  return {
    raw: chosen,
    display: formatVnPhoneDisplay(chosen)
  };
}

export const VERIFIED_WORK_GMAIL_EMAILS = new Set([
  'dieuhanh.timestravel@gmail.com',
  'timestravelvietnam@gmail.com',
  'sales1timestravelhn@gmail.com',
  'agm.timestravel@gmail.com'
]);

export function isVerifiedBusinessContactEmail(email = '', { allowExplicitVerified = false } = {}) {
  const clean = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) return false;
  if (allowExplicitVerified) return true;
  if (clean.endsWith('@timestravel.vn')) return true;
  if (VERIFIED_WORK_GMAIL_EMAILS.has(clean)) return true;
  return false;
}

export function normalizeDirectoryEmail(rawEmail, nameKey = '', opts = {}) {
  const override = VERIFIED_DIRECTORY_OVERRIDES_BY_NAME[nameKey];
  const src = String(rawEmail || '').trim();
  const loginEmailNorm = String(opts?.loginEmail || '').trim().toLowerCase();
  const allowVerifiedNonCompany = opts?.verified === true || opts?.allowExplicitVerified === true;
  if (src) {
    const candidates = src
      .split(/[\r\n,;\s|]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s))
      .filter((s) => {
        // Never leak personal loginEmail as public business email unless explicitly verified from Sheet/Console or official work address
        if (loginEmailNorm && s === loginEmailNorm && !isVerifiedBusinessContactEmail(s, { allowExplicitVerified: allowVerifiedNonCompany })) return false;
        return isVerifiedBusinessContactEmail(s, { allowExplicitVerified: allowVerifiedNonCompany });
      });
    if (candidates.length) {
      const companyFirst = candidates.find((e) => e.endsWith('@timestravel.vn'));
      return companyFirst || candidates[0];
    }
  }
  if (override && String(override.email || '').trim()) {
    return String(override.email || '').trim().toLowerCase();
  }
  return '';
}

export function extractBranchShort(branchRaw = '', branchCodeRaw = '') {
  const f = foldViName(`${branchRaw} ${branchCodeRaw}`);
  if (f.includes('tru so') || f === 'hq' || f === 'ho' || f === 'head office') return 'Trụ sở';
  if (f.includes('da nang') || f.includes('vpdn') || f === 'dn') return 'Đà Nẵng';
  if (f.includes('ha noi') || f.includes('vphn') || f === 'hn') return 'Hà Nội';
  if (f.includes('phu tho') || f.includes('vppt') || f === 'pt') return 'Phú Thọ';
  if (f.includes('ho chi minh') || f.includes('vphcm') || f === 'hcm') return 'Hồ Chí Minh';
  if (f.includes('online')) return 'Online';
  return String(branchRaw || '').replace(/^VP\s+/i, '').trim();
}

export function cleanStaffDisplayName(rawName = '') {
  return String(rawName || '')
    .replace(/\s*[–—-]\s*sales\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePublicStaffRole(rawRole = '', branchShort = '', nameKey = '', opts = {}) {
  const clean = String(rawRole || '').replace(/\s+/g, ' ').trim();
  const folded = foldViName(clean);
  const override = VERIFIED_DIRECTORY_OVERRIDES_BY_NAME[nameKey];
  const preferSheetRole = opts?.preferSheetRole === true && Boolean(clean)
    && !folded.includes('thu viec') && !folded.includes('probation') && !folded.includes('thuc tap');
  if (!preferSheetRole && override && override.roleDisplay) {
    return override.roleDisplay;
  }
  // [4.2] Never expose "thử việc" on Web; show "Sales · [Văn phòng]" for active probationary Sales
  if (folded.includes('thu viec') || folded.includes('probation') || folded.includes('thuc tap')) {
    return branchShort ? `Sales · ${branchShort}` : 'Sales';
  }
  if (/^sales\s*exc?utive$/i.test(clean)) {
    return branchShort ? `Sales · ${branchShort}` : 'Sales Executive';
  }
  if (/^sales\s*manager$/i.test(clean)) {
    return branchShort ? `Sales Manager · ${branchShort}` : 'Sales Manager';
  }
  if (/^director\s+of\s+sales$/i.test(clean)) {
    return branchShort ? `Director of Sales · ${branchShort}` : 'Director of Sales';
  }
  if (/^founder\s*&\s*dos$/i.test(clean)) return 'Founder & DOS';
  if (/^tour\s*operator$/i.test(clean)) {
    return branchShort ? `Tour Operator · ${branchShort}` : 'Tour Operator';
  }
  // T29-M07: NEVER fallback empty role to "Sales · Phú Thọ" or "Sales · [branch]"!
  return clean || 'Nhân sự';
}

export function isStaffActiveForPublicDirectory(entry = {}) {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.readOnlyHistory === true || entry.isHistoricalDeparted === true || entry.isDeleted === true) return false;
  const stableKey = String(entry.stableKey || '').trim().toUpperCase();
  if (stableKey.startsWith('HIST:')) return false;

  const statusText = foldViName(
    `${entry.employmentStatus || ''} ${entry.status || ''} ${entry.trangThai || ''} ${entry.mappingStatus || ''}`
  );
  if (
    statusText.includes('da nghi')
    || statusText.includes('tam nghi')
    || statusText.includes('nghi viec')
    || statusText.includes('inactive')
    || statusText.includes('departed')
    || statusText.includes('paused')
    || statusText.includes('revoked')
    || statusText.includes('locked historical')
  ) {
    return false;
  }
  if (entry.active === false || entry.isActive === false || entry.showOnPublicDirectory === false) {
    return false;
  }

  const nameKey = foldViName(cleanStaffDisplayName(entry.name || entry.fullName || entry.staffName || ''));
  if (!nameKey) return false;
  if (DEPARTED_OR_PAUSED_STAFF_NAMES.has(nameKey)) return false;

  return true;
}

export function classifyDirectoryGroup(entry = {}) {
  const emailLower = String(entry.verifiedWorkEmail || entry.companyEmail || entry.workEmail || entry.email || entry.loginEmail || '').trim().toLowerCase();
  if (emailLower === 'ados@timestravel.vn') return 'sales_product';
  if (emailLower === 'agm.timestravel@gmail.com' || emailLower.startsWith('agm.')) return 'back_office';

  const nameKey = foldViName(cleanStaffDisplayName(entry.name || entry.fullName || entry.staffName || ''));
  const override = VERIFIED_DIRECTORY_OVERRIDES_BY_NAME[nameKey];
  if (override && override.groupKey) return override.groupKey;

  const r = foldViName(`${entry.roleDisplay || ''} ${entry.role || ''} ${entry.position || ''}`);
  if (r.includes('founder') || r.includes('ceo') || r.includes('giam doc dieu hanh')) {
    return 'leadership';
  }
  if (
    r.includes('ke toan')
    || r.includes('accountant')
    || r.includes('agm')
    || r.includes('back office')
    || r.includes('hanh chinh')
    || r.includes('dieu hanh')
    || r === 'op'
    || r.includes('tour operator')
  ) {
    return 'back_office';
  }
  return 'sales_product';
}

export function buildZaloHref(phoneDigits = '', explicitUrl = '') {
  const rawUrl = String(explicitUrl || '').trim();
  if (/^https:\/\/zalo\.me\//i.test(rawUrl)) return rawUrl;
  const digits = String(phoneDigits || '').replace(/\D/g, '');
  if (!digits || digits.length < 9) return '';
  return `https://zalo.me/${digits}`;
}

export function normalizeSingleDirectoryContact(entry = {}) {
  const rawName = cleanStaffDisplayName(entry.name || entry.fullName || entry.staffName || '');
  const nameKey = foldViName(rawName);
  const override = VERIFIED_DIRECTORY_OVERRIDES_BY_NAME[nameKey] || null;
  const fromPhanQuyen = entry.fromPhanQuyen === true || String(entry.sourceTab || '').trim().toUpperCase() === 'PHÂN QUYỀN';
  const parsedBranchShort = extractBranchShort(entry.branch || entry.office || '', entry.branchCode || '');
  const branchShort = (fromPhanQuyen && parsedBranchShort)
    ? parsedBranchShort
    : (override?.branchShort || parsedBranchShort);
  const roleDisplay = normalizePublicStaffRole(
    entry.role || entry.position || entry.title || '',
    branchShort,
    nameKey,
    { preferSheetRole: fromPhanQuyen }
  );
  const phoneNorm = normalizeVerifiedPhone(entry.phone || entry.zaloPhone || entry.sdt || '', nameKey);
  const zaloDigits = override?.phoneRaw
    ? override.phoneRaw
    : (normalizeVerifiedPhone(entry.zaloPhone || entry.phone || entry.sdt || '', nameKey).raw || phoneNorm.raw);
  const email = normalizeDirectoryEmail(
    entry.verifiedWorkEmail || entry.companyEmail || entry.workEmail || entry.email || '',
    nameKey,
    {
      loginEmail: entry.loginEmail || '',
      verified: entry.workEmailVerified === true || Boolean(entry.verifiedWorkEmail) || (Boolean(entry.email) && !entry.loginEmail)
    }
  );
  const groupKey = classifyDirectoryGroup({ ...entry, name: rawName, roleDisplay });
  const groupMeta = DIRECTORY_GROUP_ORDER.find((g) => g.key === groupKey) || DIRECTORY_GROUP_ORDER[1];
  const staffId = String(override?.staffId || entry.staffId || entry.maNv || '').trim().toUpperCase();
  const zaloUrl = buildZaloHref(zaloDigits, entry.zaloUrl || '');
  const formattedBranch = entry.branch
    || (branchShort ? (branchShort === 'Trụ sở' || branchShort === 'Online' ? branchShort : `VP ${branchShort}`) : '');

  const parsedSheetOrder = Number(entry.sheetOrder);
  const sheetOrder = Number.isFinite(parsedSheetOrder) && parsedSheetOrder > 0 ? parsedSheetOrder : null;
  return {
    ...entry,
    ...(fromPhanQuyen ? { fromPhanQuyen: true } : {}),
    ...(sheetOrder !== null ? { sheetOrder } : {}),
    staffId,
    name: rawName,
    nameKey,
    role: roleDisplay,
    roleDisplay,
    branch: formattedBranch,
    branchShort,
    groupKey,
    groupLabel: groupMeta.label,
    phone: phoneNorm.display,
    phoneRaw: phoneNorm.raw,
    telHref: phoneNorm.raw ? `tel:${phoneNorm.raw}` : '',
    zaloPhone: zaloDigits,
    zaloUrl,
    email,
    workEmailVerified: Boolean(email),
    mailtoHref: email ? `mailto:${email}` : '',
    canCall: Boolean(phoneNorm.raw),
    canZalo: Boolean(zaloUrl),
    canEmail: Boolean(email)
  };
}

export function normalizeDirectoryStaffList(rawList = [], {
  includeInactive = false,
  ensureVerifiedActiveStaff = true
} = {}) {
  const source = Array.isArray(rawList) ? rawList.filter((x) => x && typeof x === 'object') : [];
  const combined = [...source];

  if (ensureVerifiedActiveStaff) {
    const existingNames = new Set(source.map((x) => foldViName(cleanStaffDisplayName(x.name || x.fullName || x.staffName || ''))));
    for (const seed of VERIFIED_ACTIVE_SEED_RECORDS) {
      const k = foldViName(seed.name);
      if (!existingNames.has(k)) {
        combined.push({ ...seed });
      }
    }
  }

  const out = [];
  const seenKeys = new Set();
  for (const item of combined) {
    if (!includeInactive && !isStaffActiveForPublicDirectory(item)) continue;
    const norm = normalizeSingleDirectoryContact(item);
    if (!norm.nameKey) continue;
    // Composite dedup by nameKey so NV024 Thu Hiền never collides with any stale departed row
    if (seenKeys.has(norm.nameKey)) continue;
    seenKeys.add(norm.nameKey);
    out.push(norm);
  }
  if (out.some((x) => Number.isFinite(Number(x.sheetOrder)) && Number(x.sheetOrder) > 0)) {
    out.sort((a, b) => {
      const oa = Number.isFinite(Number(a.sheetOrder)) && Number(a.sheetOrder) > 0 ? Number(a.sheetOrder) : 999999;
      const ob = Number.isFinite(Number(b.sheetOrder)) && Number(b.sheetOrder) > 0 ? Number(b.sheetOrder) : 999999;
      return oa - ob;
    });
  }
  return out;
}

export function findVerifiedTicketContact(staffList = [], fallback = null) {
  const list = normalizeDirectoryStaffList(staffList, { ensureVerifiedActiveStaff: true });
  const toan = list.find((s) => s.nameKey === 'phung duc toan' || s.staffId === 'NV004');
  if (toan) {
    return {
      name: `Mr. ${toan.name}`,
      rawName: toan.name,
      phone: toan.phone,
      phoneRaw: toan.phoneRaw,
      telHref: toan.telHref,
      zaloUrl: toan.zaloUrl,
      email: toan.email
    };
  }
  return fallback || {
    name: 'Mr. Phùng Đức Toàn',
    rawName: 'Phùng Đức Toàn',
    phone: '0348.191.188',
    phoneRaw: '0348191188',
    telHref: 'tel:0348191188',
    zaloUrl: 'https://zalo.me/0348191188',
    email: 'sales06@timestravel.vn'
  };
}
