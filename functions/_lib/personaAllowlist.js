/* TimesTravelCTV v6.9.3 — Wave 0 Single-Source-of-Truth RBAC Persona Allowlist (T23-M03, T23-M08, T23-M16)
 * Eliminates unsafe `...actor` SuperAdmin flag spread across opsFirestore.js and loyalty-ledger.js.
 * Every flag defaults strictly to `false`; each persona activates ONLY its explicit allowlist.
 */

export const PERSONA_FLAG_DEFAULTS = Object.freeze({
  accountingSubrole: '',
  isSuperAdmin: false,
  isFounderViewer: false,
  isManager: false,
  isAccountant: false,
  isStrictAccountant: false,
  isGeneralAccountant: false,
  isTaxAccountant: false,
  isPaymentAccountant: false,
  isProduct: false,
  isOperator: false,
  isInternalAccountantNoDeposit: false,
  isPersonaPreview: false,
  isPersonaReadOnly: false,
  canPilotTestVatIssue: false,
  canViewTechnicalAdmin: false,
  canMutateFinanceVouchers: false,
  canResolveAccountingEditRequest: false,
  canSeeActualPaid: false,
  canViewProfitAndCommission: false,
  canViewNetCost: false,
  canIssueVat: false,
  canExecutePayment: false,
  canApproveAdvance: false,
  canViewAllBranches: false,
  canViewFinancialColumns: false,
  canLockOrder: false,
  canApproveCommission: false,
  canApproveCancel: false,
  canRequestCancel: false,
  canSendSupplierEmail: false,
  canManageSuppliers: false,
  canUseAiGmail: false,
  canDisbursePayment: false,
  canCollectReconcile: false,
  canDeleteOrder: false,
  canAdminSoftDelete: false,
  canViewStaff: false,
  canViewStaffSensitive: false,
  pilotPersonaActive: ''
});

/**
 * T23-M16 & Chốt phân quyền 20:03 + [16.1]:
 * Technical admin (Live connection acceptance, Zalo/Gmail/Tingee env readiness, LIVE toggle, RESET 2027)
 * is strictly restricted to REAL Founder/SuperAdmin accounts (NEVER Persona preview, NEVER Accountant/Sales/Manager).
 */
export function computeRealActorTechnicalAdmin({
  isSuperAdmin = false,
  staffRole = '',
  isRealAccountantStaff = false,
  isPersonaPreview = false
} = {}) {
  if (isPersonaPreview === true) return false;
  if (isRealAccountantStaff === true) return false;
  const role = String(staffRole || '').trim().toLowerCase();
  return Boolean(isSuperAdmin === true || role === 'founder' || role === 'super_admin');
}

/**
 * Build a strictly allowlisted Persona actor without spreading SuperAdmin flags or permissions.
 * Preserves `isPersonaReadOnly: true` for accountant/founder personas while exposing explicit
 * `canPilotTestVatIssue` ONLY when `activeDataEnv === 'pilot'` AND persona is `accountant_tax` or `accountant`.
 */
export function buildStrictPersonaActor(baseIdentity = {}, rawPersona = '', { activeDataEnv = 'pilot' } = {}) {
  const persona = String(rawPersona || '').trim().toLowerCase();
  const isPilotEnv = String(activeDataEnv || '').trim().toLowerCase() === 'pilot';

  const cleanIdentity = {
    uid: String(baseIdentity?.uid || ''),
    email: String(baseIdentity?.email || '').trim().toLowerCase(),
    name: String(baseIdentity?.name || ''),
    staffId: String(baseIdentity?.staffId || ''),
    branch: String(baseIdentity?.branch || 'Đà Nẵng'),
    branchCode: String(baseIdentity?.branchCode || 'VPĐN')
  };

  const base = {
    ...cleanIdentity,
    ...PERSONA_FLAG_DEFAULTS,
    staffRole: 'sales',
    isPersonaPreview: true,
    pilotPersonaActive: persona,
    permissions: {}
  };

  if (persona === 'accountant') {
    return {
      ...base,
      staffRole: 'ops_accountant',
      accountingSubrole: 'accountant_general',
      isAccountant: true,
      isGeneralAccountant: true,
      isPersonaReadOnly: true,
      canSeeActualPaid: true,
      canViewProfitAndCommission: true,
      canViewNetCost: true,
      canViewAllBranches: true,
      canViewFinancialColumns: true,
      canPilotTestVatIssue: isPilotEnv
    };
  }

  if (persona === 'accountant_tax') {
    return {
      ...base,
      staffRole: 'accountant_tax',
      accountingSubrole: 'accountant_tax',
      isAccountant: true,
      isTaxAccountant: true,
      isPersonaReadOnly: true,
      canViewAllBranches: true,
      canPilotTestVatIssue: isPilotEnv
    };
  }

  if (persona === 'accountant_payment') {
    return {
      ...base,
      staffRole: 'accountant_payment',
      accountingSubrole: 'accountant_payment',
      isAccountant: true,
      isPaymentAccountant: true,
      isPersonaReadOnly: true,
      canSeeActualPaid: true,
      canViewAllBranches: true
    };
  }

  if (persona === 'founder') {
    return {
      ...base,
      staffRole: 'founder',
      isFounderViewer: true,
      isManager: true,
      isPersonaReadOnly: true,
      canSeeActualPaid: true,
      canViewProfitAndCommission: true,
      canViewNetCost: true,
      canViewAllBranches: true,
      canViewFinancialColumns: true,
      canViewStaff: true
    };
  }

  if (persona === 'manager') {
    return {
      ...base,
      staffRole: 'manager',
      isManager: true,
      isPersonaReadOnly: false,
      canSeeActualPaid: true,
      canViewProfitAndCommission: true,
      canViewNetCost: true,
      canViewFinancialColumns: true,
      canRequestCancel: true,
      canSendSupplierEmail: true
    };
  }

  if (persona === 'sales') {
    return {
      ...base,
      staffRole: 'sales',
      isPersonaReadOnly: false,
      canViewProfitAndCommission: true,
      canViewNetCost: true,
      canRequestCancel: true,
      canSendSupplierEmail: true
    };
  }

  if (persona === 'operator') {
    return {
      ...base,
      staffRole: 'operator',
      isOperator: true,
      isPersonaReadOnly: false,
      canViewNetCost: true,
      canViewAllBranches: true,
      canRequestCancel: true,
      canSendSupplierEmail: true
    };
  }

  if (persona === 'product') {
    return {
      ...base,
      staffRole: 'product',
      isProduct: true,
      isPersonaReadOnly: false,
      canViewNetCost: true,
      canManageSuppliers: true,
      canRequestCancel: true
    };
  }

  return base;
}

const LOYALTY_FOUNDER_ROLES = new Set(['founder', 'director', 'admin', 'super_admin', 'ceo']);
const LOYALTY_MANAGER_ROLES = new Set(['manager', 'ops_manager', 'agm', 'team_lead', 'branch_manager']);
const LOYALTY_ALL_BRANCH_ROLES = new Set(['founder', 'director', 'admin', 'super_admin', 'ceo', 'agm', 'accountant', 'ops_accountant', 'accountant_general']);
const RESTRICTED_ACCOUNTING_ROLES = new Set([
  'accountant_tax',
  'ops_vat_only',
  'vat_accountant',
  'accountant_payment',
  'ops_payment_only',
  'payment_accountant'
]);

function isRestrictedAccountingActor(actor) {
  if (!actor || typeof actor !== 'object' || actor.isSuperAdmin === true) return false;
  const adminDoc = actor.adminDoc && typeof actor.adminDoc === 'object' ? actor.adminDoc : {};
  const staffId = String(actor.staffId || adminDoc.staffId || '').trim().toUpperCase();
  if (staffId === 'NV006' || staffId === 'NV007') return true;
  if (actor.isTaxAccountant === true || actor.isPaymentAccountant === true) return true;
  const roleTokens = [
    actor.staffRole,
    actor.role,
    actor.accountingSubrole,
    adminDoc.staffRole,
    adminDoc.role,
    adminDoc.accountingSubrole
  ].map((v) => String(v || '').trim().toLowerCase());
  if (roleTokens.some((t) => RESTRICTED_ACCOUNTING_ROLES.has(t))) return true;
  const perms = (actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : null)
    || (adminDoc.permissions && typeof adminDoc.permissions === 'object' ? adminDoc.permissions : {});
  return Boolean(
    perms.ops_vat_only === true
    || perms.col_BK === true
    || perms.vat_only === true
    || perms.ops_payment_only === true
    || perms.col_BL === true
    || perms.payment_only === true
  );
}

function foldBranchToken(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

/**
 * Shared Loyalty RBAC resolver (T23-M03B + [3.1]):
 * Covers ALL personas including `accountant_tax` and `accountant_payment`, ensures Sales (real & Persona)
 * is strictly locked to `scope: 'self'` while keeping read-only access to published voucher/promo catalog.
 */
export function resolveStrictLoyaltyRbac(actor, personaRaw = '') {
  const staffRole = String(actor?.staffRole || '').trim().toLowerCase();
  const subrole = String(actor?.accountingSubrole || '').trim().toLowerCase();
  let role = 'none';
  let readOnly = false;

  if (actor?.isSuperAdmin === true) {
    role = 'founder_admin';
  } else if (isRestrictedAccountingActor(actor)) {
    role = 'accountant_restricted';
    readOnly = true;
  } else if (LOYALTY_FOUNDER_ROLES.has(staffRole)) {
    role = 'founder_admin';
  } else if (LOYALTY_MANAGER_ROLES.has(staffRole)) {
    role = 'manager';
  } else if (
    staffRole === 'accountant' || staffRole === 'ops_accountant' || staffRole === 'accountant_general'
    || subrole === 'accountant_general' || actor?.isGeneralAccountant === true
  ) {
    role = 'accountant';
    readOnly = true;
  } else if (actor?.isAdmin || staffRole === 'sales' || staffRole === 'operator' || staffRole === 'product') {
    role = 'sales';
  }

  const persona = String(personaRaw || actor?.pilotPersonaActive || '').trim().toLowerCase();
  const canApplyPersona = Boolean(persona && (actor?.isSuperAdmin || actor?.isPersonaPreview));
  if (canApplyPersona) {
    readOnly = false;
    if (persona === 'sales' || persona === 'operator' || persona === 'product') {
      role = 'sales';
    } else if (persona === 'manager') {
      role = 'manager';
    } else if (persona === 'accountant') {
      role = 'accountant';
      readOnly = true;
    } else if (persona === 'accountant_tax' || persona === 'accountant_payment') {
      role = 'accountant_restricted';
      readOnly = true;
    } else if (persona === 'founder') {
      role = 'founder_admin';
      readOnly = true;
    } else if (persona === 'ctv') {
      role = 'none';
      readOnly = true;
    }
  }

  const adminDoc = actor?.adminDoc && typeof actor.adminDoc === 'object' ? actor.adminDoc : {};
  const branchKeys = new Set(
    [adminDoc.branch, adminDoc.branchCode, adminDoc.office, actor?.branch, actor?.branchCode]
      .map((b) => foldBranchToken(b))
      .filter(Boolean)
  );
  const allBranches = role === 'founder_admin'
    || role === 'accountant'
    || (role === 'manager' && (
      LOYALTY_ALL_BRANCH_ROLES.has(staffRole)
      || adminDoc.canViewAllBranches === true
      || adminDoc.permissions?.ops_view_all_branches === true
    ));
  const scope = role === 'founder_admin' || role === 'accountant'
    ? 'all'
    : (role === 'manager' ? (allBranches ? 'all' : 'branch') : (role === 'sales' ? 'self' : 'none'));

  const labels = {
    founder_admin: 'Founder / Admin',
    manager: 'Quản lý chi nhánh',
    accountant: 'Kế toán tổng hợp (chỉ xem)',
    accountant_restricted: 'Kế toán (hạn chế)',
    sales: 'Sales',
    none: 'Không có quyền'
  };

  return {
    role,
    label: labels[role] || labels.none,
    scope,
    readOnly,
    personaActive: canApplyPersona ? persona : '',
    branchKeys,
    email: String(actor?.email || '').toLowerCase(),
    canView: role !== 'none' && role !== 'accountant_restricted',
    canViewAdminBoards: role === 'founder_admin' || role === 'accountant' || role === 'manager',
    canReadPublishedPromos: role !== 'none',
    canManagePromos: !readOnly && role === 'founder_admin',
    canPropose: !readOnly && (role === 'manager' || role === 'founder_admin'),
    canApprove: !readOnly && role === 'founder_admin',
    canMaturePending: !readOnly && (role === 'founder_admin' || role === 'accountant'),
    canReassignPreLock: !readOnly && (role === 'sales' || role === 'manager' || role === 'founder_admin'),
    canReassignPostLock: !readOnly && role === 'founder_admin',
    canSaveConfig: !readOnly && role === 'founder_admin'
  };
}
