import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const id = '11111111-1111-4111-8111-111111111111';
const posts: unknown[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const path = new URL(input, 'http://localhost').pathname.replace('/api/v1', '');
    if (path === '/auth/csrf') return Response.json({ csrfToken: 'csrf' });
    if (init?.method === 'POST') { posts.push(JSON.parse(String(init.body))); return Response.json({ id, status: 'PENDING_PAYMENT', total: '2.00', currency: 'ARS' }); }
    if (path.startsWith('/catalog/items')) return Response.json({ items: [{ id: 'item', name: 'Harina', type: 'PRODUCT', status: 'ACTIVE',
      trackInventory: true, baseUnit: 'UNIT', price: '1.00', priceVersion: 1, sku: null, barcode: null, categoryId: null, version: 1 }], categories: [] });
    if (path.startsWith('/suppliers')) return Response.json({ nextCursor: null, items: [{ id: 'supplier', name: 'Molino', taxId: null, contact: null, address: null,
      notes: null, status: 'ACTIVE', version: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }] });
    if (path === '/sales/checkout-context') return Response.json({ sessions: [], paymentMethods: ['TRANSFER'] });
    if (path === '/purchases/trends') return Response.json({ currency: 'ARS', points: [] });
    return Response.json({ items: [], nextCursor: null });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

import { PurchaseWorkspace } from '../src/features/purchases/purchase-workspace.js';

const open = (role: 'OWNER' | 'EMPLOYEE') => render(<QueryClientProvider client={new QueryClient()}>
  <PurchaseWorkspace organizationId="org" branchId="branch" role={role} timezone="UTC" branches={[{ id: 'branch', name: 'Centro' }]} />
</QueryClientProvider>);

it('shows the history first, keeps a half-written purchase and closes the form after confirming', async () => {
  open('OWNER');
  await screen.findByRole('region', { name: 'Historial de compras' });
  expect(screen.queryByRole('textbox', { name: 'Cantidad' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Nueva compra' }));
  await userEvent.type(await screen.findByRole('textbox', { name: 'Cantidad' }), '2');
  await userEvent.click(screen.getByRole('button', { name: 'Cerrar formulario' }));
  expect(screen.queryByRole('textbox', { name: 'Cantidad' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Nueva compra' }));
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Cantidad' }).value).toBe('2');
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Proveedor' }), 'supplier');
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Producto' }), 'item');
  await userEvent.type(screen.getByRole('textbox', { name: 'Costo unitario' }), '1');
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar compra' }));
  expect(await screen.findByText('Compra registrada. Queda pendiente de pago.')).toBeTruthy();
  expect(posts).toEqual([expect.objectContaining({ lines: [{ itemId: 'item', quantity: '2', unitCost: '1.00' }] })]);
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Cantidad' })).toBeNull());
});

it('gives an employee reception and lookup only', async () => {
  open('EMPLOYEE');
  expect(await screen.findByRole('button', { name: 'Confirmar recepción' })).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'ID de compra' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Historial de compras' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Nueva compra' })).toBeNull();
});
