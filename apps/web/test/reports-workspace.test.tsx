import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';

import { ReportsWorkspace } from '../src/features/insights/reports-workspace';
import type { ReportDataset, ReportFilters } from '../src/features/insights/insights-api';

afterEach(cleanup);
describe('reportes por rol', () => {
  it('muestra todos los productos del período, conserva gramos y abre el detalle de un producto', async () => {
    const itemId = 'd2a52e45-1e83-408e-ad0c-fc07b1d034b9';
    const saleId = '0335a8d1-7e9c-4632-895d-1cab76a710f7';
    const branchId = 'c7e2e33a-fdda-4d71-8de6-574efd7bddea';
    const requests: string[] = [];
    const fetch = vi.fn(async (url: string) => {
      requests.push(url);
      const detail = url.includes(`/sales-by-product/${itemId}`);
      return new Response(JSON.stringify(detail ? {
        items: [{ saleId, branchId, occurredAt: '2026-10-12T10:35:00Z', quantity: '1.235', amount: '12350.00' }],
        points: [{ label: '2026-10-12T10:00', count: '1', quantity: '1.235', amount: '12350.00' }], nextCursor: null,
      } : {
        currency: 'ARS', stockMode: 'historical', paymentMethods: [{ method: 'CASH', total: '12350.00' }],
        items: [{ itemId, name: 'Pollo', unit: 'FRACTIONAL', quantity: '1.235', count: '1', amount: '12350.00', stock: '18.125' }],
        points: [{ label: '2026-10-12T10:00', count: '1', amount: '12350.00' }], nextCursor: null,
      }), { headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetch);
    try {
      render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ReportsWorkspace organizationId="o1" role="OWNER" timezone="UTC" now={new Date('2026-10-13T15:00:00Z')}
          branches={[{ id: branchId, name: 'Centro' }, { id: 'b2', name: 'Norte' }]}
          load={async (_organization, dataset) => ({ dataset, items: [], nextCursor: null })}
          loadSummary={async () => ({ role: 'OWNER', branchIds: [], sales: { net: '0.00', count: 0, averageTicket: '0.00' },
            expenses: { net: '0.00' }, purchases: { net: '0.00' }, operatingResult: { amount: '0.00', label: '' },
            paymentMethods: [], topItems: [], lowStock: [], cashSessions: [], cashSummary: [] })} />
      </QueryClientProvider>);
      await userEvent.click(screen.getByRole('button', { name: 'Por producto' }));
      await userEvent.selectOptions(screen.getByLabelText('Período del reporte'), 'date');
      fireEvent.change(screen.getByLabelText('Día del reporte'), { target: { value: '2026-10-12' } });
      await userEvent.selectOptions(screen.getByLabelText('Sucursal'), branchId);
      await waitFor(() => expect(requests.some(url => url.includes('from=2026-10-12') && url.includes('to=2026-10-13')
        && url.includes(`branchId=${branchId}`))).toBe(true));
      const chart = await screen.findByRole('region', { name: 'Productos más vendidos' });
      const bar = await within(chart).findByRole('listitem');
      expect(bar.textContent).toContain('Pollo');
      expect(bar.textContent).toContain('1,235');
      expect(bar.textContent).toContain('$ 12.350,00');
      expect(within(chart).getByText('12 de oct de 2026')).toBeDefined();
      const list = screen.getByRole('region', { name: 'Productos vendidos' });
      expect(chart.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const row = await screen.findByRole('row', { name: /Pollo/ });
      expect(within(row).getByRole('cell', { name: '1,235' })).toBeDefined();
      expect(within(row).getByRole('cell', { name: '18,125' })).toBeDefined();
      expect(within(row).getByRole('cell', { name: '$ 12.350,00' })).toBeDefined();
      await userEvent.click(within(row).getByRole('button', { name: 'Ver ventas de Pollo' }));
      const detail = await screen.findByRole('region', { name: 'Ventas de Pollo' });
      expect(within(detail).getByRole('link', { name: /Ver venta/ }).getAttribute('href')).toContain(saleId);
      expect(within(detail).getByText(/10:35/)).toBeDefined();
      expect(await screen.findByRole('region', { name: 'Cantidad vendida de Pollo' })).toBeDefined();
      await userEvent.selectOptions(screen.getByLabelText('Período del reporte'), 'week');
      await waitFor(() => expect(requests.some(url => url.includes('from=2026-10-12') && url.includes('to=2026-10-19'))).toBe(true));
      expect(screen.queryByRole('region', { name: 'Ventas de Pollo' })).toBeNull();
      await userEvent.selectOptions(screen.getByLabelText('Período del reporte'), 'month');
      await waitFor(() => expect(requests.some(url => url.includes('from=2026-10-01') && url.includes('to=2026-11-01'))).toBe(true));
      await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar producto vendido' }), 'Pollo{Enter}');
      await waitFor(() => expect(requests.some(url => url.includes('search=Pollo'))).toBe(true));
    } finally { vi.unstubAllGlobals(); }
  });

  it('despliega en la fila del comprobante qué se compró, a qué precio y cómo se pagó', async () => {
    const saleId = '0335a8d1-7e9c-4632-895d-1cab76a710f7';
    let attempts = 0;
    const fetch = vi.fn(async (url: string) => {
      expect(url).toContain(`/sales/${saleId}`);
      attempts++;
      if (attempts === 1) return new Response(JSON.stringify({ code: 'UNAVAILABLE', title: 'Sin servicio', detail: 'No disponible.', status: 503 }),
        { status: 503, headers: { 'Content-Type': 'application/problem+json' } });
      return new Response(JSON.stringify({ id: saleId, branchId: 'b1', status: 'CONFIRMED', total: '14000.00', currency: 'ARS',
        confirmedAt: '2026-10-12T10:35:00Z', canCancel: false, cancellation: null,
        items: [{ name: 'Pollo', quantity: '1.235', unitPrice: '10000.00', lineTotal: '12350.00' },
          { name: 'Carbón', quantity: '2.000', unitPrice: '1000.00', lineTotal: '2000.00' }],
        payments: [{ method: 'CASH', amount: '15000.00', change: '1000.00' }] }), { headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetch);
    try {
      render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ReportsWorkspace organizationId="o1" role="CASHIER" timezone="UTC" now={new Date('2026-10-13T15:00:00Z')}
          branches={[{ id: 'b1', name: 'Centro' }]}
          load={async (_organization, dataset) => ({ dataset, net: '14000.00', nextCursor: null, items: [{ id: saleId, branchId: 'b1',
            occurredAt: '2026-10-12T10:35:00Z', status: 'CONFIRMED', total: '14000.00', currencyCode: 'ARS', paymentMethods: ['CASH'] }] })} />
      </QueryClientProvider>);
      const toggle = await screen.findByRole('button', { name: /^Ver qué se vendió en / });
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(fetch).not.toHaveBeenCalled();
      // The whole row opens the detail, not only its code.
      await userEvent.click(screen.getByRole('cell', { name: 'Efectivo' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Reintentar detalle' }));
      const detail = await screen.findByRole('group', { name: /^Detalle de la venta / });
      const lines = within(await within(detail).findByRole('list', { name: 'Qué se vendió' })).getAllByRole('listitem').map(line => line.textContent);
      expect(lines).toEqual(['Pollo1,235 × $ 10.000,00$ 12.350,00', 'Carbón2 × $ 1.000,00$ 2.000,00']);
      expect(detail.textContent).toContain('Descuento general-$ 350,00');
      expect(detail.textContent).toContain('Total$ 14.000,00');
      expect(detail.textContent).toContain('Efectivo$ 15.000,00 · Vuelto $ 1.000,00');
      expect(within(detail).getByRole('link', { name: 'Ver comprobante' }).getAttribute('href')).toContain(`sale=${saleId}`);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      toggle.focus();
      await userEvent.keyboard('{Enter}');
      expect(screen.queryByRole('group', { name: /^Detalle de la venta / })).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it('traduce los efectos de inventario y distingue aumentos y disminuciones', async () => {
    const effects = ['INCREASE', 'DECREASE', 'TRANSFER_IN', 'TRANSFER_OUT'];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}>
      <ReportsWorkspace organizationId="o1" role="EMPLOYEE" timezone="UTC" branches={[]}
        now={new Date('2026-10-12T15:00:00Z')}
        load={async (_organization, dataset) => ({ dataset, nextCursor: null, items: dataset === 'inventory' ? [] : effects.map((effectKind, index) => ({
          id: String(index), branchId: 'b', itemName: `Producto ${index}`, occurredAt: '2026-10-12T13:00:00Z',
          effectKind, delta: index % 2 === 0 ? '2.000' : '-2.000',
        })) })} />
    </QueryClientProvider>);
    await userEvent.click(screen.getByRole('button', { name: 'Movimientos de inventario' }));
    for (const [label, direction] of [['Ingreso', 'increase'], ['Egreso', 'decrease'],
      ['Entrada por traslado', 'increase'], ['Salida por traslado', 'decrease']]) {
      const effect = await screen.findByText(label!);
      expect(effect.getAttribute('data-direction')).toBe(direction);
      expect(effect.closest('td')?.getAttribute('data-label')).toBe('Efecto');
    }
    for (const effect of effects) expect(screen.queryByText(effect)).toBeNull();
  });
  it('genera un archivo nuevo después de READY y conserva la clave si se reintenta la nueva solicitud', async () => {
    const queueExport = vi.fn().mockResolvedValueOnce({ id: 'previous', status: 'QUEUED' })
      .mockRejectedValueOnce(new Error('Lost response')).mockResolvedValue({ id: 'new', status: 'QUEUED' });
    const loadExport = vi.fn(async (_organization: string, id: string) => ({ id, status: 'READY', url: `https://example.test/${id}.pdf` }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}>
      <ReportsWorkspace organizationId="o1" role="EMPLOYEE" timezone="UTC" branches={[]}
        load={async () => ({ dataset: 'inventory', items: [], nextCursor: null })}
        queueExport={queueExport} loadExport={loadExport} />
    </QueryClientProvider>);
    await screen.findByText('Sin registros para los filtros elegidos.');
    fireEvent.click(screen.getByRole('button', { name: 'Generar PDF' }));
    await screen.findByRole('link', { name: 'Descargar PDF listo' });
    fireEvent.click(screen.getByRole('button', { name: 'Generar PDF' }));
    await screen.findByText('No pudimos iniciar la exportación PDF. Intentá nuevamente.');
    fireEvent.click(screen.getByRole('button', { name: 'Generar PDF' }));
    await waitFor(() => expect(queueExport).toHaveBeenCalledTimes(3));
    expect(queueExport.mock.calls[1]?.[3]).not.toBe(queueExport.mock.calls[0]?.[3]);
    expect(queueExport.mock.calls[2]?.[3]).toBe(queueExport.mock.calls[1]?.[3]);
    view.unmount(); client.clear();
  });
  it('continúa consultando un PDF RUNNING hasta recibir su descarga READY', async () => {
    const loadExport = vi.fn().mockResolvedValueOnce({ id: 'export-running', status: 'RUNNING' })
      .mockResolvedValue({ id: 'export-running', status: 'READY', url: 'https://example.test/file.pdf' });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}>
      <ReportsWorkspace organizationId="o1" role="EMPLOYEE" timezone="UTC" branches={[]}
        load={async () => ({ dataset: 'inventory', items: [], nextCursor: null })}
        queueExport={async () => ({ id: 'export-running', status: 'QUEUED' })} loadExport={loadExport} />
    </QueryClientProvider>);
    await screen.findByText('Sin registros para los filtros elegidos.');
    fireEvent.click(screen.getByRole('button', { name: 'Generar PDF' }));
    await screen.findByText('Exportación PDF: RUNNING');
    await waitFor(() => expect(screen.getByRole('link', { name: 'Descargar PDF listo' })).toBeDefined(), { timeout: 4500 });
    expect(loadExport).toHaveBeenCalledTimes(2);
    view.unmount(); client.clear();
  });
  it('presenta cantidades enteras sin decimales y fracciones con coma y dos decimales en inventario', async () => {
    const load = vi.fn().mockResolvedValue({ dataset: 'inventory', nextCursor: null, items: [
      { id: 'i1', branchId: 'b', name: 'Yerba', quantity: '24.000', minimum: null, lowStock: false },
      { id: 'i2', branchId: 'b', name: 'Queso cremoso', quantity: '1.235', minimum: null, lowStock: false },
      { id: 'i3', branchId: 'b', name: 'Queso fresco', quantity: '0.500', minimum: null, lowStock: false },
      { id: 'i4', branchId: 'b', name: 'Sin stock', quantity: '0.000', minimum: null, lowStock: false },
    ] });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReportsWorkspace organizationId="o1" role="EMPLOYEE" timezone="UTC" branches={[]} load={load} />
    </QueryClientProvider>);
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('cell', { name: '24' })).toBeDefined();
    expect(within(table).getByRole('cell', { name: '1,24' })).toBeDefined();
    expect(within(table).getByRole('cell', { name: '0,50' })).toBeDefined();
    expect(within(table).getByRole('cell', { name: '0' })).toBeDefined();
    expect(within(table).queryByText('1.235')).toBeNull();
  });
  it('muestra categorías de gastos juntas en un gráfico con colores y valores accesibles', async () => {
    const load = vi.fn().mockResolvedValue({ dataset: 'expenses', items: [
      { id: 'e1', branchId: 'b', occurredAt: '2026-10-12T13:00:00Z', categoryId: 'light', categoryName: 'Luz', amount: '1500.00', currencyCode: 'ARS', status: 'CONFIRMED' },
      { id: 'e2', branchId: 'b', occurredAt: '2026-10-12T14:00:00Z', categoryId: 'rent', categoryName: 'Alquiler', amount: '3000.00', currencyCode: 'ARS', status: 'CONFIRMED' },
    ], nextCursor: null });
    const { container } = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReportsWorkspace organizationId="o1" role="OWNER" timezone="UTC" branches={[]} load={load} now={new Date('2026-10-12T15:00:00Z')} />
    </QueryClientProvider>);
    await userEvent.click(screen.getByRole('button', { name: 'Gastos' }));
    await userEvent.selectOptions(screen.getByLabelText('Período del reporte'), 'day');
    const chart = await screen.findByRole('region', { name: 'Gastos por categoría · ARS' });
    expect(chart.querySelectorAll('polyline')).toHaveLength(2);
    const lines = [...chart.querySelectorAll('polyline')];
    expect(lines[0]?.getAttribute('stroke')).not.toBe(lines[1]?.getAttribute('stroke'));
    const legend = within(chart).getByRole('list', { name: 'Categorías del gráfico' });
    expect(within(legend).getByText('Luz')).toBeDefined();
    expect(within(legend).getByText('Alquiler')).toBeDefined();
    await userEvent.click(within(chart).getByText('Ver valores por hora'));
    expect(within(chart).getByRole('columnheader', { name: 'Luz' })).toBeDefined();
    expect(within(chart).getByText('$ 1.500,00')).toBeDefined();
    expect(within(chart).getByText('$ 3.000,00')).toBeDefined();
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });
  it('ofrece solo datasets autorizados y permite filtrar', async () => {
    const load = vi.fn().mockResolvedValue({ dataset: 'inventory', items: [], nextCursor: null });
    const { container } = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReportsWorkspace organizationId="o1" role="EMPLOYEE" timezone="America/Argentina/Buenos_Aires" branches={[]} load={load} />
    </QueryClientProvider>);
    expect(await screen.findByText('Sin registros para los filtros elegidos.')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Ventas' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Movimientos de inventario' }));
    expect(load).toHaveBeenCalledWith('o1', 'inventory-movements', expect.any(Object));
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });

  it('anuncia el estado de una exportación PDF y ofrece su descarga al estar lista', async () => {
    const queueExport = vi.fn().mockResolvedValue({ id: 'export-1', status: 'QUEUED' });
    const loadExport = vi.fn().mockResolvedValue({ id: 'export-1', status: 'READY', url: 'https://example.test/file.pdf' });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReportsWorkspace organizationId="o1" role="OWNER" timezone="America/Argentina/Buenos_Aires" branches={[]}
        load={vi.fn().mockResolvedValue({ dataset: 'sales', items: [], nextCursor: null })}
        queueExport={queueExport} loadExport={loadExport} />
    </QueryClientProvider>);
    await screen.findByText('Sin registros para los filtros elegidos.');
    await userEvent.click(screen.getByRole('button', { name: 'Generar PDF' }));
    expect(await screen.findByRole('link', { name: 'Descargar PDF listo' })).toHaveProperty('href', 'https://example.test/file.pdf');
    expect(queueExport).toHaveBeenCalledWith('o1', 'sales', expect.objectContaining({ from: expect.any(String), to: expect.any(String) }), expect.any(String));
    expect(loadExport).toHaveBeenCalledWith('o1', 'export-1');
  });

  it('aplica presets locales y fechas personalizadas inclusivas a lectura y exportación', async () => {
    const load = vi.fn().mockResolvedValue({ dataset: 'sales', items: [], nextCursor: null });
    const downloadCsv = vi.fn().mockResolvedValue(undefined);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReportsWorkspace organizationId="o1" role="OWNER" timezone="America/Argentina/Buenos_Aires"
        branches={[]} load={load} downloadCsv={downloadCsv} now={new Date('2026-10-12T01:00:00Z')} />
    </QueryClientProvider>);
    await screen.findByText('Sin registros para los filtros elegidos.');
    expect(load).toHaveBeenCalledWith('o1', 'sales', { from: '2026-10-01', to: '2026-11-01' });
    await userEvent.selectOptions(screen.getByLabelText('Período del reporte'), 'day');
    expect(load).toHaveBeenCalledWith('o1', 'sales', { from: '2026-10-11', to: '2026-10-12' });
    await userEvent.selectOptions(screen.getByLabelText('Período del reporte'), 'week');
    expect(load).toHaveBeenCalledWith('o1', 'sales', { from: '2026-10-05', to: '2026-10-12' });
    await userEvent.selectOptions(screen.getByLabelText('Período del reporte'), 'custom');
    await userEvent.clear(screen.getByLabelText('Desde'));
    await userEvent.type(screen.getByLabelText('Desde'), '2026-09-01');
    await userEvent.clear(screen.getByLabelText('Hasta'));
    await userEvent.type(screen.getByLabelText('Hasta'), '2026-09-01');
    await userEvent.click(screen.getByRole('button', { name: 'Aplicar filtros' }));
    await userEvent.click(screen.getByRole('button', { name: 'Exportar CSV' }));
    expect(downloadCsv).toHaveBeenCalledWith('o1', 'sales', { from: '2026-09-01', to: '2026-09-02' });
  });

  it('grafica todas las páginas, excluye anuladas y expone valores por hora accesibles', async () => {
    const load = vi.fn(async (_org: string, _dataset: ReportDataset, filters: ReportFilters) => ({ dataset: 'sales' as const,
      items: filters.cursor ? [{ id: 's2', branchId: 'b', occurredAt: '2026-10-12T13:00:00Z', total: '0.20', currencyCode: 'ARS', status: 'CONFIRMED' }]
        : [{ id: 's1', branchId: 'b', occurredAt: '2026-10-12T13:00:00Z', total: '0.10', currencyCode: 'ARS', status: 'CONFIRMED' },
          { id: 's3', branchId: 'b', occurredAt: '2026-10-12T13:00:00Z', total: '999.00', currencyCode: 'ARS', status: 'CANCELLED' }],
      nextCursor: filters.cursor ? null : 'next' }));
    const { container } = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReportsWorkspace organizationId="o1" role="OWNER" timezone="America/Argentina/Buenos_Aires"
        branches={[{ id: 'b', name: 'Centro' }]} load={load} now={new Date('2026-10-12T15:00:00Z')} />
    </QueryClientProvider>);
    await userEvent.selectOptions(screen.getByLabelText('Período del reporte'), 'day');
    const chart = await screen.findByRole('region', { name: 'Importe neto · ARS' });
    expect(within(chart).getByText('$ 0,30')).toBeDefined();
    expect(within(chart).queryByText('$ 999,00')).toBeNull();
    expect(container.querySelectorAll('svg polyline')).toHaveLength(1);
    const figure = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
    expect([figure('Total vendido'), figure('Operaciones vigentes'), figure('Ticket promedio')]).toEqual(['$ 0,30', '2', '$ 0,15']);
    expect(within(chart).getAllByRole('row', { hidden: true })).toHaveLength(14);
    expect((await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Cantidad' }));
    expect(within(screen.getByRole('region', { name: 'Operaciones no anuladas' })).getByText('Máximo: 2')).toBeDefined();
    expect(screen.queryByRole('region', { name: 'Importe neto · ARS' })).toBeNull();
  });

  it('no dibuja un gráfico vacío cuando el período no tiene operaciones', async () => {
    const { container } = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReportsWorkspace organizationId="o1" role="OWNER" timezone="America/Argentina/Buenos_Aires"
        branches={[{ id: 'b', name: 'Centro' }]} load={async () => ({ dataset: 'sales' as const, items: [], nextCursor: null })}
        now={new Date('2026-10-12T15:00:00Z')} />
    </QueryClientProvider>);
    await screen.findByText('Sin operaciones para este período.');
    expect(container.querySelector('svg polyline')).toBeNull();
    expect(screen.queryByText(/Máximo/)).toBeNull();
    expect(screen.queryByText(/America\/Argentina/)).toBeNull();
  });

  it('conserva el listado cuando falla una página de gráficos y permite reintentar', async () => {
    let fail = true;
    const load = vi.fn(async (_org: string, _dataset: ReportDataset, filters: ReportFilters) => {
      if (filters.cursor && fail) throw new Error('No pudimos cargar el período completo.');
      return { dataset: 'sales' as const, items: [{ id: filters.cursor ? 's2' : 's1', branchId: 'b',
        occurredAt: '2026-10-12T13:00:00Z', total: '1.00', currencyCode: 'ARS', status: 'CONFIRMED' }],
        nextCursor: filters.cursor ? null : 'next' };
    });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReportsWorkspace organizationId="o1" role="CASHIER" timezone="UTC" branches={[{ id: 'b', name: 'Centro' }]}
        load={load} now={new Date('2026-10-12T15:00:00Z')} />
    </QueryClientProvider>);
    await screen.findByText('No pudimos cargar el período completo.');
    expect(screen.getByRole('table')).toBeDefined();
    expect(screen.queryByRole('region', { name: 'Importe neto · ARS' })).toBeNull();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar gráficos' }));
    expect(await screen.findByRole('region', { name: 'Importe neto · ARS' })).toBeDefined();
  });

  const sales = { dataset: 'sales' as const, net: '300.00', nextCursor: null, items: [
    { id: '11111111-1111-4111-8111-111111111111', branchId: 'b', occurredAt: '2026-10-12T13:00:00Z', total: '300.00', currencyCode: 'ARS', status: 'CONFIRMED', paymentMethods: ['CASH', 'TRANSFER'] }] };
  const summary = { role: 'OWNER' as const, branchIds: ['b'], sales: { net: '300.00', count: 3, averageTicket: '100.00' },
    expenses: { net: '0.00' }, purchases: { net: '0.00' }, operatingResult: { amount: '300.00', label: '' },
    paymentMethods: [{ method: 'CASH', total: '100.00' }, { method: 'TRANSFER', total: '200.00' }], topItems: [], lowStock: [], cashSessions: [], cashSummary: [] };
  it('reparte lo cobrado por medio de pago y usa el resumen cuando el período no se puede graficar', async () => {
    const loadSummary = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(summary);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReportsWorkspace organizationId="o1" role="OWNER" timezone="America/Argentina/Buenos_Aires" branches={[]}
        load={async () => sales} loadSummary={loadSummary} now={new Date('2026-10-12T15:00:00Z')} />
    </QueryClientProvider>);
    const table = await screen.findByRole('table', { name: 'Registros del reporte con los filtros aplicados' });
    expect(within(table).getByRole('cell', { name: 'Efectivo + Transferencia' })).toBeDefined();
    expect(within(table).getByRole('cell', { name: 'Vigente' })).toBeDefined();
    await userEvent.click(await screen.findByRole('button', { name: 'Reintentar medios de pago' }));
    const legend = await screen.findByRole('list', { name: 'Importe por medio de pago' });
    expect(within(legend).getAllByRole('listitem').map(entry => entry.textContent)).toEqual(['Transferencia$ 200,00', 'Efectivo$ 100,00']);
    expect(loadSummary).toHaveBeenLastCalledWith('o1', { from: '2026-10-01T03:00:00.000Z', to: '2026-11-01T03:00:00.000Z' });
    await userEvent.selectOptions(screen.getByLabelText('Período del reporte'), 'all');
    await waitFor(() => expect(screen.getByText('Operaciones vigentes').nextElementSibling?.textContent).toBe('3'));
    expect(screen.getByText('Ticket promedio').nextElementSibling?.textContent).toBe('$ 100,00');
    expect(screen.getByText(/Los gráficos admiten hasta 31 días/)).toBeDefined();
    expect(loadSummary).toHaveBeenLastCalledWith('o1', {});
  });
  it('no pide el resumen de administración para un cajero con gráficos disponibles', async () => {
    const loadSummary = vi.fn();
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ReportsWorkspace organizationId="o1" role="CASHIER" timezone="UTC" branches={[]} load={async () => sales} loadSummary={loadSummary}
        now={new Date('2026-10-12T15:00:00Z')} />
    </QueryClientProvider>);
    await screen.findByRole('region', { name: 'Importe neto · ARS' });
    expect(loadSummary).not.toHaveBeenCalled();
    expect(screen.queryByText('Medios de pago')).toBeNull();
  });
});
