import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, expect, it, vi } from 'vitest';

import { InventoryAdjustments } from '../src/features/inventory/inventory-adjustments.js';
import { ApiProblemError } from '../src/lib/api/client.js';

afterEach(cleanup);
const stocks = [{ branchId: 'b1', itemId: 'i1', itemName: 'Yerba', baseUnit: 'UNIT' as const,
  quantity: '2.000', threshold: null, lowStock: false }];
const history = [{ id: 'a1', branchId: 'b1', itemId: 'i1', itemName: 'Yerba', direction: 'INCREASE' as const,
  quantity: '2.000', reason: 'CONTEO_FISICO', observation: null, occurredAt: '2026-09-26T00:00:00Z',
  compensatedBy: null, compensates: null }];

it('T114B restricts employee reasons, validates UNIT precision, and exposes confirmed compensation', async () => {
  const confirm = vi.fn().mockResolvedValue(undefined);
  const compensate = vi.fn().mockResolvedValue(undefined);
  const { container } = render(<InventoryAdjustments organizationId="o1" branchId="b1" role="EMPLOYEE"
    stocks={stocks} adjustments={history} nextCursor={null} onReload={vi.fn()}
    onConfirm={confirm} onCompensate={compensate} />);
  expect(screen.queryByRole('option', { name: /inventario inicial/i })).toBeNull();
  await userEvent.type(screen.getByLabelText('Cantidad'), '1.5');
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar ajuste' }));
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toMatch(/entera/i);
  expect(document.getElementById(screen.getByLabelText('Cantidad').getAttribute('aria-describedby')!)?.textContent).toMatch(/entera/i);
  expect(screen.getByRole('alert').querySelector('a')?.getAttribute('href')).toBe('#adjustment-quantity');
  await userEvent.clear(screen.getByLabelText('Cantidad'));
  await userEvent.type(screen.getByLabelText('Cantidad'), '1');
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar ajuste' }));
  expect(confirm).toHaveBeenCalledWith('o1', expect.objectContaining({ branchId: 'b1', itemId: 'i1', quantity: '1' }));
  await userEvent.click(screen.getByRole('button', { name: /^revertir ajuste/i }));
  await userEvent.click(screen.getByRole('button', { name: /^sí, revertir/i }));
  expect(compensate).toHaveBeenCalledWith('o1', 'a1', null);
  expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
});

it('T114B explains stock rejection without clearing the entered quantity', async () => {
  const confirm = vi.fn().mockRejectedValue(new ApiProblemError({ status: 409, code: 'INSUFFICIENT_STOCK',
    message: 'Revisá el stock disponible antes de confirmar.' }));
  render(<InventoryAdjustments organizationId="o1" branchId="b1" role="OWNER" stocks={stocks}
    adjustments={[]} nextCursor={null} onReload={vi.fn()} onConfirm={confirm} />);
  await userEvent.selectOptions(screen.getByLabelText('Tipo de ajuste'), 'DECREASE');
  await userEvent.type(screen.getByLabelText('Cantidad'), '3');
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar ajuste' }));
  expect(await screen.findAllByText(/Revisá el stock disponible/i)).not.toHaveLength(0);
  expect((screen.getByLabelText('Cantidad') as HTMLInputElement).value).toBe('3');
  expect(screen.getByLabelText('Cantidad').getAttribute('aria-invalid')).toBe('true');
});

it('keeps history and compensation while moving creation into products', async () => {
  const compensate = vi.fn().mockResolvedValue(undefined);
  render(<InventoryAdjustments historyOnly organizationId="o1" branchId="b1" role="OWNER"
    stocks={stocks} adjustments={history} nextCursor={null} onReload={vi.fn()} onCompensate={compensate} />);
  expect(screen.queryByRole('button', { name: 'Confirmar ajuste' })).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'Cantidad' })).toBeNull();
  expect(screen.getByRole('heading', { level: 1, name: 'Historial de ajustes' })).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: /^revertir ajuste/i }));
  await userEvent.click(screen.getByRole('button', { name: /^sí, revertir/i }));
  expect(compensate).toHaveBeenCalledWith('o1', 'a1', null);
});

it('lists adjustments compactly with date, signed quantity, status and a product filter', async () => {
  const entries = [
    { ...history[0]!, id: 'a2', itemName: 'Aceite', direction: 'DECREASE' as const, quantity: '10.000', reason: 'PERDIDA',
      occurredAt: '2026-10-12T15:30:00Z', compensatedBy: 'a3' },
    { ...history[0]!, id: 'a3', itemName: 'Aceite', quantity: '10.000', reason: 'CORRECCION',
      occurredAt: '2026-10-12T16:00:00Z', compensates: 'a2' },
    history[0]!,
  ];
  render(<InventoryAdjustments historyOnly organizationId="o1" branchId="b1" role="OWNER" timezone="America/Argentina/Buenos_Aires"
    stocks={stocks} adjustments={entries} nextCursor={null} onReload={vi.fn()} />);
  const list = screen.getByRole('table', { name: 'Ajustes de stock' });
  expect(list.textContent).toContain('−10');
  expect(list.textContent).toContain('+2');
  expect(list.textContent).toContain('12 oct, 12:30');
  expect(screen.getByText('Revertido')).toBeTruthy();
  expect(screen.getByText('Reversión')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^revertir ajuste/i })).toHaveLength(1);
  await userEvent.type(screen.getByLabelText('Buscar producto'), 'yer');
  expect(within(screen.getByRole('table', { name: 'Ajustes de stock' })).getAllByRole('rowheader').map(cell => cell.textContent)).toEqual(['Yerba']);
  await userEvent.clear(screen.getByLabelText('Buscar producto'));
  await userEvent.click(screen.getByRole('button', { name: 'Egresos' }));
  expect(screen.getAllByRole('rowheader').map(cell => cell.textContent)).toEqual(['Aceite']);
  await userEvent.type(screen.getByLabelText('Buscar producto'), 'zzz');
  await userEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
  expect(screen.getAllByRole('rowheader')).toHaveLength(3);
});

it('D11 asks below the row before reverting and hands the focus back', async () => {
  const compensate = vi.fn().mockRejectedValue(new ApiProblemError({ status: 409, code: 'INSUFFICIENT_STOCK',
    message: 'No hay stock suficiente para revertir.' }));
  const { container } = render(<InventoryAdjustments historyOnly organizationId="o1" branchId="b1" role="OWNER"
    stocks={stocks} adjustments={history} nextCursor={null} onReload={vi.fn()} onCompensate={compensate} />);
  await userEvent.click(screen.getByRole('button', { name: 'Revertir ajuste de Yerba' }));
  expect(screen.getByRole('group', { name: '¿Revertir el ajuste de Yerba?' })).toBeTruthy();
  expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  await userEvent.click(screen.getByRole('button', { name: 'No, volver' }));
  expect(compensate).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Revertir ajuste de Yerba' }));
  await userEvent.click(screen.getByRole('button', { name: 'Revertir ajuste de Yerba' }));
  await userEvent.click(screen.getByRole('button', { name: /^sí, revertir/i }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/stock suficiente/);
});
