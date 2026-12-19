'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { saleCodeFromId, sumMoney } from '@uconext/shared';

import { ErrorSummary } from '../../components/error-summary';
import { NavIcon } from '../../components/nav-icons';
import { Choices, Metrics, PageHeader, Pill, RowMenu, sectionStyles as ui } from '../../components/section/section';
import { ApiProblemError } from '../../lib/api/client';
import { formatMoney, paymentMethodLabel } from '../../lib/format';
import { averageMoney } from '../../lib/money-average';
import { dashboardPeriodRange, dashboardRangeLabel, type DashboardPreset } from '../insights/dashboard-presentation';
import { downloadReportCsv, loadDashboard, queryString, startOfDayInTimezone } from '../insights/insights-api';
import { openRangeFilters } from '../insights/report-trends';
import { TrendChart } from '../insights/trend-chart';
import { loadSaleHistory, loadSaleTrends, type SaleHistoryFilters } from './sales-api';
import styles from './sale-history.module.css';

type Period = DashboardPreset | 'custom';
const periods = [{ value: 'day', label: 'Hoy' }, { value: 'week', label: 'Esta semana' }, { value: 'month', label: 'Este mes' },
  { value: 'custom', label: 'Personalizado' }] as const;

function localDateAndHour(timezone: string, instant: Date): { date: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric',
    month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(instant);
  const part = (type: string) => parts.find(entry => entry.type === type)?.value ?? '';
  return { date: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')) };
}

/** How a sale was paid. A sale without payments was left on the customer's account; older servers omit the field. */
export function salePaymentLabel(sale: { total: string; paymentMethods?: readonly string[] | undefined }): string {
  if (!sale.paymentMethods) return '—';
  if (sale.paymentMethods.length) return sale.paymentMethods.map(paymentMethodLabel).join(' + ');
  return sale.total === '0.00' ? 'Sin cobro' : 'A cuenta';
}

/** Exact figures without cancelled sales. Short periods reuse the chart's points; longer ones ask for the summary. */
async function loadSummary(organizationId: string, branchId: string | undefined, filters: SaleHistoryFilters, timezone: string) {
  const { from, to } = openRangeFilters({ from: filters.from ?? '', to: filters.to ?? '' });
  const data = await loadDashboard(organizationId, { ...(branchId ? { branchId } : {}),
    ...(from ? { from: startOfDayInTimezone(from, timezone) } : {}), ...(to ? { to: startOfDayInTimezone(to, timezone) } : {}) });
  if (data.role === 'EMPLOYEE') throw new Error('Sales summary unavailable');
  return { total: data.sales.net, count: data.sales.count };
}

export function SaleHistory({ organizationId, branchId, branches, timezone, canCancel, onSelect, search, children }: {
  organizationId: string; branchId: string; branches: readonly { id: string; name: string }[];
  timezone: string; canCancel: boolean; onSelect: (id: string, cancel?: boolean) => void; search: ReactNode; children?: ReactNode;
}) {
  const today = () => dashboardPeriodRange('day', timezone, new Date());
  const [draft, setDraft] = useState(() => ({ from: today().from, to: today().through, status: '' }));
  const [filters, setFilters] = useState<SaleHistoryFilters>(() => ({ from: today().from, to: today().through }));
  const [period, setPeriod] = useState<Period>('day');
  const [selectedBranch, setSelectedBranch] = useState(branchId);
  const branchOptions = branches.some(branch => branch.id === branchId)
    ? branches : [{ id: branchId, name: 'Sucursal activa' }, ...branches];
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [showFilters, setShowFilters] = useState(false);
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const updateClock = () => setClock(new Date());
    const interval = window.setInterval(updateClock, 60_000);
    document.addEventListener('visibilitychange', updateClock);
    return () => { window.clearInterval(interval); document.removeEventListener('visibilitychange', updateClock); };
  }, []);
  const cursor = cursors.at(-1);
  const selectedBranchId = selectedBranch || undefined;
  const trendsInRange = !!filters.from && !!filters.to &&
    (Date.parse(filters.to) - Date.parse(filters.from)) / 86_400_000 <= 30;
  const oneDay = !!filters.from && filters.from === filters.to;
  const groupBy = oneDay ? 'HOUR' : 'DAY';
  const history = useQuery({ queryKey: ['sale-history', organizationId, selectedBranchId, filters, cursor],
    queryFn: () => loadSaleHistory(organizationId, selectedBranchId, { ...filters, cursor }), retry: false });
  const trends = useQuery({ queryKey: ['sale-trends', organizationId, selectedBranchId, filters.from, filters.to, groupBy],
    queryFn: () => loadSaleTrends(organizationId, { from: filters.from ?? today().from,
      to: filters.to ?? today().through, branchId: selectedBranchId, groupBy }), enabled: trendsInRange,
    retry: false });
  const summary = useQuery({ queryKey: ['sale-trends', organizationId, selectedBranchId, filters.from, filters.to, 'SUMMARY'],
    queryFn: () => loadSummary(organizationId, selectedBranchId, filters, timezone), enabled: !trendsInRange, retry: false });
  const totals = trendsInRange ? trends.data && !trends.error ? { total: sumMoney(trends.data.points.map(point => point.amount)),
    count: trends.data.points.reduce((sum, point) => sum + point.count, 0) } : null : summary.data ?? null;
  const currency = trends.data?.currency ?? history.data?.items[0]?.currency;
  const average = totals ? averageMoney(totals.total, totals.count) : null;

  function choosePeriod(next: Period) {
    setPeriod(next);
    if (next === 'custom') { setShowFilters(true); return; }
    const range = dashboardPeriodRange(next, timezone, new Date());
    setDraft(previous => ({ ...previous, from: range.from, to: range.through }));
    setFilters(previous => ({ ...previous, from: range.from, to: range.through }));
    setError(null); setCursors([undefined]);
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      setError(new ApiProblemError({ status: 400, code: 'SALE_HISTORY_DATES_INVALID',
        message: 'La fecha Desde debe ser anterior o igual a Hasta.' })); return;
    }
    if (draft.from !== filters.from || draft.to !== filters.to) setPeriod('custom');
    setError(null); setCursors([undefined]);
    setFilters({ ...(draft.from ? { from: draft.from } : {}), ...(draft.to ? { to: draft.to } : {}),
      ...(draft.status === 'CONFIRMED' || draft.status === 'CANCELLED' ? { status: draft.status } : {}) });
  }
  async function exportCsv() {
    setExporting(true); setExportError('');
    try {
      await downloadReportCsv(organizationId, 'sales', { ...(selectedBranchId ? { branchId: selectedBranchId } : {}),
        ...openRangeFilters({ from: filters.from ?? '', to: filters.to ?? '' }), ...(filters.status ? { status: filters.status } : {}) });
    } catch (cause) { setExportError(cause instanceof Error ? cause.message : 'No pudimos descargar las ventas. Intentá nuevamente.'); }
    finally { setExporting(false); }
  }

  const queryError = history.error instanceof ApiProblemError ? history.error
    : new ApiProblemError({ status: 0, code: 'SALE_HISTORY_FAILED',
      message: 'No pudimos cargar el historial. Intentá nuevamente.' });
  const currentLocal = localDateAndHour(timezone, clock);
  const visiblePoints = trends.data?.points.filter(point => point.date < currentLocal.date ||
    point.date === currentLocal.date && (point.hour === undefined || point.hour <= currentLocal.hour)) ?? [];
  const trendLabels = visiblePoints.map(point => point.hour === undefined ? point.date
    : `${point.date}T${String(point.hour).padStart(2, '0')}:00`);
  const rangeLabel = filters.from && filters.to ? dashboardRangeLabel({ from: filters.from, through: filters.to })
    : filters.from ? `Desde el ${dashboardRangeLabel({ from: filters.from, through: filters.from })}`
      : filters.to ? `Hasta el ${dashboardRangeLabel({ from: filters.to, through: filters.to })}` : 'Todo el historial';
  const time = (value: string) => new Date(value).toLocaleString('es-AR', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    ...(oneDay ? {} : { day: '2-digit', month: '2-digit', year: 'numeric' }) });

  return <>
    <PageHeader title="Ventas" subtitle="Consultá y gestioná tus ventas.">
      {canCancel && <Link className={ui.secondary} href={`/workspace/reports${queryString({ view: 'products',
        from: filters.from, through: filters.to, branchId: selectedBranchId })}`}>Ver ventas por producto</Link>}
      <button type="button" className={ui.secondary} disabled={exporting} onClick={() => void exportCsv()}>
        <NavIcon name="download" className={ui.buttonIcon} />{exporting ? 'Exportando…' : 'Exportar'}</button>
    </PageHeader>
    {exportError ? <p role="alert" className={ui.note}>{exportError}</p> : null}
    <Choices variant="solid" label="Período de ventas" value={period} options={periods} onChange={choosePeriod} />
    <Metrics label="Resumen de ventas" items={[
      { label: 'Total vendido', icon: 'banknote', value: totals ? formatMoney(totals.total, currency) : '—' },
      { label: 'Ventas realizadas', icon: 'receipt', value: totals ? totals.count : '—' },
      { label: 'Ticket promedio', icon: 'chart', value: average ? formatMoney(average, currency) : '—' }]} />
    {children}
    <section className={ui.tableCard} aria-labelledby="sale-history-heading">
      <div className={ui.cardHeader}><h2 id="sale-history-heading">Historial de ventas</h2><p>{rangeLabel}</p></div>
      <div className={`${ui.toolbar} ${styles.toolbar}`}>
        {search}
        <button type="button" className={ui.secondary} aria-expanded={showFilters} aria-controls="sale-filters"
          onClick={() => setShowFilters(!showFilters)}><NavIcon name="sliders" className={ui.buttonIcon} />
          Filtros{filters.status || selectedBranch !== branchId ? ' (activos)' : ''}</button>
      </div>
      {showFilters ? <form id="sale-filters" onSubmit={apply} className={ui.filters}>
        {branchOptions.length > 1 ? <div className={ui.field}><label htmlFor="sales-branch">Sucursal</label>
          <select id="sales-branch" value={selectedBranch} onChange={event => {
            setSelectedBranch(event.target.value); setCursors([undefined]); }}>
            <option value="">Todas las autorizadas</option>
            {branchOptions.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select></div> : null}
        <div className={ui.field}><label htmlFor="sales-from">Desde</label><input id="sales-from" type="date" value={draft.from}
          onChange={event => setDraft({ ...draft, from: event.target.value })} /></div>
        <div className={ui.field}><label htmlFor="sales-to">Hasta</label><input id="sales-to" type="date" value={draft.to}
          onChange={event => setDraft({ ...draft, to: event.target.value })} /></div>
        <div className={ui.field}><label htmlFor="sales-status">Estado de venta</label><select id="sales-status" value={draft.status}
          onChange={event => setDraft({ ...draft, status: event.target.value })}>
          <option value="">Todas</option><option value="CONFIRMED">Confirmadas</option>
          <option value="CANCELLED">Anuladas</option></select></div>
        <button type="submit" className={ui.primary}>Aplicar filtros</button>
      </form> : null}
      {error ? <div className={styles.error}><ErrorSummary error={error} /></div> : null}
      {history.isPending ? <div className={ui.empty}><p role="status">Cargando historial…</p></div> : null}
      {history.error ? <div className={styles.error}><ErrorSummary error={queryError} />
        <button type="button" className={ui.secondary} onClick={() => void history.refetch()}>Reintentar</button></div> : null}
      {history.data && !history.data.items.length ? <div className={ui.empty}><p role="status">No hay ventas para estos filtros.</p></div> : null}
      {history.data?.items.length ? <table className={ui.table}>
        <caption>Ventas de las sucursales autorizadas</caption>
        <thead><tr><th scope="col">Comprobante</th><th scope="col">{oneDay ? 'Hora' : 'Fecha y hora'}</th><th scope="col">Medio de pago</th>
          <th scope="col">Estado</th><th scope="col" className={ui.number}>Total</th><th scope="col"><span className={ui.hidden}>Acciones</span></th></tr></thead>
        <tbody>{history.data.items.map(sale => { const code = saleCodeFromId(sale.id); return <tr key={sale.id} data-muted={sale.status === 'CANCELLED'}>
          <th scope="row"><button type="button" className={ui.link} aria-label={`Ver venta ${code}`} onClick={() => onSelect(sale.id)}>{code}</button>
            {branchOptions.length > 1 ? <span className={ui.sub}>{branchOptions.find(branch => branch.id === sale.branchId)?.name ??
              (sale.branchId || 'Sucursal no informada')}</span> : null}</th>
          <td data-label={oneDay ? 'Hora' : 'Fecha y hora'}><time dateTime={sale.confirmedAt}>{time(sale.confirmedAt)}</time></td>
          <td data-label="Medio de pago">{salePaymentLabel(sale)}</td>
          <td data-label="Estado"><Pill tone={sale.status === 'CANCELLED' ? 'danger' : 'success'}>{sale.status === 'CANCELLED' ? 'Anulada' : 'Confirmada'}</Pill></td>
          <td data-label="Total" className={`${ui.number} ${ui.strong}`}>{formatMoney(sale.total, sale.currency)}</td>
          <td className={ui.actions}><div><RowMenu label={`Más acciones de la venta ${code}`}>
            <button type="button" onClick={() => onSelect(sale.id)}>Ver detalle y comprobante</button>
            {canCancel && sale.status !== 'CANCELLED' ? <button type="button" data-danger="true" onClick={() => onSelect(sale.id, true)}>Anular…</button> : null}
          </RowMenu></div></td>
        </tr>; })}</tbody>
      </table> : null}
      <nav className={ui.footer} aria-label="Paginación de ventas">
        <span role="status">Página {cursors.length}</span>
        <div><button type="button" className={ui.link} disabled={cursors.length === 1 || history.isFetching}
          onClick={() => setCursors(cursors.slice(0, -1))}>Anterior</button>
        <button type="button" className={ui.link} disabled={!history.data?.nextCursor || history.isFetching || history.isError}
          onClick={() => { if (history.data?.nextCursor) setCursors([...cursors, history.data.nextCursor]); }}>Siguiente</button></div>
      </nav>
    </section>
    <details className={`${ui.card} ${ui.details}`}><summary>Ver la evolución del período</summary>
      <div className={ui.detailsBody}>
        <p className={ui.note}>Importe neto y cantidad de ventas confirmadas {groupBy === 'HOUR' ? 'por hora' : 'por día'}.
          Las anuladas no suman. Los períodos en curso llegan hasta el presente.</p>
        {!trendsInRange ? <p>Los gráficos admiten hasta 31 días. Acotá las fechas para verlos; el historial sigue disponible.</p> : null}
        {trendsInRange && trends.isPending ? <p role="status">Cargando gráficos…</p> : null}
        {trends.error ? <><p role="alert">No pudimos cargar los gráficos.</p>
          <button type="button" className={ui.secondary} onClick={() => void trends.refetch()}>Reintentar gráficos</button></> : null}
        {trends.data && visiblePoints.length ? <div className={styles.charts}>
          <TrendChart headingLevel={3} title="Dinero vendido" values={visiblePoints.map(point => point.amount)} labels={trendLabels}
            display={visiblePoints.map(point => formatMoney(point.amount, trends.data.currency))} currency={trends.data.currency} />
          <TrendChart headingLevel={3} title="Cantidad de ventas" values={visiblePoints.map(point => String(point.count))} labels={trendLabels}
            display={visiblePoints.map(point => String(point.count))} />
        </div> : trends.data ? <p>El período seleccionado todavía no empezó.</p> : null}
      </div>
    </details>
  </>;
}
