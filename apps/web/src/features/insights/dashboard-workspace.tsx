'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';

import { ErrorSummary } from '../../components/error-summary';
import { FilterSelect, Metrics, PageHeader, sectionStyles as ui } from '../../components/section/section';
import { ApiProblemError } from '../../lib/api/client';
import { formatMoney, paymentMethodLabel, shiftStatusLabel } from '../../lib/format';
import { formatStockQuantity } from '../../lib/format-stock-quantity';
import { loadSaleTrends } from '../sales/sales-api';
import { loadDashboard, type DashboardData, type DashboardFilters } from './insights-api';
import { barWidths, dashboardComparisonFilters, dashboardPeriodRange, dashboardRangeDays, dashboardRangeFilters, dashboardRangeLabel, moneyChange, type DashboardPreset, type DashboardRange } from './dashboard-presentation';
import { SalesBars } from './sales-bars';
import styles from './dashboard.module.css';

type Role = 'OWNER' | 'ADMIN' | 'CASHIER' | 'EMPLOYEE';
type Branch = { id: string; name: string };
type Period = DashboardPreset | 'custom' | 'all';
type Management = Extract<DashboardData, { expenses: unknown }>;
const periods: readonly { key: Period; label: string; previous: string }[] = [
  { key: 'day', label: 'Hoy', previous: 'ayer a esta hora' },
  { key: 'week', label: 'Esta semana', previous: 'la semana pasada a esta altura' },
  { key: 'month', label: 'Este mes', previous: 'el mes pasado a esta altura' },
  { key: 'custom', label: 'Elegir fechas', previous: 'los días anteriores' },
  { key: 'all', label: 'Todo el historial', previous: '' },
];
const shownItems = 5;

/** Direction is written for screen readers; color only marks what is good or bad for the business. */
function Change({ value, neutral, note }: { value: number | null; neutral?: boolean; note?: string | undefined }) {
  if (value === null) return null;
  const tone = neutral || value === 0 ? undefined : value > 0 ? 'good' : 'bad';
  const size = Math.abs(value).toLocaleString('es-AR');
  return <p className={styles.change}>{value === 0 ? <span>Casi igual</span>
    : <span data-tone={tone}><span aria-hidden="true">{value > 0 ? '↑' : '↓'} {size} %</span>
      <span className={ui.hidden}>{value > 0 ? 'Subió' : 'Bajó'} {size} %</span></span>}{note ? <> <span>{value === 0 ? `que ${note}` : `frente a ${note}`.replace('a el ', 'al ')}</span></> : null}</p>;
}

function Bars({ title, level = 2, empty, items }: { title: string; level?: 2 | 3; empty: string;
  items: readonly { id: string; label: string; size: string; detail: string }[] }) {
  const Heading = level === 2 ? 'h2' : 'h3';
  const widths = barWidths(items.map(item => item.size));
  return <section className={level === 2 ? `${ui.card} ${ui.padded}` : undefined} aria-label={title}><Heading>{title}</Heading>
    {items.length ? <ul className={styles.bars}>{items.map((item, index) => <li key={item.id}>
      <span>{item.label}</span><strong>{item.detail}</strong>
      <svg viewBox="0 0 1000 8" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect width={widths[index]} height="8" /></svg>
    </li>)}</ul> : <p className={ui.note}>{empty}</p>}
  </section>;
}

function remaining(quantity: string): string {
  if (quantity.startsWith('-')) return 'Revisar stock';
  if (!/[1-9]/.test(quantity)) return 'Sin stock';
  return /^1(\.0+)?$/.test(quantity) ? 'Queda 1' : `Quedan ${formatStockQuantity(quantity)}`;
}

function ManagementPanels({ data, branches, branchId, currency }: { data: Management; branches: readonly Branch[]; branchId: string; currency?: string | undefined }) {
  const branchName = (id: string) => branches.find(branch => branch.id === id)?.name ?? id;
  const manyBranches = branches.length > 1 && !branchId;
  return <>
    <div className={styles.pair}>
      <Bars title="Más vendidos" empty="Todavía no hay ventas en este período." items={data.topItems.slice(0, shownItems).map(item => ({
        id: item.itemId, label: item.name, size: item.quantity, detail: `${formatStockQuantity(item.quantity)} · ${formatMoney(item.total, currency)}` }))} />
      <section className={`${ui.card} ${ui.padded}`} aria-label="Para reponer"><h2>Para reponer</h2>
        {data.lowStock.length ? <><ul className={styles.rows}>{data.lowStock.slice(0, shownItems).map(item => <li key={`${item.branchId}:${item.itemId}`}>
          <span>{item.name}{manyBranches && <small>{branchName(item.branchId)}</small>}</span><strong data-tone="warning">{remaining(item.quantity)}</strong>
        </li>)}</ul>
        <a className={styles.more} href="/workspace/catalog">{data.lowStock.length > shownItems ? `Ver productos (${data.lowStock.length >= 100 ? '100 o más' : data.lowStock.length} para reponer)` : 'Ver productos'}</a></>
          : <p className={ui.note}>No hay productos por debajo del mínimo.</p>}
      </section>
    </div>
    <details className={`${ui.card} ${ui.details}`}><summary>Ver más detalles</summary><div className={`${ui.detailsBody} ${styles.detailsBody}`}>
      <Bars level={3} title="Cómo te pagaron" empty="Todavía no hay cobros en este período." items={data.paymentMethods.map(item => ({
        id: item.method, label: paymentMethodLabel(item.method), size: item.total, detail: formatMoney(item.total, currency) }))} />
      <section aria-label="Compras y caja"><h3>Compras y caja</h3><ul className={styles.rows}>
        <li><span>Compras</span><strong>{formatMoney(data.purchases.net, currency)}</strong></li>
        {data.cashSummary.map(item => <li key={`${item.branchId}:${item.status}`}>
          <span>Caja: {shiftStatusLabel(item.status)}{manyBranches && <small>{branchName(item.branchId)}</small>}<small>{item.count === 1 ? '1 turno' : `${item.count} turnos`}</small></span>
          <strong>{formatMoney(item.expectedCash, currency)}</strong></li>)}
      </ul></section>
    </div></details>
  </>;
}

export function DashboardWorkspace({ organizationId, role, branches, timezone, currency, actions, load = loadDashboard, loadTrends = loadSaleTrends, now }: {
  organizationId: string; role: Role; branches: readonly Branch[]; timezone: string; currency?: string | undefined; actions?: ReactNode;
  load?: (organizationId: string, filters: DashboardFilters) => Promise<DashboardData>; loadTrends?: typeof loadSaleTrends; now?: Date;
}) {
  const sells = role !== 'EMPLOYEE';
  const initialPeriod = role === 'CASHIER' ? 'day' : 'week';
  const clock = () => now ?? new Date();
  const [branchId, setBranchId] = useState('');
  const [period, setPeriod] = useState<Period>(initialPeriod);
  // What the numbers on screen answer to; `period` may be ahead while custom dates are typed.
  const [applied, setApplied] = useState<{ period: Period; range: DashboardRange | null }>(() =>
    ({ period: initialPeriod, range: dashboardPeriodRange(initialPeriod, timezone, clock()) }));
  const [customRange, setCustomRange] = useState<DashboardRange>(() => dashboardPeriodRange('day', timezone, clock()));
  const [rangeError, setRangeError] = useState<string | null>(null);
  const { range } = applied;
  const branch = branchId ? { branchId } : {};
  const filters: DashboardFilters = { ...branch, ...(sells && range ? dashboardRangeFilters(range, timezone) : {}) };
  const query = useQuery({ queryKey: ['dashboard', organizationId, filters.branchId, filters.from, filters.to], queryFn: () => load(organizationId, filters) });
  const comparison = useQuery({ queryKey: ['dashboard-comparison', organizationId, filters.branchId, filters.from, filters.to, applied.period],
    enabled: sells && !!range, retry: false, queryFn: async () => {
      const previous = range && applied.period !== 'all' ? dashboardComparisonFilters(range, applied.period, timezone, clock()) : null;
      return previous ? load(organizationId, { ...branch, ...previous }) : null;
    } });
  // The sales trend endpoint accepts up to 31 days.
  const charted = sells && range && dashboardRangeDays(range) <= 31 ? range : null;
  const trends = useQuery({ queryKey: ['dashboard-trends', organizationId, filters.branchId, charted?.from, charted?.through],
    enabled: !!charted, retry: false, queryFn: () => loadTrends(organizationId, { from: charted?.from ?? '', to: charted?.through ?? '',
      groupBy: charted?.from === charted?.through ? 'HOUR' : 'DAY', ...branch }) });
  const data = query.error ? undefined : query.data;
  const business = data && data.role !== 'EMPLOYEE' ? data : undefined;
  const management = business && business.role !== 'CASHIER' ? business : undefined;
  const before = comparison.data && comparison.data.role !== 'EMPLOYEE' && !comparison.error ? comparison.data : undefined;
  const managementBefore = before && before.role !== 'CASHIER' ? before : undefined;
  const change = (current: string, previous: string | undefined) => previous === undefined ? null : moneyChange(current, previous);
  const refreshing = query.isFetching || trends.isFetching || comparison.isFetching;

  function choosePeriod(choice: Period) {
    setPeriod(choice); setRangeError(null);
    if (choice === 'custom') setCustomRange(range ?? dashboardPeriodRange('day', timezone, clock()));
    else setApplied({ period: choice, range: choice === 'all' ? null : dashboardPeriodRange(choice, timezone, clock()) });
  }
  function applyCustom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try { dashboardRangeFilters(customRange, timezone); setApplied({ period: 'custom', range: customRange }); setRangeError(null); }
    catch (error) { setRangeError(error instanceof Error ? error.message : 'Elegí fechas válidas.'); }
  }
  function refresh() {
    void query.refetch();
    if (charted) void trends.refetch();
    if (sells && range) void comparison.refetch();
  }

  return <div className={ui.page}>
    <PageHeader title="Inicio" subtitle={sells ? <span aria-live="polite">{dashboardRangeLabel(range)}</span> : 'Productos y stock de tus sucursales.'}>
      {branches.length > 1 ? <FilterSelect id="dashboard-branch" label="Sucursal" value={branchId} onChange={setBranchId}
        options={[{ value: '', label: 'Todas las sucursales' }, ...branches.map(item => ({ value: item.id, label: item.name }))]} /> : null}
      {sells ? <FilterSelect id="dashboard-period" label="Período" value={period} options={periods.map(item => ({ value: item.key, label: item.label }))}
        onChange={value => { const choice = periods.find(item => item.key === value); if (choice) choosePeriod(choice.key); }} /> : null}
      <button type="button" className={ui.secondary} onClick={refresh} disabled={refreshing}>{refreshing ? 'Actualizando…' : 'Actualizar'}</button>
    </PageHeader>
    {period === 'custom' && sells && <form className={`${ui.card} ${ui.filters}`} aria-label="Elegir fechas" onSubmit={applyCustom} noValidate>
      <div className={ui.field}><label htmlFor="dashboard-from">Desde</label><input id="dashboard-from" type="date" required value={customRange.from} onChange={event => setCustomRange({ ...customRange, from: event.target.value })} aria-invalid={!!rangeError} aria-describedby={rangeError ? 'dashboard-date-hint dashboard-range-error' : 'dashboard-date-hint'} /></div>
      <div className={ui.field}><label htmlFor="dashboard-to">Hasta</label><input id="dashboard-to" type="date" required value={customRange.through} onChange={event => setCustomRange({ ...customRange, through: event.target.value })} aria-invalid={!!rangeError} aria-describedby={rangeError ? 'dashboard-date-hint dashboard-range-error' : 'dashboard-date-hint'} /></div>
      <button className={ui.primary} type="submit">Aplicar período</button>
      <p id="dashboard-date-hint" className={`${ui.note} ${styles.formNote}`}>Las fechas incluyen el día completo.</p>
      {rangeError && <p id="dashboard-range-error" role="alert" className={`${styles.formNote} ${ui.negative}`}>{rangeError}</p>}
    </form>}
    {actions}
    {query.isPending && <p role="status" className={ui.note}>Cargando resumen…</p>}
    {query.error && <><ErrorSummary error={query.error instanceof ApiProblemError ? query.error : new ApiProblemError({ status: 0, code: 'DASHBOARD_LOAD_FAILED', message: 'No pudimos cargar el resumen. Intentá nuevamente.' })} /><div><button className={ui.secondary} type="button" onClick={refresh}>Reintentar</button></div></>}
    {data?.role === 'EMPLOYEE' && <div className={styles.pair}>
      <section className={`${ui.card} ${ui.padded}`}><h2>Catálogo e inventario</h2>
        <p className={ui.note}>{data.catalog.length} ítems activos · {data.inventory.length} existencias en sucursales autorizadas.</p>
        {data.catalog.length ? <ul className={styles.rows}>{data.catalog.map(item => <li key={item.itemId}><span>{item.name}</span></li>)}</ul> : <p className={ui.note}>Sin ítems activos.</p>}</section>
      <section className={`${ui.card} ${ui.padded}`}><h2>Existencias</h2>
        {data.inventory.length ? <ul className={styles.rows}>{data.inventory.map(item => <li key={`${item.branchId}:${item.itemId}`}>
          <span>{data.catalog.find(entry => entry.itemId === item.itemId)?.name ?? item.itemId}<small>{branches.find(branch => branch.id === item.branchId)?.name ?? item.branchId}</small></span>
          <strong>{formatStockQuantity(item.quantity)}</strong></li>)}</ul> : <p className={ui.note}>Sin existencias para las sucursales autorizadas.</p>}</section>
    </div>}
    {business && <>
      <section className={`${ui.card} ${ui.padded}`} aria-label="Ventas">
        <div><h2>Ventas</h2>
        <div className={styles.headline}><p className={styles.total}>{formatMoney(business.sales.net, currency)}</p>
          <Change value={change(business.sales.net, before?.sales.net)} note={periods.find(item => item.key === applied.period)?.previous} /></div></div>
        {!charted ? <p className={ui.note}>El gráfico muestra hasta 31 días. Elegí un período más corto para verlo.</p>
          : trends.error ? <p className={ui.note}>No pudimos cargar el gráfico. Tocá «Actualizar» para intentar de nuevo.</p>
          : trends.data ? <SalesBars key={`${charted.from}:${charted.through}:${branchId}`} points={trends.data.points} currency={currency} />
          : <p role="status" className={styles.chartLoading}>Cargando gráfico…</p>}
      </section>
      <Metrics label="Resumen del período" items={[
        { label: 'Cantidad de ventas', value: business.sales.count.toLocaleString('es-AR'), icon: 'receipt',
          detail: <Change value={change(String(business.sales.count), before && String(before.sales.count))} /> },
        { label: 'Venta promedio', value: formatMoney(business.sales.averageTicket, currency), icon: 'chart',
          detail: <Change value={change(business.sales.averageTicket, before?.sales.averageTicket)} /> },
        ...(management ? [
          { label: 'Gastos', value: formatMoney(management.expenses.net, currency), icon: 'banknote' as const,
            detail: <Change neutral value={change(management.expenses.net, managementBefore?.expenses.net)} /> },
          { label: 'Ventas menos gastos', value: formatMoney(management.operatingResult.amount, currency), icon: 'wallet' as const,
            detail: <Change value={change(management.operatingResult.amount, managementBefore?.operatingResult.amount)} /> },
        ] : []),
      ]} />
      {management && <><p className={ui.note}>«Ventas menos gastos» no es tu ganancia: no descuenta lo que pagaste por la mercadería.</p>
        <ManagementPanels data={management} branches={branches} branchId={branchId} currency={currency} /></>}
      {business.role === 'CASHIER' && <section className={`${ui.card} ${ui.padded}`}><h2>Mis turnos de caja</h2>{business.cashSessions.length ? <ul className={styles.rows}>
        {business.cashSessions.map(item => <li key={item.id}><span>{shiftStatusLabel(item.status)}</span><strong>Debería haber {formatMoney(item.expectedCash, currency)}</strong></li>)}
      </ul> : <p className={ui.note}>No abriste turnos en este período.</p>}</section>}
    </>}
  </div>;
}
