'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { saleCodeFromId, sumMoney } from '@uconext/shared';

import { ErrorSummary } from '../../components/error-summary';
import { NavIcon } from '../../components/nav-icons';
import { DonutChart } from '../../components/section/donut-chart';
import { Choices, FilterSelect, Metrics, PageHeader, Pill, sectionStyles as ui, type Tone } from '../../components/section/section';
import { ApiProblemError } from '../../lib/api/client';
import { formatMoney, paymentMethodLabel } from '../../lib/format';
import { formatStockQuantity } from '../../lib/format-stock-quantity';
import { averageMoney } from '../../lib/money-average';
import { dashboardPeriodRange, dashboardRangeLabel, type DashboardPreset } from './dashboard-presentation';
import { downloadReportCsv, loadDashboard, loadReport, loadReportExport, queueReportExport, startOfDayInTimezone,
  type DashboardData, type DashboardFilters, type ReportDataset, type ReportExport, type ReportFilters, type ReportPage } from './insights-api';
import { buildReportTrends, loadReportChartRows, reportChartRange, reportRangeFilters } from './report-trends';
import reportStyles from './reports-workspace.module.css';
import { TrendChart } from './trend-chart';

type Role = 'OWNER' | 'ADMIN' | 'CASHIER' | 'EMPLOYEE';
type Period = DashboardPreset | 'custom' | 'all';
type Row = ReportPage['items'][number];
const labels: Record<ReportDataset, string> = { sales: 'Ventas', expenses: 'Gastos', purchases: 'Compras', cash: 'Caja',
  inventory: 'Inventario actual', 'inventory-movements': 'Movimientos de inventario' };
const periods: readonly { value: Period; label: string }[] = [{ value: 'day', label: 'Hoy' }, { value: 'week', label: 'Esta semana' },
  { value: 'month', label: 'Este mes' }, { value: 'custom', label: 'Personalizado' }, { value: 'all', label: 'Todo el historial' }];
/** Headline figures of the datasets that add up to an amount. */
const figures: Partial<Record<ReportDataset, readonly [total: string, count: string, average: string]>> = {
  sales: ['Total vendido', 'Operaciones vigentes', 'Ticket promedio'],
  expenses: ['Total gastado', 'Gastos vigentes', 'Gasto promedio'],
  purchases: ['Total comprado', 'Compras vigentes', 'Compra promedio'],
};
type Column = { field: string; label: string; number?: boolean };
const when: Column = { field: 'occurredAt', label: 'Fecha y hora' };
const state: Column = { field: 'status', label: 'Estado' };
const columns: Record<ReportDataset, readonly Column[]> = {
  sales: [when, { field: 'reference', label: 'Referencia' }, { field: 'paymentMethods', label: 'Medio de pago' }, state, { field: 'total', label: 'Importe', number: true }],
  expenses: [when, { field: 'concept', label: 'Concepto' }, { field: 'categoryName', label: 'Categoría' }, { field: 'method', label: 'Medio de pago' }, state,
    { field: 'amount', label: 'Importe', number: true }],
  purchases: [when, state, { field: 'total', label: 'Importe', number: true }],
  cash: [{ field: 'openedAt', label: 'Apertura' }, state, { field: 'expectedCash', label: 'Efectivo esperado', number: true },
    { field: 'difference', label: 'Diferencia', number: true }],
  inventory: [{ field: 'name', label: 'Ítem' }, { field: 'quantity', label: 'Cantidad', number: true }, { field: 'minimum', label: 'Mínimo', number: true },
    { field: 'lowStock', label: 'Stock bajo' }],
  'inventory-movements': [when, { field: 'itemName', label: 'Ítem' }, { field: 'effectKind', label: 'Efecto' }, { field: 'delta', label: 'Cambio', number: true }],
};
const statuses: Partial<Record<ReportDataset, readonly string[]>> = {
  sales: ['CONFIRMED', 'CANCELLED'], cash: ['OPEN', 'CLOSING', 'CONFLICTED', 'CLOSED',
    'CLOSED_CONFLICT_RESOLVED', 'CLOSED_WITH_UNRECOVERED_DEVICE'],
  purchases: ['PENDING_PAYMENT', 'PAID', 'CANCELLED'], expenses: ['CONFIRMED', 'CANCELLED'],
};
const statusLabels: Record<string, string> = { CONFIRMED: 'Vigente', CANCELLED: 'Anulada',
  PENDING_PAYMENT: 'Pendiente de pago', PAID: 'Pagada', OPEN: 'Abierta', CLOSING: 'En cierre',
  CONFLICTED: 'En conflicto', CLOSED: 'Cerrada', CLOSED_CONFLICT_RESOLVED: 'Cerrada tras conciliación',
  CLOSED_WITH_UNRECOVERED_DEVICE: 'Cerrada con dispositivo irrecuperable' };
function allowedDatasets(role: Role): ReportDataset[] {
  if (role === 'CASHIER') return ['sales', 'cash'];
  if (role === 'EMPLOYEE') return ['inventory', 'inventory-movements'];
  return ['sales', 'expenses', 'purchases', 'cash', 'inventory', 'inventory-movements'];
}
function display(value: unknown): string {
  if (value === true) return 'Sí';
  if (value === false) return 'No';
  if (value == null) return '—';
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '—';
}
function inventoryEffect(value: unknown): { label: string; direction?: 'increase' | 'decrease' } {
  switch (value) {
    case 'INCREASE': return { label: 'Ingreso', direction: 'increase' };
    case 'DECREASE': return { label: 'Egreso', direction: 'decrease' };
    case 'TRANSFER_IN': return { label: 'Entrada por traslado', direction: 'increase' };
    case 'TRANSFER_OUT': return { label: 'Salida por traslado', direction: 'decrease' };
    default: return { label: '—' };
  }
}
function statusTone(status: unknown): Tone {
  if (status === 'CANCELLED' || status === 'CONFLICTED') return 'danger';
  if (status === 'PENDING_PAYMENT' || status === 'CLOSING') return 'warning';
  return status === 'CONFIRMED' || status === 'PAID' || status === 'OPEN' ? 'success' : 'neutral';
}
function paymentMethods(item: Row): string {
  if (!Array.isArray(item.paymentMethods)) return '—';
  const methods = item.paymentMethods.filter(method => typeof method === 'string');
  if (methods.length) return methods.map(paymentMethodLabel).join(' + ');
  return item.total === '0.00' ? 'Sin cobro' : 'A cuenta';
}
function renderField(field: string, item: Row, timezone: string): ReactNode {
  const value = item[field];
  switch (field) {
    case 'reference': try { return saleCodeFromId(item.id); } catch { return item.id; }
    case 'paymentMethods': return paymentMethods(item);
    case 'method': return typeof value === 'string' ? paymentMethodLabel(value) : '—';
    case 'status': return <Pill tone={statusTone(value)}>{typeof value === 'string' ? statusLabels[value] ?? value : '—'}</Pill>;
    case 'effectKind': return <span className={reportStyles.effect} data-direction={inventoryEffect(value).direction}>{inventoryEffect(value).label}</span>;
    case 'quantity': case 'minimum': case 'delta': return typeof value === 'string' ? formatStockQuantity(value) : '—';
    case 'total': case 'amount': case 'expectedCash': case 'difference':
      return typeof value === 'string' ? formatMoney(value, String(item.currencyCode ?? 'ARS')) : '—';
    case 'occurredAt': case 'openedAt': {
      const date = new Date(typeof value === 'string' ? value : '');
      return Number.isNaN(date.getTime()) ? display(value) : date.toLocaleString('es-AR', { timeZone: timezone,
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    }
    default: return display(value);
  }
}

export function ReportsWorkspace({ organizationId, role, branches, timezone, load = loadReport,
  queueExport = queueReportExport, loadExport = loadReportExport, downloadCsv = downloadReportCsv,
  loadSummary = loadDashboard, now }: {
  organizationId: string; role: Role; branches: readonly { id: string; name: string }[]; timezone: string;
  load?: (organizationId: string, dataset: ReportDataset, filters: ReportFilters) => Promise<ReportPage>;
  queueExport?: (organizationId: string, dataset: ReportDataset, filters: Omit<ReportFilters, 'cursor'>, key: string) => Promise<ReportExport>;
  loadExport?: (organizationId: string, id: string) => Promise<ReportExport>;
  downloadCsv?: (organizationId: string, dataset: ReportDataset, filters: Omit<ReportFilters, 'cursor'>) => Promise<void>;
  loadSummary?: (organizationId: string, filters: DashboardFilters) => Promise<DashboardData>;
  now?: Date;
}) {
  const datasets = allowedDatasets(role);
  const [dataset, setDataset] = useState<ReportDataset>(datasets[0]!);
  const [clock, setClock] = useState(() => now ?? new Date());
  useEffect(() => {
    if (now) return;
    const update = () => setClock(new Date());
    const interval = window.setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', update); };
  }, [now]);
  const initialRange = dashboardPeriodRange('month', timezone, clock);
  const [period, setPeriod] = useState<Period>('month');
  const [measure, setMeasure] = useState<'amount' | 'count'>('amount');
  const [draft, setDraft] = useState({ branchId: '', from: initialRange.from, to: initialRange.through, status: '', lowStock: '' });
  const [filters, setFilters] = useState<ReportFilters>(() => datasets[0] === 'inventory' ? {} : reportRangeFilters(initialRange));
  const [exportId, setExportId] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'csv' | 'pdf' | null>(null);
  const exportKey = useRef<string | null>(null);
  const invalidPeriod = dataset !== 'inventory' && period !== 'all' && (!draft.from || !draft.to || draft.from > draft.to);
  const query = useInfiniteQuery({ queryKey: ['report', organizationId, dataset, filters], initialPageParam: '',
    queryFn: ({ pageParam }) => load(organizationId, dataset, { ...filters, ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (page) => page.nextCursor ?? undefined });
  const exportStatus = useQuery({ queryKey: ['report-export', organizationId, exportId],
    queryFn: () => loadExport(organizationId, exportId!), enabled: !!exportId,
    refetchInterval: (query) => query.state.data?.status === 'QUEUED' || query.state.data?.status === 'RUNNING' ? 3000 : false });
  useEffect(() => {
    if (['READY', 'FAILED', 'EXPIRED'].includes(exportStatus.data?.status ?? '')) exportKey.current = null;
  }, [exportStatus.data?.status, exportId]);
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const range = reportChartRange(filters);
  const chart = useQuery({ queryKey: ['report-chart', organizationId, dataset, filters],
    enabled: dataset !== 'inventory' && !!range,
    queryFn: async ({ signal }) => {
      const rows = await loadReportChartRows(load, organizationId, dataset, { ...filters, limit: '100' }, signal);
      if (range) buildReportTrends(rows, dataset, range, timezone, clock);
      return rows;
    }, retry: false });
  const trends = chart.data && !chart.error && range ? buildReportTrends(chart.data, dataset, range, timezone, clock) : null;
  const manager = role === 'OWNER' || role === 'ADMIN';
  // The summary knows how sales were paid, and their figures when the period is too long to chart.
  const summary = useQuery({ queryKey: ['report-summary', organizationId, filters.branchId, filters.from, filters.to],
    enabled: dataset === 'sales' && (manager || !range), retry: false,
    queryFn: () => loadSummary(organizationId, { ...(filters.branchId ? { branchId: filters.branchId } : {}),
      ...(filters.from ? { from: startOfDayInTimezone(filters.from, timezone) } : {}),
      ...(filters.to ? { to: startOfDayInTimezone(filters.to, timezone) } : {}) }) });
  const monetary = figures[dataset];
  const net = query.data?.pages[0]?.net;
  const currency = String(items[0]?.currencyCode ?? 'ARS');
  const totals = !monetary ? [] : trends ? trends.amounts.map(series => ({ currency: series.currency, amount: sumMoney(series.values) }))
    : net !== undefined ? [{ currency, amount: net }] : [];
  const salesSummary = dataset === 'sales' && summary.data && summary.data.role !== 'EMPLOYEE' ? summary.data : null;
  const count = trends ? trends.counts.reduce((sum, value) => sum + Number(value), 0)
    : range || !salesSummary ? null : filters.status === 'CANCELLED' ? 0 : salesSummary.sales.count;
  const single = totals.length === 1 ? totals[0] : undefined;
  const average = single && count ? averageMoney(single.amount, count) : null;
  const methods = salesSummary && 'paymentMethods' in salesSummary && filters.status !== 'CANCELLED'
    ? salesSummary.paymentMethods.map(method => ({ id: method.method, label: paymentMethodLabel(method.method), amount: method.total })) : [];
  const categorySlices = dataset === 'expenses' && trends && single ? trends.categories.filter(category => category.currency === single.currency)
    .map(category => ({ id: category.id, label: category.name, amount: sumMoney(category.values) })) : [];
  const slices = (dataset === 'sales' ? methods : categorySlices).filter(slice => /[1-9]/.test(slice.amount) && !slice.amount.startsWith('-'));
  const visibleColumns: readonly Column[] = branches.length > 1 ? [...columns[dataset].slice(0, 1), { field: 'branchId', label: 'Sucursal' }, ...columns[dataset].slice(1)] : columns[dataset];
  const appliedLabel = dataset === 'inventory' ? 'Estado actual' : range ? dashboardRangeLabel(range) : filters.from && filters.to
    ? dashboardRangeLabel({ from: filters.from, through: new Date(Date.parse(filters.to) - 86_400_000).toISOString().slice(0, 10) }) : 'Todo el historial';
  function applyDraft(next: typeof draft, choice = period) {
    setFilters({ ...(next.branchId ? { branchId: next.branchId } : {}), ...(next.status ? { status: next.status } : {}),
      ...(dataset === 'inventory' ? (next.lowStock ? { lowStock: next.lowStock } : {})
        : choice === 'all' ? {} : reportRangeFilters({ from: next.from, through: next.to })) });
    setExportId(null); exportKey.current = null; setExportError(null);
  }
  function choosePeriod(choice: typeof period) {
    setPeriod(choice);
    if (choice === 'custom') return;
    const nextRange = choice === 'all' ? initialRange : dashboardPeriodRange(choice, timezone, clock);
    const next = { ...draft, from: nextRange.from, to: nextRange.through };
    setDraft(next); applyDraft(next, choice);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (invalidPeriod) return;
    applyDraft(draft);
  }
  function switchDataset(value: ReportDataset) {
    setDataset(value);
    const next = { ...draft, from: invalidPeriod ? initialRange.from : draft.from,
      to: invalidPeriod ? initialRange.through : draft.to, status: '', lowStock: '' };
    setDraft(next);
    setFilters({ ...(draft.branchId ? { branchId: draft.branchId } : {}),
      ...(value === 'inventory' || period === 'all' ? {} : reportRangeFilters({ from: next.from, through: next.to })) });
    setExportId(null); exportKey.current = null; setExportError(null);
  }
  async function csv() {
    setBusy('csv'); setExportError(null);
    try { await downloadCsv(organizationId, dataset, filters); }
    catch (error) { setExportError(error instanceof Error ? error.message : 'No pudimos descargar el CSV.'); }
    finally { setBusy(null); }
  }
  async function pdf() {
    setBusy('pdf'); setExportError(null);
    try {
      exportKey.current ??= crypto.randomUUID();
      const result = await queueExport(organizationId, dataset, filters, exportKey.current);
      setExportId(result.id);
    } catch (error) { setExportError(error instanceof ApiProblemError ? error.message : 'No pudimos iniciar la exportación PDF. Intentá nuevamente.'); }
    finally { setBusy(null); }
  }
  const apply = (patch: Partial<typeof draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (!invalidPeriod) applyDraft(next);
  };
  const showAmounts = !!monetary && measure === 'amount';
  return <div className={ui.page}>
    <PageHeader title="Reportes" subtitle="Explorá la evolución de tu negocio y descargá los datos que necesitás.">
      <button className={ui.secondary} type="button" disabled={busy !== null || invalidPeriod} onClick={() => void pdf()}>
        <NavIcon name="file" className={ui.buttonIcon} />{busy === 'pdf' ? 'Solicitando…' : 'Generar PDF'}</button>
      <button className={ui.primary} type="button" disabled={busy !== null || invalidPeriod} onClick={() => void csv()}>
        <NavIcon name="download" className={ui.buttonIcon} />{busy === 'csv' ? 'Descargando…' : 'Exportar CSV'}</button>
    </PageHeader>
    {exportError && <p role="alert">{exportError}</p>}
    {exportId && <div aria-live="polite" className={`${ui.status} ${reportStyles.export}`}><p>Exportación PDF: {exportStatus.data?.status ?? 'Consultando estado…'}</p>
      {exportStatus.error && <><p role="alert">No pudimos consultar la exportación.</p><button type="button" className={ui.secondary} onClick={() => void exportStatus.refetch()}>Reintentar consulta</button></>}
      {exportStatus.data?.errorCode && <p role="alert">La exportación falló ({exportStatus.data.errorCode}). Revisá los filtros e intentá nuevamente.</p>}
      {exportStatus.data?.status === 'EXPIRED' && <p>El archivo venció. Generá otra exportación.</p>}
      {exportStatus.data?.url && <a href={exportStatus.data.url} target="_blank" rel="noopener noreferrer">Descargar PDF listo</a>}
    </div>}
    <div className={reportStyles.bar}>
      <Choices variant="tabs" label="Tipo de reporte" value={dataset} options={datasets.map(value => ({ value, label: labels[value] }))} onChange={switchDataset} />
      <div className={reportStyles.controls}>
        {branches.length > 1 && <FilterSelect id="report-branch" label="Sucursal" value={draft.branchId} onChange={branchId => apply({ branchId })}
          options={[{ value: '', label: 'Todas las sucursales' }, ...branches.map(branch => ({ value: branch.id, label: branch.name }))]} />}
        {statuses[dataset] && <FilterSelect id="report-status" label="Estado" value={draft.status} onChange={status => apply({ status })}
          options={[{ value: '', label: 'Todos los estados' }, ...(statuses[dataset] ?? []).map(value => ({ value, label: statusLabels[value] ?? value }))]} />}
        {dataset === 'inventory' ? <FilterSelect id="report-low-stock" label="Stock bajo" value={draft.lowStock} onChange={lowStock => apply({ lowStock })}
          options={[{ value: '', label: 'Todo el stock' }, { value: 'true', label: 'Solo stock bajo' }, { value: 'false', label: 'Sin stock bajo' }]} />
          : <FilterSelect id="report-period" label="Período del reporte" value={period} options={periods}
            onChange={value => { const choice = periods.find(item => item.value === value); if (choice) choosePeriod(choice.value); }} />}
      </div>
    </div>
    {dataset !== 'inventory' && period === 'custom' && <form className={`${ui.card} ${ui.filters}`} onSubmit={submit}>
      <div className={ui.field}><label htmlFor="report-from">Desde</label><input id="report-from" type="date" required value={draft.from} aria-invalid={invalidPeriod} aria-describedby={invalidPeriod ? 'report-period-error' : undefined} onChange={(event) => setDraft({ ...draft, from: event.target.value })} /></div>
      <div className={ui.field}><label htmlFor="report-to">Hasta</label><input id="report-to" type="date" required value={draft.to} aria-invalid={invalidPeriod} aria-describedby={invalidPeriod ? 'report-period-error' : undefined} onChange={(event) => setDraft({ ...draft, to: event.target.value })} /></div>
      <button className={ui.primary} type="submit" disabled={invalidPeriod}>Aplicar filtros</button>
    </form>}
    {invalidPeriod && <p id="report-period-error" role="alert">Elegí ambas fechas. Hasta debe ser igual o posterior a Desde.</p>}
    <p className={ui.note}>{dataset === 'inventory' ? 'El inventario refleja el stock actual; no un período histórico.' : appliedLabel}{monetary ? ' · Los totales excluyen anulaciones' : ''}</p>
    {monetary && <Metrics label={`Resumen de ${labels[dataset].toLocaleLowerCase('es')}`} items={[
      { label: monetary[0], icon: 'card', value: totals.length ? totals.map(total => formatMoney(total.amount, total.currency)).join(' · ') : trends ? formatMoney('0.00', currency) : '—' },
      { label: monetary[1], icon: 'receipt', value: count ?? '—' },
      { label: monetary[2], icon: 'chart', value: single && average ? formatMoney(average, single.currency) : '—' }]} />}
    {dataset !== 'inventory' && <div className={ui.split}>
      <section className={`${ui.card} ${ui.padded}`} aria-labelledby="report-trends-heading">
        <div className={ui.cardHeader}><h2 id="report-trends-heading">Evolución de {labels[dataset].toLocaleLowerCase('es')}</h2>
          {monetary ? <Choices variant="segment" label="Medida del gráfico" value={measure} options={[{ value: 'amount', label: 'Importe' }, { value: 'count', label: 'Cantidad' }]} onChange={setMeasure} /> : null}</div>
        {!range && <p className={ui.note}>Los gráficos admiten hasta 31 días. Elegí un período más corto para ver la evolución; el reporte y las exportaciones siguen disponibles.</p>}
        {range && chart.isPending && <p role="status">Cargando gráficos…</p>}
        {range && chart.error && <><p role="alert">{chart.error instanceof Error ? chart.error.message : 'No pudimos cargar los gráficos.'}</p><button className={ui.secondary} type="button" onClick={() => void chart.refetch()}>Reintentar gráficos</button></>}
        {trends && (!trends.labels.length ? <p className={ui.note}>El período seleccionado todavía no empezó.</p>
          : !chart.data?.length || showAmounts && !trends.amounts.length ? <p className={reportStyles.empty}>Sin operaciones para este período.</p>
          : showAmounts ? trends.amounts.map(series => <TrendChart key={series.currency} headingLevel={3} hideHeading={trends.amounts.length === 1}
            title={dataset === 'expenses' ? `Gastos por categoría · ${series.currency}` : `Importe neto · ${series.currency}`} currency={series.currency}
            labels={trends.labels} values={series.values} display={series.values.map(value => formatMoney(value, series.currency))}
            {...(dataset === 'expenses' ? { series: trends.categories.filter(category => category.currency === series.currency).map(category => ({
              id: category.id, name: category.name, values: category.values,
              display: category.values.map(value => formatMoney(value, series.currency)),
            })) } : {})} />)
          : <TrendChart headingLevel={3} hideHeading title={dataset === 'cash' ? 'Sesiones de caja' : dataset === 'inventory-movements' ? 'Movimientos de inventario' : 'Operaciones no anuladas'}
            labels={trends.labels} values={trends.counts} display={trends.counts} />)}
      </section>
      {slices.length ? <section className={`${ui.card} ${ui.padded} ${reportStyles.share}`} aria-labelledby="report-share-heading">
        <h2 id="report-share-heading">{dataset === 'sales' ? 'Medios de pago' : 'Por categoría'}</h2>
        <DonutChart label={dataset === 'sales' ? 'Importe por medio de pago' : 'Importe por categoría'} slices={slices} currency={single?.currency ?? currency}
          caption={['100%', dataset === 'sales' ? 'de lo cobrado' : 'del importe']} />
      </section> : dataset === 'sales' && manager && summary.error ? <section className={`${ui.card} ${ui.padded} ${reportStyles.share}`} aria-labelledby="report-share-heading">
        <h2 id="report-share-heading">Medios de pago</h2><p className={ui.note}>No pudimos cargar los medios de pago.</p>
        <button className={ui.secondary} type="button" onClick={() => void summary.refetch()}>Reintentar medios de pago</button>
      </section> : null}
    </div>}
    {query.isPending && <p role="status">Cargando reporte…</p>}
    {query.error && <><ErrorSummary error={query.error instanceof ApiProblemError ? query.error : new ApiProblemError({ status: 0, code: 'REPORT_LOAD_FAILED', message: 'No pudimos cargar el reporte. Intentá nuevamente.' })} /><div><button type="button" className={ui.secondary} onClick={() => void query.refetch()}>Reintentar</button></div></>}
    {query.data && !query.error && <section className={ui.tableCard} aria-labelledby="report-rows-heading">
      <div className={ui.cardHeader}><h2 id="report-rows-heading">Detalle de {labels[dataset].toLocaleLowerCase('es')}</h2>
        <p>{query.hasNextPage ? chart.data && !chart.error ? `${items.length} de ${chart.data.length} registros` : `${items.length} registros cargados`
          : `${items.length} ${items.length === 1 ? 'registro' : 'registros'}`}</p></div>
      {items.length ? <table className={ui.table}><caption>Registros del reporte con los filtros aplicados</caption>
        <thead><tr>{visibleColumns.map(column => <th scope="col" key={column.field} className={column.number ? ui.number : undefined}>{column.label}</th>)}</tr></thead>
        <tbody>{items.map(item => <tr key={`${item.branchId}:${item.id}`} data-muted={item.status === 'CANCELLED'}>{visibleColumns.map(column =>
          <td key={column.field} data-label={column.label} className={column.number ? `${ui.number} ${ui.strong}` : undefined}>{column.field === 'branchId'
            ? branches.find(branch => branch.id === item.branchId)?.name ?? item.branchId : renderField(column.field, item, timezone)}</td>)}</tr>)}</tbody></table>
        : <div className={ui.empty}><p>Sin registros para los filtros elegidos.</p></div>}
      {query.hasNextPage && <div className={ui.footer}><button type="button" className={ui.link} disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? 'Cargando…' : 'Cargar más registros'}</button></div>}
    </section>}
  </div>;
}
