import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axe from 'axe-core';

import { DashboardWorkspace } from '../src/features/insights/dashboard-workspace';

afterEach(cleanup);

const now = new Date('2026-10-14T15:00:00Z');
const timezone = 'America/Argentina/Buenos_Aires';
const summary = { role: 'OWNER', branchIds: ['b1'], sales: { net: '1250.00', count: 22, averageTicket: '56.82' },
  expenses: { net: '200.00' }, purchases: { net: '300.00' }, operatingResult: { amount: '1050.00', label: 'Resultado operativo' },
  paymentMethods: [{ method: 'CASH', total: '1250.00' }],
  topItems: [{ itemId: 'i1', name: 'Manzanas', quantity: '20.000', total: '1250.00' }],
  lowStock: [{ branchId: 'b1', itemId: 'i1', name: 'Manzanas', quantity: '2.000', minimum: '3.000' },
    { branchId: 'b1', itemId: 'i2', name: 'Peras', quantity: '0.000', minimum: '3.000' },
    { branchId: 'b1', itemId: 'i3', name: 'Uvas', quantity: '-1.000', minimum: '3.000' }],
  cashSessions: [], cashSummary: [{ branchId: 'b1', status: 'OPEN', count: 1, expectedCash: '800.00' }] };
const previous = { ...summary, sales: { net: '1000.00', count: 20, averageTicket: '50.00' }, expenses: { net: '250.00' },
  operatingResult: { amount: '750.00', label: 'Resultado operativo' } };
const week = { from: '2026-10-12T03:00:00.000Z', to: '2026-10-19T03:00:00.000Z' };
const weekBefore = { from: '2026-10-05T03:00:00.000Z', to: '2026-10-07T15:00:00.000Z' };
const points = { currency: 'ARS', points: [{ date: '2026-10-12', amount: '1250.00', count: 22 }] };

function setup(props: Partial<React.ComponentProps<typeof DashboardWorkspace>> = {}) {
  const load = vi.fn().mockImplementation((_: string, filters: { to?: string }) =>
    Promise.resolve(filters.to === weekBefore.to ? previous : summary));
  const loadTrends = vi.fn().mockResolvedValue(points);
  const view = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <DashboardWorkspace organizationId="o1" role="OWNER" timezone={timezone} currency="ARS"
      branches={[{ id: 'b1', name: 'Centro' }]} now={now} load={load} loadTrends={loadTrends} {...props} />
  </QueryClientProvider>);
  return { ...view, load, loadTrends };
}

describe('Inicio por rol', () => {
  it('muestra ventas, comparación, más vendidos y productos para reponer', async () => {
    const { container, load, loadTrends } = setup();
    const sales = await screen.findByRole('region', { name: 'Ventas' });
    expect(load).toHaveBeenCalledWith('o1', week);
    await waitFor(() => expect(load).toHaveBeenCalledWith('o1', weekBefore));
    expect(loadTrends).toHaveBeenCalledWith('o1', { from: '2026-10-12', to: '2026-10-18', groupBy: 'DAY' });
    expect(await within(sales).findByText(/Subió 25 %/)).toBeDefined();
    expect(within(sales).getByText(/^frente a la semana pasada a esta altura$/)).toBeDefined();
    const tiles = screen.getByRole('region', { name: 'Resumen del período' });
    expect(tiles.textContent).toMatch(/Cantidad de ventas22.*Subió 10 %/);
    expect(tiles.textContent).toMatch(/Gastos\$ 200,00.*Bajó 20 %/);
    expect(tiles.textContent).toMatch(/Ventas menos gastos\$ 1\.050,00.*Subió 40 %/);
    expect(within(screen.getByRole('region', { name: 'Más vendidos' })).getByText('Manzanas')).toBeDefined();
    const low = screen.getByRole('region', { name: 'Para reponer' });
    expect(low.textContent).toMatch(/ManzanasQueda[n]? 2/);
    expect(low.textContent).toMatch(/PerasSin stock/);
    expect(low.textContent).toMatch(/UvasRevisar stock/);
    expect(screen.queryByText(/margen|rentabilidad/i)).toBeNull();
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });

  it('conserva medios de pago, compras y cajas en el detalle plegado [RF-142]', async () => {
    const { container } = setup();
    await screen.findByRole('region', { name: 'Ventas' });
    const details = [...container.querySelectorAll('details')].find(node => node.querySelector('summary')?.textContent === 'Ver más detalles');
    expect(details?.open).toBe(false);
    expect(details?.textContent).toMatch(/Efectivo/);
    expect(details?.textContent).toMatch(/Compras\$ 300,00/);
    expect(details?.textContent).toMatch(/Abierta.*800,00/);
  });

  it('cambia el período y solo aplica fechas personalizadas completas', async () => {
    const user = userEvent.setup();
    const { load, loadTrends } = setup();
    await user.selectOptions(screen.getByLabelText('Período'), 'day');
    await waitFor(() => expect(load).toHaveBeenCalledWith('o1', { from: '2026-10-14T03:00:00.000Z', to: '2026-10-15T03:00:00.000Z' }));
    await waitFor(() => expect(loadTrends).toHaveBeenLastCalledWith('o1', { from: '2026-10-14', to: '2026-10-14', groupBy: 'HOUR' }));
    await user.selectOptions(screen.getByLabelText('Período'), 'month');
    await waitFor(() => expect(load).toHaveBeenCalledWith('o1', { from: '2026-10-01T03:00:00.000Z', to: '2026-11-01T03:00:00.000Z' }));
    await user.selectOptions(screen.getByLabelText('Período'), 'custom');
    await waitFor(() => expect(load).toHaveBeenCalledTimes(6));
    await user.clear(screen.getByLabelText('Desde')); await user.type(screen.getByLabelText('Desde'), '2026-02-15');
    await user.clear(screen.getByLabelText('Hasta')); await user.type(screen.getByLabelText('Hasta'), '2026-02-15');
    expect(load).toHaveBeenCalledTimes(6);
    await user.click(screen.getByRole('button', { name: 'Aplicar período' }));
    await waitFor(() => expect(load).toHaveBeenCalledWith('o1', { from: '2026-02-15T03:00:00.000Z', to: '2026-02-16T03:00:00.000Z' }));
    await user.clear(screen.getByLabelText('Hasta'));
    await user.click(screen.getByRole('button', { name: 'Aplicar período' }));
    expect(screen.getByRole('alert').textContent).toMatch(/fecha/i);
  });

  it('en períodos de más de 31 días muestra los números sin pedir el gráfico ni comparar', async () => {
    const { load, loadTrends } = setup();
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await userEvent.selectOptions(screen.getByLabelText('Período'), 'all');
    await waitFor(() => expect(load).toHaveBeenLastCalledWith('o1', {}));
    expect(await screen.findByText(/El gráfico muestra hasta 31 días/)).toBeDefined();
    expect(loadTrends).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(/Subió|Bajó/)).toBeNull();
  });

  it('si fallan el gráfico o la comparación, los números siguen visibles', async () => {
    const load = vi.fn().mockImplementation((_: string, filters: { to?: string }) =>
      filters.to === weekBefore.to ? Promise.reject(new Error('x')) : Promise.resolve(summary));
    setup({ load, loadTrends: vi.fn().mockRejectedValue(new Error('x')) });
    expect(await screen.findByText(/No pudimos cargar el gráfico/)).toBeDefined();
    expect(screen.getByRole('region', { name: 'Resumen del período' }).textContent).toMatch(/1\.050,00/);
    expect(screen.queryByText(/Subió|Bajó/)).toBeNull();
  });

  it('con varias sucursales filtra los números y el gráfico', async () => {
    const { load, loadTrends } = setup({ branches: [{ id: 'b1', name: 'Centro' }, { id: 'b2', name: 'Norte' }] });
    await screen.findByRole('region', { name: 'Ventas' });
    await userEvent.selectOptions(screen.getByLabelText('Sucursal'), 'b1');
    await waitFor(() => expect(load).toHaveBeenCalledWith('o1', { branchId: 'b1', ...week }));
    await waitFor(() => expect(loadTrends).toHaveBeenLastCalledWith('o1', expect.objectContaining({ branchId: 'b1' })));
  });

  it('limita al cajero a sus ventas y sus turnos [RF-144]', async () => {
    setup({ role: 'CASHIER', load: vi.fn().mockResolvedValue({ role: 'CASHIER', branchIds: [], sales: summary.sales, cashSessions: [] }) });
    expect(await screen.findByRole('region', { name: 'Ventas' })).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Mis turnos de caja' })).toBeDefined();
    for (const text of ['Gastos', 'Más vendidos', 'Para reponer', 'Ver más detalles']) expect(screen.queryByText(text)).toBeNull();
  });

  it('limita al empleado a catálogo e inventario, sin pedir ventas [RF-145]', async () => {
    const { container, loadTrends } = setup({ role: 'EMPLOYEE', load: vi.fn().mockResolvedValue({ role: 'EMPLOYEE', branchIds: [], catalog: [], inventory: [] }) });
    expect(await screen.findByRole('heading', { name: 'Catálogo e inventario' })).toBeDefined();
    expect(screen.queryByLabelText('Período')).toBeNull();
    expect(loadTrends).not.toHaveBeenCalled();
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });
});
