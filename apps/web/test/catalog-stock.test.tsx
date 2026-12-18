import { expect, it, vi } from 'vitest';

import { catalogStockState } from '../src/features/catalog/catalog-browser.js';
import { loadAllStocks } from '../src/features/inventory/inventory-api.js';

const stock = { branchId: 'branch-a', itemId: 'item-a', itemName: 'Yerba',
  baseUnit: 'UNIT' as const, quantity: '2.000', threshold: '3.000', lowStock: true };
const product = { id: 'item-a', type: 'PRODUCT' as const, status: 'ACTIVE' as const, trackInventory: true };
const centro = { branchName: 'Centro', stocks: [stock] };

it('shows fractional stock with a decimal comma and without trailing zeroes', () => {
  expect(catalogStockState(product, { branchName: 'Centro', stocks: [{ ...stock, baseUnit: 'FRACTIONAL', quantity: '1.250' }] }).quantity)
    .toBe('1,25 (venta suelta)');
});

it('loads every stock page before presenting catalog quantities', async () => {
  const loadPage = vi.fn().mockResolvedValueOnce({ stocks: [stock], nextCursor: 'item-a' })
    .mockResolvedValueOnce({ stocks: [{ ...stock, itemId: 'item-b', quantity: '0.000' }], nextCursor: null });
  expect(await loadAllStocks('org', 'branch-a', loadPage)).toEqual([stock, { ...stock, itemId: 'item-b', quantity: '0.000' }]);
  expect(loadPage).toHaveBeenNthCalledWith(1, 'org', 'branch-a', undefined);
  expect(loadPage).toHaveBeenNthCalledWith(2, 'org', 'branch-a', 'item-a');
});

it('rejects stock rows from a different branch', async () => {
  const loadPage = vi.fn().mockResolvedValue({ stocks: [{ ...stock, branchId: 'branch-b' }], nextCursor: null });
  await expect(loadAllStocks('org', 'branch-a', loadPage)).rejects.toThrow('Stock branch mismatch');
});

it('tells available, low and missing stock apart in words', () => {
  expect(catalogStockState(product, centro)).toMatchObject({ kind: 'low', label: 'Stock bajo', quantity: '2 u.' });
  expect(catalogStockState(product, { ...centro, stocks: [{ ...stock, lowStock: false }] })).toMatchObject({ kind: 'available', label: 'Disponible' });
  expect(catalogStockState(product, { ...centro, stocks: [{ ...stock, quantity: '0.000' }] })).toMatchObject({ kind: 'out', label: 'Sin stock', quantity: '0 u.' });
});

it('never invents a quantity when the balance is unknown', () => {
  for (const [context, label] of [[{ branchName: 'Centro', stocks: [] }, 'No disponible'], [{ ...centro, failed: true }, 'Sin datos'],
    [{ branchName: 'Centro' }, 'Consultando…'], [{ stocks: [stock] }, 'Elegí una sucursal']] as const) {
    const state = catalogStockState(product, context);
    expect(state).toMatchObject({ kind: 'unknown', label });
    expect(state.quantity).toBeUndefined();
  }
});

it('distinguishes services, non-inventory items and inactive products', () => {
  expect(catalogStockState({ ...product, type: 'SERVICE', trackInventory: false }, centro).label).toBe('Servicio');
  expect(catalogStockState({ ...product, trackInventory: false }, centro).label).toBe('No controla stock');
  expect(catalogStockState({ ...product, status: 'INACTIVE' }, centro).label).toBe('Inactivo');
});

it('warns in words when stock fell below zero after an offline sale', () => {
  expect(catalogStockState(product, { ...centro, stocks: [{ ...stock, quantity: '-1.000' }] }))
    .toMatchObject({ kind: 'out', label: 'Revisar stock', quantity: '-1 u.', note: 'Se vendió más de lo registrado' });
});
