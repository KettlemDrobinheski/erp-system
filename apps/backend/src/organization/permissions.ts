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
  'inventory.availability.read',
  'inventory.cost.read',
  'inventory.valuation.read',
  'inventory.initial_balance.create',
  'inventory.entries.create',
  'inventory.exits.create',
  'inventory.losses.create',
  'inventory.movements.read',
  'inventory.movements.reverse',
  'inventory.locations.read',
  'inventory.locations.manage',
  'inventory.locations.transfer',
  'inventory.lots.read',
  'inventory.lots.manage',
  'inventory.blocks.manage',
  'inventory.counts.create',
  'inventory.counts.record',
  'inventory.counts.review',
  'inventory.counts.approve',
  'inventory.adjustments.request',
  'inventory.adjustments.approve',
  'inventory.transfers.create',
  'inventory.transfers.approve',
  'inventory.transfers.dispatch',
  'inventory.transfers.receive',
  'inventory.transfers.resolve',
  'inventory.negative.authorize',
  'inventory.settings.manage',
  'inventory.reports.read',
  'inventory.reports.export',
  'customers.read',
  'customers.personal.read',
  'customers.search',
  'customers.create',
  'customers.quick.create',
  'customers.update',
  'customers.status.manage',
  'customers.addresses.manage',
  'customers.contacts.manage',
  'customers.classifications.manage',
  'customers.credit.status.read',
  'customers.credit.read',
  'customers.credit.request',
  'customers.credit.approve',
  'customers.credit.reject',
  'customers.credit.limit.update',
  'customers.credit.terms.update',
  'customers.credit.block',
  'customers.credit.unblock',
  'customers.credit.revoke',
  'customers.credit.policy.manage',
  'customers.buyers.manage',
  'customers.pin.manage',
  'customers.pin.verify',
  'customers.pin.revoke',
  'customers.import',
  'customers.export',
  'customers.export.full',
  'customers.history.read',
  'customers.credit.history.read',
  'customers.privacy.manage',
  'customers.identity.manage',
  'customers.evidence.approve',
] as const;

export type PermissionKey = typeof permissions[number];

const branchAccess = ['companies.read', 'branches.read'] as const;
const cashier = [
  'customers.read', 'customers.search', 'customers.quick.create', 'customers.credit.status.read',
  ...branchAccess, 'sales.create', 'cash.open', 'cash.close', 'cash.closing.read_own',
  'cash.closing.print', 'cash.closing.reprint', 'products.read', 'products.price.read',
  'inventory.availability.read',
] as const satisfies readonly PermissionKey[];
const stock = [
  ...branchAccess, 'products.read', 'products.create', 'products.update', 'inventory.read', 'inventory.manage',
  'categories.read', 'categories.manage', 'brands.read', 'brands.manage', 'units.read', 'units.manage',
  'suppliers.read', 'suppliers.products.read',
  'inventory.availability.read', 'inventory.locations.read', 'inventory.lots.read',
  'inventory.movements.read', 'inventory.entries.create', 'inventory.losses.create',
  'inventory.counts.record', 'inventory.adjustments.request',
] as const satisfies readonly PermissionKey[];
const finance = [
  'customers.read', 'customers.search', 'customers.credit.status.read', 'customers.credit.read',
  ...branchAccess, 'finance.read', 'finance.manage', 'cash.closing.read_all', 'cash.closing.review',
  'cash.closing.approve', 'cash.closing.export', 'cash.reconciliation', 'reports.read', 'reports.export',
  'products.read', 'products.cost.read', 'products.price.read', 'products.margin.read',
  'suppliers.read', 'suppliers.products.read', 'suppliers.cost.read', 'suppliers.commercial.read',
  'inventory.read', 'inventory.availability.read', 'inventory.cost.read', 'inventory.valuation.read',
  'inventory.movements.read', 'inventory.reports.read', 'inventory.reports.export',
] as const satisfies readonly PermissionKey[];

export const defaults = {
  OWNER: { name: 'Proprietário', permissions },
  MANAGER: {
    name: 'Gerente',
    permissions: [...new Set<PermissionKey>([
      'customers.create', 'customers.update', 'customers.status.manage', 'customers.addresses.manage',
      'customers.contacts.manage', 'customers.classifications.manage', 'customers.credit.request',
      ...cashier, ...stock, 'sales.read', 'reports.read', 'cash.closing.read_all', 'cash.closing.review',
      'employees.read', 'employees.create', 'employees.update', 'employees.deactivate',
      'employees.assign_role', 'roles.read', 'permissions.read',
      'products.cost.read', 'products.price.update', 'products.margin.read',
      'products.history.read', 'products.promotion.manage',
      'suppliers.create', 'suppliers.update', 'suppliers.deactivate', 'suppliers.contacts.manage',
      'suppliers.products.manage', 'suppliers.cost.read', 'suppliers.commercial.read', 'suppliers.history.read',
      'inventory.cost.read', 'inventory.valuation.read', 'inventory.initial_balance.create',
      'inventory.exits.create', 'inventory.movements.reverse', 'inventory.locations.manage',
      'inventory.locations.transfer', 'inventory.lots.manage', 'inventory.blocks.manage',
      'inventory.counts.create', 'inventory.counts.review', 'inventory.counts.approve',
      'inventory.adjustments.approve', 'inventory.transfers.create', 'inventory.transfers.approve',
      'inventory.transfers.dispatch', 'inventory.transfers.receive', 'inventory.transfers.resolve',
      'inventory.reports.read', 'inventory.reports.export',
    ])],
  },
  CASHIER: { name: 'Operador de caixa', permissions: cashier },
  STOCK: { name: 'Estoquista', permissions: stock },
  FINANCE: { name: 'Financeiro', permissions: finance },
} satisfies Record<Exclude<RoleKind, 'CUSTOM'>, { name: string; permissions: readonly PermissionKey[] }>;

export const ownerOnlyPermissions = new Set<PermissionKey>([
  'companies.update', 'companies.deactivate', 'roles.manage', 'permissions.assign',
  'inventory.settings.manage',
  'customers.identity.manage', 'customers.evidence.approve',
]);

export function operationalBaseline(kind: RoleKind): readonly PermissionKey[] | undefined {
  switch (kind) {
    case 'CASHIER': return defaults.CASHIER.permissions;
    case 'STOCK': return defaults.STOCK.permissions;
    case 'FINANCE': return defaults.FINANCE.permissions;
    default: return undefined;
  }
}
