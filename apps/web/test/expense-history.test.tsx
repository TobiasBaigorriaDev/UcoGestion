import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExpenseWorkspace } from '../src/features/expenses/expense-workspace.js';

afterEach(cleanup);
const id = '11111111-1111-4111-8111-111111111111';
const row = { id, branchId: 'branch', categoryId: 'cat', categoryName: 'Servicios', actorUserId: 'user', concept: 'Luz',
  amount: '12500.00', method: 'TRANSFER', currencyCode: 'ARS', status: 'CONFIRMED', occurredAt: '2026-10-09T12:00:00Z' };
const detail = { id, branchId: 'branch', categoryId: 'cat', concept: 'Luz', amount: '12500.00', method: 'TRANSFER', currency: 'ARS',
  actorUserId: 'user', occurredAt: '2026-10-09T12:00:00Z', status: 'CONFIRMED' as const, cancellation: null };
const props = { organizationId: 'org', branchId: 'branch', categories: [{ id: 'cat', name: 'Servicios' }],
  paymentMethods: ['CASH', 'TRANSFER'], sessions: [{ id: 'session', deviceId: 'device', registerName: 'Caja' }],
  onCreate: vi.fn(), onCancel: vi.fn() };

describe('D08 expense history', () => {
  it('lists the branch expenses for owners and opens one without typing an ID', async () => {
    const loadHistory = vi.fn().mockResolvedValue({ dataset: 'expenses', items: [row], nextCursor: null, net: '12500.00' });
    const onLoad = vi.fn().mockResolvedValue(detail);
    const { container } = render(<ExpenseWorkspace {...props} role="OWNER" onLoad={onLoad} loadHistory={loadHistory} />);
    const history = await screen.findByRole('region', { name: 'Historial de gastos' });
    expect(loadHistory).toHaveBeenCalledWith('org', { branchId: 'branch', limit: '100' });
    const item = await within(history).findByRole('row', { name: /Luz/ });
    expect(item.textContent).toContain('9/10/2026');
    expect(item.textContent).toContain('Servicios');
    expect(item.textContent).toContain('$ 12.500,00');
    expect(item.textContent).toContain('Transferencia');
    expect(screen.getByText('Total de gastos vigentes').nextElementSibling?.textContent).toBe('$ 12.500,00');
    await userEvent.click(within(item).getByRole('button', { name: 'Ver gasto Luz' }));
    expect(onLoad).toHaveBeenCalledWith('org', id);
    const shown = await screen.findByRole('region', { name: 'Detalle de gasto' });
    expect(within(shown).getByText('$ 12.500,00')).toBeDefined();
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });

  it('adds up every page without cancelled expenses and filters what is already loaded', async () => {
    const water = { ...row, id: '22222222-2222-4222-8222-222222222222', concept: 'Agua potable', categoryId: 'food', categoryName: 'Insumos',
      amount: '0.10', method: 'CASH' };
    const loadHistory = vi.fn()
      .mockResolvedValueOnce({ dataset: 'expenses', items: [row], nextCursor: 'next', net: '12500.10' })
      .mockResolvedValueOnce({ dataset: 'expenses', items: [water, { ...row, id: '33333333-3333-4333-8333-333333333333', concept: 'Duplicado',
        status: 'CANCELLED' }], nextCursor: null, net: '12500.10' });
    render(<ExpenseWorkspace {...props} role="ADMIN" onLoad={vi.fn()} loadHistory={loadHistory} />);
    expect(await screen.findByText('3 resultados')).toBeDefined();
    expect(loadHistory).toHaveBeenLastCalledWith('org', { branchId: 'branch', limit: '100', cursor: 'next' });
    expect(screen.getByText('Total de gastos vigentes').nextElementSibling?.textContent).toBe('$ 12.500,10');
    expect(screen.getByText('2 gastos vigentes')).toBeDefined();
    expect(within(screen.getByRole('list', { name: 'Gastos por categoría' })).getAllByRole('listitem').map(item => item.textContent))
      .toEqual(['Servicios$ 12.500,00', 'Insumos$ 0,10']);
    await userEvent.selectOptions(screen.getByLabelText('Estado del gasto'), 'CANCELLED');
    expect(screen.getByRole('button', { name: 'Ver gasto Duplicado' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Ver gasto Luz' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    await userEvent.selectOptions(screen.getByLabelText('Medio del gasto'), 'CASH');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar gastos' }), 'AGUA');
    expect(screen.getByText('1 resultado')).toBeDefined();
    await userEvent.selectOptions(screen.getByLabelText('Categoría del gasto'), 'cat');
    expect(screen.getByText('No hay gastos con estos filtros.')).toBeDefined();
    expect(loadHistory).toHaveBeenCalledTimes(2);
  });

  it('includes the whole last day of a custom period', async () => {
    const loadHistory = vi.fn().mockResolvedValue({ dataset: 'expenses', items: [], nextCursor: null });
    render(<ExpenseWorkspace {...props} role="OWNER" onLoad={vi.fn()} loadHistory={loadHistory} />);
    await userEvent.selectOptions(screen.getByLabelText('Período'), 'custom');
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-10-31' } });
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar fechas' }));
    await waitFor(() => expect(loadHistory).toHaveBeenLastCalledWith('org', { branchId: 'branch', limit: '100', to: '2026-11-01' }));
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-10-31' } });
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar fechas' }));
    await waitFor(() => expect(loadHistory).toHaveBeenLastCalledWith('org', { branchId: 'branch', limit: '100', from: '2026-10-31', to: '2026-11-01' }));
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-10-01' } });
    expect(screen.getByRole('button', { name: 'Aplicar fechas' })).toHaveProperty('disabled', true);
  });

  it('offers a retry when the history cannot be loaded', async () => {
    const loadHistory = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ dataset: 'expenses', items: [row], nextCursor: null });
    render(<ExpenseWorkspace {...props} role="OWNER" onLoad={vi.fn()} loadHistory={loadHistory} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('1 resultado')).toBeDefined();
  });

  it('keeps cashiers on registering expenses, without the branch history', () => {
    const loadHistory = vi.fn();
    render(<ExpenseWorkspace {...props} role="CASHIER" onLoad={vi.fn()} loadHistory={loadHistory} />);
    expect(screen.queryByRole('region', { name: 'Historial de gastos' })).toBeNull();
    expect(loadHistory).not.toHaveBeenCalled();
  });

  it('registers an amount typed in Argentine format', async () => {
    const create = vi.fn().mockResolvedValue({ ...detail, amount: '2500.50' });
    render(<ExpenseWorkspace {...props} role="CASHIER" onCreate={create} onLoad={vi.fn()} />);
    await userEvent.selectOptions(screen.getByLabelText('Categoría de gasto'), 'cat');
    await userEvent.type(screen.getByLabelText('Concepto'), 'Luz');
    await userEvent.type(screen.getByLabelText('Importe'), '2.500,50');
    await userEvent.selectOptions(screen.getByLabelText('Turno de caja'), 'session');
    await userEvent.click(screen.getByRole('button', { name: 'Registrar gasto' }));
    expect(create).toHaveBeenCalledWith('org', expect.objectContaining({ amount: '2500.50' }), expect.any(String));
    expect(await screen.findByText('Gasto registrado.')).toBeDefined();
  });
});
