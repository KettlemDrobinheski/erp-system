import type { RoleKind } from '../generated/prisma/client';

export const permissions = [
  'companies.read', 'companies.update', 'companies.deactivate',
  'branches.read', 'branches.create', 'branches.update', 'branches.deactivate',
  'employees.read', 'employees.create', 'employees.update', 'employees.deactivate',
  'employees.assign_role', 'employees.salary.read', 'employees.salary.update',
  'roles.read', 'roles.manage', 'permissions.read', 'permissions.assign',
  'products.read', 'products.create', 'products.update',
  'inventory.read', 'inventory.manage', 'sales.create', 'sales.read',
  'finance.read', 'finance.manage', 'reports.read', 'reports.export',
  'cash.open', 'cash.close', 'cash.withdrawal', 'cash.supply',
  'cash.closing.read_own', 'cash.closing.read_all', 'cash.closing.print', 'cash.closing.reprint',
  'cash.closing.review', 'cash.closing.approve', 'cash.closing.export', 'cash.closing.reopen',
  'cash.reconciliation',
  'products.deactivate', 'products.cost.read', 'products.cost.update',
  'products.price.read', 'products.price.update', 'products.price.below_cost',
  'products.margin.read', 'products.promotion.manage', 'products.import', 'products.export',
  'products.history.read', 'products.fiscal.read', 'products.fiscal.update',
  'categories.read', 'categories.manage', 'brands.read', 'brands.manage', 'units.read', 'units.manage',
  'suppliers.read', 'suppliers.create', 'suppliers.update', 'suppliers.deactivate',
  'suppliers.contacts.manage', 'suppliers.products.read', 'suppliers.products.manage',
  'suppliers.cost.read', 'suppliers.cost.update', 'suppliers.commercial.read',
  'suppliers.commercial.manage', 'suppliers.history.read',
] as const;

export type PermissionKey = typeof permissions[number];

const branchAccess = ['companies.read', 'branches.read'] as const;
const cashier = [
  ...branchAccess, 'sales.create', 'cash.open', 'cash.close', 'cash.closing.read_own',
  'cash.closing.print', 'cash.closing.reprint', 'products.read', 'products.price.read',
] as const satisfies readonly PermissionKey[];
const stock = [
  ...branchAccess, 'products.read', 'products.create', 'products.update', 'inventory.read', 'inventory.manage',
  'categories.read', 'categories.manage', 'brands.read', 'brands.manage', 'units.read', 'units.manage',
  'suppliers.read', 'suppliers.products.read',
] as const satisfies readonly PermissionKey[];
const finance = [
  ...branchAccess, 'finance.read', 'finance.manage', 'cash.closing.read_all', 'cash.closing.review',
  'cash.closing.approve', 'cash.closing.export', 'cash.reconciliation', 'reports.read', 'reports.export',
  'products.read', 'products.cost.read', 'products.price.read', 'products.margin.read',
  'suppliers.read', 'suppliers.products.read', 'suppliers.cost.read', 'suppliers.commercial.read',
] as const satisfies readonly PermissionKey[];

export const defaults = {
  OWNER: { name: 'Proprietário', permissions },
  MANAGER: {
    name: 'Gerente',
    permissions: [...new Set<PermissionKey>([
      ...cashier, ...stock, 'sales.read', 'reports.read', 'cash.closing.read_all', 'cash.closing.review',
      'employees.read', 'employees.create', 'employees.update', 'employees.deactivate',
      'employees.assign_role', 'roles.read', 'permissions.read',
      'products.cost.read', 'products.price.update', 'products.margin.read',
      'products.history.read', 'products.promotion.manage',
      'suppliers.create', 'suppliers.update', 'suppliers.deactivate', 'suppliers.contacts.manage',
      'suppliers.products.manage', 'suppliers.cost.read', 'suppliers.commercial.read', 'suppliers.history.read',
    ])],
  },
  CASHIER: { name: 'Operador de caixa', permissions: cashier },
  STOCK: { name: 'Estoquista', permissions: stock },
  FINANCE: { name: 'Financeiro', permissions: finance },
} satisfies Record<Exclude<RoleKind, 'CUSTOM'>, { name: string; permissions: readonly PermissionKey[] }>;

export const ownerOnlyPermissions = new Set<PermissionKey>([
  'companies.update', 'companies.deactivate', 'roles.manage', 'permissions.assign',
]);

export function operationalBaseline(kind: RoleKind): readonly PermissionKey[] | undefined {
  switch (kind) {
    case 'CASHIER': return defaults.CASHIER.permissions;
    case 'STOCK': return defaults.STOCK.permissions;
    case 'FINANCE': return defaults.FINANCE.permissions;
    default: return undefined;
  }
}
