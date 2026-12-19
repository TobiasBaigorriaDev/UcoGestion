'use client';

import type { StockItem } from '../inventory/inventory-api';
import { InventoryAdjustments } from '../inventory/inventory-adjustments';
import { InventoryStock } from '../inventory/inventory-stock';
import styles from './catalog-item-management.module.css';

export type StockRole = 'OWNER' | 'ADMIN' | 'EMPLOYEE' | 'CASHIER';

/** Stock can be moved for active, tracked items with a known balance. Cashiers only consult. */
export function canChangeStock(role: StockRole, item: { status: string; trackInventory: boolean }, stock: StockItem | undefined): stock is StockItem {
  return role !== 'CASHIER' && item.status === 'ACTIVE' && item.trackInventory && !!stock;
}

export function CatalogProductStockActions({ organizationId, role, stock, onReload }: {
  organizationId: string; role: StockRole; stock: StockItem; onReload: () => void;
}) {
  return <div className={styles.stockBody}>
    <InventoryAdjustments compact organizationId={organizationId} role={role} branchId={stock.branchId}
      stocks={[stock]} adjustments={[]} nextCursor={null} onReload={onReload} />
    <InventoryStock compact organizationId={organizationId} role={role} branches={[]} branchId={stock.branchId}
      stocks={[stock]} nextCursor={null} onBranchChange={() => undefined} onReload={onReload} />
  </div>;
}
