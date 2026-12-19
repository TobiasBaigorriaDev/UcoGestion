import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PosCart } from '../src/features/sales/pos-cart.js';

const items = [
  { id: 'apple', name: 'Manzana', type: 'PRODUCT' as const, status: 'ACTIVE' as const,
    trackInventory: true, baseUnit: 'UNIT' as const, price: '10.00', priceVersion: 1, sku: 'MAN', barcode: '779100' },
  { id: 'juice', name: 'Jugo', type: 'PRODUCT' as const, status: 'ACTIVE' as const,
    trackInventory: true, baseUnit: 'FRACTIONAL' as const, price: '3.50', priceVersion: 1, sku: null, barcode: null },
] as const;

const weighedItem = { ...items[1], id: 'asado', name: 'Asado', sku: '123', price: '12000.00' };
const scan = (barcode: string) => {
  const input = screen.getByLabelText('Código de barras');
  fireEvent.change(input, { target: { value: barcode } });
  fireEvent.keyDown(input, { key: 'Enter' });
};

describe('T152A POS cart', () => {
  afterEach(cleanup);

  it('adds a barcode match, adjusts valid quantities, and keeps the action accessible', () => {
    render(<PosCart items={items} />);
    fireEvent.change(screen.getByLabelText('Código de barras'), { target: { value: '779100' } });
    fireEvent.keyDown(screen.getByLabelText('Código de barras'), { key: 'Enter' });
    expect(screen.getByRole('list', { name: 'Carrito' }).textContent).toContain('Manzana');
    const quantity = screen.getByLabelText('Cantidad de Manzana') as HTMLInputElement;
    fireEvent.change(quantity, { target: { value: '1.5' } });
    expect(screen.getByRole('alert').textContent).toContain('entera');
    expect(quantity.value).toBe('1.5');
    fireEvent.change(quantity, { target: { value: '2' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(quantity.value).toBe('2');
  });

  it('searches active priced items and reports unknown scans', () => {
    render(<PosCart items={items} />);
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'jug' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar Jugo' }));
    expect(screen.getByRole('list', { name: 'Carrito' }).textContent).toContain('Jugo');
    fireEvent.change(screen.getByLabelText('Código de barras'), { target: { value: 'desconocido' } });
    fireEvent.keyDown(screen.getByLabelText('Código de barras'), { key: 'Enter' });
    expect(screen.getByRole('alert').textContent).toContain('No encontramos');
  });

  it('does not publish a partial cart when one quantity is invalid', () => {
    const onLinesChange = vi.fn();
    render(<PosCart items={items} onLinesChange={onLinesChange} />);
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'man' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar Manzana' }));
    fireEvent.change(screen.getByLabelText('Buscar producto'), { target: { value: 'jug' } });
    fireEvent.click(screen.getByRole('button', { name: 'Agregar Jugo' }));
    fireEvent.change(screen.getByLabelText('Cantidad de Manzana'), { target: { value: '1.5' } });
    expect(onLinesChange).toHaveBeenLastCalledWith([]);
  });

  it('finds a weighed item by PLU and accumulates quantities exactly', () => {
    const onLinesChange = vi.fn();
    render(<PosCart items={[...items, weighedItem]} onLinesChange={onLinesChange} />);

    scan('2700123012505');
    expect(onLinesChange).toHaveBeenLastCalledWith([{ itemId: 'asado', quantity: '1.250' }]);
    scan('2700123003756');
    expect(onLinesChange).toHaveBeenLastCalledWith([{ itemId: 'asado', quantity: '1.625' }]);
    expect(screen.getByLabelText<HTMLInputElement>('Cantidad de Asado').value).toBe('1.625');
  });

  it('accepts a padded SKU and keeps the grams from weights below one kilogram', () => {
    const onLinesChange = vi.fn();
    render(<PosCart items={[{ ...weighedItem, sku: '00123' }]} onLinesChange={onLinesChange} />);

    scan('2700123001257');
    expect(onLinesChange).toHaveBeenLastCalledWith([{ itemId: 'asado', quantity: '0.125' }]);
  });

  it('prioritizes a fixed barcode even when it matches the scale format', () => {
    const onLinesChange = vi.fn();
    const barcode = '2700123012505';
    const packaged = { ...items[0], barcode };
    render(<PosCart items={[packaged, weighedItem]} onLinesChange={onLinesChange} />);

    scan(barcode);
    expect(onLinesChange).toHaveBeenLastCalledWith([{ itemId: 'apple', quantity: '1' }]);
  });

  it.each([
    ['incorrect check digit', '2700123012506'],
    ['zero weight', '2700123000007'],
    ['zero PLU', '2700000012505'],
    ['unknown SKU', '2700456012500'],
    ['different prefix', '2000123012506'],
  ])('keeps the cart unchanged after a scan with %s', (_reason, barcode) => {
    const onLinesChange = vi.fn();
    render(<PosCart items={[...items, weighedItem]} onLinesChange={onLinesChange} />);
    scan('779100');
    scan(barcode);
    expect(onLinesChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Cantidad de Asado')).toBeNull();
    expect(screen.getByRole('alert')).toBeDefined();
  });

  it.each([
    ['a whole-unit item', [{ ...weighedItem, baseUnit: 'UNIT' as const }]],
    ['a service', [{ ...weighedItem, type: 'SERVICE' as const }]],
    ['an inactive item', [{ ...weighedItem, status: 'INACTIVE' as const }]],
    ['an item without a price', [{ ...weighedItem, price: null }]],
    ['ambiguous SKUs', [weighedItem, { ...weighedItem, id: 'otro', sku: '00123' }]],
  ])('rejects a PLU linked to %s', (_reason, candidates) => {
    const onLinesChange = vi.fn();
    render(<PosCart items={candidates} onLinesChange={onLinesChange} />);
    scan('2700123012505');
    expect(onLinesChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('PLU');
  });

  it('keeps an invalid manual quantity visible if a weighed portion is scanned', () => {
    render(<PosCart items={[weighedItem]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Agregar Asado' }));
    const quantity = screen.getByLabelText<HTMLInputElement>('Cantidad de Asado');
    fireEvent.change(quantity, { target: { value: '1.9999' } });
    scan('2700123012505');
    expect(quantity.value).toBe('1.9999');
    expect(screen.getByText('Corregí la cantidad de Asado antes de escanear más peso.')).toBeDefined();
  });
});
