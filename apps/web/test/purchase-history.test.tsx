import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  loadPurchaseHistory: vi.fn(), loadPurchaseTrends: vi.fn(),
}));
vi.mock('../src/features/purchases/purchases-api.js', () => mocks);

import { PurchaseHistory } from '../src/features/purchases/purchase-history.js';

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('D07 shows products, local time, spend and charts, then selects the purchase', async () => {
  const onSelect = vi.fn();
  mocks.loadPurchaseHistory.mockResolvedValue({ items: [{
    id: '11111111-1111-4111-8111-111111111111', branchId: 'branch',
    supplierName: 'Bodega Sur', status: 'PAID', total: '14.50', currency: 'ARS',
    confirmedAt: '2026-10-11T12:30:00Z',
    items: [{ itemName: 'Cajas', quantity: '2.000', lineTotal: '14.50' }],
  }], nextCursor: null });
  mocks.loadPurchaseTrends.mockResolvedValue({ currency: 'ARS',
    points: [{ date: '2026-10-11', amount: '14.50', count: 1 }, { date: '2026-10-12', amount: '5.50', count: 1 }] });
  const { container } = render(<QueryClientProvider client={new QueryClient({ defaultOptions: {
    queries: { retry: false },
  } })}><PurchaseHistory organizationId="org" branchId="branch" timezone="America/Argentina/Buenos_Aires"
    branches={[{ id: 'branch', name: 'Centro' }]} onSelect={onSelect} /></QueryClientProvider>);
  expect(await screen.findByText('Bodega Sur')).toBeTruthy();
  expect(screen.getByText(/Cajas/)).toBeTruthy();
  expect(screen.getAllByText(/14,50/).length).toBeGreaterThan(0);
  const summary = screen.getByRole('region', { name: 'Resumen de compras' });
  await waitFor(() => expect(within(summary).getByText('Total comprado').nextElementSibling?.textContent).toBe('$ 20,00'));
  expect(within(summary).getByText('Compras realizadas').nextElementSibling?.textContent).toBe('2');
  expect(within(summary).getByText('Compra promedio').nextElementSibling?.textContent).toBe('$ 10,00');
  await userEvent.click(screen.getByText('Ver la evolución del período'));
  expect(screen.getByRole('heading', { name: 'Gasto neto' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: /Ver compra a Bodega Sur/i }));
  expect(onSelect).toHaveBeenLastCalledWith({ id: '11111111-1111-4111-8111-111111111111' });
  await userEvent.click(screen.getByRole('button', { name: 'Esta semana' }));
  await waitFor(() => expect(mocks.loadPurchaseTrends).toHaveBeenCalledWith('org', expect.objectContaining({
    groupBy: 'DAY', branchId: 'branch',
  })));
  expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
});

it('filters pending purchases at once and opens payment or cancellation only where they are possible', async () => {
  const onSelect = vi.fn();
  const row = { branchId: 'branch', supplierName: 'Bodega Sur', status: 'PENDING_PAYMENT', total: '14.50', currency: 'ARS',
    confirmedAt: '2026-10-11T12:30:00Z', items: ['Uno', 'Dos', 'Tres', 'Cuatro', 'Cinco'].map(itemName => ({ itemName, quantity: '1.000', lineTotal: '1.00' })) };
  mocks.loadPurchaseHistory.mockResolvedValue({ items: [{ ...row, id: 'here' }, { ...row, id: 'away', branchId: 'other', supplierName: 'Molino' }], nextCursor: null });
  mocks.loadPurchaseTrends.mockResolvedValue({ currency: 'ARS', points: [] });
  render(<QueryClientProvider client={new QueryClient()}><PurchaseHistory organizationId="org" branchId="branch" timezone="UTC"
    branches={[{ id: 'branch', name: 'Centro' }, { id: 'other', name: 'Norte' }]} onSelect={onSelect} /></QueryClientProvider>);
  expect((await screen.findAllByText('Uno × 1 · Dos × 1 · Tres × 1 y 2 más'))).toHaveLength(2);
  await userEvent.click(screen.getByRole('button', { name: 'Pendientes de pago' }));
  await waitFor(() => expect(mocks.loadPurchaseHistory).toHaveBeenLastCalledWith('org', 'branch', expect.objectContaining({ status: 'PENDING_PAYMENT' })));
  await userEvent.click(await screen.findByRole('button', { name: /Más acciones de la compra a Bodega Sur/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Registrar pago…' }));
  expect(onSelect).toHaveBeenLastCalledWith({ id: 'here', focus: 'pay' });
  await userEvent.click(screen.getByRole('button', { name: /Más acciones de la compra a Molino/ }));
  expect(screen.getByRole('button', { name: 'Ver detalle' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Registrar pago…' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Anular…' })).toBeNull();
});
