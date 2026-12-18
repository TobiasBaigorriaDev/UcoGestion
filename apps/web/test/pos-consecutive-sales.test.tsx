import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saleCodeFromId } from '@uconext/shared';

import { PosOnline } from '../src/features/sales/pos-online.js';

const mocks = vi.hoisted(() => ({
  loadCheckoutContext: vi.fn(), quoteSale: vi.fn(), confirmSale: vi.fn(),
}));
vi.mock('../src/features/sales/sales-api.js', () => mocks);

describe('consecutive POS sales', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); });
  it('shows the exact weight in the payment review even for a single gram', async () => {
    mocks.loadCheckoutContext.mockResolvedValue({ sessions: [{ id: 's', deviceId: 'd', registerName: 'Caja' }], paymentMethods: ['CASH'] });
    mocks.quoteSale.mockResolvedValue({ quoteFingerprint: 'weight', quote: { currency: 'ARS', subtotal: '8.50', discount: '0.00',
      total: '8.50', lines: [{ itemId: 'q', unitPrice: '8500.00', lineTotal: '8.50', quantity: '0.001' }] } });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PosOnline organizationId="org" branchId="branch" role="OWNER" items={[{
        id: 'q', name: 'Queso por kg', type: 'PRODUCT', status: 'ACTIVE', trackInventory: true, baseUnit: 'FRACTIONAL',
        price: '8500.00', priceVersion: 1, sku: null, barcode: null,
      }]} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Agregar Queso por kg' }));
    fireEvent.change(screen.getByLabelText('Cantidad de Queso por kg'), { target: { value: '0.001' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cobrar' })).toHaveProperty('disabled', false));
    fireEvent.keyDown(document, { key: 'F10' });
    expect(screen.getByRole('list', { name: 'Carrito' }).textContent).toContain('0,001 ×');
  });
  it('filters tiles, prioritizes exact scans and navigates without charging or losing quantities', async () => {
    mocks.loadCheckoutContext.mockResolvedValue({ sessions: [{ id: 's', deviceId: 'd', registerName: 'Caja' }], paymentMethods: ['CASH'] });
    mocks.quoteSale.mockResolvedValue({ quoteFingerprint: 'f', quote: { currency: 'ARS', subtotal: '10.00', discount: '0.00',
      total: '10.00', lines: [{ itemId: 'a', unitPrice: '10.00', lineTotal: '10.00', quantity: '1' }] } });
    const base = { type: 'PRODUCT', status: 'ACTIVE', baseUnit: 'UNIT', trackInventory: true,
      price: '10.00', priceVersion: 1, sku: null } as const;
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PosOnline organizationId="org" branchId="branch" role="OWNER" categories={[{ id: 'drink', name: 'Bebidas' }]}
        items={[{ ...base, id: 'b', name: 'Agua', barcode: '7791001', categoryId: 'drink' },
          { ...base, id: 'a', name: 'Manzana', barcode: '779100' }]} />
    </QueryClientProvider>);
    const key = (key: string) => fireEvent.keyDown(document, { key });
    key('F10');
    expect(screen.queryByText('¿Cómo paga?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Bebidas' }));
    expect(screen.queryByRole('button', { name: 'Agregar Manzana' })).toBeNull();
    key('F2');
    const search = screen.getByLabelText('Buscar producto');
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: '779100' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cobrar' })).toHaveProperty('disabled', false));
    key('F10');
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar todo con Efectivo' }));
    expect(screen.queryByLabelText('Importe aplicado 1')).toBeNull();
    fireEvent.change(screen.getByLabelText('Efectivo recibido'), { target: { value: '20' } });
    expect(screen.getByText('Vuelto: $ 10,00')).toBeDefined();
    key('F10');
    expect(mocks.confirmSale).not.toHaveBeenCalled();
    key('Escape');
    expect(screen.getByLabelText('Cantidad de Manzana')).toHaveProperty('value', '1');
    expect(document.activeElement).toBe(screen.getByLabelText('Buscar producto'));
    fireEvent.click(screen.getByRole('button', { name: 'Sumar una unidad de Manzana' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cobrar' })).toHaveProperty('disabled', false));
    key('F10');
    expect(screen.getByRole('button', { name: 'Confirmar venta' })).toHaveProperty('disabled', true);
    key('Escape');
    fireEvent.change(screen.getByLabelText('Cantidad de Manzana'), { target: { value: '0' } });
    key('F10');
    expect(screen.queryByRole('button', { name: 'Confirmar venta' })).toBeNull();
  });
  it('starts the next sale without the previous payments or discount', async () => {
    mocks.loadCheckoutContext.mockResolvedValue({ sessions: [{ id: 'session', deviceId: 'device',
      registerName: 'Caja' }], paymentMethods: ['CASH'] });
    mocks.quoteSale.mockResolvedValue({ quoteFingerprint: 'fingerprint', quote: { currency: 'ARS',
      subtotal: '10.00', discount: '0.00', total: '10.00', lines: [{ itemId: 'item',
        quantity: '1', unitPrice: '10.00', priceVersion: 1, lineTotal: '10.00' }] } });
    const firstId = '11111111-1111-4111-8111-111111111111';
    const secondId = '22222222-2222-4222-8222-222222222222';
    mocks.confirmSale.mockResolvedValueOnce({ id: firstId, total: '10.00',
      receipt: { label: 'Comprobante no fiscal' } }).mockResolvedValue({ id: secondId, total: '10.00',
      receipt: { label: 'Comprobante no fiscal' } });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PosOnline organizationId="org" branchId="branch" role="OWNER" items={[{
        id: 'item', name: 'Manzana', type: 'PRODUCT', status: 'ACTIVE', trackInventory: true, baseUnit: 'UNIT',
        price: '10.00', priceVersion: 1, sku: null, barcode: '779100',
      }]} />
    </QueryClientProvider>);
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'Manzana' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar Manzana' }));
    await screen.findByText('Total');
    fireEvent.change(screen.getByLabelText('Descuento global'), { target: { value: '5' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cobrar' })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Agregar pago' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirmar venta' }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar venta' }));
    await waitFor(() => expect(mocks.confirmSale).toHaveBeenCalledTimes(1));
    await screen.findByText('Venta confirmada');
    expect(screen.getByText(saleCodeFromId(firstId))).toBeDefined();
    expect(screen.getByRole('button', { name: 'Copiar ID de venta' })).toBeDefined();
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'Manzana' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar Manzana' }));
    expect(screen.queryByLabelText('Importe aplicado 1')).toBeNull();
    expect((screen.getByLabelText('Descuento global') as HTMLInputElement).value).toBe('');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cobrar' })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Agregar pago' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirmar venta' }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar venta' }));
    await screen.findByText(saleCodeFromId(secondId));
    expect(screen.queryByText(saleCodeFromId(firstId))).toBeNull();
  });
});
