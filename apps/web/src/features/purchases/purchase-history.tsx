'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { sumMoney } from '@uconext/shared';

import { ErrorSummary } from '../../components/error-summary';
import { NavIcon } from '../../components/nav-icons';
import { Choices, Metrics, Pill, RowMenu, sectionStyles as ui, type Tone } from '../../components/section/section';
import { ApiProblemError } from '../../lib/api/client';
import { formatMoney } from '../../lib/format';
import { formatStockQuantity } from '../../lib/format-stock-quantity';
import { averageMoney } from '../../lib/money-average';
import { dashboardPeriodRange, dashboardRangeLabel, type DashboardPreset } from '../insights/dashboard-presentation';
import { TrendChart } from '../insights/trend-chart';
import { loadPurchaseHistory, loadPurchaseTrends, type PurchaseDetail, type PurchaseHistoryFilters } from './purchases-api';
import styles from './purchase-workspace.module.css';

export type PurchaseSelection = Readonly<{ id: string; focus?: 'pay' | 'cancel' }>;
type Period = DashboardPreset | 'custom';
type Status = NonNullable<PurchaseHistoryFilters['status']> | 'ALL';
const periods = [{ value: 'day', label: 'Hoy' }, { value: 'week', label: 'Esta semana' }, { value: 'month', label: 'Este mes' },
  { value: 'custom', label: 'Personalizado' }] as const;
const statuses = [{ value: 'ALL', label: 'Todas' }, { value: 'PENDING_PAYMENT', label: 'Pendientes de pago' },
  { value: 'PAID', label: 'Pagadas' }, { value: 'CANCELLED', label: 'Anuladas' }] as const;
/** The table names this many products; the detail always lists them all. */
const namedProducts = 3;

export function purchaseStatus(status: PurchaseDetail['status']): { label: string; tone: Tone } {
  return status === 'CANCELLED' ? { label: 'Anulada', tone: 'danger' }
    : status === 'PAID' ? { label: 'Pagada', tone: 'success' } : { label: 'Pendiente de pago', tone: 'warning' };
}

function localDateAndHour(timezone: string, instant: Date) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric',
    month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(instant);
  const part = (type: string) => parts.find(entry => entry.type === type)?.value ?? '';
  return { date: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')) };
}

function productNames(items: readonly { itemName: string; quantity: string }[]): string {
  const named = items.slice(0, namedProducts).map(item => `${item.itemName} × ${formatStockQuantity(item.quantity)}`).join(' · ');
  return items.length > namedProducts ? `${named} y ${items.length - namedProducts} más` : named;
}

export function PurchaseHistory({ organizationId, branchId, branches, timezone, onSelect, children }: {
  organizationId: string; branchId: string; branches: readonly { id: string; name: string }[];
  timezone: string; onSelect: (selection: PurchaseSelection | null) => void; children?: ReactNode;
}) {
  const month = () => dashboardPeriodRange('month', timezone, new Date());
  const [draft, setDraft] = useState(() => ({ from: month().from, to: month().through }));
  const [range, setRange] = useState<{ from?: string; to?: string }>(draft);
  const [status, setStatus] = useState<Status>('ALL');
  const [period, setPeriod] = useState<Period>('month');
  const [showFilters, setShowFilters] = useState(false);
  const [selectedBranch, setSelectedBranch] = useState(branchId);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [error, setError] = useState<ApiProblemError | null>(null);
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => setClock(new Date());
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  const filters: PurchaseHistoryFilters = { ...range, ...(status === 'ALL' ? {} : { status }) };
  const selectedBranchId = selectedBranch || undefined;
  const branchOptions = branches.some(branch => branch.id === branchId) ? branches
    : [{ id: branchId, name: 'Sucursal activa' }, ...branches];
  const cursor = cursors.at(-1);
  const trendsInRange = !!range.from && !!range.to &&
    (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 <= 30;
  const oneDay = !!range.from && range.from === range.to;
  const groupBy = oneDay ? 'HOUR' : 'DAY';
  const history = useQuery({ queryKey: ['purchase-history', organizationId, selectedBranchId, filters, cursor],
    queryFn: () => loadPurchaseHistory(organizationId, selectedBranchId, { ...filters, cursor }), retry: false });
  const trends = useQuery({ queryKey: ['purchase-trends', organizationId, selectedBranchId, range.from, range.to, groupBy],
    queryFn: () => loadPurchaseTrends(organizationId, { from: range.from ?? month().from,
      to: range.to ?? month().through, branchId: selectedBranchId, groupBy }), enabled: trendsInRange, retry: false });
  const totals = trendsInRange && trends.data && !trends.error ? {
    total: sumMoney(trends.data.points.map(point => point.amount)),
    count: trends.data.points.reduce((sum, point) => sum + point.count, 0) } : null;
  const currency = trends.data?.currency;
  const average = totals ? averageMoney(totals.total, totals.count) : null;

  function restart() { setError(null); setCursors([undefined]); onSelect(null); }
  function choosePeriod(next: Period) {
    setPeriod(next);
    if (next === 'custom') { setShowFilters(true); return; }
    const chosen = dashboardPeriodRange(next, timezone, new Date());
    setDraft({ from: chosen.from, to: chosen.through });
    setRange({ from: chosen.from, to: chosen.through });
    restart();
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.from && draft.to && draft.from > draft.to) {
      setError(new ApiProblemError({ status: 400, code: 'PURCHASE_HISTORY_DATES_INVALID',
        message: 'La fecha Desde debe ser anterior o igual a Hasta.' })); return;
    }
    setPeriod('custom'); restart();
    setRange({ ...(draft.from ? { from: draft.from } : {}), ...(draft.to ? { to: draft.to } : {}) });
  }
  const current = localDateAndHour(timezone, clock);
  const visiblePoints = trends.data?.points.filter(point => point.date < current.date ||
    point.date === current.date && (point.hour === undefined || point.hour <= current.hour)) ?? [];
  const labels = visiblePoints.map(point => point.hour === undefined ? point.date
    : `${point.date}T${String(point.hour).padStart(2, '0')}:00`);
  const historyError = history.error instanceof ApiProblemError ? history.error
    : new ApiProblemError({ status: 0, code: 'PURCHASE_HISTORY_FAILED',
      message: 'No pudimos cargar el historial. Intentá nuevamente.' });
  const rangeLabel = range.from && range.to ? dashboardRangeLabel({ from: range.from, through: range.to })
    : range.from ? `Desde el ${dashboardRangeLabel({ from: range.from, through: range.from })}`
      : range.to ? `Hasta el ${dashboardRangeLabel({ from: range.to, through: range.to })}` : 'Todo el historial';
  const time = (value: string) => new Date(value).toLocaleString('es-AR', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    ...(oneDay ? {} : { day: '2-digit', month: '2-digit', year: 'numeric' }) });

  return <>
    <Choices variant="solid" label="Período de compras" value={period} options={periods} onChange={choosePeriod} />
    <Metrics label="Resumen de compras" items={[
      { label: 'Total comprado', icon: 'banknote', value: totals ? formatMoney(totals.total, currency) : '—' },
      { label: 'Compras realizadas', icon: 'truck', value: totals ? totals.count : '—' },
      { label: 'Compra promedio', icon: 'chart', value: average ? formatMoney(average, currency) : '—' }]} />
    {!trendsInRange ? <p className={ui.note}>El resumen admite hasta 31 días. Acotá las fechas para verlo; el historial sigue disponible.</p> : null}
    {children}
    <section className={ui.tableCard} aria-labelledby="purchase-history-heading">
      <div className={ui.cardHeader}><h2 id="purchase-history-heading">Historial de compras</h2><p>{rangeLabel}</p></div>
      <div className={`${ui.toolbar} ${styles.toolbar}`}>
        <Choices label="Estado de compra" value={status} options={statuses} onChange={next => { setStatus(next); restart(); }} />
        <span className={ui.spacer} />
        <button type="button" className={ui.secondary} aria-expanded={showFilters} aria-controls="purchase-filters"
          onClick={() => setShowFilters(!showFilters)}><NavIcon name="sliders" className={ui.buttonIcon} />
          Filtros{selectedBranch !== branchId ? ' (activos)' : ''}</button>
      </div>
      {showFilters ? <form id="purchase-filters" onSubmit={apply} className={ui.filters}>
        {branchOptions.length > 1 ? <div className={ui.field}><label htmlFor="purchases-branch">Sucursal</label>
          <select id="purchases-branch" value={selectedBranch} onChange={event => { setSelectedBranch(event.target.value); restart(); }}>
            <option value="">Todas las autorizadas</option>
            {branchOptions.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select></div> : null}
        <div className={ui.field}><label htmlFor="purchases-from">Desde</label><input id="purchases-from" type="date"
          value={draft.from} onChange={event => setDraft({ ...draft, from: event.target.value })} /></div>
        <div className={ui.field}><label htmlFor="purchases-to">Hasta</label><input id="purchases-to" type="date"
          value={draft.to} onChange={event => setDraft({ ...draft, to: event.target.value })} /></div>
        <button type="submit" className={ui.primary}>Aplicar fechas</button>
      </form> : null}
      {error ? <div className={styles.error}><ErrorSummary error={error} /></div> : null}
      {history.isPending ? <div className={ui.empty}><p role="status">Cargando historial…</p></div> : null}
      {history.error ? <div className={styles.error}><ErrorSummary error={historyError} />
        <button type="button" className={ui.secondary} onClick={() => void history.refetch()}>Reintentar historial</button></div> : null}
      {history.data && !history.data.items.length ? <div className={ui.empty}><p role="status">No hay compras para estos filtros.</p></div> : null}
      {history.data?.items.length ? <table className={ui.table}>
        <caption>Compras de las sucursales autorizadas</caption>
        <thead><tr><th scope="col">Proveedor</th><th scope="col">{oneDay ? 'Hora' : 'Fecha y hora'}</th><th scope="col">Productos</th>
          <th scope="col">Estado</th><th scope="col" className={ui.number}>Total</th><th scope="col"><span className={ui.hidden}>Acciones</span></th></tr></thead>
        <tbody>{history.data.items.map(purchase => {
          const state = purchaseStatus(purchase.status);
          const name = `${purchase.supplierName}, ${time(purchase.confirmedAt)}`;
          const here = purchase.branchId === branchId;
          return <tr key={purchase.id} data-muted={purchase.status === 'CANCELLED'}>
            <th scope="row"><button type="button" className={ui.link} aria-label={`Ver compra a ${name}`}
              onClick={() => onSelect({ id: purchase.id })}>{purchase.supplierName}</button>
              {branchOptions.length > 1 ? <span className={ui.sub}>{branchOptions.find(branch => branch.id === purchase.branchId)?.name
                ?? purchase.branchId}</span> : null}</th>
            <td data-label={oneDay ? 'Hora' : 'Fecha y hora'} className={styles.date}><time dateTime={purchase.confirmedAt}>{time(purchase.confirmedAt)}</time></td>
            <td data-label="Productos">{productNames(purchase.items)}</td>
            <td data-label="Estado"><Pill tone={state.tone}>{state.label}</Pill></td>
            <td data-label="Total" className={`${ui.number} ${ui.strong}`}>{formatMoney(purchase.total, purchase.currency)}</td>
            <td className={ui.actions}><div><RowMenu label={`Más acciones de la compra a ${name}`}>
              <button type="button" onClick={() => onSelect({ id: purchase.id })}>Ver detalle</button>
              {here && purchase.status === 'PENDING_PAYMENT' && purchase.total !== '0.00'
                ? <button type="button" onClick={() => onSelect({ id: purchase.id, focus: 'pay' })}>Registrar pago…</button> : null}
              {here && purchase.status !== 'CANCELLED'
                ? <button type="button" data-danger="true" onClick={() => onSelect({ id: purchase.id, focus: 'cancel' })}>Anular…</button> : null}
            </RowMenu></div></td>
          </tr>; })}</tbody>
      </table> : null}
      <nav className={ui.footer} aria-label="Paginación de compras">
        <span role="status">Página {cursors.length}</span>
        <div><button type="button" className={ui.link} disabled={cursors.length === 1 || history.isFetching}
          onClick={() => setCursors(cursors.slice(0, -1))}>Anterior</button>
        <button type="button" className={ui.link} disabled={!history.data?.nextCursor || history.isFetching || history.isError}
          onClick={() => { if (history.data?.nextCursor) setCursors([...cursors, history.data.nextCursor]); }}>Siguiente</button></div>
      </nav>
    </section>
    <details className={`${ui.card} ${ui.details}`}><summary>Ver la evolución del período</summary>
      <div className={ui.detailsBody}>
        <p className={ui.note}>Gasto neto y cantidad de compras {groupBy === 'HOUR' ? 'por hora' : 'por día'}.
          Las anuladas no suman. Los períodos en curso llegan hasta el presente.</p>
        {!trendsInRange ? <p>Los gráficos admiten hasta 31 días. Acotá las fechas para verlos; el historial sigue disponible.</p> : null}
        {trendsInRange && trends.isPending ? <p role="status">Cargando gráficos…</p> : null}
        {trends.error ? <><p role="alert">No pudimos cargar los gráficos.</p>
          <button type="button" className={ui.secondary} onClick={() => void trends.refetch()}>Reintentar gráficos</button></> : null}
        {trends.data && visiblePoints.length ? <div className={styles.charts}>
          <TrendChart headingLevel={3} title="Gasto neto" values={visiblePoints.map(point => point.amount)} labels={labels}
            display={visiblePoints.map(point => formatMoney(point.amount, trends.data.currency))} currency={trends.data.currency} />
          <TrendChart headingLevel={3} title="Cantidad de compras" values={visiblePoints.map(point => String(point.count))}
            labels={labels} display={visiblePoints.map(point => String(point.count))} />
        </div> : trends.data ? <p>El período seleccionado todavía no empezó.</p> : null}
      </div>
    </details>
  </>;
}
